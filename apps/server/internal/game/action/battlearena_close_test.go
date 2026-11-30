/*
===========================================================================

battlearena_close_test.go - the Battle Arena close's order (#3910)

The reference close sends the end {5, mode} to the whole server and
only then, once the shard manager has heard the close and asked for
each layer's close, moves the residents out. The port's evacuation
pushes its moves at once while the end leaves with the tick's
publication, so the layer closes on the tick after the end.

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/instance"
)

/*
================
arenaE2E.closeMatches

Runs the close: the tick at the define's end (EvacuateAfterMs after
the verdict), which sends the end, and the next tick, which closes the
layers and moves everyone home.
================
*/
func (e *arenaE2E) closeMatches() {
	e.tick(battlearena.EvacuateAfterMs)
	e.tick(0)
}

/*
================
TestArenaCloseSendsTheEndBeforeTheEvacuation

At the close tick every fighter still stands in the layer when the end
is published, so no client sees its teleport before the end; the next
tick moves them out and sends no second end.
================
*/
func TestArenaCloseSendsTheEndBeforeTheEvacuation(t *testing.T) {
	fighters := arenaFighters(4, 40)
	rt, clock, pushes := newArenaRuntime(t, fighters...)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom}, arenaRandomBucket(fighters))
	match := onlyArenaMatch(t, rt)
	clock.now = clock.now.Add(time.Duration(battlearena.StartCountdownMs) * time.Millisecond)
	rt.advanceBattleArenaMatches(clock.NowMs())
	clock.now = time.UnixMilli(match.endsMs)
	rt.advanceBattleArenaMatches(clock.NowMs())
	if match.closeMs == 0 {
		t.Fatal("fixture: the verdict did not set the close")
	}

	clock.now = time.UnixMilli(match.closeMs)
	heard := arenaPublish(rt.advanceBattleArenaMatches(clock.NowMs()))
	if arenaHeardLead(heard, 0x05, battlearena.ModeRandom) < 0 {
		t.Fatal("the close did not send the server the end {5, mode}")
	}
	for _, c := range fighters {
		if instance.ID(domain.CharacterWorldInstance(c)) != match.lease.ID {
			t.Fatalf("%s was moved out before the end {5} was published", c.Name)
		}
	}

	heard = arenaPublish(rt.advanceBattleArenaMatches(clock.NowMs()))
	if arenaHeardLead(heard, 0x05) >= 0 {
		t.Fatal("the evacuation's tick sent the end again")
	}
	for _, c := range fighters {
		if instance.ID(domain.CharacterWorldInstance(c)) == match.lease.ID {
			t.Fatalf("%s still stands in the closed arena", c.Name)
		}
		if pushes.has(c.Name, 0x05) {
			t.Fatalf("%s heard the end privately; it is the server's", c.Name)
		}
	}
	if live, open := rt.Monsters.PopulationLease(testDivision, match.lease.ID); open && live == match.lease {
		t.Fatal("the closed match still holds its layer")
	}
	rt.battleArena.matches.mu.Lock()
	left := len(rt.battleArena.matches.list)
	rt.battleArena.matches.mu.Unlock()
	if left != 0 {
		t.Fatalf("matches after the evacuation = %d, want none", left)
	}
}

/*
================
TestArenaWindowCloseEndsTheEarlierMatchFirst

A window opening ten minutes after another closes at the instant the
earlier match's define ends. Here the earlier match was armed 50 ms
after its own window's close, so its close falls 50 ms after the newer
window's: the newer window's close still sends the earlier end before
its own arm, the earlier layer closes on the next tick, and the newer
match keeps running.
================
*/
func TestArenaWindowCloseEndsTheEarlierMatchFirst(t *testing.T) {
	const armLagMs = 50
	fighters := arenaFighters(8, 40)
	early, late := fighters[:4], fighters[4:]
	rt, clock, _ := newArenaRuntime(t, fighters...)
	earlyEdge := time.Date(2026, 1, 5, 2, 30, 0, 0, time.UTC)
	clock.now = earlyEdge.Add(armLagMs * time.Millisecond)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom, RuleMask: battlearena.MaskScore}, arenaRandomBucket(early))
	first := onlyArenaMatch(t, rt)
	clock.now = time.UnixMilli(first.beginMs)
	rt.advanceBattleArenaMatches(clock.NowMs())
	clock.now = time.UnixMilli(first.endsMs)
	rt.advanceBattleArenaMatches(clock.NowMs())
	if first.closeMs == 0 {
		t.Fatal("fixture: the verdict did not set the close")
	}

	// The newer window: open from 02:30, closing at 02:40, the earlier
	// define's end.
	rt.BattleArenaSlots = []battlearena.Slot{{Mode: battlearena.ModeRandom, OpenMinute: 2*60 + 30, RuleMask: battlearena.MaskScore}}
	for _, entries := range arenaRandomBucket(late) {
		for _, entry := range entries {
			rt.battleArena.book.Add(entry)
		}
	}
	lateClose := earlyEdge.Add(battlearena.ParticipationWindow)
	clock.now = lateClose.Add(-time.Second)
	rt.advanceBattleArena(clock.NowMs())
	clock.now = lateClose
	if clock.NowMs() >= first.closeMs {
		t.Fatal("fixture: the earlier close must trail the newer window's close")
	}
	heard := arenaPublish(rt.advanceBattleArena(clock.NowMs()))
	end, arm := arenaHeardLead(heard, 0x05, battlearena.ModeRandom), arenaHeardLead(heard, 0x04, battlearena.ModeRandom)
	if arm < 0 {
		t.Fatal("fixture: the newer window fielded no match")
	}
	if end < 0 || end > arm {
		t.Fatalf("the earlier end came at %d, the newer arm at %d: want the end first", end, arm)
	}
	for _, c := range early {
		if instance.ID(domain.CharacterWorldInstance(c)) != first.lease.ID {
			t.Fatalf("%s left the earlier layer on the end's own tick", c.Name)
		}
	}

	clock.now = clock.now.Add(time.Duration(armLagMs) * time.Millisecond)
	heard = arenaPublish(rt.advanceBattleArena(clock.NowMs()))
	if arenaHeardLead(heard, 0x05) >= 0 {
		t.Fatal("the earlier close sent its end twice")
	}
	for _, c := range early {
		if instance.ID(domain.CharacterWorldInstance(c)) == first.lease.ID {
			t.Fatalf("%s still stands in the earlier, closed layer", c.Name)
		}
	}
	second := onlyArenaMatch(t, rt)
	second.mu.Lock()
	closing := second.closeMs != 0 || second.endNoticed
	second.mu.Unlock()
	if second == first || closing {
		t.Fatal("the newer match did not keep running past the earlier close")
	}
	for _, c := range late {
		if instance.ID(domain.CharacterWorldInstance(c)) != second.lease.ID {
			t.Fatalf("%s is not in the newer match's layer", c.Name)
		}
	}
}

/*
================
TestArenaCloseEndsAnEmptyWindowServerWide

The reference schedule end runs the close for its mode every time, so a
window nobody applied to still ends server-wide at its define's end:
the participation's close plus the play time, not before.
================
*/
func TestArenaCloseEndsAnEmptyWindowServerWide(t *testing.T) {
	// One bystander, online and applying to nothing, hears the server.
	rt, clock, _ := newArenaRuntime(t, arenaFighters(1, 40)...)
	end := []byte{0x05, battlearena.ModeRandom}
	tick := func(at time.Time) [][]byte {
		clock.now = at
		return arenaPublish(rt.advanceBattleArena(at.UnixMilli()))
	}
	tick(time.Date(2026, 1, 5, 2, 25, 0, 0, time.UTC))
	if heard := tick(time.Date(2026, 1, 5, 2, 30, 0, 0, time.UTC)); arenaHeardLead(heard, end...) >= 0 {
		t.Fatal("the participation's close sent the end")
	}
	if heard := tick(time.Date(2026, 1, 5, 2, 39, 59, 0, time.UTC)); arenaHeardLead(heard, end...) >= 0 {
		t.Fatal("the end came before the define's end")
	}
	if heard := tick(time.Date(2026, 1, 5, 2, 40, 0, 0, time.UTC)); arenaHeardLead(heard, end...) < 0 {
		t.Fatalf("the empty window's define end sent no end: % X", heard)
	}
}

/*
================
TestArenaCloseEndsAFieldedWindowOnce

A fielded window's end is heard once, whether its match or the
schedule's define end sends it first.
================
*/
func TestArenaCloseEndsAFieldedWindowOnce(t *testing.T) {
	fighters := arenaFighters(8, 40)
	rt, clock, _ := newArenaRuntime(t, fighters...)
	clock.now = time.Date(2026, 1, 5, 2, 25, 0, 0, time.UTC)
	apply := []byte{battlearena.ActionApply, battlearena.ModeRandom, battlearena.RuleScore}
	for _, c := range fighters {
		if got := battleArenaReply(t, rt.HandleBattleArenaRequest(testDivision, c, apply)); got[1] != battlearena.AnswerAccepted {
			t.Fatalf("%s applied: % X", c.Name, got)
		}
	}
	ends := 0
	for at := clock.now; !at.After(time.Date(2026, 1, 5, 2, 41, 0, 0, time.UTC)); at = at.Add(time.Second) {
		clock.now = at
		for _, payload := range arenaPublish(rt.advanceBattleArena(at.UnixMilli())) {
			if len(payload) > 1 && payload[0] == 0x05 && payload[1] == battlearena.ModeRandom {
				ends++
			}
		}
	}
	if ends != 1 {
		t.Fatalf("the fielded window ended %d times, want once", ends)
	}
}
