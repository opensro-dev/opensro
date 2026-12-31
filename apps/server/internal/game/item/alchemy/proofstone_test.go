/*
===========================================================================

proofstone_test.go - the Magic Proof Stone save in the reinforce lane

The fixtures replay destruction outcomes against a degree-12 weapon:
a stone whose first parameter names the weapon's class answers the
destruction, an Immortal charge is spent before any stone, and a
stone of another class or a failure that never rolled destruction
leaves the bag untouched.

===========================================================================
*/

package alchemy

import (
	"testing"

	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

// proofClass is the class the fixture weapon carries (the twelfth
// degree's first class, the one a 34-parameter stone covers).
const proofClass = 34

/*
================
proofFixture

The reinforce fixture with its weapon moved to proofClass, plus one
proof-stone stack of the given parameter, quantity and bag slot.
================
*/
func proofFixture(param uint32, quantity uint16, slot uint8) (*Catalog, []inventory.Item) {
	c, items := fixture()
	weapon := c.Items["weapon"]
	weapon.Class = proofClass
	c.Items["weapon"] = weapon
	c.Items["proof"] = Reference{ID: 9, Name: "proof", Flags: wire.PackTypeFlags(3, 3, 10, 8), Params: [5]uint32{param}}
	stone := c.Items["proof"]
	items = append(items, inventory.Item{Slot: slot, RefObjID: stone.ID, Codename: "proof", TypeFlags: stone.Flags, Quantity: quantity})
	return c, items
}

/*
================
quantityAt
================
*/
func quantityAt(r Outcome, slot uint8) (uint16, bool) {
	for _, item := range r.Items {
		if item.Slot == slot {
			return item.Quantity, true
		}
	}
	return 0, false
}

/*
================
plusAt
================
*/
func plusAt(r Outcome, slot uint8) (uint8, bool) {
	for _, item := range r.Items {
		if item.Slot == slot {
			return item.Plus, true
		}
	}
	return 0, false
}

/*
================
TestProofStoneSavesADestructionOutcome
================
*/
func TestProofStoneSavesADestructionOutcome(t *testing.T) {
	c, items := proofFixture(proofClass, 2, 20)
	items[0].Plus = 5
	r, err := c.Reinforce(items, []uint8{13, 14}, ReinforceBonus{}, sequence(t, 99, 49))
	if err != nil {
		t.Fatal(err)
	}
	if r.Success || r.Destroyed || !r.ProofSaved || r.ImmortalSaved {
		t.Fatalf("outcome %+v", r)
	}
	if plus, ok := plusAt(r, 13); !ok || plus != 4 {
		t.Fatalf("kept target plus %d (present %v), want +4", plus, ok)
	}
	if quantity, ok := quantityAt(r, 20); !ok || quantity != 1 {
		t.Fatalf("stone quantity %d (present %v), want one of two spent", quantity, ok)
	}
}

/*
================
TestProofStoneYieldsToImmortal
================
*/
func TestProofStoneYieldsToImmortal(t *testing.T) {
	c, items := proofFixture(proofClass, 2, 20)
	items[0].Plus = 5
	items[0].MagicOptions = []uint64{1<<32 | 2}
	r, err := c.Reinforce(items, []uint8{13, 14}, ReinforceBonus{}, sequence(t, 99, 49))
	if err != nil {
		t.Fatal(err)
	}
	if !r.ImmortalSaved || r.ProofSaved || r.Destroyed {
		t.Fatalf("outcome %+v", r)
	}
	if quantity, ok := quantityAt(r, 20); !ok || quantity != 2 {
		t.Fatalf("stone quantity %d (present %v), want the stack untouched", quantity, ok)
	}
	if plus, ok := plusAt(r, 13); !ok || plus != 0 {
		t.Fatalf("kept target plus %d (present %v), want the failure reset to +0", plus, ok)
	}
}

/*
================
TestProofStoneOfAnotherClassDoesNotSave
================
*/
func TestProofStoneOfAnotherClassDoesNotSave(t *testing.T) {
	c, items := proofFixture(proofClass+1, 2, 20)
	items[0].Plus = 5
	r, err := c.Reinforce(items, []uint8{13, 14}, ReinforceBonus{}, sequence(t, 99, 49))
	if err != nil {
		t.Fatal(err)
	}
	if !r.Destroyed || r.ProofSaved {
		t.Fatalf("outcome %+v", r)
	}
	if _, ok := plusAt(r, 13); ok {
		t.Fatal("destroyed target retained")
	}
	if quantity, ok := quantityAt(r, 20); !ok || quantity != 2 {
		t.Fatalf("stone quantity %d (present %v), want the stack untouched", quantity, ok)
	}
}

/*
================
TestProofStoneIsSpentWhole
================
*/
func TestProofStoneIsSpentWhole(t *testing.T) {
	c, items := proofFixture(proofClass, 1, 20)
	items[0].Plus = 5
	r, err := c.Reinforce(items, []uint8{13, 14}, ReinforceBonus{}, sequence(t, 99, 49))
	if err != nil {
		t.Fatal(err)
	}
	if !r.ProofSaved {
		t.Fatalf("outcome %+v", r)
	}
	if _, ok := quantityAt(r, 20); ok {
		t.Fatal("spent stone retained in the outcome")
	}
}

/*
================
TestProofStoneWaitsForDestruction

A failure whose second draw lands on the curse side never consults
the stone.
================
*/
func TestProofStoneWaitsForDestruction(t *testing.T) {
	c, items := proofFixture(proofClass, 2, 20)
	items[0].Plus = 5
	r, err := c.Reinforce(items, []uint8{13, 14}, ReinforceBonus{}, sequence(t, 99, 50, 0))
	if err != nil {
		t.Fatal(err)
	}
	if r.Destroyed || r.ProofSaved {
		t.Fatalf("outcome %+v", r)
	}
	if quantity, ok := quantityAt(r, 20); !ok || quantity != 2 {
		t.Fatalf("stone quantity %d (present %v), want the stack untouched", quantity, ok)
	}
	if plus, ok := plusAt(r, 13); !ok || plus != 0 {
		t.Fatalf("cursed target plus %d (present %v), want the failure reset to +0", plus, ok)
	}
}

/*
================
TestProofStoneComesFromTheLowestSlot
================
*/
func TestProofStoneComesFromTheLowestSlot(t *testing.T) {
	c, items := proofFixture(proofClass, 3, 25)
	stone := c.Items["proof"]
	items = append(items, inventory.Item{Slot: 20, RefObjID: stone.ID, Codename: "proof", TypeFlags: wire.PackTypeFlags(3, 3, 10, 8), Quantity: 1})
	items[0].Plus = 5
	r, err := c.Reinforce(items, []uint8{13, 14}, ReinforceBonus{}, sequence(t, 99, 49))
	if err != nil {
		t.Fatal(err)
	}
	if !r.ProofSaved {
		t.Fatalf("outcome %+v", r)
	}
	if _, ok := quantityAt(r, 20); ok {
		t.Fatal("lowest-slot stone not the one spent")
	}
	if quantity, ok := quantityAt(r, 25); !ok || quantity != 3 {
		t.Fatalf("higher stone quantity %d (present %v), want the stack untouched", quantity, ok)
	}
}
