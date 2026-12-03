#[derive(Clone, Default)]
pub(crate) struct SpeechSessions {
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    inner: std::sync::Arc<std::sync::Mutex<linux::State>>,
}

impl SpeechSessions {
    pub(crate) fn available(app: &tauri::AppHandle) -> bool {
        #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
        {
            linux::Assets::resolve(app).is_some()
        }
        #[cfg(not(all(target_os = "linux", target_arch = "x86_64")))]
        {
            let _ = app;
            false
        }
    }

    pub(crate) async fn transcribe(
        &self,
        app: &tauri::AppHandle,
        session_id: u32,
    ) -> Result<Option<String>, String> {
        #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
        {
            let assets = linux::Assets::resolve(app)
                .ok_or("Offline speech or the microphone is unavailable.")?;
            let sessions = self.clone();
            tauri::async_runtime::spawn_blocking(move || sessions.run(session_id, &assets))
                .await
                .map_err(|_| "Offline speech stopped unexpectedly.".to_string())?
        }
        #[cfg(not(all(target_os = "linux", target_arch = "x86_64")))]
        {
            let _ = (app, session_id);
            Err("Offline speech is unavailable on this platform.".to_string())
        }
    }

    pub(crate) fn cancel(&self, session_id: u32) {
        #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
        if let Ok(mut state) = self.inner.lock() {
            state.cancel(session_id);
        }
        #[cfg(not(all(target_os = "linux", target_arch = "x86_64")))]
        let _ = session_id;
    }
}

#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
mod linux {
    use super::SpeechSessions;
    use std::collections::VecDeque;
    use std::fs;
    use std::io::Read;
    use std::os::unix::ffi::OsStrExt;
    use std::os::unix::fs::{FileTypeExt, PermissionsExt};
    use std::path::PathBuf;
    use std::process::{Child, Command, Stdio};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::{Duration, Instant};
    use tauri::{path::BaseDirectory, Manager};

    const MODEL: &str = "speech/ggml-tiny.en-q5_1.bin";
    const MODEL_BYTES: u64 = 32_166_155;
    const MAX_TRANSCRIPT_BYTES: u64 = 1024;
    const DEADLINE: Duration = Duration::from_secs(25);
    const POLL_INTERVAL: Duration = Duration::from_millis(40);
    const MAX_CANCELLED_IDS: usize = 16;

    #[derive(Default)]
    pub(super) struct State {
        active: Option<(u32, Arc<AtomicBool>)>,
        cancelled: VecDeque<u32>,
    }

    impl State {
        pub(super) fn cancel(&mut self, id: u32) {
            if let Some((active_id, cancel)) = &self.active {
                if *active_id == id {
                    cancel.store(true, Ordering::Relaxed);
                    return;
                }
            }
            if !self.cancelled.contains(&id) {
                if self.cancelled.len() == MAX_CANCELLED_IDS {
                    self.cancelled.pop_front();
                }
                self.cancelled.push_back(id);
            }
        }
    }

    pub(super) struct Assets {
        executable: PathBuf,
        model: PathBuf,
        socket: PathBuf,
    }

    impl Assets {
        pub(super) fn resolve(app: &tauri::AppHandle) -> Option<Self> {
            let executable = app
                .path()
                .resolve("speech/kinora-speech", BaseDirectory::Resource)
                .ok()
                .filter(|path| path.is_file())
                .or_else(|| {
                    std::env::current_exe()
                        .ok()
                        .map(|path| path.with_file_name("kinora-speech"))
                        .filter(|path| path.is_file())
                })?;
            let file = fs::metadata(&executable).ok()?;
            if !file.is_file() || file.permissions().mode() & 0o111 == 0 {
                return None;
            }

            let model = app.path().resolve(MODEL, BaseDirectory::Resource).ok()?;
            let file = fs::metadata(&model).ok()?;
            if !file.is_file() || file.len() != MODEL_BYTES {
                return None;
            }

            let runtime_dir = PathBuf::from(std::env::var_os("XDG_RUNTIME_DIR")?);
            if !runtime_dir.is_absolute()
                || runtime_dir
                    .as_os_str()
                    .as_bytes()
                    .iter()
                    .any(u8::is_ascii_whitespace)
            {
                return None;
            }
            let socket = runtime_dir.join("pulse/native");
            if !fs::symlink_metadata(&socket).ok()?.file_type().is_socket() {
                return None;
            }
            Some(Self {
                executable,
                model,
                socket,
            })
        }

        fn capture(&self, cancelled: &AtomicBool) -> Result<Option<String>, String> {
            if cancelled.load(Ordering::Relaxed) {
                return Ok(None);
            }
            let mut child = Command::new(&self.executable)
                .arg(&self.model)
                .arg(&self.socket)
                .arg(std::process::id().to_string())
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|_| "Could not start offline speech.".to_string())?;
            let deadline = Instant::now() + DEADLINE;
            let status = loop {
                if cancelled.load(Ordering::Relaxed) {
                    terminate(&mut child);
                    return Ok(None);
                }
                if Instant::now() >= deadline {
                    terminate(&mut child);
                    return Err("Offline speech timed out. Try again.".to_string());
                }
                match child.try_wait() {
                    Ok(Some(status)) => break status,
                    Ok(None) => std::thread::sleep(POLL_INTERVAL),
                    Err(_) => {
                        terminate(&mut child);
                        return Err("Offline speech stopped unexpectedly.".to_string());
                    }
                }
            };
            if !status.success() {
                return Err(if status.code() == Some(2) {
                    "Could not record from the microphone. Check your audio input."
                } else {
                    "Offline speech could not process this recording."
                }
                .to_string());
            }

            // The helper emits at most 1 KiB, so it can exit before we read its output.
            let mut bytes = Vec::new();
            child
                .stdout
                .take()
                .ok_or("Offline speech returned no output.")?
                .take(MAX_TRANSCRIPT_BYTES + 1)
                .read_to_end(&mut bytes)
                .map_err(|_| "Could not read the offline speech result.".to_string())?;
            if bytes.len() as u64 > MAX_TRANSCRIPT_BYTES {
                return Err("The offline speech result was too long.".to_string());
            }
            let text =
                std::str::from_utf8(&bytes).map_err(|_| "Offline speech returned invalid text.")?;
            let text = text.trim();
            Ok((!text.is_empty()).then(|| text.to_owned()))
        }
    }

    fn terminate(child: &mut Child) {
        let _ = child.kill();
        let _ = child.wait();
    }

    impl SpeechSessions {
        pub(super) fn run(&self, id: u32, assets: &Assets) -> Result<Option<String>, String> {
            let cancelled = Arc::new(AtomicBool::new(false));
            {
                let mut state = self
                    .inner
                    .lock()
                    .map_err(|_| "Offline speech is unavailable.")?;
                if let Some(index) = state.cancelled.iter().position(|pending| *pending == id) {
                    state.cancelled.remove(index);
                    return Ok(None);
                }
                if state.active.is_some() {
                    return Err("A microphone request is already running.".to_string());
                }
                state.active = Some((id, cancelled.clone()));
            }
            let result = assets.capture(&cancelled);
            if let Ok(mut state) = self.inner.lock() {
                state.active = None;
            }
            result
        }
    }
}
