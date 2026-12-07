/*
===========================================================================

battlearena_match_test.go - Battle Arena matches: fielding, the clock,
points, results and the switch off

===========================================================================
*/
package action

import (
	"encoding/binary"
	"fmt"
	"sync"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
arenaPushes

The frames pushed to each character.
================
*/
type arenaPushes struct {
	mu     sync.Mutex
	byName map[string][]wire.Frame
}

/*
================
arenaPushes.codes

The 0x34D2 payloads pushed to a character, as (code, sub) pairs:
an 0xFF answer reads its sub, any other code reads 0.
================
*/
func (p *arenaPushes) payloads(name string) [][]byte {
	p.mu.Lock()
	defer p.mu.Unlock()
	var out [][]byte
	for _, frame := range p.byName[name] {
		if frame.Opcode == wire.OpBattleArenaNotice {
			out = append(out, frame.Payload)
		}
	}
	return out
}

/*
================
arenaPushes.has

Whether a character heard a 0x34D2 frame with the given leading bytes.
================
*/
func (p *arenaPushes) has(name string, lead ...byte) bool {
	for _, payload := range p.payloads(name) {
		if len(payload) < len(lead) {
			continue
		}
		match := true
		for index, b := range lead {
			if payload[index] != b {
				match = false
				break
			}
		}
		if match {
			return true
		}
	}
	return false
}

/*
================
newArenaRuntime

The engine rig: the switch on, the Score worlds registered, a pinned
coin (side 0 first), characters admitted at the test start pose.
================
*/
func newArenaRuntime(t *testing.T, characters ...*enterworld.Character) (*Runtime, *fakeClock, *arenaPushes) {
	t.Helper()
	if err := instance.RegisterPortOnly(instance.BattleArenaDefinitions()); err != nil {
		t.Fatal(err)
	}
	deps := &enterworld.Deps{
		Characters: enterworld.StaticCharacterSource{testDivision: characters},
		Items:      testItems(),
		NpcSpawns:  enterworld.NpcSpawnConfig{Roster: simulation.DefaultNpcRoster()},
	}
	rt := NewRuntime(deps, nil)
	clock := &fakeClock{now: time.Date(2026, 1, 5, 2, 30, 0, 0, time.UTC)}
	rt.Now = clock.Now
	pushes := &arenaPushes{byName: map[string][]wire.Frame{}}
	rt.PushCharacterFrames = func(_, name string, frames []wire.Frame) {
		pushes.mu.Lock()
		pushes.byName[name] = append(pushes.byName[name], frames...)
		pushes.mu.Unlock()
	}
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(nil, nil))
	rt.ConfigureBattleArena("on")
	if rt.battleArena == nil || rt.battleArenaMatcher == nil {
		t.Fatal("ConfigureBattleArena(on) installed no matcher")
	}
	rt.battleArenaFlip = func() bool { return true }
	for index, c := range characters {
		admitInstanceWorldCharacter(t, rt, c, uint64(index+1), instanceWorldTestStart)
	}
	return rt, clock, pushes
}

/*
================
arenaFighters

n level-level characters with ids from 1.
================
*/
func arenaFighters(n int, level int64) []*enterworld.Character {
	out := make([]*enterworld.Character, 0, n)
	for index := 0; index < n; index++ {
		c := rebirthTestCharacter(level, 100)
		c.ID = int64(index + 1)
		c.Name = fmt.Sprintf("Arena%d", index+1)
		out = append(out, c)
	}
	return out
}

/*
================
arenaRandomBucket

Random/Score applications for the characters, as the book's close
hands them over.
================
*/
func arenaRandomBucket(characters []*enterworld.Character) map[int][]battlearena.Entry {
	var entries []battlearena.Entry
	for _, c := range characters {
		entries = append(entries, battlearena.Entry{
			Division: testDivision, CharacterID: c.ID, Name: c.Name,
			Gid: enterworld.ObjectIDForCharacter(c), Mode: battlearena.ModeRandom,
			Rule: battlearena.RuleScore, Level: int(*c.Level),
		})
	}
	return map[int][]battlearena.Entry{battlearena.Bucket(battlearena.ModeRandom, battlearena.RuleScore): entries}
}

/*
================
arenaPublish

Publishes a tick's returned frames as the ticker would: each captured
send runs (Deliver), and every other batch's arena payloads are
returned, in order, as what the whole division heard.
================
*/
func arenaPublish(out []simulation.DivisionFrames) [][]byte {
	var heard [][]byte
	for _, routed := range out {
		if routed.Deliver != nil {
			routed.Deliver()
			continue
		}
		for _, frame := range routed.Frames {
			if frame.Opcode == wire.OpBattleArenaNotice {
				heard = append(heard, frame.Payload)
			}
		}
	}
	return heard
}

/*
================
arenaHeardLead

The index of the first payload that starts with lead, -1 for none.
================
*/
func arenaHeardLead(heard [][]byte, lead ...byte) int {
	for index, payload := range heard {
		if len(payload) >= len(lead) && string(payload[:len(lead)]) == string(lead) {
			return index
		}
	}
	return -1
}

/*
================
onlyArenaMatch
================
*/
func onlyArenaMatch(t *testing.T, rt *Runtime) *battleArenaMatch {
	t.Helper()
	rt.battleArena.matches.mu.Lock()
	defer rt.battleArena.matches.mu.Unlock()
	if len(rt.battleArena.matches.list) != 1 {
		t.Fatalf("running matches = %d, want 1", len(rt.battleArena.matches.list))
	}
	return rt.battleArena.matches.list[0]
}

/*
================
TestArenaMatchFieldsOntoTheScoreWorldAtItsGates
================
*/
func TestArenaMatchFieldsOntoTheScoreWorldAtItsGates(t *testing.T) {
	fighters := arenaFighters(8, 40)
	rt, clock, pushes := newArenaRuntime(t, fighters...)

	heard := arenaPublish(rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom, RuleMask: battlearena.MaskScore}, arenaRandomBucket(fighters)))
	match := onlyArenaMatch(t, rt)

	// The arm goes once to the whole server, not to each fighter.
	if arenaHeardLead(heard, 0x04, battlearena.ModeRandom, battlearena.RuleScore) < 0 {
		t.Fatal("the server did not hear the arena set {4, mode, rule}")
	}
	if match.world.ID != 48 {
		t.Fatalf("match world = %d, want INS_ARENA_SCORE_8 (48)", match.world.ID)
	}
	if len(match.order) != 8 {
		t.Fatalf("entered = %d, want all 8", len(match.order))
	}
	sides := [2]int{}
	for _, c := range fighters {
		if got := instance.ID(domain.CharacterWorldInstance(c)); got != match.lease.ID {
			t.Fatalf("%s stands in world %d, not the match layer", c.Name, got)
		}
		p := match.participants[c.ID]
		sides[p.side]++
		pose := rt.liveSpawn(simulation.WorldKey(testDivision, c.Name), c, clock.NowMs())
		if pose.RegionID != match.world.Gates[p.side].RegionID {
			t.Fatalf("%s landed in region %d, want its gate's %d", c.Name, pose.RegionID, match.world.Gates[p.side].RegionID)
		}
		if pushes.has(c.Name, 0x04) {
			t.Fatalf("%s heard the arena set privately; it is the server's", c.Name)
		}
		if !pushes.has(c.Name, 0xFF, 0xF0) {
			t.Fatalf("%s did not hear the match state {0xFF, 0xF0}", c.Name)
		}
	}
	if sides != [2]int{4, 4} {
		t.Fatalf("sides = %v, want 4 a side", sides)
	}
}

/*
================
TestArenaMatchScoresKillsAndPaysTheResult
================
*/
func TestArenaMatchScoresKillsAndPaysTheResult(t *testing.T) {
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
	if !pushes.has(a.Name, 0x08) {
		t.Fatal("the begin {8, play ms} was not sent")
	}
	if !rt.battleArenaHostile(testDivision, a, b) || rt.battleArenaHostile(testDivision, a, a) {
		t.Fatal("opposite sides are enemies; a participant is no enemy of their own side")
	}

	rt.battleArenaRecordDeath(testDivision, b, a)
	if match.score[0] != battlearena.PointsPlayerKill || match.participants[a.ID].points != battlearena.PointsPlayerKill {
		t.Fatalf("player kill: score %v, scorer %d; want %d to side 0 and the scorer", match.score,
			match.participants[a.ID].points, battlearena.PointsPlayerKill)
	}
	if !pushes.has(a.Name, 0xFF, 0x40) {
		t.Fatal("the scorer did not hear {0xFF, 0x40, points}")
	}

	// A giant credited to the fatal blow's dealer: B.
	giant := monster.Instance{Gid: arenaSpotMonster(t, match, 900, 8)}
	rt.battleArenaMonsterKill(testDivision, b, simulation.MonsterDamageResult{
		Fatal: true, Population: match.lease, Instance: giant,
		Contributions: []simulation.MonsterContribution{
			{CreditGID: enterworld.ObjectIDForCharacter(a), Damage: 10},
			{CreditGID: enterworld.ObjectIDForCharacter(b), Damage: 50},
		},
	}, simulation.Spawn{}, clock.NowMs())
	if match.score[1] != 8 {
		t.Fatalf("giant kill: side 1 = %d, want 8", match.score[1])
	}

	// The paced team score goes out on the tick.
	clock.now = clock.now.Add(time.Duration(battlearena.ScoreBroadcastEveryMs) * time.Millisecond)
	rt.advanceBattleArenaMatches(clock.NowMs())
	if !pushes.has(a.Name, 0xFF, 0x41) {
		t.Fatal("the team score {0xFF, 0x41} was not sent")
	}

	// The clock: side 1 leads 8 to 6 and wins.
	clock.now = clock.now.Add(time.Duration(battlearena.PlayMs) * time.Millisecond)
	rt.advanceBattleArenaMatches(clock.NowMs())
	if match.outcome != battlearena.OutcomeSideB {
		t.Fatalf("outcome = %d, want side B", match.outcome)
	}
	if pushes.has(a.Name, 0x05) {
		t.Fatal("the verdict sent the end {5}; the close sends it")
	}
	if !pushes.has(b.Name, 0x09, battlearena.ModeRandom, battlearena.WireWin, 5) {
		t.Fatal("the winner's result is not {9, mode, win, 5 coins, ...}")
	}
	if !pushes.has(a.Name, 0x09, battlearena.ModeRandom, battlearena.WireLose, 1) {
		t.Fatal("the loser's result is not {9, mode, lose, 1 coin, ...}")
	}

	// The close at the match's end returns everyone; the end sends no
	// revival notice {0xFF, 0xF1}.
	if pushes.has(a.Name, 0xFF, 0xF1) {
		t.Fatal("the end sent the revival notice {0xFF, 0xF1}")
	}
	clock.now = clock.now.Add(time.Duration(battlearena.EvacuateAfterMs) * time.Millisecond)
	if heard := arenaPublish(rt.advanceBattleArenaMatches(clock.NowMs())); arenaHeardLead(heard, 0x05, battlearena.ModeRandom) < 0 {
		t.Fatal("the close did not send the server the end {5, mode}")
	}
	// The layer closes on the tick after the end
	// (TestArenaCloseSendsTheEndBeforeTheEvacuation).
	rt.advanceBattleArenaMatches(clock.NowMs())
	for _, c := range fighters {
		if instance.ID(domain.CharacterWorldInstance(c)) == match.lease.ID {
			t.Fatalf("%s still stands in the closed arena", c.Name)
		}
	}
}

// The reference servers' match clock for a scheduled match, as instants
// after the arm: the begin waits out 15,000 ms; the mode define's row
// (900 s, its game starting 300 s in) leaves 600,000 ms of play; the
// verdict comes once less than 15 s of the define remain, and the close
// is the define's end.
const (
	nativeArenaBeginAfterArmMs   = 15 * 1000
	nativeArenaPlayMs            = 600 * 1000
	nativeArenaVerdictAfterArmMs = 585 * 1000
	nativeArenaCloseAfterArmMs   = 600 * 1000
)

/*
================
TestArenaMatchRunsTheNativeClock

The begin, the play time it announces, the verdict and the close land
where the reference servers put them, and the close sends no
{0xFF, 0xF1}: that line is the dead fighter's revival notice.
================
*/
func TestArenaMatchRunsTheNativeClock(t *testing.T) {
	fighters := arenaFighters(4, 40)
	rt, clock, pushes := newArenaRuntime(t, fighters...)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom}, arenaRandomBucket(fighters))
	match := onlyArenaMatch(t, rt)
	name := fighters[0].Name
	armed := clock.now
	at := func(ms int64) {
		clock.now = armed.Add(time.Duration(ms) * time.Millisecond)
		rt.advanceBattleArenaMatches(clock.NowMs())
	}

	at(nativeArenaBeginAfterArmMs - 1)
	if pushes.has(name, 0x08) {
		t.Fatal("the begin came before 15 s after the arm")
	}
	at(nativeArenaBeginAfterArmMs)
	begin := []byte{0x08, 0, 0, 0, 0}
	binary.LittleEndian.PutUint32(begin[1:], nativeArenaPlayMs)
	if !pushes.has(name, begin...) {
		t.Fatalf("the begin is not {8, %d ms}", nativeArenaPlayMs)
	}

	at(nativeArenaVerdictAfterArmMs - 1)
	if match.outcome != battleArenaOutcomeOpen {
		t.Fatal("the verdict came before the define's last 15 s")
	}
	at(nativeArenaVerdictAfterArmMs)
	if match.outcome == battleArenaOutcomeOpen {
		t.Fatal("no verdict with less than 15 s of the define left")
	}
	if pushes.has(name, 0xFF, 0xF1) {
		t.Fatal("the end sent the revival notice {0xFF, 0xF1}")
	}

	at(nativeArenaCloseAfterArmMs - 1)
	for _, c := range fighters {
		if instance.ID(domain.CharacterWorldInstance(c)) != match.lease.ID {
			t.Fatalf("%s left the arena before the define's end", c.Name)
		}
	}
	// The define's end sends the end; the next tick closes the layer.
	at(nativeArenaCloseAfterArmMs)
	at(nativeArenaCloseAfterArmMs)
	for _, c := range fighters {
		if instance.ID(domain.CharacterWorldInstance(c)) == match.lease.ID {
			t.Fatalf("%s still stands in the arena at the define's end", c.Name)
		}
	}
}

/*
================
TestArenaParticipantRevivesAtTheirGate
================
*/
func TestArenaParticipantRevivesAtTheirGate(t *testing.T) {
	fighters := arenaFighters(4, 40)
	rt, clock, _ := newArenaRuntime(t, fighters...)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom}, arenaRandomBucket(fighters))
	match := onlyArenaMatch(t, rt)
	c := fighters[0]

	camp := rt.residentCampMatch(testDivision, c)
	if camp == nil {
		t.Fatal("an entered participant has no camp match")
	}
	point, ok := camp.campRebirthPoint(c.ID, clock.NowMs())
	side := match.participants[c.ID].side
	if !ok || point.world != match.lease.ID || point.spawn.RegionID != match.world.Gates[side].RegionID {
		t.Fatalf("revival = %+v %v, want the side's gate in the match layer", point, ok)
	}
	clock.now = clock.now.Add(time.Duration(battlearena.StartCountdownMs+battlearena.PlayMs) * time.Millisecond)
	if _, ok := camp.campRebirthPoint(c.ID, clock.NowMs()); ok {
		t.Fatal("after the clock the ordinary town revival applies")
	}
}

/*
================
TestArenaLowLevelsFailTheMinimum

Three fighters fall short of even the low-level minimum (four): no
match, no layer, nobody moved.
================
*/
func TestArenaLowLevelsFailTheMinimum(t *testing.T) {
	fighters := arenaFighters(3, 40)
	rt, _, _ := newArenaRuntime(t, fighters...)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom}, arenaRandomBucket(fighters))
	if len(rt.battleArena.matches.list) != 0 {
		t.Fatal("three fighters started a match")
	}
	for _, c := range fighters {
		if domain.CharacterWorldInstance(c) != domain.DefaultWorldInstance {
			t.Fatalf("%s was moved", c.Name)
		}
	}
}

/*
================
TestArenaSwitchOffRunsNoMatches
================
*/
func TestArenaSwitchOffRunsNoMatches(t *testing.T) {
	fighters := arenaFighters(4, 40)
	deps := &enterworld.Deps{
		Characters: enterworld.StaticCharacterSource{testDivision: fighters},
		Items:      testItems(),
	}
	rt := NewRuntime(deps, nil)
	rt.ConfigureBattleArena("off")
	if rt.battleArenaMatcher != nil {
		t.Fatal("the switch off installed a matcher")
	}
	rt.battleArenaClosed(battlearena.Slot{}, arenaRandomBucket(fighters))
	if rt.advanceBattleArenaMatches(0) != nil || rt.battleArenaHostile(testDivision, fighters[0], fighters[1]) {
		t.Fatal("the switch off ticks matches or makes enemies")
	}
	if rt.residentCampMatch(testDivision, fighters[0]) != nil {
		t.Fatal("the switch off reports a camp match")
	}
}

/*
================
arenaSyncLeft

The time left of every {0xFF, 0xF0} a character heard, in order (end
clock minus now clock, as the client reads them).
================
*/
func arenaSyncLeft(p *arenaPushes, name string) []uint32 {
	var out []uint32
	for _, payload := range p.payloads(name) {
		if len(payload) == 12 && payload[0] == 0xFF && payload[1] == 0xF0 {
			end := binary.LittleEndian.Uint32(payload[2:])
			now := binary.LittleEndian.Uint32(payload[6:])
			out = append(out, end-now)
		}
	}
	return out
}

// arenaPaceStepMs is the test's simulation step: a tenth of the rule
// pacer's second, so a firing lands one step past each second.
const arenaPaceStepMs int64 = 100

/*
================
TestArenaMatchStateCarriesTheTimeLeft

The match state is the client's timer: on entering it carries the time
to the match's end (the countdown and the play), and every tenth firing
of the rule pacer it is sent again with what is left. The pacer fires
only once more than a second has passed since its last firing, so at a
100 ms step it fires 1.1 s apart and the state comes 11 s into the
play, not at 10 s.
================
*/
func TestArenaMatchStateCarriesTheTimeLeft(t *testing.T) {
	fighters := arenaFighters(4, 40)
	rt, clock, pushes := newArenaRuntime(t, fighters...)
	arenaPublish(rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom}, arenaRandomBucket(fighters)))
	match := onlyArenaMatch(t, rt)
	name := fighters[0].Name
	want := uint32(battlearena.StartCountdownMs + battlearena.PlayMs)
	if got := arenaSyncLeft(pushes, name); len(got) != 1 || got[0] != want {
		t.Fatalf("entering state = %v, want [%d]", got, want)
	}
	clock.now = time.UnixMilli(match.beginMs)
	rt.advanceBattleArenaMatches(clock.NowMs())
	firing := battlearena.RulePaceMs + arenaPaceStepMs
	tenth := int64(battlearena.SyncEveryPaces) * firing
	for elapsed := arenaPaceStepMs; elapsed < tenth; elapsed += arenaPaceStepMs {
		clock.now = time.UnixMilli(match.beginMs + elapsed)
		rt.advanceBattleArenaMatches(clock.NowMs())
		if got := arenaSyncLeft(pushes, name); len(got) != 1 {
			t.Fatalf("%d ms into the play: states = %v, want none before the tenth firing at %d ms", elapsed, got, tenth)
		}
	}
	clock.now = time.UnixMilli(match.beginMs + tenth)
	rt.advanceBattleArenaMatches(clock.NowMs())
	got := arenaSyncLeft(pushes, name)
	if len(got) != 2 || got[1] != uint32(battlearena.PlayMs-tenth) {
		t.Fatalf("states = %v, want a second with %d left", got, battlearena.PlayMs-tenth)
	}
}

/*
================
arenaRuleFiring

Moves the clock to the rule pacer's next firing (one millisecond past
a second after its last) and ticks the matches, returning their frames.
================
*/
func arenaRuleFiring(rt *Runtime, clock *fakeClock, match *battleArenaMatch) []simulation.DivisionFrames {
	match.mu.Lock()
	at := match.lastPaceMs + battlearena.RulePaceMs + 1
	match.mu.Unlock()
	clock.now = time.UnixMilli(at)
	return rt.advanceBattleArenaMatches(at)
}

/*
================
TestArenaRuleTickRunsOnlyOnAPacerFiring

The rule's tick runs only when the pacer fires: more than a second
since its last firing, the begin before the first. A respawn and a
pending team score due at the begin wait for the first firing; one
falling due between firings waits for the next; and the team score is
sent only once more than three seconds have passed since the last.
================
*/
func TestArenaRuleTickRunsOnlyOnAPacerFiring(t *testing.T) {
	match, rt, clock, pushes := newArenaCountdownMatch(t)
	name := match.participants[match.order[0]].fighter.Name
	arenaQueueRespawn(match, match.beginMs)
	match.mu.Lock()
	match.scoresDirty = true
	match.mu.Unlock()

	for _, at := range []int64{match.beginMs, match.beginMs + battlearena.RulePaceMs} {
		clock.now = time.UnixMilli(at)
		rt.advanceBattleArenaMatches(at)
		if got := arenaQueuedRespawns(match); got != 1 {
			t.Fatalf("%d ms after the begin: respawns queued = %d, want 1 (the rule ticked without a firing)", at-match.beginMs, got)
		}
		if pushes.has(name, 0xFF, 0x41) {
			t.Fatalf("%d ms after the begin: the team score went out without a firing", at-match.beginMs)
		}
	}
	firstMs := match.beginMs + battlearena.RulePaceMs + 1
	clock.now = time.UnixMilli(firstMs)
	rt.advanceBattleArenaMatches(firstMs)
	if got := arenaQueuedRespawns(match); got != 0 {
		t.Fatalf("respawns queued after the first firing = %d, want 0", got)
	}
	if !pushes.has(name, 0xFF, 0x41) {
		t.Fatal("the pending team score did not go out on the first firing")
	}

	// A respawn due just after a firing waits for the next one.
	arenaQueueRespawn(match, firstMs+1)
	clock.now = time.UnixMilli(firstMs + 1)
	rt.advanceBattleArenaMatches(firstMs + 1)
	if got := arenaQueuedRespawns(match); got != 1 {
		t.Fatalf("respawn due between firings: queued = %d, want 1", got)
	}
	arenaRuleFiring(rt, clock, match)
	if got := arenaQueuedRespawns(match); got != 0 {
		t.Fatalf("respawn due between firings: queued after the next firing = %d, want 0", got)
	}

	// Exactly three seconds after the last team score a firing sends
	// nothing; the next firing, more than three seconds after, does.
	scoreFrames := func() int {
		count := 0
		for _, payload := range pushes.payloads(name) {
			if len(payload) >= 2 && payload[0] == 0xFF && payload[1] == 0x41 {
				count++
			}
		}
		return count
	}
	sent := scoreFrames()
	match.mu.Lock()
	match.scoresDirty = true
	match.lastScoresMs = clock.NowMs() + battlearena.RulePaceMs + 1 - battlearena.ScoreBroadcastEveryMs
	match.mu.Unlock()
	arenaRuleFiring(rt, clock, match)
	if got := scoreFrames(); got != sent {
		t.Fatalf("a firing exactly %d ms after the last team score sent it", battlearena.ScoreBroadcastEveryMs)
	}
	arenaRuleFiring(rt, clock, match)
	if got := scoreFrames(); got != sent+1 {
		t.Fatalf("team scores = %d, want %d after a firing more than %d ms after the last", got, sent+1, battlearena.ScoreBroadcastEveryMs)
	}
}
