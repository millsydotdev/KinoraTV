// Parental PIN cryptographic hashing and verification using PKCS#5 PBKDF2-HMAC-SHA256.
// Replaces single-round SHA-256 with a deliberately expensive, salted key derivation
// function (100,000 iterations) to resist offline dictionary and brute-force attacks.

use openssl::hash::MessageDigest;
use openssl::memcmp::eq as constant_time_eq;
use openssl::pkcs5::pbkdf2_hmac;
use openssl::rand::rand_bytes;
use serde::{Deserialize, Serialize};

/// Number of PBKDF2-HMAC-SHA256 iterations.
/// 100,000 iterations provides robust resistance against brute-force searches on 4-digit PINs
/// while executing in ~50ms on modern CPUs, maintaining responsive UI interaction.
pub const PBKDF2_ITERATIONS: usize = 100_000;
/// Bound work from imported/untrusted records; weaker historical records upgrade on success.
const MAX_PBKDF2_ITERATIONS: usize = 1_000_000;
/// Legacy salts are hashed as text. Match the supported profile-record range.
const MIN_LEGACY_SALT_HEX_LEN: usize = 32;
const MAX_LEGACY_SALT_HEX_LEN: usize = 128;

/// Length of the cryptographic salt in bytes.
pub const SALT_LEN_BYTES: usize = 16;
/// Historical frontend-imported v2 salts may be longer than newly issued salts.
/// Accept only the even hexadecimal 16-64-byte subset of that storage format.
const MAX_V2_SALT_LEN_BYTES: usize = 64;

/// Length of the derived key output in bytes.
pub const KEY_LEN_BYTES: usize = 32;

/// Validates that a candidate PIN is strictly four ASCII decimal digits.
pub fn validate_pin_format(pin: &str) -> Result<(), &'static str> {
    if pin.len() != 4 || !pin.chars().all(|c| c.is_ascii_digit()) {
        return Err("Parental PIN must consist of exactly four decimal digits (0000-9999)");
    }
    Ok(())
}

/// Persistent, versioned record of a parental PIN hash.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StoredPin {
    pub algorithm: String,
    pub salt: String,
    pub hash: String,
    pub iterations: u32,
    pub version: u32,
}

/// Result returned from verification, indicating match success and optional upgraded hash.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VerifyPinResponse {
    pub valid: bool,
    pub upgraded_pin: Option<StoredPin>,
}

/// Derives a PBKDF2-HMAC-SHA256 key from a 4-digit PIN and salt.
fn derive_key(pin: &str, salt: &[u8], iterations: usize) -> Result<[u8; KEY_LEN_BYTES], String> {
    let mut key = [0u8; KEY_LEN_BYTES];
    pbkdf2_hmac(
        pin.as_bytes(),
        salt,
        iterations,
        MessageDigest::sha256(),
        &mut key,
    )
    .map_err(|e| format!("PBKDF2 key derivation failed: {e}"))?;
    Ok(key)
}

/// Generates a new StoredPin with a cryptographically secure random salt and PBKDF2 derivation.
pub fn hash_pin(pin: &str) -> Result<StoredPin, String> {
    validate_pin_format(pin)?;

    let mut salt_bytes = [0u8; SALT_LEN_BYTES];
    rand_bytes(&mut salt_bytes)
        .map_err(|e| format!("Cryptographic random salt generation failed: {e}"))?;

    let derived_key = derive_key(pin, &salt_bytes, PBKDF2_ITERATIONS)?;

    Ok(StoredPin {
        algorithm: "pbkdf2-sha256".to_string(),
        salt: hex_encode(&salt_bytes),
        hash: hex_encode(&derived_key),
        iterations: PBKDF2_ITERATIONS as u32,
        version: 2,
    })
}

/// Verifies a candidate PIN against a stored PIN value.
/// Automatically handles legacy Version 1 (single-round salted SHA-256) and plaintext PIN migration.
pub fn verify_pin(
    candidate: &str,
    stored_val: &serde_json::Value,
) -> Result<VerifyPinResponse, String> {
    validate_pin_format(candidate)?;

    // Case 1: A versioned record. Dispatch by exact version, without reinterpreting
    // unknown algorithms or malformed current records as a legacy/plaintext PIN.
    if let Some(obj) = stored_val.as_object() {
        match obj.get("version").and_then(|value| value.as_u64()) {
            Some(2) => {
                if obj.get("algorithm").and_then(|value| value.as_str()) != Some("pbkdf2-sha256") {
                    return Err("Unrecognized stored PIN algorithm".to_string());
                }
                let iterations = obj
                    .get("iterations")
                    .and_then(|value| value.as_u64())
                    .and_then(|value| usize::try_from(value).ok())
                    .filter(|value| (1..=MAX_PBKDF2_ITERATIONS).contains(value))
                    .ok_or_else(|| "Invalid stored PIN work factor".to_string())?;
                let salt_bytes = obj
                    .get("salt")
                    .and_then(|value| value.as_str())
                    .and_then(|value| hex_decode_v2_salt(value).ok())
                    .ok_or_else(|| "Malformed salt in stored PIN record".to_string())?;
                let expected_hash = obj
                    .get("hash")
                    .and_then(|value| value.as_str())
                    .and_then(|value| hex_decode_exact::<KEY_LEN_BYTES>(value).ok())
                    .ok_or_else(|| "Malformed hash in stored PIN record".to_string())?;
                let candidate_key = derive_key(candidate, &salt_bytes, iterations)?;
                let valid = constant_time_eq(&candidate_key, &expected_hash);
                return Ok(VerifyPinResponse {
                    valid,
                    upgraded_pin: if valid && iterations < PBKDF2_ITERATIONS {
                        Some(hash_pin(candidate)?)
                    } else {
                        None
                    },
                });
            }
            Some(1) => {
                // The legacy producer uses a salted SHA-256 record with no
                // work-factor/algorithm fields. Do not accept contradictory metadata.
                if obj.contains_key("algorithm") || obj.contains_key("iterations") {
                    return Err("Invalid legacy PIN algorithm or work factor".to_string());
                }
                let salt = obj
                    .get("salt")
                    .and_then(|value| value.as_str())
                    .filter(|value| {
                        (MIN_LEGACY_SALT_HEX_LEN..=MAX_LEGACY_SALT_HEX_LEN).contains(&value.len())
                            && value.bytes().all(|byte| byte.is_ascii_hexdigit())
                    })
                    .ok_or_else(|| "Malformed salt in legacy PIN record".to_string())?;
                let expected = obj
                    .get("hash")
                    .and_then(|value| value.as_str())
                    .and_then(|value| hex_decode_exact::<KEY_LEN_BYTES>(value).ok())
                    .ok_or_else(|| "Malformed hash in legacy PIN record".to_string())?;
                let actual = compute_legacy_sha256(salt, candidate)?;
                let valid = constant_time_eq(&actual, &expected);
                return Ok(VerifyPinResponse {
                    valid,
                    upgraded_pin: if valid {
                        Some(hash_pin(candidate)?)
                    } else {
                        None
                    },
                });
            }
            _ => return Err("Unrecognized or missing stored PIN structure".to_string()),
        }
    }

    // Case 2: Existing legacy plaintext PIN string. Format validation proves
    // equal byte lengths before OpenSSL's constant-time comparison.
    if let Some(plaintext) = stored_val.as_str() {
        validate_pin_format(plaintext).map_err(|_| "Malformed legacy plaintext PIN".to_string())?;
        let valid = constant_time_eq(candidate.as_bytes(), plaintext.as_bytes());
        return Ok(VerifyPinResponse {
            valid,
            upgraded_pin: if valid {
                Some(hash_pin(candidate)?)
            } else {
                None
            },
        });
    }

    Err("Unrecognized or missing stored PIN structure".to_string())
}

/// Computes legacy Version 1 single-round salted SHA-256 for backward compatibility.
fn compute_legacy_sha256(salt: &str, pin: &str) -> Result<[u8; KEY_LEN_BYTES], String> {
    use openssl::hash::hash;
    let input = format!("kinora:{salt}:{pin}");
    let digest = hash(MessageDigest::sha256(), input.as_bytes())
        .map_err(|_| "Legacy PIN hash computation failed".to_string())?;
    digest
        .as_ref()
        .try_into()
        .map_err(|_| "Invalid legacy PIN hash length".to_string())
}

fn hex_encode(data: &[u8]) -> String {
    let mut s = String::with_capacity(data.len() * 2);
    for b in data {
        s.push_str(&format!("{b:02x}"));
    }
    s
}

fn hex_decode_into(value: &str, decoded: &mut [u8]) -> Result<(), ()> {
    fn nibble(byte: u8) -> Option<u8> {
        match byte {
            b'0'..=b'9' => Some(byte - b'0'),
            b'a'..=b'f' => Some(byte - b'a' + 10),
            b'A'..=b'F' => Some(byte - b'A' + 10),
            _ => None,
        }
    }

    if value.len() != decoded.len() * 2 {
        return Err(());
    }
    let (pairs, _) = value.as_bytes().as_chunks::<2>();
    for (out, pair) in decoded.iter_mut().zip(pairs) {
        *out = (nibble(pair[0]).ok_or(())? << 4) | nibble(pair[1]).ok_or(())?;
    }
    Ok(())
}

fn hex_decode_exact<const N: usize>(value: &str) -> Result<[u8; N], ()> {
    let mut decoded = [0u8; N];
    hex_decode_into(value, &mut decoded)?;
    Ok(decoded)
}

fn hex_decode_v2_salt(value: &str) -> Result<Vec<u8>, ()> {
    if !(SALT_LEN_BYTES * 2..=MAX_V2_SALT_LEN_BYTES * 2).contains(&value.len())
        || !value.len().is_multiple_of(2)
    {
        return Err(());
    }
    // Allocation is bounded before decoding; Unicode/non-hex bytes fail cleanly.
    let mut decoded = vec![0u8; value.len() / 2];
    hex_decode_into(value, &mut decoded)?;
    Ok(decoded)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_four_digit_format_strictly() {
        assert!(validate_pin_format("1234").is_ok());
        assert!(validate_pin_format("0000").is_ok());
        assert!(validate_pin_format("9999").is_ok());

        assert!(validate_pin_format("123").is_err());
        assert!(validate_pin_format("12345").is_err());
        assert!(validate_pin_format("12a4").is_err());
        assert!(validate_pin_format("").is_err());
        assert!(validate_pin_format("    ").is_err());
        assert!(validate_pin_format("12-4").is_err());
    }

    #[test]
    fn derives_and_verifies_pbkdf2_pin() {
        let pin = "4826";
        let stored = hash_pin(pin).expect("Failed to hash PIN");

        assert_eq!(stored.version, 2);
        assert_eq!(stored.algorithm, "pbkdf2-sha256");
        assert_eq!(stored.iterations, PBKDF2_ITERATIONS as u32);
        assert_eq!(stored.salt.len(), SALT_LEN_BYTES * 2);
        assert_eq!(stored.hash.len(), KEY_LEN_BYTES * 2);

        let stored_json = serde_json::to_value(&stored).expect("JSON serialize failed");

        // Valid candidate verifies successfully
        let res_good = verify_pin(pin, &stored_json).expect("Verify failed");
        assert!(res_good.valid);
        assert!(res_good.upgraded_pin.is_none());

        // Incorrect candidate fails
        let res_bad = verify_pin("9999", &stored_json).expect("Verify failed");
        assert!(!res_bad.valid);
        assert!(res_bad.upgraded_pin.is_none());
    }

    #[test]
    fn random_salts_produce_distinct_hashes_for_same_pin() {
        let pin = "1234";
        let stored1 = hash_pin(pin).unwrap();
        let stored2 = hash_pin(pin).unwrap();

        assert_ne!(stored1.salt, stored2.salt);
        assert_ne!(stored1.hash, stored2.hash);

        let json1 = serde_json::to_value(&stored1).unwrap();
        let json2 = serde_json::to_value(&stored2).unwrap();

        assert!(verify_pin(pin, &json1).unwrap().valid);
        assert!(verify_pin(pin, &json2).unwrap().valid);
    }

    #[test]
    fn migrates_legacy_version_1_salted_sha256_safely() {
        let pin = "5678";
        let salt = "a1b2c3d4e5f607182930415263748596";
        let legacy_hash = hex_encode(&compute_legacy_sha256(salt, pin).unwrap());

        let legacy_record = serde_json::json!({
            "salt": salt,
            "hash": legacy_hash,
            "version": 1
        });

        // Verification of legacy record succeeds AND returns an upgraded PBKDF2 hash
        let result = verify_pin(pin, &legacy_record).expect("Migration verify failed");
        assert!(result.valid);
        assert!(result.upgraded_pin.is_some());

        let upgraded = result.upgraded_pin.unwrap();
        assert_eq!(upgraded.version, 2);
        assert_eq!(upgraded.algorithm, "pbkdf2-sha256");

        // The upgraded hash now independently verifies with the same PIN
        let upgraded_json = serde_json::to_value(&upgraded).unwrap();
        let res2 = verify_pin(pin, &upgraded_json).unwrap();
        assert!(res2.valid);
        assert!(res2.upgraded_pin.is_none());

        // Wrong PIN against legacy record fails without upgrading
        let bad_result = verify_pin("0000", &legacy_record).unwrap();
        assert!(!bad_result.valid);
        assert!(bad_result.upgraded_pin.is_none());
    }

    #[test]
    fn migrates_legacy_plaintext_pin_safely() {
        let pin = "9012";
        let plaintext_val = serde_json::Value::String(pin.to_string());

        let result = verify_pin(pin, &plaintext_val).expect("Plaintext migration failed");
        assert!(result.valid);
        assert!(result.upgraded_pin.is_some());

        let upgraded = result.upgraded_pin.unwrap();
        assert_eq!(upgraded.version, 2);
        assert_eq!(upgraded.algorithm, "pbkdf2-sha256");

        let upgraded_json = serde_json::to_value(&upgraded).unwrap();
        assert!(verify_pin(pin, &upgraded_json).unwrap().valid);
    }

    #[test]
    fn malformed_stored_record_fails_safely_without_panic() {
        let malformed = serde_json::json!({
            "algorithm": "pbkdf2-sha256",
            "salt": "invalid-hex",
            "hash": "invalid-hex",
            "iterations": 100000,
            "version": 2
        });

        assert!(verify_pin("1234", &malformed).is_err());
    }
    #[test]
    fn malformed_versions_and_work_factors_are_refused_before_derivation() {
        let good = serde_json::json!({
            "algorithm":"pbkdf2-sha256", "salt":"ab".repeat(SALT_LEN_BYTES),
            "hash":"cd".repeat(KEY_LEN_BYTES), "iterations":PBKDF2_ITERATIONS, "version":2
        });
        for (key, value) in [
            ("version", serde_json::json!(3)),
            ("version", serde_json::json!(1)),
            ("version", serde_json::json!("2")),
            ("algorithm", serde_json::json!("sha256")),
            ("iterations", serde_json::json!(0)),
            ("iterations", serde_json::json!(MAX_PBKDF2_ITERATIONS + 1)),
            ("iterations", serde_json::json!(u64::MAX)),
            ("iterations", serde_json::json!(100000.5)),
            ("iterations", serde_json::json!("100000")),
            ("salt", serde_json::json!("a".repeat(31))),
            ("salt", serde_json::json!("a".repeat(33))),
            ("salt", serde_json::json!("a".repeat(129))),
            ("salt", serde_json::json!("a".repeat(130))),
            ("salt", serde_json::json!("g".repeat(128))),
            ("salt", serde_json::json!(format!("a{}a", "é".repeat(15)))),
            ("hash", serde_json::json!("c".repeat(63))),
            ("hash", serde_json::json!("c".repeat(66))),
            ("hash", serde_json::json!(format!("a{}a", "é".repeat(31)))),
        ] {
            let mut invalid = good.clone();
            invalid[key] = value;
            assert!(
                verify_pin("1234", &invalid).is_err(),
                "malformed {key} admitted"
            );
        }
        let mut missing = good.clone();
        missing.as_object_mut().unwrap().remove("version");
        assert!(verify_pin("1234", &missing).is_err());
        // A well-formed but wrong hash is not itself a malformed record.
        let wrong = verify_pin("1234", &good).unwrap();
        assert!(!wrong.valid && wrong.upgraded_pin.is_none());
    }

    #[test]
    fn malformed_legacy_records_and_plaintext_never_panic_or_upgrade() {
        let valid_salt = "ab".repeat(16);
        let valid_hash = hex_encode(&compute_legacy_sha256(&valid_salt, "1234").unwrap());
        for (salt, hash) in [
            ("".to_owned(), valid_hash.clone()),
            ("a".repeat(31), valid_hash.clone()),
            ("a".repeat(129), valid_hash.clone()),
            (format!("a{}a", "é".repeat(15)), valid_hash.clone()),
            (valid_salt.clone(), "".to_owned()),
            (valid_salt.clone(), "a".repeat(63)),
            (valid_salt.clone(), "a".repeat(66)),
            (valid_salt.clone(), format!("a{}a", "é".repeat(31))),
        ] {
            let record = serde_json::json!({"salt":salt,"hash":hash,"version":1});
            assert!(verify_pin("1234", &record).is_err());
        }
        let mut contradictory =
            serde_json::json!({"salt":valid_salt,"hash":valid_hash,"version":1});
        contradictory["algorithm"] = serde_json::json!("pbkdf2-sha256");
        assert!(verify_pin("1234", &contradictory).is_err());
        for malformed in ["", "12", "12345", "12é", "４５６７", "12-4"] {
            assert!(verify_pin("1234", &serde_json::json!(malformed)).is_err());
        }
        let wrong = verify_pin("1234", &serde_json::json!("4321")).unwrap();
        assert!(!wrong.valid && wrong.upgraded_pin.is_none());
    }

    #[test]
    fn bounded_weak_imports_upgrade_only_after_correct_pin_without_downgrading_stronger_records() {
        let pin = "4826";
        let salt = [0x7au8; SALT_LEN_BYTES];
        for iterations in [1, PBKDF2_ITERATIONS - 1, PBKDF2_ITERATIONS + 1] {
            let hash = derive_key(pin, &salt, iterations).unwrap();
            let stored = serde_json::json!({
                "version":2, "algorithm":"pbkdf2-sha256", "iterations":iterations,
                "salt":hex_encode(&salt), "hash":hex_encode(&hash)
            });
            let wrong = verify_pin("9999", &stored).unwrap();
            assert!(!wrong.valid && wrong.upgraded_pin.is_none());
            let correct = verify_pin(pin, &stored).unwrap();
            assert!(correct.valid);
            if iterations < PBKDF2_ITERATIONS {
                let upgrade = correct
                    .upgraded_pin
                    .expect("weak historical record must upgrade");
                assert_eq!(upgrade.iterations, PBKDF2_ITERATIONS as u32);
                let upgraded = verify_pin(pin, &serde_json::to_value(upgrade).unwrap()).unwrap();
                assert!(upgraded.valid && upgraded.upgraded_pin.is_none());
            } else {
                assert!(
                    correct.upgraded_pin.is_none(),
                    "do not weaken stronger existing record"
                );
            }
        }
    }

    #[test]
    fn historical_v2_wider_salts_verify_without_downgrade_and_weak_imports_upgrade() {
        let pin = "4826";
        for (length, iterations) in [
            (SALT_LEN_BYTES, PBKDF2_ITERATIONS),
            (17, PBKDF2_ITERATIONS),
            (32, PBKDF2_ITERATIONS),
            (MAX_V2_SALT_LEN_BYTES, PBKDF2_ITERATIONS + 1),
            (MAX_V2_SALT_LEN_BYTES, 1),
        ] {
            let salt = vec![0x7au8; length];
            let hash = derive_key(pin, &salt, iterations).unwrap();
            let stored = serde_json::json!({
                "version":2, "algorithm":"pbkdf2-sha256", "iterations":iterations,
                "salt":hex_encode(&salt).to_ascii_uppercase(), "hash":hex_encode(&hash)
            });
            let wrong = verify_pin("9999", &stored).unwrap();
            assert!(!wrong.valid && wrong.upgraded_pin.is_none());
            let correct = verify_pin(pin, &stored).unwrap();
            assert!(correct.valid);
            if iterations < PBKDF2_ITERATIONS {
                let upgrade = correct
                    .upgraded_pin
                    .expect("weak historical import must upgrade");
                assert_eq!(upgrade.salt.len(), SALT_LEN_BYTES * 2);
                assert_eq!(upgrade.iterations, PBKDF2_ITERATIONS as u32);
                let upgraded = verify_pin(pin, &serde_json::to_value(upgrade).unwrap()).unwrap();
                assert!(upgraded.valid && upgraded.upgraded_pin.is_none());
            } else {
                assert!(
                    correct.upgraded_pin.is_none(),
                    "do not replace a valid wider salt or stronger work factor"
                );
            }
        }
        for malformed in [
            "a".repeat(30),
            "a".repeat(33),
            "a".repeat(127),
            "a".repeat(129),
            "a".repeat(130),
            "g".repeat(128),
            format!("a{}a", "é".repeat(63)),
        ] {
            assert!(hex_decode_v2_salt(&malformed).is_err());
        }
    }

    #[test]
    fn valid_hex_case_and_legacy_salt_text_are_preserved() {
        let pin = "4826";
        let mut stored = hash_pin(pin).unwrap();
        stored.salt.make_ascii_uppercase();
        stored.hash.make_ascii_uppercase();
        assert!(
            verify_pin(pin, &serde_json::to_value(stored).unwrap())
                .unwrap()
                .valid
        );
        // The browser supports longer hex salt text; v1 hashes the characters
        // as provided, not decoded bytes. Preserve their case and exact length.
        let salt = format!("A{}", "b".repeat(32));
        let hash = hex_encode(&compute_legacy_sha256(&salt, pin).unwrap()).to_ascii_uppercase();
        let legacy = serde_json::json!({"salt":salt,"hash":hash,"version":1});
        let result = verify_pin(pin, &legacy).unwrap();
        assert!(result.valid && result.upgraded_pin.is_some());
        let wrong = verify_pin("9999", &legacy).unwrap();
        assert!(!wrong.valid && wrong.upgraded_pin.is_none());
    }

    #[test]
    fn red_malformed_legacy_record_refuses_without_panic() {
        let record =
            serde_json::json!({"version":1,"salt":"a1b2c3d4e5f607182930415263748596","hash":""});
        let result = std::panic::catch_unwind(|| verify_pin("1234", &record));
        assert!(
            result.is_ok(),
            "native verifier panicked on malformed legacy record"
        );
        assert!(result.unwrap().is_err());
    }

    #[test]
    fn red_malformed_unicode_hex_refuses_without_panic() {
        let record = serde_json::json!({"version":2,"algorithm":"pbkdf2-sha256","salt":"€a","hash":"0".repeat(64),"iterations":100000});
        let result = std::panic::catch_unwind(|| verify_pin("1234", &record));
        assert!(
            result.is_ok(),
            "native verifier panicked on malformed Unicode hex"
        );
        assert!(result.unwrap().is_err());
    }
}
