/*
===========================================================================
monster_boot_admission.go - phase in unobserved background AI after boot

The driven fill places the entire population before admission. Its spawn
holds have mostly elapsed together. Keep the population and spawn clocks
intact, but separate the first AI dispatch of distant ordinary monsters.
The normal queue always wins on an explicit wake or combat event.
===========================================================================
*/
package simulation

import "opensro.online/server/internal/game/world/monster"

// At 100 ms per tick this admits 1,280 distant actors per second per world.
// An admitted actor steps until it has settled, so the rate decides how many
// are awake at once: at 512 per tick one tick of the first half minute stepped
// up to 19,400 of them and ran over its budget, while players were coming in.
// Viewer wakes are never charged against the background quota.
const bootActorsPerTick = 128

type bootAdmission struct {
	order  []uint32
	cells  map[sleepCell][]int
	cursor int
}

/*
================
MonsterState.setBootFilling
================
*/
func (s *MonsterState) setBootFilling(active bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.bootFilling = active
}

/*
================
MonsterState.deferBootAI

Do not delay scripted actors, unique monsters or unknown cells. Eligibility
is shared with ordinary dormancy. A fresh spawn has no motion or damage.
================
*/
func (s *MonsterState) deferBootAI(state *divisionMonsterState, actor *monster.Instance) bool {
	if !s.bootFilling || !s.regionDormancy || state.worldCode != "INS_DEFAULT" {
		return false
	}
	// A spawn may land across a sector seam. Wake on its actual cell.
	// A different plane instead requires immediate nest detachment.
	at := actor.Spawn
	if !FeaturesAt(at.RegionID).Dormancy || PlaneKindOf(actor.Nest.RegionID) != PlaneKindOf(at.RegionID) || actor.Announces() || monster.TradeNpcMonster(actor.Ref) {
		return false
	}
	cell, ok := sleepCellAt(at.RegionID, at.X, at.Z)
	if !ok || s.actorDormancy(state, actor.Gid, actor) != dormancySlept {
		return false
	}
	q := &state.bootAI
	if q.cells == nil {
		q.cells = make(map[sleepCell][]int)
	}
	q.cells[cell] = append(q.cells[cell], len(q.order))
	q.order = append(q.order, actor.Gid)
	return true
}

/*
================
divisionMonsterState.wakeBootCell

Use the regular wake radius before visibility publication. If the cave
grid cannot resolve a viewer, admit the whole floor as dormancy does.
================
*/
func (state *divisionMonsterState) wakeBootCell(cell sleepCell) {
	q := &state.bootAI
	if q.cells == nil {
		return
	}
	if cell.whole {
		for other := range q.cells {
			if other.region == cell.region && !other.whole {
				state.wakeBootCell(other)
			}
		}
		return
	}
	for _, i := range q.cells[cell] {
		state.admitBootAI(i)
	}
	delete(q.cells, cell)
}

/*
================
divisionMonsterState.admitBootAI

Consume each entry once. A despawn or an earlier wake must never be
reversed, nor should a new combat deadline get overwritten.
================
*/
func (state *divisionMonsterState) admitBootAI(i int) {
	q := &state.bootAI
	gid := q.order[i]
	if gid == 0 {
		return
	}
	q.order[i] = 0
	if _, active := state.behavior.byGID[gid]; active {
		return
	}
	if _, asleep := state.dormant[gid]; asleep {
		return
	}
	if state.instances.contains(gid) {
		state.behavior.set(gid, 0)
	}
}

/*
================
divisionMonsterState.drainBootAI
================
*/
func (state *divisionMonsterState) drainBootAI() {
	q := &state.bootAI
	if q.cells == nil {
		return
	}
	end := min(len(q.order), q.cursor+bootActorsPerTick)
	for q.cursor < end {
		state.admitBootAI(q.cursor)
		q.cursor++
	}
	if q.cursor == len(q.order) {
		*q = bootAdmission{}
	}
}
