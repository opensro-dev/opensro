/*
===========================================================================

sockets_lend_test.go - what a worn item's socket stones lend (#3911)

The rows are the v1.696 stones' own, as the variant build stages them. None
of the skills is ever learned: each works while the item that holds its stone
is worn and whole.

===========================================================================
*/
package action

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	stoneEvasion   = 36591
	stoneAbsorb    = 36594
	stoneMana      = 36597
	stoneCritical  = 36600
	stoneHealth    = 36614
	stoneHit       = 36617
	stoneGold      = 36583
	stoneHide      = 36746
	stoneDash      = 36749
	stoneHeal      = 36608
	stoneCure      = 36740
	stoneBlock     = 36755
	stoneSkillExp  = 36580
	stoneBerserk   = 36625
	stoneReturn    = 36588
	stoneFreeSpell = 36731
	stoneWeakness  = 36743
	stoneKnockback = 36622
	stoneMask      = 36155
	stoneBagSlot   = 20
	stoneGoldShare = 15
	stoneGoldWeak  = 36628
	stoneGoldFirst = 36581
	stoneWeakShare = 7
	stoneRankShare = 11
	skillColumns   = 118
)

// stoneRows are the columns the stones' skill rows author, by column.
var stoneRows = []map[int]int64{
	{1: stoneEvasion, 2: 925, 8: 1, 14: 300000, 18: 1811939328, 68: 3, 69: 0x63627566, 70: 0x64757261, 71: 10000, 72: 0x6572, 74: 30},
	{1: stoneAbsorb, 2: 926, 8: 1, 14: 600000, 68: 3, 69: 0x63627566, 70: 0x64757261, 71: 12000, 72: 0x6f646172, 73: 15, 74: 99},
	{1: stoneMana, 2: 927, 8: 1, 14: 300000, 18: 1828716544, 68: 3, 69: 0x63627566, 70: 0x64757261, 71: 21000, 72: 0x6d7069, 74: 50},
	{1: stoneCritical, 2: 928, 68: 4, 69: 0x6372, 71: 15},
	{1: stoneHealth, 2: 932, 8: 1, 14: 300000, 18: 1845493760, 68: 3, 69: 0x63627566, 70: 0x64757261, 71: 21000, 72: 0x687069, 74: 50},
	{1: stoneHit, 2: 933, 8: 1, 14: 300000, 18: 1862270976, 68: 3, 69: 0x63627566, 70: 0x64757261, 71: 10000, 72: 0x6872, 74: 30},
	{1: stoneGold, 2: 923, 68: 4, 69: 0x676472, 70: stoneGoldShare, 7: 3},
	{1: stoneGoldWeak, 2: 923, 68: 4, 69: 0x676472, 70: stoneWeakShare, 7: 3},
	{1: stoneGoldFirst, 2: 923, 68: 4, 69: 0x676472, 70: stoneRankShare, 7: 1},
	{1: stoneHide, 2: 1151, 8: 1, 14: 300000, 18: 1929379840, 68: 3, 69: 0x64757261, 70: 60000, 71: 0x68696465, 72: 2, 73: 13, 74: 50, 75: 0x736b63, 76: 12, 77: 10},
	{1: stoneDash, 2: 1152, 8: 2, 14: 30000, 18: 1946157056, 22: 1, 24: 1, 69: 0x74656c65, 70: 500, 71: 160},
	{1: stoneHeal, 2: 930, 8: 1, 14: 300000, 18: 1879048192, 69: 0x6865616c, 71: 85, 74: 0x6e6d68},
	{1: stoneCure, 2: 929, 8: 2, 14: 60000, 18: 1912602624, 26: 1, 69: 0x6375726c, 70: 16832, 71: 95, 72: 13, 73: 0x6e6d66},
	{1: stoneBlock, 2: 1154, 8: 1, 14: 300000, 18: 1979711488, 68: 3, 69: 0x64757261, 70: 20000, 71: 0x6272, 72: 7, 73: 25},
	{1: stoneSkillExp, 2: 922, 68: 4, 69: 0x737069, 70: 15},
	{1: stoneBerserk, 2: 935, 68: 4, 69: 0x68776974, 70: 10},
	{1: stoneReturn, 2: 924, 68: 4, 69: 0x626c6472, 70: 65, 71: 65, 72: 100},
	{1: stoneFreeSpell, 2: 931, 68: 4, 69: 0x6d7372, 70: 35, 71: 100},
	{1: stoneWeakness, 2: 1150, 68: 4, 69: 0x61626e62, 70: 50, 71: 0x63737064, 72: 15000, 73: 20, 74: 13, 75: 3230,
		76: 0x63736d64, 77: 15000, 78: 20, 79: 13, 80: 5167, 81: 0x667a, 82: 262, 83: 20},
	{1: stoneKnockback, 2: 934, 8: 1, 14: 180000, 22: 1, 23: 1, 30: 1, 69: 0x6b62, 70: 80, 71: 50,
		72: 0x656672, 73: 1, 74: 1, 75: 30, 76: 5, 78: 8, 79: 0x617474, 84: 100},
	{1: stoneMask, 2: 1153, 8: 1, 14: 1800000, 18: 1962934272, 22: 1, 23: 1, 29: 1, 33: 1, 69: 0x6d636170, 70: 120, 71: 40764},
}

/*
================
stoneSkills

The rows through the server's own skill reader, with the setting on or off.
================
*/
func stoneSkills(t *testing.T, setting string) *enterworld.TextdataSkills {
	t.Helper()
	t.Setenv(enterworld.EnvSocketAlchemy, setting)
	dir := t.TempDir()
	var table strings.Builder
	for _, columns := range stoneRows {
		fields := make([]string, skillColumns)
		for i := range fields {
			fields[i] = "0"
		}
		fields[0], fields[3], fields[7] = "1", "SKILL_ITEM_ETC_SOCKET_STONE_"+strconv.FormatInt(columns[1], 10), "3"
		fields[4], fields[5] = "stone", "SKILL_ITEM_ETC_SOCKET_STONE"
		fields[34], fields[47], fields[50], fields[51] = "1", "3", "255", "255"
		for column, value := range columns {
			fields[column] = strconv.FormatInt(value, 10)
		}
		table.WriteString(strings.Join(fields, "\t") + "\r\n")
	}
	for name, text := range map[string]string{"skilldata.txt": "skilldata_430000.txt\r\n", "skilldata_430000.txt": table.String()} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return enterworld.NewTextdataSkills(dir)
}

/*
================
stoneFixture

The combat fixture out of battle, its worn sword holding one stone.
================
*/
func stoneFixture(t *testing.T, id uint32) (*Runtime, *fakeClock, *enterworld.Character) {
	t.Helper()
	rt, clock, c, _ := newCombatTestRuntime(t, 100000)
	wearStone(t, rt, c, id)
	return rt, clock, c
}

/*
================
wearStone
================
*/
func wearStone(t *testing.T, rt *Runtime, c *enterworld.Character, id uint32) {
	t.Helper()
	c.BattleUntilMs = 0
	row, ok := stoneSkills(t, "on").SkillByID(id)
	if !ok {
		t.Fatalf("no stone skill %d", id)
	}
	rt.deps.SkillData().(staticSkillSource)[id] = row
	c.MissionInventory[0].Sockets[1] = domain.ItemSocket{Made: true, Stone: 9, Level: 3, Skill: id}
}

/*
================
TestStoneBuffsAreCastWhileWorn

Each timed stone skill starts its effect and its cooldown for the wearer, and
is refused from the bag, from a broken item and without the stone.
================
*/
func TestStoneBuffsAreCastWhileWorn(t *testing.T) {
	states := map[string]func(row *enterworld.InventoryRow){
		"worn":     func(*enterworld.InventoryRow) {},
		"in bag":   func(row *enterworld.InventoryRow) { row.Slot = stoneBagSlot },
		"broken":   func(row *enterworld.InventoryRow) { row.Durability = 0 },
		"no stone": func(row *enterworld.InventoryRow) { row.Sockets[1] = domain.ItemSocket{Made: true} },
	}
	for _, id := range []uint32{stoneEvasion, stoneAbsorb, stoneMana, stoneHealth, stoneHit, stoneHide, stoneBlock} {
		for state, change := range states {
			t.Run(strconv.Itoa(int(id))+"/"+state, func(t *testing.T) {
				rt, clock, c := stoneFixture(t, id)
				change(&c.MissionInventory[0])
				skill, _ := rt.deps.SkillData().SkillByID(id)
				result := castSelf(rt, c, id)
				effects := rt.effects.Snapshot(testDivision, c.Name)
				if state != "worn" {
					if len(effects) != 0 || len(result.Broadcast) != 0 || len(c.OffensiveSkillCooldowns) != 0 {
						t.Fatalf("cast without the skill: %+v", result)
					}
					return
				}
				if len(effects) != 1 || effects[0].ExpiresAtMs != clock.NowMs()+int64(skill.EffectDurationMs) {
					t.Fatalf("effects %+v after %+v", effects, result)
				}
				if c.OffensiveSkillCooldowns[skill.Group] != clock.NowMs()+int64(skill.CoolTimeMs) {
					t.Fatalf("cooldowns %+v", c.OffensiveSkillCooldowns)
				}
				rows := enterworld.RemainingSkillCooldowns(rt.deps.SkillData(), c, clock.NowMs())
				if len(rows) != 1 || rows[0].Skill != id {
					t.Fatalf("entry cooldowns %+v", rows)
				}
				if again := castSelf(rt, c, id); len(again.Broadcast) != 0 {
					t.Fatalf("a second cast inside the cooldown: %+v", again)
				}
			})
		}
	}
}

/*
================
TestStoneHealthBuffRaisesTheMaximum
================
*/
func TestStoneHealthBuffRaisesTheMaximum(t *testing.T) {
	rt, _, c := stoneFixture(t, stoneHealth)
	before, err := rt.PlayerBaseStats(testDivision, c)
	if err != nil {
		t.Fatal(err)
	}
	castSelf(rt, c, stoneHealth)
	after, err := rt.PlayerBaseStats(testDivision, c)
	if err != nil || after.MaxHP != before.MaxHP*3/2 {
		t.Fatalf("maximum HP %d, was %d (%v)", after.MaxHP, before.MaxHP, err)
	}
}

/*
================
TestStoneDashNeedsTheWornStone
================
*/
func TestStoneDashNeedsTheWornStone(t *testing.T) {
	for _, worn := range []bool{true, false} {
		rt, clock, c := stoneFixture(t, stoneDash)
		if !worn {
			c.MissionInventory[0].Sockets[1] = domain.ItemSocket{Made: true}
		}
		rt.ConstrainMovement = func(_ string, _, to simulation.Spawn) (simulation.Spawn, *simulation.MoveError) {
			return to, nil
		}
		key := simulation.WorldKey(testDivision, c.Name)
		before := rt.liveSpawn(key, c, clock.NowMs())
		request := wire.SkillAction{ActionId: stoneDash, HasGroundTarget: true, Region: before.RegionID,
			GroundX: uint16(before.X + 500), GroundY: uint16(before.Y), GroundZ: uint16(before.Z)}
		result := rt.HandleTargetInteract(testDivision, c, request.Encode())
		if moved := rt.liveSpawn(key, c, clock.NowMs()) != before; moved != worn {
			t.Fatalf("worn %v, moved %v: %+v", worn, moved, result)
		}
	}
}

/*
================
TestStonePassivesFollowTheItem

The same character read worn, taken off and worn again: no cached answer may
outlive the item.
================
*/
func TestStonePassivesFollowTheItem(t *testing.T) {
	rt, _, c := stoneFixture(t, stoneCritical)
	critical := func() float64 {
		stats, _, err := rt.playerCombatStats(testDivision, c)
		if err != nil {
			t.Fatal(err)
		}
		return stats.CriticalRate
	}
	sockets := c.MissionInventory[0].Sockets
	c.MissionInventory[0].Sockets = domain.ItemSockets{}
	base := critical()
	c.MissionInventory[0].Sockets = sockets
	if got := critical(); base <= 0 || got <= base*1.149 || got >= base*1.151 {
		t.Fatalf("critical %v with the stone, %v without", got, base)
	}
	c.MissionInventory[0].Sockets = domain.ItemSockets{}
	if got := critical(); got != base {
		t.Fatalf("critical %v after the stone left, want %v", got, base)
	}
}

/*
================
TestStoneGoldIsNotPaidForUniques
================
*/
func TestStoneGoldIsNotPaidForUniques(t *testing.T) {
	rt, _, c := stoneFixture(t, stoneGold)
	for unique, want := range map[bool]uint32{false: 100 + stoneGoldShare, true: 100} {
		drops := []grounditem.Item{{GoldAmount: 100}}
		rt.applyMonsterGoldBonus(testDivision, c, unique, drops)
		if drops[0].GoldAmount != want {
			t.Errorf("unique %v: %d gold, want %d", unique, drops[0].GoldAmount, want)
		}
	}
}

/*
================
TestStoneGoldPaysTheHighestOnce

Two gold stones in either order pay what the stronger pays alone: the better
grade at the same level, and the better grade at a lower level.
================
*/
func TestStoneGoldPaysTheHighestOnce(t *testing.T) {
	for _, stronger := range []uint32{stoneGold, stoneGoldFirst} {
		rt, _, c := stoneFixture(t, stronger)
		row, _ := stoneSkills(t, "on").SkillByID(stoneGoldWeak)
		rt.deps.SkillData().(staticSkillSource)[stoneGoldWeak] = row
		paid := func(unique bool, first, second uint32) uint32 {
			c.MissionInventory[0].Sockets = domain.ItemSockets{
				{Made: true, Stone: 9, Level: 3, Skill: first}, {Made: true, Stone: 10, Level: 3, Skill: second}}
			drops := []grounditem.Item{{GoldAmount: 100}}
			rt.applyMonsterGoldBonus(testDivision, c, unique, drops)
			return drops[0].GoldAmount
		}
		alone, weak := paid(false, stronger, 0), paid(false, stoneGoldWeak, 0)
		if weak != 100+stoneWeakShare || alone <= weak {
			t.Fatalf("alone: %d and %d gold", alone, weak)
		}
		for _, order := range [][2]uint32{{stoneGoldWeak, stronger}, {stronger, stoneGoldWeak}} {
			if got := paid(false, order[0], order[1]); got != alone {
				t.Errorf("%v: %d gold, want %d", order, got, alone)
			}
			if got := paid(true, order[0], order[1]); got != 100 {
				t.Errorf("%v: %d gold for a unique", order, got)
			}
		}
	}
}

/*
================
TestStonesLendNothingWithTheSettingOff

A saved, worn stone over a build that still has its skill: off gives nothing
and keeps the stone, on again gives it back.
================
*/
func TestStonesLendNothingWithTheSettingOff(t *testing.T) {
	for _, setting := range []string{"off", "", "on"} {
		lends := setting == "on"
		for _, id := range []uint32{stoneEvasion, stoneGold} {
			rt, _, c := stoneFixture(t, id)
			known := rt.deps.SkillData().(staticSkillSource)
			delete(known, id)
			if row, ok := stoneSkills(t, setting).SkillByID(id); ok {
				known[id] = row
			}
			saved := c.MissionInventory[0].Sockets
			drops := []grounditem.Item{{GoldAmount: 100}}
			rt.applyMonsterGoldBonus(testDivision, c, false, drops)
			if paid := drops[0].GoldAmount != 100; paid != (lends && id == stoneGold) {
				t.Errorf("%q, stone %d: %d gold", setting, id, drops[0].GoldAmount)
			}
			castSelf(rt, c, id)
			if cast := len(rt.effects.Snapshot(testDivision, c.Name)) != 0; cast != (lends && id == stoneEvasion) {
				t.Errorf("%q, stone %d: cast %v", setting, id, cast)
			}
			if c.MissionInventory[0].Sockets != saved {
				t.Errorf("%q changed the sockets", setting)
			}
		}
	}
}

/*
================
TestStoneHealsAShareOfTheMaximum
================
*/
func TestStoneHealsAShareOfTheMaximum(t *testing.T) {
	for _, worn := range []bool{true, false} {
		rt, clock, c := stoneFixture(t, stoneHeal)
		if !worn {
			c.MissionInventory[0].Slot = stoneBagSlot
		}
		stats, err := rt.PlayerBaseStats(testDivision, c)
		if err != nil {
			t.Fatal(err)
		}
		hurt := int64(1)
		c.CurrentHP = &hurt
		castSelf(rt, c, stoneHeal)
		want := int64(1)
		if worn {
			want += int64(stats.MaxHP) * 85 / 100
		}
		if *c.CurrentHP != want {
			t.Errorf("worn %v: %d HP of %d, want %d", worn, *c.CurrentHP, stats.MaxHP, want)
		}
		if _, cooling := c.OffensiveSkillCooldowns[930]; cooling != worn {
			t.Errorf("worn %v: cooldowns %+v at %d", worn, c.OffensiveSkillCooldowns, clock.NowMs())
		}
	}
}

/*
================
TestStoneCuresWhileStunned

The stone names slow, sleep, root and stun: each is cured when the roll
passes, stun and sleep included, though they stop every other skill. A poison
stays, and a failed roll cures nothing.
================
*/
func TestStoneCuresWhileStunned(t *testing.T) {
	cases := []struct {
		status abnormal.Status
		roll   uint32
		cured  bool
	}{
		{abnormal.Stun, 0, true}, {abnormal.Sleep, 0, true}, {abnormal.Root, 0, true}, {abnormal.Slow, 0, true},
		{abnormal.Stun, 99, false}, {abnormal.Poison, 0, false},
	}
	for _, tc := range cases {
		rt, clock, c, source := newCombatTestRuntime(t, 100000)
		wearStone(t, rt, c, stoneCure)
		record := abnormal.Record{Status: tc.status, Level: 1, Grade: 1, DurationMs: 10000, SourceGID: source.Gid}
		rt.deps.Update(c, "test-status", func() bool {
			rt.applyPlayerAbnormalInDoor(testDivision, c, true, []abnormal.Record{record}, clock.NowMs())
			return true
		})
		active := func() bool {
			block := rt.playerAbnormal(testDivision, c.Name)
			return block != nil && block.Slots[tc.status].Active
		}
		if !active() {
			t.Fatalf("status %d did not land", tc.status)
		}
		if len(c.OffensiveSkillCooldowns) != 0 {
			t.Fatal("cooling before the cast")
		}
		rt.CombatRoll = func() (uint32, error) { return tc.roll, nil }
		result := castSelf(rt, c, stoneCure)
		if active() == tc.cured {
			t.Errorf("status %d, roll %d: cured %v after %+v", tc.status, tc.roll, !tc.cured, result)
		}
	}
}

/*
================
TestStoneCureIsRefusedWhilePetrified

The stone curse is no freeze, sleep or stun: it stops the freedom stone too,
which cures nothing and starts no cooldown, also with a stun beside it.
================
*/
func TestStoneCureIsRefusedWhilePetrified(t *testing.T) {
	rt, clock, c, source := newCombatTestRuntime(t, 100000)
	wearStone(t, rt, c, stoneCure)
	held := []abnormal.Status{abnormal.Petrify, abnormal.Stun}
	rt.deps.Update(c, "test-status", func() bool {
		for _, status := range held {
			record := abnormal.Record{Status: status, Level: 1, Grade: 1, DurationMs: 10000, SourceGID: source.Gid}
			rt.applyPlayerAbnormalInDoor(testDivision, c, true, []abnormal.Record{record}, clock.NowMs())
		}
		return true
	})
	rt.CombatRoll = func() (uint32, error) { return 0, nil }
	mp := int64(1000)
	c.CurrentMP = testInt64(mp)
	castSelf(rt, c, stoneCure)
	block := rt.playerAbnormal(testDivision, c.Name)
	for _, status := range held {
		if block == nil || !block.Slots[status].Active {
			t.Errorf("status %d is gone", status)
		}
	}
	if len(c.OffensiveSkillCooldowns) != 0 || len(c.SharedSkillCooldowns) != 0 || *c.CurrentMP != mp {
		t.Errorf("a refused cast cost something: cooldowns %+v %+v, MP %d of %d",
			c.OffensiveSkillCooldowns, c.SharedSkillCooldowns, *c.CurrentMP, mp)
	}
}

/*
================
TestStoneHealWaitsOutAStun

Only the freedom stone is usable while stunned: the healing stone is refused,
heals nothing and starts no cooldown.
================
*/
func TestStoneHealWaitsOutAStun(t *testing.T) {
	rt, clock, c, source := newCombatTestRuntime(t, 100000)
	wearStone(t, rt, c, stoneHeal)
	hurt := int64(1)
	c.CurrentHP = &hurt
	record := abnormal.Record{Status: abnormal.Stun, Level: 1, Grade: 1, DurationMs: 10000, SourceGID: source.Gid}
	rt.deps.Update(c, "test-status", func() bool {
		rt.applyPlayerAbnormalInDoor(testDivision, c, true, []abnormal.Record{record}, clock.NowMs())
		return true
	})
	castSelf(rt, c, stoneHeal)
	if *c.CurrentHP != 1 || len(c.OffensiveSkillCooldowns) != 0 {
		t.Errorf("healed while stunned: %d HP, cooldowns %+v", *c.CurrentHP, c.OffensiveSkillCooldowns)
	}
}

/*
================
TestStoneBlockRaisesTheBlockRate
================
*/
func TestStoneBlockRaisesTheBlockRate(t *testing.T) {
	rt, _, c := stoneFixture(t, stoneBlock)
	castSelf(rt, c, stoneBlock)
	stats, _, err := rt.playerCombatStats(testDivision, c)
	if err != nil {
		t.Fatal(err)
	}
	for _, write := range combat.BlockRateWrites(7, 25) {
		if got, _ := stats.Param(write.Parameter); got != 25 {
			t.Errorf("block parameter %#x is %v, want 25", write.Parameter, got)
		}
	}
}

/*
================
TestStoneSkillExpAndBerserkFollowTheItem
================
*/
func TestStoneSkillExpAndBerserkFollowTheItem(t *testing.T) {
	for _, worn := range []bool{true, false} {
		rt, _, c := stoneFixture(t, stoneSkillExp)
		wantExp := int64(150)
		if !worn {
			c.MissionInventory[0].Durability, wantExp = 0, 0
		}
		if got := rt.socketSkillExpBonus(c, 1000); got != wantExp {
			t.Errorf("worn %v: %d skill experience more, want %d", worn, got, wantExp)
		}

		rt, clock, c := stoneFixture(t, stoneBerserk)
		c.BerserkPoints = 5
		wantMs := int64(70_000)
		if !worn {
			c.MissionInventory[0].Durability, wantMs = 0, 60_000
		}
		rt.HandleBerserk(testDivision, c, []byte{1})
		if got := c.BerserkUntilMs - clock.NowMs(); got != wantMs {
			t.Errorf("worn %v: Berserk of %d ms, want %d", worn, got, wantMs)
		}
	}
}
