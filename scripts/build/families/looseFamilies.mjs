/*
===========================================================================

looseFamilies.mjs - the focused asset families and how each is produced

A loose family is a handful of public files outside the main builders
(code-selected images, catalogs rebuilt by one step, patches over the world
and NPC manifests) that must still be published through the packs. Each row
says how its files are produced and which pack group a new file joins.

produce() only writes files: it never reads the published pack index, so it
runs on a fresh tree. packFiles( output, index ), when a row has it, picks
which representations a focused republish repacks; the full build packs by
sweep and does not need it. scripts/build/assetCommands.mjs family runs one row
under the generated-assets lock and hands the result to the one pack owner
(shared/looseFamilyPublication.mjs). kind names the row's task:
assets:refresh:<name> or assets:publish:<name>.

Rows keep the native provenance that explains why the family exists. A new
family is a new row, never a new script.

===========================================================================
*/
import { indexedPaths, resolveIndexRows } from "../assetPackAliases.mjs";
import { existsSync, readFileSync } from "node:fs";
import { buildGameTree } from "../../lib/gameTree.mjs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { imagePackGroup, isImageAsset } from "../assetPackOwnership.mjs";
import { uiImagePreloadReason } from "../shared/uiImageEligibility.mjs";
import { buildSkillStageModelAssets } from "../char/buildSkillStageModelAssets.mjs";
import { publishEntityBsrModifiers } from "../char/publishEntityBsrModifiers.mjs";
import { buildQuestDataAsset } from "../data/buildQuestDataAsset.mjs";
import { buildDropModelAssets } from "../char/buildDropModelAssets.mjs";
import { buildMissionPresentationAsset } from "../data/buildMissionPresentationAsset.mjs";
import { buildPetItemIcons } from "../shared/petItemIcons.mjs";
import { completeItemText } from "../shared/itemTextCompletions.mjs";
import { buildSkillDataAsset } from "../data/buildSkillDataAsset.mjs";
import { buildFortressMapAsset } from "../data/buildFortressMapAsset.mjs";
import { buildUniqueNestsAsset } from "../data/buildUniqueNestsAsset.mjs";
import { parseWeatherEvents } from "../char/weatherEvents.mjs";
import { buildEffectProgramsAsset } from "../effects/buildEffectPrograms.mjs";
import { refreshPrecompressedSidecars } from "../generatedManifestSidecars.mjs";
import { publishBytesAtomically } from "../shared/atomicPublish.mjs";
import { npcManifestModels } from "../shared/npcManifest.mjs";
import {
	buildAlarmSoundResource,
	buildNativeDirectSoundResources,
	buildWeatherSoundResources
} from "../shared/audioResources.mjs";
import {
	buildGuideImageResources,
	buildFortressMapIconResources,
	buildSkillDataIconResources,
	imagePublicPath,
	registerSpriteResource
} from "../shared/cifResources.mjs";
import {
	itemMallRuntimeImageReferences,
	quickslotRuntimeImageReferences,
	returnScrollRuntimeImageReferences,
	runtimeCifImageReferences,
	slotEffectRuntimeImageReferences,
	worldMapMarkerRuntimeImageReferences
} from "../shared/cifRuntimeImageCatalog.mjs";
import { convertedImageNames, publishConvertedImage } from "../shared/convertedImages.mjs";
import { writeJsonIfChanged } from "../shared/jsonOut.mjs";
import { runPython } from "../shared/pythonRun.mjs";
import { buildTextResources, completeRestrictionText } from "../shared/textResources.mjs";
import { DUNGEON_RESOURCE_PUBLIC_PATH } from "../world/assets/buildDungeonResources.mjs";
import { publishDungeonWorlds } from "../world/assets/dungeonWorldsAction.mjs";
import { openStore } from "../graph/store.mjs";
import { copyMissionMinimapTileImages } from "../world/assets/copyMissionMinimapTileImages.mjs";
import { worldSkyFiles } from "../world/assets/worldSkyFiles.mjs";
import {
	buildNativeSkyStarPrimitive,
	copyReferencedSkyImages,
	resolveSkyTextures
} from "../world/assets/copySkyImages.mjs";
import { publicRoot, retailTextdataRoot } from "../world/paths.mjs";
import { publishedGzipJson } from "../shared/compressionUtils.mjs";
import { WORLD_GZIP_LEVEL } from "../world/constants.mjs";
import { writeGzipPrimaryBytes } from "../world/io.mjs";
import { claimPublicPaths, withPublication } from "../shared/publicationLedger.mjs";
import {
	EFFECT_PROGRAM_INDEX,
	effectProgramIndexFiles
} from "../../../apps/client-next/src/engine/foundation/assets/effect-programs.ts";

// The CIFButton state family (CIFCloseButton_OnCreate) for the quickslot and return-scroll
// buttons; none of these ships a _disable.
const BUTTON_STATES = [ "", "_focus", "_press" ];
const SPRITE_CATALOG = "/assets/cif/cif-sprite-catalog.json";
// The window families whose RGB16 art the native window code draws, and the
// controls 5B4C30/620450/620180 create outside resinfo (published even when
// no layout names them).
const NATIVE_WINDOW_FAMILIES = [
	"frame",
	"ifcommon",
	"system",
	"messagebox",
	"inventory",
	"equipment",
	"mainpopup",
	"character",
	"party",
	"option",
	"alchemy",
	"guild",
	"pet",
	"icon"
];
const NATIVE_WINDOW_DYNAMIC_FAMILIES = [ "alchemy", "icon" ];
const NATIVE_WINDOW_ICONS = [ "icon_disable", "icon_item_broken", "icon_item_warning" ];
const NATIVE_WINDOW_DYNAMIC_PREFIX = "com_short_tab_";
// DDS (inside the 20-byte DDJ header) pixel format: flags, bit count and the
// red/alpha masks of A1R5G5B5 and R5G6B5.
const DDJ_DDS_OFFSET = 20;
const DDS_PIXEL_FLAGS_OFFSET = 80;
const DDS_BIT_COUNT_OFFSET = 88;
const DDS_RED_MASK_OFFSET = 92;
const DDS_ALPHA_MASK_OFFSET = 104;
const DDPF_FOURCC = 0x4;
const RGB16_LAYOUTS = [ [ 0x7c00, 0x8000 ], [ 0xf800, 0 ] ];
const FOOTPRINT_DDJ = /^effect\/footstep_(sand|snow)\.ddj$/;
const WORLD_ROOT = path.join( publicRoot, "assets", "world" );
// Lighter sidecar levels for the large world files these families rewrite.
const WORLD_SIDECAR_LEVELS = { gzipLevel: WORLD_GZIP_LEVEL };
const SKILL_UI_SCRIPT = path.join( import.meta.dirname, "..", "build_skill_ui.py" );
const SKILL_MASTERY_DATA = "/assets/data/skillmasterydata.json.gz";

/**
 * @typedef {string | ((file: string, index: object, files?: string[]) => string | undefined)} DefaultGroup
 * @typedef {{ files: string[], note?: string, defaultGroup?: DefaultGroup, [extra: string]: unknown }} FamilyOutput
 * @typedef {{
 *   kind: "refresh" | "publish",
 *   label: string,
 *   packFolder: string,
 *   defaultGroup?: DefaultGroup,
 *   produce: ( flags: Set<string> ) => Promise<FamilyOutput>,
 *   packFiles?: ( output: FamilyOutput, index: object ) => string[]
 * }} LooseFamily
 */

/*
================
publicFile
================
*/
function publicFile( publicPath ) {
	return path.join( publicRoot, publicPath.slice( 1 ) );
}

/*
================
readPublicJson
================
*/
async function readPublicJson( publicPath ) {
	return JSON.parse( await readFile( publicFile( publicPath ), "utf8" ) );
}

/*
================
buttonStates

Every state DDJ of one CIFButton stem.
================
*/
function buttonStates( stem ) {
	return BUTTON_STATES.map( state => `${stem}${state}.ddj` );
}

/*
================
publishImages

Publishes each referenced DDJ's converted image and returns the public paths.
================
*/
async function publishImages( references ) {
	const files = [];
	for ( const reference of references ) files.push( await publishConvertedImage( imagePublicPath( reference ) ) );
	return files;
}

/*
================
registerSprites

Code-selected CIF art must stay in the shared sprite catalog, or the client
draws a published sprite with no dimensions (cifSpriteCatalog.test.mjs). The
browser is served the catalog's precompressed sidecars, so they follow a
rewrite.
================
*/
async function registerSprites( references ) {
	const catalog = await readPublicJson( SPRITE_CATALOG );
	for ( const reference of references ) await registerSpriteResource( catalog, reference );
	if ( await writeJsonIfChanged( publicFile( SPRITE_CATALOG ), catalog ) ) {
		await refreshPrecompressedSidecars( [ publicFile( SPRITE_CATALOG ) ] );
	}
}

/*
================
packedJson

Refreshes stale sidecars of loose JSON records and returns the .json.gz
members the packs hold for them.
================
*/
async function packedJson( publicPaths ) {
	await refreshPrecompressedSidecars( publicPaths.map( publicFile ), { onlyWhenStale: true } );
	return publicPaths.map( publicPath => publicPath + ".gz" );
}

/*
================
effectProgramFiles

The published effect-program closure (#3951): its index, one file per
effect, one per BMS mesh, and the particle textures they draw. The files
are plain JSON, packed as the full build packs raw JSON (game-data).
================
*/
async function effectProgramFiles() {
	const index = await readPublicJson( EFFECT_PROGRAM_INDEX );
	return [
		EFFECT_PROGRAM_INDEX,
		...effectProgramIndexFiles( index ),
		...new Set( Object.values( index.textures ) )
	];
}

/*
================
toPublic

The /assets/... path of a file under the public root.
================
*/
function toPublic( file ) {
	return "/" + path.relative( publicRoot, file ).replaceAll( "\\", "/" );
}

/*
================
packedRepresentations

For a focused republish: each representation (plain or .gz) of the given
files that the index already packs. One no group holds stays loose, as the
full build left it.
================
*/
function packedRepresentations( index, publicPaths ) {
	const packed = new Set( indexedPaths( index ) );
	return publicPaths.flatMap( logical => [ logical, logical + ".gz" ].filter( path => packed.has( path ) ) );
}

/*
================
groupOf

The pack group that holds a public path in the index, for a default group.
================
*/
function groupOf( index, publicPath ) {
	return resolveIndexRows( index ).get( publicPath.toLowerCase() )?.group;
}

/*
================
rewriteWorldSkies

Rewrites the sky block of every published world file through update( sky,
world, file ), which returns true when it changed it. The whole set is
validated (update may throw) before any file is replaced. Returns the world
files carrying a sky, changed or not, so an interrupted run is repaired by
refreshing their sidecars too.

Six of 12,523 world files carry a sky. worldSkyFiles finds them by content
hash instead of reading 3.7 GB per call, and only they are parsed.
================
*/
async function rewriteWorldSkies( update ) {
	const changes = [], published = [], raw = [];
	for ( const { file, bytes, gzipPrimary } of await worldSkyFiles( WORLD_ROOT ) ) {
		const value = JSON.parse( bytes.toString( "utf8" ) );
		if ( !value.sky ) continue;
		published.push( file );
		// A gzip-only bundle (constants.mjs isGzipPrimaryJson) is its .gz:
		// no raw file to keep, no sidecar to refresh.
		if ( !gzipPrimary ) raw.push( file );
		if ( update( value.sky, value, file ) ) changes.push( { file, gzipPrimary, json: JSON.stringify( value ) } );
	}
	for ( const { file, gzipPrimary, json } of changes ) {
		const bytes = Buffer.from( json );
		if ( gzipPrimary ) await writeGzipPrimaryBytes( file, publishedGzipJson( bytes ) );
		else await publishBytesAtomically( file, bytes );
	}
	await refreshPrecompressedSidecars( raw, { onlyWhenStale: true, ...WORLD_SIDECAR_LEVELS } );
	return { changed: changes.length, published: published.map( toPublic ) };
}

/*
================
entityBsrGroup
================
*/
function entityBsrGroup( file ) {
	if ( file.endsWith( ".gz" ) || file.endsWith( ".json" ) ) return "game-data";
	if ( file.endsWith( ".glb" ) || file.endsWith( ".vat.bin" ) ) return "game-models";
	return imagePackGroup( file );
}

/*
================
produceEntityBsr

Republishes the entity BSR modifier manifests and the effect programs they
reference. --skillfx adds the skill stage models; --rebuilt-npc adds the NPC
models, material variants and VAT payloads a mesh rebuild produced.
================
*/
async function produceEntityBsr( flags ) {
	const manifests = await publishEntityBsrModifiers();
	if ( flags.has( "--skillfx" ) ) {
		await buildSkillStageModelAssets();
		const stage = await readPublicJson( "/assets/skillfx/manifest.json" );
		manifests.push( "/assets/skillfx/manifest.json", ...Object.values( stage.models ).map( row => row.glb ) );
	}
	await buildEffectProgramsAsset();
	if ( flags.has( "--rebuilt-npc" ) ) {
		const npc = await readPublicJson( "/assets/npc/manifest.json" );
		for ( const row of Object.values( npcManifestModels( npc ) ) ) {
			manifests.push(
				row.glb,
				...Object.values( row.materialVariants ?? {} ),
				...(row.vat ? [ row.vat.manifest, row.vat.bin ] : [])
			);
		}
		manifests.push( "/assets/npc/animation-catalog.json" );
	}
	const dependencies = [ ...new Set( manifests ) ];
	await refreshPrecompressedSidecars( dependencies.map( publicFile ), { onlyWhenStale: true } );
	const json = dependencies.filter( url => url.endsWith( ".json" ) );
	const other = [
		...new Set( [
			...dependencies.filter( url => !url.endsWith( ".json" ) ),
			...await effectProgramFiles()
		] )
	];
	return {
		files: [ ...other, ...json.map( url => url + ".gz" ) ],
		json,
		other,
		note: flags.has( "--rebuilt-npc" ) ?
			"including rebuilt NPC model/VAT references" :
			"without rebuilding mesh/VAT payloads"
	};
}

/*
================
entityBsrPackFiles

Preserve and refresh every existing logical representation. VAT JSON was
originally packed without gzip; refreshing only its sidecar would leave a
client requesting the plain path on the old bytes.
================
*/
function entityBsrPackFiles( output, index ) {
	const existing = new Set( indexedPaths( index ) );
	return [
		...new Set( [
			...output.other,
			...output.json.flatMap( url => existing.has( url ) ? [ url, url + ".gz" ] : [ url + ".gz" ] )
		] )
	];
}

/*
================
produceSlotEffects

The CIFSlotWithHelp overlay sheets are code-selected, so a new one reaches
the packs and the CIF sprite catalog only through this family or a full
asset build. A loose catalog cannot replace an older packed representation:
whichever identity/gzip members the index owns are republished, so the
publication owner keeps their original groups.
================
*/
async function produceSlotEffects() {
	const files = await publishImages( slotEffectRuntimeImageReferences );
	await registerSprites( slotEffectRuntimeImageReferences );
	return { files: [ ...files, SPRITE_CATALOG ], sheets: files };
}

/*
================
slotEffectPackFiles

Republish whichever catalog representations the index owns, both when both
are packed, so the publication owner keeps their original groups.
================
*/
function slotEffectPackFiles( output, index ) {
	const catalog = indexedPaths( index ).filter( path => path === SPRITE_CATALOG || path === SPRITE_CATALOG + ".gz" );
	return [ ...output.sheets, ...(catalog.length ? catalog : [ SPRITE_CATALOG ]) ];
}

/*
================
mixedUiImageGroup

Existing owners are preserved by the publisher. For a new image, include
packed-only siblings and all incoming files when applying UI preload rules.
================
*/
function mixedUiImageGroup( file, index, files = [] ) {
	const inventory = new Set( [ ...indexedPaths( index ), ...files ]
		.map( path => path.toLowerCase() ) );
	return uiImagePreloadReason( file, inventory ) ? "native-ui" : imagePackGroup( file );
}

/*
================
produceOverlays

Each folder contributes only the files its selector keeps. A <stem>.ddj.png
collision is published under its plain name.
================
*/
async function produceOverlays() {
	const folders = [
		{ folder: "/assets/images/Media_extracted/icon/", keep: file => file === "buf_effect.png" },
		{ folder: "/assets/images/Media_extracted/icon/stateodd/", keep: () => true },
		{
			// The Academy cumulated buff's board icons (6E1470 kinds 7 and 8),
			// named in code and owned by no item or skill record.
			folder: "/assets/images/Media_extracted/icon/skill/etc/",
			keep: file => file === "tc_amends_buff.png" || file === "tc_reserve_buff.png"
		},
		{
			folder: "/assets/images/Media_extracted/icon/etc/",
			keep: file => file.startsWith( "mark_" ) || file === "fort_jangan.png"
		},
		{
			folder: "/assets/images/Media_extracted/interface/ifcommon/",
			keep: file => file.startsWith( "quickparty_move_" ) || file.startsWith( "com_kindred_" )
		},
		{
			// CIFGhaCha's OnTimer 643070 names these in code, not in ifghacha.txt: the reel frames
			// (gacha_roll%04d), the effect frames (ga_effect_%02d) and the success sheet. ga_effect_01
			// is in the layout, so the layout publisher already owns it.
			folder: "/assets/images/Media_extracted/interface/game/",
			keep: file =>
				file.startsWith( "gacha_roll" ) || file.startsWith( "ga_effect_sucess" ) ||
				(file.startsWith( "ga_effect_" ) && file !== "ga_effect_01.png")
		}
	];
	const files = [];
	for ( const { folder, keep } of folders ) {
		for ( const file of await convertedImageNames( folder ) ) {
			if ( !keep( file ) ) continue;
			files.push( await publishConvertedImage( folder + file ) );
		}
	}
	return { files };
}

/** @type {Record<string, LooseFamily>} */
export const LOOSE_FAMILIES = {
	// Port-only pet gear gets one owned prop; retail loot keeps its own models.
	"pet-loot": {
		kind: "refresh",
		label: "pet loot models and item bindings",
		packFolder: "pet-loot",
		defaultGroup: file =>
			file.endsWith( ".glb" ) ? "game-models" : file.endsWith( ".png" ) ? imagePackGroup( file ) : "game-data",
		async produce() {
			await buildDropModelAssets();
			const icons = await buildPetItemIcons();
			buildMissionPresentationAsset();
			const names = "/assets/text/textdataname.en.json";
			const catalog = await readPublicJson( names );
			completeItemText( catalog.entries );
			await writeJsonIfChanged( publicFile( names ), catalog );
			const manifest = "/assets/itemdrop/manifest.json", presentation = "/assets/data/missionPresentation.json";
			await refreshPrecompressedSidecars( [
				publicFile( manifest ),
				publicFile( presentation ),
				publicFile( names )
			] );
			const drops = await readPublicJson( manifest );
			return {
				files: [
					...icons,
					manifest,
					manifest + ".gz",
					presentation,
					presentation + ".gz",
					names,
					names + ".gz",
					...Object.values( drops.models ).map( row => row.glb )
				]
			};
		},
		packFiles( output, index ) {
			return output.files.flatMap( file =>
				file.endsWith( ".glb" ) || file.endsWith( ".png" ) ? [ file ] : packedRepresentations( index, [ file ] )
			);
		}
	},
	"hunting-portraits": {
		kind: "publish",
		label: "Native monster portrait stills",
		packFolder: "npc",
		defaultGroup: file => file.endsWith( ".png" ) ? "game-images" : "game-data",
		// Whether a still must be drawn: the full build publishes its early
		// pack pass first (produceAllFamilies, resourceBuild.mjs viewerPackPass).
		async needsViewer() {
			const { portraitsNeedViewer } = await import( "../char/buildMonsterPortraitAssets.mjs" );
			return portraitsNeedViewer();
		},
		async produce() {
			const { buildMonsterPortraitAssets } = await import( "../char/buildMonsterPortraitAssets.mjs" );
			return buildMonsterPortraitAssets();
		}
	},
	// The characterInfo plane and the skill catalogue are published by one build
	// step as three files; files new to the index join game-data, the startup
	// group the full build puts them in.
	"character-info": {
		kind: "refresh",
		label: "native characterInfo files",
		packFolder: "character-info",
		defaultGroup: "game-data",
		async produce() {
			await buildSkillDataAsset();
			return {
				files: [
					"/assets/data/skillData.json.gz",
					"/assets/data/skillAudioData.json.gz",
					"/assets/data/characterActionData.json.gz"
				]
			};
		}
	},
	"entity-bsr": {
		kind: "refresh",
		label: "entity BSR dependencies",
		packFolder: "entity-bsr",
		defaultGroup: entityBsrGroup,
		produce: produceEntityBsr,
		packFiles: entityBsrPackFiles
	},
	// The complete generated EFP dependency closure: updating a loose JSON file
	// alone leaves the packed copy stale. It runs after entity-bsr, whose
	// effect-program rebuild changes that closure.
	"effect": {
		kind: "refresh",
		label: "effect resources",
		packFolder: "effects",
		defaultGroup: file => /\.(?:gz|json)$/.test( file ) ? "game-data" : imagePackGroup( file ),
		async produce() {
			const records = await packedJson( [
				"/assets/skill/effectRecords.json",
				"/assets/skill/namedEffectRecords.json"
			] );
			return { files: [ ...records, ...await effectProgramFiles() ] };
		}
	},
	// The renderer's terrain dependency must be published, not merely present in
	// the converted-image tree: only the sand and snow footstep decals.
	"footprint": {
		kind: "refresh",
		label: "terrain footprint textures",
		packFolder: "footprints",
		defaultGroup: imagePackGroup,
		async produce() {
			const references = runtimeCifImageReferences.filter( file => FOOTPRINT_DDJ.test( file ) );
			if ( new Set( references ).size !== 2 ) throw new Error( "Footprint catalog must contain sand and snow" );
			return { files: await publishImages( references ) };
		}
	},
	// The guide reads both catalogs and the localized menu dictionary; publishing
	// only the catalogs leaves Help labels and item descriptions on an old
	// revision, so all four data files ride with the inline images.
	"guide": {
		kind: "refresh",
		label: "guide data files and inline images",
		packFolder: "guide",
		async produce() {
			await buildTextResources();
			buildQuestDataAsset();
			const images = await buildGuideImageResources();
			const data = await packedJson( [
				"/assets/data/event-guide-catalog.json",
				"/assets/data/questData.json",
				"/assets/text/texthelp.en.json",
				"/assets/text/textdataname.en.json"
			] );
			return {
				files: [ ...data, ...images.copiedImages ],
				defaultGroup: file => data.includes( file ) ? "game-data" : "native-ui"
			};
		}
	},
	// The executable creates the mall category controls outside resinfo.
	"item-mall": {
		kind: "refresh",
		label: "native Item Mall textures",
		packFolder: "item-mall",
		defaultGroup: "native-ui",
		async produce() {
			return { files: await publishImages( itemMallRuntimeImageReferences ) };
		}
	},
	"native-audio": {
		kind: "refresh",
		label: "native direct sounds",
		packFolder: "native-audio",
		defaultGroup: "game-audio",
		async produce() {
			const catalog = await buildNativeDirectSoundResources();
			return { files: [ ...new Set( catalog.rows.map( row => row.publicPath ) ) ] };
		}
	},
	// The window DDJ families whose RGB16 payloads the native window code
	// draws, published from the archives with the retail bit replication.
	"native-window": {
		kind: "refresh",
		label: "native RGB16 window textures",
		packFolder: "native-window",
		defaultGroup: "native-ui",
		async produce() {
			const files = [];
			for ( const family of NATIVE_WINDOW_FAMILIES ) files.push( ...(await nativeWindowImages( family )) );
			return { files };
		}
	},
	// The party member status icons, the fortress markers and the party control
	// buttons are chosen by code, not by any resinfo layout.
	"overlay": {
		kind: "refresh",
		label: "party status, fortress and party control images",
		packFolder: "overlays",
		defaultGroup: mixedUiImageGroup,
		produce: produceOverlays
	},
	// The quick HP/MP gauges and the low-health alarm are loaded by code.
	"quick-status": {
		kind: "refresh",
		label: "quick status images and the native alarm sound",
		packFolder: "quick-status",
		async produce() {
			const files = [];
			for ( const kind of [ "hp", "mp" ] ) {
				files.push(
					await publishConvertedImage( `/assets/images/Media_extracted/interface/ifcommon/quick_${kind}.png` )
				);
			}
			const sound = await buildAlarmSoundResource();
			return {
				files: [ ...files, sound ],
				defaultGroup: file => file === sound ? "game-audio" : "native-ui"
			};
		}
	},
	// The quickslot bar, its skill-page button and the close buttons of both bar
	// orientations, in every button state.
	"quickslot": {
		kind: "refresh",
		label: "native quickslot textures",
		packFolder: "quickslots",
		defaultGroup: "native-ui",
		async produce() {
			return {
				files: await publishImages( [
					...quickslotRuntimeImageReferences,
					...buttonStates( "interface/skill/skl_button_up" ),
					...buttonStates( "interface/quick_slot/qsl_hclose_button" ),
					...buttonStates( "interface/quick_slot/qsl_vclose_button" )
				] )
			};
		}
	},
	// The English restriction notices completed in the UI system catalog, repacked
	// in the group that already owns it.
	"restriction-text": {
		kind: "refresh",
		label: "restriction notice catalog",
		packFolder: "restriction-text",
		async produce() {
			const catalog = await readPublicJson( "/assets/text/textuisystem.en.json" );
			completeRestrictionText( catalog.entries );
			await writeJsonIfChanged( publicFile( "/assets/text/textuisystem.en.json" ), catalog );
			return { files: await packedJson( [ "/assets/text/textuisystem.en.json" ] ) };
		}
	},
	// The return-scroll casting gauge and its cancel button, and the reverse
	// return box's buttons, in every state.
	"return-scroll": {
		kind: "refresh",
		label: "native return-scroll textures",
		packFolder: "return-scrolls",
		defaultGroup: "native-ui",
		async produce() {
			return {
				files: await publishImages( [
					...returnScrollRuntimeImageReferences,
					...buttonStates( "interface/ifcommon/com_casting_cancel" ),
					...buttonStates( "interface/ifcommon/com_return_button" )
				] )
			};
		}
	},
	"slot-effect": {
		kind: "refresh",
		label: "item-slot effect sheets",
		packFolder: "slot-effects",
		defaultGroup: ( file, index, files ) =>
			file === SPRITE_CATALOG ? "game-data" : mixedUiImageGroup( file, index, files ),
		produce: produceSlotEffects,
		packFiles: slotEffectPackFiles
	},
	// CIFWorldMap_InitPageResources 576bd0 acquires its five marker sprites by
	// literal path, so neither resinfo\ifworldmap.txt nor the data-driven
	// worldmap_*.txt closure (assetCommands.mjs world-map) reaches them.
	"world-map-markers": {
		kind: "refresh",
		label: "native world-map marker textures",
		packFolder: "world-map-markers",
		defaultGroup: "native-ui",
		async produce() {
			const files = await publishImages( worldMapMarkerRuntimeImageReferences );
			await registerSprites( worldMapMarkerRuntimeImageReferences );
			return { files };
		}
	},
	// The dungeon resource provider and every dungeon world built from it, packed
	// with their textures; new data joins the provider's group while new images
	// follow the same ownership as a full build.
	"dungeon-worlds": {
		kind: "publish",
		label: "dungeon world files and textures",
		packFolder: "dungeon-world",
		defaultGroup: ( file, index ) => {
			if ( isImageAsset( file ) ) return imagePackGroup( file );
			const group = groupOf( index, DUNGEON_RESOURCE_PUBLIC_PATH ) ??
				groupOf( index, DUNGEON_RESOURCE_PUBLIC_PATH + ".gz" );
			if ( !group ) throw new Error( "Dungeon provider has no published pack owner" );
			return group;
		},
		async produce() {
			const store = await openStore();
			let result;
			try {
				result = await publishDungeonWorlds( store );
			} finally {
				await store.shutdown();
			}
			// The region bundles are their .json.gz alone; only the manifest
			// keeps a raw file with a sidecar.
			await refreshPrecompressedSidecars( [ result.manifestFile ], {
				onlyWhenStale: true,
				...WORLD_SIDECAR_LEVELS
			} );
			const manifest = toPublic( result.manifestFile );
			return {
				files: [
					manifest,
					manifest + ".gz",
					...result.files.map( file => toPublic( file ) + ".gz" ),
					...result.textures
				],
				note: `(${result.files.length} regions, ${result.textures.length} textures)`
			};
		}
	},
	// The sky textures the retail sky references, and every published world's sky
	// pointed at the current flare set and star primitive; the textures join the
	// group that owns the sun texture.
	"flares": {
		kind: "publish",
		label: "flare and weather textures and world skies",
		packFolder: "live-flares",
		async produce() {
			const sky = resolveSkyTextures();
			await copyReferencedSkyImages( sky );
			const worlds = await rewriteWorldSkies( current => {
				if (
					JSON.stringify( current.flareTexturePublicPaths ) ===
						JSON.stringify( sky.flareTexturePublicPaths ) &&
					JSON.stringify( current.starPrimitive ) === JSON.stringify( sky.starPrimitive )
				) return false;
				current.flareTexturePublicPaths = sky.flareTexturePublicPaths;
				current.starPrimitive = sky.starPrimitive;
				return true;
			} );
			const textures = [
				...sky.flareTexturePublicPaths,
				...sky.textures.filter( row => row.role === "weather" ).map( row => row.publicPath )
			];
			return {
				files: [ ...worlds.published, ...textures ],
				worlds: worlds.published,
				textures,
				defaultGroup: ( file, index ) => {
					const group = groupOf( index, sky.sunTexturePublicPath );
					if ( !group ) throw new Error( "Sun texture has no authoritative pack group" );
					return group;
				},
				note: `(${worlds.changed} world skies updated)`
			};
		},
		packFiles: ( output, index ) => [ ...packedRepresentations( index, output.worlds ), ...output.textures ]
	},
	// The retail minimap tiles the mission dungeons use, and their coverage catalog.
	"minimap-coverage": {
		kind: "publish",
		label: "retail mission minimap coverage catalog",
		packFolder: "minimap-coverage",
		defaultGroup: "game-data",
		async produce() {
			await copyMissionMinimapTileImages();
			return { files: [ "/assets/data/mission-dungeon-minimap.json" ] };
		},
		// Every tile the catalog names must already be packed, or the minimap would
		// request a missing file.
		packFiles( output, index ) {
			const catalog = JSON.parse(
				readFileSync( publicFile( "/assets/data/mission-dungeon-minimap.json" ), "utf8" )
			);
			const packed = new Set( indexedPaths( index ).map( path => path.toLowerCase() ) );
			const missing = catalog.tilePaths.filter( tile => !packed.has( tile.toLowerCase() ) );
			if ( missing.length > 0 ) throw new Error( `Retail minimap tile missing from publication: ${missing[0]}` );
			return output.files;
		}
	},
	// The battle aide's fortress map (CIFFortressMap 65E330): its pages, placed
	// zones and structure references, and the structure marker images.
	"fortress-map": {
		kind: "refresh",
		label: "fortress map zones, structures and markers",
		packFolder: "fortress-map",
		defaultGroup: file => isImageAsset( file ) ? imagePackGroup( file ) : "game-data",
		async produce() {
			await buildFortressMapAsset();
			const icons = await buildFortressMapIconResources();
			return { files: [ ...await packedJson( [ "/assets/data/fortressMap.json" ] ), ...icons.copiedImages ] };
		}
	},
	// Port-only, not native: the world map's unique nests (the Experimental
	// unique spawn signs; their image is the minimap's mm_sign_unique).
	"unique-nests": {
		kind: "refresh",
		label: "world map unique nests",
		packFolder: "unique-nests",
		defaultGroup: "game-data",
		async produce() {
			await buildUniqueNestsAsset();
			return { files: await packedJson( [ "/assets/data/uniqueNests.json" ] ) };
		}
	},
	// build_skill_ui.py projects the skill window data into assets/data/skillUi.json,
	// packed beside the skill mastery data it is read with.
	"skill-ui": {
		kind: "publish",
		label: "native skill window projection",
		packFolder: "skill-ui",
		defaultGroup: ( file, index ) =>
			isImageAsset( file ) ? imagePackGroup( file ) : groupOf( index, SKILL_MASTERY_DATA ),
		async produce() {
			await runPython( [ SKILL_UI_SCRIPT ], { task: "Native skill UI projection" } );
			const icons = await buildSkillDataIconResources();
			return { files: [ ...await packedJson( [ "/assets/data/skillUi.json" ] ), ...icons.copiedImages ] };
		}
	},
	// The native RNG state after the sky stars are constructed, so later draws
	// continue the retail sequence. The geometry must already match the producer.
	"star-rng": {
		kind: "publish",
		label: "star RNG continuation state",
		packFolder: "star-rng",
		async produce() {
			const primitive = buildNativeSkyStarPrimitive();
			const vertices = JSON.stringify( primitive.vertices );
			const worlds = await rewriteWorldSkies( ( sky, world, file ) => {
				const stars = sky.starPrimitive;
				if ( !stars ) return false;
				if (
					JSON.stringify( stars.vertices ) !== vertices ||
					stars.nativeRand?.seed !== primitive.nativeRand.seed
				) {
					throw new Error( `Star geometry does not match the continuation producer: ${file}` );
				}
				if (
					stars.nativeRand.stateAfterConstruction === primitive.nativeRand.stateAfterConstruction &&
					stars.nativeRand.calls === primitive.nativeRand.calls
				) return false;
				stars.nativeRand = {
					...stars.nativeRand,
					stateAfterConstruction: primitive.nativeRand.stateAfterConstruction,
					calls: primitive.nativeRand.calls
				};
				return true;
			} );
			return { files: worlds.published, note: `(${worlds.changed} world skies updated)` };
		},
		packFiles: ( output, index ) => packedRepresentations( index, output.files )
	},
	// The NPC models that play the rain event (skilleffect.txt) flagged in the NPC
	// manifest, and the weather sounds; a new weather sound joins game-audio.
	"weather-assets": {
		kind: "publish",
		label: "NPC rain-event flags and weather sounds",
		packFolder: "weather",
		defaultGroup: file => file.endsWith( ".wav" ) ? "game-audio" : undefined,
		async produce() {
			const flags = parseWeatherEvents(
				await readFile( path.join( retailTextdataRoot, "skilleffect.txt" ), "utf16le" )
			);
			const npcPath = publicFile( "/assets/npc/manifest.json" );
			const npc = JSON.parse( await readFile( npcPath, "utf8" ) );
			for ( const row of Object.values( npc.models ) ) row.eventRain = flags.get( row.codename ) ?? false;
			await publishBytesAtomically( npcPath, Buffer.from( JSON.stringify( npc ) ), {
				logLabel: "weather event metadata"
			} );
			await refreshPrecompressedSidecars( [ npcPath ], { onlyWhenStale: true } );
			const sounds = await buildWeatherSoundResources();
			return { files: [ "/assets/npc/manifest.json.gz", ...sounds ] };
		}
	}
};

/*
================
produceAllFamilies

The full build's family pass: every row's produce() in table order, each
recorded as its own ledger owner (family-<name>), after the builders whose
outputs the families extend and before the pack tail, which packs their
files with everything else. One full build therefore makes a complete
tree; `pnpm assets publish <family>` reruns one family for iteration.
context.ensureViewerPacks is the build's early pack pass: a family whose
needsViewer() answers true gets it first, asked here between families and
outside every family's publication, so the packs it writes stay the
resource build's claims (a pass inside a family's withPublication would
claim the packs for that family). The check runs after the families
before it, which patch the viewer's manifests (pet-loot). A family's note
(what it drew, reused or skipped) is printed with its time: the
portraits' "N rendered" was computed and dropped before (#5204).
seams replaces the family table and the publication runner (tests).
================
*/
export async function produceAllFamilies( log = console.log, context = {}, seams = {} ) {
	const { families = LOOSE_FAMILIES, publish = withPublication } = seams;
	const results = [];
	for ( const [name, family] of Object.entries( families ) ) {
		const startedAt = performance.now();
		if ( family.needsViewer && context.ensureViewerPacks && await family.needsViewer() ) {
			await context.ensureViewerPacks();
		}
		const output = await publish( `family-${name}`, async () => {
			const produced = await family.produce( new Set() );
			claimPublicPaths( produced.files );
			return produced;
		} );
		const seconds = ((performance.now() - startedAt) / 1000).toFixed( 1 );
		const note = output.note ? ` - ${output.note}` : "";
		log( `[families] ${name}: ${output.files.length} file(s) in ${seconds}s${note}` );
		results.push( { name, files: output.files.length } );
	}
	return results;
}

/*
================
nativeWindowImages

One window family's published images: its RGB16 art an earlier publisher
laid, and every control the native code creates outside resinfo.
================
*/
async function nativeWindowImages( family ) {
	const tree = buildGameTree();
	const folder = family === "icon" ? "Media/icon" : `Media/interface/${family}`;
	const published = [];
	for ( const gamePath of tree.files( folder ).filter( name => /\.ddj$/i.test( name ) ) ) {
		const stem = path.basename( gamePath, path.extname( gamePath ) );
		if ( family === "icon" && !NATIVE_WINDOW_ICONS.includes( stem ) ) continue;
		const publicPath = `/assets/images/Media_extracted/${
			gamePath.slice( "Media/".length ).replace( /\.ddj$/i, ".png" )
		}`;
		const dynamic = NATIVE_WINDOW_DYNAMIC_FAMILIES.includes( family ) ||
			stem.startsWith( NATIVE_WINDOW_DYNAMIC_PREFIX );
		if ( !dynamic && !(existsSync( path.join( publicRoot, publicPath ) ) && isRgb16( tree.read( gamePath ) )) ) {
			continue;
		}
		published.push( await publishConvertedImage( publicPath ) );
	}
	return published;
}

/*
================
isRgb16

Whether a DDJ holds A1R5G5B5 or R5G6B5 pixels.
================
*/
function isRgb16( ddj ) {
	const bytes = Buffer.from( ddj );
	if ( bytes.readUInt32LE( DDJ_DDS_OFFSET + DDS_PIXEL_FLAGS_OFFSET ) & DDPF_FOURCC ) return false;
	if ( bytes.readUInt32LE( DDJ_DDS_OFFSET + DDS_BIT_COUNT_OFFSET ) !== 16 ) return false;
	const red = bytes.readUInt32LE( DDJ_DDS_OFFSET + DDS_RED_MASK_OFFSET );
	const alpha = bytes.readUInt32LE( DDJ_DDS_OFFSET + DDS_ALPHA_MASK_OFFSET );
	return RGB16_LAYOUTS.some( ( [layoutRed, layoutAlpha] ) => red === layoutRed && alpha === layoutAlpha );
}
