/*
===========================================================================

monsterstrike_test.go - monster strikes and their publication

===========================================================================
*/

package action

import (
	"bytes"
	"encoding/binary"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
privateFramesOf

Every recipient's private frames in order, for tests with one victim.
================
*/
func privateFramesOf(result simulation.MonsterAttackResult) []simulation.Frame {
	var out []simulation.Frame
	for _, recipient := range result.Private {
		out = append(out, recipient.Frames...)
	}
	return out
}

/*
================
areaPeer

A copy of the fixture character standing x units along the axis, with
its own world record, id and name.
================
*/
func areaPeer(c *enterworld.Character, id int64, name string, x float64) *enterworld.Character {
	peer := *c
	peer.ID, peer.Name, peer.ActiveCOS = id, name, nil
	hp, region, y, z, angle := *c.CurrentHP, *c.World.Spawn.RegionID, *c.World.Spawn.Y, *c.World.Spawn.Z, *c.World.Spawn.Angle
	peer.CurrentHP = &hp
	peer.World = &enterworld.CharacterWorld{Spawn: &enterworld.WorldSpawn{RegionID: &region, X: &x, Y: &y, Z: &z, Angle: &angle}, SpawnSet: true}
	return &peer
}

/*
================
standInWorld

Give stored characters a live position, as each online player's session
snapshot does every tick. The area scans find players by it.
================
*/
func standInWorld(rt *Runtime, characters ...*enterworld.Character) {
	for _, c := range characters {
		rt.Worlds.Snapshot(simulation.WorldKey(testDivision, c.Name), func() simulation.WorldState { return simulation.SeedWorldState(c) })
	}
}

/*
================
TestMonsterAreaStrikesEveryVictimAtItsShare

A monster skill with an action area (efr kind 1, shape 1 around the
monster) strikes its target and every player inside the radius under one
area result; the second victim takes the reduced share, and a player
outside the area is untouched.
================
*/
func TestMonsterAreaStrikesEveryVictimAtItsShare(t *testing.T) {
	rt, clock, c, m := newCombatTestRuntime(t, 100)
	skills := rt.deps.SkillData().(staticSkillSource)
	skill := skills[2]
	skill.Attack.Min, skill.Attack.Max, skill.Attack.Percent, skill.Attack.ImpactCount = 30, 30, 100, 1
	skill.ActionArea = enterworld.SkillOffensiveArea{Shape: 1, Radius: 20, MaxTargets: 3, ReductionPercent: 50, Select: 24}
	skills[2] = skill
	m.Ref.DefaultSkillIDs[0] = 2
	near := areaPeer(c, c.ID+1, "AreaNear", *c.World.Spawn.X+12)
	far := areaPeer(c, c.ID+2, "AreaFar", *c.World.Spawn.X+200)
	characters := fixtureCharacters(rt.deps.(*enterworld.Deps).Characters)
	characters[testDivision] = append(characters[testDivision], near, far)
	standInWorld(rt, near, far)
	before := enterworld.CurrentHP(c)
	result := rt.MonsterBasicAttack(testDivision, m, enterworld.ObjectIDForCharacter(c), 2, clock.NowMs())
	if !result.Accepted || len(result.Frames) == 0 || result.Frames[0].Opcode != wire.OpSkillCastResult {
		t.Fatalf("area attack refused: %+v", result)
	}
	primaryLoss, nearLoss := before-enterworld.CurrentHP(c), before-enterworld.CurrentHP(near)
	if primaryLoss == 0 || nearLoss == 0 || nearLoss >= primaryLoss {
		t.Fatalf("losses primary=%d near=%d, want the near victim at a reduced share", primaryLoss, nearLoss)
	}
	if enterworld.CurrentHP(far) != before {
		t.Fatal("a player outside the area was struck")
	}
	// The area result names both victims (target-major records, client 8E0190).
	payload := result.Frames[0].Payload
	for _, gid := range []uint32{enterworld.ObjectIDForCharacter(c), enterworld.ObjectIDForCharacter(near)} {
		if !bytes.Contains(payload, binary.LittleEndian.AppendUint32(nil, gid)) {
			t.Fatalf("victim %d missing from the area result % X", gid, payload)
		}
	}
	if bytes.Contains(payload, binary.LittleEndian.AppendUint32(nil, enterworld.ObjectIDForCharacter(far))) {
		t.Fatal("the far player is named in the result")
	}
}

/*
================
TestMonsterAttackWithoutAreaStrikesOnlyItsTarget

A skill without an action area keeps the single-target result, however
close another player stands.
================
*/
func TestMonsterAttackWithoutAreaStrikesOnlyItsTarget(t *testing.T) {
	rt, clock, c, m := newCombatTestRuntime(t, 100)
	skills := rt.deps.SkillData().(staticSkillSource)
	skill := skills[2]
	skill.Attack.Min, skill.Attack.Max, skill.Attack.Percent, skill.Attack.ImpactCount = 30, 30, 100, 1
	skills[2] = skill
	m.Ref.DefaultSkillIDs[0] = 2
	near := areaPeer(c, c.ID+1, "AreaNear", *c.World.Spawn.X+1)
	characters := fixtureCharacters(rt.deps.(*enterworld.Deps).Characters)
	characters[testDivision] = append(characters[testDivision], near)
	before := enterworld.CurrentHP(near)
	if result := rt.MonsterBasicAttack(testDivision, m, enterworld.ObjectIDForCharacter(c), 2, clock.NowMs()); !result.Accepted {
		t.Fatalf("attack refused: %+v", result)
	}
	if enterworld.CurrentHP(near) != before {
		t.Fatal("a single-target attack struck a bystander")
	}
}

/*
================
TestMonsterAreaStrikesACompanionInside

A summoned pet beside a player in the area is a victim too, judged on its
own record: its HP falls and the result names it.
================
*/
func TestMonsterAreaStrikesACompanionInside(t *testing.T) {
	rt, clock, c, m := newCombatTestRuntime(t, 100)
	skills := rt.deps.SkillData().(staticSkillSource)
	skill := skills[2]
	skill.Attack.Min, skill.Attack.Max, skill.Attack.Percent, skill.Attack.ImpactCount = 30, 30, 100, 1
	skill.ActionArea = enterworld.SkillOffensiveArea{Shape: 1, Radius: 40, MaxTargets: 5, Select: 24}
	skills[2] = skill
	m.Ref.DefaultSkillIDs[0] = 2
	near := areaPeer(c, c.ID+1, "AreaOwner", *c.World.Spawn.X+10)
	characters := fixtureCharacters(rt.deps.(*enterworld.Deps).Characters)
	characters[testDivision] = append(characters[testDivision], near)
	deps := rt.deps.(*enterworld.Deps)
	items := deps.Items.(staticItemSource)
	ref := equipCombatTestPet(t, rt, near, 3)
	// Keep the fixture's sword beside the pet reference.
	deps.Items = cosTestItemSource{staticItemSource: items, characters: map[string]*enterworld.CharacterRef{ref.Codename: ref}}
	standInWorld(rt, near)
	rt.BindPetSession(testDivision, near, 101)
	rt.advancePets(clock.NowMs())
	before := near.ActiveCOS.CurrentHP
	result := rt.MonsterBasicAttack(testDivision, m, enterworld.ObjectIDForCharacter(c), 2, clock.NowMs())
	if !result.Accepted {
		t.Fatalf("area attack refused: %+v", result)
	}
	if near.ActiveCOS.CurrentHP >= before {
		t.Fatalf("pet hp %d, want below %d", near.ActiveCOS.CurrentHP, before)
	}
	if !bytes.Contains(result.Frames[0].Payload, binary.LittleEndian.AppendUint32(nil, near.ActiveCOS.GID)) {
		t.Fatal("the pet is missing from the area result")
	}
}

/*
================
TestGradedMonsterStrikeTakesTheNativeDamageScale

The reference server's monster damage scale: a giant's (grade 4)
landed strike deals 1.5 times the damage the same strike from a normal
monster deals, truncated after the multiply.
================
*/
func TestGradedMonsterStrikeTakesTheNativeDamageScale(t *testing.T) {
	loss := func(rarity uint8) int64 {
		rt, clock, c, m := newCombatTestRuntime(t, 100)
		rt.CombatRoll = func() (uint32, error) { return 0, nil }
		skills := rt.deps.SkillData().(staticSkillSource)
		skill := skills[2]
		skill.Attack.Min, skill.Attack.Max, skill.Attack.Percent, skill.Attack.ImpactCount = 20, 20, 100, 1
		skills[2] = skill
		m.Ref.DefaultSkillIDs[0] = 2
		m.Nest.HasRarityOverride, m.Nest.RarityOverride = true, rarity
		before := enterworld.CurrentHP(c)
		result := rt.MonsterBasicAttack(testDivision, m, enterworld.ObjectIDForCharacter(c), 2, clock.NowMs())
		if !result.Accepted {
			t.Fatalf("rarity %#x: strike refused: %+v", rarity, result)
		}
		return int64(before - enterworld.CurrentHP(c))
	}
	normal, giant := loss(0x00), loss(0x04)
	if normal == 0 {
		t.Fatal("the normal monster dealt no damage")
	}
	if want := normal * 3 / 2; giant != want {
		t.Fatalf("giant loss %d, want %d (1.5 x the normal %d)", giant, want, normal)
	}
}

/*
================
TestMonsterStrikeDuringTeleportPublishesPrivateHPAndAdmitsPotion

While a player channels a return scroll (mode 1) or Bandit Den scroll
(mode 2), a non-fatal monster hit sends its combat-sourced 0x33A6 HP
refresh to the victim alone (never on the public cast burst), so the
client's wire HP drops with the hit and auto-potion's 0x75BD heals
without ending the pending return.
================
*/
func TestMonsterStrikeDuringTeleportPublishesPrivateHPAndAdmitsPotion(t *testing.T) {
	for _, tc := range []struct {
		name string
		mode uint8
	}{
		{"return scroll mode 1", teleportModeBlocking},
		{"Bandit Den scroll mode 2", teleportModeFree},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, clock, c, m := newCombatTestRuntime(t, 100)
			rt.CombatRoll = func() (uint32, error) { return 0, nil }
			skills := rt.deps.SkillData().(staticSkillSource)
			skill := skills[2]
			skill.Attack.Min, skill.Attack.Max, skill.Attack.Percent, skill.Attack.ImpactCount = 20, 20, 100, 1
			skills[2] = skill
			m.Ref.DefaultSkillIDs[0] = 2

			deps := rt.deps.(*enterworld.Deps)
			items := deps.Items.(staticItemSource)
			for code, ref := range testItems() {
				items[code] = ref
			}
			c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
				Slot: 21, RefObjID: 3630, Codename: "ITEM_ETC_HP_POTION_01",
				TypeFlags: wire.PackTypeFlags(3, 3, 1, 1), VarianceBits: "0", StackCount: 3,
			})
			c.NativeTeleportMode = tc.mode
			gid := enterworld.ObjectIDForCharacter(c)
			before := enterworld.CurrentHP(c)

			hit := rt.MonsterBasicAttack(testDivision, m, gid, 2, clock.NowMs())
			if !hit.Accepted || !hit.TargetAlive {
				t.Fatalf("strike refused or fatal: %+v", hit)
			}
			afterHit := enterworld.CurrentHP(c)
			if afterHit >= before || afterHit <= 0 {
				t.Fatalf("HP after hit = %d (before %d), want non-fatal loss", afterHit, before)
			}
			for _, f := range hit.Frames {
				if f.Opcode == simulation.OpVitalsUpdate && len(f.Payload) > 6 && f.Payload[6]&1 != 0 {
					t.Fatalf("public monster strike leaked player HP: %+v", f)
				}
			}
			wantHP := simulation.HPRefreshPayload(gid, simulation.VitalsSourceCombatDamage, uint32(afterHit))
			if len(hit.Private) != 1 || hit.Private[0].CharacterID != c.ID || len(hit.Private[0].Frames) != 1 ||
				hit.Private[0].Frames[0].Opcode != simulation.OpVitalsUpdate ||
				!bytes.Equal(hit.Private[0].Frames[0].Payload, wantHP) {
				t.Fatalf("victim private frames = %+v, want one combat HP refresh %X", hit.Private, wantHP)
			}

			healed := rt.HandleItemUse(testDivision, c, []byte{21, 0xEC, 0x08})
			if itemUseRefused(healed) {
				t.Fatalf("potion refused during %s: %+v", tc.name, healed)
			}
			if enterworld.CurrentHP(c) <= afterHit {
				t.Fatalf("HP did not heal during %s: %d -> %d", tc.name, afterHit, enterworld.CurrentHP(c))
			}
			if c.NativeTeleportMode != tc.mode {
				t.Fatalf("potion cleared teleport mode %d -> %d", tc.mode, c.NativeTeleportMode)
			}
		})
	}
}

/*
================
TestMonsterKnockdownDownsThePlayer

A monster skill that authors ko knocks its player target down when the
roll passes: the player's model carries the knockdown bit, and the server's
impact stage rolls ko the same way for every caster (#5530).
================
*/
func TestMonsterKnockdownDownsThePlayer(t *testing.T) {
	rt, clock, c, m := newCombatTestRuntime(t, 100)
	rt.CombatRoll = func() (uint32, error) { return 0, nil }
	skills := rt.deps.SkillData().(staticSkillSource)
	skill := skills[2]
	skill.Attack.Min, skill.Attack.Max, skill.Attack.Percent, skill.Attack.ImpactCount = 1, 1, 100, 1
	skill.Knockdown = enterworld.SkillKnockdown{Present: true, Rank: 40, Chance: 10}
	skills[2] = skill
	m.Ref.DefaultSkillIDs[0] = 2
	now := clock.NowMs()
	if result := rt.MonsterBasicAttack(testDivision, m, enterworld.ObjectIDForCharacter(c), 2, now); !result.Accepted {
		t.Fatalf("attack refused: %+v", result)
	}
	if !rt.PlayerKnockedDown(testDivision, c.Name, now) {
		t.Fatal("the monster's ko did not knock the player down")
	}
}
