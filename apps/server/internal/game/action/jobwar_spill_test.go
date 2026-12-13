// The shipped load produces 234 separately claimable stacks in six bursts.
// Each scene learns only the seven goods types, before their first spawn.
package action

import (
	"fmt"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	spillStacks = 234
	spillBurst  = 40
	spillTypes  = 7
)

type spillCensus struct {
	seen         map[uint64]bool
	spawns, refs int
}

func (c *spillCensus) count(t *testing.T, frames []wire.Frame) {
	t.Helper()
	started := false
	for _, fr := range frames {
		if fr.Opcode == wire.OpSingleObjectSpawn {
			started = true
			c.spawns++
			continue
		}
		if started || fr.OnceKey == 0 {
			t.Fatal("late or unkeyed reference")
		}
		c.seen[fr.OnceKey] = true
		c.refs++
	}
}

func TestJobWarSpillBurst(t *testing.T) {
	rt, clock, _, mob := newCombatTestRuntimeMonsterTuned(t, 100000, 1, 0, nil)
	refs := rt.deps.ItemReferences().(staticItemSource)
	var names [spillTypes]string
	for i := range names {
		names[i] = fmt.Sprintf("ITEM_ETC_TRADE_WC_%02d", i+1)
		refs[names[i]] = &enterworld.ItemRef{RefObjID: jobWarTestGoodsID + uint32(i), Codename: names[i], TypeIDs: [4]int64{3, 3, 8, 1}}
	}
	at := simulation.Spawn{RegionID: mob.Spawn.RegionID, X: mob.Spawn.X, Y: mob.Spawn.Y, Z: mob.Spawn.Z}
	c := spillCensus{seen: make(map[uint64]bool)}
	for n := 0; n < spillStacks; {
		count := min(spillStacks-n, spillBurst)
		group := make([]string, count)
		for i := range group {
			group[i] = names[(n+i)%len(names)]
		}
		batch := rt.JobWarDropGoods(testDivision, mob.Gid, at, group, jobWarTestHeap, jobWarTestRun, clock.NowMs())
		c.count(t, batch)
		n += count
	}
	rows := rt.Ground.AllInPopulation(testDivision, grounditem.Population{})
	const bursts = (spillStacks + spillBurst - 1) / spillBurst
	if len(rows) != spillStacks || c.spawns != spillStacks || c.refs != bursts*spillTypes || len(c.seen) != spillTypes {
		t.Fatal(len(rows), c)
	}
	for _, item := range rows {
		if item.TradeOwner != jobwar.Marker(jobWarTestRun) || item.StackCount != jobWarTestHeap {
			t.Fatal(item)
		}
	}
}
