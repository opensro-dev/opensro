/*
===========================================================================
gacha_audit.go - identify new tickets and link play to actual settlement
===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/world/monster"
)

// issueGachaCards is restricted to grant planners that leave existing
// tickets in their original slots. Never stamp storage moves or old cards.
func (rt *Runtime) issueGachaCards(c *domain.Character, before, after []domain.InventoryRow, source string) {
	if rt.NoteGachaInDoor == nil {
		return
	}
	for i := range after {
		row := &after[i]
		if row.Codename != gacha.CardCodename || row.RecordID != 0 || row.StackCount != 1 {
			continue
		}
		if ticketInSlot(before, row.Slot) {
			continue
		}
		row.RecordID = rt.NoteGachaInDoor(c, domain.GachaEvent{Stage: domain.GachaIssue, Source: source})
	}
}

func ticketInSlot(rows []domain.InventoryRow, slot int64) bool {
	for _, row := range rows {
		if row.Slot == slot && row.Codename == gacha.CardCodename {
			return true
		}
	}
	return false
}

/*
================
addRewardGround

Use the defeated monster's snapshot. A later lookup by runtime GID
could find a replacement. Only a published ticket gets a drop fact.
================
*/
func (rt *Runtime) addRewardGround(division string, c *domain.Character, defeated *monster.Instance, item grounditem.Item) grounditem.Item {
	gid := defeated.Gid
	if !item.UniqueGacha || rt.NoteGachaInDoor == nil || rt.ReserveGachaDropInDoor == nil {
		return rt.addMonsterGround(division, gid, item)
	}
	item.RecordID = rt.ReserveGachaDropInDoor()
	spawned := rt.addMonsterGround(division, gid, item)
	if spawned.Gid != 0 && spawned.RecordID != 0 {
		rt.NoteGachaInDoor(c, domain.GachaEvent{
			CardID: spawned.RecordID, Stage: domain.GachaDrop, Source: domain.GachaUnique,
			TargetRef: defeated.Ref.RefObjID, Target: defeated.Ref.Codename,
		})
	}
	return spawned
}

// The ledger accepts only the first pickup backed by that exact drop.
func (rt *Runtime) issueGroundGacha(c *domain.Character, item grounditem.Item) {
	if item.RecordID < domain.ItemRecordBase || item.Codename != gacha.CardCodename || rt.NoteGachaInDoor == nil {
		return
	}
	rt.NoteGachaInDoor(c, domain.GachaEvent{CardID: item.RecordID, Stage: domain.GachaIssue, Source: domain.GachaUnique})
}

func (rt *Runtime) gachaItemName(id uint32) string {
	ref, ok := rt.deps.ItemReferences().ItemRefByID(id)
	if !ok || ref == nil {
		return ""
	}
	return ref.Codename
}

// Record both the chosen target and the actual voucher, including losses.
func (rt *Runtime) recordGachaRoll(c *domain.Character, id uint64, entry uint32, target, prize gacha.Prize, win bool) uint64 {
	if rt.NoteGachaInDoor == nil {
		return id
	}
	return rt.NoteGachaInDoor(c, domain.GachaEvent{
		Stage: domain.GachaRoll, CardID: id, EntryID: entry, TargetRef: target.RewardRefObjID,
		Target: rt.gachaItemName(target.RewardRefObjID), Threshold: target.ChancePer10000,
		WinChance: GachaWinChance(target.ChancePer10000), Won: win,
		RewardRef: prize.RewardRefObjID, Reward: rt.gachaItemName(prize.RewardRefObjID), Quantity: prize.Quantity,
	})
}

func (rt *Runtime) recordGachaRedemption(c *domain.Character, row domain.InventoryRow, ref uint32, name string, count uint32) {
	if rt.NoteGachaInDoor == nil {
		return
	}
	rt.NoteGachaInDoor(c, domain.GachaEvent{
		Stage: domain.GachaRedeem, CardID: row.RecordID, Won: row.RefObjID == rt.GachaCatalog.WinCard.RefObjID,
		RewardRef: ref, Reward: name, Quantity: count,
	})
}
