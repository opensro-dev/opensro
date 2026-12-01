/*
===========================================================================

itemdelta.go - the 0x3040 item delta the repair flow sends

===========================================================================
*/
package wire

import "encoding/binary"

// OpItemDelta is the inventory item-delta packet of the v1.188 server's
// repair flow: when a repair spends a MATTR_REPAIR charge, the server
// re-sends the item's fields so the count drops visibly. The v1.150
// client registers no handler for it (checked in its packet registrars),
// so retail keeps the stale count until the next full item read - the
// behaviour this frame leaves unchanged there.
const OpItemDelta uint16 = 0x3040

// itemDeltaOptionsMask flags the option list in an OpItemDelta payload
// (the only mask bit this server sends).
const itemDeltaOptionsMask uint8 = 0x20

/*
================
ItemOptionsDeltaFrame

The owner's item at slot carries these magic options now: [slot][mask]
then, for the options bit, a count byte and one 8-byte record per option
(param id, value), the item-record option layout of itemmove.go.
================
*/
func ItemOptionsDeltaFrame(slot uint8, options []uint64) Frame {
	count := len(options)
	if count > MaxMagicOptionsPerItem {
		count = MaxMagicOptionsPerItem
	}
	p := make([]byte, 3+8*count)
	p[0] = slot
	p[1] = itemDeltaOptionsMask
	p[2] = byte(count)
	for i := 0; i < count; i++ {
		binary.LittleEndian.PutUint64(p[3+8*i:], options[i])
	}
	return Frame{Opcode: OpItemDelta, Payload: p}
}
