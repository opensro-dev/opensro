/*
===========================================================================

craftwire.go - the Craft window's requests and answers

Port-only, behind SRO_CRAFTING: the later client's own packets (v1.696),
which v1.150 does not use. 0x7534 and 0xB534 learn a recipe, 0x7538 and
0xB538 craft, 0x3535 lists what a player has learned.

===========================================================================
*/
package alchemy

import (
	"bytes"
	"fmt"

	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

const (
	OpCraftLesson       uint16 = 0x7534
	OpCraftLessonResult uint16 = 0xb534
	OpCraft             uint16 = 0x7538
	OpCraftResult       uint16 = 0xb538
	OpCraftLearned      uint16 = 0x3535
)

const (
	craftDone    uint8 = 1
	craftRefused uint8 = 2

	// The craft request's first byte.
	craftStart uint8 = 1
	craftStop  uint8 = 2

	// The craft answer's second byte.
	craftPieceDone uint8 = 1
	craftStopped   uint8 = 2

	// A recipe's codename: longer than any the later client ships.
	craftCodeLength = 64
)

/*
================
CraftLessonRequest
================
*/
type CraftLessonRequest struct {
	NPC    uint32
	Recipe uint32
}

/*
================
CraftRequest

Slots are the materials' bag slots, Count how many pieces to make.
================
*/
type CraftRequest struct {
	Stop   bool
	Recipe uint32
	Slots  []uint8
	Count  uint8
}

/*
================
craftReader

Reads a request front to back; short stays set once a read ran past its end.
================
*/
type craftReader struct {
	rest  []byte
	short bool
}

/*
================
craftReader.take
================
*/
func (r *craftReader) take(count int) []byte {
	if count > len(r.rest) {
		r.rest, r.short = nil, true
		return make([]byte, count)
	}
	taken := r.rest[:count]
	r.rest = r.rest[count:]
	return taken
}

/*
================
craftReader.number

A little-endian number of size bytes.
================
*/
func (r *craftReader) number(size int) uint32 {
	value := uint32(0)
	for i, b := range r.take(size) {
		value |= uint32(b) << (8 * i)
	}
	return value
}

/*
================
craftReader.recipe

A recipe's id and codename. The client sends both; the id alone decides.
================
*/
func (r *craftReader) recipe() uint32 {
	id, length := r.number(4), int(r.number(2))
	if length > craftCodeLength {
		r.short = true
		return id
	}
	r.short = r.short || bytes.IndexByte(r.take(length), 0) >= 0
	return id
}

/*
================
craftReader.done
================
*/
func (r *craftReader) done() bool { return !r.short && len(r.rest) == 0 }

/*
================
DecodeCraftLesson
================
*/
func DecodeCraftLesson(p []byte) (CraftLessonRequest, error) {
	r := craftReader{rest: p}
	request := CraftLessonRequest{NPC: r.number(4)}
	request.Recipe = r.recipe()
	if !r.done() {
		return CraftLessonRequest{}, fmt.Errorf("alchemy: invalid recipe lesson request")
	}
	return request, nil
}

/*
================
DecodeCraft
================
*/
func DecodeCraft(p []byte) (CraftRequest, error) {
	if len(p) == 1 && p[0] == craftStop {
		return CraftRequest{Stop: true}, nil
	}
	r := craftReader{rest: p}
	kind := uint8(r.number(1))
	request := CraftRequest{Recipe: r.recipe()}
	slots := int(r.number(1))
	if kind != craftStart || slots == 0 || slots > CraftSlots {
		return CraftRequest{}, fmt.Errorf("alchemy: invalid craft request")
	}
	request.Slots = bytes.Clone(r.take(slots))
	request.Count = uint8(r.number(1))
	if !r.done() || request.Count == 0 || request.Count > CraftMostPieces {
		return CraftRequest{}, fmt.Errorf("alchemy: invalid craft request")
	}
	return request, nil
}

/*
================
CraftRefusedFrame
================
*/
func CraftRefusedFrame(op uint16, code CraftRefusal) wire.Frame {
	return wire.Frame{Opcode: op, Payload: wire.NewWriter(3).U8(craftRefused).U16(uint16(code)).Payload()}
}

/*
================
CraftLearnedFrame
================
*/
func CraftLearnedFrame(recipe CraftRecipe) wire.Frame {
	payload := wire.NewWriter(7).U8(craftDone).U32(recipe.ID).U16(uint16(len(recipe.Code))).Payload()
	return wire.Frame{Opcode: OpCraftLessonResult, Payload: append(payload, recipe.Code...)}
}

/*
================
CraftListFrame

Every learned recipe with the wait left before it can be crafted again: none
of the staged recipes has one.
================
*/
func CraftListFrame(learned []uint32) wire.Frame {
	w := wire.NewWriter(1 + 8*len(learned)).U8(uint8(len(learned)))
	for _, id := range learned {
		w = w.U32(id).U32(0)
	}
	return wire.Frame{Opcode: OpCraftLearned, Payload: w.Payload()}
}

/*
================
CraftStoppedFrame
================
*/
func CraftStoppedFrame() wire.Frame {
	return wire.Frame{Opcode: OpCraftResult, Payload: []byte{craftDone, craftStopped}}
}

/*
================
CraftPieceFrames

The bag's changes, then the answer: whether the piece came out and the slots
its results lie in. The answer's own list of used materials stays empty, for
a result may already lie in a used-up material's slot.
================
*/
func CraftPieceFrames(before []inventory.Item, out CraftOutcome) []wire.Frame {
	came := uint8(0)
	if len(out.Made) > 0 {
		came = 1
	}
	w := wire.NewWriter(5 + 3*len(out.Made)).U8(craftDone).U8(craftPieceDone).U8(came).U8(uint8(len(out.Made)))
	for _, slot := range out.Made {
		at, _ := slotIndex(out.Items, slot)
		w = w.U8(slot).U16(out.Items[at].Quantity)
	}
	return append(BagFrames(before, out.Items), wire.Frame{Opcode: OpCraftResult, Payload: w.U8(0).Payload()})
}
