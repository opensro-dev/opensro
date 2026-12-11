/*
===========================================================================

fellow-loadout.ts - the Fellow loadout's snapshot and command codecs

Port-only, later-native (v1.696; SRO_FELLOW_LOADOUT, #4797). The server
answers 0x3FE2 with a JSON snapshot of the summoned Fellow's worn gear,
readied skills and stored skill EXP, and takes the loadout's changes as a
tagged COS command (fellow_loadout.go). The worker decodes and encodes
here; hud/fellow-loadout-hud.ts owns what the player does with them.

===========================================================================
*/

export const OP_FELLOW_LOADOUT = 0x3fe2;
export const FELLOW_LOADOUT_TAG = 0xf1;
export const FELLOW_REMOVAL_RONDO = "ITEM_ETC_ARCHEMY_RONDO_01";

// The command's operations, in the server's order (fellow_loadout.go).
export const FELLOW_OP_QUERY = 0;
export const FELLOW_OP_EQUIP = 1;
export const FELLOW_OP_UNEQUIP = 2;
export const FELLOW_OP_READY = 3;
export const FELLOW_OP_FORGET = 4;
export const FELLOW_OP_WITHDRAW_SP = 5;
export const FELLOW_OP_TOGGLE = 6;

// Eight gear positions and six readied skills; a readied slot opens every
// 30 Fellow levels (0x6e3980: slot i is open while i <= level/30 + 7).
export const FELLOW_GEAR_SLOTS = 8;
export const FELLOW_READIED_SLOTS = 6;
export const FELLOW_SKILL_UNLOCK_LEVELS = 30;
// v1.696's own tooltip rows for the gear positions (textuisystem,
// UIIT_STT_PET2_ITEM_TOOLTIP_1..7); both tattoo positions read row 7.
export const FELLOW_GEAR_TEXT = [
	"UIIT_STT_PET2_ITEM_TOOLTIP_1",
	"UIIT_STT_PET2_ITEM_TOOLTIP_2",
	"UIIT_STT_PET2_ITEM_TOOLTIP_3",
	"UIIT_STT_PET2_ITEM_TOOLTIP_4",
	"UIIT_STT_PET2_ITEM_TOOLTIP_5",
	"UIIT_STT_PET2_ITEM_TOOLTIP_6",
	"UIIT_STT_PET2_ITEM_TOOLTIP_7",
	"UIIT_STT_PET2_ITEM_TOOLTIP_7"
] as const;

// The snapshot's bounds: the roles (ASS 3, PRO 4, ENC 5; 0x6e2ee0), the
// disabled-skill mask (one bit per readied slot) and the largest frame.
const ROLE_FIRST = 3;
const ROLE_LAST = 5;
const DISABLED_MASK_MAX = 0x3f; // a bit per readied slot
const SNAPSHOT_BYTES_MAX = 4096;
const NAME_LENGTH_MAX = 256;
const U32_MAX = 0xffffffff;
const OP_LAST = 6; // FELLOW_OP_TOGGLE
const BYTE_MAX = 255;
// The bag's compact type words: a Fellow skill book projects to 3/3/15/31
// (low two bits free), a gear piece to 3/1/15/n with n its position, the
// two tattoo positions sharing n = 7.
const BOOK_MASK = 0xfffc;
const BOOK_WORD = 0xffec;
const GEAR_MASK = 0x07fc;
const GEAR_WORD = 0x07ac;
const GEAR_POSITION_SHIFT = 11;
const GEAR_POSITION_LAST = 7;

export interface FellowSlot {
	readonly id: number;
	readonly name: string;
}

/*
================
FellowLoadout

The snapshot the server sends: unlocked counts the open readied slots,
disabledSkills holds a bit per readied slot the Fellow skips.
================
*/
export interface FellowLoadout {
	readonly gid: number;
	readonly ref: number;
	readonly role: number;
	readonly unlocked: number;
	readonly gear: readonly (FellowSlot | null)[];
	readonly skills: readonly (FellowSlot | null)[];
	readonly storedSp: number;
	readonly disabledSkills: number;
}

/*
================
integer
================
*/
function integer( value: unknown, min: number, max: number ): value is number {
	return typeof value === "number" && Number.isInteger( value ) && value >= min && value <= max;
}

/*
================
fellowSlot
================
*/
function fellowSlot( item: unknown ): boolean {
	if ( item === null ) return true;
	if ( typeof item !== "object" ) return false;
	const row = item as Partial<FellowSlot>;
	return integer( row.id, 1, U32_MAX ) && typeof row.name === "string" && row.name.length <= NAME_LENGTH_MAX;
}

/*
================
slots
================
*/
function slots( value: unknown, size: number ): value is readonly (FellowSlot | null)[] {
	return Array.isArray( value ) && value.length === size && value.every( fellowSlot );
}

/*
================
decodeFellowLoadout

Throws on any field outside its bounds: the frame ends the session rather
than paint a loadout the server did not send.
================
*/
export function decodeFellowLoadout( payload: Uint8Array ): FellowLoadout {
	if ( payload.length > SNAPSHOT_BYTES_MAX ) throw Error( "Fellow loadout exceeds limit" );
	const row = JSON.parse( new TextDecoder( "utf-8", { fatal: true } ).decode( payload ) ) as
		| Partial<FellowLoadout>
		| null;
	if (
		!row || !integer( row.gid, 1, U32_MAX ) || !integer( row.ref, 1, U32_MAX ) ||
		!integer( row.role, ROLE_FIRST, ROLE_LAST ) || !integer( row.unlocked, 0, FELLOW_READIED_SLOTS ) ||
		!integer( row.storedSp, 0, U32_MAX ) || !integer( row.disabledSkills, 0, DISABLED_MASK_MAX ) ||
		!slots( row.gear, FELLOW_GEAR_SLOTS ) || !slots( row.skills, FELLOW_READIED_SLOTS )
	) throw Error( "Invalid Fellow loadout" );
	return row as FellowLoadout;
}

/*
================
fellowLoadoutCommand

The COS command's eight bytes: the Fellow's GID, the loadout tag, the
operation, the gear or readied position and the bag slot.
================
*/
export function fellowLoadoutCommand( gid: number, operation: number, position: number, slot: number ): Uint8Array {
	if (
		!integer( gid, 1, U32_MAX ) || !integer( operation, 0, OP_LAST ) ||
		!integer( position, 0, FELLOW_GEAR_SLOTS - 1 ) || !integer( slot, 0, BYTE_MAX )
	) throw Error( "Invalid Fellow loadout command" );
	const payload = Uint8Array.of( 0, 0, 0, 0, FELLOW_LOADOUT_TAG, operation, position, slot );
	new DataView( payload.buffer ).setUint32( 0, gid, true );
	return payload;
}

/*
================
isFellowBagItem

Whether a bag item fits the selected position: a skill book for a readied
slot, or the gear piece of that gear position.
================
*/
export function isFellowBagItem( flags: number, position: number, skills: boolean ): boolean {
	if ( skills ) return (flags & BOOK_MASK) === BOOK_WORD;
	return (flags & GEAR_MASK) === GEAR_WORD &&
		(flags >>> GEAR_POSITION_SHIFT) === Math.min( position + 1, GEAR_POSITION_LAST );
}
