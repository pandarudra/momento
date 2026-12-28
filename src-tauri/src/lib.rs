use serde_json::{json, Value};
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::UNIX_EPOCH;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, PhysicalPosition, Position, Size,
    State, WindowEvent,
};
use tauri_plugin_dialog::DialogExt;

struct MediaServerState {
    port: u16,
    storage_dir: PathBuf,
}

fn dimensions_for_mode(mode: &str) -> (f64, f64) {
    match mode {
        // Pill size from web/css/playback.css plus room for its shadow and spring overshoot.
        "minimal" => (240.0, 76.0),
        "expanded" => (456.0, 268.0),
        _ => (456.0, 96.0),
    }
}

fn position_island_top_center(win: &tauri::WebviewWindow, logical_w: f64) {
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

fn resolve_storage_dir(app: &AppHandle) -> PathBuf {
    if let Ok(env_dir) = std::env::var("MOMENTO_STORAGE_DIR") {
        let p = PathBuf::from(env_dir);
        let _ = fs::create_dir_all(&p);
        return p;
    }

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.to_path_buf());
        }
    }

    for start in candidates {
        let mut cur = Some(start.as_path());
        for _ in 0..5 {
            if let Some(dir) = cur {
                let st = dir.join("storage");
                if st.is_dir() && (dir.join("web").is_dir() || dir.join("src-tauri").is_dir()) {
                    return st;
                }
                cur = dir.parent();
            }
        }
    }

    let fallback = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("storage");
    let _ = fs::create_dir_all(&fallback);
    fallback
}

fn sanitize_filename(name: &str) -> String {
    let base = name.replace(['/', '\\', '\0'], "_").replace("..", "_");
    let trimmed = base.trim();
    if trimmed.is_empty() {
        "track.mp3".to_string()
    } else {
        trimmed.to_string()
    }
}

fn is_audio_filename(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    [".mp3", ".wav", ".ogg", ".flac", ".m4a", ".aac", ".opus", ".webm"]
        .iter()
        .any(|ext| lower.ends_with(ext))
}

fn slug_id(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut prev_dash = false;
    for ch in input.to_ascii_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            prev_dash = false;
        } else if !prev_dash {
            out.push('-');
            prev_dash = true;
        }
    }
    out.trim_matches('-').to_string()
}

fn track_json_from_storage(storage_dir: &Path, full_path: &Path) -> Option<Value> {
    let rel = full_path.strip_prefix(storage_dir).ok()?;
    let rel_str = rel.to_string_lossy().replace('\\', "/");
    let filename = full_path.file_name()?.to_string_lossy().into_owned();
    let folder = rel
        .parent()
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();
    let id_base = rel_str
        .rsplit_once('.')
        .map(|(stem, _)| stem)
        .unwrap_or(&rel_str);
    let added_at = full_path
        .metadata()
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    Some(json!({
        "id": slug_id(id_base),
        "path": format!("../storage/{rel_str}"),
        "storagePath": format!("storage/{rel_str}"),
        "filename": filename,
        "folder": folder,
        "addedAt": added_at
    }))
}

fn walk_storage_tracks(root: &Path, dir: &Path, out: &mut Vec<Value>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        if path.is_dir() {
            walk_storage_tracks(root, &path, out);
        } else if path.is_file() && is_audio_filename(&name) {
            if let Some(item) = track_json_from_storage(root, &path) {
                out.push(item);
            }
        }
    }
}

fn scan_storage_tracks(storage_dir: &Path) -> Vec<Value> {
    let mut items = Vec::new();
    walk_storage_tracks(storage_dir, storage_dir, &mut items);
    items.sort_by(|a, b| {
        let fa = a.get("filename").and_then(|v| v.as_str()).unwrap_or("");
        let fb = b.get("filename").and_then(|v| v.as_str()).unwrap_or("");
        fa.cmp(fb)
    });
    items
}

fn sync_repo_manifest(storage_dir: &Path, tracks: &[Value]) {
    let Some(repo_root) = storage_dir.parent() else {
        return;
    };
    let manifest_path = repo_root.join("web").join("data").join("library-manifest.json");
    if !manifest_path.exists() {
        return;
    }
    let clean_tracks: Vec<Value> = tracks
        .iter()
        .map(|t| {
            json!({
                "id": t["id"],
                "path": t["path"],
                "filename": t["filename"],
                "folder": t["folder"],
                "addedAt": t["addedAt"]
            })
        })
        .collect();
    let ts_ms = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let payload = json!({
        "generatedAt": ts_ms,
        "source": "../storage",
        "tracks": clean_tracks
    });
    if let Ok(serialized) = serde_json::to_string_pretty(&payload) {
        let _ = fs::write(manifest_path, format!("{serialized}\n"));
    }
}

fn move_file_into_dir(src: &Path, dest_dir: &Path) -> Result<PathBuf, String> {
    fs::create_dir_all(dest_dir).map_err(|e| e.to_string())?;
    let name = src
        .file_name()
        .map(|n| sanitize_filename(&n.to_string_lossy()))
        .ok_or_else(|| "Invalid source filename".to_string())?;
    let dest = dest_dir.join(&name);

    if let (Ok(c_src), Ok(c_dest)) = (fs::canonicalize(src), fs::canonicalize(&dest)) {
        if c_src == c_dest {
            return Ok(dest);
        }
    }

    match fs::rename(src, &dest) {
        Ok(()) => Ok(dest),
        Err(_) => {
            fs::copy(src, &dest).map_err(|e| format!("Failed to copy {}: {e}", src.display()))?;
            fs::remove_file(src)
                .map_err(|e| format!("Copied but failed to remove {}: {e}", src.display()))?;
            Ok(dest)
        }
    }
}

fn move_folder_audio_recursive(src_dir: &Path, dest_dir: &Path, moved: &mut Vec<PathBuf>) -> Result<(), String> {
    let entries = fs::read_dir(src_dir).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        if path.is_dir() {
            let sub_dest = dest_dir.join(sanitize_filename(&name));
            move_folder_audio_recursive(&path, &sub_dest, moved)?;
            let _ = fs::remove_dir(&path);
        } else if path.is_file() && is_audio_filename(&name) {
            let dest = move_file_into_dir(&path, dest_dir)?;
            moved.push(dest);
        }
    }
    Ok(())
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
            if let Ok(val) = u8::from_str_radix(hex, 16) {
                out.push(val);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn mime_for_path(path: &str, fallback: &str) -> &'static str {
    let lower = path.to_ascii_lowercase();
    if lower.ends_with(".mp3") {
        "audio/mpeg"
    } else if lower.ends_with(".wav") {
        "audio/wav"
    } else if lower.ends_with(".ogg") || lower.ends_with(".opus") {
        "audio/ogg"
    } else if lower.ends_with(".flac") {
        "audio/flac"
    } else if lower.ends_with(".m4a") || lower.ends_with(".aac") {
        "audio/mp4"
    } else if lower.ends_with(".webm") {
        "audio/webm"
    } else if fallback.starts_with("audio/") {
        "audio/mpeg"
    } else {
        "application/octet-stream"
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

fn send_slice_response(
    stream: &mut TcpStream,
    method: &str,
    content_type: &str,
    range_header: Option<String>,
    bytes: &[u8],
) {
    let total_len = bytes.len();
    if let Some(range_val) = range_header {
        if let Some((start, end)) = parse_range_header(&range_val, total_len) {
            let chunk_len = end - start + 1;
            let header = format!(
                "HTTP/1.1 206 Partial Content\r\nContent-Type: {content_type}\r\nContent-Length: {chunk_len}\r\nContent-Range: bytes {start}-{end}/{total_len}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n"
            );
            if stream.write_all(header.as_bytes()).is_ok() && method == "GET" {
                let _ = stream.write_all(&bytes[start..=end]);
            }
            return;
        }
    }

    let header = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {total_len}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n"
    );
    if stream.write_all(header.as_bytes()).is_ok() && method == "GET" {
        let _ = stream.write_all(bytes);
    }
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

fn handle_media_connection(mut stream: TcpStream, app: &AppHandle, storage_dir: &Path) {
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

    let path_only = raw_target.split('?').next().unwrap_or("/");
    let decoded = percent_decode(path_only);
    let clean_path = decoded.trim_start_matches('/').trim_start_matches("./");

    if clean_path.contains("..") || !clean_path.starts_with("storage/") {
        let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n");
        return;
    }

    if let Some(rel) = clean_path.strip_prefix("storage/") {
        let disk_path = storage_dir.join(rel);
        if disk_path.is_file() {
            if let Ok(file) = File::open(&disk_path) {
                let mime = mime_for_path(clean_path, "audio/mpeg");
                send_file_response(&mut stream, method, mime, range_header, file);
                return;
            }
        }
    }

    let asset = match app.asset_resolver().get(clean_path.to_string()) {
        Some(a) => a,
        None => {
            let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n");
            return;
        }
    };

    let content_type = mime_for_path(clean_path, &asset.mime_type);
    send_slice_response(&mut stream, method, content_type, range_header, &asset.bytes);
}

fn spawn_media_server(app: AppHandle, storage_dir: PathBuf) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").expect("failed to bind local media server");
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);

    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let app_clone = app.clone();
            let dir_clone = storage_dir.clone();
            thread::spawn(move || {
                handle_media_connection(stream, &app_clone, &dir_clone);
            });
        }
    });

    port
}

#[tauri::command]
fn get_media_base_url(state: State<'_, MediaServerState>) -> String {
    format!("http://127.0.0.1:{}", state.port)
}

#[tauri::command]
fn list_storage_tracks(state: State<'_, MediaServerState>) -> Vec<Value> {
    scan_storage_tracks(&state.storage_dir)
}

#[tauri::command]
fn save_to_storage(state: State<'_, MediaServerState>, filename: String, bytes: Vec<u8>) -> Result<Value, String> {
    let safe_name = sanitize_filename(&filename);
    if !is_audio_filename(&safe_name) {
        return Err("Unsupported audio file format".to_string());
    }
    fs::create_dir_all(&state.storage_dir).map_err(|e| e.to_string())?;
    let target = state.storage_dir.join(&safe_name);
    fs::write(&target, &bytes).map_err(|e| e.to_string())?;

    let all = scan_storage_tracks(&state.storage_dir);
    sync_repo_manifest(&state.storage_dir, &all);

    track_json_from_storage(&state.storage_dir, &target)
        .ok_or_else(|| "Failed to index saved track".to_string())
}

#[tauri::command]
async fn pick_and_move_music_files(
    app: AppHandle,
    state: State<'_, MediaServerState>,
) -> Result<Vec<Value>, String> {
    let storage_dir = state.storage_dir.clone();
    let app_for_dialog = app.clone();

    let picked = tauri::async_runtime::spawn_blocking(move || {
        app_for_dialog
            .dialog()
            .file()
            .add_filter(
                "Audio Files",
                &["mp3", "wav", "ogg", "flac", "m4a", "aac", "opus", "webm"],
            )
            .blocking_pick_files()
    })
    .await
    .map_err(|e| e.to_string())?;

    let Some(paths) = picked else {
        return Ok(Vec::new());
    };

    let mut moved_tracks = Vec::new();
    for fp in paths {
        let Ok(src) = fp.into_path() else { continue };
        let name = src
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        if !is_audio_filename(&name) {
            continue;
        }
        let dest = move_file_into_dir(&src, &storage_dir)?;
        if let Some(item) = track_json_from_storage(&storage_dir, &dest) {
            moved_tracks.push(item);
        }
    }

    if !moved_tracks.is_empty() {
        let all = scan_storage_tracks(&storage_dir);
        sync_repo_manifest(&storage_dir, &all);
    }

    Ok(moved_tracks)
}

#[tauri::command]
async fn pick_and_move_music_folder(
    app: AppHandle,
    state: State<'_, MediaServerState>,
) -> Result<Vec<Value>, String> {
    let storage_dir = state.storage_dir.clone();
    let app_for_dialog = app.clone();

    let picked = tauri::async_runtime::spawn_blocking(move || {
        app_for_dialog.dialog().file().blocking_pick_folder()
    })
    .await
    .map_err(|e| e.to_string())?;

    let Some(fp) = picked else {
        return Ok(Vec::new());
    };
    let src_dir = fp.into_path().map_err(|e| e.to_string())?;
    if !src_dir.is_dir() {
        return Ok(Vec::new());
    }

    // If user selected storage/ itself, just re-scan cleanly
    if let (Ok(c_src), Ok(c_st)) = (fs::canonicalize(&src_dir), fs::canonicalize(&storage_dir)) {
        if c_src == c_st {
            return Ok(scan_storage_tracks(&storage_dir));
        }
    }

    let folder_name = src_dir
        .file_name()
        .map(|n| sanitize_filename(&n.to_string_lossy()))
        .unwrap_or_else(|| "Imported".to_string());
    let dest_dir = storage_dir.join(folder_name);

    let mut moved_paths = Vec::new();
    move_folder_audio_recursive(&src_dir, &dest_dir, &mut moved_paths)?;
    let _ = fs::remove_dir(&src_dir);

    let moved_tracks: Vec<Value> = moved_paths
        .iter()
        .filter_map(|p| track_json_from_storage(&storage_dir, p))
        .collect();

    if !moved_tracks.is_empty() {
        let all = scan_storage_tracks(&storage_dir);
        sync_repo_manifest(&storage_dir, &all);
    }

    Ok(moved_tracks)
}

#[tauri::command]
fn show_island(app: AppHandle, mode: Option<String>, reposition: Option<bool>) -> Result<(), String> {
    let win = app
        .get_webview_window("island")
        .ok_or_else(|| "Island window not found".to_string())?;
    let m = mode.as_deref().unwrap_or("compact");
    let (w, h) = dimensions_for_mode(m);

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
        let _ = win.unminimize();
        let _ = win.show();
        win.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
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

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let storage_dir = resolve_storage_dir(app.handle());
            let port = spawn_media_server(app.handle().clone(), storage_dir.clone());
            app.manage(MediaServerState { port, storage_dir });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_media_base_url,
            list_storage_tracks,
            save_to_storage,
            pick_and_move_music_files,
            pick_and_move_music_folder,
            show_island,
            hide_island,
            focus_main,
            sync_island_state,
            island_action
        ])
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { .. } = event {
                    window.app_handle().exit(0);
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Momento desktop application");
}
