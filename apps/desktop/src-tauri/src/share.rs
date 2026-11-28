//! "Share…" on the Mac: the system's share picker (Messages, AirDrop, Mail) for one file, where the
//! entry's menu stood. Windows and Linux have no picker the app can show: Save Audio… only.

use std::path::Path;

use tauri::WebviewWindow;

/// Shows the picker for `file` at `(x, y)` in the window's content, counted from its top left.
pub fn show(window: &WebviewWindow, file: &Path, x: f64, y: f64) -> bool {
    let Ok(view) = window.ns_view() else {
        return false;
    };
    let view = view as usize;
    let file = file.to_owned();
    window
        .run_on_main_thread(move || {
            use objc2::AnyThread;
            use objc2_app_kit::{NSSharingServicePicker, NSView};
            use objc2_foundation::{NSArray, NSPoint, NSRect, NSRectEdge, NSSize, NSString, NSURL};
            // SAFETY: the window's content view, alive while the window is; used on the main
            // thread, as AppKit requires.
            let view: &NSView = unsafe { &*(view as *const NSView) };
            let url = NSURL::fileURLWithPath(&NSString::from_str(&file.to_string_lossy()));
            let items = NSArray::from_retained_slice(&[objc2::rc::Retained::into_super(
                objc2::rc::Retained::into_super(url),
            )]);
            let picker = unsafe {
                NSSharingServicePicker::initWithItems(NSSharingServicePicker::alloc(), &items)
            };
            // AppKit counts from the bottom left of an unflipped view.
            let height = view.frame().size.height;
            let at = NSRect::new(NSPoint::new(x, height - y), NSSize::new(1.0, 1.0));
            picker.showRelativeToRect_ofView_preferredEdge(at, view, NSRectEdge::MaxY);
        })
        .is_ok()
}
