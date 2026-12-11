/*
===========================================================================

testkinds.go - the test-only mission and event kinds

Port-only, custom (SRO_SERVER_MISSIONS). Phase 1 ships the engine
without a gameplay objective or event (the Alchemy Challenge and the
Enraged Unique Hunt come in later phases), so a test configuration runs
these two kinds:

  - "test-counter": a mission whose progress only /mission progress (or
    a test's contribution) moves;
  - "test-timer": an event that runs for params.durationSeconds and
    ends, with no effect on the world.

They change nothing in the game and are listed in no shipped file; an
operator file names them only to exercise the engine.

===========================================================================
*/
package servermission

import (
	"encoding/json"
	"fmt"
)

const (
	// KindTestCounter and KindTestTimer are the test kinds' names.
	KindTestCounter = "test-counter"
	KindTestTimer   = "test-timer"
	// maxTestTimerSeconds bounds the timer event to a day.
	maxTestTimerSeconds = 86_400
	msPerSecond         = 1000
)

/*
================
TestKinds

The registry holding the two test kinds.
================
*/
func TestKinds() Handlers {
	return Handlers{
		Missions: map[string]MissionHandler{KindTestCounter: testCounter{}},
		Events:   map[string]EventHandler{KindTestTimer: testTimer{}},
	}
}

/*
================
testCounter
================
*/
type testCounter struct{}

func (testCounter) Validate(def MissionDef) error {
	if len(def.Params) != 0 && string(def.Params) != "{}" && string(def.Params) != "null" {
		return fmt.Errorf("%s: %s takes no params", def.ID, KindTestCounter)
	}
	return nil
}

/*
================
testTimer
================
*/
type testTimer struct{}

type testTimerParams struct {
	DurationSeconds int `json:"durationSeconds"`
}

type testTimerState struct {
	EndsAtMs int64 `json:"endsAtMs"`
}

/*
================
testTimer.Validate
================
*/
func (testTimer) Validate(def EventDef) error {
	params, err := testTimerParamsOf(def)
	if err != nil {
		return err
	}
	return inRange(def.ID+": durationSeconds", params.DurationSeconds, 1, maxTestTimerSeconds)
}

/*
================
testTimer.Start
================
*/
func (testTimer) Start(run *EventRun) error {
	params, err := testTimerParamsOf(run.Def)
	if err != nil {
		return err
	}
	state, err := json.Marshal(testTimerState{EndsAtMs: run.NowMs + int64(params.DurationSeconds)*msPerSecond})
	if err != nil {
		return err
	}
	run.State = state
	return nil
}

/*
================
testTimer.Advance
================
*/
func (testTimer) Advance(run *EventRun) (bool, error) {
	var state testTimerState
	if err := json.Unmarshal(run.State, &state); err != nil {
		return false, fmt.Errorf("%s state: %w", KindTestTimer, err)
	}
	return run.NowMs >= state.EndsAtMs, nil
}

/*
================
testTimer.Cancel
================
*/
func (testTimer) Cancel(*EventRun, string) {}

/*
================
testTimerParamsOf
================
*/
func testTimerParamsOf(def EventDef) (testTimerParams, error) {
	var params testTimerParams
	if err := decodeStrict(def.Params, &params); err != nil {
		return params, fmt.Errorf("%s: %s params: %w", def.ID, KindTestTimer, err)
	}
	return params, nil
}
