/*
===========================================================================

loadmonster_test.go - the trigger action's landing ring, facing and spawn rule

The band picks the third of the 300-unit ring (70/101 outer, 20/101
middle, 11/101 inner), the facing is a separate turn, and both endpoints
must ground before the walk between them is line-checked: a blocked walk
keeps an admitted monster on the anchor and drops the rest. Native values:
trigger-load-monster-v1188.md.

===========================================================================
*/
package simulation

import (
	"math"
	"testing"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
loadMonsterState

A division with one population and one accepted kind, and the anchor the
action would place the monster around.
================
*/
func loadMonsterState(t *testing.T, code string, refs map[uint32]monster.MonsterRef) (*MonsterState, instance.Lease) {
	t.Helper()
	state := NewMonsterState(monster.TemplateFromParts(refs, nil))
	state.StartDivision("load")
	lease, exists := state.PopulationLease("load", instance.Pack(1, 1))
	if !exists {
		t.Fatal("ordinary population absent")
	}
	return state, lease
}

/*
================
TestLoadMonsterLandsOnTheThreeHundredRing

Every band and one interior fraction land at the sampler's literal
distance on 300, so a radius or cut change fails here.
================
*/
func TestLoadMonsterLandsOnTheThreeHundredRing(t *testing.T) {
	const code = "MOB_GOD_GHOST_CURSE_A2"
	refs := map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: code, TidWord: 0xc6, MaxHP: 100, WalkSpeed: 8, RunSpeed: 20},
	}
	anchor := Spawn{RegionID: 0x655e, X: 1000, Y: 85, Z: 1000}
	cases := []struct {
		name       string
		band, frac uint32
		want       float64
	}{
		// A third of 300 is 100: the outer band starts at 200 and ends
		// at 300, the middle runs 100..200, the inner 0..100.
		{"outer start", 0, 0, 200},
		{"outer end", 69, nativeRandomMaximum, 300},
		{"middle start", 70, 0, 100},
		{"middle end", 89, nativeRandomMaximum, 200},
		{"inner start", 90, 0, 0},
		{"inner end", 100, nativeRandomMaximum, 100},
		{"outer half", 0, 16384, 250},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			state, lease := loadMonsterState(t, code, refs)
			draws := 0
			state.SetRandomSource(func() float64 {
				draws++
				switch draws {
				case 1:
					return 0.25 // the facing
				case 2:
					return float64(tc.band) / 32768 // the band word
				case 3:
					return float64(tc.frac) / 32768 // the fraction word
				case 4:
					return 0.25 // the landing angle
				}
				return 0.5
			})
			gid, ok := state.SpawnLoadMonster(QuestMonsterSpawn{Division: "load", Population: lease, Codename: code,
				Position: anchor, NowMs: 1000, HasRarity: true, Rarity: 1})
			if !ok {
				t.Fatal("the spawn was refused")
			}
			actor, found := state.Get("load", gid)
			if !found || actor.Spawn.RegionID != anchor.RegionID {
				t.Fatalf("landed at %+v, want region %04x", actor.Spawn, anchor.RegionID)
			}
			got := math.Hypot(actor.Spawn.X-anchor.X, actor.Spawn.Z-anchor.Z)
			if math.Abs(got-tc.want) > 1e-2 {
				t.Fatalf("landed %.4f from the anchor, want the ring's %.1f", got, tc.want)
			}
		})
	}
}

/*
================
TestLoadMonsterRollsItsFacingApart

The facing is native's own uniform turn, rolled before the band,
fraction and landing angle; it is not the landing angle a quest spawn
reuses as its heading.
================
*/
func TestLoadMonsterRollsItsFacingApart(t *testing.T) {
	const code = "MOB_GOD_GHOST_CURSE_A2"
	state, lease := loadMonsterState(t, code, map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: code, TidWord: 0xc6, MaxHP: 100, WalkSpeed: 8, RunSpeed: 20},
	})
	draws := 0
	state.SetRandomSource(func() float64 {
		draws++
		switch draws {
		case 1:
			return 0.25 // the facing: a quarter turn
		case 4:
			return 0.75 // the landing angle: three quarters
		}
		return 0
	})
	gid, ok := state.SpawnLoadMonster(QuestMonsterSpawn{Division: "load", Population: lease, Codename: code,
		Position: Spawn{RegionID: 0x655e, X: 1000, Y: 85, Z: 1000}, NowMs: 1000, HasRarity: true, Rarity: 1})
	if !ok {
		t.Fatal("the spawn was refused")
	}
	actor, _ := state.Get("load", gid)
	// 0.25 of a turn is the wire word 16384; the landing angle of 0.75
	// truncates to 4, as a quest spawn's heading.
	if actor.SpawnHeading != 16384 || actor.SpawnHeading == 4 {
		t.Fatalf("heading %d, want the facing turn 16384 and not the landing angle 4", actor.SpawnHeading)
	}
}

/*
================
TestLoadMonsterBlockedLineRarityRule

Both endpoints ground here; the walk to the ring point is blocked, so a
rarity other than 0 lands on the anchor, while rarity 0 is spawned only
for the admitted reference classes (1/2/3/3 and 1/2/3/4).
================
*/
func TestLoadMonsterBlockedLineRarityRule(t *testing.T) {
	const code = "MOB_GOD_PILLAR_TOGUI_35_50"
	anchor := Spawn{RegionID: 0x655e, X: 1000, Y: 85, Z: 1000}
	cases := []struct {
		name    string
		rarity  uint8
		typeID4 uint8
		want    bool
	}{
		{"rarity zero", 0, 0, false},
		{"rarity one", 1, 0, true},
		{"rarity zero admitted class", 0, 3, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			state, lease := loadMonsterState(t, code, map[uint32]monster.MonsterRef{
				// TypeID 1/2/3: the admitted class the blocked-point
				// fallback names; TypeID4 3 is that band.
				1: {RefObjID: 1, Codename: code, TidWord: 0x1c6, TypeID4: tc.typeID4, MaxHP: 100},
			})
			state.SetRandomSource(func() float64 { return 0.5 })
			// The anchor is reachable; the ring point is not.
			state.SetSpawnCollisionTest(func(from, to Spawn) MonsterSpawnMove {
				if to.X == anchor.X && to.Z == anchor.Z {
					return MonsterSpawnMove{Rest: to}
				}
				return MonsterSpawnMove{Result: monster.NavResultBlocked, Rest: from}
			})
			gid, spawned := state.SpawnLoadMonster(QuestMonsterSpawn{Division: "load", Population: lease,
				Codename: code, Position: anchor, NowMs: 1000, HasRarity: true, Rarity: tc.rarity})
			if spawned != tc.want {
				t.Fatalf("blocked walk spawned %v, want %v", spawned, tc.want)
			}
			if !tc.want {
				if len(state.MaterializedInstances("load")) != 0 {
					t.Fatal("the dropped spawn left a monster behind")
				}
				return
			}
			actor, found := state.Get("load", gid)
			if !found || actor.Spawn.RegionID != anchor.RegionID || actor.Spawn.X != anchor.X || actor.Spawn.Z != anchor.Z {
				t.Fatalf("landed at %+v, want the anchor %+v", actor.Spawn, anchor)
			}
		})
	}
}

/*
================
TestLoadMonsterNeedsBothEndpointsGrounded

A point the ground refuses spawns nothing for any rarity, and so does an
anchor the ground refuses: native resolves the navmesh for both before
the line check.
================
*/
func TestLoadMonsterNeedsBothEndpointsGrounded(t *testing.T) {
	const code = "MOB_GOD_GHOST_CURSE_A2"
	anchor := Spawn{RegionID: 0x655e, X: 1000, Y: 85, Z: 1000}
	cases := []struct {
		name     string
		groundAt func(x, z float64) bool
	}{
		{"landing point ungrounded", func(x, z float64) bool { return x == anchor.X && z == anchor.Z }},
		{"anchor ungrounded", func(x, z float64) bool { return x != anchor.X || z != anchor.Z }},
	}
	for _, tc := range cases {
		for _, rarity := range []uint8{0, 1} {
			t.Run(tc.name, func(t *testing.T) {
				state, lease := loadMonsterState(t, code, map[uint32]monster.MonsterRef{
					1: {RefObjID: 1, Codename: code, TidWord: 0xc6, MaxHP: 100},
				})
				state.SetRandomSource(func() float64 { return 0.5 })
				state.SetSpawnGroundResolver(func(_ uint16, x, authoredY, z float64) (float64, bool) {
					return authoredY, tc.groundAt(x, z)
				})
				if _, ok := state.SpawnLoadMonster(QuestMonsterSpawn{Division: "load", Population: lease,
					Codename: code, Position: anchor, NowMs: 1000, HasRarity: true, Rarity: rarity}); ok {
					t.Fatalf("rarity %d spawned without both endpoints grounded", rarity)
				}
				if len(state.MaterializedInstances("load")) != 0 {
					t.Fatal("the refused spawn left a monster behind")
				}
			})
		}
	}
}

/*
================
TestTemplePillarLandsInsideADungeonAnchor

The pillar's ring resolves on the anchor's own plane: a dungeon anchor
(the high region bit set) keeps its region and its dungeon coordinates,
never re-normalised as outdoor sectors.
================
*/
func TestTemplePillarLandsInsideADungeonAnchor(t *testing.T) {
	t.Setenv(monster.EnvForgottenWorldEntry, "on")
	const code = "MOB_GOD_PILLAR_TOGUI_35_50"
	anchor := Spawn{RegionID: 0x800e, X: 9919, Y: 100, Z: 24}
	template := monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: code, MaxHP: 100, DimensionPillar: true},
	}, nil)
	template.PillarControls = map[uint32]monster.TacticsControls{1: {SightRange: 130}}
	state := NewMonsterState(template)
	state.SetRandomSource(func() float64 { return 0 })
	// Only the anchor's dungeon region grounds a point.
	state.SetSpawnGroundResolver(func(regionID uint16, _ float64, authoredY, _ float64) (float64, bool) {
		return authoredY, regionID == anchor.RegionID
	})
	state.StartDivision("temple")
	lease, exists := state.PopulationLease("temple", instance.Pack(1, 1))
	if !exists {
		t.Fatal("ordinary population absent")
	}
	if !state.SpawnTemplePillar(QuestMonsterSpawn{Division: "temple", Population: lease, Codename: code,
		Position: anchor, NowMs: 1000}) {
		t.Fatal("the pillar spawn was refused")
	}
	actors := state.MaterializedInstances("temple")
	if len(actors) != 1 {
		t.Fatalf("spawned %d pillars, want one", len(actors))
	}
	if got := actors[0].Spawn.RegionID; got != anchor.RegionID {
		t.Fatalf("pillar landed in region %04x, want the dungeon region %04x", got, anchor.RegionID)
	}
}
