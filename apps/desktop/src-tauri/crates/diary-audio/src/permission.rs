//! Whether the microphone may be used. Only macOS asks the user; there a refused microphone
//! records silence instead of failing, so it is checked before every start.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Permission {
    Granted,
    Denied,
    /// The system has not asked yet; asking shows its dialog once.
    NotAsked,
}

#[cfg(target_os = "macos")]
mod system {
    use super::Permission;
    use objc2_av_foundation::{AVAuthorizationStatus, AVCaptureDevice, AVMediaTypeAudio};

    pub fn status() -> Permission {
        let Some(audio) = (unsafe { AVMediaTypeAudio }) else {
            return Permission::Denied;
        };
        // SAFETY: a class method taking a media type constant.
        match unsafe { AVCaptureDevice::authorizationStatusForMediaType(audio) } {
            AVAuthorizationStatus::Authorized => Permission::Granted,
            AVAuthorizationStatus::NotDetermined => Permission::NotAsked,
            _ => Permission::Denied,
        }
    }

    pub fn request(answered: impl FnOnce(bool) + Send + 'static) {
        let Some(audio) = (unsafe { AVMediaTypeAudio }) else {
            answered(false);
            return;
        };
        let answered = std::sync::Mutex::new(Some(answered));
        let block = block2::RcBlock::new(move |granted: objc2::runtime::Bool| {
            if let Some(answered) = answered.lock().ok().and_then(|mut a| a.take()) {
                answered(granted.as_bool());
            }
        });
        // SAFETY: the block lives until the system calls it, which it copies.
        unsafe { AVCaptureDevice::requestAccessForMediaType_completionHandler(audio, &block) };
    }
}

#[cfg(not(target_os = "macos"))]
mod system {
    use super::Permission;

    pub fn status() -> Permission {
        Permission::Granted
    }

    pub fn request(answered: impl FnOnce(bool) + Send + 'static) {
        answered(true);
    }
}

pub use system::{request, status};

pub fn granted() -> bool {
    status() == Permission::Granted
}
