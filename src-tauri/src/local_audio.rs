//! Bounded discovery for PCM WAV and FLAC music in explicitly selected folders.
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

const MAX_DEPTH: usize = 8;
const MAX_ENTRIES: usize = 25_000;
const MAX_TRACKS: usize = 10_000;
const MAX_HEADER_BYTES: u64 = 256 * 1024;
const MAX_FLAC_HEADER_BYTES: u64 = 32 * 1024 * 1024;
const MAX_FLAC_COMMENT_BYTES: u64 = 64 * 1024;
const MAX_FLAC_BLOCKS: usize = 64;
const MAX_FLAC_TAGS: u32 = 256;
const MAX_EMBEDDED_COVER_BYTES: usize = 5 * 1024 * 1024;
const MAX_PICTURE_DESCRIPTION_BYTES: usize = 4096;
const MAX_PICTURE_HEADER_BYTES: usize = MAX_PICTURE_DESCRIPTION_BYTES + 128;
const MAX_COVER_DIMENSION: u32 = 4096;
const MAX_COVER_PIXELS: u64 = 16 * 1024 * 1024;

#[derive(Debug)]
pub(super) struct FoundTrack {
    pub path: PathBuf,
    pub title: String,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub track_number: Option<u32>,
    pub disc_number: Option<u32>,
    pub bytes: u64,
    pub duration_secs: u64,
    pub format: &'static str,
    pub embedded_cover_sha256: Option<String>,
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
                    .is_some_and(|ext| {
                        ext.eq_ignore_ascii_case("wav") || ext.eq_ignore_ascii_case("flac")
                    })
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
    let file = super::open_owned_local_artwork(root, &path)?;
    let bytes = file.metadata().ok()?.len();
    let is_flac = path.extension()?.to_str()?.eq_ignore_ascii_case("flac");
    let (duration_secs, tags) = if is_flac {
        flac_metadata(file, bytes)?
    } else {
        (pcm_duration(file, bytes)?, FlacTags::default())
    };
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
        title: tags.title.unwrap_or(title),
        artist: tags.artist.or(artist),
        album: tags.album.or(album),
        track_number: tags.track_number.or(track_number),
        disc_number: tags.disc_number,
        bytes,
        duration_secs,
        format: if is_flac { "flac" } else { "wav" },
        embedded_cover_sha256: tags
            .embedded_cover
            .as_ref()
            .map(|art| cover_digest(&art.bytes)),
    })
}

#[derive(Default)]
struct FlacTags {
    title: Option<String>,
    artist: Option<String>,
    album: Option<String>,
    track_number: Option<u32>,
    disc_number: Option<u32>,
    embedded_cover: Option<crate::artwork::Artwork>,
}

pub(super) fn cover_digest(bytes: &[u8]) -> String {
    openssl::sha::sha256(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
pub(super) fn read_embedded_flac_cover(
    input: impl Read + Seek,
    bytes: u64,
) -> Option<crate::artwork::Artwork> {
    flac_metadata(input, bytes)?.1.embedded_cover
}

/// FLAC METADATA_BLOCK_PICTURE, front cover only (type 3). Reject URL
/// indirection, other roles, duplicate covers, excessive lengths/dimensions,
/// or mismatched declared and raster headers. Actual decoder readiness is
/// still established by the renderer, not inferred from header validity.
fn parse_front_cover(mut data: &[u8]) -> Option<crate::artwork::Artwork> {
    fn integer(data: &mut &[u8]) -> Option<u32> {
        let (head, rest) = data.split_at_checked(4)?;
        *data = rest;
        Some(u32::from_be_bytes(head.try_into().ok()?))
    }
    fn field<'a>(data: &mut &'a [u8], limit: usize) -> Option<&'a [u8]> {
        let n = integer(data)? as usize;
        if n > limit {
            return None;
        }
        let (head, rest) = data.split_at_checked(n)?;
        *data = rest;
        Some(head)
    }
    if integer(&mut data)? != 3 {
        return None;
    }
    let mime = match field(&mut data, 32)? {
        b"image/png" => "image/png",
        b"image/jpeg" => "image/jpeg",
        _ => return None,
    };
    let _description = field(&mut data, MAX_PICTURE_DESCRIPTION_BYTES)?;
    let width = integer(&mut data)?;
    let height = integer(&mut data)?;
    let _depth = integer(&mut data)?;
    let _palette = integer(&mut data)?;
    if width == 0
        || height == 0
        || width > MAX_COVER_DIMENSION
        || height > MAX_COVER_DIMENSION
        || u64::from(width) * u64::from(height) > MAX_COVER_PIXELS
    {
        return None;
    }
    let raster = field(&mut data, MAX_EMBEDDED_COVER_BYTES)?;
    if !data.is_empty()
        || crate::artwork::detect_raster_mime(raster) != Some(mime)
        || crate::artwork::extract_raster_dimensions(raster) != Some((width, height))
    {
        return None;
    }
    // Complete basic container framing, not a decoder-integrity claim.
    if mime == "image/png" && (raster.len() < 45 || !raster.ends_with(b"\0\0\0\0IEND\xaeB\x60\x82"))
    {
        return None;
    }
    if mime == "image/jpeg" && !raster.ends_with(b"\xff\xd9") {
        return None;
    }
    Some(crate::artwork::Artwork {
        mime_type: mime,
        bytes: raster.to_vec(),
    })
}

fn flac_disc_number(raw: &str) -> Option<u32> {
    fn bounded_number(raw: &str) -> Option<u32> {
        let raw = raw.trim();
        if raw.is_empty() || raw.len() > 3 || !raw.bytes().all(|byte| byte.is_ascii_digit()) {
            return None;
        }
        raw.parse().ok().filter(|n| (1..=999).contains(n))
    }
    match raw.split_once('/') {
        Some((index, total)) => {
            let index = bounded_number(index)?;
            let total = bounded_number(total)?;
            (index <= total).then_some(index)
        }
        None => bounded_number(raw),
    }
}

fn flac_comment_tags(mut bytes: &[u8]) -> Option<FlacTags> {
    fn take_u32(input: &mut &[u8]) -> Option<u32> {
        let (number, rest) = input.split_at_checked(4)?;
        *input = rest;
        Some(u32::from_le_bytes(number.try_into().ok()?))
    }
    fn take_string<'a>(input: &mut &'a [u8]) -> Option<&'a [u8]> {
        let length = take_u32(input)? as usize;
        let (value, rest) = input.split_at_checked(length)?;
        *input = rest;
        Some(value)
    }
    take_string(&mut bytes)?; // Encoder name, not display metadata.
    let count = take_u32(&mut bytes)?;
    if count > MAX_FLAC_TAGS {
        return None;
    }
    let mut tags = FlacTags::default();
    for _ in 0..count {
        let entry = take_string(&mut bytes)?;
        let Ok(entry) = std::str::from_utf8(entry) else {
            continue;
        };
        let Some((key, value)) = entry.split_once('=') else {
            continue;
        };
        if key.eq_ignore_ascii_case("TITLE") && tags.title.is_none() {
            tags.title = field(value);
        } else if key.eq_ignore_ascii_case("ARTIST") && tags.artist.is_none() {
            tags.artist = field(value);
        } else if key.eq_ignore_ascii_case("ALBUM") && tags.album.is_none() {
            tags.album = field(value);
        } else if key.eq_ignore_ascii_case("TRACKNUMBER") && tags.track_number.is_none() {
            let value = value.split_once('/').map_or(value, |(number, _)| number);
            tags.track_number = value.trim().parse().ok().filter(|n| (1..=999).contains(n));
        } else if key.eq_ignore_ascii_case("DISCNUMBER") && tags.disc_number.is_none() {
            tags.disc_number = flac_disc_number(value);
        }
    }
    Some(tags)
}

fn flac_metadata(mut input: impl Read + Seek, bytes: u64) -> Option<(u64, FlacTags)> {
    let mut magic = [0; 4];
    input.read_exact(&mut magic).ok()?;
    if &magic != b"fLaC" {
        return None;
    }
    let mut position = 4;
    let mut duration = None;
    let mut tags = None;
    let mut front_cover_seen = false;
    let mut embedded_cover = None;
    for index in 0..MAX_FLAC_BLOCKS {
        let mut block = [0; 4];
        input.read_exact(&mut block).ok()?;
        let block_type = block[0] & 127;
        let size = u64::from(u32::from_be_bytes([0, block[1], block[2], block[3]]));
        let next = position + 4 + size;
        if next > bytes || next > MAX_FLAC_HEADER_BYTES || block_type == 127 {
            return None;
        }
        if index == 0 {
            if block_type != 0 || size != 34 {
                return None;
            }
            let mut stream = [0; 34];
            input.read_exact(&mut stream).ok()?;
            let min_block = u16::from_be_bytes(stream[..2].try_into().ok()?);
            let max_block = u16::from_be_bytes(stream[2..4].try_into().ok()?);
            let encoded = u64::from_be_bytes(stream[10..18].try_into().ok()?);
            let rate = encoded >> 44;
            let bits_per_sample = ((encoded >> 36) & 31) + 1;
            let samples = encoded & ((1 << 36) - 1);
            if min_block < 16
                || max_block < min_block
                || !(1..=1_048_575).contains(&rate)
                || bits_per_sample < 4
                || samples == 0
            {
                return None;
            }
            duration = Some(samples / rate);
        } else if block_type == 0 {
            return None; // STREAMINFO may occur only once.
        } else if block_type == 4 && size <= MAX_FLAC_COMMENT_BYTES && tags.is_none() {
            let mut comment = vec![0; size as usize];
            input.read_exact(&mut comment).ok()?;
            tags = flac_comment_tags(&comment);
        } else if block_type == 6 && size >= 4 {
            let mut picture_type = [0; 4];
            input.read_exact(&mut picture_type).ok()?;
            if u32::from_be_bytes(picture_type) == 3 {
                if front_cover_seen {
                    // Ambiguous same-role metadata, don't silently choose.
                    embedded_cover = None;
                } else if size <= (MAX_EMBEDDED_COVER_BYTES + MAX_PICTURE_HEADER_BYTES) as u64 {
                    let mut data = vec![0; size as usize];
                    data[..4].copy_from_slice(&picture_type);
                    input.read_exact(&mut data[4..]).ok()?;
                    embedded_cover = parse_front_cover(&data);
                }
                front_cover_seen = true;
            }
        }
        // Skip other roles, padding and oversized/untrusted metadata.
        input.seek(SeekFrom::Start(next)).ok()?;
        position = next;
        if block[0] & 128 != 0 {
            // Check that metadata is followed by an audio frame, not a metadata-only file.
            // The playback decoder still validates each frame's data and checksum.
            let mut prefix = [0; 6];
            input.read_exact(&mut prefix).ok()?;
            let mut tags = tags.unwrap_or_default();
            tags.embedded_cover = embedded_cover;
            return (prefix[0] == 0xff && (prefix[1] & 0xfe) == 0xf8 && prefix[2] >> 4 != 0)
                .then_some((duration?, tags));
        }
    }
    None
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
pub(super) fn flac_header(comment: &[u8]) -> Vec<u8> {
    let mut result = b"fLaC".to_vec();
    result.extend([0, 0, 0, 34]);
    let mut stream = [0; 34];
    stream[..4].copy_from_slice(&[0, 16, 0, 16]);
    let encoded = (44_100u64 << 44) | (15 << 36) | (44_100 * 7);
    stream[10..18].copy_from_slice(&encoded.to_be_bytes());
    result.extend(stream);
    result.push(128 | 4);
    result.extend(&(comment.len() as u32).to_be_bytes()[1..]);
    result.extend(comment);
    result.extend([0xff, 0xf8, 0x60, 0x08, 0, 0]);
    result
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
    fn validates_flac_header_and_bounds_and_reads_comments() {
        use std::io::Cursor;
        let mut comment = vec![0; 4];
        let pairs = [
            "tITle=Embedded title",
            "ARTIST=Embedded artist",
            "ALBUM=An album",
            "TRACKNUMBER=2/14",
            "DISCNUMBER=3/2",
            "dIsCnUmBeR= 2 / 02 ",
            "DISCNUMBER=1",
            "TITLE=Duplicate",
        ];
        comment.extend((pairs.len() as u32).to_le_bytes());
        for pair in pairs {
            comment.extend((pair.len() as u32).to_le_bytes());
            comment.extend(pair.as_bytes());
        }
        let bytes = flac_header(&comment);
        let (duration, tags) = flac_metadata(Cursor::new(&bytes), bytes.len() as u64).unwrap();
        assert_eq!(duration, 7);
        assert_eq!(tags.title.as_deref(), Some("Embedded title"));
        assert_eq!(tags.artist.as_deref(), Some("Embedded artist"));
        assert_eq!(tags.album.as_deref(), Some("An album"));
        assert_eq!(tags.track_number, Some(2));
        assert_eq!(tags.disc_number, Some(2));
        let mut broken = bytes.clone();
        broken[45] = 255; // Impossible metadata length for this file.
        assert!(flac_metadata(Cursor::new(&broken), broken.len() as u64).is_none());
        let truncated = &bytes[..bytes.len() - 6];
        assert!(flac_metadata(Cursor::new(truncated), truncated.len() as u64).is_none());
        let oversized = flac_header(&vec![1; MAX_FLAC_COMMENT_BYTES as usize + 1]);
        let (_, tags) = flac_metadata(Cursor::new(&oversized), oversized.len() as u64).unwrap();
        assert!(tags.title.is_none());
        let mut truncated_tags = bytes.clone();
        truncated_tags[46..50].copy_from_slice(&u32::MAX.to_le_bytes());
        let (_, tags) =
            flac_metadata(Cursor::new(&truncated_tags), truncated_tags.len() as u64).unwrap();
        assert!(tags.title.is_none());
    }

    #[test]
    fn flac_front_cover_role_bounds_and_duplicate_refusal() {
        use base64::{engine::general_purpose::STANDARD, Engine as _};
        use std::io::Cursor;
        let raster=STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAYAAAAJCAIAAACe+MrKAAAAFUlEQVR4nGPkcrvEgAqYGDDAoBACAMVYATQvdS+2AAAAAElFTkSuQmCC").unwrap();
        let picture = |role: u32, mime: &[u8], w: u32, h: u32, image: &[u8]| {
            let mut data = role.to_be_bytes().to_vec();
            data.extend((mime.len() as u32).to_be_bytes());
            data.extend(mime);
            data.extend(0u32.to_be_bytes()); // description
            for n in [w, h, 24, 0, image.len() as u32] {
                data.extend(n.to_be_bytes());
            }
            data.extend(image);
            data
        };
        let cover = picture(3, b"image/png", 6, 9, &raster);
        assert_eq!(parse_front_cover(&cover).unwrap().bytes, raster);
        for bad in [
            picture(4, b"image/png", 6, 9, &raster), // back cover
            picture(3, b"-->", 6, 9, b"https://unowned.invalid"),
            picture(3, b"image/jpeg", 6, 9, &raster),
            picture(3, b"image/png", 4097, 9, &raster),
            picture(3, b"image/png", 7, 9, &raster),
            picture(3, b"image/png", 6, 9, &raster[..24]),
            picture(
                3,
                b"image/png",
                6,
                9,
                &vec![0; MAX_EMBEDDED_COVER_BYTES + 1],
            ),
        ] {
            assert!(parse_front_cover(&bad).is_none());
        }
        // Structural parser fixture only; no music/audio generated or played.
        let make = |pictures: &[Vec<u8>]| {
            let header = flac_header(&[0; 8]);
            let split = header.len() - 6;
            let mut bytes = header[..split].to_vec();
            bytes[42] &= 127;
            for (i, p) in pictures.iter().enumerate() {
                bytes.push(6 | if i + 1 == pictures.len() { 128 } else { 0 });
                bytes.extend(&(p.len() as u32).to_be_bytes()[1..]);
                bytes.extend(p);
            }
            bytes.extend(&header[split..]);
            bytes
        };
        let one = make(std::slice::from_ref(&cover));
        assert_eq!(
            read_embedded_flac_cover(Cursor::new(&one), one.len() as u64)
                .unwrap()
                .bytes,
            raster
        );
        let duplicate = make(&[cover.clone(), cover.clone()]);
        assert!(
            read_embedded_flac_cover(Cursor::new(&duplicate), duplicate.len() as u64).is_none()
        );
        let mixed = make(&[picture(4, b"image/png", 6, 9, &raster), cover]);
        assert_eq!(
            read_embedded_flac_cover(Cursor::new(&mixed), mixed.len() as u64)
                .unwrap()
                .bytes,
            raster
        );
    }

    #[test]
    fn flac_disc_tag_requires_bounded_decimal_position_and_valid_fraction() {
        for (value, expected) in [
            ("1", Some(1)),
            ("002/010", Some(2)),
            (" 2 / 02 ", Some(2)),
            ("999", Some(999)),
            ("", None),
            ("0", None),
            ("1000", None),
            ("+2", None),
            ("02/no", None),
            ("2/", None),
            ("2/0", None),
            ("3/2", None),
            ("1/1000", None),
            ("1/2/3", None),
        ] {
            assert_eq!(flac_disc_number(value), expected, "{value}");
        }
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
        assert_eq!(track.disc_number, None);
        assert_eq!(track.duration_secs, 1);
        assert_eq!(track.bytes, 16044);
        assert!(track.path.ends_with("02 - Track.WAV"));
        fs::remove_dir_all(root).unwrap();
    }
}
