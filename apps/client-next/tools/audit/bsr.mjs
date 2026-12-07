/*
===========================================================================

bsr.mjs - original BSR models against their publication (pnpm audit:bsr)

For every model in the itemdrop, npc and skillfx manifests: parses the
v1.150 BSR the publisher read, checks that publication kept its modifier
sets, particle, material and texture modifiers and animation bindings,
and admits every particle effect the models emit through the worker's own
decoder. Effects the original archive lacks must publish as native-empty
and stay empty. Admission is not native pixel equivalence.

--packed reads the packs instead of the loose tree. --verify also runs the
production tests and the native validators. --strict fails on any open
item.

===========================================================================
*/

import fs from "node:fs";
import path from "node:path";
import { UNSELECTABLE_STATE_ID } from "../../../../scripts/build/char/authoredAnimationBindings.mjs";
import { parseCharacterBsr } from "../../../../scripts/build/char/formats.mjs";
import { bakeTables, skillScopedAnimationSets } from "../../../../scripts/build/char/npcResourceBake.mjs";
import { isOwnedModel } from "../../../../scripts/build/char/ownedModels.mjs";
import { entitySource } from "../../../../scripts/build/char/publishEntityBsrModifiers.mjs";
import { isEmptyArchiveEffect } from "../../../../scripts/build/effects/buildEffectPrograms.mjs";
import { npcManifestModels } from "../../../../scripts/build/shared/npcManifest.mjs";
import {
	readEffectCatalogSync,
	readEffectIndexSync,
	readEffectProgramSync
} from "../../../../scripts/lib/effectCatalog.mjs";
import { readPackedAssetBytesSync, readPublishedAssetBytesSync } from "../../../../scripts/lib/publishedAsset.mjs";
import { CLIENT_ROOT, loadClientModule, reportFolder, runCheck, sha256, writeReport } from "./harness.mjs";

const REPORT_FORMAT = "sro-bsr-parity-v1";
const DOMAINS = [ "itemdrop", "npc", "skillfx" ];
// Domains whose models bind authored animation states.
const ANIMATED_DOMAINS = [ "npc", "skillfx" ];
// A modifier of kind 0 is activated by name: its producer needs native closure.
const NAMED_ACTIVATION = 0;
const PARTICLE_ARCHIVE = "../../scripts/build/reference/particle-archive.json";
const NATIVE_EMPTY_BEHAVIOR = "B1F270 reset, failed read; AFF730 retains empty stored object";

// --verify: the production tests, then the native validators.
const VERIFY_TESTS = [
	"tests/architecture/bsr-dependency-audit.test.mjs",
	"tests/runtime/bsr-particle-transform.test.mjs",
	"tests/runtime/deferred-particles.test.mjs",
	"tests/runtime/entity-lod.test.mjs",
	"tests/runtime/animation-dispatch.test.mjs",
	"tests/runtime/blended-modifiers.test.mjs",
	"tests/runtime/authored-animation-bindings.test.mjs",
	"tests/runtime/ground-visual.test.mjs",
	"tests/runtime/model-emission.test.mjs",
	"tests/runtime/entity-material.test.mjs",
	"tests/runtime/scenery-modifiers.test.mjs",
	"tests/runtime/world-material.test.mjs",
	"tests/runtime/character-animation-audio.test.mjs",
	"tests/runtime/character-presentation.test.mjs",
	"tests/runtime/ground-items.test.mjs",
	"tests/runtime/native-unavailable-effects.test.mjs"
];
const NATIVE_NODE_CHECKS = [
	"tools/audit/checks/modifier-keys.mjs",
	"tools/audit/checks/animation-dispatch.mjs",
	"tools/audit/checks/deferred-alpha.mjs",
	"tools/audit/checks/entity-model-publication.mjs"
];
// The one native check that can read the packs too.
const PACK_AWARE_CHECK = "tools/audit/checks/entity-model-publication.mjs";
const TRANSFORM_CHECK = "tools/audit/checks/bsr-transforms.mjs";
// The archive check is a scripts/ module that core/run.py runs (runCheck's
// pythonScriptArgs), named by its absolute path; the native check is the
// client tools' own script.
const NATIVE_PYTHON_CHECKS = [
	path.resolve( CLIENT_ROOT, "..", "..", "scripts", "analysis", "verify_particle_archive.py" ),
	"tools/native/verify-native-bsr.py"
];

const PACKED = process.argv.includes( "--packed" );

/*
================
readAsset
================
*/
function readAsset( url ) {
	return PACKED ? readPackedAssetBytesSync( url ) : readPublishedAssetBytesSync( url );
}

/*
================
same

Publication keeps an original field when both serialize the same.
================
*/
function same( a, b ) {
	return JSON.stringify( a ) === JSON.stringify( b );
}

/*
================
boundSets

The states a bake binds: a compound keeps its skill-scoped sets
(skillScopedAnimationSets) and no bake binds an unselectable state.
================
*/
function boundSets( source, sets, skillStates ) {
	const scoped = /\.cpd$/i.test( source ) ? skillScopedAnimationSets( sets, skillStates ) : sets ?? [];
	return scoped.map( set => ({
		...set,
		states: set.states.filter( state => state.stateId !== UNSELECTABLE_STATE_ID )
	}) );
}

/*
================
modelEntry

The report row for one model's original BSR.
================
*/
function modelEntry( domain, key, source, bsr, digest ) {
	return {
		domain,
		key,
		source,
		sha256: digest,
		ambient: 0,
		selectors: bsr.particleModifiers.map( m => ({
			kind: m.kind,
			stateId: m.stateId,
			set: m.animationSetName,
			entries: m.entries.length
		}) ),
		materials: bsr.materialModifiers.length,
		textures: bsr.textureModifiers.length,
		sounds: bsr.soundModifiers.length,
		animationStates: bsr.animationSets.map( s => ({ name: s.name, states: s.states.map( r => r.stateId ) }) )
	};
}

/*
================
checkBindings

Every bound authored animation state has a binding to its clip, or an
explicit reason it has none.
================
*/
function checkBindings( report, { domain, key, source, row, bsr, skillStates } ) {
	const bindings = row.animationBindings, sets = boundSets( source, bsr.animationSets, skillStates );
	const stateCount = sets.reduce( ( n, s ) => n + s.states.length, 0 );
	if ( !Array.isArray( bindings ) || bindings.length !== stateCount ) {
		report.issues.push( { domain, key, reason: "incomplete authored animation bindings" } );
		return;
	}
	for ( const set of sets ) {
		for ( const state of set.states ) {
			const binding = bindings.find( b => b.set === set.name && b.stateId === state.stateId );
			const unbound = !binding || (state.animationPath && binding.path !== state.animationPath) ||
				(binding.clip !== null && !row.clips.includes( binding.clip )) ||
				(binding.clip === null && !binding.reason);
			if ( unbound ) {
				report.issues.push( {
					domain,
					key,
					reason: "unbound authored animation state",
					set: set.name,
					stateId: state.stateId
				} );
			}
		}
	}
}

/*
================
checkModel

One published model against its original BSR.
================
*/
function checkModel( report, model, admission, effects ) {
	const { domain, key, source, row, bsr, entry } = model;
	if ( !same( row.modifierSets, bsr.modifierSets ) ) {
		report.issues.push( { domain, key, reason: "modifier set inventory missing or changed" } );
	}
	try {
		admission.modelAnimationParticles( row.particleModifiers );
	} catch ( e ) {
		report.issues.push( { domain, key, reason: String( e ) } );
	}
	if ( !same( row.particleModifiers, bsr.particleModifiers ) ) {
		report.issues.push( { domain, key, reason: "original particle payload missing or changed at publication" } );
	}
	try {
		const particles = admission.modelAmbientParticles( bsr.particleModifiers );
		entry.ambient = particles.length;
		for ( const p of particles ) effects.add( p.effectPath );
	} catch ( e ) {
		report.issues.push( { domain, key, reason: String( e ) } );
	}
	if ( ANIMATED_DOMAINS.includes( domain ) ) checkBindings( report, model );
	for ( const selector of entry.selectors ) {
		if ( selector.kind === NAMED_ACTIVATION ) {
			report.open.push( {
				domain,
				key,
				source,
				reason: "named activation producer requires native closure",
				selector
			} );
		}
	}
	for ( const modifier of [ ...bsr.materialModifiers, ...bsr.textureModifiers ] ) {
		if ( modifier.kind === NAMED_ACTIVATION ) {
			report.open.push( {
				domain,
				key,
				source,
				reason: "named material activation producer requires closure",
				kind: modifier.kind,
				stateId: modifier.stateId,
				set: modifier.animationSetName
			} );
		}
	}
	for ( const field of [ "materialModifiers", "textureModifiers" ] ) {
		if ( !same( row[field], bsr[field] ) ) {
			report.issues.push( { domain, key, reason: "original " + field + " missing or changed at publication" } );
		}
	}
}

/*
================
auditModels

Every manifest model of every domain. A port-owned GLB (ownedModels.mjs)
has no retail BSR, so only its ambient effects are collected. The BSR is
the one the publisher reads: a compound's body branch (entitySource).
================
*/
async function auditModels( report, admission, effects ) {
	const parsed = new Map(), skillStates = bakeTables().skillStates;
	for ( const domain of DOMAINS ) {
		const bytes = readAsset( `/assets/${domain}/manifest.json` );
		report.inputs[domain] = sha256( bytes );
		for ( const [key, row] of Object.entries( npcManifestModels( JSON.parse( bytes ) ) ) ) {
			const source = row.bsr ?? (key.startsWith( "res/" ) ? key : `res/${key}`);
			if ( isOwnedModel( domain, source ) ) {
				const particles = admission.modelAmbientParticles( row.particleModifiers ?? [] );
				for ( const p of particles ) effects.add( p.effectPath );
				report.owned.push( { domain, key, source, ambient: particles.length } );
				continue;
			}
			if ( !parsed.has( source ) ) {
				const { buffer, path: bsrPath } = await entitySource( source );
				parsed.set( source, { bsr: parseCharacterBsr( buffer, bsrPath ), digest: sha256( buffer ) } );
			}
			const { bsr, digest } = parsed.get( source );
			const entry = modelEntry( domain, key, source, bsr, digest );
			checkModel( report, { domain, key, source, row, bsr, entry, skillStates }, admission, effects );
			report.models.push( entry );
		}
	}
}

/*
================
compileEffect

One effect through the worker's own parse and compile.
================
*/
function compileEffect( decoder, resource ) {
	const { bytes, meshes } = readEffectProgramSync( resource );
	return decoder.model( decoder.program( bytes ), meshes, resource );
}

/*
================
auditEffects

Every effect a model emits, plus every effect the published reachability
names for an entity, compiled with its textures read.
================
*/
function auditEffects( report, decoder, programs, effects ) {
	const all = new Set( [
		...effects,
		...programs.reachability.entityParticleReferences.map( row => row.effectPath )
	] );
	for ( const resource of [ ...all ].sort() ) {
		const entry = { resource, ambient: effects.has( resource ) };
		try {
			const { model, imagePaths } = compileEffect( decoder, resource );
			for ( const url of imagePaths ) readAsset( url );
			entry.primitives = model.primitives.length;
			entry.images = imagePaths.length;
		} catch ( e ) {
			entry.error = String( e );
			report.issues.push( { resource, reason: entry.error } );
		}
		report.effects.push( entry );
	}
}

/*
================
auditNativeEmpty

The builder's rule (buildEffectPrograms.mjs): an effect the build
references whose files the archive certificate proves absent, or whose
archive files are all zero-length (isEmptyArchiveEffect), publishes as
native-empty, and it must compile to nothing. An absent effect the build
does not reference publishes nothing at all: the cap-110 expansion's
system_hwan2_* effects on a native shard (#4466).
================
*/
function auditNativeEmpty( report, decoder, programs ) {
	const archive = JSON.parse( fs.readFileSync( path.join( CLIENT_ROOT, PARTICLE_ARCHIVE ), "utf8" ) );
	const published = programs.nativeUnavailable?.effects ?? [];
	const drifted = programs.nativeUnavailable?.archiveSha256 !== archive.sha256 ||
		published.some( name => !archive.absent.includes( name ) && !isEmptyArchiveEffect( name ) ) ||
		archive.absent.some( name => programs.effects.includes( name ) );
	if ( drifted ) {
		report.issues.push( {
			reason: "published native-empty resource list differs from original archive certificate"
		} );
	}
	for ( const resource of published ) {
		try {
			const { model, imagePaths } = compileEffect( decoder, resource );
			if ( model.nodes.length || model.primitives.length || imagePaths.length ) {
				throw Error( "Absent native resource produced a visual" );
			}
		} catch ( e ) {
			report.issues.push( { resource, reason: String( e ) } );
		}
	}
	report.nativeUnavailable = {
		archiveSha256: archive.sha256,
		effects: archive.absent,
		behavior: NATIVE_EMPTY_BEHAVIOR
	};
}

/*
================
verify

The production tests, the native Node checks, the particle transform
check and the native Python validators, each logged into the report
folder.
================
*/
function verify( report, folder ) {
	const tests = runCheck( { args: [ "--test", ...VERIFY_TESTS ], folder, log: "tests.log" } );
	report.tests = { command: tests.command, exit: tests.exit, error: tests.error };
	if ( tests.exit !== 0 ) report.issues.push( { reason: "production-path verification failed" } );
	report.nativeChecks = [];
	for ( const script of NATIVE_NODE_CHECKS ) {
		const args = script === PACK_AWARE_CHECK && PACKED ? [ script, "--packed" ] : [ script ];
		const result = runCheck( { args, folder, log: path.basename( script ) + ".log" } );
		report.nativeChecks.push( { script, exit: result.exit, error: result.error } );
		if ( result.exit !== 0 ) report.issues.push( { reason: "production/native verification failed", script } );
	}
	const transforms = runCheck( { args: [ TRANSFORM_CHECK ], folder, log: "transforms-native.log" } );
	report.nativeChecks.push( { script: TRANSFORM_CHECK, exit: transforms.exit, error: transforms.error } );
	if ( transforms.exit !== 0 ) report.issues.push( { reason: "original particle transform verification failed" } );
	for ( const script of NATIVE_PYTHON_CHECKS ) {
		const result = runCheck( { python: true, args: [ script ], folder, log: path.basename( script ) + ".log" } );
		const named = path.relative( CLIENT_ROOT, path.resolve( CLIENT_ROOT, script ) ).split( path.sep ).join( "/" );
		report.nativeChecks.push( { script: named, exit: result.exit, error: result.error } );
		if ( result.exit !== 0 ) {
			report.issues.push( { reason: "original archive/machine verification failed", script: named } );
		}
	}
}

/*
================
main
================
*/
async function main() {
	const folder = reportFolder( "bsr-parity" );
	const admission = {
		...await loadClientModule( "src/engine/foundation/animation/model-emission.ts" ),
		...await loadClientModule( "src/engine/foundation/animation/animation-emission.ts" )
	};
	const { createEffectDecoder } = await loadClientModule( "src/engine/runtime/assets/worker/effects/effects.ts" );
	const decoder = createEffectDecoder(), programs = readEffectIndexSync();
	const report = {
		format: REPORT_FORMAT,
		qualification:
			"v1.150 original BSR -> published metadata -> production decoder; admission is not native pixel equivalence",
		// Every effect, mesh and texture of the closure, not only its index.
		inputs: { programs: sha256( JSON.stringify( readEffectCatalogSync() ) ) },
		models: [],
		owned: [],
		effects: [],
		issues: [],
		open: [],
		tests: null
	};
	const effects = new Set();
	await auditModels( report, admission, effects );
	auditEffects( report, decoder, programs, effects );
	auditNativeEmpty( report, decoder, programs );
	if ( process.argv.includes( "--verify" ) ) verify( report, folder );
	const destination = writeReport( folder, report );
	console.log(
		JSON.stringify(
			{
				models: report.models.length,
				owned: report.owned.length,
				ambientModels: report.models.filter( r => r.ambient ).length,
				ambientEffects: effects.size,
				issues: report.issues.length,
				open: report.open.length,
				tests: report.tests?.exit,
				report: destination
			},
			null,
			2
		)
	);
	if ( report.issues.length || process.argv.includes( "--strict" ) && report.open.length ) process.exitCode = 1;
}

await main();
