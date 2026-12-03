import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import * as zlib from "node:zlib";

export const DEFAULT_GZIP_LEVEL = 9;
// Every suffix a precompressed sidecar has ever had: what the retirement and
// freshness passes recognize as a sidecar of the file beside it, so an older
// tree's .br and .zst files are archived instead of shipped.
export const PRECOMPRESSED_ASSET_SUFFIXES = [ ".br", ".gz", ".zst" ];
// The sidecars the build publishes: none. The pack builder derives the
// .json.gz member from the raw .json in memory (shared/jsonMemberGzip.mjs),
// the dev middleware gzips on the fly (apps/client-next/tools/
// published-assets.mjs) and the release packager compresses its own routes.
// The empty list stays as the one name the retirement sweep
// (precompressedSidecars.mjs) and the freshness gate ask, so a sidecar a
// stray writer brings back is retired and reported, never shipped.
export const PUBLISHED_SIDECAR_SUFFIXES = [];

export function compressionAvailable( encoding ) {
	return encoding === "gzip" && typeof zlib.gzipSync === "function";
}

export function compressGzipSync( bytes, { level = DEFAULT_GZIP_LEVEL } = {} ) {
	return zlib.gzipSync( bytes, { level } );
}

export const GZIP_SUFFIX = ".gz";

/*
================
publishedGzipJson

The .json.gz bytes of a JSON asset published without its raw form: the
same gzip level the pack derivation uses (shared/jsonMemberGzip.mjs), so
a builder that writes the .gz directly produces byte for byte the pack
member the derivation produces from the raw file.
================
*/
export function publishedGzipJson( jsonBytes ) {
	return compressGzipSync( jsonBytes, { level: DEFAULT_GZIP_LEVEL } );
}

/*
================
readPublishedJsonBytes

The bytes of a published .json file: the file itself, else its .json.gz
decompressed. Some documents are published only in the .gz form
(world/constants.mjs isGzipPrimaryJson), so a reader of the loose tree takes either,
the same rule the packs apply to a .json name. Missing both throws the
raw file's ENOENT.
================
*/
export async function readPublishedJsonBytes( file ) {
	try {
		return await readFile( file );
	} catch ( error ) {
		if ( error.code !== "ENOENT" || !file.toLowerCase().endsWith( ".json" ) ) throw error;
		let packed;
		try {
			packed = await readFile( file + GZIP_SUFFIX );
		} catch {
			throw error;
		}
		return zlib.gunzipSync( packed );
	}
}

/*
================
readPublishedJsonBytesSync
================
*/
export function readPublishedJsonBytesSync( file ) {
	try {
		return readFileSync( file );
	} catch ( error ) {
		if ( error.code !== "ENOENT" || !file.toLowerCase().endsWith( ".json" ) ) throw error;
		let packed;
		try {
			packed = readFileSync( file + GZIP_SUFFIX );
		} catch {
			throw error;
		}
		return zlib.gunzipSync( packed );
	}
}
