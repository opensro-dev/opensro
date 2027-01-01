/*
===========================================================================

always_enter_test.go - no saved state keeps a character out of the world

Each test leaves a character in a state one login cannot resume (its world
closed, full or switched off, its membership in another world) and proves the
next login still enters.

===========================================================================
*/
package action

import (
	"fmt"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	lockoutCharacterID int64  = 31
	lockoutFillerGid   uint32 = 900_000 // first object id of the strangers that fill a layer
	lockoutOldSession  uint64 = 1
	lockoutNewSession  uint64 = 2
	// A world no build registers: a port-only dungeon whose switch went off.
	lockoutUnknownWorld instance.DefinitionID = 0x7ffe
)

/*
================
requireEntered

Logs c in and proves its record and its membership name one open world.
================
*/
func requireEntered(t *testing.T, rt *Runtime, c *enterworld.Character, session uint64) instance.ID {
	t.Helper()
	if err := rt.AdmitCharacterSession(testDivision, c.Name, session); err != nil {
		t.Fatalf("locked out: %v", err)
	}
	world := instance.ID(domain.CharacterWorldInstance(c))
	lease, ok := rt.CharacterPopulationLease(testDivision, c.Name, session)
	if !ok || lease.ID != world {
		t.Fatalf("the record names %08x, the membership %08x (held %v)", uint32(world), uint32(lease.ID), ok)
	}
	return world
}

/*
================
TestEveryWorldThatIsNotOpenReturnsItsCharacter

Every world the catalogue knows and one it does not, saved with no return
anchor and with no layer open. Permanent ones open at boot, so there the
saved world itself is entered.
================
*/
func TestEveryWorldThatIsNotOpenReturnsItsCharacter(t *testing.T) {
	definitions := append(instance.Definitions(), instance.Definition{ID: lockoutUnknownWorld, NativeType: 1})
	for _, definition := range definitions {
		t.Run(fmt.Sprint(definition.ID), func(t *testing.T) {
			c := instanceWorldTestCharacter(lockoutCharacterID, "Away")
			rt, _ := newInstanceWorldRuntime(t, c)
			saved := instance.Pack(definition.ID, 1)
			setCharacterWorld(c, saved)
			want := instance.ID(domain.DefaultWorldInstance)
			if definition.NativeType == 0 {
				want = saved
			}
			if got := requireEntered(t, rt, c, lockoutNewSession); got != want {
				t.Fatalf("entered %08x, want %08x", uint32(got), uint32(want))
			}
		})
	}
}

/*
================
TestFullWorldReturnsItsCharacter

The seat of a player whose connection broke was taken before the relog. The
login was refused for as long as the layer stayed full.
================
*/
func TestFullWorldReturnsItsCharacter(t *testing.T) {
	c := instanceWorldTestCharacter(lockoutCharacterID, "SeatTaken")
	rt, _ := newInstanceWorldRuntime(t, c)
	admitInstanceWorldCharacter(t, rt, c, lockoutOldSession, instanceWorldTestStart)
	lease := openInstanceWorldOrFail(t, rt, instanceWorldTestPartyDefinition, 0)
	if status := rt.TransferCharacterToInstance(testDivision, c, lease, instanceWorldTestEntry); status != instance.Success {
		t.Fatal(status)
	}
	rt.ForgetCharacterSession(testDivision, c.Name, lockoutOldSession)
	for gid := lockoutFillerGid; rt.Monsters.AdmitPopulationPC(testDivision, lease, gid, false) == instance.Success; gid++ {
	}
	if got := requireEntered(t, rt, c, lockoutNewSession); got != instance.ID(domain.DefaultWorldInstance) {
		t.Fatalf("entered %08x", uint32(got))
	}
	if c.World.InstanceReturn != nil {
		t.Fatal("the return anchor stayed behind")
	}
}

/*
================
TestMembershipInAnotherWorldFollowsTheRecord

Whatever moves a record without its membership used to refuse every login
until the server stopped.
================
*/
func TestMembershipInAnotherWorldFollowsTheRecord(t *testing.T) {
	c := instanceWorldTestCharacter(lockoutCharacterID, "Split")
	rt, _ := newInstanceWorldRuntime(t, c)
	admitInstanceWorldCharacter(t, rt, c, lockoutOldSession, instanceWorldTestStart)
	lease := openInstanceWorldOrFail(t, rt, instanceWorldTestPartyDefinition, 0)
	if status := rt.TransferCharacterToInstance(testDivision, c, lease, instanceWorldTestEntry); status != instance.Success {
		t.Fatal(status)
	}
	setCharacterWorld(c, instance.ID(domain.DefaultWorldInstance))
	requireEntered(t, rt, c, lockoutNewSession)
	if names := rt.instanceResidentNames(testDivision, lease); len(names) != 0 {
		t.Fatalf("the old layer still holds %v", names)
	}
	if status, _ := rt.Monsters.LeavePopulationPC(testDivision, lease, enterworld.ObjectIDForCharacter(c)); status != instance.NotMember {
		t.Fatalf("the old layer still counts the character: %v", status)
	}
	rt.ForgetCharacterSession(testDivision, c.Name, lockoutOldSession)
	if _, ok := rt.CharacterPopulationLease(testDivision, c.Name, lockoutNewSession); !ok {
		t.Fatal("the old session's close took the new membership")
	}
}

/*
================
TestLeftoverMemberTakesItsOwnSeat

A layer that counts the character although no session admitted it.
================
*/
func TestLeftoverMemberTakesItsOwnSeat(t *testing.T) {
	c := instanceWorldTestCharacter(lockoutCharacterID, "Leftover")
	rt, _ := newInstanceWorldRuntime(t, c)
	rt.Monsters.StartDivision(testDivision)
	lease, _ := rt.Monsters.PopulationLease(testDivision, instance.ID(domain.DefaultWorldInstance))
	if status := rt.Monsters.AdmitPopulationPC(testDivision, lease, enterworld.ObjectIDForCharacter(c), false); status != instance.Success {
		t.Fatal(status)
	}
	requireEntered(t, rt, c, lockoutNewSession)
}

/*
================
TestLeftoverMemberOfAFullWorldTakesItsOwnSeat

A full layer answers with its limit before the membership; the leftover seat
stayed counted and its character went elsewhere.
================
*/
func TestLeftoverMemberOfAFullWorldTakesItsOwnSeat(t *testing.T) {
	c := instanceWorldTestCharacter(lockoutCharacterID, "LeftoverFull")
	rt, _ := newInstanceWorldRuntime(t, c)
	admitInstanceWorldCharacter(t, rt, c, lockoutOldSession, instanceWorldTestStart)
	lease := openInstanceWorldOrFail(t, rt, instanceWorldTestPartyDefinition, 0)
	if status := rt.TransferCharacterToInstance(testDivision, c, lease, instanceWorldTestEntry); status != instance.Success {
		t.Fatal(status)
	}
	rt.characterAdmissions.Delete(simulation.WorldKey(testDivision, c.Name))
	for gid := lockoutFillerGid; rt.Monsters.AdmitPopulationPC(testDivision, lease, gid, false) == instance.Success; gid++ {
	}
	if got := requireEntered(t, rt, c, lockoutNewSession); got != lease.ID {
		t.Fatalf("entered %08x, want its own seat in %08x", uint32(got), uint32(lease.ID))
	}
}

/*
================
TestNameTakenAgainEnters

A deleted character's membership outlived it and its name belongs to another
character now.
================
*/
func TestNameTakenAgainEnters(t *testing.T) {
	first := instanceWorldTestCharacter(lockoutCharacterID, "Reused")
	rt, _ := newInstanceWorldRuntime(t, first)
	requireEntered(t, rt, first, lockoutOldSession)
	first.ID++
	requireEntered(t, rt, first, lockoutNewSession)
	rt.ForgetCharacterSession(testDivision, first.Name, lockoutNewSession)
	if _, held := rt.EntryPopulationLease(testDivision, first.Name); held {
		t.Fatal("the character went back to the deleted one's session")
	}
}

/*
================
TestTownEndsAnInstanceEnteredFromAnotherWorld

The anchor names the fortress world the instance was entered from. A scroll to
town left it standing, and every later instance refused the character.
================
*/
func TestTownEndsAnInstanceEnteredFromAnotherWorld(t *testing.T) {
	c := instanceWorldTestCharacter(lockoutCharacterID, "Scrolled")
	setCharacterWorld(c, instance.Pack(2, 1))
	c.World.InstanceReturn = &domain.InstanceReturnAnchor{PackedInstance: uint32(instance.Pack(2, 1))}
	setCharacterWorld(c, instance.Pack(instanceWorldTestPartyDefinition, 1))
	if c.World.InstanceReturn == nil {
		t.Fatal("entering the instance dropped its way out")
	}
	setCharacterWorld(c, instance.ID(domain.DefaultWorldInstance))
	if c.World.InstanceReturn != nil {
		t.Fatal("the anchor still holds the character inside an instance")
	}
}

/*
================
TestOldMatchKeepsTheNextInstancesReturn

A fighter who left a match and entered an instance before the match noticed
keeps the way out of that instance.
================
*/
func TestOldMatchKeepsTheNextInstancesReturn(t *testing.T) {
	c := instanceWorldTestCharacter(lockoutCharacterID, "Hurried")
	setCharacterWorld(c, instance.Pack(instanceWorldTestPartyDefinition, 1))
	c.World.InstanceReturn = &domain.InstanceReturnAnchor{PackedInstance: domain.DefaultWorldInstance}
	if dropOldReturn(c) || c.World.InstanceReturn == nil {
		t.Fatal("the match took the next instance's anchor")
	}
}

/*
================
TestDeadExitKeepsACharacterThatStays

A replacement that closes before it went live hands the dead character back.
Its record must not move to town while its membership stays where it died.
================
*/
func TestDeadExitKeepsACharacterThatStays(t *testing.T) {
	c := instanceWorldTestCharacter(lockoutCharacterID, "Fallen")
	rt, _ := newInstanceWorldRuntime(t, c)
	setCharacterWorld(c, instance.Pack(2, 1))
	dead := int64(0)
	c.CurrentHP = &dead
	for _, session := range []uint64{lockoutOldSession, lockoutNewSession} {
		requireEntered(t, rt, c, session)
	}
	rt.SettleDeadExitPlace(testDivision, c, lockoutNewSession)
	rt.ForgetCharacterSession(testDivision, c.Name, lockoutNewSession)
	if lease, ok := rt.CharacterPopulationLease(testDivision, c.Name, lockoutOldSession); !ok || uint32(lease.ID) != domain.CharacterWorldInstance(c) {
		t.Fatalf("handed back in %08x with the record in %08x", uint32(lease.ID), domain.CharacterWorldInstance(c))
	}
	rt.SettleDeadExitPlace(testDivision, c, lockoutOldSession)
	if domain.CharacterWorldInstance(c) != domain.DefaultWorldInstance {
		t.Fatal("the last session's close left the dead character in the fortress")
	}
}
