/*
===========================================================================

textDataIo.mjs - the native textdata framing, read from disk or the game

The server tables under the client's textdata folder are UTF-16LE with a
BOM, one row a line, tab-separated, // comments. The game-path readers
read them through the build's game tree (lib/gameTree.mjs), so a step is
keyed by the entries it read; the path readers remain for the lanes not
yet moved (#5204 lanes C-G) and go with the last of them.

===========================================================================
*/
import { readFileSync, readdirSync } from "node:fs";
import { readdir } from "node:fs/promises";

import { buildGameTree, canonicalGamePath } from "../../lib/gameTree.mjs";

const BYTE_ORDER_MARK = /^\ufeff/;
// A localized record ends at CR (797240 framing; readLocalizedTextDataRowsSync).
const LOCALIZED_RECORD_END = /\r\n?/;
const GAME_SEPARATOR = "/";

/**
 * Iterate decoded textdata framing without imposing a cell policy. Whole-line
 * comments and blank rows are optional; callers choose whether yielded rows
 * retain authored whitespace for position-sensitive tab formats.
 */
export function* iterateTextDataLines(
	rawText,
	{ trim = false, skipBlank = true, skipComments = true } = {}
) {
	for ( const rawLine of String( rawText ).split( /\r?\n/ ) ) {
		const framed = rawLine.trim();
		if ( skipBlank && !framed ) continue;
		if ( skipComments && framed.startsWith( "//" ) ) continue;
		yield trim ? framed : rawLine;
	}
}

export function stripFullLineComment( rawLine ) {
	return rawLine.trim().startsWith( "//" ) ? "" : rawLine;
}

/**
 * Read the native UTF-16LE textdata framing used by the synchronous data
 * builders. Content columns remain byte-for-byte equivalent after decoding:
 * only the BOM, blank rows, and whole-line comments are removed.
 */
export function readTextDataLinesSync( sourcePath ) {
	const text = readFileSync( sourcePath, "utf16le" ).replace( /^\ufeff/, "" );
	return [ ...iterateTextDataLines( text ) ];
}

/** Split a column-indexed textdata row without trimming or collapsing empty cells. */
export function splitTextDataRow( line ) {
	return line.split( "\t" );
}

/** Read framed textdata lines and split each into position-stable raw cells. */
export function readTextDataRowsSync( sourcePath ) {
	return readTextDataLinesSync( sourcePath ).map( splitTextDataRow );
}

/** 797240 localized-text framing: CR ends records; bare LF belongs to a
 * language cell. Splitting on every LF truncates multiline quest articles. */
export function readLocalizedTextDataRowsSync( sourcePath ) {
	const text = readFileSync( sourcePath, "utf16le" ).replace( /^\ufeff/, "" );
	return text.split( /\r\n?/ ).filter( line => line.trim() && !line.trimStart().startsWith( "//" ) ).map(
		splitTextDataRow
	);
}

/** Preserve the directory's native order; several table folds are last-row-wins. */
export function listTextDataShardNamesSync( textDataDirectory, fileNamePattern ) {
	return readdirSync( textDataDirectory ).filter( ( fileName ) => matches( fileNamePattern, fileName ) );
}

/** Async sibling for resource builders that use the BOM/codepage-aware readText helper. */
export async function listTextDataShardNames( textDataDirectory, fileNamePattern ) {
	return (await readdir( textDataDirectory )).filter( ( fileName ) => matches( fileNamePattern, fileName ) );
}

function matches( pattern, value ) {
	pattern.lastIndex = 0;
	return pattern.test( value );
}

// ============================================================================
// Game-path readers
// ============================================================================

/*
================
decodeTextData
================
*/
function decodeTextData( bytes ) {
	return bytes.toString( "utf16le" ).replace( BYTE_ORDER_MARK, "" );
}

/*
================
readGameTextDataLines

readTextDataLinesSync for a game path ("Media/server_dep/.../x.txt").
================
*/
export function readGameTextDataLines( gamePath ) {
	return [ ...iterateTextDataLines( decodeTextData( buildGameTree().read( gamePath ) ) ) ];
}

/*
================
readGameTextDataRows
================
*/
export function readGameTextDataRows( gamePath ) {
	return readGameTextDataLines( gamePath ).map( splitTextDataRow );
}

/*
================
readGameLocalizedTextDataRows

readLocalizedTextDataRowsSync for a game path: CR ends a record, a bare
LF belongs to a language cell.
================
*/
export function readGameLocalizedTextDataRows( gamePath ) {
	const text = decodeTextData( buildGameTree().read( gamePath ) );
	return text.split( LOCALIZED_RECORD_END ).filter( line => line.trim() && !line.trimStart().startsWith( "//" ) ).map(
		splitTextDataRow
	);
}

/*
================
gameTextDataExists
================
*/
export function gameTextDataExists( gamePath ) {
	return buildGameTree().exists( gamePath );
}

/*
================
listGameTextDataShards

The names of folder's own files (a game folder, not its subfolders) that
match pattern, in folded-name order: the order the client's textdata
folders list in today (98 native, 179 variant files, 12-03), which the
last-row-wins table folds keep.
================
*/
export function listGameTextDataShards( folder, pattern ) {
	const depth = canonicalGamePath( folder, { folder: true } ).split( GAME_SEPARATOR ).length + 1;
	return buildGameTree().files( folder ).map( gamePath => gamePath.split( GAME_SEPARATOR ) ).filter( parts =>
		parts.length === depth
	).map( parts => parts[parts.length - 1] ).filter( name => matches( pattern, name ) );
}
