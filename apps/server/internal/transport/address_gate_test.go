/*
===========================================================================

address_gate_test.go - a listed client address is refused at HELLO

The address gate (SetAddressGate, port-only, not native) is asked with
the bare host of every HELLO, fresh or resuming. A refused HELLO gets BYE
AddressRefused and no session; with no gate installed, the native
posture, every address is admitted.

===========================================================================
*/
package transport

import (
	"testing"
)

/*
================
listedGate

A gate refusing exactly the given hosts, recording every host it saw.
================
*/
func listedGate(seen *[]string, listed ...string) AddressGateFunc {
	refused := map[string]bool{}
	for _, host := range listed {
		refused[host] = true
	}
	return func(host string) bool {
		*seen = append(*seen, host)
		return refused[host]
	}
}

/*
================
wantAddressBye
================
*/
func wantAddressBye(t *testing.T, connection *fakeConn) {
	t.Helper()
	written := connection.written()
	if len(written) != 1 || written[0].Opcode != OpBye ||
		len(written[0].Payload) != 1 || written[0].Payload[0] != ByeReasonAddressRefused {
		t.Fatalf("refused connection frames = %v, want one BYE AddressRefused", written)
	}
}

func TestAddressGateRefusesAListedAddress(t *testing.T) {
	hub := clientHub(t, 0)
	var seen []string
	hub.SetAddressGate(listedGate(&seen, "185.65.134.10"))

	refused, connection := admitAt(t, hub, "185.65.134.10:41000", "one")
	if refused != nil {
		t.Fatal("a listed address was admitted")
	}
	wantAddressBye(t, connection)
	if got := hub.Metrics().AddressRefusals; got != 1 {
		t.Fatalf("address refusals = %d, want 1", got)
	}
	if admitted, _ := admitAt(t, hub, "198.51.100.7:41000", "two"); admitted == nil {
		t.Fatal("an unlisted address was refused")
	}
	if len(seen) != 2 || seen[0] != "185.65.134.10" || seen[1] != "198.51.100.7" {
		t.Fatalf("gate saw %v, want the two bare hosts", seen)
	}
}

func TestAddressGateRefusesAResumeFromAListedAddress(t *testing.T) {
	hub := clientHub(t, 0)
	session, _ := admitAt(t, hub, "198.51.100.7:41000", "one")
	if session == nil {
		t.Fatal("the clean login was refused")
	}
	var seen []string
	hub.SetAddressGate(listedGate(&seen, "185.65.134.10"))

	// The same player reconnects with their resume token after switching
	// a VPN on: the gate must see it before the resume reattaches.
	connection := newFakeConn(false)
	connection.addr = "185.65.134.10:52000"
	connection.inbound <- Frame{Opcode: OpHello, Payload: EncodeHello(Hello{
		AdmissionToken: []byte("one"), ResumeToken: session.resumeToken[:], HasPosition: true,
	})}
	hub.AcceptConn(connection)
	wantAddressBye(t, connection)
}

func TestAddressGateRemovedAdmitsEveryAddress(t *testing.T) {
	hub := clientHub(t, 0)
	var seen []string
	hub.SetAddressGate(listedGate(&seen, "185.65.134.10"))
	hub.SetAddressGate(nil)
	if admitted, _ := admitAt(t, hub, "185.65.134.10:41000", "one"); admitted == nil {
		t.Fatal("a hub without a gate refused an address")
	}
	if len(seen) != 0 || hub.Metrics().AddressRefusals != 0 {
		t.Fatalf("a removed gate was consulted (%v) or counted", seen)
	}
}
