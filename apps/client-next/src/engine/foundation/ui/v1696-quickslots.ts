/*
===========================================================================

v1696-quickslots.ts - validate browser-only extended quickslot records

The server owns slots below its wire limit. Local inventory bindings retain
item identity so a different item in the same bag position cannot activate.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import { EQUIPMENT_SLOT_COUNT } from "@/engine/foundation/gameplay/item-activation";
import { castableSkill } from "@/engine/foundation/gameplay/lent-skills";
import { quickSlot, type QuickSlot } from "@/engine/foundation/gameplay/quickslots";
import { SERVER_QUICK_SLOT_COUNT, V1696_QUICK_SLOT_COUNT } from "./under-menu-bar";

const INVENTORY_BAG_KIND = 0x46; // 0x57295c
const INVENTORY_EQUIPMENT_KIND = 0x47; // 0x57295c
const SKILL_KIND = 0x49; // 0x57295c
const MAX_REF_OBJ_ID = 0xffffffff; // item reference wire width

/*
================
V1696QuickslotRow
================
*/
export interface V1696QuickslotRow extends QuickSlot {
	readonly refObjId?: number;
}

/*
================
V1696QuickslotRecord
================
*/
export interface V1696QuickslotRecord {
	readonly rows: readonly V1696QuickslotRow[];
	readonly second: {
		readonly enabled: boolean;
		readonly open: boolean;
		readonly vertical: boolean;
		readonly double: boolean;
		readonly position: readonly [number, number] | null;
	};
}

/*
================
defaultV1696QuickslotRecord
================
*/
export function defaultV1696QuickslotRecord(): V1696QuickslotRecord {
	// Port-only, not native (v1.696 interface, #5118): browser-only second-bar
	// defaults. The second bar starts shown, as the original client shows it
	// (org_ss/bottem_menu.png); its option still turns it off.
	return { rows: [], second: { enabled: true, open: true, vertical: false, double: false, position: null } };
}

/*
================
v1696QuickslotRow
================
*/
function v1696QuickslotRow( value: unknown ): V1696QuickslotRow {
	if ( !value || typeof value !== "object" ) throw Error( "Invalid local quickslot" );
	const row = value as V1696QuickslotRow;
	if ( !Number.isInteger( row.slot ) || row.slot < SERVER_QUICK_SLOT_COUNT || row.slot >= V1696_QUICK_SLOT_COUNT ) {
		throw Error( "Invalid local quickslot index" );
	}
	const validated = quickSlot( row, V1696_QUICK_SLOT_COUNT );
	if ( validated.kind === INVENTORY_BAG_KIND || validated.kind === INVENTORY_EQUIPMENT_KIND ) {
		if ( !Number.isInteger( row.refObjId ) || row.refObjId! <= 0 || row.refObjId! > MAX_REF_OBJ_ID ) {
			throw Error( "Invalid local quickslot item reference" );
		}
		return { ...validated, slot: row.slot, refObjId: row.refObjId };
	}
	return { ...validated, slot: row.slot };
}

/*
================
v1696QuickslotRecord
================
*/
export function v1696QuickslotRecord( value: unknown ): V1696QuickslotRecord {
	if ( !value || typeof value !== "object" ) throw Error( "Invalid local quickslot record" );
	const record = value as V1696QuickslotRecord, second = record.second;
	if (
		!Array.isArray( record.rows ) || !second || typeof second !== "object" ||
		typeof second.enabled !== "boolean" || typeof second.open !== "boolean" ||
		typeof second.vertical !== "boolean" || typeof second.double !== "boolean"
	) {
		throw Error( "Invalid local quickslot record" );
	}
	const position = second.position;
	if (
		position !== null && (!Array.isArray( position ) || position.length !== 2 ||
			!position.every( Number.isFinite ))
	) throw Error( "Invalid second bar position" );
	const rows = record.rows.map( v1696QuickslotRow );
	if ( new Set( rows.map( row => row.slot ) ).size !== rows.length ) throw Error( "Duplicate local quickslot" );
	return { rows, second: { ...second, position: position ? [ position[0], position[1] ] : null } };
}

/*
================
v1696QuickslotBook
================
*/
export function v1696QuickslotBook( value: unknown ): Record<string, V1696QuickslotRecord> {
	if ( !value || typeof value !== "object" || Array.isArray( value ) ) throw Error( "Invalid quickslot book" );
	const book: Record<string, V1696QuickslotRecord> = Object.create( null );
	for ( const [scope, record] of Object.entries( value ) ) book[scope] = v1696QuickslotRecord( record );
	return book;
}

/*
================
localBinding
================
*/
export function localBinding(
	record: V1696QuickslotRecord,
	slot: number,
	game: GameplayState
): V1696QuickslotRow | null {
	// Port-only, not native (v1.696 interface, #5118): validate local bindings against current character state.
	const row = record.rows.find( entry => entry.slot === slot );
	if ( !row || row.kind === 0 ) return null;
	if ( row.kind === SKILL_KIND && !castableSkill( game, row.payload ) ) return null;
	if ( row.kind === INVENTORY_BAG_KIND || row.kind === INVENTORY_EQUIPMENT_KIND ) {
		const itemSlot = row.payload + (row.kind === INVENTORY_BAG_KIND ? EQUIPMENT_SLOT_COUNT : 0);
		if ( !game.inventory.some( item => item.slot === itemSlot && item.refObjId === row.refObjId ) ) return null;
	}
	return row;
}
