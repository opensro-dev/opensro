/*
===========================================================================

mall-use.ts - the mall item-use confirmation gate

CIFMessageBox_ConfigureByType (52F460) kind 0x1F asks
UIIT_MSG_QUESTION_SILKMALL_ITEM_USE ("Will you use the selected item?")
under a UIIT_STT_CONFIRM_BOX title before the use runs - body pushed at
53252D in the kind-0x1F case at 5324FF. The bag activation (561D50)
opens it at 562177 (push 0x1F, opened through 5C82D0 at 562197) only
when every native gate on the pressed row holds:

- the type is 3/3/13: helper 5501D0, called at 562133, reads TID1 bits
  2-4, TID2 bits 5-6 and TID3 bits 7-10 of the packed type word;
- the item's CanUse (ItemData+0xAC, itemdata token 24) carries both
  low bits: word & 0x81 == 0x81 (56211D-562126) - across the client's
  itemdata, 129 on a 3/3/13 row is CanUse's only such authored value;
- TID4 (word >> 11) is not 8, 12 or 15 (562140-562153): those rows go
  to cursor mode 0xA6, the target picker, instead.

So the ask lands on the time tickets, the recall and repair rows and a
few quest items - not on the whole ITEM_MALL_ family (potions, scrolls
and chat items carry CanUse 1 and use at once), and not only on it
(some ITEM_QNO_ rows ask too).

The later client's storage expansion items (3/3/13/17, #3904, staged
from the v1.696 data by #4329) ask too, each with its own question.
The v1.696 text carries UIIT_STT_STORAGE_EXPANSION_INVENTORY_ADDITION_
ITEM_USE ("Inventory will be expended to 32 rooms permanently. Do you
want to use it now?") and its _WAREHOUSE_ twin, one per kind: Param2 0
is the bag and 1 the warehouse, as the row's own Param2 comment says.
No v1.696 executable is read here, so the rule is inferred: the later
client authors a "use it now?" question for exactly these two items,
and an irreversible, account-limited use asks first whatever the
row's CanUse.

The v1.188 client asks before a Dimension Hole (3/3/12/7) is used:
666F80 matches the packed type word (bit 1 clear, & 0x1C == 0xC,
& 0x60 == 0x60, & 0x780 == 0x600 for TID3 12, & 0xF800 == 0x3800 for
TID4 7), the slot use 676570 opens confirm mode 46 for it at 677039
(push 0x2E), and 644C90's 46 case (6478C2) shows
UIIT_MSG_USE_MAGIC_HOLE_CREATE_GATE under UIIT_STT_CONFIRM_BOX. Its OK
reaches 796660(slot, -1, -1) at 798644 - the plain use of the same
slot - and Cancel does nothing. So a Hole asks its own question
whatever its CanUse says.

Port-only, custom: under the server's premium switch-over a time ticket
used while another runs replaces it, and the time left goes to the new
one. The box then says so before the use, with the EXP bonus a skill-only
ticket ends and the buff and daily uses a premium package loses with its
ticket (ticketSwitchQuestion).

===========================================================================
*/

import type { GameplayState, InventoryItem } from "@/engine/contracts/gameplay";
import { timeTicketOf } from "./param-job";

// The packed type word, as 5501D0 tests it: bit 1 marks a non-item,
// TID1 3 sits in bits 2-4, TID2 3 in bits 5-6, TID3 13 in bits 7-10.
const TYPE_NOT_ITEM_BIT = 0x2;
const TYPE_TID1_MASK = 0x1c;
const TYPE_TID1_ETC = 0xc;
const TYPE_TID2_MASK = 0x60;
const TYPE_TID2_ETC = 0x60;
const TYPE_TID3_MASK = 0x780;
const TYPE_TID3_MALL = 0x680;
// The v1.188 client's Dimension Hole (3/3/12/7): TID3 12 under the same
// mask, TID4 7.
const TYPE_TID3_HOLE = 0x600;
const HOLE_TID4 = 7;
const TYPE_TID4_SHIFT = 11;
const TYPE_TID4_MASK = 31;
// TID4 kinds that open the target picker (cursor mode 0xA6) instead.
const PICKER_TID4: readonly number[] = [ 8, 12, 15 ] as const;
// CanUse (ItemData+0xAC) must carry both bits for the ask.
const CAN_USE_ASK_BITS = 0x81;
// The later client's storage expansion kind (3/3/13/17); its Param2
// names what grows: 0 the bag, 1 the warehouse.
const STORAGE_EXPANSION_TID4 = 17;
const STORAGE_EXPANSION_INVENTORY = 0;
const STORAGE_EXPANSION_WAREHOUSE = 1;
// The question the native box asks for every other gated item.
export const MALL_USE_QUESTION = "UIIT_MSG_QUESTION_SILKMALL_ITEM_USE";
// The v1.188 client's own question for a Dimension Hole.
const HOLE_USE_QUESTION = "UIIT_MSG_USE_MAGIC_HOLE_CREATE_GATE";
// What a time ticket switch does with the running one (ticketSwitchQuestion).
// The box holds three lines, so each case has its own short sentence.
const SWITCH_OUTCOME = {
	time: "the time left is added to this one",
	package: "the time left is added to this one, and the package's other bonuses end",
	skill: "the EXP bonus ends and the time left counts for Skill EXP only",
	skillPackage: "the package's EXP and other bonuses end and the time left counts for Skill EXP only"
} as const;
const UNNAMED_TICKET = "Another time ticket";
// Keyed by Param2: 0 (STORAGE_EXPANSION_INVENTORY), 1 (_WAREHOUSE).
const STORAGE_EXPANSION_QUESTIONS = {
	0: "UIIT_STT_STORAGE_EXPANSION_INVENTORY_ADDITION_ITEM_USE",
	1: "UIIT_STT_STORAGE_EXPANSION_WAREHOUSE_ADDITION_ITEM_USE"
} as const;

/*
================
etcTid4

A 3/3/<tid3> item's TID4, or -1 for any other type: bit 1 clear, TID1 3,
TID2 3 and the given TID3 (already shifted, as TYPE_TID3_MALL).
================
*/
function etcTid4( word: number, tid3: number ): number {
	if ( (word & TYPE_NOT_ITEM_BIT) !== 0 ) return -1;
	if ( (word & TYPE_TID1_MASK) !== TYPE_TID1_ETC ) return -1;
	if ( (word & TYPE_TID2_MASK) !== TYPE_TID2_ETC ) return -1;
	if ( (word & TYPE_TID3_MASK) !== tid3 ) return -1;
	return (word >>> TYPE_TID4_SHIFT) & TYPE_TID4_MASK;
}

/*
================
mallTid4

A 3/3/13 item's TID4, or -1 for any other type.
================
*/
function mallTid4( word: number ): number {
	return etcTid4( word, TYPE_TID3_MALL );
}

/*
================
storageExpansionQuestion

The later client's own question for a storage expansion item, or null
for any other item and for a Param2 neither kind names.
================
*/
function storageExpansionQuestion( item: InventoryItem ): string | null {
	if ( mallTid4( item.typeFlags ) !== STORAGE_EXPANSION_TID4 ) return null;
	const kind = item.nativeFields?.itemParam2_2a0;
	if ( kind === STORAGE_EXPANSION_INVENTORY || kind === STORAGE_EXPANSION_WAREHOUSE ) {
		return STORAGE_EXPANSION_QUESTIONS[kind];
	}
	return null;
}

/*
================
holeUseQuestion

The v1.188 client's own question for a Dimension Hole, or null for any
other item: bit 1 clear, TID1 3, TID2 3, TID3 12 and TID4 7. This is
not mallTid4's family (that one is TID3 13 only).
================
*/
function holeUseQuestion( item: InventoryItem ): string | null {
	return etcTid4( item.typeFlags, TYPE_TID3_HOLE ) === HOLE_TID4 ? HOLE_USE_QUESTION : null;
}

/*
================
isMallUseConfirmItem

True when a bag item's plain use asks first: type 3/3/13, CanUse with
both low bits set, and not a target-picker kind (TID4 8/12/15); or a
later storage expansion item or a Dimension Hole, whatever CanUse says.
================
*/
export function isMallUseConfirmItem( item: InventoryItem ): boolean {
	if ( storageExpansionQuestion( item ) !== null ) return true;
	if ( holeUseQuestion( item ) !== null ) return true;
	const tid4 = mallTid4( item.typeFlags );
	if ( tid4 < 0 || PICKER_TID4.includes( tid4 ) ) return false;
	return ((item.nativeFields?.canUse ?? 0) & CAN_USE_ASK_BITS) === CAN_USE_ASK_BITS;
}

/*
================
mallUseQuestion

The text key the confirmation asks for a gated item: a storage
expansion item's or a Dimension Hole's own question, else the native
mall-use question.
================
*/
export function mallUseQuestion( item: InventoryItem ): string {
	return storageExpansionQuestion( item ) ?? holeUseQuestion( item ) ?? MALL_USE_QUESTION;
}

/*
================
ticketSwitchQuestion

The question for a time ticket used while a different one runs, or null
when nothing would be replaced. "If": the server refuses the weaker
ticket, and every second one where the switch-over is off.
================
*/
export function ticketSwitchQuestion( item: InventoryItem, jobs: GameplayState["paramJobs"] ): string | null {
	const ticket = timeTicketOf( item.typeFlags );
	if ( !ticket ) return null;
	const running = jobs?.find( job => job.reference.timeTicket && job.itemRefObjId !== item.refObjId )?.reference;
	if ( !running ) return null;
	const endsExp = ticket === "skill" && running.timeTicket === "exp";
	const outcome = running.fromPackage ?
		SWITCH_OUTCOME[endsExp ? "skillPackage" : "package"] :
		SWITCH_OUTCOME[endsExp ? "skill" : "time"];
	return `${running.name ?? UNNAMED_TICKET} is still running. If this ticket replaces it, ${outcome}. Use it?`;
}
