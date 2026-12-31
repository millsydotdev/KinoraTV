//! Kinora native shell. The React UI owns presentation and demo state; Rust owns native concerns:
//! `app_info`, guarded M3U and Xtream catalogue ingestion, guarded artwork,
//! playlist ingestion
//! (`fetch_playlist`, `parse_playlist_text`), guarded HLS playback
//! (`open_stream`, `close_stream` and the `kstream` protocol, see `stream.rs`), saved sources
//! (`load_sources`, `save_sources`, see `sources.rs`), XMLTV guides (`fetch_guide`,
//! `import_guide_file`, `load_guide`, `guide_channels`, `guide_programmes`, `remove_guide`, see
//! `guides.rs` and `xmltv.rs`), and user-supplied source indexes (`fetch_source_index`, see
//! `source_index.rs`).

#![cfg_attr(not(feature = "desktop"), allow(dead_code))]

mod artwork;
mod dash;
mod dlna;
#[cfg(any(feature = "desktop", test))]
mod downloader;
#[cfg(any(feature = "desktop", test))]
mod dvr;
mod fetch;
#[cfg(feature = "desktop")]
mod google_cast;
mod guides;
mod headless;
mod hls;
mod ingest;
pub mod lan_proxy;
#[cfg(feature = "desktop")]
mod linux_speech;
#[cfg(any(feature = "desktop", test))]
mod local_media;
mod m3u;
mod metadata_vault;
pub mod parking;
mod person_artwork;
#[cfg(any(feature = "desktop", test))]
mod profile_preference_writer;
#[cfg(any(feature = "desktop", test))]
mod provider_ipc;
// Unit-test the native PIN authority without enabling the desktop shell.
#[cfg(any(feature = "desktop", test))]
mod pin;
mod receiver_relay;
mod remote_server;
#[cfg(any(feature = "desktop", test))]
mod series_admission;
#[cfg(any(feature = "desktop", test))]
mod setup_fetch;
mod source_directory_authority;
mod source_index;
mod source_index_store;
mod sources;
// Saved-source admission validates Stalker bindings in all native builds.
mod stalker;
mod stream;
mod updater;
mod xmltv;
// Keep production headless unchanged; exercise the same provider module in unit tests.
#[cfg(any(feature = "desktop", test))]
mod xtream;
mod xtream_ref;

pub use headless::{default_server_data_dir, hydrate_headless_sources, run_headless_server};

#[cfg(feature = "desktop")]
mod desktop {
    use super::*;
    use serde::Serialize;
    use tauri::Manager;

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct ChannelLogo {
        mime_type: &'static str,
        bytes: Vec<u8>,
    }

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct ArtworkFetchResponse {
        artwork: Option<ChannelLogo>,
        failure: Option<artwork::ArtworkFailure>,
    }

    #[cfg(test)]
    pub(crate) use artwork::{detect_raster_mime as logo_mime, is_region_block};

    /// Fetches a small raster playlist logo through the guarded artwork service.
    #[tauri::command]
    async fn fetch_channel_logo(
        url: Option<String>,
        channel_key: Option<String>,
        tvg_id: Option<String>,
        artwork: tauri::State<'_, artwork::ArtworkStore>,
    ) -> Result<Option<ChannelLogo>, ingest::IngestError> {
        let res = artwork
            .get_or_fetch_logo(url.as_deref(), channel_key.as_deref(), tvg_id.as_deref())
            .await?;
        Ok(res.map(|a| ChannelLogo {
            mime_type: a.mime_type,
            bytes: a.bytes,
        }))
    }

    /// Fetches a programme artwork image through the guarded artwork service.
    #[tauri::command]
    async fn fetch_programme_artwork(
        url: String,
        artwork: tauri::State<'_, artwork::ArtworkStore>,
    ) -> Result<Option<ChannelLogo>, ingest::IngestError> {
        let res = artwork
            .get_or_fetch_artwork(&format!("url:{url}"), Some(&url))
            .await?;
        Ok(res.map(|a| ChannelLogo {
            mime_type: a.mime_type,
            bytes: a.bytes,
        }))
    }

    /// Exact native committed XMLTV programme owner, not a renderer URL.
    #[tauri::command]
    async fn programme_artwork_receipt(
        origin: guides::ProgrammeArtworkOrigin,
        guides: tauri::State<'_, guides::GuideStore>,
        artwork: tauri::State<'_, artwork::ArtworkStore>,
    ) -> Result<Option<guides::ProgrammeArtworkWireReceipt>, ingest::IngestError> {
        guides.programme_artwork_wire(&origin, &artwork).await
    }

    #[tauri::command]
    async fn programme_artwork_retry(
        origin: guides::ProgrammeArtworkOrigin,
        failed_sha256: String,
        guides: tauri::State<'_, guides::GuideStore>,
        artwork: tauri::State<'_, artwork::ArtworkStore>,
    ) -> Result<guides::ProgrammeArtworkRetryOutcome, ingest::IngestError> {
        Ok(guides
            .retry_programme_artwork(&origin, &failed_sha256, &artwork)
            .await)
    }

    /// Fetches and persistently caches typed artwork (movie poster, backdrop, season poster, still).
    #[tauri::command]
    async fn fetch_artwork(
        artwork_key: String,
        url: Option<String>,
        force_refresh: Option<bool>,
        artwork: tauri::State<'_, artwork::ArtworkStore>,
    ) -> Result<ArtworkFetchResponse, ingest::IngestError> {
        let res = artwork
            .get_or_fetch_artwork_diagnostic_opts(
                &artwork_key,
                url.as_deref(),
                force_refresh.unwrap_or(false),
            )
            .await?;
        Ok(ArtworkFetchResponse {
            artwork: res.artwork.map(|a| ChannelLogo {
                mime_type: a.mime_type,
                bytes: a.bytes,
            }),
            failure: res.failure,
        })
    }

    #[tauri::command]
    fn artwork_cache_stats(
        artwork: tauri::State<'_, artwork::ArtworkStore>,
    ) -> artwork::ArtworkCacheStats {
        artwork.cache_stats()
    }

    #[tauri::command]
    fn clear_artwork_cache(artwork: tauri::State<'_, artwork::ArtworkStore>) -> u64 {
        artwork.clear_cache()
    }

    #[tauri::command]
    fn retry_failed_artwork(artwork: tauri::State<'_, artwork::ArtworkStore>) {
        artwork.clear_failed();
    }

    #[tauri::command]
    fn load_local_media_artwork(
        media_id: String,
        variant: Option<String>,
        engine: tauri::State<'_, local_media::LocalMediaEngine>,
    ) -> Option<ChannelLogo> {
        let kind = variant.as_deref().unwrap_or("poster");
        engine
            .read_local_artwork(&media_id, kind)
            .map(|a| ChannelLogo {
                mime_type: a.mime_type,
                bytes: a.bytes,
            })
    }

    /// Queries an approved metadata provider API (TMDB, TVmaze, or TVDB).
    #[tauri::command]
    async fn fetch_metadata(
        url: String,
        auth_header: Option<String>,
        people: tauri::State<'_, person_artwork::PersonPortraitOwners>,
        vault: tauri::State<'_, metadata_vault::MetadataVault>,
    ) -> Result<String, ingest::IngestError> {
        let ticket = people.begin_detail_checked(&url, auth_header.as_deref(), || {
            checked_tmdb_portrait_digest(&vault)
        });
        match fetch::fetch_metadata_attested(&url, auth_header.as_deref()).await {
            Ok((raw, exact)) => Ok(people.complete(&url, raw, exact, ticket)),
            Err(error) => {
                people.cancel(ticket);
                Err(error)
            }
        }
    }

    fn checked_tmdb_portrait_digest(vault: &metadata_vault::MetadataVault) -> Option<[u8; 32]> {
        let credentials = vault.load_checked().ok()?;
        let key = credentials.tmdb_api_key.trim();
        (!key.is_empty() && key.len() <= 4096).then(|| openssl::sha::sha256(key.as_bytes()))
    }

    #[tauri::command]
    fn set_metadata_portrait_consent(
        tmdb_enabled: bool,
        tvmaze_enabled: bool,
        people: tauri::State<'_, person_artwork::PersonPortraitOwners>,
        vault: tauri::State<'_, metadata_vault::MetadataVault>,
    ) -> serde_json::Value {
        let tmdb = people.configure_checked(
            || {
                if tmdb_enabled {
                    checked_tmdb_portrait_digest(&vault)
                } else {
                    None
                }
            },
            tvmaze_enabled,
        );
        serde_json::json!({"tmdbEnabled":tmdb,"tvmazeEnabled":tvmaze_enabled})
    }

    #[tauri::command]
    async fn metadata_person_portrait(
        artwork_key: String,
        people: tauri::State<'_, person_artwork::PersonPortraitOwners>,
        artwork: tauri::State<'_, artwork::ArtworkStore>,
    ) -> Result<Option<person_artwork::PersonPortraitWire>, ingest::IngestError> {
        people.portrait(&artwork_key, &artwork).await
    }

    /// Queries an approved subtitle provider or downloads subtitle text (OpenSubtitles).
    #[tauri::command]
    async fn fetch_subtitle(
        url: String,
        api_key: Option<String>,
    ) -> Result<String, ingest::IngestError> {
        fetch::fetch_subtitle(&url, api_key.as_deref()).await
    }

    /// Downloads a subtitle file via OpenSubtitles REST API v1 POST `/api/v1/download`.
    #[tauri::command]
    async fn download_opensubtitles_file(
        file_id: u64,
        api_key: Option<String>,
    ) -> Result<String, ingest::IngestError> {
        fetch::download_opensubtitles_file(file_id, api_key.as_deref()).await
    }

    /// Fetches a public podcast RSS/Atom feed or OPDS catalogue XML/JSON through the guarded client.
    #[tauri::command]
    async fn fetch_feed_xml(
        url: String,
        accept: Option<String>,
    ) -> Result<String, ingest::IngestError> {
        fetch::fetch_feed_xml(&url, accept.as_deref()).await
    }

    /// Executes a guarded native HTTP request to a user-configured Jellyfin, Emby, or Plex media server.
    #[tauri::command]
    async fn media_server_request(
        url: String,
        method: String,
        headers: std::collections::HashMap<String, String>,
        body: Option<String>,
    ) -> Result<fetch::MediaServerResponse, ingest::IngestError> {
        fetch::media_server_request(&url, &method, &headers, body.as_deref()).await
    }

    /// Sends an authenticated or public request to Trakt.tv REST API.
    #[tauri::command]
    async fn fetch_trakt(
        url: String,
        method: String,
        client_id: String,
        access_token: Option<String>,
        body: Option<String>,
    ) -> Result<String, ingest::IngestError> {
        fetch::fetch_trakt_api(
            &url,
            &method,
            &client_id,
            access_token.as_deref(),
            body.as_deref(),
        )
        .await
    }

    /// Sends a bounded JSON POST request to an approved metadata provider API (e.g. TVDB v4 login).
    #[tauri::command]
    async fn post_metadata(
        url: String,
        body_json: String,
        auth_header: Option<String>,
    ) -> Result<String, ingest::IngestError> {
        fetch::post_metadata(&url, &body_json, auth_header.as_deref()).await
    }

    #[tauri::command]
    fn save_metadata_credentials(
        credentials: metadata_vault::MetadataCredentials,
        vault: tauri::State<'_, metadata_vault::MetadataVault>,
        people: tauri::State<'_, person_artwork::PersonPortraitOwners>,
    ) -> Result<(), ingest::IngestError> {
        people.mutate_tmdb_credentials(|| vault.save_metadata(credentials))
    }

    #[tauri::command]
    fn load_media_server_tokens(
        vault: tauri::State<'_, metadata_vault::MetadataVault>,
    ) -> Result<std::collections::BTreeMap<String, String>, ingest::IngestError> {
        Ok(vault.load_checked()?.media_server_tokens)
    }

    #[tauri::command]
    fn save_media_server_tokens(
        tokens: std::collections::BTreeMap<String, String>,
        vault: tauri::State<'_, metadata_vault::MetadataVault>,
    ) -> Result<bool, ingest::IngestError> {
        vault.save_media_server_tokens(tokens)?;
        Ok(vault.media_server_tokens_are_persistent())
    }

    #[tauri::command]
    fn load_metadata_credentials(
        vault: tauri::State<'_, metadata_vault::MetadataVault>,
    ) -> Result<metadata_vault::MetadataCredentials, ingest::IngestError> {
        let mut credentials = vault.load_checked()?;
        credentials.clear_podcast_profiles();
        Ok(credentials)
    }

    #[tauri::command]
    fn load_podcast_profile(
        profile_id: String,
        vault: tauri::State<'_, metadata_vault::MetadataVault>,
    ) -> Result<Option<String>, ingest::IngestError> {
        vault.load_podcast_profile(&profile_id)
    }

    #[tauri::command]
    fn save_podcast_profile(
        profile_id: String,
        data: String,
        vault: tauri::State<'_, metadata_vault::MetadataVault>,
    ) -> Result<(), ingest::IngestError> {
        vault.save_podcast_profile(&profile_id, data)
    }

    #[tauri::command]
    fn clear_podcast_profile(
        profile_id: String,
        vault: tauri::State<'_, metadata_vault::MetadataVault>,
    ) -> Result<(), ingest::IngestError> {
        vault.clear_podcast_profile(&profile_id)
    }

    #[tauri::command]
    fn clear_metadata_credentials(
        vault: tauri::State<'_, metadata_vault::MetadataVault>,
        people: tauri::State<'_, person_artwork::PersonPortraitOwners>,
    ) -> Result<(), ingest::IngestError> {
        people.mutate_tmdb_credentials(|| {
            vault.save_metadata(metadata_vault::MetadataCredentials::default())
        })
    }

    #[tauri::command]
    fn load_trakt_credentials(
        profile_id: String,
        vault: tauri::State<'_, metadata_vault::MetadataVault>,
    ) -> Result<Option<metadata_vault::TraktProfileCredentials>, ingest::IngestError> {
        vault.load_trakt_profile_checked(&profile_id)
    }

    #[tauri::command]
    fn save_trakt_credentials(
        profile_id: String,
        credentials: metadata_vault::TraktProfileCredentials,
        vault: tauri::State<'_, metadata_vault::MetadataVault>,
    ) -> Result<(), ingest::IngestError> {
        vault.save_trakt_profile(&profile_id, credentials)
    }

    #[tauri::command]
    fn clear_trakt_credentials(
        profile_id: String,
        vault: tauri::State<'_, metadata_vault::MetadataVault>,
    ) -> Result<(), ingest::IngestError> {
        vault.clear_trakt_profile(&profile_id)
    }

    /// Checks for application updates from the official release manifest with TTL + ETag caching.
    #[tauri::command]
    async fn check_for_updates(
        endpoint: Option<String>,
        allow_prereleases: Option<bool>,
        force: Option<bool>,
        cache: tauri::State<'_, updater::UpdaterCache>,
        remote_mgr: tauri::State<'_, remote_server::RemoteServerManager>,
        app: tauri::AppHandle,
    ) -> Result<updater::UpdateCheckResult, ingest::IngestError> {
        if !updater::UpdateBundleLane::from_identifier(&app.config().identifier).updates_enabled() {
            return Err(ingest::IngestError::new(
                ingest::ErrorCode::Blocked,
                "Staging updates are disabled until a signed staging manifest is available.",
            ));
        }
        let current_version = app.package_info().version.to_string();
        let result = updater::check_for_updates_in_lane(
            &cache,
            updater::UpdateBundleLane::from_identifier(&app.config().identifier),
            endpoint,
            &current_version,
            allow_prereleases.unwrap_or(false),
            force.unwrap_or(false),
        )
        .await?;
        remote_mgr.set_update_status(&result).await;
        Ok(result)
    }

    #[derive(serde::Serialize, Clone)]
    #[serde(rename_all = "camelCase")]
    struct UpdateProgressPayload {
        stage: &'static str,
        percent: Option<u8>,
        downloaded_bytes: u64,
        total_bytes: u64,
    }

    #[derive(serde::Serialize)]
    #[serde(rename_all = "camelCase")]
    struct UpdateInstallOutcome {
        success: bool,
        restart_required: bool,
        installed_version: Option<String>,
        installed_build_commit: Option<String>,
        error: Option<String>,
    }

    /// Downloads, cryptographically verifies the Minisign signature against the bundled public key,
    /// and installs a discovered update through `tauri-plugin-updater` for either Stable or Pre-release channels.
    #[tauri::command]
    async fn install_discovered_update(
        manifest_url: Option<String>,
        expected_version: String,
        expected_commit: String,
        allow_prereleases: Option<bool>,
        app: tauri::AppHandle,
    ) -> Result<UpdateInstallOutcome, ingest::IngestError> {
        use tauri::Emitter;
        use tauri_plugin_updater::UpdaterExt;

        if !updater::UpdateBundleLane::from_identifier(&app.config().identifier).updates_enabled() {
            return Err(ingest::IngestError::new(
                ingest::ErrorCode::Blocked,
                "Staging updates are disabled until a signed staging manifest is available.",
            ));
        }

        let allow_loopback = cfg!(dev) && cfg!(feature = "loopback-fixtures");
        let caps = updater::current_install_capabilities();
        if !caps.can_self_install && !allow_loopback {
            return Ok(UpdateInstallOutcome {
                success: false,
                restart_required: false,
                installed_version: None,
                installed_build_commit: None,
                error: Some(
                    caps.hint
                        .unwrap_or(
                            "In-app self-update is not available for this package format. Download the latest release from GitHub.",
                        )
                        .to_string(),
                ),
            });
        }

        // Reject malformed or absent selection before making a request.
        if updater::parse_semver_full(&expected_version).is_none()
            || !updater::valid_build_commit(&expected_commit)
        {
            return Err(ingest::IngestError::new(
                ingest::ErrorCode::InvalidUrl,
                "An exact update version and build identifier are required. Check for updates again.",
            ));
        }
        let current_version = app.package_info().version.to_string();
        if updater::parse_semver_full(&current_version).is_none() {
            return Err(ingest::IngestError::new(
                ingest::ErrorCode::InvalidUrl,
                "Installed version could not be verified.",
            ));
        }

        let lane = updater::UpdateBundleLane::from_identifier(&app.config().identifier);
        let target_endpoint = lane
            .endpoint(manifest_url.as_deref(), allow_loopback)?
            .unwrap_or_else(|| updater::DEFAULT_UPDATE_ENDPOINT.to_owned());
        let validated_url =
            updater::is_trusted_manifest_endpoint(&target_endpoint, allow_loopback)?;

        let manifest_text = match fetch::fetch_updater_json(validated_url.as_str(), None).await? {
            fetch::UpdaterHttpReply::Ok { body, .. } => body,
            fetch::UpdaterHttpReply::NotModified => {
                return Err(ingest::IngestError::new(
                    ingest::ErrorCode::Network,
                    "Update manifest was unexpectedly not modified.",
                ));
            }
        };
        let parsed_manifest: updater::UpdateManifest = serde_json::from_str(&manifest_text)
            .map_err(|_| {
                ingest::IngestError::new(
                    ingest::ErrorCode::InvalidUrl,
                    "Update manifest is invalid JSON.",
                )
            })?;
        lane.validate_manifest_for_endpoint(
            validated_url.as_str(),
            &parsed_manifest,
            allow_loopback,
        )?;
        updater::validate_install_selection(
            &parsed_manifest,
            &current_version,
            &expected_version,
            &expected_commit,
            lane.allow_prereleases(allow_prereleases.unwrap_or(false)),
        )?;
        let allow_same_version_refresh = updater::is_newer_same_version_build(
            &parsed_manifest,
            &current_version,
            updater::current_build_commit(),
            updater::current_build_timestamp(),
        );
        if !updater::is_newer(&parsed_manifest.version, &current_version)
            && !allow_same_version_refresh
        {
            return Ok(UpdateInstallOutcome {
                success: false,
                restart_required: false,
                installed_version: None,
                installed_build_commit: None,
                error: Some(
                    "The selected version and build are not newer than this installation.".into(),
                ),
            });
        }

        let selected_version = expected_version.clone();
        let updater_client = app
            .updater_builder()
            .endpoints(vec![validated_url.clone()])
            .map_err(|e| {
                ingest::IngestError::new(
                    ingest::ErrorCode::InvalidUrl,
                    format!("Could not configure updater endpoint: {e}"),
                )
            })?
            .version_comparator(move |current, remote| {
                let remote_version = remote.version.to_string();
                updater::exact_release_version(&remote_version, &selected_version)
                    && (updater::is_newer(&remote_version, &current.to_string())
                        || (updater::exact_release_version(&remote_version, &current.to_string())
                            && allow_same_version_refresh))
            })
            .build()
            .map_err(|e| {
                ingest::IngestError::new(
                    ingest::ErrorCode::Network,
                    format!("Could not initialize updater: {e}"),
                )
            })?;

        let manifest: serde_json::Value = serde_json::from_str(&manifest_text).map_err(|_| {
            ingest::IngestError::new(
                ingest::ErrorCode::InvalidUrl,
                "Update manifest is invalid JSON.",
            )
        })?;
        let Some(update) = updater_client.restore_update(manifest).map_err(|_| {
            ingest::IngestError::new(
                ingest::ErrorCode::Network,
                "Update manifest did not contain a valid signed update for this platform.",
            )
        })?
        else {
            return Ok(UpdateInstallOutcome {
                success: false,
                restart_required: false,
                installed_version: None,
                installed_build_commit: None,
                error: Some(
                    "No newer signed update package is available for this platform.".into(),
                ),
            });
        };

        let target_version = update.version.clone();
        lane.validate_asset(
            update.download_url.as_str(),
            &target_version,
            allow_loopback,
        )?;
        // restore_update consumes the exact previously read JSON (no second network fetch).
        // Validate the plugin interpretation before any bytes are downloaded or installed.
        if !updater::exact_release_version(&target_version, &expected_version) {
            return Err(ingest::IngestError::new(
                ingest::ErrorCode::InvalidUrl,
                "Native updater restored a different version than the selected release.",
            ));
        }
        // Receipt for the admitted manifest whose exact artifact will be
        // signature-verified before installation; the running build identity
        // must be confirmed by app_info after restart.
        let installed_build_commit = parsed_manifest.build_commit.clone();
        let _ = app.emit(
            "kinora:update_progress",
            UpdateProgressPayload {
                stage: "downloading",
                percent: Some(0),
                downloaded_bytes: 0,
                total_bytes: 0,
            },
        );

        let (bytes, _) = fetch::download_bytes_with_progress(
            update.download_url.as_str(),
            &fetch::Policy::updater_asset(),
            "application/octet-stream",
            |downloaded, total| {
                let downloaded_bytes = downloaded as u64;
                let total_bytes = total.unwrap_or_default() as u64;
                let percent = (total_bytes > 0)
                    .then(|| ((downloaded_bytes.saturating_mul(100) / total_bytes).min(100)) as u8);
                let _ = app.emit(
                    "kinora:update_progress",
                    UpdateProgressPayload {
                        stage: "downloading",
                        percent,
                        downloaded_bytes,
                        total_bytes,
                    },
                );
            },
        )
        .await
        .map_err(|e| {
            ingest::IngestError::new(
                ingest::ErrorCode::Network,
                format!("Update download failed: {e}"),
            )
        })?;

        let _ = app.emit(
            "kinora:update_progress",
            UpdateProgressPayload {
                stage: "verifying",
                percent: Some(100),
                downloaded_bytes: bytes.len() as u64,
                total_bytes: bytes.len() as u64,
            },
        );
        update.verify(&bytes).map_err(|e| {
            ingest::IngestError::new(
                ingest::ErrorCode::Storage,
                format!("Update signature verification failed: {e}"),
            )
        })?;

        let final_len = bytes.len() as u64;
        let _ = app.emit(
            "kinora:update_progress",
            UpdateProgressPayload {
                stage: "verified",
                percent: Some(100),
                downloaded_bytes: final_len,
                total_bytes: final_len,
            },
        );

        let _ = app.emit(
            "kinora:update_progress",
            UpdateProgressPayload {
                stage: "installing",
                percent: Some(100),
                downloaded_bytes: final_len,
                total_bytes: final_len,
            },
        );

        update.install(bytes).map_err(|e| {
            ingest::IngestError::new(
                ingest::ErrorCode::Storage,
                format!("Update installation failed (previous version remains intact): {e}"),
            )
        })?;

        let _ = app.emit(
            "kinora:update_progress",
            UpdateProgressPayload {
                stage: "restartRequired",
                percent: Some(100),
                downloaded_bytes: final_len,
                total_bytes: final_len,
            },
        );

        Ok(UpdateInstallOutcome {
            success: true,
            restart_required: true,
            installed_version: Some(target_version),
            installed_build_commit,
            error: None,
        })
    }

    /// Cleanly restarts Kinora after an installed update or to recover uncertain saved-source state.
    #[tauri::command]
    fn restart_app(app: tauri::AppHandle) {
        app.restart();
    }

    #[tauri::command]
    async fn prepare_xtream_source(
        source_id: String,
        reconnect: bool,
        server: String,
        username: String,
        password: String,
        providers: tauri::State<'_, xtream::Providers>,
        store: tauri::State<'_, sources::Store>,
    ) -> Result<xtream::PreparedProviderReceipt, ingest::IngestError> {
        providers
            .prepare_source(&store, &source_id, reconnect, &server, &username, &password)
            .await
    }
    #[tauri::command]
    fn cancel_prepared_xtream_source(
        token: String,
        providers: tauri::State<'_, xtream::Providers>,
    ) -> bool {
        providers.cancel_prepared_source(&token)
    }
    #[tauri::command]
    async fn commit_prepared_xtream_source(
        source_id: String,
        token: String,
        name: String,
        providers: tauri::State<'_, xtream::Providers>,
        store: tauri::State<'_, sources::Store>,
    ) -> Result<xtream::CommittedProviderReceipt, ingest::IngestError> {
        providers.commit_prepared_source(&store, &source_id, &token, &name, now_ms() as f64)
    }

    #[tauri::command]
    async fn refresh_xtream(
        source_id: String,
        providers: tauri::State<'_, xtream::Providers>,
    ) -> Result<xtream::Catalogue, ingest::IngestError> {
        let catalogue = providers.catalogue(&source_id).await?;
        Ok(providers.frontend_catalogue(&source_id, catalogue))
    }

    #[tauri::command]
    async fn xtream_series_details(
        source_id: String,
        series_id: String,
        providers: tauri::State<'_, xtream::Providers>,
    ) -> Result<xtream::SeriesDetails, ingest::IngestError> {
        providers.series_details(&source_id, &series_id).await
    }

    #[tauri::command]
    async fn xtream_artwork(
        artwork_key: String,
        providers: tauri::State<'_, xtream::Providers>,
        artwork: tauri::State<'_, artwork::ArtworkStore>,
    ) -> Result<Option<xtream::Artwork>, ingest::IngestError> {
        Ok(providers
            .artwork(&artwork_key, &artwork)
            .await?
            .map(|(mime_type, bytes)| xtream::Artwork { mime_type, bytes }))
    }

    #[tauri::command]
    async fn xtream_artwork_receipt(
        artwork_key: String,
        providers: tauri::State<'_, xtream::Providers>,
        artwork: tauri::State<'_, artwork::ArtworkStore>,
    ) -> Result<Option<xtream::OwnedArtworkWireReceipt>, ingest::IngestError> {
        providers.owned_artwork_wire(&artwork_key, &artwork).await
    }

    #[tauri::command]
    async fn xtream_artwork_retry(
        artwork_key: String,
        failed_sha256: String,
        providers: tauri::State<'_, xtream::Providers>,
        artwork: tauri::State<'_, artwork::ArtworkStore>,
    ) -> Result<xtream::OwnedArtworkRetryOutcome, ingest::IngestError> {
        // Only the exact opaque typed handle and failed-byte digest cross IPC.
        // The native provider owns the address; no arbitrary URL or cache path.
        Ok(providers
            .retry_owned_artwork(&artwork_key, &failed_sha256, &artwork)
            .await)
    }

    #[tauri::command]
    fn load_xtream_catalogue(
        source_id: String,
        providers: tauri::State<'_, xtream::Providers>,
    ) -> Option<xtream::Catalogue> {
        providers
            .load_cache(&source_id)
            .map(|catalogue| providers.frontend_catalogue(&source_id, catalogue))
    }

    #[tauri::command]
    fn disconnect_xtream(
        source_id: String,
        expected: sources::SavedXtreamSource,
        providers: tauri::State<'_, xtream::Providers>,
        store: tauri::State<'_, sources::Store>,
    ) -> Result<xtream::RemovedProviderReceipt, ingest::IngestError> {
        providers.remove_saved_source(&store, &source_id, &expected)
    }

    #[tauri::command]
    fn is_xtream_connected(
        source_id: String,
        providers: tauri::State<'_, xtream::Providers>,
    ) -> Option<bool> {
        providers.connection_status(&source_id)
    }

    // Deserialize the existing flat renderer payload as a typed request.
    // State remains explicitly injected by Tauri; raw binary and malformed
    // arguments are rejected without reflecting credential-bearing input.
    fn provider_command_args<T: serde::de::DeserializeOwned>(
        request: &tauri::ipc::Request<'_>,
    ) -> Result<T, ingest::IngestError> {
        let tauri::ipc::InvokeBody::Json(payload) = request.body() else {
            return Err(provider_ipc::invalid_request());
        };
        provider_ipc::decode(payload)
    }

    // Exact persisted Stalker source authority. These commands return only
    // safe catalogue metadata or native stream receipts, never portal tokens,
    // commands, MAC addresses, artwork URLs or raw playback URLs.
    #[tauri::command]
    async fn stalker_add_saved(
        request: tauri::ipc::Request<'_>,
        owners: tauri::State<'_, stalker::StalkerOwners>,
        store: tauri::State<'_, sources::Store>,
        requests: tauri::State<'_, setup_fetch::Registry>,
    ) -> Result<stalker::OwnedStalkerSourceReceipt, ingest::IngestError> {
        let provider_ipc::StalkerAddSaved {
            owner_id,
            portal_url,
            mac,
            name,
            operation_id,
        } = provider_command_args(&request)?;
        requests
            .with_cancellation_admission(Some(operation_id), |fence| async move {
                owners
                    .add_saved_admitted(&store, &owner_id, &portal_url, &mac, &name, || {
                        fence.admit()
                    })
                    .await
            })
            .await
    }

    #[tauri::command]
    async fn stalker_reconnect_legacy(
        owner_id: String,
        mac: String,
        operation_id: String,
        owners: tauri::State<'_, stalker::StalkerOwners>,
        store: tauri::State<'_, sources::Store>,
        requests: tauri::State<'_, setup_fetch::Registry>,
    ) -> Result<stalker::OwnedStalkerSourceReceipt, ingest::IngestError> {
        requests
            .with_cancellation_admission(Some(operation_id), |fence| async move {
                owners
                    .reconnect_legacy_admitted(&store, &owner_id, &mac, || fence.admit())
                    .await
            })
            .await
    }

    #[tauri::command]
    async fn stalker_refresh_saved(
        owner_id: String,
        operation_id: String,
        owners: tauri::State<'_, stalker::StalkerOwners>,
        store: tauri::State<'_, sources::Store>,
        requests: tauri::State<'_, setup_fetch::Registry>,
    ) -> Result<stalker::OwnedStalkerSourceReceipt, ingest::IngestError> {
        requests
            .with_cancellation_admission(Some(operation_id), |fence| async move {
                owners
                    .refresh_saved_admitted(&store, &owner_id, || fence.admit())
                    .await
            })
            .await
    }

    #[tauri::command]
    async fn stalker_owner_status(
        owner_id: String,
        owners: tauri::State<'_, stalker::StalkerOwners>,
        store: tauri::State<'_, sources::Store>,
    ) -> Result<stalker::StalkerOwnerStatus, ingest::IngestError> {
        owners.owner_status(&store, &owner_id)
    }

    #[tauri::command]
    async fn stalker_artwork_saved(
        owner_id: String,
        publication: u64,
        role: stalker::StalkerArtworkRole,
        item_id: String,
        owners: tauri::State<'_, stalker::StalkerOwners>,
        store: tauri::State<'_, sources::Store>,
    ) -> Result<Option<stalker::OwnedStalkerArtwork>, ingest::IngestError> {
        owners
            .artwork_saved(&store, &owner_id, publication, role, &item_id)
            .await
    }

    #[tauri::command]
    async fn stalker_open_saved(
        owner_id: String,
        role: stalker::StalkerItemRole,
        item_id: String,
        publication: u64,
        owners: tauri::State<'_, stalker::StalkerOwners>,
        store: tauri::State<'_, sources::Store>,
        streams: tauri::State<'_, stream::Streams>,
    ) -> Result<stream::Opened, ingest::IngestError> {
        owners
            .open_saved_with(&store, &owner_id, role, &item_id, publication, |url| {
                streams.open(url)
            })
            .await
    }

    #[tauri::command]
    async fn stalker_epg_saved(
        owner_id: String,
        item_id: String,
        owners: tauri::State<'_, stalker::StalkerOwners>,
        store: tauri::State<'_, sources::Store>,
    ) -> Result<stalker::OwnedStalkerEpgReceipt, ingest::IngestError> {
        owners.epg_saved(&store, &owner_id, &item_id).await
    }

    #[tauri::command]
    async fn stalker_open_catchup_saved(
        request: tauri::ipc::Request<'_>,
        owners: tauri::State<'_, stalker::StalkerOwners>,
        store: tauri::State<'_, sources::Store>,
        streams: tauri::State<'_, stream::Streams>,
    ) -> Result<stream::Opened, ingest::IngestError> {
        let provider_ipc::StalkerOpenCatchupSaved {
            owner_id,
            item_id,
            start_timestamp,
            duration_sec,
            publication,
        } = provider_command_args(&request)?;
        if duration_sec == 0 {
            return Err(ingest::IngestError::new(
                ingest::ErrorCode::InvalidSchedule,
                "Choose a valid catch-up duration.",
            ));
        }
        owners
            .catchup_saved_with(
                &store,
                stalker::StalkerCatchupRequest {
                    owner: &owner_id,
                    item_id: &item_id,
                    start: start_timestamp,
                    duration: duration_sec,
                    publication,
                },
                |url| streams.open(url),
            )
            .await
    }

    #[tauri::command]
    async fn start_download(
        url: String,
        title: String,
        kind: String,
        extension: String,
        artwork_url: Option<String>,
        downloader: tauri::State<'_, std::sync::Arc<downloader::DownloadEngine>>,
    ) -> Result<downloader::DownloadItem, ingest::IngestError> {
        downloader
            .start_download(&url, &title, &kind, &extension, artwork_url)
            .await
    }

    #[tauri::command]
    async fn pause_download(
        id: String,
        downloader: tauri::State<'_, std::sync::Arc<downloader::DownloadEngine>>,
    ) -> Result<downloader::DownloadItem, ingest::IngestError> {
        downloader.pause_download(&id).await
    }

    #[tauri::command]
    async fn resume_download(
        id: String,
        downloader: tauri::State<'_, std::sync::Arc<downloader::DownloadEngine>>,
    ) -> Result<downloader::DownloadItem, ingest::IngestError> {
        downloader.resume_download(&id).await
    }

    #[tauri::command]
    async fn cancel_download(
        id: String,
        downloader: tauri::State<'_, std::sync::Arc<downloader::DownloadEngine>>,
    ) -> Result<(), ingest::IngestError> {
        downloader.cancel_download(&id).await
    }

    #[tauri::command]
    async fn delete_download(
        id: String,
        downloader: tauri::State<'_, std::sync::Arc<downloader::DownloadEngine>>,
    ) -> Result<(), ingest::IngestError> {
        downloader.delete_download(&id).await
    }

    #[tauri::command]
    fn get_downloads(
        downloader: tauri::State<'_, std::sync::Arc<downloader::DownloadEngine>>,
    ) -> Result<Vec<downloader::DownloadItem>, ingest::IngestError> {
        downloader.list_checked()
    }

    /// Measures the app-owned downloads folder only; callers cannot select a path.
    #[tauri::command]
    async fn get_download_storage_capacity(
        downloader: tauri::State<'_, std::sync::Arc<downloader::DownloadEngine>>,
    ) -> Result<downloader::DownloadStorageCapacity, ingest::IngestError> {
        Ok(downloader
            .inner()
            .read_interactive_storage_capacity(
                cfg!(any(unix, windows)).then_some(local_media::query_disk_metrics),
                std::time::Duration::from_secs(2),
            )
            .await)
    }

    /// Discovers DLNA / UPnP MediaRenderer devices across the local subnet.
    #[tauri::command]
    async fn discover_dlna_renderers(
        cast: tauri::State<'_, dlna::DlnaCast>,
    ) -> Result<Vec<dlna::DiscoveredReceiver>, ingest::IngestError> {
        cast.discover().await
    }

    #[tauri::command]
    async fn discover_google_cast(
        cast: tauri::State<'_, google_cast::GoogleCast>,
    ) -> Result<Vec<google_cast::Device>, String> {
        cast.discover().await
    }

    #[tauri::command]
    async fn start_google_cast(
        request: google_cast::Start,
        streams: tauri::State<'_, stream::Streams>,
        cast: tauri::State<'_, google_cast::GoogleCast>,
    ) -> Result<google_cast::Status, String> {
        cast.start(&streams, request).await
    }

    #[tauri::command]
    async fn control_google_cast(
        action: google_cast::Action,
        cast: tauri::State<'_, google_cast::GoogleCast>,
    ) -> Result<Option<google_cast::Status>, String> {
        cast.control(action).await
    }

    #[tauri::command]
    fn linux_speech_available(app: tauri::AppHandle) -> bool {
        linux_speech::SpeechSessions::available(&app)
    }

    #[tauri::command]
    async fn transcribe_linux_speech(
        session_id: u32,
        app: tauri::AppHandle,
        speech: tauri::State<'_, linux_speech::SpeechSessions>,
    ) -> Result<Option<String>, String> {
        speech.transcribe(&app, session_id).await
    }

    #[tauri::command]
    fn cancel_linux_speech(
        session_id: u32,
        speech: tauri::State<'_, linux_speech::SpeechSessions>,
    ) {
        speech.cancel(session_id)
    }

    /// Casts media to a DLNA MediaRenderer by setting its URI and initiating playback.
    #[tauri::command]
    async fn cast_dlna_media(
        device_id: String,
        control_url: String,
        admission_id: String,
        source: String,
        title: String,
        streams: tauri::State<'_, stream::Streams>,
        cast: tauri::State<'_, dlna::DlnaCast>,
    ) -> Result<Option<String>, ingest::IngestError> {
        cast.start(
            &streams,
            &device_id,
            &control_url,
            &admission_id,
            &source,
            &title,
        )
        .await
    }

    /// Dispatches a playback command (play, pause, stop, volume) to the DLNA renderer.
    #[tauri::command]
    async fn control_dlna_playback(
        device_id: String,
        session_id: String,
        action: String,
        volume: Option<u8>,
        cast: tauri::State<'_, dlna::DlnaCast>,
    ) -> Result<bool, ingest::IngestError> {
        cast.control(&device_id, &session_id, &action, volume).await
    }

    #[tauri::command]
    async fn open_xtream_stream(
        request: tauri::ipc::Request<'_>,
        providers: tauri::State<'_, xtream::Providers>,
        streams: tauri::State<'_, stream::Streams>,
    ) -> Result<stream::Opened, ingest::IngestError> {
        let provider_ipc::OpenXtreamStream {
            source_id,
            stream_type,
            item_id,
            extension,
            publication,
            parent_series,
            detail_publication,
        } = provider_command_args(&request)?;
        providers.with_exact_stream_url(
            xtream::ExactStreamRequest {
                source_id: &source_id,
                stream_type: &stream_type,
                item_id: &item_id,
                requested_ext: extension.as_deref(),
                publication: Some(&publication),
                parent_series: parent_series.as_deref(),
                detail_publication: detail_publication.as_deref(),
            },
            |url| streams.open(url.as_str()),
        )
    }

    #[tauri::command]
    async fn resolve_xtream_catchup_owner(
        source_id: String,
        stream_id: String,
        start_timestamp: i64,
        duration_mins: u32,
        publication: Option<String>,
        owner: Option<xtream::CatchupOwnerProof>,
        providers: tauri::State<'_, xtream::Providers>,
    ) -> Result<xtream::CatchupOwnerReceipt, ingest::IngestError> {
        providers.resolve_catchup_owner(
            &source_id,
            &stream_id,
            start_timestamp,
            duration_mins,
            publication.as_deref(),
            owner.as_ref(),
        )
    }

    #[tauri::command]
    async fn open_xtream_catchup(
        request: tauri::ipc::Request<'_>,
        providers: tauri::State<'_, xtream::Providers>,
        streams: tauri::State<'_, stream::Streams>,
    ) -> Result<stream::Opened, ingest::IngestError> {
        let provider_ipc::OpenXtreamCatchup {
            source_id,
            stream_id,
            start_timestamp,
            duration_mins,
            publication,
            owner,
        } = provider_command_args(&request)?;
        providers.with_catchup_url(
            xtream::CatchupOpenRequest {
                source_id: &source_id,
                stream_id: &stream_id,
                start_timestamp,
                duration_mins,
                publication: Some(&publication),
                expected_owner: owner.as_ref(),
            },
            |url| streams.open(url.as_str()),
        )
    }

    #[tauri::command]
    async fn open_m3u_catchup(
        stream_url: String,
        catchup_type: Option<String>,
        catchup_source: Option<String>,
        start_timestamp: i64,
        duration_mins: u32,
        stop_timestamp: i64,
        streams: tauri::State<'_, stream::Streams>,
    ) -> Result<stream::Opened, ingest::IngestError> {
        let resolved_url = m3u::format_m3u_catchup_url(
            &stream_url,
            catchup_type.as_deref(),
            catchup_source.as_deref(),
            start_timestamp,
            duration_mins,
            stop_timestamp,
        );
        streams.open(resolved_url.as_str())
    }

    #[tauri::command]
    fn dvr_get_recordings(
        dvr: tauri::State<'_, dvr::DvrEngine>,
    ) -> Result<Vec<dvr::Recording>, ingest::IngestError> {
        dvr.get_recordings_checked()
    }

    #[tauri::command]
    #[allow(clippy::too_many_arguments)]
    async fn dvr_start_recording(
        channel_id: String,
        channel_name: String,
        channel_logo: Option<String>,
        programme_id: Option<String>,
        title: String,
        description: Option<String>,
        duration_secs: Option<u64>,
        stream_url: Option<String>,
        dvr: tauri::State<'_, dvr::DvrEngine>,
        providers: tauri::State<'_, xtream::Providers>,
        store: tauri::State<'_, sources::Store>,
    ) -> Result<dvr::Recording, ingest::IngestError> {
        if dvr::stalker_recording_channel_id(&channel_id)
            || stream_url
                .as_deref()
                .is_some_and(|raw| dvr::stalker_recording_stream(raw.trim()))
        {
            return Err(dvr::stalker_recording_unsupported());
        }
        let resolved_url = match stream_url {
            Some(ref raw) if raw.starts_with("xtream://") => {
                let selected = xtream_ref::parse_owned_stream_ref(raw)
                    .filter(|row| {
                        row.role == "live"
                            && channel_id.split_once('~') == Some((row.source_id, row.item_id))
                    })
                    .ok_or_else(|| {
                        ingest::IngestError::new(
                            ingest::ErrorCode::UnsupportedStream,
                            "Recording requires the exact current live provider channel.",
                        )
                    })?;
                return providers.with_stream_url(
                    selected.source_id,
                    selected.role,
                    selected.item_id,
                    selected.extension,
                    Some(selected.publication),
                    |url| {
                        dvr.start_live_hls_recording(
                            channel_id,
                            channel_name,
                            channel_logo,
                            programme_id,
                            title,
                            description,
                            duration_secs,
                            Some(url.to_string()),
                        )
                    },
                );
            }

            Some(ref raw)
                if raw.starts_with("stalker://")
                    || raw.starts_with("stalker-vod://")
                    || raw.starts_with("stalker-owned://")
                    || raw.starts_with("stalker-owned-catchup://")
                    || raw.starts_with("stalker-catchup://") =>
            {
                return Err(ingest::IngestError::new(ingest::ErrorCode::UnsupportedStream,"Recording from a Stalker source requires the exact native recording-owner integration."));
            }
            other => other,
        };
        let source_id = channel_id
            .split_once('~')
            .map(|(source, _)| source.to_owned());
        store.with_stalker_recording_sources(|owners| {
            if source_id
                .as_ref()
                .is_some_and(|source| owners.contains(source))
                || channel_id.starts_with("xt-")
            {
                return Err(dvr::stalker_recording_unsupported());
            }
            dvr.start_live_hls_recording(
                channel_id,
                channel_name,
                channel_logo,
                programme_id,
                title,
                description,
                duration_secs,
                resolved_url,
            )
        })?
    }

    #[tauri::command]
    fn dvr_stop_recording(
        expected: dvr::RecordingStopOwner,
        dvr: tauri::State<'_, dvr::DvrEngine>,
    ) -> Result<dvr::Recording, ingest::IngestError> {
        dvr.stop_recording(&expected)
    }

    #[tauri::command]
    #[allow(clippy::too_many_arguments)]
    fn dvr_schedule_recording(
        channel_id: String,
        channel_name: String,
        channel_logo: Option<String>,
        programme_id: Option<String>,
        title: String,
        description: Option<String>,
        start_time: i64,
        end_time: i64,
        padding_start: Option<u32>,
        padding_end: Option<u32>,
        series_rule_id: Option<String>,
        stream_url: Option<String>,
        dvr: tauri::State<'_, dvr::DvrEngine>,
        providers: tauri::State<'_, xtream::Providers>,
        store: tauri::State<'_, sources::Store>,
    ) -> Result<dvr::Recording, ingest::IngestError> {
        if dvr::stalker_recording_channel_id(&channel_id)
            || stream_url
                .as_deref()
                .is_some_and(dvr::stalker_recording_stream)
        {
            return Err(dvr::stalker_recording_unsupported());
        }
        let owner = if channel_id.starts_with("xt-") {
            let selected = stream_url
                .as_deref()
                .and_then(xtream_ref::parse_owned_stream_ref)
                .filter(|row| {
                    row.role == "live"
                        && channel_id.split_once('~') == Some((row.source_id, row.item_id))
                })
                .ok_or_else(|| {
                    ingest::IngestError::new(
                        ingest::ErrorCode::UnsupportedStream,
                        "Select the exact current provider live channel before scheduling.",
                    )
                })?;
            Some(providers.capture_scheduled_owner(&channel_id, Some(selected.publication))?)
        } else {
            if stream_url
                .as_ref()
                .is_some_and(|raw| raw.starts_with("xtream://"))
            {
                return Err(ingest::IngestError::new(
                    ingest::ErrorCode::UnsupportedStream,
                    "Recording source does not match the selected channel.",
                ));
            }
            None
        };
        let provider_owned = owner.is_some();
        let source_id = channel_id
            .split_once('~')
            .map(|(source, _)| source.to_owned());
        let schedule = || {
            let rec = dvr.schedule_recording_owned(
                channel_id,
                channel_name,
                channel_logo,
                programme_id,
                title,
                description,
                start_time,
                end_time,
                padding_start,
                padding_end,
                series_rule_id,
                owner,
                true, // Explicit IPC request, regardless of optional rule ID.
            )?;
            // Only non-provider URLs may enter the in-memory generic binding map.
            // Xtream rows persist the native account/channel receipt, never a URL.
            if !provider_owned {
                if let Some(url) = stream_url {
                    dvr.register_scheduled_stream_url(&rec.id, url);
                }
            }
            Ok(rec)
        };
        if provider_owned {
            return schedule();
        }
        store.with_stalker_recording_sources(|bindings| {
            if source_id
                .as_ref()
                .is_some_and(|source| bindings.contains(source))
            {
                return Err(dvr::stalker_recording_unsupported());
            }
            schedule()
        })?
    }

    #[tauri::command]
    fn dvr_bind_scheduled_sources(
        bindings: Vec<dvr::ScheduledSourceBinding>,
        dvr: tauri::State<'_, dvr::DvrEngine>,
        store: tauri::State<'_, sources::Store>,
    ) -> Result<(), ingest::IngestError> {
        // Provider schedules never acquire a replacement from renderer binding
        // updates. Their durable native owner is resolved only at capture time.
        let result = store.with_stalker_recording_sources(|owners| {
            dvr.bind_scheduled_sources(
                bindings
                    .into_iter()
                    .filter(|binding| {
                        !binding.channel_id.starts_with("xt-")
                            && !binding.stream_url.starts_with("xtream://")
                            && !dvr::stalker_recording_channel_id(&binding.channel_id)
                            && !dvr::stalker_recording_stream(&binding.stream_url)
                            && !binding
                                .channel_id
                                .split_once('~')
                                .is_some_and(|(source, _)| owners.contains(source))
                    })
                    .collect(),
            )
        });
        if result.is_err() {
            dvr.bind_scheduled_sources(Vec::new());
        }
        result
    }

    #[tauri::command]
    fn dvr_cancel_recording(
        expected: dvr::RecordingCancelOwner,
        dvr: tauri::State<'_, dvr::DvrEngine>,
    ) -> Result<dvr::Recording, ingest::IngestError> {
        dvr.cancel_recording(&expected)
    }

    #[tauri::command]
    fn dvr_delete_recording(
        recording_id: String,
        delete_files: bool,
        dvr: tauri::State<'_, dvr::DvrEngine>,
    ) -> Result<(), ingest::IngestError> {
        dvr.delete_recording(&recording_id, delete_files)
    }

    #[tauri::command]
    fn dvr_protect_recording(
        recording_id: String,
        is_protected: bool,
        dvr: tauri::State<'_, dvr::DvrEngine>,
    ) -> Result<dvr::Recording, ingest::IngestError> {
        dvr.protect_recording(&recording_id, is_protected)
    }

    #[tauri::command]
    async fn dvr_open_recording(
        recording_id: String,
        app: tauri::AppHandle,
    ) -> Result<stream::Opened, ingest::IngestError> {
        // Verify the owned manifest and segment metadata off the UI/async
        // thread. The renderer's command arguments and receipt stay unchanged.
        let url = tauri::async_runtime::spawn_blocking(move || {
            app.state::<dvr::DvrEngine>()
                .open_recording_url(&recording_id)
        })
        .await
        .map_err(|_| {
            ingest::IngestError::new(
                ingest::ErrorCode::Storage,
                "Saved recording media is unavailable.",
            )
        })??;
        Ok(stream::Opened {
            url,
            session: 0,
            format: "hls",
        })
    }

    #[tauri::command]
    fn dvr_get_rules(dvr: tauri::State<'_, dvr::DvrEngine>) -> Vec<dvr::SeriesRule> {
        dvr.get_rules()
    }

    #[tauri::command]
    fn dvr_save_rule(
        rule: dvr::SeriesRule,
        dvr: tauri::State<'_, dvr::DvrEngine>,
        store: tauri::State<'_, sources::Store>,
    ) -> Result<dvr::SeriesRule, ingest::IngestError> {
        if rule
            .channel_id
            .as_deref()
            .is_some_and(dvr::stalker_recording_channel_id)
        {
            return Err(dvr::stalker_recording_unsupported());
        }
        store.with_stalker_recording_sources(|owners| {
            if rule
                .channel_id
                .as_deref()
                .and_then(|channel| channel.split_once('~'))
                .is_some_and(|(source, _)| owners.contains(source))
            {
                return Err(dvr::stalker_recording_unsupported());
            }
            dvr.save_rule(rule)
        })?
    }

    #[tauri::command]
    fn dvr_delete_rule(
        rule_id: String,
        dvr: tauri::State<'_, dvr::DvrEngine>,
    ) -> Result<(), ingest::IngestError> {
        dvr.delete_rule(&rule_id)
    }

    #[tauri::command]
    fn dvr_get_config(dvr: tauri::State<'_, dvr::DvrEngine>) -> dvr::DvrConfig {
        dvr.get_config()
    }

    #[tauri::command]
    fn dvr_get_backup_configuration(
        dvr: tauri::State<'_, dvr::DvrEngine>,
    ) -> Result<dvr::DvrBackupConfiguration, ingest::IngestError> {
        dvr.get_backup_configuration_checked()
    }

    #[tauri::command]
    fn dvr_save_config(
        config: dvr::DvrConfig,
        dvr: tauri::State<'_, dvr::DvrEngine>,
    ) -> Result<dvr::DvrConfig, ingest::IngestError> {
        dvr.save_config(config)
    }

    #[tauri::command]
    fn dvr_get_storage_info(
        dvr: tauri::State<'_, dvr::DvrEngine>,
    ) -> Result<dvr::StorageInfo, ingest::IngestError> {
        dvr.get_storage_info_checked()
    }

    #[tauri::command]
    fn begin_series_evaluation(
        writer: tauri::State<'_, profile_preference_writer::ProfilePreferenceWriter>,
        admission: tauri::State<'_, series_admission::SeriesAdmission>,
    ) -> Option<u64> {
        if !writer.is_held() {
            return None;
        }
        admission.issue()
    }

    #[tauri::command]
    fn retire_series_evaluation(
        ticket: u64,
        admission: tauri::State<'_, series_admission::SeriesAdmission>,
    ) -> bool {
        admission.retire(ticket)
    }

    #[tauri::command]
    fn dvr_evaluate_series_rules(
        ticket: u64,
        admission: tauri::State<'_, series_admission::SeriesAdmission>,
        programmes: Vec<dvr::ProgrammeCandidate>,
        dvr: tauri::State<'_, dvr::DvrEngine>,
        store: tauri::State<'_, sources::Store>,
    ) -> Result<dvr::SeriesEvaluation, ingest::IngestError> {
        admission
            .run(ticket, || {
                dvr.evaluate_series_rules_with_recording_sources(programmes, &store)
            })
            .ok_or_else(|| {
                ingest::IngestError::new(
                    ingest::ErrorCode::Busy,
                    "Series evaluation owner is no longer current.",
                )
            })
    }

    #[tauri::command]
    async fn test_xtream_connection(
        server: String,
        username: String,
        password: String,
        providers: tauri::State<'_, xtream::Providers>,
    ) -> Result<xtream::XtreamConnectionReport, ingest::IngestError> {
        providers
            .test_connection(&server, &username, &password)
            .await
    }

    #[tauri::command]
    async fn xtream_vod_details(
        source_id: String,
        vod_id: String,
        providers: tauri::State<'_, xtream::Providers>,
    ) -> Result<xtream::MovieDetails, ingest::IngestError> {
        providers.vod_details(&source_id, &vod_id).await
    }

    #[tauri::command]
    async fn xtream_epg(
        source_id: String,
        stream_id: String,
        providers: tauri::State<'_, xtream::Providers>,
    ) -> Result<Vec<xtream::EpgListing>, ingest::IngestError> {
        providers.channel_epg(&source_id, &stream_id).await
    }

    /// Facts about the running shell. Mirrored by `AppInfo` in `src/lib/native.ts`.
    #[derive(Debug, Clone, PartialEq, Eq, Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct AppInfo {
        pub name: String,
        pub version: String,
        pub profile: &'static str,
        pub os: &'static str,
        pub arch: &'static str,
        pub tauri_version: &'static str,
        #[serde(skip_serializing_if = "Option::is_none")]
        pub commit_hash: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        pub data_dir: Option<String>,
    }

    pub(crate) fn build_info(name: &str, version: &str) -> AppInfo {
        AppInfo {
            name: name.to_owned(),
            version: version.to_owned(),
            profile: if cfg!(debug_assertions) {
                "debug"
            } else {
                "release"
            },
            os: std::env::consts::OS,
            arch: std::env::consts::ARCH,
            tauri_version: tauri::VERSION,
            commit_hash: None,
            data_dir: None,
        }
    }

    /// Read-only: takes no input and touches no files, so there is nothing to validate on the way in.
    #[tauri::command]
    fn app_info(app: tauri::AppHandle) -> AppInfo {
        let package = app.package_info();
        let mut info = build_info(&package.name, &package.version.to_string());
        if let Ok(data_dir) = app.path().app_data_dir() {
            info.data_dir = Some(data_dir.to_string_lossy().to_string());
        }
        info.commit_hash = option_env!("GIT_COMMIT_HASH")
            .or(option_env!("GITHUB_SHA"))
            .map(|s| s.to_string());
        info
    }

    /// Downloads and parses an M3U channel list from a user-supplied http(s) address. The address is
    /// validated in Rust (scheme, credentials, destination); the stream addresses inside are not fetched.
    #[tauri::command]
    async fn fetch_playlist(
        url: String,
        operation_id: Option<String>,
        requests: tauri::State<'_, setup_fetch::Registry>,
    ) -> Result<ingest::Report, ingest::IngestError> {
        requests
            .with_cancellation(operation_id, async {
                ingest::from_url(&url, &fetch::Policy::default()).await
            })
            .await
    }

    /// Safely tests connectivity to a playlist or XMLTV guide address using Kinora's guarded network client.
    /// URL is validated, private/loopback IPs are blocked, timeouts are bounded, and responses are inspected
    /// without downloading or buffering full playlist or guide files.
    #[tauri::command]
    async fn test_source_connection(
        url: String,
        providers: tauri::State<'_, xtream::Providers>,
    ) -> Result<fetch::ConnectionTestResult, ingest::IngestError> {
        let resolved_url = if url.starts_with("xtream://") {
            let selected = xtream_ref::parse_owned_stream_ref(&url).ok_or_else(|| {
                ingest::IngestError::new(
                    ingest::ErrorCode::Storage,
                    "Select the exact current provider catalogue item again.",
                )
            })?;
            match providers.with_stream_url(
                selected.source_id,
                selected.role,
                selected.item_id,
                selected.extension,
                Some(selected.publication),
                |url| Ok(url.clone()),
            ) {
                Ok(u) => u.to_string(),
                Err(_) => {
                    return Ok(fetch::ConnectionTestResult {
                        ok: false,
                        status: None,
                        host: "xtream-provider".to_owned(),
                        round_trip_ms: 0,
                        message: "Xtream provider is not connected in this session.".to_owned(),
                        category: fetch::ConnectionResultCategory::AuthRequired,
                        detected_format: None,
                    });
                }
            }
        } else if url.starts_with("stalker://")
            || url.starts_with("stalker-vod://")
            || url.starts_with("stalker-owned://")
            || url.starts_with("stalker-owned-catchup://")
            || url.starts_with("stalker-catchup://")
        {
            return Ok(fetch::ConnectionTestResult {
                ok: false,status: None,host:"stalker-portal".to_owned(),round_trip_ms:0,
                message:"Refresh the exact saved Stalker source. Connection testing of Stalker playback is not available.".to_owned(),
                category:fetch::ConnectionResultCategory::AuthRequired,detected_format:None,
            });
        } else {
            url
        };
        Ok(fetch::test_connection(&resolved_url, &fetch::Policy::connection_test()).await)
    }

    /// Parses M3U text from a file the user picked in the webview. Rust receives text, never a path.
    /// `async` so a large file is parsed off the main (UI) thread.
    #[tauri::command]
    async fn parse_playlist_text(text: String) -> Result<ingest::Report, ingest::IngestError> {
        ingest::from_text(&text)
    }

    /// Starts a playback session for an HLS stream address and returns only an opaque `kstream`
    /// address for it. Ends the previous session. Nothing is fetched until the page asks for it.
    #[tauri::command]
    async fn open_stream(
        url: String,
        options: Option<stream::StreamOptions>,
        streams: tauri::State<'_, stream::Streams>,
    ) -> Result<stream::Opened, ingest::IngestError> {
        streams.open_with_options(&url, options)
    }

    /// Ends a playback session (if it is still the current one), cancelling its in-flight requests.
    #[tauri::command]
    fn close_stream(session: u64, streams: tauri::State<'_, stream::Streams>) {
        streams.close(session);
    }

    /// Opens a proxied stream on a paired LAN Kinora Server and returns an opaque `kstream` URL.
    #[tauri::command]
    async fn open_client_server_stream(
        server_url: String,
        fingerprint: String,
        auth_token: String,
        channel_id: Option<String>,
        media_id: Option<String>,
        bridge: tauri::State<'_, lan_proxy::ClientLanStreamBridge>,
    ) -> Result<lan_proxy::OpenedClientServerStream, String> {
        bridge
            .open_from_server(
                &server_url,
                &fingerprint,
                &auth_token,
                channel_id.as_deref(),
                media_id.as_deref(),
            )
            .await
    }

    /// Fetches a cached raster artwork asset from a paired LAN Kinora Server under strict CSP.
    #[tauri::command]
    async fn fetch_client_server_artwork(
        server_url: String,
        fingerprint: String,
        auth_token: String,
        artwork_key: String,
    ) -> Result<Option<ChannelLogo>, String> {
        let res =
            lan_proxy::fetch_server_artwork(&server_url, &fingerprint, &auth_token, &artwork_key)
                .await?;
        Ok(res.map(|a| ChannelLogo {
            mime_type: a.mime_type,
            bytes: a.bytes,
        }))
    }

    /// Executes a CSP-safe LAN API request from a Tauri desktop Client to its paired Kinora Server.
    #[tauri::command]
    async fn client_server_request(
        server_url: String,
        fingerprint: String,
        method: String,
        path: String,
        auth_token: Option<String>,
        body: Option<String>,
    ) -> Result<lan_proxy::ClientServerResponse, String> {
        lan_proxy::client_server_request(
            &server_url,
            &fingerprint,
            &method,
            &path,
            auth_token.as_deref(),
            body.as_deref(),
        )
        .await
    }

    /// Connects a background SSE event stream from a paired LAN Kinora Server and forwards
    /// events to the webview as `kinora:client_sync_event`.
    #[tauri::command]
    async fn client_server_sse_connect(
        app: tauri::AppHandle,
        server_url: String,
        fingerprint: String,
        auth_token: String,
        stream_id: String,
        sse: tauri::State<'_, lan_proxy::ClientSseBridge>,
    ) -> Result<bool, String> {
        use tauri::Emitter;
        if stream_id.len() != 32 || !stream_id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err("Invalid client event stream identifier.".to_string());
        }
        let handle = app.clone();
        sse.connect(&server_url, &fingerprint, &auth_token, move |payload| {
            // The consumer uses this non-secret connection identifier to reject
            // already queued events from a previous pairing on the global bus.
            let envelope = serde_json::json!({ "streamId": &stream_id, "payload": payload });
            let _ = handle.emit("kinora:client_sync_event", envelope);
        })
        .await
    }

    /// Disconnects any active Client-to-Server SSE event stream.
    #[tauri::command]
    fn client_server_sse_disconnect(sse: tauri::State<'_, lan_proxy::ClientSseBridge>) {
        sse.disconnect();
    }

    /// Ends a Client-to-Server LAN playback bridge session.
    #[tauri::command]
    fn close_client_server_stream(
        session: u64,
        bridge: tauri::State<'_, lan_proxy::ClientLanStreamBridge>,
    ) {
        bridge.close(session);
    }

    /// Reads the saved playlist sources (and why, if they could not be used as they were). When the file
    /// was read cleanly, guide caches that no saved guide owns are deleted.
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct StartupSources {
        #[serde(flatten)]
        loaded: sources::Loaded,
        guide_cleanup_pending: bool,
        provider_cleanup_pending: bool,
    }

    #[tauri::command]
    async fn load_sources(
        store: tauri::State<'_, sources::Store>,
        guides: tauri::State<'_, guides::GuideStore>,
    ) -> Result<StartupSources, ingest::IngestError> {
        let (loaded, guide_cleanup_pending) = store.load_with_guide_prune(&guides);
        if loaded
            .saved
            .sources
            .iter()
            .map(|s| s.channels.len())
            .sum::<usize>()
            > 1000
        {
            #[cfg(all(target_os = "linux", target_env = "gnu"))]
            // SAFETY: `malloc_trim(0)` is a thread-safe glibc hint that releases temporary load buffers.
            unsafe {
                libc::malloc_trim(0);
            }
        }
        Ok(StartupSources {
            loaded,
            guide_cleanup_pending,
            provider_cleanup_pending: store.provider_cleanup_pending(),
        })
    }

    /// Read-only backup receipt, independent from startup guide-cache pruning.
    #[tauri::command]
    async fn read_saved_sources_receipt(
        store: tauri::State<'_, sources::Store>,
        source_operation: Option<bool>,
    ) -> Result<sources::Loaded, ingest::IngestError> {
        if source_operation.unwrap_or(false) {
            store.read_source_operation_receipt()
        } else {
            store.read_receipt()
        }
    }

    /// Replaces the saved playlist sources atomically. Validated in Rust; refused while read-only.
    #[derive(Clone, Copy, PartialEq, Eq, serde::Deserialize)]
    #[serde(rename_all = "lowercase")]
    enum GuideDefinitionReplacement {
        Reset,
        Restore,
    }

    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct GuidePreviewProof {
        id: String,
        publication: String,
    }

    fn guide_document_commit_state(
        store: &sources::Store,
        expected: &sources::Saved,
        next: &sources::Saved,
    ) -> guides::SavedGuideCommitState {
        match store.read_source_operation_receipt() {
            Ok(receipt) if receipt.notice.is_none() && receipt.saved == *next => {
                guides::SavedGuideCommitState::Committed
            }
            Ok(receipt) if receipt.notice.is_none() && receipt.saved == *expected => {
                guides::SavedGuideCommitState::Unchanged
            }
            _ => guides::SavedGuideCommitState::Uncertain,
        }
    }

    fn same_guide_owner(old: &sources::SavedGuide, new: &sources::SavedGuide) -> bool {
        old.id == new.id
            && old.origin == new.origin
            && old.url == new.url
            && old.added_at == new.added_at
    }

    fn guide_coverage_union(expected: &sources::Saved) -> sources::Saved {
        let mut next = expected.clone();
        for guide in &mut next.guides {
            for source in &expected.sources {
                if !guide.playlists.contains(&source.id) {
                    guide.playlists.push(source.id.clone());
                }
            }
        }
        next
    }

    #[tauri::command]
    async fn save_sources(
        saved: sources::Saved,
        checked: Option<bool>,
        expected: Option<sources::Saved>,
        guide_preview: Option<GuidePreviewProof>,
        retire_guide: Option<String>,
        replace_guide_definitions: Option<GuideDefinitionReplacement>,
        app: tauri::AppHandle,
    ) -> Result<Option<&'static str>, ingest::IngestError> {
        let refused = || {
            ingest::IngestError::new(
                ingest::ErrorCode::Storage,
                "The exact guide source change could not be verified.",
            )
        };
        let store = app.try_state::<sources::Store>().ok_or_else(refused)?;
        let guides = app.try_state::<guides::GuideStore>().ok_or_else(refused)?;
        let owners = app
            .try_state::<stalker::StalkerOwners>()
            .ok_or_else(refused)?;
        sources::validate(&saved).map_err(|_| refused())?;
        let replace_definitions = replace_guide_definitions.is_some();
        if replace_guide_definitions == Some(GuideDefinitionReplacement::Reset)
            && saved != sources::Saved::default()
        {
            return Err(refused());
        }
        let result = if let Some(expected) = expected {
            if replace_definitions || !checked.unwrap_or(false) {
                return Err(ingest::IngestError::new(
                    ingest::ErrorCode::Storage,
                    "A conditional source save must be checked.",
                ));
            }
            if let Some(id) = retire_guide {
                if guide_preview.is_some() || !expected.guides.iter().any(|g| g.id == id) {
                    return Err(refused());
                }
                let mut next = expected.clone();
                next.guides.retain(|g| g.id != id);
                next.mappings.retain(|m| m.guide != id);
                if saved != next {
                    return Err(refused());
                }
                let cleared = guides.with_saved_guide_retirement(
                    &id,
                    || store.save_owned_if_current(saved, &expected),
                    || guide_document_commit_state(&store, &expected, &next),
                )?;
                Some(if cleared { "removed" } else { "cache-pending" })
            } else {
                let added: Vec<_> = saved
                    .guides
                    .iter()
                    .filter(|g| !expected.guides.iter().any(|old| old.id == g.id))
                    .collect();
                match (added.as_slice(), guide_preview) {
                    ([], None)
                        if expected.guides.len() == saved.guides.len()
                            && expected.guides.iter().all(|old| {
                                saved.guides.iter().any(|new| same_guide_owner(old, new))
                            }) =>
                    {
                        guides.with_document_write(|| {
                            store.save_owned_if_current(saved, &expected)
                        })?;
                    }
                    ([guide], Some(proof)) if guide.id == proof.id => {
                        let mut exact = expected.clone();
                        exact.guides.push((**guide).clone());
                        let mut coverage = guide_coverage_union(&expected);
                        coverage.guides.push((**guide).clone());
                        if saved != exact && saved != coverage {
                            return Err(refused());
                        }
                        let bound = (**guide).clone();
                        guides.with_bound_preview(&bound, &proof.publication, || {
                            store.save_owned_if_current(saved, &expected)
                        })?;
                    }
                    _ => return Err(refused()),
                }
                None
            }
        } else {
            if guide_preview.is_some() || retire_guide.is_some() {
                return Err(refused());
            }
            let mut attempted = false;
            let written = guides.with_document_write(|| {
                let current =
                    if replace_guide_definitions == Some(GuideDefinitionReplacement::Restore) {
                        store.read_receipt()?
                    } else {
                        store.read_source_operation_receipt()?
                    };
                if current.notice.is_some() {
                    return Err(refused());
                }
                if current.saved.guides.iter().any(|old| {
                    saved
                        .guides
                        .iter()
                        .any(|new| old.id == new.id && !same_guide_owner(old, new))
                }) {
                    // A replacement with the same ID is not a cache owner
                    // change we can prove cold after a failed cleanup. Remove
                    // the old owner explicitly before restoring its new identity.
                    return Err(refused());
                }
                let removed = current
                    .saved
                    .guides
                    .iter()
                    .filter(|old| !saved.guides.iter().any(|new| same_guide_owner(old, new)))
                    .map(|old| old.id.clone())
                    .collect::<Vec<_>>();
                let added = saved
                    .guides
                    .iter()
                    .filter(|new| {
                        !current
                            .saved
                            .guides
                            .iter()
                            .any(|old| same_guide_owner(old, new))
                    })
                    .map(|new| new.id.clone())
                    .collect::<Vec<_>>();
                if !replace_definitions && (!removed.is_empty() || !added.is_empty()) {
                    return Err(refused());
                }
                // These new definitions have no currently saved owner. Clear
                // unowned prior caches before any configuration mutation so
                // a cold reader cannot inherit unrelated bytes after failure.
                for id in &added {
                    guides.remove_locked(id, true)?;
                }
                // Restores/reset explicitly replace definitions, not an
                // imported cache.
                // All writes use current CAS so a concurrent provider change
                // cannot silently disappear between receipt and document save.
                let next = saved.clone();
                attempted = true;
                let result = store.save_owned_if_current(saved, &current.saved);
                let state = if result.is_ok() {
                    guides::SavedGuideCommitState::Committed
                } else {
                    guide_document_commit_state(&store, &current.saved, &next)
                };
                match state {
                    guides::SavedGuideCommitState::Committed => {
                        for id in &removed {
                            guides.fence_retired_locked(id);
                        }
                        let mut cleanup_ok = true;
                        for id in &removed {
                            if guides.remove_locked(id, true).is_err() {
                                cleanup_ok = false;
                            }
                        }
                        if !cleanup_ok {
                            return Err(refused());
                        }
                        result
                    }
                    guides::SavedGuideCommitState::Unchanged => result,
                    guides::SavedGuideCommitState::Uncertain => {
                        for id in &removed {
                            guides.fence_retired_locked(id);
                        }
                        result
                    }
                }
            });
            if let Err(error) = written {
                if attempted {
                    // A checked source commit can be durable before cleanup
                    // or its acknowledgement fails. Reconcile native Stalker
                    // owners after releasing the guide gate, preserving the
                    // original failure for the renderer.
                    owners.retire_after_source_save(&store);
                }
                return Err(error);
            }
            None
        };
        owners.retire_after_source_save(&store);
        Ok(result)
    }

    fn now_ms() -> i64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
    }

    /// Parses picked guide bytes off the async runtime (a large guide takes a while).
    /// A summary acknowledges publication only if the exact generation still owns the guide;
    /// a superseded or removed generation returns Cancelled, not a successful preview.
    async fn finish_guide(
        app: tauri::AppHandle,
        id: String,
        generation: u64,
        bytes: Vec<u8>,
        owner: guides::GuideImportOwner,
        saved_owner_added_at: Option<f64>,
    ) -> Result<guides::Summary, ingest::IngestError> {
        tauri::async_runtime::spawn_blocking(move || {
            let store = app.state::<sources::Store>();
            let exact = owner.clone();
            app.state::<guides::GuideStore>().finish_owned(
                &id,
                generation,
                bytes,
                now_ms(),
                owner,
                || {
                    store
                        .guide_import_owner(&id, sources::Origin::File, None, saved_owner_added_at)
                        .is_ok_and(|current| current == exact)
                },
            )
        })
        .await
        .map_err(|_| {
            ingest::IngestError::new(
                ingest::ErrorCode::NotGuide,
                "Kinora could not read that guide.",
            )
        })?
    }

    /// Downloads an XMLTV guide (plain or gzip) from a user-supplied http(s) address through the guarded
    /// client, with the guide policy's size and time limits. Nothing the guide refers to is fetched.
    #[tauri::command]
    async fn fetch_guide(
        id: String,
        url: String,
        operation_id: Option<String>,
        saved_owner_added_at: Option<f64>,
        app: tauri::AppHandle,
        guides: tauri::State<'_, guides::GuideStore>,
        store: tauri::State<'_, sources::Store>,
    ) -> Result<guides::Summary, ingest::IngestError> {
        // Retain a handle for the registry borrow while the original is moved
        // into the existing checked publication task.
        let registry_app = app.clone();
        let requests = registry_app
            .try_state::<setup_fetch::Registry>()
            .ok_or_else(|| {
                ingest::IngestError::new(
                    ingest::ErrorCode::Storage,
                    "Kinora could not admit that guide request.",
                )
            })?;
        requests
            .with_cancellation_admission(operation_id, |fence| async move {
                let (generation, owner) = guides.begin_owned(&id, || {
                    store.guide_import_owner(
                        &id,
                        sources::Origin::Url,
                        Some(&url),
                        saved_owner_added_at,
                    )
                })?;
                let accept = "application/xml, text/xml, application/gzip;q=0.9, */*;q=0.1";
                let (bytes, _host) =
                    fetch::download_bytes(&url, &fetch::Policy::guide(), accept).await?;
                tauri::async_runtime::spawn_blocking(move || {
                    let store = app.state::<sources::Store>();
                    let exact = owner.clone();
                    app.state::<guides::GuideStore>().finish_owned(
                        &id,
                        generation,
                        bytes,
                        now_ms(),
                        owner,
                        || {
                            store
                                .guide_import_owner(
                                    &id,
                                    sources::Origin::Url,
                                    Some(&url),
                                    saved_owner_added_at,
                                )
                                .is_ok_and(|current| current == exact)
                                && fence.admit()
                        },
                    )
                })
                .await
                .map_err(|_| {
                    ingest::IngestError::new(
                        ingest::ErrorCode::NotGuide,
                        "Kinora could not read that guide.",
                    )
                })?
            })
            .await
    }

    /// Reads a guide file the user picked in the webview, sent as raw bytes (it may be gzip) with the
    /// guide id in the `x-guide-id` header. Rust receives bytes, never a path.
    #[tauri::command]
    async fn import_guide_file(
        request: tauri::ipc::Request<'_>,
        app: tauri::AppHandle,
        guides: tauri::State<'_, guides::GuideStore>,
        store: tauri::State<'_, sources::Store>,
    ) -> Result<guides::Summary, ingest::IngestError> {
        let refused = || {
            ingest::IngestError::new(
                ingest::ErrorCode::NotGuide,
                "Kinora could not read that guide file.",
            )
        };
        let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
            return Err(refused());
        };
        if bytes.len() > fetch::MAX_GUIDE_BYTES {
            return Err(ingest::IngestError::new(
                ingest::ErrorCode::TooLarge,
                format!(
                    "That file is larger than the {} MB guide limit.",
                    fetch::MAX_GUIDE_BYTES / (1024 * 1024)
                ),
            ));
        }
        let id = request
            .headers()
            .get("x-guide-id")
            .and_then(|v| v.to_str().ok())
            .ok_or_else(refused)?
            .to_owned();
        let saved_owner_added_at = request
            .headers()
            .get("x-guide-owner-added-at")
            .map(|value| {
                value
                    .to_str()
                    .ok()
                    .and_then(|value| value.parse::<f64>().ok())
                    .filter(|value| value.is_finite())
                    .ok_or_else(refused)
            })
            .transpose()?;
        let (generation, owner) = guides.begin_owned(&id, || {
            store.guide_import_owner(&id, sources::Origin::File, None, saved_owner_added_at)
        })?;
        finish_guide(
            app,
            id,
            generation,
            bytes.clone(),
            owner,
            saved_owner_added_at,
        )
        .await
    }

    /// The summary of a guide's programmes, read from its cache on first use. `None` when none are held.
    #[tauri::command]
    async fn load_guide(
        id: String,
        app: tauri::AppHandle,
    ) -> Result<Option<guides::Summary>, ingest::IngestError> {
        tauri::async_runtime::spawn_blocking(move || {
            let store = app.state::<sources::Store>();
            app.state::<guides::GuideStore>()
                .load_with_admission(&id, || store.admit_saved_guide_cache(&id))
        })
        .await
        .map_err(|_| {
            ingest::IngestError::new(
                ingest::ErrorCode::NotGuide,
                "Kinora could not read that guide.",
            )
        })?
    }

    /// A guide's channel ids and names, for matching a playlist channel by hand.
    #[tauri::command]
    fn guide_channels(
        id: String,
        publication: Option<String>,
        guides: tauri::State<'_, guides::GuideStore>,
    ) -> Result<Vec<xmltv::GuideChannel>, ingest::IngestError> {
        guides.channels(&id, publication.as_deref())
    }

    /// Programmes overlapping `[from, to)` (UTC ms) for the channel ids the page asks about.
    #[tauri::command]
    fn guide_programmes(
        queries: Vec<guides::Query>,
        from: f64,
        to: f64,
        guides: tauri::State<'_, guides::GuideStore>,
    ) -> Result<Vec<guides::Answer>, ingest::IngestError> {
        let ms = |t: f64| (t.is_finite() && t.abs() < 1e15).then_some(t as i64);
        let (Some(from), Some(to)) = (ms(from), ms(to)) else {
            return Err(ingest::IngestError::new(
                ingest::ErrorCode::Storage,
                "Kinora refused a guide request in an unexpected shape.",
            ));
        };
        guides.query(&queries, from, to)
    }

    /// Forgets a guide: its programmes and cache are deleted, and any import still running is dropped.
    #[tauri::command]
    fn remove_guide(
        id: String,
        publication: String,
        guides: tauri::State<'_, guides::GuideStore>,
        store: tauri::State<'_, sources::Store>,
    ) -> Result<(), ingest::IngestError> {
        guides.discard_preview(&id, &publication, || {
            let loaded = store.read_source_operation_receipt()?;
            if loaded.notice.is_some() || loaded.saved.guides.iter().any(|guide| guide.id == id) {
                return Err(ingest::IngestError::new(
                    ingest::ErrorCode::Storage,
                    "This guide is not an unowned preview.",
                ));
            }
            Ok(())
        })
    }

    /// Fetches and parses a user-supplied source index (GitHub repo, Markdown index, or JSON manifest).
    #[tauri::command]
    async fn fetch_source_index(
        url: String,
        operation_id: Option<String>,
        requests: tauri::State<'_, setup_fetch::Registry>,
    ) -> Result<source_index::SourceIndexReport, ingest::IngestError> {
        requests
            .with_cancellation(operation_id, async {
                source_index::fetch_source_index(&url, now_ms()).await
            })
            .await
    }

    /// Cancels only the matching in-flight source request started by Setup.
    #[tauri::command]
    fn cancel_setup_fetch(
        operation_id: String,
        requests: tauri::State<'_, setup_fetch::Registry>,
    ) -> bool {
        requests.cancel(&operation_id)
    }

    /// Loads user-supplied source index reports from the private native store.
    #[tauri::command]
    fn load_source_indexes(
        store: tauri::State<'_, source_index_store::Store>,
    ) -> Result<Vec<source_index_store::SavedSourceIndex>, ingest::IngestError> {
        store.load()
    }

    /// Saves user-supplied source index reports in the private native store.
    #[tauri::command]
    fn save_source_indexes(
        indexes: Vec<source_index_store::SavedSourceIndex>,
        store: tauri::State<'_, source_index_store::Store>,
    ) -> Result<(), ingest::IngestError> {
        store.save(&indexes)
    }

    /// Hashes a 4-digit parental PIN using PKCS#5 PBKDF2-HMAC-SHA256 (100,000 iterations).
    #[tauri::command]
    async fn hash_parental_pin(pin: String) -> Result<pin::StoredPin, String> {
        pin::hash_pin(&pin)
    }

    /// Verifies a 4-digit parental PIN against stored credentials with constant-time equality.
    /// Automatically handles migration from legacy single-round SHA-256 and plaintext records.
    #[tauri::command]
    async fn verify_parental_pin(
        pin: String,
        stored: serde_json::Value,
    ) -> Result<pin::VerifyPinResponse, String> {
        pin::verify_pin(&pin, &stored)
    }

    /// Queries local media libraries configured by the user.
    #[tauri::command]
    fn get_local_libraries(
        engine: tauri::State<'_, local_media::LocalMediaEngine>,
    ) -> Vec<local_media::LocalLibrary> {
        engine.get_libraries()
    }

    /// Strict native snapshot used by encrypted backup and restore admission.
    #[tauri::command]
    fn get_backup_local_libraries(
        engine: tauri::State<'_, local_media::LocalMediaEngine>,
    ) -> Result<Vec<local_media::LocalLibrary>, ingest::IngestError> {
        engine.get_backup_libraries()
    }

    /// Saves or updates a local media library definition.
    #[tauri::command]
    fn save_local_library(
        library: local_media::LocalLibrary,
        engine: tauri::State<'_, local_media::LocalMediaEngine>,
    ) -> Result<local_media::LocalLibrary, ingest::IngestError> {
        engine.save_library(library)
    }

    /// Deletes a local library configuration and drops indexed items without touching media files on disk.
    #[tauri::command]
    fn delete_local_library(
        library_id: String,
        engine: tauri::State<'_, local_media::LocalMediaEngine>,
    ) -> Result<bool, ingest::IngestError> {
        engine.delete_library(&library_id)
    }

    /// Scans media folders in a local library recursively and updates the local catalogue.
    #[tauri::command]
    fn scan_local_library(
        library_id: String,
        engine: tauri::State<'_, local_media::LocalMediaEngine>,
    ) -> Result<local_media::LocalScanResult, ingest::IngestError> {
        engine.scan_library(&library_id)
    }

    /// Checks watched local media directories for additions, deletions or modifications,
    /// auto-updating catalogue when changes are detected.
    #[tauri::command]
    fn check_local_media_changes(
        engine: tauri::State<'_, local_media::LocalMediaEngine>,
    ) -> Vec<local_media::LocalScanResult> {
        engine.check_watched_folders()
    }

    /// Returns the verified durable local media index or an explicit refusal.
    #[tauri::command]
    fn get_local_media_catalogue(
        engine: tauri::State<'_, local_media::LocalMediaEngine>,
    ) -> Result<local_media::LocalMediaCatalogue, ingest::IngestError> {
        engine.get_catalogue_receipt()
    }

    /// Returns genuine operating-system storage capacity measurements for all distinct volumes.
    #[tauri::command]
    fn get_storage_volumes_info(
        engine: tauri::State<'_, local_media::LocalMediaEngine>,
    ) -> local_media::StorageVolumesSummary {
        engine.get_storage_volumes_info()
    }

    pub(super) fn selected_media_folder(
        output: &[u8],
    ) -> Result<Option<String>, ingest::IngestError> {
        let selected = String::from_utf8_lossy(output);
        let selected = selected.trim_end_matches(['\r', '\n']);
        if selected.is_empty() {
            return Ok(None);
        }
        let path = std::path::PathBuf::from(selected)
            .canonicalize()
            .map_err(|_| {
                ingest::IngestError::new(
                    ingest::ErrorCode::Storage,
                    "The selected media folder is unavailable.",
                )
            })?;
        if !path.is_dir() {
            return Err(ingest::IngestError::new(
                ingest::ErrorCode::Storage,
                "The selected media folder is unavailable.",
            ));
        }
        Ok(Some(path.to_string_lossy().to_string()))
    }

    /// Opens a native directory chooser, using a valid supplied folder as its starting location.
    #[tauri::command]
    fn select_local_media_folder(
        folder_path: Option<String>,
    ) -> Result<Option<String>, ingest::IngestError> {
        let start_folder = folder_path
            .map(std::path::PathBuf::from)
            .filter(|path| path.is_dir())
            .and_then(|path| path.canonicalize().ok());
        #[cfg(target_os = "linux")]
        {
            let mut attempted = false;
            for (program, args) in [
                (
                    "zenity",
                    &[
                        "--file-selection",
                        "--directory",
                        "--title=Select Media Folder",
                    ][..],
                ),
                ("kdialog", &["--getexistingdirectory"][..]),
            ] {
                let mut command = std::process::Command::new(program);
                command.args(args);
                if let Some(start) = &start_folder {
                    if program == "zenity" {
                        let mut start = start.as_os_str().to_os_string();
                        start.push(std::path::MAIN_SEPARATOR.to_string());
                        command.arg(format!("--filename={}", start.to_string_lossy()));
                    } else {
                        command.arg(start);
                    }
                }
                let Ok(output) = command.output() else {
                    continue;
                };
                attempted = true;
                if output.status.success() {
                    return selected_media_folder(&output.stdout);
                }
                if linux_folder_picker_cancelled(output.status.code()) {
                    return Ok(None);
                }
            }
            Err(ingest::IngestError::new(
                ingest::ErrorCode::Storage,
                if attempted {
                    "Could not open the folder picker in this desktop session."
                } else {
                    "A folder picker is required. Install zenity or kdialog, then try again."
                },
            ))
        }
        #[cfg(target_os = "macos")]
        {
            let script = r#"on run argv
try
  if (count of argv) > 0 then
    return POSIX path of (choose folder with prompt "Select Media Folder" default location (POSIX file (item 1 of argv) as alias))
  end if
  return POSIX path of (choose folder with prompt "Select Media Folder")
on error errorMessage number errorNumber
  if errorNumber is -128 then return "KINORA_FOLDER_PICKER_CANCELLED"
  error errorMessage number errorNumber
end try
end run"#;
            let mut command = std::process::Command::new("osascript");
            command.args(["-e", script]);
            if let Some(start) = &start_folder {
                command.arg(start);
            }
            let output = command.output().map_err(|_| {
                ingest::IngestError::new(
                    ingest::ErrorCode::Storage,
                    "The macOS folder picker could not be started.",
                )
            })?;
            if !output.status.success() {
                return Err(ingest::IngestError::new(
                    ingest::ErrorCode::Storage,
                    "The macOS folder picker could not be opened.",
                ));
            }
            if String::from_utf8_lossy(&output.stdout).trim_end_matches(['\r', '\n'])
                == "KINORA_FOLDER_PICKER_CANCELLED"
            {
                Ok(None)
            } else {
                selected_media_folder(&output.stdout)
            }
        }
        #[cfg(target_os = "windows")]
        {
            let script = "$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new(); Add-Type -AssemblyName System.Windows.Forms; $dialog = New-Object System.Windows.Forms.FolderBrowserDialog; $dialog.Description = 'Select Media Folder'; $start = $env:KINORA_MEDIA_FOLDER_START; if ($start -and (Test-Path -LiteralPath $start -PathType Container)) { $dialog.SelectedPath = $start }; if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { $dialog.SelectedPath }";
            let mut command = std::process::Command::new("powershell.exe");
            command
                .args(["-NoProfile", "-STA", "-Command", script])
                .envs(
                    start_folder
                        .iter()
                        .map(|path| ("KINORA_MEDIA_FOLDER_START", path.as_os_str())),
                );
            if start_folder.is_none() {
                command.env_remove("KINORA_MEDIA_FOLDER_START");
            }
            let output = command.output().map_err(|_| {
                ingest::IngestError::new(
                    ingest::ErrorCode::Storage,
                    "The Windows folder picker could not be started.",
                )
            })?;
            if !output.status.success() {
                return Err(ingest::IngestError::new(
                    ingest::ErrorCode::Storage,
                    "The Windows folder picker could not be opened.",
                ));
            }
            selected_media_folder(&output.stdout)
        }
        #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
        {
            let _ = start_folder;
            Err(ingest::IngestError::new(
                ingest::ErrorCode::Storage,
                "Folder browsing is unavailable on this platform. Enter a folder path manually.",
            ))
        }
    }

    #[cfg(target_os = "linux")]
    pub(super) fn linux_folder_picker_cancelled(exit_code: Option<i32>) -> bool {
        exit_code == Some(1)
    }

    /// Opens an existing local folder in the operating system's default file manager.
    #[tauri::command]
    fn open_local_media_folder(folder_path: String) -> Result<(), ingest::IngestError> {
        let path = std::path::PathBuf::from(folder_path)
            .canonicalize()
            .map_err(|_| {
                ingest::IngestError::new(ingest::ErrorCode::Storage, "Folder is unavailable.")
            })?;
        if !path.is_dir() {
            return Err(ingest::IngestError::new(
                ingest::ErrorCode::Storage,
                "Folder is unavailable.",
            ));
        }
        #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
        {
            #[cfg(target_os = "windows")]
            let mut command = std::process::Command::new("explorer.exe");
            #[cfg(target_os = "macos")]
            let mut command = std::process::Command::new("open");
            #[cfg(target_os = "linux")]
            let mut command = std::process::Command::new("xdg-open");
            command.arg(path);
            command.spawn().map(|_| ()).map_err(|_| {
                ingest::IngestError::new(
                    ingest::ErrorCode::Storage,
                    "Could not open the system file manager.",
                )
            })
        }
        #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
        {
            let _ = path;
            Err(ingest::IngestError::new(
                ingest::ErrorCode::Storage,
                "Opening folders is unavailable on this platform.",
            ))
        }
    }

    /// Starts a playback stream for an indexed local media file inside an approved library root.
    #[tauri::command]
    fn open_local_media_stream(
        media_id: String,
        engine: tauri::State<'_, local_media::LocalMediaEngine>,
    ) -> Result<stream::Opened, ingest::IngestError> {
        let cat = engine.get_catalogue();
        let is_movie = cat.movies.iter().any(|m| m.id == media_id);
        let is_ep = cat.series.iter().any(|s| {
            s.seasons
                .iter()
                .any(|sn| sn.episodes.iter().any(|e| e.id == media_id))
        });
        if is_movie || is_ep {
            Ok(stream::Opened {
                url: format!("{}local/{}/stream", hls::HANDLE_BASE, media_id),
                session: 0,
                format: "direct",
            })
        } else {
            Err(ingest::IngestError::new(
                ingest::ErrorCode::Storage,
                "Local media item not found.",
            ))
        }
    }

    /// Starts the wireless LAN mobile remote control web server.
    #[tauri::command]
    async fn start_remote_server(
        app: tauri::AppHandle,
        port: Option<u16>,
        pin: Option<String>,
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<remote_server::RemoteServerStatus, String> {
        use tauri::Emitter;
        let app_handle = app.clone();
        manager
            .start(port, pin, move |event| {
                let _ = app_handle.emit("kinora:remote_command", event);
            })
            .await
    }

    /// Stops the wireless LAN mobile remote control web server.
    #[tauri::command]
    async fn stop_remote_server(
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<(), String> {
        manager.stop().await;
        Ok(())
    }

    /// Returns the current runtime status of the mobile remote server.
    #[tauri::command]
    async fn get_remote_server_status(
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<remote_server::RemoteServerStatus, String> {
        Ok(manager.get_status().await)
    }

    /// Updates the cached playback state broadcast to connected mobile remotes.
    #[tauri::command]
    async fn update_remote_playback_state(
        state: remote_server::RemotePlaybackState,
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<(), String> {
        manager.update_playback_state(state).await;
        Ok(())
    }

    /// Returns all persistent trusted devices paired with this Kinora instance.
    #[tauri::command]
    async fn get_trusted_devices(
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<Vec<remote_server::TrustedDeviceSummary>, String> {
        Ok(manager.get_trusted_devices().await)
    }

    /// Returns native-owned ClientSync owner/profile setup state. No PIN
    /// verifier or device token is returned to the renderer.
    #[tauri::command]
    async fn get_client_sync_profile_authority(
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<remote_server::ClientSyncProfileAuthorityStatus, String> {
        Ok(manager.client_sync_profile_authority_status().await)
    }

    /// One-time, explicit local first-owner setup. The owner chooses and
    /// confirms a fresh native PIN while importing the currently shown profile
    /// identities. Existing local profile PIN records are never accepted as
    /// native owner credentials.
    #[tauri::command]
    async fn bootstrap_client_sync_profile_authority(
        profiles: Vec<remote_server::ClientSyncHostProfile>,
        owner_pin: String,
        owner_pin_confirmation: String,
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<remote_server::ClientSyncProfileAuthorityStatus, String> {
        manager
            .bootstrap_client_sync_profile_authority(profiles, &owner_pin, &owner_pin_confirmation)
            .await
            .map_err(|error| error.to_string())
    }

    /// Owner-authenticated refresh of profile identities. This call can only
    /// retire old bindings or make identities eligible for a later owner bind.
    #[tauri::command]
    async fn refresh_client_sync_owner_profiles(
        profiles: Vec<remote_server::ClientSyncHostProfile>,
        expected_generation: Option<u64>,
        owner_pin: String,
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<remote_server::ClientSyncProfileAuthorityStatus, String> {
        manager
            .refresh_client_sync_owner_profiles(&owner_pin, expected_generation, profiles)
            .await
            .map_err(|error| error.to_string())
    }

    /// Owner-authenticated binding. The supplied profile list is only an
    /// import snapshot; native verifies the owner PIN and persists the list
    /// and device binding under the same profile/device fences.
    #[tauri::command]
    async fn bind_client_sync_device_profile(
        profiles: Vec<remote_server::ClientSyncHostProfile>,
        device_id: String,
        profile_id: String,
        expected_generation: Option<u64>,
        expected_epoch: Option<u64>,
        owner_pin: String,
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<remote_server::ClientSyncPrincipal, String> {
        manager
            .owner_bind_client_sync_device(
                &owner_pin,
                &device_id,
                &profile_id,
                profiles,
                expected_generation,
                expected_epoch,
            )
            .await
            .map_err(|error| error.to_string())
    }

    /// Lists current server-owned device bindings for the local owner UI.
    #[tauri::command]
    async fn get_client_sync_device_bindings(
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<Vec<remote_server::ClientSyncDeviceProfileBinding>, String> {
        Ok(manager.client_sync_device_profile_bindings().await)
    }

    /// Revokes remote access to one exact household profile identity. This
    /// operation can only remove access; retained remote data is not deleted.
    #[tauri::command]
    async fn retire_client_sync_profile(
        profile_id: String,
        profile_created_at: u64,
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<bool, String> {
        manager
            .retire_client_sync_profile(&profile_id, profile_created_at)
            .await
            .map_err(|error| error.to_string())
    }

    /// Explicitly copies retained singleton sync data into one selected profile.
    #[tauri::command]
    async fn migrate_client_sync_legacy_library(
        owner_pin: String,
        profile_id: String,
        profile_created_at: u64,
        expected_generation: Option<u64>,
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<remote_server::ClientSyncProfileAuthorityStatus, String> {
        manager
            .migrate_legacy_client_sync_library(
                &owner_pin,
                &profile_id,
                profile_created_at,
                expected_generation,
            )
            .await
            .map_err(|error| error.to_string())
    }

    /// Revokes authorization for a paired mobile or client device.
    #[tauri::command]
    async fn revoke_trusted_device(
        device_id: String,
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<bool, String> {
        manager.revoke_device(&device_id).await
    }

    /// Renames a trusted device for clear identification in the UI.
    #[tauri::command]
    async fn rename_trusted_device(
        device_id: String,
        new_name: String,
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<bool, String> {
        manager.rename_device(&device_id, &new_name).await
    }

    /// Retrieves the current platform execution mode (Standalone, Server, or Client).
    #[tauri::command]
    async fn get_platform_mode(
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<remote_server::PlatformModeInfo, String> {
        Ok(manager.get_platform_mode().await)
    }

    /// Updates the platform mode between Standalone, Server, and Client.
    #[tauri::command]
    async fn set_platform_mode(
        mode: remote_server::PlatformMode,
        server_url: Option<String>,
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<remote_server::PlatformModeInfo, String> {
        Ok(manager.set_platform_mode(mode, server_url).await)
    }

    /// Retrieves the security audit trail of remote and AI agent commands.
    #[tauri::command]
    async fn get_audit_log(
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<Vec<remote_server::AuditedAction>, String> {
        Ok(manager.get_audit_log().await)
    }

    /// Pushes channel summaries into the server cache for mobile remote browsing.
    #[tauri::command]
    async fn update_remote_channels(
        channels: Vec<remote_server::RemoteChannelSummary>,
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<bool, String> {
        Ok(manager.update_channels(channels).await)
    }

    /// Replaces ready source owners while retaining exact pending provider
    /// channel snapshots. This is a trusted local renderer IPC, not a paired API.
    #[tauri::command]
    async fn update_remote_owned_channels(
        owners: Vec<remote_server::RemoteChannelOwner>,
        rows: Vec<remote_server::RemoteOwnedChannel>,
        sources: Option<Vec<remote_server::RemoteSourceSummary>>,
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<remote_server::RemoteChannelPublicationReceipt, String> {
        match sources {
            Some(sources) => manager.update_owned_broadcast(owners, rows, sources).await,
            None => manager.update_owned_channels(owners, rows).await,
        }
    }

    /// Pushes sources summaries into the server cache for connected client synchronization.
    #[tauri::command]
    async fn update_remote_sources(
        sources: Vec<remote_server::RemoteSourceSummary>,
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<bool, String> {
        Ok(manager.update_sources(sources).await)
    }

    /// Pushes shared library state into the server cache for connected client synchronization.
    #[tauri::command]
    async fn update_remote_library(
        library: remote_server::RemoteLibrarySummary,
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<bool, String> {
        manager.update_library(library).await;
        Ok(true)
    }

    /// Pushes EPG programmes into the server cache for connected client guide synchronization.
    #[tauri::command]
    async fn update_remote_epg(
        programmes: Vec<remote_server::RemoteEpgProgramme>,
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<bool, String> {
        manager.update_epg(programmes).await;
        Ok(true)
    }

    /// Pushes VOD, Series, and Local Media summaries into the server cache for connected clients.
    #[tauri::command]
    async fn update_remote_media(
        update: remote_server::RemoteMediaUpdate,
        manager: tauri::State<'_, remote_server::RemoteServerManager>,
    ) -> Result<Option<u64>, String> {
        Ok(manager.update_renderer_media(update).await)
    }

    /// Checks whether a bounded list of local folder paths exist on this machine (used by the
    /// backup restoration wizard to warn about missing media directories during device migration).
    #[tauri::command]
    fn check_local_paths_exist(paths: Vec<String>) -> Vec<bool> {
        local_media::check_local_paths_exist(paths)
    }

    /// Scans the local network for running Kinora servers via UDP discovery beacons.
    #[tauri::command]
    async fn discover_kinora_servers(
        timeout_secs: Option<u64>,
    ) -> Result<Vec<remote_server::DiscoveredServer>, String> {
        remote_server::discover_servers_on_lan(timeout_secs.unwrap_or(2))
            .await
            .map_err(|_| "Kinora server discovery could not be confirmed.".to_string())
    }

    /// The page origin allowed to read `kstream` responses: the dev server in `tauri dev`, otherwise
    /// the bundled app's origin (`http://tauri.localhost` on Windows/Android, `tauri://localhost` on Linux/macOS).
    fn app_origin(config: &tauri::Config) -> String {
        if tauri::is_dev() {
            if let Some(dev) = &config.build.dev_url {
                return dev.origin().ascii_serialization();
            }
        }
        if cfg!(any(windows, target_os = "android")) {
            "http://tauri.localhost".into()
        } else {
            "tauri://localhost".into()
        }
    }

    #[tauri::command]
    fn admit_profile_preference_writer(
        writer: tauri::State<'_, profile_preference_writer::ProfilePreferenceWriter>,
    ) -> bool {
        writer.admit()
    }

    #[cfg_attr(mobile, tauri::mobile_entry_point)]
    pub fn run() {
        let result = tauri::Builder::default()
            .setup(|app| {
                let origin = app_origin(app.config());
                // A private folder inside the app's data directory; without one, sources are not saved.
                let app_data = app.path().app_data_dir().ok();
                let source_authority = app_data.as_ref()
                    .map(|d| source_directory_authority::SourceDirectoryAuthority::acquire(&d.join("sources")).map(std::sync::Arc::new))
                    .transpose()
                    .map_err(|_| std::io::Error::other("Kinora could not admit its source storage. Close the other Kinora runtime or select a separate data directory."))?;
                let dir = source_authority.as_ref().map(|owner| owner.directory().to_path_buf());
                if let Some(owner) = source_authority.as_ref() {
                    app.manage(owner.clone());
                }
                let local_engine = local_media::LocalMediaEngine::new(app_data.clone());
                let local_watcher = local_engine.clone();
                app.manage(series_admission::SeriesAdmission::default());
                app.manage(setup_fetch::Registry::default());
                app.manage(profile_preference_writer::ProfilePreferenceWriter::new(
                    app_data.clone(),
                ));
                app.manage(local_engine);
                app.manage(metadata_vault::MetadataVault::new(app_data.clone()));
                app.manage(person_artwork::PersonPortraitOwners::default());
                app.manage(guides::GuideStore::new(dir.clone()).with_directory_authority(source_authority.clone()));
                let (source_store, xtream_providers) =
                    xtream::Providers::open_source_runtime(dir.clone(), source_authority);
                app.manage(source_index_store::Store::new(dir.clone()));
                app.manage(artwork::ArtworkStore::new(dir.clone()));
                app.manage(
                    dvr::DvrEngine::new(app_data.clone())
                        .with_xtream_providers(xtream_providers.clone()),
                );
                app.manage(source_store);
                app.manage(xtream_providers.clone());
                app.manage(stalker::StalkerOwners::new());
                app.manage(downloader::DownloadEngine::new(app_data.clone()));
                app.manage(updater::UpdaterCache::default());
                let remote_mgr = remote_server::RemoteServerManager::new(app_data)
                    .with_update_lane(updater::UpdateBundleLane::from_identifier(
                        &app.config().identifier,
                    ))
                    .with_xtream_providers(xtream_providers);
                let remote_mgr_boot = remote_mgr.clone();
                app.manage(remote_mgr);
                let remote_app_handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    use tauri::Emitter;
                    let info = remote_mgr_boot.get_platform_mode().await;
                    if info.mode == remote_server::PlatformMode::Server {
                        let emit_handle = remote_app_handle.clone();
                        let _ = remote_mgr_boot
                            .start(None, None, move |event| {
                                let _ = emit_handle.emit("kinora:remote_command", event);
                            })
                            .await;
                    }
                });
                let local_app_handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let mut interval = tokio::time::interval(std::time::Duration::from_secs(15));
                    loop {
                        interval.tick().await;
                        let changes = local_watcher.check_watched_folders();
                        if !changes.is_empty() {
                            use tauri::Emitter;
                            let _ = local_app_handle.emit("kinora:local_media_changed", &changes);
                        }
                    }
                });
                app.manage(lan_proxy::ClientLanStreamBridge::new(origin.clone()));
                app.manage(lan_proxy::ClientSseBridge::new());
                app.manage(google_cast::GoogleCast::default());
                app.manage(dlna::DlnaCast::default());
                app.manage(linux_speech::SpeechSessions::default());
                app.manage(stream::Streams::new(
                    fetch::Policy::default(),
                    stream::Limits::default(),
                    origin,
                ));
                let dvr_handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    loop {
                        tokio::time::sleep(std::time::Duration::from_secs(30)).await;
                        let now = std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .map(|d| d.as_secs() as i64)
                            .unwrap_or(0);
                        let dvr = dvr_handle.state::<dvr::DvrEngine>();
                        let source_store = dvr_handle.state::<sources::Store>();
                        let _ = dvr.tick_with_recording_sources(now, &source_store);
                    }
                });
                Ok(())
            })
            .register_asynchronous_uri_scheme_protocol("kstream", |ctx, request, responder| {
                // Only Kinora's own window may use the stream protocol.
                if ctx.webview_label() != "main" {
                    responder.respond(
                        tauri::http::Response::builder()
                            .status(403)
                            .body(Vec::new())
                            .unwrap_or_default(),
                    );
                    return;
                }
                let app = ctx.app_handle().clone();
                tauri::async_runtime::spawn(async move {
                    let uri_path = request.uri().path();
                    if uri_path.starts_with("/dvr/") {
                        let dvr = app.state::<dvr::DvrEngine>();
                        let header =
                            |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok());
                        let ranges: Vec<&str> = request
                            .headers()
                            .get_all("range")
                            .iter()
                            .filter_map(|v| v.to_str().ok())
                            .collect();
                        let reply = dvr
                            .serve(
                                request.method().as_str(),
                                uri_path,
                                header("origin"),
                                &ranges,
                            )
                            .await;
                        responder.respond(dvr::into_response(reply));
                        return;
                    }
                    if uri_path.starts_with("/local/") {
                        let local_eng = app.state::<local_media::LocalMediaEngine>();
                        let header =
                            |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok());
                        let ranges: Vec<&str> = request
                            .headers()
                            .get_all("range")
                            .iter()
                            .filter_map(|v| v.to_str().ok())
                            .collect();
                        let reply = local_eng
                            .serve(
                                request.method().as_str(),
                                uri_path,
                                header("origin"),
                                &ranges,
                            )
                            .await;
                        responder.respond(local_media::into_response(reply));
                        return;
                    }
                    if uri_path.starts_with("/downloads/") {
                        let dl = app.state::<std::sync::Arc<downloader::DownloadEngine>>();
                        let header =
                            |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok());
                        let ranges: Vec<&str> = request
                            .headers()
                            .get_all("range")
                            .iter()
                            .filter_map(|v| v.to_str().ok())
                            .collect();
                        let reply = dl
                            .serve(
                                request.method().as_str(),
                                uri_path,
                                header("origin"),
                                &ranges,
                            )
                            .await;
                        responder.respond(downloader::into_response(reply));
                        return;
                    }
                    if uri_path.starts_with("/server-stream/") {
                        let bridge = app.state::<lan_proxy::ClientLanStreamBridge>();
                        let header =
                            |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok());
                        let ranges: Vec<&str> = request
                            .headers()
                            .get_all("range")
                            .iter()
                            .filter_map(|v| v.to_str().ok())
                            .collect();
                        let reply = bridge
                            .serve(
                                request.method().as_str(),
                                uri_path,
                                header("origin"),
                                &ranges,
                            )
                            .await;
                        responder.respond(lan_proxy::into_tauri_response(reply));
                        return;
                    }
                    let streams = app.state::<stream::Streams>();
                    let header =
                        |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok());
                    let ranges: Vec<&str> = request
                        .headers()
                        .get_all("range")
                        .iter()
                        .filter_map(|v| v.to_str().ok())
                        .collect();
                    let reply = streams
                        .serve(
                            request.method().as_str(),
                            uri_path,
                            header("origin"),
                            &ranges,
                        )
                        .await;
                    responder.respond(stream::into_response(reply));
                });
            })
            .plugin(tauri_plugin_updater::Builder::new().build())
            .invoke_handler(tauri::generate_handler![
                app_info,
                admit_profile_preference_writer,
                fetch_channel_logo,
                fetch_programme_artwork,
                programme_artwork_receipt,
                programme_artwork_retry,
                fetch_artwork,
                artwork_cache_stats,
                clear_artwork_cache,
                retry_failed_artwork,
                load_local_media_artwork,
                post_metadata,
                save_metadata_credentials,
                load_metadata_credentials,
                load_podcast_profile,
                save_podcast_profile,
                clear_podcast_profile,
                load_media_server_tokens,
                save_media_server_tokens,
                clear_metadata_credentials,
                load_trakt_credentials,
                save_trakt_credentials,
                clear_trakt_credentials,
                prepare_xtream_source,
                cancel_prepared_xtream_source,
                commit_prepared_xtream_source,
                refresh_xtream,
                load_xtream_catalogue,
                xtream_series_details,
                xtream_artwork,
                xtream_artwork_receipt,
                xtream_artwork_retry,
                disconnect_xtream,
                is_xtream_connected,
                open_xtream_stream,
                open_xtream_catchup,
                resolve_xtream_catchup_owner,
                open_m3u_catchup,
                dvr_get_recordings,
                dvr_start_recording,
                dvr_stop_recording,
                dvr_schedule_recording,
                dvr_bind_scheduled_sources,
                dvr_cancel_recording,
                dvr_delete_recording,
                dvr_protect_recording,
                dvr_open_recording,
                dvr_get_rules,
                dvr_save_rule,
                dvr_delete_rule,
                dvr_get_config,
                dvr_get_backup_configuration,
                dvr_save_config,
                dvr_get_storage_info,
                begin_series_evaluation,
                retire_series_evaluation,
                dvr_evaluate_series_rules,
                test_xtream_connection,
                xtream_vod_details,
                xtream_epg,
                fetch_playlist,
                cancel_setup_fetch,
                parse_playlist_text,
                open_stream,
                close_stream,
                open_client_server_stream,
                close_client_server_stream,
                load_sources,
                read_saved_sources_receipt,
                save_sources,
                fetch_guide,
                import_guide_file,
                load_guide,
                guide_channels,
                guide_programmes,
                remove_guide,
                fetch_source_index,
                load_source_indexes,
                save_source_indexes,
                test_source_connection,
                hash_parental_pin,
                verify_parental_pin,
                fetch_metadata,
                set_metadata_portrait_consent,
                metadata_person_portrait,
                fetch_subtitle,
                download_opensubtitles_file,
                fetch_feed_xml,
                media_server_request,
                fetch_trakt,
                check_for_updates,
                install_discovered_update,
                restart_app,
                get_local_libraries,
                get_backup_local_libraries,
                save_local_library,
                delete_local_library,
                scan_local_library,
                check_local_media_changes,
                get_local_media_catalogue,
                get_storage_volumes_info,
                select_local_media_folder,
                open_local_media_folder,
                open_local_media_stream,
                start_remote_server,
                stop_remote_server,
                get_remote_server_status,
                update_remote_playback_state,
                stalker_add_saved,
                stalker_reconnect_legacy,
                stalker_refresh_saved,
                stalker_owner_status,
                stalker_open_saved,
                stalker_artwork_saved,
                stalker_epg_saved,
                stalker_open_catchup_saved,
                start_download,
                pause_download,
                resume_download,
                cancel_download,
                delete_download,
                get_downloads,
                get_download_storage_capacity,
                discover_dlna_renderers,
                discover_google_cast,
                start_google_cast,
                control_google_cast,
                linux_speech_available,
                transcribe_linux_speech,
                cancel_linux_speech,
                cast_dlna_media,
                control_dlna_playback,
                get_trusted_devices,
                get_client_sync_profile_authority,
                bootstrap_client_sync_profile_authority,
                refresh_client_sync_owner_profiles,
                bind_client_sync_device_profile,
                get_client_sync_device_bindings,
                retire_client_sync_profile,
                migrate_client_sync_legacy_library,
                revoke_trusted_device,
                rename_trusted_device,
                get_platform_mode,
                set_platform_mode,
                get_audit_log,
                update_remote_channels,
                update_remote_owned_channels,
                update_remote_sources,
                update_remote_library,
                update_remote_epg,
                update_remote_media,
                fetch_client_server_artwork,
                client_server_request,
                client_server_sse_connect,
                client_server_sse_disconnect,
                check_local_paths_exist,
                discover_kinora_servers
            ])
            .run(tauri::generate_context!());

        // Fail loudly with a readable message and a non-zero exit instead of a panic backtrace.
        if let Err(error) = result {
            eprintln!("Kinora failed to start: {error}");
            std::process::exit(1);
        }
    }
} // mod desktop

#[cfg(feature = "desktop")]
pub use desktop::run;

/// Headless staging has no separately configured data directory or updater
/// identity. Only the production desktop bundle can enter this legacy mode.
#[cfg(feature = "desktop")]
pub fn desktop_headless_allowed() -> bool {
    let context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    updater::UpdateBundleLane::from_identifier(&context.config().identifier)
        == updater::UpdateBundleLane::Production
}

#[cfg(all(test, feature = "desktop"))]
mod tests {
    #[cfg(target_os = "linux")]
    use super::desktop::linux_folder_picker_cancelled;
    use super::desktop::*;

    #[test]
    fn selected_folder_result_preserves_path_spaces_and_distinguishes_cancel_from_failure() {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let parent = std::env::temp_dir().join(format!("kinora-picker-{unique}"));
        let folder = parent.join("Films and TV ");
        std::fs::create_dir_all(&folder).unwrap();

        let mut output = folder.to_string_lossy().into_owned().into_bytes();
        output.push(b'\n');
        assert_eq!(
            selected_media_folder(&output).unwrap(),
            Some(folder.canonicalize().unwrap().to_string_lossy().to_string())
        );
        assert_eq!(selected_media_folder(b"\r\n").unwrap(), None);
        assert!(
            selected_media_folder(parent.join("missing").to_string_lossy().as_bytes()).is_err()
        );

        std::fs::remove_dir_all(parent).unwrap();
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn linux_folder_picker_exit_code_one_means_cancel() {
        assert!(linux_folder_picker_cancelled(Some(1)));
        assert!(!linux_folder_picker_cancelled(Some(2)));
        assert!(!linux_folder_picker_cancelled(None));
    }

    #[test]
    fn imgur_region_banner_is_not_a_logo() {
        let mut banner = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        banner.extend(336u32.to_be_bytes());
        banner.extend(478u32.to_be_bytes());
        banner.push(8);
        assert!(is_region_block(Some("i.imgur.com"), &banner));
        assert!(!is_region_block(Some("img.example"), &banner));
        banner[19] = 100;
        assert!(!is_region_block(Some("i.imgur.com"), &banner));
    }

    #[test]
    fn app_info_reports_this_build() {
        let info = build_info("Kinora", "0.1.0");
        assert_eq!(info.name, "Kinora");
        assert_eq!(info.version, "0.1.0");
        assert_eq!(
            info.profile,
            if cfg!(debug_assertions) {
                "debug"
            } else {
                "release"
            }
        );
        assert_eq!(info.os, std::env::consts::OS);
        assert!(
            info.tauri_version.starts_with("2."),
            "expected Tauri 2, got {}",
            info.tauri_version
        );
    }

    #[test]
    fn app_info_serialises_with_the_field_names_the_frontend_expects() {
        let json = serde_json::to_value(build_info("Kinora", "0.1.0")).unwrap();
        let mut keys: Vec<&str> = json
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            ["arch", "name", "os", "profile", "tauriVersion", "version"]
        );
    }

    #[cfg(feature = "desktop")]
    #[test]
    fn artwork_retry_ipc_result_preserves_domain_status() {
        use crate::{guides, ingest, xtream};
        use tauri::ipc::InvokeResponse;

        // Tauri resolves Ok with the inner typed JSON, not a Result envelope.
        // Domain refusal/recovery remain resolved statuses for the existing UI.
        let cases = [
            (
                InvokeResponse::from(Ok::<_, ingest::IngestError>(
                    guides::ProgrammeArtworkRetryOutcome::Refused,
                )),
                "refused",
            ),
            (
                InvokeResponse::from(Ok::<_, ingest::IngestError>(
                    guides::ProgrammeArtworkRetryOutcome::RecoveryRequired,
                )),
                "recovery-required",
            ),
            (
                InvokeResponse::from(Ok::<_, ingest::IngestError>(
                    xtream::OwnedArtworkRetryOutcome::SameBytes,
                )),
                "same-bytes",
            ),
            (
                InvokeResponse::from(Ok::<_, ingest::IngestError>(
                    xtream::OwnedArtworkRetryOutcome::OwnerRetired,
                )),
                "owner-retired",
            ),
        ];
        for (response, status) in cases {
            let InvokeResponse::Ok(body) = response else {
                panic!("artwork retry domain status unexpectedly rejected IPC");
            };
            assert_eq!(
                body.deserialize::<serde_json::Value>().unwrap(),
                serde_json::json!({ "status": status })
            );
        }
    }

    #[test]
    fn channel_logos_accept_only_known_raster_signatures() {
        assert_eq!(logo_mime(b"\x89PNG\r\n\x1a\nrest"), Some("image/png"));
        assert_eq!(logo_mime(b"\xff\xd8\xff\xe0rest"), Some("image/jpeg"));
        assert_eq!(logo_mime(b"GIF89arest"), Some("image/gif"));
        assert_eq!(logo_mime(b"RIFF0000WEBPrest"), Some("image/webp"));
        assert_eq!(logo_mime(b"<svg xmlns='http://www.w3.org/2000/svg'>"), None);
    }

    #[test]
    fn cargo_version_matches_package_json() {
        let pkg_json: serde_json::Value = serde_json::from_str(include_str!("../../package.json"))
            .expect("package.json must exist and be valid JSON");
        let pkg_version = pkg_json
            .get("version")
            .and_then(|v| v.as_str())
            .expect("package.json must contain a version field");
        assert_eq!(
            env!("CARGO_PKG_VERSION"),
            pkg_version,
            "Authoritative version mismatch: src-tauri/Cargo.toml ({}) != package.json ({})",
            env!("CARGO_PKG_VERSION"),
            pkg_version
        );
    }
}
