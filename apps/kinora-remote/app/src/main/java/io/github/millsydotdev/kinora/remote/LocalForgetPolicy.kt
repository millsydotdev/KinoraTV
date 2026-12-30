package io.github.millsydotdev.kinora.remote

internal object LocalForgetPolicy {
    const val WARNING = "This only clears the pairing saved on this phone. The TV will continue to trust this Remote until the TV owner revokes it in the TV's trusted-device settings. Revoke it there before switching TVs."

    fun runIfConfirmed(confirmed: Boolean, forget: () -> Unit) {
        if (confirmed) forget()
    }
}
