/*
===========================================================================

readDigests.mjs - what a recorded read holds now

A step that ran inside a complete read scope (reads.mjs trackReads) is
reused later only while every path it read still holds what it held: a
file its sha256, a listing its sorted names, a probed directory that it is
one, an absent path that it is absent, a game file read through the
game tree (reads.mjs GAME_READ) the bytes its layer gives now
(gameTree.mjs gameReadDigest). Two memos record reads this way,
the resource build's lanes (laneMemo.mjs) and the server game-data
projection (server/projectionMemo.mjs); this module is the one definition
of a read's digest they both compare.

Digests are taken outside any read scope's interest: the caller records
them after the step, so they describe the tree the next build finds.

A read inside the checkout that runs the build is recorded by its path
from the checkout root (CHECKOUT_READ) and resolved against whichever
checkout checks it. Every release builds from its own freeze checkout,
so an absolute path named a folder the next release does not use: once
the old freeze was removed, every lane of the 2026-12-04 staging reran
on "read ...\freeze-e96205dab\... changed", with every byte the same.

===========================================================================
*/
import { createHash } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { MISSING_DIGEST } from "./action.mjs";
import { gameReadDigest } from "../../lib/gameTree.mjs";
import { GAME_READ, LISTED, SETTING_READ, VARIANT_READ, TOOLCHAIN_READ } from "./reads.mjs";
import { VARIANT_QUESTION_SEPARATOR, variantAnswer } from "../shared/treeIdentity.mjs";
import { pythonToolchain } from "../shared/pythonRun.mjs";
import { readAnswer } from "../../lib/buildSettings.mjs";
import { mapWithConcurrency } from "../shared/asyncUtils.mjs";
import { rebuildRoot } from "../world/paths.mjs";

// Reads digested at once: stats and cached hashes, bounded for the disk.
const STAT_CONCURRENCY = 64;
// A read path that names a directory rather than a file.
export const DIRECTORY_DIGEST = "dir";
// Between the module names of a toolchain read (reads.mjs TOOLCHAIN_READ).
export const TOOLCHAIN_SEPARATOR = ",";
// A recorded read inside the running checkout: its path from the checkout
// root, with forward slashes (recordedEntry, resolvedEntry).
export const CHECKOUT_READ = "checkout:";

/*
================
readDigest

The digest of one recorded read: a listing's sorted names, a file's
sha256 (through hashCache, fileHashCache.mjs), DIRECTORY_DIGEST for a
directory probed, MISSING_DIGEST for an absent path, for a game read
what the build's game tree holds under its name, and for the other named
reads (a setting, the toolchain, a variant record) what they answer now.
================
*/
export async function readDigest( recorded, hashCache ) {
	const entry = resolvedEntry( recorded );
	if ( entry.startsWith( SETTING_READ ) ) return settingReadDigest( entry.slice( SETTING_READ.length ) );
	if ( entry.startsWith( TOOLCHAIN_READ ) ) return toolchainReadDigest( entry.slice( TOOLCHAIN_READ.length ) );
	if ( entry.startsWith( VARIANT_READ ) ) return variantReadDigest( entry.slice( VARIANT_READ.length ) );
	if ( entry.startsWith( GAME_READ ) ) {
		return gameReadDigest(
			entry.slice( GAME_READ.length ),
			hashCache ? file => hashCache.hashFile( file ) : undefined
		);
	}
	try {
		if ( entry.startsWith( LISTED ) ) {
			const names = (await readdir( entry.slice( LISTED.length ) )).sort();
			return createHash( "sha256" ).update( names.join( "\n" ) ).digest( "hex" );
		}
		const info = await stat( entry );
		if ( info.isDirectory() ) return DIRECTORY_DIGEST;
		return await hashCache.hashFile( entry, info );
	} catch ( error ) {
		if ( error?.code === "ENOENT" || error?.code === "ENOTDIR" ) return MISSING_DIGEST;
		throw error;
	}
}

/*
================
toolchainReadDigest

What a toolchain read ("PIL,fontTools") keys by: the interpreter's and
those modules' versions as this machine has them now (pythonRun.mjs
pythonToolchain, probed once per process). An empty list keys the
interpreter alone.
================
*/
export async function toolchainReadDigest( modules, probe = pythonToolchain ) {
	const versions = await probe( modules ? modules.split( TOOLCHAIN_SEPARATOR ) : [] );
	return createHash( "sha256" ).update( versions ).digest( "hex" );
}

/*
================
variantReadDigest

What a variant record read ("<variant>|argument:vsro") keys by: the
answer the variant's records give now (treeIdentity.mjs variantAnswer),
so a stamp naming another client misses while both trees stay as they
were, and a settle that only moved directory times does not.
================
*/
export function variantReadDigest( read ) {
	const cut = read.lastIndexOf( VARIANT_QUESTION_SEPARATOR );
	const value = variantAnswer( read.slice( 0, cut ), read.slice( cut + 1 ) );
	return createHash( "sha256" ).update( value ).digest( "hex" );
}

/*
================
settingReadDigest

What a setting read ("flag SRO_X") keys by: its answer in this build's
settings document (buildSettings.mjs readAnswer), MISSING_DIGEST for a
read no row answers any more.
================
*/
export function settingReadDigest( read ) {
	const answer = readAnswer( read );
	return answer === null ? MISSING_DIGEST : createHash( "sha256" ).update( answer ).digest( "hex" );
}

/*
================
readDigests

[entry, digest] for each read, in code-unit order of the recorded entries
(recordedEntry: a read inside the checkout by its path from the root).
================
*/
export async function readDigests( reads, hashCache ) {
	const sorted = [ ...new Set( [ ...reads ].map( recordedEntry ) ) ].sort();
	return mapWithConcurrency(
		sorted,
		STAT_CONCURRENCY,
		async entry => [ entry, await readDigest( entry, hashCache ) ]
	);
}

/*
================
recordedEntry

A read as a record keeps it: a path inside the running checkout (or a
listing of one) as CHECKOUT_READ and its path from the checkout root;
anything else, a named read or a path outside, unchanged.
================
*/
export function recordedEntry( entry ) {
	const listed = entry.startsWith( LISTED );
	const file = listed ? entry.slice( LISTED.length ) : entry;
	if ( !path.isAbsolute( file ) ) return entry;
	const relative = path.relative( rebuildRoot, file );
	if ( relative === "" || relative.startsWith( ".." ) || path.isAbsolute( relative ) ) return entry;
	return `${listed ? LISTED : ""}${CHECKOUT_READ}${relative.split( path.sep ).join( "/" )}`;
}

/*
================
resolvedEntry

The read a recorded entry names in the running checkout: the inverse of
recordedEntry. An absolute entry (a record from before CHECKOUT_READ)
stays as it was.
================
*/
export function resolvedEntry( entry ) {
	const listed = entry.startsWith( LISTED );
	const rest = listed ? entry.slice( LISTED.length ) : entry;
	if ( !rest.startsWith( CHECKOUT_READ ) ) return entry;
	const file = path.join( rebuildRoot, ...rest.slice( CHECKOUT_READ.length ).split( "/" ) );
	return `${listed ? LISTED : ""}${file}`;
}

/*
================
movedRead

The first recorded read whose digest is not its recorded one, or
undefined when they all hold.
================
*/
export async function movedRead( recorded, hashCache ) {
	const now = await mapWithConcurrency( recorded, STAT_CONCURRENCY, ( [entry] ) => readDigest( entry, hashCache ) );
	const index = now.findIndex( ( digest, at ) => digest !== recorded[at][1] );
	return index < 0 ? undefined : recorded[index][0];
}
