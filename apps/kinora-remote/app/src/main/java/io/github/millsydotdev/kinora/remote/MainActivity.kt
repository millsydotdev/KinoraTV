package io.github.millsydotdev.kinora.remote

import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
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
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import java.io.File
import java.util.concurrent.Executors
import org.json.JSONObject

class MainActivity : AppCompatActivity() {
    private val worker = Executors.newSingleThreadExecutor()
    private val updateWorker = Executors.newSingleThreadExecutor()
    private val requestGate = RemoteRequestGate()
    private lateinit var root: LinearLayout
    private lateinit var status: TextView
    private lateinit var tokenStore: TokenStore
    private var pairingButton: Button? = null
    private var pairingConfirmed = false
    private var requestInFlight = false
    private lateinit var qrScanner: ActivityResultLauncher<ScanOptions>
    private var pairingInputs: List<EditText>? = null
    private var updateBanner: LinearLayout? = null
    private var discoveredUpdate: RemoteUpdateInfo? = null
    private var updateCheckInFlight = false
    private var updateDownloadInFlight = false
    private var updateProgressText: String? = null

    companion object {
        private const val UPDATE_PREFS = "kinora_remote_updater_prefs"
        private const val KEY_DISMISSED_VERSION = "dismissed_version"
    }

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

    private fun dismissedUpdateVersion(): String? =
        getSharedPreferences(UPDATE_PREFS, MODE_PRIVATE).getString(KEY_DISMISSED_VERSION, null)

    private fun saveDismissedUpdateVersion(version: String?) {
        getSharedPreferences(UPDATE_PREFS, MODE_PRIVATE).edit().apply {
            if (version == null) remove(KEY_DISMISSED_VERSION) else putString(KEY_DISMISSED_VERSION, version)
        }.apply()
    }

    private fun checkForAppUpdates(manual: Boolean) {
        if (updateCheckInFlight) return
        updateCheckInFlight = true
        val installed = currentVersionName()
        if (manual) {
            showToast("Checking official Kinora releases...")
        }
        updateWorker.execute {
            val result = runCatching { ReleaseUpdateChecker.fetchLatestUpdate(installed) }
            runOnUiThread {
                updateCheckInFlight = false
                if (isFinishing || isDestroyed) return@runOnUiThread
                val update = result.getOrNull()
                if (result.isFailure) {
                    if (manual) {
                        showToast("Update check failed: could not reach GitHub Releases.", longDuration = true)
                    }
                    return@runOnUiThread
                }
                if (update == null) {
                    discoveredUpdate = null
                    renderUpdateBanner()
                    if (manual) {
                        showToast("Kinora Remote is up to date (v$installed).")
                    }
                    return@runOnUiThread
                }
                if (manual) {
                    saveDismissedUpdateVersion(null)
                }
                val isDismissed = !manual && dismissedUpdateVersion() == update.latestVersion
                discoveredUpdate = if (isDismissed) null else update
                renderUpdateBanner()
                if (!isDismissed) {
                    showToast("Update available: Kinora Remote v${update.latestVersion}", longDuration = true)
                }
            }
        }
    }

    private fun installVerifiedApk(apkFile: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
            showToast("Allow installing updates from Kinora Remote in Android settings, then tap Install Update again.", longDuration = true)
            val permIntent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:$packageName"),
            )
            runCatching { startActivity(permIntent) }
            return
        }
        val uri = FileProvider.getUriForFile(this, "$packageName.updateprovider", apkFile)
        val installIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        runCatching { startActivity(installIntent) }
            .onFailure {
                showToast("Could not launch Android package installer. Opening GitHub Release instead.", longDuration = true)
                discoveredUpdate?.releaseUrl?.takeIf(ReleaseUpdateChecker::isTrustedReleaseLink)?.let { url ->
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                }
            }
    }

    private fun startVerifiedApkInstall(update: RemoteUpdateInfo) {
        if (updateDownloadInFlight) return
        updateDownloadInFlight = true
        updateProgressText = "Downloading verified APK (0%)..."
        renderUpdateBanner()
        showToast("Downloading Kinora Remote v${update.latestVersion}...")
        updateWorker.execute {
            val result = runCatching {
                ReleaseUpdateChecker.downloadAndVerifyApk(update, cacheDir) { pct ->
                    runOnUiThread {
                        if (isFinishing || isDestroyed) return@runOnUiThread
                        updateProgressText = if (pct >= 100) {
                            "SHA-256 verified. Launching Android installer..."
                        } else {
                            "Downloading verified APK ($pct%)..."
                        }
                        renderUpdateBanner()
                    }
                }
            }
            runOnUiThread {
                updateDownloadInFlight = false
                if (isFinishing || isDestroyed) return@runOnUiThread
                if (result.isSuccess) {
                    updateProgressText = "SHA-256 verified. Ready to install."
                    renderUpdateBanner()
                    showToast("Update verified. Launching Android installer...", longDuration = true)
                    installVerifiedApk(result.getOrThrow())
                } else {
                    val err = result.exceptionOrNull()?.message ?: "Could not verify downloaded APK."
                    updateProgressText = "Install failed: $err"
                    renderUpdateBanner()
                    showToast("Update failed: $err", longDuration = true)
                }
            }
        }
    }

    private fun renderUpdateBanner() {
        val banner = updateBanner ?: return
        banner.removeAllViews()
        val update = discoveredUpdate
        if (update == null) {
            banner.visibility = View.GONE
            return
        }
        banner.visibility = View.VISIBLE
        banner.addView(label("Update available: Kinora Remote v${update.latestVersion} (installed v${currentVersionName()})"))
        updateProgressText?.let { progress ->
            banner.addView(label(progress))
        }
        val actions = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
        }
        if (update.sha256 != null) {
            actions.addView(button(if (updateDownloadInFlight) "Downloading..." else "Install Update") {
                startVerifiedApkInstall(update)
            }.apply { isEnabled = !updateDownloadInFlight })
        }
        actions.addView(button(if (update.sha256 != null) "Release" else "Download Update") {
            val target = if (update.sha256 != null) update.releaseUrl else update.downloadUrl
            if (ReleaseUpdateChecker.isTrustedReleaseLink(target)) {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(target)))
            }
        })
        if (!updateDownloadInFlight) {
            actions.addView(button("Dismiss") {
                saveDismissedUpdateVersion(update.latestVersion)
                discoveredUpdate = null
                updateProgressText = null
                renderUpdateBanner()
                showToast("Dismissed update v${update.latestVersion} until next release.")
            })
        }
        banner.addView(actions)
    }

    private fun attachUpdateBanner(parent: LinearLayout) {
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(12, 12, 12, 16)
            visibility = View.GONE
        }
        updateBanner = container
        parent.addView(container)
        renderUpdateBanner()
    }

    private fun showPairing() {
        pairingButton = null
        pairingConfirmed = false
        root = column()
        attachUpdateBanner(root)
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
                    val token = JSONObject(response).optString("token")
                    require(token.isNotBlank()) { JSONObject(response).optString("error", "Pairing was rejected.") }
                    val normalized = RemoteTransport.normalizeFingerprint(certPin)
                    tokenStore.save(RemoteTransport.validateServerUrl(url).toString().trimEnd('/'), normalized, token)
                    Triple(RemoteTransport.validateServerUrl(url).toString().trimEnd('/'), normalized, token)
                }
                runOnUiThread {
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
        root.addView(button("Check for updates") {
            checkForAppUpdates(manual = true)
        })
        root.addView(button("Unpair and forget this TV") {
            tokenStore.clear()
            showToast("Cleared saved TV pairing.")
            showPairing()
        })
        setContentView(ScrollView(this).apply { addView(root) })
    }

    private fun showControls(pairing: Triple<String, String, String>) {
        pairingInputs = null
        pairingButton = null
        requestInFlight = false
        root = column()
        attachUpdateBanner(root)
        root.addView(label("Kinora Remote v${currentVersionName()}"))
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
        root.addView(button("Check for updates") { checkForAppUpdates(manual = true) })
        root.addView(button("Unpair") {
            tokenStore.clear()
            showToast("Unpaired from Kinora TV.")
            showPairing()
        })
        setContentView(ScrollView(this).apply { addView(root) })
    }

    private fun send(pairing: Triple<String, String, String>, command: String) {
        if (!requestGate.tryStart()) {
            status.text = "A request is already in progress."
            return
        }
        setBusy(true, "Sending command…")
        worker.execute {
            val result = runCatching {
                RemoteTransport.request(
                    pairing.first, pairing.second, "/api/command", "POST", pairing.third,
                    JSONObject().put("command", command).put("payload", JSONObject())
                )
            }
            runOnUiThread {
                requestGate.finish()
                if (result.isSuccess) {
                    setBusy(false, "Ready")
                } else {
                    setBusy(false, "Request failed. Check the TV and pin.")
                    showToast("Command failed. Check the TV connection and pin.")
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
        view.isEnabled = enabled
        if (view is ViewGroup) {
            for (index in 0 until view.childCount) setEnabled(view.getChildAt(index), enabled)
        }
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
        updateWorker.shutdownNow()
        super.onDestroy()
    }
}
