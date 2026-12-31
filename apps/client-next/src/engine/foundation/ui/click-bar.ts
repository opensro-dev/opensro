/*
===========================================================================

click-bar.ts - the Click bar's slots and options (port-only)

Port-only, custom (Experimental "Click bar"). A bar of ten more shortcuts
for the mouse.
The server stores 51 quickslots and never hears of these: the browser
keeps them per character, under slot numbers past every server slot and
every v1.696 one, so the shared slot drawing, dragging and activation serve
them. An item is remembered by what it is and not only where it lay, so its
shortcut follows it through the bag and returns when it is bought again.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import { quickSlot, type QuickSlot } from "@/engine/foundation/gameplay/quickslots";

export const CLICK_BAR_FIRST_SLOT = 121; // V1696_QUICK_SLOT_COUNT: after every bar there is
export const CLICK_BAR_SLOTS = 10;
export const CLICK_BAR_SLOT_END = 131; // one past the last

const RECORD_VERSION = 1;
const BAG_KIND = 0x46; // 0x57295c
const EQUIPMENT_KIND = 0x47; // 0x57295c
const SKILL_KIND = 0x49; // 0x57295c
const EQUIPMENT_SLOTS = 13; // 0x59bf50
const MAX_REF_OBJ_ID = 0xffffffff; // item reference wire width
const MAX_ICON_LENGTH = 260; // a published icon path
const MAX_CHARACTERS = 64; // the oldest bar goes first

/*
================
ClickBarRow

An item's row also names the item and its icon, drawn faded while the bag
holds none.
================
*/
export interface ClickBarRow extends QuickSlot {
	readonly refObjId?: number;
	readonly icon?: string;
}

/*
================
ClickBarOptions
================
*/
export interface ClickBarOptions {
	readonly open: boolean;
	readonly vertical: boolean;
	readonly double: boolean;
	readonly transparent: boolean;
	readonly slotLock: boolean;
	readonly positionLock: boolean;
	readonly position: readonly [number, number] | null;
}

/*
================
ClickBarRecord

One look for the browser, one set of shortcuts per character scope.
================
*/
export interface ClickBarRecord {
	readonly version: number;
	readonly options: ClickBarOptions;
	readonly bars: readonly (readonly [string, readonly ClickBarRow[]])[];
}

const SWITCHES = [ "open", "vertical", "double", "transparent", "slotLock", "positionLock" ] as const;

/*
================
defaultClickBar
================
*/
export function defaultClickBar(): ClickBarRecord {
	return {
		version: RECORD_VERSION,
		options: {
			open: true,
			vertical: false,
			double: false,
			transparent: true,
			slotLock: false,
			positionLock: false,
			position: null
		},
		bars: []
	};
}

/*
================
isClickBarSlot
================
*/
export function isClickBarSlot( slot: number ): boolean {
	return Number.isInteger( slot ) && slot >= CLICK_BAR_FIRST_SLOT && slot < CLICK_BAR_SLOT_END;
}

/*
================
isItemRow
================
*/
function isItemRow( row: QuickSlot ): boolean {
	return row.kind === BAG_KIND || row.kind === EQUIPMENT_KIND;
}

/*
================
clickBarRow
================
*/
function clickBarRow( value: unknown ): ClickBarRow {
	const row = value as ClickBarRow;
	if ( !row || !isClickBarSlot( row.slot ) ) throw Error( "Invalid Click bar slot" );
	const binding = quickSlot( row, CLICK_BAR_SLOT_END );
	if ( !isItemRow( binding ) ) return binding;
	const { refObjId, icon } = row;
	if ( !Number.isInteger( refObjId ) || refObjId! <= 0 || refObjId! > MAX_REF_OBJ_ID ) {
		throw Error( "Invalid Click bar item" );
	}
	const drawn = typeof icon === "string" && icon.length <= MAX_ICON_LENGTH;
	return { ...binding, refObjId, ...(drawn ? { icon } : {}) };
}

/*
================
clickBarOptions
================
*/
function clickBarOptions( value: unknown ): ClickBarOptions {
	const options = value as ClickBarOptions;
	if ( !options || SWITCHES.some( key => typeof options[key] !== "boolean" ) ) {
		throw Error( "Invalid Click bar options" );
	}
	const { open, vertical, double, transparent, slotLock, positionLock, position } = options;
	if (
		position !== null && !(Array.isArray( position ) && position.length === 2 && position.every( Number.isFinite ))
	) {
		throw Error( "Invalid Click bar position" );
	}
	return {
		open,
		vertical,
		double,
		transparent,
		slotLock,
		positionLock,
		position: position ? [ position[0], position[1] ] : null
	};
}

/*
================
clickBarRecord
================
*/
export function clickBarRecord( value: unknown ): ClickBarRecord {
	const record = value as ClickBarRecord;
	if ( record?.version !== RECORD_VERSION || !Array.isArray( record.bars ) ) throw Error( "Invalid Click bar" );
	const bars = record.bars.map( ( [scope, rows] ) => {
		if ( typeof scope !== "string" || !Array.isArray( rows ) ) throw Error( "Invalid Click bar character" );
		const checked = rows.map( clickBarRow );
		if ( new Set( checked.map( row => row.slot ) ).size !== checked.length ) {
			throw Error( "Duplicate Click bar slot" );
		}
		return [ scope, checked ] as const;
	} );
	return { version: RECORD_VERSION, options: clickBarOptions( record.options ), bars: bars.slice( -MAX_CHARACTERS ) };
}

/*
================
clickBarRows
================
*/
export function clickBarRows( record: ClickBarRecord, scope: string ): readonly ClickBarRow[] {
	return record.bars.find( bar => bar[0] === scope )?.[1] ?? [];
}

/*
================
withClickBar

stored is what the browser holds now: another tab may have saved another
character since this one read it, so only this scope's bar is replaced.
================
*/
export function withClickBar(
	stored: ClickBarRecord,
	options: ClickBarOptions,
	scope: string,
	rows: readonly ClickBarRow[]
): ClickBarRecord {
	const others = stored.bars.filter( bar => bar[0] !== scope );
	return clickBarRecord( { version: RECORD_VERSION, options, bars: [ ...others, [ scope, rows ] ] } );
}

/*
================
bindClickBar

The rows after one slot is written; an item's row takes its identity from
the bag. A row naming an item the bag does not hold changes nothing.
================
*/
export function bindClickBar(
	rows: readonly ClickBarRow[],
	binding: QuickSlot,
	game: GameplayState
): readonly ClickBarRow[] {
	const others = rows.filter( row => row.slot !== binding.slot );
	if ( binding.kind === 0 ) return others;
	if ( !isItemRow( binding ) ) return [ ...others, quickSlot( binding, CLICK_BAR_SLOT_END ) ];
	const slot = binding.payload + (binding.kind === BAG_KIND ? EQUIPMENT_SLOTS : 0);
	const item = game.inventory.find( entry => entry.slot === slot );
	if ( !item ) return rows;
	const { icon, refObjId } = item;
	return [ ...others, clickBarRow( { ...binding, refObjId, icon } ) ];
}

/*
================
resolveClickBarRow

What the row means now, or null while it means nothing: a skill the
character lost, or an item the bag no longer holds. A moved item is found
again by what it is.
================
*/
export function resolveClickBarRow( row: ClickBarRow, game: GameplayState ): ClickBarRow | null {
	if ( row.kind === SKILL_KIND ) {
		return game.skills?.includes( row.payload ) || game.spiritSkills?.includes( row.payload ) ? row : null;
	}
	if ( !isItemRow( row ) ) return row;
	const slot = row.payload + (row.kind === BAG_KIND ? EQUIPMENT_SLOTS : 0);
	if ( game.inventory.some( item => item.slot === slot && item.refObjId === row.refObjId ) ) return row;
	const moved = game.inventory.find( item => item.refObjId === row.refObjId );
	if ( !moved ) return null;
	return moved.slot < EQUIPMENT_SLOTS ?
		{ ...row, kind: EQUIPMENT_KIND, payload: moved.slot } :
		{ ...row, kind: BAG_KIND, payload: moved.slot - EQUIPMENT_SLOTS };
}
