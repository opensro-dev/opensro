/*
===========================================================================

cosrecord.go - owner-private companion records

Character references select the native wire grammar. Riding horses omit the
persistent death word; pet records additionally carry progression and slot.

===========================================================================
*/
package enterworld

import (
	"fmt"
	"strconv"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/caravan"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
NativeTransportBagCapacity

The capacity byte a transport's 0x3158 record carries when its owner is
ownerLevel: not the row's authored size but the owner's-level size
(caravan.TransportBagPlaces, #4490 U11-01). The row's rarity is the low
nibble of its monster-type parameter word, the read caravanCargoValue
already makes; the v1.150 transport rows carry rarity 0 there, so the
class falls back to the row's authored run. goldMinimum is the owner's
level gold minimum (the withdrawal gold basis). A row authoring no bag
sizes to 0.
================
*/
func NativeTransportBagCapacity(ref *CharacterRef, goldMinimum int64) uint8 {
	if ref == nil || ref.InventoryCapacity == 0 {
		return 0
	}
	classRun := ref.transportClassRun
	if classRun == 0 {
		classRun = ref.RunSpeed
	}
	return uint8(caravan.TransportBagPlaces(
		uint8(ref.Parameters.MonsterType&0x0f), int64(classRun), isMallTransport(ref),
		goldMinimum, int(ref.InventoryCapacity)))
}

/*
================
BuildCOSRecord

Client 830EC0 selects the grammar from characterdata. The record and world actor
must describe the same canonical companion before either is published. Band 6
is the captured quest companion: the plain grammar, no trailing dead word (the
client's mirror of 830EC0 reads none for bands 1, 5 and 6).
================
*/
func BuildCOSRecord(cos *CharacterCOS, ref *CharacterRef, items ItemRefSource) ([]byte, error) {
	if cos == nil || ref == nil || cos.RefObjID != ref.RefObjID || cos.GID == 0 || ref.TidWord&0x7fe != 0x1c6 {
		return nil, fmt.Errorf("invalid COS record identity")
	}
	band := ref.TidWord >> 11
	if band < 1 || band > 6 || len([]byte(cos.Name)) > 65535 {
		return nil, fmt.Errorf("unsupported COS record family or name")
	}
	w := wire.NewWriter(64).U32(cos.GID).U32(cos.RefObjID).U32(cos.CurrentHP).U32(cos.CurrentMP)
	if band == 3 {
		w.U64(cos.Experience).U8(cos.Level).U16(cos.Satiety)
	}
	if band == 3 || band == 4 {
		w.U32(cos.CommandMode).U16(uint16(len([]byte(cos.Name)))).Bytes([]byte(cos.Name))
	}
	if err := writeCOSContainer(w, cos.Container, items); err != nil {
		return nil, err
	}
	dead := uint32(0)
	if cos.CurrentHP == 0 {
		dead = 1
	}
	if band != 1 && band != 5 && band != 6 {
		w.U32(dead)
	}
	if band == 3 || band == 4 {
		w.U8(cos.InventorySlot)
	}
	return w.Payload(), nil
}

/*
================
catalogedCOSRows

The bag rows whose item the catalogue still names. A row the catalogue
dropped (live 12-06: the siege-engine scrolls left the published data
with #5552 while bags still held them) stays on the record untouched and
is left off the wire, as the main inventory does; refusing it refused the
owner's whole world entry with code 0x02 on every login.
================
*/
func catalogedCOSRows(rows []InventoryRow, items ItemRefSource) []InventoryRow {
	kept := rows[:0:0]
	for _, row := range rows {
		if _, ok := items.ItemRefByCodename(row.Codename); ok {
			kept = append(kept, row)
		}
	}
	return kept
}

/*
================
writeCOSContainer

A companion bag: capacity, row count and each catalogued row's body. A
nil bag writes capacity 0. Every row the catalogue names must be the
persistent item grammar; one that is not refuses the record.
================
*/
func writeCOSContainer(w *wire.Writer, bag *domain.COSContainer, items ItemRefSource) error {
	if bag == nil {
		w.U8(0)
		return nil
	}
	if bag.Capacity == 0 || len(bag.Rows) > int(bag.Capacity) {
		return fmt.Errorf("invalid COS container capacity")
	}
	if items == nil {
		if len(bag.Rows) > 0 {
			return fmt.Errorf("missing COS item references")
		}
		w.U8(bag.Capacity).U8(0)
		return nil
	}
	rows := catalogedCOSRows(bag.Rows, items)
	w.U8(bag.Capacity).U8(uint8(len(rows)))
	seen := map[int64]bool{}
	for _, row := range rows {
		body, err := cosContainerRowBody(row, bag.Capacity, seen, items)
		if err != nil {
			return err
		}
		seen[row.Slot] = true
		w.U8(uint8(row.Slot)).Bytes(body)
	}
	return nil
}

/*
================
cosContainerRowBody

One catalogued bag row's wire body, after the row-shape checks.
================
*/
func cosContainerRowBody(row InventoryRow, capacity uint8, seen map[int64]bool, items ItemRefSource) ([]byte, error) {
	r, _ := items.ItemRefByCodename(row.Codename)
	_, varianceErr := strconv.ParseUint(row.VarianceBits, 10, 64)
	if r == nil || r.RefObjID != row.RefObjID || r.TypeFlags() != row.TypeFlags || row.Slot < 0 || row.Slot >= int64(capacity) || seen[row.Slot] || row.StackCount < 1 || row.StackCount > 65535 || len(row.MagicOptions) > 12 || row.Plus < 0 || row.Plus > 255 || row.Durability < 0 || row.Durability > 0xffffffff || varianceErr != nil && row.VarianceBits != "" {
		return nil, fmt.Errorf("invalid COS container row")
	}
	// Every container shares the reference-selected persistent item grammar.
	if row.TypeFlags&0x60 != 0x20 && row.TypeFlags&0x60 != 0x60 && !wire.IsCosSummoner(row.TypeFlags) && !wire.IsMonsterCapsule(row.TypeFlags) {
		return nil, fmt.Errorf("unsupported COS item body")
	}
	// A gold heap is never a container item; the shop tokens in its
	// group are, and ItemBody carries their u32 amount.
	if wire.IsGoldHeap(row.TypeFlags) {
		return nil, fmt.Errorf("COS container cannot hold a gold heap")
	}
	body := BuildItemBody(InventoryWireItems([]InventoryRow{row})[0])
	if len(body) == 0 {
		return nil, fmt.Errorf("invalid COS summoner body")
	}
	return body, nil
}

/*
================
restoresAtEntry

Whether an entry restores cos into the world: alive, summoned and no
brood actor (see buildBootstrapPackets).
================
*/
func restoresAtEntry(cos *CharacterCOS) bool {
	return cos.Summoned && cos.CurrentHP != 0 && cos.BroodStage == 0
}
