/*
===========================================================================

unique_pairs_test.go - a due field unique is the normal one or a silent pair

Pins SRO_STR_INT_UNIQUES=pairs: the draw, the two copies far apart on the
species' own points, a respawn timer the first kill starts, the other copy
making way for the next spawn, and that no notice and no tracker row ever
tells a pair from the normal unique.

===========================================================================
*/
package simulation

import (
	"encoding/binary"
	"math"
	"testing"
	"time"

	"opensro.online/server/internal/game/world/monster"
)

const (
	pairTestBase = 1
	pairTestSTR  = 2
	pairTestINT  = 3
	// Random words: an even one draws the pair, an odd one the normal unique.
	pairTestPairWord   = 16384
	pairTestNormalWord = 16383
	// pairTestStride is the distance between two spawn points, in regions:
	// 1920 units each, so two points in a row are 5760 apart.
	pairTestStride = 3
	// pairTestDelayMs is strIntConcurrentNest's respawn delay, and
	// pairTestKillMs when a test kills the first copy.
	pairTestDelayMs = 10_000
	pairTestKillMs  = 1000
	// pairTestQuietMs is far past the respawn delay.
	pairTestQuietMs = 60_000
)

/*
================
pairTestWorld

One field unique over the given number of spawn points, its copies, and a
random source that always draws word.
================
*/
func pairTestWorld(t *testing.T, points, stride int, word uint32) *lifecycleWorld {
	t.Helper()
	refs := map[uint32]monster.MonsterRef{
		pairTestBase: strIntConcurrentRef(pairTestBase, monster.UniqueBuildAny),
		pairTestSTR:  strIntConcurrentRef(pairTestSTR, monster.UniqueBuildSTR),
		pairTestINT:  strIntConcurrentRef(pairTestINT, monster.UniqueBuildINT),
	}
	nests := make([]monster.NestRow, points)
	for i := range nests {
		nests[i] = strIntConcurrentNest(pairTestBase, "pair", 10)
		nests[i].UniqueShare = ""
		nests[i].RegionID += uint16(i * stride)
	}
	w := &lifecycleWorld{t: t, now: lifecycleBase}
	w.s = NewMonsterState(monster.TemplateFromParts(refs, nests))
	w.s.SetTimeSource(func() time.Time { return w.now })
	w.s.SetRandomSource(constantWord(word))
	w.s.SetUniquePairs(map[uint32][2]uint32{pairTestBase: {pairTestSTR, pairTestINT}})
	return w
}

/*
================
pairTestLive

The living uniques after the population ran to offsetMs.
================
*/
func pairTestLive(w *lifecycleWorld, offsetMs int64) []monster.Instance {
	w.at(offsetMs)
	return w.s.MaterializedInstances("division")
}

/*
================
pairTestNotices

The kinds of the notices sent since the last call. Each must name the base.
================
*/
func pairTestNotices(w *lifecycleWorld) []uint8 {
	w.t.Helper()
	var kinds []uint8
	for _, frame := range w.s.DrainUniqueNotices("division") {
		kinds = append(kinds, frame.Payload[0])
		if ref := binary.LittleEndian.Uint32(frame.Payload[1:]); ref != pairTestBase {
			w.t.Fatalf("a notice names reference %d, want the base", ref)
		}
	}
	return kinds
}

/*
================
pairTestEmptyHP

The state a last hit leaves: no health, and not yet defeated.
================
*/
func pairTestEmptyHP(w *lifecycleWorld, row monster.Instance) {
	row.CurrentHP = 0
	w.s.divs["division"].instances.set(row.Gid, row)
}

/*
================
pairTestStatus

The tracker's only row, which is the base's.
================
*/
func pairTestStatus(w *lifecycleWorld) UniqueState {
	w.t.Helper()
	rows := w.s.UniqueStates("division")
	if len(rows) != 1 || rows[0].RefObjID != pairTestBase {
		w.t.Fatalf("tracker rows = %+v, want the base's alone", rows)
	}
	return rows[0]
}

/*
================
TestUniquePairSpawnsFarApartAndSilent
================
*/
func TestUniquePairSpawnsFarApartAndSilent(t *testing.T) {
	w := pairTestWorld(t, 3, pairTestStride, pairTestPairWord)
	live := pairTestLive(w, 0)
	if len(live) != 2 || live[0].Ref.UniqueBuild == live[1].Ref.UniqueBuild ||
		live[0].Ref.RefObjID == pairTestBase || live[1].Ref.RefObjID == pairTestBase {
		t.Fatalf("live = %+v, want one STR and one INT copy", live)
	}
	a, b := gridOf(live[0].Spawn), gridOf(live[1].Spawn)
	if d := math.Hypot(a.X-b.X, a.Z-b.Z); d < uniquePairMinimumDistance {
		t.Fatalf("the copies stand %.0f apart, want %d or more", d, uniquePairMinimumDistance)
	}
	if !live[0].NaturalUnique || !live[1].NaturalUnique {
		t.Fatal("a copy of a pair is not a natural field unique")
	}
	if kinds := pairTestNotices(w); len(kinds) != 1 || kinds[0] != uniqueNoticeAppear {
		t.Fatalf("notices %v, want the one appearance", kinds)
	}
	if status := pairTestStatus(w); !status.Alive || len(status.Copies) != 1 {
		t.Fatalf("status = %+v, want one living unique", status)
	}
}

/*
================
pairTestFirstKill

A pair whose given copy was killed one second in, with its notices read.
Returns the copy that is left.
================
*/
func pairTestFirstKill(t *testing.T, first int) (*lifecycleWorld, monster.Instance) {
	t.Helper()
	w := pairTestWorld(t, 3, pairTestStride, pairTestPairWord)
	live := pairTestLive(w, 0)
	pairTestNotices(w)
	w.kill(pairTestKillMs, live[first].Gid)
	if kinds := pairTestNotices(w); len(kinds) != 1 || kinds[0] != uniqueNoticeDeath {
		t.Fatalf("first kill of %d: notices %v, want one death", first, kinds)
	}
	if status := pairTestStatus(w); status.Alive {
		t.Fatalf("after the first kill of %d: status %+v, want it dead", first, status)
	}
	return w, live[1-first]
}

/*
================
pairTestNewPair

The one pair alive now, none of it the old copy, told as one appearance.
================
*/
func pairTestNewPair(w *lifecycleWorld, live []monster.Instance, old uint32) {
	w.t.Helper()
	if len(live) != 2 || live[0].Gid == old || live[1].Gid == old || len(w.s.divs["division"].uniquePairs) != 2 {
		w.t.Fatalf("live = %+v, want a new pair alone", live)
	}
	if kinds := pairTestNotices(w); len(kinds) != 1 || kinds[0] != uniqueNoticeAppear {
		w.t.Fatalf("notices %v, want the one appearance", kinds)
	}
}

/*
================
TestUniquePairFirstKillStartsTheTimer

The species comes back one respawn delay after the first kill, whichever
copy fell, and the copy still standing then leaves untold.
================
*/
func TestUniquePairFirstKillStartsTheTimer(t *testing.T) {
	for first := range 2 {
		w, left := pairTestFirstKill(t, first)
		live := pairTestLive(w, pairTestKillMs+pairTestDelayMs-2000)
		if len(live) != 1 || live[0].Gid != left.Gid || len(pairTestNotices(w)) != 0 {
			t.Fatalf("before the delay: %+v, want the other copy alone", live)
		}
		pairTestNewPair(w, pairTestLive(w, pairTestKillMs+pairTestDelayMs+2000), left.Gid)
	}
}

/*
================
TestUniquePairSecondKillLeavesTheTimerAlone

The other copy's own kill is told and recorded as the base's, and the
species still comes back one delay after the first kill.
================
*/
func TestUniquePairSecondKillLeavesTheTimerAlone(t *testing.T) {
	for first := range 2 {
		w, left := pairTestFirstKill(t, first)
		second := int64(pairTestKillMs + pairTestDelayMs - 2000)
		pairTestLive(w, second)
		pairTestEmptyHP(w, left)
		if ref, told := w.s.RecordUniqueKiller("division", left.Gid, "Hunter", "Hunter"); !told || ref != pairTestBase {
			t.Fatalf("the second kill is recorded as %d (%v), want the base", ref, told)
		}
		w.kill(second, left.Gid)
		if kinds := pairTestNotices(w); len(kinds) != 1 || kinds[0] != uniqueNoticeDeath {
			t.Fatalf("second kill: notices %v, want one death", kinds)
		}
		pairTestNewPair(w, pairTestLive(w, pairTestKillMs+pairTestDelayMs+2000), left.Gid)
	}
}

/*
================
TestUniquePairFoughtCopyHoldsTheSpawn

A copy in a fight, or killed and not yet settled, keeps the due spawn
waiting. It leaves once its opponent is gone.
================
*/
func TestUniquePairFoughtCopyHoldsTheSpawn(t *testing.T) {
	const hunter = 4242
	w, left := pairTestFirstKill(t, 0)
	fought := left
	fought.Opponents[0].GID = hunter
	for _, held := range []monster.Instance{fought, left} {
		w.s.divs["division"].instances.set(left.Gid, held)
		if held == left {
			pairTestEmptyHP(w, left)
		}
		if live := pairTestLive(w, w.now.Sub(lifecycleBase).Milliseconds()+pairTestQuietMs); len(live) != 1 || live[0].Gid != left.Gid {
			t.Fatalf("a held copy made way: %+v", live)
		}
	}
	w.s.divs["division"].instances.set(left.Gid, left)
	pairTestNewPair(w, pairTestLive(w, w.now.Sub(lifecycleBase).Milliseconds()+pairTestQuietMs), left.Gid)
}

/*
================
TestUniquePairStuckCopyKeepsOneTimer

With the nest hold on, a stuck copy changes nothing, whichever copy is
stuck and whichever falls first.
================
*/
func TestUniquePairStuckCopyKeepsOneTimer(t *testing.T) {
	t.Setenv(EnvUniqueHoldsNest, "on")
	for order := range 4 {
		stuck, first := order/2, order%2
		w := pairTestWorld(t, 3, pairTestStride, pairTestPairWord)
		live := pairTestLive(w, 0)
		pairTestNotices(w)
		w.s.detachNestLocked(w.s.divs["division"], live[stuck].Gid, 0)
		if now := pairTestLive(w, pairTestQuietMs); len(now) != 2 {
			t.Fatalf("stuck %d: %+v, want the pair alone", stuck, now)
		}
		w.kill(pairTestQuietMs, live[first].Gid)
		w.kill(pairTestQuietMs, live[1-first].Gid)
		pairTestNotices(w)
		pairTestNewPair(w, pairTestLive(w, pairTestQuietMs+pairTestDelayMs+2000), live[1-first].Gid)
	}
}

/*
================
TestUniquePairFallsBackToTheNormalUnique

The normal unique spawns when the draw says so, when the species has no
second point far enough away, and when the switch is off.
================
*/
func TestUniquePairFallsBackToTheNormalUnique(t *testing.T) {
	near := pairTestWorld(t, 3, 1, pairTestPairWord)
	off := pairTestWorld(t, 3, pairTestStride, pairTestPairWord)
	off.s.SetUniquePairs(nil)
	for name, w := range map[string]*lifecycleWorld{
		"draw": pairTestWorld(t, 3, pairTestStride, pairTestNormalWord),
		"near": near, "one point": pairTestWorld(t, 1, pairTestStride, pairTestPairWord), "off": off,
	} {
		live := pairTestLive(w, 0)
		if len(live) != 1 || live[0].Ref.RefObjID != pairTestBase {
			t.Errorf("%s: live = %+v, want the normal unique alone", name, live)
			continue
		}
		if kinds := pairTestNotices(w); len(kinds) != 1 || !pairTestStatus(w).Alive {
			t.Errorf("%s: notices %v, want one appearance", name, kinds)
		}
	}
}
