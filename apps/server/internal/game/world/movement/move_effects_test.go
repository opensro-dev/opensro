/*
===========================================================================

move_effects_test.go - an accepted 0x7738 retires move-cancelled effects

The reference move handler retires every effect whose event mask holds
the move bit (and cancels a running job-dress bar) once it accepts a
movement request, whichever path delivered it. These tests drive the
real hub over fake connections and pin that the raw 0x7738 path - a
live command, one held through loading, and so a server-posted move -
runs the RetireMoveEffects hook for an accepted move only, as the
0x0009 predicted path does.

===========================================================================
*/
package movement

import (
	"sync"
	"testing"
	"time"

	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/wait"
	"opensro.online/server/internal/transport"
)

/*
================
moveEffectRetires

Records every RetireMoveEffects call by character name.
================
*/
type moveEffectRetires struct {
	mu    sync.Mutex
	names []string
}

/*
================
moveEffectRetires.retire
================
*/
func (r *moveEffectRetires) retire(_ string, name string, _ int64) {
	r.mu.Lock()
	r.names = append(r.names, name)
	r.mu.Unlock()
}

/*
================
moveEffectRetires.count
================
*/
func (r *moveEffectRetires) count() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return len(r.names)
}

/*
================
nativeMoveBody

One 0x7738 body: a ground click 200 units east of the Europe start.
================
*/
func nativeMoveBody() []byte {
	return predictedPayload(0)[5:]
}

/*
================
newRetireWorld

A guarantee world whose RetireMoveEffects hook records its calls. The
hook is set before any session starts, so the session loop sees it.
================
*/
func newRetireWorld(t *testing.T) (*guaranteeWorld, *moveEffectRetires) {
	t.Helper()
	world := newGuaranteeWorld(t)
	retires := &moveEffectRetires{}
	world.runtime.RetireMoveEffects = retires.retire
	return world, retires
}

/*
================
TestNativeMoveRetiresMoveEffects

A live accepted 0x7738 runs the move event once for the mover; a
refused one (a malformed body) does not.
================
*/
func TestNativeMoveRetiresMoveEffects(t *testing.T) {
	t.Parallel()
	world, retires := newRetireWorld(t)
	conn, _ := world.attach(t)
	world.enterWorld(t, conn)
	world.sendGameReady(t, conn)

	conn.inbound <- transport.Frame{Opcode: simulation.OpClientMovementRequest, Payload: []byte{99}}
	waitQuiescent(t, conn)
	if got := retires.count(); got != 0 {
		t.Fatalf("refused move retired effects %d times, want 0", got)
	}

	conn.inbound <- transport.Frame{Opcode: simulation.OpClientMovementRequest, Payload: nativeMoveBody()}
	wait.Eventually(t, 3*time.Second, "move event", func() bool { return retires.count() == 1 })
	waitQuiescent(t, conn)
	retires.mu.Lock()
	defer retires.mu.Unlock()
	if len(retires.names) != 1 || retires.names[0] != world.character.Name {
		t.Fatalf("retired for %v, want exactly [%s]", retires.names, world.character.Name)
	}
}

/*
================
TestHeldNativeMoveRetiresMoveEffectsAtSceneReady

A 0x7738 held while the scene loads retires nothing until it replays
at scene-ready, and then runs the move event as a live command does.
================
*/
func TestHeldNativeMoveRetiresMoveEffectsAtSceneReady(t *testing.T) {
	t.Parallel()
	world, retires := newRetireWorld(t)
	conn, _ := world.attach(t)
	world.enterWorld(t, conn)

	conn.inbound <- transport.Frame{Opcode: simulation.OpClientMovementRequest, Payload: nativeMoveBody()}
	waitQuiescent(t, conn)
	if got := retires.count(); got != 0 {
		t.Fatalf("held move retired effects %d times before scene-ready, want 0", got)
	}

	world.sendGameReady(t, conn)
	wait.Eventually(t, 3*time.Second, "held move event", func() bool { return retires.count() == 1 })
}
