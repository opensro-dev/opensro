/*
===========================================================================

tooltipStream.mjs - keep release-only item shards in one transfer file

The public site still gets one JSON file per item. The archive writer
expands these strings directly into regular members. The normal preview
build continues to write a browsable tree.

===========================================================================
*/
import path from "node:path";

const ITEM_FILE = /^[1-9]\d*\.json$/;

/*
================
tooltipStream
================
*/
export function tooltipStream( out, release, writeOther ) {
	const dir = path.join( out, "tooltip", "items" );
	const items = [];
	return {
		write( target, data ) {
			const name = path.basename( target );
			if ( path.dirname( target ) !== dir || !ITEM_FILE.test( name ) ) {
				writeOther( target, data );
				return;
			}
			items.push( [ name, data ] );
		},
		finish( count ) {
			if ( !count || items.length !== count ) throw Error( "Incomplete tooltip item stream" );
			return JSON.stringify( { release, count, items } );
		}
	};
}
