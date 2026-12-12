/*
===========================================================================

fileHashCache.mjs - the persistent (path -> sha256) cache of the build

Keyed by file size + mtime, so unchanged files are never re-read between
runs: a no-change rerun goes from re-hashing multiple GB to a stat() sweep.
Every build cache file under .state (file-hash-cache.json and the caches its
callers name) is one of these.

A path under the generated root or the game root is keyed relative to that
root, so moving the project keeps every entry (a rename keeps mtimes);
other paths (a worktree's own sources, temporary trees) stay absolute. An
entry no run has used for CACHE_MAX_IDLE_DAYS is dropped when the cache is
saved, so removed worktrees and temporary trees do not pile up (#5029: on
12-02 every entry of the 128k-entry cache named the pre-move tree).

Caveat: a content change that preserves BOTH size and mtimeMs is invisible to the cache.
None of this pipeline's writers do that (converters/builders always rewrite outputs with
fresh mtimes). Set SRO_BUILD_HASH_CACHE=0 to bypass cache reads and force full re-hashing.

===========================================================================
*/

import { stat } from "node:fs/promises";
import path from "node:path";
import { sha256File, sha256Hex } from "./hash.mjs";
import { readJsonOrUndefined } from "./jsonOut.mjs";
import { writeStateJson } from "./stateFile.mjs";
import { GENERATED_ROOT, buildStatePath } from "../../lib/generatedRoot.mjs";
import { untracked } from "../graph/reads.mjs";
import { gameRoot } from "../world/paths.mjs";
import { CACHE_MAX_IDLE_DAYS } from "./cacheRetention.mjs";

// Resolving a state path probes the disk for a legacy layout. Doing that
// on import made unrelated client tests depend on this mutable cache.
const HASH_CACHE_NAME = "file-hash-cache.json";

const CACHE_FORMAT = "sro-file-hash-cache";
// 2: root-relative keys and each entry's last-used day.
const CACHE_VERSION = 2;
const DAY_MS = 24 * 60 * 60 * 1000;
// Most specific first: the generated root sits inside the game root.
const KEY_ROOTS = [ [ "generated", GENERATED_ROOT ], [ "game", gameRoot ] ];

/*
================
fileHashCacheDisabled

SRO_BUILD_HASH_CACHE=0: never trust (and never save) the cache.
================
*/
export function fileHashCacheDisabled() {
	return process.env.SRO_BUILD_HASH_CACHE === "0";
}

/*
================
openFileHashCache

roots names the trees keyed relatively (KEY_ROOTS by default) and now the
current time, both for tests.
================
*/
export async function openFileHashCache(
	cachePath = buildStatePath( HASH_CACHE_NAME ),
	{ roots = KEY_ROOTS, now = Date.now() } = {}
) {
	const today = Math.floor( now / DAY_MS );
	const keyOf = absolutePath => cacheKey( absolutePath, roots );
	let entries = Object.create( null );
	if ( !fileHashCacheDisabled() ) {
		// The cache is no input of whatever step opens it: it only answers
		// digests that its (size, mtime) check confirms, and the build
		// rewrites it as it goes. Read inside a tracked step, it became one
		// of that step's recorded reads, and the outdoor render store failed
		// as stale whenever a later copy saved the cache (#4337 bench).
		const parsed = await untracked( () => readJsonOrUndefined( cachePath ) );
		if ( parsed?.format === CACHE_FORMAT && parsed?.version === CACHE_VERSION && parsed.entries ) {
			entries = parsed.entries;
		}
	}

	let dirty = false;

	function remember( absolutePath, fileStat, sha256 ) {
		entries[keyOf( absolutePath )] = { size: fileStat.size, mtimeMs: fileStat.mtimeMs, sha256, day: today };
		dirty = true;
	}

	// A hit marks its entry used today; the cache is then saved at most once
	// a day for marks alone.
	function hit( entry, fileStat ) {
		if ( !entry || entry.size !== fileStat.size || entry.mtimeMs !== fileStat.mtimeMs ) return undefined;
		if ( entry.day !== today ) {
			entry.day = today;
			dirty = true;
		}
		return entry.sha256;
	}

	return {
		/** sha256 of the file, re-reading it only when (size, mtimeMs) changed since last run. */
		async hashFile( absolutePath, knownStat ) {
			const fileStat = knownStat ?? (await stat( absolutePath ));
			const cached = hit( entries[keyOf( absolutePath )], fileStat );
			if ( cached ) return cached;
			// Streamed, never read whole: an input past 2 GiB (the v1.696
			// Data.pk2, 3.26 GB) is beyond a whole read and stopped the build (#5837).
			const sha256 = await sha256File( absolutePath );
			remember( absolutePath, fileStat, sha256 );
			return sha256;
		},
		/**
		 * Cached sha256 iff (size, mtimeMs) match the entry exactly; undefined otherwise.
		 * Never reads file bytes, so callers can treat "undefined" as "re-hash yourself".
		 * Verification gates use this to let the cache CONFIRM an expected hash without
		 * ever letting a cache entry override what is actually on disk.
		 */
		peekFileHash( absolutePath, fileStat ) {
			return hit( entries[keyOf( absolutePath )], fileStat );
		},
		/** Record the hash of bytes the caller already read (avoids a second read). */
		noteFileBytes( absolutePath, fileStat, bytes ) {
			const sha256 = sha256Hex( bytes );
			remember( absolutePath, fileStat, sha256 );
			return sha256;
		},
		async save() {
			// SRO_BUILD_HASH_CACHE=0 means "do not TRUST the cache", never "erase it". Reads are
			// skipped above, so `entries` starts empty and holds only what this run happened to
			// touch; persisting that would replace a complete cache with a fragment. Observed on
			// 2026-07-25: one `SRO_BUILD_HASH_CACHE=0 pnpm test assets` truncated an 8.4 MB cache to
			// 3 entries, because a pack test builds a temp tree through the DEFAULT cache path.
			if ( fileHashCacheDisabled() ) return;
			if ( !dirty ) return;
			for ( const key of Object.keys( entries ) ) {
				if ( !(today - entries[key].day <= CACHE_MAX_IDLE_DAYS) ) delete entries[key];
			}
			await writeStateJson( cachePath, { format: CACHE_FORMAT, version: CACHE_VERSION, entries } );
			dirty = false;
		}
	};
}

/*
================
cacheKey

"<root>:<relative path>" under a key root, else the absolute path; lower
case, as Windows paths compare.
================
*/
export function cacheKey( absolutePath, roots = KEY_ROOTS ) {
	const resolved = path.resolve( absolutePath );
	for ( const [name, root] of roots ) {
		const relative = path.relative( root, resolved );
		if ( relative && !relative.startsWith( ".." ) && !path.isAbsolute( relative ) ) {
			return `${name}:${relative.split( path.sep ).join( "/" )}`.toLowerCase();
		}
	}
	return resolved.toLowerCase();
}
