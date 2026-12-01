/*
===========================================================================

outdoorFileDigests.mjs - the outdoor build's file digests, by stat when it can

A no-op outdoor build still proves every region bundle, every file a
bundle references, every shared store output and every input of the
shared stores by its SHA-256. Read from disk each time, that proof was
about 120 s of the asset step on the release bench's hard disk (#4337)
for a build that changed nothing.

This module owns one stat-keyed hash cache (fileHashCache.mjs) for one
build: OpenOutdoorFileDigests before the build, SaveOutdoorFileDigests
after it. A file whose size and mtime match its entry is not read again;
any other file is read and hashed, as before. It is the same trust the
pack and manifest builders and the resource fingerprint already give
(size, mtime). While no cache is open - a test, a custom records root -
every digest reads the file.

The cache is opened at the build's entry, outside every trackReads step,
so its own file is never recorded as a step input (#5017).

===========================================================================
*/
import { readFile, stat } from "node:fs/promises";
import { buildStatePath } from "../../lib/generatedRoot.mjs";
import { openFileHashCache } from "../shared/fileHashCache.mjs";
import { sha256Hex } from "../shared/hash.mjs";

const OUTDOOR_DIGEST_CACHE_NAME = "outdoor-file-digests.json";

let digestCache = null;

/*
================
openOutdoorFileDigests

Opens the build's cache; cachePath defaults to the generated tree's
build state. A second open while one is open keeps the first.
================
*/
export async function openOutdoorFileDigests( cachePath = buildStatePath( OUTDOOR_DIGEST_CACHE_NAME ) ) {
	if ( digestCache ) return;
	digestCache = await openFileHashCache( cachePath );
}

/*
================
saveOutdoorFileDigests

Writes what this build learnt and closes the cache, so a later build
in the same process (a test) starts without one.
================
*/
export async function saveOutdoorFileDigests() {
	const cache = digestCache;
	digestCache = null;
	if ( cache ) await cache.save();
}

/*
================
outdoorFileDigest

A file's SHA-256. fileStat, when the caller already has it, saves a
stat. A missing file throws ENOENT, as readFile does.
================
*/
/**
 * @param {string} filePath
 * @param {import("node:fs").Stats} [fileStat]
 * @returns {Promise<string>}
 */
export async function outdoorFileDigest( filePath, fileStat ) {
	if ( !digestCache ) return sha256Hex( await readFile( filePath ) );
	return digestCache.hashFile( filePath, fileStat ?? (await stat( filePath )) );
}
