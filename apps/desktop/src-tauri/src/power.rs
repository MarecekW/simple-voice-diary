//! The computer going to sleep ends and saves a recording; waking is a reason to sync. Each system
//! says it its own way.

pub struct Hooks {
    pub sleep: Box<dyn Fn() + Send + Sync>,
    pub wake: Box<dyn Fn() + Send + Sync>,
}

#[cfg(target_os = "macos")]
pub fn watch(hooks: Hooks) {
    use std::ptr::NonNull;
    use std::sync::Arc;

    use block2::RcBlock;
    use objc2_app_kit::{
        NSWorkspace, NSWorkspaceDidWakeNotification, NSWorkspaceWillSleepNotification,
    };
    use objc2_foundation::NSNotification;

    let hooks = Arc::new(hooks);
    let center = NSWorkspace::sharedWorkspace().notificationCenter();
    let asleep = Arc::clone(&hooks);
    let sleep = RcBlock::new(move |_: NonNull<NSNotification>| (asleep.sleep)());
    let wake = RcBlock::new(move |_: NonNull<NSNotification>| (hooks.wake)());
    // SAFETY: the system's own notification names; the blocks are copied by the center.
    // The observers stay for the life of the app, so their tokens are let go of on purpose.
    unsafe {
        std::mem::forget(center.addObserverForName_object_queue_usingBlock(
            Some(NSWorkspaceWillSleepNotification),
            None,
            None,
            &sleep,
        ));
        std::mem::forget(center.addObserverForName_object_queue_usingBlock(
            Some(NSWorkspaceDidWakeNotification),
            None,
            None,
            &wake,
        ));
    }
}

#[cfg(target_os = "windows")]
pub fn watch(hooks: Hooks) {
    use std::ffi::c_void;

    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::Power::{
        DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS, PowerRegisterSuspendResumeNotification,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        DEVICE_NOTIFY_CALLBACK, PBT_APMRESUMEAUTOMATIC, PBT_APMSUSPEND,
    };

    unsafe extern "system" fn told(context: *const c_void, kind: u32, _: *const c_void) -> u32 {
        // SAFETY: the context is the `Hooks` leaked below, alive for the life of the app.
        let hooks = unsafe { &*context.cast::<Hooks>() };
        match kind {
            PBT_APMSUSPEND => (hooks.sleep)(),
            PBT_APMRESUMEAUTOMATIC => (hooks.wake)(),
            _ => {}
        }
        0
    }

    let parameters = Box::leak(Box::new(DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS {
        Callback: Some(told),
        Context: Box::into_raw(Box::new(hooks)).cast(),
    }));
    let mut registration: *mut c_void = std::ptr::null_mut();
    // SAFETY: the parameters and the hooks they point to are leaked: they live as long as
    // the registration, which is never undone.
    let _ = unsafe {
        PowerRegisterSuspendResumeNotification(
            DEVICE_NOTIFY_CALLBACK,
            HANDLE(std::ptr::from_mut(parameters).cast()),
            &mut registration,
        )
    };
}

#[cfg(target_os = "linux")]
pub fn watch(hooks: Hooks) {
    // logind says `PrepareForSleep(true)` before the system sleeps and `(false)` after. The
    // signal alone does not wait for anyone: a "delay" lock, held while awake and let go once
    // the recording is saved, holds the sleep back until then (up to logind's
    // InhibitDelayMaxSec, five seconds unless set otherwise).
    std::thread::spawn(move || {
        let Ok(bus) = zbus::blocking::Connection::system() else {
            return;
        };
        let Ok(manager) = zbus::blocking::Proxy::new(
            &bus,
            "org.freedesktop.login1",
            "/org/freedesktop/login1",
            "org.freedesktop.login1.Manager",
        ) else {
            return;
        };
        let Ok(signals) = manager.receive_signal("PrepareForSleep") else {
            return;
        };
        // The lock lasts as long as its file descriptor is open.
        let delay = || {
            let lock: zbus::Result<zbus::zvariant::OwnedFd> = manager.call(
                "Inhibit",
                &("sleep", "Simple Voice Diary", "Saving a recording", "delay"),
            );
            lock.ok()
        };
        let mut held = delay();
        for signal in signals {
            match signal.body().deserialize::<bool>() {
                Ok(true) => {
                    (hooks.sleep)();
                    drop(held.take());
                }
                Ok(false) => {
                    held = delay();
                    (hooks.wake)();
                }
                Err(_) => {}
            }
        }
    });
}
