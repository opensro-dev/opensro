/*
===========================================================================

resourceLanes.mjs - the eight lanes of the full asset build, and what each one runs

The early build fans out into lanes that run side by side
(resourceBuild.mjs). Each lane is a function of this module with the
table of the steps it calls beside it, and that is what a lane's memo is
keyed by (shared/laneMemo.mjs): the code its function can reach
(codeStamp.mjs exportsCodeHash), through its table into every step and
no further.

Until 2026-12-03 the lanes were closures inside resourceBuild.mjs and
every lane's key held that file's whole text. The file is the build's
orchestration: it changed in 16 commits in 14 days, 8 of them in one day,
for the pack tail, the families, the later imports and the summary. Each
of those edits reran all eight lanes of the next build, about ten
minutes, for a change no lane could see. The staging build of
2026-12-03 01:24 logged "environment, entry changed" on every lane.

Each lane is strictly ordered internally; two lanes may only overlap
because their filesystem inputs and outputs are provably disjoint:
  - interface-images: assets/cif/** and all of the pipeline's writers
    into assets/images/Media_extracted/** (cif layout images, launcher
    skins, minimap tiles), serialized in one lane so no two of them can
    ever race a shared target.
  - text: assets/text/**, the text-derived assets/data/*.json files,
    assets/launcher/manifest.json (it consumes the in-memory text
    catalog) and assets/config/**.
  - fonts: assets/fonts/** only (async Python subprocesses).
  - audio: assets/audio/** only.
  - cursors: the retail cursors.
  - title-characters: the title and local-player roster GLBs, dress and
    weapon GLBs, raw BANs and exact manifest control-clip data, pose and
    skin fixtures, item-drop GLBs and title VATs. Roster publication is
    the dependency root: VATs read its GLBs and manifest, while the
    other producers may fan out after it.
  - npc: mission NPC models and their VAT payloads, one dependency chain.
  - world: assets/title/**, assets/world/**, assets/character-select/**,
    and assets/images/Map_extracted/** (disjoint from the Media_extracted
    subtree the interface-images lane reads). Kept strictly sequential internally:
    the region bundles share Map_extracted image targets, and the
    animated world objects step scans every region bundle written
    above it.

A lane takes run, the build's { timed, fanOut } (resourceBuild.mjs), and
steps, its table: the default is the production one, and a test passes
its recording stubs.

===========================================================================
*/
import { fileURLToPath } from "node:url";
import { buildCrowdVatAssets } from "./char/buildCrowdVatAssets.mjs";
import { buildDropModelAssets } from "./char/buildDropModelAssets.mjs";
import { buildLocomotionBanAssets } from "./char/buildLocomotionBanAssets.mjs";
import { buildNpcModelAssets } from "./char/buildNpcModelAssets.mjs";
import { buildNpcVatAssets } from "./char/buildNpcVatAssets.mjs";
import { buildRoster } from "./char/buildRoster.mjs";
import { extractRetailCursors } from "./cursors.mjs";
import { buildAudioResources } from "./shared/audioResources.mjs";
import { buildCifResources } from "./shared/cifResources.mjs";
import { buildConfigResources } from "./shared/configResources.mjs";
import { buildFontResources } from "./shared/fontResources.mjs";
import { buildLauncherResources, copyLauncherAssets } from "./shared/launcherResources.mjs";
import { publishBootImages } from "./shared/bootImages.mjs";
import { buildTextResources } from "./shared/textResources.mjs";
import { buildTitleResources } from "./shared/titleResources.mjs";
import {
	buildAuthoredWorldRegionResources,
	buildCharacterCreateWorldRegionResources,
	buildCharacterSelectInterfaceModels,
	buildCharacterSelectLizard,
	buildCharacterSelectWorldRegionResources,
	buildDungeonResourceManifest,
	buildSharedWorldEnvironmentCatalog,
	buildTitleWorldRegionResources,
	buildWorldAnimatedObjects,
	buildWorldRegionCatalog,
	copyMissionMinimapTileImages,
	loadOutdoorWorldRegionResourceGroup
} from "./world/index.mjs";
import { switchOn } from "../lib/buildSettings.mjs";

// The flag that lets a dev build package an outdoor routing index with
// bundles still missing; production builds must not set it.
const DEV_OUTDOOR_ROUTING_ENV = "SRO_ALLOW_DEV_OUTDOOR_ROUTING";

// Each lane's steps: what its function calls, and so what its key reaches.
const INTERFACE_IMAGES_STEPS = {
	buildCifResources,
	copyLauncherAssets,
	copyMissionMinimapTileImages,
	publishBootImages
};
const TEXT_STEPS = { buildTextResources, buildLauncherResources, buildConfigResources };
const FONTS_STEPS = { buildFontResources };
const AUDIO_STEPS = { buildAudioResources };
const CURSORS_STEPS = { extractRetailCursors };
const TITLE_CHARACTERS_STEPS = { buildRoster, buildCrowdVatAssets, buildLocomotionBanAssets, buildDropModelAssets };
const NPC_STEPS = { buildNpcModelAssets, buildNpcVatAssets };
const WORLD_STEPS = {
	buildTitleResources,
	buildSharedWorldEnvironmentCatalog,
	buildTitleWorldRegionResources,
	buildCharacterSelectWorldRegionResources,
	buildCharacterCreateWorldRegionResources,
	buildAuthoredWorldRegionResources,
	loadOutdoorWorldRegionResourceGroup,
	buildWorldRegionCatalog,
	buildDungeonResourceManifest,
	buildCharacterSelectInterfaceModels,
	buildCharacterSelectLizard,
	buildWorldAnimatedObjects
};

// Every lane step, for the build's one steps table (resourceBuild.mjs
// RESOURCE_BUILD_STEPS): a step's production function is named here once.
export const LANE_STEPS = {
	...INTERFACE_IMAGES_STEPS,
	...TEXT_STEPS,
	...FONTS_STEPS,
	...AUDIO_STEPS,
	...CURSORS_STEPS,
	...TITLE_CHARACTERS_STEPS,
	...NPC_STEPS,
	...WORLD_STEPS
};

/*
================
laneSeeds

A lane's code as its memo keys it: the lane function of this module, by
name, and everything it reaches.
================
*/
export function laneSeeds( laneFunction ) {
	return [ { file: fileURLToPath( import.meta.url ), names: [ laneFunction.name ] } ];
}

/*
================
laneStepNames

The steps a lane may call: the names of its own table, which are what
its key reaches. A lane that called a step of another table would run
code its key does not hold; resourceLanes.test.mjs holds every lane to
this list.
================
*/
export function laneStepNames( laneFunction ) {
	const tables = {
		interfaceImagesLane: INTERFACE_IMAGES_STEPS,
		textLane: TEXT_STEPS,
		fontsLane: FONTS_STEPS,
		audioLane: AUDIO_STEPS,
		cursorsLane: CURSORS_STEPS,
		titleCharactersLane: TITLE_CHARACTERS_STEPS,
		npcLane: NPC_STEPS,
		worldLane: WORLD_STEPS
	};
	return Object.keys( tables[laneFunction.name] );
}

/*
================
interfaceImagesLane
================
*/
export async function interfaceImagesLane( run, steps = INTERFACE_IMAGES_STEPS ) {
	const cifResult = await run.timed( "cif", () => steps.buildCifResources() );
	const copiedLauncherImages = await run.timed( "launcherAssets", () => steps.copyLauncherAssets() );
	const missionMinimapTiles = await run.timed( "minimapTiles", () => steps.copyMissionMinimapTileImages() );
	const bootImages = await run.timed( "bootImages", () => steps.publishBootImages() );
	return { cifResult, copiedLauncherImages, missionMinimapTiles, bootImages };
}

/*
================
textLane
================
*/
export async function textLane( run, steps = TEXT_STEPS ) {
	const textResources = await run.timed( "text", () => steps.buildTextResources() );
	const launcherManifest = await run.timed(
		"launcher",
		() => steps.buildLauncherResources( textResources.textCatalog )
	);
	await run.timed( "config", () => steps.buildConfigResources() );
	return { ...textResources, launcherManifest };
}

/*
================
fontsLane
================
*/
export function fontsLane( run, steps = FONTS_STEPS ) {
	return run.timed( "fonts", () => steps.buildFontResources() );
}

/*
================
audioLane
================
*/
export function audioLane( run, steps = AUDIO_STEPS ) {
	return run.timed( "audio", () => steps.buildAudioResources() );
}

/*
================
cursorsLane
================
*/
export function cursorsLane( run, steps = CURSORS_STEPS ) {
	return run.timed( "cursors", () => steps.extractRetailCursors() );
}

/*
================
titleCharactersLane

The roster, then the NPC and item-drop model builders; each reads its
textures from the archives as it writes its GLBs.
================
*/
export async function titleCharactersLane( run, steps = TITLE_CHARACTERS_STEPS ) {
	const roster = await run.timed( "titleRoster", () => steps.buildRoster() );
	const [vat, locomotion, itemDrop] = await run.fanOut( [
		() => run.timed( "crowdVat", () => steps.buildCrowdVatAssets() ),
		() => run.timed( "locomotionBan", () => steps.buildLocomotionBanAssets() ),
		() => run.timed( "itemDropModels", () => steps.buildDropModelAssets() )
	] );
	return { roster, vat, locomotion, itemDrop };
}

/*
================
npcLane

Mission NPC models and their VAT payloads are one dependency chain. The
model compiler owns the native state-id whitelist and BSR sound cursors;
VAT must consume the manifest it just wrote. Keeping only the VAT step
in this graph previously let builder changes leave stale stand/walk/run
only GLBs in a nominally successful full resource build.
================
*/
export async function npcLane( run, steps = NPC_STEPS ) {
	const models = await run.timed( "npcModels", () => steps.buildNpcModelAssets() );
	const vat = await run.timed( "npcVat", () => steps.buildNpcVatAssets() );
	return { models, vat };
}

/*
================
titleWorldRegions

Every title scene's world region, in manifest order.
================
*/
async function titleWorldRegions( manifests, run, steps ) {
	const regions = [];
	for ( const manifest of manifests ) {
		regions.push(
			await run.timed(
				`titleWorldRegion:${manifest.area}`,
				() => steps.buildTitleWorldRegionResources( manifest )
			)
		);
	}
	return regions;
}

/*
================
outdoorWorldRegionGroup

The outdoor world's region group as the catalog takes it, with the
warning a dev build owes when it packages an incomplete routing index.
================
*/
async function outdoorWorldRegionGroup( run, steps ) {
	const allowDevOnDemand = switchOn( DEV_OUTDOOR_ROUTING_ENV );
	const group = await run.timed(
		"outdoorWorldRegion",
		() => steps.loadOutdoorWorldRegionResourceGroup( { allowDevOnDemand } )
	);
	if ( group?.incompleteBundleCount > 0 ) {
		console.warn(
			`[world:outdoor] packaging a dev-on-demand routing index with ` +
				`${group.incompleteBundleCount} missing bundle(s); production builds must not set ` +
				`${DEV_OUTDOOR_ROUTING_ENV}.`
		);
	}
	return group;
}

/*
================
catalogSources

The region groups the world region catalog is built from, each under
the source name the client asks for.
================
*/
function catalogSources( world ) {
	const { titleManifest, titleRegions, characterSelectWorldRegion, characterCreateWorldRegions } = world;
	return [
		...titleRegions.map( ( region ) => ({
			...region,
			sourceName: region.area === titleManifest.area ? "title" : `title-${region.area}`
		}) ),
		{ ...characterSelectWorldRegion, sourceName: "character-select" },
		...Object.entries( characterCreateWorldRegions ).map( ( [race, result] ) => ({
			...result,
			sourceName: `character-create-${race}`
		}) ),
		world.authoredWorldRegion,
		...(world.outdoorWorldRegion ? [ world.outdoorWorldRegion ] : [])
	];
}

/*
================
worldLane
================
*/
export async function worldLane( run, steps = WORLD_STEPS ) {
	const titleResources = await run.timed( "title", () => steps.buildTitleResources() );
	const titleManifest = titleResources.primary;
	const worldEnvironmentCatalog = await run.timed(
		"worldEnvironment",
		() => steps.buildSharedWorldEnvironmentCatalog()
	);
	const titleRegions = await titleWorldRegions( titleResources.manifests, run, steps );
	const titleWorldRegion = titleRegions.find( ( region ) => region.area === titleManifest.area ) ?? titleRegions[0];
	if ( !titleWorldRegion ) {
		throw new Error( "No title world regions were built" );
	}
	const characterSelectWorldRegion = await run.timed(
		"charSelectWorldRegion",
		() => steps.buildCharacterSelectWorldRegionResources()
	);
	const characterCreateWorldRegions = await run.timed(
		"charCreateWorldRegions",
		() => steps.buildCharacterCreateWorldRegionResources()
	);
	const authoredWorldRegion = await run.timed(
		"authoredWorldRegion",
		() => steps.buildAuthoredWorldRegionResources()
	);
	const outdoorWorldRegion = await outdoorWorldRegionGroup( run, steps );
	const worldRegionCatalog = await run.timed( "worldRegionCatalog", () =>
		steps.buildWorldRegionCatalog(
			catalogSources( {
				titleManifest,
				titleRegions,
				characterSelectWorldRegion,
				characterCreateWorldRegions,
				authoredWorldRegion,
				outdoorWorldRegion
			} )
		) );
	const dungeonResources = await run.timed( "dungeonResources", () => steps.buildDungeonResourceManifest() );
	const characterSelectInterfaceModels = await run.timed(
		"charSelectInterfaceModels",
		() => steps.buildCharacterSelectInterfaceModels()
	);
	const characterSelectLizard = await run.timed( "charSelectLizard", () => steps.buildCharacterSelectLizard() );
	// Animated placed world objects (hawk, fish, boats, trees, scenery
	// people): after the region bundles above (it scans their BSR resource
	// lists) and before JSON optimization and the asset packs (GLBs sweep
	// into game-models, manifests into game-data).
	const animatedWorldObjects = await run.timed( "animatedWorldObjects", () => steps.buildWorldAnimatedObjects() );
	return {
		titleResources,
		titleManifest,
		worldEnvironmentCatalog,
		titleWorldRegions: titleRegions,
		titleWorldRegion,
		characterSelectWorldRegion,
		characterCreateWorldRegions,
		authoredWorldRegion,
		outdoorWorldRegion,
		worldRegionCatalog,
		dungeonResources,
		characterSelectInterfaceModels,
		characterSelectLizard,
		animatedWorldObjects
	};
}
