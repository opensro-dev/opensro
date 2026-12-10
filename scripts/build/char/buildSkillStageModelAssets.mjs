/*
===========================================================================

buildSkillStageModelAssets.mjs - models owned by native skill effects

Collects stage resources, persistent skill-object resources and copied weapon
models. All three use the shared BSR compiler so animation, materials and
resource identity survive the same publication contract.

===========================================================================
*/

import { writeIntoPublicTreeSync } from "../shared/publicWrite.mjs";
import fs from "node:fs";
import { TEXTDATA_FOLDER } from "../../lib/gameTree.mjs";
import {
	gameTextDataExists,
	listGameTextDataShards,
	readGameTextDataLines,
	splitTextDataRow
} from "../shared/textDataIo.mjs";
import path from "node:path";

import { buildEffectRecordTable, parseSkillAniSet, parseSkillEffectSet } from "./parseSkillEffect.mjs";
import { compileBsrVisualToGlb } from "./compileBsrVisual.mjs";
import { derivedQuestMarkerModels, QUEST_MARKER_MODELS } from "../effects/questMarkerArt.mjs";
import { dataAssetExists } from "../shared/jmxAssetIO.mjs";
import { publicRoot } from "../world/paths.mjs";
import {
	claimResourceOutput,
	finalizeResourceGlbManifest,
	readPreviousResourceGlbPaths,
	resourceGlbOutput
} from "./resourceGlbOutput.mjs";

// Game path of the native skilleffect source, read in place (#5294).
const SKILL_EFFECT_GAME_PATH = `${TEXTDATA_FOLDER}/skilleffect.txt`;
const outputRoot = path.join( publicRoot, "assets", "skillfx" );

/*
================
collectSkillObjectResources

Keep stationary-object admission independent of the full cast-effect catalog.
The shared native join still owns aliases and version-local skill identities.
================
*/
export function collectSkillObjectResources( folder = TEXTDATA_FOLDER, sourcePath = SKILL_EFFECT_GAME_PATH ) {
	const { table } = buildEffectRecordTable( folder, sourcePath );
	const objects = {};
	for ( const [id, entry] of Object.entries( table ) ) {
		// A Basic_Original alias (917240) draws its original's record.
		const record = entry.remapOf ? table[entry.remapOf] : entry;
		if ( record.objectResource ) objects[id] = record.objectResource;
	}
	return objects;
}

/*
================
collectSkillStageBsrPaths

86C440 loads the animation set's separate object resource. Looking only at
cast stages loses stationary objects even when their casting effect exists.
================
*/
export function collectSkillStageBsrPaths( sourcePath = SKILL_EFFECT_GAME_PATH ) {
	const paths = new Set();
	for ( const rows of parseSkillEffectSet( sourcePath ).values() ) {
		for ( const row of rows ) {
			const value = row.objectResourcePath;
			if ( value?.endsWith( ".bsr" ) ) paths.add( value );
		}
	}
	for ( const row of parseSkillAniSet( sourcePath ).values() ) {
		if ( row.objectResource?.kind === "model" ) paths.add( row.objectResource.path );
	}
	return [ ...paths ].sort();
}

/*
================
collectThrownWeaponResources

8E0C60 kind 5 copies slot 6's equipped resource. Publish its own bones;
avatar-bound attachment models do not preserve that independent identity.
================
*/
export function collectThrownWeaponResources( folder = TEXTDATA_FOLDER ) {
	const resources = {};
	for ( const file of listGameTextDataShards( folder, /^itemdata.*\.txt$/i ) ) {
		for ( const line of readGameTextDataLines( `${folder}/${file}` ) ) {
			const c = splitTextDataRow( line );
			// All shipped kind-5 stages are CH spear-shoot actions, accepting spear
			// and glaive (TypeID4 4/5). Include every rarity and degree, not crowd rolls.
			if (
				c[0] !== "1" || c[9] !== "3" || c[10] !== "1" || c[11] !== "6" ||
				![ "4", "5" ].includes( c[12] ) || !c[52]?.endsWith( ".bsr" )
			) {
				continue;
			}
			resources[c[1]] = "res/" + c[52].replaceAll( "\\", "/" ).toLowerCase();
		}
	}
	return resources;
}

/*
================
buildSkillStageModelAssets

Build every admitted dependency before replacing the resource manifest.
Missing source models remain explicit errors in that manifest.
================
*/
export async function buildSkillStageModelAssets() {
	if ( !gameTextDataExists( SKILL_EFFECT_GAME_PATH ) ) {
		console.warn( `[skill-stage-models] source missing (${SKILL_EFFECT_GAME_PATH}) - skipping` );
		return { written: false, built: 0, referenced: 0 };
	}

	const weapons = collectThrownWeaponResources();
	const movers = new Set();
	for ( const rows of parseSkillEffectSet( SKILL_EFFECT_GAME_PATH ).values() ) {
		for ( const row of rows ) {
			if ( row.scripts?.[0] === "SCT_MOVER" && row.objectResourcePath ) {
				movers.add( row.objectResourcePath );
			}
		}
	}
	// Port-only, later-native (v1.696): the coloured quest marker models
	// the Experimental "Quest marker colours" option draws, published only
	// where the variant laid them, so a native build's manifest keeps its
	// bytes.
	const questMarkers = QUEST_MARKER_MODELS.filter( resourcePath => dataAssetExists( resourcePath ) );
	const references = [
		...new Set( [ ...collectSkillStageBsrPaths(), ...Object.values( weapons ), ...questMarkers ] )
	].sort();
	const manifestPath = path.join( outputRoot, "manifest.json" );
	const previousGlbPaths = readPreviousResourceGlbPaths( manifestPath );
	const models = {};
	const outputOwners = new Map();
	let built = 0;
	let absent = 0;
	fs.mkdirSync( outputRoot, { recursive: true } );

	for ( const resourcePath of references ) {
		const output = resourceGlbOutput( resourcePath, {
			namespace: "skillfx",
			publicAssetsRoot: path.join( publicRoot, "assets" )
		} );
		claimResourceOutput( outputOwners, resourcePath, output.publicPath );
		const { publicPath, diskPath } = output;
		const entry = { bsr: resourcePath, glb: publicPath };
		if ( !dataAssetExists( resourcePath ) ) {
			entry.error = "not present in Data";
			models[resourcePath] = entry;
			absent += 1;
			console.warn( `[skill-stage-models] SKIP ${resourcePath} (${entry.error})` );
			continue;
		}
		try {
			const {
				glb,
				clips,
				clipLoop,
				particleModifiers,
				modifierSets,
				animationBindings,
				materialModifiers,
				textureModifiers,
				states
			} = await compileBsrVisualToGlb( resourcePath, {
				stateIds: movers.has( resourcePath ) ? [ 0, 2, 7 ] : [],
				allStates: true
			} );
			writeIntoPublicTreeSync( diskPath, glb );
			entry.bytes = glb.length;
			entry.clips = clips.map( ( clip ) => clip.role );
			entry.clipLoop = clipLoop;
			entry.particleModifiers = particleModifiers;
			entry.modifierSets = modifierSets;
			entry.animationBindings = animationBindings;
			entry.materialModifiers = materialModifiers;
			entry.textureModifiers = textureModifiers;
			if ( movers.has( resourcePath ) ) entry.states = states;
			built += 1;
			console.log( `[skill-stage-models] OK ${resourcePath} -> ${publicPath} (${glb.length} B)` );
		} catch ( error ) {
			entry.error = String( error?.message ?? error );
			console.warn( `[skill-stage-models] FAIL ${resourcePath}: ${entry.error}` );
		}
		models[resourcePath] = entry;
	}

	// Port-only, custom: the purple and orange markers reuse a built
	// base model with a recoloured program (questMarkerArt.mjs).
	Object.assign( models, derivedQuestMarkerModels( models ) );

	const manifest = {
		format: "sro-skill-stage-models",
		version: 2,
		source: "textdata/skilleffect.txt stage objects (91E720) and animation-set objects (91DAE0)",
		count: references.length,
		builtCount: built,
		absentCount: absent,
		models,
		objects: collectSkillObjectResources(),
		weapons
	};
	const removed = await finalizeResourceGlbManifest( {
		manifestPath,
		manifest,
		previousPublicPaths: previousGlbPaths,
		currentPublicPaths: Object.values( models ).map( ( model ) => model.glb ).filter( Boolean ),
		namespace: "skillfx",
		publicAssetsRoot: path.join( publicRoot, "assets" )
	} );
	if ( removed.length > 0 ) {
		console.log( `[skill-stage-models] removed ${removed.length} superseded GLB output(s)` );
	}
	console.log( `[skill-stage-models] manifest -> ${manifestPath} (${built}/${references.length})` );
	return { written: true, built, referenced: references.length, absent, manifestPath };
}
