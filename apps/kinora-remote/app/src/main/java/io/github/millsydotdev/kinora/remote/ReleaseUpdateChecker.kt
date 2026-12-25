package io.github.millsydotdev.kinora.remote

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.net.Proxy
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import javax.net.ssl.HttpsURLConnection

internal data class RemoteUpdateInfo(
    val latestVersion: String,
    val downloadUrl: String,
    val releaseUrl: String,
    val sha256: String?,
)

internal object ReleaseUpdateChecker {
    const val MANIFEST_URL =
        "https://github.com/millsydotdev/KinoraTV/releases/latest/download/latest.json"

    private const val REPO_RELEASES_PREFIX =
        "https://github.com/millsydotdev/KinoraTV/releases/"
    private const val MAX_RESPONSE_BYTES = 256 * 1024
    private const val MAX_APK_BYTES = 150L * 1024L * 1024L
    private const val MAX_REDIRECTS = 4

    private val ALLOWED_FETCH_HOSTS = setOf(
        "github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
    )

    data class SemVer(
        val major: Long,
        val minor: Long,
        val patch: Long,
        val prerelease: String?,
    )

    private fun numericIdentifier(value: String): Boolean = value.isNotEmpty() && value.all { it in '0'..'9' }

    fun parseSemVer(raw: String): SemVer? {
        val trimmed = raw.trim()
        val clean = if (trimmed.startsWith('v') || trimmed.startsWith('V')) trimmed.substring(1) else trimmed
        val withoutBuild = clean.substringBefore('+')
        val build = if ('+' in clean) clean.substringAfter('+') else null
        val numericPart = withoutBuild.substringBefore('-')
        val pre = if ('-' in withoutBuild) withoutBuild.substringAfter('-') else null
        fun validIdentifiers(value: String, prerelease: Boolean): Boolean = value.split('.').all { id ->
            id.isNotEmpty() && id.all { it in '0'..'9' || it in 'a'..'z' || it in 'A'..'Z' || it == '-' } &&
                !(prerelease && id.length > 1 && id.startsWith('0') && numericIdentifier(id))
        }
        fun numeric(value: String): Long? {
            if (!numericIdentifier(value) || (value.length > 1 && value.startsWith('0'))) return null
            // Match the native updater's unsigned 32-bit version component range.
            return value.toLongOrNull()?.takeIf { it <= 4294967295L }
        }
        if (build != null && !validIdentifiers(build, false)) return null
        if (pre != null && !validIdentifiers(pre, true)) return null
        val nums = numericPart.split('.')
        if (nums.size != 3) return null
        return SemVer(numeric(nums[0]) ?: return null, numeric(nums[1]) ?: return null, numeric(nums[2]) ?: return null, pre)
    }

    fun isNewer(remote: String, current: String): Boolean {
        val r = parseSemVer(remote) ?: return false
        val c = parseSemVer(current) ?: return false
        // Stable installs never upgrade to prereleases automatically.
        if (r.prerelease != null && c.prerelease == null) return false

        if (r.major != c.major) return r.major > c.major
        if (r.minor != c.minor) return r.minor > c.minor
        if (r.patch != c.patch) return r.patch > c.patch

        val rPre = r.prerelease
        val cPre = c.prerelease
        if (rPre == null && cPre != null) return true
        if (rPre != null && cPre == null) return false
        if (rPre == null && cPre == null) return false

        val rParts = rPre!!.split('.')
        val cParts = cPre!!.split('.')
        val minLen = minOf(rParts.size, cParts.size)
        for (i in 0 until minLen) {
            if (rParts[i] != cParts[i]) {
                val rn = numericIdentifier(rParts[i])
                val cn = numericIdentifier(cParts[i])
                return when {
                    rn && cn -> if (rParts[i].length != cParts[i].length) rParts[i].length > cParts[i].length else rParts[i] > cParts[i]
                    rn -> false
                    cn -> true
                    else -> rParts[i] > cParts[i]
                }
            }
        }
        return rParts.size > cParts.size
    }

    fun isTrustedFetchUrl(raw: String): Boolean {
        val url = runCatching { URL(raw.trim()) }.getOrNull() ?: return false
        if (url.protocol != "https") return false
        if (url.userInfo != null) return false
        val host = url.host.lowercase()
        if (host !in ALLOWED_FETCH_HOSTS) return false
        if (host == "github.com" && !url.path.startsWith("/millsydotdev/KinoraTV/releases/")) {
            return false
        }
        return true
    }

    fun isTrustedReleaseLink(raw: String): Boolean {
        val trimmed = raw.trim()
        if (!trimmed.startsWith(REPO_RELEASES_PREFIX) || trimmed.contains("..")) return false
        val url = runCatching { URL(trimmed) }.getOrNull() ?: return false
        return url.protocol == "https" &&
            url.host.equals("github.com", ignoreCase = true) &&
            url.userInfo == null
    }

    private fun decodeManifest(json: String): Map<String, Any?> =
        StrictManifestJson(json).parse()

    fun parseManifestForRemote(manifestJson: String, currentVersion: String): RemoteUpdateInfo? {
        val manifest = runCatching { decodeManifest(manifestJson) }.getOrNull() ?: return null
        return parseOwnedManifest(manifest, currentVersion)
    }

    private fun parseOwnedManifest(manifest: Map<String, Any?>, currentVersion: String): RemoteUpdateInfo? {
        val version = manifest["version"] as? String ?: return null
        if (!isNewer(version, currentVersion)) return null
        val cleanVersion = version.trim().removePrefix("v").removePrefix("V")
        val fallbackReleaseUrl = "${REPO_RELEASES_PREFIX}tag/v$cleanVersion"
        val parsedReleaseUrl = (manifest["release_url"] as? String)
            ?.takeIf { it == fallbackReleaseUrl } ?: fallbackReleaseUrl

        // Only this exact nested Android entry owns a Remote APK. A TV or nested unrelated asset never qualifies.
        val remote = (manifest["android"] as? Map<*, *>)?.get("kinora-remote") as? Map<*, *>
        val ownedApkUrl = "${REPO_RELEASES_PREFIX}download/v$cleanVersion/KinoraRemote_${cleanVersion}_android.apk"
        val sha256 = (remote?.get("sha256") as? String)
            ?.takeIf { it.matches(Regex("^[a-fA-F0-9]{64}$")) }
        val apkUrl = (remote?.get("url") as? String)?.takeIf { it == ownedApkUrl && sha256 != null }
        return RemoteUpdateInfo(cleanVersion, apkUrl ?: parsedReleaseUrl, parsedReleaseUrl, sha256.takeIf { apkUrl != null })
    }

    fun fetchLatestUpdate(currentVersion: String): RemoteUpdateInfo? {
        val manifest = decodeManifest(fetchManifestJson(MANIFEST_URL))
        val latest = manifest["version"] as? String
        if (parseSemVer(currentVersion) == null || latest == null || parseSemVer(latest) == null) {
            throw IllegalStateException("Could not verify the installed or release version.")
        }
        return parseOwnedManifest(manifest, currentVersion)
    }

    /**
     * Downloads a signed Kinora Remote APK from official GitHub Releases over HTTPS (no proxy,
     * strict redirect host allowlist), verifies its exact SHA-256 digest in constant time, and
     * writes it atomically into `<cacheDir>/updates/`.
     */
    fun downloadAndVerifyApk(
        update: RemoteUpdateInfo,
        cacheDir: File,
        onProgress: (Int) -> Unit = {},
    ): File {
        val expectedSha = update.sha256?.trim()?.lowercase()
            ?.takeIf { it.matches(Regex("^[a-f0-9]{64}$")) }
            ?: throw SecurityException("Release manifest is missing a valid SHA-256 digest for the APK.")
        require(isTrustedReleaseLink(update.downloadUrl) && update.downloadUrl.endsWith(".apk", ignoreCase = true)) {
            "Refused to download non-official APK address."
        }

        val updatesDir = File(cacheDir, "updates").apply { mkdirs() }
        // Remove stale APK installers before staging the new release.
        updatesDir.listFiles()?.forEach { old ->
            if (old.isFile && (old.name.endsWith(".apk") || old.name.endsWith(".apk.tmp"))) {
                old.delete()
            }
        }
        val safeVersion = update.latestVersion.replace(Regex("[^A-Za-z0-9._-]"), "_")
        val finalFile = File(updatesDir, "KinoraRemote_${safeVersion}.apk")

        var currentUrl = update.downloadUrl
        val deadline = System.nanoTime() + TimeUnit.MINUTES.toNanos(3)

        for (hop in 0..MAX_REDIRECTS) {
            require(isTrustedFetchUrl(currentUrl)) { "Untrusted APK download host." }
            val connection = (URL(currentUrl).openConnection(Proxy.NO_PROXY) as HttpsURLConnection).apply {
                connectTimeout = 8000
                readTimeout = 20000
                instanceFollowRedirects = false
                requestMethod = "GET"
                setRequestProperty("Accept", "application/vnd.android.package-archive, application/octet-stream")
                setRequestProperty("User-Agent", "KinoraRemote")
            }
            try {
                val status = connection.responseCode
                if (status in listOf(301, 302, 303, 307, 308)) {
                    val location = connection.getHeaderField("Location")
                        ?: throw IllegalStateException("Redirect missing Location header.")
                    val resolved = URL(URL(currentUrl), location).toString()
                    require(isTrustedFetchUrl(resolved)) { "Blocked APK redirect to untrusted host." }
                    currentUrl = resolved
                    continue
                }
                require(status in 200..299) { "APK download failed (HTTP $status)." }
                val totalLength = connection.contentLengthLong.takeIf { it > 0L }
                if (totalLength != null && totalLength > MAX_APK_BYTES) {
                    throw IllegalArgumentException("APK exceeds the maximum allowed size limit.")
                }
                return connection.inputStream.use { input ->
                    verifyStreamAndWrite(
                        input = input,
                        expectedSha256 = expectedSha,
                        targetFile = finalFile,
                        expectedTotalBytes = totalLength,
                        maxBytes = MAX_APK_BYTES,
                        deadlineNanos = deadline,
                        onProgress = onProgress,
                    )
                }
            } finally {
                connection.disconnect()
            }
        }
        throw IllegalStateException("Too many redirects while downloading update APK.")
    }

    internal fun verifyStreamAndWrite(
        input: InputStream,
        expectedSha256: String,
        targetFile: File,
        expectedTotalBytes: Long? = null,
        maxBytes: Long = MAX_APK_BYTES,
        deadlineNanos: Long = System.nanoTime() + TimeUnit.MINUTES.toNanos(3),
        onProgress: (Int) -> Unit = {},
    ): File {
        val normalizedExpected = expectedSha256.trim().lowercase()
        require(normalizedExpected.matches(Regex("^[a-f0-9]{64}$"))) {
            "Expected SHA-256 digest is invalid."
        }
        targetFile.parentFile?.mkdirs()
        val tempFile = File(targetFile.parentFile, "${targetFile.name}.tmp")
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(16 * 1024)
        var written = 0L
        var lastPercent = -1

        try {
            FileOutputStream(tempFile).use { out ->
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (System.nanoTime() > deadlineNanos) {
                        throw IllegalStateException("APK download exceeded the time limit.")
                    }
                    written += count
                    if (written > maxBytes) {
                        throw IllegalArgumentException("APK download exceeded the size limit.")
                    }
                    digest.update(buffer, 0, count)
                    out.write(buffer, 0, count)
                    if (expectedTotalBytes != null && expectedTotalBytes > 0L) {
                        val pct = ((written * 100L) / expectedTotalBytes).toInt().coerceIn(0, 100)
                        if (pct != lastPercent) {
                            lastPercent = pct
                            onProgress(pct)
                        }
                    }
                }
                out.flush()
            }

            if (written == 0L) {
                throw IllegalStateException("Downloaded APK file is empty.")
            }
            val actualHex = digest.digest().joinToString("") { "%02x".format(it) }
            if (!MessageDigest.isEqual(
                    actualHex.toByteArray(Charsets.US_ASCII),
                    normalizedExpected.toByteArray(Charsets.US_ASCII),
                )
            ) {
                throw SecurityException("Downloaded APK SHA-256 verification failed.")
            }

            if (targetFile.exists()) {
                targetFile.delete()
            }
            if (!tempFile.renameTo(targetFile)) {
                tempFile.copyTo(targetFile, overwrite = true)
                tempFile.delete()
            }
            onProgress(100)
            return targetFile
        } catch (err: Throwable) {
            tempFile.delete()
            throw err
        }
    }

    private fun fetchManifestJson(initialUrl: String): String {
        var currentUrl = initialUrl
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(12)

        for (hop in 0..MAX_REDIRECTS) {
            require(isTrustedFetchUrl(currentUrl)) { "Untrusted update manifest address." }
            val connection = (URL(currentUrl).openConnection(Proxy.NO_PROXY) as HttpsURLConnection).apply {
                connectTimeout = 5000
                readTimeout = 8000
                instanceFollowRedirects = false
                requestMethod = "GET"
                setRequestProperty("Accept", "application/json")
                setRequestProperty("User-Agent", "KinoraRemote")
            }
            try {
                val status = connection.responseCode
                if (status in listOf(301, 302, 303, 307, 308)) {
                    val location = connection.getHeaderField("Location")
                        ?: throw IllegalStateException("Redirect missing Location header.")
                    val resolved = URL(URL(currentUrl), location).toString()
                    require(isTrustedFetchUrl(resolved)) { "Blocked redirect to untrusted host." }
                    currentUrl = resolved
                    continue
                }
                require(status in 200..299) { "Update server returned HTTP $status." }
                return connection.inputStream.use { input ->
                    val output = ByteArrayOutputStream()
                    val buffer = ByteArray(8192)
                    var total = 0
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        require(System.nanoTime() <= deadline) { "Update check timed out." }
                        total += count
                        require(total <= MAX_RESPONSE_BYTES) { "Update manifest exceeded size limit." }
                        output.write(buffer, 0, count)
                    }
                    output.toString(Charsets.UTF_8.name())
                }
            } finally {
                connection.disconnect()
            }
        }
        throw IllegalStateException("Too many redirects while checking for updates.")
    }

    /**
     * Strict bounded JSON reader. Android's JSONObject silently accepts duplicate keys
     * and lenient syntax; a release manifest must not have either. Every object key is
     * decoded before duplicate detection, including escaped equivalents.
     */
    private class StrictManifestJson(private val input: String) {
        private var index = 0
        private fun fail(): Nothing = throw IllegalArgumentException("Invalid update manifest JSON.")
        private fun spaces() { while (index < input.length && input[index] in " \t\r\n") index++ }
        private fun take(c: Char): Boolean { spaces(); if (index < input.length && input[index] == c) { index++; return true }; return false }
        private fun expect(c: Char) { if (!take(c)) fail() }
        fun parse(): Map<String, Any?> {
            if (input.length > MAX_RESPONSE_BYTES) fail()
            val result = obj(0)
            spaces()
            if (index != input.length) fail()
            return result
        }
        private fun obj(depth: Int): Map<String, Any?> {
            if (depth > 32) fail()
            expect('{')
            val result = linkedMapOf<String, Any?>()
            if (take('}')) return result
            do {
                val key = string()
                if (result.containsKey(key)) fail()
                expect(':')
                result[key] = value(depth + 1)
                if (take('}')) return result
                expect(',')
            } while (true)
        }
        private fun array(depth: Int): List<Any?> {
            if (depth > 32) fail()
            expect('[')
            val result = mutableListOf<Any?>()
            if (take(']')) return result
            do {
                result.add(value(depth + 1))
                if (take(']')) return result
                expect(',')
            } while (true)
        }
        private fun literal(word: String, result: Any?): Any? {
            if (!input.startsWith(word, index)) fail()
            index += word.length
            return result
        }
        private fun value(depth: Int): Any? {
            spaces()
            return when (input.getOrNull(index) ?: fail()) {
                '{' -> obj(depth)
                '[' -> array(depth)
                '"' -> string()
                't' -> literal("true", true)
                'f' -> literal("false", false)
                'n' -> literal("null", null)
                '-', in '0'..'9' -> number()
                else -> fail()
            }
        }
        private fun number(): Number {
            val start = index
            while (index < input.length && input[index] in "-+0123456789.eE") index++
            val raw = input.substring(start, index)
            if (!raw.matches(Regex("-?(0|[1-9][0-9]*)(\\.[0-9]+)?([eE][+-]?[0-9]+)?"))) fail()
            // Numeric metadata does not grant asset authority, but syntactically valid JSON numbers are accepted.
            return raw.toBigDecimalOrNull() ?: fail()
        }
        private fun string(): String {
            expect('"')
            val result = StringBuilder()
            while (index < input.length) {
                val c = input[index++]
                if (c == '"') return result.toString()
                if (c < ' ') fail()
                if (c != '\\') { result.append(c); continue }
                val escape = input.getOrNull(index++) ?: fail()
                result.append(when (escape) {
                    '"', '\\', '/' -> escape
                    'b' -> '\b'; 'f' -> '\u000c'; 'n' -> '\n'; 'r' -> '\r'; 't' -> '\t'
                    'u' -> {
                        if (index + 4 > input.length) fail()
                        val hex = input.substring(index, index + 4)
                        if (!hex.matches(Regex("[0-9a-fA-F]{4}"))) fail()
                        index += 4
                        hex.toInt(16).toChar()
                    }
                    else -> fail()
                })
            }
            fail()
        }
    }
}
