/*
===========================================================================

fieldsun_test.go - tests for fieldsun.go

The native test catalog stops at degree 9, so the pick is tested there at
degree 9; the refusal of a lower degree is tested by asking it for 10.

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestFieldSunRollIsOneKillInTheSetting

The two draws make one 30-bit number, the first its low half: multiples of
the setting win and their neighbours lose. Off consumes no draw.
================
*/
func TestFieldSunRollIsOneKillInTheSetting(t *testing.T) {
	const kills = 1300000
	split := func(value uint32) func() (uint32, error) {
		return dropRollSequence(value%dropRollDomain, value/dropRollDomain)
	}
	for _, tc := range []struct {
		value uint32
		want  bool
	}{{0, true}, {1, false}, {kills - 1, false}, {kills, true}, {kills + 1, false}, {800 * kills, true}} {
		rt := Runtime{FieldSunKills: kills, DropRoll: split(tc.value)}
		if got := rt.rollFieldSun(); got != tc.want {
			t.Errorf("roll %d: won %t, want %t", tc.value, got, tc.want)
		}
	}
	draws := &countingDropRoll{}
	rt := Runtime{DropRoll: draws.roll}
	if rt.rollFieldSun() || draws.calls != 0 {
		t.Fatalf("off: %d draws, want no win and no draw", draws.calls)
	}
	for failAt := 1; failAt <= 2; failAt++ {
		rt = Runtime{FieldSunKills: kills, DropRoll: (&countingDropRoll{failAt: failAt}).roll}
		if rt.rollFieldSun() {
			t.Fatalf("a failed draw %d won a Sun", failAt)
		}
	}
}

/*
================
TestFieldSunRollRedrawsTheTail

At a billion the domain holds one whole group and a tail of 73,741,824
values. Its first value would be a second winner, so it is drawn again: the
next value decides, a failed redraw loses, and a roll that only meets the
tail ends as a loss. At the domain's own size there is no tail.
================
*/
func TestFieldSunRollRedrawsTheTail(t *testing.T) {
	const kills = 1000000000
	low := func(value uint32) uint32 { return value % dropRollDomain }
	high := func(value uint32) uint32 { return value / dropRollDomain }
	for _, tc := range []struct {
		next uint32
		want bool
	}{{0, true}, {1, false}, {kills - 1, false}} {
		rt := Runtime{FieldSunKills: kills, DropRoll: dropRollSequence(low(kills), high(kills), low(tc.next), high(tc.next))}
		if got := rt.rollFieldSun(); got != tc.want {
			t.Errorf("tail then %d: won %t, want %t", tc.next, got, tc.want)
		}
	}
	tail := &countingDropRoll{value: dropRollDomain - 1, failAt: 3}
	rt := Runtime{FieldSunKills: kills, DropRoll: tail.roll}
	if rt.rollFieldSun() || tail.calls != tail.failAt {
		t.Fatalf("a failed redraw won or drew on: %d draws", tail.calls)
	}
	tail = &countingDropRoll{value: dropRollDomain - 1}
	rt.DropRoll = tail.roll
	if rt.rollFieldSun() || tail.calls != 2*fieldSunAttempts {
		t.Fatalf("an endless tail won or ran on: %d draws", tail.calls)
	}
	last := &countingDropRoll{value: dropRollDomain - 1}
	rt = Runtime{FieldSunKills: fieldSunDomain, DropRoll: last.roll}
	if rt.rollFieldSun() || last.calls != 2 {
		t.Fatalf("the full domain redrew: %d draws", last.calls)
	}
}

/*
================
TestFieldSunRefusesOtherKills

Only an ordinary, hunted monster of level 91 or more rolls. Every other kill
consumes no draw, so its loot is exactly what it was.
================
*/
func TestFieldSunRefusesOtherKills(t *testing.T) {
	c := testCharacter()
	hunted := monster.Instance{Ref: monster.MonsterRef{Codename: "MOB_TEST", Level: FieldSunFirstLevel, MaxHP: 50}}
	low, unique, conjured := hunted, hunted, hunted
	low.Ref.Level--
	unique.Ref.MonsterType = 3
	conjured.GMSpawned = true
	t.Setenv(progression.EnvAboveDegree9DropsOff, "on")
	noDegree10 := progression.AboveDegree9DropsFromEnv()
	for _, tc := range []struct {
		name  string
		mob   monster.Instance
		drops progression.AboveDegree9Drops
	}{
		{"level 90", low, progression.AboveDegree9Drops{}},
		{"unique", unique, progression.AboveDegree9Drops{}},
		{"GM-conjured", conjured, progression.AboveDegree9Drops{}},
		{"degree 10 drops off", hunted, noDegree10},
	} {
		draws := &countingDropRoll{}
		rt := Runtime{FieldSunKills: 1, DropRoll: draws.roll, AboveDegree9Drops: tc.drops}
		if _, ok := rt.fieldSunDrop(c, tc.mob, simulation.Spawn{}, time.Time{}); ok || draws.calls != 0 {
			t.Errorf("%s: dropped %t with %d draws, want nothing", tc.name, ok, draws.calls)
		}
	}
}

/*
================
TestFieldSunPassesTheLevelGap

A won roll still meets the native admission: a hunter far above the monster
loots nothing.
================
*/
func TestFieldSunPassesTheLevelGap(t *testing.T) {
	c := testCharacter()
	level := int64(FieldSunFirstLevel) + 20
	c.Level = &level
	mob := monster.Instance{Ref: monster.MonsterRef{Codename: "MOB_TEST", Level: FieldSunFirstLevel, MaxHP: 50}}
	draws := &countingDropRoll{value: 100}
	rt := Runtime{FieldSunKills: 1, DropRoll: draws.roll}
	if _, ok := rt.fieldSunDrop(c, mob, simulation.Spawn{}, time.Time{}); ok || draws.calls != 3 {
		t.Fatalf("dropped %t after %d draws, want a refusal at the third", ok, draws.calls)
	}
}

/*
================
TestFieldSunIsAPlainSunOfItsDegree

The pick is a Seal of Sun of the degree asked for, free to trade, and never
the lower degree the catalog steps down to.
================
*/
func TestFieldSunIsAPlainSunOfItsDegree(t *testing.T) {
	const topNativeDegree = 9
	rt, _, c, target := newCombatTestRuntimeAtLevel(t, 1, FieldSunFirstLevel)
	installLootReferences(t, rt)
	rt.DropRoll = constantDropRoll(0)
	ctx := uniqueDropContext{mob: target, at: uniqueDropSpawn(target), owner: c.Name, now: rt.Now()}
	sun, ok := rt.prepareFieldSun(ctx, topNativeDegree)
	if !ok {
		t.Fatal("no Sun")
	}
	ref, _ := rt.deps.ItemReferences().ItemRefByCodename(sun.Codename)
	tier, sealed := enterworld.EquipmentSeal(ref)
	if !sealed || tier != enterworld.SealSun || enterworld.EquipmentDegree(ref) != topNativeDegree {
		t.Fatalf("%s is no degree-%d Sun", sun.Codename, topNativeDegree)
	}
	if sun, ok := rt.prepareFieldSun(ctx, FieldSunDegree); ok {
		t.Fatalf("a catalog without degree %d dropped %s", FieldSunDegree, sun.Codename)
	}
}
