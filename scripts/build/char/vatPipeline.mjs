/*
===========================================================================

vatPipeline.mjs - the shared VAT artifact lifecycle

Both VAT callers (crowd and NPC) run their models through here: classify,
reuse a fresh artifact, bake the rest, publish each bin and its manifest,
and fold the reference back into the caller's manifest. Two dedupes keep
stagings small: shareByGlb joins every model naming one GLB to a single
bake, and a baked bin is published by content - a bake whose bytes an
earlier bin already holds is laid as a hard link to it (#5626), so
monster variants sharing a skeleton and clips hold one file between
them. Nothing in the public tree is ever written in place
(atomicPublish.mjs), so a linked name can never be written through into
its twins.

===========================================================================
*/
import fs from "node:fs";
import { publishLinked } from "../shared/atomicPublish.mjs";
import { writeIntoPublicTree } from "../shared/publicWrite.mjs";
import { claimPublicFile } from "../shared/publicationLedger.mjs";
import path from "node:path";
import { readFile, unlink } from "node:fs/promises";

import { PRECOMPRESSED_ASSET_SUFFIXES } from "../shared/compressionUtils.mjs";
import { listFiles } from "../../lib/fsUtils.mjs";
import { sha256Hex } from "../shared/hash.mjs";
import { normalizePublicPath } from "../shared/assetPaths.mjs";
import { readJsonOrNullSync, writeJsonIfChanged } from "../shared/jsonOut.mjs";

function dataBytes( data ) {
	return Buffer.from( data.buffer, data.byteOffset, data.byteLength );
}

/*
================
publishBakedBin

Publishes one baked bin by its content sha256 (#5626): the first bin of a
content is written and remembered; a later bin with the same bytes is a
hard link to it (publishLinked copies only where a volume refuses a
link), so identical bakes stop each holding a copy - 57 duplicate
groups, 202 MB in one 2026-12-05 staging. Returns 1 when this publish
linked, 0 when it wrote (or claimed its own name again).
================
*/
async function publishBakedBin( binPathBySha256, vatBinPath, binBytes, binSha256 ) {
	const priorBinPath = binPathBySha256.get( binSha256 );
	if ( priorBinPath === undefined ) {
		await writeIntoPublicTree( vatBinPath, binBytes );
		return 0;
	}
	await publishLinked( priorBinPath, vatBinPath, { bytes: binBytes } );
	return priorBinPath === vatBinPath ? 0 : 1;
}

/*
================
recordBinSource

Remembers the first on-disk path holding a bin content (#5626), whether
this run wrote it or kept it fresh; publishBakedBin links later copies
to it. A path whose file is gone (a freshness verdict this module did
not check) is never offered as a link source.
================
*/
function recordBinSource( binPathBySha256, binSha256, vatBinPath ) {
	if ( !binSha256 || binPathBySha256.has( binSha256 ) ) return;
	if ( fs.existsSync( vatBinPath ) ) binPathBySha256.set( binSha256, vatBinPath );
}

/**
 * Shared high-level VAT artifact lifecycle. Callers retain ownership of model
 * admission, bake settings, manifest metadata, and the runtime-facing VAT row.
 * Bins are published by content (publishBakedBin): duplicate bakes link
 * instead of copying, while every model's own bin path, manifest and
 * runtime-facing row stay exactly as they were.
 */
export async function runVatPipeline( {
	manifestPath,
	missingResult,
	settings,
	settingsForModel,
	logTag,
	getModels,
	classifyModel,
	vatPublicPathsForGlb,
	publicPathToDisk,
	bakeVatFromGlb,
	isExistingVatFresh,
	createVatPrecisionCensus,
	reportVatPrecision,
	recordVatPrecision,
	createVatReference,
	updateManifest,
	shareByGlb = false,
	skipMissingGlb = false,
	skipEmptyBake = false,
	cleanupRoot = null
} ) {
	if ( !fs.existsSync( manifestPath ) ) {
		// A missing manifest is an upstream step that failed or never ran;
		// silently building nothing let a full build succeed with zero VAT
		// assets (the 2026-10-09 restoration incident walked exactly this
		// path). Callers that genuinely tolerate absence pass missingResult.
		if ( missingResult === undefined ) {
			throw new Error( `VAT manifest is missing; the upstream model step never wrote ${manifestPath}` );
		}
		return missingResult;
	}

	const document = JSON.parse( await readFile( manifestPath, "utf8" ) );
	const models = getModels( document );
	const precision = createVatPrecisionCensus();
	const vatByGlb = new Map();
	const settingsKeyByGlb = new Map();
	// The first published path holding each bin content (#5626).
	const binPathBySha256 = new Map();
	let built = 0;
	let reused = 0;
	let linked = 0;
	let shared = 0;
	let skipped = 0;
	let failed = 0;

	for ( const model of models ) {
		const admission = classifyModel( model );
		if ( admission === "ignore" ) continue;
		if ( admission === "skip" ) {
			skipped += 1;
			continue;
		}

		const glbPublicPath = normalizePublicPath( model.glb );
		const modelSettings = settingsForModel?.( model, settings ) ?? settings;
		const settingsKey = JSON.stringify( modelSettings );
		const priorVat = shareByGlb ? vatByGlb.get( glbPublicPath ) : null;
		if ( priorVat ) {
			if ( settingsKeyByGlb.get( glbPublicPath ) !== settingsKey ) {
				throw new Error( `${glbPublicPath}: shared GLB requested incompatible VAT settings.` );
			}
			model.vat = { ...priorVat };
			shared += 1;
			continue;
		}

		const glbPath = publicPathToDisk( glbPublicPath );
		if ( skipMissingGlb && !fs.existsSync( glbPath ) ) {
			skipped += 1;
			continue;
		}

		// Required crowd assets retain fail-fast semantics; optional NPC assets
		// are filtered by the existence branch above.
		const glbBytes = await readFile( glbPath );
		const glbSha256 = sha256Hex( glbBytes );
		const vatPublic = vatPublicPathsForGlb( glbPublicPath );
		const vatManifestPath = publicPathToDisk( vatPublic.manifest );
		const vatBinPath = publicPathToDisk( vatPublic.bin );
		const existing = readJsonOrNullSync( vatManifestPath );
		const label = model.codename ?? glbPublicPath;

		try {
			let vatManifest = existing;
			if ( isExistingVatFresh( existing, vatBinPath, { glbSha256 }, modelSettings ) ) {
				// A fresh VAT is kept, and still this build's output.
				claimPublicFile( vatManifestPath );
				claimPublicFile( vatBinPath );
				reused += 1;
			} else {
				const baked = await bakeVatFromGlb(
					{ glbBytes, glbPublicPath, glbSha256 },
					modelSettings
				);
				if ( !baked && skipEmptyBake ) {
					console.warn( `[${logTag}] ${label}: no whitelisted clip in the GLB; skipping` );
					skipped += 1;
					continue;
				}
				reportVatPrecision( logTag, label, baked );
				recordVatPrecision( precision, label, baked );
				const binBytes = dataBytes( baked.data );
				const binSha256 = sha256Hex( binBytes );
				linked += await publishBakedBin( binPathBySha256, vatBinPath, binBytes, binSha256 );
				vatManifest = {
					...baked.manifestCore,
					bin: {
						path: vatPublic.bin,
						byteLength: binBytes.length,
						sha256: binSha256
					}
				};
				await writeJsonIfChanged( vatManifestPath, vatManifest );
				built += 1;
			}

			// Whichever branch produced this model's bin, its path can
			// be the one file later identical bakes link to (#5626).
			recordBinSource( binPathBySha256, vatManifest?.bin?.sha256, vatBinPath );
			model.vat = createVatReference( vatManifest, vatPublic );
			if ( shareByGlb ) {
				vatByGlb.set( glbPublicPath, model.vat );
				settingsKeyByGlb.set( glbPublicPath, settingsKey );
			}
		} catch ( error ) {
			failed += 1;
			console.warn( `[${logTag}] ${label}: ${error?.message ?? error}` );
		}
	}

	updateManifest( document );
	await writeJsonIfChanged( manifestPath, document );

	if ( cleanupRoot && failed === 0 ) {
		const retained = new Set();
		for ( const model of models ) {
			if ( !model?.vat ) continue;
			const vatManifestPath = publicPathToDisk( model.vat.manifest );
			retained.add( path.resolve( vatManifestPath ).toLowerCase() );
			retained.add( path.resolve( publicPathToDisk( model.vat.bin ) ).toLowerCase() );
			for ( const suffix of PRECOMPRESSED_ASSET_SUFFIXES ) {
				retained.add( path.resolve( `${vatManifestPath}${suffix}` ).toLowerCase() );
			}
		}
		for ( const filePath of await listFiles( cleanupRoot, { missing: "empty" } ) ) {
			if ( !retained.has( path.resolve( filePath ).toLowerCase() ) ) {
				await unlink( filePath );
			}
		}
	}

	return {
		built,
		reused,
		linked,
		shared,
		skipped,
		failed,
		precision,
		assetCount: models.filter( ( model ) => model?.vat?.manifest && model?.vat?.bin ).length
	};
}
