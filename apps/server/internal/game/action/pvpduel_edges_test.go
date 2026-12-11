/*
===========================================================================

pvpduel_edges_test.go - the ranked duel's follow-up edge cases

Port-only, custom (SRO_PVP_QUEUE). The second pass over the duel's
edges (2026-12-11), on the rig of pvpduel_test.go:
	- basic attacks, companion strikes and area spill pass only the
	  native attack validation, so it answers for the duel too;
	- a round begins with everyone standing and rid of the last round's
	  abnormal states;
	- a fighter's join while the verdict shows is busy, not queued;
	- the request door paces a flood per character and command;
	- a board page past the end answers the last page.

===========================================================================
*/

package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/platform/pvprating"
)

// duelEdgeStateMs is the test abnormal state's length: longer than a
// round's reset, so only the clear can end it.
const duelEdgeStateMs = 60_000

/*
================
TestPvpDuelAttackValidationFollowsTheDuel

The native attack validation (basic attacks, companion strikes, area
spill) seals the duel's edge and the protected phases, and admits
opponents in a round even past the PK cap.
================
*/
func TestPvpDuelAttackValidationFollowsTheDuel(t *testing.T) {
	r := newDuelRig(t)
	match := r.startOneVsOne(t)
	fighter, opponent, outsider := r.chars[0], r.chars[1], r.chars[2]
	now := r.clock.NowMs()
	if code := r.rt.playerAttackTargetRefusal(testDivision, fighter, opponent, now); code != pvpDuelSealedRefusal {
		t.Fatalf("an opponent's basic attack in the countdown answered %#x, want %#x", code, pvpDuelSealedRefusal)
	}
	r.fight(t, match)
	now = r.clock.NowMs()
	fighter.PK = &domain.PKRecord{Penalty: playerCombatMaxPenalty, DailyCount: playerCombatMaxDailyPK}
	if code := r.rt.playerAttackTargetRefusal(testDivision, fighter, opponent, now); code != 0 {
		t.Fatalf("a round's basic attack at the PK cap answered %#x, want admitted", code)
	}
	for _, pair := range [][2]*enterworld.Character{{outsider, fighter}, {fighter, outsider}} {
		if code := r.rt.playerAttackTargetRefusal(testDivision, pair[0], pair[1], now); code != pvpDuelSealedRefusal {
			t.Fatalf("%s on %s answered %#x, want the duel's edge", pair[0].Name, pair[1].Name, code)
		}
	}
	if code := r.rt.playerAttackRefusal(testDivision, fighter, outsider, now, playerAttackIndirect); code == 0 {
		t.Fatal("a fighter's area spilled onto an outsider")
	}
}

/*
================
TestPvpDuelRoundBeginsClean

A fighter who falls in the protected countdown starts the round
standing, and a frozen survivor starts the next round free.
================
*/
func TestPvpDuelRoundBeginsClean(t *testing.T) {
	r := newDuelRig(t)
	match := r.startOneVsOne(t)
	duelRigKill(r.chars[0])
	r.fight(t, match)
	r.tick(100 * time.Millisecond)
	if !enterworld.CharacterAlive(r.chars[0]) || match.wins != [pvpDuelSides]uint8{} {
		t.Fatalf("alive %v wins %v: a countdown death decided the round", enterworld.CharacterAlive(r.chars[0]), match.wins)
	}
	survivor := r.chars[0]
	record := abnormal.Record{Status: abnormal.Frostbite, Level: 1, Grade: 1, DurationMs: duelEdgeStateMs,
		SourceGID: enterworld.ObjectIDForCharacter(r.chars[1])}
	r.rt.applyPlayerAbnormalInDoor(testDivision, survivor, false, []abnormal.Record{record}, r.clock.NowMs()).commit()
	// No block left means no state left.
	frozen := func() bool {
		block := r.rt.playerAbnormal(testDivision, survivor.Name)
		return block != nil && block.Has(abnormal.Frostbite)
	}
	if !frozen() {
		t.Fatal("the fixture did not freeze the survivor")
	}
	r.winRound(t, match)
	if frozen() {
		t.Fatal("the survivor carried the frost into the next round")
	}
}

/*
================
TestPvpDuelJoinWhileTheVerdictShowsIsBusy
================
*/
func TestPvpDuelJoinWhileTheVerdictShowsIsBusy(t *testing.T) {
	r := newDuelRig(t)
	match := r.startOneVsOne(t)
	r.fight(t, match)
	for match.phase != wire.PvpDuelPhaseOver {
		r.winRound(t, match)
	}
	result := r.request(r.chars[0], wire.PvpDuelJoin, pvprating.Mode1v1)
	if len(result.Frames) != 1 || result.Frames[0].Payload[1] != wire.PvpDuelRefuseBusy {
		t.Fatalf("a join under the verdict answered %+v, want busy", result.Frames)
	}
}

/*
================
TestPvpDuelPacesAFlood

A second ask of one command inside the gap goes unanswered; another
command, or the same after the gap, is answered.
================
*/
func TestPvpDuelPacesAFlood(t *testing.T) {
	r := newDuelRig(t)
	asker := r.chars[0]
	if len(r.request(asker, wire.PvpDuelStatus).Frames) != 1 {
		t.Fatal("the first status ask went unanswered")
	}
	if again := r.request(asker, wire.PvpDuelStatus); len(again.Frames) != 0 || again.DiagnosticRefusal != "pvp-duel-paced" {
		t.Fatalf("a flood's status ask answered %+v", again)
	}
	if len(r.request(asker, wire.PvpDuelBoard, pvprating.Mode1v1, 0, 0).Frames) != 1 {
		t.Fatal("a board ask beside the status ask went unanswered")
	}
	if len(r.request(r.chars[1], wire.PvpDuelStatus).Frames) != 1 {
		t.Fatal("another character's ask was paced")
	}
	r.clock.Advance(pvpDuelAskGapMs * time.Millisecond)
	if len(r.request(asker, wire.PvpDuelStatus).Frames) != 1 {
		t.Fatal("a status ask after the gap went unanswered")
	}
}

/*
================
TestPvpDuelBoardPagePastTheEndAnswersTheLast
================
*/
func TestPvpDuelBoardPagePastTheEndAnswersTheLast(t *testing.T) {
	r := newDuelRig(t)
	r.ratings.Settle(pvprating.Result{Mode: pvprating.Mode1v1, Winners: []int64{r.chars[0].ID}, Losers: []int64{r.chars[1].ID}, At: r.clock.Now()})
	result := r.request(r.chars[0], wire.PvpDuelBoard, pvprating.Mode1v1, 5, 0)
	payload := result.Frames[0].Payload
	// kind, mode, u16 page (byte 2), u16 pages, u32 total, u8 count (byte 10).
	if payload[2] != 0 || payload[3] != 0 || payload[10] != 2 {
		t.Fatalf("board %v, want page 0 with both rows", payload)
	}
}
