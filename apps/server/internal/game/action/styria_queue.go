/*
===========================================================================

styria_queue.go - Styria Clash: the open queue schedule

Port-only, not native. The daily schedule (styria.go) opens
applications for ten minutes ahead of one UTC start; on a small
shard nobody is online in that window, so no match ever fields.
SRO_STYRIA_CLASH_SCHEDULE=queue replaces it with an open queue:

  - applications are open at any time;
  - once both sides hold the minimum per side, a short gathering
    countdown runs, so others who see it can still join;
  - when it ends the match starts with the sides fielded equally,
    and whoever is left over (the bigger side's surplus) stays
    queued for the next match instead of being turned away;
  - a side dropping below the minimum during the countdown stops it.

One match per division at a time, as with the daily schedule: a
queue that fills while a match is live waits for it to end. The
countdown is the window's "starts in" clock (NextStartMs), so the
client needs nothing new.

===========================================================================
*/

package action

import (
	"fmt"
	"sort"
	"time"

	"opensro.online/server/internal/game/item/wire"
)

// EnvStyriaSchedule picks the Styria Clash schedule: "daily" (the
// default, styria.go) or "queue" (this file).
const EnvStyriaSchedule = "SRO_STYRIA_CLASH_SCHEDULE"

const (
	// styriaScheduleDaily and styriaScheduleQueue are the schedule
	// switch's values.
	styriaScheduleDaily = "daily"
	styriaScheduleQueue = "queue"
	// styriaGatherMs is the open queue's countdown once both sides
	// hold the minimum (PORT CHOICE: long enough for a player who
	// sees the count to walk in, short enough that the two who
	// applied are not kept waiting).
	styriaGatherMs = int64(60 * time.Second / time.Millisecond)
)

/*
================
styriaQueueSides

A division's queued applications split by side, each in sign-up
order.
================
*/
type styriaQueueSides struct {
	hunters []StyriaRegistrant
	thieves []StyriaRegistrant
}

/*
================
styriaQueueByDivision

The registration book grouped by division and side, in sign-up
order. The caller holds event.mu.
================
*/
func styriaQueueByDivision(event *styriaEvent) map[string]*styriaQueueSides {
	registrants := make([]StyriaRegistrant, 0, len(event.registrants))
	for _, registrant := range event.registrants {
		registrants = append(registrants, registrant)
	}
	sort.Slice(registrants, func(i, j int) bool { return registrants[i].Seq < registrants[j].Seq })
	byDivision := make(map[string]*styriaQueueSides)
	for _, registrant := range registrants {
		sides := byDivision[registrant.Division]
		if sides == nil {
			sides = &styriaQueueSides{}
			byDivision[registrant.Division] = sides
		}
		if registrant.Side == styriaSideThieves {
			sides.thieves = append(sides.thieves, registrant)
		} else {
			sides.hunters = append(sides.hunters, registrant)
		}
	}
	return byDivision
}

/*
================
fielded

How many fight per side: the smaller side's count.
================
*/
func (s *styriaQueueSides) fielded() int {
	return min(len(s.hunters), len(s.thieves))
}

/*
================
styriaAdvanceQueue

One open-queue tick: start, keep or stop each division's gathering
countdown, then start the matches whose countdown ended. The
started entrants leave the book; everyone else stays queued.
================
*/
func (rt *Runtime) styriaAdvanceQueue(nowMs int64) {
	event := rt.styria
	event.mu.Lock()
	idle := len(event.registrants) == 0 && len(event.gatherUntil) == 0
	event.mu.Unlock()
	if idle {
		return
	}
	minimum := rt.styriaSettings().MinPerSide
	due := make(map[string][]StyriaRegistrant)
	var counting []string
	event.mu.Lock()
	byDivision := styriaQueueByDivision(event)
	for division := range event.gatherUntil {
		if sides := byDivision[division]; sides == nil || sides.fielded() < minimum {
			delete(event.gatherUntil, division)
		}
	}
	for division, sides := range byDivision {
		_, wasCounting := event.gatherUntil[division]
		if entrants := styriaGatherStep(event, division, sides, minimum, nowMs); entrants != nil {
			due[division] = entrants
		}
		if _, now := event.gatherUntil[division]; now && !wasCounting {
			counting = append(counting, division)
		}
	}
	event.mu.Unlock()
	// A countdown that just started calls its division in (eventcall.go).
	for _, division := range counting {
		rt.callDivision(division, wire.EventCallStyria, 0, fmt.Sprintf("%s starts in %s!", styriaCallName, minutesText(int(styriaGatherMs/time.Minute.Milliseconds()))))
	}

	divisions := make([]string, 0, len(due))
	for division := range due {
		divisions = append(divisions, division)
	}
	sort.Strings(divisions)
	for _, division := range divisions {
		rt.styriaStartMatch(division, due[division], nowMs)
	}
}

/*
================
styriaGatherStep

One division's countdown. A division already fighting waits; one
short of the minimum has no countdown; a full one starts its
countdown, and once it has run out the fielded entrants leave the
book and are returned to start. The caller holds event.mu.
================
*/
func styriaGatherStep(event *styriaEvent, division string, sides *styriaQueueSides, minimum int, nowMs int64) []StyriaRegistrant {
	if _, live := event.matches[division]; live {
		return nil
	}
	fielded := sides.fielded()
	if fielded < minimum {
		return nil
	}
	until, counting := event.gatherUntil[division]
	if !counting {
		event.gatherUntil[division] = nowMs + styriaGatherMs
		return nil
	}
	if nowMs < until {
		return nil
	}
	delete(event.gatherUntil, division)
	entrants := make([]StyriaRegistrant, 0, 2*fielded)
	entrants = append(entrants, sides.hunters[:fielded]...)
	entrants = append(entrants, sides.thieves[:fielded]...)
	for _, entrant := range entrants {
		delete(event.registrants, styriaKey(entrant.Division, entrant.Name))
	}
	return entrants
}

/*
================
styriaQueueStart

The division's gathering countdown end, or 0 while none runs: the
status window's "starts in" clock under the open queue.
================
*/
func (rt *Runtime) styriaQueueStart(division string) int64 {
	rt.styria.mu.Lock()
	defer rt.styria.mu.Unlock()
	return rt.styria.gatherUntil[division]
}
