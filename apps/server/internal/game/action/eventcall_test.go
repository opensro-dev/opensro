/*
===========================================================================

eventcall_test.go - the event calls: countdown lines, registration
lines and the join link (SRO_EVENT_CALLS)

Off is native: no call, no line, a silent join request and Capture the
Flag still registers in town only. On, each event's countdown and each
registration posts a call, the link registers from the field and never
cancels, and a registration line posts once a minute per account.

===========================================================================
*/

package action

import (
	"strings"
	"testing"
	"time"
	"unicode/utf16"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/simulation"
)

// eventCallTestField is a battlefield region (TestFlagWarTownAndExchangeOnlyGateEntry).
const eventCallTestField = 0x62a6

/*
================
eventCallLine

One queued call, decoded.
================
*/
type eventCallLine struct {
	event, option uint8
	text          string
}

/*
================
takeEventCalls

The calls the announcer holds, decoded, and the queue emptied.
================
*/
func takeEventCalls(t *testing.T, rt *Runtime) []eventCallLine {
	t.Helper()
	rt.announcer.mu.Lock()
	queued := rt.announcer.queued
	rt.announcer.queued = nil
	rt.announcer.mu.Unlock()
	var lines []eventCallLine
	for _, batch := range queued {
		for _, frame := range batch.Frames {
			if len(frame.Payload) < 5 || frame.Payload[0] != wire.EventCallChannel {
				continue
			}
			lines = append(lines, decodeEventCall(t, frame.Payload))
		}
	}
	return lines
}

func decodeEventCall(t *testing.T, payload []byte) eventCallLine {
	t.Helper()
	units := int(payload[3]) | int(payload[4])<<8
	if len(payload) != 5+2*units {
		t.Fatalf("call payload %d bytes for %d units", len(payload), units)
	}
	text := make([]uint16, units)
	for i := range text {
		text[i] = uint16(payload[5+2*i]) | uint16(payload[6+2*i])<<8
	}
	return eventCallLine{event: payload[1], option: payload[2], text: string(utf16.Decode(text))}
}

func joinPayload(event, option uint8) []byte { return []byte{event, option} }

func TestEventCallsOffAreNative(t *testing.T) {
	c := rebirthTestCharacter(20, 100)
	rt, clock := newTestRuntime(c, testItems())
	rt.characterAdmissions.Store(simulation.WorldKey(testDivision, c.Name), populationAdmission{division: testDivision, name: c.Name})
	clock.now = flagWarStart().Add(-5 * time.Minute)
	if out := rt.HandleEventJoin(testDivision, c, joinPayload(wire.EventCallFlagWar, 0)); len(out.Frames) != 0 || out.DiagnosticRefusal == "" {
		t.Fatalf("off answered %+v, want a silent refusal", out)
	}
	if flagWarAnswerSubtype(t, rt.HandleFlagWarRegister(testDivision, c, nil)) != wire.FlagWarJoinResult {
		t.Fatal("the town registration failed")
	}
	rt.callFlagWar(1)
	if calls := takeEventCalls(t, rt); len(calls) != 0 {
		t.Fatalf("off posted %+v", calls)
	}
	// Off keeps the native town rule: withdraw, step out, and the
	// registration is refused.
	rt.HandleFlagWarRegister(testDivision, c, nil)
	c.World.Spawn.RegionID = testInt64(eventCallTestField)
	rt.Worlds.Forget(simulation.WorldKey(testDivision, c.Name))
	if flagWarAnswerSubtype(t, rt.HandleFlagWarRegister(testDivision, c, nil)) != wire.FlagWarEnteredError {
		t.Fatal("off admitted a field registration")
	}
}

func TestAFlagWarCallJoinsFromTheFieldAndNeverCancels(t *testing.T) {
	c := rebirthTestCharacter(20, 100)
	c.AccountID = "caller-account"
	rt, clock := newTestRuntime(c, testItems())
	rt.EventCalls = true
	clock.now = flagWarStart().Add(-5 * time.Minute)
	c.World.Spawn.RegionID = testInt64(eventCallTestField)
	rt.Worlds.Forget(simulation.WorldKey(testDivision, c.Name))
	joined, _ := eventCancellation(t, rt.HandleEventJoin(testDivision, c, joinPayload(wire.EventCallFlagWar, 0)))
	if flagWarAnswerSubtype(t, joined) != wire.FlagWarJoinResult {
		t.Fatal("the link did not register from the field")
	}
	if !rt.flagWarRegistered(testDivision, c) {
		t.Fatal("the field registration did not queue")
	}
	rt.characterAdmissions.Store(simulation.WorldKey(testDivision, c.Name), populationAdmission{division: testDivision, name: c.Name})
	row := rt.flagWar.registrants[flagWarKey(testDivision, c.Name)]
	if eligible, _ := rt.flagWarEligible(testDivision, row); eligible != c {
		t.Fatal("the match-start readiness check rejected an eligible player still in the field")
	}
	calls := takeEventCalls(t, rt)
	if len(calls) != 1 || calls[0].event != wire.EventCallFlagWar || calls[0].text != c.Name+" registered for Capture the Flag! Click here to join!" {
		t.Fatalf("registration posted %+v", calls)
	}
	again, _ := eventCancellation(t, rt.HandleEventJoin(testDivision, c, joinPayload(wire.EventCallFlagWar, 0)))
	if !rt.flagWarRegistered(testDivision, c) || len(again.Frames) != 1 || again.Frames[0].Opcode == wire.OpFlagWarEvent {
		t.Fatalf("a second click answered %+v and must keep the registration", again)
	}
	// The NPC's toggle still cancels; re-registering within the minute
	// posts no second line.
	rt.HandleFlagWarRegister(testDivision, c, nil)
	rt.HandleFlagWarRegister(testDivision, c, nil)
	if calls := takeEventCalls(t, rt); len(calls) != 0 {
		t.Fatalf("a re-registration inside the cooldown posted %+v", calls)
	}
	clock.now = clock.now.Add(eventCallCooldown)
	rt.HandleFlagWarRegister(testDivision, c, nil)
	rt.HandleFlagWarRegister(testDivision, c, nil)
	if calls := takeEventCalls(t, rt); len(calls) != 1 {
		t.Fatalf("a registration after the cooldown posted %d lines", len(calls))
	}
}

func TestAFlagWarCallStillRefusesTheUnadmitted(t *testing.T) {
	c := rebirthTestCharacter(20, 0)
	rt, clock := newTestRuntime(c, testItems())
	rt.EventCalls = true
	clock.now = flagWarStart().Add(-5 * time.Minute)
	if flagWarAnswerSubtype(t, rt.HandleEventJoin(testDivision, c, joinPayload(wire.EventCallFlagWar, 0))) != wire.FlagWarEnteredError {
		t.Fatal("the link registered a dead character")
	}
	clock.now = flagWarStart().Add(-11 * time.Minute)
	c.CurrentHP = testInt64(100)
	if flagWarAnswerSubtype(t, rt.HandleEventJoin(testDivision, c, joinPayload(wire.EventCallFlagWar, 0))) != wire.FlagWarEnteredError {
		t.Fatal("the link registered outside the sign-up")
	}
	if calls := takeEventCalls(t, rt); len(calls) != 0 || rt.flagWarRegistered(testDivision, c) {
		t.Fatalf("a refused link posted %+v", calls)
	}
	for _, body := range [][]byte{nil, {1}, {1, 0, 0}} {
		if out := rt.HandleEventJoin(testDivision, c, body); out.DiagnosticRefusal == "" || len(out.Frames) != 0 {
			t.Fatalf("body %v answered %+v", body, out)
		}
	}
	if out := rt.HandleEventJoin(testDivision, c, joinPayload(9, 0)); out.DiagnosticRefusal == "" {
		t.Fatal("an unknown event was answered")
	}
}

func TestTheFlagWarStandbyNoticesCallEveryDivision(t *testing.T) {
	c := rebirthTestCharacter(20, 100)
	rt, _ := newTestRuntime(c, testItems())
	rt.EventCalls = true
	rt.characterAdmissions.Store(simulation.WorldKey(testDivision, c.Name), populationAdmission{division: testDivision, name: c.Name})
	start := flagWarStart()
	rt.advanceFlagWar(start.Add(-11 * time.Minute).UnixMilli())
	var texts []string
	for _, before := range []time.Duration{10 * time.Minute, 5 * time.Minute, time.Minute} {
		rt.advanceFlagWar(start.Add(-before).UnixMilli())
		for _, call := range takeEventCalls(t, rt) {
			texts = append(texts, call.text)
		}
	}
	want := []string{
		"Capture the Flag starts in 10 minutes! Click here to join!",
		"Capture the Flag starts in 5 minutes! Click here to join!",
		"Capture the Flag starts in 1 minute! Click here to join!",
	}
	if strings.Join(texts, "|") != strings.Join(want, "|") {
		t.Fatalf("standby calls %q, want %q", texts, want)
	}
}

func TestABattleArenaCallAppliesForItsWindow(t *testing.T) {
	c := styriaTestCharacter(1, "Fighter", 0)
	c.AccountID = "fighter-account"
	c.World.Spawn.RegionID = testInt64(eventCallTestField)
	rt, _ := newBattleArenaRuntime(t, c)
	rt.EventCalls = true
	battleArenaReply(t, rt.HandleEventJoin(testDivision, c, joinPayload(wire.EventCallBattleArena, battlearena.ModeParty)))
	if _, marked := rt.battleArena.book.Marked(testDivision, c.Name); marked {
		t.Fatal("a link naming another window's mode applied")
	}
	joined, _ := eventCancellation(t, rt.HandleEventJoin(testDivision, c, joinPayload(wire.EventCallBattleArena, battlearena.ModeRandom)))
	reply := battleArenaReply(t, joined)
	if mode, marked := rt.battleArena.book.Marked(testDivision, c.Name); !marked || mode != battlearena.ModeRandom {
		t.Fatalf("the link answered %v and did not apply for the random window", reply)
	}
	calls := takeEventCalls(t, rt)
	if len(calls) != 1 || calls[0].option != battlearena.ModeRandom || !strings.HasPrefix(calls[0].text, "Fighter registered for Battle Arena (Random, Score)!") {
		t.Fatalf("the application posted %+v", calls)
	}
	// A second click is the native already-registered answer.
	rt.HandleEventJoin(testDivision, c, joinPayload(wire.EventCallBattleArena, battlearena.ModeRandom))
	if _, marked := rt.battleArena.book.Marked(testDivision, c.Name); !marked {
		t.Fatal("a second click withdrew the application")
	}
}

func TestBattleArenaWindowsCallAtOpenAndAlarms(t *testing.T) {
	c := styriaTestCharacter(1, "Fighter", 0)
	rt, _ := newBattleArenaRuntime(t, c)
	rt.EventCalls = true
	open := time.Date(2026, 1, 5, 2, 20, 0, 0, time.UTC)
	slot := battleArenaTestSlots[0]
	for _, notice := range []uint8{battlearena.NoticeOpen, battlearena.NoticeReminder, battlearena.NoticeAlarm5, battlearena.NoticeAlarm1, battlearena.NoticeClosed} {
		rt.callBattleArena(battlearena.Edge{At: open, Notice: notice, Slot: slot})
	}
	var texts []string
	for _, call := range takeEventCalls(t, rt) {
		texts = append(texts, call.text)
	}
	want := []string{
		"Battle Arena (Random, Score) is open! Click here to join!",
		"Battle Arena (Random, Score) closes in 5 minutes! Click here to join!",
		"Battle Arena (Random, Score) closes in 1 minute! Click here to join!",
	}
	if strings.Join(texts, "|") != strings.Join(want, "|") {
		t.Fatalf("window calls %q, want %q", texts, want)
	}
	rt.callBattleArena(battlearena.Edge{At: open, Notice: battlearena.NoticeOpen, Slot: battleArenaTestSlots[2]})
	if calls := takeEventCalls(t, rt); len(calls) != 0 {
		t.Fatalf("a guild window posted %+v", calls)
	}
}

func TestAStyriaCallAppliesOnceAndPostsTheSide(t *testing.T) {
	c := styriaTestCharacter(1, "Hunter", 2)
	c.AccountID = "hunter-account"
	c.World.Spawn.RegionID = testInt64(eventCallTestField)
	c.Job.Alias = "Mask"
	rt, _ := newStyriaRuntime(t, c)
	rt.EventCalls = true
	result, _ := eventCancellation(t, rt.HandleEventJoin(testDivision, c, joinPayload(wire.EventCallStyria, 0)))
	if len(result.Frames) != 1 || result.Frames[0].Opcode == wire.OpNpcDialog {
		t.Fatalf("field sign-up must only answer with a notification: %+v", result)
	}
	if !rt.styriaRegistered(testDivision, c.Name) {
		t.Fatal("the link did not apply")
	}
	calls := takeEventCalls(t, rt)
	if len(calls) != 1 || calls[0].event != wire.EventCallStyria || !strings.HasPrefix(calls[0].text, "Mask registered for Styria Clash (") {
		t.Fatalf("the application posted %+v", calls)
	}
	again, _ := eventCancellation(t, rt.HandleEventJoin(testDivision, c, joinPayload(wire.EventCallStyria, 0)))
	if !rt.styriaRegistered(testDivision, c.Name) || len(again.Frames) != 1 {
		t.Fatalf("a second click answered %+v", again)
	}
}

func TestAnOverlongCallIsDroppedNotCut(t *testing.T) {
	c := rebirthTestCharacter(20, 100)
	rt, _ := newTestRuntime(c, testItems())
	rt.EventCalls = true
	rt.callDivision(testDivision, wire.EventCallFlagWar, 0, strings.Repeat("x", 100))
	if calls := takeEventCalls(t, rt); len(calls) != 0 {
		t.Fatalf("an overlong call was sent: %+v", calls)
	}
}

func TestJobArenaCallDoesNotIdentifyASuitedPlayer(t *testing.T) {
	c := styriaTestCharacter(1, "Secret", 2)
	c.AccountID = "job-account"
	c.World.Spawn.RegionID = testInt64(eventCallTestField)
	rt, clock := newBattleArenaRuntime(t, c)
	rt.EventCalls = true
	clock.now = time.Date(2026, 1, 5, 6, 2, 0, 0, time.UTC)
	rt.HandleEventJoin(testDivision, c, joinPayload(wire.EventCallBattleArena, battlearena.ModeJob))
	calls := takeEventCalls(t, rt)
	if len(calls) != 1 || !strings.HasPrefix(calls[0].text, "Thief registered for Battle Arena") {
		t.Fatalf("the public job call must fall back to the role when the alias is missing: %+v", calls)
	}
}

func TestStyriaCallRefusesWithoutOpeningAnNpcDialog(t *testing.T) {
	c := styriaTestCharacter(1, "NoSuit", 0)
	rt, _ := newStyriaRuntime(t, c)
	rt.EventCalls = true
	result := rt.HandleEventJoin(testDivision, c, joinPayload(wire.EventCallStyria, 0))
	if len(result.Frames) != 1 || result.Frames[0].Opcode == wire.OpNpcDialog || rt.styriaRegistered(testDivision, c.Name) {
		t.Fatalf("the link must refuse without an NPC dialog: %+v", result)
	}
}

/*
================
eventCancellation

Return the event-specific answer and the bytes echoed by the private link.
================
*/
func eventCancellation(t *testing.T, out OpResult) (OpResult, []byte) {
	t.Helper()
	if len(out.Frames) != 2 {
		t.Fatalf("expected event answer and private cancellation link: %+v", out)
	}
	frame := out.Frames[1]
	if frame.Opcode != 0x3667 || len(frame.Payload) < 9 || frame.Payload[0] != wire.EventCancelChannel {
		t.Fatal("missing private cancellation action")
	}
	out.Frames = out.Frames[:1]
	return out, frame.Payload[1:7]
}

func TestEventCallCancellationIsScopedToOneApplication(t *testing.T) {
	for _, event := range []uint8{wire.EventCallFlagWar, wire.EventCallBattleArena, wire.EventCallStyria} {
		c := styriaTestCharacter(1, "Fighter", 0)
		c.AccountID = "fighter-account"
		var rt *Runtime
		var option uint8
		switch event {
		case wire.EventCallFlagWar:
			c = rebirthTestCharacter(20, 100)
			runner, clock := newTestRuntime(c, testItems())
			rt = runner
			clock.now = flagWarStart().Add(-5 * time.Minute)
		case wire.EventCallBattleArena:
			rt, _ = newBattleArenaRuntime(t, c)
			option = battlearena.ModeRandom
		case wire.EventCallStyria:
			c = styriaTestCharacter(1, "Hunter", 2)
			rt, _ = newStyriaRuntime(t, c)
		}
		rt.EventCalls = true
		click := func(p []byte) OpResult { return rt.HandleEventJoin(testDivision, c, p) }
		join := joinPayload(event, option)
		_, cancel := eventCancellation(t, click(join))
		_, again := eventCancellation(t, click(join))
		if string(again) != string(cancel) || string(cancel[:2]) != string(join) {
			t.Fatalf("event %d changed on double join", event)
		}
		click(append(join[:2:2], 0, 0, 0, 0))
		c.ID++
		click(cancel)
		c.ID--
		left := click(cancel)
		last := left.Frames[len(left.Frames)-1]
		if last.Payload[0] != wire.EventCallChannel || string(last.Payload[1:3]) != string(join) {
			t.Fatalf("event %d missing rejoin", event)
		}
		click(cancel)
		if _, seq := rt.eventApplication(testDivision, c, event, option, 0); seq != 0 {
			t.Fatal("duplicate cancellation registered")
		}
		_, fresh := eventCancellation(t, click(join))
		click(cancel)
		if _, seq := rt.eventApplication(testDivision, c, event, option, 0); seq == 0 || string(fresh) == string(cancel) {
			t.Fatalf("event %d stale cancellation", event)
		}
	}
}

func TestBattleArenaChatExplainsMatchShortage(t *testing.T) {
	few := arenaFighters(3, 60)
	rt, _, pushes := newArenaRuntime(t, few...)
	rt.EventCalls = true
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom, RuleMask: battlearena.MaskScore}, arenaRandomBucket(few))
	want := wire.NotificationFrame("Battle Arena: 3 eligible. These teams needed at least 8 players. Registration cleared.")
	for _, c := range few {
		if !pushes.has(c.Name, 0xff, battlearena.RefuseGameCancelled) {
			t.Fatal("missing arena refusal")
		}
		found := false
		for _, frame := range pushes.byName[c.Name] {
			found = found || (frame.Opcode == want.Opcode && string(frame.Payload) == string(want.Payload))
		}
		if !found {
			t.Fatalf("missing private shortage reason for %s", c.Name)
		}
	}
}

func TestBattleArenaChatCannotWithdrawAfterWindow(t *testing.T) {
	c := styriaTestCharacter(1, "Fighter", 0)
	rt, clock := newBattleArenaRuntime(t, c)
	rt.EventCalls = true
	_, cancel := eventCancellation(t, rt.HandleEventJoin(testDivision, c, joinPayload(wire.EventCallBattleArena, battlearena.ModeRandom)))
	clock.now = clock.now.Add(10 * time.Minute)
	rt.HandleEventJoin(testDivision, c, cancel)
	if !rt.battleArena.book.Has(testDivision, c.Name) {
		t.Fatal("cancelled after close before drain")
	}
}

func TestBattleArenaChatSeparatesDivisionsAndUnpairedPlayers(t *testing.T) {
	var entries []battlearena.Entry
	for _, level := range []int{40, 60, 60, 60, 60} {
		division := "high"
		if level == 40 {
			division = "low"
		}
		entries = append(entries, battlearena.Entry{Division: division, Level: level, Mode: battlearena.ModeRandom, Rule: battlearena.RuleScore})
	}
	details := arenaQueueDetails(entries, entries, nil, entries)
	if !strings.Contains(details["low"], "1 eligible. These teams needed at least 4") || !strings.Contains(details["high"], "4 eligible. These teams needed at least 8") {
		t.Fatalf("mixed queues: %v", details)
	}
	if reason := arenaQueueReason(battlearena.ModeRandom, entries, 1); !strings.Contains(reason, "equal teams") {
		t.Fatal(reason)
	}
}
