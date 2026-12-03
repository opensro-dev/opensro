/*
===========================================================================

resourceIo.mjs - shared game folders, text decoding and helpers for the
resource modules

The game folders are game paths read through the build's game tree
(lib/gameTree.mjs); readGameText decodes one game file the way the client
does. readText decodes a file on disk that is not a game file (an
import's staged layout).

===========================================================================
*/
import { readFile } from "node:fs/promises";
import path from "node:path";

import { publishFileFromTemp } from "./atomicPublish.mjs";
import { uniqueStrings } from "./collections.mjs";
import { buildGameTree, RESINFO_FOLDER, TEXTDATA_FOLDER } from "../../lib/gameTree.mjs";
import { listFiles, pathExists } from "../../lib/fsUtils.mjs";
import { writeJsonIfChanged } from "./jsonOut.mjs";
import { stripFullLineComment } from "./textDataIo.mjs";
import {
	extractedRoot,
	gameRoot,
	imagePublicRoot,
	imageSourceRoot,
	normalizeAssetPath,
	publicRoot,
	rebuildRoot,
	toGameRelative,
	toHex16
} from "../world/paths.mjs";

// Game folders (game paths, read through the game tree).
const MEDIA_FOLDER = "Media";
const DATA_FOLDER = "Data";
const FONT_FOLDER = "Media/fonts";
const EVENT_DATA_FOLDER = "Media/server_dep/silkroad/event";
// The client's text encodings: a UTF-16LE or UTF-8 byte-order mark, else CP949.
const UTF16LE_MARK = [ 0xff, 0xfe ];
const UTF16BE_MARK = [ 0xfe, 0xff ];
const UTF8_MARK = [ 0xef, 0xbb, 0xbf ];
const LEGACY_TEXT_ENCODING = "euc-kr";

// The converted music on disk: extraction turns the archive's OGG into
// MP3 (the open music question on #5300).
const musicSourceRoot = path.join( extractedRoot, "Music_mp3" );
const fontPublicRoot = path.join( publicRoot, "assets", "fonts" );
const audioPublicRoot = path.join( publicRoot, "assets", "audio" );
/*
================
startsWith
================
*/
function startsWith( bytes, mark ) {
	return bytes.length >= mark.length && mark.every( ( byte, index ) => bytes[index] === byte );
}

/*
================
decodeText

A client text file's bytes as text; name labels the refusal.
================
*/
function decodeText( bytes, name ) {
	if ( startsWith( bytes, UTF16LE_MARK ) ) return bytes.subarray( UTF16LE_MARK.length ).toString( "utf16le" );
	if ( startsWith( bytes, UTF16BE_MARK ) ) throw new Error( `Unsupported UTF-16BE text file: ${name}` );
	if ( startsWith( bytes, UTF8_MARK ) ) return bytes.subarray( UTF8_MARK.length ).toString( "utf8" );
	return new TextDecoder( LEGACY_TEXT_ENCODING ).decode( bytes );
}

/*
================
readText

A text file on disk that is not a game file.
================
*/
async function readText( sourcePath ) {
	return decodeText( await readFile( sourcePath ), sourcePath );
}

/*
================
readGameText

A game file's text (gamePath as "Media/...").
================
*/
async function readGameText( gamePath ) {
	return decodeText( buildGameTree().read( gamePath ), gamePath );
}
function cleanNumber( raw ) {
	return Number( String( raw ).replace( /f$/i, "" ) ) || 0;
}

/**
 * Tokenizer for HIERARCHICAL indented tab formats (textdata effectenvsnd.txt),
 * where leading tabs are indentation and an empty cell carries no meaning:
 * returns only the non-empty trimmed tokens, so `<1>`/`<2>`/`<3>` markers land
 * at index 0 whatever the nesting depth. NEVER use this for a column-indexed
 * table - dropping empty cells shifts every later column left; use
 * splitIndexedRowCells there instead.
 */
function splitHierarchyTokens( rawLine ) {
	return rawLine
		.split( "\t" )
		.map( ( cell ) => cell.trim() )
		.filter( ( cell ) => cell.length > 0 );
}

/**
 * Strict splitter for COLUMN-INDEXED tab tables (textdata regioninfo.txt):
 * trims each cell but PRESERVES empty cells so cells[n] always means column n.
 * A blank line yields [""] and a tabs-only line yields all-empty cells - the
 * caller decides row-ness (e.g. skip when every cell is empty). NEVER use this
 * for hierarchical indented formats - the indentation tabs would occupy the
 * leading indices; use splitHierarchyTokens there instead.
 */
function splitIndexedRowCells( rawLine ) {
	return rawLine.split( "\t" ).map( ( cell ) => cell.trim() );
}

const stripInlineComment = stripFullLineComment;

function stripQuotes( value ) {
	return value.replace( /^"+|"+$/g, "" ).trim();
}
const formatHexRegionId = toHex16;

const writeJson = writeJsonIfChanged;
const exists = pathExists;

/*
================
assertGameFileExists
================
*/
function assertGameFileExists( gamePath ) {
	if ( !buildGameTree().exists( gamePath ) ) {
		throw new Error( `Expected game file does not exist: ${gamePath}` );
	}
}

async function assertExists( targetPath ) {
	if ( !(await exists( targetPath )) ) {
		throw new Error( `Expected asset does not exist: ${targetPath}` );
	}
}
export {
	rebuildRoot,
	gameRoot,
	publicRoot,
	imageSourceRoot,
	imagePublicRoot,
	MEDIA_FOLDER,
	DATA_FOLDER,
	FONT_FOLDER,
	EVENT_DATA_FOLDER,
	RESINFO_FOLDER,
	TEXTDATA_FOLDER,
	fontPublicRoot,
	musicSourceRoot,
	audioPublicRoot,
	readText,
	readGameText,
	cleanNumber,
	splitHierarchyTokens,
	splitIndexedRowCells,
	stripInlineComment,
	stripQuotes,
	listFiles,
	normalizeAssetPath,
	uniqueStrings,
	toGameRelative,
	formatHexRegionId,
	writeJson,
	publishFileFromTemp,
	exists,
	assertExists,
	assertGameFileExists
};
