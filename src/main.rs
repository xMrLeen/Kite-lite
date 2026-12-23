//! Chorus Lite: one native window on Windows' own WebView2. No Electron, no Node server, nothing listening on a port.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod agents;
mod pty;
mod work;

use std::borrow::Cow;
use std::thread;

use serde_json::{Value, json};
use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::platform::windows::{IconExtWindows, WindowBuilderExtWindows};
use tao::window::{Icon, UserAttentionType, WindowBuilder};
use windows::Win32::Foundation::{ERROR_ALREADY_EXISTS, GetLastError};
use windows::Win32::System::Threading::CreateMutexW;
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::{FindWindowW, SW_RESTORE, SW_SHOWNORMAL, SetForegroundWindow, ShowWindow};
use windows::core::{HSTRING, PCWSTR, w};
use wry::http::{Request, Response, header};
use wry::{DragDropEvent, MemoryUsageLevel, NewWindowResponse, PermissionKind, PermissionResponse, WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows};

const ORIGIN: &str = "http://app.localhost/";
const TITLE: &str = "Chorus Lite";

enum UserEvent {
    Ipc(String),
    Output(Vec<pty::Item>),
    Reply(u64, Result<Value, String>),
    Drop(Vec<String>, i32, i32),
}

macro_rules! asset {
    ($path:literal, $mime:literal) => {
        Some((include_bytes!(concat!("../ui/", $path)) as &[u8], $mime))
    };
}

fn asset(path: &str) -> Option<(&'static [u8], &'static str)> {
    match path {
        "" | "index.html" => asset!("index.html", "text/html; charset=utf-8"),
        "app.css" => asset!("app.css", "text/css"),
        "app.js" => asset!("app.js", "text/javascript"),
        "status.js" => asset!("status.js", "text/javascript"),
        "icon.png" => asset!("icon.png", "image/png"),
        "vendor/xterm.js" => asset!("vendor/xterm.js", "text/javascript"),
        "vendor/xterm.css" => asset!("vendor/xterm.css", "text/css"),
        "vendor/addon-fit.js" => asset!("vendor/addon-fit.js", "text/javascript"),
        "vendor/addon-web-links.js" => asset!("vendor/addon-web-links.js", "text/javascript"),
        "vendor/addon-webgl.js" => asset!("vendor/addon-webgl.js", "text/javascript"),
        _ => None,
    }
}

fn serve(path: &str) -> Response<Cow<'static, [u8]>> {
    let csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ipc:; object-src 'none'; base-uri 'none'";
    match asset(path.trim_start_matches('/')) {
        Some((bytes, mime)) => Response::builder()
            .header(header::CONTENT_TYPE, mime)
            .header("Content-Security-Policy", csp)
            .body(Cow::Borrowed(bytes))
            .unwrap(),
        None => Response::builder().status(404).body(Cow::Borrowed(&b"not found"[..])).unwrap(),
    }
}

fn open_external(url: &str) {
    if url.starts_with("https://") || url.starts_with("http://") {
        let url = HSTRING::from(url);
        unsafe {
            ShellExecuteW(None, w!("open"), &url, PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL);
        }
    }
}

/// One window per data folder: a second start brings the first one forward.
fn already_running() -> bool {
    let dir = work::data_dir().to_string_lossy().to_lowercase();
    let tag: u64 = dir.bytes().fold(0xcbf29ce484222325, |h, b| (h ^ b as u64).wrapping_mul(0x100000001b3));
    let name = HSTRING::from(format!("Local\\ChorusLite-{tag:x}"));
    unsafe {
        let mutex = CreateMutexW(None, true, &name);
        if mutex.is_ok() && GetLastError() == ERROR_ALREADY_EXISTS {
            if let Ok(h) = FindWindowW(PCWSTR::null(), &HSTRING::from(TITLE)) {
                let _ = ShowWindow(h, SW_RESTORE);
                let _ = SetForegroundWindow(h);
            }
            return true;
        }
        std::mem::forget(mutex); // held until the process ends
    }
    false
}

fn boot(state: Value) -> Value {
    let list: Vec<Value> = agents::AGENTS
        .iter()
        .map(|(id, name)| json!({ "id": id, "name": name, "found": agents::resolve(id).is_some() }))
        .collect();
    json!({ "state": state, "agents": list, "home": std::env::var("USERPROFILE").unwrap_or_default(), "version": env!("CARGO_PKG_VERSION") })
}

/// Work that may take a moment runs beside the window and answers when done.
fn slow(proxy: &EventLoopProxy<UserEvent>, id: u64, job: impl FnOnce() -> Result<Value, String> + Send + 'static) {
    let proxy = proxy.clone();
    thread::spawn(move || {
        let _ = proxy.send_event(UserEvent::Reply(id, job()));
    });
}

fn eval(webview: &WebView, script: String) {
    let _ = webview.evaluate_script(&script);
}

fn main() {
    if already_running() {
        return;
    }
    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let ptys = pty::Ptys::default();
    {
        let (out, proxy) = (ptys.out.clone(), proxy.clone());
        thread::spawn(move || out.pump(|batch| drop(proxy.send_event(UserEvent::Output(batch)))));
    }

    let icon = || Icon::from_resource(1, None).ok();
    let window = WindowBuilder::new()
        .with_title(TITLE)
        .with_inner_size(LogicalSize::new(1360.0, 860.0))
        .with_min_inner_size(LogicalSize::new(760.0, 500.0))
        .with_background_color((22, 24, 29, 255))
        .with_window_icon(icon())
        .with_taskbar_icon(icon())
        .with_visible(false)
        .build(&event_loop)
        .expect("window");

    // for tests: put the window where it does not disturb, e.g. CL_WINDOW_AT=-4000,0
    let test_at = std::env::var("CL_WINDOW_AT").ok().and_then(|v| v.split_once(',').and_then(|(x, y)| Some((x.parse::<i32>().ok()?, y.parse::<i32>().ok()?))));
    if let Some((x, y)) = test_at {
        window.set_outer_position(tao::dpi::PhysicalPosition::new(x, y));
    }

    let mut context = WebContext::new(Some(work::data_dir().join("webview")));
    let mut args = String::from("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --renderer-process-limit=1");
    if let Ok(extra) = std::env::var("CL_BROWSER_ARGS") {
        args = format!("{args} {extra}");
    }
    let (ipc, drops) = (proxy.clone(), proxy.clone());
    let webview = WebViewBuilder::new_with_web_context(&mut context)
        .with_custom_protocol("app".into(), |_, req| serve(req.uri().path()))
        .with_url("app://localhost/index.html")
        .with_background_color((22, 24, 29, 255))
        .with_additional_browser_args(args)
        .with_browser_accelerator_keys(false)
        .with_ipc_handler(move |req: Request<String>| {
            // only our own page may talk to the app
            if req.uri().to_string().starts_with(ORIGIN) {
                let _ = ipc.send_event(UserEvent::Ipc(req.into_body()));
            }
        })
        .with_navigation_handler(|url: String| url.starts_with(ORIGIN))
        .with_new_window_req_handler(|url: String, _| {
            open_external(&url);
            NewWindowResponse::Deny
        })
        .with_permission_handler(|kind| match kind {
            PermissionKind::ClipboardRead => PermissionResponse::Allow,
            _ => PermissionResponse::Default,
        })
        .with_drag_drop_handler(move |event| {
            if let DragDropEvent::Drop { paths, position } = event {
                let paths = paths.iter().map(|p| p.to_string_lossy().into_owned()).collect();
                let _ = drops.send_event(UserEvent::Drop(paths, position.0, position.1));
            }
            true
        })
        .build(&window)
        .expect("WebView2 is missing. Install the Microsoft Edge WebView2 Runtime.");

    let (mut shown, mut minimized, mut asked_to_close) = (false, false, None::<std::time::Instant>);

    event_loop.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        match event {
            Event::UserEvent(UserEvent::Output(batch)) => {
                let items: Vec<Value> = batch
                    .into_iter()
                    .map(|item| match item {
                        pty::Item::Data(sid, bytes) => json!([sid, pty::base64(&bytes)]),
                        pty::Item::Exit(sid, code) => json!([sid, null, code]),
                    })
                    .collect();
                eval(&webview, format!("window.__out({})", Value::Array(items)));
            }
            Event::UserEvent(UserEvent::Reply(id, result)) => {
                let (ok, value) = match result {
                    Ok(v) => (true, v),
                    Err(e) => (false, Value::String(e)),
                };
                eval(&webview, format!("window.__reply({id},{ok},{value})"));
            }
            Event::UserEvent(UserEvent::Drop(paths, x, y)) => {
                eval(&webview, format!("window.__drop({},{x},{y})", json!(paths)));
            }
            Event::UserEvent(UserEvent::Ipc(body)) => {
                let Ok(msg) = serde_json::from_str::<Value>(&body) else { return };
                let (id, a) = (msg["id"].as_u64().unwrap_or(0), &msg["args"]);
                let s = |k: &str| a[k].as_str().unwrap_or("").to_string();
                let n = |k: &str| a[k].as_u64().unwrap_or(0).min(u16::MAX as u64) as u16;
                let reply = |r: Result<Value, String>| drop(proxy.send_event(UserEvent::Reply(id, r)));
                match msg["cmd"].as_str().unwrap_or("") {
                    "ack" => ptys.out.ack(),
                    "write" => ptys.write(&s("sid"), &s("data")),
                    "resize" => ptys.resize(&s("sid"), n("cols"), n("rows")),
                    "kill" => ptys.kill(&s("sid")),
                    "spawn" => reply(
                        agents::command(&s("agent"), &s("cwd"), a["resume"] == true, &s("prompt"), &s("extra")).and_then(|(cmd, type_in)| {
                            ptys.spawn(&s("sid"), cmd, n("cols"), n("rows"))?;
                            Ok(json!({ "typeIn": type_in }))
                        }),
                    ),
                    "ready" => {
                        // a reloaded page has lost its terminals
                        ptys.kill_all();
                        reply(Ok(boot(work::load_state())));
                        if !shown {
                            shown = true;
                            window.set_visible(true);
                            if test_at.is_none() {
                                window.set_focus();
                            }
                        }
                    }
                    "save" => reply(work::save_state(&a["state"]).map(|_| Value::Null).map_err(|e| e.to_string())),
                    "pickFolder" => {
                        let title = s("title");
                        slow(&proxy, id, move || {
                            Ok(rfd::FileDialog::new().set_title(title).pick_folder().map_or(Value::Null, |p| json!(p.to_string_lossy())))
                        });
                    }
                    "isDir" => reply(Ok(json!(std::path::Path::new(&s("path")).is_dir()))),
                    "gitStatus" => {
                        let cwd = s("cwd");
                        slow(&proxy, id, move || Ok(work::git_status(&cwd)));
                    }
                    "gitDiff" => {
                        let (root, path, untracked) = (s("root"), s("path"), a["untracked"] == true);
                        slow(&proxy, id, move || work::git_diff(&root, &path, untracked).map(Value::String));
                    }
                    "openUrl" => open_external(&s("url")),
                    "attention" => window.request_user_attention(Some(UserAttentionType::Informational)),
                    "background" => {
                        let c = if a["light"] == true { (244, 245, 247, 255) } else { (22, 24, 29, 255) };
                        window.set_theme(Some(if a["light"] == true { tao::window::Theme::Light } else { tao::window::Theme::Dark }));
                        window.set_background_color(Some(c));
                    }
                    "minimize" => window.set_minimized(true),
                    "quit" => {
                        ptys.kill_all();
                        *flow = ControlFlow::Exit;
                    }
                    _ => {}
                }
            }
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                // the second close within a few seconds always quits, even if the page does not answer
                let again = asked_to_close.is_some_and(|t| t.elapsed().as_secs() < 5);
                if ptys.running() == 0 || again {
                    ptys.kill_all();
                    *flow = ControlFlow::Exit;
                } else {
                    asked_to_close = Some(std::time::Instant::now());
                    eval(&webview, format!("window.__closeAsked({})", ptys.running()));
                }
            }
            Event::WindowEvent { event: WindowEvent::Resized(size), .. } => {
                // minimised: ask WebView2 to give memory back
                let now = size.width == 0 || window.is_minimized();
                if now != minimized {
                    minimized = now;
                    let _ = webview.set_memory_usage_level(if now { MemoryUsageLevel::Low } else { MemoryUsageLevel::Normal });
                }
            }
            _ => {}
        }
    });
}
