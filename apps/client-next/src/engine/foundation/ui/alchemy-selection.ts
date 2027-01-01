/*
===========================================================================

alchemy-selection.ts - CIFAlchemy slot admission and reagent mode selection

Owns the client-side slot-selection rules for CIFAlchemyReinforce (0x0062B6D0),
CIFEquipReinforce (0x00621100) and the Material processing page
CIFAlchemyProcess (bind 0x006245A0, seed name CIFEquipAlchemy_BindItemSlot).

===========================================================================
*/

import type { InventoryItem } from "@/engine/contracts/gameplay";
import type { AlchemyMode } from "@/engine/contracts/item-process";
import {
	REINFORCE_LOAD_EQUIP_FIRST,
	REINFORCE_TARGET_CANT_BE_REINFORCED,
	reinforcePageNotice
} from "@/engine/foundation/gameplay/alchemy-notices";
import { jobGearPiece } from "@/engine/foundation/gameplay/job-gear";
import { isMagicCube } from "@/engine/foundation/gameplay/magic-cube";
import { repairOptionsAllow } from "@/engine/foundation/gameplay/repair";
import { isSpiritItem } from "@/engine/foundation/gameplay/avatar-socket";

// The Devil's Spirit magic stone's type (3/3/11/7), the one stone a
// Spirit takes (port-only; the server's alchemy/nasrun.go spiritStone).
const SPIRIT_STONE_FLAGS = 0x3dec;

// The line a worn Spirit dropped on the alchemy window prints (port-only
// copy: no client's catalogue has a row for it; see wornAlchemyNotice).
export const WORN_SPIRIT_ALCHEMY_KEY = "UIIT_PORT_NASRUN_TAKE_OFF_FOR_ALCHEMY";

// 0x005504C0: the fortress hammer (TypeID 3/1/6/16), equipment the
// Reinforce page names as unreinforceable rather than as missing.
const FORTRESS_HAMMER_FLAGS = 0x832c;

// The Material processing page's items: the rondos (3/3/11/6, 621AE0), the
// magic tablet (3/3/11/3, 550770), alchemy materials (3/3/11/4, 5507B0) and
// elements (3/3/11/5, 5507F0). The rondos differ only by codename.
const ALCHEMY_RONDO_FLAGS = 0x35ec;
const MAGIC_TABLET_FLAGS = 0x1dec;
const ALCHEMY_MATERIAL_FLAGS = 0x25ec;
const ALCHEMY_ELEMENT_FLAGS = 0x2dec;
const VOID_RONDO = "ITEM_ETC_ARCHEMY_RONDO_01";
const DESTROYER_RONDO = "ITEM_ETC_ARCHEMY_RONDO_02";

// TypeID3 families the Destroyer Rondo refuses: job suits (550410) and
// avatar items (550940), as (flags & 0x780).
const JOB_SUIT_FAMILY = 0x380;
const AVATAR_FAMILY = 0x680;

/*
================
sameRow

Worker snapshots clone objects. Compare the row revision and its item
reference instead of relying on JavaScript object identity.
================
*/
export function sameRow( before: InventoryItem, after: InventoryItem ): boolean {
	return before.refObjId === after.refObjId && before.socketRevision === after.socketRevision;
}

/*
================
isAlchemyEquipment

SRO_Client.exe 0x0062B6D0 (CIFAlchemyReinforce_BindItemSlot), 0x00621100
(CIFEquipReinforce_BindItemSlot) and 0x006245A0 (CIFEquipAlchemy_BindItemSlot):
equipment requires TypeID1=3, TypeID2=1 (0x004FB2D0 CItemData_IsEquipment at
0x0062B794, 0x0062B82A, 0x00624CFD and inlined in 0x00621100 at
0x00621195..0x006211B2 / 0x0062135C..0x00621371: (flags & 0x7e) === 0x2c)
and excludes job suits (0x00550410: TypeID3=7, (flags & 0x780) === 0x380),
avatar items (0x00550940: TypeID3=13, (flags & 0x780) === 0x680) and fortress
hammers (0x005504C0: TypeID3=6, TypeID4=16, FORTRESS_HAMMER_FLAGS). The job
gear (port-only, #4575) is out as the job suits are; the server refuses it.
================
*/
export function isAlchemyEquipment( typeFlags: number ): boolean {
	const flags = typeFlags & 0xfffe;
	return (flags & 0x7e) === 0x2c && (flags & 0x780) !== 0x380 && (flags & 0x780) !== 0x680 &&
		flags !== FORTRESS_HAMMER_FLAGS && !jobGearPiece( flags );
}

/*
================
alchemySlotCapacity

The Alchemy box (box, #3915) opens a third slot on the stone modes:
the catalyst's (catalystSelection). The classic page keeps it closed
until a catalyst is in it, as the original never opens it.
================
*/
export function alchemySlotCapacity( mode: AlchemyMode, box = false ) {
	if ( box && (mode === "magic" || mode === "attribute") ) return 3;
	return mode === "compound" ? 9 : mode === "advanced" ? 5 : mode === "reinforce" ? 3 : 2;
}

// Stone equipment-family word bits. Mirrors the stoneFamilyWords table in
// the server's enterworld/stonefamily.go, which publishes a stone's mask as
// the numeric stoneFamilyMask tooltip field; change both together.
export const STONE_FAMILY_BITS = {
	weapon: 1,
	shield: 2,
	accessory: 4,
	earring: 8,
	necklace: 16,
	ring: 32,
	armor: 64,
	helm: 128,
	shoulderguard: 256,
	mail: 512,
	pants: 1024,
	gauntlet: 2048,
	boots: 4096,
	honor: 8192
} as const;

// The armour slot bits (helm..boots for TypeID4 1..6) and the accessory
// subtype bits (earring, necklace, ring for TypeID4 1..3) are consecutive
// powers of two, so the candidate bit is a shift of the first one.

/*
================
alchemyStoneRefusal

0x0062B6D0 stone placement refusal, checked when a magic or attribute
stone is bound onto the slotted target item. The degree gate runs first:
the stone's degree (tooltip field itemParam1_29c, the itemdata Param1 at
+0x29C) must equal the target degree class trunc((itemClass - 1) / 3) + 1
with signed C truncation, so a target class of 0 still yields class 1.
Behind it, the family gate admits the stone when any candidate word for
the target is in the stone's published stoneFamilyMask; a magic stone
whose option kind or descriptors admit nothing carries mask 0 and refuses
every target. A target carrying MATTR_REPAIR is searched as 'honor' for a
repair stone (its mask carries the honor bit) and as 'weapon' otherwise.
Missing tooltip data (a client older than the published field) binds as
before and lets the server fuse refuse; the refusal itself is purely
local and never sends a packet.
================
*/
export function alchemyStoneRefusal( target: InventoryItem, stone: InventoryItem ): string | null {
	// Port-only, not native: a Devil's Spirit has no stone degree or family;
	// it takes its own magic stone and no other.
	if ( isSpiritItem( target.typeFlags ) ) {
		return (stone.typeFlags & 0xfffe) === SPIRIT_STONE_FLAGS ? null : "UIIT_STRGERR_CANNOT_BE_USED_TO_TARGET";
	}
	const targetFields = target.tooltip?.fields,
		stoneFields = stone.tooltip?.fields;
	if ( !targetFields || !stoneFields ) return null;
	const stoneDegree = stoneFields["itemParam1_29c"],
		targetClass = targetFields["itemClass"];
	if ( stoneDegree !== undefined && targetClass !== undefined ) {
		if ( stoneDegree !== Math.trunc( (targetClass - 1) / 3 ) + 1 ) {
			return "UIIT_MSG_ENCHANT_EQUIPCLASS_MISMATCH";
		}
	}
	const mask = stoneFields["stoneFamilyMask"];
	if ( mask === undefined ) return null;
	let candidates: readonly number[];
	if ( target.magicReferences?.some( reference => reference.optionName === "MATTR_REPAIR" ) ) {
		candidates = [ mask & STONE_FAMILY_BITS.honor ? STONE_FAMILY_BITS.honor : STONE_FAMILY_BITS.weapon ];
	} else {
		const tid3 = (target.typeFlags >>> 7) & 15,
			tid4 = (target.typeFlags >>> 11) & 31;
		if ( tid3 === 6 ) candidates = [ STONE_FAMILY_BITS.weapon ];
		else if ( tid3 === 4 ) candidates = [ STONE_FAMILY_BITS.shield ];
		else if ( tid3 === 5 || tid3 === 12 ) {
			candidates = tid4 >= 1 && tid4 <= 3 ?
				[ STONE_FAMILY_BITS.accessory, STONE_FAMILY_BITS.earring << (tid4 - 1) ] :
				[ STONE_FAMILY_BITS.accessory ];
		} else if ( tid3 === 1 || tid3 === 2 || tid3 === 3 || tid3 === 9 || tid3 === 10 || tid3 === 11 ) {
			candidates = tid4 >= 1 && tid4 <= 6 ?
				[ STONE_FAMILY_BITS.armor, STONE_FAMILY_BITS.helm << (tid4 - 1) ] :
				[ STONE_FAMILY_BITS.armor ];
		} else return null;
	}
	return candidates.some( bit => (mask & bit) !== 0 ) ? null : "UIIT_STRGERR_CANNOT_BE_USED_TO_TARGET";
}

/*
================
wornAlchemyNotice

A worn avatar item dropped on the alchemy window. The window binds bag
slots alone: v1.150's CIFAlchemyReinforce_BindItemSlot (0x0062B6D0)
drops any control whose message code is not the inventory slot's 0x46,
silently, as OpenVSRO's later DefaultReject does, and the v1.188 server
refuses a target outside the bag (0x5414). A native avatar is never a
target, so the silence costs nothing; the port's Devil's Spirit is one
(SRO_NASRUN), and players dropping the worn Spirit saw nothing happen
and read Sabakun's Jewel as broken while the Spirit is awake (owner
report, 2026-12-10). So a worn Spirit names the step instead (port-only
line); any other worn item keeps the native silence.
================
*/
export function wornAlchemyNotice( typeFlags: number ): string | null {
	return isSpiritItem( typeFlags ) ? WORN_SPIRIT_ALCHEMY_KEY : null;
}

/*
================
emptyReinforceRefusal

0x0062B6D0 with slot 0 empty (551420 true): a drop that is not
reinforceable equipment binds nothing and raises a category 0x12 notice.
Everything that is not equipment, a job suit and an avatar item say
"load equipment first" (0x15 at 0x0062B801); a fortress hammer says the
target cannot be reinforced (0x0F at 0x0062B7C8). A rondo or an elixir
dropped here is refused the same way: the page never hands it to
Material Processing (#3929).
================
*/
function emptyReinforceRefusal( flags: number ): string {
	const code = flags === FORTRESS_HAMMER_FLAGS ? REINFORCE_TARGET_CANT_BE_REINFORCED : REINFORCE_LOAD_EQUIP_FIRST;
	return reinforcePageNotice( code )?.key ?? "";
}

/*
================
processSelection

The Material processing page (CIFAlchemyProcess, resinfo\ifalchemyprocess.txt),
whose bind is 6245A0. Slot 0 holds a rondo or a magic tablet and decides
what the other slots take. Both rondos are TypeID 3/3/11/6, so the page
tells them apart by codename (624968, 624BD4, 624CE7):

- Destroyer Rondo: one equipment item in slot 1 (dissolve);
- Void Rondo: alchemy materials in slots 1-8 (compound);
- magic tablet: elements in slots 1-4 (advanced).

Equipment or a material dropped before its rondo is refused with the
"place the rondo first" line (62483D, 624893). A refusal binds nothing.
================
*/
function processSelection(
	mode: AlchemyMode,
	slots: readonly number[],
	item: InventoryItem,
	main: InventoryItem | undefined
): { mode: AlchemyMode; slots: number[]; refusal?: string; } | null {
	const flags = item.typeFlags & 0xfffe,
		refuse = ( refusal: string ) => ({ mode, slots: [ ...slots ], refusal });
	// 6248F1 (621AE0) and 624A6B (550770), and the same tests on an empty
	// page at 624673 and 62477B: a rondo or a tablet clears every slot and
	// starts a new selection in slot 0.
	if ( flags === ALCHEMY_RONDO_FLAGS ) {
		return { mode: item.codename === DESTROYER_RONDO ? "dissolve" : "compound", slots: [ item.slot ] };
	}
	if ( flags === MAGIC_TABLET_FLAGS ) return { mode: "advanced", slots: [ item.slot ] };
	// A slot-0 item that left the bag leaves nothing to bind against, so
	// the page reads as empty, as it does once the item is gone natively.
	if ( !slots.length || !main ) {
		if ( (flags & 0x7e) === 0x2c ) return refuse( "UIIT_MSG_ENCHANT_LOAD_RONDO2_FIRST" );
		if ( flags === ALCHEMY_MATERIAL_FLAGS ) return refuse( "UIIT_MSG_ENCHANT_LOAD_RONDO1_FIRST" );
		return null;
	}
	if ( main.codename === VOID_RONDO ) {
		if ( flags !== ALCHEMY_MATERIAL_FLAGS ) return refuse( "UIIT_MSG_ENCHANTERR_RONDO1_DISSOLVE_MATERIAL" );
		// 624C10..624C45: the first free slot of 1-8; a full page takes nothing.
		return slots.length >= alchemySlotCapacity( "compound" ) ?
			null :
			{ mode: "compound", slots: [ ...slots, item.slot ] };
	}
	if ( main.codename === DESTROYER_RONDO ) {
		// 624CFD..624D1C: equipment that is neither a job suit nor an avatar
		// item; the fortress hammer is not excluded here.
		const family = flags & 0x780;
		if ( (flags & 0x7e) !== 0x2c || family === JOB_SUIT_FAMILY || family === AVATAR_FAMILY ) {
			return refuse( "UIIT_MSG_ENCHANTERR_RONDO2_DISSOLVE_EQUIPITEM" );
		}
		// 624D26 -> 78B4A0, notice 0x17/0x13.
		if ( !repairOptionsAllow( item ) ) return refuse( "UIIT_MSG_ENCHANTERR_RONDO2_UNREPAIRABLE_ITEM" );
		// 624D47: the equipment always lands in slot 1, replacing what it held.
		return { mode: "dissolve", slots: [ slots[0]!, item.slot ] };
	}
	if ( (main.typeFlags & 0xfffe) === MAGIC_TABLET_FLAGS ) {
		if ( flags !== ALCHEMY_ELEMENT_FLAGS ) return null;
		return slots.length >= alchemySlotCapacity( "advanced" ) ?
			null :
			{ mode: "advanced", slots: [ ...slots, item.slot ] };
	}
	// 624CE0 -> 624D8E: a 3/3/11/6 item that is neither rondo (a later-data
	// codename) holds slot 0 but takes nothing.
	return null;
}

// The Alchemy catalyst (v1.696 Alchemy box, #3915): the one item the
// server's Stone admits as a third slot (the server names the same
// codename, alchemy/stones.go); it forces the stone's roll to pass.
export const ALCHEMY_CATALYST = "ITEM_EVENT_ARCHEMY_REINFORCE_RATIO_100";

/*
================
catalystSelection

Port-only, not native: v1.150 has no catalyst. Magic Pop hands it out and the
server always takes it behind a magic or attribute stone, so the classic page
binds it there too. Anywhere else it binds nothing.
================
*/
function catalystSelection( mode: AlchemyMode, slots: readonly number[], item: InventoryItem ) {
	const behindStone = slots.length === 2 && (mode === "magic" || mode === "attribute");
	return behindStone ? { mode, slots: [ ...slots, item.slot ] } : null;
}

/*
================
withoutSlot

The selection once a placed item is clicked again. The target takes all with
it, and a stone takes the catalyst behind it: the server refuses one alone.
================
*/
function withoutSlot( mode: AlchemyMode, slots: readonly number[], index: number ): number[] {
	const last = index === 0 || index === 1 && (mode === "magic" || mode === "attribute");
	return last ? slots.slice( 0, index ) : slots.filter( ( _, i ) => i !== index );
}

/*
================
afterAlchemyOutcome

Port-only, not native: what a finished run leaves in the slots. An empty Magic
Cube stays in the bag and a spent catalyst leaves it; either would hold its
slot and stop the next run.
================
*/
export function afterAlchemyOutcome(
	mode: AlchemyMode,
	slots: readonly number[],
	inventory: readonly InventoryItem[]
): number[] {
	const stone = mode === "magic" || mode === "attribute";
	return slots.filter( ( slot, index ) => {
		const row = inventory.find( item => item.slot === slot );
		if ( index === 2 && stone ) return row?.codename === ALCHEMY_CATALYST;
		return index === 0 || !row || !isMagicCube( row.typeFlags ) || row.quantity > 0;
	} );
}

// The type words of the stones (3/3/11/1, 3/3/11/7, 3/3/11/2), the elixir
// (3/3/10/1) and Lucky Powder (3/3/10/2).
const MAGIC_STONE_FLAGS = [ 0x0dec, 0x3dec ] as const,
	ATTRIBUTE_STONE_FLAGS = 0x15ec,
	ELIXIR_FLAGS = 0x0d6c,
	POWDER_FLAGS = 0x156c;

/*
================
reagentMode

The operation a reagent behind the target selects; null binds nothing.
62B6D0: magic stones take the magic-option branch, attribute stones the
attribute one. Port-only, not native (#3906): a Magic Cube takes the elixir's.
================
*/
function reagentMode( flags: number, mode: AlchemyMode ): AlchemyMode | null {
	if ( MAGIC_STONE_FLAGS.some( stone => stone === flags ) ) return "magic";
	if ( flags === ATTRIBUTE_STONE_FLAGS ) return "attribute";
	if ( flags === ELIXIR_FLAGS || isMagicCube( flags ) ) return "reinforce";
	return flags === POWDER_FLAGS && mode === "reinforce" ? "reinforce" : null;
}

/*
================
reagentSelection

62B6D0 with the target slotted. A stone passes the target's degree and family
gates first; a refusal binds nothing and sends nothing. A reagent replaces the
one that lies there, and Lucky Powder takes the slot behind it.
================
*/
function reagentSelection(
	mode: AlchemyMode,
	slots: readonly number[],
	item: InventoryItem,
	target?: InventoryItem
): { mode: AlchemyMode; slots: number[]; refusal?: string; } | null {
	if ( item.codename === ALCHEMY_CATALYST ) return catalystSelection( mode, slots, item );
	const flags = item.typeFlags & 0xfffe, next = reagentMode( flags, mode );
	if ( !next ) return null;
	const refusal = target && next !== "reinforce" ? alchemyStoneRefusal( target, item ) : null;
	if ( refusal ) return { mode, slots: [ ...slots ], refusal };
	// The v1.188 reference server refuses an empty cube with 0x5407.
	if ( isMagicCube( flags ) && item.quantity < 1 ) {
		return { mode, slots: [ ...slots ], refusal: reinforcePageNotice( 7 )?.key ?? "" };
	}
	if ( slots.length > 1 && flags !== POWDER_FLAGS ) return { mode: next, slots: [ slots[0]!, item.slot ] };
	return slots.length >= alchemySlotCapacity( next ) ? null : { mode: next, slots: [ ...slots, item.slot ] };
}

/*
================
alchemySelection

62B6D0 -> 6252B0/550600/550730/550660: the reagent selects the
operation on the reinforcement page; 7023C0 maps modes 1/2 to wire 2/3.
================
*/
export function alchemySelection(
	mode: AlchemyMode,
	slots: readonly number[],
	item: InventoryItem,
	target?: InventoryItem
): { mode: AlchemyMode; slots: number[]; refusal?: string; } | null {
	const index = slots.indexOf( item.slot );
	if ( index >= 0 ) return { mode, slots: withoutSlot( mode, slots, index ) };
	if ( item.slot < 13 ) return null;
	const flags = item.typeFlags & 0xfffe,
		equipment = isAlchemyEquipment( flags );
	if ( [ "compound", "advanced", "dissolve" ].includes( mode ) ) return processSelection( mode, slots, item, target );
	if ( !slots.length && !equipment ) return { mode, slots: [], refusal: emptyReinforceRefusal( flags ) };
	// 62B80B..62B8E9: equipment bound while a target is slotted clears
	// reagent slots 1 and 2 and rebinds slot 0, replacing the target.
	return equipment ? { mode, slots: [ item.slot ] } : reagentSelection( mode, slots, item, target );
}

/*
================
The Alchemy box's tabs (v1.696 CIFNewAlchemyBox, #3915)

The later window is tabbed: Manufacture, Strengthening, Disjoint and
Dismantle (its mode byte names strengthen 3, disjoint 0, dismantle 1;
manufacture is the panel the constructor builds first). Each tab owns
one classic operation: the tab says what a drop means, instead of the
first drop choosing the page. label/help/start name the tab's
textuisystem rows (staged with the box, alchemy_box_items_import.py).
================
*/
export type AlchemyBoxTab = "manufacture" | "strengthen" | "disjoint" | "dismantle";

export const ALCHEMY_BOX_TABS = [
	{
		tab: "manufacture",
		label: "UIIT_CTL_ALCHEMYBOX_TAP_MANUFACTURING",
		help: "UIIT_STT_ALCHEMYBOX_HELP_MANUFACTURING",
		start: "UIIT_CTL_ALCHEMYBOX_BUTTON_MANUFACTURING"
	},
	{
		tab: "strengthen",
		label: "UIIT_CTL_ALCHEMYBOX_TAP_STRENGTHENING",
		help: "UIIT_STT_ALCHEMYBOX_HELP_STRENGTHENING",
		start: "UIIT_CTL_ALCHEMYBOX_BUTTON_STRENGTHENING"
	},
	{
		tab: "disjoint",
		label: "UIIT_CTL_ALCHEMYBOX_TAP_DISJOINTING",
		help: "UIIT_STT_ALCHEMYBOX_HELP_DISJOINTING",
		start: "UIIT_CTL_ALCHEMYBOX_BUTTON_DISJOINTING_SLOT"
	},
	{
		tab: "dismantle",
		label: "UIIT_CTL_ALCHEMYBOX_TAP_DISMANTLING",
		help: "UIIT_STT_ALCHEMYBOX_HELP_DISMANTLING",
		start: "UIIT_CTL_ALCHEMYBOX_BUTTON_DISMANTLING"
	}
] as const;

// The classic modes each tab admits: a drop that would leave the
// tab's operation binds nothing.
const BOX_TAB_MODES = {
	manufacture: [ "advanced" ],
	strengthen: [ "reinforce", "magic", "attribute" ],
	disjoint: [ "compound" ],
	dismantle: [ "dissolve" ]
} as const;

/*
================
alchemyBoxTabMode

The mode a tab starts from before any drop picks its operation.
================
*/
export function alchemyBoxTabMode( tab: AlchemyBoxTab ): AlchemyMode {
	return tab === "manufacture" ?
		"advanced" :
		tab === "disjoint" ?
		"compound" :
		tab === "dismantle" ?
		"dissolve" :
		"reinforce";
}

/*
================
alchemyBoxSelection

A drop on the tabbed window: alchemySelection's rules with the tab
holding the operation. A refusal from the classic rules passes
through, so the tabs refuse as the pages did.
================
*/
export function alchemyBoxSelection(
	tab: AlchemyBoxTab,
	mode: AlchemyMode,
	slots: readonly number[],
	item: InventoryItem,
	target?: InventoryItem
): { mode: AlchemyMode; slots: number[]; refusal?: string; } | null {
	if ( slots.includes( item.slot ) ) return alchemySelection( mode, slots, item, target );
	const next = alchemySelection( mode, slots, item, target );
	if ( !next || next.refusal ) return next;
	return BOX_TAB_MODES[tab].some( mode => mode === next.mode ) ? next : null;
}

/*
================
alchemyDisjointAll

The Disjoint tab's all-slots press: the bag's first Void Rondo and
every material stack (the page's eight slots), in slot order, with
the total count the run processes. No rondo or no material refuses
with the window's own lines.
================
*/
export function alchemyDisjointAll(
	inventory: readonly InventoryItem[]
): { slots: number[]; quantity: number; } | { refusal: string; } {
	const rondo = inventory.find( i => i.codename === VOID_RONDO && i.slot >= 13 );
	if ( !rondo ) return { refusal: "UIIT_MSG_ENCHANT_LOAD_RONDO1_FIRST" };
	const materials = inventory
		.filter( i => (i.typeFlags & 0xfffe) === ALCHEMY_MATERIAL_FLAGS && i.slot >= 13 )
		.sort( ( a, b ) => a.slot - b.slot )
		.slice( 0, 8 );
	if ( !materials.length ) return { refusal: "UIIT_MSG_ENCHANT_NOT_LOAD_MATERIAL" };
	return {
		slots: [ rondo.slot, ...materials.map( i => i.slot ) ],
		quantity: materials.reduce( ( n, i ) => n + i.quantity, 0 )
	};
}

/*
================
alchemyBoxTip

The tip line under the tabbed window's slots: the slot text the
native box shows for the place the player is about to fill (its
UIIT_STT_ALCHEMYBOX_TIP_* rows). A degree-12 piece on the Dismantle
tab names the advanced materials it yields.
================
*/
export function alchemyBoxTip(
	tab: AlchemyBoxTab,
	slots: readonly number[],
	inventory: readonly InventoryItem[]
): string {
	const at = ( index: number ) => inventory.find( i => i.slot === slots[index] );
	if ( tab === "disjoint" ) {
		return slots.length ?
			"UIIT_STT_ALCHEMYBOX_TIP_DISJOINTING_BYPRODUCT_SLOT" :
			"UIIT_STT_ALCHEMYBOX_TIP_DISJOINTING_MAIN_SLOT";
	}
	if ( tab === "manufacture" ) {
		return slots.length ?
			"UIIT_STT_ALCHEMYBOX_TIP_MANUFACTURING_ELEMENT_SLOT" :
			"UIIT_STT_ALCHEMYBOX_TIP_MANUFACTURING_MAIN_SLOT";
	}
	if ( tab === "dismantle" ) {
		if ( !slots.length ) return "UIIT_STT_ALCHEMYBOX_TIP_DISMANTLING_MAIN_SLOT";
		const equipment = at( 1 ) ?? at( 0 ),
			itemClass = equipment?.tooltip?.fields?.["itemClass"];
		if (
			equipment && equipment.codename !== VOID_RONDO && equipment.codename !== DESTROYER_RONDO &&
			itemClass !== undefined && Math.trunc( (itemClass - 1) / 3 ) + 1 >= 12
		) {
			return "UIIT_STT_ALCHEMYBOX_TIP_DISMANTLING_EQUIPMENT_SLOT_NEW";
		}
		return "UIIT_STT_ALCHEMYBOX_TIP_DISMANTLING_EQUIPMENT_SLOT";
	}
	if ( !slots.length ) return "UIIT_STT_ALCHEMYBOX_TIP_STRENGTHENING_EQUIPMENT_SLOT";
	if ( slots.length === 1 ) return "UIIT_STT_ALCHEMYBOX_TIP_STRENGTHENING_ITEM_SLOT";
	const reagent = at( 1 ),
		flags = (reagent?.typeFlags ?? 0) & 0xfffe;
	if ( MAGIC_STONE_FLAGS.some( stone => stone === flags ) || flags === ATTRIBUTE_STONE_FLAGS ) {
		return "UIIT_STT_ALCHEMYBOX_TIP_STRENGTHENING_ITEM_SLOT3";
	}
	return flags === ELIXIR_FLAGS ?
		"UIIT_STT_ALCHEMYBOX_TIP_STRENGTHENING_ITEM_SLOT2" :
		"UIIT_STT_ALCHEMYBOX_TIP_STRENGTHENING_BUTTON";
}

// 621D00's per-degree stone divisors, indexed by (class - 1) / 3.
const DISSOLVE_STONE_DIVISORS = [
	18750,
	34950,
	53668,
	72372,
	91150,
	114248,
	137882,
	164830,
	193862,
	225016,
	258436,
	294386
] as const;

/*
================
dissolveNeededSlots

621D00's bag-space estimate for a dissolve start, or null when the
published reference cannot supply it. The products take four element
stacks plus up to two attribute and two magic stones; each stone term
is its maximum draw - the item's price (type data +0xB0) scaled by
its magic-option count (instance +0xAC) for the magic term - over ten
times the degree's divisor, clamped to two. Price and divisor pass
through the original's float32 stores; the rest is double math with
the truncating cast 9C2660 makes. A class past the table has no
estimate (the original reads past its stack table); the start then
proceeds without the check.
================
*/
export function dissolveNeededSlots(
	price: number | undefined,
	itemClass: number | undefined,
	magicCount: number
): number | null {
	if ( price === undefined || itemClass === undefined ) return null;
	const degreeIndex = Math.trunc( (itemClass - 1) / 3 );
	if ( degreeIndex < 0 || degreeIndex >= DISSOLVE_STONE_DIVISORS.length ) return null;
	const divisor = Math.fround( DISSOLVE_STONE_DIVISORS[degreeIndex]! ),
		scaled = Math.fround( price ) * 10 / 100;
	return 4 +
		Math.min( Math.trunc( scaled / divisor ), 2 ) +
		Math.min( Math.trunc( scaled * magicCount / divisor ), 2 );
}
