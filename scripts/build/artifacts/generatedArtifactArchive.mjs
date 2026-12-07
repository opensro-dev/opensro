/*
===========================================================================

generatedArtifactArchive.mjs - preserve superseded publication files

Stage an exclusive archive copy before removing a live file. Worktrees and
shared generated assets may reside on different volumes.

The archive is a safety net, not a store: everything in it can be built
again, and no tool reads it back. A day's folder goes once it is older
than the build caches' retention (pruneGeneratedArtifactArchive), or one
worktree's archive of superseded packs grows by every build it runs
(1.7 GB in one day, 2026-12-02, #5087). Age alone does not bound it: the
release stagings of 2026-12-04 archived 5.5 GB in one day, against the
5 GB the whole build may keep between releases, so the newest entries are
kept up to ARCHIVE_MAX_BYTES and older ones go first
(capGeneratedArtifactArchive).

It sits in the build state beside the shared generated tree
(buildStatePath), not in the checkout that ran the build: every worktree
retires files of the one shared tree, so one archive and one prune serve
them all, and a worktree never keeps its own copy of shared packs.

===========================================================================
*/
import * as filesystem from "node:fs/promises";
import { constants } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import { rebuildRoot } from "../world/paths.mjs";
import { buildStatePath } from "../../lib/generatedRoot.mjs";
import { removeIdleEntries } from "../shared/cacheRetention.mjs";

// One archive for every checkout that shares the generated tree.
export const DEFAULT_ARCHIVE_ROOT = buildStatePath( "generated-artifacts-archive" );
const VERIFY_CHUNK_BYTES = 1024 * 1024;
const STAGING_NAME_BYTES = 6;
// A day's folder, as archiveGeneratedArtifact names it.
const ARCHIVE_DAY_FOLDER = /^\d{4}-\d{2}-\d{2}$/;
// The archive's size bound: the newest retirements, enough to recover a
// build's last few superseded packs by hand; everything older can be
// built again. 1 GiB of the 5 GB the build may keep between releases.
export const ARCHIVE_MAX_BYTES = 1024 * 1024 * 1024;
// The provenance record archiveGeneratedArtifact writes beside each file.
const RECORD_SUFFIX = ".archive.json";

/*
================
fileDigest

Bound verification memory even when a retired pack is several gigabytes.
================
*/
async function fileDigest( filename, files ) {
	const handle = await files.open( filename, "r" );
	try {
		const hash = createHash( "sha256" );
		const buffer = Buffer.allocUnsafe( VERIFY_CHUNK_BYTES );
		for ( ;; ) {
			const { bytesRead } = await handle.read( buffer, 0, buffer.length, null );
			if ( !bytesRead ) return hash.digest( "hex" );
			hash.update( buffer.subarray( 0, bytesRead ) );
		}
	} finally {
		await handle.close();
	}
}

/*
================
sameFile
================
*/
function sameFile( before, after ) {
	return before.dev === after.dev && before.ino === after.ino && before.size === after.size &&
		before.mtimeMs === after.mtimeMs;
}

/*
================
archivedCopy

The record of an archive entry at destination that already holds the
staged bytes, or null. A pack named by its content is retired again
each time a build republishes and then supersedes it; without this the
same bytes were kept again as .archive-1, .archive-2 (42.6 MB twice in
one staging's archive, 2026-12-04, opensro-ops #625).
================
*/
async function archivedCopy( destination, staged, files ) {
	if ( !(await pathExists( destination, files )) || !(await pathExists( `${destination}${RECORD_SUFFIX}`, files )) ) {
		return null;
	}
	const [kept, incoming] = await Promise.all( [ files.stat( destination ), files.stat( staged ) ] );
	if ( kept.size !== incoming.size ) return null;
	if ( await fileDigest( destination, files ) !== await fileDigest( staged, files ) ) return null;
	return JSON.parse( await files.readFile( `${destination}${RECORD_SUFFIX}`, "utf8" ) );
}

/*
================
dropSource

The live file goes once its bytes are in the archive at destination,
unless it changed under the archiving (then the caller retries).
================
*/
async function dropSource( source, sourceStat, destination, record, files ) {
	if ( !sameFile( sourceStat, await files.stat( source ) ) ) {
		throw new Error( `generated artifact archive source changed: ${source}` );
	}
	await files.unlink( source );
	return { destination, record };
}

/*
================
makeStagingDirectory

An exclusive mkdir under a random name. Not mkdtemp: on Windows it fails
with ENOENT past 260 characters even with long paths enabled, and a
superseded pack slot nested under the dated archive root passes that.
================
*/
async function makeStagingDirectory( parent, files ) {
	for ( ;; ) {
		const staging = path.join( parent, `.archive-${randomBytes( STAGING_NAME_BYTES ).toString( "hex" )}` );
		try {
			await files.mkdir( staging );
			return staging;
		} catch ( error ) {
			if ( error.code !== "EEXIST" ) throw error;
		}
	}
}

/*
================
archiveGeneratedArtifact

Exclusive links avoid rename's overwrite behavior. Across devices, verify
an exclusive staged copy first. Publish provenance before deleting the source.
Any failure before source removal leaves the live file available for retry.
================
*/
export async function archiveGeneratedArtifact( sourcePath, options = {} ) {
	const files = { ...filesystem, ...options.files };
	const source = path.resolve( sourcePath );
	const scopeRoot = path.resolve( options.scopeRoot ?? rebuildRoot );
	const archiveRoot = path.resolve( options.archiveRoot ?? DEFAULT_ARCHIVE_ROOT );
	const relative = path.relative( scopeRoot, source );
	if ( !relative || relative.startsWith( ".." ) || path.isAbsolute( relative ) ) {
		throw new Error( `generated artifact archive source escapes ${scopeRoot}: ${source}` );
	}
	const sourceStat = await files.stat( source ).catch( error => {
		if ( error.code === "ENOENT" ) return undefined;
		throw error;
	} );
	if ( !sourceStat ) return undefined;
	if ( !sourceStat.isFile() ) throw new Error( `generated artifact archive source is not a file: ${source}` );
	const now = new Date();
	const day = [
		String( now.getFullYear() ).padStart( 4, "0" ),
		String( now.getMonth() + 1 ).padStart( 2, "0" ),
		String( now.getDate() ).padStart( 2, "0" )
	].join( "-" );
	const reason = normalizeReason( options.reason ?? "superseded" );
	const baseDestination = path.join( archiveRoot, day, reason, relative );
	await files.mkdir( path.dirname( baseDestination ), { recursive: true } );
	const staging = await makeStagingDirectory( path.dirname( baseDestination ), files );
	const staged = path.join( staging, "payload" );
	try {
		try {
			await files.link( source, staged );
		} catch ( error ) {
			if ( error.code !== "EXDEV" ) throw error;
			await files.copyFile( source, staged, constants.COPYFILE_EXCL );
			if ( await fileDigest( source, files ) !== await fileDigest( staged, files ) ) {
				throw new Error( `generated artifact archive copy verification failed: ${source}` );
			}
		}
		if ( !sameFile( sourceStat, await files.stat( source ) ) ) {
			throw new Error( `generated artifact archive source changed: ${source}` );
		}
		for ( let collision = 0;; collision++ ) {
			const destination = collision ? `${baseDestination}.archive-${collision}` : baseDestination;
			// The archive already holds these bytes: the live file goes, nothing is kept twice.
			const kept = await archivedCopy( destination, staged, files );
			if ( kept ) return await dropSource( source, sourceStat, destination, kept, files );
			// An existing provenance record reserves its name even without a payload.
			if ( await pathExists( `${destination}.archive.json`, files ) ) continue;
			try {
				await files.link( staged, destination );
			} catch ( error ) {
				if ( error.code === "EEXIST" ) continue;
				throw error;
			}
			const record = {
				format: "sro-generated-artifact-archive-record",
				version: 1,
				archivedAt: now.toISOString(),
				reason,
				originalPath: relative.replaceAll( "\\", "/" ),
				archivedPath: path.relative( archiveRoot, destination ).replaceAll( "\\", "/" ),
				bytes: sourceStat.size
			};
			try {
				await files.writeFile( `${destination}.archive.json`, `${JSON.stringify( record, null, 2 )}\n`, {
					flag: "wx"
				} );
			} catch ( error ) {
				await files.unlink( destination );
				if ( error.code === "EEXIST" ) continue;
				throw error;
			}
			return await dropSource( source, sourceStat, destination, record, files );
		}
	} finally {
		await files.unlink( staged ).catch( error => {
			if ( error.code !== "ENOENT" ) throw error;
		} );
		await files.rmdir( staging );
	}
}

/*
================
normalizeReason
================
*/
function normalizeReason( value ) {
	const normalized = String( value ).trim().toLowerCase().replace( /[^a-z0-9]+/gu, "-" ).replace( /^-+|-+$/gu, "" );
	if ( !normalized ) throw new Error( "generated artifact archive reason is empty" );
	return normalized;
}

/*
================
pathExists
================
*/
async function pathExists( filename, files ) {
	return files.stat( filename ).then( () => true, error => {
		if ( error.code === "ENOENT" ) return false;
		throw error;
	} );
}

/*
================
pruneGeneratedArtifactArchive

Removes the archive's day folders that have been idle past the build
caches' retention (cacheRetention.mjs: a day's folder is written only on
its day, so its mtime is the last archive made into it). Only folders
named as a day are looked at; anything else under the root is someone
else's. Returns the removed folder names.
================
*/
export async function pruneGeneratedArtifactArchive( options = {} ) {
	const archiveRoot = path.resolve( options.archiveRoot ?? DEFAULT_ARCHIVE_ROOT );
	return removeIdleEntries( archiveRoot, {
		accept: name => ARCHIVE_DAY_FOLDER.test( name ),
		now: options.now
	} );
}

/*
================
archivedEntries

Every archived file under the archive's day folders, with its provenance
record: { file, bytes, mtimeMs }, bytes counting both. Folders not named
as a day are someone else's and are not listed.
================
*/
async function archivedEntries( archiveRoot ) {
	const days = (await filesystem.readdir( archiveRoot ).catch( () => [] )).filter( name =>
		ARCHIVE_DAY_FOLDER.test( name )
	);
	const entries = [];
	for ( const day of days ) {
		const names = await filesystem.readdir( path.join( archiveRoot, day ), { recursive: true } );
		entries.push(
			...(await Promise.all( names.map( name => archivedEntry( path.join( archiveRoot, day, name ) ) ) )).flat()
		);
	}
	return entries;
}

/*
================
archivedEntry

One archived file and its record as a list of one entry, or an empty
list for a record, a folder or a file that went away, so the caller
flattens the lists.
================
*/
async function archivedEntry( file ) {
	if ( file.endsWith( RECORD_SUFFIX ) ) return [];
	const fileStat = await filesystem.stat( file ).catch( () => null );
	if ( !fileStat?.isFile() ) return [];
	const recordStat = await filesystem.stat( `${file}${RECORD_SUFFIX}` ).catch( () => null );
	return [ { file, bytes: fileStat.size + (recordStat?.size ?? 0), mtimeMs: fileStat.mtimeMs } ];
}

/*
================
removeEmptyFolders

Removes the folders under root that hold nothing, deepest first, then
root itself when it is empty.
================
*/
async function removeEmptyFolders( root ) {
	const names = await filesystem.readdir( root, { recursive: true, withFileTypes: true } ).catch( () => [] );
	const folders = names.filter( entry => entry.isDirectory() ).map( entry =>
		path.join( entry.parentPath, entry.name )
	);
	folders.sort( ( a, b ) => b.length - a.length );
	for ( const folder of [ ...folders, root ] ) await filesystem.rmdir( folder ).catch( () => {} );
}

/*
================
capGeneratedArtifactArchive

Keeps the newest archived files up to options.maxBytes (ARCHIVE_MAX_BYTES)
and removes the rest with their records, oldest first, then the folders
left empty. Returns { removed, bytes } of what went.
================
*/
export async function capGeneratedArtifactArchive( options = {} ) {
	const archiveRoot = path.resolve( options.archiveRoot ?? DEFAULT_ARCHIVE_ROOT );
	const maxBytes = options.maxBytes ?? ARCHIVE_MAX_BYTES;
	const entries = (await archivedEntries( archiveRoot )).sort( ( a, b ) => b.mtimeMs - a.mtimeMs );
	let kept = 0, removed = 0, bytes = 0;
	for ( const entry of entries ) {
		kept += entry.bytes;
		if ( kept <= maxBytes ) continue;
		await filesystem.rm( entry.file, { force: true } );
		await filesystem.rm( `${entry.file}${RECORD_SUFFIX}`, { force: true } );
		removed++;
		bytes += entry.bytes;
	}
	if ( removed > 0 ) {
		const days = (await filesystem.readdir( archiveRoot ).catch( () => [] )).filter( name =>
			ARCHIVE_DAY_FOLDER.test( name )
		);
		for ( const day of days ) await removeEmptyFolders( path.join( archiveRoot, day ) );
	}
	return { removed, bytes };
}
