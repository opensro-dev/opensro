/*
===========================================================================

battlearena_flag_test.go - Battle Arena Flag matches: poles, takes,
placements, drops, the carrier's refusal and the verdict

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
	"opensro.online/server/internal/transport"
)

/*
================
arenaFlagBucket

Random/Flag applications for the characters.
================
*/
func arenaFlagBucket(characters []*enterworld.Character) map[int][]battlearena.Entry {
	var entries []battlearena.Entry
	for _, c := range characters {
		entries = append(entries, battlearena.Entry{
			Division: testDivision, CharacterID: c.ID, Name: c.Name,
			Gid: enterworld.ObjectIDForCharacter(c), Mode: battlearena.ModeRandom,
			Rule: battlearena.RuleFlag, Level: int(*c.Level),
		})
	}
	return map[int][]battlearena.Entry{battlearena.Bucket(battlearena.ModeRandom, battlearena.RuleFlag): entries}
}

/*
================
arenaStandAt

Puts a character's live pose on a spot.
================
*/
func arenaStandAt(rt *Runtime, c *enterworld.Character, at simulation.Spawn) {
	rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name),
		func() simulation.WorldState { return simulation.SeedWorldState(c) },
		func(w *simulation.WorldState) {
			w.Spawn = at
			w.SpawnSet = true
		})
}

/*
================
arenaPoleIndex

The match's first pole of an owner.
================
*/
func arenaPoleIndex(t *testing.T, match *battleArenaMatch, owner int) int {
	t.Helper()
	for index, pole := range match.flag.Poles {
		if pole.Spot.Owner == owner {
			return index
		}
	}
	t.Fatalf("no pole of owner %d", owner)
	return -1
}

/*
================
arenaPoleSpawn
================
*/
func arenaPoleSpawn(match *battleArenaMatch, pole int) simulation.Spawn {
	spot := match.flag.Poles[pole].Spot
	return simulation.Spawn{RegionID: spot.RegionID, X: spot.X, Y: spot.Y, Z: spot.Z}
}

/*
================
arenaFlagTick

Advances the clock and runs the match tick (reconciliation first).
================
*/
func arenaFlagTick(rt *Runtime, clock *fakeClock, by int64) {
	clock.now = clock.now.Add(time.Duration(by) * time.Millisecond)
	rt.advanceBattleArenaMatches(clock.NowMs())
}

/*
================
arenaFlagGID

The identity a slot's standing Flag object carries now.
================
*/
func arenaFlagGID(t *testing.T, rt *Runtime, match *battleArenaMatch, slot int) uint32 {
	t.Helper()
	match.mu.Lock()
	defer match.mu.Unlock()
	def, ok := rt.battleArenaFlagObject(match, slot)
	if !ok {
		t.Fatalf("flag slot %d stands nothing", slot)
	}
	return def.ObjectID
}

/*
================
arenaFlagScope

One scope pass of a viewer standing at a place in the match's world
that holds these objects: the identities it spawns (each with the
NPC single-create's appear byte) and the ones it despawns.
================
*/
func arenaFlagScope(t *testing.T, rt *Runtime, match *battleArenaMatch, at simulation.Spawn, held ...uint32) (spawned, despawned map[uint32]bool) {
	t.Helper()
	viewer := simulation.SessionSnapshot{
		PublishedObjects: append([]uint32{}, held...),
		NpcsEnabled:      true,
		NpcAnchor:        at,
		World:            simulation.WorldState{Spawn: at},
	}
	spawned, despawned = map[uint32]bool{}, map[uint32]bool{}
	for _, frame := range simulation.NpcScopeFrames(rt.WorldNpcs(testDivision, uint32(match.lease.ID)), viewer, 0) {
		switch frame.Opcode {
		case wire.OpSingleObjectSpawn:
			if frame.Payload[len(frame.Payload)-1] != 0 {
				t.Fatalf("object %d spawned without the appear byte", frame.ScopeGID)
			}
			spawned[frame.ScopeGID] = true
		case wire.OpObjectDespawn:
			despawned[frame.ScopeGID] = true
		}
	}
	return spawned, despawned
}

/*
================
TestArenaFlagMatchTakesPlacesAndWins

The small Flag world: the poles stand on the begin; red (side 0) takes
the centre flag in five seconds, blue hears it taken, red places it in
red's pole, everyone hears the placement, and the flag wins the clock.
================
*/
func TestArenaFlagMatchTakesPlacesAndWins(t *testing.T) {
	fighters := arenaFighters(4, 40)
	rt, clock, pushes := newArenaRuntime(t, fighters...)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom, RuleMask: battlearena.MaskFlag}, arenaFlagBucket(fighters))
	match := onlyArenaMatch(t, rt)
	if match.world.ID != 45 || match.flag == nil {
		t.Fatalf("match world = %d (flag %v), want INS_ARENA_FLAG_8 (45) under the Flag rule", match.world.ID, match.flag != nil)
	}
	var red, blue *enterworld.Character
	for _, c := range fighters {
		if match.participants[c.ID].side == 0 && red == nil {
			red = c
		}
		if match.participants[c.ID].side == 1 && blue == nil {
			blue = c
		}
	}
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	redPole := arenaPoleIndex(t, match, battlearena.PoleOwnerRed)

	// The poles stand from the open, before the begin: a viewer at the
	// centre is spawned the flying white pole in sight range, and no
	// shape that is not standing.
	whiteFlying := arenaFlagGID(t, rt, match, white)
	spawned, _ := arenaFlagScope(t, rt, match, arenaPoleSpawn(match, white))
	if !spawned[whiteFlying] {
		t.Fatalf("a viewer at the centre was not spawned the white pole %d (spawned %v)", whiteFlying, spawned)
	}
	whiteEmpty := match.flagBase + 2*uint32(white)
	if whiteEmpty == whiteFlying || spawned[whiteEmpty] {
		t.Fatal("the white pole's empty shape stood beside its flying one")
	}
	arenaFlagTick(rt, clock, battlearena.StartCountdownMs)

	// Out of reach: refused, nothing begins.
	if outcome, handled := rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white)); !handled || outcome.Refusal == "" {
		t.Fatal("a pole out of reach was not refused")
	}

	arenaStandAt(rt, red, arenaPoleSpawn(match, white))
	arenaFlagTick(rt, clock, 1) // the reconciliation samples the pose
	outcome, handled := rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))
	if !handled || outcome.Refusal != "" {
		t.Fatalf("the take was refused: %q", outcome.Refusal)
	}
	arenaFlagTick(rt, clock, battlearena.FlagActionMs-10)
	if match.flag.Carrying(red.ID) {
		t.Fatal("the take finished before its five seconds")
	}
	arenaFlagTick(rt, clock, 10)
	arenaRuleFiring(rt, clock, match) // the take finishes on the next firing
	if !match.flag.Carrying(red.ID) || match.flag.Poles[white].Flying {
		t.Fatal("the finished take made no carrier")
	}
	// The pole changed shape: a viewer holding the flying one has it
	// despawned and the empty one spawned in its place.
	spawned, despawned := arenaFlagScope(t, rt, match, arenaPoleSpawn(match, white), whiteFlying)
	if !despawned[whiteFlying] || !spawned[whiteEmpty] {
		t.Fatalf("the take did not swap the pole's shape (spawned %v, despawned %v)", spawned, despawned)
	}
	if !pushes.has(red.Name, 0xFF, wire.BattleArenaFlagTakenOurs) || !pushes.has(blue.Name, 0xFF, wire.BattleArenaFlagTakenTheirs) {
		t.Fatal("the sides did not hear the take {0xFF, 0x80, name} / {0xFF, 0x81}")
	}

	// The carrier attacks and casts as anyone does: the reference
	// server's skill admission has no carrier gate.
	if code := rt.contextSkillAdmission(testDivision, blue, enterworld.SkillRow{}, clock.NowMs(), nil, nil, 0, admitContext{}); code != 0 {
		t.Fatalf("a non-carrier's skill was refused (%#x)", code)
	}
	if code := rt.contextSkillAdmission(testDivision, red, enterworld.SkillRow{}, clock.NowMs(), nil, nil, 0, admitContext{}); code != 0 {
		t.Fatalf("the carrier's skill was refused (%#x)", code)
	}

	arenaStandAt(rt, red, arenaPoleSpawn(match, redPole))
	arenaFlagTick(rt, clock, 1)
	if outcome, _ := rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, redPole)); outcome.Refusal != "" {
		t.Fatalf("the placement was refused: %q", outcome.Refusal)
	}
	arenaFlagTick(rt, clock, battlearena.FlagActionMs)
	if match.flag.Carrying(red.ID) || !match.flag.Poles[redPole].Flying {
		t.Fatal("the finished placement left the carry or the red pole empty")
	}
	if !pushes.has(blue.Name, 0xFF, 0x84, 0) {
		t.Fatal("blue did not hear red's placement {0xFF, 0x84, 0, name}")
	}

	arenaFlagTick(rt, clock, battlearena.ScoreBroadcastEveryMs)
	if !pushes.has(blue.Name, 0xFF, 0x88) {
		t.Fatal("the flag score {0xFF, 0x88} was not sent")
	}

	// A blue death scores red a kill on top of its flag; the clock ends red's way.
	rt.battleArenaRecordDeath(testDivision, blue, red)
	arenaFlagTick(rt, clock, battlearena.PlayMs)
	if match.outcome != battlearena.OutcomeSideA || match.score != [2]int{battlearena.FlagPoints + 1, 0} {
		t.Fatalf("outcome %d score %v, want red ahead by a flag and a kill", match.outcome, match.score)
	}
	if !pushes.has(red.Name, 0x09, battlearena.ModeRandom, battlearena.WireWin) {
		t.Fatal("red's result is not a win")
	}
}

/*
================
TestArenaFlagCarrierDeathDropsTheFlag

A dying carrier drops the flag where they fell ({0xFF, 0x83} to
everyone); the other side scores the kill; the ground flag is taken at
once.
================
*/
func TestArenaFlagCarrierDeathDropsTheFlag(t *testing.T) {
	fighters := arenaFighters(4, 40)
	rt, clock, pushes := newArenaRuntime(t, fighters...)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom, RuleMask: battlearena.MaskFlag}, arenaFlagBucket(fighters))
	match := onlyArenaMatch(t, rt)
	var red, blue *enterworld.Character
	for _, c := range fighters {
		if match.participants[c.ID].side == 0 && red == nil {
			red = c
		}
		if match.participants[c.ID].side == 1 && blue == nil {
			blue = c
		}
	}
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	arenaFlagTick(rt, clock, battlearena.StartCountdownMs)
	fall := arenaPoleSpawn(match, white)
	arenaStandAt(rt, red, fall)
	arenaFlagTick(rt, clock, 1)
	rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))
	arenaFlagTick(rt, clock, battlearena.FlagActionMs)
	if !match.flag.Carrying(red.ID) {
		t.Fatal("no carrier to drop")
	}

	rt.battleArenaRecordDeath(testDivision, red, blue)
	if match.flag.Carrying(red.ID) || len(match.flag.Grounds) != 1 || !match.flag.Grounds[0].Live {
		t.Fatal("the dying carrier kept the flag or dropped none")
	}
	if match.flag.Kills != [2]int{0, 1} {
		t.Fatalf("kills = %v, want blue's", match.flag.Kills)
	}
	if !pushes.has(blue.Name, 0xFF, wire.BattleArenaFlagDropped) {
		t.Fatal("the drop {0xFF, 0x83} was not sent")
	}

	ground := arenaFlagGID(t, rt, match, battleArenaFlagGroundSlot)
	if spawned, _ := arenaFlagScope(t, rt, match, fall); !spawned[ground] {
		t.Fatal("the dropped flag was not spawned where it fell")
	}
	arenaStandAt(rt, blue, battleArenaGateSpawn(match.world, 1))
	arenaFlagTick(rt, clock, 1)
	arenaStandAt(rt, blue, simulation.Spawn{RegionID: fall.RegionID, X: fall.X, Y: fall.Y, Z: fall.Z})
	outcome, _ := rt.battleArenaFlagSelect(testDivision, blue, ground)
	if outcome.Refusal != "" || !match.flag.Carrying(blue.ID) {
		t.Fatalf("the ground flag was not taken at once (%q)", outcome.Refusal)
	}
}

/*
================
arenaFlagDroppedAt

A Flag match whose red carrier died at a place: the match, a red and
a blue fighter, the clock and the dropped flag's identity.
================
*/
func arenaFlagDroppedAt(t *testing.T, at func(*battleArenaMatch) simulation.Spawn) (*Runtime, *fakeClock, *battleArenaMatch, *enterworld.Character, *enterworld.Character, uint32) {
	t.Helper()
	fighters := arenaFighters(4, 40)
	rt, clock, _ := newArenaRuntime(t, fighters...)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom, RuleMask: battlearena.MaskFlag}, arenaFlagBucket(fighters))
	match := onlyArenaMatch(t, rt)
	var red, blue *enterworld.Character
	for _, c := range fighters {
		if match.participants[c.ID].side == 0 && red == nil {
			red = c
		}
		if match.participants[c.ID].side == 1 && blue == nil {
			blue = c
		}
	}
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	arenaFlagTick(rt, clock, battlearena.StartCountdownMs)
	arenaStandAt(rt, red, arenaPoleSpawn(match, white))
	arenaFlagTick(rt, clock, 1)
	rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))
	arenaFlagTick(rt, clock, battlearena.FlagActionMs)
	if !match.flag.Carrying(red.ID) {
		t.Fatal("no carrier to drop")
	}
	arenaStandAt(rt, red, at(match))
	arenaFlagTick(rt, clock, 1)
	rt.battleArenaRecordDeath(testDivision, red, blue)
	if len(match.flag.Grounds) != 1 || !match.flag.Grounds[0].Live {
		t.Fatal("the dying carrier dropped no flag")
	}
	return rt, clock, match, red, blue, arenaFlagGID(t, rt, match, battleArenaFlagGroundSlot)
}

/*
================
TestArenaGroundFlagRefusedOnlyOverAClippedWalk

The reference server's ground-flag take asks the movement query to walk
from the flag to the taker and refuses {0xFF, 0x87} when it answers
exactly the clipped bit. A clipped walk refuses even far from any gate;
a failing leg (the blocked bit) does not; and a clear walk takes a flag
that fell right at a gate.
================
*/
func TestArenaGroundFlagRefusedOnlyOverAClippedWalk(t *testing.T) {
	rt, clock, match, _, blue, ground := arenaFlagDroppedAt(t, func(match *battleArenaMatch) simulation.Spawn {
		return arenaPoleSpawn(match, arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral))
	})
	fall := arenaPoleSpawn(match, arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral))
	result := monster.NavResultClipped
	var walks [][2]simulation.Spawn
	rt.MovementQuery = func(from, to simulation.Spawn) simulation.MonsterSpawnMove {
		walks = append(walks, [2]simulation.Spawn{from, to})
		return simulation.MonsterSpawnMove{Result: result, Rest: from}
	}
	taker := simulation.Spawn{RegionID: fall.RegionID, X: fall.X + 1, Y: fall.Y, Z: fall.Z}
	arenaStandAt(rt, blue, taker)
	arenaFlagTick(rt, clock, 1)

	outcome, _ := rt.battleArenaFlagSelect(testDivision, blue, ground)
	refused := false
	for _, frame := range outcome.Frames {
		refused = refused || frame.Opcode == wire.OpBattleArenaNotice &&
			string(frame.Payload) == string(wire.EncodeBattleArenaFlagEvent(wire.BattleArenaFlagSafeZone))
	}
	if !refused || match.flag.Carrying(blue.ID) {
		t.Fatal("a clipped walk from the flag let the take through")
	}
	if len(walks) != 1 || walks[0][0].X != fall.X || walks[0][0].Z != fall.Z || walks[0][1].X != taker.X {
		t.Fatalf("walks = %+v, want one from the flag to the taker", walks)
	}

	result = monster.NavResultBlocked
	if rt.battleArenaFlagSelect(testDivision, blue, ground); !match.flag.Carrying(blue.ID) {
		t.Fatal("a failing leg (not the clipped bit) refused the take")
	}

	rt, clock, match, _, blue, ground = arenaFlagDroppedAt(t, func(match *battleArenaMatch) simulation.Spawn {
		return battleArenaGateSpawn(match.world, 1)
	})
	rt.MovementQuery = func(from, _ simulation.Spawn) simulation.MonsterSpawnMove {
		return simulation.MonsterSpawnMove{Rest: from}
	}
	arenaStandAt(rt, blue, battleArenaGateSpawn(match.world, 1))
	arenaFlagTick(rt, clock, 1)
	if rt.battleArenaFlagSelect(testDivision, blue, ground); !match.flag.Carrying(blue.ID) {
		t.Fatal("a clear walk at the gate was refused: the gate is no zone")
	}
}

/*
================
arenaFlagNotices

The flag sub codes of a select's 0x34D2 notices, in order, and whether
the select result came after every one of them and admitted the
select.
================
*/
func arenaFlagNotices(outcome SelectOutcome) ([]uint8, bool) {
	var subs []uint8
	selected := false
	for _, frame := range outcome.Frames {
		switch frame.Opcode {
		case wire.OpBattleArenaNotice:
			if selected || len(frame.Payload) < 2 {
				return subs, false
			}
			subs = append(subs, frame.Payload[1])
		case wire.OpObjectSelectResult:
			selected = outcome.Refusal == "" && outcome.Selected != 0
		}
	}
	return subs, selected
}

/*
================
TestArenaFlagTouchAsksReachLast

The reference server's touch runs from the select, before the select
measures its range, and asks the rule's reach last: an actor beyond
reach but well inside the NPC select range still hears 0x87 over a
clipped walk and 0x85 at a busy pole, ahead of a select that stands;
from there a clear walk or a free pole begins nothing and answers
nothing; in reach the same touch takes. A touch of the pole the actor
is already taking hears 0x85 too.
================
*/
func TestArenaFlagTouchAsksReachLast(t *testing.T) {
	const beyondReach = battleArenaFlagReach + 5
	rt, clock, match, _, blue, ground := arenaFlagDroppedAt(t, func(match *battleArenaMatch) simulation.Spawn {
		return arenaPoleSpawn(match, arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral))
	})
	fall := arenaPoleSpawn(match, arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral))
	result := monster.NavResultClipped
	rt.MovementQuery = func(from, _ simulation.Spawn) simulation.MonsterSpawnMove {
		return simulation.MonsterSpawnMove{Result: result, Rest: from}
	}
	arenaStandAt(rt, blue, simulation.Spawn{RegionID: fall.RegionID, X: fall.X + beyondReach, Y: fall.Y, Z: fall.Z})
	arenaFlagTick(rt, clock, 1)

	outcome, _ := rt.battleArenaFlagSelect(testDivision, blue, ground)
	if subs, selected := arenaFlagNotices(outcome); len(subs) != 1 || subs[0] != wire.BattleArenaFlagSafeZone || !selected {
		t.Fatalf("a clipped walk beyond reach: notices %#v selected %v (%q), want 0x87 ahead of a standing select",
			subs, selected, outcome.Refusal)
	}
	result = monster.NavResultBlocked
	outcome, _ = rt.battleArenaFlagSelect(testDivision, blue, ground)
	if subs, selected := arenaFlagNotices(outcome); len(subs) != 0 || !selected || match.flag.Carrying(blue.ID) {
		t.Fatalf("a clear walk beyond reach: notices %#v selected %v carrying %v, want nothing begun or said",
			subs, selected, match.flag.Carrying(blue.ID))
	}
	arenaStandAt(rt, blue, fall)
	if rt.battleArenaFlagSelect(testDivision, blue, ground); !match.flag.Carrying(blue.ID) {
		t.Fatal("the ground flag in reach was not taken")
	}

	// A busy pole beyond reach: blue's touch hears red's take running.
	fighters := arenaFighters(4, 40)
	rt, clock, _ = newArenaRuntime(t, fighters...)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom, RuleMask: battlearena.MaskFlag}, arenaFlagBucket(fighters))
	match = onlyArenaMatch(t, rt)
	var red *enterworld.Character
	blue = nil
	for _, c := range fighters {
		if match.participants[c.ID].side == 0 && red == nil {
			red = c
		}
		if match.participants[c.ID].side == 1 && blue == nil {
			blue = c
		}
	}
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	pole := arenaPoleSpawn(match, white)
	arenaFlagTick(rt, clock, battlearena.StartCountdownMs)
	arenaStandAt(rt, blue, simulation.Spawn{RegionID: pole.RegionID, X: pole.X + beyondReach, Y: pole.Y, Z: pole.Z})
	arenaFlagTick(rt, clock, 1)
	outcome, _ = rt.battleArenaFlagSelect(testDivision, blue, arenaFlagGID(t, rt, match, white))
	if subs, selected := arenaFlagNotices(outcome); len(subs) != 0 || !selected || match.flag.Poles[white].Busy != 0 {
		t.Fatalf("a free pole beyond reach: notices %#v selected %v busy %d, want nothing begun or said",
			subs, selected, match.flag.Poles[white].Busy)
	}
	arenaStandAt(rt, red, pole)
	arenaFlagTick(rt, clock, 1)
	rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))
	if match.flag.Poles[white].Busy != red.ID {
		t.Fatal("setup: red's take did not begin")
	}
	outcome, _ = rt.battleArenaFlagSelect(testDivision, blue, arenaFlagGID(t, rt, match, white))
	if subs, selected := arenaFlagNotices(outcome); len(subs) != 1 || subs[0] != battlearena.RefuseTakeBusy || !selected {
		t.Fatalf("a busy pole beyond reach: notices %#v selected %v (%q), want 0x85 ahead of a standing select",
			subs, selected, outcome.Refusal)
	}
	outcome, _ = rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))
	if subs, _ := arenaFlagNotices(outcome); len(subs) != 1 || subs[0] != battlearena.RefuseTakeBusy {
		t.Fatalf("a touch of the pole red is taking: notices %#v, want 0x85", subs)
	}
}

/*
================
TestArenaFlagCarrierDropsAfterSixtySeconds
================
*/
func TestArenaFlagCarrierDropsAfterSixtySeconds(t *testing.T) {
	fighters := arenaFighters(4, 40)
	rt, clock, pushes := newArenaRuntime(t, fighters...)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom, RuleMask: battlearena.MaskFlag}, arenaFlagBucket(fighters))
	match := onlyArenaMatch(t, rt)
	red := fighters[0]
	if match.participants[red.ID].side != 0 {
		red = fighters[1]
	}
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	arenaFlagTick(rt, clock, battlearena.StartCountdownMs)
	arenaStandAt(rt, red, arenaPoleSpawn(match, white))
	arenaFlagTick(rt, clock, 1)
	rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))
	arenaFlagTick(rt, clock, battlearena.FlagActionMs)
	arenaFlagTick(rt, clock, battlearena.FlagCarryMs)
	if !match.flag.Carrying(red.ID) {
		t.Fatal("the carry dropped at sixty seconds exactly")
	}
	arenaRuleFiring(rt, clock, match) // the sweep runs on the next firing
	if match.flag.Carrying(red.ID) || !pushes.has(red.Name, 0xFF, wire.BattleArenaFlagDropped) {
		t.Fatal("the carry past sixty seconds did not drop")
	}
}

/*
================
TestArenaScoreMatchStandsNoFlagObjects

A Score match keeps its own rule: no poles, no flag selects.
================
*/
func TestArenaScoreMatchStandsNoFlagObjects(t *testing.T) {
	fighters := arenaFighters(4, 40)
	rt, clock, _ := newArenaRuntime(t, fighters...)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom}, arenaRandomBucket(fighters))
	match := onlyArenaMatch(t, rt)
	arenaFlagTick(rt, clock, battlearena.StartCountdownMs)
	if match.flag != nil || len(rt.WorldNpcs(testDivision, uint32(match.lease.ID))) != 0 {
		t.Fatal("a Score match stood flag objects")
	}
	if _, handled := rt.battleArenaFlagSelect(testDivision, fighters[0], battleArenaFlagGIDBase); handled {
		t.Fatal("a Score match answered a flag select")
	}
	if rt.battleArenaFlagCarrier(testDivision, fighters[0]) {
		t.Fatal("a Score participant reads as a carrier")
	}
}

/*
================
arenaFlagRedBlue

A small Flag match after its countdown: the runtime, clock, match and
its first red and blue fighters.
================
*/
func arenaFlagRedBlue(t *testing.T) (*Runtime, *fakeClock, *battleArenaMatch, *enterworld.Character, *enterworld.Character) {
	t.Helper()
	fighters := arenaFighters(4, 40)
	rt, clock, _ := newArenaRuntime(t, fighters...)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom, RuleMask: battlearena.MaskFlag}, arenaFlagBucket(fighters))
	match := onlyArenaMatch(t, rt)
	var red, blue *enterworld.Character
	for _, c := range fighters {
		if match.participants[c.ID].side == 0 && red == nil {
			red = c
		}
		if match.participants[c.ID].side == 1 && blue == nil {
			blue = c
		}
	}
	arenaFlagTick(rt, clock, battlearena.StartCountdownMs)
	return rt, clock, match, red, blue
}

/*
================
TestArenaFlagOutOfReachTouchWalksToTheObject

The reference server's reach test walks a toucher beyond reach toward
the object: a movement request of their own to the point ten units from
the object on the flat line toward them, in the object's region and at
its height, whatever region they stand in. The walk rides the select
granted or refused, begins nothing and says nothing; a touch the rule
refuses, or one it ignores, walks no one.
================
*/
func TestArenaFlagOutOfReachTouchWalksToTheObject(t *testing.T) {
	rt, clock, match, red, blue := arenaFlagRedBlue(t)
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	pole := arenaPoleSpawn(match, white)
	gid := arenaFlagGID(t, rt, match, white)
	walk := func(dx, dz float64) []byte {
		return simulation.EncodeClientMovementRequest(simulation.MovementRequest{
			Mode: simulation.MovementAckDestinationMode, RegionID: pole.RegionID,
			X: pole.X + dx, Y: pole.Y, Z: pole.Z + dz})
	}
	cases := []struct {
		name  string
		stand simulation.Spawn
		want  []byte
	}{
		{"east", simulation.Spawn{RegionID: pole.RegionID, X: pole.X + 25, Y: pole.Y + 3, Z: pole.Z}, walk(10, 0)},
		{"diagonal", simulation.Spawn{RegionID: pole.RegionID, X: pole.X + 30, Y: pole.Y, Z: pole.Z + 40}, walk(6, 8)},
		{"next region east", simulation.Spawn{RegionID: pole.RegionID + 1, X: 30, Y: pole.Y, Z: pole.Z}, walk(10, 0)},
	}
	for _, tc := range cases {
		arenaStandAt(rt, red, tc.stand)
		outcome, _ := rt.battleArenaFlagSelect(testDivision, red, gid)
		if string(outcome.Move) != string(tc.want) {
			t.Fatalf("%s: posted move % x, want % x", tc.name, outcome.Move, tc.want)
		}
		if subs, _ := arenaFlagNotices(outcome); len(subs) != 0 || match.flag.Poles[white].Busy != 0 {
			t.Fatalf("%s: the walk said %#v or began a take", tc.name, subs)
		}
	}

	arenaStandAt(rt, blue, pole)
	arenaFlagTick(rt, clock, 1)
	rt.battleArenaFlagSelect(testDivision, blue, gid)
	arenaStandAt(rt, red, simulation.Spawn{RegionID: pole.RegionID, X: pole.X + 25, Y: pole.Y, Z: pole.Z})
	if outcome, _ := rt.battleArenaFlagSelect(testDivision, red, gid); outcome.Move != nil {
		t.Fatal("a touch refused 0x85 walked its toucher")
	}
	redPole := arenaPoleIndex(t, match, battlearena.PoleOwnerRed)
	if outcome, _ := rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, redPole)); outcome.Move != nil {
		t.Fatal("a touch of an empty own pole without a carry walked its toucher")
	}
}

/*
================
TestArenaFlagActionFinishesWhereverTheActorStands

The reference server's end of a take asks only that its actor is still
found: red begins the take in reach, walks far off, and still becomes
the carrier at five seconds.
================
*/
func TestArenaFlagActionFinishesWhereverTheActorStands(t *testing.T) {
	rt, clock, match, red, _ := arenaFlagRedBlue(t)
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	pole := arenaPoleSpawn(match, white)
	arenaStandAt(rt, red, pole)
	arenaFlagTick(rt, clock, 1)
	if outcome, _ := rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white)); !arenaFlagHeard(outcome, wire.BattleArenaFlagActionBegun) {
		t.Fatal("setup: the take did not begin")
	}
	arenaStandAt(rt, red, simulation.Spawn{RegionID: pole.RegionID, X: pole.X + 10*battleArenaFlagReach, Y: pole.Y, Z: pole.Z})
	arenaFlagTick(rt, clock, 1)
	arenaFlagTick(rt, clock, battlearena.FlagActionMs)
	if !match.flag.Carrying(red.ID) || match.flag.Poles[white].Flying {
		t.Fatal("a take whose actor walked out of reach ended unfinished")
	}
}

/*
================
TestSelectPostsItsMoveToTheMovementOwner

A select's posted move reaches the movement owner as the session's own
request; a select with none posts nothing.
================
*/
func TestSelectPostsItsMoveToTheMovementOwner(t *testing.T) {
	rt := &Runtime{}
	var posted [][]byte
	rt.PostMove = func(_ *transport.Session, payload []byte) { posted = append(posted, payload) }
	rt.postSelectMove(nil, nil)
	move := simulation.EncodeClientMovementRequest(simulation.MovementRequest{Mode: simulation.MovementAckDestinationMode, RegionID: 1, X: 2, Z: 3})
	rt.postSelectMove(nil, move)
	if len(posted) != 1 || string(posted[0]) != string(move) {
		t.Fatalf("posted %v, want only the select's move", posted)
	}
}
