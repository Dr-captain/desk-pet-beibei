use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Instant;

use serde_json::json;
use tauri::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tauri::{AppHandle, LogicalPosition, Manager, WebviewWindow, WindowEvent, Wry};

use crate::interaction_log::log;

static NEXT_REQUEST_ID: AtomicU64 = AtomicU64::new(1);
#[cfg(target_os = "macos")]
const STATUS_ICON_ID: &str = "desk-pet-menu-bar";
#[cfg(target_os = "macos")]
const STATUS_ICON_SOURCE: &str = "menu-bar";
#[cfg(target_os = "windows")]
const STATUS_ICON_ID: &str = "desk-pet-notification-area";
#[cfg(target_os = "windows")]
const STATUS_ICON_SOURCE: &str = "notification-area";

struct DesktopMenu {
    pet: Menu<Wry>,
    pet_open: AtomicBool,
}

pub(crate) fn pet_menu_is_open(app: &AppHandle) -> bool {
    app.try_state::<DesktopMenu>()
        .is_some_and(|state| state.pet_open.load(Ordering::Relaxed))
}

fn menu(app: &AppHandle, source: &str) -> tauri::Result<Menu<Wry>> {
    let settings = MenuItem::with_id(
        app,
        format!("{source}-settings"),
        "设置…",
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(
        app,
        format!("{source}-quit"),
        "退出桌宠",
        true,
        None::<&str>,
    )?;
    let separator = PredefinedMenuItem::separator(app)?;
    Menu::with_items(app, &[&settings, &separator, &quit])
}

pub fn setup(app: &AppHandle) {
    if let Some(settings) = app.get_webview_window("settings") {
        let panel = settings.clone();
        settings.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let result = panel.hide();
                log(
                    panel.app_handle(),
                    "settings-close",
                    json!({
                        "result": if result.is_ok() { "hidden" } else { "failed" },
                        "error": result.err().map(|error| error.to_string()),
                    }),
                );
            }
        });
    }

    app.on_menu_event(handle_action);
    let pet_menu = menu(app, "pet");
    let result = match pet_menu {
        Ok(pet) => {
            app.manage(DesktopMenu {
                pet,
                pet_open: AtomicBool::new(false),
            });
            Ok(())
        }
        Err(error) => Err(error),
    };
    log_menu_init(app, "pet", result);

    #[cfg(target_os = "macos")]
    {
        log_menu_init(
            app,
            "background-right-click",
            background_click::install(app),
        );
    }
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
pub fn set_status_icon(app: &AppHandle, visible: bool, source: &str) -> tauri::Result<()> {
    let request_id = NEXT_REQUEST_ID.fetch_add(1, Ordering::Relaxed);
    let started = Instant::now();
    log(
        app,
        "status-icon-request",
        json!({
            "source": source, "requestId": request_id, "visible": visible,
            "surface": STATUS_ICON_SOURCE,
        }),
    );
    let result = match app.tray_by_id(STATUS_ICON_ID) {
        Some(icon) => icon
            .set_visible(visible)
            .map(|_| if visible { "shown" } else { "hidden" }),
        None if visible => build_status_item(app).map(|_| "created"),
        None => Ok("already-hidden"),
    };
    log(
        app,
        "status-icon-finished",
        json!({
            "source": source, "requestId": request_id, "visible": visible,
            "surface": STATUS_ICON_SOURCE,
            "result": result.as_ref().copied().unwrap_or("failed"),
            "error": result.as_ref().err().map(ToString::to_string),
            "elapsedMs": started.elapsed().as_millis(),
        }),
    );
    result.map(|_| ())
}

fn log_menu_init(app: &AppHandle, source: &str, result: tauri::Result<()>) {
    log(
        app,
        "menu-setup",
        json!({
            "source": source,
            "result": if result.is_ok() { "ready" } else { "failed" },
            "error": result.err().map(|error| error.to_string()),
        }),
    );
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn build_status_item(app: &AppHandle) -> tauri::Result<()> {
    use tauri::tray::{MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let menu = menu(app, STATUS_ICON_SOURCE)?;
    let builder = TrayIconBuilder::with_id(STATUS_ICON_ID);
    #[cfg(target_os = "macos")]
    let builder = {
        // AppKit 用透明度绘制模板图标，颜色随菜单栏明暗变化。
        let rgba: &[u8; 36 * 36 * 4] = include_bytes!("../icons/menu-bar.rgba");
        builder
            .autosave_name("dev.deskpet.app.menu-bar")
            .icon_templated(tauri::image::Image::new(rgba, 36, 36))
    };
    #[cfg(target_os = "windows")]
    let builder = {
        let icon = app.default_window_icon().cloned().ok_or_else(|| {
            std::io::Error::other("Desk Pet notification area icon is unavailable")
        })?;
        builder.icon(icon)
    };

    builder
        .tooltip("Desk Pet")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .show_menu_on_right_click(true)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button,
                button_state: MouseButtonState::Down,
                ..
            } = event
            {
                log(
                    tray.app_handle(),
                    "menu-request",
                    json!({
                        "source": STATUS_ICON_SOURCE,
                        "button": format!("{button:?}"),
                    }),
                );
            }
        })
        .build(app)?;
    Ok(())
}

#[cfg(target_os = "macos")]
mod background_click {
    use std::cell::RefCell;
    use std::ptr::{self, NonNull};

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSEvent, NSEventMask, NSWindow};

    use super::*;

    thread_local! {
        static MONITOR: RefCell<Option<Retained<AnyObject>>> = const { RefCell::new(None) };
    }

    pub(super) fn install(app: &AppHandle) -> tauri::Result<()> {
        let window = app
            .get_webview_window("pet")
            .ok_or(tauri::Error::WindowNotFound)?;
        let pet = window.clone();
        let handler = RcBlock::new(move |event: NonNull<NSEvent>| {
            // AppKit sends secondary clicks in an inactive app to NSApplication
            // with windowNumber == 0, instead of dispatching them to the webview.
            let event = unsafe { event.as_ref() };
            let Some(main_thread) = MainThreadMarker::new() else {
                return ptr::from_ref(event).cast_mut();
            };
            if event.windowNumber() != 0 {
                return ptr::from_ref(event).cast_mut();
            }
            if let Ok(native) = pet.ns_window() {
                // The event monitor and the Tauri window both run on this AppKit thread.
                let native = unsafe { &*native.cast::<NSWindow>() };
                let point = event.locationInWindow();
                let hit = NSWindow::windowNumberAtPoint_belowWindowWithWindowNumber(
                    point,
                    0,
                    main_thread,
                );
                if !native.ignoresMouseEvents() && hit == native.windowNumber() {
                    let local = native.convertPointFromScreen(point);
                    let detail = json!({ "clientX": local.x, "clientY": native.frame().size.height - local.y });
                    let dispatched = pet.eval(format!(
                        "window.dispatchEvent(new CustomEvent('desk-pet-native-contextmenu', {{ detail: {detail} }}));"
                    ));
                    log(
                        pet.app_handle(),
                        "background-click-forwarded",
                        json!({
                            "source": "pet",
                            "result": if dispatched.is_ok() { "queued" } else { "failed" },
                            "error": dispatched.as_ref().err().map(ToString::to_string),
                        }),
                    );
                    if dispatched.is_ok() {
                        return ptr::null_mut();
                    }
                }
            }
            ptr::from_ref(event).cast_mut()
        });
        // The callback returns the original event or nil to consume a forwarded click.
        let monitor = unsafe {
            NSEvent::addLocalMonitorForEventsMatchingMask_handler(
                NSEventMask::RightMouseDown,
                &handler,
            )
        };
        let Some(monitor) = monitor else {
            return Err(std::io::Error::other(
                "AppKit could not install the secondary-click monitor",
            )
            .into());
        };
        MONITOR.with(|slot| *slot.borrow_mut() = Some(monitor));
        window.on_window_event(|event| {
            if let WindowEvent::Destroyed = event {
                remove();
            }
        });
        Ok(())
    }

    pub(super) fn remove() {
        MONITOR.with(|slot| {
            if let Some(monitor) = slot.borrow_mut().take() {
                unsafe { NSEvent::removeMonitor(&monitor) };
            }
        });
    }
}

fn handle_action(app: &AppHandle, event: MenuEvent) {
    let (source, action) = match event.id().as_ref() {
        "pet-settings" => ("pet", "settings"),
        "menu-bar-settings" => ("menu-bar", "settings"),
        "notification-area-settings" => ("notification-area", "settings"),
        "pet-quit" => ("pet", "quit"),
        "menu-bar-quit" => ("menu-bar", "quit"),
        "notification-area-quit" => ("notification-area", "quit"),
        _ => return,
    };
    log(
        app,
        "menu-action",
        json!({ "source": source, "action": action }),
    );
    match action {
        "settings" => {
            let _ = open_settings(app, source);
        }
        "quit" => {
            #[cfg(target_os = "macos")]
            background_click::remove();
            app.exit(0);
        }
        _ => unreachable!(),
    }
}

#[tauri::command]
pub fn pet_open_context_menu(
    window: WebviewWindow,
    x: Option<f64>,
    y: Option<f64>,
) -> Result<(), String> {
    if window.label() != "pet" {
        return Err("Menu must be opened from the pet window".into());
    }
    let app = window.app_handle();
    let request_id = NEXT_REQUEST_ID.fetch_add(1, Ordering::Relaxed);
    let started = Instant::now();
    log(
        app,
        "menu-request",
        json!({ "source": "pet", "requestId": request_id }),
    );

    let result = match app.try_state::<DesktopMenu>() {
        Some(state) if !state.pet_open.swap(true, Ordering::Relaxed) => {
            let result = match x.zip(y) {
                Some((x, y)) if x.is_finite() && y.is_finite() => {
                    window.popup_menu_at(&state.pet, LogicalPosition::new(x, y))
                }
                _ => window.popup_menu(&state.pet),
            };
            state.pet_open.store(false, Ordering::Relaxed);
            result.map(|_| "closed").map_err(|error| error.to_string())
        }
        Some(_) => Ok("already-open"),
        None => Err("Pet menu is unavailable".into()),
    };
    log(
        app,
        "menu-finished",
        json!({
            "source": "pet",
            "requestId": request_id,
            "result": result.as_ref().copied().unwrap_or("failed"),
            "error": result.as_ref().err(),
            "elapsedMs": started.elapsed().as_millis(),
        }),
    );
    result.map(|_| ())
}

pub fn open_settings(app: &AppHandle, source: &str) -> Result<(), String> {
    let request_id = NEXT_REQUEST_ID.fetch_add(1, Ordering::Relaxed);
    let started = Instant::now();
    log(
        app,
        "settings-request",
        json!({ "source": source, "requestId": request_id }),
    );

    let result = app
        .get_webview_window("settings")
        .ok_or_else(|| "Settings window is unavailable".to_owned())
        .and_then(|panel| {
            panel
                .show()
                .and_then(|_| panel.unminimize())
                .and_then(|_| panel.set_focus())
                .map_err(|error| error.to_string())
        });
    log(
        app,
        "settings-finished",
        json!({
            "source": source,
            "requestId": request_id,
            "result": if result.is_ok() { "shown" } else { "failed" },
            "error": result.as_ref().err(),
            "elapsedMs": started.elapsed().as_millis(),
        }),
    );
    result
}
