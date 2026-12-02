use std::{cell::RefCell, io, mem, ptr};

use serde_json::json;
use tauri::AppHandle;
use windows_sys::w;
use windows_sys::Win32::Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::Input::{
    GetRawInputData, RegisterRawInputDevices, HRAWINPUT, RAWINPUT, RAWINPUTDEVICE,
    RAWINPUTDEVICE_FLAGS, RAWINPUTHEADER, RAWMOUSE, RAWMOUSE_0_0, RIDEV_INPUTSINK, RIDEV_REMOVE,
    RID_INPUT, RIM_TYPEMOUSE,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, RegisterClassW, UnregisterClassW, HWND_MESSAGE,
    RI_MOUSE_WHEEL, WM_INPUT, WNDCLASSW,
};

use crate::{input::WheelInput, interaction_log::log};

const WINDOW_CLASS: *const u16 = w!("DeskPetWheelInputWindow");
const USAGE_PAGE_GENERIC_DESKTOP: u16 = 0x01;
const USAGE_MOUSE: u16 = 0x02;

struct Listener {
    app: AppHandle,
    input: WheelInput,
    window: HWND,
    module: HINSTANCE,
    read_error_logged: bool,
}

thread_local! {
    static LISTENER: RefCell<Option<Listener>> = const { RefCell::new(None) };
}

pub(super) fn install(app: &AppHandle, input: WheelInput) -> Result<(), String> {
    if LISTENER.with(|slot| slot.borrow().is_some()) {
        return Ok(());
    }

    let module = unsafe { GetModuleHandleW(ptr::null()) };
    if module.is_null() {
        return Err(last_error("GetModuleHandleW"));
    }
    let class = WNDCLASSW {
        lpfnWndProc: Some(window_proc),
        hInstance: module,
        lpszClassName: WINDOW_CLASS,
        ..WNDCLASSW::default()
    };
    if unsafe { RegisterClassW(&class) } == 0 {
        return Err(last_error("RegisterClassW"));
    }

    // 独立的消息窗口不改变桌宠、WebView 或其他应用原有的鼠标消息。
    let window = unsafe {
        CreateWindowExW(
            0,
            WINDOW_CLASS,
            ptr::null(),
            0,
            0,
            0,
            0,
            0,
            HWND_MESSAGE,
            ptr::null_mut(),
            module,
            ptr::null(),
        )
    };
    if window.is_null() {
        let error = last_error("CreateWindowExW");
        unsafe { UnregisterClassW(WINDOW_CLASS, module) };
        return Err(error);
    }

    if let Err(error) = register_mouse(window, RIDEV_INPUTSINK) {
        unsafe {
            DestroyWindow(window);
            UnregisterClassW(WINDOW_CLASS, module);
        }
        return Err(error);
    }

    LISTENER.with(|slot| {
        *slot.borrow_mut() = Some(Listener {
            app: app.clone(),
            input,
            window,
            module,
            read_error_logged: false,
        });
    });
    Ok(())
}

pub(super) fn uninstall() -> Result<(), String> {
    let Some(listener) = LISTENER.with(|slot| slot.borrow_mut().take()) else {
        return Ok(());
    };

    // 即使解除注册失败，也销毁我们自己创建的窗口和窗口类。
    let unregister = register_mouse(ptr::null_mut(), RIDEV_REMOVE);
    let destroy = (unsafe { DestroyWindow(listener.window) } != 0)
        .then_some(())
        .ok_or_else(|| last_error("DestroyWindow"));
    let unregister_class = (unsafe { UnregisterClassW(WINDOW_CLASS, listener.module) } != 0)
        .then_some(())
        .ok_or_else(|| last_error("UnregisterClassW"));
    unregister.and(destroy).and(unregister_class)
}

fn last_error(operation: &str) -> String {
    format!("{operation}: {}", io::Error::last_os_error())
}

fn register_mouse(window: HWND, flags: RAWINPUTDEVICE_FLAGS) -> Result<(), String> {
    let device = RAWINPUTDEVICE {
        usUsagePage: USAGE_PAGE_GENERIC_DESKTOP,
        usUsage: USAGE_MOUSE,
        dwFlags: flags,
        hwndTarget: window,
    };
    if unsafe { RegisterRawInputDevices(&device, 1, mem::size_of::<RAWINPUTDEVICE>() as u32) } == 0
    {
        return Err(last_error("RegisterRawInputDevices"));
    }
    Ok(())
}

unsafe extern "system" fn window_proc(
    window: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if message == WM_INPUT {
        let result = read_vertical_delta(lparam as HRAWINPUT);
        let _ = LISTENER.try_with(|slot| {
            let Ok(mut slot) = slot.try_borrow_mut() else {
                return;
            };
            let Some(listener) = slot.as_mut() else {
                return;
            };
            match result {
                Ok(Some(delta)) => listener.input.record_vertical(f64::from(delta)),
                Err(error) if !listener.read_error_logged => {
                    listener.read_error_logged = true;
                    log(
                        &listener.app,
                        "wheel-listener-read-failed",
                        json!({ "platform": "windows", "source": "raw-input", "error": error }),
                    );
                }
                _ => {}
            }
        });
    }
    // 前台 WM_INPUT 需要交回系统释放对应句柄，先读完再走默认处理。
    unsafe { DefWindowProcW(window, message, wparam, lparam) }
}

fn read_vertical_delta(handle: HRAWINPUT) -> Result<Option<i16>, String> {
    let mut raw = RAWINPUT::default();
    let mut buffer_size = mem::size_of::<RAWINPUT>() as u32;
    let bytes = unsafe {
        GetRawInputData(
            handle,
            RID_INPUT,
            ptr::addr_of_mut!(raw).cast(),
            &mut buffer_size,
            mem::size_of::<RAWINPUTHEADER>() as u32,
        )
    };
    if bytes == u32::MAX {
        return Err(last_error("GetRawInputData"));
    }
    let mouse_size = mem::offset_of!(RAWINPUT, data) + mem::size_of::<RAWMOUSE>();
    if raw.header.dwType != RIM_TYPEMOUSE || (bytes as usize) < mouse_size {
        return Ok(None);
    }
    Ok(vertical_delta(unsafe {
        raw.data.mouse.Anonymous.Anonymous
    }))
}

fn vertical_delta(buttons: RAWMOUSE_0_0) -> Option<i16> {
    let delta = buttons.usButtonData as i16;
    (u32::from(buttons.usButtonFlags) & RI_MOUSE_WHEEL != 0 && delta != 0).then_some(delta)
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_sys::Win32::UI::WindowsAndMessaging::RI_MOUSE_HWHEEL;

    #[test]
    fn reads_signed_vertical_delta_only() {
        let delta = |flags: u32, value: i16| {
            vertical_delta(RAWMOUSE_0_0 {
                usButtonFlags: flags as u16,
                usButtonData: value as u16,
            })
        };
        assert_eq!(delta(RI_MOUSE_WHEEL, 120), Some(120));
        assert_eq!(delta(RI_MOUSE_WHEEL, -120), Some(-120));
        assert_eq!(delta(RI_MOUSE_WHEEL, 15), Some(15));
        assert_eq!(delta(RI_MOUSE_WHEEL, 0), None);
        assert_eq!(delta(RI_MOUSE_HWHEEL, -120), None);
        assert_eq!(delta(0, 120), None);
    }
}
