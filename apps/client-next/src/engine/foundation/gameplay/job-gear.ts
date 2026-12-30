/*
===========================================================================

job-gear.ts - the hunters' and thieves' own gear, and where it is worn

Port-only, later-native (v1.696), behind the server's SRO_JOB_EQUIPMENT
(#4575). Ten kinds of piece for each of the two jobs, worn in a bag of
eleven slots beside the ordinary equipment. The build stages them under type
3/1/8, which v1.150 does not use, numbered 1 to 10 for hunters and 11 to 20
for thieves; the server's jobgear package reads the same type.

A piece has the stat columns of an ordinary weapon, armour or jewel and asks
for a job level instead of a character level.

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import { ITEM_REQUIREMENT_SLOTS } from "@/engine/contracts/item-wire-fields";

// The server's movement bytes for a piece put on and taken off.
export const JOB_GEAR_MOVE_ON = 0x2f;
export const JOB_GEAR_MOVE_OFF = 0x30;

// The id prefix of the job page's slots.
export const JOB_GEAR_CONTROL = "job-gear:";

// Ten places and a second ring.
export const JOB_GEAR_SLOTS = 11;
// The packed type word is tid1<<2 | tid2<<5 | tid3<<7 | tid4<<11; this mask
// keeps TID1..TID3, and the kind is 3/1/8.
const TYPE_KIND_MASK = 0x7fe;
const JOB_GEAR_KIND = 0x42c;
const EQUIPMENT_KIND = 0x2c;
const TID3_SHIFT = 7;
const TID4_SHIFT = 11;

const JOB_THIEF = 2;
const JOB_HUNTER = 3;
const PLACES = 10;
const RING_PLACE = 10;
// Each place's slot, in the order of the ordinary equipment: hat, chest,
// shoulders, gloves, trousers, shoes, weapon, earring, necklace, ring.
const PLACE_SLOTS = [ 0, 2, 1, 4, 3, 5, 6, 7, 8, 9 ] as const;

// The ordinary equipment a piece stands in for, by TID3. The armour's and the
// jewels' parts come in the order of the places.
const WEAPON_PLACE = 7;
const FIRST_JEWEL_PLACE = 8;
const WEAPON_FAMILY = 6;
const ARMOUR_FAMILY = 1;
const JEWEL_FAMILY = 5;

// A requirement of these types is a job level of the later client, which goes
// to 120; a job of this game goes to 7.
const REQUIRES_THIEF = 3;
const REQUIRES_HUNTER = 4;
const LATER_JOB_LEVELS = 120;
const JOB_LEVELS = 7;

/*
================
JobGearPiece
================
*/
export interface JobGearPiece {
	readonly job: number;
	readonly place: number;
}

/*
================
jobGearPiece

The piece a type word names, or null for any other item.
================
*/
export function jobGearPiece( typeFlags: number ): JobGearPiece | null {
	const number = typeFlags >>> TID4_SHIFT;
	if ( (typeFlags & TYPE_KIND_MASK) !== JOB_GEAR_KIND || number < 1 || number > 2 * PLACES ) return null;
	return number > PLACES ? { job: JOB_THIEF, place: number - PLACES } : { job: JOB_HUNTER, place: number };
}

/*
================
jobGearFits

Whether an item is worn in slot. A ring has two.
================
*/
export function jobGearFits( typeFlags: number, slot: number ): boolean {
	const piece = jobGearPiece( typeFlags );
	if ( !piece ) return false;
	const own = PLACE_SLOTS[piece.place - 1]!;
	return slot === own || piece.place === RING_PLACE && slot === own + 1;
}

/*
================
jobGearSlot

Where an item goes when it is put on: the place asked for if it fits there,
else its own, and for a ring the free one of its two. Null for an item that
is no job gear.
================
*/
export function jobGearSlot( typeFlags: number, worn: readonly InventoryItem[], asked?: number ): number | null {
	const fitting = Array.from( { length: JOB_GEAR_SLOTS }, ( _, slot ) => slot )
		.filter( slot => jobGearFits( typeFlags, slot ) );
	if ( asked !== undefined && fitting.includes( asked ) ) return asked;
	return fitting.find( slot => !worn.some( row => row.slot === slot ) ) ?? fitting[0] ?? null;
}

/*
================
standInType

The type word of the ordinary equipment a piece stands in for, whose stat
rows, sounds and place in a sorted bag it has. A weapon has no kind of its
own. Any other item's word comes back as it is.
================
*/
export function standInType( typeFlags: number ): number {
	const piece = jobGearPiece( typeFlags );
	if ( !piece ) return typeFlags;
	if ( piece.place === WEAPON_PLACE ) return equipmentType( WEAPON_FAMILY, 0 );
	if ( piece.place < FIRST_JEWEL_PLACE ) return equipmentType( ARMOUR_FAMILY, piece.place );
	return equipmentType( JEWEL_FAMILY, piece.place - FIRST_JEWEL_PLACE + 1 );
}

/*
================
equipmentType
================
*/
function equipmentType( family: number, part: number ): number {
	return EQUIPMENT_KIND | family << TID3_SHIFT | part << TID4_SHIFT;
}

/*
================
jobGearLevel

The job level a piece asks for: 20, 50, 80, 100 and 120 of the later client
are 2, 3, 5, 6 and 7 here, as the server counts them. 0 asks for none.
================
*/
export function jobGearLevel( item: InventoryItem ): number {
	const fields = item.tooltip?.fields;
	if ( !fields || !jobGearPiece( item.typeFlags ) ) return 0;
	const later = ITEM_REQUIREMENT_SLOTS
		.filter( ( [type] ) => fields[type] === REQUIRES_THIEF || fields[type] === REQUIRES_HUNTER )
		.map( ( [, level] ) => fields[level] ?? 0 );
	return Math.ceil( Math.max( 0, ...later ) * JOB_LEVELS / LATER_JOB_LEVELS );
}

/*
================
jobGearAllowed

Whether a character of this job may wear the piece. The server decides; this
only marks the item.
================
*/
export function jobGearAllowed( item: InventoryItem, job: { type: number; grade: number; } | undefined ): boolean {
	const piece = jobGearPiece( item.typeFlags );
	return !piece || piece.job === job?.type && jobGearLevel( item ) <= job.grade;
}

/*
================
jobGearLevelText

The symbol of the later client's words for the job level a piece asks for.
================
*/
export function jobGearLevelText( piece: JobGearPiece ): string {
	return piece.job === JOB_THIEF ? "UIIT_STT_THIEF_LEVEL" : "UIIT_STT_HUNTER_LEVEL";
}
