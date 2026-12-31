/*
===========================================================================

itemmove_results.go - server inventory movement, drop and pickup replies

===========================================================================
*/
package wire

// EncodeItemMoveError returns a failed 0xB06D payload: [0x02][errorCode].
/*
================
EncodeItemMoveError
================
*/
func EncodeItemMoveError(errorCode uint8) []byte {
	return NewWriter(2).U8(ResultError).U8(errorCode).Payload()
}

// EncodeInventoryMoveResult returns a successful type-0x00 payload:
// [0x01][0x00][src][dst][qty u16][subMoveCount].
/*
================
EncodeInventoryMoveResult
================
*/
func EncodeInventoryMoveResult(sourceSlot, destSlot uint8, quantity uint16, subMoves []SubMove) []byte {
	w := NewWriter(7 + len(subMoves)*SubMoveSize).
		U8(ResultSuccess).
		U8(MoveTypeInventory).
		U8(sourceSlot).
		U8(destSlot).
		U16(quantity).
		U8(uint8(len(subMoves)))
	for _, subMove := range subMoves {
		subMove.encodeInto(w)
	}
	return w.Payload()
}

// EncodeGroundDropResult returns a successful type-0x07 payload:
// [0x01][0x07][src].
/*
================
EncodeGroundDropResult
================
*/
func EncodeGroundDropResult(sourceSlot uint8) []byte {
	return NewWriter(3).U8(ResultSuccess).U8(MoveTypeGroundDrop).U8(sourceSlot).Payload()
}

// EncodeGoldDropResult returns a successful type-0x0A payload:
// [0x01][0x0A][amount u32]. The amount is clamped to the native ceiling.
/*
================
EncodeGoldDropResult
================
*/
func EncodeGoldDropResult(amount uint32) []byte {
	return NewWriter(6).
		U8(ResultSuccess).
		U8(MoveTypeGoldDrop).
		U32(ClampGold(uint64(amount))).
		Payload()
}

// EncodePickupItemResult returns a successful type-0x06 item grant:
// [0x01][0x06][slot][CSOItem body].
/*
================
EncodePickupItemResult
================
*/
func EncodePickupItemResult(slot uint8, item ItemBody) []byte {
	return NewWriter(3 + item.EncodedSize()).
		U8(ResultSuccess).
		U8(MoveTypePickup).
		U8(slot).
		Bytes(item.Encode()).
		Payload()
}

// EncodePickupGoldResult returns a successful type-0x06 gold grant:
// [0x01][0x06][0xFE][amount u32].
/*
================
EncodePickupGoldResult
================
*/
func EncodePickupGoldResult(amount uint32) []byte {
	return NewWriter(7).
		U8(ResultSuccess).
		U8(MoveTypePickup).
		U8(PickupGoldSlot).
		U32(amount).
		Payload()
}
