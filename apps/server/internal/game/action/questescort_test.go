/*
===========================================================================

questescort_test.go - the captured follower's raise, dismissal and retire

The raise stands a band-6 companion beside its captor and walks it
after them; the dismissal retires it; the selected monster a capture
tool acts on is taken where it stands.

===========================================================================
*/
package action

import (
	"encoding/binary"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const capturedFollowerCodename = "CAPTURED_ONE"

/*
================
capturedFollowerFixture

A door runtime whose references carry one captured-band COS, its
owner admitted with a pet session and standing in the world.
================
*/
func capturedFollowerFixture(t *testing.T) (*doorRuntime, *enterworld.CharacterRef) {
	t.Helper()
	d := guildManagerFixture(t)
	refs := testCosSource(testItems())
	ref := &enterworld.CharacterRef{Codename: capturedFollowerCodename, RefObjID: 9920, TidWord: 0x1c6 | domain.CapturedCOSBand<<11,
		Level: 98, MaxHP: 5000, MaxMP: 100, RunSpeed: 60, WalkSpeed: 20, Scale: 100}
	refs.characters[capturedFollowerCodename] = ref
	soldier := &enterworld.CharacterRef{Codename: "SOLDIER_ONE", RefObjID: 9910, TidWord: 0x1c6 | domain.MercenaryBand<<11,
		Level: 1, MaxHP: 100, MaxMP: 50, RunSpeed: 60, WalkSpeed: 20, Scale: 100}
	refs.characters[soldier.Codename] = soldier
	d.rt.deps.(*enterworld.Deps).Items = refs
	d.rt.Now = func() time.Time { return time.Unix(1000, 0) }
	d.rt.BindPetSession(testDivision, d.character, 1)
	owner := simulation.Spawn{RegionID: 0x62a8, X: 500, Z: 500}
	d.rt.Worlds.Update(simulation.WorldKey(testDivision, d.character.Name),
		func() simulation.WorldState { return simulation.SeedWorldState(d.character) },
		func(w *simulation.WorldState) {
			w.Spawn = owner
			w.MoveSegment = nil
			w.Walk = 20
			w.Run = 100
			w.MovementMode = simulation.RunMode
		})
	return d, ref
}

/*
================
TestRaiseAndDismissCapturedFollower
================
*/
func TestRaiseAndDismissCapturedFollower(t *testing.T) {
	d, ref := capturedFollowerFixture(t)
	c := d.character
	// A mercenary-band reference is no captured follower.
	if frames := d.rt.RaiseCapturedFollower(testDivision, c, "SOLDIER_ONE"); frames != nil || c.CapturedCOS != nil {
		t.Fatalf("raise of a foreign band: %v %+v", frames, c.CapturedCOS)
	}
	frames := d.rt.RaiseCapturedFollower(testDivision, c, capturedFollowerCodename)
	if len(frames) != 2 || frames[0].Opcode != wire.OpCosRecordCreate || frames[1].Opcode != wire.OpSingleObjectSpawn {
		t.Fatalf("raise frames: %+v", frames)
	}
	pet := c.CapturedCOS
	if pet == nil || !pet.Summoned || pet.CurrentHP != ref.MaxHP || pet.Codename != capturedFollowerCodename {
		t.Fatalf("captured record: %+v", pet)
	}
	gid, ok := enterworld.PersistentCOSObjectID(c, domain.CapturedCOSBand)
	if !ok || pet.GID != gid {
		t.Fatalf("captured gid: %d want %d", pet.GID, gid)
	}
	if state := d.rt.petSessionFor(testDivision, c.Name, pet.GID); state == nil {
		t.Fatal("the follower has no companion session")
	}
	// One escort at a time: a second raise while it lives refuses.
	if frames := d.rt.RaiseCapturedFollower(testDivision, c, capturedFollowerCodename); frames != nil {
		t.Fatalf("second raise: %+v", frames)
	}
	out := d.rt.DismissCapturedFollower(testDivision, c)
	despawned := false
	for _, frame := range out {
		if frame.Opcode == wire.OpObjectDespawn {
			despawned = true
		}
	}
	if !despawned || c.CapturedCOS != nil {
		t.Fatalf("dismiss: %+v record %+v", out, c.CapturedCOS)
	}
	if frames := d.rt.DismissCapturedFollower(testDivision, c); frames != nil {
		t.Fatalf("second dismiss: %+v", frames)
	}
	// After a dismissal the captor may take another.
	if frames := d.rt.RaiseCapturedFollower(testDivision, c, capturedFollowerCodename); len(frames) != 2 {
		t.Fatalf("raise after dismiss: %+v", frames)
	}
}

/*
================
TestRetireSelectedMonsterTakesTheSelection
================
*/
func TestRetireSelectedMonsterTakesTheSelection(t *testing.T) {
	rt, _, c, target := newCombatTestRuntime(t, 100000)
	if rt.RetireSelectedMonster(testDivision, c) {
		t.Fatal("retired with nothing selected")
	}
	selected := rt.HandleObjectSelect(testDivision, c, binary.LittleEndian.AppendUint32(nil, target.Gid))
	if selected.Refusal != "" || selected.Selected != target.Gid {
		t.Fatalf("select refused: %+v", selected)
	}
	if !rt.RetireSelectedMonster(testDivision, c) {
		t.Fatal("the selection was not retired")
	}
	if _, _, ok := rt.SelectedMonster(testDivision, c); ok {
		t.Fatal("the retired monster still reads as selected")
	}
	if rt.RetireSelectedMonster(testDivision, c) {
		t.Fatal("retired a taken monster twice")
	}
}
