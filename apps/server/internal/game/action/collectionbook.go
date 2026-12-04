/*
===========================================================================

collectionbook.go - using a talisman registers it in the Collection Book

The v1.188 Collection Book (#4898), ported behind SRO_CAP110_TEMPLE and
absent from v1.150: the v1.188 server's ordinary item-use arm answers a
talisman's use
(research/findings/forgotten-world-collection-book-v1188.md, section 1).
The client never sends a theme or slot: the server finds both from the
item's codename (collectionbook_item.txt) and sets the theme's slot bit,
consuming one item from the stack. An already-registered talisman is
refused with the native error 0x1818 and kept; a codename the book does
not name is refused with error 2. Success is the ordinary item-use reply
followed by the port's own snapshot frame of the new state (section 3,
port choice 3). No casting time: the v1.188 item-use handler
(CGObjPC_HandleUseItem, SR_GameServer 0x510980) calls the use inline and
registers immediately; the 0x30DA cast gauge is only ever sent by the quest
countdown command (CGObjPC_SendQuestItemCountdown, 0x4ED1F0) (#5285).

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/collectionbook"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
)

// collectionBookTypeIDs is the talisman TID 3/3/12/5: the kind the
// Forgotten World's drops carry and the item importer stages
// (temple_talisman_import.py).
var collectionBookTypeIDs = [4]int64{3, 3, 12, 5}

// The item-use reply's u8 notice code carries the low byte of the native
// result word (section 2): 0x18 is 0x1818, already registered; 2 is the
// manager's unknown-codename refusal.
const (
	collectionBookAlreadyRegistered uint8 = 0x18
	collectionBookUnknownItem       uint8 = 0x02
)

/*
================
useCollectionBook

Section 1: the used item's codename names the theme and slot; an
already-set bit refuses with 0x1818 and consumes nothing; otherwise the
bit is set, one item is spent and the reply is the ordinary success plus
the book snapshot.

The registration then ticks the theme's quest objective through the quest
lane's inventory updater: natively each successful registration raises
quest event 0x3d once the _AddCollectionBook_Item call succeeded (the
theme-reward quest finding, claim 3.1), and the port's updater owns that
recompute. The whole call runs inside the item-use transaction, so the
book bit, the spent talisman and the quest progress commit together, and
the updater's frames (the journal update and the achieved-now banner when
the theme first stands complete) follow the item-use reply.
================
*/
func (rt *Runtime) useCollectionBook(c *enterworld.Character, ref *enterworld.ItemRef, rowIndex int, request wire.ItemUseRequest, result *OpResult) bool {
	if !monster.TempleEnabled() {
		return false
	}
	themeID, slot, known := collectionbook.Lookup(ref.Codename)
	if !known {
		*result = itemUseFailure(collectionBookUnknownItem)
		result.DiagnosticRefusal = "item-use: " + ref.Codename + " is not in the Collection Book"
		return false
	}
	book, registered := collectionbook.Register(c.CollectionBook, themeID, slot)
	if !registered {
		*result = itemUseFailure(collectionBookAlreadyRegistered)
		result.DiagnosticRefusal = "item-use: " + ref.Codename + " is already registered in the Collection Book"
		return false
	}
	c.CollectionBook = book
	remaining := rt.consumeItemUseRow(c, rowIndex)
	*result = OpResult{Frames: []wire.Frame{
		{Opcode: wire.OpItemUseResponse,
			Payload: wire.EncodeItemUseSuccess(request.Slot, remaining, request.TypeWord)},
		{Opcode: wire.OpCollectionBookSnapshot,
			Payload: wire.EncodeCollectionBookSnapshot(c.CollectionBook)},
	}}
	result.Frames = append(result.Frames, rt.updateQuestInventory(c)...)
	return true
}

/*
================
collectionBookEntryFrames

Port choice 3: natively the book rides the player serialization at
login (section 3); the port's bootstrap is its own, so the snapshot is
sent once in the enter-world seeds. With the switch off nothing is sent.
================
*/
func (rt *Runtime) collectionBookEntryFrames(c *enterworld.Character) []wire.Frame {
	if c == nil || !monster.TempleEnabled() {
		return nil
	}
	return []wire.Frame{{Opcode: wire.OpCollectionBookSnapshot,
		Payload: wire.EncodeCollectionBookSnapshot(c.CollectionBook)}}
}
