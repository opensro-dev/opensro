/*
===========================================================================

magicpop.go - the prizes a Gacha Card can win on each Magic Pop machine

The odds are for the selected prize. The consolation draw is a separate
roll on the machine's waste pool.

===========================================================================
*/
package catalogue

import (
	"fmt"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/gacha"
)

/*
================
MagicPopPool
================
*/
type MagicPopPool struct {
	CardItemID uint32            `json:"cardItemId"`
	Machines   []MagicPopMachine `json:"machines"`
}

/*
================
MagicPopMachine
================
*/
type MagicPopMachine struct {
	NpcID  uint32          `json:"npcId"`
	Prizes []MagicPopPrize `json:"prizes"`
}

/*
================
MagicPopPrize
================
*/
type MagicPopPrize struct {
	EntryID   uint32  `json:"entryId"`
	ItemID    uint32  `json:"itemId"`
	Quantity  uint32  `json:"quantity"`
	Level     int     `json:"level,omitempty" doc:"The item's required level."`
	Plus      uint8   `json:"plus,omitempty" doc:"Enhancement specified by the prize row."`
	Seal      string  `json:"seal,omitempty" doc:"Seal tier of the prize, when sealed."`
	WinChance float64 `json:"winChance" doc:"Probability from 0 to 1 of winning when this entry is selected and one Gacha Card is played."`
}

/*
================
BuildMagicPop
================
*/
func BuildMagicPop(dir string, items *enterworld.TextdataItems, levelCap int64) (*MagicPopPool, error) {
	catalog, _, err := action.LoadGachaCatalog(dir, items)
	if err != nil {
		return nil, err
	}
	pool := &MagicPopPool{CardItemID: catalog.Card.RefObjID, Machines: []MagicPopMachine{}}
	for _, npc := range catalog.Npcs() {
		prizes, err := magicPopPrizes(catalog.VisiblePrizes(npc), items, levelCap)
		if err != nil {
			return nil, err
		}
		pool.Machines = append(pool.Machines, MagicPopMachine{NpcID: npc, Prizes: prizes})
	}
	return pool, nil
}

/*
================
magicPopPrizes
================
*/
func magicPopPrizes(prizes []gacha.Prize, items *enterworld.TextdataItems, levelCap int64) ([]MagicPopPrize, error) {
	rows := make([]MagicPopPrize, 0, len(prizes))
	for _, prize := range prizes {
		if int64(prize.MinLevelCap) > levelCap {
			continue
		}
		ref, ok := items.ItemRefByID(prize.RewardRefObjID)
		if !ok {
			return nil, fmt.Errorf("magic pop entry %d: missing prize item %d", prize.EntryID, prize.RewardRefObjID)
		}
		rows = append(rows, magicPopPrize(prize, ref))
	}
	return rows, nil
}

/*
================
magicPopPrize
================
*/
func magicPopPrize(prize gacha.Prize, ref *enterworld.ItemRef) MagicPopPrize {
	row := MagicPopPrize{
		EntryID: prize.EntryID, ItemID: prize.RewardRefObjID, Quantity: prize.Quantity,
		Level: itemLevel(ref), WinChance: action.GachaWinChance(prize.ChancePer10000),
	}
	row.Plus, _ = prize.Spec.Plus()
	if tier, sealed := enterworld.EquipmentSeal(ref); sealed {
		row.Seal = sealNames[tier]
	}
	return row
}
