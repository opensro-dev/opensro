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

Every read, probe and listing is noted with the read tracker
(graph/reads.mjs noteGameRead) under its canonical name, the archive
then the folded path ("Media/res/icon.ddj"), so a build step is keyed by
the entries it read. The archives are opened untracked: a step depends
on the entries, not on the 1.2 GB file around them. gameReadDigest is
what a recorded game read holds now, for the action store and the lane
memo alike; an archive entry's digest is kept by its extent, since the
archive is opened read-only and never changes under a build.

The build reads one tree, buildGameTree(): the client's archives under
gameRoot.

===========================================================================
*/
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { LISTED, noteGameRead, untracked } from "../build/graph/reads.mjs";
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
// What a recorded game read holds when no layer has it (graph/action.mjs
// MISSING_DIGEST).
const MISSING_DIGEST = "missing";

let buildTree = null;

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
canonicalGamePath

The name a game path is noted and recorded under: the archive as
GAME_ARCHIVES spells it, then the folded path inside.
================
*/
export function canonicalGamePath( gamePath, options ) {
	const { archive, inner } = splitGamePath( gamePath, options );
	return inner ? `${archive}${SEPARATOR}${inner}` : archive;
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
	const tree = { archiveRoot, overlays: overlays.map( indexOverlay ), archives: new Map(), digests: new Map() };
	return {
		exists: gamePath => noted( canonicalGamePath( gamePath ), () => treeExists( tree, gamePath ) ),
		read: gamePath => noted( canonicalGamePath( gamePath ), () => treeRead( tree, gamePath ) ),
		files: folder =>
			noted( LISTED + canonicalGamePath( folder, { folder: true } ), () => treeFiles( tree, folder ) ),
		digest: gamePath => treeDigest( tree, gamePath ),
		close: () => closeTree( tree )
	};
}

/*
================
buildGameTree

The tree the build reads: the client's archives under gameRoot, opened
once per process.
================
*/
export function buildGameTree() {
	buildTree ??= createGameTree();
	return buildTree;
}

/*
================
useBuildGameTree

Makes tree the one the build reads, and returns the one it replaces (or
null), for the caller to put back: a test's tree, or a variant build's
tree with its overlays.
================
*/
export function useBuildGameTree( tree ) {
	const previous = buildTree;
	buildTree = tree;
	return previous;
}

/*
================
gameReadDigest

What one recorded game read (its name after reads.mjs GAME_READ) holds
now in the build's tree: a file's sha256, a listing's sorted game paths
hashed, MISSING_DIGEST for a file no layer holds. Untracked, like every
digest a memo takes after its step.
================
*/
export function gameReadDigest( name ) {
	const tree = buildGameTree();
	if ( name.startsWith( LISTED ) ) {
		const listed = untracked( () => tree.files( name.slice( LISTED.length ) ) );
		return createHash( "sha256" ).update( listed.join( "\n" ) ).digest( "hex" );
	}
	return untracked( () => tree.exists( name ) ) ? tree.digest( name ) : MISSING_DIGEST;
}

/*
================
noted

Notes a read under its canonical name, then runs it.
================
*/
function noted( name, run ) {
	noteGameRead( name );
	return run();
}

/*
================
treeDigest

A file's sha256. An archive entry's is kept by its extent: the archive
is read-only for the whole build.
================
*/
function treeDigest( tree, gamePath ) {
	const laid = overlayFile( tree, gamePath );
	if ( laid ) {
		return createHash( "sha256" ).update( readFileSync( laid ) ).digest( "hex" );
	}
	const { archive, inner } = splitGamePath( gamePath );
	const extent = treeArchive( tree, archive ).files.get( inner );
	const key = extent ? `${archive}:${extent.offset}:${extent.size}` : null;
	if ( key && tree.digests.has( key ) ) {
		return tree.digests.get( key );
	}
	const digest = createHash( "sha256" ).update( treeRead( tree, gamePath ) ).digest( "hex" );
	tree.digests.set( key, digest );
	return digest;
}

/*
================
treeArchive
================
*/
function treeArchive( tree, name ) {
	let archive = tree.archives.get( name );
	if ( !archive ) {
		archive = untracked( () => openArchive( path.join( tree.archiveRoot, `${name}${ARCHIVE_SUFFIX}` ) ) );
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
