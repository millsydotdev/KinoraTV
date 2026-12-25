package io.github.millsydotdev.kinora.update

import android.app.Activity
import android.app.AlertDialog
import android.app.ProgressDialog
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.pm.PackageInstaller
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import java.io.File
import java.io.FileOutputStream
import java.net.Proxy
import java.net.URL
import java.security.MessageDigest
import java.security.Signature
import java.security.cert.CertificateFactory
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.HttpsURLConnection

internal object SignedAndroidUpdate {
    const val BASE = "https://github.com/millsydotdev/KinoraTV/releases/"
    const val MAX_APK = 700L * 1024 * 1024
    data class Offer(val version: String, val code: Long, val size: Long, val sha: String, val asset: String, val cert: String, val abis: Set<String>)
    fun parse(text: String, app: String, label: String, radix: Long): Offer {
        val fields = text.split("\n")
        require(fields.size == 12 && fields[0] == "KINORA-ANDROID-UPDATE-1" && fields[1] == app && fields[11].isEmpty() && fields[7]=="direct" && fields[8]=="24")
        val version = fields[2]
        require(version.matches(Regex("(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)")))
        val (major, minor, patch) = version.split('.').map { it.toLong() }
        require(major <= 2100000000L / radix / radix && minor < radix && patch < radix)
        val code = fields[3].toLong()
        require(code in 1L..2100000000L && code == major*radix*radix + minor*radix + patch)
        val size = fields[4].toLong()
        require(size in 1L..MAX_APK && fields[5].matches(Regex("[a-f0-9]{64}")))
        val expected = if (label == "KinoraTV") "KinoraTV_${version}_android-universal.apk" else "KinoraRemote_${version}_android.apk"
        require(fields[6] == expected)
        val abis=if(fields[9]=="none") emptySet() else fields[9].split(',').toSet()
        require(abis == if(label=="KinoraTV") setOf("arm64-v8a","armeabi-v7a","x86","x86_64") else emptySet())
        require(fields[10].matches(Regex("[a-f0-9]{64}")))
        return Offer(version, code, size, fields[5], expected,fields[10],abis)
    }
    fun trusted(raw: String): Boolean {
        val url = runCatching { URL(raw) }.getOrNull() ?: return false
        if (url.protocol != "https" || url.userInfo != null || url.port !in listOf(-1,443)) return false
        return when(url.host.lowercase()) {
            "github.com" -> url.path.startsWith("/millsydotdev/KinoraTV/releases/") && !url.path.contains("..")
            "objects.githubusercontent.com", "release-assets.githubusercontent.com" -> true
            else -> false
        }
    }
}

internal class UpdateSessionAuthority {
    data class Lease(val id:Int,val target:Long,val phase:String)
    data class Reservation(val target:Long,val baseline:Set<Int>)
    fun unmatched(reservation:Reservation,observed:Set<Int>)=observed-reservation.baseline
    fun createDurably(create:()->Int,persist:(Int)->Unit,abandon:(Int)->Boolean,noNewSession:()->Boolean,clear:(Int?)->Boolean):Int {
        var created:Int?=null
        try {
            val id=create()
            created=id
            persist(id)
            return id
        } catch(error:Throwable) {
            val id=created
            val stopped=runCatching { if(id==null)noNewSession() else abandon(id) }.getOrDefault(false)
            if(stopped)runCatching { clear(id) }
            // Failed abandonment or failed persistence keeps exact recovery metadata.
            throw error
        }
    }
    private var active:Any?=null
    @Synchronized fun begin(token:Any):Boolean { if(active!=null)return false; active=token; return true }
    @Synchronized fun owns(token:Any)=active===token
    @Synchronized fun finish(token:Any) { if(active===token)active=null }
    @Synchronized fun idle()=active==null
    fun matches(lease:Lease?,id:Int,target:Long)=lease?.id==id && lease.target==target
    fun canRecover(lease:Lease?,id:Int,target:Long)=idle() && matches(lease,id,target)
}

private object ProcessUpdateAuthority {
    val gate=UpdateSessionAuthority()
    val lock=Any()
    data class Confirmation(val id:Int,val target:Long,val intent:PendingIntent)
    var confirmation:Confirmation?=null
    var foreground:java.lang.ref.WeakReference<DirectAndroidUpdater>?=null
    fun lease(context:Context):UpdateSessionAuthority.Lease? {
        val p=context.getSharedPreferences(AndroidInstallReceipt.PREFS,Context.MODE_PRIVATE)
        val id=p.getInt(AndroidInstallReceipt.ID,-1); val target=p.getLong("target",-1)
        return if(id>=0 && target>0)UpdateSessionAuthority.Lease(id,target,p.getString("phase","copying")?:"copying") else null
    }
    fun reservation(context:Context):UpdateSessionAuthority.Reservation? {
        val p=context.getSharedPreferences(AndroidInstallReceipt.PREFS,Context.MODE_PRIVATE)
        val target=p.getLong("reservationTarget",-1)
        return if(target>0)UpdateSessionAuthority.Reservation(target,p.getStringSet("reservationBaseline",emptySet()).orEmpty().map { it.toInt() }.toSet()) else null
    }
    fun reserve(context:Context,reservation:UpdateSessionAuthority.Reservation) {
        require(lease(context)==null && this.reservation(context)==null)
        require(context.getSharedPreferences(AndroidInstallReceipt.PREFS,Context.MODE_PRIVATE).edit()
            .putLong("reservationTarget",reservation.target).putStringSet("reservationBaseline",reservation.baseline.map { it.toString() }.toSet()).commit())
    }
    fun clearReservation(context:Context,expected:UpdateSessionAuthority.Reservation):Boolean {
        if(reservation(context)!=expected)return false
        return context.getSharedPreferences(AndroidInstallReceipt.PREFS,Context.MODE_PRIVATE).edit().remove("reservationTarget").remove("reservationBaseline").commit()
    }
    fun write(context:Context,lease:UpdateSessionAuthority.Lease) {
        require(context.getSharedPreferences(AndroidInstallReceipt.PREFS,Context.MODE_PRIVATE).edit().putInt(AndroidInstallReceipt.ID,lease.id)
            .putLong("target",lease.target).putString("phase",lease.phase).remove("reservationTarget").remove("reservationBaseline").commit())
    }
    fun clearExact(context:Context,id:Int,target:Long,status:Int?=null):Boolean {
        if(!gate.matches(lease(context),id,target))return false
        val editor=context.getSharedPreferences(AndroidInstallReceipt.PREFS,Context.MODE_PRIVATE).edit().remove(AndroidInstallReceipt.ID).remove("phase")
        if(status!=null)editor.putLong("lastTarget",target).putInt("lastStatus",status)
        if(!editor.commit())return false
        if(confirmation?.id==id && confirmation?.target==target){confirmation?.intent?.cancel();confirmation=null}
        return true
    }
}

internal class DirectAndroidUpdater(private val activity: Activity, private val enabled: Boolean, private val label: String, private val radix: Long) {
    private val worker = Executors.newSingleThreadExecutor()
    private val closed = AtomicBoolean(false)
    private val watchdog = java.util.concurrent.Executors.newSingleThreadScheduledExecutor()
    internal class Operation {
        val cancelled = AtomicBoolean(false)
        val connection = java.util.concurrent.atomic.AtomicReference<HttpsURLConnection?>()
        fun cancel() { cancelled.set(true); connection.getAndSet(null)?.disconnect() }
        fun check() { require(!cancelled.get()) { "Update cancelled or timed out" } }
    }
    private val operation = java.util.concurrent.atomic.AtomicReference<Operation?>()
    private fun begin(): Operation? {
        val op=Operation()
        synchronized(ProcessUpdateAuthority.lock) {
            if(closed.get() || !ProcessUpdateAuthority.gate.begin(op))return null
            operation.set(op)
        }
        return op
    }
    private fun finish(op: Operation):Boolean {
        synchronized(ProcessUpdateAuthority.lock) { if(operation.compareAndSet(op,null)) ProcessUpdateAuthority.gate.finish(op) }
        return ProcessUpdateAuthority.foreground?.get()?.presentConfirmation() ?: false
    }
    fun isStoreManaged() = !direct()
    private fun updateDirectory(): File = File(activity.cacheDir,"kinora-verified-updates")
    private fun prepareDirectory(): File {
        val dir=updateDirectory()
        require(dir.isDirectory || dir.mkdirs())
        // No APK has ever been granted outside this process; PackageInstaller copies
        // bytes into its own session before confirmation. Delete only verified own names.
        val owned=dir.listFiles()?.filter { it.isFile && it.name.matches(Regex("(staging|verified)-[A-Za-z0-9._-]+\\.apk")) }.orEmpty()
        owned.filter { System.currentTimeMillis()-it.lastModified()>24L*60*60*1000 }.forEach { require(it.delete()) }
        require(owned.count { it.exists() }<4) { "Too many unfinished local update files. Free app cache space and retry later." }
        return dir
    }
    private fun showTerminalReceipt() {
        val prefs=activity.getSharedPreferences(AndroidInstallReceipt.PREFS,Activity.MODE_PRIVATE)
        val status=prefs.getInt("lastStatus",Int.MIN_VALUE)
        if(status==Int.MIN_VALUE)return
        val target=prefs.getLong("lastTarget",-1)
        prefs.edit().remove("lastStatus").remove("lastTarget").commit()
        if(status==PackageInstaller.STATUS_SUCCESS && version(info())>=target && target>0) message("Verified installed update: v${info().versionName}.")
        else if(status!=PackageInstaller.STATUS_SUCCESS) message("Android did not install the previous update (status $status). Your existing installation remains.")
    }
    private fun pendingSession(): UpdateSessionAuthority.Lease? = synchronized(ProcessUpdateAuthority.lock) {
        val lease=ProcessUpdateAuthority.lease(activity)
        val current=pm.packageInstaller.mySessions.filter { it.appPackageName==activity.packageName }
        if(lease!=null) {
            if(current.any { it.sessionId==lease.id })return@synchronized lease
            if(ProcessUpdateAuthority.gate.idle()) require(ProcessUpdateAuthority.clearExact(activity,lease.id,lease.target))
            else return@synchronized lease
        }
        val reserve=ProcessUpdateAuthority.reservation(activity) ?: return@synchronized null
        require(ProcessUpdateAuthority.gate.idle()) { "An update attempt is already active" }
        val candidates=ProcessUpdateAuthority.gate.unmatched(reserve,current.map { it.sessionId }.toSet())
        when {
            candidates.isEmpty() -> require(ProcessUpdateAuthority.clearReservation(activity,reserve))
            candidates.size==1 -> {
                val id=candidates.single()
                require(current.single { it.sessionId==id }.isActive.not()) { "Android still has an active update session" }
                val reconciled=UpdateSessionAuthority.Lease(id,reserve.target,"copying")
                ProcessUpdateAuthority.write(activity,reconciled)
                return@synchronized reconciled
            }
            else -> throw IllegalStateException("Multiple unmatched Android update sessions need explicit recovery")
        }
        null
    }

    private fun recoverAmbiguousReservation():Boolean {
        val (reservation,ids)=synchronized(ProcessUpdateAuthority.lock) {
            if(!ProcessUpdateAuthority.gate.idle())return true
            val reservation=ProcessUpdateAuthority.reservation(activity) ?: return false
            val ids=ProcessUpdateAuthority.gate.unmatched(reservation,pm.packageInstaller.mySessions.filter { it.appPackageName==activity.packageName }.map { it.sessionId }.toSet())
            if(ids.size<=1)return false
            reservation to ids
        }
        val choices=ids.sorted()
        AlertDialog.Builder(activity).setTitle("Several pending Android sessions")
            .setItems(choices.map { "Review session $it for cancellation" }.toTypedArray()) { _,index ->
                val id=choices[index]
                AlertDialog.Builder(activity).setTitle("Cancel session $id?")
                    .setMessage("Cancel only this pending Android session. Your installed application will remain. Do not select a session you are still using.")
                    .setNegativeButton("Keep",null).setPositiveButton("Cancel session"){_,_->
                        runCatching {
                            synchronized(ProcessUpdateAuthority.lock) {
                                require(ProcessUpdateAuthority.gate.idle() && ProcessUpdateAuthority.reservation(activity)==reservation)
                                val session=pm.packageInstaller.mySessions.single { it.sessionId==id && it.appPackageName==activity.packageName }
                                require(id !in reservation.baseline && !session.isActive)
                                pm.packageInstaller.abandonSession(id)
                                require(pm.packageInstaller.mySessions.none { it.sessionId==id })
                            }
                        }.onSuccess { message("Selected session cancelled. Check again to reconcile the remaining attempts.") }
                            .onFailure { message("Android did not confirm cancellation. The recovery record is retained.") }
                    }.show()
            }.setNegativeButton("Keep all",null).show()
        return true
    }
    private var resumed=false
    private var confirmationShowing=false
    fun onResume() {
        resumed=true
        synchronized(ProcessUpdateAuthority.lock) { ProcessUpdateAuthority.foreground=java.lang.ref.WeakReference(this) }
        presentConfirmation()
    }
    fun onPause() {
        resumed=false
        synchronized(ProcessUpdateAuthority.lock) { if(ProcessUpdateAuthority.foreground?.get()===this)ProcessUpdateAuthority.foreground=null }
    }
    fun presentConfirmation():Boolean {
        if(!resumed || !active() || !direct() || confirmationShowing)return false
        val c=synchronized(ProcessUpdateAuthority.lock) {
            val value=ProcessUpdateAuthority.confirmation ?: return@synchronized null
            val lease=ProcessUpdateAuthority.lease(activity)
            if(!ProcessUpdateAuthority.gate.idle() || !ProcessUpdateAuthority.gate.matches(lease,value.id,value.target) || lease?.phase!="committed" ||
                !pm.packageInstaller.mySessions.any { it.sessionId==value.id && it.appPackageName==activity.packageName })null else value
        } ?: return false
        confirmationShowing=true
        AlertDialog.Builder(activity).setTitle("Install verified update")
            .setMessage("Android has verified the update session. Continue to Android’s confirmation screen to choose whether to install it.")
            .setNegativeButton("Not now",null).setPositiveButton("Continue") { _,_ ->
                val valid=synchronized(ProcessUpdateAuthority.lock) {
                    val current=ProcessUpdateAuthority.confirmation
                    val lease=ProcessUpdateAuthority.lease(activity)
                    if(current!==c || !ProcessUpdateAuthority.gate.idle() || !ProcessUpdateAuthority.gate.matches(lease,c.id,c.target) || lease?.phase!="committed" ||
                       !pm.packageInstaller.mySessions.any { it.sessionId==c.id && it.appPackageName==activity.packageName })false
                    else { ProcessUpdateAuthority.confirmation=null; true }
                }
                if(valid) runCatching { c.intent.send() }.onFailure { message("Android confirmation is no longer available. Cancel the pending update to retry.") }
            }.setOnDismissListener { confirmationShowing=false }.show()
        return true
    }
    private fun recoverPendingSession(): Boolean {
        if(!ProcessUpdateAuthority.gate.idle())return true
        if(presentConfirmation())return true
        if(recoverAmbiguousReservation())return true
        val lease=runCatching { pendingSession() }.getOrElse { message("Android update recovery is still pending. No new update was started."); return true } ?: return false
        AlertDialog.Builder(activity).setTitle("Previous update is pending")
            .setMessage("If Android confirmation is still open, finish it there. Otherwise cancel the pending attempt to start again. Your installed app and its data will not be removed.")
            .setNegativeButton("Keep pending",null).setPositiveButton("Cancel pending update") { _,_ ->
                runCatching {
                    synchronized(ProcessUpdateAuthority.lock) {
                        require(ProcessUpdateAuthority.gate.canRecover(ProcessUpdateAuthority.lease(activity),lease.id,lease.target))
                        require(pm.packageInstaller.mySessions.any { it.sessionId==lease.id && it.appPackageName==activity.packageName })
                        pm.packageInstaller.abandonSession(lease.id)
                        require(pm.packageInstaller.mySessions.none { it.sessionId==lease.id })
                        require(ProcessUpdateAuthority.clearExact(activity,lease.id,lease.target))
                    }
                }.onSuccess { message("Pending update cancelled. Check again to retry.") }
                    .onFailure { message("Update state changed; do not cancel another attempt. Recheck Android.") }
            }.show()
        return true
    }
    private val pm get() = activity.packageManager
    private fun active() = !activity.isFinishing && !activity.isDestroyed
    @Suppress("DEPRECATION")
    private fun info(path: String? = null): PackageInfo {
        val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
        return (if (path == null) pm.getPackageInfo(activity.packageName, flags) else pm.getPackageArchiveInfo(path, flags))
            ?: error("Unable to read application identity.")
    }
    @Suppress("DEPRECATION")
    private fun signer(p: PackageInfo): ByteArray {
        val signers = if (Build.VERSION.SDK_INT >= 28) p.signingInfo?.apkContentsSigners else p.signatures
        require(signers?.size == 1) { "Unsupported signing identity; no update installed." }
        return signers!![0].toByteArray()
    }
    @Suppress("DEPRECATION")
    private fun version(p: PackageInfo): Long = if (Build.VERSION.SDK_INT >= 28) p.longVersionCode else p.versionCode.toLong()
    @Suppress("DEPRECATION")
    private fun direct():Boolean {
        if(!enabled)return false
        val stores=setOf("com.android.vending","com.amazon.venezia")
        return runCatching {
            if(Build.VERSION.SDK_INT>=30) {
                val source=pm.getInstallSourceInfo(activity.packageName)
                source.installingPackageName !in stores && source.initiatingPackageName !in stores
            } else pm.getInstallerPackageName(activity.packageName) !in stores
        }.getOrDefault(false)
    }
    private fun hex(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
    private fun message(text: String) {
        if (active()) AlertDialog.Builder(activity).setTitle("App updates").setMessage(text).setPositiveButton("OK", null).show()
    }
    fun check(manual: Boolean) {
        if(!active())return
        if (!direct()) { if (manual) message("Updates for this installation are provided by its app store."); return }
        if (!ProcessUpdateAuthority.gate.idle()) return
        if (manual && recoverPendingSession()) return
        if (manual) showTerminalReceipt()
        if (!manual && runCatching { pendingSession()==null }.getOrDefault(false).not()) return
        val op=begin() ?: return
        val checking = if (manual) ProgressDialog.show(activity,"App updates","Checking signed official release…",true,true) else null
        checking?.setOnCancelListener { op.cancel() }
        worker.execute {
            val result = runCatching {
                val env = fetch(op,SignedAndroidUpdate.BASE+"latest/download/${label}_android-update.sig") { input ->
                    val out = java.io.ByteArrayOutputStream()
                    val buffer = ByteArray(4096)
                    while(true) { op.check(); val n=input.read(buffer); if(n<0)break; require(out.size()+n <= 16384); out.write(buffer,0,n) }
                    out.toString("US-ASCII")
                }.trimEnd('\n').split("\n")
                require(env.size==2)
                val payload=android.util.Base64.decode(env[0],android.util.Base64.NO_WRAP)
                val sig=android.util.Base64.decode(env[1],android.util.Base64.NO_WRAP)
                val installed=info()
                val cert=CertificateFactory.getInstance("X.509").generateCertificate(signer(installed).inputStream())
                val algorithm= when(cert.publicKey.algorithm) { "RSA" -> "SHA256withRSA"; "EC" -> "SHA256withECDSA"; else -> error("Unsupported release signing key.") }
                val verifier=Signature.getInstance(algorithm).apply { initVerify(cert.publicKey); update(payload) }
                require(verifier.verify(sig)) { "Release manifest signature is invalid." }
                val offer=SignedAndroidUpdate.parse(payload.toString(Charsets.UTF_8),activity.packageName,label,radix)
                require(hex(signer(installed))==offer.cert)
                offer.takeIf { it.code > version(installed) }
            }
            activity.runOnUiThread {
                finish(op)
                if(!active())return@runOnUiThread
                checking?.dismiss()
                if(op.cancelled.get()) { if(manual) message("Update check cancelled or timed out."); return@runOnUiThread }
                result.onSuccess { offer ->
                    if(offer==null) { if(manual)message("No newer signed update is available.") }
                    else AlertDialog.Builder(activity).setTitle("Update available")
                        .setMessage("$label ${offer.version} is available (${offer.size / 1048576} MiB). Android will ask you to confirm installation. Your existing app and data stay in place.")
                        .setNegativeButton("Not now",null).setPositiveButton("Download") { _,_ -> download(offer) }.show()
                }.onFailure { if(manual) message("Unable to authenticate or reach the official release. No update was installed. Try again.") }
            }
        }
    }
    private fun download(offer: SignedAndroidUpdate.Offer) {
        if (!direct() || !active()) return
        if(Build.VERSION.SDK_INT>=26 && !pm.canRequestPackageInstalls()) {
            AlertDialog.Builder(activity).setTitle("Allow update installation").setMessage("Allow installation from this app in Android settings, then check for updates again.")
                .setNegativeButton("Cancel",null).setPositiveButton("Open settings"){_,_-> runCatching { activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:${activity.packageName}"))) }.onFailure { message("Open Android's install unknown apps settings manually.") }}.show()
            return
        }
        if(recoverPendingSession())return
        val op=begin() ?: return
        val progress = ProgressDialog(activity).apply { setTitle("Downloading signed update"); setProgressStyle(ProgressDialog.STYLE_HORIZONTAL); max=100; setCancelable(false); setButton(AlertDialog.BUTTON_NEGATIVE,"Cancel"){_,_->op.cancel()}; show() }
        worker.execute {
            var pending: File? = null
            val result=runCatching {
                val dir=prepareDirectory()
                require(dir.usableSpace >= offer.size + 16 * 1024 * 1024)
                val stage=File.createTempFile("staging-",".apk",dir).also { pending=it }
                fetch(op,SignedAndroidUpdate.BASE+"download/v${offer.version}/${offer.asset}") { input ->
                    val hash=MessageDigest.getInstance("SHA-256")
                    var count=0L; var lastPct=-1
                    val deadline=System.nanoTime()+java.util.concurrent.TimeUnit.MINUTES.toNanos(8)
                    FileOutputStream(stage).use { out ->
                        val buffer=ByteArray(32768)
                        while(true) {
                            op.check(); require(System.nanoTime()<deadline)
                            val n=input.read(buffer); if(n<0)break
                            count+=n; require(count<=offer.size); hash.update(buffer,0,n); out.write(buffer,0,n)
                            val pct=(count*100/offer.size).toInt().coerceAtMost(99)
                            if(pct!=lastPct) { lastPct=pct; activity.runOnUiThread { if(active() && operation.get()===op) progress.progress=pct } }
                        }
                        out.fd.sync()
                    }
                    require(count==offer.size && hash.digest().joinToString("") { "%02x".format(it) }==offer.sha)
                }
                val current=info()
                val incoming=info(stage.path)
                require(!op.cancelled.get() && incoming.packageName==activity.packageName && incoming.versionName==offer.version && version(incoming)==offer.code && offer.code>version(current))
                require(MessageDigest.isEqual(signer(incoming),signer(current)) && hex(signer(incoming))==offer.cert)
                require(incoming.applicationInfo?.minSdkVersion==24 && Build.VERSION.SDK_INT>=24)
                java.util.zip.ZipFile(stage).use { zip ->
                    val actual=zip.entries().asSequence().filter { it.name.matches(Regex("lib/[^/]+/[^/]+\\.so")) }.map { it.name.split('/')[1] }.toSet()
                    require(actual==offer.abis && (actual.isEmpty() || Build.SUPPORTED_ABIS.any { it in actual }))
                }
                op.check()
                op.check()
                val params=PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
                params.setAppPackageName(activity.packageName)
                params.setSize(offer.size)
                if(Build.VERSION.SDK_INT>=31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
                val installer=pm.packageInstaller
                val id=synchronized(ProcessUpdateAuthority.lock) {
                    require(ProcessUpdateAuthority.gate.owns(op) && ProcessUpdateAuthority.lease(activity)==null && ProcessUpdateAuthority.reservation(activity)==null)
                    val baseline=installer.mySessions.filter { it.appPackageName==activity.packageName }.map { it.sessionId }.toSet()
                    val reserve=UpdateSessionAuthority.Reservation(offer.code,baseline)
                    ProcessUpdateAuthority.reserve(activity,reserve)
                    ProcessUpdateAuthority.gate.createDurably(
                        create={ installer.createSession(params) },
                        persist={ id -> ProcessUpdateAuthority.write(activity,UpdateSessionAuthority.Lease(id,offer.code,"copying")) },
                        abandon={ id -> installer.abandonSession(id); installer.mySessions.none { it.sessionId==id } },
                        noNewSession={ installer.mySessions.filter { it.appPackageName==activity.packageName }.map { it.sessionId }.toSet()==baseline },
                        clear={ id ->
                            if(id!=null && ProcessUpdateAuthority.gate.matches(ProcessUpdateAuthority.lease(activity),id,offer.code))
                                ProcessUpdateAuthority.clearExact(activity,id,offer.code)
                            else ProcessUpdateAuthority.clearReservation(activity,reserve)
                        }
                    )
                }
                try {
                    installer.openSession(id).use { session ->
                        stage.inputStream().use { input ->
                            session.openWrite("base.apk",0,offer.size).use { output ->
                                val buf=ByteArray(32768)
                                while(true) { op.check(); val n=input.read(buf); if(n<0)break; output.write(buf,0,n) }
                                session.fsync(output)
                            }
                        }
                        op.check()
                        val callback=Intent(activity,AndroidInstallReceipt::class.java).setAction(AndroidInstallReceipt.ACTION).putExtra("ownedSession",id).putExtra("ownedTarget",offer.code)
                        val flags=PendingIntent.FLAG_UPDATE_CURRENT or if(Build.VERSION.SDK_INT>=31) PendingIntent.FLAG_MUTABLE else 0
                        val sender=PendingIntent.getBroadcast(activity,id,callback,flags).intentSender
                        synchronized(ProcessUpdateAuthority.lock) {
                            require(ProcessUpdateAuthority.gate.owns(op) && ProcessUpdateAuthority.gate.matches(ProcessUpdateAuthority.lease(activity),id,offer.code))
                            op.check()
                            ProcessUpdateAuthority.write(activity,UpdateSessionAuthority.Lease(id,offer.code,"committed"))
                            session.commit(sender)
                        }
                    }
                    id
                } catch(error:Throwable) {
                    synchronized(ProcessUpdateAuthority.lock) {
                        if(ProcessUpdateAuthority.gate.matches(ProcessUpdateAuthority.lease(activity),id,offer.code)) {
                            val abandoned=runCatching { installer.abandonSession(id); installer.mySessions.none { it.sessionId==id } }.getOrDefault(false)
                            if(abandoned) ProcessUpdateAuthority.clearExact(activity,id,offer.code)
                        }
                    }
                    throw error
                } finally { stage.delete() }
            }
            pending?.delete()
            activity.runOnUiThread {
                val confirmationPresented=finish(op)
                if(!active())return@runOnUiThread
                progress.dismiss()
                result.onSuccess { if(!confirmationPresented && !confirmationShowing) message("Android owns the verified update. Return to this screen for its confirmation when available. The installed version is not yet confirmed.") }
                    .onFailure { message(if(ProcessUpdateAuthority.lease(activity)!=null || ProcessUpdateAuthority.reservation(activity)!=null) "Android update recovery is pending. No new installation was confirmed. Check for updates again to recover safely." else if(op.cancelled.get())"Download cancelled. Try again when ready." else "Download or package verification failed. Check connectivity and free storage, then retry. No update was installed.") }
            }
        }
    }
    private fun <T> fetch(op: Operation, initial: String, consume: (java.io.InputStream)->T): T {
        val duration=if(initial.contains("latest/download/")) 20L else 480L
        val deadline=watchdog.schedule({ op.cancel() },duration,java.util.concurrent.TimeUnit.SECONDS)
        try {
        var address=initial
        repeat(5) {
            op.check(); require(SignedAndroidUpdate.trusted(address))
            val c=URL(address).openConnection(Proxy.NO_PROXY) as HttpsURLConnection
            c.connectTimeout=8000; c.readTimeout=10000; c.instanceFollowRedirects=false
            op.connection.set(c)
            if(op.cancelled.get() || closed.get()) { op.connection.getAndSet(null)?.disconnect(); op.check(); require(!closed.get()) }
            try {
                val status=c.responseCode
                if(status in listOf(301,302,303,307,308)) {
                    address=URL(URL(address),c.getHeaderField("Location") ?: error("Missing redirect")).toString()
                } else {
                    require(status==200)
                    return c.inputStream.use(consume)
                }
            } finally { op.connection.compareAndSet(c,null); c.disconnect() }
        }
        error("Too many redirects")
        } finally { deadline.cancel(false) }
    }
    fun close() { onPause(); closed.set(true); operation.get()?.cancel(); worker.shutdown(); watchdog.shutdownNow() }
}

/** Explicit non-exported callback; only the owned PackageInstaller session can advance it. */
class AndroidInstallReceipt : BroadcastReceiver() {
    companion object {
        const val ACTION="io.github.millsydotdev.kinora.UPDATE_SESSION"
        const val PREFS="kinora-install-session"
        const val ID="session"
    }
    @Suppress("DEPRECATION")
    override fun onReceive(context: Context, intent: Intent) {
        if(intent.action!=ACTION)return
        val id=intent.getIntExtra("ownedSession",-1)
        val expectedTarget=intent.getLongExtra("ownedTarget",-1)
        synchronized(ProcessUpdateAuthority.lock) {
            val lease=ProcessUpdateAuthority.lease(context)
            if(id<0 || !ProcessUpdateAuthority.gate.matches(lease,id,expectedTarget) || lease?.phase!="committed" ||
                intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID,-1)!=id)return
            val status=intent.getIntExtra(PackageInstaller.EXTRA_STATUS,PackageInstaller.STATUS_FAILURE)
            if(status==PackageInstaller.STATUS_PENDING_USER_ACTION) {
                val confirmation=intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT) ?: return
                val pm=context.packageManager
                val target=pm.resolveActivity(confirmation,PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo ?: return
                val flags=target.applicationInfo.flags
                if(!target.exported || flags and (android.content.pm.ApplicationInfo.FLAG_SYSTEM or android.content.pm.ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)==0 ||
                    pm.checkPermission("android.permission.INSTALL_PACKAGES",target.packageName)!=PackageManager.PERMISSION_GRANTED)return
                confirmation.setClassName(target.packageName,target.name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                val token=PendingIntent.getActivity(context,id,confirmation,PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_CANCEL_CURRENT)
                ProcessUpdateAuthority.confirmation?.intent?.cancel()
                ProcessUpdateAuthority.confirmation=ProcessUpdateAuthority.Confirmation(id,expectedTarget,token)
                ProcessUpdateAuthority.foreground?.get()?.presentConfirmation()
            } else {
                ProcessUpdateAuthority.clearExact(context,id,expectedTarget,status)
            }
        }
    }
}
