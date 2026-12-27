/*
===========================================================================

JMXVOBJI1000.mjs - the map's object.ifo: every placed object and its flags

Reads the object.ifo table: a signature line, a declared row count and one
row per placed object (id, flags, asset path).

===========================================================================
*/
import { readFile } from "node:fs/promises";
import { VOBJI_SIGNATURE } from "../constants.mjs";
import { normalizeAssetPath } from "../paths.mjs";
import { decodeJmxText } from "../../shared/jmxBinaryReader.mjs";

// The two header lines: the signature and the declared row count.
const HEADER_LINES = 2;
// A row's line number in the file: the header plus its own position.
const FIRST_ROW_LINE = 3;
// id, flags (hex or decimal) and the quoted asset path.
const ROW_PATTERN = /^(\d+)\s+(0x[0-9a-fA-F]+|\d+)\s+"([^"]*)"\s*$/;
const DECIMAL_RADIX = 10;
const AUTO_RADIX = 0;

/*
================
readJmxMapObjectInfo

The file as decoded CP949 text, parsed (JMXVOBJI1000).
================
*/
export async function readJmxMapObjectInfo( sourcePath ) {
	const bytes = await readFile( sourcePath );
	return parseJmxMapObjectInfo( decodeJmxText( bytes ), sourcePath );
}

/*
================
parseJmxMapObjectInfo

The table's signature, declared count and rows, by row id as well. A
missing signature, a broken count, a malformed row or a row count that
disagrees with the header is a broken file, never a short read.
================
*/
export function parseJmxMapObjectInfo( raw, sourcePath = "<memory>" ) {
	const lines = raw.split( /\r?\n/ ).map( ( line ) => line.trim() ).filter( Boolean );
	const signature = lines[0];

	if ( signature !== VOBJI_SIGNATURE ) {
		throw new Error( `${sourcePath}: expected ${VOBJI_SIGNATURE}, got ${signature || "<empty>"}` );
	}

	const declaredCount = Number.parseInt( lines[1], DECIMAL_RADIX );
	if ( !Number.isInteger( declaredCount ) ) {
		throw new Error( `${sourcePath}: invalid object.ifo count line: ${lines[1] ?? "<missing>"}` );
	}

	const entries = [];
	for ( const [lineIndex, line] of lines.slice( HEADER_LINES ).entries() ) {
		const match = ROW_PATTERN.exec( line );
		if ( !match ) {
			throw new Error( `${sourcePath}:${lineIndex + FIRST_ROW_LINE}: invalid object.ifo row: ${line}` );
		}

		const id = Number.parseInt( match[1], DECIMAL_RADIX );
		entries.push( {
			id,
			flags: Number.parseInt( match[2], AUTO_RADIX ),
			sourcePath: normalizeAssetPath( match[3] )
		} );
	}

	if ( entries.length !== declaredCount ) {
		throw new Error( `${sourcePath}: object.ifo declared ${declaredCount} rows but parsed ${entries.length}` );
	}

	return {
		sourcePath,
		signature,
		declaredCount,
		entries,
		entriesById: Object.fromEntries( entries.map( ( entry ) => [ String( entry.id ), entry ] ) )
	};
}
