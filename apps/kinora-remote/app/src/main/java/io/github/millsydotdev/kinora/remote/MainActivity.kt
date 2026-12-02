package io.github.millsydotdev.kinora.remote

import android.os.Bundle
import android.view.Gravity
import android.text.Editable
import android.text.TextWatcher
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import java.util.concurrent.Executors
import org.json.JSONObject

class MainActivity : AppCompatActivity() {
    private val worker = Executors.newSingleThreadExecutor()
    private lateinit var root: LinearLayout
    private lateinit var status: TextView
    private lateinit var tokenStore: TokenStore

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        tokenStore = TokenStore(this)
        val savedPairing = tokenStore.load()
        if (savedPairing == null) showPairing() else showControls(savedPairing)
    }

    private fun showPairing() {
        root = column()
        root.addView(label("Kinora Remote"))
        root.addView(label("Enter the TV address and compare its SHA-256 fingerprint on the TV before pairing."))
        val server = input("https://192.168.1.10:5198", "")
        val fingerprint = input("TV certificate SHA-256 fingerprint", "")
        val pin = input("Pairing PIN", "")
        val verifiedFingerprint = CheckBox(this).apply { text = "I compared this fingerprint with the one shown on the TV" }
        status = label("Not paired")
        var confirmedIdentity: Pair<String, String>? = null
        val pairButton = button("Pair securely") {
            val url = server.text.toString().trim()
            val certPin = fingerprint.text.toString()
            val pairingPin = pin.text.toString().trim()
            val selectedIdentity = runCatching {
                Pair(url, RemoteTransport.normalizeFingerprint(certPin))
            }.getOrNull()
            if (selectedIdentity == null || confirmedIdentity != selectedIdentity) {
                status.text = "Confirm the current server address and fingerprint before pairing."
                return@button
            }
            setBusy(true, "Checking the pinned TLS certificate and pairing…")
            worker.execute {
                val result = runCatching {
                    val response = RemoteTransport.request(
                        url, certPin, "/pair", "POST", body = JSONObject()
                            .put("pin", pairingPin).put("deviceName", "Kinora Remote").put("deviceType", "androidremote")
                    )
                    val token = JSONObject(response).optString("token")
                    require(token.isNotBlank()) { JSONObject(response).optString("error", "Pairing was rejected.") }
                    val normalized = RemoteTransport.normalizeFingerprint(certPin)
                    tokenStore.save(RemoteTransport.validateServerUrl(url).toString().trimEnd('/'), normalized, token)
                    Triple(RemoteTransport.validateServerUrl(url).toString().trimEnd('/'), normalized, token)
                }
                runOnUiThread {
                    if (result.isSuccess) showControls(result.getOrThrow())
                    else setBusy(false, result.exceptionOrNull()?.message ?: "Pairing failed.")
                }
            }
        }.apply { isEnabled = false }
        verifiedFingerprint.setOnCheckedChangeListener { _, checked ->
            confirmedIdentity = if (checked) runCatching {
                Pair(server.text.toString().trim(), RemoteTransport.normalizeFingerprint(fingerprint.text.toString()))
            }.getOrNull() else null
            pairButton.isEnabled = checked && confirmedIdentity != null
        }
        val invalidateConfirmation = object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                if (verifiedFingerprint.isChecked) verifiedFingerprint.isChecked = false
            }
            override fun afterTextChanged(s: Editable?) = Unit
        }
        server.addTextChangedListener(invalidateConfirmation)
        fingerprint.addTextChangedListener(invalidateConfirmation)
        root.addView(server); root.addView(fingerprint); root.addView(pin); root.addView(verifiedFingerprint); root.addView(status)
        root.addView(pairButton)
        root.addView(button("Unpair and forget this TV") {
            tokenStore.clear()
            showPairing()
        })
        setContentView(ScrollView(this).apply { addView(root) })
    }

    private fun showControls(pairing: Triple<String, String, String>) {
        root = column()
        root.addView(label("Kinora Remote"))
        root.addView(label("Paired to ${pairing.first}. Certificate pin is checked on every request."))
        root.addView(button("▲") { send(pairing, "dpad_up") }.apply { contentDescription = "Navigate up" })
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER }
        row.addView(button("◀") { send(pairing, "dpad_left") }.apply { contentDescription = "Navigate left" })
        row.addView(button("OK") { send(pairing, "dpad_select") })
        row.addView(button("▶") { send(pairing, "dpad_right") }.apply { contentDescription = "Navigate right" })
        root.addView(row)
        root.addView(button("▼") { send(pairing, "dpad_down") }.apply { contentDescription = "Navigate down" })
        root.addView(button("Play / Pause") { send(pairing, "play_pause") })
        root.addView(button("Back") { send(pairing, "back") })
        status = label("Ready")
        root.addView(status)
        root.addView(button("Unpair") { tokenStore.clear(); showPairing() })
        setContentView(ScrollView(this).apply { addView(root) })
    }

    private fun send(pairing: Triple<String, String, String>, command: String) {
        setBusy(true, "Sending command…")
        worker.execute {
            val result = runCatching {
                RemoteTransport.request(
                    pairing.first, pairing.second, "/api/command", "POST", pairing.third,
                    JSONObject().put("command", command).put("payload", JSONObject())
                )
            }
            runOnUiThread { setBusy(false, if (result.isSuccess) "Ready" else "Request failed. Check the TV and pin.") }
        }
    }

    private fun setBusy(busy: Boolean, text: String) {
        runOnUiThread { status.text = text }
    }

    private fun column() = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_HORIZONTAL
        setPadding(28, 40, 28, 24)
    }

    private fun label(text: String) = TextView(this).apply { this.text = text; textSize = 16f; setPadding(8, 12, 8, 12) }
    private fun input(hintText: String, value: String) = EditText(this).apply { hint = hintText; setText(value); setSingleLine(true) }
    private fun button(text: String, action: () -> Unit) = Button(this).apply { this.text = text; setOnClickListener { action() } }

    override fun onDestroy() {
        worker.shutdownNow()
        super.onDestroy()
    }
}
