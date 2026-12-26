//! Exclusive lifetime authority for cooperating native source-directory runtimes.
use std::{
    fs::{self, File, OpenOptions},
    io,
    path::{Path, PathBuf},
};

const LOCK_NAME: &str = ".kinora-source-runtime.lock";

pub(crate) struct SourceDirectoryAuthority {
    directory: PathBuf,
    directory_handle: File,
    file: File,
    retired: std::sync::atomic::AtomicBool,
}

impl SourceDirectoryAuthority {
    pub(crate) fn acquire(directory: &Path) -> io::Result<Self> {
        // The app-data parent may legitimately be redirected by the OS or
        // user. The owned source leaf itself must never be a link/junction.
        let leaf = directory
            .file_name()
            .ok_or_else(|| io::Error::other("Source storage has no directory name."))?;
        let parent = directory
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        fs::create_dir_all(parent)?;
        let directory = fs::canonicalize(parent)?.join(leaf);
        match fs::symlink_metadata(&directory) {
            Ok(_) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::DirBuilderExt;
                    fs::DirBuilder::new().mode(0o700).create(&directory)?;
                }
                #[cfg(not(unix))]
                fs::create_dir(&directory)?;
            }
            Err(error) => return Err(error),
        }
        checked_directory(&directory)?;
        let directory_handle = open_directory(&directory)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let opened = directory_handle.metadata()?;
            let named = fs::symlink_metadata(&directory)?;
            // SAFETY: geteuid has no memory or resource arguments.
            let uid = unsafe { libc::geteuid() };
            if opened.uid() != uid
                || named.uid() != uid
                || (opened.dev(), opened.ino()) != (named.dev(), named.ino())
            {
                return Err(io::Error::other(
                    "Source storage directory ownership changed.",
                ));
            }
            // Do not change directory permissions before exclusive admission.
        }
        let path = directory.join(LOCK_NAME);
        let mut options = OpenOptions::new();
        options.read(true).write(true).create(true).truncate(false);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options
                .mode(0o600)
                .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            // Do not share DELETE access, and open the reparse point itself.
            options.share_mode(0x1 | 0x2).custom_flags(0x00200000);
        }
        let file = options.open(&path)?;
        let owner = Self {
            directory,
            directory_handle,
            file,
            retired: std::sync::atomic::AtomicBool::new(false),
        };
        owner.verify_identity(false)?;
        owner
            .file
            .try_lock()
            .map_err(|_| io::Error::other("Another Kinora runtime owns source storage."))?;
        owner.verify_identity(false)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            // Checked migration of an existing owned leaf created by an old
            // client with default umask. Only the admitted owner may tighten.
            if owner.directory_handle.metadata()?.permissions().mode() & 0o777 != 0o700 {
                owner
                    .directory_handle
                    .set_permissions(fs::Permissions::from_mode(0o700))?;
            }
        }
        owner.verify()?;
        // Never unlink the lock path. Process exit releases the OS lock.
        Ok(owner)
    }

    /// Check the exact admitted path/handles before cooperating source/guide
    /// activity. This is not a same-UID filesystem raceproof primitive.
    pub(crate) fn verify(&self) -> io::Result<()> {
        use std::sync::atomic::Ordering;
        let result = if self.retired.load(Ordering::Acquire) {
            Err(io::Error::other(
                "Source runtime directory authority was retired.",
            ))
        } else {
            self.verify_identity(true)
        };
        if result.is_err() {
            self.retired.store(true, Ordering::Release);
        }
        result
    }

    fn verify_identity(&self, require_private: bool) -> io::Result<()> {
        checked_directory(&self.directory)?;
        let path = self.directory.join(LOCK_NAME);
        let opened = self.file.metadata()?;
        let named = fs::symlink_metadata(&path)?;
        if !opened.is_file() || !named.is_file() || named.file_type().is_symlink() {
            return Err(io::Error::other(
                "Source runtime lock is not a regular file.",
            ));
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let dir_open = self.directory_handle.metadata()?;
            let dir_named = fs::symlink_metadata(&self.directory)?;
            // SAFETY: geteuid has no memory or resource arguments.
            let uid = unsafe { libc::geteuid() };
            if !dir_named.is_dir()
                || (dir_open.dev(), dir_open.ino()) != (dir_named.dev(), dir_named.ino())
                || dir_open.uid() != uid
                || dir_named.uid() != uid
                || (require_private && dir_open.mode() & 0o777 != 0o700)
                || opened.uid() != uid
                || named.uid() != uid
                || opened.mode() & 0o077 != 0
                || opened.nlink() != 1
                || named.nlink() != 1
                || (opened.dev(), opened.ino()) != (named.dev(), named.ino())
            {
                return Err(io::Error::other(
                    "Source runtime directory or lock identity changed.",
                ));
            }
        }
        #[cfg(windows)]
        {
            let _ = require_private; // Windows relies on the OS app-data ACL.
            use std::os::windows::fs::OpenOptionsExt;
            let named_dir = open_directory(&self.directory)?;
            let named_file = OpenOptions::new()
                .read(true)
                .share_mode(0x1 | 0x2)
                .custom_flags(0x00200000)
                .open(&path)?;
            if windows_identity(&self.directory_handle, true)?
                != windows_identity(&named_dir, true)?
                || windows_identity(&self.file, false)? != windows_identity(&named_file, false)?
            {
                return Err(io::Error::other(
                    "Source runtime directory or lock identity changed.",
                ));
            }
        }
        Ok(())
    }

    pub(crate) fn directory(&self) -> &Path {
        &self.directory
    }
}

fn open_directory(path: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // Hold the exact directory without FILE_SHARE_DELETE.
        options
            .share_mode(0x1 | 0x2)
            .custom_flags(0x02000000 | 0x00200000);
    }
    options.open(path)
}

fn checked_directory(path: &Path) -> io::Result<()> {
    let named = fs::symlink_metadata(path)?;
    if !named.is_dir() || named.file_type().is_symlink() {
        return Err(io::Error::other(
            "Source storage leaf is not an ordinary directory.",
        ));
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if named.file_attributes() & 0x400 != 0 {
            return Err(io::Error::other("Source storage leaf is a reparse point."));
        }
    }
    Ok(())
}

#[cfg(windows)]
fn windows_identity(file: &File, directory: bool) -> io::Result<(u32, u32, u32)> {
    use std::{ffi::c_void, os::windows::io::AsRawHandle};
    #[repr(C)]
    #[derive(Default)]
    struct FileTime {
        lo: u32,
        hi: u32,
    }
    #[repr(C)]
    #[derive(Default)]
    struct FileInformation {
        attributes: u32,
        created: FileTime,
        accessed: FileTime,
        written: FileTime,
        volume: u32,
        size_hi: u32,
        size_lo: u32,
        links: u32,
        index_hi: u32,
        index_lo: u32,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetFileInformationByHandle(handle: *mut c_void, info: *mut FileInformation) -> i32;
    }
    let mut value = FileInformation::default();
    // SAFETY: live open file and correctly laid-out writable Win32 buffer.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut value) } == 0 {
        return Err(io::Error::last_os_error());
    }
    if value.attributes & 0x400 != 0
        || (value.attributes & 0x10 != 0) != directory
        || (!directory && value.links != 1)
    {
        return Err(io::Error::other(
            "Source runtime lock is linked or not a regular file.",
        ));
    }
    Ok((value.volume, value.index_hi, value.index_lo))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        process::{Command, Stdio},
        time::{Duration, Instant},
    };

    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!(
                "kinora-source-authority-{}-{:?}-{}",
                std::process::id(),
                std::thread::current().id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn path(&self) -> &Path {
            &self.0
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn source_directory_child_holds_lease() {
        let Some(dir) = std::env::var_os("KINORA_TEST_SOURCE_RUNTIME_CHILD") else {
            return;
        };
        let dir = PathBuf::from(dir);
        let authority =
            SourceDirectoryAuthority::acquire(&dir).expect("child owns authored directory");
        fs::write(authority.directory().join("ready"), b"ready").unwrap();
        std::thread::sleep(Duration::from_secs(20));
        drop(authority);
    }

    #[test]
    fn child_excludes_peer_until_process_exit_and_preserves_owned_bytes() {
        let temp = Temp::new();
        let dir = temp.path().join("sources");
        fs::create_dir(&dir).unwrap();
        let data = dir.join("sources.json");
        fs::write(&data, b"authored sentinel").unwrap();
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "source_directory_authority::tests::source_directory_child_holds_lease",
            ])
            .env("KINORA_TEST_SOURCE_RUNTIME_CHILD", &dir)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(10);
        while !dir.join("ready").exists() && Instant::now() < deadline {
            if child.try_wait().unwrap().is_some() {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        let ready = dir.join("ready").exists();
        let before = fs::metadata(dir.join(LOCK_NAME));
        let excluded = SourceDirectoryAuthority::acquire(&dir).is_err();
        let sibling = SourceDirectoryAuthority::acquire(&temp.path().join("sibling"));
        let _ = child.kill();
        child.wait().unwrap();
        assert!(ready && excluded && sibling.is_ok());
        let before = before.unwrap();
        let acquired = SourceDirectoryAuthority::acquire(&dir).unwrap();
        let after = fs::metadata(dir.join(LOCK_NAME)).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            assert_eq!((before.dev(), before.ino()), (after.dev(), after.ino()));
        }
        assert_eq!(before.len(), after.len());
        assert_eq!(fs::read(data).unwrap(), b"authored sentinel");
        drop(acquired);
    }

    #[cfg(unix)]
    #[test]
    fn renamed_directory_retires_authority_even_if_original_name_returns() {
        let temp = Temp::new();
        let dir = temp.path().join("sources");
        let retired = temp.path().join("retired");
        let authority = std::sync::Arc::new(SourceDirectoryAuthority::acquire(&dir).unwrap());
        let store = crate::sources::Store::new(Some(dir.clone()))
            .with_directory_authority(Some(authority.clone()));
        let guides = crate::guides::GuideStore::new(Some(dir.clone()))
            .with_directory_authority(Some(authority.clone()));
        store.save(&crate::sources::Saved::default()).unwrap();
        let original = fs::read(dir.join("sources.json")).unwrap();
        fs::rename(&dir, &retired).unwrap();
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("sources.json"), b"foreign sentinel").unwrap();
        assert_eq!(
            store.load().notice,
            Some(crate::sources::Notice::Unreadable)
        );
        assert!(store.save(&crate::sources::Saved::default()).is_err());
        assert!(guides
            .begin_owned("gd-a", || -> Result<(), crate::ingest::IngestError> {
                panic!("retired directory admitted a new guide")
            })
            .is_err());
        assert!(guides.query(&[], 0, 1).is_err());
        assert!(!dir.join(LOCK_NAME).exists());
        assert_eq!(
            fs::read(dir.join("sources.json")).unwrap(),
            b"foreign sentinel"
        );
        fs::remove_file(dir.join("sources.json")).unwrap();
        fs::remove_dir(&dir).unwrap();
        fs::rename(&retired, &dir).unwrap();
        assert!(authority.verify().is_err());
        assert_eq!(fs::read(dir.join("sources.json")).unwrap(), original);
    }

    #[cfg(unix)]
    #[test]
    fn refuses_linked_source_leaf_before_creating_any_foreign_lock() {
        use std::os::unix::fs::symlink;
        let temp = Temp::new();
        let foreign = temp.path().join("foreign");
        fs::create_dir(&foreign).unwrap();
        fs::write(foreign.join("sources.json"), b"foreign sentinel").unwrap();
        let alias = temp.path().join("sources");
        symlink(&foreign, &alias).unwrap();
        assert!(SourceDirectoryAuthority::acquire(&alias).is_err());
        assert!(!foreign.join(LOCK_NAME).exists());
        assert_eq!(
            fs::read(foreign.join("sources.json")).unwrap(),
            b"foreign sentinel"
        );
    }

    #[cfg(unix)]
    #[test]
    fn refuses_linked_lock_without_mutating_foreign_file() {
        use std::os::unix::fs::symlink;
        let temp = Temp::new();
        let dir = temp.path().join("sources");
        fs::create_dir(&dir).unwrap();
        let foreign = temp.path().join("foreign");
        fs::write(&foreign, b"foreign sentinel").unwrap();
        symlink(&foreign, dir.join(LOCK_NAME)).unwrap();
        assert!(SourceDirectoryAuthority::acquire(&dir).is_err());
        fs::remove_file(dir.join(LOCK_NAME)).unwrap();
        fs::hard_link(&foreign, dir.join(LOCK_NAME)).unwrap();
        assert!(SourceDirectoryAuthority::acquire(&dir).is_err());
        assert_eq!(fs::read(foreign).unwrap(), b"foreign sentinel");
    }
}
