/*
===========================================================================

JMXV2DTI1001.mjs - the map's tile2d.ifo: every tile's picture and metadata

Reads the tile catalog: a signature line, a declared row count and one row
per tile (id, flags, category, picture and the optional brace-wrapped
metadata pairs).

===========================================================================
*/
import { readFile } from "node:fs/promises";
import { TILE2D_SIGNATURE } from "../constants.mjs";
import { normalizeAssetPath } from "../paths.mjs";
import { decodeJmxText } from "../../shared/jmxBinaryReader.mjs";

// The two header lines: the signature and the declared row count.
const HEADER_LINES = 2;
// A row's line number in the file: the header plus its own position.
const FIRST_ROW_LINE = 3;
// id, flags (hex or decimal), category, picture and the optional metadata.
const ROW_PATTERN = /^(\d+)\s+(0x[0-9a-fA-F]+|\d+)\s+"([^"]*)"\s+"([^"]*)"(?:\s+((?:\{[^}]*\}\s*)+))?$/;
// The metadata's brace-wrapped groups, and a {x,y} pair's own value.
const BRACE_PATTERN = /\{([^}]*)\}/g;
const PAIR_CELLS = 2;
const DECIMAL_RADIX = 10;
const AUTO_RADIX = 0;

/*
================
readJmxMapTileCatalog

The file as decoded CP949 text, parsed (JMXV2DTI1001).
================
*/
export async function readJmxMapTileCatalog( sourcePath ) {
	const bytes = await readFile( sourcePath );
	return parseJmxMapTileCatalog( decodeJmxText( bytes ), sourcePath );
}

/*
================
parseJmxMapTileCatalog

The catalog's signature, declared count and rows, by row id as well. A
missing signature, a broken count, a malformed row or a row count that
disagrees with the header is a broken file, never a short read.
================
*/
export function parseJmxMapTileCatalog( raw, sourcePath = "<memory>" ) {
	const lines = raw.split( /\r?\n/ ).map( ( line ) => line.trim() ).filter( Boolean );
	const signature = lines[0];

	if ( signature !== TILE2D_SIGNATURE ) {
		throw new Error( `${sourcePath}: expected ${TILE2D_SIGNATURE}, got ${signature || "<empty>"}` );
	}

	const declaredCount = Number.parseInt( lines[1], DECIMAL_RADIX );
	if ( !Number.isInteger( declaredCount ) ) {
		throw new Error( `${sourcePath}: invalid tile2d.ifo count line: ${lines[1] ?? "<missing>"}` );
	}

	const entries = [];
	for ( const [lineIndex, line] of lines.slice( HEADER_LINES ).entries() ) {
		const match = ROW_PATTERN.exec( line );
		if ( !match ) {
			throw new Error( `${sourcePath}:${lineIndex + FIRST_ROW_LINE}: invalid tile2d.ifo row: ${line}` );
		}

		const id = Number.parseInt( match[1], DECIMAL_RADIX );
		entries.push( {
			id,
			flags: Number.parseInt( match[2], AUTO_RADIX ),
			category: match[3],
			ddjFileName: normalizeAssetPath( match[4] ),
			metadata: parseTileCatalogMetadata( match[5] )
		} );
	}

	if ( entries.length !== declaredCount ) {
		throw new Error( `${sourcePath}: tile2d.ifo declared ${declaredCount} rows but parsed ${entries.length}` );
	}

	return {
		sourcePath,
		signature,
		declaredCount,
		entries,
		entriesById: Object.fromEntries( entries.map( ( entry ) => [ String( entry.id ), entry ] ) )
	};
}

/*
================
parseTileCatalogMetadata

A row's metadata: one brace group is the pair itself, several are a list,
and anything else parses as a bare pair. Absent metadata is null.
================
*/
function parseTileCatalogMetadata( value ) {
	if ( !value ) return null;
	const braceMatches = [ ...value.matchAll( BRACE_PATTERN ) ];
	if ( braceMatches.length > 0 ) {
		const entries = braceMatches.map( ( match ) => parseTileCatalogMetadataPair( match[1] ) );
		return entries.length === 1 ? entries[0] : { entries };
	}
	return parseTileCatalogMetadataPair( value );
}

/*
================
parseTileCatalogMetadataPair

One "x, y" pair, or the raw text kept as it was when it is not two
integers.
================
*/
function parseTileCatalogMetadataPair( value ) {
	const parts = value.split( "," ).map( ( part ) => Number.parseInt( part.trim(), DECIMAL_RADIX ) );
	if ( parts.length !== PAIR_CELLS || parts.some( ( part ) => !Number.isInteger( part ) ) ) {
		return { raw: value };
	}
	return { x: parts[0], y: parts[1] };
}
