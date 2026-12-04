/*
===========================================================================

fortressFlagRoster.mjs - the fortress crest banners force_addobject.txt adds

Client_LoadGameDataTables reads textdata\force_addobject.txt (client
723FE0, loader mode 0x3D in 7F22D0) and Client_SpawnWorldEnvironmentObjects
(client 7D5360) adds every row to the world as a dynamic object keyed
((type * 2 | union) << 23) | fortressId (client 7F5478..7F5494). Type 0 rows
are fortress crest holders: the crest manager re-skins them with the
holder's guild crest, or its union crest when the union column is 1
(client 4B89F0). The v1.150 file has twelve fortress_flag.bsr banners, all
FORTRESS_JANGAN, type 0, six guild and six union.

The banner is baked like a stall booth, a BSR-keyed secondary resource,
and its placements ride on its manifest row.

===========================================================================
*/

import { TEXTDATA_FOLDER } from "../../lib/gameTree.mjs";
import { readGameTextDataRows } from "../shared/textDataIo.mjs";
import { normalizeBsrResourcePath } from "./resourceGlbOutput.mjs";
import { compareText } from "../shared/textOrder.mjs";

export const FORTRESS_FLAG_KIND = "fortress-flag";

// force_addobject.txt columns (the file's header line).
const COLUMN_SERVICE = 0;
const COLUMN_BSR = 1;
const COLUMN_REGION_X = 2;
const COLUMN_REGION_Y = 3;
const COLUMN_X = 4;
const COLUMN_Y = 5;
const COLUMN_Z = 6;
const COLUMN_YAW = 7;
const COLUMN_TYPE = 8;
const COLUMN_UNION = 9;
const COLUMN_FORTRESS = 10;
const IN_SERVICE = "1";
// The record's region id is (y << 8) | x, its two bytes at +0x1C / +0x1D.
const REGION_ROW_SHIFT = 8;
const REGION_BYTE_MAX = 0xff;

/*
================
number
================
*/
function number( value, label ) {
	const n = Number( String( value ?? "" ).trim() );
	if ( !Number.isFinite( n ) ) throw new Error( `[npc] force_addobject.txt ${label}: ${JSON.stringify( value )}` );
	return n;
}

/*
================
regionByte
================
*/
function regionByte( value, label ) {
	const n = number( value, label );
	if ( !Number.isInteger( n ) || n < 0 || n > REGION_BYTE_MAX ) {
		throw new Error( `[npc] force_addobject.txt ${label}: ${value}` );
	}
	return n;
}

/*
================
collectFortressFlagRoster

One secondary resource request per BSR the in-service rows name, each
with its placements in file order.
================
*/
export function collectFortressFlagRoster( rows ) {
	const resources = new Map();
	rows.forEach( ( cols, index ) => {
		if ( cols[COLUMN_SERVICE]?.trim() !== IN_SERVICE || cols.length <= COLUMN_FORTRESS ) return;
		const label = `row ${index + 1}`;
		const bsrPath = normalizeBsrResourcePath( cols[COLUMN_BSR].trim() );
		const resource = resources.get( bsrPath ) ?? {
			bsrPath,
			kind: FORTRESS_FLAG_KIND,
			isMob: false,
			fields: { requiredBy: [], placements: [] },
			requiredStates: []
		};
		resource.fields.placements.push( {
			regionId: (regionByte( cols[COLUMN_REGION_Y], label ) << REGION_ROW_SHIFT) |
				regionByte( cols[COLUMN_REGION_X], label ),
			x: number( cols[COLUMN_X], label ),
			y: number( cols[COLUMN_Y], label ),
			z: number( cols[COLUMN_Z], label ),
			yaw: number( cols[COLUMN_YAW], label ),
			type: number( cols[COLUMN_TYPE], label ),
			union: number( cols[COLUMN_UNION], label ),
			fortress: cols[COLUMN_FORTRESS].trim()
		} );
		resources.set( bsrPath, resource );
	} );
	return [ ...resources.values() ].sort( ( a, b ) => compareText( a.bsrPath, b.bsrPath ) );
}

/*
================
loadFortressFlagRoster
================
*/
export function loadFortressFlagRoster( folder = TEXTDATA_FOLDER ) {
	return collectFortressFlagRoster( readGameTextDataRows( `${folder}/force_addobject.txt` ) );
}
