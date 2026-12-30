package io.github.millsydotdev.kinora.remote

import io.github.millsydotdev.kinora.update.DirectAndroidUpdater
import android.os.Bundle
import android.os.Build
import android.content.pm.PackageManager
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.text.Editable
import android.text.TextWatcher
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.ActivityResultLauncher
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import java.util.concurrent.Executors
import org.json.JSONObject

class MainActivity : AppCompatActivity() {
    private val worker = Executors.newSingleThreadExecutor()
    private val updater by lazy { DirectAndroidUpdater(this, BuildConfig.KINORA_DIRECT_UPDATES, "KinoraRemote", 100L) }
    private val requestGate = RemoteRequestGate()
    private lateinit var root: LinearLayout
    private lateinit var status: TextView
    private lateinit var tokenStore: TokenStore
    private var pairingButton: Button? = null
    private var pairingConfirmed = false
    private var requestInFlight = false
    private var browsePanel: LinearLayout? = null
    private var activeCapabilities: Set<String> = emptySet()
    private lateinit var qrScanner: ActivityResultLauncher<ScanOptions>
    private var pairingInputs: List<EditText>? = null
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        qrScanner = registerForActivityResult(ScanContract()) { result ->
            if (result.contents == null) return@registerForActivityResult
            val pairing = runCatching { PairingQr.parse(result.contents) }.getOrNull()
            if (pairing == null) {
                if (::status.isInitialized) status.text = "That QR code is not a valid Kinora pairing code."
                showToast("Invalid Kinora pairing QR code.")
            } else if (::root.isInitialized) {
                pairingInputs?.let { (server, fingerprint, pin) ->
                    server.setText(pairing.server)
                    fingerprint.setText(pairing.fingerprint)
                    pin.setText(pairing.pin)
                    status.text = "Compare the fingerprint shown on the TV, then confirm it to pair."
                    showToast("Pairing code loaded. Confirm the TV fingerprint to pair.")
                }
            }
        }
        tokenStore = TokenStore(this)
        val savedPairing = tokenStore.load()
        if (savedPairing == null) showPairing() else showControls(savedPairing)
        checkForAppUpdates(manual = false)
    }

    private fun currentVersionName(): String {
        return runCatching {
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                packageManager.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                packageManager.getPackageInfo(packageName, 0)
            }
            info.versionName?.takeIf { it.isNotBlank() } ?: "0.1.0"
        }.getOrDefault("0.1.0")
    }

    private fun showToast(message: String, longDuration: Boolean = false) {
        Toast.makeText(
            this,
            message,
            if (longDuration) Toast.LENGTH_LONG else Toast.LENGTH_SHORT,
        ).show()
    }

    private fun checkForAppUpdates(manual: Boolean) = updater.check(manual)

    private fun showPairing() {
        pairingButton = null
        pairingConfirmed = false
        activeCapabilities = emptySet()
        root = column()

        root.addView(label("Kinora Remote v${currentVersionName()}"))
        root.addView(label("Enter the TV address and compare its SHA-256 fingerprint on the TV before pairing."))
        val server = input("https://192.168.1.10:5198", "")
        val fingerprint = input("TV certificate SHA-256 fingerprint", "")
        val pin = input("Pairing PIN", "")
        pairingInputs = listOf(server, fingerprint, pin)
        val verifiedFingerprint = CheckBox(this).apply { text = "I compared this fingerprint with the one shown on the TV" }
        status = label("Not paired")
        var confirmedIdentity: Pair<String, String>? = null
        root.addView(button("Scan TV QR code") {
            qrScanner.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setPrompt("Scan the Kinora pairing code"))
        })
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
            if (!requestGate.tryStart()) {
                status.text = "A request is already in progress."
                return@button
            }
            setBusy(true, "Checking the pinned TLS certificate and pairing…")
            worker.execute {
                val result = runCatching {
                    val response = RemoteTransport.request(
                        url, certPin, "/pair", "POST", body = JSONObject()
                            .put("pin", pairingPin).put("deviceName", "Kinora Remote").put("deviceType", "androidremote")
                    )
                    val normalized = RemoteTransport.normalizeFingerprint(certPin)
                    val pairing = RemoteApi.parsePairingResponse(
                        response,
                        RemoteTransport.validateServerUrl(url).toString().trimEnd('/'),
                        normalized,
                    )
                    tokenStore.save(pairing)
                    pairing
                }
                runOnUiThread {
                    if (!requestGate.mayDeliverCompletion()) return@runOnUiThread
                    requestGate.finish()
                    if (result.isSuccess) {
                        showToast("Paired securely with Kinora TV.")
                        showControls(result.getOrThrow())
                    } else {
                        val err = result.exceptionOrNull()?.message ?: "Pairing failed."
                        setBusy(false, err)
                        showToast(err, longDuration = true)
                    }
                }
            }
        }.apply { isEnabled = false }
        pairingButton = pairButton
        verifiedFingerprint.setOnCheckedChangeListener { _, checked ->
            confirmedIdentity = if (checked) runCatching {
                Pair(server.text.toString().trim(), RemoteTransport.normalizeFingerprint(fingerprint.text.toString()))
            }.getOrNull() else null
            pairingConfirmed = checked && confirmedIdentity != null
            pairButton.isEnabled = pairingConfirmed && !requestInFlight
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
        if (!updater.isStoreManaged()) root.addView(button("Check for updates") {
            checkForAppUpdates(manual = true)
        }) else root.addView(label("Updates managed by your app store"))
        root.addView(button("Unpair and forget this TV") {
            confirmLocalForget()
        })
        setContentView(ScrollView(this).apply { addView(root) })
    }

    private fun showControls(pairing: SavedPairing) {
        pairingInputs = null
        pairingButton = null
        requestInFlight = false
        browsePanel = null
        activeCapabilities = pairing.capabilities
        root = column()

        root.addView(label("Kinora Remote v${currentVersionName()}"))
        root.addView(label("Paired to ${pairing.server}. Certificate pin is checked on every request."))
        if (pairing.capabilities.isEmpty()) {
            root.addView(label("This saved pairing has no current capability receipt. Re-pair to restore controls safely."))
        }
        root.addView(button("▲") { send(pairing, "dpad_up") }.apply {
            tag = "capability:dpad_up"; isEnabled = RemoteCommandPolicy.canRun(pairing.capabilities, "dpad_up"); contentDescription = "Navigate up"
        })
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER }
        row.addView(button("◀") { send(pairing, "dpad_left") }.apply {
            tag = "capability:dpad_left"; isEnabled = RemoteCommandPolicy.canRun(pairing.capabilities, "dpad_left"); contentDescription = "Navigate left"
        })
        row.addView(button("OK") { send(pairing, "dpad_select") }.apply {
            tag = "capability:dpad_select"; isEnabled = RemoteCommandPolicy.canRun(pairing.capabilities, "dpad_select")
        })
        row.addView(button("▶") { send(pairing, "dpad_right") }.apply {
            tag = "capability:dpad_right"; isEnabled = RemoteCommandPolicy.canRun(pairing.capabilities, "dpad_right"); contentDescription = "Navigate right"
        })
        root.addView(row)
        root.addView(button("▼") { send(pairing, "dpad_down") }.apply {
            tag = "capability:dpad_down"; isEnabled = RemoteCommandPolicy.canRun(pairing.capabilities, "dpad_down"); contentDescription = "Navigate down"
        })
        root.addView(button("Play / Pause") { send(pairing, "play_pause") }.apply {
            tag = "capability:play_pause"; isEnabled = RemoteCommandPolicy.canRun(pairing.capabilities, "play_pause")
        })
        root.addView(button("Back") { send(pairing, "back") }.apply {
            tag = "capability:back"; isEnabled = RemoteCommandPolicy.canRun(pairing.capabilities, "back")
        })
        val transport = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER }
        transport.addView(button("−10s") { send(pairing, "step_back") }.apply {
            tag = "capability:step_back"
            isEnabled = RemoteCommandPolicy.canRun(pairing.capabilities, "step_back")
            contentDescription = if (isEnabled) "Seek backward ten seconds" else "Playback control capability unavailable"
        })
        transport.addView(button("+30s") { send(pairing, "step_forward") }.apply {
            tag = "capability:step_forward"
            isEnabled = RemoteCommandPolicy.canRun(pairing.capabilities, "step_forward")
            contentDescription = if (isEnabled) "Seek forward thirty seconds" else "Playback control capability unavailable"
        })
        transport.addView(button("Mute") { send(pairing, "toggle_mute") }.apply {
            tag = "capability:toggle_mute"
            isEnabled = RemoteCommandPolicy.canRun(pairing.capabilities, "toggle_mute")
        })
        root.addView(transport)
        val rockers = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER }
        rockers.addView(button("Volume −") { send(pairing, "volume_down") }.apply {
            tag = "capability:volume_down"
            isEnabled = RemoteCommandPolicy.canRun(pairing.capabilities, "volume_down")
        })
        rockers.addView(button("Volume +") { send(pairing, "volume_up") }.apply {
            tag = "capability:volume_up"
            isEnabled = RemoteCommandPolicy.canRun(pairing.capabilities, "volume_up")
        })
        rockers.addView(button("Channel −") { send(pairing, "channel_down") }.apply {
            tag = "capability:channel_down"
            isEnabled = RemoteCommandPolicy.canRun(pairing.capabilities, "channel_down")
        })
        rockers.addView(button("Channel +") { send(pairing, "channel_up") }.apply {
            tag = "capability:channel_up"
            isEnabled = RemoteCommandPolicy.canRun(pairing.capabilities, "channel_up")
        })
        root.addView(rockers)
        val canReadChannels = RemoteCommandPolicy.canReadChannels(pairing.capabilities)
        val canReadMedia = RemoteCommandPolicy.canReadMedia(pairing.capabilities)
        root.addView(button("Load channels and guide") { loadChannelsAndGuide(pairing) }.apply {
            tag = "capability:browse_channels"
            isEnabled = canReadChannels && RemoteCommandPolicy.canReadGuide(pairing.capabilities)
            contentDescription = if (isEnabled) "Browse channels and guide" else "Media Browse capability unavailable"
        })
        root.addView(button("Load media") { loadMedia(pairing) }.apply {
            tag = "capability:browse_media"
            isEnabled = canReadMedia
            contentDescription = if (isEnabled) "Browse media" else "Media Browse capability unavailable"
        })
        root.addView(label("Device selection is unavailable for this Remote pairing."))
        browsePanel = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(browsePanel)
        status = label("Ready")
        root.addView(status)
        if (!updater.isStoreManaged()) root.addView(button("Check for updates") { checkForAppUpdates(manual = true) }) else root.addView(label("Updates managed by your app store"))
        root.addView(button("Unpair") {
            confirmLocalForget()
        })
        setContentView(ScrollView(this).apply { addView(root) })
    }

    private fun confirmLocalForget() {
        AlertDialog.Builder(this)
            .setTitle("Forget this TV locally?")
            .setMessage(LocalForgetPolicy.WARNING)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Forget locally") { _, _ ->
                try {
                    LocalForgetPolicy.runIfConfirmed(true) {
                        tokenStore.clear()
                        showToast("Saved pairing cleared from this phone.")
                        showPairing()
                    }
                } catch (_: RuntimeException) {
                    showToast("Could not confirm the local pairing was cleared. This screen was left open.", longDuration = true)
                }
            }
            .show()
    }

    private fun loadChannelsAndGuide(pairing: SavedPairing) {
        if (!RemoteCommandPolicy.canReadChannels(pairing.capabilities) || !RemoteCommandPolicy.canReadGuide(pairing.capabilities)) {
            status.text = "Channel and guide browsing is unavailable for this pairing."
            return
        }
        if (!requestGate.tryStart()) { status.text = "A request is already in progress."; return }
        setBusy(true, "Loading channels and guide…")
        worker.execute {
            val result = runCatching {
                val channels = RemoteApi.parseChannels(RemoteTransport.request(
                    pairing.server, pairing.fingerprint, "/api/channels", "GET", pairing.token,
                ))
                val from = System.currentTimeMillis()
                val to = from + 6L * 60L * 60L * 1000L
                val guide = RemoteApi.parseGuide(RemoteTransport.request(
                    pairing.server, pairing.fingerprint, "/api/epg?from=$from&to=$to", "GET", pairing.token,
                ))
                channels to guide
            }
            runOnUiThread {
                if (!requestGate.mayDeliverCompletion()) return@runOnUiThread
                requestGate.finish()
                if (result.isSuccess) {
                    setBusy(false, "Loaded ${result.getOrThrow().first.size} channels and ${result.getOrThrow().second.size} guide entries.")
                    showChannelsAndGuide(pairing, result.getOrThrow().first, result.getOrThrow().second)
                } else showRequestFailure(result.exceptionOrNull())
            }
        }
    }

    private fun loadMedia(pairing: SavedPairing) {
        if (!RemoteCommandPolicy.canReadMedia(pairing.capabilities)) {
            status.text = "Media browsing is unavailable for this pairing."
            return
        }
        if (!requestGate.tryStart()) { status.text = "A request is already in progress."; return }
        setBusy(true, "Loading media…")
        worker.execute {
            val result = runCatching {
                RemoteApi.parseMedia(RemoteTransport.request(
                    pairing.server, pairing.fingerprint, "/api/media", "GET", pairing.token,
                ))
            }
            runOnUiThread {
                if (!requestGate.mayDeliverCompletion()) return@runOnUiThread
                requestGate.finish()
                if (result.isSuccess) {
                    setBusy(false, "Loaded ${result.getOrThrow().size} media items.")
                    showMedia(pairing, result.getOrThrow())
                } else showRequestFailure(result.exceptionOrNull())
            }
        }
    }

    private fun showChannelsAndGuide(pairing: SavedPairing, channels: List<RemoteChannelSummary>, guide: List<RemoteProgrammeSummary>) {
        val panel = browsePanel ?: return
        panel.removeAllViews()
        if (channels.isEmpty()) panel.addView(label("No channels are available."))
        channels.forEach { channel ->
            val current = channel.currentProgramme?.let { " · $it" }.orEmpty()
            val title = channel.number?.let { "$it · ${channel.name}" } ?: channel.name
            panel.addView(button("Tune $title$current") {
                val payload = JSONObject().put("channelId", channel.id)
                channel.number?.let { payload.put("channelNumber", it) }
                send(pairing, "tune_channel", payload)
            }.apply { tag = "capability:tune_channel"; isEnabled = RemoteCommandPolicy.canRun(pairing.capabilities, "tune_channel") })
        }
        val channelNames = channels.associate { it.id to (it.number?.let { n -> "$n · ${it.name}" } ?: it.name) }
        guide.sortedBy(RemoteProgrammeSummary::start).take(80).forEach { programme ->
            val channelName = channelNames[programme.channelId] ?: programme.channelId
            val time = android.text.format.DateFormat.getTimeFormat(this)
            val labelText = "$channelName · ${time.format(java.util.Date(programme.start))} ${programme.title}"
            panel.addView(button(labelText) {
                val channel = channels.firstOrNull { it.id == programme.channelId } ?: return@button
                val payload = JSONObject().put("channelId", channel.id)
                channel.number?.let { payload.put("channelNumber", it) }
                send(pairing, "tune_channel", payload)
            }.apply { tag = "capability:tune_channel"; isEnabled = RemoteCommandPolicy.canRun(pairing.capabilities, "tune_channel") })
        }
    }

    private fun showMedia(pairing: SavedPairing, items: List<RemoteMediaSummary>) {
        val panel = browsePanel ?: return
        panel.removeAllViews()
        if (items.isEmpty()) panel.addView(label("No media items are available."))
        items.take(100).forEach { item ->
            val year = item.year?.let { " ($it)" }.orEmpty()
            panel.addView(button("Play ${item.title}$year") {
                val payload = JSONObject().put("mediaId", item.id).put("title", item.title).put("kind", item.kind)
                send(pairing, "play_media_item", payload)
            }.apply { tag = "capability:play_media_item"; isEnabled = RemoteCommandPolicy.canRun(pairing.capabilities, "play_media_item") })
        }
    }

    private fun showRequestFailure(error: Throwable?) {
        val message = RemoteApi.requestFailureMessage(error)
        setBusy(false, message)
        showToast(message, longDuration = true)
    }

    private fun send(pairing: SavedPairing, command: String, payload: JSONObject = JSONObject()) {
        if (!RemoteCommandPolicy.canRun(pairing.capabilities, command)) {
            status.text = "This pairing is not authorized for that control. Re-pair after reviewing its capabilities."
            return
        }
        if (!requestGate.tryStart()) {
            status.text = "A request is already in progress."
            return
        }
        setBusy(true, "Sending command…")
        worker.execute {
            val result = runCatching {
                RemoteTransport.request(
                    pairing.server, pairing.fingerprint, "/api/command", "POST", pairing.token,
                    RemoteApi.commandRequest(command, payload)
                ).also { require(RemoteApi.commandAccepted(it)) { "The TV rejected the command." } }
            }
            runOnUiThread {
                if (!requestGate.mayDeliverCompletion()) return@runOnUiThread
                requestGate.finish()
                if (result.isSuccess) {
                    setBusy(false, "Ready")
                } else {
                    showRequestFailure(result.exceptionOrNull())
                }
            }
        }
    }

    private fun setBusy(busy: Boolean, text: String) {
        requestInFlight = busy
        status.text = text
        setEnabled(root, !busy)
        pairingButton?.isEnabled = !busy && pairingConfirmed
    }

    private fun setEnabled(view: View, enabled: Boolean) {
        val capabilityAction = (view.tag as? String)?.takeIf { it.startsWith("capability:") }?.removePrefix("capability:")
        view.isEnabled = enabled && (capabilityAction == null || capabilityAllows(capabilityAction))
        if (view is ViewGroup) {
            for (index in 0 until view.childCount) setEnabled(view.getChildAt(index), enabled)
        }
    }

    private fun capabilityAllows(action: String): Boolean = when (action) {
        "browse_channels" -> RemoteCommandPolicy.canReadChannels(activeCapabilities) && RemoteCommandPolicy.canReadGuide(activeCapabilities)
        "browse_media" -> RemoteCommandPolicy.canReadMedia(activeCapabilities)
        else -> RemoteCommandPolicy.canRun(activeCapabilities, action)
    }

    private fun column() = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_HORIZONTAL
        setPadding(28, 40, 28, 24)
    }

    private fun label(text: String) = TextView(this).apply { this.text = text; textSize = 16f; setPadding(8, 12, 8, 12) }
    private fun input(hintText: String, value: String) = EditText(this).apply { hint = hintText; setText(value); setSingleLine(true) }
    private fun button(text: String, action: () -> Unit) = Button(this).apply { this.text = text; setOnClickListener { action() } }


    override fun onResume() { super.onResume(); updater.onResume() }



    override fun onPause() { updater.onPause(); super.onPause() }



    override fun onDestroy() {
        requestGate.destroy()
        worker.shutdownNow()
        updater.close()
        super.onDestroy()
    }
}
