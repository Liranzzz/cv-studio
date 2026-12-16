# CV Studio Recorder

A tray / menu-bar app that records an interview as one stereo WAV, **system audio (interviewer) on the left channel, your microphone on the right**, and hands it to CV Studio's Interview Review when you stop.

Tauri v2: Rust backend in `src-tauri/`, one plain `ui/index.html` (no Node, no bundler).

## How it works

- Click the tray icon for the popover: company, job folder, timer, Left/Right level meters, **Start Recording** / **Stop & Analyze**, and **Retry Upload** after a failed upload.
- Local control API on `127.0.0.1:48921` (used by CV Studio's "Start Stereo Recording"):
  - `GET /health` → `{"status":"ok"}`
  - `POST /record` with JSON `{"company","jobId","importUrl"}` (any Content-Type) → starts recording, `409` if already recording. Requests from non-localhost web origins are refused, and `importUrl` must be a localhost URL.
- On stop, the WAV is POSTed (`audio`, `company`, `jobId`, `stereoChannels=left-interviewer`) to `importUrl` (default `http://localhost:3333/api/interview-review/import`) and the returned `redirectUrl` opens in your browser.
- Recordings are written to the app's local data folder under `Recordings/` and deleted only after a successful upload. A recording left from a failed upload or crash is offered for **Retry Upload** at next launch.
- `cvstudio-recorder://start?company=…&jobId=…` (CV Studio's "Open the recorder" link) opens the popover with the fields filled in (installed builds only).

## Download (Windows)

No build needed: grab the latest **CV Studio Recorder Windows v…** release from [GitHub Releases](https://github.com/Liranzzz/cv-studio/releases) and run either the `.msi` or the `-setup.exe`. Every push that touches `recorder/` rebuilds the installers (via `.github/workflows/build-recorder-win.yml`; it can also be run by hand from the Actions tab). The release tag comes from `version` in `src-tauri/tauri.conf.json`, so bump it to publish a new release instead of updating the existing one. The installers aren't code-signed, so Windows SmartScreen may warn on first run ("More info" → "Run anyway").

## Prerequisites

- **Rust** 1.85+ (`rustup` from https://rustup.rs, or `brew install rust`)
- **Tauri CLI v2**: `cargo install tauri-cli --version "^2" --locked`
- **macOS 14.6+** (system-audio capture uses a CoreAudio process tap) and Xcode Command Line Tools: `xcode-select --install`
- **Windows 10/11**: Microsoft C++ Build Tools ("Desktop development with C++") and WebView2 (preinstalled on Windows 11). System audio uses WASAPI loopback of the default output device.

## Build & run

```sh
cd recorder
cargo tauri dev      # run from source
cargo tauri build    # installer/bundle in src-tauri/target/release/bundle/
```

## Permissions (macOS)

The first recording asks for **Microphone** and **System Audio Recording** access (System Settings → Privacy & Security). In `cargo tauri dev` the prompt is attributed to your terminal app; in the built app, to CV Studio Recorder. If the left channel stays flat, check that permission.

Always tell the interviewer you're recording.
