/*
===========================================================================

shock_bomb_test.go - the fortress war's shock bomb

Uses the capture fixture's Jangan fortress at war: the user (guild 77)
holds three bombs; an enemy player (guild 90) stands beside it, with a
guard tower, a flag and an ordinary monster nearby. Each refusal of the
reference server's shock bomb handler answers its code and spends
nothing; a use on an enemy begins SKILL_FORT_SHOCK_BOMB and spends one.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/union"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	testShockBombRef    = 19233 // ITEM_FORT_SHOCK_BOMB
	testShockBombSlot   = 23
	testShockBombStack  = 3
	testShockCooltimeMs = 300000 // its COOLTIME, Param3/Desc3
	testUserGuild       = 77
	testEnemyGuild      = 90
	testFlagRef         = 19600
	testMobRef          = 19601
	// siegeObjectTidWord packs TypeID 1/2/4 (monster.tidWordFromColumns).
	siegeObjectTidWord = 1<<2 | 2<<5 | 4<<7
	plainMobTidWord    = 0x00c6
)

/*
================
shockBombFixture

The capture fixture with a flag and a plain monster added, the bomb in
the bag and an enemy player two units from the user.
================
*/
func shockBombFixture(t *testing.T) (*Runtime, *enterworld.Character, *enterworld.Character, *fakeClock) {
	t.Helper()
	template := monster.TemplateFromParts(
		map[uint32]monster.MonsterRef{
			19553:       {RefObjID: 19553, MaxHP: 900, ScaleDenom: 100, Structure: true, TypeID4: structureKindFortStone},
			19536:       {RefObjID: 19536, MaxHP: 500, ScaleDenom: 100, Structure: true, TypeID4: structureKindGuardTower},
			testFlagRef: {RefObjID: testFlagRef, Codename: "STRUCTURE_AGGRESSIVE_FLAG", MaxHP: 500, ScaleDenom: 100, BodyRadius: 6, TidWord: siegeObjectTidWord, TypeID4: siegeFlagTID4},
			testMobRef: {RefObjID: testMobRef, Codename: "MOB_CH_MANGNYANG", MaxHP: 500, ScaleDenom: 100, BodyRadius: 6, TidWord: plainMobTidWord,
				Level: 1, CombatPinned: true, PhysicalDefense: 7, MagicalDefense: 10, ParryRate: 1, MagicalParry: 1, EvasionRate: 27, HitRate: 27, CriticalRate: 2},
		},
		[]monster.NestRow{
			{WorldCode: "INS_FORT_JA", SpawnPoint: monster.SpawnPoint{RefObjID: 19553, RegionID: 0x62aa, X: 100, Y: 20, Z: 100}, PolicyPinned: true, MaxCount: 1, EventStructID: 84},
			{WorldCode: "INS_FORT_JA", SpawnPoint: monster.SpawnPoint{RefObjID: 19536, RegionID: 0x62aa, X: 140, Y: 20, Z: 100}, PolicyPinned: true, MaxCount: 1, EventStructID: 85},
			{WorldCode: "INS_FORT_JA", SpawnPoint: monster.SpawnPoint{RefObjID: testFlagRef, RegionID: 0x62aa, X: 220, Y: 20, Z: 100}, PolicyPinned: true, MaxCount: 1, RetailEvidence: true},
			{WorldCode: "INS_FORT_JA", SpawnPoint: monster.SpawnPoint{RefObjID: testMobRef, RegionID: 0x62aa, X: 160, Y: 20, Z: 100}, PolicyPinned: true, MaxCount: 1, RetailEvidence: true},
		},
	)
	rt, c, clock := fortressFixtureWithPopulation(t, testFieldFortGate, template)
	rt.PushCharacterFrames = func(_, _ string, _ []wire.Frame) {}
	rt.PushDivisionPeerFrames = func(_, _ string, _ []wire.Frame) {}
	c.GuildID = testInt64(testUserGuild)
	// The action fixtures' leveldata holds level 1 only (apps/server/AGENTS.md).
	c.Level = testInt64(1)
	enterFortress(t, rt, c)
	rt.Monsters.AdvancePopulation(clock.NowMs() + monster.NestHiveTickMs)
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	skill := shippedOffense(t, "SKILL_FORT_SHOCK_BOMB")
	ref := &enterworld.ItemRef{RefObjID: testShockBombRef, Codename: "ITEM_FORT_SHOCK_BOMB", Country: 3, TypeIDs: shockBombTypeIDs,
		AssociatedSkillCodename: skill.Codename,
		NativeFields: enterworld.NewNativeFields(map[string]float64{"canUse": 1,
			"useCooldownGroup524": 0, "useCooldownDuration528": testShockCooltimeMs})}
	items := testItems()
	items[ref.Codename] = ref
	deps := rt.deps.(*enterworld.Deps)
	deps.Items = items
	deps.Skills = namedItemSkills{staticSkillSource{skill.ID: skill}}
	// A targeted cast measures its reach from both bodies (combatTargetSpacing).
	deps.Roster = &enterworld.Roster{Format: "sro-server-character-authority", Version: 3, Models: []enterworld.RosterModel{
		{Codename: "CHAR_CH_MAN_ADVENTURER", RefObjID: 1907, BodyRadius: 4, Knockdown: 3, KORecoverMs: 3000},
		{Codename: "CHAR_EU_MAN_NOBLE", RefObjID: 14717, BodyRadius: 4, Knockdown: 3, KORecoverMs: 3000},
	}}
	c.MissionInventory = []enterworld.InventoryRow{{Slot: testShockBombSlot, RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags(), StackCount: testShockBombStack}}

	enemy := *c
	enemy.ID, enemy.Name = c.ID+1, "enemy"
	enemy.GuildID = testInt64(testEnemyGuild)
	enemy.CurrentHP = testInt64(100)
	enemy.MissionInventory = nil
	world := *c.World
	enemy.World = &world
	fixtureCharacters(deps.Characters)[testDivision] = append(fixtureCharacters(deps.Characters)[testDivision], &enemy)
	for i, who := range []*enterworld.Character{c, &enemy} {
		dx := float64(i) * 2
		rt.Worlds.Update(simulation.WorldKey(testDivision, who.Name), func() simulation.WorldState { return simulation.SeedWorldState(who) },
			func(w *simulation.WorldState) {
				w.Spawn = simulation.Spawn{RegionID: 0x62aa, X: 145 + dx, Y: 20, Z: 100}
				w.MoveSegment = nil
				w.SpawnSet = true
			})
	}
	// The port's player relation has no fortress-war side yet; an
	// aggression admits the enemy as the PvP fixtures do (pvp_test.go).
	c.Aggressions = map[uint32]uint32{enterworld.ObjectIDForCharacter(&enemy): playerAggressionTicks}
	return rt, c, &enemy, clock
}

/*
================
throwBomb

One bomb use as the client sends it (client 697036): slot, type word,
target object ID.
================
*/
func throwBomb(rt *Runtime, c *enterworld.Character, target uint32) OpResult {
	typeWord := (&enterworld.ItemRef{TypeIDs: shockBombTypeIDs}).TypeFlags()
	return rt.HandleItemUse(testDivision, c, wire.NewWriter(7).U8(testShockBombSlot).U16(typeWord).U32(target).Payload())
}

/*
================
fortressMonster

The live object of ref in the user's fortress world.
================
*/
func fortressMonster(t *testing.T, rt *Runtime, ref uint32) monster.Instance {
	t.Helper()
	lease, _ := rt.Monsters.PopulationLease(testDivision, instance.Pack(2, 1))
	for _, row := range rt.Monsters.PopulationInstances(testDivision, lease, []uint16{0x62aa}) {
		if row.Ref.RefObjID == ref {
			return row
		}
	}
	t.Fatalf("no object of ref %d in the fortress", ref)
	return monster.Instance{}
}

/*
================
TestShockBombRefusalOrder

The handler's checks in order, each with its native code; a refusal
spends nothing and begins no cast.
================
*/
func TestShockBombRefusalOrder(t *testing.T) {
	cases := []struct {
		name  string
		setup func(rt *Runtime, c, enemy *enterworld.Character) uint32
		want  uint8
	}{
		{"no war", func(rt *Runtime, _, enemy *enterworld.Character) uint32 {
			rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, false)
			return enterworld.ObjectIDForCharacter(enemy)
		}, 0xe2},
		{"target not found", func(*Runtime, *enterworld.Character, *enterworld.Character) uint32 { return 0x7fffff }, 3},
		{"siege structure", func(rt *Runtime, _, _ *enterworld.Character) uint32 {
			return fortressMonster(t, rt, 19536).Gid
		}, 0xed},
		{"flag", func(rt *Runtime, _, _ *enterworld.Character) uint32 {
			return fortressMonster(t, rt, testFlagRef).Gid
		}, 0xed},
		{"no line of sight", func(rt *Runtime, _, enemy *enterworld.Character) uint32 {
			rt.LineOfSight = func(simulation.Spawn, simulation.NavOwner, simulation.Spawn) bool { return false }
			return enterworld.ObjectIDForCharacter(enemy)
		}, 0xed},
		{"mounted", func(_ *Runtime, c, enemy *enterworld.Character) uint32 {
			c.ActiveCOS = &enterworld.CharacterCOS{Mounted: true}
			return enterworld.ObjectIDForCharacter(enemy)
		}, 0x3e},
		{"own guild", func(_ *Runtime, _, enemy *enterworld.Character) uint32 {
			enemy.GuildID = testInt64(testUserGuild)
			return enterworld.ObjectIDForCharacter(enemy)
		}, 0xec},
		{"union guild", func(rt *Runtime, _, enemy *enterworld.Character) uint32 {
			rt.Unions = union.New()
			if err := rt.Unions.Restore(testDivision, shockUnionStore{}); err != nil {
				t.Fatal(err)
			}
			return enterworld.ObjectIDForCharacter(enemy)
		}, 0xec},
		{"outside a fortress world", func(_ *Runtime, c, enemy *enterworld.Character) uint32 {
			c.World.PackedInstance, enemy.World.PackedInstance = nil, nil
			return enterworld.ObjectIDForCharacter(enemy)
		}, 0xe1},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rt, c, enemy, _ := shockBombFixture(t)
			out := throwBomb(rt, c, tc.setup(rt, c, enemy))
			if got := itemUseFailureCode(out); got != tc.want {
				t.Fatalf("answer %x (%+v), want %x", got, out.Frames, tc.want)
			}
			if c.MissionInventory[0].StackCount != testShockBombStack {
				t.Fatal("a refused bomb was spent")
			}
			if _, casting := rt.combatIntentFor(testDivision, c.Name); casting {
				t.Fatal("a refused bomb began a cast")
			}
		})
	}
}

/*
================
TestShockBombCastsOnEnemy

A bomb on an enemy player, and on an ordinary monster, begins
SKILL_FORT_SHOCK_BOMB on it, answers success and spends one bomb; the
bomb's reuse delay then refuses the next 0x185B.
================
*/
func TestShockBombCastsOnEnemy(t *testing.T) {
	for _, kind := range []string{"player", "monster"} {
		t.Run(kind, func(t *testing.T) {
			rt, c, enemy, _ := shockBombFixture(t)
			target := enterworld.ObjectIDForCharacter(enemy)
			if kind == "monster" {
				target = fortressMonster(t, rt, testMobRef).Gid
			}
			out := throwBomb(rt, c, target)
			if !repairItemAccepted(out) {
				t.Fatalf("bomb refused %x: %+v (%s)", itemUseFailureCode(out), out.Frames, out.DiagnosticRefusal)
			}
			if c.MissionInventory[0].StackCount != testShockBombStack-1 {
				t.Fatalf("stack %d, want one bomb spent", c.MissionInventory[0].StackCount)
			}
			skill := shippedOffense(t, "SKILL_FORT_SHOCK_BOMB")
			intent, pending := rt.combatIntentFor(testDivision, c.Name)
			cast, released := findFrame(out.Frames, wire.OpSkillCastResult)
			if !(pending && intent.SkillID == skill.ID && intent.TargetGid == target) && !(released && len(cast.Payload) > 0 && cast.Payload[0] == 1) {
				t.Fatalf("no cast of the bomb's skill began: intent %+v, frames %+v", intent, out.Frames)
			}
			again := throwBomb(rt, c, target)
			if itemUseFailureCode(again) != wire.ErrCodeItemReuseDelay || c.MissionInventory[0].StackCount != testShockBombStack-1 {
				t.Fatalf("second bomb inside its reuse delay: %x", itemUseFailureCode(again))
			}
		})
	}
}

/*
================
TestShockBombLearnedOnlyThroughTheItem

The bomb's skill is never learned: the skill command refuses it, and
an item cast admits it only while its own intent stands.
================
*/
func TestShockBombLearnedOnlyThroughTheItem(t *testing.T) {
	rt, c, enemy, _ := shockBombFixture(t)
	skill := shippedOffense(t, "SKILL_FORT_SHOCK_BOMB")
	if _, _, refusal := rt.resolveOffensiveSkill(c, skill.ID); refusal == "" {
		t.Fatal("the unlearned bomb skill resolved as a command")
	}
	if rt.itemSkillCast(testDivision, c.Name, skill.ID) {
		t.Fatal("an item cast was admitted with no intent")
	}
	rt.setCombatIntent(basicAttackIntent{DivisionID: testDivision, CharacterName: c.Name, TargetGid: enterworld.ObjectIDForCharacter(enemy),
		SkillID: skill.ID, SingleCast: true})
	if rt.itemSkillCast(testDivision, c.Name, skill.ID) {
		t.Fatal("a command intent passed as the item's")
	}
}

/*
================
TestShockBombItemPathSkipsDisabledCasterGate

An item's skill starts indirect, so the caster-state gate that refuses an
ordinary skill of a stunned player does not run for the bomb handler.
================
*/
func TestShockBombItemPathSkipsDisabledCasterGate(t *testing.T) {
	rt, c, enemy, clock := shockBombFixture(t)
	target := enterworld.ObjectIDForCharacter(enemy)
	now := clock.NowMs()
	seedPlayerStatus(rt, c, abnormal.Stun, 100000, now, target)
	skill := shippedOffense(t, "SKILL_FORT_SHOCK_BOMB")
	if got := rt.skillAdmission(testDivision, c, skill, now, nil, nil, admitCommand); got != 0x3009 {
		t.Fatalf("direct admission of the stunned caster: %#x, want 0x3009", got)
	}
	out := throwBomb(rt, c, target)
	if !repairItemAccepted(out) {
		t.Fatalf("bomb refused for stunned caster: %x: %+v (%s)", itemUseFailureCode(out), out.Frames, out.DiagnosticRefusal)
	}
}

/*
================
shockUnionStore

One stored union: the user's guild and the enemy's.
================
*/
type shockUnionStore struct{ domain.AllianceStore }

/*
================
Alliances
================
*/
func (shockUnionStore) Alliances(string) ([]domain.AllianceRecord, error) {
	return []domain.AllianceRecord{{AllianceID: 1, Guilds: [8]int64{testUserGuild, testEnemyGuild}}}, nil
}

/*
================
TestShockBombFriendlySiegeObject

A guard or tablet monster (1/2/4) is on the user's side when its owner
guild is the user's or in its union; an ownerless monster, and a siege
object of an enemy guild, is not. A guildless user has no side.
================
*/
func TestShockBombFriendlySiegeObject(t *testing.T) {
	rt, c, _, _ := shockBombFixture(t)
	rt.Unions = union.New()
	if err := rt.Unions.Restore(testDivision, siegeUnionStore{}); err != nil {
		t.Fatal(err)
	}
	c.GuildID = testInt64(7)
	for _, tc := range []struct {
		name    string
		tidWord uint16
		owner   uint32
		want    bool
	}{
		{"own guard", siegeObjectTidWord, 7, true},
		{"union guard", siegeObjectTidWord, 9, true},
		{"enemy guard", siegeObjectTidWord, 8, false},
		{"ownerless guard", siegeObjectTidWord, 0, false},
		{"ownerless monster", plainMobTidWord, 0, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			target := combatTarget{monster: &monster.Instance{Ref: monster.MonsterRef{TidWord: tc.tidWord, TypeID4: 3}, SiegeGuildID: tc.owner}}
			if got := rt.shockBombFriendly(testDivision, c, target); got != tc.want {
				t.Fatalf("friendly = %v, want %v", got, tc.want)
			}
		})
	}
	c.GuildID = nil
	if rt.shockBombFriendly(testDivision, c, combatTarget{monster: &monster.Instance{Ref: monster.MonsterRef{TidWord: siegeObjectTidWord}, SiegeGuildID: 7}}) {
		t.Fatal("a guildless user has a side")
	}
}
