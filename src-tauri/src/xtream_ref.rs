//! Shared syntax validation only. Provider ownership and admission remain in
//! the native provider runtime; headless builds cannot resolve provider URLs.
pub(crate) fn valid_item_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

pub(crate) fn valid_source_id(source_id: &str) -> bool {
    source_id.starts_with("xt-")
        && source_id.len() > 3
        && source_id.len() <= 48
        && source_id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// Canonical owned renderer reference. Never accepts a raw provider URL,
/// arbitrary query field, duplicate publication or extra item path.
pub(crate) struct OwnedStreamRef<'a> {
    pub source_id: &'a str,
    pub role: &'a str,
    pub item_id: &'a str,
    pub extension: Option<&'a str>,
    pub publication: &'a str,
}
pub(crate) fn parse_owned_stream_ref(raw: &str) -> Option<OwnedStreamRef<'_>> {
    let (path, query) = raw.strip_prefix("xtream://")?.split_once('?')?;
    let mut parts = path.split('/');
    let source_id = parts.next()?;
    let role = parts.next()?;
    let item_id = parts.next()?;
    if parts.next().is_some()
        || !valid_source_id(source_id)
        || !matches!(role, "live" | "movie" | "series")
        || !valid_item_id(item_id)
    {
        return None;
    }
    let mut publication = None;
    let mut extension = None;
    for part in query.split('&') {
        let (key, value) = part.split_once('=')?;
        match key {
            "publication"
                if publication.is_none()
                    && value.len() == 32
                    && value
                        .bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) =>
            {
                publication = Some(value)
            }
            "ext"
                if extension.is_none()
                    && !value.is_empty()
                    && value.len() <= 12
                    && value.bytes().all(|b| b.is_ascii_alphanumeric()) =>
            {
                extension = Some(value)
            }
            _ => return None,
        }
    }
    Some(OwnedStreamRef {
        source_id,
        role,
        item_id,
        extension,
        publication: publication?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_parser_preserves_exact_owned_reference_contract() {
        let publication = "0123456789abcdef0123456789abcdef";
        let raw = format!("xtream://xt-owner/movie/A_7-9?ext=mp4&publication={publication}");
        let reference = parse_owned_stream_ref(&raw).expect("canonical owned reference");
        assert_eq!(
            (
                reference.source_id,
                reference.role,
                reference.item_id,
                reference.extension,
                reference.publication
            ),
            ("xt-owner", "movie", "A_7-9", Some("mp4"), publication)
        );
        for invalid in [
            format!(
                "xtream://xt-owner/movie/A_7-9?publication={publication}&publication={publication}"
            ),
            format!("xtream://xt-owner/movie/A%2F7?publication={publication}"),
            format!("xtream://xt-owner/other/7?publication={publication}"),
            format!("xtream://xt-owner/movie/7?publication={publication}&secret=x"),
            format!("xtream://xt-owner/movie/7/more?publication={publication}"),
            "xtream://xt-owner/movie/7".into(),
            "https://example.invalid/account/movie/7".into(),
        ] {
            assert!(
                parse_owned_stream_ref(&invalid).is_none(),
                "unexpected syntax acceptance"
            );
        }
    }
}
