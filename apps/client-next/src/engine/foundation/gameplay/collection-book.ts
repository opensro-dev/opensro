/*
===========================================================================

collection-book.ts - the Collection Book snapshot codec (port-only 0x3FD4)

#4898, a v1.188 port shown only on a shard running SRO_CAP110_TEMPLE.
Natively the book rides the player serialization at login (research/
findings/forgotten-world-collection-book-v1188.md, section 3); the port's
bootstrap is its own, so the shard sends the character's registered slots
as this frame instead, once at enter-world and after every registration
(port choice 3, internal/game/item/wire/collectionbook.go).

Body, little-endian: u8 themeCount, then per theme u32 themeID and u32
mask (bit slot-1 per registered slot), sorted by theme ID, only themes
with a non-zero mask. An empty book is a valid snapshot with themeCount
0: the client then knows the shard runs the book with nothing registered.
Nothing arrives when the switch is off.

===========================================================================
*/
import type { CollectionBookThemeState } from "@/engine/contracts/collection-book";
import { viewOf } from "@/engine/foundation/binary/byte-view";

export const OP_COLLECTION_BOOK_SNAPSHOT = 0x3fd4;
// The shard's four themes hold eight slots each; a mask is one dword.
export const COLLECTION_BOOK_MAX_SLOTS = 32;

/*
================
decodeCollectionBookSnapshot

The theme masks of a 0x3FD4 body. A truncated or malformed body throws:
the rest of the frame depends on the count, so a bad one is a protocol
error, never a partial book. The server sorts the themes and drops empty
masks; a body that does not is malformed too.
================
*/
export function decodeCollectionBookSnapshot( payload: Uint8Array ): CollectionBookThemeState[] {
	if ( payload.length < 1 ) throw new Error( "Truncated collection book snapshot" );
	// The count is one byte: the body must hold exactly that many theme
	// records, so a short or long frame is a protocol error.
	const count = payload[0]!;
	if ( payload.length !== 1 + 8 * count ) throw new Error( "Invalid collection book snapshot" );
	const view = viewOf( payload ), themes: CollectionBookThemeState[] = [];
	let previous = 0;
	for ( let i = 0; i < count; i++ ) {
		const at = 1 + 8 * i;
		const themeId = view.getUint32( at, true ), mask = view.getUint32( at + 4, true );
		if ( themeId === 0 || mask === 0 || themeId <= previous ) {
			throw new Error( "Invalid collection book snapshot" );
		}
		themes.push( { themeId, mask } );
		previous = themeId;
	}
	return themes;
}

/*
================
collectionBookSlotRegistered

Whether slot (1-based, up to COLLECTION_BOOK_MAX_SLOTS) stands in the
theme's mask (the native bit test subtracts one, finding section 1).
================
*/
export function collectionBookSlotRegistered( mask: number, slot: number ): boolean {
	if ( !Number.isInteger( slot ) || slot < 1 || slot > COLLECTION_BOOK_MAX_SLOTS ) return false;
	return ((mask >>> (slot - 1)) & 1) === 1;
}

// The item-use reply's u8 notice code is the low byte of the native result
// word (finding section 2): 0x18 is 0x1818, already registered.
export const COLLECTION_BOOK_ALREADY_REGISTERED_CODE = 0x18;

/*
================
collectionBookRegisteredCount

The slots a theme's mask stands for, up to `slots`: bits at or past the
theme's completion count do not count, as the native theme count is
incremented only by a slot the theme has (finding section 3).
================
*/
export function collectionBookRegisteredCount( mask: number, slots: number ): number {
	let n = mask >>> 0, count = 0;
	for ( let slot = 1; slot <= Math.min( slots, COLLECTION_BOOK_MAX_SLOTS ); slot++ ) {
		if ( (n & 1) === 1 ) count++;
		n >>>= 1;
	}
	return count;
}

// The talisman type word's fields: TID 3/3/12/5 packs field 1 at bit 2,
// field 2 at bit 5, field 3 at bit 7 and field 4 at bit 11 (the same
// layout inventory-sort.ts reads: typeFlags >>> 2 & 7, >>> 5 & 3,
// >>> 7 & 15, >>> 11 & 31).
const TALISMAN_TYPE_1 = 3, TALISMAN_TYPE_2 = 3, TALISMAN_TYPE_3 = 12, TALISMAN_TYPE_4 = 5;

/*
================
isCollectionBookTalisman

Whether an item's type word is one the book registers (3/3/12/5, the
kind the Forgotten World's drops carry). The slot the use sends is the
ordinary one; the server reads the theme and slot from the codename
(finding section 1).
================
*/
export function isCollectionBookTalisman( typeFlags: number ): boolean {
	return (typeFlags >>> 2 & 7) === TALISMAN_TYPE_1 && (typeFlags >>> 5 & 3) === TALISMAN_TYPE_2 &&
		(typeFlags >>> 7 & 15) === TALISMAN_TYPE_3 && (typeFlags >>> 11 & 31) === TALISMAN_TYPE_4;
}
