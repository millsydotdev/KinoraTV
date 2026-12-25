//! Typed flat JSON boundary for native saved-source commands. Keep the
//! existing renderer command names and top-level camelCase argument shape.

use crate::{ingest, xtream};
use serde::de::DeserializeOwned;
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StalkerAddSaved {
    pub owner_id: String,
    pub portal_url: String,
    pub mac: String,
    pub name: String,
    pub operation_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StalkerOpenCatchupSaved {
    pub owner_id: String,
    pub item_id: String,
    pub start_timestamp: u64,
    pub duration_sec: u32,
    pub publication: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OpenXtreamStream {
    pub source_id: String,
    pub stream_type: String,
    pub item_id: String,
    pub extension: Option<String>,
    pub publication: String,
    pub parent_series: Option<String>,
    pub detail_publication: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OpenXtreamCatchup {
    pub source_id: String,
    pub stream_id: String,
    pub start_timestamp: i64,
    pub duration_mins: u32,
    pub publication: String,
    pub owner: Option<xtream::CatchupOwnerProof>,
}

pub(crate) fn invalid_request() -> ingest::IngestError {
    ingest::IngestError::new(
        ingest::ErrorCode::Storage,
        "The saved source request could not be read. Select the current source again.",
    )
}

pub(crate) fn decode<T: DeserializeOwned>(
    payload: &serde_json::Value,
) -> Result<T, ingest::IngestError> {
    // Serde also supports sequence-to-struct decoding in some formats. Only
    // a flat JSON object is valid at the previous named-argument IPC boundary.
    if !payload.is_object() {
        return Err(invalid_request());
    }
    T::deserialize(payload).map_err(|_| invalid_request())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn stalker_named_arguments_keep_existing_wire_shape() {
        let input = json!({
            "ownerId": "stalker-owner-a", "portalUrl": "https://portal.example/c",
            "mac": "00:00:00:00:00:01", "name": "Fixture A", "operationId": "stalker-add"
        });
        let args: StalkerAddSaved = decode(&input).unwrap();
        assert_eq!(args.owner_id, "stalker-owner-a");
        assert_eq!(args.portal_url, "https://portal.example/c");
        assert_eq!(args.mac, "00:00:00:00:00:01");
        assert_eq!(args.name, "Fixture A");
        assert_eq!(args.operation_id, "stalker-add");
        let catchup = json!({
            "ownerId": "stalker-owner-a", "itemId": "same",
            "startTimestamp": 100, "durationSec": 60, "publication": 4
        });
        let args: StalkerOpenCatchupSaved = decode(&catchup).unwrap();
        assert_eq!(args.owner_id, "stalker-owner-a");
        assert_eq!(args.item_id, "same");
        assert_eq!(args.start_timestamp, 100);
        assert_eq!(args.duration_sec, 60);
        assert_eq!(args.publication, 4);
    }

    #[test]
    fn xtream_optional_and_exact_owner_arguments_keep_existing_wire_shape() {
        let stream = json!({
            "sourceId": "xt-fixture", "streamType": "movie", "itemId": "7",
            "publication": "fixture-publication"
        });
        let args: OpenXtreamStream = decode(&stream).unwrap();
        assert_eq!(args.source_id, "xt-fixture");
        assert_eq!(args.stream_type, "movie");
        assert_eq!(args.item_id, "7");
        assert_eq!(args.publication, "fixture-publication");
        assert_eq!(args.extension, None);
        assert_eq!(args.parent_series, None);
        assert_eq!(args.detail_publication, None);
        // Optional missing and explicit null were both accepted by the
        // previous named command argument decoder, as were unrelated keys.
        let nulls = json!({
            "sourceId": "xt-fixture", "streamType": "movie", "itemId": "7",
            "publication": "fixture-publication", "extension": null,
            "parentSeries": null, "detailPublication": null, "unknown": true
        });
        let args: OpenXtreamStream = decode(&nulls).unwrap();
        assert_eq!(args.extension, None);
        assert_eq!(args.parent_series, None);
        assert_eq!(args.detail_publication, None);
        let series = json!({
            "sourceId": "xt-fixture", "streamType": "series", "itemId": "same",
            "publication": "fixture-publication", "extension": "mp4",
            "parentSeries": "parent-a", "detailPublication": "detail-a"
        });
        let args: OpenXtreamStream = decode(&series).unwrap();
        assert_eq!(args.extension.as_deref(), Some("mp4"));
        assert_eq!(args.parent_series.as_deref(), Some("parent-a"));
        assert_eq!(args.detail_publication.as_deref(), Some("detail-a"));

        let catchup = json!({
            "sourceId": "xt-fixture", "streamId": "7", "startTimestamp": 100,
            "durationMins": 5, "publication": "fixture-publication",
            "owner": {"accountSha256": "account-a", "channelSha256": "channel-a"}
        });
        let args: OpenXtreamCatchup = decode(&catchup).unwrap();
        assert_eq!(args.source_id, "xt-fixture");
        assert_eq!(args.stream_id, "7");
        assert_eq!(args.start_timestamp, 100);
        assert_eq!(args.duration_mins, 5);
        assert_eq!(args.publication, "fixture-publication");
        assert_eq!(serde_json::to_value(args.owner).unwrap(), catchup["owner"]);
        let mut legacy = catchup;
        legacy.as_object_mut().unwrap().remove("owner");
        assert!(decode::<OpenXtreamCatchup>(&legacy)
            .unwrap()
            .owner
            .is_none());
        legacy["owner"] = serde_json::Value::Null;
        assert!(decode::<OpenXtreamCatchup>(&legacy)
            .unwrap()
            .owner
            .is_none());
    }

    #[test]
    fn malformed_required_or_optional_fields_reject_without_reflecting_input() {
        let bad = json!({
            "sourceId": "xt-fixture", "streamType": "movie", "itemId": "7",
            "publication": {"sensitive": "fixture-secret"}
        });
        let error = decode::<OpenXtreamStream>(&bad).err().unwrap();
        assert_eq!(error, invalid_request());
        assert!(!error.message.contains("fixture-secret"));
        assert!(decode::<OpenXtreamStream>(&json!({
            "sourceId": "xt-fixture", "streamType": "movie", "itemId": "7",
            "publication": "fixture", "extension": 3
        }))
        .is_err());
        assert!(decode::<StalkerAddSaved>(&json!({
            "ownerId": "stalker-owner-a", "portalUrl": "https://portal.example/c",
            "mac": "00:00:00:00:00:01", "name": "Fixture A"
        }))
        .is_err());
        assert!(decode::<StalkerOpenCatchupSaved>(&json!({
            "ownerId": "stalker-owner-a", "itemId": "same",
            "startTimestamp": -1, "durationSec": 60, "publication": 4
        }))
        .is_err());
        assert!(decode::<OpenXtreamCatchup>(&json!({
            "sourceId": "xt-fixture", "streamId": "7", "startTimestamp": 100,
            "durationMins": 5, "publication": "fixture-publication",
            "owner": {"accountSha256": "account-a"}
        }))
        .is_err());
        assert!(decode::<StalkerAddSaved>(&json!(["a", "b", "c", "d", "e"])).is_err());
        assert!(decode::<StalkerAddSaved>(&json!(null)).is_err());
    }
}
