package io.github.millsydotdev.kinora.remote

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReleaseUpdateCheckerTest {
    @Test fun comparesSemVerAndEnforcesStableChannel() {
        assertTrue(ReleaseUpdateChecker.isNewer("0.6.3", "0.6.2"))
        assertTrue(ReleaseUpdateChecker.isNewer("v1.0.0", "0.9.9"))
        assertFalse(ReleaseUpdateChecker.isNewer("0.6.2", "0.6.2"))
        assertFalse(ReleaseUpdateChecker.isNewer("0.6.1", "0.6.2"))
        // Stable install must not upgrade to prerelease
        assertFalse(ReleaseUpdateChecker.isNewer("0.7.0-rc.1", "0.6.2"))
        // Prerelease install upgrades to newer prerelease or matching stable
        assertTrue(ReleaseUpdateChecker.isNewer("0.7.0-rc.2", "0.7.0-rc.1"))
        assertTrue(ReleaseUpdateChecker.isNewer("0.7.0", "0.7.0-rc.2"))
    }

    @Test fun parsesAndroidRemoteApkFromLatestManifest() {
        val sha = "a".repeat(64)
        val manifest = """
            {
              "version": "0.6.3",
              "release_url": "https://github.com/millsydotdev/KinoraTV/releases/tag/v0.6.3",
              "platforms": {
                "linux-x86_64": {
                  "url": "https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.3/Kinora_0.6.3_amd64.AppImage",
                  "signature": "sig"
                }
              },
              "android": {
                "kinora-tv": {
                  "url": "https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.3/KinoraTV_0.6.3_android-universal.apk",
                  "sha256": "${"b".repeat(64)}"
                },
                "kinora-remote": {
                  "url": "https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.3/KinoraRemote_0.6.3_android.apk",
                  "sha256": "$sha"
                }
              }
            }
        """.trimIndent()

        val update = ReleaseUpdateChecker.parseManifestForRemote(manifest, "0.6.2")
        assertNotNull(update)
        assertEquals("0.6.3", update!!.latestVersion)
        assertEquals(
            "https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.3/KinoraRemote_0.6.3_android.apk",
            update.downloadUrl,
        )
        assertEquals(sha, update.sha256)

        assertNull(ReleaseUpdateChecker.parseManifestForRemote(manifest, "0.6.3"))
    }

    @Test fun fallsBackToOfficialReleasePageAndRejectsUntrustedHosts() {
        val manifest = """
            {
              "version": "0.6.4",
              "android": {
                "kinora-remote": {
                  "url": "https://evil.example/KinoraRemote.apk",
                  "sha256": "${"c".repeat(64)}"
                }
              }
            }
        """.trimIndent()

        val update = ReleaseUpdateChecker.parseManifestForRemote(manifest, "0.6.2")
        assertNotNull(update)
        assertEquals("https://github.com/millsydotdev/KinoraTV/releases/tag/v0.6.4", update!!.downloadUrl)
        assertFalse(ReleaseUpdateChecker.isTrustedFetchUrl("http://github.com/millsydotdev/KinoraTV/releases/latest/download/latest.json"))
        assertFalse(ReleaseUpdateChecker.isTrustedFetchUrl("https://evil.example/latest.json"))
        assertTrue(ReleaseUpdateChecker.isTrustedFetchUrl(ReleaseUpdateChecker.MANIFEST_URL))
        assertTrue(ReleaseUpdateChecker.isTrustedFetchUrl("https://objects.githubusercontent.com/github-production-release-asset/123"))
    }
}
