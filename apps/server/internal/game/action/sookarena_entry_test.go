/*
===========================================================================
sookarena_entry_test.go - login chest seeds, recovery and legacy probes.
===========================================================================
*/
package action

import (
	"encoding/json"
	"reflect"
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
TestSookEntryChest
================
*/
func TestSookEntryChest(t *testing.T) {
	for _, phase := range []string{"closed", "claimable", "recoverable"} {
		t.Run(phase, func(t *testing.T) {
			c := instanceWorldTestCharacter(11, "LoginChest")
			rt, _ := sookFixture(t, c)
			if phase != "closed" {
				c.SookChest = &domain.ArenaChest{ID: "saved", Stage: 1, Pending: phase == "claimable", Checkpoint: phase == "recoverable", Items: []domain.InventoryRow{chestTestReward()}}
			}
			before := domain.CloneCharacter(c)
			packets := rt.EntryEventFrames(testDivision, c)
			want := 1
			if phase != "closed" {
				want = 2
			}
			if len(packets) != want || packets[len(packets)-1].NativeOpcode != opArenaChest {
				t.Fatalf("login packets = %+v", packets)
			}
			if phase != "closed" && packets[0].NativeOpcode != opCommerceItemReferences {
				t.Fatal("saved reward references must precede the preview")
			}
			var chest arenaProjection
			if err := json.Unmarshal(packets[len(packets)-1].Payload, &chest); err != nil || chest.Phase != phase {
				t.Fatalf("login chest = %+v, error = %v", chest, err)
			}
			legacy := rt.HandleArenaDecision(testDivision, c, []byte{0}).Frames
			if len(legacy) != len(packets) {
				t.Fatal("legacy probe and login seed differ")
			}
			for i, frame := range legacy {
				if frame.Opcode != packets[i].NativeOpcode || !reflect.DeepEqual(frame.Payload, packets[i].Payload) {
					t.Fatal("legacy probe and login seed differ")
				}
			}
			if !reflect.DeepEqual(c, before) {
				t.Fatal("login seed changed saved character state")
			}
		})
	}
}

/*
================
TestSookEntryRecoveredCheckpointIgnoresOldRun
================
*/
func TestSookEntryRecoveredCheckpointIgnoresOldRun(t *testing.T) {
	c := instanceWorldTestCharacter(11, "RecoveredLogin")
	rt, clock := sookFixture(t, c)
	rt.enterSookArena(testDivision, c)
	run := rt.sookRun(testDivision, c)
	run.program.Started = clock.Now().UnixMilli() - 300000
	run.program.StageStarted = run.program.Started
	run.program.Kills = 1
	rt.advanceSookArena(clock.Now().UnixMilli())
	for _, phase := range []string{"checkpoint", "recoverable"} {
		if phase == "recoverable" {
			// Admission may restore town before the old socket/run is retired.
			rt.recoverSookArena(testDivision, c)
		}
		packets := rt.EntryEventFrames(testDivision, domain.CloneCharacter(c))
		var chest arenaProjection
		if err := json.Unmarshal(packets[len(packets)-1].Payload, &chest); err != nil || chest.Phase != phase {
			t.Fatalf("login chest = %+v, want %s, error = %v", chest, phase, err)
		}
	}
}

/*
================
TestSookEmptyChestNeverReopensAtLogin

A run interrupted before its first checkpoint left the door's stage-0
entry chest claimable with nothing in it, and its reward window opened at
every login. Recovery drops it; a chest already stuck that way is dropped
at the next admission; a chest with rows stays claimable.
================
*/
func TestSookEmptyChestNeverReopensAtLogin(t *testing.T) {
	c := instanceWorldTestCharacter(11, "EmptyChestLogin")
	rt, _ := sookFixture(t, c)
	rt.enterSookArena(testDivision, c)
	if c.SookChest == nil || !c.SookArenaActive {
		t.Fatal("entry opened no chest")
	}
	rt.recoverSookArena(testDivision, c)
	if c.SookChest != nil {
		t.Fatalf("recovery kept an empty chest: %+v", c.SookChest)
	}
	packets := rt.EntryEventFrames(testDivision, domain.CloneCharacter(c))
	var chest arenaProjection
	if err := json.Unmarshal(packets[len(packets)-1].Payload, &chest); err != nil || chest.Phase != "closed" {
		t.Fatalf("login chest = %+v, want closed, error = %v", chest, err)
	}

	// The record a run interrupted before this fix left behind.
	c.SookChest = &domain.ArenaChest{ID: "stuck", Pending: true}
	rt.recoverSookArena(testDivision, c)
	if c.SookChest != nil {
		t.Fatalf("admission kept a stuck empty chest: %+v", c.SookChest)
	}

	c.SookChest = &domain.ArenaChest{ID: "rows", Pending: true, GoldPaid: true, Items: []domain.InventoryRow{chestTestReward()}}
	rt.recoverSookArena(testDivision, c)
	if c.SookChest == nil || !c.SookChest.Pending {
		t.Fatal("admission dropped a chest that still holds rows")
	}
	c.SookChest = &domain.ArenaChest{ID: "gold", Stage: 1, Pending: true}
	rt.recoverSookArena(testDivision, c)
	if c.SookChest == nil {
		t.Fatal("admission dropped a chest whose stage gold is unpaid")
	}
}

/*
================
TestSookEntryComposesNoticesAndFlagOff
================
*/
func TestSookEntryComposesNoticesAndFlagOff(t *testing.T) {
	c := instanceWorldTestCharacter(11, "EventLogin")
	rt, _ := waveTestRuntime(t, true)
	want := rt.HalloweenEntryFrames(testDivision, c)
	if len(want) == 0 {
		t.Fatal("fixture needs active event notices")
	}
	if got := rt.EntryEventFrames(testDivision, c); !reflect.DeepEqual(got, want) {
		t.Fatal("arena off changed Halloween notices")
	}
	rt.sookArena = &sookArenaRuntime{}
	got := rt.EntryEventFrames(testDivision, c)
	if len(got) != len(want)+1 || !reflect.DeepEqual(got[:len(want)], want) || got[len(want)].NativeOpcode != opArenaChest {
		t.Fatal("arena login seed replaced event notices")
	}
	if got := rt.EntryEventFrames(testDivision, nil); got != nil {
		t.Fatal("nil character received entry packets")
	}
}

/*
================
TestSookLoginDuringTheRunKeepsIt

A player whose connection broke in the arena logged in again before the old
session ran out. The entry sent the record home but left the membership in
the arena, and the character could not enter again until the server stopped.
================
*/
func TestSookLoginDuringTheRunKeepsIt(t *testing.T) {
	const broken, replacement, later uint64 = 1, 2, 3
	closes := map[string][2]uint64{"broken first": {broken, replacement}, "replacement first": {replacement, broken}}
	for name, order := range closes {
		t.Run(name, func(t *testing.T) {
			c := instanceWorldTestCharacter(11, "Reconnected")
			rt, _ := sookFixture(t, c)
			rt.enterSookArena(testDivision, c)
			run := rt.sookRun(testDivision, c)
			if run == nil {
				t.Fatal("entry")
			}
			if err := rt.AdmitCharacterSession(testDivision, c.Name, replacement); err != nil {
				t.Fatal(err)
			}
			rt.ForgetCharacterSession(testDivision, c.Name, order[0])
			if lease, ok := rt.CharacterPopulationLease(testDivision, c.Name, order[1]); !ok || lease != run.lease || rt.sookRun(testDivision, c) != run {
				t.Fatal("the login lost the run")
			}
			rt.ForgetCharacterSession(testDivision, c.Name, order[1])
			if c.SookArenaActive || domain.CharacterWorldInstance(c) != domain.DefaultWorldInstance {
				t.Fatal("the last session's close did not end the run")
			}
			if err := rt.AdmitCharacterSession(testDivision, c.Name, later); err != nil {
				t.Fatal(err)
			}
		})
	}
}
