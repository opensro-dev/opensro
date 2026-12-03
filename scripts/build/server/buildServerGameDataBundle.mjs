/*
===========================================================================

buildServerGameDataBundle.mjs - the verified server game-data projection

Builds the immutable projection GameWorld reads: the retail textdata, the
character authority, authored areas and movement authority, with a manifest
that pins every file's size and digest, plus its lossless release archive.
It is written inside the Go module (paths.mjs serverGameDataRoot), where the
server's tests and Go's test cache see it. The archive is the release's form
of the projection (the variant tooling reads it as a fingerprint); a local
build passes --archive off, because the local server and its tests read the
directory itself (gamedata/resolve.go prefers it), and re-zipping 80 MB on
every local rebuild bought nothing (#5029).

The projected tree is kept when nothing it read changed (projectionMemo.mjs):
a build then rewrites only the manifest, which names the data version and
the source revision, and the archive. Every phase says what it cost.

===========================================================================
*/
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { withGeneratedAssetsLock } from "../../lib/rebuildLock.mjs";
import { loadCharacterDataRows } from "../char/resolveCharRoster.mjs";
import { VARIANT_MANIFEST, contentImportsIn } from "../../lib/expandedBuild.mjs";
import {
	dataExtractedRoot,
	extractedRoot,
	gameRoot,
	normalizeRegionId,
	publicRoot,
	rebuildRoot,
	retailTextdataRoot,
	serverGameDataRoot
} from "../world/paths.mjs";
import { buildStructureZoneProjection, portOnlyObjectStringFiles } from "./structureZones.mjs";
import { buildAINavProjection } from "./aiNavProjection.mjs";
import { buildServerGameDataArchive } from "./serverGameDataArchive.mjs";
import { completeItemTextProjection, completeItemReferenceProjection } from "../shared/itemTextCompletions.mjs";
import { completeEnglishTextProjection, ENGLISH_COMPLETION_FILES } from "../shared/englishCompletions.mjs";
import { assertItemNameCoverage, folderItemDataRows } from "../shared/itemNameCoverage.mjs";
import { readLocalizedTextDataRowsSync } from "../shared/textDataIo.mjs";
import { compareText } from "../shared/textOrder.mjs";
import { buildObjectNavProjection, hasObjectNavPayload } from "./objectNavProjection.mjs";
import { readJson, worldAuthorityPath, writeJson } from "./projectionFiles.mjs";
import { sha256Hex } from "../shared/hash.mjs";
import { timedStep } from "../shared/timedStep.mjs";
import { trackReads } from "../graph/reads.mjs";
import {
	keptProjection,
	projectionKey,
	recordProjection,
	sweepProjectionRecords,
	treeReads
} from "./projectionMemo.mjs";

const MANIFEST_FORMAT = "sro-game-data-bundle";
const SCHEMA_VERSION = 1;
const GAME_VERSION = "1.150";
const PROJECTION = "server";
const PROTOCOL_VERSION = 2;
const WORLD_PUBLIC_ROOT = path.join( publicRoot, "assets", "world" );
// CObjectStringIfo_Load (98C7F0) reads this Data.pk2 file.
const OBJECT_STRING_FILE = path.join( dataExtractedRoot, "navmesh", "objectstring.ifo" );
// Port-only, not native: the later fortresses' placements
// (structureZones.portOnlyObjectStringFiles), merged when they exist.
const OBJECT_STRING_ROOT = path.join( dataExtractedRoot, "navmesh" );
// The dungeon route tables (aiNavProjection.mjs) sit beside objectstring.ifo.
const AINAV_SOURCE_ROOT = path.join( dataExtractedRoot, "navmesh" );
// Read by apps/server/internal/game/world/alexandria (OverlayFile).
const ALEXANDRIA_OVERLAY_FILE = path.join( "textdata", "alexandria-overlay.json" );
// Written by scripts/vsro/import_vsro_optional_teleport.py; read by
// apps/server/internal/game/world/optionalteleport (File).
const OPTIONAL_TELEPORT_NAME = "vsro-optional-teleport.json";
const OPTIONAL_TELEPORT_SOURCE = path.join( extractedRoot, "VsroOptionalTeleport_extracted", OPTIONAL_TELEPORT_NAME );
const OPTIONAL_TELEPORT_FORMAT = "opensro-vsro-optional-teleport-v1";
// Written by scripts/content/temple_trigger_import.py under SRO_FORGOTTEN_WORLD_ENTRY;
// read by apps/server/internal/game/world/monster (temple.go) and
// internal/game/world/simulation (temple_attendants.go).
const TEMPLE_STAGED_FILES = [ "temple-triggers.json", "temple-attendants.json" ];

// The phase logger's label: every phase says what it cost (#5204 item 10:
// run 9 logged 56 s for the projection and nothing else).
const STEP_LABEL = "server-projection";
const MANIFEST_NAME = "manifest.json";

export const defaultServerGameDataRoot = serverGameDataRoot;

/*
================
buildServerGameDataBundle
================
*/
export async function buildServerGameDataBundle( options ) {
	const outputRoot = path.resolve( options.output ?? defaultServerGameDataRoot );
	assertSafeOutputRoot( outputRoot );
	const timed = timedStep( STEP_LABEL );
	const key = await projectionKey();
	const kept = await timed(
		"keep",
		async () => keptProjection( outputRoot, key, await publishedFiles( outputRoot ) )
	);
	console.log( `[${STEP_LABEL}] tree: ${kept.files ? "kept, nothing it read changed" : "runs (" + kept.why + ")"}` );
	const files = kept.files ?? await projectAndPublish( outputRoot, key, options, timed );
	if ( kept.files ) await replaceManifest( outputRoot, await projectionManifest( files, options ) );
	const archive = await timed( "archive", () => publishBundleArchive( outputRoot, options.archive !== false ) );
	await sweepProjectionRecords( outputRoot );
	const manifestBytes = await readFile( path.join( outputRoot, MANIFEST_NAME ) );
	console.log( `Built ${PROJECTION} game-data ${options.dataVersion ?? "dev"}` );
	console.log( `  root: ${outputRoot}` );
	console.log( `  files: ${files.length}` );
	console.log( `  bytes: ${files.reduce( ( sum, file ) => sum + file.size, 0 )}` );
	console.log( `  manifest: ${digestBytes( manifestBytes )}` );
	console.log(
		archive ?
			`  archive: ${archive.bytes} bytes (${archive.fileCount} files)` :
			"  archive: skipped (local build reads the directory)"
	);
}

/*
================
publishBundleArchive

The projection's archive form beside its directory, or nothing when the
build is local (options.archive false, the --archive off of the CLI): the
local server and its tests read the directory (gamedata/resolve.go
prefers it), so the 80 MB re-zip bought a local build nothing. Skipping
also removes an archive an earlier build left: resolve.go falls back to
it the day the directory disappears, and booting week-old data silently
is worse than failing to find any (#5029).
================
*/
export async function publishBundleArchive( outputRoot, archive ) {
	if ( !archive ) {
		await rm( `${outputRoot}.srogz`, { force: true } );
		return null;
	}
	return buildServerGameDataArchive( outputRoot );
}

/*
================
projectAndPublish

Builds the tree in a temporary folder inside a complete read scope,
publishes it with its manifest, and records what it read
(projectionMemo.mjs). A scope that started a child process is opaque and
leaves no record. Returns the manifest's file list.
================
*/
async function projectAndPublish( outputRoot, key, options, timed ) {
	const temporaryRoot = `${outputRoot}.tmp-${process.pid}`;
	await rm( temporaryRoot, { recursive: true, force: true } );
	await mkdir( temporaryRoot, { recursive: true } );
	try {
		const { reads, opaque } = await trackReads( () => projectServerTree( temporaryRoot, options, timed ), {
			complete: true
		} );
		const files = await timed( "describe", () => describeProjectionFiles( temporaryRoot ) );
		await writeFile( path.join( temporaryRoot, MANIFEST_NAME ), await projectionManifest( files, options ) );
		await timed( "publish", () => publishDirectory( temporaryRoot, outputRoot ) );
		if ( opaque ) console.log( `[${STEP_LABEL}] not recorded: ${opaque}` );
		else {await timed( "record", () =>
				recordProjection( outputRoot, key, { reads: treeReads( reads, temporaryRoot ), files } ) );}
		return files;
	} catch ( error ) {
		await rm( temporaryRoot, { recursive: true, force: true } );
		throw error;
	}
}

/*
================
projectServerTree

Every projected file, written under bundleRoot: the textdata, the
overlays, the character and area authority, the movement authority, the
AI navigation and the structure zones. What it reaches is the memo's code
key (projectionMemo.mjs), so it reads nothing but its inputs.
================
*/
export async function projectServerTree( bundleRoot, options, timed ) {
	const textdataRoot = path.resolve( options.textdataRoot ?? retailTextdataRoot );
	const worldPublicRoot = path.resolve( options.worldPublicRoot ?? WORLD_PUBLIC_ROOT );
	await timed( "textdata", () => copyTextdataProjection( bundleRoot, textdataRoot ) );
	await timed( "overlays", () => buildOverlayProjections( bundleRoot, textdataRoot, options ) );
	await timed( "characterAuthority", () => buildCharacterAuthorityProjection( bundleRoot, textdataRoot ) );
	await timed( "areas", () => buildAreaProjection( bundleRoot, worldPublicRoot ) );
	const regionsById = await timed( "movement", () => buildMovementProjection( bundleRoot, worldPublicRoot ) );
	await timed( "populationCoherence", () => assertPopulationMovementCoherence( bundleRoot, regionsById ) );
	const aiNavRoot = options.aiNavSourceRoot ?? AINAV_SOURCE_ROOT;
	await timed( "aiNav", () => buildAINavProjection( bundleRoot, aiNavRoot ) );
	const portOnly = options.objectStringPortOnlyFiles ?? await portOnlyObjectStringFiles( OBJECT_STRING_ROOT );
	await timed(
		"structureZones",
		() => buildStructureZoneProjection( bundleRoot, options.objectStringFile ?? OBJECT_STRING_FILE, portOnly )
	);
}

/*
================
projectionManifest

The manifest's bytes: the file list with the run's data version, source
revision and content imports.
================
*/
async function projectionManifest( files, options ) {
	const manifest = {
		format: MANIFEST_FORMAT,
		schemaVersion: SCHEMA_VERSION,
		gameVersion: GAME_VERSION,
		dataVersion: options.dataVersion ?? "dev",
		sourceRevision: options.sourceRevision ?? "workspace",
		imports: await appliedContentImports( options.extractedRoot ?? extractedRoot ),
		projection: PROJECTION,
		protocolVersion: PROTOCOL_VERSION,
		contentDigest: contentDigest( files ),
		files
	};
	return Buffer.from( `${JSON.stringify( manifest, null, 2 )}\n` );
}

/*
================
replaceManifest

A kept tree's new manifest, swapped in by rename so a reader never sees a
partial one.
================
*/
async function replaceManifest( outputRoot, bytes ) {
	const target = path.join( outputRoot, MANIFEST_NAME );
	const temporary = `${target}.tmp-${process.pid}`;
	await writeFile( temporary, bytes );
	await rename( temporary, target );
}

/*
================
publishedFiles

The published tree's relative paths, the manifest excluded; empty when
there is none.
================
*/
async function publishedFiles( outputRoot ) {
	if ( !(await directoryExists( outputRoot )) ) return [];
	const names = [];
	await walkFiles( outputRoot, async absolutePath => {
		names.push( path.relative( outputRoot, absolutePath ).replaceAll( "\\", "/" ) );
	} );
	return names.filter( name => name !== MANIFEST_NAME );
}

/*
================
buildOverlayProjections

The port-only files beside the textdata: Alexandria's overlay, the vSRO
optional teleports and the Forgotten World's triggers. Each adds nothing
on a native game root.
================
*/
async function buildOverlayProjections( bundleRoot, textdataRoot, options ) {
	await buildAlexandriaOverlayProjection(
		bundleRoot,
		options.variantManifest ?? path.join( gameRoot, VARIANT_MANIFEST )
	);
	await buildOptionalTeleportProjection( bundleRoot, options.optionalTeleportSource ?? OPTIONAL_TELEPORT_SOURCE );
	await buildTempleProjection( bundleRoot, textdataRoot );
}

/*
================
buildCharacterAuthorityProjection

Build the server's semantic playable-character identity catalogue directly
from the retail RefObjChar table. This is intentionally not copied from the
browser roster: GLB paths, dress meshes, and weapon meshes are client-owned
presentation, while refObjId/codename identity is shared game authority.
================
*/
export async function buildCharacterAuthorityProjection( bundleRoot, textdataRoot ) {
	const rows = loadCharacterDataRows( textdataRoot, {
		codenamePattern: /^CHAR_(?:CH|EU)_(?:MAN|WOMAN)_/
	} );
	const models = [];
	const seenRefObjIds = new Map();
	for ( const [codename, columns] of rows ) {
		if ( columns[0] !== "1" ) continue;
		const refObjId = Number( columns[1] );
		const charBit = Number( columns[8] );
		const tid1 = Number( columns[9] );
		const tid2 = Number( columns[10] );
		const tid3 = Number( columns[11] );
		const tidWord = ((charBit !== 0 ? 0x0002 : 0) |
			((tid1 & 7) << 2) |
			((tid2 & 3) << 5) |
			((tid3 & 15) << 7)) >>> 0;
		if ( !Number.isSafeInteger( refObjId ) || refObjId <= 0 || tidWord !== 0x0026 ) continue;
		const previous = seenRefObjIds.get( refObjId );
		if ( previous ) {
			throw new Error( `Duplicate playable-character refObjId ${refObjId}: ${previous} and ${codename}` );
		}
		const bodyRadius = Number( columns[50] );
		if ( !Number.isFinite( bodyRadius ) || bodyRadius <= 0 ) {
			throw new Error( `Playable-character ${codename} has invalid RefObjChar BCRadius ${columns[50]}` );
		}
		// RefObjChar columns 87/88: the displacement flags SkillCombat_AllowsDisplacementOutcome
		// (58E520, bit 0 knockdown) and 58FF7A (bit 1 knockback) read, and the knockdown recovery.
		const knockdown = Number( columns[87] ), koRecoverMs = Number( columns[88] );
		if ( !Number.isInteger( knockdown ) || knockdown < 0 || knockdown > 0xffffffff ) {
			throw new Error( `Playable-character ${codename} has invalid RefObjChar knockdown ${columns[87]}` );
		}
		if ( !Number.isInteger( koRecoverMs ) || koRecoverMs < 0 || koRecoverMs > 0xffffffff ) {
			throw new Error( `Playable-character ${codename} has invalid RefObjChar KORecover ${columns[88]}` );
		}
		seenRefObjIds.set( refObjId, codename );
		models.push( { codename, refObjId, bodyRadius, knockdown, koRecoverMs } );
	}
	models.sort( ( left, right ) => left.refObjId - right.refObjId || compareText( left.codename, right.codename ) );
	if ( models.length < 4 ) {
		throw new Error( `Playable-character authority catalogue is incomplete (${models.length} rows)` );
	}
	await writeJson(
		path.join( bundleRoot, "character-authority", "catalog.json" ),
		{ format: "sro-server-character-authority", version: 3, models }
	);
}

/*
================
copyTextdataProjection
================
*/
async function copyTextdataProjection( bundleRoot, sourceRoot ) {
	const entries = await readdir( sourceRoot, { withFileTypes: true } );
	const sourceFiles = entries
		.filter( ( entry ) => entry.isFile() && entry.name.toLowerCase().endsWith( ".txt" ) )
		.sort( ( left, right ) => compareText( left.name, right.name ) );
	if ( sourceFiles.length === 0 ) {
		throw new Error( `No textdata files found under ${sourceRoot}` );
	}
	const targetRoot = path.join( bundleRoot, "textdata" );
	await mkdir( targetRoot, { recursive: true } );
	for ( const entry of sourceFiles ) {
		const source = path.join( sourceRoot, entry.name ), target = path.join( targetRoot, entry.name.toLowerCase() );
		const name = entry.name.toLowerCase();
		if ( ENGLISH_COMPLETION_FILES.includes( name ) ) {
			// Same English policy as the client catalogs: item names first, then the
			// authored completions for every other untranslated row.
			const bytes = await readFile( source );
			await writeFile(
				target,
				completeEnglishTextProjection(
					name,
					name === "textdataname.txt" ? completeItemTextProjection( bytes ) : bytes
				)
			);
		} else if ( /^itemdata.*\.txt$/i.test( entry.name ) ) {
			await writeFile( target, completeItemReferenceProjection( await readFile( source ) ) );
		} else {
			await copyFile( source, target );
		}
	}
	assertItemNameCoverage(
		folderItemDataRows( targetRoot ),
		Object.fromEntries(
			readLocalizedTextDataRowsSync( path.join( targetRoot, "textdataname.txt" ) ).map(
				row => [ row[1], row[8] ]
			)
		)
	);
}

/*
================
buildAlexandriaOverlayProjection

Port-only, not native. A game root made by build_alexandria_variant.py adds
Alexandria's regions, gates and NPC placements to the textdata; the server
shows them only while SRO_ALEXANDRIA is on. This projects what it must hide
otherwise: the added regions, teleport codes and gate building codenames. A
native game root has no variant manifest and the projection gains no file,
so its manifest stays byte-identical.
================
*/
export async function buildAlexandriaOverlayProjection( bundleRoot, variantManifestPath ) {
	if ( !(await isRegularFile( variantManifestPath )) ) {
		return;
	}
	const variant = await readJson( variantManifestPath );
	if ( variant.format !== "opensro-alexandria-variant-v1" ) {
		throw new Error( `Unsupported Alexandria variant manifest ${variant.format}` );
	}
	const regions = (variant.regions ?? []).map( ( { sectorX, sectorY } ) => (sectorY << 8) | sectorX );
	const teleports = variant.gates?.gates ?? [];
	const buildings = variant.gates?.buildingCodes;
	if ( regions.length === 0 || teleports.length === 0 || !Array.isArray( buildings ) ) {
		throw new Error( `Alexandria variant manifest ${variantManifestPath} lacks regions, gates or buildingCodes` );
	}
	await writeJson( path.join( bundleRoot, ALEXANDRIA_OVERLAY_FILE ), {
		format: "sro-server-alexandria-overlay",
		version: 1,
		regions: [ ...new Set( regions ) ].sort( ( left, right ) => left - right ),
		teleports: [ ...teleports ].sort(),
		buildings: [ ...buildings ].sort()
	} );
}

/*
================
appliedContentImports

The content imports the extraction holds, as the manifest's "imports": an
importer (scripts/*_import.py and its kin) writes .opensro-<name>.json into
extracted/ while its SRO_* switch is on and reaps it when off, so the markers
name exactly what the tree carries. The one marker rule lives with the
client's tree test (scripts/lib/expandedBuild.mjs, #5000); the preparation
record shares the prefix but is not an import. Sorted, so the manifest is
stable; empty for a native tree. The Go data tests read it
(clientdata.RequireNativeGameData).
================
*/
export async function appliedContentImports( root ) {
	return contentImportsIn( root );
}

/*
================
buildTempleProjection

The Forgotten World's trigger import stages its triggers and attendant
placements as JSON beside the textdata, which the .txt copy skips; the
server refuses to boot the entry switch without them. They join the
textdata byte for byte. The import writes both or neither, so one alone is
a broken build and is refused. A game root without the import gains no
file, so its manifest stays byte-identical.
================
*/
export async function buildTempleProjection( bundleRoot, textdataRoot ) {
	const present = [];
	for ( const name of TEMPLE_STAGED_FILES ) {
		if ( await isRegularFile( path.join( textdataRoot, name ) ) ) {
			present.push( name );
		}
	}
	if ( present.length === 0 ) {
		return;
	}
	if ( present.length !== TEMPLE_STAGED_FILES.length ) {
		throw new Error(
			`Forgotten World textdata under ${textdataRoot} has ${present.join( ", " )} but not ` +
				TEMPLE_STAGED_FILES.filter( ( name ) => !present.includes( name ) ).join( ", " )
		);
	}
	const targetRoot = path.join( bundleRoot, "textdata" );
	await mkdir( targetRoot, { recursive: true } );
	for ( const name of TEMPLE_STAGED_FILES ) {
		await copyFile( path.join( textdataRoot, name ), path.join( targetRoot, name ) );
	}
}

/*
================
buildOptionalTeleportProjection

Port-only, not native. The later client's reverse return map table, when
the operator imported it (import_vsro_optional_teleport.py), joins the
textdata unchanged; the server serves it only while SRO_REVERSE_RETURN_MAP
is on. A game root without the import gains no file, so its manifest stays
byte-identical.
================
*/
export async function buildOptionalTeleportProjection( bundleRoot, sourcePath ) {
	if ( !(await isRegularFile( sourcePath )) ) {
		return;
	}
	const bytes = await readFile( sourcePath );
	const document = JSON.parse( bytes.toString( "utf8" ) );
	if (
		document.format !== OPTIONAL_TELEPORT_FORMAT || !Array.isArray( document.rows ) || document.rows.length === 0
	) {
		throw new Error( `Unsupported optional-teleport import ${sourcePath} (${document.format})` );
	}
	const targetRoot = path.join( bundleRoot, "textdata" );
	await mkdir( targetRoot, { recursive: true } );
	await writeFile( path.join( targetRoot, OPTIONAL_TELEPORT_NAME ), bytes );
}

/*
================
buildAreaProjection
================
*/
async function buildAreaProjection( bundleRoot, worldRoot ) {
	const source = await readJson( path.join( worldRoot, "authored-areas.json" ) );
	if ( source.format !== "sro-authored-world-area-catalog" || source.version !== 1 ) {
		throw new Error( `Unsupported authored-area source ${source.format} v${source.version}` );
	}
	const areas = [ ...(source.areas ?? []) ]
		.map( ( { slug, regionId, access, entry, population } ) => ({
			slug,
			regionId,
			access,
			entry,
			population: population ?? []
		}) )
		.sort( ( left, right ) => compareText( left.slug, right.slug ) );
	await writeJson(
		path.join( bundleRoot, "world-authority", "areas", "catalog.json" ),
		{ format: "sro-server-world-area-catalog", version: 1, areas }
	);
}

/*
================
buildMovementProjection
================
*/
async function buildMovementProjection( bundleRoot, worldRoot ) {
	const sourceCatalog = await readJson( path.join( worldRoot, "world-region-catalog.json" ) );
	if ( sourceCatalog.format !== "sro-world-region-catalog" || sourceCatalog.version !== 1 ) {
		throw new Error( `Unsupported world-region source ${sourceCatalog.format} v${sourceCatalog.version}` );
	}

	const authorityRoot = path.join( bundleRoot, "world-authority", "movement" );
	const indexPaths = new Set();
	const bundlePaths = new Set();
	const referencedObjectNav = new Map();
	const regionsById = {};
	for ( const regionId of Object.keys( sourceCatalog.regionsById ?? {} ).sort() ) {
		regionsById[regionId] = [ ...sourceCatalog.regionsById[regionId] ]
			.map( ( entry ) => {
				const worldRegionsPath = worldAuthorityPath( entry.worldRegionsPublicPath );
				const bundlePath = worldAuthorityPath( entry.bundlePublicPath );
				indexPaths.add( worldRegionsPath );
				bundlePaths.add( bundlePath );
				return {
					id: entry.id,
					area: entry.area,
					seedRegionId: entry.seedRegionId,
					seedSector: entry.seedSector,
					sectorX: entry.sectorX,
					sectorY: entry.sectorY,
					worldRegionsPath,
					bundlePath,
					source: entry.source
				};
			} )
			.sort( compareCatalogEntries );
	}

	for ( const relativePath of [ ...indexPaths ].sort() ) {
		const source = await readJson( path.join( worldRoot, relativePath ) );
		const projected = {
			format: "sro-server-world-region-index",
			version: 1,
			regionSize: source.regionSize,
			seedRegionId: source.seedRegionId,
			regions: [ ...(source.regions ?? []) ]
				.map( ( entry ) => ({
					id: entry.id,
					bundlePath: worldAuthorityPath( entry.bundlePublicPath )
				}) )
				.sort( ( left, right ) => compareText( left.id, right.id ) )
		};
		for ( const entry of projected.regions ) {
			bundlePaths.add( entry.bundlePath );
		}
		await writeJson( path.join( authorityRoot, relativePath ), projected );
	}

	for ( const relativePath of [ ...bundlePaths ].sort() ) {
		const source = await readJson( path.join( worldRoot, relativePath ) );
		const objectProjection = await buildObjectNavProjection(
			authorityRoot,
			relativePath,
			source,
			worldRoot,
			referencedObjectNav
		);
		await writeJson( path.join( authorityRoot, relativePath ), projectRegionBundle( source, objectProjection ) );
	}

	const dungeonSource = path.join( worldRoot, "dungeon", "dungeon-resources.json" );
	if ( await isRegularFile( dungeonSource ) ) {
		await writeJson(
			path.join( authorityRoot, "dungeon", "dungeon-resources.json" ),
			projectDungeonResources( await readJson( dungeonSource ) )
		);
	}

	await writeJson( path.join( authorityRoot, "catalog.json" ), {
		format: "sro-server-movement-catalog",
		version: 1,
		regionsById
	} );
	return regionsById;
}

/*
================
assertPopulationMovementCoherence

The textdata and the movement authority reach this builder through
independent roots (textdataRoot, worldPublicRoot), so a bundle can carry the
Alexandria population (cap110-monsters.txt) over a native-only region
catalog. Every such nest then loads and is admitted, but its spawn region
never resolves a surface: the server retries the spawn forever, silently,
and the areas stand empty (#3683). Refuse the bundle instead and name the
regions the movement authority lacks; a bundle without the population file
is the plain native build and is left alone.
================
*/
export async function assertPopulationMovementCoherence( bundleRoot, regionsById ) {
	const populationPath = path.join( bundleRoot, "textdata", "cap110-monsters.txt" );
	if ( !(await isRegularFile( populationPath )) ) {
		return;
	}
	const population = JSON.parse( await readFile( populationPath, "utf8" ) );
	const missing = new Set();
	for ( const row of population.Rows ?? [] ) {
		// The catalog's own key form (0x + four hex digits); RegionID is a
		// decimal number, so it is read as one before normalizing.
		const regionKey = normalizeRegionId( Number( row.RegionID ) );
		if ( !regionsById || !(regionKey in regionsById) ) {
			missing.add( regionKey );
		}
	}
	if ( missing.size > 0 ) {
		const named = [ ...missing ].sort();
		throw new Error(
			`cap110-monsters.txt names ${missing.size} region(s) the movement authority does not cover ` +
				`(${named.slice( 0, 8 ).join( ", " )}${named.length > 8 ? ", ..." : ""}): ` +
				"the population and the region catalog came from different builds; " +
				"rebuild the client assets and the bundle against the same game root."
		);
	}
}

/*
================
projectRegionBundle
================
*/
function projectRegionBundle( source, resourceIndexPath ) {
	const projectBlock = ( block ) => ({
		blockX: block.blockX,
		blockZ: block.blockZ,
		...(block.water ? { water: block.water } : {})
	});
	const terrain = {
		sectors: (source.terrain?.sectors ?? []).map( ( sector ) => ({
			sectorX: sector.sectorX,
			sectorY: sector.sectorY,
			blocks: (sector.blocks ?? []).map( projectBlock )
		}) ),
		blocks: (source.terrain?.blocks ?? []).map( projectBlock )
	};
	const navmesh = {
		regionSize: source.navmesh?.regionSize,
		tileSize: source.navmesh?.tileSize,
		tilesPerAxis: source.navmesh?.tilesPerAxis,
		heightMapAxisVertices: source.navmesh?.heightMapAxisVertices,
		regions: (source.navmesh?.regions ?? []).map( ( region ) => ({
			dx: region.dx,
			dz: region.dz,
			heightMap: region.heightMap,
			planeType: region.planeType,
			planeHeight: region.planeHeight,
			blockedTiles: region.blockedTiles,
			tileCellIds: region.tileCellIds,
			cells: region.cells ?? { count: 0 },
			objects: region.objects ?? []
		}) )
	};
	return {
		format: "sro-server-movement-region",
		version: 1,
		source: {
			sectorId: source.source?.sectorId,
			sectorX: source.source?.sectorX,
			sectorY: source.source?.sectorY
		},
		terrain,
		navmesh,
		objects: resourceIndexPath ? { resourceIndexPath } : {}
	};
}

/*
================
projectDungeonResources
================
*/
function projectDungeonResources( source ) {
	return {
		format: "sro-server-dungeon-authority",
		version: 1,
		entries: (source.entries ?? []).map( ( { sectorId, normalizedName } ) => ({ sectorId, normalizedName }) ),
		resources: (source.resources ?? []).map( ( { normalizedName, byteLength, rawBase64 } ) => ({
			normalizedName,
			byteLength,
			rawBase64
		}) ),
		navResources: {
			bsr: (source.navResources?.bsr ?? []).map( ( row ) => ({
				sourcePath: row.sourcePath,
				renderMeshSection: { paths: row.renderMeshSection?.paths ?? [] },
				meshPaths: row.meshPaths ?? []
			}) ),
			meshes: (source.navResources?.meshes ?? [])
				.filter( hasObjectNavPayload )
				.map( ( mesh ) => ({
					sourcePath: mesh.sourcePath,
					byteLength: mesh.byteLength,
					headerOffsets: mesh.headerOffsets,
					nativePayloads: mesh.nativePayloads
				}) )
		}
	};
}

/*
================
describeProjectionFiles
================
*/
export async function describeProjectionFiles( root ) {
	const files = [];
	await walkFiles( root, async ( absolutePath ) => {
		const relativePath = path.relative( root, absolutePath ).replaceAll( "\\", "/" );
		const bytes = await readFile( absolutePath );
		files.push( {
			path: relativePath,
			mediaType: relativePath.endsWith( ".json" ) ? "application/json" : "text/plain; charset=utf-8",
			size: bytes.length,
			digest: digestBytes( bytes )
		} );
	} );
	files.sort( ( left, right ) => compareUtf8Bytes( left.path, right.path ) );
	return files;
}

/*
================
compareUtf8Bytes
================
*/
function compareUtf8Bytes( left, right ) {
	return Buffer.compare( Buffer.from( left, "utf8" ), Buffer.from( right, "utf8" ) );
}

/*
================
walkFiles
================
*/
async function walkFiles( root, visit ) {
	const entries = await readdir( root, { withFileTypes: true } );
	entries.sort( ( left, right ) => compareText( left.name, right.name ) );
	for ( const entry of entries ) {
		const absolutePath = path.join( root, entry.name );
		if ( entry.isSymbolicLink() ) {
			throw new Error( `Projection contains a symlink: ${absolutePath}` );
		}
		if ( entry.isDirectory() ) {
			await walkFiles( absolutePath, visit );
		} else if ( entry.isFile() ) {
			await visit( absolutePath );
		} else {
			throw new Error( `Projection contains a non-regular entry: ${absolutePath}` );
		}
	}
}

/*
================
contentDigest
================
*/
function contentDigest( files ) {
	const digest = createHash( "sha256" );
	for ( const file of files ) {
		writeFramedString( digest, file.path );
		writeFramedString( digest, file.mediaType );
		const size = Buffer.alloc( 8 );
		size.writeBigUInt64BE( BigInt( file.size ) );
		digest.update( size );
		writeFramedString( digest, file.digest );
	}
	return `sha256:${digest.digest( "hex" )}`;
}

/*
================
writeFramedString
================
*/
function writeFramedString( digest, value ) {
	const bytes = Buffer.from( value );
	const length = Buffer.alloc( 8 );
	length.writeBigUInt64BE( BigInt( bytes.length ) );
	digest.update( length );
	digest.update( bytes );
}

/*
================
digestBytes
================
*/
function digestBytes( bytes ) {
	return `sha256:${sha256Hex( bytes )}`;
}

/*
================
isRegularFile
================
*/
async function isRegularFile( filename ) {
	try {
		return (await stat( filename )).isFile();
	} catch ( error ) {
		if ( error.code === "ENOENT" ) {
			return false;
		}
		throw error;
	}
}

/*
================
compareCatalogEntries
================
*/
function compareCatalogEntries( left, right ) {
	return compareText( left.bundlePath, right.bundlePath ) || compareText( left.id, right.id );
}

/*
================
publishDirectory
================
*/
async function publishDirectory( temporaryRoot, outputRoot ) {
	const backupRoot = `${outputRoot}.old-${process.pid}`;
	await rm( backupRoot, { recursive: true, force: true } );
	let movedOld = false;
	try {
		if ( await directoryExists( outputRoot ) ) {
			await rename( outputRoot, backupRoot );
			movedOld = true;
		}
		await mkdir( path.dirname( outputRoot ), { recursive: true } );
		await rename( temporaryRoot, outputRoot );
		await rm( backupRoot, { recursive: true, force: true } );
	} catch ( error ) {
		if ( movedOld && !(await directoryExists( outputRoot )) ) {
			await rename( backupRoot, outputRoot );
		}
		throw error;
	}
}

/*
================
directoryExists
================
*/
async function directoryExists( filename ) {
	try {
		return (await stat( filename )).isDirectory();
	} catch ( error ) {
		if ( error.code === "ENOENT" ) {
			return false;
		}
		throw error;
	}
}

/*
================
assertSafeOutputRoot
================
*/
function assertSafeOutputRoot( outputRoot ) {
	const forbidden = [
		path.parse( outputRoot ).root,
		rebuildRoot,
		publicRoot,
		retailTextdataRoot,
		WORLD_PUBLIC_ROOT
	].map( ( value ) => path.resolve( value ).toLowerCase() );
	if ( forbidden.includes( outputRoot.toLowerCase() ) ) {
		throw new Error( `Refusing unsafe game-data output root ${outputRoot}` );
	}
}

/*
================
parseArgs
================
*/
function parseArgs( argv ) {
	argv = argv.filter( ( value ) => value !== "--" );
	const values = new Map();
	for ( let index = 0; index < argv.length; index += 2 ) {
		const name = argv[index];
		const value = argv[index + 1];
		if ( !name?.startsWith( "--" ) || value === undefined ) {
			throw usage();
		}
		values.set( name.slice( 2 ), value );
	}
	const output = values.get( "output" ) ?? defaultServerGameDataRoot;
	const dataVersion = values.get( "data-version" ) ?? process.env.SRO_GAME_DATA_VERSION ?? "dev";
	const sourceRevision = values.get( "source-revision" ) ?? gitRevision();
	const archive = values.get( "archive" ) ?? "on";
	if (
		!output || !dataVersion || !validLabel( dataVersion ) || !validLabel( sourceRevision ) ||
		(archive !== "on" && archive !== "off")
	) {
		throw usage();
	}
	return {
		output,
		dataVersion,
		sourceRevision,
		archive: archive !== "off",
		textdataRoot: path.resolve( values.get( "textdata-root" ) ?? retailTextdataRoot ),
		worldPublicRoot: path.resolve( values.get( "world-public-root" ) ?? WORLD_PUBLIC_ROOT )
	};
}

/*
================
validLabel
================
*/
function validLabel( value ) {
	return typeof value === "string" && value.length > 0 && value.length <= 128 && /^[!-~]+$/.test( value );
}

/*
================
gitRevision
================
*/
function gitRevision() {
	try {
		const revision = execFileSync( "git", [ "rev-parse", "HEAD" ], {
			cwd: rebuildRoot,
			encoding: "utf8",
			stdio: [ "ignore", "pipe", "ignore" ]
		} ).trim();
		return revision || "unknown";
	} catch {
		return "unknown";
	}
}

/*
================
usage
================
*/
function usage() {
	return new Error(
		"Usage: node scripts/build/server/buildServerGameDataBundle.mjs " +
			"--output <directory> --data-version <version> [--source-revision <revision>] " +
			"[--textdata-root <directory>] " +
			"[--world-public-root <directory>] [--archive <on|off>]"
	);
}

if ( process.argv[1] && import.meta.url === pathToFileURL( path.resolve( process.argv[1] ) ).href ) {
	const args = parseArgs( process.argv.slice( 2 ) );
	await withGeneratedAssetsLock( "server game-data projection", async () => {
		await buildServerGameDataBundle( args );
	} );
}
