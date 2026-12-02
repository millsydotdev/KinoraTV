package io.github.millsydotdev.kinora.remote

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class RemoteTransportTest {
    @Test fun acceptsPrivateHttpsServerOnly() {
        assertEquals("192.168.1.4", RemoteTransport.validateServerUrl("https://192.168.1.4:5198").host)
        assertThrows(IllegalArgumentException::class.java) { RemoteTransport.validateServerUrl("http://192.168.1.4:5198") }
        assertThrows(IllegalArgumentException::class.java) { RemoteTransport.validateServerUrl("https://8.8.8.8:5198") }
        assertThrows(IllegalArgumentException::class.java) { RemoteTransport.validateServerUrl("https://tv.local:5198") }
        assertThrows(IllegalArgumentException::class.java) { RemoteTransport.validateServerUrl("https://user@192.168.1.4:5198") }
    }

    @Test fun normalizesAndValidatesCertificateFingerprint() {
        assertEquals("AB".repeat(32), RemoteTransport.normalizeFingerprint("ab:".repeat(31) + "ab"))
        assertThrows(IllegalArgumentException::class.java) { RemoteTransport.normalizeFingerprint("00:11") }
    }

    @Test fun rejectsCertificateFingerprintMismatch() {
        val sha256OfHello = "2CF24DBA5FB0A30E26E83B2AC5B9E29E1B161E5C1FA7425E73043362938B9824"
        assertTrue(RemoteTransport.fingerprintMatches("hello".toByteArray(), sha256OfHello))
        assertFalse(RemoteTransport.fingerprintMatches("hello".toByteArray(), "00".repeat(32)))
    }
}
