/*
===========================================================================

battlearena_attack_test.go - the Battle Arena's attack check

In an arena world the reference server's attack check is the arena's
own: the play gate, the body modes and the team test, with none of the
open field's party, region, aggression, level, job or PK tests; a
monster target and a COS target take the same check, and the relation
the skills and the hostile registration read is the team test alone
once the match has begun.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/pk"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
arenaAttackTeammate

The first fighter on side 0 other than a, standing beside it.
================
*/
func arenaAttackTeammate(t *testing.T, rt *Runtime, match *battleArenaMatch, a *enterworld.Character) *enterworld.Character {
	t.Helper()
	for _, c := range rt.deps.CharactersForDivision(testDivision) {
		if c.ID != a.ID && match.participants[c.ID] != nil && match.participants[c.ID].side == match.participants[a.ID].side {
			arenaStandAt(rt, c, arenaE2EMiddle(match))
			return c
		}
	}
	t.Fatal("fixture: no teammate")
	return nil
}

/*
================
TestArenaMonsterRefusedOutOfPlay

A monster in a match's layer is struck only in play: in the countdown
and from the verdict on the arena check refuses it 0x3006, as it
refuses a fighter.
================
*/
func TestArenaMonsterRefusedOutOfPlay(t *testing.T) {
	rt, clock, _, _, a, _ := arenaKillsSides(t, battlearena.RuleScore)
	mob := monster.Instance{Gid: 0x7000}
	if code := rt.monsterTargetRefusal(testDivision, a, mob, clock.NowMs()); code != battleArenaOutOfPlayRefusal {
		t.Fatalf("a monster attacked in the countdown answered %#x, want %#x", code, battleArenaOutOfPlayRefusal)
	}
	arenaFlagTick(rt, clock, battlearena.StartCountdownMs+1)
	if code := rt.monsterTargetRefusal(testDivision, a, mob, clock.NowMs()); code != 0 {
		t.Fatalf("a monster attacked in play was refused %#x", code)
	}
	arenaFlagTick(rt, clock, battlearena.PlayMs)
	if code := rt.monsterTargetRefusal(testDivision, a, mob, clock.NowMs()); code != battleArenaOutOfPlayRefusal {
		t.Fatalf("a monster attacked after the verdict answered %#x, want %#x", code, battleArenaOutOfPlayRefusal)
	}
}

/*
================
TestArenaAttackIsTheTeamTest

In play the arena check alone answers: a teammate is refused 0x3006
(no party needed), an opponent the open field would refuse for its
single aggression weight (0x3009) is admitted, and an area's flags
change nothing.
================
*/
func TestArenaAttackIsTheTeamTest(t *testing.T) {
	rt, clock, _, match, a, b := arenaKillsSides(t, battlearena.RuleScore)
	mate := arenaAttackTeammate(t, rt, match, a)
	arenaFlagTick(rt, clock, battlearena.StartCountdownMs+1)
	now := clock.NowMs()
	if rt.sharePartyObject(testDivision, a, mate) {
		t.Fatal("fixture: the teammates share a party")
	}
	if code := rt.playerAttackTargetRefusal(testDivision, a, mate, now); code != 0x3006 {
		t.Fatalf("an attack on a teammate answered %#x, want 0x3006", code)
	}
	b.Aggressions = map[uint32]uint32{enterworld.ObjectIDForCharacter(mate): 1}
	if code := rt.playerAttackTargetRefusal(testDivision, a, b, now); code != 0 {
		t.Fatalf("an attack on an opponent with one aggression weight answered %#x, want 0", code)
	}
	b.Aggressions = nil
	if code := rt.playerAttackRefusal(testDivision, a, b, now, playerAttackArea); code != 0 {
		t.Fatalf("an area on an opponent answered %#x, want 0", code)
	}
	if code := rt.playerAttackRefusal(testDivision, a, mate, now, playerAttackArea); code != 0x3006 {
		t.Fatalf("an area on a teammate answered %#x, want 0x3006", code)
	}
}

/*
================
TestArenaRelationIsTheTeamTest

Once the match has begun the relation is the team test alone: a
murderer teammate is no enemy, friendly skills reach teammates and not
opponents, hostile ones the reverse.
================
*/
func TestArenaRelationIsTheTeamTest(t *testing.T) {
	rt, clock, _, match, a, b := arenaKillsSides(t, battlearena.RuleScore)
	mate := arenaAttackTeammate(t, rt, match, a)
	arenaFlagTick(rt, clock, battlearena.StartCountdownMs+1)
	mate.PK = &domain.PKRecord{Penalty: 1}
	if rt.hostilePlayerRelation(testDivision, a, mate) {
		t.Fatal("a murderer teammate reads as an enemy")
	}
	if !rt.hostilePlayerRelation(testDivision, a, b) {
		t.Fatal("an opponent reads as no enemy")
	}
	if rt.playerSkillRelationAllowed(testDivision, a, mate, true) || !rt.playerSkillRelationAllowed(testDivision, a, mate, false) {
		t.Fatal("a teammate: want friendly skills only")
	}
	if !rt.playerSkillRelationAllowed(testDivision, a, b, true) || rt.playerSkillRelationAllowed(testDivision, a, b, false) {
		t.Fatal("an opponent: want hostile skills only")
	}
}

/*
================
TestArenaHitMakesNobodyAnAggressor

A hit on an arena opponent registers no aggression: the hostile
registration stops at the relation, so the attacker stays white.
================
*/
func TestArenaHitMakesNobodyAnAggressor(t *testing.T) {
	rt, clock, _, _, a, b := arenaKillsSides(t, battlearena.RuleScore)
	arenaFlagTick(rt, clock, battlearena.StartCountdownMs+1)
	rt.registerPlayerAttack(testDivision, a, b, clock.NowMs())
	if a.PVPState() != 0 || len(a.Aggressions) != 0 {
		t.Fatalf("an arena hit left the attacker state %d, aggressions %v", a.PVPState(), a.Aggressions)
	}
}

/*
================
TestArenaCOSTargetIsTheArenaCheck

A COS target in an arena world takes the arena check: an opponent's
COS is struck while its owner is in the arrival grace (the check reads
the COS's own body mode, not the owner's), a teammate's is refused
0x3006, and in the countdown every COS is refused.
================
*/
func TestArenaCOSTargetIsTheArenaCheck(t *testing.T) {
	rt, clock, _, match, a, b := arenaKillsSides(t, battlearena.RuleScore)
	mate := arenaAttackTeammate(t, rt, match, a)
	cos := func(owner *enterworld.Character) combatTarget {
		return combatTarget{gid: 0x7100, snapshot: owner, cos: &enterworld.CharacterCOS{GID: 0x7100, CurrentHP: 100},
			cosRef: &enterworld.CharacterRef{}}
	}
	if code := rt.cosTargetRefusal(testDivision, a, cos(b), clock.NowMs()); code != battleArenaOutOfPlayRefusal {
		t.Fatalf("a COS attacked in the countdown answered %#x, want %#x", code, battleArenaOutOfPlayRefusal)
	}
	arenaFlagTick(rt, clock, battlearena.StartCountdownMs+1)
	b.NativeBodyStatus = untouchableBodyStatus
	if code := rt.cosTargetRefusal(testDivision, a, cos(b), clock.NowMs()); code != 0 {
		t.Fatalf("an opponent's COS beside its untouchable owner answered %#x, want 0", code)
	}
	if code := rt.cosTargetRefusal(testDivision, a, cos(mate), clock.NowMs()); code != battleArenaTeammateRefusal {
		t.Fatalf("a teammate's COS answered %#x, want %#x", code, battleArenaTeammateRefusal)
	}
}

/*
================
TestArenaCOSTargetPlayGateAnswersFirst

The arena check's play gate comes before its body modes: in the
countdown an attacker still in the arrival grace (body mode 2) is
refused a COS target with the play gate's 0x3006, not the open field's
0x3020.
================
*/
func TestArenaCOSTargetPlayGateAnswersFirst(t *testing.T) {
	rt, clock, _, _, a, b := arenaKillsSides(t, battlearena.RuleScore)
	a.NativeBodyStatus = untouchableBodyStatus
	target := combatTarget{gid: 0x7100, snapshot: b, cos: &enterworld.CharacterCOS{GID: 0x7100, CurrentHP: 100},
		cosRef: &enterworld.CharacterRef{}}
	if code := rt.cosTargetRefusal(testDivision, a, target, clock.NowMs()); code != battleArenaOutOfPlayRefusal {
		t.Fatalf("an untouchable attacker on a COS in the countdown answered %#x, want %#x", code, battleArenaOutOfPlayRefusal)
	}
}

/*
================
TestArenaCompanionAttackIsTheArenaCheck

A COS takes its world's controller too, so in an arena world its
attack is the arena check with the COS as the attacker: an order on an
opponent is admitted while the owner is still untouchable (the check
reads the COS's own body mode), and an order on a teammate outside any
party is refused.
================
*/
func TestArenaCompanionAttackIsTheArenaCheck(t *testing.T) {
	rt, clock, _, match, a, b := arenaKillsSides(t, battlearena.RuleScore)
	mate := arenaAttackTeammate(t, rt, match, a)
	equipCombatTestPet(t, rt, a, attackPetBand)
	// The fighter already holds a bound session; a new session id
	// rebinds it with the companion just summoned.
	rt.BindPetSession(testDivision, a, 2)
	arenaFlagTick(rt, clock, battlearena.StartCountdownMs+1)
	order := func(target *enterworld.Character) OpResult {
		return rt.admitPetAttack(petAttackRequest{division: testDivision, character: a, snapshot: a,
			cosGID: a.ActiveCOS.GID, targetGID: enterworld.ObjectIDForCharacter(target), nowMs: clock.NowMs(), doors: rt.tickDoors()})
	}
	a.NativeBodyStatus = untouchableBodyStatus
	if got := order(b); got.DiagnosticRefusal != "" {
		t.Fatalf("an order on an opponent beside an untouchable owner was refused: %s", got.DiagnosticRefusal)
	}
	a.NativeBodyStatus = 0
	if got := order(mate); got.DiagnosticRefusal == "" {
		t.Fatal("an order on a teammate was admitted")
	}
}

/*
================
TestArenaKillIsATeamDeath

A begun match's kill by an opponent or a monster is a team death (no
loss, no murder); a teammate's kill takes the open-field ladder, and
before the begin a monster's kill is an ordinary monster death.
================
*/
func TestArenaKillIsATeamDeath(t *testing.T) {
	rt, clock, _, match, a, b := arenaKillsSides(t, battlearena.RuleScore)
	mate := arenaAttackTeammate(t, rt, match, a)
	mob := monster.Instance{Gid: 0x7000}
	if kind := rt.deathKind(testDivision, a, deathKiller{monster: &mob}); kind != pk.DeathMonster {
		t.Fatalf("a monster's kill in the countdown is kind %d, want %d", kind, pk.DeathMonster)
	}
	arenaFlagTick(rt, clock, battlearena.StartCountdownMs+1)
	if kind := rt.deathKind(testDivision, a, deathKiller{player: b}); kind != pk.DeathTeam {
		t.Fatalf("an opponent's kill is kind %d, want %d", kind, pk.DeathTeam)
	}
	if kind := rt.deathKind(testDivision, a, deathKiller{monster: &mob}); kind != pk.DeathTeam {
		t.Fatalf("a monster's kill in play is kind %d, want %d", kind, pk.DeathTeam)
	}
	if kind := rt.deathKind(testDivision, a, deathKiller{player: mate}); kind != pk.DeathPlayer {
		t.Fatalf("a teammate's kill is kind %d, want %d", kind, pk.DeathPlayer)
	}
}

/*
================
TestArenaAreaTakesAnOpponentWithOneAggressionWeight

The arena check reads no aggression weight, so the area selection's
record pre-filter keeps an arena opponent whose weights sum to one,
which it drops in the open field.
================
*/
func TestArenaAreaTakesAnOpponentWithOneAggressionWeight(t *testing.T) {
	_, _, _, _, a, b := arenaKillsSides(t, battlearena.RuleScore)
	b.Aggressions = map[uint32]uint32{enterworld.ObjectIDForCharacter(a): 1}
	if areaPlayerPreRefusal(b, enterworld.SkillRow{}) {
		t.Fatal("an arena opponent with one aggression weight was pre-refused by the area")
	}
	field := testCharacter()
	field.Aggressions = map[uint32]uint32{enterworld.ObjectIDForCharacter(a): 1}
	if !areaPlayerPreRefusal(field, enterworld.SkillRow{}) {
		t.Fatal("fixture: an open-field target with one aggression weight was not pre-refused")
	}
}
