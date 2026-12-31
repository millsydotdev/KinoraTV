// Cargo's Tauri build directives narrow the inputs that trigger this script.
// The version embedded below must also follow the actual Git revision.
fn git_text(args: &[&str]) -> Option<String> {
    let output = std::process::Command::new("git").args(args).output().ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8(output.stdout).ok()?;
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_owned())
}

fn watch_git_revision() {
    for name in ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR"] {
        println!("cargo:rerun-if-env-changed={name}");
    }
    let mut refs = vec!["HEAD".to_owned(), "packed-refs".to_owned()];
    if let Some(branch) = git_text(&["symbolic-ref", "-q", "HEAD"]) {
        refs.push(branch);
    }
    for name in refs {
        if let Some(path) = git_text(&["rev-parse", "--path-format=absolute", "--git-path", &name])
        {
            println!("cargo:rerun-if-changed={path}");
        }
    }
    if let Some(root) = git_text(&["rev-parse", "--show-toplevel"]) {
        let link = std::path::Path::new(&root).join(".git");
        if link.is_file() {
            println!("cargo:rerun-if-changed={}", link.display());
        }
    }
}

fn main() {
    watch_git_revision();
    if let Ok(output) = std::process::Command::new("git")
        .args(["rev-parse", "--short=8", "HEAD"])
        .output()
    {
        if output.status.success() {
            if let Ok(hash) = String::from_utf8(output.stdout) {
                let trimmed = hash.trim();
                if !trimmed.is_empty() {
                    println!("cargo:rustc-env=GIT_COMMIT_HASH={}", trimmed);
                }
            }
        }
    }

    if let Ok(output) = std::process::Command::new("git")
        .args(["show", "-s", "--format=%ct", "HEAD"])
        .output()
    {
        if output.status.success() {
            if let Ok(ts) = String::from_utf8(output.stdout) {
                let trimmed = ts.trim();
                if !trimmed.is_empty() && trimmed.chars().all(|c| c.is_ascii_digit()) {
                    println!("cargo:rustc-env=KINORA_BUILD_TIMESTAMP={}", trimmed);
                }
            }
        }
    }

    #[cfg(not(feature = "desktop"))]
    println!("cargo::rustc-check-cfg=cfg(dev)");

    // Declaring the app's commands makes each one deny-by-default: the webview can only call
    // commands granted in capabilities/*.json (see allow-app-info).
    #[cfg(feature = "desktop")]
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "app_info",
            "admit_profile_preference_writer",
            "fetch_channel_logo",
            "fetch_programme_artwork",
            "programme_artwork_receipt",
            "programme_artwork_retry",
            "fetch_artwork",
            "artwork_cache_stats",
            "clear_artwork_cache",
            "retry_failed_artwork",
            "load_local_media_artwork",
            "post_metadata",
            "save_metadata_credentials",
            "load_metadata_credentials",
            "load_podcast_profile",
            "save_podcast_profile",
            "clear_podcast_profile",
            "load_media_server_tokens",
            "save_media_server_tokens",
            "clear_metadata_credentials",
            "prepare_xtream_source",
            "cancel_prepared_xtream_source",
            "commit_prepared_xtream_source",
            "refresh_xtream",
            "load_xtream_catalogue",
            "xtream_series_details",
            "xtream_artwork",
            "xtream_artwork_receipt",
            "xtream_artwork_retry",
            "disconnect_xtream",
            "is_xtream_connected",
            "open_xtream_stream",
            "open_xtream_catchup",
            "resolve_xtream_catchup_owner",
            "open_m3u_catchup",
            "dvr_get_recordings",
            "dvr_start_recording",
            "dvr_stop_recording",
            "dvr_schedule_recording",
            "dvr_bind_scheduled_sources",
            "dvr_cancel_recording",
            "dvr_delete_recording",
            "dvr_protect_recording",
            "dvr_open_recording",
            "dvr_get_rules",
            "dvr_save_rule",
            "dvr_delete_rule",
            "dvr_get_config",
            "dvr_get_backup_configuration",
            "dvr_save_config",
            "dvr_get_storage_info",
            "begin_series_evaluation",
            "retire_series_evaluation",
            "dvr_evaluate_series_rules",
            "test_xtream_connection",
            "xtream_vod_details",
            "xtream_epg",
            "fetch_playlist",
            "cancel_setup_fetch",
            "parse_playlist_text",
            "open_stream",
            "close_stream",
            "open_client_server_stream",
            "close_client_server_stream",
            "load_sources",
            "read_saved_sources_receipt",
            "save_sources",
            "fetch_guide",
            "import_guide_file",
            "load_guide",
            "guide_channels",
            "guide_programmes",
            "remove_guide",
            "fetch_source_index",
            "load_source_indexes",
            "save_source_indexes",
            "test_source_connection",
            "hash_parental_pin",
            "verify_parental_pin",
            "fetch_metadata",
            "set_metadata_portrait_consent",
            "metadata_person_portrait",
            "fetch_subtitle",
            "download_opensubtitles_file",
            "fetch_feed_xml",
            "media_server_request",
            "fetch_trakt",
            "load_trakt_credentials",
            "save_trakt_credentials",
            "clear_trakt_credentials",
            "check_for_updates",
            "install_discovered_update",
            "restart_app",
            "get_local_libraries",
            "get_backup_local_libraries",
            "save_local_library",
            "delete_local_library",
            "scan_local_library",
            "check_local_media_changes",
            "get_local_media_catalogue",
            "get_storage_volumes_info",
            "select_local_media_folder",
            "open_local_media_folder",
            "open_local_media_stream",
            "start_remote_server",
            "stop_remote_server",
            "get_remote_server_status",
            "update_remote_playback_state",
            "stalker_add_saved",
            "stalker_reconnect_legacy",
            "stalker_refresh_saved",
            "stalker_owner_status",
            "stalker_open_saved",
            "stalker_artwork_saved",
            "stalker_epg_saved",
            "stalker_open_catchup_saved",
            "start_download",
            "pause_download",
            "resume_download",
            "cancel_download",
            "delete_download",
            "get_downloads",
            "get_download_storage_capacity",
            "discover_dlna_renderers",
            "discover_google_cast",
            "start_google_cast",
            "control_google_cast",
            "linux_speech_available",
            "transcribe_linux_speech",
            "cancel_linux_speech",
            "cast_dlna_media",
            "control_dlna_playback",
            "get_trusted_devices",
            "revoke_trusted_device",
            "rename_trusted_device",
            "get_platform_mode",
            "set_platform_mode",
            "get_audit_log",
            "update_remote_channels",
            "update_remote_owned_channels",
            "update_remote_sources",
            "update_remote_library",
            "update_remote_epg",
            "update_remote_media",
            "fetch_client_server_artwork",
            "client_server_request",
            "client_server_sse_connect",
            "client_server_sse_disconnect",
            "get_client_sync_profile_authority",
            "bootstrap_client_sync_profile_authority",
            "refresh_client_sync_owner_profiles",
            "bind_client_sync_device_profile",
            "get_client_sync_device_bindings",
            "retire_client_sync_profile",
            "migrate_client_sync_legacy_library",
            "check_local_paths_exist",
            "discover_kinora_servers",
        ]),
    ))
    .expect("failed to run the Tauri build script");
}
