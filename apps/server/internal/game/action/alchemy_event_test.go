/*
===========================================================================

alchemy_event_test.go - a reward event's reinforcement bonus (SRO_SERVER_MISSIONS)

Port-only, custom. The reinforcement asks the event for its bonus at the
attempt's own instant and in its division, adds it to the final chance,
and tells the event the committed outcome; a refused attempt tells it
nothing. The success observer (Legendary Blacksmith) sees the same
success with or without the event, and without the event (the switch
off) the roll is the native one.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
)

// eventTestRoll is a draw that fails at the 50% test chance and
// succeeds at 53% (the owner's +3 points).
const eventTestRoll = 51

/*
================
recordingEvent
================
*/
type recordingEvent struct {
	bonus    int
	asks     int
	division string
	nowMs    int64
	done     []alchemy.Outcome
}

func (e *recordingEvent) ReinforceBonus(division string, nowMs int64) int {
	e.asks++
	e.division, e.nowMs = division, nowMs
	return e.bonus
}

func (e *recordingEvent) ReinforceDone(_ string, result alchemy.Outcome) {
	e.done = append(e.done, result)
}

/*
================
eventRuntime

alchemyRuntime with a 50% table, a draw of eventTestRoll, a recording
success observer and, when event is set, the event.
================
*/
func eventRuntime(t *testing.T, event *recordingEvent) (*Runtime, *enterworld.Character, *recordingObserver) {
	t.Helper()
	rt, character := alchemyRuntime()
	rates, err := alchemy.ParseReinforceRates("50")
	if err != nil {
		t.Fatal(err)
	}
	rt.Alchemy.Rates = rates
	rt.AlchemyRoll = func() (uint32, error) { return eventTestRoll, nil }
	observer := &recordingObserver{}
	rt.ReinforceObserver = observer
	if event != nil {
		rt.ReinforceEvent = event
	}
	return rt, character, observer
}

/*
================
reinforceSucceeded
================
*/
func reinforceSucceeded(t *testing.T, rt *Runtime, character *enterworld.Character) bool {
	t.Helper()
	frames := rt.HandleAlchemyReinforce(testDivision, character, []byte{2, 20, 21})
	if len(frames) == 0 || frames[len(frames)-1].Opcode != alchemy.OpReinforceResult {
		t.Fatalf("no reinforcement reply: %+v", frames)
	}
	return frames[len(frames)-1].Payload[0] == 1 && character.MissionInventory[0].Plus == 1
}

/*
================
TestReinforceEventBonusTurnsTheRoll

The same draw fails natively (no event: the switch off) and with an
event that grants nothing, and succeeds under a +3 event asked at the
attempt's instant in its division; the event sees the committed
outcome, and the success observer sees the success once, as it would
without the event.
================
*/
func TestReinforceEventBonusTurnsTheRoll(t *testing.T) {
	rt, character, observer := eventRuntime(t, nil)
	if reinforceSucceeded(t, rt, character) || observer.calls != 0 {
		t.Fatal("the native roll succeeded at 51 under 50%")
	}
	idle := &recordingEvent{}
	rt, character, observer = eventRuntime(t, idle)
	if reinforceSucceeded(t, rt, character) || idle.asks != 1 || len(idle.done) != 0 || observer.calls != 0 {
		t.Fatalf("an idle event changed the attempt: %+v", idle)
	}
	blessing := &recordingEvent{bonus: 3}
	rt, character, observer = eventRuntime(t, blessing)
	if !reinforceSucceeded(t, rt, character) {
		t.Fatal("the +3 event did not lift 50% over a draw of 51")
	}
	if blessing.asks != 1 || blessing.division != testDivision || blessing.nowMs != rt.Now().UnixMilli() {
		t.Fatalf("the event was asked %+v", blessing)
	}
	if len(blessing.done) != 1 || !blessing.done[0].Success || blessing.done[0].EventBonus != 3 || blessing.done[0].From != 0 {
		t.Fatalf("the event saw %+v", blessing.done)
	}
	if observer.calls != 1 || observer.from != 0 || observer.plus != 1 {
		t.Fatalf("the success observer saw %+v", observer)
	}
}

/*
================
TestReinforceEventSeesNoRefusedAttempt

A refused attempt (no elixir in the slot) commits nothing, so the event
counts nothing.
================
*/
func TestReinforceEventSeesNoRefusedAttempt(t *testing.T) {
	blessing := &recordingEvent{bonus: 3}
	rt, character, _ := eventRuntime(t, blessing)
	rt.HandleAlchemyReinforce(testDivision, character, []byte{2, 20, 22})
	if len(blessing.done) != 0 || character.MissionInventory[0].Plus != 0 {
		t.Fatalf("a refused attempt reached the event: %+v", blessing.done)
	}
}
