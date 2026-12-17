/*
===========================================================================

tomb_pursuit_test.go - exercise the level-100 cave population's retaliation

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
)

/*
================
TestTombB4RetaliationPlans
================
*/
func TestTombB4RetaliationPlans(t *testing.T) {
	t.Setenv(monster.EnvQinShiTomb, "on")
	dir := clientdata.RetailTextdataDir(t)
	seed := monster.TemplateFromParts(map[uint32]monster.MonsterRef{1: {RefObjID: 1}}, nil)
	cave, err := seed.WithQinShiTomb(dir)
	if err != nil {
		t.Fatal(err)
	}
	rt := NewRuntime(&enterworld.Deps{Skills: enterworld.NewTextdataSkills(dir)}, nil)
	seen := map[uint32]bool{}
	for _, nest := range cave.Nests {
		if nest.RegionID != 0x8004 || seen[nest.RefObjID] {
			continue
		}
		seen[nest.RefObjID] = true
		ref := cave.Refs[nest.RefObjID]
		actor := monster.Instance{Ref: ref, Nest: nest, CurrentHP: ref.MaxHP}
		plan, ok := rt.MonsterAttackPlan(actor, 0, simulation.AttackPick{Sample: .5})
		if !ok || plan.Reach <= 0 || actor.RunSpeed() <= 0 {
			t.Errorf("%s cannot pursue", ref.Codename)
		}
		t.Run(ref.Codename, func(t *testing.T) {
			checkCaveTaunt(t, ref, nest, false)
			checkCaveTaunt(t, ref, nest, true)
		})
	}
	if len(seen) < 6 {
		t.Fatalf("only %d B4 species", len(seen))
	}
}

/*
================
checkCaveTaunt

Pin one real nest to its anchor. Leave its tactics and monster type intact.
================
*/
func checkCaveTaunt(t *testing.T, ref monster.MonsterRef, nest monster.NestRow, bear bool) {
	t.Helper()
	rt, clock, c, skill, _ := frenzyFixture(t, "TOUNT_AREA_A")
	if bear {
		rt, clock, c, _ = newPetCombatRuntime(t, 100000, attackPetBand)
		makeTrainedPet(rt, c, "COS_P_BEAR_090", 90)
		rt.AttackPetExpansion = true
		companion.UpgradeTree(c.ActiveCOS)
		if msg := companion.Learn(c.ActiveCOS, 16); msg != "" {
			t.Fatal(msg)
		}
	}
	nest.MaxCount, nest.Radius, nest.GenerateRadius, nest.ChampionGenPercentage = 1, 0, 0, 0
	// Six targets in an adjoining room come first in GID order. A pull
	// that charges the limit before sight misses the only reachable mob.
	hidden := nest
	hidden.Y += 30
	hidden.HiveKey, nest.HiveKey = "", ""
	rt.LineOfSight = func(a simulation.Spawn, _ simulation.NavOwner, b simulation.Spawn) bool { return a.Y == b.Y }
	nests := []monster.NestRow{hidden, hidden, hidden, hidden, hidden, hidden, nest}
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{ref.RefObjID: ref}, nests))
	rt.Monsters.SetTimeSource(clock.Now)
	rt.Monsters.StartDivision(testDivision)
	rt.Monsters.AdvancePopulation(clock.NowMs())
	rows := rt.Monsters.InstancesInRegions(testDivision, []uint16{nest.RegionID})
	if len(rows) != 7 {
		t.Fatalf("spawned %d", len(rows))
	}
	at := c.World.Spawn
	at.RegionID = testInt64(int64(nest.RegionID))
	*at.X, *at.Y, *at.Z = float64(nest.X)-30, float64(nest.Y), float64(nest.Z)
	rt.Worlds.Forget(simulation.WorldKey(testDivision, c.Name))
	want := enterworld.ObjectIDForCharacter(c)
	if bear {
		want = c.ActiveCOS.GID
		rt.petSessionFor(testDivision, c.Name, want).mover.FollowFrom(want, rt.LiveSpawnFor(testDivision, c))
		rt.HandleCosCommand(testDivision, c, append(trainingCommand(want, petTrainingUse, 16), 0, 0, 0, 0))
		clock.now = clock.now.Add(time.Second)
		rt.TickHook()(clock.NowMs())
	} else {
		rt.HandleTargetInteract(testDivision, c, wire.SkillAction{ActionId: skill.ID}.Encode())
	}
	for _, row := range rows {
		mover, ok := rt.Monsters.Mover(testDivision, row.Gid)
		expected := uint32(0)
		if row.Nest.Y == nest.Y {
			expected = want
		}
		if !ok || mover.TargetGID() != expected || mover.Retaliating() != (expected != 0) {
			t.Errorf("bear=%v got %d want %d", bear, mover.TargetGID(), expected)
		}
	}
}
