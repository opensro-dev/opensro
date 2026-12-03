/*
===========================================================================

gameTree.mjs - the game's files, read where they are: overlays, then pk2

The JavaScript twin of scripts/core/game_tree.py, with the same rules. A
game path names one client file by its archive and its path in that
archive ("Media/server_dep/silkroad/textdata/itemdata.txt"). Its bytes
come from the first layer that holds it: each overlay folder in order (a
variant's own files, laid out as <archive>/<path>), then the archive,
read in place (pk2.mjs). Nothing is extracted: the extracted tree was a
byte-for-byte second copy of the archives (2,205 MiB of 2,248, #5204).

Lookups fold ASCII case only (pk2.foldAscii). A listing gives each
file's game path in its stored case.

===========================================================================
*/
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { gameRoot } from "../build/world/paths.mjs";
import { closeArchive, foldAscii, openArchive, readPayload } from "./pk2.mjs";

// The resource archives, by the name a game path starts with
// (game_tree.GAME_ARCHIVES).
export const GAME_ARCHIVES = Object.freeze( [ "Media", "Data", "Map", "Particles" ] );
const ARCHIVE_SUFFIX = ".pk2";
const SEPARATOR = "/";
const ARCHIVE_BY_FOLDED = new Map( GAME_ARCHIVES.map( name => [ foldAscii( name ), name ] ) );
const BACKSLASHES = /\\/g;
const EDGE_SEPARATORS = /^\/+|\/+$/g;

/*
================
splitGamePath

{ archive: its name as GAME_ARCHIVES spells it, inner: the folded path
inside }, or a throw. A folder may be the archive itself (an empty
inside path); a file may not.
================
*/
export function splitGamePath( gamePath, { folder = false } = {} ) {
	const clean = gamePath.replace( BACKSLASHES, SEPARATOR ).replace( EDGE_SEPARATORS, "" );
	const cut = clean.indexOf( SEPARATOR );
	const head = cut < 0 ? clean : clean.slice( 0, cut );
	const inner = cut < 0 ? "" : clean.slice( cut + 1 );
	const archive = ARCHIVE_BY_FOLDED.get( foldAscii( head ) );
	if ( !archive || !(inner || folder) ) {
		throw new Error( `Not a game path (archive/path): ${JSON.stringify( gamePath )}` );
	}
	return { archive, inner: foldAscii( inner ) };
}

/*
================
indexOverlay

One overlay folder, indexed once by folded game path: { root, files:
Map( folded -> { relative, file } ) }. An overlay is a variant's handful
of files, not a tree to walk on every lookup.
================
*/
function indexOverlay( root ) {
	const files = new Map();
	const entries = readdirSync( root, { recursive: true, withFileTypes: true } ).filter( entry => entry.isFile() );
	for ( const entry of entries ) {
		const file = path.join( entry.parentPath, entry.name );
		const relative = path.relative( root, file ).split( path.sep ).join( SEPARATOR );
		files.set( foldAscii( relative ), { relative, file } );
	}
	return { root, files };
}

/*
================
createGameTree

The game's files: overlays (first wins), then the archives under
archiveRoot (<name>.pk2 for each of GAME_ARCHIVES), each opened the first
time a path asks for it. close() releases the archives.
================
*/
export function createGameTree( { archiveRoot = gameRoot, overlays = [] } = {} ) {
	const tree = { archiveRoot, overlays: overlays.map( indexOverlay ), archives: new Map() };
	return {
		exists: gamePath => treeExists( tree, gamePath ),
		read: gamePath => treeRead( tree, gamePath ),
		digest: gamePath => createHash( "sha256" ).update( treeRead( tree, gamePath ) ).digest( "hex" ),
		files: folder => treeFiles( tree, folder ),
		close: () => closeTree( tree )
	};
}

/*
================
treeArchive
================
*/
function treeArchive( tree, name ) {
	let archive = tree.archives.get( name );
	if ( !archive ) {
		archive = openArchive( path.join( tree.archiveRoot, `${name}${ARCHIVE_SUFFIX}` ) );
		tree.archives.set( name, archive );
	}
	return archive;
}

/*
================
overlayFile

The overlay file that holds gamePath, or null.
================
*/
function overlayFile( tree, gamePath ) {
	const { archive, inner } = splitGamePath( gamePath );
	const key = `${foldAscii( archive )}${SEPARATOR}${inner}`;
	const holder = tree.overlays.find( overlay => overlay.files.has( key ) );
	return holder ? holder.files.get( key ).file : null;
}

/*
================
treeExists
================
*/
function treeExists( tree, gamePath ) {
	if ( overlayFile( tree, gamePath ) ) {
		return true;
	}
	const { archive, inner } = splitGamePath( gamePath );
	return treeArchive( tree, archive ).files.has( inner );
}

/*
================
treeRead

The file's bytes, or a throw (code ENOENT) naming the game path.
================
*/
function treeRead( tree, gamePath ) {
	const laid = overlayFile( tree, gamePath );
	if ( laid ) {
		return readFileSync( laid );
	}
	const { archive, inner } = splitGamePath( gamePath );
	const opened = treeArchive( tree, archive );
	const entry = opened.files.get( inner );
	if ( !entry ) {
		throw Object.assign( new Error( `${gamePath}: in no overlay and not in ${path.basename( opened.path )}` ), {
			code: "ENOENT"
		} );
	}
	return readPayload( opened, entry );
}

/*
================
treeFiles

Every file under folder (a game path, recursive), as game paths in their
stored case, sorted by folded path. An overlay's file stands in for the
archive's file of the same folded path.
================
*/
function treeFiles( tree, folder ) {
	const { archive, inner } = splitGamePath( folder, { folder: true } );
	const prefix = inner ? `${inner}${SEPARATOR}` : "";
	const listed = new Map();
	for ( const [key, entry] of treeArchive( tree, archive ).files ) {
		if ( key.startsWith( prefix ) ) listed.set( key, entry.path );
	}
	const overlayPrefix = `${foldAscii( archive )}${SEPARATOR}${prefix}`;
	for ( const overlay of [ ...tree.overlays ].reverse() ) {
		laidUnder( overlay, overlayPrefix ).forEach( ( [key, relative] ) => listed.set( key, relative ) );
	}
	const keys = [ ...listed.keys() ].sort( ( one, other ) => one < other ? -1 : one > other ? 1 : 0 );
	return keys.map( key => `${archive}${SEPARATOR}${listed.get( key )}` );
}

/*
================
laidUnder

An overlay's files under a folded prefix (archive included), as [ folded
path inside the archive, stored path inside the archive ] pairs.
================
*/
function laidUnder( overlay, prefix ) {
	const pairs = [];
	for ( const [key, { relative }] of overlay.files ) {
		if ( !key.startsWith( prefix ) ) continue;
		pairs.push( [
			key.slice( key.indexOf( SEPARATOR ) + 1 ),
			relative.slice( relative.indexOf( SEPARATOR ) + 1 )
		] );
	}
	return pairs;
}

/*
================
closeTree
================
*/
function closeTree( tree ) {
	tree.archives.forEach( closeArchive );
	tree.archives.clear();
}
