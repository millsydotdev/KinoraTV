package io.github.millsydotdev.kinora.remote

import org.json.JSONArray
import org.json.JSONObject

internal data class SavedPairing(
    val server: String,
    val fingerprint: String,
    val token: String,
    val capabilities: Set<String>,
)

internal data class RemoteChannelSummary(
    val id: String,
    val name: String,
    val number: Int?,
    val currentProgramme: String?,
)

internal data class RemoteProgrammeSummary(
    val channelId: String,
    val title: String,
    val subtitle: String?,
    val start: Long,
    val stop: Long,
)

internal data class RemoteMediaSummary(
    val id: String,
    val kind: String,
    val title: String,
    val year: Int?,
)

internal object RemoteCommandPolicy {
    private const val REMOTE = "remoteControl"
    private const val PLAYBACK = "playbackControl"
    private const val BROWSE = "mediaBrowse"
    private const val CLIENT_SYNC = "clientSync"
    private const val AGENT = "aiAgent"

    val knownCapabilities = setOf(REMOTE, PLAYBACK, BROWSE, CLIENT_SYNC, AGENT, "inputText", "mediaCast")

    private val commandRequirements = mapOf(
        "dpad_up" to setOf(REMOTE), "dpad_down" to setOf(REMOTE),
        "dpad_left" to setOf(REMOTE), "dpad_right" to setOf(REMOTE),
        "dpad_select" to setOf(REMOTE), "back" to setOf(REMOTE), "home" to setOf(REMOTE),
        "play" to setOf(REMOTE, PLAYBACK), "pause" to setOf(REMOTE, PLAYBACK),
        "play_pause" to setOf(REMOTE, PLAYBACK), "seek_forward" to setOf(REMOTE, PLAYBACK),
        "seek_backward" to setOf(REMOTE, PLAYBACK), "step_back" to setOf(REMOTE, PLAYBACK),
        "step_forward" to setOf(REMOTE, PLAYBACK), "toggle_mute" to setOf(REMOTE, PLAYBACK),
        "volume_up" to setOf(REMOTE, PLAYBACK), "volume_down" to setOf(REMOTE, PLAYBACK),
        "channel_up" to setOf(REMOTE, PLAYBACK), "channel_down" to setOf(REMOTE, PLAYBACK),
        "tune_channel" to setOf(REMOTE, PLAYBACK),
        "play_media_item" to setOf(REMOTE, BROWSE, PLAYBACK),
    )

    fun canRun(capabilities: Set<String>, command: String): Boolean =
        commandRequirements[command]?.all(capabilities::contains) == true

    fun canReadChannels(capabilities: Set<String>): Boolean =
        capabilities.any { it == REMOTE || it == BROWSE || it == CLIENT_SYNC || it == AGENT }

    fun canReadGuide(capabilities: Set<String>): Boolean = canReadChannels(capabilities)

    fun canReadMedia(capabilities: Set<String>): Boolean =
        capabilities.any { it == BROWSE || it == CLIENT_SYNC || it == AGENT }

    fun parseStoredCapabilities(receipt: String?): Set<String> = receipt.orEmpty()
        .split(',').filter { it in knownCapabilities }.toSet()
}

internal object RemoteApi {
    fun parsePairingResponse(raw: String, server: String, fingerprint: String): SavedPairing {
        val response = JSONObject(raw)
        require(response.optBoolean("ok", false)) { response.optString("error", "Pairing failed.") }
        val token = response.optString("token").takeIf(String::isNotBlank)
            ?: throw IllegalArgumentException("Pairing response did not include a token.")
        val capabilitiesJson = response.optJSONArray("capabilities")
            ?: throw IllegalArgumentException("Pairing response did not include capabilities.")
        val capabilities = buildSet {
            for (index in 0 until capabilitiesJson.length()) {
                val capability = capabilitiesJson.optString(index)
                if (capability in RemoteCommandPolicy.knownCapabilities) add(capability)
            }
        }
        return SavedPairing(server, fingerprint, token, capabilities)
    }

    fun commandAccepted(raw: String): Boolean = runCatching { JSONObject(raw).optBoolean("ok", false) }.getOrDefault(false)

    fun requestFailureMessage(error: Throwable?): String {
        val message = error?.message?.takeIf { it.isNotBlank() }
            ?: return "The TV request failed. Check the pairing and connection."
        return when {
            message.contains("HTTP 401") -> "The TV rejected the saved pairing. Re-pair with the TV."
            message.contains("HTTP 403") -> "The TV denied this capability. Review the pairing or ask the owner to restore access."
            else -> message
        }
    }

    fun commandRequest(command: String, payload: JSONObject = JSONObject()): JSONObject =
        JSONObject().put("command", command).put("payload", payload)

    fun parseChannels(raw: String): List<RemoteChannelSummary> {
        val rows = JSONArray(raw)
        return buildList {
            for (index in 0 until rows.length()) {
                val row = rows.optJSONObject(index) ?: throw IllegalArgumentException("Invalid channel response row.")
                val id = row.optString("id").takeIf(String::isNotBlank)
                    ?: throw IllegalArgumentException("Channel response is missing an ID.")
                val name = row.optString("name").takeIf(String::isNotBlank)
                    ?: throw IllegalArgumentException("Channel response is missing a name.")
                add(RemoteChannelSummary(
                    id = id,
                    name = name,
                    number = if (row.isNull("number")) null else row.optInt("number"),
                    currentProgramme = row.optString("currentProgramme").takeIf(String::isNotBlank),
                ))
            }
        }
    }

    fun parseGuide(raw: String): List<RemoteProgrammeSummary> {
        val rows = JSONArray(raw)
        return buildList {
            for (index in 0 until rows.length()) {
                val row = rows.optJSONObject(index) ?: throw IllegalArgumentException("Invalid guide response row.")
                val channelId = row.optString("channelId").takeIf(String::isNotBlank)
                    ?: throw IllegalArgumentException("Guide response is missing a channel ID.")
                val title = row.optString("title").takeIf(String::isNotBlank)
                    ?: throw IllegalArgumentException("Guide response is missing a title.")
                val start = row.optLong("start", Long.MIN_VALUE)
                val stop = row.optLong("stop", Long.MIN_VALUE)
                require(start != Long.MIN_VALUE && stop > start) { "Guide response has invalid programme times." }
                add(RemoteProgrammeSummary(channelId, title,
                    row.optString("subtitle").takeIf(String::isNotBlank), start, stop))
            }
        }
    }

    fun parseMedia(raw: String): List<RemoteMediaSummary> {
        val rows = JSONArray(raw)
        return buildList {
            for (index in 0 until rows.length()) {
                val row = rows.optJSONObject(index) ?: throw IllegalArgumentException("Invalid media response row.")
                val id = row.optString("id").takeIf(String::isNotBlank)
                    ?: throw IllegalArgumentException("Media response is missing an ID.")
                val title = row.optString("title").takeIf(String::isNotBlank)
                    ?: throw IllegalArgumentException("Media response is missing a title.")
                val kind = row.optString("kind").takeIf(String::isNotBlank)
                    ?: throw IllegalArgumentException("Media response is missing a kind.")
                add(RemoteMediaSummary(id, kind, title, if (row.isNull("year")) null else row.optInt("year")))
            }
        }
    }
}
