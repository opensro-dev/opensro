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
	"math"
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
	if err := checkCOSIdentity(cos, ref); err != nil {
		return nil, err
	}
	rows, err := checkCOSContainer(cos.Container, items)
	if err != nil {
		return nil, err
	}
	band := ref.TidWord >> 11
	w := wire.NewWriter(64).U32(cos.GID).U32(cos.RefObjID).U32(cos.CurrentHP).U32(cos.CurrentMP)
	if band == 3 {
		w.U64(cos.Experience).U8(cos.Level).U16(cos.Satiety)
	}
	if band == 3 || band == 4 {
		w.U32(cos.CommandMode).U16(uint16(len([]byte(cos.Name)))).Bytes([]byte(cos.Name))
	}
	writeCOSContainer(w, cos.Container, rows, items)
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
CheckCOSRecord

Whether BuildCOSRecord would build this record, without building it. A pet's
pickup asks three times for each item, and the record of a full bag is
several kilobytes.
================
*/
func CheckCOSRecord(cos *CharacterCOS, ref *CharacterRef, items ItemRefSource) error {
	if err := checkCOSIdentity(cos, ref); err != nil {
		return err
	}
	_, err := checkCOSContainer(cos.Container, items)
	return err
}

/*
================
checkCOSIdentity
================
*/
func checkCOSIdentity(cos *CharacterCOS, ref *CharacterRef) error {
	if cos == nil || ref == nil || cos.RefObjID != ref.RefObjID || cos.GID == 0 || ref.TidWord&0x7fe != 0x1c6 {
		return fmt.Errorf("invalid COS record identity")
	}
	band := ref.TidWord >> 11
	if (band < 1 || band > 6) && !domain.SiegeEngineBand(band) || len(cos.Name) > 65535 {
		return fmt.Errorf("unsupported COS record family or name")
	}
	return nil
}

/*
================
checkCOSContainer

The checks of a companion bag and how many of its rows the wire carries.
Every row the catalogue names must be the persistent item grammar; one that
is not refuses the record.

A row the catalogue dropped (live 12-06: the siege-engine scrolls left the
published data with #5552 while bags still held them) stays on the record
untouched and is left off the wire, as the main inventory does; refusing it
refused the owner's whole world entry with code 0x02 on every login.
================
*/
func checkCOSContainer(bag *domain.COSContainer, items ItemRefSource) (int, error) {
	if bag == nil {
		return 0, nil
	}
	if bag.Capacity == 0 || len(bag.Rows) > int(bag.Capacity) {
		return 0, fmt.Errorf("invalid COS container capacity")
	}
	if items == nil && len(bag.Rows) > 0 {
		return 0, fmt.Errorf("missing COS item references")
	}
	var seen [math.MaxUint8 + 1]bool
	count := 0
	for i := range bag.Rows {
		row := &bag.Rows[i]
		ref, known := items.ItemRefByCodename(row.Codename)
		if !known {
			continue
		}
		if row.Slot < 0 || row.Slot >= int64(bag.Capacity) || seen[row.Slot] {
			return 0, fmt.Errorf("invalid COS container row")
		}
		if err := checkCOSContainerRow(row, ref); err != nil {
			return 0, err
		}
		seen[row.Slot] = true
		count++
	}
	return count, nil
}

/*
================
checkCOSContainerRow

One catalogued bag row, its slot apart.
================
*/
func checkCOSContainerRow(row *InventoryRow, r *ItemRef) error {
	if r == nil || r.RefObjID != row.RefObjID || r.TypeFlags() != row.TypeFlags || row.StackCount < 1 || row.StackCount > 65535 || len(row.MagicOptions) > 12 || row.Plus < 0 || row.Plus > 255 || row.Durability < 0 || row.Durability > 0xffffffff || !wireVariance(row.VarianceBits) {
		return fmt.Errorf("invalid COS container row")
	}
	// Every container shares the reference-selected persistent item grammar.
	if row.TypeFlags&0x60 != 0x20 && row.TypeFlags&0x60 != 0x60 && !wire.IsCosSummoner(row.TypeFlags) && !wire.IsMonsterCapsule(row.TypeFlags) {
		return fmt.Errorf("unsupported COS item body")
	}
	// A gold heap is never a container item; the shop tokens in its
	// group are, and ItemBody carries their u32 amount.
	if wire.IsGoldHeap(row.TypeFlags) {
		return fmt.Errorf("COS container cannot hold a gold heap")
	}
	// Only a summoner's pet and a trade owner's name can leave a body the
	// wire cannot write (wire.ItemBody.Encode).
	if (wire.IsCosSummoner(row.TypeFlags) || row.TradeOwner != "") && len(cosContainerRowBody(row)) == 0 {
		return fmt.Errorf("invalid COS summoner body")
	}
	return nil
}

/*
================
wireVariance

A row's variance is a decimal u64, or not set at all.
================
*/
func wireVariance(bits string) bool {
	if bits == "" {
		return true
	}
	_, err := strconv.ParseUint(bits, 10, 64)
	return err == nil
}

/*
================
writeCOSContainer

A checked companion bag: capacity, row count and each catalogued row's body.
A nil bag writes capacity 0.
================
*/
func writeCOSContainer(w *wire.Writer, bag *domain.COSContainer, count int, items ItemRefSource) {
	if bag == nil {
		w.U8(0)
		return
	}
	w.U8(bag.Capacity).U8(uint8(count))
	for i := range bag.Rows {
		row := &bag.Rows[i]
		if _, known := items.ItemRefByCodename(row.Codename); known {
			w.U8(uint8(row.Slot)).Bytes(cosContainerRowBody(row))
		}
	}
}

/*
================
cosContainerRowBody
================
*/
func cosContainerRowBody(row *InventoryRow) []byte {
	return BuildItemBody(InventoryWireItems([]InventoryRow{*row})[0])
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
