package io.github.millsydotdev.kinora.remote

import java.io.ByteArrayInputStream
import java.io.File
import java.nio.file.Files
import java.security.MessageDigest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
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

    @Test fun rejectsMalformedVersionsAndPreservesUnboundedPrereleaseOrdering() {
        for (invalid in listOf("", "v", "vv1.2.3", "vV1.2.3", "1.2", "1.2.3.4", "01.2.3",
            "1.02.3", "1.2.03", "1.2.3-", "1.2.3+", "1.2.3-alpha..1", "1.2.3-alpha.01",
            "1.2.3+build..1", "1.2.3+one+two", "1.2.3-α", "1.2.3+bad_value", "4294967296.0.0", "+1.2.3")) {
            assertNull(invalid, ReleaseUpdateChecker.parseSemVer(invalid))
            assertFalse(invalid, ReleaseUpdateChecker.isNewer(invalid, "0.0.0"))
            assertFalse(invalid, ReleaseUpdateChecker.isNewer("2.0.0", invalid))
        }
        assertNotNull(ReleaseUpdateChecker.parseSemVer("V1.2.3-alpha-1.0+001"))
        assertNotNull(ReleaseUpdateChecker.parseSemVer("4294967295.0.0"))
        assertTrue(ReleaseUpdateChecker.isNewer("1.0.0-100000000000000000000", "1.0.0-99999999999999999999"))
        assertTrue(ReleaseUpdateChecker.isNewer("1.0.0-alpha", "1.0.0-99999999999999999999"))
        assertFalse(ReleaseUpdateChecker.isNewer("1.0.0+new", "1.0.0+old"))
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

    @Test fun refusesMalformedDuplicateAndMisownedManifestData() {
        val url = "https://github.com/millsydotdev/KinoraTV/releases/download/v0.7.1/KinoraRemote_0.7.1_android.apk"
        val sha = "a".repeat(64)
        val validRemote = """{"url":"$url","sha256":"$sha"}"""
        for (json in listOf(
            """{"version":"0.7.1","version":"0.7.2"}""",
            """{"version":"0.7.1","ver\u0073ion":"0.7.2"}""",
            """{"version":"0.7.1"} trailing""",
            """{"version":"0.7.1",}""",
            """{"nested":{"version":"0.7.1"}}""",
            """{"version":0.71}""",
            """{"version":"0.7.1","android":{"kinora-remote":$validRemote,"kinora-remote":$validRemote}}""",
        )) assertNull(json, ReleaseUpdateChecker.parseManifestForRemote(json, "0.7.0"))

        for (json in listOf(
            """{"version":"0.7.1","other":{"kinora-remote":$validRemote}}""",
            """{"version":"0.7.1","android":{"kinora-tv":$validRemote}}""",
            """{"version":"0.7.1","android":{"kinora-remote":{"url":"$url"}}}""",
            """{"version":"0.7.1","android":{"kinora-remote":{"url":"${url.replace("0.7.1", "0.7.2")}","sha256":"$sha"}}}""",
        )) {
            val fallback = ReleaseUpdateChecker.parseManifestForRemote(json, "0.7.0")!!
            assertEquals("https://github.com/millsydotdev/KinoraTV/releases/tag/v0.7.1", fallback.downloadUrl)
            assertNull(fallback.sha256)
        }
    }

    @Test fun verifiesApkSha256AtomicallyAndRejectsTamperedOrOversizedStreams() {
        val payload = "SIGNED-KINORA-REMOTE-APK-BYTES".toByteArray(Charsets.UTF_8)
        val expectedSha = MessageDigest.getInstance("SHA-256")
            .digest(payload)
            .joinToString("") { "%02x".format(it) }
        val tempDir = Files.createTempDirectory("kinora-remote-upd-").toFile()
        try {
            val target = File(tempDir, "KinoraRemote_0.6.3.apk")
            val progressMarks = mutableListOf<Int>()
            val written = ReleaseUpdateChecker.verifyStreamAndWrite(
                input = ByteArrayInputStream(payload),
                expectedSha256 = expectedSha,
                targetFile = target,
                expectedTotalBytes = payload.size.toLong(),
                onProgress = { progressMarks.add(it) },
            )
            assertEquals(target, written)
            assertTrue(target.exists())
            assertEquals(payload.size.toLong(), target.length())
            assertTrue(progressMarks.contains(100))

            // Tampered payload fails closed with SecurityException and deletes temp file
            val tamperedTarget = File(tempDir, "KinoraRemote_tampered.apk")
            assertThrows(SecurityException::class.java) {
                ReleaseUpdateChecker.verifyStreamAndWrite(
                    input = ByteArrayInputStream("TAMPERED-APK".toByteArray(Charsets.UTF_8)),
                    expectedSha256 = expectedSha,
                    targetFile = tamperedTarget,
                )
            }
            assertFalse(tamperedTarget.exists())
            assertFalse(File(tempDir, "KinoraRemote_tampered.apk.tmp").exists())

            // Oversized stream aborts and removes temp file
            val oversizedTarget = File(tempDir, "KinoraRemote_big.apk")
            assertThrows(IllegalArgumentException::class.java) {
                ReleaseUpdateChecker.verifyStreamAndWrite(
                    input = ByteArrayInputStream(ByteArray(1024)),
                    expectedSha256 = expectedSha,
                    targetFile = oversizedTarget,
                    maxBytes = 128L,
                )
            }
            assertFalse(oversizedTarget.exists())
            assertFalse(File(tempDir, "KinoraRemote_big.apk.tmp").exists())
        } finally {
            tempDir.deleteRecursively()
        }
    }
}
