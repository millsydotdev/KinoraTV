package io.github.millsydotdev.kinora.remote

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.assertThrows
import org.junit.Test
import org.json.JSONObject

class RemoteApiTest {
    @Test fun localForgetRequiresConfirmationAndExplainsServerAuthorizationRemains() {
        var cleared = false
        LocalForgetPolicy.runIfConfirmed(false) { cleared = true }
        assertFalse(cleared)
        assertTrue(LocalForgetPolicy.WARNING.contains("only clears the pairing saved on this phone"))
        assertTrue(LocalForgetPolicy.WARNING.contains("TV owner revokes it"))
        LocalForgetPolicy.runIfConfirmed(true) { cleared = true }
        assertTrue(cleared)
    }

    @Test fun commandPolicyMatchesServerScopesAndDeniesUnknownActions() {
        val remoteOnly = setOf("remoteControl")
        val phoneCapabilities = setOf("remoteControl", "playbackControl", "mediaBrowse", "inputText", "mediaCast")

        assertFalse(RemoteCommandPolicy.canRun(remoteOnly, "channel_up"))
        assertFalse(RemoteCommandPolicy.canRun(remoteOnly, "step_forward"))
        assertTrue(RemoteCommandPolicy.canRun(remoteOnly, "dpad_up"))
        assertTrue(RemoteCommandPolicy.canRun(remoteOnly, "back"))
        assertFalse(RemoteCommandPolicy.canRun(remoteOnly, "play_pause"))
        assertTrue(RemoteCommandPolicy.canRun(phoneCapabilities, "channel_up"))
        assertTrue(RemoteCommandPolicy.canRun(phoneCapabilities, "step_forward"))
        assertTrue(RemoteCommandPolicy.canRun(phoneCapabilities, "tune_channel"))
        assertTrue(RemoteCommandPolicy.canRun(phoneCapabilities, "play_media_item"))
        assertFalse(RemoteCommandPolicy.canRun(setOf("remoteControl", "playbackControl"), "play_media_item"))
        assertFalse(RemoteCommandPolicy.canRun(phoneCapabilities, "select_device"))
        assertFalse(RemoteCommandPolicy.canRun(phoneCapabilities, "unknown-command"))
    }

    @Test fun browseAvailabilityRequiresARealReadCapability() {
        assertTrue(RemoteCommandPolicy.canReadChannels(setOf("remoteControl")))
        assertTrue(RemoteCommandPolicy.canReadGuide(setOf("mediaBrowse")))
        assertTrue(RemoteCommandPolicy.canReadMedia(setOf("mediaBrowse")))
        assertFalse(RemoteCommandPolicy.canReadMedia(setOf("remoteControl")))
        assertFalse(RemoteCommandPolicy.canReadChannels(emptySet()))
    }

    @Test fun legacyMissingCapabilityReceiptStaysDeniedUntilFreshPairingProvidesCapabilities() {
        val legacy = RemoteCommandPolicy.parseStoredCapabilities(null)
        assertTrue(legacy.isEmpty())
        assertFalse(RemoteCommandPolicy.canRun(legacy, "dpad_up"))
        assertFalse(RemoteCommandPolicy.canReadChannels(legacy))

        val repaired = RemoteApi.parsePairingResponse(
            """{"ok":true,"token":"fixture-token","capabilities":["remoteControl"]}""",
            "https://192.168.1.4:5198",
            "AB".repeat(32),
        )
        assertTrue(RemoteCommandPolicy.canRun(repaired.capabilities, "dpad_up"))
        assertFalse(RemoteCommandPolicy.canRun(repaired.capabilities, "play_pause"))
    }

    @Test fun typedServerResponsesFailClosedOnMissingCapabilitiesOrRejectedCommand() {
        val pairing = RemoteApi.parsePairingResponse(
            """{"ok":true,"token":"fixture-token","capabilities":["remoteControl","playbackControl","mediaBrowse","futureCapability"]}""",
            "https://192.168.1.4:5198",
            "AB".repeat(32),
        )
        assertTrue(pairing.capabilities.contains("remoteControl"))
        assertTrue(pairing.capabilities.contains("mediaBrowse"))
        assertFalse(pairing.capabilities.contains("futureCapability"))
        assertTrue(RemoteApi.commandAccepted("""{"ok":true}"""))
        assertFalse(RemoteApi.commandAccepted("""{"ok":false}"""))
        assertFalse(RemoteApi.commandAccepted("not-json"))
        assertTrue(RemoteApi.requestFailureMessage(IllegalStateException("Kinora Server rejected the request (HTTP 403)."))
            .contains("TV denied this capability"))
        assertTrue(RemoteApi.requestFailureMessage(IllegalStateException("Kinora Server rejected the request (HTTP 401)."))
            .contains("Re-pair"))
        assertTrue(RemoteApi.requestFailureMessage(java.io.IOException("Connection refused")).contains("Connection refused"))
        assertTrue(RemoteApi.requestFailureMessage(null).contains("pairing and connection"))
        val command = RemoteApi.commandRequest("tune_channel", JSONObject().put("channelId", "ch-7").put("channelNumber", 7))
        assertTrue(command.getString("command") == "tune_channel")
        assertTrue(command.getJSONObject("payload").getString("channelId") == "ch-7")
        assertTrue(command.getJSONObject("payload").getInt("channelNumber") == 7)
        assertThrows(IllegalArgumentException::class.java) {
            RemoteApi.parsePairingResponse("""{"ok":true,"token":"fixture-token"}""", "https://192.168.1.4:5198", "AB".repeat(32))
        }
    }

    @Test fun typedBrowseResponsesUseOnlyTheSanitizedServerFields() {
        val channels = RemoteApi.parseChannels(
            """[{"id":"ch-7","name":"Seven","number":7,"currentProgramme":"Fixture News","streamUrl":null}]""",
        )
        val guide = RemoteApi.parseGuide(
            """[{"channelId":"ch-7","title":"Fixture News","subtitle":"Evening","start":1000,"stop":2000}]""",
        )
        val media = RemoteApi.parseMedia(
            """[{"id":"movie-1","kind":"movie","title":"Fixture Film","year":2024,"streamUrl":null}]""",
        )
        assertTrue(channels.single().id == "ch-7" && channels.single().number == 7)
        assertTrue(guide.single().channelId == "ch-7" && guide.single().stop > guide.single().start)
        assertTrue(media.single().id == "movie-1" && media.single().kind == "movie")
    }
}
