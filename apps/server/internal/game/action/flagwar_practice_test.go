/*
===========================================================================

flagwar_practice_test.go - exercise the beta practice path through the real scheduler

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/wire"
	"testing"
	"time"
)

const practiceChannelTime = 6 * time.Second

/*
================
TestFlagWarPracticeAdmission
================
*/
func TestFlagWarPracticeAdmission(t *testing.T) {
	settings := DefaultFlagWarSettings()
	settings.MinPlayers = 4
	rows := []FlagWarRegistrant{{Division: testDivision, CharacterID: 1, account: "A"}, {Division: testDivision, CharacterID: 2, account: "B"}}
	if settings.hasPracticePair(rows) {
		t.Fatal("practice active by default")
	}
	settings.Practice = true
	if !settings.hasPracticePair(rows) {
		t.Fatal("pair refused")
	}
	if settings.hasPracticePair(append(rows, FlagWarRegistrant{Division: testDivision, CharacterID: 3, account: "C"})) {
		t.Fatal("third player discarded")
	}
	rows[1].Division = "other"
	if settings.hasPracticePair(rows) {
		t.Fatal("paired across divisions")
	}
	rows[1].Division = testDivision
	for _, account := range []string{"", "a", "A"} {
		rows[1].account = account
		if settings.hasPracticePair(rows) {
			t.Fatalf("practice allowed %q", account)
		}
	}
}

/*
================
TestFlagWarPracticeCapture
================
*/
func TestFlagWarPracticeCapture(t *testing.T) {
	a, b := flagWarPlayer(11, "Alice", 90), flagWarPlayer(12, "Bob", 90)
	a.AccountID, b.AccountID = "one", "two"
	rig := newFlagWarMatchRuntime(t, a, b)
	rt := rig.rt
	rt.EventCalls = true
	rt.FlagWar = DefaultFlagWarSettings()
	rt.FlagWar.MinPlayers = 4
	rt.FlagWar.Practice = true
	rt.GachaEarnSources = true
	awards := &fakeHonorAwards{rewards: map[string]int64{HonorKeyCTFPractice: 1, honor.SourceCTF: 5, HonorKeyCTFHigh: 4}}
	rt.HonorAwards = awards
	start := flagWarStart()
	rig.clock.now = start.Add(-time.Minute)
	rt.advanceFlagWar(rig.clock.now.UnixMilli())
	rt.HandleEventJoin(testDivision, a, joinPayload(wire.EventCallFlagWar, 0))
	rt.HandleEventJoin(testDivision, b, joinPayload(wire.EventCallFlagWar, 0))
	rig.clock.now = start
	rt.advanceFlagWar(start.UnixMilli())
	m := rt.flagWarMatchFor(testDivision)
	if m == nil || !m.practice || len(m.order) != flagWarPracticePlayers {
		t.Fatal("no practice from chat")
	}
	rt.advanceFlagWarMatches(m.startMs + 1)
	rig.movePlayer(b, flagWarPoleSpawns[0])
	rig.selectObject(t, b, flagWarObjectGID(flagWarSlotPole0))
	rt.advanceFlagWarMatches(m.startMs + practiceChannelTime.Milliseconds())
	rig.movePlayer(b, flagWarPoleSpawns[2])
	rig.selectObject(t, b, flagWarObjectGID(flagWarSlotPole0+2))
	rt.flagWarTickMatch(m, m.startMs+2*practiceChannelTime.Milliseconds())
	rt.flagWarTickMatch(m, m.endsMs)
	if m.winner != 1 || len(m.pendingMints) != 0 || len(m.pendingCards) != 0 {
		t.Fatalf("practice winner %d mints %v cards %v", m.winner, m.pendingMints, m.pendingCards)
	}
	if len(m.pendingHonor) != 1 || m.pendingHonor[0].characterID != b.ID || len(m.pendingHonor[0].keys) != 1 || m.pendingHonor[0].keys[0] != HonorKeyCTFPractice {
		t.Fatalf("practice dues %+v", m.pendingHonor)
	}
	rt.payFlagWarHonor(m)
	rt.payFlagWarHonor(m)
	if points, count := honorPaid(awards, b.ID, honor.SourceCTF); points != 1 || count != 1 {
		t.Fatalf("participant received %d points in %d payments", points, count)
	}
	if points, count := honorPaid(awards, a.ID, honor.SourceCTF); points != 0 || count != 0 {
		t.Fatal("idle player rewarded")
	}
	rt.advanceFlagWarMatches(m.closeMs + 1)
	if rt.flagWarMatchFor(testDivision) != nil {
		t.Fatal("practice failed to close")
	}
}
