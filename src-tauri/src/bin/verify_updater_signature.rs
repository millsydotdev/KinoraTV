use std::fs::{self, File};
use std::io::Read;
use std::process::ExitCode;

use base64::Engine;
use minisign_verify::{PublicKey, Signature};

const RELEASE_PUBLIC_KEY: &str = "RWRFGbp9Kht4N2F9T4XRkgZ3uOBrKbmuu4sVzbaDjOx8h5BNjEsMsvTS";

fn verify_reader(
    mut reader: impl Read,
    signature_base64: &str,
    expected_version: &str,
    public_key_base64: &str,
) -> Result<(), String> {
    let public_key = PublicKey::from_base64(public_key_base64)
        .map_err(|_| "release public key is invalid".to_string())?;
    let signature_text = base64::engine::general_purpose::STANDARD
        .decode(signature_base64.trim())
        .map_err(|_| "signature encoding is invalid".to_string())?;
    let signature_text = std::str::from_utf8(&signature_text)
        .map_err(|_| "signature encoding is invalid".to_string())?;
    let signature = Signature::decode(signature_text)
        .map_err(|_| "signature structure is invalid".to_string())?;

    let mut verifier = public_key
        .verify_stream(&signature)
        .map_err(|_| "signature key or algorithm is unsupported".to_string())?;
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let read = reader
            .read(&mut buffer)
            .map_err(|_| "asset could not be read".to_string())?;
        if read == 0 {
            break;
        }
        verifier.update(&buffer[..read]);
    }
    verifier
        .finalize()
        .map_err(|_| "asset signature is invalid".to_string())?;

    let signed_version = signature
        .trusted_comment()
        .split(['\t', ' '])
        .find_map(|field| field.strip_prefix("version:"))
        .ok_or_else(|| "signature does not bind an application version".to_string())?;
    if signed_version != expected_version {
        return Err("signed application version does not match the manifest".into());
    }
    Ok(())
}

fn verify_file(path: &str, signature_path: &str, expected_version: &str) -> Result<(), String> {
    let signature = fs::read_to_string(signature_path)
        .map_err(|_| "signature file could not be read".to_string())?;
    let asset = File::open(path).map_err(|_| "asset file could not be read".to_string())?;
    verify_reader(asset, &signature, expected_version, RELEASE_PUBLIC_KEY)
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.len() != 3 {
        eprintln!("usage: verify-updater-signature <asset> <signature> <version>");
        return ExitCode::from(2);
    }
    match verify_file(&args[0], &args[1], &args[2]) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("updater asset verification failed: {error}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    const TEST_PUBLIC_KEY: &str = "RWRatpodzqufDUDWfCXvLfTVz6cvsNCO+u4txh6u1MjXwld0ssNDU7qI";
    const TEST_SIGNATURE: &str = include_str!("../../tests/fixtures/updater-test.bin.sig");
    const TEST_ASSET: &[u8] = include_bytes!("../../tests/fixtures/updater-test.bin");

    #[test]
    fn verifies_valid_artifact_and_bound_version() {
        assert!(verify_reader(
            Cursor::new(TEST_ASSET),
            TEST_SIGNATURE,
            "0.6.2",
            TEST_PUBLIC_KEY
        )
        .is_ok());
    }

    #[test]
    fn rejects_wrong_key_version_and_modified_artifact() {
        assert!(verify_reader(
            Cursor::new(TEST_ASSET),
            TEST_SIGNATURE,
            "0.6.2",
            "RWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3",
        )
        .is_err());
        assert!(verify_reader(
            Cursor::new(TEST_ASSET),
            TEST_SIGNATURE,
            "0.6.3",
            TEST_PUBLIC_KEY
        )
        .is_err());
        assert!(verify_reader(
            Cursor::new(b"modified artifact"),
            TEST_SIGNATURE,
            "0.6.2",
            TEST_PUBLIC_KEY
        )
        .is_err());
    }

    #[test]
    fn release_key_matches_the_bundled_updater_configuration() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        let encoded = config["plugins"]["updater"]["pubkey"].as_str().unwrap();
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .unwrap();
        let key_text = std::str::from_utf8(&decoded).unwrap();
        assert_eq!(key_text.lines().nth(1), Some(RELEASE_PUBLIC_KEY));
        assert!(PublicKey::from_base64(RELEASE_PUBLIC_KEY).is_ok());
    }
}
