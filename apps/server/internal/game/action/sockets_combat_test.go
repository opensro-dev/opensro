/*
===========================================================================

sockets_combat_test.go - the socket stones a block and a cast read (#3911)

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

// stoneBlockPassive blocks every hit of every kind.
var stoneBlockPassive = enterworld.SkillRow{ID: 900, Group: 900, PassiveParameters: enterworld.SkillPassiveParameters{
	Pinned: true, Br: enterworld.SkillPassiveBlockRate{Mask: 15, Value: 100}}}

/*
================
stoneReturnHit

One monster strike on a wearer whose block roll is certain or
impossible. Returns the monster's lost HP, the wearer's, and whether the
returned hit was published.
================
*/
func stoneReturnHit(t *testing.T, blocks, worn bool) (uint32, int64, bool) {
	t.Helper()
	rt, clock, c, mob := newCombatTestRuntime(t, 100000)
	wearStone(t, rt, c, stoneReturn)
	if !worn {
		c.MissionInventory[0].Slot = stoneBagSlot
	}
	skills := rt.deps.SkillData().(staticSkillSource)
	strike := skills[2]
	strike.Attack.Min, strike.Attack.Max, strike.Attack.Percent = 100, 100, 100
	skills[2] = strike
	if blocks {
		skills[stoneBlockPassive.ID] = stoneBlockPassive
		c.Skills = append(c.Skills, stoneBlockPassive.ID)
	}
	rt.CombatRoll = func() (uint32, error) { return 0, nil }
	mob.Ref.DefaultSkillIDs[0] = 2
	stats, err := rt.PlayerBaseStats(testDivision, c)
	if err != nil {
		t.Fatal(err)
	}
	full := int64(stats.MaxHP)
	c.CurrentHP = testInt64(full)
	before, _ := rt.Monsters.Get(testDivision, mob.Gid)
	result := rt.MonsterBasicAttack(testDivision, mob, enterworld.ObjectIDForCharacter(c), 2, clock.NowMs())
	if !result.Accepted {
		t.Fatal("monster attack refused")
	}
	after, _ := rt.Monsters.Get(testDivision, mob.Gid)
	pulsed := false
	for _, frame := range result.Frames {
		pulsed = pulsed || frame.Opcode == wire.OpSkillPulse
	}
	return before.CurrentHP - after.CurrentHP, full - *c.CurrentHP, pulsed
}

/*
================
TestStoneReturnsBlockedDamage

Only a blocked hit is returned, and only while the stone is worn; the block
still costs the wearer nothing.
================
*/
func TestStoneReturnsBlockedDamage(t *testing.T) {
	for _, tc := range []struct {
		name         string
		blocks, worn bool
	}{{"blocked", true, true}, {"not blocked", false, true}, {"no stone", true, false}} {
		returned, taken, pulsed := stoneReturnHit(t, tc.blocks, tc.worn)
		want := tc.blocks && tc.worn
		if (returned != 0) != want || pulsed != want {
			t.Errorf("%s: %d returned, published %v", tc.name, returned, pulsed)
		}
		if (taken == 0) != tc.blocks {
			t.Errorf("%s: the wearer lost %d HP", tc.name, taken)
		}
	}
}

/*
================
TestStoneReturnsAPlayersBlockedHit

The same through a player's basic attack: the attacker pays, the wearer does
not, and nothing is returned without the stone.
================
*/
func TestStoneReturnsAPlayersBlockedHit(t *testing.T) {
	for _, worn := range []bool{true, false} {
		rt, _, attacker, wearer := newPvpPair(t)
		wearStone(t, rt, wearer, stoneReturn)
		if !worn {
			wearer.MissionInventory[0].Slot = stoneBagSlot
		}
		rt.deps.SkillData().(staticSkillSource)[stoneBlockPassive.ID] = stoneBlockPassive
		wearer.Skills = append(wearer.Skills, stoneBlockPassive.ID)
		rt.CombatRoll = func() (uint32, error) { return 0, nil }
		attackerHP, wearerHP := *attacker.CurrentHP, *wearer.CurrentHP
		rt.HandleTargetInteract(testDivision, attacker, wire.BasicAttackEngage{TargetGid: enterworld.ObjectIDForCharacter(wearer)}.Encode())
		if *wearer.CurrentHP != wearerHP {
			t.Fatalf("stone %v: the blocked hit cost the wearer %d HP", worn, wearerHP-*wearer.CurrentHP)
		}
		if returned := attackerHP - *attacker.CurrentHP; (returned > 0) != worn {
			t.Fatalf("stone %v: the attacker lost %d HP", worn, returned)
		}
	}
}

/*
================
weakened

Whether every status the weakness stone authors holds.
================
*/
func weakened(block *abnormal.Block) bool {
	return block != nil && block.Slots[abnormal.Decay].Active && block.Slots[abnormal.Weaken].Active && block.Slots[abnormal.Freeze].Active
}

/*
================
TestStoneWeakensWhoeverHurtsTheWearer

A monster and a player each strike the wearer once with every roll won. Only
a hit that did damage answers, and only while the stone is worn. The pet
shield, which takes a monster's hits alone, absorbs one whole.
================
*/
func TestStoneWeakensWhoeverHurtsTheWearer(t *testing.T) {
	for _, tc := range []struct {
		name         string
		blocks, worn bool
		shield       uint32
	}{{"hurt", false, true, 0}, {"blocked", true, true, 0}, {"no stone", false, false, 0},
		{"absorbed", false, true, 1000000}, {"partly absorbed", false, true, 1}} {
		want := tc.worn && !tc.blocks
		rt, _, attacker, wearer := newPvpPair(t)
		dress := func(rt *Runtime, c *enterworld.Character) {
			wearStone(t, rt, c, stoneWeakness)
			if !tc.worn {
				c.MissionInventory[0].Slot = stoneBagSlot
			}
			if tc.blocks {
				rt.deps.SkillData().(staticSkillSource)[stoneBlockPassive.ID] = stoneBlockPassive
				c.Skills = append(c.Skills, stoneBlockPassive.ID)
			}
			rt.CombatRoll = func() (uint32, error) { return 0, nil }
		}
		dress(rt, wearer)
		attackerHP := *attacker.CurrentHP
		rt.HandleTargetInteract(testDivision, attacker, wire.BasicAttackEngage{TargetGid: enterworld.ObjectIDForCharacter(wearer)}.Encode())
		if got := weakened(rt.playerAbnormal(testDivision, attacker.Name)); got != want {
			t.Errorf("%s: player attacker weakened %v", tc.name, got)
		}
		if *attacker.CurrentHP != attackerHP {
			t.Errorf("%s: the attacker lost HP", tc.name)
		}

		rt, clock, wearer, mob := newCombatTestRuntime(t, 100000)
		dress(rt, wearer)
		if tc.shield != 0 {
			rt.AttackPetExpansion = true
			key := petShieldKey{testDivision, enterworld.ObjectIDForCharacter(wearer)}
			rt.petShields.rows = map[petShieldKey]petShield{key: {key: key, amount: tc.shield, until: clock.NowMs() + 5000}}
		}
		wearerHP := *wearer.CurrentHP
		mob.Ref.DefaultSkillIDs[0] = 2
		if !rt.MonsterBasicAttack(testDivision, mob, enterworld.ObjectIDForCharacter(wearer), 2, clock.NowMs()).Accepted {
			t.Fatal("monster attack refused")
		}
		if hurt := *wearer.CurrentHP < wearerHP; hurt == (tc.blocks || tc.shield > 1) {
			t.Errorf("%s: the wearer was hurt: %v", tc.name, hurt)
		}
		want = want && tc.shield <= 1
		live, _ := rt.Monsters.Get(testDivision, mob.Gid)
		if got := weakened(live.Abnormal); got != want {
			t.Errorf("%s: monster weakened %v", tc.name, got)
		}
	}
}

/*
================
TestStoneAnswersItsOwnHitInAnArea

An area skill hits two players, one of whom wears the stone. The other's
wounds are not the wearer's: only the wearer's own answer the caster.
================
*/
func TestStoneAnswersItsOwnHitInAnArea(t *testing.T) {
	for _, blocks := range []bool{false, true} {
		rt, _, attacker, other := newPvpPair(t)
		rt.RewardActorPresent = func(string, string) bool { return true }
		wearer := nearbyCharacter(rt, other, 5, "wearer", 0)
		wearer.MissionInventory = append([]enterworld.InventoryRow(nil), other.MissionInventory...)
		wearer.CurrentHP = testInt64(*other.CurrentHP)
		wearStone(t, rt, wearer, stoneWeakness)
		rt.Worlds.Update(simulation.WorldKey(testDivision, wearer.Name), func() simulation.WorldState { return simulation.SeedWorldState(wearer) },
			func(w *simulation.WorldState) {
				w.Spawn, w.SpawnSet = simulation.Spawn{RegionID: pvpRegion, X: 966, Y: 20, Z: 458}, true
			})
		attacker.Aggressions[enterworld.ObjectIDForCharacter(wearer)] = playerAggressionTicks
		skills := rt.deps.SkillData().(staticSkillSource)
		if blocks {
			skills[stoneBlockPassive.ID] = stoneBlockPassive
			wearer.Skills = append(wearer.Skills, stoneBlockPassive.ID)
		}
		area := shippedOffense(t, "SKILL_CH_LIGHTNING_CHUNDUNG_A_01")
		skills[area.ID] = area
		attacker.Skills, attacker.CurrentMP = append(attacker.Skills, area.ID), testInt64(10000)
		rt.CombatRoll = func() (uint32, error) { return 0, nil }
		otherHP, wearerHP := *other.CurrentHP, *wearer.CurrentHP
		out := rt.HandleTargetInteract(testDivision, attacker, wire.SkillAction{ActionId: area.ID, HasTarget: true,
			TargetGid: enterworld.ObjectIDForCharacter(other)}.Encode())
		if *other.CurrentHP == otherHP || (*wearer.CurrentHP == wearerHP) != blocks {
			t.Fatalf("blocks %v: HP %d and %d (%s)", blocks, *other.CurrentHP, *wearer.CurrentHP, out.DiagnosticRefusal)
		}
		if got := weakened(rt.playerAbnormal(testDivision, attacker.Name)); got == blocks {
			t.Errorf("blocks %v: the caster weakened %v", blocks, got)
		}
	}
}

/*
================
TestScreamMaskComesBeforeTheWeaknessStone
================
*/
func TestScreamMaskComesBeforeTheWeaknessStone(t *testing.T) {
	rt, clock, c, _ := newCombatTestRuntime(t, 100000)
	wearStone(t, rt, c, stoneWeakness)
	row, reach, ok := rt.struckStatusRow(testDivision, c.Name, stoneWeakness, clock.NowMs())
	if !ok || row.ID != stoneWeakness || reach != 50 {
		t.Fatalf("stone alone: %d, range %d", row.ID, reach)
	}
	mask := shippedOffense(t, "SKILL_EU_WARLOCK_SOULA_STUNLINK_A_07")
	rt.deps.SkillData().(staticSkillSource)[mask.ID] = mask
	screamMaskInstallLink(t, rt, mask, nearbyCharacter(rt, c, 20, "warlock", 30), c, clock.NowMs())
	if row, _, _ = rt.struckStatusRow(testDivision, c.Name, stoneWeakness, clock.NowMs()); row.ID != mask.ID {
		t.Fatalf("with a Scream Mask: skill %d", row.ID)
	}
}

/*
================
TestStoneKnocksEnemiesBack

The stone's cast on an enemy player beside the wearer pushes that player back
five metres, costs no HP and starts its cooldown. Without the stone, or at a
player outside the area, nobody moves.
================
*/
func TestStoneKnocksEnemiesBack(t *testing.T) {
	const near, far = 3, 200
	for _, tc := range []struct {
		name     string
		worn     bool
		distance float64
	}{{"near", true, near}, {"no stone", false, near}, {"far", true, far}} {
		rt, clock, wearer, enemy := newPvpPair(t)
		wearStone(t, rt, wearer, stoneKnockback)
		if !tc.worn {
			wearer.MissionInventory[0].Slot = stoneBagSlot
		}
		key := simulation.WorldKey(testDivision, enemy.Name)
		rt.Worlds.Update(key, func() simulation.WorldState { return simulation.SeedWorldState(enemy) }, func(w *simulation.WorldState) {
			w.Spawn.X = 960 + tc.distance
		})
		rt.CombatRoll = func() (uint32, error) { return 0, nil }
		before, hp := rt.liveSpawn(key, enemy, clock.NowMs()), *enemy.CurrentHP
		out := rt.HandleTargetInteract(testDivision, wearer, wire.SkillAction{ActionId: stoneKnockback, HasTarget: true,
			TargetGid: enterworld.ObjectIDForCharacter(enemy)}.Encode())
		moved := rt.liveSpawn(key, enemy, clock.NowMs()+1000).X - before.X
		if want := tc.worn && tc.distance == near; (moved > 40) != want {
			t.Errorf("%s: moved %.1f (%s %v)", tc.name, moved, out.DiagnosticRefusal, out.Frames)
		}
		if *enemy.CurrentHP != hp {
			t.Errorf("%s: the enemy lost HP", tc.name)
		}
	}
}

/*
================
TestStoneKnocksBackOnlyEnemiesAroundTheWearer

Beside the selected enemy, a second one within three metres is pushed too. One
further away and a neutral player are not.
================
*/
func TestStoneKnocksBackOnlyEnemiesAroundTheWearer(t *testing.T) {
	const pushed, still = 40, 1
	rt, clock, wearer, enemy := newPvpPair(t)
	wearStone(t, rt, wearer, stoneKnockback)
	rt.RewardActorPresent = func(string, string) bool { return true }
	rt.CombatRoll = func() (uint32, error) { return 0, nil }
	place := func(id int64, name string, x float64, hostile bool) *enterworld.Character {
		c := nearbyCharacter(rt, enemy, id, name, 0)
		rt.Worlds.Update(simulation.WorldKey(testDivision, name), func() simulation.WorldState { return simulation.SeedWorldState(c) },
			func(w *simulation.WorldState) {
				w.Spawn, w.SpawnSet = simulation.Spawn{RegionID: pvpRegion, X: x, Y: 20, Z: 458}, true
			})
		if hostile {
			wearer.Aggressions[enterworld.ObjectIDForCharacter(c)] = playerAggressionTicks
		}
		return c
	}
	second := place(5, "second", 970, true)
	distant := place(6, "distant", 1100, true)
	neutral := place(7, "neutral", 972, false)
	x := func(c *enterworld.Character) float64 {
		return rt.liveSpawn(simulation.WorldKey(testDivision, c.Name), c, clock.NowMs()+1000).X
	}
	all := []*enterworld.Character{enemy, second, distant, neutral}
	before := make([]float64, len(all))
	for i, c := range all {
		before[i] = x(c)
	}
	rt.HandleTargetInteract(testDivision, wearer, wire.SkillAction{ActionId: stoneKnockback, HasTarget: true,
		TargetGid: enterworld.ObjectIDForCharacter(enemy)}.Encode())
	for i, c := range all {
		moved, want := x(c)-before[i], i < 2
		if want && moved < pushed || !want && moved > still {
			t.Errorf("%s moved %.1f", c.Name, moved)
		}
	}
	row, _ := rt.deps.SkillData().SkillByID(stoneKnockback)
	if !skillCoolingDown(wearer, row, clock.NowMs()) {
		t.Error("the stone is not cooling down")
	}
}

/*
================
TestStoneKnockbackRefusesAMonster

The refused use costs nothing: the enemy player beside the monster stays where
it is, and the stone stays ready.
================
*/
func TestStoneKnockbackRefusesAMonster(t *testing.T) {
	rt, clock, wearer, mob := newCombatTestRuntime(t, 100000)
	wearStone(t, rt, wearer, stoneKnockback)
	rt.RewardActorPresent = func(string, string) bool { return true }
	rt.CombatRoll = func() (uint32, error) { return 0, nil }
	enemy := nearbyCharacter(rt, wearer, 5, "enemy", 2)
	wearer.Aggressions = map[uint32]uint32{enterworld.ObjectIDForCharacter(enemy): playerAggressionTicks}
	key := simulation.WorldKey(testDivision, enemy.Name)
	before := rt.liveSpawn(key, enemy, clock.NowMs())
	out := rt.HandleTargetInteract(testDivision, wearer, wire.SkillAction{ActionId: stoneKnockback, HasTarget: true, TargetGid: mob.Gid}.Encode())
	if after := rt.liveSpawn(key, enemy, clock.NowMs()+1000); after != before {
		t.Errorf("the player beside the monster moved from %v to %v", before, after)
	}
	row, _ := rt.deps.SkillData().SkillByID(stoneKnockback)
	if skillCoolingDown(wearer, row, clock.NowMs()) {
		t.Errorf("the stone was used on a monster (%s %v)", out.DiagnosticRefusal, out.Frames)
	}
	live, _ := rt.Monsters.Get(testDivision, mob.Gid)
	if live.CurrentHP != mob.CurrentHP || rt.contextSkillAdmission(testDivision, wearer, row, clock.NowMs(), &admitTarget{}, nil, admitTargets, admitContext{}) != 0x3006 {
		t.Error("a monster passed the target check")
	}
}

/*
================
TestBlockedHitKeepsItsLanesForTheStone

The amount is the share of what the block stopped, lane by lane. Without the
stone a blocked record stays bare, and its lanes are never read as damage.
================
*/
func TestBlockedHitKeepsItsLanesForTheStone(t *testing.T) {
	rule := enterworld.SkillDamageReturn{Present: true, Chance: 100, Physical: 65, Magical: 35, Range: 100}
	hit := combat.Result{Damage: 300, PhysicalDamage: 101, MagicalDamage: 201, ResultFlags: 2}
	blocked := combat.BlockedHit(hit, combat.Stats{BlockReturn: rule})
	if blocked.Damage != 0 || blocked.PhysicalDamage != 0 || blocked.MagicalDamage != 0 || !blocked.Blocked || blocked.ResultFlags != 2 {
		t.Fatalf("blocked record %+v", blocked)
	}
	if got := combat.ReturnedBlock(rule, blocked); got != 65+70 {
		t.Fatalf("returned %d, want 135", got)
	}
	if got := combat.ReturnedBlock(rule, hit); got != 0 {
		t.Fatalf("an unblocked hit returned %d", got)
	}
	if bare := combat.BlockedHit(hit, combat.Stats{}); bare != (combat.Result{ResultFlags: 2, Blocked: true}) {
		t.Fatalf("without the stone %+v", bare)
	}
}

/*
================
TestStoneMakesTheNextSpellFree

A cast that paid MP and won the roll makes the next one free, once, even with
no MP left. The free cast pays nothing and rolls nothing.
================
*/
func TestStoneMakesTheNextSpellFree(t *testing.T) {
	rt, _, c := stoneFixture(t, stoneFreeSpell)
	rolls := 0
	rt.CombatRoll = func() (uint32, error) { rolls++; return 0, nil }
	c.CurrentMP = testInt64(150)
	skill := enterworld.SkillRow{ID: 901, Group: 901, Consumption: enterworld.SkillConsumption{Pinned: true, MP: 100}}
	pay := func() {
		rt.commitOffensivePhaseCost(testDivision, c, skill, skillCharge{mp: 100}, 0, true)
	}
	pay()
	if *c.CurrentMP != 50 || rolls != 1 {
		t.Fatalf("first cast: %d MP, %d rolls", *c.CurrentMP, rolls)
	}
	if cost, code := rt.offensiveResourceCost(testDivision, c, skill); cost != 0 || code != 0 {
		t.Fatalf("the free cast is refused: %d %#x", cost, code)
	}
	pay()
	if *c.CurrentMP != 50 || rolls != 1 {
		t.Fatalf("free cast: %d MP, %d rolls", *c.CurrentMP, rolls)
	}
	if _, code := rt.offensiveResourceCost(testDivision, c, skill); code != 0x3004 {
		t.Fatalf("the cast after the free one: %#x", code)
	}
}

/*
================
TestFreeSpellPaysAnInstantEffectOnce

A weapon imbue commits the price its admission already waived. It still uses
the free spell up: the next skill pays, and the free one rolled nothing.
================
*/
func TestFreeSpellPaysAnInstantEffectOnce(t *testing.T) {
	rt, _, c := stoneFixture(t, stoneFreeSpell)
	imbue := installFireImbue(t, rt, c)
	rolls := 0
	rt.CombatRoll = func() (uint32, error) { rolls++; return 0, nil }
	c.CurrentMP = testInt64(0)
	rt.freeSpells.Store(simulation.WorldKey(testDivision, c.Name), struct{}{})
	rt.HandleTargetInteract(testDivision, c, wire.SkillAction{ActionId: imbue.ID}.Encode())
	if installed := len(rt.effects.Snapshot(testDivision, c.Name)); installed != 1 {
		t.Fatalf("the free imbue is not installed: %d effects", installed)
	}
	if rolls != 0 || rt.freeSpellReady(testDivision, c) {
		t.Fatalf("the imbue left the free spell ready, %d rolls", rolls)
	}
	ordinary := enterworld.SkillRow{ID: 901, Group: 901, Consumption: enterworld.SkillConsumption{Pinned: true, MP: 100}}
	if _, code := rt.offensiveResourceCost(testDivision, c, ordinary); code != 0x3004 {
		t.Fatalf("the skill after the free imbue: %#x", code)
	}
}

/*
================
TestFreeSpellNeedsTheStoneAndTheRoll
================
*/
func TestFreeSpellNeedsTheStoneAndTheRoll(t *testing.T) {
	const lost = 99
	ready := func(c *enterworld.Character, rt *Runtime) bool { return rt.freeSpellReady(testDivision, c) }
	rt, _, c := stoneFixture(t, stoneFreeSpell)
	c.CurrentMP = testInt64(1000)
	spell := enterworld.SkillRow{Consumption: enterworld.SkillConsumption{MP: 10}}
	rt.CombatRoll = func() (uint32, error) { return lost, nil }
	rt.spendFreeSpell(testDivision, c, spell, skillCharge{mp: 10})
	if ready(c, rt) {
		t.Fatal("a lost roll made a spell free")
	}
	rt.CombatRoll = func() (uint32, error) { return 0, nil }
	rt.spendFreeSpell(testDivision, c, enterworld.SkillRow{Consumption: enterworld.SkillConsumption{HP: 10}}, skillCharge{hp: 10})
	if ready(c, rt) {
		t.Fatal("a cast without an MP cost made a spell free")
	}
	rt.freeSpells.Store(simulation.WorldKey(testDivision, c.Name), struct{}{})
	sockets := c.MissionInventory[0].Sockets
	c.MissionInventory[0].Sockets = domain.ItemSockets{}
	if ready(c, rt) || rt.spendFreeSpell(testDivision, c, spell, skillCharge{mp: 10}).mp != 10 {
		t.Fatal("the free spell works without its stone")
	}
	c.MissionInventory[0].Sockets = sockets
	if !ready(c, rt) {
		t.Fatal("not ready with the stone back")
	}
	rt.ForgetCharacter(testDivision, c.Name)
	if ready(c, rt) {
		t.Fatal("the free spell outlived the session")
	}
}
