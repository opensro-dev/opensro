/*
===========================================================================

fortress_structure_status_test.go - the fortress skills' status odds

A standing tower and the fort stone roll their statuses through the
ordinary monster-strike roll, from their shipped skill rows
(fortress_structure_pulse.go). These tests pin the odds a player feels:
the rows carry the v1.150 chances and grades, and a large seeded sample
through the port's roll lands each status at that rate, with the curse
chance lowered for a target above its grade's level.

===========================================================================
*/

package action

import (
	"math"
	"math/rand"
	"testing"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	// fortressOddsPulses is the sample each skill rolls.
	fortressOddsPulses = 10000
	// fortressOddsTolerance is the allowed distance from the native
	// rate, in percent points: the roll's accumulating threshold keeps
	// the long-run rate within a hit or two of the chance.
	fortressOddsTolerance = 1.0
	// fortressOddsSeed fixes the sample.
	fortressOddsSeed = 5342
	// fortressCurseLevelStep is the target levels per curse grade the roll
	// compares against (grade x 10, v1.188 server).
	fortressCurseLevelStep = 10
	// fortressCurseChanceCutPerLevel is the percent of the curse chance
	// lost per level the target stands above grade x 10.
	fortressCurseChanceCutPerLevel = 5
)

/*
================
fortressStatusOdds

One status a fortress skill rolls per pulse: its percent chance and,
for a curse, its grade.
================
*/
type fortressStatusOdds struct {
	status abnormal.Status
	chance uint32
	grade  uint32
}

/*
================
fortressSkillOdds

A fortress skill row and every status it rolls; knockback is the
row's knockback chance (0: none).
================
*/
type fortressSkillOdds struct {
	id        uint32
	codename  string
	statuses  []fortressStatusOdds
	knockback uint32
}

/*
================
nativeFortressSkillOdds

The v1.150 skill rows (skilldata_25000 / skilldata_30000, game data):
frostbite and freeze are element statuses (chance only), the curses
carry grade 6, 9 and 12 on tiers 3, 4 and 5.
================
*/
func nativeFortressSkillOdds() []fortressSkillOdds {
	el := func(status abnormal.Status, chance uint32) fortressStatusOdds {
		return fortressStatusOdds{status: status, chance: chance}
	}
	curse := func(status abnormal.Status, grade uint32) fortressStatusOdds {
		return fortressStatusOdds{status: status, chance: 20, grade: grade}
	}
	shock, burn, frost, freeze, poison := abnormal.ElectricShock, abnormal.Burn, abnormal.Frostbite, abnormal.Freeze, abnormal.Poison
	return []fortressSkillOdds{
		{id: 25042, codename: "SKILL_FORT_STRUCTURE_FORT_STONE_01", statuses: []fortressStatusOdds{el(frost, 40)}},
		{id: 25043, codename: "SKILL_FORT_STRUCTURE_FORT_STONE_02", statuses: []fortressStatusOdds{el(frost, 40)}},
		{id: 25044, codename: "SKILL_FORT_STRUCTURE_FORT_STONE_03", statuses: []fortressStatusOdds{el(freeze, 10), el(frost, 40)}},
		{id: 25045, codename: "SKILL_FORT_STRUCTURE_FORT_STONE_04", statuses: []fortressStatusOdds{el(freeze, 10), el(frost, 40)}},
		{id: 25046, codename: "SKILL_FORT_STRUCTURE_FORT_STONE_05", statuses: []fortressStatusOdds{el(freeze, 10), el(frost, 40)}, knockback: 50},
		{id: 20527, codename: "SKILL_FORT_STRUCTURE_LIGHTNING_TOWER_02", statuses: []fortressStatusOdds{el(shock, 20)}},
		{id: 20528, codename: "SKILL_FORT_STRUCTURE_LIGHTNING_TOWER_03", statuses: []fortressStatusOdds{el(shock, 20), curse(abnormal.Decay, 6)}},
		{id: 20529, codename: "SKILL_FORT_STRUCTURE_LIGHTNING_TOWER_04", statuses: []fortressStatusOdds{el(shock, 20), curse(abnormal.Decay, 9)}},
		{id: 20530, codename: "SKILL_FORT_STRUCTURE_LIGHTNING_TOWER_05", statuses: []fortressStatusOdds{el(shock, 20), curse(abnormal.Impotent, 12), curse(abnormal.Decay, 12)}},
		{id: 20531, codename: "SKILL_FORT_STRUCTURE_BLAZE_TOWER_02", statuses: []fortressStatusOdds{el(burn, 20)}},
		{id: 20532, codename: "SKILL_FORT_STRUCTURE_BLAZE_TOWER_03", statuses: []fortressStatusOdds{el(burn, 20), curse(abnormal.Weaken, 6)}},
		{id: 20533, codename: "SKILL_FORT_STRUCTURE_BLAZE_TOWER_04", statuses: []fortressStatusOdds{el(burn, 20), curse(abnormal.Weaken, 9)}},
		{id: 20534, codename: "SKILL_FORT_STRUCTURE_BLAZE_TOWER_05", statuses: []fortressStatusOdds{el(burn, 20), curse(abnormal.Division, 12), curse(abnormal.Weaken, 12)}},
		{id: 20535, codename: "SKILL_FORT_STRUCTURE_FREEZING_TOWER_02", statuses: []fortressStatusOdds{el(frost, 30)}},
		{id: 20536, codename: "SKILL_FORT_STRUCTURE_FREEZING_TOWER_03", statuses: []fortressStatusOdds{el(frost, 30)}},
		{id: 20537, codename: "SKILL_FORT_STRUCTURE_FREEZING_TOWER_04", statuses: []fortressStatusOdds{el(freeze, 8), el(frost, 30)}},
		{id: 20538, codename: "SKILL_FORT_STRUCTURE_FREEZING_TOWER_05", statuses: []fortressStatusOdds{el(freeze, 8), el(frost, 30)}},
		{id: 20539, codename: "SKILL_FORT_STRUCTURE_DARK_TOWER_02", statuses: []fortressStatusOdds{el(poison, 20)}},
		{id: 20540, codename: "SKILL_FORT_STRUCTURE_DARK_TOWER_03", statuses: []fortressStatusOdds{el(poison, 20), curse(abnormal.Combustion, 6)}},
		{id: 20541, codename: "SKILL_FORT_STRUCTURE_DARK_TOWER_04", statuses: []fortressStatusOdds{el(poison, 20), curse(abnormal.Combustion, 9)}},
		{id: 20542, codename: "SKILL_FORT_STRUCTURE_DARK_TOWER_05", statuses: []fortressStatusOdds{el(poison, 20), curse(abnormal.Myopia, 12), curse(abnormal.Combustion, 12)}},
	}
}

/*
================
shippedFortressSkill

The shipped row of one fortress skill, checked by codename.
================
*/
func shippedFortressSkill(t *testing.T, skills *enterworld.TextdataSkills, want fortressSkillOdds) enterworld.SkillRow {
	t.Helper()
	row, ok := skills.SkillByID(want.id)
	if !ok || row.Codename != want.codename {
		t.Fatalf("skill %d = %q (found %v), want %s", want.id, row.Codename, ok, want.codename)
	}
	return row
}

/*
================
TestFortressSkillRowsCarryNativeOdds

The shipped rows the pulse reads carry the v1.150 chances and grades,
and no status beyond them.
================
*/
func TestFortressSkillRowsCarryNativeOdds(t *testing.T) {
	skills := enterworld.NewTextdataSkills(gamedatatest.TextdataDir(t))
	for _, want := range nativeFortressSkillOdds() {
		row := shippedFortressSkill(t, skills, want)
		present := 0
		for _, source := range abnormal.Sources {
			if param, ok := row.Abnormal.Param(source.Status); ok && param.Present {
				present++
			}
		}
		if present != len(want.statuses) {
			t.Errorf("%s rolls %d statuses, want %d", want.codename, present, len(want.statuses))
		}
		for _, status := range want.statuses {
			param, ok := row.Abnormal.Param(status.status)
			if !ok || !param.Present || param.Args[1] != status.chance || status.grade != 0 && param.Args[2] != status.grade {
				t.Errorf("%s status %d = %+v, want chance %d grade %d", want.codename, status.status, param, status.chance, status.grade)
			}
		}
		if got := row.Knockback.Chance; row.Knockback.Present != (want.knockback != 0) || got != want.knockback {
			t.Errorf("%s knockback = %+v, want chance %d", want.codename, row.Knockback, want.knockback)
		}
	}
}

/*
================
fortressStatusRates

Rolls one fortress skill's pulse on a player at targetLevel
fortressOddsPulses times through the monster-strike roll and the
displacement roll, and returns each status's rate and the knockback
rate, in percent. Each skill rolls as its own structure, so no roll
history carries over.
================
*/
func fortressStatusRates(t *testing.T, row enterworld.SkillRow, targetLevel uint8) (map[abnormal.Status]float64, float64) {
	t.Helper()
	rt, clock, c, structure := newCombatTestRuntime(t, 100)
	structure.Gid = row.ID
	random := rand.New(rand.NewSource(fortressOddsSeed))
	rt.CombatRoll = func() (uint32, error) { return uint32(random.Intn(32768)), nil }
	defender, _, err := rt.playerCombatStats(testDivision, c)
	if err != nil {
		t.Fatal(err)
	}
	defender.Level = targetLevel
	hits := map[abnormal.Status]int{}
	knockbacks := 0
	roll := displacementRoll{division: testDivision, actor: criticalActor{division: testDivision, monster: structure.Gid},
		skill: row, victim: c, at: simulation.Spawn{X: 10}, now: clock.NowMs()}
	target := displacementTarget{flags: displacementFlagKnockback, level: targetLevel, allowed: true}
	for range fortressOddsPulses {
		records, err := rt.rollMonsterOnPlayer(testDivision, structure, &row.Abnormal, c, defender, nil)
		if err != nil {
			t.Fatal(err)
		}
		for _, record := range records {
			hits[record.Status]++
		}
		plan, err := rt.planActorDisplacement(roll, target)
		if err != nil {
			t.Fatal(err)
		}
		if plan != nil && !plan.down {
			knockbacks++
		}
	}
	rates := map[abnormal.Status]float64{}
	for status, n := range hits {
		rates[status] = 100 * float64(n) / fortressOddsPulses
	}
	return rates, 100 * float64(knockbacks) / fortressOddsPulses
}

/*
================
TestFortressSkillStatusRates

Per pulse, at a target level at or below each curse's grade x 10,
every status lands at its row's chance and the stone's top tier knocks
back half the time; no other status lands.
================
*/
func TestFortressSkillStatusRates(t *testing.T) {
	skills := enterworld.NewTextdataSkills(gamedatatest.TextdataDir(t))
	for _, want := range nativeFortressSkillOdds() {
		row := shippedFortressSkill(t, skills, want)
		lowest := uint32(math.MaxUint32)
		for _, status := range want.statuses {
			if status.grade != 0 {
				lowest = min(lowest, status.grade)
			}
		}
		level := uint8(1)
		if lowest != math.MaxUint32 {
			level = uint8(lowest * fortressCurseLevelStep)
		}
		rates, knockback := fortressStatusRates(t, row, level)
		if len(rates) != len(want.statuses) {
			t.Errorf("%s landed %v, want only %+v", want.codename, rates, want.statuses)
		}
		for _, status := range want.statuses {
			if got := rates[status.status]; math.Abs(got-float64(status.chance)) > fortressOddsTolerance {
				t.Errorf("%s status %d at level %d: %.2f %%, want %d %%", want.codename, status.status, level, got, status.chance)
			}
		}
		if math.Abs(knockback-float64(want.knockback)) > fortressOddsTolerance {
			t.Errorf("%s knockback: %.2f %%, want %d %%", want.codename, knockback, want.knockback)
		}
	}
}

/*
================
TestFortressCurseChanceFallsAboveItsGrade

A target ten levels above a grade-9 curse's level loses 5 % of the
chance per level (v1.188 server): LIGHTNING_TOWER_04's decay lands
10 % of pulses on a level-100 player instead of 20 %, while its
electric shock, an element status, stays at 20 %.
================
*/
func TestFortressCurseChanceFallsAboveItsGrade(t *testing.T) {
	skills := enterworld.NewTextdataSkills(gamedatatest.TextdataDir(t))
	tower := nativeFortressSkillOdds()[7]
	row := shippedFortressSkill(t, skills, tower)
	const levelsAbove = 10
	level := uint8(9*fortressCurseLevelStep + levelsAbove)
	rates, _ := fortressStatusRates(t, row, level)
	lowered := 20 * float64(100-levelsAbove*fortressCurseChanceCutPerLevel) / 100
	if got := rates[abnormal.Decay]; math.Abs(got-lowered) > fortressOddsTolerance {
		t.Errorf("decay at level %d: %.2f %%, want %.0f %%", level, got, lowered)
	}
	if got := rates[abnormal.ElectricShock]; math.Abs(got-20) > fortressOddsTolerance {
		t.Errorf("electric shock at level %d: %.2f %%, want 20 %%", level, got)
	}
}
