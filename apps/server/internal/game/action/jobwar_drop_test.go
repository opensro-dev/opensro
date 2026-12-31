/*
===========================================================================

jobwar_drop_test.go - the Job War caravan's heaps: ring, stack, life

Port-only, not native (SRO_JOB_WAR; owner, 2026-12-01). A load's heaps
fall on a 20-60 unit ring, each a full stack of 40 that the native
pickup loads into one transport slot, and lie on the ground five
minutes; every other trade good keeps its native ring and life.

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/world/simulation"
)

// jobWarTestHeap is a shipped heap: one full stack of the goods.
const jobWarTestHeap = 40

/*
================
TestJobWarHeapsFallOnTheWideRing

A heap drawn at the nearest radius falls 20 units from the caravan and
one at the farthest 60, a full stack of 40 marked goods each; a
monster's drop keeps its native 8-20 ring.
================
*/
func TestJobWarHeapsFallOnTheWideRing(t *testing.T) {
	rt, clock, _, mob := newCombatTestRuntimeMonsterTuned(t, 100000, 1, 0, nil)
	refs, ok := rt.deps.ItemReferences().(staticItemSource)
	if !ok {
		t.Fatal("fixture: item references are not a static source")
	}
	refs[jobWarTestGoods] = jobWarGoodsRef()
	at := simulation.Spawn{RegionID: mob.Spawn.RegionID, X: mob.Spawn.X, Y: mob.Spawn.Y, Z: mob.Spawn.Z}
	for _, c := range []struct {
		roll uint32
		want float64
	}{{0, float64(jobWarScatterMin)}, {32767, float64(jobWarScatterMax)}} {
		rt.Ground = grounditem.NewRegistry()
		rt.DropRoll = constantDropRoll(c.roll)
		if frames := rt.JobWarDropGoods(testDivision, mob.Gid, at, []string{jobWarTestGoods}, jobWarTestHeap, jobWarTestRun, clock.NowMs()); len(frames) == 0 {
			t.Fatal("no drop frames")
		}
		heaps := rt.Ground.AllInPopulation(testDivision, grounditem.Population{})
		if len(heaps) != 1 || heaps[0].StackCount != jobWarTestHeap || heaps[0].TradeOwner != jobwar.Marker(jobWarTestRun) {
			t.Fatalf("roll %d: ground %+v", c.roll, heaps)
		}
		landed := simulation.Spawn{RegionID: heaps[0].Position.RegionID, X: float64(heaps[0].Position.X), Z: float64(heaps[0].Position.Z)}
		if got := simulation.WorldDistance2D(at, landed); got < c.want-0.01 || got > c.want+0.01 {
			t.Fatalf("roll %d: heap %.2f units out, want %.0f", c.roll, got, c.want)
		}
	}
	rt.DropRoll = constantDropRoll(32767)
	native := rt.scatterMonsterDrop(grounditem.Item{}, at, cosCargoRarity)
	landed := simulation.Spawn{RegionID: native.Position.RegionID, X: float64(native.Position.X), Z: float64(native.Position.Z)}
	if got := simulation.WorldDistance2D(at, landed); got > 20.01 {
		t.Fatalf("a native drop fell %.2f units out, past its 20-unit ring", got)
	}
}

/*
================
TestJobWarFullHeapLoadsOneSlot

The native pickup takes a shipped heap whole: a thief with a transport
out loads all 40 goods into one cargo slot, marker kept.
================
*/
func TestJobWarFullHeapLoadsOneSlot(t *testing.T) {
	rt, c := traderFixture(t, true)
	marker := jobwar.Marker(jobWarTestRun)
	spawn := simulation.SeedWorldState(c).Spawn
	heap := rt.Ground.Add(testDivision, grounditem.Item{RefObjID: 2151, Codename: "ITEM_ETC_TRADE_WC_01",
		TypeFlags: wire.PackTypeFlags(3, 3, 8, 1), StackCount: jobWarTestHeap, TradeOwner: marker,
		Position: grounditem.Point{RegionID: spawn.RegionID, X: float32(spawn.X), Z: float32(spawn.Z)}})
	rt.grantPickup(testDivision, simulation.WorldKey(testDivision, c.Name), c, c.Snapshot(), heap, rt.handlerDoors())
	if _, left := rt.Ground.Get(testDivision, heap.Gid); left {
		t.Fatal("the full heap stayed on the ground")
	}
	rows := c.ActiveCOS.Container.Rows
	if len(rows) != 1 || rows[0].StackCount != jobWarTestHeap || rows[0].TradeOwner != marker {
		t.Fatalf("cargo %+v, want one slot of 40 marked goods", rows)
	}
}

/*
================
TestJobWarGoodsLiveFiveMinutes

With the caravan's goods life set to five minutes, a marked heap
despawns five minutes after it fell while an ordinary heap of the same
goods dropped with it keeps its native thirty minutes; with no life set
the marked heap is native too.
================
*/
func TestJobWarGoodsLiveFiveMinutes(t *testing.T) {
	rt, c := traderFixture(t, true)
	ref, ok := rt.deps.ItemReferences().ItemRefByCodename("ITEM_ETC_TRADE_WC_01")
	if !ok || ref == nil {
		t.Fatal("fixture: no goods reference")
	}
	ref.DecayTimeMs = 30 * 60 * 1000
	marker := jobwar.Marker(jobWarTestRun)
	if got := rt.groundLifetime(ref.RefObjID, marker); got != 30*time.Minute {
		t.Fatalf("no life set: marked goods live %v, want the native 30 minutes", got)
	}
	rt.SetJobWarGoodsLifetime(5 * time.Minute)
	if got := rt.groundLifetime(ref.RefObjID, marker); got != 5*time.Minute {
		t.Fatalf("marked goods live %v, want 5 minutes", got)
	}
	if got := rt.groundLifetime(ref.RefObjID, c.Job.Alias); got != 30*time.Minute {
		t.Fatalf("ordinary goods live %v, want the native 30 minutes", got)
	}
	now := time.UnixMilli(rt.Now().UnixMilli())
	fell := now.Add(-5 * time.Minute)
	heap := func(owner string) grounditem.Item {
		return rt.Ground.Add(testDivision, grounditem.Item{RefObjID: ref.RefObjID, Codename: ref.Codename,
			TypeFlags: ref.TypeFlags(), StackCount: jobWarTestHeap, TradeOwner: owner, DroppedAt: fell})
	}
	marked, ordinary := heap(marker), heap(c.Job.Alias)
	expired := rt.Ground.ExpireItemsBy(testDivision, now, rt.groundLifetime)
	if len(expired) != 1 || expired[0].Gid != marked.Gid {
		t.Fatalf("expired %+v, want only the marked heap", expired)
	}
	if _, left := rt.Ground.Get(testDivision, ordinary.Gid); !left {
		t.Fatal("the ordinary heap left with the marked one")
	}
}
