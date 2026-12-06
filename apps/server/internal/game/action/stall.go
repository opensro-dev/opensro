/*
===========================================================================

stall.go - street stalls: opening, visiting, editing and selling

Opening a stall outside a job suit first stops a walking host (its walk
settles where it stands and its pending command ends), as the original
does; the stall shows nearby (0x30DF) and on the spawn row of
everyone who comes into view (the title block client 86A26D reads). A visitor
within 100 units (length <= 100) sees its greeting, offers and
visitors; while the stall is open for business (the owner's 0x71A8 kind 5)
a visitor buys a slot (natively 0x3C2E closed, 0x3C10 empty
slot, 0x3C11 short of gold, 0x3C12 full bag). The owner edits only while it
is closed, apart from the mode, the open flag and the greeting.
The sale moves the slot's count out of the owner's bag into the buyer's
first empty bag slot and the price the other way, in one transaction, as
the buyer's client places it (5A3870).

INFERENCE: four rules follow the v1.150 texts where the GameServer's codes
have none:

  - a closed stall answers UIIT_MSG_FLEAMARKET_ERR_MARKET_CLOSED (0x0E).
    (An empty stall opening was once inferred from the NOTHING_TO_SELL
    text too; #5747 settled it natively - the open arm checks nothing
    but its value, and the browser client sends the open for an empty
    stall - so an empty stall opens.);
  - an item whose RefObjCommon CanTrade is 0 or a summoned COS's item
    cannot go on the table (INVALID_OPERATION, 0x05);
  - stalls open only in a world that lives for good (an instance answers
    IM_BUSY, 0x16), not while riding (0x34) or in a job suit (0x3B);
  - the owner's bag is locked to the stall while it stands, and leaving,
    disconnecting or teleporting ends a stall or a visit.

===========================================================================
*/
package action

import (
	"bytes"
	"errors"
	"math"
	"math/rand/v2"
	"unicode/utf16"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/stall"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// stallVisitReach is the native length <= 100.
	stallVisitReach = 100
	// stallErrNotHost is 0x3C2A: the target keeps no stall. The word
	// is the native no-stall answer on the close, visit and edit
	// lanes (proven in the native stall handlers); no row of the
	// client's stall notice category names 0x2A, so the refusal is
	// silent as natively (#2357). Pinned by
	// TestStallNoStallRefusalKeepsTheNativeByte.
	stallErrNotHost uint8 = 0x2A
)

/*
================
stallAnswer
================
*/
func stallAnswer(opcode uint16, code uint8, body ...byte) OpResult {
	return OpResult{Frames: []wire.Frame{{Opcode: opcode, Payload: wire.EncodeStallResult(code, body...)}}}
}

/*
================
stallBusy

A PC in an exchange, a stall or a visit cannot start another.
================
*/
func (rt *Runtime) stallBusy(division, name string) bool {
	if rt.Exchanges.Trading(division, name) || rt.Stalls.Keeping(division, name) {
		return true
	}
	_, visiting := rt.Stalls.Visiting(division, name)
	return visiting
}

/*
================
PlayerInteractionLocked

The direct skill admission's interaction gate (#3433): a player keeping a
stall, visiting one or trading does not cast until the stall or exchange
closes. Ground movement weighs the narrower
PlayerMovementInteractionLocked: the original's move handler still walks
a player whose exchange is open.

INFERENCE: the v1.150 client refuses the world click while the stall
control is up (CGInterface_IsInteractionBlocked 67D090), and the original
pins a trader the same way.
================
*/
func (rt *Runtime) PlayerInteractionLocked(division, name string) bool {
	return rt.stallBusy(division, name)
}

/*
================
PlayerMovementInteractionLocked

The movement lane's interaction gate (audit U8-16): the original's move
handler ignores a player's command while its interaction state is a
stall (keeping one or visiting one) or an NPC's function window, but it
takes the walk while an exchange is open, so the ground command weighs
the stall and the window and never the exchange.
================
*/
func (rt *Runtime) PlayerMovementInteractionLocked(division, name string) bool {
	if rt.Stalls.Keeping(division, name) {
		return true
	}
	if _, visiting := rt.Stalls.Visiting(division, name); visiting {
		return true
	}
	return rt.Selected != nil && rt.Selected.AnyFunctionOpen(division, name)
}

/*
================
stallTextUnits

The length the stall text caps count: the units of the wide read
the title and greeting arrive by (wire.Reader.WStr's count), not
characters. Natively the cap compares the reader's own string
length to 0x40 (#5747: the create read and the modify arms 6/7);
on this wire that length is the wide-unit count - the same count
the client's input clips by - so a character above the BMP,
carried as a surrogate pair, counts two.
================
*/
func stallTextUnits(text string) int {
	return len(utf16.Encode([]rune(text)))
}

/*
================
stallSanctionTitles

The stock phrases a chat-sanctioned host's stall title takes: the
character's name plus one of these, chosen at random (the native
0x40B870 picks one entry of its phrase vector the same way). The phrases
are the port's own neutral words, not retail text (owner 2026-12-06,
#5746: the mechanism is native, the phrase list was waived excavation).
Each is short enough that name + phrase stays under stall.TextLimit
for any legal character name.
================
*/
var stallSanctionTitles = []string{
	"'s shop",
	"'s stall",
	"'s market",
	"'s goods",
	"'s store",
	"'s wares",
}

/*
================
sanctionedStallTitle

The title a chat-sanctioned host's stall opens under.
================
*/
func sanctionedStallTitle(name string) string {
	return name + stallSanctionTitles[rand.IntN(len(stallSanctionTitles))]
}

/*
================
HandleStallCreate

0x7049 [wstr title]. The unsanctioned entry: the production lane goes
through stallCreateHandler (register.go), which weighs the session's
chat restriction and calls handleStallCreate with it.
================
*/
func (rt *Runtime) HandleStallCreate(division string, c *enterworld.Character, payload []byte) OpResult {
	return rt.handleStallCreate(division, c, payload, false)
}

/*
================
handleStallCreate

The create itself. A chat-sanctioned host (chatSanctioned: the session
carries the chat restriction) keeps the stall but loses the title: the
native mechanism (0x4F0A00 by way of 0x40B870, #5746) replaces the
typed title with the character's name plus one stock phrase, and the
replacement happens after the typed title's length check, so an
over-long typed title still refuses.
================
*/
func (rt *Runtime) handleStallCreate(division string, c *enterworld.Character, payload []byte, chatSanctioned bool) OpResult {
	r := wire.NewReader(payload)
	title, err := r.WStr()
	if err != nil || r.Done() != nil || c == nil {
		return OpResult{}
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	refuse := func(code uint8) OpResult { return stallAnswer(wire.OpStallCreateResult, code) }
	if n := stallTextUnits(title); n == 0 || n > stall.TextLimit {
		return refuse(wire.StallErrNameLength)
	}
	if chatSanctioned {
		title = sanctionedStallTitle(c.Name)
	}
	if rt.Stalls.Keeping(division, c.Name) {
		return refuse(wire.StallErrHasStall)
	}
	if rt.stallBusy(division, c.Name) {
		return refuse(wire.StallErrBusy)
	}
	if code := rt.stallPlaceRefusal(division, c); code != 0 {
		return refuse(code)
	}
	now := rt.Now().UnixMilli()
	// The original admits a walking host and stops it: its pending command
	// ends and its walk settles at the live point, the stop reaching the
	// host and everyone around before the stall opens. The client then
	// refuses ground moves while the stall window is up.
	rt.ClearCombatIntent(division, c.Name)
	halted := rt.haltForStall(division, c, now)
	decoration := c.StallDecorationAt(now)
	if err := rt.Stalls.Open(division, c.Name, title, decoration); err != nil {
		return prependOpResult(halted, refuse(wire.StallErrHasStall))
	}
	// Natively setting the stall state writes the interaction state 4.
	rt.endStorageInteraction(division, c.Name)
	opened := wire.Frame{Opcode: wire.OpStallOpened, Payload: wire.EncodeStallOpened(enterworld.ObjectIDForCharacter(c), title, decoration)}
	rt.PushDivisionPeerFrames(division, c.Name, []wire.Frame{opened})
	return prependOpResult(halted,
		OpResult{Frames: []wire.Frame{{Opcode: wire.OpStallCreateResult, Payload: wire.EncodeStallResult(0)}, opened}})
}

/*
================
haltForStall

Settles a walking host at its live point before its stall opens and
returns the stop for the host and its viewers. A host already standing
gets nothing. The caller holds the division door.
================
*/
func (rt *Runtime) haltForStall(division string, c *enterworld.Character, now int64) OpResult {
	if rt.Worlds == nil {
		return OpResult{}
	}
	key := simulation.WorldKey(division, c.Name)
	world := rt.Worlds.Snapshot(key, func() simulation.WorldState { return simulation.SeedWorldState(c) })
	if !world.MovingAt(now) {
		return OpResult{}
	}
	var committed simulation.Spawn
	halted := false
	accepted := rt.deps.Update(c, "stall-open-halt", func() bool {
		if c.DeletePending {
			return false
		}
		state := rt.Worlds.Update(key,
			func() simulation.WorldState { return simulation.SeedWorldState(c) },
			func(current *simulation.WorldState) {
				if !current.MovingAt(now) {
					return
				}
				current.SettleLive(now)
				committed = current.Spawn
				halted = true
			})
		writeBackWorld(c, state)
		return true
	})
	if !accepted || !halted {
		return OpResult{}
	}
	rt.bindResidentRegion(key, now)
	stop := sourceCorrectionFrame(c, committed)
	return OpResult{Frames: []wire.Frame{stop}, Broadcast: []wire.Frame{stop}}
}

/*
================
stallPlaceRefusal

The native stall create's state tests: a living world, not riding, no job suit.
================
*/
func (rt *Runtime) stallPlaceRefusal(division string, c *enterworld.Character) uint8 {
	snapshot := rt.characterSnapshot(division, c)
	if snapshot == nil {
		return wire.StallErrBusy
	}
	if here, ok := instance.Lookup(instance.ID(domain.CharacterWorldInstance(snapshot)).Definition()); !ok || here.NativeType != 0 {
		return wire.StallErrBusy
	}
	if rt.jobDressed(snapshot) {
		return wire.StallErrJob
	}
	if rt.characterRiding(division, snapshot) {
		return wire.StallErrRideState
	}
	return 0
}

/*
================
HandleStallClose

0x742C: the stall comes down; its visitors' windows close with it
(0x33D1 reaches everyone around).
================
*/
func (rt *Runtime) HandleStallClose(division string, c *enterworld.Character, payload []byte) OpResult {
	if c == nil || len(payload) != 0 {
		return OpResult{}
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	if _, ok := rt.Stalls.Close(division, c.Name); !ok {
		return stallAnswer(wire.OpStallCloseResult, stallErrNotHost)
	}
	closed := wire.Frame{Opcode: wire.OpStallClosed, Payload: wire.EncodeStallClosed(enterworld.ObjectIDForCharacter(c))}
	rt.PushDivisionPeerFrames(division, c.Name, []wire.Frame{closed})
	return OpResult{Frames: []wire.Frame{{Opcode: wire.OpStallCloseResult, Payload: wire.EncodeStallResult(0)}, closed}}
}

//============================================================================

/*
================
HandleStallVisit

0x761F [u32 owner gid].
================
*/
func (rt *Runtime) HandleStallVisit(division string, c *enterworld.Character, payload []byte) OpResult {
	r := wire.NewReader(payload)
	gid, err := r.U32()
	if err != nil || r.Done() != nil || c == nil {
		return OpResult{}
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	refuse := func(code uint8) OpResult { return stallAnswer(wire.OpStallVisitResult, code) }
	owner := rt.findCharacterByGid(division, gid)
	if owner == nil || owner.ID == c.ID {
		return refuse(wire.StallErrInvalidTarget)
	}
	from, to := rt.LiveSpawnFor(division, c), rt.LiveSpawnFor(division, owner)
	if !samePlaneAdjacent(from, to) || distance3D(from, to) > stallVisitReach {
		return refuse(wire.StallErrTooFar)
	}
	if !rt.Stalls.Keeping(division, owner.Name) {
		return refuse(stallErrNotHost)
	}
	if rt.stallBusy(division, c.Name) {
		return refuse(wire.StallErrBusy)
	}
	s, err := rt.Stalls.Enter(division, c.Name, owner.Name)
	if err != nil {
		return refuse(stallErrNotHost)
	}
	var visitors []uint32
	for _, name := range s.Visitors {
		if visitor := rt.findCharacter(division, name); visitor != nil && visitor.ID != c.ID {
			visitors = append(visitors, enterworld.ObjectIDForCharacter(visitor))
		}
	}
	came := wire.Frame{Opcode: wire.OpStallEvent, Payload: wire.EncodeStallVisitor(wire.StallEventCame, enterworld.ObjectIDForCharacter(c))}
	rt.pushStall(division, s, c.Name, came)
	body := wire.EncodeStallVisit(gid, s.Greeting, s.Open, s.Mode, rt.stallOffers(division, owner, s), visitors,
		rt.RaisedGoldCaps)
	frames := append(rt.stallItemReferences(division, owner, s), wire.Frame{Opcode: wire.OpStallVisitResult, Payload: body})
	return OpResult{Frames: frames}
}

/*
================
HandleStallLeave

0x76E7.
================
*/
func (rt *Runtime) HandleStallLeave(division string, c *enterworld.Character, payload []byte) OpResult {
	if c == nil || len(payload) != 0 {
		return OpResult{}
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	s, err := rt.Stalls.Leave(division, c.Name)
	if err != nil {
		return stallAnswer(wire.OpStallLeaveResult, wire.StallErrNotVisiting)
	}
	rt.pushStall(division, s, "", wire.Frame{Opcode: wire.OpStallEvent, Payload: wire.EncodeStallVisitor(wire.StallEventLeft, enterworld.ObjectIDForCharacter(c))})
	return stallAnswer(wire.OpStallLeaveResult, 0)
}

/*
================
AbandonStall

A player who leaves, disconnects or teleports ends the stall it keeps or
the visit it pays. The caller holds no division lock.
================
*/
func (rt *Runtime) AbandonStall(division, name string) {
	if rt == nil || rt.Stalls == nil || rt.PushCharacterFrames == nil {
		return
	}
	if rt.Stalls.Keeping(division, name) {
		rt.Stalls.Close(division, name)
		if c := rt.findCharacter(division, name); c != nil && rt.PushDivisionPeerFrames != nil {
			rt.PushDivisionPeerFrames(division, name, []wire.Frame{{Opcode: wire.OpStallClosed, Payload: wire.EncodeStallClosed(enterworld.ObjectIDForCharacter(c))}})
		}
		return
	}
	if s, err := rt.Stalls.Leave(division, name); err == nil {
		if c := rt.findCharacter(division, name); c != nil {
			rt.pushStall(division, s, "", wire.Frame{Opcode: wire.OpStallEvent, Payload: wire.EncodeStallVisitor(wire.StallEventLeft, enterworld.ObjectIDForCharacter(c))})
		}
	}
}

/*
================
pushStall

One frame to the owner and every visitor but except.
================
*/
func (rt *Runtime) pushStall(division string, s stall.Stall, except string, frame wire.Frame) {
	rt.pushStallFrames(division, s, except, []wire.Frame{frame})
}

/*
================
pushStallFrames
================
*/
func (rt *Runtime) pushStallFrames(division string, s stall.Stall, except string, frames []wire.Frame) {
	for _, name := range append([]string{s.Owner}, s.Visitors...) {
		if name != except {
			rt.PushCharacterFrames(division, name, frames)
		}
	}
}

/*
================
stallItemReferences

The references of every item the stall offers, sent ahead of a list that
names them: a visitor's client decodes each listed item through its own
reference table, which holds only items the server has described to it
("Unknown inventory reference" on 0xB1A8).
================
*/
func (rt *Runtime) stallItemReferences(division string, owner *enterworld.Character, s stall.Stall) []wire.Frame {
	snapshot := rt.characterSnapshot(division, owner)
	if snapshot == nil {
		return nil
	}
	bag := bagOf(snapshot)
	var items []inventory.Item
	for _, slot := range s.Slots {
		if slot == nil {
			continue
		}
		if item, ok := bag.At(slot.BagSlot); ok {
			items = append(items, item)
		}
	}
	return rt.itemReferenceFrames(items)
}

/*
================
stallOffers

The stall's slots as the wire lists them, read from the owner's bag.
================
*/
func (rt *Runtime) stallOffers(division string, owner *enterworld.Character, s stall.Stall) []wire.StallOffer {
	snapshot := rt.characterSnapshot(division, owner)
	if snapshot == nil {
		return nil
	}
	bag := bagOf(snapshot)
	var out []wire.StallOffer
	for i, slot := range s.Slots {
		if slot == nil {
			continue
		}
		item, ok := bag.At(slot.BagSlot)
		if !ok {
			continue
		}
		body := item.Body()
		body.Quantity = slot.Quantity
		out = append(out, wire.StallOffer{Slot: uint8(i), Item: body, BagSlot: slot.BagSlot, Quantity: slot.Quantity, Price: slot.Price})
	}
	return out
}

//============================================================================

/*
================
HandleStallEdit

0x71A8 [u8 kind] and its body; the answer goes to everyone at the stall.
================
*/
func (rt *Runtime) HandleStallEdit(division string, c *enterworld.Character, payload []byte) OpResult {
	r := wire.NewReader(payload)
	kind, err := r.U8()
	if err != nil || c == nil {
		return OpResult{}
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	refuse := func(code uint8) OpResult { return stallAnswer(wire.OpStallEditResult, code) }
	current, ok := rt.Stalls.Get(division, c.Name)
	if !ok {
		return refuse(stallErrNotHost)
	}
	// Natively an open stall takes only the mode, the open flag and the
	// greeting.
	if current.Open && kind != wire.StallEditMode && kind != wire.StallEditOpen && kind != wire.StallEditGreeting {
		return refuse(wire.StallErrHostState)
	}
	body, code := rt.applyStallEdit(division, c, kind, r)
	if code != 0 {
		return refuse(code)
	}
	s, _ := rt.Stalls.Get(division, c.Name)
	answer := wire.Frame{Opcode: wire.OpStallEditResult, Payload: wire.EncodeStallEdit(kind, body)}
	rt.pushStallFrames(division, s, c.Name, append(rt.stallItemReferences(division, c, s), answer))
	if kind == wire.StallEditTitle {
		rt.PushDivisionPeerFrames(division, c.Name, []wire.Frame{{Opcode: wire.OpStallRenamed, Payload: wire.EncodeStallRenamed(enterworld.ObjectIDForCharacter(c), s.Title)}})
	}
	return OpResult{Frames: []wire.Frame{answer}}
}

/*
================
stallEditPrice

An 0x71A8 offer price: the native u32, or the port-only u64 while
SRO_RAISED_GOLD_CAPS is on. tail is the edition's fixed bytes after the
price (the add's category and trailing byte, the modify's trailing byte);
the length tells the two widths apart, so a native client's request still
works on a raised shard. The caller tests the value against
stallPriceLimit.
================
*/
func (rt *Runtime) stallEditPrice(r *wire.Reader, tail int) (uint64, bool) {
	if rt.RaisedGoldCaps && r.Remaining() == tail+8 {
		price, _ := r.U64()
		return price, true
	}
	price, _ := r.U32()
	return uint64(price), false
}

/*
================
applyStallEdit

One edit kind; returns the 0xB1A8 body after the kind byte.
================
*/
func (rt *Runtime) applyStallEdit(division string, c *enterworld.Character, kind uint8, r *wire.Reader) ([]byte, uint8) {
	switch kind {
	case wire.StallEditModify:
		slot, _ := r.U8()
		count, _ := r.U16()
		price, _ := rt.stallEditPrice(r, 1)
		_, _ = r.U8()
		if r.Done() != nil {
			return nil, wire.StallErrInvalidOp
		}
		if int(slot) >= stall.Slots {
			return nil, wire.StallErrBadSlot
		}
		if price > rt.stallPriceLimit() {
			return nil, wire.StallErrBadPrice
		}
		code := uint8(0)
		serial := rt.Stalls.NextSerial()
		// Snapshot before Edit: the registry's lock must never be held
		// while the store's is taken (characterSnapshot reads through it).
		snapshot := rt.characterSnapshot(division, c)
		_, _ = rt.Stalls.Edit(division, c.Name, func(s *stall.Stall) error {
			offer := s.Slots[slot]
			if offer == nil {
				code = wire.StallErrBadSlot
				return nil
			}
			if code = stallCountRefusalIn(snapshot, offer.BagSlot, count); code != 0 {
				return nil
			}
			offer.Quantity, offer.Price, offer.Serial = count, price, serial
			return nil
		})
		if code != 0 {
			return nil, code
		}
		// The answer's price width is the shard's, never the request's: every
		// client at this stall decodes it by the flag, and a native client's
		// narrow modify must still answer the raised width here.
		w := wire.NewWriter(16).U8(slot).U16(count)
		if rt.RaisedGoldCaps {
			w.U64(price)
		} else {
			w.U32(uint32(price))
		}
		return w.U8(0).Payload(), 0
	case wire.StallEditAdd:
		slot, _ := r.U8()
		bagSlot, _ := r.U8()
		count, _ := r.U16()
		price, _ := rt.stallEditPrice(r, 5)
		_, _ = r.U32()
		_, _ = r.U8()
		if r.Done() != nil {
			return nil, wire.StallErrInvalidOp
		}
		// A stall slot of 10 or more is refused outright; a taken
		// in-range slot reroutes to the first free one inside Edit
		// (#4490 U18-08).
		if int(slot) >= stall.Slots {
			return nil, wire.StallErrBadSlot
		}
		// The native add validator's order: the item's own refusals,
		// then the count, then the price, then the network group.
		item, code := rt.stallOfferable(division, c, bagSlot)
		if code == 0 {
			code = rt.stallCountRefusal(division, c, bagSlot, count)
		}
		if code == 0 && price > rt.stallPriceLimit() {
			code = wire.StallErrBadPrice
		}
		if code == 0 && rt.stallCategory(item) == 0 {
			code = wire.StallErrNoNetworkGroup
		}
		if code != 0 {
			return nil, code
		}
		offer := stall.Slot{BagSlot: bagSlot, RefObjID: item.RefObjID, Quantity: count, Price: price, Category: rt.stallCategory(item),
			Body: offeredBody(item), Serial: rt.Stalls.NextSerial()}
		_, err := rt.Stalls.Edit(division, c.Name, func(s *stall.Stall) error {
			for _, other := range s.Slots {
				if other != nil && other.BagSlot == bagSlot {
					return stall.ErrOffered
				}
			}
			if int(slot) >= stall.Slots || s.Slots[slot] != nil {
				free := -1
				for i, other := range s.Slots {
					if other == nil {
						free = i
						break
					}
				}
				if free < 0 {
					return stall.ErrFull
				}
				slot = uint8(free)
			}
			s.Slots[slot] = &offer
			return nil
		})
		switch {
		case errors.Is(err, stall.ErrOffered):
			return nil, wire.StallErrAlreadyOffered
		case errors.Is(err, stall.ErrFull):
			return nil, wire.StallErrStallFull
		case err != nil:
			return nil, wire.StallErrBadBagSlot
		}
		return rt.stallOfferBody(division, c), 0
	case wire.StallEditRemove:
		slot, _ := r.U8()
		_, _ = r.U8()
		if r.Done() != nil {
			return nil, wire.StallErrInvalidOp
		}
		_, err := rt.Stalls.Edit(division, c.Name, func(s *stall.Stall) error {
			if int(slot) >= stall.Slots || s.Slots[slot] == nil {
				return stall.ErrBadSlot
			}
			s.Slots[slot] = nil
			return nil
		})
		if err != nil {
			return nil, wire.StallErrBadSlot
		}
		return rt.stallOfferBody(division, c), 0
	case wire.StallEditMode:
		mode, _ := r.U8()
		if r.Done() != nil || mode >= stall.ModeLimit {
			return nil, wire.StallErrHostState
		}
		_, _ = rt.Stalls.Edit(division, c.Name, func(s *stall.Stall) error {
			s.Mode = mode
			return nil
		})
		return []byte{mode}, 0
	case wire.StallEditOpen:
		open, _ := r.U8()
		network, _ := r.U8()
		if r.Done() != nil {
			return nil, wire.StallErrInvalidOp
		}
		if open > 1 {
			return nil, wire.StallErrBadOpenValue
		}
		return rt.openStall(division, c, open == 1, network == 1)
	case wire.StallEditGreeting:
		greeting, err := r.WStr()
		if err != nil || r.Done() != nil || stallTextUnits(greeting) > stall.TextLimit {
			return nil, wire.StallErrGreeting
		}
		_, _ = rt.Stalls.Edit(division, c.Name, func(s *stall.Stall) error {
			s.Greeting = greeting
			return nil
		})
		return wire.NewWriter(4 + 2*len(greeting)).WStr(greeting).Payload(), 0
	case wire.StallEditTitle:
		title, err := r.WStr()
		if n := stallTextUnits(title); err != nil || r.Done() != nil || n == 0 || n > stall.TextLimit {
			return nil, wire.StallErrNameLength
		}
		_, _ = rt.Stalls.Edit(division, c.Name, func(s *stall.Stall) error {
			s.Title = title
			return nil
		})
		return nil, 0
	}
	return nil, wire.StallErrInvalidOp
}

/*
================
openStall

Kind 5: opens or closes the stall for business; an opening that asks for
the stall network registers it there when the owner stands in a town
(code 1), and answers 0x4A outside one, leaving it unlisted. An opening
with nothing on the table opens it: the native arm checks nothing but
its value and the server carries no nothing-to-sell refusal, and the
browser client sends this open for an empty stall too (#5747).
================
*/
func (rt *Runtime) openStall(division string, c *enterworld.Character, open, network bool) ([]byte, uint8) {
	networkCode := uint8(0)
	_, err := rt.Stalls.Edit(division, c.Name, func(s *stall.Stall) error {
		s.Open = open
		s.Network = false
		if open && network {
			if rt.inTown(division, c) {
				s.Network = true
				networkCode = wire.StallNetworkRegistered
			} else {
				networkCode = wire.StallErrRegisterTown
			}
		}
		return nil
	})
	if err != nil {
		return nil, wire.StallErrNothingToSell
	}
	return []byte{boolU8(open), networkCode}, 0
}

/*
================
boolU8
================
*/
func boolU8(value bool) uint8 {
	if value {
		return 1
	}
	return 0
}

/*
================
stallOfferBody

The 0xB1A8 kind 2 and 3 body: a zero code and the offers.
================
*/
func (rt *Runtime) stallOfferBody(division string, c *enterworld.Character) []byte {
	s, _ := rt.Stalls.Get(division, c.Name)
	w := wire.NewWriter(64).U8(0)
	return wire.WriteStallOffers(w, rt.stallOffers(division, c, s), rt.RaisedGoldCaps).Payload()
}

/*
================
stallOfferable

A bag item that may go on the table. The judgment is the trade
door's (Tradeable); the refusal byte and its order are the native
add validator's: no such bag item, a bag item this stall already
offers, a summoned pet's item, an item inside its rental period,
then no trade permission - refusals the port previously collapsed
onto the generic invalid-operation byte (#4490 U18-01, U18-08).
Natively the period refusal fires only while the period runs (the
not-expired test), so an item whose rental ran out during the
session falls through to the trade judgment. The add's own Edit
keeps the already-offered test as the backstop for a race.
================
*/
func (rt *Runtime) stallOfferable(division string, c *enterworld.Character, bagSlot uint8) (inventory.Item, uint8) {
	snapshot := rt.characterSnapshot(division, c)
	if snapshot == nil {
		return inventory.Item{}, wire.StallErrBadBagSlot
	}
	if bagSlot < inventory.EquipmentSlotEnd || bagSlot >= inventory.BagEnd(snapshot) {
		return inventory.Item{}, wire.StallErrBadBagSlot
	}
	item, ok := bagOf(snapshot).At(bagSlot)
	if !ok {
		return inventory.Item{}, wire.StallErrBadBagSlot
	}
	if rt.Stalls != nil {
		if s, open := rt.Stalls.Get(division, c.Name); open {
			for _, other := range s.Slots {
				if other != nil && other.BagSlot == bagSlot {
					return inventory.Item{}, wire.StallErrAlreadyOffered
				}
			}
		}
	}
	if item.Summon != nil && item.Summon.Summoned {
		return inventory.Item{}, wire.StallErrSummonedPet
	}
	if item.RentExpiresUnix > 0 && item.RentExpiresUnix > rt.Now().Unix() {
		return inventory.Item{}, wire.StallErrPeriodRunning
	}
	if !rt.Tradeable(item.Codename, item.ForgeBound, item.EarnedBought, item.Summon) {
		return inventory.Item{}, wire.StallErrNotTradeable
	}
	return item, 0
}

/*
================
stallCountRefusal

Natively the count is the bag stack's whole quantity: an offer is
the stack as it sits in the bag, priced once for all of it, so a
partial or padded count refuses (#4490 U18-08).
================
*/
func (rt *Runtime) stallCountRefusal(division string, c *enterworld.Character, bagSlot uint8, count uint16) uint8 {
	return stallCountRefusalIn(rt.characterSnapshot(division, c), bagSlot, count)
}

/*
================
stallCountRefusalIn

stallCountRefusal against a snapshot already taken, for callers inside the
stall registry's Edit, which must not take the store lock.
================
*/
func stallCountRefusalIn(snapshot *enterworld.Character, bagSlot uint8, count uint16) uint8 {
	if snapshot == nil {
		return wire.StallErrBadBagSlot
	}
	item, ok := bagOf(snapshot).At(bagSlot)
	if !ok {
		return wire.StallErrBadBagSlot
	}
	stack := item.Quantity
	if stack == 0 {
		stack = 1
	}
	if count != stack {
		return wire.StallErrBadCount
	}
	return 0
}

//============================================================================

/*
================
HandleStallBuy

0x73F9 [u8 slot] from a visitor.
================
*/
func (rt *Runtime) HandleStallBuy(division string, c *enterworld.Character, payload []byte) OpResult {
	r := wire.NewReader(payload)
	slot, err := r.U8()
	if err != nil || r.Done() != nil || c == nil {
		return OpResult{}
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	ownerName, visiting := rt.Stalls.Visiting(division, c.Name)
	if !visiting {
		return stallAnswer(wire.OpStallBuyResult, wire.StallErrNotVisiting)
	}
	code := rt.sellStallSlot(division, ownerName, slot, c, wire.StallEventSold, 0)
	if code != 0 {
		return stallAnswer(wire.OpStallBuyResult, code)
	}
	return OpResult{Frames: []wire.Frame{{Opcode: wire.OpStallBuyResult, Payload: wire.EncodeStallResult(0, slot)}}}
}

/*
================
sellStallSlot

Moves a slot's count to the buyer and its price, less commission, to the
owner, then tells the stall (0x3260 kind 3 or 4) and both players' gold.
expectSerial, when not zero, is the network row the buyer saw.
================
*/
func (rt *Runtime) sellStallSlot(division, ownerName string, slot uint8, buyer *enterworld.Character, kind uint8, expectSerial uint64) uint8 {
	owner := rt.findCharacter(division, ownerName)
	s, ok := rt.Stalls.Get(division, ownerName)
	if owner == nil || !ok {
		return wire.StallErrHostLeft
	}
	if !s.Open {
		return wire.StallErrMarketClosed
	}
	if int(slot) >= stall.Slots || s.Slots[slot] == nil {
		return wire.StallErrBadSlot
	}
	offer := *s.Slots[slot]
	if expectSerial != 0 && offer.Serial != expectSerial {
		return wire.StallErrNetworkStale
	}
	commission := uint64(0)
	if kind == wire.StallEventNetworkSold {
		commission = stallCommission(offer.Price)
	}
	code := uint8(0)
	sold := rt.deps.UpdateMany([]*enterworld.Character{owner, buyer}, "stall-sale", func() bool {
		if goldOf(buyer) < offer.Price {
			code = wire.StallErrNotEnoughGold
			return false
		}
		// The owner's credit must not wrap: a balance near the uint64 end
		// refuses the sale rather than gaining a price it cannot hold.
		if goldOf(owner) > math.MaxUint64-(offer.Price-commission) {
			code = wire.StallErrInvalidOp
			return false
		}
		ownerBag := bagOf(owner)
		buyerBag := bagOf(buyer)
		if _, free := buyerBag.FirstFreeBagSlot(); !free {
			code = wire.StallErrInventoryFull
			return false
		}
		item, present := ownerBag.At(offer.BagSlot)
		if !present || item.RefObjID != offer.RefObjID || !bytes.Equal(offeredBody(item), offer.Body) {
			code = wire.StallErrBadSlot
			return false
		}
		taken, fault := ownerBag.DropQuantity(offer.BagSlot, offer.Quantity)
		if fault != nil {
			code = wire.StallErrBadCount
			return false
		}
		if _, fault := buyerBag.Grant(taken); fault != nil {
			code = wire.StallErrInventoryFull
			return false
		}
		owner.MissionInventory = rowsFromInvItems(ownerBag.Items())
		buyer.MissionInventory = rowsFromInvItems(buyerBag.Items())
		setGold(buyer, goldOf(buyer)-offer.Price)
		setGold(owner, goldOf(owner)+offer.Price-commission)
		// The committed branch only: the sale's two records join this
		// door's transaction (tradehistory.go).
		rt.noteTrades(stallTradeRecords(division, owner, buyer, offer, commission, kind == wire.StallEventNetworkSold))
		return true
	})
	if !sold {
		if code == 0 {
			code = wire.StallErrInvalidOp
		}
		if kind == wire.StallEventNetworkSold {
			switch code {
			case wire.StallErrNotEnoughGold:
				code = wire.StallErrNetworkGold
			case wire.StallErrInventoryFull:
				code = wire.StallErrNetworkBag
			}
		}
		return code
	}
	after, _ := rt.Stalls.Edit(division, ownerName, func(st *stall.Stall) error {
		st.Slots[slot] = nil
		return nil
	})
	event := wire.Frame{Opcode: wire.OpStallEvent, Payload: wire.EncodeStallSold(kind, slot, buyer.Name,
		rt.stallOffers(division, owner, after), rt.RaisedGoldCaps)}
	rt.pushStall(division, after, "", event)
	rt.PushCharacterFrames(division, owner.Name, []wire.Frame{goldFrame(rt.characterSnapshot(division, owner))})
	rt.PushCharacterFrames(division, buyer.Name, []wire.Frame{goldFrame(rt.characterSnapshot(division, buyer))})
	return 0
}

/*
================
stallCommission

The stall network's 1% (UIIT_MSG_WARENETWORK_REGIST_03), clamped to
[1, 100000] as 755960 prints it.
================
*/
func stallCommission(price uint64) uint64 {
	fee := price / 100
	if fee < 1 {
		fee = 1
	}
	if fee > 100000 {
		fee = 100000
	}
	if fee > price {
		fee = price
	}
	return fee
}
