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
    ends, with no effect on the world. Its panel details exercise the
    detail rows: the operator file's params.details rows (tones,
    countdowns, scrolling), or without them its duration and a
    countdown to its halfway point.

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
	secondsPerMinute    = 60
	// testTimerHalves splits the run for its halfway countdown.
	testTimerHalves = 2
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
	DurationSeconds int                     `json:"durationSeconds"`
	Details         []testTimerDetailParams `json:"details,omitempty"`
}

// testTimerDetailParams is one detail row the operator file adds;
// UntilSeconds, when set, counts down to that many seconds after the
// event's start.
type testTimerDetailParams struct {
	Label        string `json:"label"`
	Value        string `json:"value"`
	Tone         string `json:"tone,omitempty"`
	UntilSeconds int    `json:"untilSeconds,omitempty"`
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
	if len(params.Details) > DetailRowsMax {
		return fmt.Errorf("%s: details holds %d rows, at most %d", def.ID, len(params.Details), DetailRowsMax)
	}
	for _, row := range params.Details {
		if row.Tone != TonePlain && row.Tone != ToneGood && row.Tone != ToneBad && row.Tone != ToneMuted {
			return fmt.Errorf("%s: details tone %q is not one of good, bad, muted", def.ID, row.Tone)
		}
		if err := inRange(def.ID+": details untilSeconds", row.UntilSeconds, 0, maxTestTimerSeconds); err != nil {
			return err
		}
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
testTimer.Display

The instance's end (the client fills the gauge with the time elapsed)
and its details: the operator file's rows, each countdown counted from
the event's start; without any, its duration and the countdown to its
halfway point. The end itself is no detail: the panel shows it from
EndsAtMs.
================
*/
func (testTimer) Display(def EventDef, state json.RawMessage) EventProgress {
	var timer testTimerState
	if err := json.Unmarshal(state, &timer); err != nil {
		return EventProgress{}
	}
	params, err := testTimerParamsOf(def)
	if err != nil {
		return EventProgress{EndsAtMs: timer.EndsAtMs}
	}
	duration := int64(params.DurationSeconds) * msPerSecond
	if len(params.Details) == 0 {
		return EventProgress{EndsAtMs: timer.EndsAtMs, Details: []DetailRow{
			{Label: "Duration", Value: durationText(params.DurationSeconds), Tone: ToneMuted},
			{Label: "Halfway", UntilMs: timer.EndsAtMs - duration/testTimerHalves},
		}}
	}
	startedAtMs := timer.EndsAtMs - duration
	details := make([]DetailRow, 0, len(params.Details))
	for _, row := range params.Details {
		detail := DetailRow{Label: row.Label, Value: row.Value, Tone: row.Tone}
		if row.UntilSeconds > 0 {
			detail.UntilMs = startedAtMs + int64(row.UntilSeconds)*msPerSecond
		}
		details = append(details, detail)
	}
	return EventProgress{EndsAtMs: timer.EndsAtMs, Details: details}
}

/*
================
durationText

seconds as m:ss.
================
*/
func durationText(seconds int) string {
	return fmt.Sprintf("%d:%02d", seconds/secondsPerMinute, seconds%secondsPerMinute)
}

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
