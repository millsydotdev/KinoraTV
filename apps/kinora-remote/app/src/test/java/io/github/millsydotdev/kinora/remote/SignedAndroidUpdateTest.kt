package io.github.millsydotdev.kinora.remote
import io.github.millsydotdev.kinora.update.SignedAndroidUpdate
import io.github.millsydotdev.kinora.update.DirectAndroidUpdater
import io.github.millsydotdev.kinora.update.UpdateSessionAuthority
import org.junit.Assert.*
import org.junit.Test

class SignedAndroidUpdateTest {
    private val id="io.github.millsydotdev.kinora.remote"
    private val hash="a".repeat(64)
    private fun payload()=listOf("KINORA-ANDROID-UPDATE-1",id,"0.7.1","701","10000",hash,"KinoraRemote_0.7.1_android.apk","direct","24","none",hash,"").joinToString("\n")
    @Test fun exactIdentityAndVersionCode() {
        val offer=SignedAndroidUpdate.parse(payload(),id,"KinoraRemote",100)
        assertEquals(701L,offer.code)
        assertEquals(10000L,offer.size)
    }
    @Test fun refusedManifestMetadata() {
        for (invalid in listOf(payload().replace("direct","store"),payload().replace("701","700"),payload().replace("10000","0"),payload().replace("none","x86"),payload().replace(id,"io.github.millsydotdev.kinora"))) {
            assertTrue(runCatching { SignedAndroidUpdate.parse(invalid,id,"KinoraRemote",100) }.isFailure)
        }
    }
    @Test fun oldCancellationCannotCancelNewOperation() {
        val old=DirectAndroidUpdater.Operation()
        val next=DirectAndroidUpdater.Operation()
        old.cancel()
        assertTrue(runCatching { old.check() }.isFailure)
        next.check()
        assertFalse(next.cancelled.get())
    }
    @Test fun recreatedActivityCannotCancelActiveCopyAndStaleCallbackCannotMatchReplacement() {
        val gate=UpdateSessionAuthority()
        val old=Any(); val recreated=Any()
        val copying=UpdateSessionAuthority.Lease(42,701,"copying")
        assertTrue(gate.begin(old)); assertFalse(gate.begin(recreated))
        assertFalse(gate.canRecover(copying,42,701))
        gate.finish(recreated)
        assertFalse(gate.idle())
        gate.finish(old)
        assertTrue(gate.canRecover(copying,42,701))
        assertTrue(gate.begin(recreated))
        val replacement=UpdateSessionAuthority.Lease(43,702,"committed")
        assertFalse(gate.matches(replacement,42,701))
        assertFalse(gate.matches(replacement,43,701))
        assertTrue(gate.matches(replacement,43,702))
        assertFalse(gate.canRecover(replacement,43,702))
        gate.finish(recreated)
        assertTrue(gate.canRecover(replacement,43,702))
    }
    @Test fun reservationReconciliationExcludesPreexistingSessions() {
        val gate=UpdateSessionAuthority()
        val reservation=UpdateSessionAuthority.Reservation(701,setOf(9,10))
        assertEquals(emptySet<Int>(),gate.unmatched(reservation,setOf(9,10)))
        assertEquals(setOf(42),gate.unmatched(reservation,setOf(9,10,42)))
        assertEquals(setOf(42,43),gate.unmatched(reservation,setOf(9,42,43)))
    }
    @Test fun failedDurableLeaseAbandonsOnlyExactCreatedSession() {
        val gate=UpdateSessionAuthority()
        val calls=mutableListOf<String>()
        val failed=runCatching { gate.createDurably(
            create={calls.add("create");42},
            persist={calls.add("persist:$it");error("disk failure")},
            abandon={calls.add("abandon:$it");true},
            noNewSession={error("not needed")},
            clear={calls.add("clear:$it");true}
        ) }
        assertTrue(failed.isFailure)
        assertEquals(listOf("create","persist:42","abandon:42","clear:42"),calls)
    }
    @Test fun failedAbandonRetainsDurableRecoveryAndFailedClearIsNotSuccess() {
        val gate=UpdateSessionAuthority()
        var cleared=false
        val abandoned=runCatching { gate.createDurably(
            create={43},persist={error("disk failure")},abandon={false},noNewSession={false},clear={cleared=true;true}
        ) }
        assertTrue(abandoned.isFailure); assertFalse(cleared)
        val clearFailure=runCatching { gate.createDurably(
            create={44},persist={error("disk failure")},abandon={true},noNewSession={false},clear={false}
        ) }
        assertTrue(clearFailure.isFailure)
    }
    @Test fun trustedRedirectPolicy() {
        assertTrue(SignedAndroidUpdate.trusted("https://github.com/millsydotdev/KinoraTV/releases/download/v0.7.1/test.apk"))
        assertFalse(SignedAndroidUpdate.trusted("https://github.com:444/millsydotdev/KinoraTV/releases/test.apk"))
        assertFalse(SignedAndroidUpdate.trusted("https://github.com/else/repo/releases/test.apk"))
        assertFalse(SignedAndroidUpdate.trusted("http://release-assets.githubusercontent.com/test.apk"))
    }
}
