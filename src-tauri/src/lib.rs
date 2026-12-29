mod library;

use library::{Library, LibraryView, Nudge, Summary};
use serde_json::Value;
use std::collections::hash_map::RandomState;
use std::fs::File;
use std::hash::{BuildHasher, Hasher};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{
    AppHandle, DragDropEvent, Emitter, LogicalPosition, LogicalSize, Manager, PhysicalPosition,
    Position, Size, State, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder};

struct Momento {
    library: Arc<Library>,
    /// Where songs are played from: `http://127.0.0.1:<port>/<secret>/<song id>`.
    media: String,
    nudge: Mutex<Sender<Nudge>>,
    /// Closing the window leaves the island behind instead of quitting.
    stays: AtomicBool,
}

impl Momento {
    fn nudge(&self, what: Nudge) {
        let _ = self.nudge.lock().unwrap().send(what);
    }
}

fn dimensions_for_mode(mode: &str) -> (f64, f64) {
    match mode {
        // Pill size from web/css/playback.css plus room for its spring overshoot.
        "minimal" => (240.0, 52.0),
        "expanded" => (456.0, 256.0),
        _ => (456.0, 72.0),
    }
}

fn position_island_top_center(win: &WebviewWindow, logical_w: f64) {
    if let Ok(Some(monitor)) = win.primary_monitor() {
        let scale = monitor.scale_factor();
        let mon_pos = monitor.position();
        let mon_size = monitor.size();
        let phys_w = (logical_w * scale) as i32;
        let x = mon_pos.x + ((mon_size.width as i32 - phys_w) / 2);
        let y = mon_pos.y + (36.0 * scale) as i32;
        let _ = win.set_position(Position::Physical(PhysicalPosition::new(x, y)));
    } else {
        let _ = win.set_position(Position::Logical(LogicalPosition::new(480.0, 36.0)));
    }
}

/// Where versions before the library database kept songs. They are linked in place, once.
fn legacy_folders(app: &AppHandle) -> Vec<PathBuf> {
    app.path().app_data_dir().and_then(|d| d.join("storage").canonicalize().map_err(Into::into)).into_iter().collect()
}

/// Everywhere a song could have been moved to: the home folder, then other drives.
fn search_roots(app: &AppHandle) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = [app.path().audio_dir(), app.path().download_dir(), app.path().home_dir()]
        .into_iter()
        .flatten()
        .collect();
    if cfg!(windows) {
        roots.extend((b'D'..=b'Z').map(|c| PathBuf::from(format!("{}:\\", c as char))));
    } else {
        roots.extend(["/media", "/run/media", "/mnt", "/Volumes"].map(PathBuf::from));
    }
    roots.retain(|r| r.is_dir());
    roots
}

fn mime_for_path(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" | "opus" => "audio/ogg",
        "flac" => "audio/flac",
        "m4a" | "aac" => "audio/mp4",
        "webm" => "audio/webm",
        _ => "application/octet-stream",
    }
}

fn parse_range_header(range_val: &str, total_len: usize) -> Option<(usize, usize)> {
    let spec = range_val.strip_prefix("bytes=")?;
    let (start_s, end_s) = spec.split_once('-')?;
    if total_len == 0 {
        return None;
    }
    if start_s.is_empty() {
        let suffix: usize = end_s.trim().parse().ok()?;
        let take = suffix.min(total_len);
        return Some((total_len - take, total_len - 1));
    }
    let start: usize = start_s.trim().parse().ok()?;
    if start >= total_len {
        return None;
    }
    let end = if end_s.trim().is_empty() {
        total_len - 1
    } else {
        end_s.trim().parse::<usize>().ok()?.min(total_len - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

fn send_file_response(
    stream: &mut TcpStream,
    method: &str,
    content_type: &str,
    range_header: Option<String>,
    mut file: File,
) {
    let total_len = file.metadata().map(|m| m.len() as usize).unwrap_or(0);
    let (status, start, end) = if let Some(range_val) = range_header {
        if let Some((s, e)) = parse_range_header(&range_val, total_len) {
            (206, s, e)
        } else {
            (200, 0, total_len.saturating_sub(1))
        }
    } else {
        (200, 0, total_len.saturating_sub(1))
    };

    let chunk_len = if total_len == 0 { 0 } else { end - start + 1 };
    let header = if status == 206 {
        format!(
            "HTTP/1.1 206 Partial Content\r\nContent-Type: {content_type}\r\nContent-Length: {chunk_len}\r\nContent-Range: bytes {start}-{end}/{total_len}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n"
        )
    } else {
        format!(
            "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {total_len}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n"
        )
    };

    if stream.write_all(header.as_bytes()).is_err() || method != "GET" || chunk_len == 0 {
        return;
    }

    if file.seek(SeekFrom::Start(start as u64)).is_err() {
        return;
    }

    let mut remaining = chunk_len;
    let mut buf = [0u8; 65536];
    while remaining > 0 {
        let to_read = remaining.min(buf.len());
        match file.read(&mut buf[..to_read]) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                if stream.write_all(&buf[..n]).is_err() {
                    break;
                }
                remaining -= n;
            }
        }
    }
}

fn handle_media_connection(mut stream: TcpStream, secret: &str, library: &Library) {
    let _ = stream.set_nodelay(true);
    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    });

    let mut request_line = String::new();
    if reader.read_line(&mut request_line).unwrap_or(0) == 0 {
        return;
    }
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_target = parts.next().unwrap_or("/");

    let mut range_header: Option<String> = None;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 {
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            if k.eq_ignore_ascii_case("range") {
                range_header = Some(v.trim().to_string());
            }
        }
    }

    if method == "OPTIONS" {
        let _ = stream.write_all(
            b"HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: Range\r\nConnection: close\r\n\r\n",
        );
        return;
    }

    if method != "GET" && method != "HEAD" {
        let _ = stream.write_all(b"HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\n\r\n");
        return;
    }

    let target = raw_target.split('?').next().unwrap_or("/");
    if target == "/youtube" {
        // YouTube refuses to play inside a tauri:// page, so its player gets a page here. See web/youtube.html.
        let page = include_str!("../../web/youtube.html");
        let _ = write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}",
            page.len()
        );
        return;
    }

    // Only songs in the library are served, and only to someone who knows this launch's secret, so
    // other programs and web pages cannot read files through this port.
    let song = target
        .trim_start_matches('/')
        .split_once('/')
        .filter(|(given, _)| *given == secret)
        .and_then(|(_, id)| library.path_of(id));
    match song.and_then(|path| Some((File::open(&path).ok()?, mime_for_path(&path)))) {
        Some((file, mime)) => send_file_response(&mut stream, method, mime, range_header, file),
        None => {
            let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n");
        }
    }
}

/// 128 bits from the operating system's randomness, by way of the standard library's hash seeds.
fn random_secret() -> String {
    (0..2).map(|_| format!("{:016x}", RandomState::new().build_hasher().finish())).collect()
}

fn spawn_media_server(library: Arc<Library>) -> std::io::Result<String> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let secret = random_secret();
    let base = format!("http://{}/{secret}", listener.local_addr()?);
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let (library, secret) = (library.clone(), secret.clone());
            thread::spawn(move || handle_media_connection(stream, &secret, &library));
        }
    });
    Ok(base)
}

#[derive(serde::Serialize)]
struct LibraryReply {
    media: String,
    #[serde(flatten)]
    library: LibraryView,
}

#[tauri::command]
fn get_library(state: State<'_, Momento>) -> LibraryReply {
    LibraryReply { media: state.media.clone(), library: state.library.view() }
}

/// Runs slow work (dialogs, reading disks) away from the window's thread.
async fn aside<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| e.to_string())?
}

fn dialog(caller: &WebviewWindow, title: &str) -> FileDialogBuilder<tauri::Wry> {
    let dialog = caller.dialog().file().set_parent(caller).set_title(title);
    match caller.path().audio_dir() {
        Ok(music) if music.is_dir() => dialog.set_directory(music),
        _ => dialog,
    }
}

fn song_dialog(caller: &WebviewWindow, title: &str) -> FileDialogBuilder<tauri::Wry> {
    dialog(caller, title).add_filter("Songs", &library::EXTENSIONS)
}

/// Links whatever the person picks. `None` means they closed the dialog.
#[tauri::command]
async fn add_music(caller: WebviewWindow, state: State<'_, Momento>, folder: bool) -> Result<Option<Summary>, String> {
    let library = state.library.clone();
    let summary = aside(move || {
        let picked = if folder {
            dialog(&caller, "Add a music folder").blocking_pick_folders()
        } else {
            song_dialog(&caller, "Add songs").blocking_pick_files()
        };
        let Some(picked) = picked else { return Ok(None) };
        library.add(picked.into_iter().filter_map(|p| p.into_path().ok()).collect()).map(Some)
    })
    .await?;
    state.nudge(Nudge::Look); // so the new places are watched
    Ok(summary)
}

/// Lets the person point at a song that could not be found. Returns false if they closed the dialog.
#[tauri::command]
async fn locate_song(caller: WebviewWindow, state: State<'_, Momento>, id: String) -> Result<bool, String> {
    let library = state.library.clone();
    let done = aside(move || {
        let picked = song_dialog(&caller, "Find this song").blocking_pick_file().and_then(|p| p.into_path().ok());
        picked.map_or(Ok(false), |path| library.locate(&id, path).map(|_| true))
    })
    .await?;
    state.nudge(Nudge::Look);
    Ok(done)
}

#[tauri::command]
async fn remove_song(state: State<'_, Momento>, id: String) -> Result<(), String> {
    let library = state.library.clone();
    aside(move || library.remove_track(&id)).await
}

#[tauri::command]
async fn remove_folder(state: State<'_, Momento>, path: String) -> Result<(), String> {
    let library = state.library.clone();
    aside(move || library.remove_folder(&path)).await?;
    state.nudge(Nudge::Look);
    Ok(())
}

/// Checks every link now and searches again for lost songs. Ends with a `library-changed` event.
#[tauri::command]
fn check_library(state: State<'_, Momento>) {
    state.nudge(Nudge::Search);
}

/// Opens the file manager at a song or linked folder. Takes only things that are in the library.
#[tauri::command]
fn show_in_folder(state: State<'_, Momento>, id: Option<String>, folder: Option<String>) -> Result<(), String> {
    let path = match (id, folder) {
        (Some(id), _) => state.library.path_of(&id),
        (_, Some(folder)) if state.library.has_folder(&folder) => Some(PathBuf::from(folder)),
        _ => None,
    };
    let path = path.filter(|p| p.exists()).ok_or("That is not where it used to be.")?;
    let mut command;
    if cfg!(target_os = "windows") {
        command = std::process::Command::new("explorer");
        if path.is_file() {
            command.arg("/select,");
        }
        command.arg(&path);
    } else if cfg!(target_os = "macos") {
        command = std::process::Command::new("open");
        if path.is_file() {
            command.arg("-R");
        }
        command.arg(&path);
    } else {
        // There is no common way to select a file on Linux, so open the folder it is in.
        command = std::process::Command::new("xdg-open");
        command.arg(if path.is_file() { path.parent().unwrap_or(&path) } else { &path });
    }
    let mut child = command.spawn().map_err(|e| format!("Could not open the file manager: {e}"))?;
    thread::spawn(move || child.wait());
    Ok(())
}

fn window_from_config<'a>(app: &'a AppHandle, label: &str) -> tauri::Result<WebviewWindowBuilder<'a, tauri::Wry, AppHandle>> {
    let config = app.config().app.windows.iter().find(|w| w.label == label).expect("window config");
    WebviewWindowBuilder::from_config(app, config)
}

/// The island gets its window, and the browser process behind it, the first time it is shown.
fn island_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(win) = app.get_webview_window("island") {
        return Ok(win);
    }
    let built = window_from_config(app, "island").and_then(|b| b.build());
    // Two requests can arrive together. The one that loses uses the winner's window.
    built.or_else(|e| app.get_webview_window("island").ok_or(e.to_string()))
}

// Async because building a window from an ordinary command locks up on Windows.
#[tauri::command]
async fn show_island(
    app: AppHandle,
    caller: WebviewWindow,
    mode: Option<String>,
    reposition: Option<bool>,
    dpr: Option<f64>,
) -> Result<(), String> {
    let win = island_window(&app)?;
    let m = mode.as_deref().unwrap_or("compact");
    let (w, h) = dimensions_for_mode(m);
    // The desktop's text-size setting zooms the page but not the window. The caller's
    // devicePixelRatio includes that zoom and the window's own scale does not.
    let zoom = (dpr.unwrap_or(1.0) / caller.scale_factor().unwrap_or(1.0)).clamp(0.5, 4.0);
    let (w, h) = ((w * zoom).ceil(), (h * zoom).ceil());

    let size = Size::Logical(LogicalSize::new(w, h));
    let _ = win.set_min_size::<Size>(None);
    let _ = win.set_max_size::<Size>(None);
    let before = win.outer_position().ok().zip(win.outer_size().ok());
    let _ = win.set_size(size);
    if reposition.unwrap_or(false) || !win.is_visible().unwrap_or(false) {
        position_island_top_center(&win, w);
    } else if let Some((pos, old)) = before {
        // Keep the pill's centre still when the width changes, wherever it was dragged to.
        let new_w = (w * win.scale_factor().unwrap_or(1.0)) as i32;
        let shift = (old.width as i32 - new_w) / 2;
        if shift != 0 {
            let _ = win.set_position(Position::Physical(PhysicalPosition::new(pos.x + shift, pos.y)));
        }
    }
    let _ = win.set_always_on_top(true);
    win.show().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn hide_island(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("island") {
        win.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn focus_main(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        // GNOME ignores requests to restore a minimized window, so put it up afresh instead.
        if cfg!(target_os = "linux") && win.is_minimized().unwrap_or(false) {
            let _ = win.hide();
        }
        let was_closed = !win.is_visible().unwrap_or(true);
        let _ = win.unminimize();
        let _ = win.show();
        let _ = app.emit_to("main", "momento://window-opened", ());
        win.set_focus().map_err(|e| e.to_string())?;
        if was_closed && cfg!(target_os = "linux") {
            // GNOME ignores the first request while the window is still being put on screen.
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(250));
                let _ = win.set_focus();
            });
        }
    }
    Ok(())
}

#[tauri::command]
fn set_stays(state: State<Momento>, on: bool) {
    state.stays.store(on, Ordering::Relaxed);
}

/// The island is up, so the window can go.
#[tauri::command]
fn hide_main(app: AppHandle, state: State<Momento>) -> Result<(), String> {
    state.stays.store(true, Ordering::Relaxed);
    match app.get_webview_window("main") {
        Some(win) => win.hide().map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
fn sync_island_state(app: AppHandle, payload: Value) -> Result<(), String> {
    app.emit_to("island", "momento://island-state", payload)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn island_action(app: AppHandle, payload: Value) -> Result<(), String> {
    app.emit_to("main", "momento://island-action", payload)
        .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Wayland does not let a window place itself or stay on top, which is the whole point of the
    // island, so use XWayland when it is there. Set GDK_BACKEND=wayland to opt out.
    #[cfg(target_os = "linux")]
    if std::env::var_os("GDK_BACKEND").is_none() && std::env::var_os("DISPLAY").is_some() {
        std::env::set_var("GDK_BACKEND", "x11");
    }
    // YouTube prefers AV1, which some graphics drivers claim to decode and then fail at, leaving the
    // video stuck. It is shown small, so decoding it in software is cheap.
    #[cfg(target_os = "linux")]
    if std::env::var_os("GST_PLUGIN_FEATURE_RANK").is_none() {
        let decoders = ["vaav1dec", "vaapiav1dec", "qsvav1dec", "msdkav1dec", "nvav1dec"];
        std::env::set_var("GST_PLUGIN_FEATURE_RANK", decoders.map(|d| format!("{d}:NONE")).join(","));
    }

    tauri::Builder::default()
        // Must be first. A second launch brings the first window forward instead.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            let _ = focus_main(app.clone());
        }))
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let file = app.path().app_data_dir()?.join("library.json");
            let library = Arc::new(Library::open(file, search_roots(&handle), legacy_folders(&handle)));
            let media = spawn_media_server(library.clone())?;
            let nudge = library::keep_in_step(library.clone(), move || {
                let _ = handle.emit_to("main", "momento://library-changed", ());
            });
            let _ = nudge.send(Nudge::Look); // catch up with moves made while the app was closed
            app.manage(Momento { library, media, nudge: Mutex::new(nudge), stays: AtomicBool::new(false) });

            // The page draws its own title bar (web/js/components/window-bar.js). macOS keeps its
            // native buttons over the page, set in tauri.conf.json.
            let window = window_from_config(app.handle(), "main")?
                .initialization_script_for_all_frames(include_str!("low-data.js"));
            #[cfg(not(target_os = "macos"))]
            let window = window.decorations(false);
            #[cfg(target_os = "linux")]
            let window = window.transparent(true); // for the rounded corners
            window.build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_library,
            add_music,
            locate_song,
            remove_song,
            remove_folder,
            check_library,
            show_in_folder,
            show_island,
            hide_island,
            focus_main,
            set_stays,
            hide_main,
            quit,
            sync_island_state,
            island_action
        ])
        .on_window_event(|window, event| {
            let app = window.app_handle().clone();
            if window.label() != "main" {
                // Alt+F4 would destroy the island for good. Treat it as its Hide button.
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                    let _ = island_action(app, serde_json::json!({ "type": "closed" }));
                }
                return;
            }
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    // Cleared here and set again by hide_main, so if the page is stuck a second
                    // click still quits.
                    let stays = app.try_state::<Momento>().is_some_and(|s| s.stays.swap(false, Ordering::Relaxed));
                    if stays && app.emit_to("main", "momento://window-closing", ()).is_ok() {
                        api.prevent_close();
                    } else {
                        app.exit(0);
                    }
                }
                WindowEvent::Focused(true) => {
                    if let Some(state) = app.try_state::<Momento>() {
                        state.nudge(Nudge::Look);
                    }
                }
                // The webview never sees dropped files, only the window does.
                WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) => {
                    let paths = paths.clone();
                    thread::spawn(move || {
                        let state = app.state::<Momento>();
                        let reply = match state.library.add(paths) {
                            Ok(summary) => serde_json::json!(summary),
                            Err(message) => serde_json::json!({ "error": message }),
                        };
                        let _ = app.emit_to("main", "momento://music-dropped", reply);
                        state.nudge(Nudge::Look);
                    });
                }
                _ => {}
            }
        })
        .build(tauri::generate_context!())
        .expect("error while running Momento desktop application")
        .run(|_app, _event| {
            // Clicking the Dock icon brings a closed window back.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                let _ = focus_main(_app.clone());
            }
        });
}
