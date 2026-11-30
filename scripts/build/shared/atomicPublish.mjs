/*
===========================================================================

atomicPublish.mjs - replace a public file whole, or not at all

A tool's output reaches the public tree through a sibling temp file and a
rename, so a reader never sees half a file. Windows holds a file a reader
has open, so the rename retries - and then the publish FAILS. There is
no in-place fallback: overwriting a live file in place would tear the
immutable-output contract (a reader, a hardlink or a pack could hold
the old inode) and destroy crash safety, so a held target is an error
the caller retries as a whole action, never a partial write. Every
publish claims its target (publicationLedger.mjs).

===========================================================================
*/
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import path from "node:path";

import { describeHeldFile } from "./pythonRun.mjs";
import { claimPublicFile } from "./publicationLedger.mjs";

// How long a rename waits out a reader-held destination before the
// publish fails (options.renameWaitMs overrides per call).
const DEFAULT_RENAME_WAIT_MS = 1000;

/*
================
publishFileFromTemp

Publish a tool-produced temporary file with stable-mtime handling and the
repository's Windows destination-lock retry/fallback policy.
================
*/
export async function publishFileFromTemp( temporaryPath, targetPath, options = {} ) {
	if ( path.resolve( temporaryPath ) === path.resolve( targetPath ) ) {
		throw new Error( "Temporary and target paths must differ" );
	}
	const bytes = await readFile( temporaryPath );
	if ( options.skipIfUnchanged !== false && (await holdsBytes( targetPath, bytes )) ) {
		await rm( temporaryPath, { force: true } );
		claimPublished( targetPath, bytes, options );
		return false;
	}

	// Bounded rename retries, then failure: a held destination is an
	// error the caller retries as a whole action. There is no in-place
	// fallback - overwriting a live file would tear it for every
	// current reader and hardlink, and destroy crash safety.
	const budget = options.renameWaitMs ?? DEFAULT_RENAME_WAIT_MS;
	if ( !Number.isFinite( budget ) || budget < 0 ) {
		throw new Error( "Invalid renameWaitMs" );
	}
	const deadline = performance.now() + budget;
	let delay = 20;
	for ( ;; ) {
		try {
			await rename( temporaryPath, targetPath );
			break;
		} catch ( error ) {
			const remaining = deadline - performance.now();
			if ( ![ "EPERM", "EACCES", "EBUSY" ].includes( error.code ) || remaining <= 0 ) {
				await rm( temporaryPath, { force: true } ).catch( () => {} );
				throw decorateHeldFileError( error, targetPath );
			}
			await new Promise( ( resolveDelay ) => setTimeout( resolveDelay, Math.min( delay, remaining ) ) );
			delay = Math.min( 200, delay * 2 );
		}
	}
	// A ledger error after the rename is not a failed rename: claim once,
	// outside the retry loop.
	claimPublished( targetPath, bytes, options );
	return true;
}

/*
================
publishBytesAtomically

Write bytes to a sibling temp file before publishing them. A target that
already holds the bytes is left alone (no temp file, mtime kept), so its
sidecars and the stat fingerprints stay fresh; skipIfUnchanged: false
forces the write.
================
*/
export async function publishBytesAtomically( targetPath, bytes, options = {} ) {
	if ( options.skipIfUnchanged !== false && (await holdsBytes( targetPath, bytes )) ) {
		claimPublished( targetPath, bytes, options );
		return false;
	}
	await mkdir( path.dirname( targetPath ), { recursive: true } );
	// The temp is unique to this writer and created exclusively: two
	// processes materializing the same target - a CAS restore racing a
	// rebuild - never share or truncate one temp stream. Cross-process
	// exclusion for the whole action lives at the entry points
	// (withOutdoorPublicationLock); this rename lands one whole
	// generation or fails.
	const temporaryPath = options.temporaryPath ??
		`${targetPath}.tmp-${process.pid}-${randomUUID()}`;
	if ( path.resolve( temporaryPath ) === path.resolve( targetPath ) ) {
		throw new Error( "Temporary and target paths must differ" );
	}
	try {
		await writeFile( temporaryPath, bytes, { flag: "wx" } );
		return await publishFileFromTemp( temporaryPath, targetPath, { ...options, skipIfUnchanged: false } );
	} catch ( error ) {
		// A partial write failure leaves our temp behind: remove it. A
		// caller-supplied temp is the caller's to clean up.
		if ( !options.temporaryPath ) {
			await rm( temporaryPath, { force: true } ).catch( () => {} );
		}
		throw error;
	} finally {
		if ( !options.temporaryPath ) {
			await rm( temporaryPath, { force: true } ).catch( () => {} );
		}
	}
}

/*
================
claimPublished

Claim a published file unless the caller publishes outside the public
tree (claim: false - the private CAS blob store claims nothing).
================
*/
function claimPublished( targetPath, bytes, options ) {
	if ( options.claim !== false ) {
		claimPublicFile( targetPath, bytes );
	}
}

/*
================
holdsBytes

Whether targetPath holds exactly bytes; a missing target does not.
================
*/
async function holdsBytes( targetPath, bytes ) {
	try {
		if ( (await stat( targetPath )).size !== Buffer.byteLength( bytes ) ) return false;
		return (await readFile( targetPath )).equals( Buffer.isBuffer( bytes ) ? bytes : Buffer.from( bytes ) );
	} catch ( error ) {
		if ( error?.code === "ENOENT" ) return false;
		throw error;
	}
}

/*
================
decorateHeldFileError
================
*/
/**
 * @param {NodeJS.ErrnoException} error
 * @param {string} targetPath
 * @returns {Error}
 */
function decorateHeldFileError( error, targetPath ) {
	if ( error.code !== "EPERM" && error.code !== "EACCES" && error.code !== "EBUSY" ) {
		return error;
	}
	return new Error(
		`${error.code} publishing '${targetPath}': ${describeHeldFile( targetPath )}. Original: ${error.message}`,
		{ cause: error }
	);
}
