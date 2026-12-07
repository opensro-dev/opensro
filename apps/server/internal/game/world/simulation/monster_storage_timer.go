/*
===========================================================================

monster_storage_timer.go - the timer lane's storage-owned state

The kind-1 (timer) lane's last-fire times live in monsterStorage's
conditionalTimers map, never on the detached Instance: the row rides
every tick copy, so the lane's state stays storage-owned like the
pillar death latch (#5697 slice 3). set in monster_storage.go only
mirrors the sparse bit; this file owns the map itself.

===========================================================================
*/

package simulation

import (
	"opensro.online/server/internal/game/world/monster"
)

/*
================
timerLast

An actor's timer last-fire times (0 per slot: never checked),
storage-owned like the pillar latch: Instance never carries them,
so the tick's instance copies keep their size (#5697 slice 3).
================
*/
func (s *monsterStorage) timerLast(gid uint32) [monster.MaxConditionalTimers]int64 {
	return s.conditionalTimers[gid]
}

/*
================
setTimerLast

Record an actor's timer last-fire times: the map and the row's
sparse bit move together (set only mirrors the bit). A zero record
retires both. A gid with no resident row has nothing to arm: the
lane only checks resident actors.
================
*/
func (s *monsterStorage) setTimerLast(gid uint32, last [monster.MaxConditionalTimers]int64) {
	slot, ok := s.hotSlotOf(gid)
	if !ok {
		return
	}
	if last == ([monster.MaxConditionalTimers]int64{}) {
		delete(s.conditionalTimers, gid)
		s.hot[slot].row.sparse &^= sparseTimer
		return
	}
	if s.conditionalTimers == nil {
		s.conditionalTimers = make(map[uint32][monster.MaxConditionalTimers]int64)
	}
	s.conditionalTimers[gid] = last
	s.hot[slot].row.sparse |= sparseTimer
}
