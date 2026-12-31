/*
===========================================================================

enragedblast.go - an Enraged unique's debuff area, as it is cast

Port-only, not native. Only this port's browser client consumes it, to draw
the area at the moment and the size the server judged; a client that
predates it drops the unknown opcode, so no release-protocol contract
carries it.

Body, little-endian:

	u32 gid     the unique
	f32 radius  world units

===========================================================================
*/
package wire

import (
	"encoding/binary"
	"math"
)

// OpEnragedBlast is the port-only S->C debuff area cast.
const OpEnragedBlast uint16 = 0x3FE4

/*
================
EnragedBlastFrame
================
*/
func EnragedBlastFrame(gid uint32, radius float32) Frame {
	payload := binary.LittleEndian.AppendUint32(nil, gid)
	return Frame{Opcode: OpEnragedBlast, Payload: binary.LittleEndian.AppendUint32(payload, math.Float32bits(radius))}
}
