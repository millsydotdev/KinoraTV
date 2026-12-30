package io.github.millsydotdev.kinora.remote

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RemoteRequestGateTest {
    @Test fun onlyOneRequestCanBeActiveAndTheGateReopensAfterCompletion() {
        val gate = RemoteRequestGate()
        assertTrue(gate.tryStart())
        assertFalse(gate.tryStart())
        gate.finish()
        assertTrue(gate.tryStart())
    }

    @Test fun destroyedActivityCannotDeliverOrStartRequestCompletions() {
        val gate = RemoteRequestGate()
        assertTrue(gate.tryStart())
        assertTrue(gate.mayDeliverCompletion())

        gate.destroy()
        assertFalse(gate.mayDeliverCompletion())
        assertFalse(gate.tryStart())
    }
}
