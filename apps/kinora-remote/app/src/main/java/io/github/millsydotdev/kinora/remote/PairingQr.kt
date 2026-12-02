package io.github.millsydotdev.kinora.remote

import java.net.URI
import java.net.URLDecoder

internal data class PairingQr(val server: String, val fingerprint: String, val pin: String) {
    companion object {
        fun parse(value: String): PairingQr {
            val uri = URI(value)
            require(uri.scheme == "kinora" && uri.host == "pair" && uri.rawPath.isNullOrEmpty())
            require(uri.userInfo == null && uri.port == -1 && uri.fragment == null)
            val parts = uri.rawQuery.orEmpty().split('&')
            require(parts.size == 3)
            val entries = parts.map { part ->
                val separator = part.indexOf('=')
                require(separator > 0)
                URLDecoder.decode(part.substring(0, separator), Charsets.UTF_8.name()) to
                    URLDecoder.decode(part.substring(separator + 1), Charsets.UTF_8.name())
            }
            require(entries.map { it.first }.toSet() == setOf("server", "fingerprint", "pin"))
            val values = entries.toMap()
            require(values.keys == setOf("server", "fingerprint", "pin"))
            val server = RemoteTransport.validateServerUrl(values.getValue("server")).toString().trimEnd('/')
            val fingerprint = RemoteTransport.normalizeFingerprint(values.getValue("fingerprint"))
            val pin = values.getValue("pin")
            require(pin.matches(Regex("^[0-9]{4,6}$")))
            return PairingQr(server, fingerprint, pin)
        }
    }
}
