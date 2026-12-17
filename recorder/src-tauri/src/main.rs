// No console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod audio;

use serde::{Deserialize, Serialize};
use serde_json::json;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, PhysicalPosition, Rect, State, WindowEvent};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_opener::OpenerExt;

const PORT: u16 = 48921;
const DEFAULT_IMPORT_URL: &str = "http://localhost:3333/api/interview-review/import";

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Target {
    company: String,
    job_id: String,
    import_url: String,
}

#[derive(Default)]
struct Inner {
    target: Target,
    session: Option<audio::Session>,
    /// A finished recording whose upload failed (offered for Retry Upload; the file itself is never deleted).
    pending: Option<(PathBuf, Target)>,
    /// The last finished recording, shown with Reveal in Finder.
    saved: Option<PathBuf>,
    uploading: bool,
    message: String,
}

/// The recording that hasn't reached CV Studio yet, remembered in the app's data folder across restarts.
#[derive(Serialize, Deserialize)]
struct Pending {
    path: PathBuf,
    target: Target,
}

struct App {
    inner: Mutex<Inner>,
    /// The app's own data folder (pending.json only; recordings live in CV_HOME).
    data: PathBuf,
    /// CV Studio's data folder: $CV_HOME, else ~/CV (same rule as the dashboard).
    cv_home: PathBuf,
    user_home: PathBuf,
    handle: AppHandle,
    last_hide: Mutex<Option<Instant>>,
}

type Fail = (u16, String);

/// Only loopback URLs: a web page can POST /record, so it must not be able to send the audio anywhere else.
fn is_loopback(u: &tauri::Url) -> bool {
    matches!(u.scheme(), "http" | "https") && matches!(u.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
}

impl App {
    fn start(&self, mut t: Target) -> Result<(), Fail> {
        let mut inner = self.inner.lock().unwrap();
        if inner.session.is_some() {
            return Err((409, "Already recording.".into()));
        }
        if t.import_url.trim().is_empty() {
            t.import_url = DEFAULT_IMPORT_URL.into();
        }
        match tauri::Url::parse(&t.import_url) {
            Ok(u) if is_loopback(&u) => {}
            _ => return Err((400, "importUrl must be a localhost URL.".into())),
        }
        let dir = self.recordings_dir(&t.job_id);
        std::fs::create_dir_all(&dir).map_err(|e| (500, format!("Can't create {}: {e}", self.show(&dir))))?;
        let path = dir.join(format!("interview-{}.wav", chrono::Local::now().format("%Y%m%d-%H%M%S")));
        let session = audio::start(path.clone()).map_err(|e| {
            inner.message = e.clone();
            (500, e)
        })?;
        // Remembered so a recording left over from a crash or failed upload can be retried later.
        self.set_pending(Some((&path, &t)));
        inner.session = Some(session);
        inner.saved = None;
        inner.target = t;
        inner.message.clear();
        drop(inner);
        self.tray_state(true);
        Ok(())
    }

    fn stop(self: &Arc<Self>) -> Result<(), Fail> {
        let (session, target) = {
            let mut inner = self.inner.lock().unwrap();
            let s = inner.session.take().ok_or((409, "Not recording.".to_string()))?;
            (s, inner.target.clone())
        };
        self.tray_state(false);
        let wav = session.finish().map_err(|e| {
            self.inner.lock().unwrap().message = e.clone();
            (500, e)
        })?;
        self.inner.lock().unwrap().message = "Saving the recording…".into();
        let path = to_m4a(&wav);
        self.set_pending(Some((&path, &target)));
        self.inner.lock().unwrap().saved = Some(path.clone());
        self.upload(path, target);
        Ok(())
    }

    fn retry(self: &Arc<Self>) -> Result<(), Fail> {
        let (path, target) = self.inner.lock().unwrap().pending.take().ok_or((409, "Nothing to upload.".to_string()))?;
        self.upload(path, target);
        Ok(())
    }

    fn upload(self: &Arc<Self>, path: PathBuf, target: Target) {
        {
            let mut inner = self.inner.lock().unwrap();
            inner.uploading = true;
            inner.message = "Uploading to CV Studio…".into();
        }
        let app = self.clone();
        std::thread::spawn(move || {
            let result = upload(&path, &target);
            let mut inner = app.inner.lock().unwrap();
            inner.uploading = false;
            match result {
                Ok(url) => {
                    // The recording stays where it is (CV_HOME/<job>/recordings/); only the retry marker goes.
                    app.set_pending(None);
                    inner.message = "Sent to CV Studio.".into();
                    let _ = app.handle.opener().open_url(url, None::<&str>);
                }
                Err(e) => {
                    inner.message = format!("Upload failed: {e}");
                    inner.pending = Some((path, target));
                }
            }
        });
    }

    fn tray_state(&self, recording: bool) {
        if let Some(tray) = self.handle.tray_by_id("tray") {
            let _ = tray.set_tooltip(Some(if recording { "CV Studio Recorder: recording" } else { "CV Studio Recorder" }));
            let _ = tray.set_title(if recording { Some("REC") } else { None }); // macOS menu bar text; no-op elsewhere
        }
    }

    /// <CV_HOME>/<jobFolder>/recordings/ when jobId names an existing job folder, else <CV_HOME>/recordings/ (CV Studio
    /// moves it into the job's folder once the recording is attached to a job).
    fn recordings_dir(&self, job_id: &str) -> PathBuf {
        let j = job_id.trim();
        let job = !j.is_empty() && !j.starts_with(['.', '_']) && !j.contains(['/', '\\', ':']) && j != "recordings" && self.cv_home.join(j).is_dir();
        if job { self.cv_home.join(j).join("recordings") } else { self.cv_home.join("recordings") }
    }

    /// A path for display, with the home folder as ~.
    fn show(&self, p: &Path) -> String {
        p.strip_prefix(&self.user_home).map_or_else(|_| p.display().to_string(), |r| format!("~/{}", r.display()))
    }

    fn set_pending(&self, p: Option<(&Path, &Target)>) {
        let file = self.data.join("pending.json");
        match p {
            Some((path, target)) => {
                let _ = std::fs::create_dir_all(&self.data);
                let _ = std::fs::write(file, serde_json::to_vec(&Pending { path: path.into(), target: target.clone() }).unwrap_or_default());
            }
            None => {
                let _ = std::fs::remove_file(file);
            }
        }
    }

    /// A recording that didn't reach CV Studio (failed upload or crash), offered for Retry Upload.
    fn find_pending(&self) -> Option<(PathBuf, Target)> {
        let p: Pending = serde_json::from_slice(&std::fs::read(self.data.join("pending.json")).ok()?).ok()?;
        p.path.is_file().then_some((p.path, p.target))
    }

    /// Older versions kept recordings in the app's data folder: move any left there into <CV_HOME>/recordings/.
    fn migrate_old_recordings(&self) {
        let Ok(entries) = std::fs::read_dir(self.data.join("Recordings")) else { return };
        let inbox = self.cv_home.join("recordings");
        for wav in entries.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "wav")) {
            let dst = inbox.join(wav.file_name().unwrap_or_default());
            if std::fs::create_dir_all(&inbox).is_err() || dst.exists() || std::fs::rename(&wav, &dst).is_err() {
                continue;
            }
            let sidecar = wav.with_extension("json");
            if let Some(t) = std::fs::read(&sidecar).ok().and_then(|b| serde_json::from_slice::<Target>(&b).ok()) {
                self.set_pending(Some((&dst, &t)));
            }
            let _ = std::fs::remove_file(sidecar);
        }
    }
}

/// macOS: encode the finished WAV to AAC .m4a with the built-in afconvert (both channels kept, about 8x smaller) and
/// drop the intermediate WAV once the .m4a is written. If encoding fails, the WAV is the recording. Elsewhere: the WAV.
fn to_m4a(wav: &Path) -> PathBuf {
    #[cfg(target_os = "macos")]
    {
        let m4a = wav.with_extension("m4a");
        let ok = std::process::Command::new("/usr/bin/afconvert")
            .args(["-f", "m4af", "-d", "aac", "-b", "192000"])
            .arg(wav)
            .arg(&m4a)
            .status()
            .is_ok_and(|s| s.success());
        if ok && std::fs::metadata(&m4a).is_ok_and(|m| m.len() > 0) {
            let _ = std::fs::remove_file(wav);
            return m4a;
        }
        let _ = std::fs::remove_file(&m4a);
    }
    wav.to_path_buf()
}

/// CV Studio's data folder: $CV_HOME (a leading ~ is expanded), else ~/CV.
fn cv_home(user_home: &Path) -> PathBuf {
    match std::env::var("CV_HOME").map(|v| v.trim().to_string()) {
        Ok(v) if v == "~" => user_home.into(),
        Ok(v) if v.starts_with("~/") => user_home.join(&v[2..]),
        Ok(v) if !v.is_empty() => PathBuf::from(v),
        _ => user_home.join("CV"),
    }
}

fn upload(path: &Path, t: &Target) -> Result<String, String> {
    let form = reqwest::blocking::multipart::Form::new()
        .text("company", t.company.clone())
        .text("jobId", t.job_id.clone())
        .text("stereoChannels", "left-interviewer")
        .file("audio", path)
        .map_err(|e| e.to_string())?;
    let client = reqwest::blocking::Client::builder().timeout(Duration::from_secs(600)).build().map_err(|e| e.to_string())?;
    let res = client.post(&t.import_url).multipart(form).send().map_err(|e| format!("CV Studio isn't reachable ({e}). Is the dashboard running?"))?;
    let status = res.status();
    let body: serde_json::Value = res.json().unwrap_or_default();
    if !status.is_success() {
        return Err(body["error"].as_str().map(String::from).unwrap_or_else(|| format!("CV Studio answered {status}.")));
    }
    let redirect = body["redirectUrl"].as_str().ok_or("CV Studio didn't return a redirectUrl.")?;
    // redirectUrl may be absolute or a path; either way it must stay on localhost.
    let url = tauri::Url::parse(&t.import_url).and_then(|u| u.join(redirect)).map_err(|e| e.to_string())?;
    if !is_loopback(&url) {
        return Err("CV Studio returned a non-local redirect.".into());
    }
    Ok(url.into())
}

/// Local control API for CV Studio. The dashboard posts with `no-cors` (text/plain), so the body is read as JSON
/// whatever the Content-Type. Requests from non-local web origins are refused.
fn serve(app: Arc<App>) {
    let server = match tiny_http::Server::http(("127.0.0.1", PORT)) {
        Ok(s) => s,
        Err(e) => return app.inner.lock().unwrap().message = format!("Port {PORT} is busy ({e}); CV Studio can't reach the recorder."),
    };
    for mut req in server.incoming_requests() {
        let origin_ok = req.headers().iter().find(|h| h.field.equiv("Origin")).is_none_or(|h| tauri::Url::parse(h.value.as_str()).is_ok_and(|u| is_loopback(&u)));
        let route = req.url().split('?').next().unwrap_or_default().to_string();
        let (code, body) = match (req.method(), route.as_str()) {
            (tiny_http::Method::Get, "/health") => (200, json!({ "status": "ok" })),
            (tiny_http::Method::Post, "/record") if !origin_ok => (403, json!({ "error": "Forbidden origin." })),
            (tiny_http::Method::Post, "/record") => {
                let mut text = String::new();
                let parsed = req.as_reader().read_to_string(&mut text).map_err(|e| e.to_string()).and_then(|_| serde_json::from_str::<Target>(&text).map_err(|e| e.to_string()));
                match parsed.map_err(|e| (400, format!("Invalid JSON: {e}"))).and_then(|t| app.start(t)) {
                    Ok(()) => (200, json!({ "status": "recording" })),
                    Err((code, e)) => (code, json!({ "error": e })),
                }
            }
            _ => (404, json!({ "error": "Not found." })),
        };
        let header = tiny_http::Header::from_bytes("Content-Type", "application/json").unwrap();
        let _ = req.respond(tiny_http::Response::from_string(body.to_string()).with_status_code(code).with_header(header));
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Status {
    recording: bool,
    elapsed_ms: u64,
    levels: [f32; 2],
    target: Target,
    pending: bool,
    uploading: bool,
    message: String,
    /// The last finished recording, e.g. ~/CV/Acme/recordings/interview-20261217-090155.m4a ("" if none).
    saved_path: String,
}

#[tauri::command(async)] // off the main thread: it can wait on the lock while devices open
fn status(app: State<Arc<App>>) -> Status {
    let inner = app.inner.lock().unwrap();
    let s = inner.session.as_ref();
    Status {
        recording: s.is_some(),
        elapsed_ms: s.map_or(0, |s| s.started.elapsed().as_millis() as u64),
        levels: s.map_or([0.0; 2], |s| audio::take_levels(&s.levels)),
        target: inner.target.clone(),
        pending: inner.pending.is_some(),
        uploading: inner.uploading,
        message: inner.message.clone(),
        saved_path: inner.saved.as_deref().map(|p| app.show(p)).unwrap_or_default(),
    }
}

// async: opening audio devices can take a moment, keep it off the main thread.
#[tauri::command(async)]
fn start(app: State<Arc<App>>, company: String, job_id: String) -> Result<(), String> {
    let import_url = app.inner.lock().unwrap().target.import_url.clone();
    app.start(Target { company, job_id, import_url }).map_err(|e| e.1)
}

#[tauri::command(async)]
fn stop(app: State<Arc<App>>) -> Result<(), String> {
    app.stop().map_err(|e| e.1)
}

/// The popover's height follows its content (the saved-recording box comes and goes). Above a bottom taskbar it grows
/// upward so it never covers the taskbar.
#[tauri::command]
fn fit(window: tauri::WebviewWindow, height: f64) {
    let (Ok(scale), Ok(pos), Ok(size)) = (window.scale_factor(), window.outer_position(), window.outer_size()) else { return };
    let h = (height * scale).round() as u32;
    if h == 0 || h == size.height {
        return;
    }
    let above = window.current_monitor().ok().flatten().is_some_and(|m| (pos.y as f64) > m.position().y as f64 + m.size().height as f64 / 2.0);
    let _ = window.set_size(tauri::PhysicalSize::new(size.width, h));
    if above {
        let _ = window.set_position(PhysicalPosition::new(pos.x, pos.y - (h as i32 - size.height as i32)));
    }
}

/// Show the last recording in Finder / Explorer, ready to drag into CV Studio → Interview Review.
#[tauri::command(async)]
fn reveal(app: State<Arc<App>>) -> Result<(), String> {
    let path = app.inner.lock().unwrap().saved.clone().ok_or("No recording yet.")?;
    app.handle.opener().reveal_item_in_dir(&path).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn retry(app: State<Arc<App>>) -> Result<(), String> {
    app.retry().map_err(|e| e.1)
}

/// Show the popover under (macOS menu bar) or above (Windows taskbar) the tray icon; hide it if it's open.
fn toggle(handle: &AppHandle, rect: Option<Rect>) {
    let Some(w) = handle.get_webview_window("main") else { return };
    if w.is_visible().unwrap_or(false) {
        let _ = w.hide();
        return;
    }
    // This click is what blurred (and hid) the popover a moment ago: leave it closed.
    if handle.state::<Arc<App>>().last_hide.lock().unwrap().is_some_and(|t| t.elapsed() < Duration::from_millis(300)) {
        return;
    }
    match rect {
        Some(rect) => {
            let p = rect.position.to_physical::<f64>(1.0);
            if let (Ok(Some(m)), Ok(size)) = (w.monitor_from_point(p.x, p.y), w.outer_size()) {
                let scale = m.scale_factor();
                let (p, s) = (rect.position.to_physical::<f64>(scale), rect.size.to_physical::<f64>(scale));
                let (mp, ms) = (m.position(), m.size());
                let (w_w, w_h) = (size.width as f64, size.height as f64);
                let x = (p.x + s.width / 2.0 - w_w / 2.0).clamp(mp.x as f64, (mp.x + ms.width as i32) as f64 - w_w);
                let y = if p.y < mp.y as f64 + ms.height as f64 / 2.0 { p.y + s.height + 4.0 } else { p.y - w_h - 4.0 };
                let _ = w.set_position(PhysicalPosition::new(x, y));
            }
        }
        None => {
            let _ = w.center();
        }
    }
    let _ = w.show();
    let _ = w.set_focus();
}

/// cvstudio-recorder://start?company=…&jobId=… (CV Studio's "Open the recorder"): prefill the target and show the popover.
fn handle_deep_link(handle: &AppHandle, urls: Vec<tauri::Url>) {
    let Some(url) = urls.into_iter().next() else { return };
    let app = handle.state::<Arc<App>>();
    {
        let mut inner = app.inner.lock().unwrap();
        if inner.session.is_none() {
            for (k, v) in url.query_pairs() {
                match k.as_ref() {
                    "company" => inner.target.company = v.into(),
                    "jobId" => inner.target.job_id = v.into(),
                    _ => {}
                }
            }
        }
    }
    if !handle.get_webview_window("main").is_some_and(|w| w.is_visible().unwrap_or(false)) {
        toggle(handle, None);
    }
}

fn main() {
    tauri::Builder::default()
        // Must be first: a second launch (e.g. a deep link on Windows/Linux) is forwarded to the running app.
        .plugin(tauri_plugin_single_instance::init(|_, _, _| {}))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![status, start, stop, retry, reveal, fit])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory); // menu bar only, no Dock icon

            let user_home = app.path().home_dir()?;
            let state = Arc::new(App {
                inner: Mutex::new(Inner::default()),
                data: app.path().app_local_data_dir()?,
                cv_home: cv_home(&user_home),
                user_home,
                handle: app.handle().clone(),
                last_hide: Mutex::new(None),
            });
            state.migrate_old_recordings();
            if let Some(p) = state.find_pending() {
                let mut inner = state.inner.lock().unwrap();
                inner.target = p.1.clone();
                inner.saved = Some(p.0.clone());
                inner.pending = Some(p);
                inner.message = "A previous recording wasn't uploaded yet.".into();
            }
            app.manage(state.clone());
            std::thread::spawn(move || serve(state));

            let quit = MenuItem::with_id(app, "quit", "Quit CV Studio Recorder", true, None::<&str>)?;
            // macOS: monochrome template that follows the menu bar's light/dark look. Elsewhere: the colour app icon.
            #[cfg(target_os = "macos")]
            let tray = TrayIconBuilder::with_id("tray").icon_templated(tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))?);
            #[cfg(not(target_os = "macos"))]
            let tray = TrayIconBuilder::with_id("tray").icon(app.default_window_icon().cloned().ok_or("missing app icon")?);
            tray
                .tooltip("CV Studio Recorder")
                .menu(&Menu::with_items(app, &[&quit])?)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, e| {
                    if e.id() == "quit" {
                        app.exit(0);
                    }
                })
                .on_tray_icon_event(|tray, e| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, rect, .. } = e {
                        toggle(tray.app_handle(), Some(rect));
                    }
                })
                .build(app)?;

            #[cfg(any(windows, target_os = "linux"))]
            let _ = app.deep_link().register_all();
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |e| handle_deep_link(&handle, e.urls()));
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                handle_deep_link(app.handle(), urls);
            }
            Ok(())
        })
        .on_window_event(|w, e| {
            if let WindowEvent::Focused(false) = e {
                let _ = w.hide();
                *w.state::<Arc<App>>().last_hide.lock().unwrap() = Some(Instant::now());
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running CV Studio Recorder");
}
