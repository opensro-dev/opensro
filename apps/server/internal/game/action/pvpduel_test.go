/*
===========================================================================

pvpduel_test.go - the ranked duel queue driven through its doors

Port-only, custom (SRO_PVP_QUEUE). The rig admits four level-20
characters of four accounts at their start stands, opens a real Elo
ledger in a temporary folder, and pins the spot pick to the first spot.
Requests go through HandlePvpDuelRequest, time through the fake clock
and the tick step advancePvpDuel, moves through the real relocation.

===========================================================================
*/
package action

import (
	"fmt"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/pk"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/platform/pvprating"
)

// duelRigSize is the rig's character count.
const duelRigSize = 4

// duelRigFirstID is the first rig character's id.
const duelRigFirstID = 101

// noEventTeam is EventTeam's answer outside every event (domain/pk.go).
const noEventTeam = 0xff

// duelRigStepMs is one short tick: a death counted, a held warmup begun.
const duelRigStepMs = 100

// pvpDuelOverEarlyMs is how long before the verdict's hold ends the test
// checks the fighters still stand in the match.
const pvpDuelOverEarlyMs = 1_000

// duelRigCapeRef is the free-battle cape duelRigWearCape puts on
// (TID 3/1/7/5, group 1).
const duelRigCapeRef = 63100

/*
================
duelRig
================
*/
type duelRig struct {
	rt      *Runtime
	clock   *fakeClock
	ratings *pvprating.Service
	chars   []*enterworld.Character
	homes   []simulation.Spawn
	sent    map[string][]wire.Frame
}

/*
================
newDuelRig

The switch on, four admitted characters (Duel1..Duel4, accounts
acct1..acct4) and the first spot always picked.
================
*/
func newDuelRig(t *testing.T) *duelRig {
	t.Helper()
	first := duelRigCharacter(0)
	rt, clock := newTestRuntime(first, testItems())
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(nil, nil))
	rt.Monsters.StartDivision(testDivision)
	deps := rt.deps.(*enterworld.Deps)
	deps.CanEnterWorldRegion = func(*enterworld.Character, uint16) bool { return true }
	deps.SpawnTerrainHeight = func(uint16, float64, float64) (float64, bool) { return 20, true }
	r := &duelRig{rt: rt, clock: clock, sent: map[string][]wire.Frame{}, chars: []*enterworld.Character{first}}
	for i := 1; i < duelRigSize; i++ {
		r.chars = append(r.chars, duelRigCharacter(i))
	}
	characters := deps.Characters.(enterworld.StaticCharacterSource)
	characters[testDivision] = r.chars
	rt.PushCharacterFrames = func(_, name string, frames []wire.Frame) { r.sent[name] = append(r.sent[name], frames...) }
	ratings, err := pvprating.Open(t.TempDir(), clock.Now)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ratings.Close() })
	r.ratings = ratings
	rt.InstallPvpDuel(ratings)
	rt.pvpDuel.pickSpot = func(int) int { return 0 }
	for i, c := range r.chars {
		home := simulation.SeedWorldState(c).Spawn
		home.X += float64(i * 10)
		admitInstanceWorldCharacter(t, rt, c, uint64(i+1), home)
		r.homes = append(r.homes, home)
	}
	return r
}

/*
================
duelRig::wearCape

Puts a free-battle cape in the character's job slot.
================
*/
func (r *duelRig) wearCape(c *enterworld.Character) {
	items := r.rt.deps.ItemReferences().(staticItemSource)
	cape := &enterworld.ItemRef{
		RefObjID: duelRigCapeRef, Codename: "TEST_DUEL_PVP_CAPE",
		TypeIDs:      [4]int64{3, 1, 7, 5},
		NativeFields: enterworld.NewNativeFields(map[string]float64{freeBattleGroupField: 1}),
		Combat:       &enterworld.ItemCombatRef{},
	}
	items[cape.Codename] = cape
	c.MissionInventory = append(append([]enterworld.InventoryRow(nil), c.MissionInventory...), enterworld.InventoryRow{
		Slot: domain.JobSuitSlot, RefObjID: cape.RefObjID, Codename: cape.Codename, TypeFlags: cape.TypeFlags(), StackCount: 1, VarianceBits: "0",
	})
}

/*
================
duelRigCharacter
================
*/
func duelRigCharacter(i int) *enterworld.Character {
	c := rebirthTestCharacter(playerCombatMinimumLevel, 100)
	c.ID, c.Name, c.AccountID = int64(duelRigFirstID+i), fmt.Sprintf("Duel%d", i+1), fmt.Sprintf("acct%d", i+1)
	return c
}

/*
================
duelRig.request
================
*/
func (r *duelRig) request(c *enterworld.Character, payload ...byte) OpResult {
	return r.rt.HandlePvpDuelRequest(testDivision, c, payload)
}

/*
================
duelRig.tick

Advances the clock and runs the tick step once.
================
*/
func (r *duelRig) tick(d time.Duration) {
	r.clock.Advance(d)
	r.rt.advancePvpDuel(r.clock.NowMs())
}

/*
================
duelRig.events

Every duel event pushed to a character, by kind.
================
*/
func (r *duelRig) events(name string, kind uint8) [][]byte {
	var out [][]byte
	for _, frame := range r.sent[name] {
		if frame.Opcode == wire.OpPvpDuelEvent && len(frame.Payload) > 0 && frame.Payload[0] == kind {
			out = append(out, frame.Payload)
		}
	}
	return out
}

/*
================
duelRig.match

The running match a character fights in, or nil.
================
*/
func (r *duelRig) match(c *enterworld.Character) *pvpDuelMatch {
	r.rt.pvpDuel.mu.Lock()
	defer r.rt.pvpDuel.mu.Unlock()
	return r.rt.pvpDuel.fighting[c.ID]
}

/*
================
duelRig.startOneVsOne

Duel1 and Duel2 queue 1v1 and the next upkeep pairs them.
================
*/
func (r *duelRig) startOneVsOne(t *testing.T) *pvpDuelMatch {
	t.Helper()
	for _, c := range r.chars[:2] {
		if result := r.request(c, wire.PvpDuelJoin, pvprating.Mode1v1); len(result.Frames) == 0 {
			t.Fatalf("%s join answered nothing: %s", c.Name, result.DiagnosticRefusal)
		}
	}
	r.tick(time.Second)
	match := r.match(r.chars[0])
	if match == nil || match != r.match(r.chars[1]) {
		t.Fatal("the upkeep did not pair Duel1 and Duel2")
	}
	return match
}

/*
================
duelRig.kill
================
*/
func duelRigKill(c *enterworld.Character) {
	zero := int64(0)
	c.CurrentHP = &zero
}

/*
================
duelRig.fight

Runs the warmup out so the match is in a round: one short tick lets a
held first warmup begin (the rig has no scenes to wait for), then the
countdown runs.
================
*/
func (r *duelRig) fight(t *testing.T, match *pvpDuelMatch) {
	t.Helper()
	r.tick(duelRigStepMs * time.Millisecond)
	r.tick(pvpDuelCountdownMs * time.Millisecond)
	if match.phase != wire.PvpDuelPhaseFight {
		t.Fatalf("phase %d after the countdown, want a round", match.phase)
	}
}

/*
================
duelRig.winRound

Duel2 falls; the tick counts the round, the loser lies through the
pause, stands up at its end, and the next warmup runs out.
================
*/
func (r *duelRig) winRound(t *testing.T, match *pvpDuelMatch) {
	t.Helper()
	duelRigKill(r.chars[1])
	r.tick(duelRigStepMs * time.Millisecond)
	if match.phase == wire.PvpDuelPhaseOver {
		return
	}
	if enterworld.CharacterAlive(r.chars[1]) {
		t.Fatal("the loser stood up before the pause ended")
	}
	r.tick(pvpDuelResetMs * time.Millisecond)
	if !enterworld.CharacterAlive(r.chars[1]) || match.phase != wire.PvpDuelPhaseCountdown {
		t.Fatalf("alive %v phase %d after the pause, want the loser up and the warmup", enterworld.CharacterAlive(r.chars[1]), match.phase)
	}
	r.fight(t, match)
}

/*
================
TestPvpDuelSilentWhileOff
================
*/
func TestPvpDuelSilentWhileOff(t *testing.T) {
	c := duelRigCharacter(0)
	rt, _ := newTestRuntime(c, testItems())
	result := rt.HandlePvpDuelRequest(testDivision, c, []byte{wire.PvpDuelStatus})
	if len(result.Frames) != 0 || rt.advancePvpDuel(0) != nil {
		t.Fatalf("the switch off answered %+v", result)
	}
	if rt.pvpDuelRelationOf(c, c) != pvpDuelUnrelated || rt.pvpDuelFighting(c) {
		t.Fatal("the switch off changed a relation")
	}
}

/*
================
TestPvpDuelJoinRefusals
================
*/
func TestPvpDuelJoinRefusals(t *testing.T) {
	r := newDuelRig(t)
	low := int64(playerCombatMinimumLevel - 1)
	r.chars[2].Level = &low
	duelRigKill(r.chars[3])
	r.wearCape(r.chars[1])
	cases := []struct {
		c    *enterworld.Character
		mode byte
		code uint8
	}{
		{r.chars[2], pvprating.Mode1v1, wire.PvpDuelRefuseLevel},
		{r.chars[3], pvprating.Mode1v1, wire.PvpDuelRefuseBusy},
		{r.chars[1], pvprating.Mode1v1, wire.PvpDuelRefuseCape},
		{r.chars[0], pvprating.Mode2v2, wire.PvpDuelRefuseParty},
	}
	for _, tc := range cases {
		result := r.request(tc.c, wire.PvpDuelJoin, tc.mode)
		if len(result.Frames) != 1 || result.Frames[0].Payload[1] != tc.code {
			t.Fatalf("%s mode %d: %+v, want refusal %d", tc.c.Name, tc.mode, result.Frames, tc.code)
		}
	}
	// One character's repeated join waits out the door's pacing.
	r.clock.Advance(pvpDuelAskGapMs * time.Millisecond)
	r.request(r.chars[0], wire.PvpDuelJoin, pvprating.Mode1v1)
	r.clock.Advance(pvpDuelAskGapMs * time.Millisecond)
	again := r.request(r.chars[0], wire.PvpDuelJoin, pvprating.Mode1v1)
	if again.Frames[0].Payload[1] != wire.PvpDuelRefuseQueued {
		t.Fatalf("a second join answered %+v", again.Frames)
	}
	leave := r.request(r.chars[0], wire.PvpDuelLeave)
	if len(leave.Frames) != 1 || leave.Frames[0].Payload[1] != 0 {
		t.Fatalf("leave answered %+v, want a status with no queued mode", leave.Frames)
	}
}

/*
================
TestPvpDuelTwoVsTwoNeedsTheLeaderOfTwo
================
*/
func TestPvpDuelTwoVsTwoNeedsTheLeaderOfTwo(t *testing.T) {
	r := newDuelRig(t)
	leader, partner := enterworld.ObjectIDForCharacter(r.chars[0]), enterworld.ObjectIDForCharacter(r.chars[1])
	r.rt.RewardParties = func(string) []RewardParty {
		return []RewardParty{{Order: 7, LeaderID: leader, Members: []uint32{leader, partner}}}
	}
	if result := r.request(r.chars[1], wire.PvpDuelJoin, pvprating.Mode2v2); result.Frames[0].Payload[1] != wire.PvpDuelRefuseLeader {
		t.Fatalf("the partner's join answered %+v", result.Frames)
	}
	if result := r.request(r.chars[0], wire.PvpDuelJoin, pvprating.Mode2v2); result.Frames[0].Payload[1] != pvprating.Mode2v2 {
		t.Fatalf("the leader's join answered %+v", result.Frames)
	}
	if len(r.events(r.chars[1].Name, wire.PvpDuelEventStatus)) == 0 {
		t.Fatal("the partner was not told the party queued")
	}
	// A third member joins: the next upkeep drops the entry.
	third := enterworld.ObjectIDForCharacter(r.chars[2])
	r.rt.RewardParties = func(string) []RewardParty {
		return []RewardParty{{Order: 7, LeaderID: leader, Members: []uint32{leader, partner, third}}}
	}
	r.tick(time.Second)
	if _, queued := r.rt.pvpDuel.seats[r.chars[0].ID]; queued {
		t.Fatal("a party of three stayed queued")
	}
	refusals := r.events(r.chars[1].Name, wire.PvpDuelEventRefusal)
	if len(refusals) == 0 || refusals[len(refusals)-1][1] != wire.PvpDuelRefusePartyChange {
		t.Fatalf("the partner heard %v", refusals)
	}
}

/*
================
TestPvpDuelMatchTakesBothOutAndSealsTheCountdown
================
*/
func TestPvpDuelMatchTakesBothOutAndSealsTheCountdown(t *testing.T) {
	r := newDuelRig(t)
	match := r.startOneVsOne(t)
	for _, c := range r.chars[:2] {
		at := r.rt.LiveSpawnFor(testDivision, c)
		if d := simulation.WorldDistance2D(at, pvpDuelSpots[0]); d > pvpDuelSideOffset+1 {
			t.Fatalf("%s stands %.0f units from the spot", c.Name, d)
		}
		if len(r.events(c.Name, wire.PvpDuelEventDuel)) == 0 {
			t.Fatalf("%s heard no duel state", c.Name)
		}
	}
	if match.phase != wire.PvpDuelPhaseCountdown {
		t.Fatalf("phase %d, want the countdown", match.phase)
	}
	// Each side wears its event team, the byte the client admits an
	// attack by (pvpDuelTeam); the outsider wears none.
	if r.chars[0].EventTeam() != 0 || r.chars[1].EventTeam() != 1 || r.chars[2].EventTeam() != noEventTeam {
		t.Fatalf("teams %d %d %d, want 0 1 none", r.chars[0].EventTeam(), r.chars[1].EventTeam(), r.chars[2].EventTeam())
	}
	if r.rt.hostilePlayerRelation(testDivision, r.chars[0], r.chars[1]) {
		t.Fatal("the opponents can hit each other in the countdown")
	}
	r.fight(t, match)
	if !r.rt.hostilePlayerRelation(testDivision, r.chars[0], r.chars[1]) {
		t.Fatal("the opponents cannot hit each other in a round")
	}
	// An outsider can neither hit nor help a fighter, nor be hit.
	outsider := r.chars[2]
	if r.rt.hostilePlayerRelation(testDivision, outsider, r.chars[0]) ||
		r.rt.playerSkillRelationAllowed(testDivision, outsider, r.chars[0], false) ||
		r.rt.playerSkillRelationAllowed(testDivision, r.chars[0], outsider, true) {
		t.Fatal("the duel's edge let something through")
	}
}

/*
================
TestPvpDuelFirstToThreeSettlesEloAndGoesHome
================
*/
func TestPvpDuelFirstToThreeSettlesEloAndGoesHome(t *testing.T) {
	r := newDuelRig(t)
	match := r.startOneVsOne(t)
	r.fight(t, match)
	for round := 0; round < pvpDuelWinsNeeded; round++ {
		r.winRound(t, match)
	}
	if match.phase != wire.PvpDuelPhaseOver || match.verdict != 0 || match.wins[0] != pvpDuelWinsNeeded {
		t.Fatalf("match %+v, want Duel1's side to win 3-0", match)
	}
	winner, loser := r.ratings.Get(r.chars[0].ID, pvprating.Mode1v1), r.ratings.Get(r.chars[1].ID, pvprating.Mode1v1)
	if winner.Rating <= pvprating.StartRating || loser.Rating >= pvprating.StartRating || winner.Wins != 1 || loser.Losses != 1 {
		t.Fatalf("winner %+v loser %+v", winner, loser)
	}
	result := r.events(r.chars[0].Name, wire.PvpDuelEventResult)
	if len(result) != 1 || result[0][1] != wire.PvpDuelWin {
		t.Fatalf("the winner heard %v", result)
	}
	r.tick((pvpDuelOverMs - pvpDuelOverEarlyMs) * time.Millisecond)
	if r.match(r.chars[0]) == nil {
		t.Fatal("the fighters went home before the verdict's hold ended")
	}
	r.tick(pvpDuelOverEarlyMs * time.Millisecond)
	if r.match(r.chars[0]) != nil {
		t.Fatal("the match outlived its trip home")
	}
	for i, c := range r.chars[:2] {
		at := r.rt.LiveSpawnFor(testDivision, c)
		if at.RegionID != r.homes[i].RegionID || simulation.WorldDistance2D(at, r.homes[i]) > 1 {
			t.Fatalf("%s stands at %+v, want home %+v", c.Name, at, r.homes[i])
		}
		if c.EventTeam() != noEventTeam {
			t.Fatalf("%s came home still wearing team %d", c.Name, c.EventTeam())
		}
	}
}

/*
================
TestPvpDuelRoundRules

A double death replays the round; a timed-out round goes to the side
with more health.
================
*/
func TestPvpDuelRoundRules(t *testing.T) {
	r := newDuelRig(t)
	match := r.startOneVsOne(t)
	r.fight(t, match)
	duelRigKill(r.chars[0])
	duelRigKill(r.chars[1])
	r.tick(100 * time.Millisecond)
	if match.wins != [2]uint8{} || match.round != 2 || match.phase != wire.PvpDuelPhaseReset {
		t.Fatalf("after a double death: wins %v round %d phase %d", match.wins, match.round, match.phase)
	}
	r.tick(pvpDuelResetMs * time.Millisecond)
	r.fight(t, match)
	low := int64(1)
	r.chars[1].CurrentHP = &low
	r.tick(pvpDuelRoundMaxMs * time.Millisecond)
	if match.wins != [2]uint8{1, 0} {
		t.Fatalf("after a timeout: wins %v, want the healthier side's", match.wins)
	}
}

/*
================
TestPvpDuelLeashForfeits
================
*/
func TestPvpDuelLeashForfeits(t *testing.T) {
	r := newDuelRig(t)
	match := r.startOneVsOne(t)
	r.fight(t, match)
	runner := r.chars[1]
	r.rt.Worlds.Update(simulation.WorldKey(testDivision, runner.Name), func() simulation.WorldState { return simulation.SeedWorldState(runner) },
		func(w *simulation.WorldState) { w.Spawn = r.homes[1] })
	r.tick(100 * time.Millisecond)
	leash := r.events(runner.Name, wire.PvpDuelEventLeash)
	if len(leash) != 1 || leash[0][1] != 1 {
		t.Fatalf("the runner heard %v, want one leash warning", leash)
	}
	r.tick(pvpDuelLeashGraceMs * time.Millisecond)
	if match.phase != wire.PvpDuelPhaseOver || match.verdict != 0 {
		t.Fatalf("phase %d verdict %d, want Duel1's side to win by forfeit", match.phase, match.verdict)
	}
}

/*
================
TestPvpDuelLogoutForfeitsAndSavesHome
================
*/
func TestPvpDuelLogoutForfeitsAndSavesHome(t *testing.T) {
	r := newDuelRig(t)
	match := r.startOneVsOne(t)
	r.fight(t, match)
	leaver := r.chars[1]
	r.rt.pvpDuelLogoutLeave(testDivision, leaver.Name)
	if match.phase != wire.PvpDuelPhaseOver || match.verdict != 0 {
		t.Fatalf("phase %d verdict %d, want a forfeit", match.phase, match.verdict)
	}
	if r.ratings.Get(leaver.ID, pvprating.Mode1v1).Losses != 1 {
		t.Fatal("the leaver's loss was not settled")
	}
	saved := leaver.World.Spawn
	if saved == nil || saved.RegionID == nil || uint16(*saved.RegionID) != r.homes[1].RegionID || *saved.X != r.homes[1].X {
		t.Fatalf("the leaver is saved at %+v, want home %+v", saved, r.homes[1])
	}
}

/*
================
TestPvpDuelShutdownVoidsAndSavesHome
================
*/
func TestPvpDuelShutdownVoidsAndSavesHome(t *testing.T) {
	r := newDuelRig(t)
	match := r.startOneVsOne(t)
	r.rt.ShutdownPvpDuel()
	for _, c := range r.chars[:2] {
		r.rt.pvpDuelLogoutLeave(testDivision, c.Name)
	}
	if match.phase == wire.PvpDuelPhaseOver {
		t.Fatal("the stop gave the match a verdict")
	}
	for i, c := range r.chars[:2] {
		if r.ratings.Get(c.ID, pvprating.Mode1v1).Matches != 0 {
			t.Fatalf("%s's rating moved at the stop", c.Name)
		}
		if *c.World.Spawn.X != r.homes[i].X {
			t.Fatalf("%s is not saved at home", c.Name)
		}
	}
}

/*
================
TestPvpDuelSameAccountNeverMeets
================
*/
func TestPvpDuelSameAccountNeverMeets(t *testing.T) {
	r := newDuelRig(t)
	r.chars[1].AccountID = r.chars[0].AccountID
	for _, c := range r.chars[:2] {
		r.request(c, wire.PvpDuelJoin, pvprating.Mode1v1)
	}
	r.tick(time.Second)
	if r.match(r.chars[0]) != nil {
		t.Fatal("two characters of one account were matched")
	}
}

/*
================
TestPvpDuelDeathEscapeAndRebirthRules
================
*/
func TestPvpDuelDeathEscapeAndRebirthRules(t *testing.T) {
	r := newDuelRig(t)
	r.startOneVsOne(t)
	fighter := r.chars[0]
	if kind := r.rt.deathKind(testDivision, fighter, deathKiller{player: r.chars[1]}); kind != pk.DeathTeam {
		t.Fatalf("a duel death is kind %d, want a team death", kind)
	}
	var result OpResult
	if !r.rt.pvpDuelEscapeRefused(fighter, &result) || len(result.Frames) < 2 {
		t.Fatalf("a return scroll inside the duel was not refused: %+v", result)
	}
	if _, consumed := r.rt.pvpDuelRebirthRequest(fighter); !consumed {
		t.Fatal("a fighter's own rebirth request went through")
	}
	if r.rt.pvpDuelFighting(r.chars[2]) {
		t.Fatal("an outsider counts as fighting")
	}
}

/*
================
TestPvpDuelDeathKeepsTheReverseReturnPoint

A duel death leaves the reverse return's death point where the player
last died outside the duel; an outsider's death still records its own.
================
*/
func TestPvpDuelDeathKeepsTheReverseReturnPoint(t *testing.T) {
	r := newDuelRig(t)
	r.startOneVsOne(t)
	fighter, outsider := r.chars[0], r.chars[2]
	earlier := &domain.WorldPoint{WorldSpawn: *outsider.World.Spawn}
	fighter.World.LastDeathPoint, outsider.World.LastDeathPoint = earlier, earlier
	now := r.clock.Now().UnixMilli()
	r.rt.settlePlayerDeathInDoor(testDivision, fighter, deathKiller{player: r.chars[1]}, now)
	if fighter.World.LastDeathPoint != earlier {
		t.Fatalf("a duel death moved the reverse return point to %+v", fighter.World.LastDeathPoint)
	}
	r.rt.settlePlayerDeathInDoor(testDivision, outsider, deathKiller{}, now)
	if outsider.World.LastDeathPoint == earlier {
		t.Fatal("an ordinary death kept the old reverse return point")
	}
}

/*
================
TestPvpDuelBoardAnswer
================
*/
func TestPvpDuelBoardAnswer(t *testing.T) {
	r := newDuelRig(t)
	r.ratings.Settle(pvprating.Result{Mode: pvprating.Mode1v1, Winners: []int64{r.chars[0].ID}, Losers: []int64{r.chars[1].ID}, At: r.clock.Now()})
	r.chars[1].PublicHidden = true
	result := r.request(r.chars[0], wire.PvpDuelBoard, pvprating.Mode1v1, 0, 0)
	payload := result.Frames[0].Payload
	// kind, mode, u16 page, u16 pages, u32 total (byte 6), u8 count (byte 10).
	if payload[0] != wire.PvpDuelEventBoard || payload[6] != 1 || payload[10] != 1 {
		t.Fatalf("board %v, want one visible row", payload)
	}
}

/*
================
TestPvpDuelMarksStayNearTheSpot
================
*/
func TestPvpDuelMarksStayNearTheSpot(t *testing.T) {
	for spot := range pvpDuelSpots {
		for side := 0; side < pvpDuelSides; side++ {
			assertDuelMark(t, spot, side)
		}
	}
}

/*
================
assertDuelMark
================
*/
func assertDuelMark(t *testing.T, spot, side int) {
	t.Helper()
	for index := 0; index < pvpDuelPartySize; index++ {
		d := simulation.WorldDistance2D(pvpDuelMark(spot, side, index), pvpDuelSpots[spot])
		if d > pvpDuelSideOffset+1 || d < pvpDuelSideOffset-pvpDuelPartnerStep-1 {
			t.Fatalf("spot %d side %d member %d stands %.0f units away", spot, side, index, d)
		}
	}
}
