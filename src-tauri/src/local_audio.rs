//! Bounded discovery for PCM WAV music in explicitly selected folders.
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

const MAX_DEPTH: usize = 8;
const MAX_ENTRIES: usize = 25_000;
const MAX_TRACKS: usize = 10_000;
const MAX_HEADER_BYTES: u64 = 256 * 1024;

#[derive(Debug)]
pub(super) struct FoundTrack {
    pub path: PathBuf,
    pub title: String,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub track_number: Option<u32>,
    pub bytes: u64,
    pub duration_secs: u64,
}

fn field(value: &str) -> Option<String> {
    let cleaned: String = value
        .trim()
        .chars()
        .filter(|ch| !ch.is_control())
        .take(200)
        .collect();
    (!cleaned.is_empty()).then_some(cleaned)
}

pub(super) fn scan(root: &Path) -> (Vec<FoundTrack>, Option<&'static str>) {
    let mut found = Vec::new();
    let Ok(root) = root.canonicalize() else {
        return (found, Some("The music folder is unavailable."));
    };
    let mut pending = vec![(root.clone(), 0)];
    let mut entry_count = 0;
    let mut inaccessible = false;
    let mut limited_depth = false;
    while let Some((dir, depth)) = pending.pop() {
        let Ok(read) = fs::read_dir(dir) else {
            inaccessible = true;
            continue;
        };
        for entry in read {
            entry_count += 1;
            if entry_count > MAX_ENTRIES || found.len() >= MAX_TRACKS {
                return (
                    found,
                    Some("The music scan reached its safety limit. Choose smaller folders."),
                );
            }
            let Ok(entry) = entry else {
                inaccessible = true;
                continue;
            };
            let Ok(file_type) = entry.file_type() else {
                inaccessible = true;
                continue;
            };
            let path = entry.path();
            // Avoid following aliases, symlink loops or links out of the selected directory.
            if file_type.is_dir() {
                if depth < MAX_DEPTH {
                    pending.push((path, depth + 1))
                } else {
                    limited_depth = true;
                }
            } else if file_type.is_file()
                && path
                    .extension()
                    .and_then(|v| v.to_str())
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("wav"))
            {
                let Ok(path) = path.canonicalize() else {
                    inaccessible = true;
                    continue;
                };
                if path.starts_with(&root) {
                    if let Some(track) = track(&root, path) {
                        found.push(track);
                    }
                }
            }
        }
    }
    let notice = if inaccessible {
        Some("Some music folders could not be read.")
    } else if limited_depth {
        Some("Some music folders exceeded the scan depth. Choose those folders directly.")
    } else {
        None
    };
    (found, notice)
}

fn track(root: &Path, path: PathBuf) -> Option<FoundTrack> {
    let file = File::open(&path).ok()?;
    let bytes = file.metadata().ok()?.len();
    let duration_secs = pcm_duration(file, bytes)?;
    let stem = path.file_stem()?.to_str()?;
    let (track_number, title) = stem
        .split_once([' ', '.', '-', '_'])
        .filter(|(prefix, _)| prefix.len() <= 3 && prefix.bytes().all(|byte| byte.is_ascii_digit()))
        .and_then(|(prefix, rest)| {
            Some((
                prefix.parse::<u32>().ok().filter(|n| *n > 0)?,
                field(rest.trim_start_matches([' ', '.', '-', '_']))?,
            ))
        })
        .map_or_else(|| Some((None, field(stem)?)), |(n, t)| Some((Some(n), t)))?;
    let parent = path.parent()?;
    let relative = parent.strip_prefix(root).ok()?;
    let mut folders = relative
        .components()
        .rev()
        .filter_map(|part| part.as_os_str().to_str().and_then(field));
    let album = folders.next();
    let artist = folders.next();
    Some(FoundTrack {
        path,
        title,
        artist,
        album,
        track_number,
        bytes,
        duration_secs,
    })
}

fn pcm_duration(mut input: impl Read + Seek, bytes: u64) -> Option<u64> {
    let mut header = [0; 12];
    input.read_exact(&mut header).ok()?;
    if &header[..4] != b"RIFF" || &header[8..] != b"WAVE" {
        return None;
    }
    let riff_end = u64::from(u32::from_le_bytes(header[4..8].try_into().ok()?)) + 8;
    if riff_end > bytes || riff_end < 12 {
        return None;
    }
    let mut position = 12u64;
    let mut format = None;
    while position + 8 <= riff_end && position < MAX_HEADER_BYTES {
        let mut chunk = [0; 8];
        input.read_exact(&mut chunk).ok()?;
        let size = u64::from(u32::from_le_bytes(chunk[4..].try_into().ok()?));
        let body = position + 8;
        let next = body + size + size % 2;
        if next > riff_end {
            return None;
        }
        match &chunk[..4] {
            b"fmt " if size >= 16 => {
                let mut fmt = [0; 16];
                input.read_exact(&mut fmt).ok()?;
                let code = u16::from_le_bytes(fmt[0..2].try_into().ok()?);
                let channels = u16::from_le_bytes(fmt[2..4].try_into().ok()?);
                let rate = u32::from_le_bytes(fmt[4..8].try_into().ok()?);
                let byte_rate = u32::from_le_bytes(fmt[8..12].try_into().ok()?);
                let align = u16::from_le_bytes(fmt[12..14].try_into().ok()?);
                let bits = u16::from_le_bytes(fmt[14..16].try_into().ok()?);
                if code != 1
                    || !matches!(channels, 1 | 2)
                    || !matches!(bits, 8 | 16 | 24 | 32)
                    || !(8000..=192000).contains(&rate)
                    || align != channels * (bits / 8)
                    || byte_rate != rate * u32::from(align)
                {
                    return None;
                }
                format = Some((u64::from(byte_rate), u64::from(align)));
            }
            b"data" => {
                let (byte_rate, align) = format?;
                return (size > 0 && size % align == 0).then_some(size / byte_rate);
            }
            _ => {}
        }
        position = next;
        input.seek(SeekFrom::Start(position)).ok()?;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn sample() -> Vec<u8> {
        let mut wav = b"RIFF".to_vec();
        wav.extend((36u32 + 16000).to_le_bytes());
        wav.extend(b"WAVEfmt ");
        wav.extend(16u32.to_le_bytes());
        wav.extend([1, 0, 1, 0]);
        wav.extend(8000u32.to_le_bytes());
        wav.extend(16000u32.to_le_bytes());
        wav.extend([2, 0, 16, 0]);
        wav.extend(b"data");
        wav.extend(16000u32.to_le_bytes());
        wav.resize(16044, 0);
        wav
    }

    #[test]
    fn scans_only_real_pcm_and_reads_folder_and_track_metadata() {
        let root = std::env::temp_dir().join(format!(
            "kinora-audio-test-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let album = root.join("Artist").join("Album");
        fs::create_dir_all(&album).unwrap();
        let good = album.join("02 - Track.WAV");
        fs::write(&good, sample()).unwrap();
        fs::write(album.join("fake.wav"), b"not audio").unwrap();
        fs::write(album.join("not-wav.mp3"), sample()).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&good, album.join("alias.wav")).unwrap();
        let (tracks, notice) = scan(&root);
        assert_eq!(notice, None);
        assert_eq!(tracks.len(), 1);
        let track = &tracks[0];
        assert_eq!(track.title, "Track");
        assert_eq!(track.artist.as_deref(), Some("Artist"));
        assert_eq!(track.album.as_deref(), Some("Album"));
        assert_eq!(track.track_number, Some(2));
        assert_eq!(track.duration_secs, 1);
        assert_eq!(track.bytes, 16044);
        assert!(track.path.ends_with("02 - Track.WAV"));
        fs::remove_dir_all(root).unwrap();
    }
}
