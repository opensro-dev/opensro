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

An overlay is a folder that holds files over the archives: { root,
folderOf( archive ) }, the folder under root each archive's files lie in.
A plain folder string lays them as <Archive>/<path>; the extracted tree
of a game root lays them as <Archive>_extracted/<path> (EXTRACTED_LAYOUT).
Each overlay is indexed one archive at a time, when a path first asks.

The build reads one tree, buildGameTree(): the game root's extracted tree
over the client's archives (paths.mjs gameArchiveRoot). Until the
extracted tree retires (#5204 lane H), its files are exactly today's
bytes, native and laid alike.

===========================================================================
*/
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { LISTED, noteGameRead, untracked } from "../build/graph/reads.mjs";
import { extractedRoot, gameArchiveRoot, gameRoot } from "../build/world/paths.mjs";
import { closeArchive, foldAscii, openArchive, readPayload } from "./pk2.mjs";

// The resource archives, by the name a game path starts with
// (game_tree.GAME_ARCHIVES).
export const GAME_ARCHIVES = Object.freeze( [ "Media", "Data", "Map", "Particles" ] );
// The server's tables and the client's resource lists, as game folders.
export const TEXTDATA_FOLDER = "Media/server_dep/silkroad/textdata";
export const RESINFO_FOLDER = "Media/resinfo";
export const ARCHIVE_SUFFIX = ".pk2";
const SEPARATOR = "/";
const ARCHIVE_BY_FOLDED = new Map( GAME_ARCHIVES.map( name => [ foldAscii( name ), name ] ) );
const BACKSLASHES = /\\/g;
const EDGE_SEPARATORS = /^\/+|\/+$/g;
// What a recorded game read holds when no layer has it (graph/action.mjs
// MISSING_DIGEST).
const MISSING_DIGEST = "missing";

/** @type {ReturnType<typeof createGameTree> | null} */
let buildTree = null;
// Whether useBuildGameTree put a caller's tree in place of the default.
let buildTreeSwapped = false;

// The overlay's folder for an archive's files (a variant's own, the imports).
export const EXTRACTED_LAYOUT = archive => `${archive}_extracted`;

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
extractedGamePath

A game path spelled as the extracted tree lays it ("extracted/Map_
extracted/106/129.m"): how published bundles have always named their
sources (paths.mjs toGameRelative of the laid file). The spelling is
synthesized, never resolved on disk, so a bundle built from the
archives names its sources exactly as one built from the extraction
did, until the extracted spelling itself retires (#5204 lane H).
================
*/
export function extractedGamePath( gamePath ) {
	const { archive, inner } = splitGamePath( gamePath );
	return `extracted/${EXTRACTED_LAYOUT( archive )}/${inner}`;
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
overlayOf

An overlay spec (a folder string, or { root, folderOf }) as the tree
keeps it, its archives not yet indexed.
================
*/
function overlayOf( spec ) {
	const { root, folderOf } = typeof spec === "string" ? { root: spec, folderOf: archive => archive } : spec;
	return { root, folderOf, byArchive: new Map() };
}

/*
================
overlayArchive

One overlay's files of one archive, indexed on first use: Map( folded
inner path -> { stored: inner path as stored, file } ).
================
*/
function overlayArchive( overlay, archive ) {
	let files = overlay.byArchive.get( archive );
	if ( files ) {
		return files;
	}
	files = new Map();
	const folder = path.join( overlay.root, overlay.folderOf( archive ) );
	const entries = untracked( () => listFiles( folder ) );
	for ( const entry of entries ) {
		const file = path.join( entry.parentPath, entry.name );
		const stored = path.relative( folder, file ).split( path.sep ).join( SEPARATOR );
		files.set( foldAscii( stored ), { stored, file } );
	}
	overlay.byArchive.set( archive, files );
	return files;
}

/*
================
listFiles

Every file under folder, or none when it does not exist.
================
*/
function listFiles( folder ) {
	try {
		return readdirSync( folder, { recursive: true, withFileTypes: true } ).filter( entry => entry.isFile() );
	} catch ( error ) {
		if ( error.code === "ENOENT" ) return [];
		throw error;
	}
}

/*
================
createGameTree

The game's files: overlays (first wins), then the archives under
archiveRoot (<name>.pk2 for each of GAME_ARCHIVES), each opened the first
time a path asks for it, or none at all when archiveRoot is null (a
test's tree of overlay files only). laidFile names the overlay file that
holds a path (null for an archive entry), for a publisher that links
rather than writes. close() releases the archives.
================
*/
/**
 * @param {{ archiveRoot?: string | null, overlays?: Array<string | { root: string, folderOf: ( archive: string ) => string }> }} [options]
 */
export function createGameTree( { archiveRoot = gameArchiveRoot, overlays = [] } = {} ) {
	const tree = { archiveRoot, overlays: overlays.map( overlayOf ), archives: new Map(), digests: new Map() };
	return {
		exists: gamePath => noted( canonicalGamePath( gamePath ), () => treeExists( tree, gamePath ) ),
		read: gamePath => noted( canonicalGamePath( gamePath ), () => treeRead( tree, gamePath ) ),
		files: folder =>
			noted( LISTED + canonicalGamePath( folder, { folder: true } ), () => treeFiles( tree, folder ) ),
		laidFile: gamePath => noted( canonicalGamePath( gamePath ), () => overlayFile( tree, gamePath ) ),
		digest: ( gamePath, hashFile = hashFileNow ) => treeDigest( tree, gamePath, hashFile ),
		// The layers' homes: the archive root (null when the tree has
		// none) and each overlay's root, in read order. A caller that
		// must name the tree on disk (a lock, an unmoved reader handed
		// a root) takes them from here, never from a path of its own.
		roots: () => ({
			archiveRoot: tree.archiveRoot,
			overlayRoots: tree.overlays.map( ( overlay ) => overlay.root )
		}),
		close: () => closeTree( tree )
	};
}

/*
================
buildGameTree

The tree the build reads, made once per process: the game root's
extracted tree over the archives of the client it was made from.
================
*/
export function buildGameTree() {
	buildTree ??= createGameTree( {
		archiveRoot: gameArchiveRoot,
		overlays: [ { root: extractedRoot, folderOf: EXTRACTED_LAYOUT } ]
	} );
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
	buildTreeSwapped = tree !== null;
	return previous;
}

/*
================
buildGameTreeSwapped

Whether a caller swapped the build's tree in (useBuildGameTree): a worker
thread builds only the default tree, so such a build stays on one thread.
================
*/
export function buildGameTreeSwapped() {
	return buildTreeSwapped;
}

/*
================
gameReadDigest

What one recorded game read (its name after reads.mjs GAME_READ) holds
now in the build's tree: a file's sha256, a listing's sorted game paths
hashed, MISSING_DIGEST for a file no layer holds. An overlay file is
hashed by hashFile, the caller's cache (the store's, the lane memo's);
an archive entry by its extent. Untracked, like every digest a memo
takes after its step.
================
*/
export async function gameReadDigest( name, hashFile = hashFileNow ) {
	const tree = buildGameTree();
	if ( name.startsWith( LISTED ) ) {
		const listed = untracked( () => tree.files( name.slice( LISTED.length ) ) );
		return createHash( "sha256" ).update( listed.join( "\n" ) ).digest( "hex" );
	}
	return untracked( () => tree.exists( name ) ) ? tree.digest( name, hashFile ) : MISSING_DIGEST;
}

/*
================
hashFileNow
================
*/
async function hashFileNow( file ) {
	return createHash( "sha256" ).update( readFileSync( file ) ).digest( "hex" );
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

A file's sha256: an overlay file's through hashFile, an archive entry's
kept by its extent (the archive is read-only for the whole build).
================
*/
async function treeDigest( tree, gamePath, hashFile ) {
	const laid = overlayFile( tree, gamePath );
	if ( laid ) {
		return hashFile( laid );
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

A tree with no archive root (archiveRoot null, a test's overlay-only
tree) opens no archive: every archive answers empty.
================
*/
// The empty archive a null archive root reads as.
const NO_ARCHIVE = Object.freeze( { path: "<no archive root>", files: new Map() } );

function treeArchive( tree, name ) {
	if ( !tree.archiveRoot ) return NO_ARCHIVE;
	let archive = tree.archives.get( name );
	if ( archive ) {
		return archive;
	}
	archive = tree.archiveRoot === null ?
		{ path: `${name}${ARCHIVE_SUFFIX}`, files: new Map(), fd: null } :
		untracked( () => openArchive( path.join( tree.archiveRoot, `${name}${ARCHIVE_SUFFIX}` ) ) );
	tree.archives.set( name, archive );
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
	const holder = tree.overlays.find( overlay => overlayArchive( overlay, archive ).has( inner ) );
	return holder ? overlayArchive( holder, archive ).get( inner ).file : null;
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
	const layers = [
		treeArchive( tree, archive ).files,
		...[ ...tree.overlays ].reverse().map( overlay => overlayArchive( overlay, archive ) )
	];
	for ( const layer of layers ) {
		laidUnder( layer, prefix ).forEach( ( [key, stored] ) => listed.set( key, stored ) );
	}
	const keys = [ ...listed.keys() ].sort( ( one, other ) => one < other ? -1 : one > other ? 1 : 0 );
	return keys.map( key => `${archive}${SEPARATOR}${listed.get( key )}` );
}

/*
================
laidUnder

One layer's files (an archive's entries or an overlay's) under a folded
prefix, as [ folded inner path, stored inner path ] pairs.
================
*/
function laidUnder( files, prefix ) {
	const pairs = [];
	for ( const [key, file] of files ) {
		if ( key.startsWith( prefix ) ) pairs.push( [ key, file.stored ?? file.path ] );
	}
	return pairs;
}

/*
================
closeTree
================
*/
function closeTree( tree ) {
	[ ...tree.archives.values() ].filter( archive => archive.fd !== null ).forEach( closeArchive );
	tree.archives.clear();
}
