/*
===========================================================================

buildOutdoorWorldRegionResources.mjs - the outdoor world's region bundles and routing

Builds one bundle per outdoor sector (terrain, textures, objects, navmesh)
with the shared render and object stores (outdoorSharedStores.mjs), then
publishes the region index and catalog once every bundle exists. A region whose bundle already exists
is reused, and its terrain tiles are re-published from the terrain tile
ledger, so reuse never leaves a bundle naming images that are gone.

Reuse trusts only bundles this builder's current code wrote, region by
region: the ledger records each region's input digest beside the builder
hash that built it (outdoorRegionLedger.mjs), and a region is reused only
while both match. Code that moved rebuilds the regions it does not vouch
for and no others; there is no global stamp to delete, so an interrupted
run invalidates nothing it never touched (#4337). Code is not the whole
of it: a region is reused only while the digest of its inputs (its
sector's .m/.t/.o2 and navmesh, plus the shared catalogues its object
ids resolve through) matches the one recorded when it was built. An
import that renumbers a sector's objects (Baghdad's, 11-16) rebuilds that
sector; without the digest the old bundle named ids the new index lacked
("Missing navigation BSR 2631"). The resource build refuses stale bundles.

===========================================================================
*/
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { buildJobs } from "../shared/buildParallelism.mjs";
import { openOutdoorFileDigests, saveOutdoorFileDigests } from "./outdoorFileDigests.mjs";
import { claimKeptOutput, detachedString, namedPublicPaths } from "../shared/publicationLedger.mjs";
import {
	OUTDOOR_WORLD_AREA,
	OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH,
	OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH,
	OUTDOOR_WORLD_REGION_ROOT_PUBLIC_PATH,
	REGION_SIZE
} from "./constants.mjs";
import {
	assertOutdoorSharedStoresCurrent,
	buildOutdoorSharedObjectResources,
	buildOutdoorSharedRenderResources
} from "./outdoorSharedStores.mjs";
import {
	commitRegionRecord,
	findStaleOutdoorRegions,
	fingerprintRegionReferences,
	materializeBundle,
	outdoorBuilderHash,
	outdoorInputSetKey,
	outdoorRecordsRoot,
	invalidateReferencedDigests,
	outdoorRegionInputDigest,
	outdoorRegionInputDigestFromSignature,
	outdoorRegionInputSignature,
	outdoorSharedScopeDigest,
	prepareRegionSharedContext,
	pruneRegionRecords,
	readRegionRecord,
	regionSharedDigest,
	regionOutputStands,
	regionReferencesStand,
	restoreRegionFromStore,
	storeBundleBlob,
	withOutdoorPublicationLock,
	writeOutdoorSetRecord
} from "./outdoorRegionLedger.mjs";
import { sha256Hex } from "../shared/hash.mjs";
import {
	copyReferencedTerrainTileImages,
	migrateCachedTerrainTileReferences,
	terrainTileReferencesCurrent
} from "./assets/copyTerrainTileImages.mjs";
import { OUTDOOR_WORLD_REGION_CATALOG_PUBLIC_PATH, overlayWorldRegionCatalog } from "./buildWorldRegionCatalog.mjs";
import { normalizeAssetPath, publicPathToFile } from "../shared/assetPaths.mjs";
import { mapWithConcurrency, settleAll } from "../shared/asyncUtils.mjs";
import { lazyRegionWorkers } from "./outdoorRegionWorkers.mjs";
import { exists, publishedFile, retireRawJson, writeCompactJson, writeJson } from "./io.mjs";
import { publishedGzipJson } from "../shared/compressionUtils.mjs";

import { parseJmxMapObjectInfo, parseJmxMapTileCatalog } from "./jmx/index.mjs";
import { decodeJmxText } from "../shared/jmxBinaryReader.mjs";
import { buildJmxWorldRegionBundle } from "./maploader/buildMapLoaderRegionBundle.mjs";
import { holdKeptToItsCode, proveMade } from "./outdoorRegenerationProof.mjs";
import { normalizeRegionId, publicRoot, toHex16 } from "./paths.mjs";
import { buildGameTree, buildGameTreeSwapped } from "../../lib/gameTree.mjs";

export const OUTDOOR_WORLD_SOURCE_NAME = "mission-outdoor-global";
export const OUTDOOR_WORLD_INDEX_PUBLIC_PATH = "/assets/world/outdoor/world-regions.json";
export const OUTDOOR_WORLD_BUNDLE_PATH_TEMPLATE = `${OUTDOOR_WORLD_REGION_ROOT_PUBLIC_PATH}/region-{id}.json`;
export {
	OUTDOOR_WORLD_AREA,
	OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH,
	OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH
} from "./constants.mjs";
export {
	findStaleOutdoorRegions,
	outdoorBuilderHash,
	outdoorRegionInputDigest,
	outdoorSharedInputDigest,
	readTerrainTileLedger
} from "./outdoorRegionLedger.mjs";
export { outdoorObjectIndexMatchesDefinitions } from "./outdoorSharedStores.mjs";

// An outdoor bundle carries its own sector's terrain alone: neighbours
// stream as their own bundles (a title scene bakes a margin in).
const OUTDOOR_TERRAIN_SECTOR_MARGIN = 0;
// The catalogues every region resolves through, as game paths in the
// tree the build reads.
const OBJECT_INFO_GAME_PATH = "Map/object.ifo";
const TILE_CATALOG_GAME_PATH = "Map/tile2d.ifo";
// The availability bitmap of the world's sectors, as a game path; its
// format constants sit with parseMapInfoAvailability below.
const MAP_INFO_GAME_PATH = "Data/navmesh/mapinfo.mfo";
// How many kept regions a build regenerates to hold the byte code's seed
// list to its claim (assertKeptRegionsRegenerate): spread over the map,
// about a tenth of a second each.
const BYTE_CODE_SAMPLE_REGIONS = 8;
// The regions' slot among the regeneration proofs (outdoorRegenerationProof.mjs).
const REGIONS_PROOF = "regions";
// How much of a builder hash a line shows.
const SHORT_HASH = 10;
const MS_PER_SECOND = 1000;
// mapinfo.mfo, the availability bitmap of the world's sectors: an ASCII
// signature, a header of two 16-bit sizes, then one bit a sector, most
// significant bit first, in rows of MAP_INFO_WIDTH.
const MAP_INFO_SIGNATURE = "JMXVMFO 1000";
const MAP_INFO_HEADER_BYTES = 12;
const MAP_INFO_WIDTH = 0x100;
const MAP_INFO_HEIGHT = 0x80;
const BITS_PER_BYTE = 8;
const HIGH_BIT = 0x80;

/*
================
bundleTerrainTiles

The terrain tiles a region bundle references, reduced to what
copyReferencedTerrainTileImages reads: the ledger stays small. The kept
strings are detached from a parsed bundle's text (detachedString).
================
*/
function bundleTerrainTiles( bundle ) {
	const kept = value => typeof value === "string" ? detachedString( value ) : value;
	return (bundle.terrainTextures?.tileCatalog?.referencedTiles ?? []).map( ( tile ) => ({
		ddjFileName: kept( tile.ddjFileName ),
		sourcePath: kept( tile.sourcePath ),
		imagePublicPath: kept( tile.imagePublicPath )
	}) );
}

/*
================
generateOutdoorRegionBundle

One region's bundle and its published bytes, from its sector and the
shared context the build resolved: everything a region's bytes are a
function of besides its input files. A seed of the outdoor builder's
identity (outdoorRegionLedger.mjs OUTDOOR_BYTE_CODE): what this function
reaches keys every region record, and nothing around the call does, so
it holds no record, claim or lock. Returns { bundle, json, bytes }; the
bytes are the published .json.gz form, the one form a bundle is stored
in.
================
*/
export async function generateOutdoorRegionBundle( sector, context ) {
	const bundle = await buildJmxWorldRegionBundle( {
		area: OUTDOOR_WORLD_AREA,
		sectorId: sector.regionId,
		sectorX: sector.sectorX,
		sectorY: sector.sectorY,
		terrainSectorMargin: OUTDOOR_TERRAIN_SECTOR_MARGIN,
		objectInfo: context.objectInfo,
		tileCatalog: context.tileCatalog,
		objectResources: context.collisionResources,
		objectResourceIndexPublicPath: OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH,
		sharedRenderResourcesPublicPath: OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH,
		skyResources: context.sky,
		waterResources: context.water
	} );
	assertIndependentOutdoorBundle( bundle, sector );
	const json = JSON.stringify( bundle );
	return { bundle, json, bytes: publishedGzipJson( Buffer.from( json, "utf8" ) ) };
}

/*
================
outdoorRegionRecordFields

What a region's record keeps of its bundle beside the bytes' hash: the
terrain tiles it references and the public paths its text names. A seed
of the builder's identity too: a record made under another rule for
either would describe its bundle wrongly.
================
*/
export function outdoorRegionRecordFields( bundle, json ) {
	return { tiles: bundleTerrainTiles( bundle ), references: namedPublicPaths( json ) };
}

/*
================
byteCodeSample

The kept sectors a build regenerates: BYTE_CODE_SAMPLE_REGIONS of them
at even steps through the map's order, so the same kept set gives the
same sample and the sample spans the map.
================
*/
export function byteCodeSample( sectors, count = BYTE_CODE_SAMPLE_REGIONS ) {
	const ordered = [ ...sectors ].sort( compareSectors );
	if ( ordered.length <= count ) return ordered;
	return Array.from( { length: count }, ( _, step ) => ordered[Math.floor( step * ordered.length / count )] );
}

/*
================
regionProofParts

What the records say of a set of regions, as their regeneration proof is
keyed: the builder, and each region's inputs and output in map order.
================
*/
function regionProofParts( builderHash, sectors, getRecord ) {
	const rows = [ ...sectors ].sort( compareSectors ).map( ( sector ) => {
		const record = getRecord( String( sector.id ) );
		return `${sector.id}=${record?.signature}:${record?.sharedDigest}:${record?.outputSha256}`;
	} );
	return [ builderHash, ...rows ];
}

/*
================
assertKeptRegionsRegenerate

Holds the builder's identity to its claim. A kept bundle is reused
because its record names this builder hash and these inputs; the hash
covers what OUTDOOR_BYTE_CODE reaches (outdoorRegionLedger.mjs), which
is a list people maintain. If a function that decides a bundle byte is
ever left out of it, a change there keeps every record and ships stale
bundles without a word. Each sampled region is generated again from
the same context and must hash to its record; a difference names the
region and the fix. check is { context, getRecord, jobs }; a test passes
its own generate.
================
*/
export async function assertKeptRegionsRegenerate( sample, check ) {
	const { context, getRecord, jobs, generate = generateOutdoorRegionBundle } = check;
	await mapWithConcurrency( sample, jobs, async ( sector ) => {
		const regionId = String( sector.id );
		const { bytes } = await generate( sector, context );
		if ( sha256Hex( bytes ) === getRecord( regionId )?.outputSha256 ) return;
		throw new Error(
			`outdoor ${regionId}: its kept bundle is not what this code generates from the same inputs. ` +
				"Something that decides a bundle's bytes changed outside the builder's byte code: name it in " +
				"OUTDOOR_BYTE_CODE (outdoorRegionLedger.mjs), which rebuilds every region under the new identity."
		);
	} );
}

/*
================
refreshCachedTerrainTileBundle

Publish and validate migrated dependencies before changing the persisted
bundle. A failed texture publish leaves its previous references usable.
================
*/
export async function refreshCachedTerrainTileBundle( outputPath ) {
	const bundle = JSON.parse( await readFile( outputPath, "utf8" ) );
	const migrated = await migrateCachedTerrainTileReferences( bundle );
	const tiles = bundleTerrainTiles( bundle );
	await copyReferencedTerrainTileImages( tiles );
	if ( migrated ) await writeCompactJson( outputPath, bundle );
	return tiles;
}

/*
================
discoverOutdoorWorldSectors
================
*/
/**
 * Discover exactly the retail outdoor sectors enabled by navmesh/mapinfo.mfo,
 * the availability bitmap consumed by CMapLoader_ReadMapInfoMfo
 * and MapLoader_CanLoadTerrainNvmRegion (CMapLoader_TerrainNavMeshExists). Every enabled bit must
 * have the complete MAPM/MAPT/MAPO2/JMXVNVM data plane.
 */
export async function discoverOutdoorWorldSectors() {
	const tree = buildGameTree();
	const mapInfo = tree.read( MAP_INFO_GAME_PATH );
	const availability = parseMapInfoAvailability( mapInfo, MAP_INFO_GAME_PATH );
	const sectors = [];

	for ( const regionId of availability.regionIds ) {
		const sectorX = regionId & 0xff;
		const sectorY = (regionId >> 8) & 0xff;
		// A sector's files as game paths: the base every consumer
		// extends (.m/.t/.o2), and its navmesh beside them.
		const basePath = `Map/${sectorY}/${sectorX}`;
		const nvmPath = `Data/navmesh/nv_${regionId.toString( 16 ).padStart( 4, "0" )}.nvm`;
		const requiredPaths = [ `${basePath}.m`, `${basePath}.t`, `${basePath}.o2`, nvmPath ];
		const present = await Promise.all( requiredPaths.map( ( gamePath ) => tree.exists( gamePath ) ) );
		const missing = requiredPaths.filter( ( _gamePath, index ) => !present[index] );
		if ( missing.length > 0 ) {
			throw new Error(
				`Native mapinfo enables ${toHex16( regionId )}, but its game data plane is incomplete: ` +
					missing.join( ", " )
			);
		}

		sectors.push( {
			id: toHex16( regionId ),
			regionId,
			sectorX,
			sectorY,
			mapBasePath: basePath,
			navmeshPath: nvmPath
		} );
	}

	sectors.sort( compareSectors );
	assertUniqueSectors( sectors );
	return sectors;
}

/*
================
parseMapInfoAvailability
================
*/
function parseMapInfoAvailability( bytes, sourcePath ) {
	const signatureBytes = MAP_INFO_SIGNATURE.length;
	const bitmapOffset = signatureBytes + MAP_INFO_HEADER_BYTES;
	if (
		bytes.length < bitmapOffset ||
		bytes.subarray( 0, signatureBytes ).toString( "ascii" ) !== MAP_INFO_SIGNATURE
	) {
		throw new Error( `Invalid JMXVMFO availability resource: ${sourcePath}` );
	}

	const width = bytes.readUInt16LE( signatureBytes );
	const height = bytes.readUInt16LE( signatureBytes + 2 );
	if ( width !== MAP_INFO_WIDTH || height !== MAP_INFO_HEIGHT ) {
		throw new Error( `Invalid JMXVMFO dimensions ${width}x${height}: ${sourcePath}` );
	}

	const bitCount = width * height;
	if ( bytes.length < bitmapOffset + Math.ceil( bitCount / BITS_PER_BYTE ) ) {
		throw new Error( `Truncated JMXVMFO availability bitmap: ${sourcePath}` );
	}

	// A region id is its bit's index: the row in the high byte, the
	// column in the low one, which is the bitmap's own order.
	const regionIds = [];
	for ( let regionId = 0; regionId < bitCount; regionId += 1 ) {
		const byte = bytes[bitmapOffset + Math.floor( regionId / BITS_PER_BYTE )];
		if ( (byte & (HIGH_BIT >> (regionId % BITS_PER_BYTE))) !== 0 ) regionIds.push( regionId );
	}
	return { width, height, regionIds };
}

/*
================
buildOutdoorWorldRegionIndexDescriptor
================
*/
export function buildOutdoorWorldRegionIndexDescriptor( sectors ) {
	const sorted = [ ...sectors ].sort( compareSectors );
	assertUniqueSectors( sorted );

	return {
		format: "sro-world-region-index",
		version: 2,
		area: OUTDOOR_WORLD_AREA,
		regionSize: REGION_SIZE,
		seedRegionId: "0x0000",
		seedSector: { sectorX: 0, sectorY: 0 },
		bundleLayout: "one-region-per-bundle",
		regions: sorted.map( ( sector ) => {
			const id = normalizeRegionId( sector.id ?? sector.regionId );
			return {
				id,
				sectorX: sector.sectorX,
				sectorY: sector.sectorY,
				seedRegionId: id,
				bundlePublicPath: outdoorRegionBundlePublicPath( id )
			};
		} )
	};
}

/*
================
loadOutdoorWorldRegionResourceGroup
================
*/
/**
 * Load the already-emitted outdoor index for inclusion in the normal catalog
 * build. The ordinary resource build never regenerates all outdoor regions.
 */
export async function loadOutdoorWorldRegionResourceGroup( options = {} ) {
	// Validation runs under the publication lock: the index, the
	// shared stores and every region record are read as one consistent
	// generation, never mid-build.
	return withOutdoorPublicationLock(
		options,
		() => loadOutdoorWorldRegionResourceGroupUnlocked( options )
	);
}

async function loadOutdoorWorldRegionResourceGroupUnlocked( options ) {
	const indexPath = options.indexPath ??
		publicPathToFile( OUTDOOR_WORLD_INDEX_PUBLIC_PATH, options.publicRoot ?? publicRoot );
	if ( !(await exists( indexPath )) ) {
		return undefined;
	}

	const descriptor = JSON.parse( await readFile( indexPath, "utf8" ) );
	validateOutdoorIndex( descriptor );
	if ( !options.allowDevOnDemand && descriptor.deliveryMode !== "prebuilt" ) {
		throw new Error(
			`${OUTDOOR_WORLD_INDEX_PUBLIC_PATH} is a ${descriptor.deliveryMode} index; production requires a prebuilt one. ` +
				`Run "pnpm assets build world-outdoor" before a production resource build.`
		);
	}
	const missingBundlePaths = await findMissingBundlePaths(
		descriptor.regions,
		normalizeJobs( options.jobs ),
		options.publicRoot
	);
	if ( missingBundlePaths.length > 0 && !options.allowDevOnDemand ) {
		throw new Error(
			`${OUTDOOR_WORLD_INDEX_PUBLIC_PATH} advertises ${descriptor.regions.length} outdoor regions, ` +
				`but ${missingBundlePaths.length} bundle(s) are missing. Run "pnpm assets build world-outdoor" ` +
				`before a production resource build; Vite's dev-on-demand routing index is not a production artifact.`
		);
	}
	if ( !options.allowDevOnDemand ) {
		// Sectors default to the game tree's; a test hands in its own
		// set, as findStaleOutdoorRegions takes them.
		const sectors = options.sectors ?? (await discoverOutdoorWorldSectors());
		// The same gates the publisher applies: the index must describe
		// exactly this sector set, and the shared stores it resolves
		// through must be current under this builder.
		assertExactCoverage( descriptor, sectors );
		await assertOutdoorSharedStoresCurrent( {
			sectors,
			jobs: normalizeJobs( options.jobs ),
			publicRoot: options.publicRoot,
			recordsRoot: options.recordsRoot,
			builderHash: options.builderHash
		} );
		const stale = await findStaleOutdoorRegions( {
			sectors,
			jobs: normalizeJobs( options.jobs ),
			publicRoot: options.publicRoot,
			recordsRoot: options.recordsRoot,
			builderHash: options.builderHash
		} );
		if ( stale.length > 0 ) {
			throw new Error(
				`${stale.length} outdoor region bundle(s) were built from other inputs than the variant holds ` +
					`(first: ${stale.slice( 0, 5 ).join( ", " )}). Run "pnpm assets build world-outdoor" ` +
					`(or "pnpm assets build full") before a production resource build.`
			);
		}
	}
	return {
		regionIndexDescriptor: descriptor,
		worldRegionsPublicPath: OUTDOOR_WORLD_INDEX_PUBLIC_PATH,
		sourceName: OUTDOOR_WORLD_SOURCE_NAME,
		incompleteBundleCount: missingBundlePaths.length
	};
}

/*
================
publishOutdoorWorldRegionRouting
================
*/
/**
 * Publish the global routing plane. Production callers require every bundle to
 * exist first; the Vite dev adapter may opt into an on-demand backing source.
 */
export async function publishOutdoorWorldRegionRouting( options = {} ) {
	return withOutdoorPublicationLock(
		options,
		() => publishOutdoorWorldRegionRoutingUnlocked( options )
	);
}

async function publishOutdoorWorldRegionRoutingUnlocked( options ) {
	const outputPublicRoot = options.publicRoot ?? publicRoot;
	// The default index path follows the caller's public root: a custom
	// root must not publish its routing into the default tree.
	const indexPath = options.indexPath ?? publicPathToFile( OUTDOOR_WORLD_INDEX_PUBLIC_PATH, outputPublicRoot );
	const sectors = options.sectors ?? (await discoverOutdoorWorldSectors());
	const descriptor = options.descriptor ?? buildOutdoorWorldRegionIndexDescriptor( sectors );
	if ( !options.allowMissingBundles ) {
		// Production publication is certified, not assumed: the
		// descriptor must cover exactly this sector set, the shared
		// stores must be current under this builder and every region
		// must pass the stale check before routing names it prebuilt.
		// The dev adapter opts out explicitly (allowMissingBundles) and
		// its descriptor says dev-on-demand, never prebuilt; it may
		// publish a partial descriptor against the discovered world.
		assertExactCoverage( descriptor, sectors );
		await assertOutdoorSharedStoresCurrent( { ...options, sectors, publicRoot: outputPublicRoot } );
		const stale = await findStaleOutdoorRegions( { ...options, sectors, publicRoot: outputPublicRoot } );
		if ( stale.length > 0 ) {
			throw new Error(
				`Cannot publish outdoor routing: ${stale.length} stale region(s): ${stale.slice( 0, 5 ).join( ", " )}`
			);
		}
	}
	const missingBundlePaths = await findMissingBundlePaths(
		descriptor.regions,
		normalizeJobs( options.jobs ),
		outputPublicRoot,
		options.verifyRecords ?? null
	);
	if ( missingBundlePaths.length > 0 && !options.allowMissingBundles ) {
		throw new Error(
			`Cannot publish outdoor routing: ${missingBundlePaths.length} region bundle(s) are missing`
		);
	}

	const publishedDescriptor = {
		...descriptor,
		deliveryMode: options.allowMissingBundles ? "dev-on-demand" : "prebuilt"
	};
	await writeJson( indexPath, publishedDescriptor );
	// The pack/runtime path consumes the precompressed JSON member, not the
	// loose file. Publishing one schema generation without its sidecars can
	// therefore make the browser observe an older contract than every source
	// and loose-artifact check sees. Keep all representations one atomic build
	// generation before any catalog or pack refresh can advertise the index.
	const catalog = options.updateCatalog === false ?
		undefined :
		await overlayWorldRegionCatalog(
			[
				{
					regionIndexDescriptor: publishedDescriptor,
					worldRegionsPublicPath: OUTDOOR_WORLD_INDEX_PUBLIC_PATH,
					sourceName: OUTDOOR_WORLD_SOURCE_NAME
				}
			],
			{
				replaceSources: [ OUTDOOR_WORLD_SOURCE_NAME ],
				// Keep mutable outdoor routing in the outdoor pack ownership
				// slice, rather than invalidating the startup game-data packs.
				mirrorPublicPaths: [ OUTDOOR_WORLD_REGION_CATALOG_PUBLIC_PATH ]
			}
		);

	return {
		sectors,
		descriptor: publishedDescriptor,
		missingBundlePaths,
		catalog,
		onDemand: missingBundlePaths.length > 0
	};
}

// ============================================================================
//
// One region of a run. run is the build's shared state for its selected
// sectors: { options, recordsRoot, builderHash, force,
// outputPublicRoot, sharedContext, regionContext, referenceDigestCache,
// records, getRecord, runSignatures, currentSectors, keptSectors, counts,
// total }. region is one sector's identity in it (regionIdentity).
//
// ============================================================================

/*
================
settleRegion

One selected sector brought current: its bundle kept, restored from the
blob store, or generated, in that order of preference.
================
*/
async function settleRegion( sector, run ) {
	const region = await regionIdentity( sector, run );
	const status = (await keepRegion( sector, region, run )) ??
		(await restoreRegion( sector, region, run )) ??
		(await generateRegion( sector, region, run ));
	run.counts[status] += 1;
	if ( status === "built" ) noteRebuilt( run, region );
	run.currentSectors.add( region.regionId );
	run.counts.completed += 1;
	reportProgress( run.options, {
		phase: "regions",
		completed: run.counts.completed,
		total: run.total,
		regionId: sector.id,
		status
	} );
}

/*
================
noteRebuilt

Counts a generated region under the reason it was not kept, with the
first region of each reason as its example.
================
*/
function noteRebuilt( run, region ) {
	const reason = region.notKept ?? "no reason recorded";
	const row = run.rebuilt.get( reason ) ?? { reason, count: 0, example: region.regionId };
	row.count += 1;
	run.rebuilt.set( reason, row );
}

/*
================
regionIdentity

What a sector's bundle is keyed by in this run: its record, the
signature of its input files, the shared subset it consumes and the
input digest folded from the two.
================
*/
async function regionIdentity( sector, run ) {
	const regionId = String( sector.id );
	const outputPath = outdoorRegionBundleFile( sector.id, run.outputPublicRoot );
	// A tree built before the bundles were published as .gz alone
	// still holds the raw copy; it is nobody's output any more.
	await retireRawJson( outputPath );
	const record = run.getRecord( regionId );
	// A region whose input files still hash to the signature its
	// digest was recorded under is not re-digested: the recorded
	// digest stands, while the shared subset it was folded under
	// stands. The signature is a value here, never state: it is
	// persisted only inside a record committed after a build.
	const signature = await outdoorRegionInputSignature( sector, run.sharedContext.o2HashById.get( regionId ) );
	run.runSignatures.set( regionId, signature );
	const regionShared = regionSharedDigest( run.sharedContext, regionId );
	if ( !regionShared ) {
		// Never committed and never reused: without the consumed
		// shared subset there is no identity to key this region by.
		throw new Error(
			`outdoor ${regionId}: no shared dependency identity (sector usage, trusted object index or render record missing)`
		);
	}
	// The digest derives from the signature just computed: the
	// four input files are hashed once per region per run, and
	// the digest is a fold of that one read generation.
	const recordedDigestStands = !run.force && record && record.sharedDigest === regionShared &&
		signature === record.signature;
	const inputDigest = recordedDigestStands ?
		record.inputDigest :
		outdoorRegionInputDigestFromSignature( signature, regionShared );
	return { regionId, outputPath, record, signature, regionShared, inputDigest };
}

/*
================
refreshTileImages

Publishes the terrain tile images a bundle names and forgets what this
run hashed of them: the copy may have repaired images an earlier check
in this run hashed while corrupt or missing.
================
*/
async function refreshTileImages( tiles, run ) {
	await copyReferencedTerrainTileImages( tiles );
	invalidateReferencedDigests(
		run.referenceDigestCache,
		run.outputPublicRoot,
		tiles.map( ( tile ) => tile.imagePublicPath ).filter( Boolean )
	);
}

/*
================
keepRegion

"reused" when the sector's bundle stands under its record, else null.
Reuse keeps the bundle, not a promise that its images still exist. A
record whose tiles the probe no longer names is not kept and rebuilds:
the old path migrated the bundle in place under the old record, which
an interrupted run could leave describing bytes it never committed.
================
*/
async function keepRegion( sector, region, run ) {
	const { record, outputPath } = region;
	region.notKept = await whyNotKept( region, run );
	if ( region.notKept ) return null;
	await refreshTileImages( record.tiles, run );
	const kept = await recordUnderSignature( record, region, run );
	// A kept bundle claims itself and what it names (its lightmaps).
	await claimKeptOutput( outputPath, kept.references ?? [] );
	run.keptSectors.push( sector );
	return "reused";
}

/*
================
whyNotKept

Why a sector's bundle cannot be kept, or null when it stands: the first
of the checks a kept bundle must pass that fails, in the order they are
made. The pass reports these (reportRebuilt): on 2026-12-03 a staging
build rebuilt all 3,865 regions and its log held no word of why; the
cause, a builder hash moved by a change that altered no output, took a
bisect over 23 commits to find.
================
*/
async function whyNotKept( region, run ) {
	const { record, outputPath } = region;
	if ( run.force ) return "forced";
	if ( !record ) return "no record";
	if ( record.builderHash !== run.builderHash ) {
		return `builder ${String( record.builderHash ).slice( 0, SHORT_HASH )} is now ${
			run.builderHash.slice( 0, SHORT_HASH )
		}`;
	}
	if ( record.inputDigest !== region.inputDigest ) return changedInput( record, region );
	if ( !(await regionOutputStands( record, outputPath )) ) return "its bundle is missing or changed";
	const tilesStand = record.tiles && (await terrainTileReferencesCurrent( record.tiles ));
	if ( !tilesStand ) return "its terrain tiles changed";
	if ( !(await regionReferencesStand( record, run.outputPublicRoot, run.referenceDigestCache )) ) {
		return "a file it references is missing or changed";
	}
	return null;
}

/*
================
changedInput

Which half of a region's input digest moved: its own map files, or the
subset of the shared stores it consumes.
================
*/
function changedInput( record, region ) {
	if ( record.signature !== region.signature ) return "its map files changed";
	if ( record.sharedDigest !== region.regionShared ) return "the shared resources it uses changed";
	return "its inputs changed";
}

/*
================
recordUnderSignature

A kept region's record under this run's signature. Historical signature
refresh: the inputs changed only in stat terms (a rewrite with identical
content moves mtimes) or a signature grew while content stood still;
that signature is committed so the next run takes the shortcut instead
of re-reading inputs forever.
================
*/
async function recordUnderSignature( record, region, run ) {
	if ( record.signature === region.signature ) return record;
	const refreshed = { ...record, signature: region.signature };
	await commitRegionRecord( run.recordsRoot, refreshed );
	run.records.set( region.regionId, refreshed );
	return refreshed;
}

/*
================
restoreRegion

"restored" when an earlier committed action for exactly this builder
and these inputs (an A -> B -> A return, a damaged materialization)
comes back from the blob store, with zero importer executions; else
null. The record is committed only after every dependency the action
produced is materialized: tile images copied, referenced lightmaps
present. A missing referenced dependency fails the restore, and the
region is generated.
================
*/
async function restoreRegion( sector, region, run ) {
	if ( run.force ) return null;
	const restored = await restoreRegionFromStore(
		run.recordsRoot,
		region.regionId,
		run.builderHash,
		region.inputDigest,
		region.outputPath,
		{ commit: false, signature: region.signature }
	);
	const tilesCurrent = restored && restored.tiles &&
		(await terrainTileReferencesCurrent( restored.tiles ));
	if ( !tilesCurrent ) return null;
	await refreshTileImages( restored.tiles, run );
	if ( !(await regionReferencesStand( restored, run.outputPublicRoot, run.referenceDigestCache )) ) return null;
	await commitRegionRecord( run.recordsRoot, restored );
	run.records.set( region.regionId, restored );
	await claimKeptOutput( region.outputPath, restored.references ?? [] );
	run.keptSectors.push( sector );
	return "restored";
}

/*
================
generateInProcess

One region's bytes and record fields on this thread (the worker pool's
answer, for a build that keeps the pass in-process).
================
*/
async function generateInProcess( sector, context ) {
	const { bundle, json, bytes } = await generateOutdoorRegionBundle( sector, context );
	return { bytes, fields: outdoorRegionRecordFields( bundle, json ) };
}

/*
================
claimGeneratedRegion

Claims what a generated region published. Generation publishes the
region's terrain tiles and its sectors' terrain lightmaps
(prepareCellTerrainTexture.mjs). On a worker thread those claims stay in
that thread's ledger. generateRegion republishes the tiles before it
stores the bundle (a no-op job when the generation ran here); this claims
the bundle and everything it names, as a kept region claims itself
(keepRegion). Without this, a cold build on workers
left every lightmap to the claim audit as a file no step produced (3,865
in the 12-04 variant staging).
================
*/
export async function claimGeneratedRegion( outputPath, fields ) {
	await claimKeptOutput( outputPath, fields.references ?? [] );
}

/*
================
generateRegion

"built": generate, store, materialize, verify, commit - in that order.
Nothing before the record commit is believed by any later run: the blob
is immutable and unreferenced until a record names it, and the
materialized bundle is checked against the record that is about to
replace it, never the other way round. The blob, the record's digest
and the public file are all the published .json.gz form: one form of
the bundle, stored once.
================
*/
async function generateRegion( sector, region, run ) {
	const { regionId, outputPath, signature, regionShared, inputDigest } = region;
	const { bytes, fields } = await run.generate( sector );
	await copyReferencedTerrainTileImages( fields.tiles );
	const outputSha256 = await storeBundleBlob( run.recordsRoot, bytes );
	// The whole build runs under the publication lock, so
	// materialize, verify, stat and commit cannot interleave with
	// another writer of this bundle.
	await materializeBundle( run.recordsRoot, outputSha256, outputPath );
	if ( sha256Hex( await readFile( outputPath ) ) !== outputSha256 ) {
		const publicPath = outdoorRegionBundlePublicPath( sector.id );
		throw new Error( `outdoor ${regionId}: bundle at ${publicPath} does not verify against its blob` );
	}
	await claimGeneratedRegion( outputPath, fields );
	const info = await stat( outputPath );
	const record = {
		id: regionId,
		builderHash: run.builderHash,
		inputDigest,
		signature,
		sharedDigest: regionShared,
		outputSha256,
		outputSize: info.size,
		outputMtimeMs: info.mtimeMs,
		...fields,
		referenceDigests: await fingerprintRegionReferences(
			fields.references,
			run.outputPublicRoot,
			run.referenceDigestCache
		)
	};
	// Inputs must not have moved during the build: a fresh
	// signature, folded the same way, must reproduce the digest
	// the bundle was built under.
	if (
		outdoorRegionInputDigestFromSignature( await outdoorRegionInputSignature( sector ), regionShared ) !==
			inputDigest
	) {
		throw new Error( `outdoor ${regionId}: input changed during build` );
	}
	await commitRegionRecord( run.recordsRoot, record );
	run.records.set( regionId, record );
	return "built";
}

/*
================
admitRecordedRegion

A sector a partial run did not select counts as current when its
committed record stands under this builder and signature, with its
references and its output.
================
*/
async function admitRecordedRegion( sector, run ) {
	const regionId = String( sector.id );
	if ( run.currentSectors.has( regionId ) ) return;
	const record = run.getRecord( regionId );
	const stands = record && record.builderHash === run.builderHash &&
		(await outdoorRegionInputSignature( sector, run.sharedContext.o2HashById.get( regionId ) )) ===
			record.signature &&
		record.sharedDigest === regionSharedDigest( run.sharedContext, regionId ) &&
		(await regionReferencesStand( record, run.outputPublicRoot, run.referenceDigestCache )) &&
		(await regionOutputStands( record, outdoorRegionBundleFile( sector.id, run.outputPublicRoot ) ));
	if ( stands ) run.currentSectors.add( regionId );
}

/*
================
buildOutdoorWorldRegionResources
================
*/
export async function buildOutdoorWorldRegionResources( options = {} ) {
	// The lock covers the game tree's overlays the build reads: the
	// input generation established from them (sector usage, shared
	// context) is immutable while this action owns it, which is
	// what lets those identities flow to the publication gate.
	return withOutdoorPublicationLock(
		options,
		async () => {
			// The digest cache belongs to the default tree's build state; a
			// custom records root (a test's temp tree) hashes every file.
			if ( options.recordsRoot === undefined ) await openOutdoorFileDigests();
			try {
				return await buildOutdoorWorldRegionResourcesUnlocked( options );
			} finally {
				await saveOutdoorFileDigests();
			}
		}
	);
}

async function buildOutdoorWorldRegionResourcesUnlocked( options ) {
	const jobs = normalizeJobs( options.jobs );
	const sectors = options.sectors ?? (await discoverOutdoorWorldSectors());
	const descriptor = buildOutdoorWorldRegionIndexDescriptor( sectors );
	const selectedSectors = selectRequestedSectors( sectors, options.regionIds );

	if ( options.planOnly ) {
		return {
			planOnly: true,
			sectorCount: sectors.length,
			selectedSectorCount: selectedSectors.length,
			descriptor,
			selectedRegions: selectedSectors.map( ( sector ) => sector.id )
		};
	}

	// The builder hash (what the byte code reaches, outdoorRegionLedger.mjs
	// OUTDOOR_BYTE_CODE, plus the seasonal layer table, whose bytes change
	// the bundles' layer tags without touching any code) keys
	// every region's record in the ledger: a region this hash does not
	// vouch for rebuilds, and no other does. The old single code stamp was
	// deleted here before anything built, so one interrupted run with
	// different code threw away every region's reuse (#4337); the stamp
	// now only vouches for the shared stores, and it is written after a
	// successful build, never deleted before one.
	const builderHash = await outdoorBuilderHash();
	// No builder stamp survives here: the shared stores keep their own
	// transactional records (builder + precise dependency digest +
	// fingerprinted outputs), so an incompatible output replacement
	// cannot hide behind a stamp written for different bytes. force /
	// forceShared still force the stores explicitly.
	const force = Boolean( options.force );
	const forceShared = force || Boolean( options.forceShared );
	const recordsRoot = outdoorRecordsRoot( options.recordsRoot );

	const outputPublicRoot = options.publicRoot ?? publicRoot;
	const tree = buildGameTree();
	// The two catalogues resolve first: a catalogue that does not
	// parse fails before any store build starts.
	const objectInfo = parseJmxMapObjectInfo(
		decodeJmxText( tree.read( OBJECT_INFO_GAME_PATH ) ),
		OBJECT_INFO_GAME_PATH
	);
	const tileCatalog = parseJmxMapTileCatalog(
		decodeJmxText( tree.read( TILE_CATALOG_GAME_PATH ) ),
		TILE_CATALOG_GAME_PATH
	);
	// settleAll, not Promise.all: on failure every started store build
	// drains before the publication lock can be released - no writer
	// continues unguarded after it.
	const phases = phaseClock();
	const [sharedRender, sharedObjects] = await settleAll( [
		buildOutdoorSharedRenderResources( {
			force: forceShared,
			publicRoot: outputPublicRoot,
			recordsRoot: options.recordsRoot,
			builderHash,
			programHash: options.programHash
		} ),
		buildOutdoorSharedObjectResources( {
			sectors,
			jobs,
			recordsRoot: options.recordsRoot,
			builderHash,
			programHash: options.programHash,
			force: forceShared,
			publicRoot: outputPublicRoot
		} )
	] );

	phases.done( "shared stores" );
	// How each selected region was brought current, and how many are done.
	const counts = { built: 0, reused: 0, restored: 0, completed: 0 };
	// Records load by indexed query, one region at a time: a
	// single-region build never reads the whole store.
	const records = new Map();
	const getRecord = ( regionId ) => {
		if ( !records.has( regionId ) ) {
			records.set( regionId, readRegionRecord( recordsRoot, regionId ) );
		}
		return records.get( regionId );
	};
	// No legacy adoption: the single-file ledger (v7/v8) carries no
	// trusted output provenance, so its bundles are never certified
	// under this builder's identity - a region without a committed
	// action record rebuilds (and its outputs then verify against
	// clean reference bytes), however plausible the old bundle looks.
	// After the shared stores above: what each region consumed from
	// them is digested per region (its own placed objects' index rows,
	// and the meshes and materials those rows link to; the render
	// identity and tile catalogue every bundle embeds), so an
	// unrelated sector's placement-count change rebuilds nothing
	// elsewhere. The set record's scope is the same per-region
	// subsets, keyed together - never a whole-file hash of a store.
	// The object store's collector already read every sector's .o2
	// in this same action: its per-sector usage (content hash plus
	// the counts parsed from those bytes) is handed over, so the
	// shared context establishes each region's subset from that one
	// read - and the signature loop below folds the same read's hash
	// in through o2HashById. No .o2 is read twice in one build.
	const sharedContext = await prepareRegionSharedContext(
		recordsRoot,
		outputPublicRoot,
		sectors,
		builderHash,
		sharedObjects.sectorUsage
	);
	phases.done( "shared context" );
	// One reference-hash cache for the whole run: a texture or
	// lightmap shared by many regions is hashed once, not per region.
	const referenceDigestCache = new Map();
	// The warm path is the signature shortcut in the loop: a region
	// whose input files still hash to the recorded signature is not
	// re-digested, and its output is verified by content against its
	// record. There is deliberately no directory-mtime shortcut: a
	// folder's mtime does not move when a file inside it is rewritten
	// in place, and no stat reading vouches for bytes anywhere here.
	// This run's signatures, the whole-set key's input: only sectors
	// discovery found, never records of regions that are gone.
	const runSignatures = new Map();
	const currentSectors = new Set();
	// What every region of this run is generated from besides its own
	// files, and the sectors whose bundles were kept instead of generated.
	const regionContext = {
		objectInfo,
		tileCatalog,
		collisionResources: sharedObjects.collisionResources,
		sky: sharedRender.sky,
		water: sharedRender.water
	};
	const keptSectors = [];
	const run = {
		options,
		recordsRoot,
		builderHash,
		force,
		outputPublicRoot,
		sharedContext,
		regionContext,
		referenceDigestCache,
		records,
		getRecord,
		runSignatures,
		currentSectors,
		keptSectors,
		counts,
		// Why each generated region was not kept: reason -> { reason, count, example }.
		rebuilt: new Map(),
		total: selectedSectors.length
	};
	// Region bundles are JavaScript work: on worker threads, jobs cores
	// generate them (outdoorRegionWorkers.mjs); the default tree only. The
	// pool starts with the first region that generates: a pass that keeps
	// every region starts none, and its memo record stays complete.
	const inProcess = sector => generateInProcess( sector, regionContext );
	const workers = buildGameTreeSwapped() ? null : lazyRegionWorkers( regionContext, jobs, inProcess );
	run.generate = workers?.generate ?? inProcess;
	try {
		await mapWithConcurrency( selectedSectors, jobs, ( sector ) => settleRegion( sector, run ) );
	} finally {
		await workers?.close();
	}
	phases.done( "regions" );

	// Kept bundles are believed on their records' word that this code
	// would generate the same bytes; a sample is held to it before
	// routing may publish, once for each program and kept set.
	const regionsProof = ( proven ) => ({
		recordsRoot,
		kind: REGIONS_PROOF,
		parts: regionProofParts( builderHash, proven, getRecord ),
		programHash: options.programHash
	});
	await holdKeptToItsCode( {
		...regionsProof( keptSectors ),
		regenerate: () =>
			assertKeptRegionsRegenerate( byteCodeSample( keptSectors ), { context: regionContext, getRecord, jobs } )
	} );
	// What this run built is this program's own: with the kept regions
	// held above, every selected region now stands proven, and a run that
	// changes nothing takes the proof.
	await proveMade(
		regionsProof( selectedSectors.filter( ( sector ) => currentSectors.has( String( sector.id ) ) ) )
	);

	phases.done( "kept check" );
	// A partial run (regionIds) proves nothing about the sectors it did
	// not select: routing is published only when every sector of the
	// world is current - selected ones from this run's work, the rest
	// from their committed records under this builder and signature.
	const fullRun = selectedSectors.length === sectors.length;
	if ( !fullRun ) await mapWithConcurrency( sectors, jobs, ( sector ) => admitRecordedRegion( sector, run ) );
	const everySectorCurrent = sectors.every( ( sector ) => currentSectors.has( String( sector.id ) ) );
	if ( fullRun ) {
		// Regions discovery no longer finds keep no record and no set
		// voucher: a removed region must not survive in the records.
		await pruneRegionRecords( recordsRoot, sectors.map( ( sector ) => sector.id ) );
		const sharedScope = outdoorSharedScopeDigest( sharedContext, sectors.map( ( sector ) => sector.id ) );
		if ( !sharedScope ) {
			throw new Error( "outdoor: no shared dependency identity for the set record" );
		}
		await writeOutdoorSetRecord( recordsRoot, {
			builderHash,
			sharedDigest: sharedScope,
			setKey: outdoorInputSetKey( builderHash, sharedScope, runSignatures )
		} );
	}
	let published = false;
	let catalog;
	const missingBundlePaths = everySectorCurrent ?
		[] :
		await findMissingBundlePaths( descriptor.regions, jobs, outputPublicRoot );
	if ( everySectorCurrent ) {
		const routing = await publishOutdoorWorldRegionRouting( {
			sectors,
			descriptor,
			jobs,
			indexPath: options.indexPath,
			publicRoot: outputPublicRoot,
			recordsRoot,
			builderHash,
			updateCatalog: options.updateCatalog,
			verifyRecords: { recordsRoot, builderHash },
			// This action's verified input generation flows to the
			// publication gate: the shared-store check and the stale
			// check consume the usage and context established above
			// (under this same publication lock) instead of reading
			// every sector's .o2 a second and third time.
			preparedSectorUsage: sharedObjects.sectorUsage,
			preparedSharedContext: sharedContext
		} );
		catalog = routing.catalog;
		published = true;
	}

	phases.done( "routing" );
	const rebuiltBecause = [ ...run.rebuilt.values() ].sort( ( left, right ) => right.count - left.count );
	for ( const line of passLines( rebuiltBecause, phases.seconds ) ) sayPass( options, line );
	return {
		planOnly: false,
		rebuiltBecause,
		phaseSeconds: phases.seconds,
		sectorCount: sectors.length,
		selectedSectorCount: selectedSectors.length,
		built: counts.built,
		reused: counts.reused,
		// No legacy adoption: a region without a committed action record
		// rebuilds (above), so none is ever adopted.
		adopted: 0,
		restored: counts.restored,
		jobs,
		published,
		missingBundlePaths,
		descriptor,
		sharedObjectIndex: {
			publicPath: OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH,
			bsrCount: sharedObjects.index.bsrCount,
			materialSetCount: sharedObjects.index.materialSetCount,
			meshCount: sharedObjects.index.meshCount,
			textureCount: sharedObjects.index.textureCount
		},
		sharedRenderPublicPath: OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH,
		catalog
	};
}

/*
================
selectRequestedSectors
================
*/
function selectRequestedSectors( sectors, requestedIds ) {
	if ( !requestedIds || requestedIds.length === 0 ) {
		return sectors;
	}

	const requested = new Set( requestedIds.map( normalizeRegionId ) );
	const selected = sectors.filter( ( sector ) => requested.has( normalizeRegionId( sector.id ) ) );
	const found = new Set( selected.map( ( sector ) => normalizeRegionId( sector.id ) ) );
	const missing = [ ...requested ].filter( ( id ) => !found.has( id ) );
	if ( missing.length > 0 ) {
		throw new Error( `Requested outdoor region(s) are not complete extracted sectors: ${missing.join( ", " )}` );
	}
	return selected;
}

/*
================
findMissingBundlePaths
================
*/
/**
 * @param {any[]} regions
 * @param {number} jobs
 * @param {string} [outputPublicRoot]
 * @param {{ recordsRoot: string, builderHash: string } | null} [verifyRecords]
 */
async function findMissingBundlePaths( regions, jobs, outputPublicRoot = publicRoot, verifyRecords = null ) {
	const missing = [];
	await mapWithConcurrency( regions, jobs, async ( region ) => {
		if ( !(await bundleStands( region, outputPublicRoot, verifyRecords )) ) missing.push( region.bundlePublicPath );
	} );
	return missing.sort();
}

/*
================
bundleStands

Whether a region's bundle is there to publish. Record-verified
publication: a merely existing file is not evidence. The region needs a
committed record under this builder whose materialized output still
stands.
================
*/
async function bundleStands( region, outputPublicRoot, verifyRecords ) {
	const bundlePath = publishedFile( region.bundlePublicPath, outputPublicRoot );
	if ( !verifyRecords ) return exists( bundlePath );
	const record = readRegionRecord( verifyRecords.recordsRoot, String( region.id ) );
	if ( !record || record.builderHash !== verifyRecords.builderHash ) return false;
	return regionOutputStands( record, bundlePath );
}

/*
================
assertExactCoverage

Routing describes exactly the discovered sector set: same header
fields, same regions, same frames. A descriptor that adds, drops or
re-frames a region is not this world's routing, whatever its bundles.
================
*/
function assertExactCoverage( descriptor, sectors ) {
	const expected = buildOutdoorWorldRegionIndexDescriptor( sectors );
	for ( const field of [ "format", "version", "area", "regionSize", "bundleLayout", "seedRegionId" ] ) {
		if ( descriptor[field] !== expected[field] ) {
			throw new Error( `Invalid outdoor routing field ${field}` );
		}
	}
	const actual = descriptor.regions;
	if ( !Array.isArray( actual ) || actual.length !== expected.regions.length ) {
		throw new Error( "Outdoor routing region count mismatch" );
	}
	const entries = new Map( expected.regions.map( ( region ) => [ normalizeRegionId( region.id ), region ] ) );
	for ( const region of actual ) {
		const id = normalizeRegionId( region.id );
		const match = entries.get( id );
		if (
			!match || region.sectorX !== match.sectorX || region.sectorY !== match.sectorY ||
			region.bundlePublicPath !== match.bundlePublicPath ||
			normalizeRegionId( region.seedRegionId ) !== id
		) {
			throw new Error( `Invalid or duplicate outdoor routing entry ${id}` );
		}
		entries.delete( id );
	}
	if ( entries.size ) {
		throw new Error( "Outdoor routing is missing regions" );
	}
}

/*
================
assertIndependentOutdoorBundle
================
*/
function assertIndependentOutdoorBundle( bundle, sector ) {
	const expectedId = normalizeRegionId( sector.id );
	if ( normalizeRegionId( bundle.source.sectorId ) !== expectedId ) {
		throw new Error(
			`Outdoor ${expectedId} emitted source frame ${bundle.source.sectorId}; every split bundle must own its region frame`
		);
	}
	if ( bundle.terrain.sectorCount !== 1 || bundle.terrainTextures.sectorCount !== 1 ) {
		throw new Error(
			`Outdoor ${expectedId} emitted ${bundle.terrain.sectorCount} terrain sectors; expected one`
		);
	}
	// One sector travels once, in the top-level blocks (sectorList in
	// buildMapLoaderRegionBundle.mjs).
	if ( bundle.terrain.sectors || bundle.terrainTextures.sectors ) {
		throw new Error( `Outdoor ${expectedId} repeats its terrain in a sector list` );
	}
	if (
		bundle.sharedRenderResourcesPublicPath !== OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH ||
		bundle.objects.resourceIndexPublicPath !== OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH ||
		bundle.objects.resources
	) {
		throw new Error( `Outdoor ${expectedId} did not emit the split shared-resource contract` );
	}
}

/*
================
validateOutdoorIndex
================
*/
function validateOutdoorIndex( descriptor ) {
	if (
		descriptor?.format !== "sro-world-region-index" ||
		descriptor.version !== 2 ||
		descriptor.area !== OUTDOOR_WORLD_AREA ||
		descriptor.bundleLayout !== "one-region-per-bundle" ||
		![ "prebuilt", "dev-on-demand" ].includes( descriptor.deliveryMode ) ||
		!Array.isArray( descriptor.regions )
	) {
		throw new Error( `${OUTDOOR_WORLD_INDEX_PUBLIC_PATH} is not a split outdoor region index` );
	}
	for ( const region of descriptor.regions ) {
		if (
			normalizeRegionId( region.seedRegionId ) !== normalizeRegionId( region.id ) ||
			region.bundlePublicPath !== outdoorRegionBundlePublicPath( region.id )
		) {
			throw new Error( `Outdoor index entry ${region.id} does not own an independent bundle/source frame` );
		}
	}
}

/*
================
outdoorRegionBundlePublicPath
================
*/
export function outdoorRegionBundlePublicPath( id ) {
	const hex = normalizeRegionId( id ).slice( 2 );
	return OUTDOOR_WORLD_BUNDLE_PATH_TEMPLATE.replace( "{id}", hex );
}

/*
================
outdoorRegionBundleFile

The file a region's bundle is published as: its public .json name plus
.gz. The raw form is never written (#5038); the client and the packs
resolve the .json name to this member.
================
*/
export function outdoorRegionBundleFile( id, root = publicRoot ) {
	return publishedFile( outdoorRegionBundlePublicPath( id ), root );
}

/*
================
phaseClock

Times the pass's phases: done( name ) closes the phase that ran since
the last one. seconds is name -> seconds, in the order the phases ran.
================
*/
function phaseClock() {
	const clock = { seconds: {}, startedAt: performance.now() };
	clock.done = ( name ) => {
		const now = performance.now();
		clock.seconds[name] = (now - clock.startedAt) / MS_PER_SECOND;
		clock.startedAt = now;
	};
	return clock;
}

/*
================
passLines

What the pass says of itself when it ends: why regions were generated,
most frequent reason first, and what each phase cost.
================
*/
export function passLines( rebuiltBecause, phaseSeconds ) {
	const reasons = rebuiltBecause.map( ( row ) => `${row.reason} (${row.count}, first ${row.example})` );
	const phases = Object.entries( phaseSeconds ).map( ( [name, seconds] ) => `${name} ${seconds.toFixed( 1 )} s` );
	return [
		...(reasons.length > 0 ? [ `generated because: ${reasons.join( "; " )}` ] : []),
		`phases: ${phases.join( ", " )}`
	];
}

/*
================
sayPass

A line of the pass's own, to the console unless the caller takes
progress itself (a test, which reads the result's fields instead).
================
*/
function sayPass( options, line ) {
	if ( typeof options.onProgress !== "function" ) console.log( `[world:outdoor] ${line}` );
}

/*
================
reportProgress
================
*/
function reportProgress( options, progress ) {
	if ( typeof options.onProgress === "function" ) {
		options.onProgress( progress );
		return;
	}
	if (
		progress.completed === progress.total ||
		progress.completed === 1 ||
		progress.completed % 25 === 0
	) {
		console.log(
			`[world:outdoor] ${progress.completed}/${progress.total} ${progress.status} ${progress.regionId}`
		);
	}
}

/*
================
normalizeJobs
================
*/
function normalizeJobs( value ) {
	if ( value === undefined ) return buildJobs();
	const parsed = Number( value );
	if ( !Number.isInteger( parsed ) || parsed < 1 ) {
		throw new Error( `Outdoor region build jobs must be a positive integer; got ${value}` );
	}
	return parsed;
}

/*
================
compareSectors
================
*/
function compareSectors( left, right ) {
	return left.sectorY - right.sectorY || left.sectorX - right.sectorX;
}

/*
================
assertUniqueSectors
================
*/
function assertUniqueSectors( sectors ) {
	const ids = new Set();
	for ( const sector of sectors ) {
		const id = normalizeRegionId( sector.id ?? sector.regionId );
		if ( !isSectorByte( sector.sectorX ) || !isSectorByte( sector.sectorY ) ) {
			throw new Error( `Outdoor ${id} has out-of-range sector coordinates` );
		}
		if ( ids.has( id ) ) {
			throw new Error( `Outdoor discovery repeated ${id}` );
		}
		ids.add( id );
	}
}

/*
================
isSectorByte
================
*/
function isSectorByte( value ) {
	return Number.isInteger( value ) && value >= 0 && value <= 0xff;
}
