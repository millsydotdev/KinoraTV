//! Native process-lifetime authority for cooperating profile preference writers.
//! The app currently has just the capability-scoped main window. A persistent
//! lock file is never deleted; the OS releases its exclusive lock at process exit.
use std::{
    fs::{self, File, OpenOptions},
    path::PathBuf,
    sync::Mutex,
};

pub struct ProfilePreferenceWriter {
    directory: Option<PathBuf>,
    held: Mutex<Option<File>>,
}
impl ProfilePreferenceWriter {
    pub fn new(directory: Option<PathBuf>) -> Self {
        Self {
            directory,
            held: Mutex::new(None),
        }
    }
    pub fn is_held(&self) -> bool {
        self.held.lock().map(|held| held.is_some()).unwrap_or(false)
    }
    pub fn admit(&self) -> bool {
        let Ok(mut held) = self.held.lock() else {
            return false;
        };
        if held.is_some() {
            return true;
        }
        let Some(directory) = &self.directory else {
            return false;
        };
        if fs::create_dir_all(directory).is_err() {
            return false;
        }
        let Ok(file) = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(directory.join("profile-preferences.writer.lock"))
        else {
            return false;
        };
        // Stable std file locking since Rust 1.89; this project's MSRV is 1.92.
        // Never remove or replace the lock inode; another process may own it.
        if file.try_lock().is_err() {
            return false;
        }
        *held = Some(file);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn refuses_missing_directory_and_excludes_other_handles_until_release() {
        assert!(!ProfilePreferenceWriter::new(None).admit());
        let root = std::env::temp_dir().join(format!(
            "kinora-preference-lock-test-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let a = ProfilePreferenceWriter::new(Some(root.clone()));
        let b = ProfilePreferenceWriter::new(Some(root.clone()));
        let other = ProfilePreferenceWriter::new(Some(root.join("staging")));
        assert!(a.admit());
        assert!(a.admit());
        assert!(!b.admit());
        assert!(other.admit());
        drop(a);
        assert!(b.admit());
        drop(b);
        drop(other);
        fs::remove_dir_all(root).expect("remove only authored test directory");
    }
    #[test]
    fn child_process_holds_writer_until_terminated() {
        let Some(dir) = std::env::var_os("KINORA_TEST_PREF_WRITER_CHILD") else {
            return;
        };
        let directory = PathBuf::from(dir);
        let writer = ProfilePreferenceWriter::new(Some(directory.clone()));
        assert!(writer.admit());
        fs::write(directory.join("ready"), b"ready").expect("write authored ready marker");
        // The parent terminates this process. Bound the test even if parent fails.
        std::thread::sleep(std::time::Duration::from_secs(20));
        drop(writer);
    }

    #[test]
    fn process_termination_releases_os_lock_without_deleting_inode() {
        use std::{
            process::{Command, Stdio},
            time::{Duration, Instant},
        };
        let root = std::env::temp_dir().join(format!(
            "kinora-preference-process-test-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        fs::create_dir_all(&root).expect("create authored test directory");
        let _ = fs::remove_file(root.join("ready"));
        let mut child = Command::new(std::env::current_exe().expect("test binary"))
            .args([
                "--exact",
                "profile_preference_writer::tests::child_process_holds_writer_until_terminated",
            ])
            .env("KINORA_TEST_PREF_WRITER_CHILD", &root)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn test child");
        let deadline = Instant::now() + Duration::from_secs(10);
        while !root.join("ready").exists() && Instant::now() < deadline {
            if child.try_wait().expect("test child status").is_some() {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        let started = root.join("ready").exists();
        let peer = ProfilePreferenceWriter::new(Some(root.clone()));
        let excluded = started && !peer.admit();
        // Always terminate and reap the authored child before asserting.
        let _ = child.kill();
        child.wait().expect("reap test child");
        assert!(started && excluded);
        assert!(root.join("profile-preferences.writer.lock").is_file());
        assert!(peer.admit());
        drop(peer);
        fs::remove_dir_all(root).expect("remove only authored test directory");
    }
}
