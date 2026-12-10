/*
===========================================================================

achievement_sources_test.go - the achievement sources and the tick
drain: gold, item use, level, match wins, the unlock gate, and what a
completion pays and prints (#6176)

===========================================================================
*/
package action

import (
	"bytes"
	"os"
	"path/filepath"

	"testing"

	"opensro.online/server/internal/game/achievement"
	"opensro.online/server/internal/game/item/wire"
)

// fixtureSourceAchievements is a v2 table over the source kinds: gold
// gained (100), gold spent (100), an HP potion used twice, level 2, one
// arena win, and a kill achievement locked until level 70.
const fixtureSourceAchievements = "# opensro-achievements-v2 fixture\n" +
	"A\t4\tACHIEVE_NORMAL_GOLD_GAIN_01\t1\t0\t0\t4102444800\tScrooge\n" +
	"A\t3\tACHIEVE_NORMAL_GOLD_USE_01\t1\t0\t0\t4102444800\tBig Spender\n" +
	"A\t1\tACHIEVE_NORMAL_ITEM_POTION_HP_01\t1\t0\t0\t4102444800\tHealth Nut\n" +
	"A\t11\tACHIEVE_NORMAL_LEVEL_120\t1\t0\t0\t4102444800\tJupiter's Warrior\n" +
	"A\t23\tACHIEVE_MATCH_BATTLEARENA_01\t1\t3\t0\t4102444800\tHotshot\n" +
	"A\t13\tACHIEVE_UNIQUE_MOB_SNAKE_SLAYER\t70\t2\t0\t4102444800\tSnake Slayer\n" +
	"C\t4\t2\t0\t100\t0\n" +
	"C\t3\t1\t1\t100\t0\n" +
	"C\t1\t18\t6\t2\t50528513\n" +
	"C\t11\t24\t8\t1\t2\n" +
	"C\t23\t3\t17\t1\t0\n" +
	"C\t13\t26\t10\t1\t1950\n"

// The HP potion's type-flag word (TypeID 3/3/1/1).
const fixtureHpPotionWord = 0x08EC

/*
==================
initSourceAchievements
==================
*/
func initSourceAchievements(t *testing.T) {
	t.Helper()
	initFixtureTitles(t)
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "achievements.txt"), []byte(fixtureSourceAchievements), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := achievement.InitAchievements(dir); err != nil {
		t.Fatal(err)
	}
}

/*
==================
TestAchievementGoldCountsMintsOnly

A mint counts as gold acquired; a transfer and a staff grant count
nothing. The completion pays its tier's honor once and prints the
later client's completion line.
==================
*/
func TestAchievementGoldCountsMintsOnly(t *testing.T) {
	initSourceAchievements(t)
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())
	awards := &fakeHonorAwards{rewards: map[string]int64{"achievement-2": 10}}
	rt.HonorAwards = awards
	var delivered []wire.Frame
	rt.PushCharacterFrames = func(_, _ string, frames []wire.Frame) { delivered = append(delivered, frames...) }

	rt.NoteGoldChange(testDivision, c.ID, "exchange", 500)
	rt.NoteGoldChange(testDivision, c.ID, "gm_grant", 500)
	rt.NoteGoldChange(testDivision, c.ID, "monster_gold", 60)
	rt.drainAchievements(1_000)
	if got := c.AchievementProgressFor(2); got != 60 {
		t.Fatalf("gold progress = %d, want only the 60 minted", got)
	}
	rt.NoteGoldChange(testDivision, c.ID, "npc_sale", 70)
	rt.drainAchievements(2_000)
	if !c.AchievementCompleted(4) {
		t.Fatal("130 minted gold did not complete the 100-gold achievement")
	}
	if len(awards.awards) != 1 || awards.awards[0].Source != "achievement-2" || awards.awards[0].Points != 10 {
		t.Fatalf("honor = %+v, want one tier-2 award of 10", awards.awards)
	}
	if !deliveredNotice(delivered, "The [Scrooge] achievement has been completed.") {
		t.Fatal("the completion line was not pushed")
	}
	if !deliveredOpcode(delivered, achievement.OpAchievementWindowSnapshot) {
		t.Fatal("the completion did not push the page snapshot")
	}
}

/*
==================
TestAchievementBuybackUndoesTheSale

A buy-back is no gold spent and takes its price back off gold
acquired, never below zero: selling and buying back fills neither
counter. A shop purchase is gold spent.
==================
*/
func TestAchievementBuybackUndoesTheSale(t *testing.T) {
	initSourceAchievements(t)
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())

	rt.NoteGoldChange(testDivision, c.ID, "npc_sale", 70)
	rt.NoteGoldChange(testDivision, c.ID, "buyback", -70)
	rt.NoteGoldChange(testDivision, c.ID, "buyback", -50)
	rt.drainAchievements(1_000)
	if gained, spent := c.AchievementProgressFor(2), c.AchievementProgressFor(1); gained != 0 || spent != 0 {
		t.Fatalf("after a sale and its buy-back: acquired %d, spent %d, want 0 and 0", gained, spent)
	}
	rt.NoteGoldChange(testDivision, c.ID, "shop_buy", -30)
	rt.drainAchievements(2_000)
	if got := c.AchievementProgressFor(1); got != 30 {
		t.Fatalf("a shop purchase spent %d, want 30", got)
	}
}

/*
==================
TestAchievementItemUseCountsTheUsedType

A successful use of an HP potion counts toward the HP potion
condition; a refused use and another type count nothing.
==================
*/
func TestAchievementItemUseCountsTheUsedType(t *testing.T) {
	initSourceAchievements(t)
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())
	success := OpResult{Frames: []wire.Frame{{Opcode: wire.OpItemUseResponse, Payload: wire.EncodeItemUseSuccess(13, 4, fixtureHpPotionWord)}}}
	mpPotion := OpResult{Frames: []wire.Frame{{Opcode: wire.OpItemUseResponse, Payload: wire.EncodeItemUseSuccess(13, 4, wire.PackTypeFlags(3, 3, 1, 2))}}}

	rt.noteItemUseAchievement(testDivision, c, success)
	rt.noteItemUseAchievement(testDivision, c, mpPotion)
	rt.noteItemUseAchievement(testDivision, c, itemUseFailure(wire.ErrCodeInvalidRequest))
	rt.drainAchievements(1_000)
	if got := c.AchievementProgressFor(18); got != 1 {
		t.Fatalf("HP potion progress = %d, want 1", got)
	}
	rt.noteItemUseAchievement(testDivision, c, success)
	rt.drainAchievements(2_000)
	if !c.AchievementCompleted(1) {
		t.Fatal("two HP potions did not complete the achievement")
	}
}

/*
==================
TestAchievementLevelAndWinsAndTheUnlockGate

The level condition is met once the level reaches it; a match counts
only when won; a kill before the unlock level counts nothing.
==================
*/
func TestAchievementLevelAndWinsAndTheUnlockGate(t *testing.T) {
	initSourceAchievements(t)
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())

	rt.noteMatchWinAchievement(testDivision, c, achievement.KindWinBattleArena, false)
	rt.NoteLevelAchievements(testDivision, c)
	rt.drainAchievements(1_000)
	if c.AchievementCompleted(23) || c.AchievementCompleted(11) {
		t.Fatal("a lost match or a level below the condition completed")
	}
	*c.Level = 2
	rt.noteMatchWinAchievement(testDivision, c, achievement.KindWinBattleArena, true)
	rt.NoteLevelAchievements(testDivision, c)
	rt.drainAchievements(2_000)
	if !c.AchievementCompleted(23) || !c.AchievementCompleted(11) {
		t.Fatal("the won match or the reached level did not complete")
	}

	rt.trackAchievementKills(testDivision, &monsterSettlement{achievementKills: []achievementKill{{killer: c, monsterRefObjID: 1950, nowMs: 3_000}}})
	if c.AchievementProgressFor(26) != 0 {
		t.Fatal("a kill below the unlock level counted")
	}
}

/*
==================
deliveredNotice

Whether a pushed notification frame carries the text.
==================
*/
func deliveredNotice(frames []wire.Frame, text string) bool {
	want := wire.NotificationFrame(text)
	for _, frame := range frames {
		if frame.Opcode == want.Opcode && bytes.Equal(frame.Payload, want.Payload) {
			return true
		}
	}
	return false
}

/*
==================
deliveredOpcode
==================
*/
func deliveredOpcode(frames []wire.Frame, opcode uint16) bool {
	for _, frame := range frames {
		if frame.Opcode == opcode {
			return true
		}
	}
	return false
}
