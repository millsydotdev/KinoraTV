package io.github.millsydotdev.kinora.remote

import java.util.concurrent.atomic.AtomicBoolean

internal class RemoteRequestGate {
    private val active = AtomicBoolean(false)
    private val destroyed = AtomicBoolean(false)

    fun tryStart(): Boolean = !destroyed.get() && active.compareAndSet(false, true)

    fun mayDeliverCompletion(): Boolean = !destroyed.get()

    fun finish() {
        active.set(false)
    }

    fun destroy() {
        destroyed.set(true)
        active.set(false)
    }
}
