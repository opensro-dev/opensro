/*
===========================================================================

sockets_mask_test.go - the transformation stone (#3911)

Its skill is the Rogue's Monster Mask lent by a worn item: the same capture
of a corpse, into the stone's own mask item.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
)

const (
	stoneMaskItem     = 40764
	stoneMaskCodename = "ITEM_ETC_TRANS_MONSTER_SOCKET_STONE"
	stoneMaskLevel    = 120
)

/*
================
stoneMaskFixture

The corpse fixture with the stone in the worn sword and its mask item known.
================
*/
func stoneMaskFixture(t *testing.T, level uint8) (*Runtime, *fakeClock, *enterworld.Character, monster.Instance) {
	t.Helper()
	rt, clock, c, corpse := corpseFixture(t, true, func(r *monster.MonsterRef) { r.Level = level })
	wearStone(t, rt, c, stoneMask)
	items := rt.deps.ItemReferences().(staticItemSource)
	mask := *items["ITEM_ETC_TRANS_MONSTER"]
	mask.RefObjID, mask.Codename = stoneMaskItem, stoneMaskCodename
	items[stoneMaskCodename] = &mask
	return rt, clock, c, corpse
}

/*
================
castStoneMask
================
*/
func castStoneMask(rt *Runtime, c *enterworld.Character, gid uint32) OpResult {
	return rt.HandleTargetInteract(testDivision, c, wire.SkillAction{ActionId: stoneMask, HasTarget: true, TargetGid: gid}.Encode())
}

/*
================
TestTransformationStoneFillsItsMask

One mask that holds the monster, and none inside the 30 minutes after it.
================
*/
func TestTransformationStoneFillsItsMask(t *testing.T) {
	rt, clock, c, corpse := stoneMaskFixture(t, stoneMaskLevel)
	result := castStoneMask(rt, c, corpse.Gid)
	drops := rt.CharacterGroundItems(testDivision, c)
	if len(drops) != 1 || drops[0].RefObjID != stoneMaskItem || drops[0].Data != corpse.Ref.RefObjID ||
		drops[0].OwnerJID != enterworld.ObjectIDForCharacter(c) {
		t.Fatalf("mask %+v after %+v", drops, result)
	}
	skill, _ := rt.deps.SkillData().SkillByID(stoneMask)
	if c.OffensiveSkillCooldowns[skill.Group] != clock.NowMs()+int64(skill.CoolTimeMs) || skill.CoolTimeMs == 0 {
		t.Fatalf("cooldowns %+v", c.OffensiveSkillCooldowns)
	}
	castStoneMask(rt, c, corpse.Gid)
	if drops := rt.CharacterGroundItems(testDivision, c); len(drops) != 1 {
		t.Fatalf("a second mask inside the cooldown: %+v", drops)
	}
}

/*
================
TestTransformationStoneRefusals
================
*/
func TestTransformationStoneRefusals(t *testing.T) {
	cases := map[string]struct {
		level  uint8
		change func(row *enterworld.InventoryRow)
	}{
		"monster above the stone's level": {stoneMaskLevel + 1, func(*enterworld.InventoryRow) {}},
		"item in the bag":                 {stoneMaskLevel, func(row *enterworld.InventoryRow) { row.Slot = stoneBagSlot }},
		"broken item":                     {stoneMaskLevel, func(row *enterworld.InventoryRow) { row.Durability = 0 }},
		"stone removed":                   {stoneMaskLevel, func(row *enterworld.InventoryRow) { row.Sockets[1] = domain.ItemSocket{Made: true} }},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			rt, _, c, corpse := stoneMaskFixture(t, tc.level)
			tc.change(&c.MissionInventory[0])
			castStoneMask(rt, c, corpse.Gid)
			if drops := rt.CharacterGroundItems(testDivision, c); len(drops) != 0 || len(c.OffensiveSkillCooldowns) != 0 {
				t.Fatalf("mask %+v, cooldowns %+v", drops, c.OffensiveSkillCooldowns)
			}
		})
	}
}
