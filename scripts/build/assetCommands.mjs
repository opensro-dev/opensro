/*
===========================================================================

assetCommands.mjs - the asset-pack maintenance commands outside the full build

	node scripts/build/assetCommands.mjs <command> [arguments]

Every focused refresh, repack, report and garbage pass over the published
packs, one row each in COMMANDS. They were ten entry scripts at the top of
scripts/, each taking the generated-assets lock, running one or two owner
calls and printing a summary; this is their one entry and one lock. The
work itself stays with the owners (packGroupRefresh, ownedPackRefresh,
looseFamilyPublication, assetPackGarbage, publicationLedger, ...).
scripts/tasks/assets.mjs names each command as a pnpm task.

	family <name> [--flags]   one row of build/families/looseFamilies.mjs
	files <path> [...]        repack named published files, no full repack
	delivery                  web manifest and stale sidecars from the packs
	repack                    every pack from the published loose tree
	fonts                     the native UI font atlas and its packs
	title-crowd               the title-crowd VAT and startup game-data packs
	outdoor                   the outdoor world packs, through their cache
	world-map                 the world map's images and their packs
	gc [--apply]              soft-archive pack outputs no index uses
	ledger [--json]           packed assets no build owner claims (read-only)
	step <name> [--skip-textures]
	                          one producer of the full build (RESOURCE_BUILD_STEPS)

Every command but ledger runs under the generated-assets lock: a full build
or another refresh in any worktree may be rewriting the same tree.

===========================================================================
*/
// First: it sizes libuv's thread pool before anything starts it.
import "./shared/buildParallelism.mjs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { CLIENT_PUBLIC_ROOT } from "../lib/generatedRoot.mjs";
import { isMainScript } from "../lib/fsUtils.mjs";
import { withGeneratedAssetsLock } from "../lib/rebuildLock.mjs";
import { indexAliasFields, indexedPaths } from "./assetPackAliases.mjs";
import { collectPackGarbage } from "./assetPackGarbage.mjs";
import { reconcileAssetPackGroupFromLooseAuthority } from "./assetPackGroupAuthority.mjs";
import { collectOutdoorWorldFiles } from "./assetPackGroups.mjs";
import { collectDedicatedModelGroups, imagePackGroup, isImageAsset } from "./assetPackOwnership.mjs";
import { buildAssetPacks, listPublicAssetFiles } from "./assetPacks.mjs";
import { buildEffectProgramsAsset } from "./effects/buildEffectPrograms.mjs";
import { LOOSE_FAMILIES } from "./families/looseFamilies.mjs";
import { refreshGeneratedManifestSidecars, refreshPrecompressedSidecars } from "./generatedManifestSidecars.mjs";
import { minifyJsonBytes, optimizeJsonAssets } from "./jsonAssetCompression.mjs";
import { packPublicTree } from "./packPublicTree.mjs";
import { normalizePublicAssetPath } from "./shared/assetPaths.mjs";
import { publishBytesAtomically } from "./shared/atomicPublish.mjs";
import { buildWorldMapImageResources, imagePublicPath } from "./shared/cifResources.mjs";
import { compressGzipSync, DEFAULT_GZIP_LEVEL } from "./shared/compressionUtils.mjs";
import { runConvertImages } from "./shared/convertImagesRunner.mjs";
import { buildFontResources } from "./shared/fontResources.mjs";
import { publishLooseFamily } from "./shared/looseFamilyPublication.mjs";
import { refreshOwnedPackFiles } from "./shared/ownedPackRefresh.mjs";
import { ASSET_PACK_INDEX_VERSIONS } from "./shared/packFormat.mjs";
import { PACK_INDEX_PATH, PACKS_ROOT, refreshPackGroups, requireGroup, timedStep } from "./shared/packGroupRefresh.mjs";
import {
	beginPublication,
	claimPublicPaths,
	commitPublication,
	currentClaims,
	isClaimed
} from "./shared/publicationLedger.mjs";
import { indexClaimReport } from "./shared/publicationAudit.mjs";
import { compareText } from "./shared/textOrder.mjs";
import { collectWorldMapImageReferences } from "./shared/worldMapImageReferences.mjs";
import { patchAssetPackGroupFromLooseFiles } from "./sparseAssetPackGroupRefresh.mjs";
import { buildUiImagePreloadManifest } from "./uiImagePreload.mjs";
import { buildWebAssetManifest } from "./webManifest.mjs";
import { copyMissionMinimapTileImages } from "./world/assets/copyMissionMinimapTileImages.mjs";

const MIB = 1048576;
const GIB = 2 ** 30;
// The exit code of a command the caller typed wrong (UsageError).
const EXIT_USAGE = 2;

// The compressed twin the packs carry for a JSON (jsonCompression).
const COMPRESSED_TWIN = ".gz";
// The full build's sweep for every model no dedicated group claims
// (assetPackGroups.mjs).
const GENERIC_MODEL_GROUP = "game-models";
const MODEL_PATTERN = /\.(?:glb|vat\.bin)$/i;
// The pack tail's own outputs: never pack members.
const PACK_TAIL = [ "/assets/packs/", "/assets/manifest.json" ];

const FONT_ATLAS_JSON = path.join( CLIENT_PUBLIC_ROOT, "assets", "fonts", "native-ui-font-atlas.json" );

// This sub-index is a real content-addressed build cache. It deliberately
// survives refreshes and compact releases; unchanged packs may point either
// at the ordinary pack root or at this cache directory.
const OUTDOOR_PACK_CACHE_ROOT = path.join( PACKS_ROOT, "outdoor" );
const OUTDOOR_PACK_CACHE_INDEX = path.join( OUTDOOR_PACK_CACHE_ROOT, "manifest.json" );
const OUTDOOR_GROUP = "outdoor-world";
const DEFAULT_OUTDOOR_TARGET_BYTES = 8 * 1024 * 1024;

// ============================================================================
// family

/*
================
requireFamily

The looseFamilies row a name picks; an unknown name is a usage error,
raised before the lock is taken.
================
*/
function requireFamily( name ) {
	const family = LOOSE_FAMILIES[name];
	if ( !family ) {
		throw new UsageError(
			`Unknown asset family "${name ?? ""}". Known: ${Object.keys( LOOSE_FAMILIES ).join( ", " )}`
		);
	}
	return family;
}

/*
================
refreshFamily

One row of build/families/looseFamilies.mjs: the row produces its public
files, and the one pack owner (looseFamilyPublication.mjs) packs exactly
those, leaving every unrelated member alone.
================
*/
async function refreshFamily( [name, ...flags] ) {
	const family = requireFamily( name );
	const output = await family.produce( new Set( flags ) );
	// A focused republish repacks the representations the index already holds.
	const files = family.packFiles ?
		family.packFiles( output, JSON.parse( await readFile( PACK_INDEX_PATH, "utf8" ) ) ) :
		output.files;
	const updates = await publishLooseFamily( {
		name: family.packFolder,
		owner: name,
		files,
		defaultGroup: output.defaultGroup ?? family.defaultGroup
	} );
	const built = updates.reduce( ( count, update ) => count + update.builtPackCount, 0 );
	console.log(
		`Published ${files.length} ${family.label}${output.note ? ` ${output.note}` : ""}; ${built} pack(s) rebuilt.`
	);
}

// ============================================================================
// files

/*
================
publicFiles

The named files as the public paths the packs hold, each written loose in
the public tree. members is the lower-cased paths of the pack index: a
JSON the packs carry only as its compressed twin (teleportData.json ships
as teleportData.json.gz) resolves to that twin. A leading slash is
optional (Git Bash rewrites "/assets/..." arguments into its install
folder). Throws on a path outside /assets/, a pack tail output or a file
that is not on disk.
================
*/
export async function publicFiles( names, members, publicRoot = CLIENT_PUBLIC_ROOT ) {
	if ( names.length === 0 ) throw new UsageError( "Name at least one published file (/assets/...)" );
	const files = [];
	for ( const name of names ) {
		// Throws on anything outside /assets/.
		const named = normalizePublicAssetPath( name.startsWith( "/" ) ? name : "/" + name );
		const twin = named + COMPRESSED_TWIN;
		const file = !members.has( named.toLowerCase() ) && members.has( twin.toLowerCase() ) ? twin : named;
		if ( PACK_TAIL.some( prefix => file.toLowerCase().startsWith( prefix ) ) ) {
			throw new Error( `${name}: the pack tail's own output, not a pack member` );
		}
		const info = await stat( path.join( publicRoot, file.slice( 1 ) ) ).catch( () => null );
		if ( !info?.isFile() ) throw new Error( `${file}: not written in the public tree (run its builder first)` );
		files.push( file );
	}
	return files;
}

/*
================
refreshCompressedTwin

The packs carry a JSON as its gzip twin, which the build's JSON pass
(jsonAssetCompression.mjs) derives from the minified file. A builder run
on its own rewrites only the JSON, so the twin is derived again here the
same way (minified in place, gzip at the pass's level): packing the stale
twin would ship the old content. Returns whether the twin changed.
================
*/
export async function refreshCompressedTwin( twinPath ) {
	const jsonPath = twinPath.slice( 0, -COMPRESSED_TWIN.length );
	const raw = await readFile( jsonPath ).catch( () => null );
	if ( !raw ) return false;
	const minified = minifyJsonBytes( raw );
	if ( !raw.equals( minified ) ) await writeFile( jsonPath, minified );
	const compressed = compressGzipSync( minified, { level: DEFAULT_GZIP_LEVEL } );
	const previous = await readFile( twinPath ).catch( () => null );
	if ( previous?.equals( compressed ) ) return false;
	await writeFile( twinPath, compressed );
	return true;
}

/*
================
newFileGroup

The group a file no pack holds yet joins: an image goes where
imagePackGroup puts it; a model where its document's dedicated group
(dedicated, lower-cased path -> group) puts it, else game-models, as the
full build sweeps it; anything else has no owner here.
================
*/
export function newFileGroup( file, dedicated = new Map() ) {
	if ( isImageAsset( file ) ) return imagePackGroup( file );
	if ( MODEL_PATTERN.test( file ) ) return dedicated.get( file.toLowerCase() ) ?? GENERIC_MODEL_GROUP;
	return undefined;
}

/*
================
dedicatedOwners

lower-cased path -> dedicated model group for the named files, from the
documents the full build reads (collectDedicatedModelGroups).
================
*/
async function dedicatedOwners( files ) {
	const { groups } = await collectDedicatedModelGroups(
		CLIENT_PUBLIC_ROOT,
		new Set( files.map( file => file.toLowerCase() ) )
	);
	return new Map( groups.flatMap( group => group.files.map( file => [ file.toLowerCase(), group.name ] ) ) );
}

/*
================
refreshFiles

A developer who changed one or two published files (a rebaked teleport
catalogue, a re-converted image) needs them in the packs the client loads,
and nothing else. repack rebuilds every pack from the loose tree (about
15 minutes on a full variant tree); this rebuilds only the groups that hold
the named files, through the owner the focused families use
(ownedPackRefresh.mjs), in seconds.

Each file must already be written loose: this packs, it never produces.
A file keeps the group that already holds it; a new image takes
imagePackGroup's group, a new model its dedicated group or game-models,
and any other new file is refused, since only its builder knows where it
belongs. Nothing is claimed in the publication ledger: the files stay
owned by the builders that wrote them. Returns the files repacked.
================
*/
async function refreshFiles( names ) {
	const index = JSON.parse( await readFile( PACK_INDEX_PATH, "utf8" ) );
	// Every served path, members and aliases (assetPackAliases.mjs).
	const members = new Set( indexedPaths( index ).map( row => row.toLowerCase() ) );
	const files = await publicFiles( names, members );
	const dedicated = await dedicatedOwners( files );
	for ( const file of files.filter( file => file.toLowerCase().endsWith( ".json" + COMPRESSED_TWIN ) ) ) {
		if ( await refreshCompressedTwin( path.join( CLIENT_PUBLIC_ROOT, file.slice( 1 ) ) ) ) {
			console.log( `${file}: derived again from its JSON` );
		}
	}
	const { updates } = await refreshOwnedPackFiles( {
		name: "files",
		files,
		defaultGroup: file => newFileGroup( file, dedicated ),
		manifestSidecars: {}
	} );
	const built = updates.reduce( ( count, update ) => count + (update.builtPackCount ?? 0), 0 );
	console.log( `Repacked ${files.length} file(s); ${built} pack(s) rebuilt.` );
	return files;
}

/*
================
warnUnclaimed

After the lock: the repacked files no builder claims, which the next full
build archives unless their builder publishes them by then.
================
*/
async function warnUnclaimed( files ) {
	const claimed = await currentClaims();
	for ( const file of files.filter( file => !isClaimed( file, claimed ) ) ) {
		console.warn(
			`${file}: no builder claims it; the next full build archives it unless its builder publishes it.`
		);
	}
}

// ============================================================================
// delivery, repack

/*
================
refreshDelivery

Derives the delivery products (web manifest, stale precompressed sidecars)
from the installed publication and prints the stored totals.
================
*/
async function refreshDelivery() {
	console.log( "Deriving delivery products from the installed publication..." );
	await buildWebAssetManifest();
	await refreshGeneratedManifestSidecars( { onlyWhenStale: true } );
	const index = JSON.parse( await readFile( PACK_INDEX_PATH, "utf8" ) );
	const rows = index.assets.filter( entry => entry.stored );
	console.log( JSON.stringify( {
		storedMembers: rows.length,
		identityBytes: rows.reduce( ( total, entry ) => total + entry.length, 0 ),
		storedBytes: rows.reduce( ( total, entry ) => total + entry.stored.length, 0 ),
		animationManifests: index.assets.filter( entry => entry.animationSources ).length
	} ) );
}

/*
================
repackPublicTree

Every pack rebuilt from the published loose tree, with the two group
inputs the full build derives first (the UI image preload list and the
mission minimap tiles).
================
*/
async function repackPublicTree() {
	const timings = {};
	const timed = async ( label, task ) => {
		const startedAt = performance.now();
		const result = await task();
		timings[label] = `${((performance.now() - startedAt) / 1000).toFixed( 1 )}s`;
		return result;
	};
	const uiImagePreload = await timed( "uiImagePreload", () => buildUiImagePreloadManifest() );
	const missionMinimapTiles = await timed( "minimapTiles", () => copyMissionMinimapTileImages() );
	const { assetPacks, manifest } = await packPublicTree( {
		timed,
		retireSidecars: false,
		groupInputs: {
			uiImagePreloadPaths: uiImagePreload.images.map( image => image.path ),
			missionMinimapTilePaths: missionMinimapTiles.map( tile => tile.publicPath )
		}
	} );
	const summary = Object.fromEntries(
		assetPacks.groups.map( group => [
			group.name,
			{ assets: group.assetCount, packs: group.packs.map( pack => pack.path ) }
		] )
	);
	console.log( JSON.stringify(
		{
			packCount: assetPacks.packCount,
			builtPacks: assetPacks.builtPackCount,
			reusedPacks: assetPacks.reusedPackCount,
			assetCount: assetPacks.assetCount,
			webManifestFileCount: manifest.files.length,
			webManifestHash: manifest.manifestHash.slice( 0, 12 ),
			timings,
			summary
		},
		null,
		2
	) );
}

// ============================================================================
// fonts, title-crowd, world-map

/*
================
refreshFonts

Rebuilds the native UI font atlas and repacks its JSON and PNG in the
startup-resident game-data and game-images groups.
================
*/
async function refreshFonts() {
	const timed = timedStep( "native-font-refresh" );
	await timed( "font publication", buildFontResources );
	await timed(
		"font JSON sidecars",
		() => refreshPrecompressedSidecars( [ FONT_ATLAS_JSON ], { onlyWhenStale: true } )
	);
	const { totals, webManifest } = await refreshPackGroups( {
		name: "native-font",
		timed,
		deltas: [
			{ groupName: "game-data", startup: true, files: [ "/assets/fonts/native-ui-font-atlas.json.gz" ] },
			{ groupName: "game-images", startup: true, files: [ "/assets/fonts/native-ui-font-atlas.png" ] }
		]
	} );
	console.log(
		`Native-font closure OK: ${totals.built} pack(s) rebuilt, ${totals.reused} reused, ` +
			`${totals.changed} asset delta(s), ${totals.hydrated} packed member(s) hydrated; ` +
			`${webManifest.files.length} web assets.`
	);
}

/*
================
refreshTitleCrowd

Repacks the published title-crowd VAT artifacts and reconciles the
startup game-data group (its roster) from every loose authority.
================
*/
async function refreshTitleCrowd() {
	const vatFiles = await listPublicAssetFiles( {
		publicRoot: CLIENT_PUBLIC_ROOT,
		roots: [ "/assets/char/vat" ],
		extensions: [ ".bin", ".json" ]
	} );
	if ( vatFiles.length === 0 ) throw new Error( "No published title-crowd VAT artifacts were found." );
	const { updates, totals, webManifest } = await refreshPackGroups( {
		name: "title-crowd",
		deltas: [
			{ groupName: "title-crowd-vat", files: vatFiles, sameMembership: true },
			{
				groupName: "game-data",
				files: [ "/assets/char/roster.json.gz" ],
				sameMembership: true,
				// The roster is reconciled from every loose authority of the group.
				rebuild: ( previousIndex, outputRoot ) =>
					reconcileAssetPackGroupFromLooseAuthority( {
						publicRoot: CLIENT_PUBLIC_ROOT,
						outputRoot,
						previousIndex,
						groupName: "game-data"
					} )
			}
		]
	} );
	console.log(
		`Title-crowd closure OK: ${totals.built} pack(s) rebuilt, ${totals.reused} reused, ` +
			`${totals.changed} asset delta(s), ${totals.hydrated} member(s) hydrated; ` +
			`${updates[1].authorityFileCount} game-data authorities checked, ${webManifest.files.length} web assets.`
	);
}

/*
================
refreshWorldMap

Converts the images the world map's closure names, publishes them as the
world-map ledger record and repacks them.
================
*/
async function refreshWorldMap() {
	const timed = timedStep( "world-map-refresh" );
	const closure = await timed( "dependency closure", collectWorldMapImageReferences );
	const conversion = await timed( "targeted image conversion", () => runConvertImages( closure.references ) );
	if ( conversion.status !== 0 ) {
		throw new Error( `World-map image conversion failed with exit status ${conversion.status}.` );
	}
	// The world map's images are this publisher's own ledger record.
	beginPublication( "world-map" );
	const published = await timed( "strict publication", () => buildWorldMapImageResources() );
	const looseFiles = published.references.map( imagePublicPath );
	claimPublicPaths( looseFiles );
	const { totals, webManifest } = await refreshOwnedPackFiles( {
		name: "world-map",
		timed,
		startup: true,
		files: looseFiles
	} );
	await commitPublication();
	console.log(
		`World-map closure OK: ${closure.tileReferences.length} tiles, ` +
			`${closure.mapPageReferences.length} pages, ${closure.overlayReferences.length} overlays; ` +
			`${totals.built} pack(s) rebuilt, ${totals.reused} reused, ` +
			`${totals.changed} asset delta(s), ${webManifest.files.length} web assets.`
	);
}

// ============================================================================
// outdoor

/*
================
refreshOutdoor

The outdoor world packs, rebuilt through their content-addressed cache.
New scenery BSRs can introduce particle programs, so the effect closure is
published before the outdoor index that references it.
================
*/
async function refreshOutdoor() {
	const timed = timedStep( "outdoor-refresh" );
	const programs = await timed( "scenery effect programs", () => buildEffectProgramsAsset() );
	if ( programs.written ) {
		const family = LOOSE_FAMILIES.effect;
		const output = await family.produce();
		await timed( "scenery effect packs", () =>
			publishLooseFamily( {
				name: family.packFolder,
				owner: "effect",
				files: output.files,
				defaultGroup: family.defaultGroup
			} ) );
	}
	// Only gzip is consumed by fetchJson's pack path. Keep this focused refresh
	// cheap; a full production resource build still emits every encoding.
	const compression = await timed( "JSON sidecar freshness", () =>
		optimizeJsonAssets( {
			root: path.join( CLIENT_PUBLIC_ROOT, "assets", "world", "outdoor" ),
			publicRoot: CLIENT_PUBLIC_ROOT,
			encodings: [ "gzip" ]
		} ) );
	const previous = JSON.parse( await readFile( PACK_INDEX_PATH, "utf8" ) );
	await timed( "pack-cache seed", () => seedOutdoorPackCache( previous ) );
	const outdoor = await timed( "outdoor file enumeration", () => collectOutdoorWorldFiles( CLIENT_PUBLIC_ROOT ) );
	const outdoorFiles = [ ...new Set( [ ...outdoor.compressedJson, ...outdoor.rawJson, ...outdoor.images ] ) ].sort();
	const { updates, webManifest } = await refreshPackGroups( {
		name: "outdoor",
		timed,
		deltas: [ {
			groupName: OUTDOOR_GROUP,
			files: outdoorFiles,
			rebuild: previousIndex => rebuildOutdoorGroup( previousIndex, outdoorFiles )
		} ]
	} );
	const refreshed = updates[0];
	console.log(
		`Refreshed ${outdoorFiles.length} outdoor files: ` +
			`${refreshed.builtPackCount} pack(s) rebuilt, ${refreshed.reusedPackCount} reused; ` +
			`${refreshed.changedAssetCount ?? 0} sparse delta(s), ${refreshed.hydratedAssetCount ?? 0} hydrated; ` +
			`${compression.compressionJobs} gzip job(s), ${webManifest.files.length} web assets.`
	);
}

/*
================
rebuildOutdoorGroup

A complete loose projection rebuilds the group through the pack cache (an
unchanged pack keeps its bytes); a compacted tree that dropped some loose
members patches only what is present.
================
*/
function rebuildOutdoorGroup( previous, outdoorFiles ) {
	const group = requireGroup( previous, OUTDOOR_GROUP );
	const present = new Set( outdoorFiles );
	// Every path the group serves, its aliases' too (assetPackAliases.mjs).
	const served = [ ...previous.assets, ...(previous.aliases ?? []) ].filter( row => row.group === OUTDOOR_GROUP );
	if ( !served.every( row => present.has( row.path ) ) ) {
		return patchAssetPackGroupFromLooseFiles( {
			publicRoot: CLIENT_PUBLIC_ROOT,
			outputRoot: OUTDOOR_PACK_CACHE_ROOT,
			previousIndex: previous,
			groupName: OUTDOOR_GROUP,
			looseFiles: outdoorFiles
		} );
	}
	return buildAssetPacks( {
		publicRoot: CLIENT_PUBLIC_ROOT,
		outputRoot: OUTDOOR_PACK_CACHE_ROOT,
		targetBytes: previous.targetPackBytes,
		groups: [ {
			name: OUTDOOR_GROUP,
			load: group.load ?? "manual",
			targetBytes: group.targetBytes ?? DEFAULT_OUTDOOR_TARGET_BYTES,
			files: outdoorFiles
		} ]
	} );
}

/*
================
seedOutdoorPackCache

The first refresh seeds the cache index from the main index's group, so
the cache knows which packs it may reuse.
================
*/
async function seedOutdoorPackCache( previous ) {
	const existing = await readFile( OUTDOOR_PACK_CACHE_INDEX, "utf8" ).then( JSON.parse ).catch( () => undefined );
	if ( existing?.format === "sro-asset-pack-index" && ASSET_PACK_INDEX_VERSIONS.includes( existing.version ) ) return;
	const group = requireGroup( previous, OUTDOOR_GROUP );
	const seed = {
		format: "sro-asset-pack-index",
		generatedAt: previous.generatedAt,
		targetPackBytes: previous.targetPackBytes,
		groups: [ structuredClone( group ) ],
		assets: previous.assets
			.filter( asset => asset.group === OUTDOOR_GROUP )
			.map( asset => structuredClone( asset ) )
			.sort( ( left, right ) => compareText( left.path, right.path ) ),
		// The group's aliases travel with it, and pick the version.
		...indexAliasFields(
			(previous.aliases ?? [])
				.filter( alias => alias.group === OUTDOOR_GROUP )
				.map( alias => structuredClone( alias ) )
		)
	};
	await mkdir( OUTDOOR_PACK_CACHE_ROOT, { recursive: true } );
	await publishBytesAtomically( OUTDOOR_PACK_CACHE_INDEX, Buffer.from( JSON.stringify( seed ), "utf8" ), {
		logLabel: "outdoor-pack-cache-seed"
	} );
}

// ============================================================================
// gc, ledger

/*
================
collectGarbage

Reports the pack outputs no published index uses, or with --apply moves
them to temp/archives/generated-artifacts/ with their original path and a
provenance record (assetPackGarbage.mjs); nothing is deleted. The web
manifest lists every published file, so it is rebuilt after anything is
archived.
================
*/
async function collectGarbage( args ) {
	const apply = args.includes( "--apply" );
	const { live, garbage, garbageBytes } = await collectPackGarbage( { publicRoot: CLIENT_PUBLIC_ROOT, apply } );
	const verb = apply ? "archived" : "would archive";
	console.log(
		`asset packs: ${live} live file(s); ${verb} ${garbage.length} unused file(s), ${
			(garbageBytes / GIB).toFixed( 2 )
		} GB`
	);
	if ( !apply && garbage.length > 0 ) {
		console.log( "run with --apply to move them to temp/archives/generated-artifacts/" );
	}
	if ( apply && garbage.length > 0 ) await buildWebAssetManifest();
}

/*
================
reportLedger

Read-only. Compares the published pack index with the publication ledger
(publicationLedger.mjs): expected owners with no record, records of owners
that no longer exist, packed assets no owner claims by folder, and claimed
assets the index is missing. The full build archives such files itself and
the release packager refuses them; this shows them first. Exits 1 when the
report is not empty.
================
*/
async function reportLedger( args ) {
	const index = JSON.parse( await readFile( PACK_INDEX_PATH, "utf8" ) );
	const report = await indexClaimReport( index );
	if ( args.includes( "--json" ) ) {
		console.log( JSON.stringify( report, null, "\t" ) );
	} else {
		console.log( `Owners with a record: ${report.owners.length}` );
		if ( report.missingOwners.length > 0 ) {
			console.log( `No record (run their task): ${report.missingOwners.join( ", " )}` );
		}
		if ( report.retiredOwners.length > 0 ) {
			console.log( `Records of retired owners: ${report.retiredOwners.join( ", " )}` );
		}
		console.log(
			`Packed assets no build owner claims: ${report.files} (${(report.bytes / MIB).toFixed( 1 )} MiB)` +
				report.folders.map( row =>
					`\n  ${row.folder}: ${row.files} file(s), ${(row.bytes / MIB).toFixed( 1 )} MiB`
				)
					.join( "" )
		);
		if ( report.missingClaimed.length > 0 ) {
			console.log(
				`Claimed assets missing from the pack index: ${report.missingClaimed.length} ` +
					`(${report.missingClaimed.slice( 0, 5 ).join( ", " )})`
			);
		}
	}
	const empty = report.files === 0 && report.missingOwners.length === 0 && report.missingClaimed.length === 0;
	process.exitCode = empty ? 0 : 1;
}

// ============================================================================

const SKIP_TEXTURES_FLAG = "--skip-textures";
const STEP_RESULT_PRINT_CHARS = 600;

/*
================
resourceSteps

The full build's step table. Loaded only by the step command: it imports
every producer, which the other commands do not need.
================
*/
async function resourceSteps() {
	const { RESOURCE_BUILD_STEPS } = await import( "./resourceBuild.mjs" );
	return RESOURCE_BUILD_STEPS;
}

/*
================
requireStep

A step runs alone only when it needs nothing another step returns: a step
function that declares a required parameter (the title regions' manifest,
the launcher's text catalog) runs only inside the full build.
================
*/
async function requireStep( args ) {
	const [name, ...flags] = args;
	const steps = await resourceSteps();
	const step = Object.hasOwn( steps, name ?? "" ) ? steps[name] : null;
	if ( !step ) {
		throw new UsageError( `Unknown resource step "${name ?? ""}". Known: ${Object.keys( steps ).join( ", " )}` );
	}
	if ( step.length > 0 ) {
		throw new UsageError( `Resource step "${name}" takes another step's output; run the full build (pnpm build).` );
	}
	const unknown = flags.filter( flag => flag !== SKIP_TEXTURES_FLAG );
	if ( unknown.length > 0 ) {
		throw new UsageError( `Unknown step option ${unknown.join( " " )}. Known: ${SKIP_TEXTURES_FLAG}` );
	}
}

/*
================
runResourceStep

One producer of the full build, by its name in RESOURCE_BUILD_STEPS. These
were each module's own standalone main; the step table already names them
all, so one command runs any of them under the lock.
================
*/
async function runResourceStep( args ) {
	const [name, ...flags] = args;
	const steps = await resourceSteps();
	const result = flags.includes( SKIP_TEXTURES_FLAG ) ?
		await steps[name]( { skipTextures: true } ) :
		await steps[name]();
	const printed = JSON.stringify( result ) ?? "done";
	console.log(
		`[step] ${name}: ${
			printed.length > STEP_RESULT_PRINT_CHARS ? `${printed.slice( 0, STEP_RESULT_PRINT_CHARS )}...` : printed
		}`
	);
}

// ============================================================================

/*
================
UsageError

A command line the table cannot run: printed without a stack, exit 2.
================
*/
class UsageError extends Error {}

// Each command: an optional argument check run before the lock, its lock
// label (null runs without the lock), its body, and an optional step after
// the lock is released.
const COMMANDS = {
	family: { check: args => requireFamily( args[0] ), lock: args => `Asset family ${args[0]}`, run: refreshFamily },
	files: { lock: () => "Asset files refresh", run: refreshFiles, after: warnUnclaimed },
	delivery: { lock: () => "Generated lossless asset delivery", run: refreshDelivery },
	repack: { lock: () => "browser asset pack rebuild", run: repackPublicTree },
	fonts: { lock: () => "native-font asset-pack refresh", run: refreshFonts },
	"title-crowd": { lock: () => "title-crowd asset-pack refresh", run: refreshTitleCrowd },
	outdoor: { lock: () => "outdoor asset-pack refresh", run: refreshOutdoor },
	"world-map": { lock: () => "world-map asset-pack refresh", run: refreshWorldMap },
	gc: { lock: () => "retire unused asset packs", run: collectGarbage },
	ledger: { lock: null, run: reportLedger },
	step: { check: requireStep, lock: args => `Resource step ${args[0]}`, run: runResourceStep }
};

/*
================
runAssetCommand

Runs one command of the table with its arguments, under the
generated-assets lock unless the command reads only.
================
*/
export async function runAssetCommand( name, args ) {
	const command = COMMANDS[name];
	if ( !command ) {
		throw new UsageError( `Unknown asset command "${name ?? ""}". Known: ${Object.keys( COMMANDS ).join( ", " )}` );
	}
	await command.check?.( args );
	const result = command.lock ?
		await withGeneratedAssetsLock( command.lock( args ), () => command.run( args ) ) :
		await command.run( args );
	if ( command.after ) await command.after( result );
}

/*
================
reportUsage

A usage error is the caller's: its message and the usage exit code, no
stack. Anything else is this tool's own failure and is thrown on.
================
*/
function reportUsage( error ) {
	if ( !(error instanceof UsageError) ) throw error;
	console.error( error.message );
	process.exitCode = EXIT_USAGE;
}

if ( isMainScript( import.meta.url ) ) {
	const [name, ...args] = process.argv.slice( 2 );
	await runAssetCommand( name, args ).catch( reportUsage );
}
