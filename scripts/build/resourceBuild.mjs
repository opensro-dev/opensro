/*
===========================================================================

resourceBuild.mjs - the full browser asset build's orchestration

buildSroResources turns the extracted retail client into
.generated/client-public. Shared prerequisites (converted source images)
come first; independent lanes then run concurrently (resourceLanes.mjs);
dependency packs feed
the families' production viewer before the final pack tail publishes their
output (packPublicTree.mjs). Every producer belongs to one plain steps
struct, so tests run this exact orchestration
with recording stubs. scripts/build/build_sro_resources.mjs is the CLI: the
generated-assets lock, the fingerprint gate, the Python preflight and the
summary it prints (resourceBuildSummary.mjs).

===========================================================================
*/

import path from "node:path";
import { fileURLToPath } from "node:url";

import { produceAllFamilies } from "./families/looseFamilies.mjs";
import { buildTextureVariants } from "./textures/buildTextureVariants.mjs";
import { bc7TexturesEnabled, buildBc7TextureVariants } from "./textures/buildBc7TextureVariants.mjs";
import { buildHdTextureVariants } from "./textures/buildHdTextureVariants.mjs";
import { buildHdTexturePacks, hdTexturesEnabled } from "./textures/buildHdTexturePacks.mjs";
import { buildUiImagePreloadManifest } from "./uiImagePreload.mjs";
import { buildBackgroundInstallAsset } from "./data/buildBackgroundInstallAsset.mjs";
import { buildSkillEffectRecordsAsset } from "./char/buildSkillEffectRecords.mjs";
import { buildSkillStageModelAssets } from "./char/buildSkillStageModelAssets.mjs";
import { buildEffectProgramsAsset } from "./effects/buildEffectPrograms.mjs";
import { buildLevelDataAsset } from "./char/buildLevelDataAsset.mjs";
import { buildActionWndDataAsset } from "./data/buildActionWndDataAsset.mjs";
import { buildTeleportDataAsset } from "./data/buildTeleportDataAsset.mjs";
import { buildSkillMasteryDataAsset } from "./data/buildSkillMasteryDataAsset.mjs";
import { buildSkillDataAsset } from "./data/buildSkillDataAsset.mjs";
import { buildQuestDataAsset } from "./data/buildQuestDataAsset.mjs";
import { buildCharacterDataCountryAsset } from "./data/buildCharacterDataCountryAsset.mjs";
import { buildCosPresentationAsset } from "./data/buildCosPresentationAsset.mjs";
import { buildFortressMapAsset } from "./data/buildFortressMapAsset.mjs";
import { buildUniqueNestsAsset } from "./data/buildUniqueNestsAsset.mjs";
import { buildGInterfaceSectionsAsset } from "./data/buildGInterfaceSectionsAsset.mjs";
import { buildSiegeFortressDataAsset } from "./data/buildSiegeFortressDataAsset.mjs";
import { buildMissionPresentationAsset } from "./data/buildMissionPresentationAsset.mjs";
import { buildNameFilterAsset } from "./data/buildNameFilterAsset.mjs";
import { buildStallNetworkAssets } from "./data/buildStallNetworkAssets.mjs";
import { buildNativeLensResources } from "./shared/nativeLensResources.mjs";
import { buildNativeCharacterTextures } from "./shared/nativeCharacterTextures.mjs";
import { mapWithConcurrency } from "./shared/asyncUtils.mjs";

import { packPublicTree } from "./packPublicTree.mjs";
import { buildJobs } from "./shared/buildParallelism.mjs";
import { recordClaims } from "./shared/publicationLedger.mjs";
import {
	importLaterArenaMapsStep,
	importLaterDungeonMapsStep,
	importLaterOptionalTeleportStep,
	importLaterRenewalMallStep,
	importLaterTombMinimapStep,
	importLaterWorldMapButtonsStep,
	importLaterResLayoutsStep
} from "./laterClientImports.mjs";

export {
	laterArenaMapImportPlan,
	laterArenaMapPublicPaths,
	laterDungeonMapImportPlan,
	laterDungeonMapPublicPaths,
	laterOptionalTeleportImportPlan,
	laterRenewalMallImportPlan,
	laterRenewalMallPublicPaths,
	laterTombMinimapImportPlan,
	laterTombMinimapPublicPaths,
	laterWorldMapButtonsImportPlan,
	laterWorldMapButtonPublicPaths,
	laterResLayoutsImportPlan,
	laterResLayoutPublicPaths
} from "./laterClientImports.mjs";
import {
	importLaterCentreBannerStep,
	importLaterCollectionBookStep,
	importLaterEnragedEmblemsStep,
	importLaterMacroGuideStep,
	importLaterV1696ResLayoutsStep,
	importLaterV1696ResinfoStep,
	importLaterWorldMapGuideStep
} from "./laterV1696Imports.mjs";

export {
	laterCentreBannerImportPlan,
	laterCentreBannerPublicPaths,
	laterCollectionBookImportPlan,
	laterCollectionBookPublicPaths,
	laterEnragedEmblemsImportPlan,
	laterEnragedEmblemsPublicPaths,
	laterMacroGuideImportPlan,
	laterMacroGuidePublicPaths,
	laterV1696ResLayoutsImportPlan,
	laterV1696ResLayoutPublicPaths,
	laterV1696ResinfoImportPlan,
	laterWorldMapGuideImportPlan,
	laterWorldMapGuidePublicPaths
} from "./laterV1696Imports.mjs";
import { createLaneMemo, outputSignatures, signatureHash } from "./shared/laneMemo.mjs";
import { DEFAULT_STORE_ROOT } from "./graph/store.mjs";
import { collectGraphWaste } from "./graph/wasteReport.mjs";
import {
	audioLane,
	cursorsLane,
	fontsLane,
	interfaceImagesLane,
	LANE_STEPS,
	laneSeeds,
	npcLane,
	textLane,
	titleCharactersLane,
	worldLane
} from "./resourceLanes.mjs";
import { dataRootsHash, hashRoots } from "./shared/resourceBuildFingerprint.mjs";
import { generatedRoot } from "./world/paths.mjs";
import { serverRosterKey } from "./char/npcModelRoster.mjs";
import { pruneSharedActionStore } from "./graph/store.mjs";
import { timedStep } from "./shared/timedStep.mjs";
import { capGeneratedArtifactArchive, pruneGeneratedArtifactArchive } from "./artifacts/generatedArtifactArchive.mjs";
import { pruneRetailTextdata } from "./shared/textDataIo.mjs";

// Bytes in a MiB, for the cache prune's log line.
const MIB = 1024 * 1024;

// The modules the later-client tail steps live in, named for their lane
// seeds (laterStepSeeds): a step's code keys its lane record (#5204).
const LATER_CLIENT_MODULE = "./laterClientImports.mjs";
const LATER_V1696_MODULE = "./laterV1696Imports.mjs";
// The teleport import's output folder under the generated root
// (import_vsro_optional_teleport.py OUTPUT_FOLDER via
// default_output_root): the step claims no public path, so its lane keys
// on this tree's digest instead (teleportOutputKey).
const TELEPORT_OUTPUT_FOLDER = "VsroOptionalTeleport_extracted";
const TELEPORT_OUTPUT_ROOT = path.join( generatedRoot, "variant-imports", TELEPORT_OUTPUT_FOLDER );
// The fingerprint label the teleport output tree hashes under.
const TELEPORT_OUTPUT_LABEL = "later-teleport-output";

/*
================
laterStepSeeds

A later step's code as its lane keys it: the step function in its own
module, by name, and everything it reaches (laneSeeds' shape,
resourceLanes.mjs) - so an edit to a step, its plan or its importer's
declared reads reruns exactly that step.
================
*/
function laterStepSeeds( modulePath, step ) {
	return [ { file: fileURLToPath( new URL( modulePath, import.meta.url ) ), names: [ step.name ] } ];
}

/*
================
teleportOutputKey

The teleport import's lane key: a digest of the output tree as it stands
(path, size, mtime per file, resourceBuildFingerprint.mjs hashRoots).
The step publishes beside the extraction, outside the ledger, so the
replay's output check the claim lanes get has no paths to sign; a
deleted or edited output moves this digest and the step reruns. The
importer writes compare-first, so an unchanged run leaves the digest
standing.
================
*/
function teleportOutputKey() {
	return hashRoots( [ { label: TELEPORT_OUTPUT_LABEL, absolutePath: TELEPORT_OUTPUT_ROOT } ] );
}

/*
================
pruneBuildCachesStep

The build's last step: the shared action store keeps only what a build
used in the retention period (swept at most once a day, #5204), and the
shared archive of superseded output (the build state's
generated-artifacts-archive) loses its day folders older than that, then
its oldest files past its size bound. The laid retail textdata loses the
folders no build used for a day (pruneRetailTextdata, 2026-12-04).
================
*/
async function pruneBuildCachesStep() {
	const swept = await pruneSharedActionStore();
	const archiveDays = await pruneGeneratedArtifactArchive();
	const capped = await capGeneratedArtifactArchive();
	const textdata = await pruneRetailTextdata();
	console.log(
		`build caches: superseded-output archive dropped ${archiveDays.length} day folder(s) and ` +
			`${capped.removed} file(s) past its size bound (${(capped.bytes / MIB).toFixed( 1 )} MiB); ` +
			`retail textdata dropped ${textdata.length} idle folder(s)`
	);
	return { ...swept, archiveDays, archiveCapped: capped, textdataPruned: textdata };
}

/*
================
buildBc7TextureVariantsStep

The BC7 set's encode (#2060), behind its opt-in flag
(buildBc7TextureVariants.mjs): ordinary builds skip it, so the
multi-minute texconv encode and the set's bytes are never a surprise
inside a full build or a release upload. With it off the pack index
lists no BC7 group either (assetPackGroups.mjs reads the same flag).
================
*/
async function buildBc7TextureVariantsStep() {
	if ( !bc7TexturesEnabled() ) {
		console.log( "BC7 texture variants: skipped (SRO_BC7_TEXTURES is not 1)" );
		return { skipped: true };
	}
	return buildBc7TextureVariants();
}

/*
================
buildHdTextureVariantsStep

The HD set's encode (#2061), behind its opt-in flag
(buildHdTexturePacks.mjs): ordinary builds skip it, so the first
multi-hour GPU encode is never a surprise inside a full build.
================
*/
async function buildHdTextureVariantsStep() {
	if ( !hdTexturesEnabled() ) {
		console.log( "HD texture variants: skipped (SRO_HD_TEXTURES is not 1)" );
		return { skipped: true };
	}
	return buildHdTextureVariants();
}

/*
================
buildHdTexturePacksStep

The HD set's packs, under the same flag: with it off the build ships no
HD tree, so an earlier flagged build's output is left exactly as it was.
================
*/
async function buildHdTexturePacksStep() {
	if ( !hdTexturesEnabled() ) {
		console.log( "HD texture packs: skipped (SRO_HD_TEXTURES is not 1)" );
		return { skipped: true };
	}
	return buildHdTexturePacks();
}

export const RESOURCE_BUILD_STEPS = Object.freeze( {
	// The lanes' steps, each named once beside the lane that runs it.
	...LANE_STEPS,
	buildUiImagePreloadManifest,
	buildBackgroundInstallAsset,
	buildSkillEffectRecordsAsset,
	buildSkillStageModelAssets,
	buildEffectProgramsAsset,
	buildLevelDataAsset,
	buildActionWndDataAsset,
	buildTeleportDataAsset,
	buildSkillMasteryDataAsset,
	buildSkillDataAsset,
	buildQuestDataAsset,
	buildCharacterDataCountryAsset,
	buildCosPresentationAsset,
	buildFortressMapAsset,
	buildUniqueNestsAsset,
	buildGInterfaceSectionsAsset,
	buildSiegeFortressDataAsset,
	buildMissionPresentationAsset,
	buildNameFilterAsset,
	buildStallNetworkAssets,
	buildNativeLensResources,
	buildNativeCharacterTextures,
	produceAllFamilies,
	buildTextureVariants,
	buildBc7TextureVariants: buildBc7TextureVariantsStep,
	buildHdTextureVariants: buildHdTextureVariantsStep,
	buildHdTexturePacks: buildHdTexturePacksStep,
	importLaterDungeonMaps: importLaterDungeonMapsStep,
	importLaterArenaMaps: importLaterArenaMapsStep,
	importLaterWorldMapButtons: importLaterWorldMapButtonsStep,
	importLaterResLayouts: importLaterResLayoutsStep,
	importLaterWorldMapGuide: importLaterWorldMapGuideStep,
	importLaterMacroGuide: importLaterMacroGuideStep,
	importLaterCollectionBook: importLaterCollectionBookStep,
	importLaterCentreBanner: importLaterCentreBannerStep,
	importLaterEnragedEmblems: importLaterEnragedEmblemsStep,
	importLaterV1696ResLayouts: importLaterV1696ResLayoutsStep,
	importLaterV1696Resinfo: importLaterV1696ResinfoStep,
	importLaterOptionalTeleport: importLaterOptionalTeleportStep,
	importLaterTombMinimap: importLaterTombMinimapStep,
	importLaterRenewalMall: importLaterRenewalMallStep,
	packTree: packPublicTree,
	pruneBuildCaches: pruneBuildCachesStep
} );

/*
================
viewerPackPass

The early pack pass, run at most once and only when a family asks for it.
The production viewer (the monster portraits) reads packed assets even on
a cold build, so the producers' output is published through the canonical
pack pipeline before it starts. A build whose portraits all come from
their cache starts no viewer and pays nothing: run 9 (2026-12-03) spent
66 s on this pass every build (#5204 item 9). The families have not
claimed their output yet, so the pass neither audits incomplete claims
nor retires sidecars; the final pass lists their new art and rebuilds the
changed packs. groupInputs are the pass's lists but the preload paths,
which it reads from the tree as it stands when asked.
================
*/
function viewerPackPass( steps, timed, groupInputs ) {
	let pass = null;
	return () => pass ??= publishForViewer( steps, timed, groupInputs );
}

/*
================
publishForViewer
================
*/
async function publishForViewer( steps, timed, groupInputs ) {
	const preload = await timed( "viewerUiImagePreload", () => steps.buildUiImagePreloadManifest() );
	await steps.packTree( {
		timed,
		groupInputs: { ...groupInputs, uiImagePreloadPaths: preload.images.map( ( image ) => image.path ) }
	} );
}

/*
================
buildSroResources

Runs every producer in dependency order and returns their results.
options.laneCount overrides SRO_BUILD_JOBS (shared/buildParallelism.mjs); options.log receives
progress lines (console.log by default). options.laneMemo ({ force }) lets a lane whose inputs did
not change replay its last result (shared/laneMemo.mjs); the caller commits results.laneMemo
after the publication. Without it every lane runs, as tests and focused callers need.
options.keys names the functions behind the lane keys read from a function's output rather
than from files, as computeResourceBuildFingerprint's keys do: the npc lane's serverRoster
(serverRosterKey) builds and runs sro-evidence, so a test of the lane memo passes its own
and no Go tool compiles (on CI's four cores beside the client check, that compile took the
later-lane test to its 120 s limit). The build passes none.
================
*/
export async function buildSroResources( steps = RESOURCE_BUILD_STEPS, options = {} ) {
	const log = options.log ?? console.log;
	// The waste report (graph/wasteReport.mjs) counts the runs stored
	// from here on: a rerun this build wrote over its last one.
	const buildStartedAt = Date.now();
	const keys = options.keys ?? { serverRoster: serverRosterKey };
	const stepTimings = [];
	const timed = timedStep( "resource-build", {
		log,
		record: ( step, seconds ) => stepTimings.push( [ step, seconds ] )
	} );
	const resourceLaneCount = options.laneCount ?? buildJobs();
	const runResourceTasks = ( tasks ) => mapWithConcurrency( tasks, resourceLaneCount, ( task ) => task() );
	log( `[resource-build] worker lanes: ${resourceLaneCount}` );

	// The start-up steps always run; what they publish is part of every lane's
	// upstream, so their claims are recorded for the lane memo.
	const startupClaims = new Set();
	const startup = ( task ) => options.laneMemo ? recordClaims( startupClaims, task ) : task();
	await startup( () => timed( "nativeLensResources", () => steps.buildNativeLensResources() ) );
	await startup( () => timed( "nativeCharacterTextures", () => steps.buildNativeCharacterTextures() ) );
	const memo = options.laneMemo ?
		createLaneMemo( {
			upstream: {
				data: await dataRootsHash(),
				startup: signatureHash( await outputSignatures( startupClaims ) )
			},
			force: options.laneMemo.force,
			log
		} ) :
		null;
	const lane = ( name, inputs, run ) => memo ? () => memo.lane( name, inputs, run ) : run;

	// The early build fans out into parallel lanes (resourceLanes.mjs, which
	// says why each pair may overlap). The shared file-hash cache
	// (buildStatePath( "file-hash-cache.json" )) is only opened by
	// buildAssetPacks and buildWebAssetManifest, which stay strictly
	// sequential in the tail below, so its whole-file save() can never
	// interleave.
	const run = { timed, fanOut: runResourceTasks };
	const [
		interfaceImagesResults,
		textResults,
		fontCatalog,
		audioResult,
		cursorAssets,
		titleCharacterAssets,
		npcAssets,
		worldResults
	] = await runResourceTasks( [
		lane(
			"interface-images",
			{ seeds: laneSeeds( interfaceImagesLane ) },
			() => interfaceImagesLane( run, steps )
		),
		lane( "text", { seeds: laneSeeds( textLane ) }, () => textLane( run, steps ) ),
		lane( "fonts", { seeds: laneSeeds( fontsLane ) }, () => fontsLane( run, steps ) ),
		lane( "audio", { seeds: laneSeeds( audioLane ) }, () => audioLane( run, steps ) ),
		lane( "cursors", { seeds: laneSeeds( cursorsLane ) }, () => cursorsLane( run, steps ) ),
		lane(
			"title-characters",
			{ seeds: laneSeeds( titleCharactersLane ) },
			() => titleCharactersLane( run, steps )
		),
		lane( "npc", { seeds: laneSeeds( npcLane ), key: keys.serverRoster }, () => npcLane( run, steps ) ),
		lane( "world", { seeds: laneSeeds( worldLane ) }, () => worldLane( run, steps ) )
	] );
	const titleRosterAssets = titleCharacterAssets.roster;
	const crowdVatAssets = titleCharacterAssets.vat;
	const locomotionAssets = titleCharacterAssets.locomotion;
	const itemDropAssets = titleCharacterAssets.itemDrop;
	const npcModelAssets = npcAssets.models;
	const npcVatAssets = npcAssets.vat;
	const { cifResult, copiedLauncherImages, missionMinimapTiles } = interfaceImagesResults;
	const { textCatalog, zoneNameCatalog, regionCodeCatalog, launcherManifest } = textResults;
	const {
		titleResources,
		titleManifest,
		worldEnvironmentCatalog,
		titleWorldRegions,
		titleWorldRegion,
		characterSelectWorldRegion,
		characterCreateWorldRegions,
		outdoorWorldRegion,
		worldRegionCatalog,
		dungeonResources,
		characterSelectInterfaceModels,
		characterSelectLizard,
		animatedWorldObjects
	} = worldResults;

	// WIP skill-effect data plane (f0902c effect-record table -> effectRecords.json,
	// read by the bridge's loadWipSkillEffectRecords at mission init): must run
	// BEFORE JSON optimization + asset packs so the JSON gets compression sidecars
	// and sweeps into the game-data pack. Skips itself when the game tree has no Media archive.
	const skillEffectRecords = await timed( "skillEffectRecords", () => steps.buildSkillEffectRecordsAsset() );
	// Every BSR referenced by the folded skilleffectset data plane. This is one
	// generic compiler pass (player and monster projectiles), not a weapon list.
	const skillStageModels = await timed( "skillStageModels", () => steps.buildSkillStageModelAssets() );
	// Authored EasyFX programs selected by those records (plus the native
	// progression-orb family). This must precede JSON optimization and packs.
	const effectPrograms = await steps.buildEffectProgramsAsset();
	// WIP level-data plane (leveldata.txt -> levelData.json, read by the
	// bridge's loadWipLevelData for the 0x30D2 exp/level-up fold's REAL 7e0f20
	// record getter). Same placement rules as the effect records above.
	const levelData = await steps.buildLevelDataAsset();
	// WIP action-record data plane (actionwnddata.txt raw rows ->
	// actionwnddata.json, seeded through the REAL CActionWndData_ParseTextRow parse fold into the
	// data_cec870 +0x258 map the CIFAction_OnCreate populate iterates). Same
	// placement rules as the level data above.
	const actionWndData = steps.buildActionWndDataAsset();
	// CIFNPCTalk teleport destination data plane: teleportdata + teleportlink
	// retain their native media-table keys (NPC RefObj id, never runtime gid).
	const teleportData = steps.buildTeleportDataAsset();
	// WIP skill-pane mastery/group data plane (skillmasterydata.txt +
	// skillgroup.txt raw rows -> skillMasteryData.json, decoded by
	// bridge/ui/panes/skillPanePlane.ts for the hand-mirrored CIFSkill pane's
	// mastery tabs, board header and group rows). Same placement rules.
	const skillMasteryData = steps.buildSkillMasteryDataAsset();
	// WIP skill-pane skilldata plane (skilldata_*.txt projected columns ->
	// skillData.json, decoded by bridge/ui/panes/skillPanePlane.ts for the CIFSkill
	// pane's per-row skill slots - the CIFSkillMasteryRow_CreateSkillCells/CIFSkillSlot_BindSkill fill legs). Same
	// placement rules.
	const skillData = await steps.buildSkillDataAsset();
	// WIP quest-pane questdata plane (questdata.txt projected columns + the
	// referenced textquest.txt title entries -> questData.json, decoded by
	// bridge/ui/panes/questPlane.ts for the CIFQuestSlotMain live-row title
	// "%s (%d/%d)" and the CIFQuest_UpdateContentViewButton content-button level art). Same
	// placement rules.
	const questData = steps.buildQuestDataAsset();
	// WIP party-pane chardata country plane (characterdata_*.txt id -> country
	// byte -> characterDataCountry.json, decoded by bridge/ui/panes/partyPanePlane.ts
	// for the CharKindredIcon_GetPath kindred race-mark resolve over GlobalDataManager_GetCharCosDataById's
	// recordMap1f0 lookup). Same placement rules.
	const characterDataCountry = steps.buildCharacterDataCountryAsset();
	// COS HUD reference fields (icon, max HP, rideable) for the status icon,
	// command bar and info page.
	const cosPresentation = await steps.buildCosPresentationAsset();
	// The battle aide's fortress map: its pages, placed zones and structure
	// references (fortressMap.json, decoded by foundation/gameplay/fortress-map.ts).
	const fortressMap = await steps.buildFortressMapAsset();
	// Port-only: the world map's unique nests (uniqueNests.json, decoded by
	// foundation/ui/unique-nests.ts for the Experimental unique spawn signs).
	const uniqueNests = await steps.buildUniqueNestsAsset();
	// WIP Toggle*Window plane (ginterface.txt raw section lines ->
	// ginterface-sections.json, decoded once in sectionWindowPlane.ts and driven
	// through the REAL CIFWnd_CreateChildrenFromLayout CreateControlsFromSection deserializer).
	const ginterfaceSections = await steps.buildGInterfaceSectionsAsset();
	// WIP fortress-emblem data plane (siegefortress.txt decoded rows ->
	// siegeFortressData.json: fortress id -> code name + resolved public emblem
	// image, the CSkillEffectManager_InitializeDamageGlyphsAndEffects CrestPath128 sprite map twin). Same placement rules.
	const siegeFortressData = steps.buildSiegeFortressDataAsset();
	// Native character-name filter (textdata/abusefilter.txt, copied byte for
	// byte). The game-data pack group claims it, so it must exist before packing.
	const nameFilter = await steps.buildNameFilterAsset();
	// The stall network's category tables, claimed by the same pack group.
	await steps.buildStallNetworkAssets();
	// EnterWorld v2 sends semantic ids only. This client projection is generated
	// after NPC/item builders settle and owns every presentation resource path.
	const missionPresentation = steps.buildMissionPresentationAsset();
	// The focused families extend every producer's output (code-selected art,
	// catalog patches, effect closures, world sky state) and read the data
	// planes above (effect records and programs, skill and mastery data), so
	// they run after all of them, each as its own ledger owner. One full build
	// therefore makes a complete tree (families/looseFamilies.mjs). A family
	// that starts the production viewer asks for the early pack pass first
	// (viewerPackPass).
	const ensureViewerPacks = viewerPackPass( steps, timed, {
		missionMinimapTilePaths: missionMinimapTiles.map( ( tile ) => tile.publicPath ),
		includeOutdoorWorld: Boolean( outdoorWorldRegion )
	} );
	const families = await timed( "families", () => steps.produceAllFamilies( log, { ensureViewerPacks } ) );
	// Port-only: every native texture is published, so its ASTC variant for
	// devices without BC is encoded now, before the packs are listed
	// (textures/buildTextureVariants.mjs; cached by source digest).
	const textureVariants = await timed( "textureVariants", () => steps.buildTextureVariants() );
	// Port-only (#2060): the BC7 variants of the BC2 textures, encoded in
	// the same window, before the packs are listed
	// (textures/buildBc7TextureVariants.mjs; cached by source digest);
	// skipped unless the build opted in (SRO_BC7_TEXTURES).
	const bc7TextureVariants = await timed( "bc7TextureVariants", () => steps.buildBc7TextureVariants() );
	// Port-only (#2061): the HD set's x2 variants of the world object
	// textures, published outside /assets under hd/ before its own pack
	// step runs below; skipped unless the build opted in (SRO_HD_TEXTURES).
	const hdTextureVariants = await timed( "hdTextureVariants", () => steps.buildHdTextureVariants() );
	// Refresh the native-interface preload sweep over assets/images/** after
	// every producer, the families included, has published (their code-selected UI
	// art belongs in the startup set).
	const uiImagePreload = await timed( "uiImagePreload", () => steps.buildUiImagePreloadManifest() );
	// Every producing lane has finished: list what the client installs in the
	// background after world entry, so it is packed with the other game data.
	const backgroundInstall = await timed( "backgroundInstall", () => steps.buildBackgroundInstallAsset() );
	// The HD set packs behind its own index (hd/packs/manifest.json), so
	// the pack tail below never names an HD byte (#2061). It runs before
	// the final pack: the main index's hd stamp certifies what this build
	// published (#2812), so the pack tail must already know the outcome -
	// a first HD build stamps, and a build that skipped the set does not,
	// however stale an hd/ tree the disk holds.
	const hdTexturePacks = await timed( "hdTexturePacks", () => steps.buildHdTexturePacks() );
	// The later client's imports: each step is a lane keyed on its own
	// code, its importer's declared archive reads and the reads its plan
	// makes, so a warm build replays a step whose archive and inputs did
	// not move instead of re-verifying a pinned archive end to end
	// (#5204 item 9). The steps still run in this order, after the
	// preload sweep and the texture variants.
	// The later client's dungeon floor pages (#2661, #2956): imported loose
	// into the public tree, so they join this build's packs without
	// entering either. The import verifies the pinned archive itself
	// (import_vsro_dungeon_maps.py).
	const laterDungeonMaps = await timed(
		"laterDungeonMaps",
		lane(
			"laterDungeonMaps",
			{ seeds: laterStepSeeds( LATER_CLIENT_MODULE, importLaterDungeonMapsStep ) },
			() => steps.importLaterDungeonMaps()
		)
	);
	// The Battle Arena's pages (#3910) ride the same archive and rule.
	const laterArenaMaps = await timed(
		"laterArenaMaps",
		lane(
			"laterArenaMaps",
			{ seeds: laterStepSeeds( LATER_CLIENT_MODULE, importLaterArenaMapsStep ) },
			() => steps.importLaterArenaMaps()
		)
	);
	// The dungeon pages' own buttons ride the same archive and rule
	// (issue #3210): the step claims them before the pack tail.
	const laterWorldMapButtons = await timed(
		"laterWorldMapButtons",
		lane(
			"laterWorldMapButtons",
			{ seeds: laterStepSeeds( LATER_CLIENT_MODULE, importLaterWorldMapButtonsStep ) },
			() => steps.importLaterWorldMapButtons()
		)
	);
	// The quest windows' layouts and art (#4245), same archive and rule.
	const laterResLayouts = await timed(
		"laterResLayouts",
		lane(
			"laterResLayouts",
			{ seeds: laterStepSeeds( LATER_CLIENT_MODULE, importLaterResLayoutsStep ) },
			() => steps.importLaterResLayouts()
		)
	);
	// The M map guide's tables and art (#3387) come from the v1.696
	// archive under the same rule, claimed before the pack tail.
	const laterWorldMapGuide = await timed(
		"laterWorldMapGuide",
		lane(
			"laterWorldMapGuide",
			{ seeds: laterStepSeeds( LATER_V1696_MODULE, importLaterWorldMapGuideStep ) },
			() => steps.importLaterWorldMapGuide()
		)
	);
	const laterMacroGuide = await timed(
		"laterMacroGuide",
		lane(
			"laterMacroGuide",
			{ seeds: laterStepSeeds( LATER_V1696_MODULE, importLaterMacroGuideStep ) },
			() => steps.importLaterMacroGuide()
		)
	);
	// The Collection Book's data and art (#4898) ride the v1.696 archive
	// under the same rule and the temple switch, claimed before the pack tail.
	const laterCollectionBook = await timed(
		"laterCollectionBook",
		lane(
			"laterCollectionBook",
			{ seeds: laterStepSeeds( LATER_V1696_MODULE, importLaterCollectionBookStep ) },
			() => steps.importLaterCollectionBook()
		)
	);
	// The centre banner's plate art (#3260) rides the v1.696 archive
	// under the same rule, claimed before the pack tail.
	const laterCentreBanner = await timed(
		"laterCentreBanner",
		lane(
			"laterCentreBanner",
			{ seeds: laterStepSeeds( LATER_V1696_MODULE, importLaterCentreBannerStep ) },
			() => steps.importLaterCentreBanner()
		)
	);
	// The Enraged uniques' name emblems (port-only, custom) ride the
	// v1.696 archive under the same rule, claimed before the pack tail.
	const laterEnragedEmblems = await timed(
		"laterEnragedEmblems",
		lane(
			"laterEnragedEmblems",
			{ seeds: laterStepSeeds( LATER_V1696_MODULE, importLaterEnragedEmblemsStep ) },
			() => steps.importLaterEnragedEmblems()
		)
	);
	// The optional v1.696 interface data (#5118) is unused with the option off.
	const laterV1696ResLayouts = await timed(
		"laterV1696ResLayouts",
		lane(
			"laterV1696ResLayouts",
			{ seeds: laterStepSeeds( LATER_V1696_MODULE, importLaterV1696ResLayoutsStep ) },
			() => steps.importLaterV1696ResLayouts()
		)
	);
	// The resinfo step is the one tail step with no lane: its Node half
	// reads a per-run temp staging folder (laterV1696Imports.mjs
	// mkdtemp), so the reads it would record name files no later build
	// can digest equal, and keying it would rerun it forever. It keeps
	// running every build until its staging is keyed some other way.
	const laterV1696Resinfo = await timed( "laterV1696Resinfo", () => steps.importLaterV1696Resinfo() );
	// The reverse return map's destination table rides the v1.188 archive
	// too, but lands in the game root for the server game-data build. It
	// claims no public path, so its lane keys on its output tree's
	// digest (teleportOutputKey) where the claim lanes sign outputs.
	const laterOptionalTeleport = await timed(
		"laterOptionalTeleport",
		lane(
			"laterOptionalTeleport",
			{
				seeds: laterStepSeeds( LATER_CLIENT_MODULE, importLaterOptionalTeleportStep ),
				key: teleportOutputKey
			},
			() => steps.importLaterOptionalTeleport()
		)
	);
	// The Ch'in Tomb's floor minimap rides the v1.188 archive under the same
	// rule, claimed before the pack tail.
	const laterTombMinimap = await timed(
		"laterTombMinimap",
		lane(
			"laterTombMinimap",
			{ seeds: laterStepSeeds( LATER_CLIENT_MODULE, importLaterTombMinimapStep ) },
			() => steps.importLaterTombMinimap()
		)
	);
	// The renewal Item Mall's layouts and art (the desktop Item Mall) ride
	// the v1.188 archive under the same rule, claimed before the pack tail.
	const laterRenewalMall = await timed(
		"laterRenewalMall",
		lane(
			"laterRenewalMall",
			{ seeds: laterStepSeeds( LATER_CLIENT_MODULE, importLaterRenewalMallStep ) },
			() => steps.importLaterRenewalMall()
		)
	);
	// The ordered pack tail lives in packPublicTree.mjs, shared with the
	// standalone repack. Only the outdoor gate is per-caller: when the world lane
	// produced no outdoor region group there is nothing to list. A full build
	// owns every sidecar it publishes, so it retires the unowned ones.
	const packed = await steps.packTree( {
		timed,
		retireSidecars: true,
		auditClaims: true,
		hdPublished: !hdTexturePacks.skipped,
		groupInputs: {
			uiImagePreloadPaths: uiImagePreload.images.map( ( image ) => image.path ),
			missionMinimapTilePaths: missionMinimapTiles.map( ( tile ) => tile.publicPath ),
			includeOutdoorWorld: Boolean( outdoorWorldRegion )
		}
	} );
	const { jsonOptimization, packGroups, claimAudit, assetPacks, sidecarRetirement, manifest, finalJsonOptimization } =
		packed;
	// Every pass has read its caches: the shared action store keeps only
	// what a build used in the retention period (cacheRetention.mjs).
	const cachePrune = await timed( "pruneBuildCaches", () => steps.pruneBuildCaches() );
	// The waste report: the lanes that ran over identical bytes, and the
	// graph actions this build stored over their last runs the same way,
	// slowest first (graph/wasteReport.mjs).
	const wasteRows = [
		...(memo?.wasted ?? []),
		...await collectGraphWaste( DEFAULT_STORE_ROOT, buildStartedAt )
	].sort( ( left, right ) => right.seconds - left.seconds );
	return {
		cachePrune,
		laneMemo: memo,
		wasteRows,
		stepTimings,
		fontCatalog,
		cifResult,
		textCatalog,
		zoneNameCatalog,
		regionCodeCatalog,
		titleResources,
		titleManifest,
		launcherManifest,
		titleWorldRegion,
		titleWorldRegions,
		characterSelectWorldRegion,
		characterCreateWorldRegions,
		characterSelectInterfaceModels,
		characterSelectLizard,
		animatedWorldObjects,
		worldEnvironmentCatalog,
		worldRegionCatalog,
		outdoorWorldRegion,
		missionMinimapTiles,
		dungeonResources,
		audioResult,
		cursorAssets,
		copiedLauncherImages,
		uiImagePreload,
		titleRosterAssets,
		crowdVatAssets,
		locomotionAssets,
		itemDropAssets,
		npcModelAssets,
		npcVatAssets,
		skillEffectRecords,
		effectPrograms,
		levelData,
		actionWndData,
		teleportData,
		skillMasteryData,
		skillData,
		questData,
		characterDataCountry,
		cosPresentation,
		fortressMap,
		uniqueNests,
		ginterfaceSections,
		siegeFortressData,
		nameFilter,
		missionPresentation,
		skillStageModels,
		backgroundInstall,
		families,
		textureVariants,
		bc7TextureVariants,
		hdTextureVariants,
		hdTexturePacks,
		laterDungeonMaps,
		laterArenaMaps,
		laterWorldMapButtons,
		laterResLayouts,
		laterWorldMapGuide,
		laterMacroGuide,
		laterCollectionBook,
		laterCentreBanner,
		laterEnragedEmblems,
		laterV1696ResLayouts,
		laterV1696Resinfo,
		laterOptionalTeleport,
		laterTombMinimap,
		laterRenewalMall,
		packGroups,
		claimAudit,
		jsonOptimization,
		assetPacks,
		sidecarRetirement,
		manifest,
		finalJsonOptimization
	};
}
