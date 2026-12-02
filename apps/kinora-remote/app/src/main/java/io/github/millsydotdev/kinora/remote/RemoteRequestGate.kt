package io.github.millsydotdev.kinora.remote

import java.util.concurrent.atomic.AtomicBoolean

internal class RemoteRequestGate {
    private val active = AtomicBoolean(false)

    fun tryStart(): Boolean = active.compareAndSet(false, true)

    fun finish() {
        active.set(false)
    }
}
