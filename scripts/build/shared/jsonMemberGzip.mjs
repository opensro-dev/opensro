/*
===========================================================================

jsonMemberGzip.mjs - the gzip form of a packed JSON member, derived in memory

A packed JSON travels under its .json.gz name (the client's fetchJson asks
for that member), but the build no longer writes a .json.gz sidecar beside
every published .json to source it from: the pack builder derives the
member here, from the raw .json, through the same encoder the retired
sidecar pass used (compressionUtils.publishedGzipJson), so the member bytes
- and therefore every pack hash - are the ones the sidecars used to give.

Deriving is gzip-9 over the whole JSON, so it is cached by content:
an entry is named by the RAW JSON's SHA-256, holds the derived bytes, and
is verified on a hit by decompressing it (gzip, never the level-9 encode,
is the cheap direction). A .state cache like the pack-member verdicts
(memberCompression.mjs): it may be pruned, never published.

===========================================================================
*/
import { readFile, readdir, utimes } from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { promisify } from "node:util";
import { buildStatePath, sharedCachePath } from "../../lib/generatedRoot.mjs";
import { writeStateFile } from "./stateFile.mjs";
import { sha256Hex } from "./hash.mjs";
import { removeIdleEntries } from "./cacheRetention.mjs";

// Named by the raw member's SHA-256, so trees may share it (sharedCachePath).
const DEFAULT_CACHE_ROOT = sharedCachePath( "json-member-gzip", buildStatePath( "json-member-gzip" ) );
// The cache key covers the encoder: a level or format change misses every entry.
const CACHE_VERSION = "json-gzip-l9";
// The encoder of the retired sidecar pass (compressionUtils.publishedGzipJson).
const GZIP_OPTIONS = { level: 9 };

const compress = promisify( zlib.gzip );
const decompress = promisify( zlib.gunzip );

/*
================
cachePaths
================
*/
function cachePaths( root, digest ) {
	const folder = path.join( root, CACHE_VERSION, digest.slice( 0, 2 ) );
	return {
		folder,
		encoded: path.join( folder, digest + ".gz" ),
		marker: path.join( folder, digest + ".json" )
	};
}

/*
================
touch

Marks a cache entry as used by this build.
================
*/
async function touch( filename ) {
	const now = new Date();
	await utimes( filename, now, now ).catch( () => {} );
}

/*
================
openJsonMemberGzip

lookup(rawSha) resolves to the derived member's { sha256, length } without
reading its bytes, or null. bytes(rawSha, loadRaw) resolves to the derived
bytes themselves: the cache entry when it verifies, else loadRaw() (the raw
JSON) encoded and stored. digest is always the SHA-256 of the RAW JSON.
================
*/
export function openJsonMemberGzip( { cacheRoot = DEFAULT_CACHE_ROOT } = {} ) {
	let hits = 0, misses = 0;
	// One derivation per digest at a time: the same member can sit in
	// several packs built at once.
	const pending = new Map();

	/*
	================
	lookup
	================
	*/
	async function lookup( digest ) {
		const paths = cachePaths( cacheRoot, digest );
		const marker = await readFile( paths.marker ).catch( () => null );
		if ( !marker ) return null;
		try {
			const parsed = JSON.parse( marker.toString( "utf8" ) );
			if ( typeof parsed.sha256 !== "string" || !Number.isSafeInteger( parsed.length ) ) return null;
			await touch( paths.marker );
			return { sha256: parsed.sha256, length: parsed.length };
		} catch {
			return null;
		}
	}

	/*
	================
	derive

	The member bytes of one raw JSON, encoded and cached. The async encode
	produces the same bytes as compressionUtils.publishedGzipJson (same
	zlib, same level): the sidecar pass's output, without the sidecar.
	================
	*/
	async function derive( bytes, digest ) {
		const encoded = await compress( bytes, GZIP_OPTIONS );
		const paths = cachePaths( cacheRoot, digest );
		await writeStateFile( paths.encoded, encoded );
		await writeStateFile(
			paths.marker,
			Buffer.from( JSON.stringify( { sha256: sha256Hex( encoded ), length: encoded.length } ), "utf8" )
		);
		return encoded;
	}

	/*
	================
	resolve
	================
	*/
	async function resolve( digest, loadRaw ) {
		const paths = cachePaths( cacheRoot, digest );
		const encoded = await readFile( paths.encoded ).catch( () => null );
		if ( encoded ) {
			// A damaged or foreign entry is ignored and rebuilt, never served.
			const decoded = await decompress( encoded, { maxOutputLength: 512 * 1024 * 1024 } ).catch( () => null );
			if ( decoded && sha256Hex( decoded ) === digest ) {
				await touch( paths.encoded );
				hits++;
				return encoded;
			}
		}
		misses++;
		return derive( await loadRaw(), digest );
	}

	/*
	================
	bytes
	================
	*/
	function bytes( digest, loadRaw ) {
		let pendingBytes = pending.get( digest );
		if ( !pendingBytes ) {
			pendingBytes = resolve( digest, loadRaw ).finally( () => pending.delete( digest ) );
			pending.set( digest, pendingBytes );
		}
		return pendingBytes;
	}

	/*
	================
	prune

	Removes cache entries no build has used lately (cacheRetention.mjs). A
	full build calls it; partial refreshes do not.
	================
	*/
	async function prune( now = Date.now() ) {
		let removed = 0;
		const root = path.join( cacheRoot, CACHE_VERSION );
		for ( const shard of await readdir( root ).catch( () => [] ) ) {
			removed += (await removeIdleEntries( path.join( root, shard ), { now } )).length;
		}
		return removed;
	}

	return { lookup, derive, bytes, prune, stats: () => ({ hits, misses }) };
}
