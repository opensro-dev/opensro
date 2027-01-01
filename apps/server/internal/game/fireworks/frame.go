/*
===========================================================================

frame.go - a firework show's frame (port-only, custom)

SRO_FIREWORKS. One server-to-client frame says that a show burns: at its
start to the whole division, and at every entry and re-entered scene for
each show still running. It is additive: a client that predates it drops
the unknown opcode, and with the switch off none is ever sent.

	0x3FE6, little-endian: u32 show id, u32 seed, u16 region, f32 x,
	f32 y, f32 z, u32 elapsedMs, u8 nameLength, starter's name

===========================================================================
*/

package fireworks

import "opensro.online/server/internal/game/item/wire"

const (
	// OpShow is the show frame's port-only opcode, free beside the Berserk
	// looks' 0x3FE5.
	OpShow uint16 = 0x3FE6
	// showFixedBytes is the frame without the starter's name.
	showFixedBytes = 27
	// maxNameBytes is what the name's length byte can say.
	maxNameBytes = 255
)

/*
================
Frame
================
*/
func Frame(show Show, nowMs int64) wire.Frame {
	name := show.Starter[:min(len(show.Starter), maxNameBytes)]
	w := wire.NewWriter(showFixedBytes + len(name)).U32(show.ID).U32(show.Seed).U16(show.At.RegionID)
	w.F32(float32(show.At.X)).F32(float32(show.At.Y)).F32(float32(show.At.Z))
	w.U32(uint32(max(0, nowMs-show.StartMs))).U8(uint8(len(name))).Bytes([]byte(name))
	return wire.Frame{Opcode: OpShow, Payload: w.Payload()}
}
