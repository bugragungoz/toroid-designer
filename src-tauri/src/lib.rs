//! Tauri shell. All calculations go through `toroid_core::api::dispatch`;
//! this layer only adds file-system access (user data folder, saving exports).

use base64::Engine;
use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use tauri::Manager;
use toroid_core::Library;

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
    let mut lib = Library::builtin();
    let dirs = user_data_dirs(&app);
    for d in &dirs {
        for (path, text) in read_json_files(&d.join("materials")) {
            lib.add_material_json(&text, &path);
        }
        for (path, text) in read_json_files(&d.join("cores")) {
            lib.add_core_json(&text, &path);
        }
    }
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
    let bytes = decode(text, data)?;
    std::fs::write(&path, bytes).map_err(|e| format!("{path}: {e}"))
}

/// One-click export: writes into `dir` (created if missing) and never overwrites.
#[tauri::command]
fn save_in_dir(dir: String, name: String, text: Option<String>, data: Option<String>) -> Result<String, String> {
    let bytes = decode(text, data)?;
    let dir = PathBuf::from(dir);
    std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let path = free_path(&dir, &clean_name(&name));
    std::fs::write(&path, bytes).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(path.display().to_string())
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

/// Windows 11: paints the title bar in the Bugra colours (warm black, light text) instead of
/// the system accent colour. Older Windows ignores these attributes.
#[cfg(windows)]
fn style_title_bar(window: &tauri::WebviewWindow) {
    use windows_sys::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR,
        DWMWA_USE_IMMERSIVE_DARK_MODE,
    };
    let Ok(hwnd) = window.hwnd() else { return };
    let hwnd = hwnd.0 as _;
    // COLORREF is 0x00BBGGRR.
    let caption: u32 = 0x0010_1113; // #131110
    let text: u32 = 0x00EC_F1F4; // #f4f1ec
    let border: u32 = 0x0024_272a; // #2a2724 hairline
    let dark: i32 = 1;
    unsafe {
        let set = |attr: i32, v: *const core::ffi::c_void, n: u32| DwmSetWindowAttribute(hwnd, attr as u32, v, n);
        set(DWMWA_USE_IMMERSIVE_DARK_MODE as i32, &dark as *const i32 as _, 4);
        set(DWMWA_CAPTION_COLOR as i32, &caption as *const u32 as _, 4);
        set(DWMWA_TEXT_COLOR as i32, &text as *const u32 as _, 4);
        set(DWMWA_BORDER_COLOR as i32, &border as *const u32 as _, 4);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must be the first plugin: a second launch only brings the running window to the front.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            #[cfg(windows)]
            if let Some(w) = app.get_webview_window("main") {
                style_title_bar(&w);
            }
            let _ = app;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            call,
            load_library,
            open_data_dir,
            save_path,
            save_in_dir,
            open_folder
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
