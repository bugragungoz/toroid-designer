//! Tauri shell. All calculations go through `toroid_core::api::dispatch`;
//! this layer only adds file-system access (user data folder, project files, exports).

use base64::Engine;
use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{Emitter, Manager};
use toroid_core::Library;

/// Project file given on the command line at start-up (double-click on a `.toroid` file).
struct StartupFile(Mutex<Option<String>>);

/// First argument that names a project file; relative paths are resolved against `cwd`.
fn project_arg(args: &[String], cwd: &Path) -> Option<String> {
    args.iter()
        .find(|a| {
            let l = a.to_ascii_lowercase();
            l.ends_with(".toroid") || l.ends_with(".toroid.json")
        })
        .map(|a| {
            let p = PathBuf::from(a);
            if p.is_relative() { cwd.join(p) } else { p }.display().to_string()
        })
}

/// Runs one engine command on a worker thread.
#[tauri::command]
async fn call(cmd: String, args: Value) -> Result<Value, String> {
    toroid_core::api::dispatch(&cmd, &args)
}

#[derive(Serialize)]
struct LibraryInfo {
    library: Library,
    dirs: Vec<String>,
}

fn user_data_dirs(app: &tauri::AppHandle) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    // Portable: ./data next to the executable.
    if let Ok(exe) = std::env::current_exe() {
        if let Some(p) = exe.parent() {
            dirs.push(p.join("data"));
        }
    }
    // Per-user application data folder.
    if let Ok(p) = app.path().app_data_dir() {
        dirs.push(p.join("data"));
    }
    dirs
}

fn read_json_files(dir: &Path) -> Vec<(String, String)> {
    let mut out = Vec::new();
    if let Ok(rd) = std::fs::read_dir(dir) {
        let mut paths: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
        paths.sort();
        for p in paths {
            if p.extension().and_then(|e| e.to_str()) == Some("json") {
                if let Ok(t) = std::fs::read_to_string(&p) {
                    out.push((p.display().to_string(), t));
                }
            }
        }
    }
    out
}

/// Built-in library plus JSON files from the user data folders
/// (`<dir>/materials/*.json`, `<dir>/cores/*.json`); same id replaces built-in.
#[tauri::command]
fn load_library(app: tauri::AppHandle) -> LibraryInfo {
    let mut lib = Library::builtin_files();
    let dirs = user_data_dirs(&app);
    for d in &dirs {
        for (path, text) in read_json_files(&d.join("materials")) {
            lib.add_material_json(&text, &path);
        }
        for (path, text) in read_json_files(&d.join("cores")) {
            lib.add_core_json(&text, &path);
        }
    }
    // After the user files, so a user core without its own AL tolerance takes its material's.
    lib.finish();
    LibraryInfo { library: lib, dirs: dirs.iter().map(|d| d.display().to_string()).collect() }
}

/// Creates the per-user data folder (with the built-in files as templates) and opens it.
#[tauri::command]
fn open_data_dir(app: tauri::AppHandle) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("data");
    for sub in ["materials", "cores"] {
        std::fs::create_dir_all(dir.join(sub)).map_err(|e| e.to_string())?;
    }
    let readme = dir.join("README.txt");
    if !readme.exists() {
        let text = "Add material JSON files to ./materials and core JSON files to ./cores.\r\n\
                    A file with the same id as a built-in entry replaces it.\r\n\
                    Templates of the built-in data are in ./templates.\r\n\
                    Use 'Reload library' in the Data tab after editing.\r\n";
        let _ = std::fs::write(&readme, text);
        let tpl = dir.join("templates");
        let _ = std::fs::create_dir_all(&tpl);
        for (i, s) in toroid_core::library::BUILTIN_MATERIALS.iter().enumerate() {
            let _ = std::fs::write(tpl.join(format!("material-{i}.json")), s);
        }
        for (i, s) in toroid_core::library::BUILTIN_CORES.iter().enumerate() {
            let _ = std::fs::write(tpl.join(format!("core-{i}.json")), s);
        }
    }
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("explorer").arg(&dir).spawn();
    }
    Ok(dir.display().to_string())
}

fn decode(text: Option<String>, data: Option<String>) -> Result<Vec<u8>, String> {
    match (text, data) {
        (Some(t), _) => Ok(t.into_bytes()),
        (None, Some(d)) => base64::engine::general_purpose::STANDARD.decode(d).map_err(|e| e.to_string()),
        (None, None) => Err("nothing to write".into()),
    }
}

/// File types the app opens (project files).
const READ_EXTS: [&str; 2] = ["toroid", "json"];
/// File types the app writes (project files and exports). A path of another type is refused,
/// so the file commands cannot be used to drop programs or scripts on the disk.
const WRITE_EXTS: [&str; 7] = ["toroid", "json", "svg", "png", "csv", "html", "htm"];

/// Lower-case extension of `path`, '' when it has none.
fn ext_of(path: &Path) -> String {
    path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase()
}

fn check_ext(path: &Path, allowed: &[&str]) -> Result<(), String> {
    if allowed.contains(&ext_of(path).as_str()) {
        Ok(())
    } else {
        Err(format!("{}: only .{} files are allowed here", path.display(), allowed.join(", .")))
    }
}

/// `name` without path parts, Windows-reserved characters or a leading dot.
fn clean_name(name: &str) -> String {
    let n: String = name
        .chars()
        .map(|c| if c.is_control() || r#"<>:"/\|?*"#.contains(c) { '-' } else { c })
        .collect();
    let n = n.trim().trim_start_matches('.').to_string();
    if n.is_empty() { "export".into() } else { n }
}

/// First free path: `name.ext`, then `name-2.ext`, `name-3.ext`, ...
fn free_path(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let (stem, ext) = match name.rfind('.') {
        Some(i) => (&name[..i], &name[i..]),
        None => (name, ""),
    };
    (2..)
        .map(|i| dir.join(format!("{stem}-{i}{ext}")))
        .find(|p| !p.exists())
        .expect("unbounded")
}

/// Writes a file chosen in the save dialog.
#[tauri::command]
fn save_path(path: String, text: Option<String>, data: Option<String>) -> Result<(), String> {
    check_ext(Path::new(&path), &WRITE_EXTS)?;
    let bytes = decode(text, data)?;
    std::fs::write(&path, bytes).map_err(|e| format!("{path}: {e}"))
}

/// One-click export: writes into `dir` (created if missing) and never overwrites.
#[tauri::command]
fn save_in_dir(dir: String, name: String, text: Option<String>, data: Option<String>) -> Result<String, String> {
    let name = clean_name(&name);
    check_ext(Path::new(&name), &WRITE_EXTS)?;
    let bytes = decode(text, data)?;
    let dir = PathBuf::from(dir);
    std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let path = free_path(&dir, &name);
    std::fs::write(&path, bytes).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(path.display().to_string())
}

/// Reads a project file (text, at most 20 MB).
#[tauri::command]
fn read_text(path: String) -> Result<String, String> {
    check_ext(Path::new(&path), &READ_EXTS)?;
    let meta = std::fs::metadata(&path).map_err(|e| format!("{path}: {e}"))?;
    if !meta.is_file() {
        return Err(format!("{path}: not a file"));
    }
    if meta.len() > 20 * 1024 * 1024 {
        return Err(format!("{path}: file is larger than 20 MB"));
    }
    std::fs::read_to_string(&path).map_err(|e| format!("{path}: {e}"))
}

/// The project file the app was started with, once.
#[tauri::command]
fn startup_file(state: tauri::State<StartupFile>) -> Option<String> {
    state.0.lock().ok().and_then(|mut g| g.take())
}

#[tauri::command]
fn set_window_title(app: tauri::AppHandle, title: String) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("main") {
        w.set_title(&title).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Opens an exported file (report, image, table) with its default program.
/// Only document types the app writes itself are accepted.
#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    if !["html", "htm", "svg", "png", "csv"].contains(&ext.as_str()) {
        return Err(format!("{path}: not an exported document"));
    }
    if !p.is_file() {
        return Err(format!("{path}: not found"));
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer").arg(&path).spawn().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Opens a GitHub page of the project (About dialog, update check) in the default browser.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    let ok = url.starts_with("https://github.com/")
        && url.len() < 300
        && !url.chars().any(|c| c.is_whitespace() || c.is_control() || "\"<>^`{|}".contains(c));
    if !ok {
        return Err(format!("{url}: not a GitHub link"));
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer").arg(&url).spawn().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn open_folder(dir: String) -> Result<(), String> {
    std::fs::create_dir_all(&dir).map_err(|e| format!("{dir}: {e}"))?;
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer").arg(&dir).spawn().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Windows 11: paints the title bar in the colours of the app theme (caption, text and hairline
/// border) instead of the system accent colour. Older Windows ignores these attributes.
#[cfg(windows)]
fn style_title_bar(window: &tauri::WebviewWindow, theme: &str) {
    use windows_sys::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR,
        DWMWA_USE_IMMERSIVE_DARK_MODE,
    };
    let Ok(hwnd) = window.hwnd() else { return };
    let hwnd = hwnd.0 as _;
    // COLORREF is 0x00BBGGRR. Dark mode also gives light caption-button glyphs.
    let (caption, text, border, dark): (u32, u32, u32, i32) = match theme {
        // #f6f3ee paper, #131110 text, #e0ddd8 hairline
        "bugra-light" => (0x00EE_F3F6, 0x0010_1113, 0x00D8_DDE0, 0),
        // #0d0e10, #e6e6e6, #26292e
        "mono" => (0x0010_0E0D, 0x00E6_E6E6, 0x002E_2926, 1),
        // Bugra dark: #131110 warm black, #f4f1ec text, #2a2724 hairline
        _ => (0x0010_1113, 0x00EC_F1F4, 0x0024_272A, 1),
    };
    unsafe {
        let set = |attr: i32, v: *const core::ffi::c_void, n: u32| DwmSetWindowAttribute(hwnd, attr as u32, v, n);
        set(DWMWA_USE_IMMERSIVE_DARK_MODE as i32, &dark as *const i32 as _, 4);
        set(DWMWA_CAPTION_COLOR as i32, &caption as *const u32 as _, 4);
        set(DWMWA_TEXT_COLOR as i32, &text as *const u32 as _, 4);
        set(DWMWA_BORDER_COLOR as i32, &border as *const u32 as _, 4);
    }
}

/// Title bar colours for the app theme ('bugra', 'bugra-light' or 'mono').
#[tauri::command]
fn set_title_bar_theme(app: tauri::AppHandle, theme: String) {
    #[cfg(windows)]
    if let Some(w) = app.get_webview_window("main") {
        style_title_bar(&w, &theme);
    }
    #[cfg(not(windows))]
    let _ = (app, theme);
}

/// Fits the window into the work area of its monitor (the screen without the taskbar) when it is
/// larger or lies partly outside: the default 1480 x 940 does not fit a 1080p screen at 125 %
/// scaling, and a size saved on a larger monitor may not fit the current one. A maximized or
/// full-screen window is left as it is.
fn fit_to_work_area(w: &tauri::WebviewWindow) {
    use tauri::{PhysicalPosition, PhysicalSize};
    if w.is_maximized().unwrap_or(false) || w.is_fullscreen().unwrap_or(false) {
        return;
    }
    let monitor = match w.current_monitor() {
        Ok(Some(m)) => m,
        _ => match w.primary_monitor() {
            Ok(Some(m)) => m,
            _ => return,
        },
    };
    let area = *monitor.work_area();
    let (Ok(pos), Ok(outer), Ok(inner)) = (w.outer_position(), w.outer_size(), w.inner_size()) else {
        return;
    };
    let (ax, ay) = (area.position.x, area.position.y);
    let (aw, ah) = (area.size.width as i32, area.size.height as i32);
    let (ow, oh) = (outer.width as i32, outer.height as i32);
    let frame_w = ow - inner.width as i32;
    let frame_h = oh - inner.height as i32;
    // The outer rect (GetWindowRect) holds the invisible resize borders on the left, right and
    // bottom: 8 px at 125 %, none on top. A window snapped to a side or touching a screen edge has
    // its visible frame inside the work area but its outer rect outside, so the test takes the
    // visible frame: the outer rect less one side frame (half the frame width) on those sides.
    let side = (frame_w / 2).max(0);
    let (vx, vy, vw, vh) = (pos.x + side, pos.y, ow - 2 * side, oh - side);
    if vx >= ax && vy >= ay && vx + vw <= ax + aw && vy + vh <= ay + ah {
        return;
    }
    // Largest visible frame within the area less a small margin, centred; `set_size` takes the
    // inner size and `set_position` the outer corner.
    let margin = (12.0 * monitor.scale_factor()).round() as i32;
    let vis_w = vw.min(aw - 2 * margin).max(1);
    let vis_h = vh.min(ah - 2 * margin).max(1);
    let (out_w, out_h) = (vis_w + 2 * side, vis_h + side);
    let _ = w.set_size(PhysicalSize::new((out_w - frame_w).max(1) as u32, (out_h - frame_h).max(1) as u32));
    let _ = w.set_position(PhysicalPosition::new(ax + (aw - vis_w) / 2 - side, ay + (ah - vis_h) / 2));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must be the first plugin: a second launch only brings the running window to the front.
        // A project file given to the second launch is opened in the running window.
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
            if let Some(path) = project_arg(&args, Path::new(&cwd)) {
                let _ = app.emit("open-file", path);
            }
        }))
        // The main window's saved state is restored in `setup`, followed by the work-area fit.
        .plugin(tauri_plugin_window_state::Builder::default().skip_initial_state("main").build())
        .plugin(tauri_plugin_dialog::init())
        .manage(StartupFile(Mutex::new({
            // args_os: an argument that is not valid Unicode is skipped (std::env::args panics).
            let args: Vec<String> = std::env::args_os().skip(1).filter_map(|a| a.into_string().ok()).collect();
            let cwd = std::env::current_dir().unwrap_or_default();
            project_arg(&args, &cwd)
        })))
        .setup(|app| {
            if let Some(w) = app.get_webview_window("main") {
                use tauri_plugin_window_state::{StateFlags, WindowExt};
                // The window is created hidden (tauri.conf.json): it is restored and fitted first
                // and shown at its final place, instead of appearing at the default size and jumping.
                let _ = w.restore_state(StateFlags::all().difference(StateFlags::VISIBLE));
                // A maximized window: the rect it restores down to is fitted too. While the window
                // is hidden, maximize only marks it (tao applies SW_MAXIMIZE when it is shown), so
                // the window rect is that restore rect.
                let maximized = w.is_maximized().unwrap_or(false);
                if maximized {
                    let _ = w.unmaximize();
                }
                fit_to_work_area(&w);
                if maximized {
                    let _ = w.maximize();
                }
                #[cfg(windows)]
                style_title_bar(&w, "bugra");
                // Shown whatever happened above.
                let _ = w.show();
                let _ = w.set_focus();
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            call,
            load_library,
            open_data_dir,
            save_path,
            save_in_dir,
            open_folder,
            read_text,
            startup_file,
            set_window_title,
            set_title_bar_theme,
            open_path,
            open_url
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(a: &[&str]) -> Vec<String> {
        a.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn project_arg_picks_the_project_file() {
        let cwd = Path::new(r"C:\work");
        // The executable itself and other arguments are ignored.
        assert_eq!(project_arg(&args(&[r"C:\Apps\Toroid Designer.exe"]), cwd), None);
        assert_eq!(project_arg(&args(&["--flag", "notes.txt"]), cwd), None);
        // Absolute paths stay, relative paths are resolved against the working directory.
        assert_eq!(
            project_arg(&args(&[r"C:\Apps\x.exe", r"D:\p\Boost A.TOROID"]), cwd).as_deref(),
            Some(r"D:\p\Boost A.TOROID")
        );
        assert_eq!(
            project_arg(&args(&["design.toroid"]), cwd).as_deref(),
            Some(cwd.join("design.toroid").display().to_string().as_str())
        );
        assert!(project_arg(&args(&["a.toroid.json"]), cwd).is_some());
    }

    #[test]
    fn file_commands_accept_only_their_file_types() {
        assert!(check_ext(Path::new(r"C:\p\Boost A.TOROID"), &READ_EXTS).is_ok());
        assert!(check_ext(Path::new(r"C:\p\a.toroid.json"), &READ_EXTS).is_ok());
        assert!(check_ext(Path::new(r"C:\Windows\win.ini"), &READ_EXTS).is_err());
        assert!(check_ext(Path::new(r"C:\p\noext"), &READ_EXTS).is_err());
        for ok in ["r.html", "c.SVG", "c.png", "t.csv", "p.toroid", "p.json"] {
            assert!(check_ext(Path::new(ok), &WRITE_EXTS).is_ok(), "{ok}");
        }
        for bad in ["x.bat", "x.exe", "x.ps1", "x.lnk", "x.html.exe", "x"] {
            assert!(check_ext(Path::new(bad), &WRITE_EXTS).is_err(), "{bad}");
        }
        // save_in_dir checks the cleaned name: no path parts, no leading dot.
        assert_eq!(clean_name(r"..\..\evil.bat"), "-..-evil.bat");
        assert!(check_ext(Path::new(&clean_name("a/b.svg")), &WRITE_EXTS).is_ok());
    }
}
