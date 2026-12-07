/*
===========================================================================

winter_balance_test.go - a winter summon's kill under the small-shard
balance (SRO_WINTER_SUMMON_BALANCE)

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
)

// winterUniqueType is the White Knights' and Princesses' monster type (3).
const winterUniqueType = 3

/*
================
winterSummon
================
*/
func winterSummon(codename string) monster.Instance {
	return monster.Instance{Ref: monster.MonsterRef{Codename: codename, Level: 90, MaxHP: 5, MonsterType: winterUniqueType}}
}

/*
================
TestWinterKnightLootsAsAChampionUnderTheBalance

On, a White Knight's grade is a champion's and a Princess keeps the
unique's; off, both keep the unique's. A real unique never changes.
================
*/
func TestWinterKnightLootsAsAChampionUnderTheBalance(t *testing.T) {
	c := testCharacter()
	rt := christmasLootRuntime(t, c, true)
	knight, princess := winterSummon("MOB_EV_WINTER_WHITEKNIGHT_90"), winterSummon("MOB_EV_WINTER_PRINCESS_90")
	if rt.dropGrade(knight) != winterUniqueType {
		t.Fatal("off: the knight's grade changed")
	}
	rt.WinterBalance = progression.WinterSummonBalance{On: true}
	if got := rt.dropGrade(knight); got != winterChampionGrade || RollsUniqueDrops(got) {
		t.Fatalf("on: knight grade = %d, want a champion's", got)
	}
	if rt.dropGrade(princess) != winterUniqueType || rt.dropGrade(winterSummon("MOB_CH_TIGERWOMAN")) != winterUniqueType {
		t.Fatal("on: the Princess or a real unique lost the unique grade")
	}
}

/*
================
TestWinterSummonPrepassRunsOnItsChance

On, a knight runs the unique prepass on a draw under 10% and a Princess
under 50%; off, and for any other monster, it always runs.
================
*/
func TestWinterSummonPrepassRunsOnItsChance(t *testing.T) {
	c := testCharacter()
	rt := christmasLootRuntime(t, c, true)
	knight, princess := winterSummon("MOB_EV_WINTER_WHITEKNIGHT_90"), winterSummon("MOB_EV_WINTER_PRINCESS_90")
	roll := func(draw uint32, mob monster.Instance) bool {
		rt.DropRoll = func() (uint32, error) { return draw, nil }
		return rt.winterPrepassRuns(mob)
	}
	if !roll(32767, knight) {
		t.Fatal("off: a knight's prepass was rolled")
	}
	rt.WinterBalance = progression.WinterSummonBalance{On: true}
	for _, c := range []struct {
		draw uint32
		mob  monster.Instance
		want bool
	}{{3000, knight, true}, {3300, knight, false}, {16000, princess, true}, {16500, princess, false}, {32767, winterSummon("MOB_CH_TIGERWOMAN"), true}} {
		if got := roll(c.draw, c.mob); got != c.want {
			t.Fatalf("%s draw %d: prepass %v, want %v", c.mob.Ref.Codename, c.draw, got, c.want)
		}
	}
}

/*
================
TestWinterKnightLeavesItsFlakes

On, a knight's kill plan holds one or two snow flakes owned by the
killer; off it holds none.
================
*/
func TestWinterKnightLeavesItsFlakes(t *testing.T) {
	c := testCharacter()
	level := int64(90)
	c.Level = &level
	rt := christmasLootRuntime(t, c, true)
	knight := winterSummon("MOB_EV_WINTER_WHITEKNIGHT_90")
	flakes := func() (int, uint16) {
		rt.DropRoll = func() (uint32, error) { return 32767, nil }
		n, count := 0, uint16(0)
		drops, _ := rt.planMonsterKillLoot(c, knight, monster.Pose{}, rt.Now().UnixMilli())
		for _, drop := range drops {
			if drop.Codename == progression.ChristmasSnowflakeCodename && drop.OwnerJID == enterworld.ObjectIDForCharacter(c) {
				n++
				count += drop.StackCount
			}
		}
		return n, count
	}
	if n, _ := flakes(); n != 0 {
		t.Fatal("off: a knight left flakes")
	}
	rt.WinterBalance = progression.WinterSummonBalance{On: true}
	n, count := flakes()
	if n != 1 || count < 1 || count > 2 {
		t.Fatalf("on: knight left %d flake drops of %d, want one drop of 1-2", n, count)
	}
}

/*
================
TestWinterPointHeldWhileItsSummonStands

On, a point is skipped while its last summon stands and taken once it
is gone or was never summoned; off, a wave always lands (native stacking).
================
*/
func TestWinterPointHeldWhileItsSummonStands(t *testing.T) {
	on, off := progression.WinterSummonBalance{On: true}, progression.WinterSummonBalance{}
	standing := func(gid uint32) bool { return gid == 7 }
	if !winterPointHeld(on, 7, standing) {
		t.Fatal("on: a standing knight's point took another")
	}
	if winterPointHeld(on, 8, standing) || winterPointHeld(on, 0, standing) {
		t.Fatal("on: a cleared or new point was skipped")
	}
	if winterPointHeld(off, 7, standing) {
		t.Fatal("off: a wave skipped a point")
	}
}
