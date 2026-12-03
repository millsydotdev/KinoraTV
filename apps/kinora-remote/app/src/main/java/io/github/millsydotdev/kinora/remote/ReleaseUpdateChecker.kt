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
        val major: Int,
        val minor: Int,
        val patch: Int,
        val prerelease: String?,
    )

    fun parseSemVer(raw: String): SemVer? {
        val clean = raw.trim().trimStart('v', 'V').substringBefore('+')
        val dashIdx = clean.indexOf('-')
        val numericPart = if (dashIdx >= 0) clean.substring(0, dashIdx) else clean
        val pre = if (dashIdx >= 0) clean.substring(dashIdx + 1).ifBlank { null } else null
        val nums = numericPart.split('.')
        if (nums.size < 2) return null
        val major = nums[0].toIntOrNull() ?: return null
        val minor = nums[1].toIntOrNull() ?: return null
        val patch = if (nums.size >= 3) (nums[2].toIntOrNull() ?: return null) else 0
        return SemVer(major, minor, patch, pre)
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
                val rn = rParts[i].toIntOrNull()
                val cn = cParts[i].toIntOrNull()
                return when {
                    rn != null && cn != null -> rn > cn
                    rn != null && cn == null -> false
                    rn == null && cn != null -> true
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

    fun parseManifestForRemote(manifestJson: String, currentVersion: String): RemoteUpdateInfo? {
        val version = extractJsonString(manifestJson, "version")?.trim() ?: return null
        if (!isNewer(version, currentVersion)) return null

        val cleanVersion = version.trimStart('v', 'V')
        val fallbackReleaseUrl = "${REPO_RELEASES_PREFIX}tag/v$cleanVersion"
        val parsedReleaseUrl = extractJsonString(manifestJson, "release_url")
            ?.takeIf(::isTrustedReleaseLink)
            ?: fallbackReleaseUrl

        val remoteBlock = extractNestedObject(manifestJson, "kinora-remote")
        val apkUrl = remoteBlock?.let { extractJsonString(it, "url") }
            ?.takeIf(::isTrustedReleaseLink)
        val sha256 = remoteBlock?.let { extractJsonString(it, "sha256") }
            ?.takeIf { it.matches(Regex("^[a-fA-F0-9]{64}$")) }

        return RemoteUpdateInfo(
            latestVersion = cleanVersion,
            downloadUrl = apkUrl ?: parsedReleaseUrl,
            releaseUrl = parsedReleaseUrl,
            sha256 = sha256,
        )
    }

    fun fetchLatestUpdate(currentVersion: String): RemoteUpdateInfo? {
        val json = fetchManifestJson(MANIFEST_URL)
        return parseManifestForRemote(json, currentVersion)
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

    private fun extractJsonString(json: String, key: String): String? {
        val pattern = Regex("\"${Regex.escape(key)}\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"")
        val match = pattern.find(json) ?: return null
        return unescapeJsonString(match.groupValues[1])
    }

    private fun extractNestedObject(json: String, key: String): String? {
        val keyPattern = Regex("\"${Regex.escape(key)}\"\\s*:\\s*\\{")
        val match = keyPattern.find(json) ?: return null
        val startIdx = match.range.last
        var depth = 0
        var inString = false
        var escaped = false
        for (i in startIdx until json.length) {
            val ch = json[i]
            if (inString) {
                if (escaped) {
                    escaped = false
                } else if (ch == '\\') {
                    escaped = true
                } else if (ch == '"') {
                    inString = false
                }
                continue
            }
            when (ch) {
                '"' -> inString = true
                '{' -> depth += 1
                '}' -> {
                    depth -= 1
                    if (depth == 0) {
                        return json.substring(startIdx, i + 1)
                    }
                }
            }
        }
        return null
    }

    private fun unescapeJsonString(raw: String): String {
        val sb = StringBuilder(raw.length)
        var i = 0
        while (i < raw.length) {
            val ch = raw[i]
            if (ch == '\\' && i + 1 < raw.length) {
                val next = raw[i + 1]
                when (next) {
                    '"' -> sb.append('"')
                    '\\' -> sb.append('\\')
                    '/' -> sb.append('/')
                    'n' -> sb.append('\n')
                    'r' -> sb.append('\r')
                    't' -> sb.append('\t')
                    else -> sb.append(next)
                }
                i += 2
            } else {
                sb.append(ch)
                i += 1
            }
        }
        return sb.toString()
    }
}
