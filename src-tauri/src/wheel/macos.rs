use std::cell::RefCell;
use std::ptr::NonNull;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::MainThreadMarker;
use objc2_app_kit::{NSEvent, NSEventMask, NSEventPhase};

use crate::input::WheelInput;

struct Monitors {
    global: Retained<AnyObject>,
    local: Retained<AnyObject>,
}

thread_local! {
    static MONITORS: RefCell<Option<Monitors>> = const { RefCell::new(None) };
}

pub(super) fn install(_app: &tauri::AppHandle, input: WheelInput) -> Result<(), String> {
    let _main_thread =
        MainThreadMarker::new().ok_or("AppKit scroll monitors require the main thread")?;
    if MONITORS.with(|slot| slot.borrow().is_some()) {
        return Ok(());
    }

    // 两个监听的事件范围互斥，分别覆盖其他应用和桌宠自己的窗口。
    let global_input = input.clone();
    let global = RcBlock::new(move |event: NonNull<NSEvent>| {
        // AppKit 在此回调期间持有传入事件。
        record_scroll(unsafe { event.as_ref() }, &global_input);
    });
    let global =
        NSEvent::addGlobalMonitorForEventsMatchingMask_handler(NSEventMask::ScrollWheel, &global)
            .ok_or("AppKit could not install the global scroll monitor")?;

    let local = RcBlock::new(move |event: NonNull<NSEvent>| {
        record_scroll(unsafe { event.as_ref() }, &input);
        // AppKit 继续分发原始事件，应用内的滚动行为照常执行。
        event.as_ptr()
    });
    let local = unsafe {
        NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::ScrollWheel, &local)
    };
    let Some(local) = local else {
        unsafe { NSEvent::removeMonitor(&global) };
        return Err("AppKit could not install the local scroll monitor".into());
    };

    MONITORS.with(|slot| *slot.borrow_mut() = Some(Monitors { global, local }));
    Ok(())
}

fn record_scroll(event: &NSEvent, input: &WheelInput) {
    // 惯性滚动延续页面移动，但不再刷新桌宠的主动手势提示。
    if event.momentumPhase().is_empty()
        && !event
            .phase()
            .intersects(NSEventPhase::Ended | NSEventPhase::Cancelled)
    {
        // AppKit 已处理自然滚动设置。只传垂直分量，零值由公共入口过滤。
        input.record_vertical(event.scrollingDeltaY());
    }
}

pub(super) fn uninstall() -> Result<(), String> {
    let _main_thread =
        MainThreadMarker::new().ok_or("AppKit scroll monitors require the main thread")?;
    if let Some(monitors) = MONITORS.with(|slot| slot.borrow_mut().take()) {
        // 两个令牌都由 NSEvent 的 addMonitor 方法返回，且只移除一次。
        unsafe {
            NSEvent::removeMonitor(&monitors.local);
            NSEvent::removeMonitor(&monitors.global);
        }
    }
    Ok(())
}
