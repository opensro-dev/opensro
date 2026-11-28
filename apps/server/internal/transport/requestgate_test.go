/*
===========================================================================

requestgate_test.go - a consumed request never reaches its handler

===========================================================================
*/
package transport

import "testing"

// gatedOpcode is the request the gate tests route.
const gatedOpcode uint16 = 0x706D

/*
================
TestRequestGateConsumesBeforeTheHandler

A request the gate consumes never runs its handler; one it passes, or
any request with no gate installed, does.
================
*/
func TestRequestGateConsumesBeforeTheHandler(t *testing.T) {
	hub, s, _ := limitedSession(t, rlCfg(1000, 1000))
	handled := 0
	hub.Handle(gatedOpcode, func(*Session, uint16, []byte) { handled++ })
	consume := true
	hub.SetRequestGate(func(_ *Session, opcode uint16, _ []byte) bool { return consume && opcode == gatedOpcode })

	hub.dispatch(s, Frame{Opcode: gatedOpcode})
	if handled != 0 {
		t.Fatal("a consumed request reached its handler")
	}
	consume = false
	hub.dispatch(s, Frame{Opcode: gatedOpcode})
	if handled != 1 {
		t.Fatalf("a passed request ran its handler %d times, want once", handled)
	}
	hub.SetRequestGate(nil)
	hub.dispatch(s, Frame{Opcode: gatedOpcode})
	if handled != 2 {
		t.Fatalf("with no gate the handler ran %d times, want twice", handled)
	}
}
