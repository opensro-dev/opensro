/*
===========================================================================

jsonAssetCompression.mjs - minify the published JSON in place

Every published .json is rewritten without its insignificant whitespace
before the packs are built: the pack builder derives each .json.gz member
from these minified bytes (shared/jsonMemberGzip.mjs), so the minified
file is the one form every reader shares. This pass used to also write a
.json.gz sidecar beside each file for the packs to source; that copy is
retired (#5005) - the member is derived, never published.

The (size, mtimeMs) cache keeps the pass cheap: re-reading and scanning
~2.7 GB of JSON on every build is what made this step dominate the
resource build, so a file whose record matches is not re-read.

===========================================================================
*/
import { buildStatePath, CLIENT_PUBLIC_ROOT } from "../lib/generatedRoot.mjs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { withGeneratedAssetsLock } from "../lib/rebuildLock.mjs";
import { mapWithConcurrency } from "./shared/asyncUtils.mjs";
import { publishBytesAtomically } from "./shared/atomicPublish.mjs";
import { PRECOMPRESSED_ASSET_SUFFIXES } from "./shared/compressionUtils.mjs";
import { fileHashCacheDisabled } from "./shared/fileHashCache.mjs";
import { isMainScript, listFiles } from "../lib/fsUtils.mjs";
import { readJsonOrUndefined } from "./shared/jsonOut.mjs";
import { writeStateJson } from "./shared/stateFile.mjs";

const publicRoot = CLIENT_PUBLIC_ROOT;
const assetsRoot = path.join( publicRoot, "assets" );
const minifyCachePath = buildStatePath( "json-minify-cache.json" );

const MINIFY_CACHE_FORMAT = "sro-json-minify-cache";
const MINIFY_CACHE_VERSION = 1;
/** Files processed in parallel; bounded because cache misses read whole (up to ~80 MiB) JSONs. */
const FILE_PROCESS_CONCURRENCY = 8;

export { PRECOMPRESSED_ASSET_SUFFIXES } from "./shared/compressionUtils.mjs";

/**
 * @typedef {{ path: string, rawBeforeBytes: number, rawAfterBytes: number }} JsonMinifyFileRecord
 */

/*
================
optimizePublicJsonAssets

The published tree's minify pass: every .json under assets/, except the
character VAT JSON the builders keep in their authored form.
================
*/
export async function optimizePublicJsonAssets( options = {} ) {
	return optimizeJsonAssets( {
		root: assetsRoot,
		publicRoot,
		exclude: [ /[/\\]char[/\\]vat[/\\].*\.vat\.json$/i ],
		...options
	} );
}

/*
================
optimizeJsonAssets

Minifies every .json under root in place. Returns the run's summary
(formatOptimizationSummary renders it).
================
*/
export async function optimizeJsonAssets( options ) {
	const root = path.resolve( options.root );
	const rootPublic = path.resolve( options.publicRoot ?? root );
	const force = Boolean( options.force );
	const summary = createSummary();
	const excludes = options.exclude ?? [];
	const files = (await listFiles( root, { extensions: [ ".json" ] } )).filter(
		( filePath ) => !matchesExcludedPath( filePath, excludes )
	);

	// Minify-state cache: a file whose (size, mtimeMs) matches its record from the last pass
	// is already minified and is not re-read.
	const minifyCache = force || fileHashCacheDisabled() ? Object.create( null ) : await readMinifyCache();
	const nextMinifyCache = Object.create( null );

	const fileResults = await mapWithConcurrency( files, FILE_PROCESS_CONCURRENCY, async ( filePath ) => {
		const cacheKey = path.resolve( filePath ).toLowerCase();
		const cached = minifyCache[cacheKey];
		let rawStat = await stat( filePath );
		let rawBeforeBytes = rawStat.size;
		let minifiedWritten = false;

		if ( !cached || cached.size !== rawStat.size || cached.mtimeMs !== rawStat.mtimeMs ) {
			const before = await readFile( filePath );
			const minified = minifyJsonBytes( before );
			rawBeforeBytes = before.byteLength;
			if ( !bufferEquals( before, minified ) ) {
				await publishBytesAtomically( filePath, minified, { skipIfUnchanged: false, claim: false } );
				minifiedWritten = true;
				rawStat = await stat( filePath );
			}
		}
		nextMinifyCache[cacheKey] = { size: rawStat.size, mtimeMs: rawStat.mtimeMs };

		return {
			rawBeforeBytes,
			rawAfterBytes: rawStat.size,
			minifiedWritten,
			fileRecord: {
				path: toPublicPath( filePath, rootPublic ),
				rawBeforeBytes,
				rawAfterBytes: rawStat.size
			}
		};
	} );

	for ( const result of fileResults ) {
		summary.jsonFiles += 1;
		summary.rawBeforeBytes += result.rawBeforeBytes;
		summary.rawAfterBytes += result.rawAfterBytes;
		if ( result.minifiedWritten ) summary.minifiedFiles += 1;
		summary.files.push( result.fileRecord );
	}

	if ( !fileHashCacheDisabled() ) {
		await writeMinifyCache( nextMinifyCache );
	}

	summary.files.sort( ( left, right ) => right.rawAfterBytes - left.rawAfterBytes );
	return summary;
}

async function readMinifyCache() {
	const parsed = await readJsonOrUndefined( minifyCachePath );
	if ( parsed?.format === MINIFY_CACHE_FORMAT && parsed?.version === MINIFY_CACHE_VERSION && parsed.entries ) {
		return parsed.entries;
	}
	return Object.create( null );
}

async function writeMinifyCache( entries ) {
	// Merge over the on-disk cache: runs against other roots (e.g. tests) must not drop
	// entries belonging to the main public tree.
	const merged = { ...(await readMinifyCache()), ...entries };
	await writeStateJson( minifyCachePath, {
		format: MINIFY_CACHE_FORMAT,
		version: MINIFY_CACHE_VERSION,
		entries: merged
	} );
}

function matchesExcludedPath( filePath, excludes ) {
	return excludes.some( ( exclude ) => {
		if ( exclude instanceof RegExp ) {
			return exclude.test( filePath );
		}
		return path.resolve( filePath ) === path.resolve( String( exclude ) );
	} );
}

/*
================
minifyJsonBytes

The JSON bytes without whitespace outside strings: the byte scan the
whole build shares for "minified".
================
*/
export function minifyJsonBytes( bytes ) {
	const output = Buffer.allocUnsafe( bytes.byteLength );
	let writeIndex = 0;
	let inString = false;
	let escaped = false;

	for ( let readIndex = 0; readIndex < bytes.byteLength; readIndex += 1 ) {
		const byte = bytes[readIndex];

		if ( inString ) {
			output[writeIndex] = byte;
			writeIndex += 1;

			if ( escaped ) {
				escaped = false;
			} else if ( byte === 0x5c ) {
				escaped = true;
			} else if ( byte === 0x22 ) {
				inString = false;
			}
			continue;
		}

		if ( byte === 0x22 ) {
			inString = true;
			output[writeIndex] = byte;
			writeIndex += 1;
			continue;
		}

		if ( byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09 ) {
			continue;
		}

		output[writeIndex] = byte;
		writeIndex += 1;
	}

	return output.subarray( 0, writeIndex );
}

export function isPrecompressedAssetPath( filePath ) {
	return PRECOMPRESSED_ASSET_SUFFIXES.some( ( suffix ) => filePath.endsWith( suffix ) );
}

/*
================
formatOptimizationSummary
================
*/
export function formatOptimizationSummary( summary ) {
	const rawSavings = summary.rawBeforeBytes - summary.rawAfterBytes;
	const lines = [
		`Minified ${summary.jsonFiles} JSON assets: ${formatBytes( summary.rawBeforeBytes )} -> ${
			formatBytes(
				summary.rawAfterBytes
			)
		} (${formatPercent( rawSavings, summary.rawBeforeBytes )} saved by minification).`
	];

	const largest = summary.files.slice( 0, 5 );
	if ( largest.length > 0 ) {
		lines.push( "  largest JSON assets after minification:" );
		for ( const file of largest ) {
			lines.push( `    ${file.path}: ${formatBytes( file.rawAfterBytes )}` );
		}
	}

	return lines.join( "\n" );
}

/**
 * @returns {{ jsonFiles: number, minifiedFiles: number, rawBeforeBytes: number, rawAfterBytes: number, files: JsonMinifyFileRecord[] }}
 */
function createSummary() {
	return {
		jsonFiles: 0,
		minifiedFiles: 0,
		rawBeforeBytes: 0,
		rawAfterBytes: 0,
		files: []
	};
}

function bufferEquals( left, right ) {
	return left.byteLength === right.byteLength && Buffer.compare( left, right ) === 0;
}

function toPublicPath( filePath, root ) {
	return path.relative( root, filePath ).replaceAll( "\\", "/" );
}

function formatBytes( bytes ) {
	if ( bytes >= 1024 * 1024 ) {
		return `${(bytes / 1024 / 1024).toFixed( 2 )} MiB`;
	}
	if ( bytes >= 1024 ) {
		return `${(bytes / 1024).toFixed( 1 )} KiB`;
	}
	return `${bytes} B`;
}

function formatPercent( savedBytes, baseBytes ) {
	if ( baseBytes <= 0 ) return "0.00%";
	return `${((savedBytes / baseBytes) * 100).toFixed( 2 )}%`;
}

if ( isMainScript( import.meta.url ) ) {
	await withGeneratedAssetsLock( "JSON asset minification", async () => {
		const summary = await optimizePublicJsonAssets( {
			force: process.argv.includes( "--force" )
		} );
		console.log( formatOptimizationSummary( summary ) );
	} );
}
