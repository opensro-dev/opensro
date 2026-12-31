/*
===========================================================================

skilljobs_store_test.go - a running scroll buff is durable from its cast

The #4490 audit (U20-12) could not pin when a timed job reaches the store:
at cast, per save, or only at logout. These tests compose the production
authority (real store, production door wiring) and reboot WITHOUT any
logout or teardown, so the file alone must carry the buff: the job row at
cast, and its time left after a periodic online checkpoint.

===========================================================================
*/
package action

import (
	"path/filepath"
	"testing"
	"time"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

const (
	// timedJobScrollDurationMs is the synthetic speed scroll's authored
	// duration: one hour, as in the shipped lifecycle test.
	timedJobScrollDurationMs = 3_600_000
	// timedJobScrollAdvance is the online time between the cast and the
	// crash: two 300-second checkpoint intervals.
	timedJobScrollAdvance = 600 * time.Second
	// timedJobScrollRemainingAfterAdvance is the durable time left after
	// that advance: 3_600_000 - 600_000, whole seconds as jobs store.
	timedJobScrollRemainingAfterAdvance = 3_000_000
	// timedJobScrollSlot is the bag slot the seeded scroll stack sits in.
	timedJobScrollSlot = 21
)

// timedJobStoreWorld is one store-backed runtime composition for the
// timed-job durability tests, mirroring door_persistence_test.go.
type timedJobStoreWorld struct {
	rt        *Runtime
	authority *store.Store
	clock     *fakeClock
	character *enterworld.Character
	dir       string
}

/*
================
openTimedJobStoreWorld

Opens (or reopens) the authority store in dir and wires a Runtime whose
doors commit through it, as cmd/services wiring does. A non-nil seed
installs as a new record only when the store holds no character yet; on a
reopen the character comes back from the file, never from the seed.
================
*/
func openTimedJobStoreWorld(t *testing.T, dir string, seed *enterworld.Character) *timedJobStoreWorld {
	t.Helper()
	authority, err := store.Open(dir, store.Options{DefaultSkills: doorSkillSeeder})
	if err != nil {
		t.Fatalf("store.Open(%s): %v", dir, err)
	}
	t.Cleanup(authority.Close)
	existing := authority.Characters().CharactersForDivision(testDivision)
	if len(existing) == 0 && seed != nil {
		if err := authority.CreateCharacter(testDivision, "test-account", seed); err != nil {
			t.Fatalf("CreateCharacter: %v", err)
		}
		existing = authority.Characters().CharactersForDivision(testDivision)
	}
	ref := &enterworld.ItemRef{
		RefObjID: 90001, Codename: "SYN_TIMED_SCROLL", TypeIDs: [4]int64{3, 3, 13, 2},
		AssociatedSkillCodename: "SYN_TIMED_EFFECT", Country: 3,
		NativeFields: enterworld.NewNativeFields(map[string]float64{"canUse": 1}),
	}
	skills := namedMovementSkills{staticSkillSource{100: {
		ID: 100, Group: 7, EffectDurationMs: timedJobScrollDurationMs, SpawnToken: true,
		RequiredWeaponKinds: [2]uint8{0xff, 0xff},
		MovementModifier:    enterworld.SkillMovementModifier{Present: true, Supported: true, Persistent: true, Percent: 50},
	}}, "SYN_TIMED_EFFECT"}
	deps := &enterworld.Deps{
		Characters: authority.Characters(),
		Items:      staticItemSource{ref.Codename: ref},
		Skills:     skills,
	}
	deps.MutateCharacter = authority.MutateCharacter
	deps.UpdateCharacter = authority.UpdateCharacter
	deps.UpdateCharacterDeferred = authority.UpdateCharacterDeferred
	deps.ReadCharacter = func(_ string, read func()) { authority.ReadState(read) }
	rt := NewRuntime(deps, nil)
	clock := &fakeClock{now: time.UnixMilli(1_000_000)}
	rt.Now = clock.Now
	authority.AttachGround(rt.Ground)
	rt.Ground.Restore(authority.GroundSnapshotForRestore())
	var character *enterworld.Character
	if len(existing) > 0 {
		character = existing[0]
	}
	return &timedJobStoreWorld{rt: rt, authority: authority, clock: clock, character: character, dir: dir}
}

/*
================
rebootWithoutLogout

The crash the audit names: a fresh composition hydrated from the
directory alone. No ForgetCharacter, no teardown checkpoint, no restore
ran on the outgoing runtime - whatever the file does not hold is lost.
================
*/
func (w *timedJobStoreWorld) rebootWithoutLogout(t *testing.T) *timedJobStoreWorld {
	t.Helper()
	w.authority.Close()
	return openTimedJobStoreWorld(t, w.dir, nil)
}

/*
================
timedJobScrollSeed
================
*/
func timedJobScrollSeed() *enterworld.Character {
	seed := testCharacter()
	seed.MissionInventory = append(seed.MissionInventory, enterworld.InventoryRow{
		Slot: timedJobScrollSlot, RefObjID: 90001, Codename: "SYN_TIMED_SCROLL",
		TypeFlags: wire.PackTypeFlags(3, 3, 13, 2), StackCount: 2,
	})
	return seed
}

/*
================
useTimedJobScroll
================
*/
func (w *timedJobStoreWorld) useTimedJobScroll(t *testing.T) {
	t.Helper()
	row := bagRowByCodename(w.character, "SYN_TIMED_SCROLL")
	if row == nil {
		t.Fatal("seeded scroll missing")
	}
	flags := row.TypeFlags
	result := w.rt.HandleItemUse(testDivision, w.character, []byte{timedJobScrollSlot, byte(flags), byte(flags >> 8)})
	if len(result.Frames) == 0 || len(result.Frames[0].Payload) == 0 || result.Frames[0].Payload[0] != 1 {
		t.Fatalf("scroll use refused: %+v", result)
	}
}

/*
================
wantOneTimedJob
================
*/
func wantOneTimedJob(t *testing.T, jobs []domain.TimedSkillJob, remainingMs uint32) {
	t.Helper()
	if len(jobs) != 1 || jobs[0].SkillID != 100 || jobs[0].Token == 0 || jobs[0].RemainingMs != remainingMs {
		t.Fatalf("timed jobs = %+v, want one durable job with %d ms left", jobs, remainingMs)
	}
}

/*
================
TestTimedJobScrollSurvivesCrashWithoutLogout

A scroll buff running when the process dies must come back from the
character record alone: written when the buff starts (not at logout),
with the time left a periodic online checkpoint saved.
================
*/
func TestTimedJobScrollSurvivesCrashWithoutLogout(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "authority")
	w := openTimedJobStoreWorld(t, dir, timedJobScrollSeed())
	w.useTimedJobScroll(t)
	wantOneTimedJob(t, w.character.TimedSkillJobs, timedJobScrollDurationMs)

	// Crash before any periodic checkpoint or logout: the cast itself
	// must already be durable.
	w = w.rebootWithoutLogout(t)
	wantOneTimedJob(t, w.character.TimedSkillJobs, timedJobScrollDurationMs)
	if row := bagRowByCodename(w.character, "SYN_TIMED_SCROLL"); row == nil || row.StackCount != 1 {
		t.Fatalf("scroll stack after crash = %+v, want the spent stack of 1", row)
	}
	w.rt.RestoreTimedSkillJobs(testDivision, w.character.Name)
	if rows := w.rt.EntrySkills(testDivision, w.character.Name); len(rows) != 1 {
		t.Fatalf("entry skills after crash = %+v, want the restored buff", rows)
	}

	// Ten online minutes pass; the periodic checkpoint (each 300 online
	// seconds, as the lifecycle tick runs it) saves the time left. A
	// second crash must recover that checkpoint, not the cast's hour.
	w.clock.Advance(timedJobScrollAdvance)
	w.authority.BeginTickBatch()
	w.rt.checkpointOnlineSkillJobs(w.clock.NowMs())
	stats := w.authority.FlushTickBatch()
	if stats.Err != nil {
		t.Fatalf("checkpoint commit: %v", stats.Err)
	}
	w = w.rebootWithoutLogout(t)
	wantOneTimedJob(t, w.character.TimedSkillJobs, timedJobScrollRemainingAfterAdvance)
	w.rt.RestoreTimedSkillJobs(testDivision, w.character.Name)
	rows := w.rt.EntrySkills(testDivision, w.character.Name)
	if len(rows) != 1 || rows[0].Remaining == nil || *rows[0].Remaining != timedJobScrollRemainingAfterAdvance {
		t.Fatalf("entry skills after second crash = %+v, want %d ms left", rows, timedJobScrollRemainingAfterAdvance)
	}
}
