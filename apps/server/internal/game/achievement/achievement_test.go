/*
===========================================================================

achievement_test.go - the achievement table contract (#3502 slice C, #6176)

===========================================================================
*/
package achievement

import (
	"os"
	"path/filepath"
	"testing"
)

// fixtureAchievements mirrors the generated file's shape: one kill
// achievement with two monster conditions, one achievement whose
// gold kind this slice does not track, and their reward titles.
const fixtureAchievements = "# opensro-achievements-v1 fixture\n" +
	"A\t13\tACHIEVE_UNIQUE_MOB_SNAKE_SLAYER\n" +
	"A\t22\tACHIEVE_REQ_BOSS_DUNGEON_02\n" +
	"A\t3\tACHIEVE_NORMAL_GOLD_USE\n" +
	"C\t13\t26\t10\t1\t1950\n" +
	"C\t22\t31\t10\t10\t42388\n" +
	"C\t22\t32\t10\t10\t42389\n" +
	"C\t3\t5\t1\t100000000\t0\n" +
	"R\t13\t5\n" +
	"R\t3\t1\n"

/*
================
TestParseAchievementsReadsGeneratedRows
================
*/
func TestParseAchievementsReadsGeneratedRows(t *testing.T) {
	parsed, err := ParseAchievements([]byte(fixtureAchievements))
	if err != nil {
		t.Fatal(err)
	}
	loaded = parsed
	if !Known(13) || !Known(3) || Known(999) {
		t.Fatalf("Known = %v/%v/%v, want true/true/false", Known(13), Known(3), Known(999))
	}
	kills := ConditionsForMonster(1950)
	if len(kills) != 1 || kills[0].ID != 26 || kills[0].Required != 1 {
		t.Fatalf("monster 1950 conditions = %+v", kills)
	}
	if got := ConditionsForMonster(42390); len(got) != 0 {
		t.Fatalf("untracked monster conditions = %+v", got)
	}
	conditions := ConditionsOf(22)
	if len(conditions) != 2 || conditions[0].Detail != 42388 || conditions[1].Detail != 42389 {
		t.Fatalf("achievement 22 conditions = %+v", conditions)
	}
	if rewards := RewardsOf(13); len(rewards) != 1 || rewards[0] != 5 {
		t.Fatalf("achievement 13 rewards = %v", rewards)
	}
	if rewards := RewardsOf(22); len(rewards) != 0 {
		t.Fatalf("achievement 22 rewards = %v, want none", rewards)
	}
}

/*
================
TestParseAchievementsKeepsUntrackedKindsOutOfTheMonsterIndex

A condition of a kind this slice does not track imports whole but
never answers a monster lookup, even when it carries a detail id.
================
*/
func TestParseAchievementsKeepsUntrackedKindsOutOfTheMonsterIndex(t *testing.T) {
	parsed, err := ParseAchievements([]byte(fixtureAchievements))
	if err != nil {
		t.Fatal(err)
	}
	loaded = parsed
	if got := ConditionsForMonster(0); len(got) != 0 {
		t.Fatalf("kind-1 condition indexed under monster 0: %+v", got)
	}
	if got := ConditionsOf(3); len(got) != 1 || got[0].Kind != 1 {
		t.Fatalf("achievement 3 conditions = %+v", got)
	}
}

/*
================
TestParseAchievementsRefusesMalformedRows
================
*/
func TestParseAchievementsRefusesMalformedRows(t *testing.T) {
	for _, body := range []string{
		"A\t13\n",                         // short achievement row
		"A\t0\tACHIEVE_ZERO\n",            // id zero is no achievement
		"A\t13\tA\nA\t13\tB\n",            // duplicate achievement id
		"A\t13\t\n",                       // empty codename
		"C\t13\t26\t10\t1\n",              // short condition row
		"C\t13\t26\t10\t0\t1950\n",        // a condition requiring nothing
		"C\t13\t26\t10\t1\t0\nA\t13\tA\n", // a kill condition with no monster
		"A\t13\tA\nC\t13\t26\t10\t1\t1950\nC\t13\t26\t10\t1\t1951\n", // duplicate condition id
		"A\t13\tA\nC\t99\t26\t10\t1\t1950\n",                         // condition for an unknown achievement
		"A\t13\tA\nR\t99\t5\n",                                       // reward for an unknown achievement
		"A\t13\tA\nR\t13\t0\n",                                       // reward title id zero
		"X\t13\tA\n",                                                 // unknown row kind
	} {
		if _, err := ParseAchievements([]byte(body)); err == nil {
			t.Fatalf("ParseAchievements(%q) succeeded, want refusal", body)
		}
	}
}

/*
================
TestInitAchievementsToleratesAMissingFile
================
*/
func TestInitAchievementsToleratesAMissingFile(t *testing.T) {
	if err := InitAchievements(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	if Known(13) {
		t.Fatal("a missing table resolved achievement 13")
	}
	if got := ConditionsForMonster(1950); len(got) != 0 {
		t.Fatalf("a missing table advanced monster 1950: %+v", got)
	}
}

/*
================
TestInitAchievementsLoadsTheFixture
================
*/
func TestInitAchievementsLoadsTheFixture(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, achievementsFile), []byte(fixtureAchievements), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := InitAchievements(dir); err != nil {
		t.Fatal(err)
	}
	if !Known(22) {
		t.Fatal("the loaded table does not know achievement 22")
	}
}

// fixtureV2 is the v2 shape: unlock level, category, window and name.
const fixtureV2 = "# opensro-achievements-v2 fixture\n" +
	"A\t1\tACHIEVE_NORMAL_ITEM_POTION_HP_01\t1\t0\t1325376000\t2145830400\tHealth Nut\n" +
	"A\t13\tACHIEVE_UNIQUE_MOB_SNAKE_SLAYER\t70\t2\t1325376000\t2145830400\tSnake Slayer\n" +
	"A\t5\tACHIEVE_NORMAL_INVESTMENT_TRADE_01\t20\t0\t1325376000\t2145830400\tFinancier\n" +
	"C\t1\t18\t6\t20\t50528513\n" +
	"C\t13\t26\t10\t1\t1950\n" +
	"C\t5\t12\t21\t10\t0\n"

/*
================
TestParseAchievementsReadsV2Rows

The v2 columns land on the row, each kind is indexed, and an
achievement of a kind v1.150 cannot produce is not advanceable.
================
*/
func TestParseAchievementsReadsV2Rows(t *testing.T) {
	parsed, err := ParseAchievements([]byte(fixtureV2))
	if err != nil {
		t.Fatal(err)
	}
	loaded = parsed
	snake, ok := Get(13)
	if !ok || snake.Name != "Snake Slayer" || snake.UnlockLevel != 70 || snake.Category != 2 {
		t.Fatalf("Get(13) = %+v, %v", snake, ok)
	}
	if snake.Unlocked(69, 1700000000) || !snake.Unlocked(70, 1700000000) || snake.Unlocked(70, 2145830401) {
		t.Fatal("the unlock level or the window does not gate achievement 13")
	}
	if got := ConditionsOfKind(KindItemUseType); len(got) != 1 || got[0].ID != 18 {
		t.Fatalf("item-type conditions = %+v", got)
	}
	if !Advanceable(1) || !Advanceable(13) || Advanceable(5) {
		t.Fatalf("Advanceable = %v/%v/%v, want true/true/false", Advanceable(1), Advanceable(13), Advanceable(5))
	}
	if all := All(); len(all) != 3 || all[0].ID != 1 || all[2].ID != 13 {
		t.Fatalf("All() = %+v", all)
	}
}

/*
================
TestItemTypeMatches

The HP potion detail (TypeID 3/3/1/1) matches an HP potion only; a
255 byte matches any value.
================
*/
func TestItemTypeMatches(t *testing.T) {
	const hpPotion = 0x03030101
	if !ItemTypeMatches(hpPotion, [4]uint8{3, 3, 1, 1}) || ItemTypeMatches(hpPotion, [4]uint8{3, 3, 1, 2}) {
		t.Fatal("the HP potion type does not match exactly")
	}
	if !ItemTypeMatches(0x030301FF, [4]uint8{3, 3, 1, 2}) {
		t.Fatal("a 255 byte does not match any value")
	}
}

/*
================
TestParseAchievementsRefusesBadV2Rows
================
*/
func TestParseAchievementsRefusesBadV2Rows(t *testing.T) {
	for _, body := range []string{
		"A\t1\tA\t0\t0\t0\t1\tN\n",      // unlock level zero
		"A\t1\tA\t1\t9\t0\t1\tN\n",      // category past event
		"A\t1\tA\t1\t0\t5\t1\tN\n",      // window ends before it starts
		"A\t1\tA\nC\t1\t18\t6\t20\t0\n", // item-type condition with no type
		"A\t1\tA\nC\t1\t24\t8\t1\t0\n",  // level condition with no level
	} {
		if _, err := ParseAchievements([]byte(body)); err == nil {
			t.Fatalf("ParseAchievements(%q) succeeded, want refusal", body)
		}
	}
}
