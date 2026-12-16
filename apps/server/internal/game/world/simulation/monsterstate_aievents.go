/*
===========================================================================

monsterstate_aievents.go - the monster tactics event queue

Fear and confusion raise tactics events while a status applies; the
queue holds them per monster until the behavior step takes or peeks
and later consumes them. Moved out of monsterstate_abnormal.go
unchanged.

===========================================================================
*/

package simulation

/*
================
monsterAIEvent
================
*/
type monsterAIEvent struct {
	Event, Kind uint8
	Source      uint32
}

/*
================
queueAIEvents
================
*/
func (state *divisionMonsterState) queueAIEvents(gid uint32, events []monsterAIEvent) {
	if len(events) == 0 {
		return
	}
	if state.aiEvents == nil {
		state.aiEvents = make(map[uint32][]monsterAIEvent)
	}
	state.aiEvents[gid] = append(state.aiEvents[gid], events...)
	// A queued event is a wake like the other event doors (impact,
	// help, hostility set the due to 0): an idle actor now sleeps
	// until a real due (#2136) and would otherwise sit on the event.
	state.behavior.set(gid, 0)
}

// takeAIEvents consumes the tactics events queued by fear and confusion.
/*
================
takeAIEvents
================
*/
func (s *MonsterState) takeAIEvents(division string, gid uint32) []monsterAIEvent {
	return s.takeAIEventsAt(division, gid, behaviorNoMonsterSlot)
}

/*
================
takeAIEventsAt

takeAIEvents with the population resolved through the monster slot
the step carried (#2133): the events queue itself stays keyed by
gid, only the population walk rides the verified hint, so the
drained events are takeAIEvents' either way.
================
*/
func (s *MonsterState) takeAIEventsAt(division string, gid uint32, monsterSlot uint32) []monsterAIEvent {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObjectAt(division, gid, monsterSlot)
	events := state.aiEvents[gid]
	delete(state.aiEvents, gid)
	return events
}

/*
================
peekAIEvents

The queued tactics events without consuming them: a planning
step (#2205) reads them now and consumes them at commit.
================
*/
func (s *MonsterState) peekAIEvents(division string, gid uint32) []monsterAIEvent {
	return s.peekAIEventsAt(division, gid, behaviorNoMonsterSlot)
}

/*
================
peekAIEventsAt

peekAIEvents with the population resolved through the monster
slot the step carried, as takeAIEventsAt (#2133).
================
*/
func (s *MonsterState) peekAIEventsAt(division string, gid uint32, monsterSlot uint32) []monsterAIEvent {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObjectAt(division, gid, monsterSlot)
	return append([]monsterAIEvent(nil), state.aiEvents[gid]...)
}

/*
================
consumeAIEvents

Drop exactly the events a planning step read (peekAIEvents), once
its plan commits. Events queued behind them since survive - the
queue only grows by append between the read and the commit. A
queue that no longer starts with the read set is left untouched:
the events then process at the actor's next due, which risks a
second processing but never the loss the stale-plan rule forbids.
================
*/
func (s *MonsterState) consumeAIEvents(division string, gid uint32, events []monsterAIEvent) {
	if len(events) == 0 {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject(division, gid)
	queued := state.aiEvents[gid]
	if len(queued) < len(events) {
		return
	}
	for i, event := range events {
		if queued[i] != event {
			return
		}
	}
	if queued = queued[len(events):]; len(queued) == 0 {
		delete(state.aiEvents, gid)
		return
	}
	state.aiEvents[gid] = queued
}
