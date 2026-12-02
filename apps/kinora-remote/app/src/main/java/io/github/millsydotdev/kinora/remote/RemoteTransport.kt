package io.github.millsydotdev.kinora.remote

import java.net.Inet4Address
import java.net.InetAddress
import java.net.Proxy
import java.net.URL
import java.security.MessageDigest
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager
import org.json.JSONObject

internal object RemoteTransport {
    fun validateServerUrl(raw: String): URL {
        val url = URL(raw.trim())
        require(url.protocol == "https" && url.userInfo == null && url.query == null && url.ref == null)
        require(url.path.isEmpty() || url.path == "/")
        require(url.host.matches(Regex("^(?:[0-9]{1,3}\\.){3}[0-9]{1,3}$")))
        require(url.host.split('.').all { it.toInt() in 0..255 })
        val address = InetAddress.getByName(url.host)
        require(address is Inet4Address && isPrivateLan(address.address))
        require(url.port in 1..65535)
        return url
    }

    fun normalizeFingerprint(value: String): String {
        val normalized = value.replace(":", "").filterNot(Char::isWhitespace).uppercase()
        require(normalized.length == 64 && normalized.all { it in '0'..'9' || it in 'A'..'F' })
        return normalized
    }

    internal fun fingerprintMatches(certificateDer: ByteArray, expectedFingerprint: String): Boolean {
        val expected = normalizeFingerprint(expectedFingerprint)
        val actual = MessageDigest.getInstance("SHA-256").digest(certificateDer)
            .joinToString("") { "%02X".format(it) }
        return MessageDigest.isEqual(actual.toByteArray(Charsets.US_ASCII), expected.toByteArray(Charsets.US_ASCII))
    }

    fun request(server: String, fingerprint: String, path: String, method: String, token: String? = null, body: JSONObject? = null): String {
        require(path.startsWith('/') && !path.contains("..") && !path.contains("://"))
        require(path.startsWith("/api/") || path == "/pair")
        require(method == "GET" || method == "POST" || method == "DELETE")
        val url = validateServerUrl(server)
        val expected = normalizeFingerprint(fingerprint)
        val manager = object : X509TrustManager {
            override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
            override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) = Unit
            override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
                val cert = chain.firstOrNull() ?: throw java.security.cert.CertificateException("Missing server certificate")
                cert.checkValidity()
                if (!fingerprintMatches(cert.encoded, expected)) throw java.security.cert.CertificateException("Certificate fingerprint mismatch")
            }
        }
        val context = SSLContext.getInstance("TLS").apply { init(null, arrayOf<TrustManager>(manager), null) }
        val connection = (URL(url, path).openConnection(Proxy.NO_PROXY) as HttpsURLConnection).apply {
            sslSocketFactory = context.socketFactory
            connectTimeout = 5000
            readTimeout = 8000
            instanceFollowRedirects = false
            requestMethod = method
            token?.let { setRequestProperty("Authorization", "Bearer $it") }
            body?.let {
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
        }
        try {
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20)
            body?.let { connection.outputStream.use { output -> output.write(it.toString().toByteArray(Charsets.UTF_8)) } }
            val status = connection.responseCode
            val stream = if (status < 400) connection.inputStream else connection.errorStream
            val text = stream?.use { input ->
                val output = java.io.ByteArrayOutputStream()
                val buffer = ByteArray(8192)
                var total = 0
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    require(System.nanoTime() <= deadline) { "Kinora Server request exceeded the time limit." }
                    total += count
                    require(total <= MAX_RESPONSE_BYTES) { "Kinora Server response exceeded the size limit." }
                    output.write(buffer, 0, count)
                }
                output.toString(Charsets.UTF_8.name())
            } ?: ""
            require(status in 200..299) { "Kinora Server rejected the request (HTTP $status)." }
            return text
        } finally {
            connection.disconnect()
        }
    }

    private fun isPrivateLan(ip: ByteArray): Boolean {
        val a = ip[0].toInt() and 0xff
        val b = ip[1].toInt() and 0xff
        return a == 10 || (a == 172 && b in 16..31) || (a == 192 && b == 168)
    }

    private const val MAX_RESPONSE_BYTES = 1024 * 1024
}
