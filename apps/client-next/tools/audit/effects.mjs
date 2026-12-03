/*
===========================================================================

effects.mjs - census of the published skill effect catalog (pnpm audit:vfx)

Decodes every published effect record through the worker's own decoder,
counts its stages by action, move and script, flags the stage branches no
runtime lane has reviewed, and admits every resource the records name (an
.efp program with its textures, a model from the skillfx manifest, or the
equipped weapon). Admission is not a visual parity claim: runtime
semantics and native pixels need their own tests.

--strict fails while any stage issue, resource failure or non-default
native control field remains.

===========================================================================
*/

import fs from "node:fs";
import path from "node:path";
import { readEffectCatalogSync, readEffectProgramSync } from "../../../../scripts/lib/effectCatalog.mjs";
import { publishedAssetExistsSync, readPublishedAssetBytesSync } from "../../../../scripts/lib/publishedAsset.mjs";
import { effectRecordAlias } from "../../src/engine/foundation/animation/effect-record-alias.ts";
import { CLIENT_ROOT, loadClientModule, reportFolder, sha256, writeReport } from "./harness.mjs";

const REPORT_FORMAT = "sro-effect-coverage-v1";
const PROGRESS_EVERY = 250;

// The source files whose digests key the report: the decoder and every
// runtime owner of a stage's behaviour.
const DECODER_SOURCE = "runtime/assets/worker/effects/effects.ts";
const STAGE_SOURCES = [
	DECODER_SOURCE,
	"runtime/characters/effects/effects.ts",
	"runtime/renderer/characters/characters.ts",
	"foundation/animation/effect-script.ts",
	"foundation/animation/moving-stage.ts",
	"foundation/animation/hawk.ts",
	"runtime/characters/damage-feedback.ts",
	"contracts/effects.ts"
];

// Authored stage fields whose non-default values have no reviewed runtime
// meaning yet.
const CONTROL_FIELDS = [ "id", "attach", "trade", "kill", "scale", "rotate", "fadeInMs", "fadeOutMs" ];

// Actions whose lane already dispatches more than one instance.
const MULTI_INSTANCE_ACTIONS = [ "AT_SOURCE", "AT_TARGET", "AT_MOV_1TAR", "AT_MOV_SPLASH", "AT_MOV_OPTION" ];

// The resource name an equipped-weapon stage uses instead of a file.
const WEAPON_RESOURCE = "weapon";

/*
================
readPublished

A published file by its path under /assets/, loose or packed (the reader
owns where).
================
*/
function readPublished( relative ) {
	return readPublishedAssetBytesSync( "/assets/" + relative );
}

/*
================
bump
================
*/
function bump( counts, key ) {
	counts[key] = (counts[key] ?? 0) + 1;
}

/*
================
auditStages

Counts every stage of every record and collects the resources the stages
name. An alias (effect-record-alias.ts) draws through its original's
record, so it is audited there, once.
================
*/
function auditStages( report, catalog, records, resources ) {
	const scripted = new Set();
	for ( const [id, record] of Object.entries( catalog ) ) {
		if ( effectRecordAlias( records[id] ) !== undefined ) {
			report.aliases++;
			continue;
		}
		for ( let index = 0; index < record.stages.length; index++ ) {
			const stage = record.stages[index], raw = records[id].authoredStages[index];
			report.stages++;
			bump( report.actions, stage.action );
			bump( report.moves, stage.move );
			bump( report.scripts, stage.scripts[0] ?? "NONE" );
			if ( stage.scripts.length ) scripted.add( id );
			for ( const field of CONTROL_FIELDS ) {
				if ( raw[field] !== null && raw[field] !== undefined && raw[field] !== 0 ) {
					bump( report.nonDefaultFields, field );
				}
			}
			if ( raw.damageTypes?.length ) bump( report.nonDefaultFields, "damageTypes" );
			if ( raw.actionOptions?.enabled ) bump( report.nonDefaultFields, "actionOptions.enabled" );
			const reasons = [];
			if ( stage.script.kind === "unsupported" ) reasons.push( "script:" + stage.script.operation );
			if ( stage.count !== 1 && !MULTI_INSTANCE_ACTIONS.includes( stage.action ) ) {
				reasons.push( "multi-instance dispatch requires lane review" );
			}
			if ( reasons.length ) {
				report.stageIssues.push( {
					id,
					index,
					phase: stage.phase,
					event: stage.startEvent,
					resource: stage.resource,
					reasons
				} );
			}
			for ( const resource of [ stage.resource, stage.arrivalResource ] ) {
				if ( resource ) resources.add( resource );
			}
		}
	}
	for ( const record of Object.values( catalog ) ) {
		for ( const resource of [ ...(record.arrowEffects ?? []), record.damageEffect ] ) {
			if ( resource ) resources.add( resource );
		}
	}
	report.scriptedRecords = [ ...scripted ].sort( ( a, b ) => Number( a ) - Number( b ) );
}

/*
================
admitResource

How the runtime would load one resource, or a thrown reason it cannot.
================
*/
function admitResource( resource, decoder, manifest ) {
	if ( resource === WEAPON_RESOURCE ) {
		const references = Object.keys( manifest.weapons ?? {} ).length;
		if ( !references ) throw Error( "No equipped weapon resource mappings" );
		return { kind: "equipped-weapon", references };
	}
	if ( resource.endsWith( ".efp" ) ) {
		const { bytes, meshes } = readEffectProgramSync( resource );
		const { model, imagePaths } = decoder.model( decoder.program( bytes ), meshes, resource );
		const missing = imagePaths.filter( p => !publishedAssetExistsSync( p ) );
		if ( missing.length ) throw Error( "Missing textures: " + missing.join( "," ) );
		return { kind: "efp", primitives: model.primitives.length, images: imagePaths.length };
	}
	const model = manifest.models[resource];
	if ( model ) {
		if ( !publishedAssetExistsSync( model.glb ) ) throw Error( "Published model file missing" );
		return { kind: "model-manifest", path: model.glb };
	}
	throw Error( "No model/resource handler" );
}

/*
================
main
================
*/
async function main() {
	const folder = reportFolder( "effect-coverage" );
	const { createEffectDecoder } = await loadClientModule( "src/engine/" + DECODER_SOURCE );
	const recordBytes = readPublished( "skill/effectRecords.json" );
	const manifest = JSON.parse( readPublished( "skillfx/manifest.json" ) );
	const decoder = createEffectDecoder(), records = JSON.parse( recordBytes ), catalog = decoder.decode( recordBytes );
	const report = {
		format: REPORT_FORMAT,
		qualification: "catalog admission inventory; runtime semantics and native pixels require independent tests",
		inputs: {
			records: sha256( recordBytes ),
			// Every effect, mesh and texture of the closure, not only its index.
			programs: sha256( JSON.stringify( readEffectCatalogSync() ) )
		},
		records: Object.keys( records ).length,
		aliases: 0,
		stages: 0,
		actions: {},
		moves: {},
		scripts: {},
		nonDefaultFields: {},
		scriptedRecords: [],
		stageIssues: [],
		resources: [],
		programFailures: []
	};
	for ( const file of STAGE_SOURCES ) {
		report.inputs[file] = sha256( fs.readFileSync( path.join( CLIENT_ROOT, "src/engine", file ) ) );
	}
	const resources = new Set();
	auditStages( report, catalog, records, resources );
	for ( const resource of Object.values( manifest.weapons ?? {} ) ) resources.add( resource );
	for ( const resource of [ ...resources ].sort() ) {
		const row = { resource, admission: null };
		try {
			row.admission = admitResource( resource, decoder, manifest );
		} catch ( error ) {
			row.error = String( error );
			report.programFailures.push( { resource, error: row.error } );
		}
		report.resources.push( row );
		if ( report.resources.length % PROGRESS_EVERY === 0 ) {
			console.log( "Audited " + report.resources.length + "/" + resources.size + " resources" );
		}
	}
	const destination = writeReport( folder, report );
	console.log(
		JSON.stringify(
			{
				records: report.records,
				aliases: report.aliases,
				stages: report.stages,
				scriptedRecords: report.scriptedRecords.length,
				knownStageIssues: report.stageIssues.length,
				resources: resources.size,
				resourceFailures: report.programFailures.length,
				report: destination
			},
			null,
			2
		)
	);
	const blocked = report.stageIssues.length || report.programFailures.length ||
		Object.keys( report.nonDefaultFields ).length;
	if ( process.argv.includes( "--strict" ) && blocked ) {
		console.error(
			"VFX acceptance blocked: unresolved stage branches and native control-field semantics remain. Resource admission is not whole-game visual fidelity."
		);
		process.exitCode = 1;
	}
}

await main();
