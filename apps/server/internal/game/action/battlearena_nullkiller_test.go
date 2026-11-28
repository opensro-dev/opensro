/*
===========================================================================

battlearena_nullkiller_test.go - deaths with and without a killer, the
server-wide arm and end, and the refused transfer

The reference server hands an arena match a death only when its event
names a killer object; a Flag kill counts any killer, a monster too,
and a status tick's death is a blow's. The arm and the end go to the
whole server once; a fighter whose move into the layer is refused stays
on the match's list without a side seat.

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
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/simulation"
)

// arenaNullKillerMonsterGID is a monster object id that no fighter holds.
const arenaNullKillerMonsterGID uint32 = 0x00F00001

// arenaRandomMatchFighters is one random match's fighters, eight a side.
const arenaRandomMatchFighters = 16

// arenaNullKillerBleed is a bleeding tick larger than any fixture HP.
const arenaNullKillerBleed = 100000

/*
================
arenaCarrierRig

A running Flag match whose red fighter carries the white pole's flag.
================
*/
func arenaCarrierRig(t *testing.T) (*Runtime, *fakeClock, *battleArenaMatch, *enterworld.Character, *enterworld.Character) {
	t.Helper()
	rt, clock, match, red, blue := arenaFlagRedBlue(t)
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	arenaStandAt(rt, red, arenaPoleSpawn(match, white))
	arenaFlagTick(rt, clock, 1)
	rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))
	arenaFlagTick(rt, clock, battlearena.FlagActionMs)
	if !match.flag.Carrying(red.ID) {
		t.Fatal("fixture: red carries no flag")
	}
	return rt, clock, match, red, blue
}

/*
================
arenaBleedToDeath

Bleeds victim to death from source's record in one status update.
================
*/
func arenaBleedToDeath(t *testing.T, rt *Runtime, clock *fakeClock, victim, source *enterworld.Character, leave func()) {
	t.Helper()
	bleed := abnormal.Record{Status: abnormal.Bleeding, Level: 100, DurationMs: 60000, PeriodMs: 1000,
		Param38: arenaNullKillerBleed, SourceGID: enterworld.ObjectIDForCharacter(source), SourceName: source.Name}
	now := clock.NowMs()
	if rt.applyPlayerAbnormalInDoor(testDivision, victim, false, []abnormal.Record{bleed}, now) == nil {
		t.Fatal("fixture: no bleeding owner")
	}
	if leave != nil {
		leave()
	}
	rt.advancePlayerAbnormals(now)
	rt.advancePlayerAbnormals(now + 10000)
	if enterworld.CharacterAlive(victim) {
		t.Fatal("fixture: the carrier survived the bleeding")
	}
}

/*
================
TestArenaFlagDeathWithNoKillerKeepsTheCarry

A carrier's death with no killer object is not the match's: no flag
falls, no kill is booked. The carry goes on while they lie dead, and
the 60 s carry sweep, which tests no life, drops the flag where they
lie. Dropping and booking on a missing killer fails.
================
*/
func TestArenaFlagDeathWithNoKillerKeepsTheCarry(t *testing.T) {
	rt, clock, match, red, _ := arenaCarrierRig(t)
	rt.battleArenaRecordDeath(testDivision, red, nil)
	if !match.flag.Carrying(red.ID) || len(match.flag.Grounds) != 0 {
		t.Fatal("a death with no killer dropped the carried flag")
	}
	if match.flag.Kills != [2]int{0, 0} {
		t.Fatalf("kills = %v, want none for a death with no killer", match.flag.Kills)
	}
	arenaFlagTick(rt, clock, battlearena.FlagCarryMs)
	arenaFlagTick(rt, clock, battlearena.RulePaceMs+1)
	if match.flag.Carrying(red.ID) || len(match.flag.Grounds) != 1 {
		t.Fatal("the carry sweep did not drop the dead carrier's flag")
	}
}

/*
================
TestArenaFlagMonsterKillDropsTheFlag

Under the Flag rule a monster is a killer like any other: the carried
flag falls and the other side books the kill. Under the Score rule a
monster's kill scores nothing.
================
*/
func TestArenaFlagMonsterKillDropsTheFlag(t *testing.T) {
	rt, _, match, red, _ := arenaCarrierRig(t)
	rt.battleArenaRecordDeathBy(testDivision, red, nil, arenaNullKillerMonsterGID)
	if match.flag.Carrying(red.ID) || len(match.flag.Grounds) != 1 {
		t.Fatal("a monster's kill left the carry")
	}
	if match.flag.Kills != [2]int{0, 1} {
		t.Fatalf("kills = %v, want blue's", match.flag.Kills)
	}

	fighters := arenaFighters(4, 40)
	srt, _, _ := newArenaRuntime(t, fighters...)
	srt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom}, arenaRandomBucket(fighters))
	score := onlyArenaMatch(t, srt)
	srt.battleArenaRecordDeathBy(testDivision, fighters[0], nil, arenaNullKillerMonsterGID)
	if score.score != [2]int{0, 0} {
		t.Fatalf("score = %v, want nothing for a monster's kill under the Score rule", score.score)
	}
}

/*
================
TestArenaFlagCarrierBledToDeathDropsTheFlag

A status tick's death is the death event of a blow, naming the tick's
source: a carrier bled to death by blue drops the flag and blue books
the kill. A tick death that never reaches the match fails.
================
*/
func TestArenaFlagCarrierBledToDeathDropsTheFlag(t *testing.T) {
	rt, clock, match, red, blue := arenaCarrierRig(t)
	arenaBleedToDeath(t, rt, clock, red, blue, nil)
	if match.flag.Carrying(red.ID) || len(match.flag.Grounds) != 1 {
		t.Fatal("the bled carrier kept the flag")
	}
	if match.flag.Kills != [2]int{0, 1} {
		t.Fatalf("kills = %v, want blue's", match.flag.Kills)
	}
}

/*
================
TestArenaFlagCarrierBledByAGoneSourceKeepsTheCarry

The fatal tick of a source gone from the world lands with no attacker,
so the death names no killer and the carry goes on.
================
*/
func TestArenaFlagCarrierBledByAGoneSourceKeepsTheCarry(t *testing.T) {
	rt, clock, match, red, blue := arenaCarrierRig(t)
	source := rt.deps.(*enterworld.Deps).Characters.(enterworld.StaticCharacterSource)
	arenaBleedToDeath(t, rt, clock, red, blue, func() {
		var stay []*enterworld.Character
		for _, c := range source[testDivision] {
			if c != blue {
				stay = append(stay, c)
			}
		}
		source[testDivision] = stay
	})
	if !match.flag.Carrying(red.ID) || len(match.flag.Grounds) != 0 || match.flag.Kills != [2]int{0, 0} {
		t.Fatal("a tick with no attacker dropped the flag or booked a kill")
	}
}

/*
================
TestArenaArmIsHeardOnceByTheServer

Two matches of one bucket arm the server once, and their close sends
the end once; neither goes to a fighter privately. One arm per match,
or the end at the verdict, fails.
================
*/
func TestArenaArmIsHeardOnceByTheServer(t *testing.T) {
	fighters := arenaFighters(2*arenaRandomMatchFighters, 40)
	rt, clock, pushes := newArenaRuntime(t, fighters...)
	heard := arenaPublish(rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom}, arenaRandomBucket(fighters)))
	rt.battleArena.matches.mu.Lock()
	matches := len(rt.battleArena.matches.list)
	var match *battleArenaMatch
	if matches > 0 {
		match = rt.battleArena.matches.list[0]
	}
	rt.battleArena.matches.mu.Unlock()
	if matches != 2 {
		t.Fatalf("fixture: %d matches, want 2", matches)
	}
	arms := 0
	for _, payload := range heard {
		if len(payload) > 0 && payload[0] == 0x04 {
			arms++
		}
	}
	if arms != 1 {
		t.Fatalf("the server heard %d arms, want 1 for the bucket", arms)
	}
	clock.now = time.UnixMilli(match.endsMs)
	if heard := arenaPublish(rt.advanceBattleArenaMatches(clock.NowMs())); arenaHeardLead(heard, 0x05) >= 0 {
		t.Fatal("the verdict sent the end")
	}
	clock.now = time.UnixMilli(match.closeMs)
	ends := 0
	for _, payload := range arenaPublish(rt.advanceBattleArenaMatches(clock.NowMs())) {
		if len(payload) > 0 && payload[0] == 0x05 {
			ends++
		}
	}
	if ends != 1 {
		t.Fatalf("the close sent %d ends, want 1 for the mode", ends)
	}
	for _, c := range fighters {
		if pushes.has(c.Name, 0x04) || pushes.has(c.Name, 0x05) {
			t.Fatalf("%s heard the arm or the end privately", c.Name)
		}
	}
}

/*
================
arenaTransferPlan

A random Score plan dealing the fighters onto the two sides in turn,
as the matcher hands it to the transfer (battleArenaStartMatch), past
the close's entry check.
================
*/
func arenaTransferPlan(fighters []*enterworld.Character) battlearena.Plan {
	plan := battlearena.Plan{Division: testDivision, Mode: battlearena.ModeRandom, Rule: battlearena.RuleScore,
		Size: battlearena.SizeSmall, Band: battlearena.LevelBand(int(*fighters[0].Level))}
	for index, c := range fighters {
		plan.Sides[index%2] = append(plan.Sides[index%2], battlearena.Fighter{Division: testDivision,
			CharacterID: c.ID, Name: c.Name, Gid: enterworld.ObjectIDForCharacter(c), Level: int(*c.Level)})
	}
	return plan
}

/*
================
TestArenaRefusedTransferStaysListed

A fighter whose move into the layer is refused hears "entrance failed"
{0xFF, 8} and stays on the match's list unseated: they hear the begin
and the scores, but not the state sync, which walks the side seats, and
they are never paid. Dropping them from the match fails.
================
*/
func TestArenaRefusedTransferStaysListed(t *testing.T) {
	fighters := arenaFighters(4, 40)
	rt, clock, pushes := newArenaRuntime(t, fighters...)
	refused := fighters[3]
	// Another programme's return anchor: the move into the layer is
	// refused.
	refused.World.InstanceReturn = &domain.InstanceReturnAnchor{PackedInstance: uint32(domain.DefaultWorldInstance), RegionID: 25000}
	match := rt.battleArenaStartMatch(arenaTransferPlan(fighters), clock.NowMs())
	if match == nil {
		t.Fatal("no match started")
	}
	p := match.participants[refused.ID]
	if p == nil || p.entered || !p.unseated || !p.listedLocked() {
		t.Fatalf("refused fighter = %+v, want listed, unseated and not entered", p)
	}
	if !pushes.has(refused.Name, 0xFF, battlearena.RefuseEntranceFailed) {
		t.Fatal("the refused fighter did not hear {0xFF, 8}")
	}
	rt.battleArenaTellSeated(match, []wire.Frame{{Opcode: wire.OpBattleArenaNotice, Payload: []byte{0xFF, 0xF0}}})
	if pushes.has(refused.Name, 0xFF, 0xF0) {
		t.Fatal("the refused fighter heard the state sync")
	}
	clock.now = time.UnixMilli(match.beginMs)
	rt.advanceBattleArenaMatches(clock.NowMs())
	if !pushes.has(refused.Name, 0x08) {
		t.Fatal("the refused fighter did not hear the begin")
	}
	var a, b *enterworld.Character
	for _, c := range fighters[:3] {
		if side := match.participants[c.ID].side; side == 0 && a == nil {
			a = c
		} else if side == 1 && b == nil {
			b = c
		}
	}
	if a == nil || b == nil {
		t.Fatal("fixture: no seated fighter on each side")
	}
	rt.battleArenaRecordDeath(testDivision, b, a)
	if !pushes.has(refused.Name, 0xFF, 0x41) {
		t.Fatal("the refused fighter did not hear the scores")
	}
	clock.now = time.UnixMilli(match.endsMs)
	rt.advanceBattleArenaMatches(clock.NowMs())
	if pushes.has(refused.Name, 0x09) {
		t.Fatal("the refused fighter was told a result")
	}
}

/*
================
TestArenaFighterGoneAtTheTransferIsSeated

A fighter fielded, then gone from the server before the transfer
reaches them, is still seated on their side: the reference transfer
seats a fighter it cannot find as it seats one it moved. They are never
moved and hear no refusal, and the side seat's match state reaches them
once they are back; they never enter, so they are no fighter of the
match and are never paid.
================
*/
func TestArenaFighterGoneAtTheTransferIsSeated(t *testing.T) {
	fighters := arenaFighters(4, 40)
	rt, clock, pushes := newArenaRuntime(t, fighters...)
	gone := fighters[3]
	rt.characterAdmissions.Delete(simulation.WorldKey(testDivision, gone.Name))
	match := rt.battleArenaStartMatch(arenaTransferPlan(fighters), clock.NowMs())
	if match == nil {
		t.Fatal("no match started")
	}
	p := match.participants[gone.ID]
	if p == nil || p.entered || p.unseated || !p.listedLocked() || p.side != 1 {
		t.Fatalf("gone fighter = %+v, want listed and seated on side 1, not entered", p)
	}
	if pushes.has(gone.Name, 0xFF, battlearena.RefuseEntranceFailed) {
		t.Fatal("the gone fighter was told the entrance failed")
	}
	if domain.CharacterWorldInstance(gone) != domain.DefaultWorldInstance {
		t.Fatal("the gone fighter was moved")
	}
	rt.battleArenaTellSeated(match, []wire.Frame{{Opcode: wire.OpBattleArenaNotice, Payload: []byte{0xFF, 0xF0}}})
	if !pushes.has(gone.Name, 0xFF, 0xF0) {
		t.Fatal("the seated fighter's side seat heard no state sync")
	}
	if rt.battleArenaMatchOf(testDivision, gone) != nil {
		t.Fatal("the gone fighter counts as standing in the match")
	}
	clock.now = time.UnixMilli(match.endsMs)
	rt.advanceBattleArenaMatches(clock.NowMs())
	if pushes.has(gone.Name, 0x09) {
		t.Fatal("the gone fighter was told a result")
	}
}
