/*
===========================================================================

buildWorldRegionResources.mjs - the shared writer of one native region bundle

Builds a region's bundle from the map loader, writes it and its region
index under assets/world/<area>/, and hands back a summary for the build.

===========================================================================
*/

import path from "node:path";
import { writeGzipPrimaryJson } from "./io.mjs";
import { publicRoot } from "./paths.mjs";
import { buildJmxWorldRegionBundle } from "./maploader/buildMapLoaderRegionBundle.mjs";
import { buildWorldRegionIndex } from "./buildWorldRegionIndex.mjs";

/*
================
buildWorldRegionResources

Writes one region bundle and its index, and returns the bundle with a
summary. Callers that derive a manifest read the bundle; what they return
to the build is regionSummary, never the bundle: the world lane's result is
recorded in its memo, and the bundles (about 320 MB together) are already
on disk at outputPath.
================
*/
export async function buildWorldRegionResources( options ) {
	const bundle = await buildJmxWorldRegionBundle( options );
	const bundleFileName = `region-${bundle.source.sectorId.slice( 2 )}.json`;
	const regionBundlePublicPath = `/assets/world/${bundle.source.area}/${bundleFileName}`;
	const outputPath = path.join( publicRoot, "assets", "world", bundle.source.area, bundleFileName );
	// Published as its .json.gz alone (constants.mjs isGzipPrimaryJson).
	await writeGzipPrimaryJson( outputPath, bundle );

	const regionIndex = await buildWorldRegionIndex( bundle, regionBundlePublicPath );

	return {
		bundle,
		area: bundle.source.area,
		outputPath,
		regionBundlePublicPath,
		worldRegionsPublicPath: regionIndex.publicPath,
		seedRegionId: regionIndex.seedRegionId,
		regionCount: regionIndex.regionCount,
		regionIndexDescriptor: regionIndex.descriptor,
		placementCount: bundle.objects.placementCount,
		uniqueObjectCount: bundle.objects.uniqueObjectCount,
		terrainBlockCount: bundle.terrain.blockCount,
		terrainSectorCount: bundle.terrain.sectors.length,
		terrainCoverage: bundle.terrain.sectorGrid,
		terrainTextureSectorCount: bundle.terrainTextures.sectors.length,
		terrainTextureCount: bundle.terrainTextures.tileCatalog.referencedTileCount
	};
}

/*
================
regionSummary

A region result without its in-memory bundle: what the build reads after
the world lane (area, paths and counts).
================
*/
export function regionSummary( resources ) {
	const { bundle, ...summary } = resources;
	return summary;
}
