/*
===========================================================================

itemNameCoverage.mjs - every active item has an English title

The rows come from the game's itemdata shards (gameItemDataRows) or from a
projected textdata folder on disk (folderItemDataRows, the server bundle).

===========================================================================
*/
import { readdirSync } from "node:fs";
import path from "node:path";
import { TEXTDATA_FOLDER } from "../../lib/gameTree.mjs";
import { listGameTextDataShards, readGameTextDataRows, readTextDataRowsSync } from "./textDataIo.mjs";

// The itemdata shards (itemdata.txt lists them; every shard is one).
const ITEM_DATA_SHARD = /^itemdata.*\.txt$/i;

/*
================
gameItemDataRows

Every row of the game's itemdata shards.
================
*/
export function gameItemDataRows() {
	return listGameTextDataShards( TEXTDATA_FOLDER, ITEM_DATA_SHARD ).flatMap( name =>
		readGameTextDataRows( `${TEXTDATA_FOLDER}/${name}` )
	);
}

/*
================
folderItemDataRows

Every row of the itemdata shards in a textdata folder on disk.
================
*/
export function folderItemDataRows( folder ) {
	return readdirSync( folder ).filter( name => ITEM_DATA_SHARD.test( name ) ).flatMap( name =>
		readTextDataRowsSync( path.join( folder, name ) )
	);
}

// A new retail gap must stop publication, not become another invisible tooltip.
// This checks all active refs, and all authored item titles (including inactive
// content). Descriptions are optional body text and deliberately excluded.
export function assertItemNameCoverage( itemRows, entries ) {
	const missing = [];
	const valid = value => typeof value === "string" && value.trim() && !/^(?:-|xxx|null|0)$/i.test( value.trim() );
	let activeItems = 0;
	for ( const row of itemRows ) {
		if ( row[0].trim() !== "1" || row.length < 9 ) continue;
		activeItems++;
		const symbol = row[5] === "xxx" && /^ITEM_ETC_GOLD_0[1-3]$/.test( row[2] ) ? "SN_ITEM_ETC_GOLD" : row[5];
		if ( !valid( entries[symbol] ) ) missing.push( `${row[1]} ${row[2]} -> ${symbol}` );
	}
	for ( const [symbol, value] of Object.entries( entries ) ) {
		if ( symbol.startsWith( "SN_ITEM_" ) && !symbol.includes( "_TT_DESC" ) && !valid( value ) ) {
			missing.push( symbol );
		}
	}
	if ( missing.length ) throw Error( `Missing item English titles (${missing.length}):\n${missing.join( "\n" )}` );
	return {
		activeItems,
		itemTitles:
			Object.keys( entries ).filter( symbol => symbol.startsWith( "SN_ITEM_" ) && !symbol.includes( "_TT_DESC" ) )
				.length
	};
}
