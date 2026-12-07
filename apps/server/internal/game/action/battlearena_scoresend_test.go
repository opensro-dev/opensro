/*
===========================================================================

battlearena_scoresend_test.go - when the Battle Arena team score goes out

Both rules' score changes send the team score at once when more than
three seconds have passed since the last send, else mark it for the
paced tick; the immediate send leaves an earlier mark standing; the
verdict flushes a marked score before its end notice; a flag's take or
drop marks nothing.

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
arenaLeadCount

How many of a fighter's arena notices start with lead.
================
*/
func arenaLeadCount(p *arenaPushes, name string, lead ...byte) int {
	count := 0
	for _, payload := range p.payloads(name) {
		if len(payload) >= len(lead) && string(payload[:len(lead)]) == string(lead) {
			count++
		}
	}
	return count
}

/*
================
arenaLeadIndex

The index of a fighter's first arena notice starting with lead, -1 for
none.
================
*/
func arenaLeadIndex(p *arenaPushes, name string, lead ...byte) int {
	for index, payload := range p.payloads(name) {
		if len(payload) >= len(lead) && string(payload[:len(lead)]) == string(lead) {
			return index
		}
	}
	return -1
}

/*
================
arenaRecordPushes

Records every frame the runtime pushes from now on, beside its rig's
own recorder (the Flag rigs drop theirs).
================
*/
func arenaRecordPushes(rt *Runtime) *arenaPushes {
	pushes := &arenaPushes{byName: map[string][]wire.Frame{}}
	prev := rt.PushCharacterFrames
	rt.PushCharacterFrames = func(division, name string, frames []wire.Frame) {
		pushes.mu.Lock()
		pushes.byName[name] = append(pushes.byName[name], frames...)
		pushes.mu.Unlock()
		if prev != nil {
			prev(division, name, frames)
		}
	}
	return pushes
}

/*
================
arenaScoreSides

A Score match after its countdown and its first fighter of each side.
================
*/
func arenaScoreSides(t *testing.T) (*Runtime, *fakeClock, *arenaPushes, *battleArenaMatch, *enterworld.Character, *enterworld.Character) {
	t.Helper()
	fighters := arenaFighters(4, 40)
	rt, clock, pushes := newArenaRuntime(t, fighters...)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom}, arenaRandomBucket(fighters))
	match := onlyArenaMatch(t, rt)
	var a, b *enterworld.Character
	for _, c := range fighters {
		if match.participants[c.ID].side == 0 && a == nil {
			a = c
		}
		if match.participants[c.ID].side == 1 && b == nil {
			b = c
		}
	}
	clock.now = clock.now.Add(time.Duration(battlearena.StartCountdownMs) * time.Millisecond)
	rt.advanceBattleArenaMatches(clock.NowMs())
	if !match.begun {
		t.Fatal("fixture: the match did not begin")
	}
	return rt, clock, pushes, match, a, b
}

/*
================
TestArenaScoreChangeSendsTheTeamScoreAtOnce

A Score kill more than three seconds after the last team score sends it
to every participant at once, after the scorer's {0xFF, 0x40}; one
within three seconds only marks it; a monster kill past the three
seconds sends it at once and leaves the earlier mark, which the paced
tick then sends three seconds later.
================
*/
func TestArenaScoreChangeSendsTheTeamScoreAtOnce(t *testing.T) {
	rt, clock, pushes, match, a, b := arenaScoreSides(t)
	sentA, sentB := arenaLeadCount(pushes, a.Name, 0xFF, 0x41), arenaLeadCount(pushes, b.Name, 0xFF, 0x41)

	rt.battleArenaRecordDeath(testDivision, b, a)
	if got := arenaLeadCount(pushes, a.Name, 0xFF, 0x41); got != sentA+1 {
		t.Fatalf("the scorer heard %d team scores on the kill, want %d (at once, no tick)", got-sentA, 1)
	}
	if got := arenaLeadCount(pushes, b.Name, 0xFF, 0x41); got != sentB+1 {
		t.Fatalf("the other side heard %d team scores on the kill, want 1", got-sentB)
	}
	if points, team := arenaLeadIndex(pushes, a.Name, 0xFF, 0x40), arenaLeadIndex(pushes, a.Name, 0xFF, 0x41); points < 0 || points > team {
		t.Fatalf("the scorer's {0xFF, 0x40} at %d, the team score at %d: want the points first", points, team)
	}

	// Within three seconds: marked, not sent.
	clock.now = clock.now.Add(time.Millisecond)
	rt.battleArenaRecordDeath(testDivision, b, a)
	if got := arenaLeadCount(pushes, a.Name, 0xFF, 0x41); got != sentA+1 {
		t.Fatalf("a kill within %d ms of the last team score sent it", battlearena.ScoreBroadcastEveryMs)
	}

	// Past three seconds, a monster kill sends at once.
	clock.now = clock.now.Add(time.Duration(battlearena.ScoreBroadcastEveryMs) * time.Millisecond)
	giant := monster.Instance{Gid: arenaSpotMonster(t, match, 900, 8)}
	rt.battleArenaMonsterKill(testDivision, a, simulation.MonsterDamageResult{
		Fatal: true, Population: match.lease, Instance: giant,
	}, simulation.Spawn{}, clock.NowMs())
	if got := arenaLeadCount(pushes, a.Name, 0xFF, 0x41); got != sentA+2 {
		t.Fatalf("a monster kill more than %d ms after the last team score did not send it at once", battlearena.ScoreBroadcastEveryMs)
	}
	sentAt := clock.NowMs()

	// The earlier mark stands: the paced tick sends once more, only
	// after three more seconds.
	for clock.NowMs() <= sentAt+battlearena.ScoreBroadcastEveryMs {
		arenaRuleFiring(rt, clock, match)
		if clock.NowMs() <= sentAt+battlearena.ScoreBroadcastEveryMs && arenaLeadCount(pushes, a.Name, 0xFF, 0x41) != sentA+2 {
			t.Fatalf("the paced tick sent the team score %d ms after the immediate send", clock.NowMs()-sentAt)
		}
	}
	if got := arenaLeadCount(pushes, a.Name, 0xFF, 0x41); got != sentA+3 {
		t.Fatalf("team scores after the paced tick = %d, want %d: the immediate send cleared the earlier mark", got-sentA, 3)
	}
}

/*
================
TestArenaVerdictFlushesThePendingTeamScore

A team score marked within three seconds of the last send goes out at
the verdict, with no time test, before the results.
================
*/
func TestArenaVerdictFlushesThePendingTeamScore(t *testing.T) {
	rt, clock, pushes, match, a, b := arenaScoreSides(t)
	clock.now = time.UnixMilli(match.endsMs - 100)
	rt.battleArenaRecordDeath(testDivision, b, a)
	clock.now = clock.now.Add(time.Millisecond)
	rt.battleArenaRecordDeath(testDivision, b, a)
	sent := arenaLeadCount(pushes, b.Name, 0xFF, 0x41)

	clock.now = time.UnixMilli(match.endsMs)
	rt.advanceBattleArenaMatches(match.endsMs)
	endAt := arenaLeadIndex(pushes, b.Name, 0x09, uint8(match.plan.Mode))
	if endAt < 0 {
		t.Fatal("fixture: no verdict at the match's end")
	}
	if got := arenaLeadCount(pushes, b.Name, 0xFF, 0x41); got != sent+1 {
		t.Fatalf("team scores at the verdict = %d, want 1: the pending score was not flushed", got-sent)
	}
	last := -1
	for index, payload := range pushes.payloads(b.Name) {
		if len(payload) >= 2 && payload[0] == 0xFF && payload[1] == 0x41 {
			last = index
		}
	}
	if last > endAt {
		t.Fatalf("the flushed team score (%d) came after the result (%d)", last, endAt)
	}
}

/*
================
TestArenaFlagKillSendsTheFlagScoreAtOnce

A Flag kill more than three seconds after the last flag score sends
{0xFF, 0x88} to both sides at once, with no tick.
================
*/
func TestArenaFlagKillSendsTheFlagScoreAtOnce(t *testing.T) {
	rt, _, _, red, blue := arenaFlagRedBlue(t)
	pushes := arenaRecordPushes(rt)
	rt.battleArenaRecordDeath(testDivision, red, blue)
	for _, c := range []*enterworld.Character{red, blue} {
		if got := arenaLeadCount(pushes, c.Name, 0xFF, 0x88); got != 1 {
			t.Fatalf("%s heard %d flag scores on the kill, want 1 at once", c.Name, got)
		}
	}
}

/*
================
TestArenaFlagTakeAndDropMarkNoScore

Taking a fallen flag and the carry's timeout drop change neither side's
flag score and send none: over the whole carry and after its drop no
{0xFF, 0x88} goes out.
================
*/
func TestArenaFlagTakeAndDropMarkNoScore(t *testing.T) {
	rt, clock, match, _, blue, ground := arenaFlagDroppedAt(t, func(match *battleArenaMatch) simulation.Spawn {
		return arenaPoleSpawn(match, arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral))
	})
	rt.MovementQuery = func(from, _ simulation.Spawn) simulation.MonsterSpawnMove {
		return simulation.MonsterSpawnMove{Rest: from}
	}
	// Let the kill's pending score go out first.
	for range 5 {
		arenaRuleFiring(rt, clock, match)
	}
	pushes := arenaRecordPushes(rt)
	fall := arenaPoleSpawn(match, arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral))
	arenaStandAt(rt, blue, simulation.Spawn{RegionID: fall.RegionID, X: fall.X + 1, Y: fall.Y, Z: fall.Z})
	arenaFlagTick(rt, clock, 1)
	if rt.battleArenaFlagSelect(testDivision, blue, ground); !match.flag.Carrying(blue.ID) {
		t.Fatal("fixture: the fallen flag was not taken")
	}
	takenAt := clock.NowMs()
	for clock.NowMs() <= takenAt+battlearena.FlagCarryMs+2*battlearena.ScoreBroadcastEveryMs {
		arenaRuleFiring(rt, clock, match)
	}
	if match.flag.Carrying(blue.ID) {
		t.Fatal("fixture: the carry did not time out")
	}
	if got := arenaLeadCount(pushes, blue.Name, 0xFF, 0x88); got != 0 {
		t.Fatalf("flag scores over the take and the drop = %d, want 0", got)
	}
}
