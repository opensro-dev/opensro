/*
===========================================================================

avatarVisualOverrides.mjs - the avatar item visual-override table

Owns the parse of the native avataritemdata rows: which avatar item swaps a
body's animation set, with what priority, and which auxiliary BSR rides
along. Consumers ask for the parsed overrides and the animation states they
require; the table shape stays here.

Native anchors: 7F1EA0 reads an override row as item code, animation string,
extra resource, unsigned-byte priority; 7E03B0's unique-key tree returns the
first inserted value, so the first row for an item wins.

===========================================================================
*/

import { readGameTextDataRows } from "../shared/textDataIo.mjs";

// avataritemdata column layout, as read by 7F1EA0.
const COL_SERVICE = 0; // loader-consumed enable flag; 0 rows never register
const COL_ITEM_CODE = 1; // equipment codename the override binds to
const COL_ANIMATION = 2; // animation-set name the body switches to
const COL_EXTRA_BSR = 3; // optional auxiliary model resource
const COL_PRIORITY = 4; // unsigned-byte precedence between overrides
const OVERRIDE_ROW_CELLS = 5; // every authored row carries exactly these cells
const PRIORITY_MAX = 255; // the native field is one unsigned byte

/*
================
parseAvatarVisualOverrides

Rows -> { equipmentId: { animation, priority, additionalBsr } }. The first
row for an item wins (7E03B0); malformed rows throw, matching the native
loader's refusal to guess.
================
*/
export function parseAvatarVisualOverrides( rows, equipment ) {
	const byCode = new Map( [ ...equipment.values() ].map( ( row ) => [ row.code, row.id ] ) );
	const result = {};
	for ( const cells of rows ) {
		if ( Number( cells[COL_SERVICE] ) === 0 ) continue;
		if ( cells.length !== OVERRIDE_ROW_CELLS ) throw Error( "Invalid avatar visual override row" );
		const id = byCode.get( cells[COL_ITEM_CODE] );
		const priority = Number( cells[COL_PRIORITY] );
		if ( id === undefined ) throw Error( "Unknown avatar item " + cells[COL_ITEM_CODE] );
		if ( !Number.isInteger( priority ) || priority < 0 || priority > PRIORITY_MAX ) {
			throw Error( "Invalid avatar animation priority" );
		}
		const animation = cells[COL_ANIMATION];
		const additionalBsr = cells[COL_EXTRA_BSR].replaceAll( "\\", "/" ).toLowerCase();
		if (
			additionalBsr &&
			(!additionalBsr.startsWith( "res/" ) || !additionalBsr.endsWith( ".bsr" ) || additionalBsr.includes( ".." ))
		) {
			throw Error( "Invalid auxiliary avatar resource" );
		}
		if ( !Object.hasOwn( result, id ) ) result[id] = { animation, priority, additionalBsr };
	}
	return result;
}

/*
================
loadAvatarVisualOverrides

Read the override table at a game path and parse it against the equipment
records (see equipmentVisualRecords).
================
*/
export function loadAvatarVisualOverrides( gamePath, equipment ) {
	return parseAvatarVisualOverrides( readGameTextDataRows( gamePath ), equipment );
}

/*
================
avatarAnimationRequirements

8EADF0/8EA820 consume override sets independently of skillaniset rows.
Keep all authored state IDs for enabled override names; never synthesize a
missing state or borrow a similarly named resource from another body.
================
*/
export function avatarAnimationRequirements( bsr, overrides, skillRequirements ) {
	const result = new Map( [ ...skillRequirements ].map( ( [name, ids] ) => [ name, new Set( ids ) ] ) );
	for ( const row of Object.values( overrides ) ) {
		const name = row.animation.toLowerCase();
		if ( !name ) continue;
		const set = bsr.animationSets?.find( ( candidate ) => candidate.name.toLowerCase() === name );
		if ( !set ) continue;
		const ids = result.get( name ) ?? new Set();
		for ( const state of set.states ) {
			if ( state.animationPath ) ids.add( state.stateId );
		}
		result.set( name, ids );
	}
	return result;
}
