/// When the window is locked, try not to show diary content in taskbar previews
/// or screen-capture thumbnails.

#[cfg(windows)]
pub fn set_locked_preview(hwnd: isize, locked: bool) {
    const WDA_NONE: u32 = 0x00000000;
    const WDA_EXCLUDEFROMCAPTURE: u32 = 0x00000011;
    const DWMWA_DISALLOW_PEEK: u32 = 11;
    const DWMWA_EXCLUDED_FROM_PEEK: u32 = 12;

    #[link(name = "user32")]
    extern "system" {
        fn SetWindowDisplayAffinity(hwnd: isize, affinity: u32) -> i32;
    }
    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: isize,
            attr: u32,
            value: *const core::ffi::c_void,
            size: u32,
        ) -> i32;
    }

    unsafe {
        let affinity = if locked {
            WDA_EXCLUDEFROMCAPTURE
        } else {
            WDA_NONE
        };
        let _ = SetWindowDisplayAffinity(hwnd, affinity);
        let flag: i32 = if locked { 1 } else { 0 };
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_DISALLOW_PEEK,
            &flag as *const i32 as *const core::ffi::c_void,
            4,
        );
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_EXCLUDED_FROM_PEEK,
            &flag as *const i32 as *const core::ffi::c_void,
            4,
        );
    }
}

#[cfg(not(windows))]
pub fn set_locked_preview(_hwnd: isize, _locked: bool) {}
