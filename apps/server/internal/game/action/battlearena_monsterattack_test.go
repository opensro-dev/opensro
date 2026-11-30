/*
===========================================================================

battlearena_monsterattack_test.go - a monster's attack in an arena world

Every object entering a world takes its context controller, a monster
too, and a monster's attack permission is the same character check as
a player's: in a Battle Arena world no monster strikes a fighter or a
companion while the match is not in play (the countdown, the verdict to
the close), and two monsters are never enemies. A companion's attack
there reads only each object's own body mode, and a guild soldier's
victims are not filtered by its owner's open-world relation.

===========================================================================
*/

package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

// arenaStrikeSkill is the combat fixture's basic attack, the arena
// monster's default skill.
const arenaStrikeSkill uint32 = 2

/*
================
arenaStrikeRig

A Score match in its countdown whose monster data holds one combat
monster kind with the combat fixture's basic attack, and whose two
fighters a (side 0) and b (side 1) stand in the middle at level 1 with
the combat fixture's roster, levels and skills.
================
*/
type arenaStrikeRig struct {
	rt    *Runtime
	clock *fakeClock
	match *battleArenaMatch
	a, b  *enterworld.Character
	ref   monster.MonsterRef
}

/*
================
newArenaStrikeRig
================
*/
func newArenaStrikeRig(t *testing.T) *arenaStrikeRig {
	t.Helper()
	combat, _, _, mob := newCombatTestRuntime(t, 1000)
	fighters := arenaFighters(4, 40)
	rt, clock, _ := newArenaRuntime(t, fighters...)
	from := combat.deps.(*enterworld.Deps)
	deps := rt.deps.(*enterworld.Deps)
	deps.Roster, deps.Levels, deps.MagicOptions, deps.Skills = from.Roster, from.Levels, from.MagicOptions, from.Skills
	ref := mob.Ref
	ref.DefaultSkillIDs[0] = arenaStrikeSkill
	// The monster data is in place before the match opens its layer.
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{ref.RefObjID: ref}, nil))
	rt.Monsters.SetTimeSource(clock.Now)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom}, arenaRandomBucket(fighters))
	match := onlyArenaMatch(t, rt)
	var a, b *enterworld.Character
	for _, c := range fighters {
		switch side := match.participants[c.ID].side; {
		case side == 0 && a == nil:
			a = c
		case side == 1 && b == nil:
			b = c
		}
	}
	arenaStandAt(rt, a, arenaE2EMiddle(match))
	arenaStandAt(rt, b, arenaE2EMiddle(match))
	rt.CombatRoll = func() (uint32, error) { return 100, nil }
	rt.BerserkRoll = func() (uint32, error) { return 9999, nil }
	rt.WearRoll = func() (uint32, error) { return 99, nil }
	rt.DropRoll = nil
	for _, c := range []*enterworld.Character{a, b} {
		c.Level, c.MaxLevel, c.CurrentHP = testInt64(1), testInt64(1), testInt64(100)
		c.ModelCodename = "CHAR_CH_MAN_ADVENTURER"
		c.NativeBodyStatus = 0
	}
	return &arenaStrikeRig{rt: rt, clock: clock, match: match, a: a, b: b, ref: ref}
}

/*
================
arenaStrikeRig.spawn

Raises one monster of the rig's kind in the match's layer at a's feet.
================
*/
func (r *arenaStrikeRig) spawn(t *testing.T) monster.Instance {
	t.Helper()
	gids := r.rt.Monsters.SpawnGMMonstersTracked(simulation.GMMonsterSpawn{Division: testDivision, Population: r.match.lease,
		RefObjID: r.ref.RefObjID, Count: 1, Position: r.rt.LiveSpawnFor(testDivision, r.a), NowMs: r.clock.NowMs()})
	if len(gids) != 1 {
		t.Fatalf("fixture: spawned %d monsters, want 1", len(gids))
	}
	live, _ := r.rt.Monsters.Get(testDivision, gids[0])
	return live
}

/*
================
arenaStrikeRig.strike

The monster's basic attack on a; reports the result and whether a lost HP.
================
*/
func (r *arenaStrikeRig) strike(mob monster.Instance) (simulation.MonsterAttackResult, bool) {
	before := enterworld.CurrentHP(r.a)
	result := r.rt.MonsterBasicAttack(testDivision, mob, enterworld.ObjectIDForCharacter(r.a), arenaStrikeSkill, r.clock.NowMs())
	return result, enterworld.CurrentHP(r.a) < before
}

/*
================
TestArenaMonsterStrikesAFighterOnlyInPlay

In the countdown the arena check refuses the monster's command (the AI
keeps its target and asks again) and no damage lands; once the match
has begun the same attack lands; from the verdict on it is refused
again.
================
*/
func TestArenaMonsterStrikesAFighterOnlyInPlay(t *testing.T) {
	r := newArenaStrikeRig(t)
	mob := r.spawn(t)
	if result, hurt := r.strike(mob); hurt || result.Accepted || result.Refusal != simulation.MonsterAttackCommandRejected {
		t.Fatalf("countdown strike: hurt %v, result %+v; want a refused command and no damage", hurt, result)
	}
	arenaFlagTick(r.rt, r.clock, battlearena.StartCountdownMs+1)
	if result, hurt := r.strike(mob); !hurt || !result.Accepted {
		t.Fatalf("in-play strike: hurt %v, result %+v; want the hit to land", hurt, result)
	}
	r.clock.now = r.clock.now.Add(time.Duration(battlearena.PlayMs) * time.Millisecond)
	r.rt.advanceBattleArenaMatches(r.clock.NowMs())
	if !r.match.verdictGiven() {
		t.Fatal("fixture: the clock gave no verdict")
	}
	mob, _ = r.rt.Monsters.Get(testDivision, mob.Gid)
	if result, hurt := r.strike(mob); hurt || result.Accepted || result.Refusal != simulation.MonsterAttackCommandRejected {
		t.Fatalf("post-verdict strike: hurt %v, result %+v; want a refused command and no damage", hurt, result)
	}
}

/*
================
TestArenaMonstersAreNoEnemies

The arena's team test calls two monsters no enemies: in an arena
world a monster's strike on another monster is refused and deals
nothing, in play too.
================
*/
func TestArenaMonstersAreNoEnemies(t *testing.T) {
	r := newArenaStrikeRig(t)
	arenaFlagTick(r.rt, r.clock, battlearena.StartCountdownMs+1)
	first, second := r.spawn(t), r.spawn(t)
	result := r.rt.monsterHitMonster(testDivision, first, second, arenaStrikeSkill, r.clock.NowMs())
	after, _ := r.rt.Monsters.Get(testDivision, second.Gid)
	if result.Accepted || after.CurrentHP != second.CurrentHP {
		t.Fatalf("a monster struck a monster in an arena world: %+v, HP %d -> %d", result, second.CurrentHP, after.CurrentHP)
	}
}

/*
================
TestArenaCompanionVictimReadsItsOwnBodyMode

In an arena world a companion victim answers with its own body mode
only: its owner in a protected mode (2-4) does not shield it, while
the companion's own protected mode does. Outside an arena the owner's
mode still refuses.
================
*/
func TestArenaCompanionVictimReadsItsOwnBodyMode(t *testing.T) {
	r := newArenaStrikeRig(t)
	attacker := &enterworld.CharacterCOS{}
	owner := *r.b
	owner.NativeBodyStatus = mercenaryBodyProtectedFirst + 1
	victim := combatTarget{snapshot: &owner, cos: &enterworld.CharacterCOS{}}
	if !petAttackBodyAllowed(attacker, victim) {
		t.Fatal("an arena companion was shielded by its owner's body mode")
	}
	victim.cos.NativeBodyStatus = mercenaryBodyProtectedFirst
	if petAttackBodyAllowed(attacker, victim) {
		t.Fatal("an arena companion in a protected mode was not refused")
	}
	home := owner
	home.World = &enterworld.CharacterWorld{Spawn: owner.World.Spawn, SpawnSet: true}
	if domain.CharacterWorldInstance(&home) != domain.DefaultWorldInstance {
		t.Fatal("fixture: the copy is not at home")
	}
	if petAttackBodyAllowed(attacker, combatTarget{snapshot: &home, cos: &enterworld.CharacterCOS{}}) {
		t.Fatal("outside an arena the owner's protected mode no longer refused")
	}
}

/*
================
TestArenaMonsterStrikesACompanionOnlyInPlay

A fighter's companion is a target like its owner: in the countdown the
monster's command on it is refused and the pet keeps its HP; once the
match has begun the hit lands.
================
*/
func TestArenaMonsterStrikesACompanionOnlyInPlay(t *testing.T) {
	r := newArenaStrikeRig(t)
	equipCombatTestPet(t, r.rt, r.a, attackPetBand)
	mob := r.spawn(t)
	strike := func() (simulation.MonsterAttackResult, bool) {
		before := r.a.ActiveCOS.CurrentHP
		result := r.rt.monsterHitSummonedCOS(testDivision, mob, monsterCastRecipient{r.a, r.a.ActiveCOS.GID},
			arenaStrikeSkill, r.clock.NowMs(), nil)
		return result, r.a.ActiveCOS.CurrentHP < before
	}
	if result, hurt := strike(); hurt || result.Accepted || result.Refusal != simulation.MonsterAttackCommandRejected {
		t.Fatalf("countdown strike on the pet: hurt %v, result %+v; want a refused command and no damage", hurt, result)
	}
	arenaFlagTick(r.rt, r.clock, battlearena.StartCountdownMs+1)
	if result, hurt := strike(); !hurt || !result.Accepted {
		t.Fatalf("in-play strike on the pet: hurt %v, result %+v; want the hit to land", hurt, result)
	}
}

/*
================
TestArenaGuildSoldierIgnoresTheOpenWorldRelation

A guild soldier's player victims pass its owner's open-world relation
(jobs, guild war) in the field, but an arena world's check has no such
test: an opponent with no job and no war is still a target there.
================
*/
func TestArenaGuildSoldierIgnoresTheOpenWorldRelation(t *testing.T) {
	r := newArenaStrikeRig(t)
	arenaFlagTick(r.rt, r.clock, battlearena.StartCountdownMs+1)
	if r.rt.worldPlayerEnemy(testDivision, r.a, r.b) {
		t.Fatal("fixture: the open-world relation already calls the opponent an enemy")
	}
	step := petCombatStep{key: petOwnerKey{division: testDivision}, snapshot: r.a,
		pet:   &enterworld.CharacterCOS{GID: 0x7100},
		ref:   &enterworld.CharacterRef{TidWord: domain.MercenaryBand << 11},
		nowMs: r.clock.NowMs()}
	if _, ok := r.rt.resolvePetCombatTarget(step, enterworld.ObjectIDForCharacter(r.b)); !ok {
		t.Fatal("a guild soldier's arena opponent was filtered by the open-world relation")
	}
}

/*
================
TestArenaMonsterHitLandsOnlyInPlay

The arena check runs again at every hit a monster's skill lands, an
area's further victim included: after the verdict a victim the area
selects keeps its HP, while the same victim in play is struck.
================
*/
func TestArenaMonsterHitLandsOnlyInPlay(t *testing.T) {
	r := newArenaStrikeRig(t)
	mob := r.spawn(t)
	skill, _ := r.rt.deps.SkillData().SkillByID(arenaStrikeSkill)
	attacker, err := combat.MonsterInstanceStats(mob)
	if err != nil {
		t.Fatal(err)
	}
	pose := r.rt.LiveSpawnFor(testDivision, r.b)
	hit := func() bool {
		before := enterworld.CurrentHP(r.b)
		in := monsterStrikeInput{division: testDivision, instance: mob, skill: skill, attacker: attacker,
			from: monster.Pose{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z}, percent: fullAreaPercent, now: r.clock.NowMs()}
		r.rt.strikeMonsterAreaVictim(in, monsterAreaVictim{owner: r.b, gid: enterworld.ObjectIDForCharacter(r.b), pose: pose, radius: 4})
		return enterworld.CurrentHP(r.b) < before
	}
	arenaFlagTick(r.rt, r.clock, battlearena.StartCountdownMs+1)
	if !hit() {
		t.Fatal("fixture: the area victim was not struck in play")
	}
	r.clock.now = r.clock.now.Add(time.Duration(battlearena.PlayMs) * time.Millisecond)
	r.rt.advanceBattleArenaMatches(r.clock.NowMs())
	if !r.match.verdictGiven() {
		t.Fatal("fixture: the clock gave no verdict")
	}
	if hit() {
		t.Fatal("an area victim was struck after the verdict")
	}
}

/*
================
TestArenaGuildSoldierPicksOpponentsBySide

A guild soldier's own target choice asks its owner's world controller,
and an arena world's controller answers with the side test: the soldier
takes the opponent, never a nearer teammate the open-world relation
would call an enemy (here through the teammate's aggression on the
owner).
================
*/
func TestArenaGuildSoldierPicksOpponentsBySide(t *testing.T) {
	r := newArenaStrikeRig(t)
	var mate *enterworld.Character
	for _, c := range fixtureCharacters(r.rt.deps.(*enterworld.Deps).Characters)[testDivision] {
		if p := r.match.participants[c.ID]; p != nil && c.ID != r.a.ID && p.side == r.match.participants[r.a.ID].side {
			mate = c
		}
	}
	if mate == nil {
		t.Fatal("fixture: the owner has no teammate")
	}
	ref := equipCombatTestPet(t, r.rt, r.a, domain.MercenaryBand)
	// A fresh session binds the soldier (the rig bound the owner already).
	r.rt.BindPetSession(testDivision, r.a, 99)
	at := r.rt.LiveSpawnFor(testDivision, r.a)
	near, far := at, at
	near.X += 5
	far.X += 20
	arenaStandAt(r.rt, mate, near)
	arenaStandAt(r.rt, r.b, far)
	// Level 20 and the aggression make the teammate an open-world enemy.
	for _, c := range []*enterworld.Character{r.a, r.b, mate} {
		c.Level = testInt64(playerCombatMinimumLevel)
	}
	mate.Aggressions = map[uint32]uint32{enterworld.ObjectIDForCharacter(r.a): playerAggressionTicks}
	if !r.rt.worldPlayerEnemy(testDivision, r.a, mate) || r.rt.worldPlayerEnemy(testDivision, r.a, r.b) {
		t.Fatal("fixture: the open-world relation must call the teammate, not the opponent, an enemy")
	}
	r.rt.RewardActorPresent = func(string, string) bool { return true }
	arenaFlagTick(r.rt, r.clock, battlearena.StartCountdownMs+1)
	state := r.rt.petSessionFor(testDivision, r.a.Name, r.a.ActiveCOS.GID)
	state.mover.FollowFrom(r.a.ActiveCOS.GID, at)
	r.rt.acquireMercenaryTarget(petCombatStep{
		key:   petOwnerKey{division: testDivision, name: r.a.Name, gid: r.a.ActiveCOS.GID},
		state: state, snapshot: r.a, pet: r.a.ActiveCOS, ref: ref, nowMs: r.clock.NowMs(),
	})
	got := uint32(0)
	if state.combat != nil {
		got = state.combat.target
	}
	if want := enterworld.ObjectIDForCharacter(r.b); got != want {
		t.Fatalf("the soldier chose %d, want the opponent %d (teammate %d)", got, want, enterworld.ObjectIDForCharacter(mate))
	}
}
