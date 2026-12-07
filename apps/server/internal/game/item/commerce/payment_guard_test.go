/*
===========================================================================

payment_guard_test.go - the closed payment-kind set (#5860)

Port-only rewards pay Activity Honor (PaymentHonor via honor.Engine),
never a new payment kind (owner 2026-12-07): the Devil's Spirit token
kind (64) folded into honor, and the Battle Arena coin (128) stays as
the one native-shaped exception (its settlement #5863). This test pins
the set PaymentKinds names. A new kind here is a new currency: it needs
a recorded owner decision on its issue first.

===========================================================================
*/
package commerce

import (
	"slices"
	"testing"
)

/*
================
TestPaymentKindsAreTheClosedSet

gold 1, silk 2, gift silk 4, guild points 8, silk points 16, honor 32,
arena coin 128 — and nothing else, ever, without an owner decision.
Each kind must also be admitted by exactly the catalogue side that owns
it, so the canonical list cannot drift from the admission predicates.
================
*/
func TestPaymentKindsAreTheClosedSet(t *testing.T) {
	want := []uint8{1, 2, 4, 8, 16, 32, 128}
	got := PaymentKinds()
	if !slices.Equal(got, want) {
		t.Fatalf("payment kinds %v, want the closed set %v: a new payment kind is a new currency and needs a recorded owner decision (#5860)", got, want)
	}
	for _, kind := range got {
		admitted := mallDevice(uint64(kind)) || npcShopDevice(uint64(kind)) || kind == PaymentArenaCoin
		if !admitted {
			t.Fatalf("payment kind %d is named by PaymentKinds but admitted by no catalogue", kind)
		}
	}
	if npcShopDevice(uint64(PaymentArenaCoin)) || mallDevice(uint64(PaymentArenaCoin)) {
		t.Fatal("the arena coin rides the arena store's own row, never a device split")
	}
}
