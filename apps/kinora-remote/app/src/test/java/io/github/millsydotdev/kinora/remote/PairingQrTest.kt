package io.github.millsydotdev.kinora.remote

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class PairingQrTest {
    @Test fun acceptsPinnedPrivateLanPairingPayload() {
        val pin = "123456"
        val fingerprint = "AB".repeat(32)
        val result = PairingQr.parse("kinora://pair?server=https%3A%2F%2F192.168.1.4%3A5198&fingerprint=$fingerprint&pin=$pin")
        assertEquals("https://192.168.1.4:5198", result.server)
        assertEquals(fingerprint, result.fingerprint)
        assertEquals(pin, result.pin)
    }

    @Test fun rejectsMalformedOrUntrustedPairingPayloads() {
        assertThrows(IllegalArgumentException::class.java) {
            PairingQr.parse("kinora://pair?server=https%3A%2F%2F8.8.8.8%3A5198&fingerprint=${"AB".repeat(32)}&pin=123456")
        }
        assertThrows(IllegalArgumentException::class.java) {
            PairingQr.parse("kinora://pair?server=https%3A%2F%2F192.168.1.4%3A5198&fingerprint=${"AB".repeat(32)}&pin=123")
        }
    }
}
