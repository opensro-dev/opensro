/*
===========================================================================

buildEffectPrograms.mjs - the particle effect programs catalog

Publishes every EFP the native client can reach (enabled skill-effect
records, character actions, equipment, model, scenery and entity BSR
particle modifiers, and the EFP literals in SRO_Client.exe), with their
meshes and textures. The retail Particles.pk2 must match the committed
archive evidence (scripts/build/reference/particle-archive.json).

The layout is one file per effect and one per BMS mesh (#3951), named by
the client's foundation/assets/effect-programs.ts, so one runtime request
carries one effect however far content grows. programs/index.json records
the whole closure for tooling; the runtime never reads it.

===========================================================================
*/
import { loadCharacterActionEffectRows } from "../data/buildSkillDataAsset.mjs";
import {
	avatarWornEffects,
	equipmentAmbientParticles,
	equipmentEnchantSparks,
	equipmentParticleCatalog
} from "../char/equipmentParticles.mjs";
import { readPublishedAssetBytesSync } from "../../lib/publishedAsset.mjs";
import { EXPANDED_BUILD } from "../../lib/expandedBuild.mjs";
import {
	effectProgramHeader,
	EFFECT_PROGRAM_INDEX,
	effectMeshFile,
	effectProgramFile
} from "../../../apps/client-next/src/engine/foundation/assets/effect-programs.ts";
/*
 * Build the authored v1.150 EasyFX data plane used by the browser renderer.
 *
 * This is deliberately resource-driven. skilleffect.txt selects EFP files;
 * JMXVEFF selects its own BMS geometry, DDJ textures, blend state, emission
 * counts and per-frame curves. No effect is recreated with hand-picked CSS or
 * Babylon constants. The binary reader follows the folded CEFStoredEffect_DeserializeTree/CEFStoredEffect_ReadPayload
 * persistence order in parseJmxVisualEffect.mjs; the static mesh reader is shared with the
 * world-resource pipeline.
 */

import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { laterTransformAuras, loadLaterAnimationSources } from "../char/laterAnimationSets.mjs";

import { writeJsonIfChangedSync } from "../shared/jsonOut.mjs";
import { compareText } from "../shared/textOrder.mjs";
import { dataAssetExists, readDataAssetSync } from "../shared/jmxAssetIO.mjs";
import { parseCharacterBsr } from "../char/formats.mjs";
import { parseCompound } from "../world/objects/compound.mjs";
import { qinshiTombBranchFallback } from "../shared/qinshiTomb.mjs";
import { parseJmxBmsStaticMesh, parseJmxResourceBsr } from "../world/objects/formats.mjs";
import { buildGameTree, TEXTDATA_FOLDER } from "../../lib/gameTree.mjs";
import { extractedRoot, gameRoot, normalizeAssetPath, publicRoot, rebuildRoot } from "../world/paths.mjs";
import { collectMeshPaths } from "./effectMeshPaths.mjs";
import { collectJmxEffectTexturePaths, parseJmxVisualEffect } from "./parseJmxVisualEffect.mjs";
import { buildEffectRecordTable } from "../char/parseSkillEffect.mjs";
import { loadCharacterDataRows } from "../char/resolveCharRoster.mjs";
import { parseStructureEffects } from "../char/structureEffects.mjs";
import { isOwnedModel } from "../char/ownedModels.mjs";
import { derivedQuestMarkerPrograms, isDerivedQuestMarkerEffect } from "./questMarkerArt.mjs";
import { azureTexture, ENRAGED_BLAST_EFFECT, ENRAGED_BLAST_SOURCE, enragedBlastProgram } from "./enragedBlastArt.mjs";
import { writeIntoPublicTreeSync } from "../shared/publicWrite.mjs";
import { gameImageTexture } from "../textures/gameImages.mjs";
import { NATIVE_IMAGE_SUFFIX } from "../shared/assetPaths.mjs";

// The archive the effect programs, their meshes and textures come from.
const PARTICLES_ARCHIVE = "Particles";
// Game paths of the native text sources, read in place (#5294).
const SKILL_EFFECT_GAME_PATH = `${TEXTDATA_FOLDER}/skilleffect.txt`;
const ATSTRUCT_EFFECT_GAME_PATH = `${TEXTDATA_FOLDER}/atstructeffect.txt`;
const clientBinaryPath = path.join( gameRoot, "SRO_Client.exe" );
// The effect meshes and textures no client archive ships (splitEffectClosureGaps).
export const EFFECT_CLOSURE_GAP_EVIDENCE = "scripts/build/reference/effect-closure-gaps.json";
// The particle images an effect may name, as the archive files they publish from.
const PARTICLE_IMAGE_SOURCES = /\.(ddj|dds|tga|dat|bmp)$/i;
const publicParticleImageRoot = path.join(
	publicRoot,
	"assets",
	"images",
	"Particles_extracted"
);

/*
================
particleImageIndex

Every Particles.pk2 image, keyed by the normalized relative name it is
published under (.texture), valued by its game path.
================
*/
function particleImageIndex() {
	const out = new Map();
	for ( const gamePath of buildGameTree().files( PARTICLES_ARCHIVE ) ) {
		if ( !PARTICLE_IMAGE_SOURCES.test( gamePath ) ) continue;
		const name = normalizeAssetPath(
			gamePath.slice( PARTICLES_ARCHIVE.length + 1 ).replace( PARTICLE_IMAGE_SOURCES, NATIVE_IMAGE_SUFFIX )
		);
		// A TGA/BMP keeps the plain name over a DDJ of the same stem.
		if ( out.has( name ) && /\.(ddj|dds)$/i.test( gamePath ) ) continue;
		out.set( name, gamePath );
	}
	return out;
}

/*
================
particleIndex

Every Particles game file with the extension, keyed by its normalized
path inside the archive; the value is its game path.
================
*/
function particleIndex( extension ) {
	const out = new Map();
	for ( const gamePath of buildGameTree().files( PARTICLES_ARCHIVE ) ) {
		if ( !gamePath.toLowerCase().endsWith( extension ) ) continue;
		out.set( normalizeAssetPath( gamePath.slice( PARTICLES_ARCHIVE.length + 1 ) ), gamePath );
	}
	return out;
}

/*
================
resolveIndexedFile

The file for a resource name: an exact path, else a unique basename match.
Two basename matches are ambiguous and refused.
================
*/
function resolveIndexedFile( index, resourceName, label ) {
	const exact = index.get( resourceName );
	if ( exact ) return exact;
	if ( resourceName.includes( "/" ) ) return null;
	const suffix = `/${resourceName}`;
	const matches = [ ...index ].filter( ( [key] ) => key.endsWith( suffix ) );
	if ( matches.length > 1 ) {
		throw new Error(
			`[effect-programs] ambiguous ${label} ${resourceName}: ` +
				matches.map( ( [key] ) => key ).join( ", " )
		);
	}
	return matches[0]?.[1] ?? null;
}

/*
================
resolveEffectFiles

Every EFP a resource name can mean: the exact path, else each basename match.
================
*/
function resolveEffectFiles( index, resourceName ) {
	const exact = index.get( resourceName );
	if ( exact ) return [ [ resourceName, exact ] ];
	if ( resourceName.includes( "/" ) ) return [];
	const suffix = `/${resourceName}`;
	return [ ...index ]
		.filter( ( [key] ) => key.endsWith( suffix ) )
		.sort( ( [a], [b] ) => compareText( a, b ) );
}

/*
================
isEmptyArchiveEffect

Whether an effect name means only zero-length archive files. An empty file
fails B1F270's header read exactly as an absent one does, so AFF730 keeps
the reset object and the effect draws nothing: the build publishes it as
native-unavailable. v1.696 ships one (dun/petra_flame_yellow_glow.efp,
0 bytes). Only a zero-length file qualifies; a truncated one still fails
its parse. The BSR parity audit asks the same question of the published list.
================
*/
export function isEmptyArchiveEffect( resourceName, index = particleIndex( ".efp" ) ) {
	const resolved = resolveEffectFiles( index, resourceName );
	return resolved.length > 0 && resolved.every( ( [, source] ) => buildGameTree().read( source ).length === 0 );
}

/*
================
collectNativeExecutableEffectReferences

EFP paths embedded directly in the retail executable: the second native
resource-owner domain beside the active CIDecoSkillRecord table. In v1.150
this finds the six berserk-orb paths CICPlayer uses and the direct
critical-hit literal. Reading the PE keeps the build closed over the actual
retail program instead of a hand-maintained list that could drift.
================
*/
export function collectNativeExecutableEffectReferences( binaryPath = clientBinaryPath ) {
	if ( !fs.existsSync( binaryPath ) ) {
		throw new Error( `[effect-programs] native client binary missing: ${binaryPath}` );
	}
	const bytes = fs.readFileSync( binaryPath );
	const references = new Set();
	const collect = ( text ) => {
		const pattern = /(?<![a-z0-9_.\\/-])(?:[a-z0-9_.-]+[\\/])*[a-z0-9_.-]+\.efp/gi;
		for ( const match of text.matchAll( pattern ) ) {
			references.add( normalizeAssetPath( match[0] ) );
		}
	};
	collect( bytes.toString( "latin1" ) );
	collect( bytes.toString( "utf16le" ) );
	return [ ...references ].sort();
}

/*
================
collectEffectReferences

Every reachable EFP, grouped by the native owner that references it.
================
*/
export function collectEffectReferences() {
	const { table, namedTable } = buildEffectRecordTable( TEXTDATA_FOLDER, SKILL_EFFECT_GAME_PATH );
	const recordReferences = new Set();
	const add = ( value ) => {
		const normalized = normalizeAssetPath( value ?? "" );
		if ( normalized.endsWith( ".efp" ) ) recordReferences.add( normalized );
	};

	// Follow the same reachability join as native: CSkillEffectManager_LoadSkillEffectTextData first filters
	// skillaniset2 rows by Service, CSkillEffectManager_ParseSkillLightRecord constructs enabled records, and
	// GlobalDataManager_FindOrRegisterSkillIdByName joins only resolvable SkillData/built-in names.  A raw scan of
	// every skilleffectset row crosses that ownership boundary and incorrectly
	// promotes disabled/future authoring residue into runtime asset debt.
	for ( const record of [ ...Object.values( table ), ...Object.values( namedTable ) ] ) {
		add( record.defenseEffectPath );
		add( record.damageEffectPath );
		add( record.criticalDamageEffectPath );
		add( record.arrowTrailEffectPath );
		add( record.arrowForceEffectPath );
		for ( const stage of record.authoredStages ?? [] ) {
			add( stage.objectResourcePath );
			add( stage.secondaryObjectPath );
		}
		// 86C440: a stationary skill object (Fire Trap) may be an EFP itself,
		// published through the skillfx manifest's objects table.
		if ( record.objectResource?.kind === "effect" ) add( record.objectResource.path );
	}

	for ( const row of loadCharacterActionEffectRows() ) for ( const resource of row.bloodEffects ) add( resource );
	for ( const rows of Object.values( equipmentParticleCatalog() ) ) for ( const row of rows ) add( row.effectPath );
	// Port-only, not native: the Experimental enchant sparks (equipmentEnchantSparks).
	for ( const rows of Object.values( equipmentEnchantSparks() ) ) for ( const row of rows ) add( row.effectPath );
	// Port-only, not native: the later mall avatars' worn auras (avatarWornEffects).
	for ( const rows of Object.values( avatarWornEffects() ) ) for ( const row of rows ) add( row.effectPath );
	// Port-only (SRO_NASRUN, #4407): the transformation's persistent auras the
	// costume wears (laterAnimationSets.mjs laterTransformAuras).
	for ( const rows of Object.values( laterTransformAuras( loadLaterAnimationSources( extractedRoot ) ) ) ) {
		for ( const row of rows ) add( row.effectPath );
	}
	for ( const modifiers of equipmentAmbientParticles().values() ) {
		for ( const modifier of modifiers ) for ( const entry of modifier.entries ) add( entry.effectPath );
	}
	const nativeExecutableReferences = collectNativeExecutableEffectReferences();
	const modelParticleReferences = collectModelParticleReferences( { ...table, ...namedTable } );
	const sceneryParticleReferences = collectSceneryParticleReferences();
	const dungeonParticleReferences = collectDungeonParticleReferences();
	const entityParticleReferences = collectEntityParticleReferences();
	const structureEffectReferences = collectStructureEffectReferences();
	return {
		references: [
			...new Set( [
				...recordReferences,
				...modelParticleReferences.map( row => row.effectPath ),
				...sceneryParticleReferences.map( row => row.effectPath ),
				...dungeonParticleReferences.map( row => row.effectPath ),
				...entityParticleReferences.map( row => row.effectPath ),
				...structureEffectReferences.map( row => row.effectPath ),
				...nativeExecutableReferences
			] )
		].sort(),
		recordReferences: [ ...recordReferences ].sort(),
		nativeExecutableReferences,
		modelParticleReferences,
		sceneryParticleReferences,
		dungeonParticleReferences,
		entityParticleReferences,
		structureEffectReferences,
		effectRecordCount: Object.keys( table ).length
	};
}

/*
================
collectEntityParticleReferences

Particle references of item-drop, NPC and skill-effect models. Entity
resources are independent producers, not skill-stage aliases; the original
BSR is read even when a stale model manifest omitted its modifier payload.
================
*/
export function collectEntityParticleReferences(
	readManifest = domain => JSON.parse( readPublishedAssetBytesSync( `/assets/${domain}/manifest.json`, publicRoot ) ),
	readModel = readEntityModel
) {
	const references = [];
	for ( const domain of [ "itemdrop", "npc", "skillfx" ] ) {
		const models = new Map(
			Object.entries( readManifest( domain ).models ).map( ( [key, row] ) => [
				row.bsr ?? (key.startsWith( "res/" ) ? key : `res/${key}`),
				row
			] )
		);
		for ( const modelPath of [ ...models.keys() ].sort() ) {
			// An owned GLB has no retail BSR: its row carries what it has
			// (the collar's borrowed chest glow; the egg has none).
			const modifiers = isOwnedModel( domain, modelPath ) ?
				models.get( modelPath ).particleModifiers ?? [] :
				readModel( modelPath ).particleModifiers;
			for (
				const effectPath of [
					...new Set(
						modifiers.flatMap( modifier =>
							modifier.entries.map( entry => normalizeAssetPath( entry.effectPath ) )
						)
					)
				].sort()
			) {
				if ( !effectPath.endsWith( ".efp" ) ) {
					throw Error( `Invalid ${domain} particle reference: ${modelPath}` );
				}
				const selectors = modifiers.filter( modifier =>
					modifier.entries.some( entry => normalizeAssetPath( entry.effectPath ) === effectPath )
				).map( modifier => ({
					kind: modifier.kind,
					stateId: modifier.stateId,
					animationSetName: modifier.animationSetName
				}) );
				references.push( { domain, modelPath, effectPath, selectors } );
			}
		}
	}
	return references;
}

/*
================
readEntityModel

An entity model's particle modifiers. A .bsr is read whole; a .cpd
compound (the tomb flamemaster's shinmu.cpd) is no BSR itself, so its
branch BSRs are read in order and their modifiers joined: the compound
loader (0x00a9b280) loads every branch as its own resource. A branch
v1.150 lacks takes the bake's degree-9 stand-in (qinshiTombBranchFallback),
and an absent branch with no stand-in refuses as the bake does.
================
*/
export function readEntityModel(
	resourcePath,
	readFile = gamePath => readDataAssetSync( gamePath ),
	exists = gamePath => dataAssetExists( gamePath )
) {
	if ( !/\.cpd$/i.test( resourcePath ) ) {
		return parseCharacterBsr( readFile( resourcePath ), resourcePath );
	}
	const particleModifiers = [];
	for ( const branch of parseCompound( readFile( resourcePath ), resourcePath ).branches ) {
		let branchPath = normalizeAssetPath( branch );
		if ( !exists( branchPath ) ) {
			const fallbackPath = qinshiTombBranchFallback( branchPath );
			if ( fallbackPath === null || !exists( fallbackPath ) ) {
				throw new Error( `${resourcePath}: compound branch absent: ${branchPath}` );
			}
			branchPath = fallbackPath;
		}
		particleModifiers.push( ...parseCharacterBsr( readFile( branchPath ), branchPath ).particleModifiers );
	}
	return { particleModifiers };
}

/*
================
collectStructureEffectReferences

atstructeffect.txt, loaded whole at startup (Client_LoadGameDataTables
722E20): each resolvable target's damage-level effects and the particle
modifiers of its stage models (CICATStruct_SetVisualStage loads them).
================
*/
export function collectStructureEffectReferences(
	text = buildGameTree().read( ATSTRUCT_EFFECT_GAME_PATH ).toString( "utf16le" ),
	known = knownCharacter(),
	readModel = resourcePath => parseCharacterBsr( readDataAssetSync( resourcePath ), resourcePath )
) {
	const references = new Map();
	for ( const [codename, target] of parseStructureEffects( text, known ) ) {
		for ( const effects of Object.values( target.levels ) ) {
			for ( const effect of effects ) {
				references.set( codename + "\0" + effect.effectPath, { codename, effectPath: effect.effectPath } );
			}
		}
		for ( const modelPath of Object.values( target.stages ) ) {
			for ( const modifier of readModel( modelPath ).particleModifiers ) {
				for ( const entry of modifier.entries ) {
					const effectPath = normalizeAssetPath( entry.effectPath );
					if ( !effectPath.endsWith( ".efp" ) ) {
						throw Error( `Invalid structure stage particle: ${modelPath}` );
					}
					references.set( codename + "\0" + effectPath, { codename, modelPath, effectPath } );
				}
			}
		}
	}
	return [ ...references.values() ].sort( ( a, b ) =>
		compareText( a.codename, b.codename ) || compareText( a.effectPath, b.effectPath )
	);
}

/*
================
knownCharacter

Whether characterdata defines a codename. The rows are read once here: a
lookup per structure row that reloaded them cost ~1.2 s of every build.
================
*/
function knownCharacter() {
	const codenames = new Set( loadCharacterDataRows( TEXTDATA_FOLDER, { codenamePattern: /./ } ).keys() );
	return codename => codenames.has( codename );
}

/*
================
collectSceneryParticleReferences

Particle references of outdoor placement resources, a separate native
producer from skills. Every compound branch is walked; effect files are
never selected by scenery filename.
================
*/
export function collectSceneryParticleReferences(
	index = JSON.parse( readPublishedAssetBytesSync( "/assets/world/outdoor/object-resources.json", publicRoot ) )
) {
	const references = new Map();
	for ( const root of index.bsr ) {
		for ( const branch of root.branches ?? [ root ] ) {
			const modifiers = branch.modifiers ??
				parseCharacterBsr( readDataAssetSync( branch.sourcePath ), branch.sourcePath );
			for ( const modifier of modifiers.particleModifiers ?? [] ) {
				for ( const entry of modifier.entries ) {
					const effectPath = normalizeAssetPath( entry.effectPath );
					if ( !effectPath.endsWith( ".efp" ) ) throw Error( "Invalid scenery effect reference" );
					references.set( branch.sourcePath + "\0" + effectPath, {
						modelPath: branch.sourcePath,
						effectPath
					} );
				}
			}
		}
	}
	return [ ...references.values() ].sort( ( a, b ) =>
		compareText( a.modelPath, b.modelPath ) || compareText( a.effectPath, b.effectPath )
	);
}

/*
================
collectDungeonParticleReferences

Particle references of the dungeon BSRs listed in dungeon-resources.json:
each room block's own BSR and the objects placed in it (blockObjects:
torches, lamps, sunbeams). Retail plays a placed object's ModDataParticle
like any other scenery (CRTDunBlock_LoadResObject); its programs belong in
the catalog as much as the room's.
================
*/
export function collectDungeonParticleReferences(
	index = JSON.parse( readPublishedAssetBytesSync( "/assets/world/dungeon/dungeon-resources.json", publicRoot ) )
) {
	const references = new Map();
	const branches = [];
	for ( const root of index.navResources?.bsr ?? index.bsr ?? [] ) branches.push( ...(root.branches ?? [ root ]) );
	const placed = new Set();
	for ( const resource of index.resources ?? [] ) {
		for ( const block of resource.presentation?.blocks ?? [] ) {
			for ( const object of block.blockObjects ?? [] ) placed.add( normalizeAssetPath( object.path ) );
		}
	}
	for ( const sourcePath of [ ...placed ].sort() ) {
		if ( !sourcePath.endsWith( ".bsr" ) ) throw Error( "Invalid dungeon object resource: " + sourcePath );
		branches.push( { sourcePath } );
	}
	for ( const branch of branches ) {
		const modifiers = branch.modifiers ??
			parseJmxResourceBsr( readDataAssetSync( branch.sourcePath ), branch.sourcePath )
				.modifiers;
		for ( const modifier of modifiers?.particleModifiers ?? [] ) {
			for ( const entry of modifier.entries ?? [] ) {
				const effectPath = normalizeAssetPath( entry.effectPath );
				if ( !effectPath.endsWith( ".efp" ) ) throw Error( "Invalid dungeon effect reference" );
				references.set( branch.sourcePath + "\0" + effectPath, {
					modelPath: branch.sourcePath,
					effectPath
				} );
			}
		}
	}
	return [ ...references.values() ].sort( ( a, b ) =>
		compareText( a.modelPath, b.modelPath ) || compareText( a.effectPath, b.effectPath )
	);
}

/*
================
collectModelParticleReferences

Particle references of the BSR stages enabled skill records name. A stage
BSR can hold only a skeleton and ModDataParticle, with no mesh and no direct
EFP in skilleffect.txt (SYSTEM_HELPERMARK is one). References are followed
from enabled records, not from every BSR in the extracted tree.
================
*/
export function collectModelParticleReferences(
	table,
	readModel = resourcePath => parseCharacterBsr( readDataAssetSync( resourcePath ), resourcePath )
) {
	const models = new Set();
	for ( const record of Object.values( table ) ) {
		for ( const stage of record.authoredStages ?? [] ) {
			for ( const value of [ stage.objectResourcePath, stage.secondaryObjectPath ] ) {
				const resourcePath = normalizeAssetPath( value ?? "" );
				if ( resourcePath.endsWith( ".bsr" ) ) models.add( resourcePath );
			}
		}
	}
	const references = [];
	for ( const modelPath of [ ...models ].sort() ) {
		const effects = new Set();
		for ( const modifier of readModel( modelPath ).particleModifiers ) {
			for ( const entry of modifier.entries ) {
				const effectPath = normalizeAssetPath( entry.effectPath );
				if ( effectPath.endsWith( ".efp" ) ) effects.add( effectPath );
			}
		}
		for ( const effectPath of [ ...effects ].sort() ) references.push( { modelPath, effectPath } );
	}
	return references;
}

/*
================
effectTextureName

The published name of a DDJ texture reference.
================
*/
function effectTextureName( texturePath ) {
	return normalizeAssetPath( texturePath ).replace( /\.ddj$/i, NATIVE_IMAGE_SUFFIX );
}

/*
================
splitEffectClosureGaps

Port-only, not native: the gap rule exists for variant game roots alone.

Every reachable effect's meshes and textures, checked before anything is
published, so one run names every hole instead of the first. A native
build keeps the full closure mandatory: any hole is fatal. An expanded
(variant) build adds later-client effects, and those clients ship effects
naming files no archive holds (v1.696 skill_ar_cursefire_at6_shot.efp names
textures/beam_r.ddj; neither v1.150, VSRO 1.188 nor v1.696 has it).

Only a file on neverShipped (scripts/build/reference/effect-closure-gaps.json,
each file checked against the three clients' pinned Particles.pk2) may be
absent. An effect whose every missing file is on that list is returned in
gapEffects; the client draws nothing for it, as it does for an
archive-absent EFP. Any other missing file means the extraction is
incomplete, since an archive ships it, and is fatal in either build. So
is a DDJ present without its published image, and an ambiguous mesh name.
================
*/
export function splitEffectClosureGaps(
	{ effectMeshes, effectTextures, hasMesh, hasTexture, hasTextureSource, neverShipped, expanded }
) {
	const gapEffects = {};
	const fatal = [];
	for ( const key of [ ...effectMeshes.keys() ].sort( compareText ) ) {
		const absent = [];
		for ( const mesh of [ ...effectMeshes.get( key ) ].sort( compareText ) ) {
			let present;
			try {
				present = hasMesh( mesh );
			} catch ( error ) {
				fatal.push( `${key}: ${error.message}` );
				continue;
			}
			if ( !present ) absent.push( mesh );
		}
		for ( const texture of [ ...(effectTextures.get( key ) ?? []) ].sort( compareText ) ) {
			if ( hasTexture( texture ) ) continue;
			if ( hasTextureSource( texture ) ) {
				fatal.push( `${key}: ${texture} has its DDJ source but no published image` );
				continue;
			}
			absent.push( texture.replace( /\.texture$/, ".ddj" ) );
		}
		if ( absent.length === 0 ) continue;
		const shipped = absent.filter( ( name ) => !neverShipped.has( name ) );
		if ( expanded && shipped.length === 0 ) {
			gapEffects[key] = absent;
			continue;
		}
		for ( const name of expanded ? shipped : absent ) {
			fatal.push(
				neverShipped.has( name ) ?
					`${key}: ${name} is missing (no archive ships it; only a variant build may publish its effect as unavailable)` :
					`${key}: ${name} is missing from the extracted tree, and an archive ships it`
			);
		}
	}
	return { gapEffects, fatal };
}

/*
================
effectClosureRerunHint

What a contributor fixes when the game tree lacks a file an archive
ships: the game root (it must hold the retail v1.150 archives), or the
variant root (whose later effects come from the VSRO and v1.696 clients).
================
*/
export function effectClosureRerunHint( expanded, root ) {
	if ( !expanded ) {
		return "Point SRO_GAME_ROOT at the retail v1.150 client (its .pk2 archives), then rerun this build.";
	}
	return "Rebuild the variant root with both later clients set, then this build:\n" +
		`  SRO_ALEXANDRIA=1 SRO_VSRO_ROOT=<VSRO 1.188 client> SRO_V1696_ROOT=<v1.696 client> ` +
		`py -3 scripts/variant/build_alexandria_variant.py --variant-root ${root}`;
}

/*
================
compactMesh

The published fields of one decoded mesh.
================
*/
function compactMesh( mesh, key ) {
	return {
		sourcePath: key,
		positions: mesh.positions,
		normals: mesh.normals,
		uvs: mesh.uvs,
		indices: mesh.indices,
		bounds: mesh.bounds
	};
}

/*
================
publicAssetFile

The file under the public root of an /assets/... path.
================
*/
function publicAssetFile( publicPath ) {
	return path.join( publicRoot, ...publicPath.slice( 1 ).split( "/" ) );
}

/*
================
buildEffectProgramsAsset

Build and publish the catalog; see the file banner.
================
*/
export async function buildEffectProgramsAsset() {
	if ( !buildGameTree().files( PARTICLES_ARCHIVE ).length || !buildGameTree().exists( SKILL_EFFECT_GAME_PATH ) ) {
		console.warn( "[effect-programs] source missing - skipping" );
		return { written: false, effects: 0, meshes: 0, textures: 0 };
	}

	const efpIndex = particleIndex( ".efp" );
	const bmsIndex = particleIndex( ".bms" );
	const imageIndex = particleImageIndex();
	const effects = {};
	const ambiguousEffectAliases = {};
	const missingEffects = [];
	const nativeUnavailableEffects = [];
	// The evidence is committed with this checkout; the archive belongs to the game root.
	const archiveEvidence = JSON.parse(
		fs.readFileSync( path.join( rebuildRoot, "scripts/build/reference/particle-archive.json" ), "utf8" )
	);
	if ( archiveEvidence.format !== "sro-particle-archive-v1" ) {
		throw Error( "Particle archive evidence has an unknown format" );
	}
	if (
		createHash( "sha256" ).update( fs.readFileSync( path.join( gameRoot, "Particles.pk2" ) ) ).digest( "hex" ) !==
			archiveEvidence.sha256
	) {
		throw Error(
			`${
				path.join( gameRoot, "Particles.pk2" )
			} is not the v1.150 archive the effect evidence was recorded from (sha256 ${archiveEvidence.sha256}); use the retail v1.150 client`
		);
	}
	const meshNames = new Set();
	const textureNames = new Set();
	// Each effect's own meshes and textures: its file carries only these.
	const effectMeshes = new Map();
	const effectTextures = new Map();

	const reachability = collectEffectReferences();
	for ( const effectName of reachability.references ) {
		// Port-only: a derived quest marker program is no archive file; it
		// is recoloured from its built base below.
		if ( isDerivedQuestMarkerEffect( effectName ) ) continue;
		const resolved = resolveEffectFiles( efpIndex, effectName );
		if ( !resolved.length ) {
			// AFF730 keeps a reset stored object after B1F270 fails its header read.
			// Only archive-proven absence has this contract. Extraction/build misses
			// still fail below; no substitute asset or filename alias is permitted.
			if ( archiveEvidence.absent.includes( effectName ) ) {
				nativeUnavailableEffects.push( effectName );
				continue;
			}
			missingEffects.push( effectName );
			continue;
		}
		if ( resolved.length > 1 ) {
			ambiguousEffectAliases[effectName] = resolved.map( ( [key] ) => key );
		}
		for ( const [resolvedName, source] of resolved ) {
			if ( isEmptyArchiveEffect( resolvedName, efpIndex ) ) {
				nativeUnavailableEffects.push( resolved.length === 1 ? effectName : resolvedName );
				continue;
			}
			const bytes = buildGameTree().read( source );
			const parsed = parseJmxVisualEffect( bytes, source );
			// A unique basename keeps its authored lookup key. Ambiguous basenames
			// remain explicit full-path entries and are published in the alias
			// diagnostics table; choosing one silently would invent archive order.
			const key = resolved.length === 1 ? effectName : resolvedName;
			effects[key] = parsed;
			const ownMeshes = collectMeshPaths( parsed );
			const ownTextures = new Set( [ ...collectJmxEffectTexturePaths( parsed ) ].map( effectTextureName ) );
			effectMeshes.set( key, ownMeshes );
			effectTextures.set( key, ownTextures );
			for ( const mesh of ownMeshes ) meshNames.add( mesh );
			for ( const texture of ownTextures ) textureNames.add( texture );
		}
	}

	// Port-only, custom: the purple and orange quest markers carry their
	// base program's meshes and textures (questMarkerArt.mjs).
	for ( const [key, derived] of Object.entries( derivedQuestMarkerPrograms( reachability.references, effects ) ) ) {
		effects[key] = derived.effect;
		effectMeshes.set( key, new Set( effectMeshes.get( derived.source ) ) );
		effectTextures.set( key, new Set( effectTextures.get( derived.source ) ) );
	}

	// Port-only, custom: the Enraged uniques' azure debuff area
	// (enragedBlastArt.mjs). Its textures are its own, added after the
	// archive closure below, which only knows shipped files.
	const blastSource = effects[ENRAGED_BLAST_SOURCE];
	if ( !blastSource ) throw Error( `[effect-programs] ${ENRAGED_BLAST_SOURCE} was not built` );
	const blast = enragedBlastProgram( blastSource );

	if ( missingEffects.length > 0 ) {
		throw new Error(
			"[effect-programs] runtime-reachable EFP source closure is incomplete:\n" +
				missingEffects.map( ( effectName ) => `  - ${effectName}` ).join( "\n" )
		);
	}

	const ddjIndex = particleIndex( ".ddj" );
	// Committed with the checkout, like the archive evidence above.
	const gapEvidence = JSON.parse(
		fs.readFileSync( path.join( rebuildRoot, EFFECT_CLOSURE_GAP_EVIDENCE ), "utf8" )
	);
	if ( gapEvidence.format !== "sro-effect-closure-gaps-v1" ) {
		throw Error( "Effect closure-gap evidence has an unknown format" );
	}
	const { gapEffects, fatal } = splitEffectClosureGaps( {
		effectMeshes,
		effectTextures,
		hasMesh: ( name ) => resolveIndexedFile( bmsIndex, name, "BMS" ) !== null,
		hasTexture: ( name ) => imageIndex.has( name ),
		hasTextureSource: ( name ) => ddjIndex.has( name.replace( /\.texture$/, ".ddj" ) ),
		neverShipped: new Set( Object.keys( gapEvidence.files ) ),
		expanded: EXPANDED_BUILD
	} );
	if ( fatal.length > 0 ) {
		throw new Error(
			`[effect-programs] runtime-reachable EFP mesh/texture closure is incomplete in ${PARTICLES_ARCHIVE}:\n` +
				fatal.map( ( line ) => `  - ${line}` ).join( "\n" ) + "\n" +
				`Files no archive ships are listed in ${EFFECT_CLOSURE_GAP_EVIDENCE}; the rest come from the ` +
				"game root's Particles.pk2 (VSRO 1.188 and v1.696 for a variant's added effects).\n" +
				effectClosureRerunHint( EXPANDED_BUILD, gameRoot )
		);
	}
	for ( const key of Object.keys( gapEffects ) ) {
		delete effects[key];
		effectMeshes.delete( key );
		effectTextures.delete( key );
	}
	if ( !effects[ENRAGED_BLAST_SOURCE] ) throw Error( `[effect-programs] ${ENRAGED_BLAST_SOURCE} has a closure gap` );
	effects[ENRAGED_BLAST_EFFECT] = blast.effect;
	effectMeshes.set( ENRAGED_BLAST_EFFECT, new Set( effectMeshes.get( ENRAGED_BLAST_SOURCE ) ) );
	effectTextures.set( ENRAGED_BLAST_EFFECT, new Set( Object.keys( blast.textures ) ) );
	meshNames.clear();
	textureNames.clear();
	for ( const own of effectMeshes.values() ) for ( const mesh of own ) meshNames.add( mesh );
	for ( const own of effectTextures.values() ) for ( const texture of own ) textureNames.add( texture );
	if ( Object.keys( gapEffects ).length > 0 ) {
		console.warn(
			`[effect-programs] ${Object.keys( gapEffects ).length} added effect(s) name files no archive ` +
				`ships (${EFFECT_CLOSURE_GAP_EVIDENCE}); published as unavailable: ` +
				Object.keys( gapEffects ).join( ", " )
		);
	}

	const meshes = {};
	for ( const meshName of [ ...meshNames ].sort() ) {
		const source = resolveIndexedFile( bmsIndex, meshName, "BMS" );
		if ( !source ) throw new Error( `[effect-programs] missing BMS ${meshName}` );
		meshes[meshName] = compactMesh(
			parseJmxBmsStaticMesh( buildGameTree().read( source ), source ),
			meshName
		);
	}

	let copiedTextures = 0;
	const textures = {};
	for ( const textureName of [ ...textureNames ].sort() ) {
		const recoloured = blast.textures[textureName];
		const source = imageIndex.get( recoloured ?? textureName );
		if ( !source ) throw new Error( `[effect-programs] no archive image for texture ${textureName}` );
		const target = path.join( publicParticleImageRoot, ...textureName.split( "/" ) );
		const native = gameImageTexture( source );
		const texture = recoloured ? azureTexture( native, textureName ) : native;
		if ( !fs.existsSync( target ) || !fs.readFileSync( target ).equals( texture ) ) {
			writeIntoPublicTreeSync( target, texture );
			copiedTextures += 1;
		}
		textures[textureName] = `/assets/images/Particles_extracted/${textureName}`;
	}

	// One file per effect and per mesh (#3951). The ledger claims what this
	// run writes or keeps; the pack tail retires what it no longer names
	// (the old single programs.json among them).
	const unavailable = { archiveSha256: archiveEvidence.sha256 };
	// Keys fold to lower case on disk: two that fold together, or an effect
	// the archive also proves absent, would overwrite one file silently.
	const written = new Map();
	const claimFile = ( publicPath, key ) => {
		if ( written.has( publicPath ) ) {
			throw new Error( `Effect programs ${written.get( publicPath )} and ${key} share ${publicPath}` );
		}
		written.set( publicPath, key );
		return publicAssetFile( publicPath );
	};
	for ( const key of Object.keys( effects ).sort( compareText ) ) {
		writeJsonIfChangedSync( claimFile( effectProgramFile( key ), key ), {
			...effectProgramHeader(),
			// Nested: the parsed EFP carries its own version field.
			effect: effects[key],
			meshes: [ ...effectMeshes.get( key ) ].sort( compareText ),
			textures: Object.fromEntries(
				[ ...effectTextures.get( key ) ].sort( compareText ).map( name => [ name, textures[name] ] )
			)
		} );
	}
	// AFF730 keeps the reset stored object for an archive-proven absence: its
	// file says so, with the archive evidence, and draws nothing.
	for ( const key of nativeUnavailableEffects ) {
		writeJsonIfChangedSync( claimFile( effectProgramFile( key ), key ), {
			...effectProgramHeader(),
			unavailable
		} );
	}
	// An added effect with a closure gap draws nothing either; its file names
	// the files no source archive held instead of the retail archive's hash.
	for ( const key of Object.keys( gapEffects ).sort( compareText ) ) {
		writeJsonIfChangedSync( claimFile( effectProgramFile( key ), key ), {
			...effectProgramHeader(),
			unavailable: { closureGaps: gapEffects[key] }
		} );
	}
	for ( const name of Object.keys( meshes ) ) {
		writeJsonIfChangedSync( claimFile( effectMeshFile( name ), name ), meshes[name] );
	}
	const outPath = publicAssetFile( EFFECT_PROGRAM_INDEX );
	writeJsonIfChangedSync( outPath, {
		...effectProgramHeader(),
		source:
			"native reachable CIDecoSkillRecord EFP closure including BSR ModDataParticle plus SRO_Client.exe direct EFP literals",
		reachability: {
			effectRecordCount: reachability.effectRecordCount,
			effectRecordReferences: reachability.recordReferences.length,
			modelParticleReferences: reachability.modelParticleReferences,
			sceneryParticleReferences: reachability.sceneryParticleReferences,
			dungeonParticleReferences: reachability.dungeonParticleReferences,
			entityParticleReferences: reachability.entityParticleReferences,
			nativeExecutableReferences: reachability.nativeExecutableReferences
		},
		effects: Object.keys( effects ).sort( compareText ),
		ambiguousEffectAliases,
		missingEffects,
		nativeUnavailable: { ...unavailable, effects: nativeUnavailableEffects },
		// Only a variant with gaps writes the field: a native index keeps its
		// bytes, so its pack and the portrait fingerprint do not move.
		...(Object.keys( gapEffects ).length > 0 ? { closureGaps: { effects: gapEffects } } : {}),
		meshes: Object.keys( meshes ),
		textures
	} );
	console.log(
		`[effect-programs] wrote ${Object.keys( effects ).length} EFP program(s), ` +
			`${Object.keys( meshes ).length} BMS mesh(es), ${Object.keys( textures ).length} texture(s) ` +
			`(${copiedTextures} copied), ${reachability.recordReferences.length} reachable record EFP(s), ` +
			`${reachability.nativeExecutableReferences.length} native literal EFP(s) -> ${
				path.relative( publicRoot, path.dirname( outPath ) )
			}`
	);
	return {
		written: true,
		effects: Object.keys( effects ).length,
		meshes: Object.keys( meshes ).length,
		textures: Object.keys( textures ).length,
		missingEffects: missingEffects.length,
		copiedTextures,
		outPath
	};
}
