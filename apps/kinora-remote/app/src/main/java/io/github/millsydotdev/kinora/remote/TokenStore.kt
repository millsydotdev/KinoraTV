package io.github.millsydotdev.kinora.remote

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class TokenStore(context: Context) {
    private val prefs = context.getSharedPreferences("paired_server", Context.MODE_PRIVATE)

    fun save(pairing: SavedPairing) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val encrypted = cipher.doFinal(pairing.token.toByteArray(Charsets.UTF_8))
        check(prefs.edit()
            .putString("server", pairing.server)
            .putString("fingerprint", pairing.fingerprint)
            .putString("token", Base64.encodeToString(cipher.iv + encrypted, Base64.NO_WRAP))
            .putString("capabilities", pairing.capabilities.sorted().joinToString(","))
            .commit())
    }

    fun load(): SavedPairing? = runCatching {
        val server = prefs.getString("server", null) ?: return null
        val fingerprint = prefs.getString("fingerprint", null) ?: return null
        val blob = Base64.decode(prefs.getString("token", null) ?: return null, Base64.NO_WRAP)
        require(blob.size > 12)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, blob.copyOfRange(0, 12)))
        val token = String(cipher.doFinal(blob.copyOfRange(12, blob.size)), Charsets.UTF_8)
        val capabilities = RemoteCommandPolicy.parseStoredCapabilities(prefs.getString("capabilities", null))
        SavedPairing(server, fingerprint, token, capabilities)
    }.getOrNull()

    fun clear() {
        check(prefs.edit().clear().commit()) { "Could not clear the saved pairing." }
        runCatching {
            (KeyStore.getInstance("AndroidKeyStore").apply { load(null) }).deleteEntry(KEY_ALIAS)
        }
    }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        ).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .build())
        return generator.generateKey()
    }

    private companion object { const val KEY_ALIAS = "kinora_remote_token_v1" }
}
