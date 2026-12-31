/*
===========================================================================

audio.mjs - census of which runtime code produces each sound (pnpm audit:audio)

Classifies every row of the native sound table by the lane that can play it
(UI handle, native item-category selector, animation cue, literal call) and
records what is missing. It is a producer census, not a WAV-count parity
claim: native edges it cannot see stay open rather than being assumed.

The client check runs it as audit:audio. --verify also runs the production
audio tests and the native validator; --strict fails on any open item.

===========================================================================
*/
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { isMainScript, listFiles } from "../../../../scripts/lib/fsUtils.mjs";
import { gameRoot } from "../../../../scripts/build/world/paths.mjs";
import { readEffectCatalogSync } from "../../../../scripts/lib/effectCatalog.mjs";
import {
	publishedAssetExistsSync,
	readPackManifestSync,
	readPublishedAssetBytesSync
} from "../../../../scripts/lib/publishedAsset.mjs";
import { EFFECT_PROGRAM_INDEX } from "../../src/engine/foundation/assets/effect-programs.ts";
import { itemSoundCatalogCurrent } from "../generate/item-sounds.mjs";
import { CLIENT_ROOT, loadClientModule, reportFolder, runCheck, sha256, writeReport } from "./harness.mjs";

// A published sound resource, as the authored data names one.
const SOUND_FILE = /\.(wav|mp3|ogg)$/i;
const SOUND_HANDLE = /^(SND_|VOC_)/i;
// A backslash can hide part of a candidate in a Unicode or hex escape.
const POSSIBLE_SOUND = new RegExp(
	[ SOUND_HANDLE.source.slice( 1 ), SOUND_FILE.source.slice( 0, -1 ), "\\\\" ].join( "|" ),
	"i"
);
const NATIVE_SURFACE = "../../scripts/build/reference/native-audio-surface.json";
const ITEM_SELECTOR_CASES = "tests/fixtures/native/item-sound-selector-cases.json";
// Every item type id the native selector is asked about.
const ITEM_TID_COUNT = 65536;
// Native call sites a production regression test covers once --verify passes.
const CLOSED_INVENTORY_SITES = [
	"0x75754b",
	"0x7576e2",
	"0x7577c8",
	"0x75791c",
	"0x757f06",
	"0x7578f2",
	"0x759195",
	"0x758038"
];
// The production closure tests --verify runs.
const AUDIO_TESTS = [
	"tests/runtime/item-sound-events.test.mjs",
	"tests/runtime/ui-sound-events.test.mjs",
	"tests/runtime/sound-presentation.test.mjs",
	"tests/runtime/character-animation-audio.test.mjs",
	"tests/runtime/environment-audio.test.mjs",
	"tests/runtime/runtime-failures.test.mjs",
	"tests/runtime/shop.test.mjs",
	"tests/architecture/audio-parity-audit.test.mjs"
];
const NATIVE_VALIDATOR = "tools/native/verify-native-audio.py";
const REPORT_FOLDER = "audio-parity";
// Repository files, relative to the client app.
const read = p => fs.readFileSync( path.resolve( CLIENT_ROOT, p ) );
const json = p => JSON.parse( read( p ) );
// Published files, by public path, loose or packed: the reader owns where
// they live. Report inputs are keyed by public path, never a machine path.
const published = p => readPublishedAssetBytesSync( p );
const norm = s => s.replaceAll( "\\", "/" ).toUpperCase();

/*
================
sourceSoundCandidates

Parses executable syntax, never comments, documentation, test fixtures or
the old client/WIP lane. Even an executable literal is a candidate, not a
behavioural proof.
================
*/
export function sourceSoundCandidates( source, file ) {
	if ( !POSSIBLE_SOUND.test( source ) ) return [];
	const tree = ts.createSourceFile( file, source, ts.ScriptTarget.Latest, true ), out = [];
	function visit( n ) {
		if ( ts.isStringLiteralLike( n ) && (SOUND_HANDLE.test( n.text ) || SOUND_FILE.test( n.text )) ) {
			// The producing shapes the runtime actually uses: a call argument
			// (play('SND_X')), a value returned to the caller (the worker
			// owners return their cue arrays), or a played file path. A bare
			// literal in a dead dictionary is none of these and stays a
			// non-producer.
			// The call search never stops early: an object literal passed to a
			// call (the publish of a cue handle) is a call-position producer
			// however deep it sits. The return search only climbs the pure
			// wrapping shapes, so a dead dictionary entry stays a non-producer.
			const wrapping = [
				ts.isArrayLiteralExpression,
				ts.isConditionalExpression,
				ts.isParenthesizedExpression,
				ts.isAsExpression,
				ts.isVariableDeclaration,
				ts.isVariableStatement,
				ts.isExpressionStatement,
				ts.isBlock,
				ts.isIfStatement
			];
			let owner = n.parent, call = null, returned = false, assigned = false;
			for ( let at = owner; at && !ts.isSourceFile( at ); at = at.parent ) {
				if ( ts.isCallExpression( at ) ) {
					call = at.expression.getText( tree );
					break;
				}
			}
			for ( let at = owner; at && !ts.isSourceFile( at ); at = at.parent ) {
				if ( ts.isReturnStatement( at ) ) {
					returned = true;
					break;
				}
				if ( ts.isVariableDeclaration( at ) ) assigned = true;
				if ( !wrapping.some( is => is( at ) ) ) break;
			}
			out.push( {
				value: norm( n.text ),
				file,
				line: tree.getLineAndCharacterOfPosition( n.getStart() ).line + 1,
				call,
				returned,
				assigned,
				wav: SOUND_FILE.test( n.text )
			} );
		}
		ts.forEachChild( n, visit );
	}
	visit( tree );
	return out;
}
/*
================
classifySoundRow

Assigns one native sound row to the lane that can produce it and lists
the reasons it is not yet proven reachable.
================
*/
export function classifySoundRow( row, { itemCategories, uiHandles, animationCues, sourceCandidates } ) {
	const object = norm( row.object ), handle = norm( row.handle ), reasons = [];
	let lane = "unclassified";
	const fileName = norm( row.fileName ?? "" );
	const produced = sourceCandidates.some( c =>
		c.file.includes( "/runtime/" ) &&
		(((c.call || c.returned || c.assigned) && c.value === handle) ||
			(c.wav && fileName && c.value.endsWith( "/" + fileName )))
	);
	if ( object === "UI" ) {
		lane = "ui";
		if ( !uiHandles.has( handle ) ) reasons.push( "missing-production-catalog" );
		if ( !produced ) {
			reasons.push( "no-literal-production-producer" );
		}
	} else if ( object === "ITEM" && [ "SND_EQUIP", "SND_DROPITEM" ].includes( handle ) ) {
		lane = "item-category";
		if ( !itemCategories.has( row.event1 ) ) reasons.push( "unreachable-by-native-tid-selector" );
	} else if ( animationCues.has( handle ) ) lane = "animation-candidate";
	else if ( produced ) {
		lane = "literal-candidate";
	} else reasons.push( "no-discovered-animation-or-literal-producer" );
	if ( !row.publicPath ) reasons.push( row.folder === "-" ? "native-placeholder" : "unresolved-asset" );
	return { lane, reasons };
}
/*
================
soundResources

Every sound file value in a parsed data file, with its key path:
[{ file, location, value }]. The path is joined only for a sound value:
the effect closure alone is millions of nodes (#4337).
================
*/
export function soundResources( value, file ) {
	const found = [], keys = [];
	function visit( node ) {
		if ( typeof node === "string" ) {
			if ( SOUND_FILE.test( node ) ) {
				found.push( {
					file,
					location: keys.map( k => "/" + k ).join( "" ),
					value: node
				} );
			}
		} else if ( node && typeof node === "object" ) {
			for ( const key of Object.keys( node ) ) {
				keys.push( key );
				visit( node[key] );
				keys.pop();
			}
		}
	}
	visit( value );
	return found;
}

/*
================
audit

Runs the census over the native sound table. With verify it also executes
the production audio closure tests and the native validator against
SRO_Client.exe, and records a regression if either fails.
================
*/
export async function audit(
	{
		verify = false,
		assetExists = p => publishedAssetExistsSync( p ),
		sourceRead = p => fs.readFileSync( p, "utf8" )
	} = {}
) {
	const native = json( NATIVE_SURFACE ), oracle = json( ITEM_SELECTOR_CASES );
	const catalogBytes = published( "/assets/audio/effectsound.json" ),
		catalog = JSON.parse( catalogBytes ),
		animation = JSON.parse( published( "/assets/anim/manifest.json" ) );
	const { createUiSoundCatalog } = await loadClientModule( "src/engine/foundation/ui/sound-catalog.ts" );
	const { itemSoundCategory } = await loadClientModule( "src/engine/foundation/audio/item-sounds.ts" );
	const sourceCandidates = [], inputs = {}, issues = [];
	const ownership = json( "src/engine/ownership.json" );
	function owned( file ) {
		const seen = new Set();
		while ( file !== ownership.root ) {
			if ( seen.has( file ) || !ownership.modules[file] ) return false;
			seen.add( file );
			file = ownership.modules[file];
		}
		return true;
	}
	for ( const file of await listFiles( path.join( CLIENT_ROOT, "src/engine" ), { extensions: [ ".ts" ] } ) ) {
		const relative = path.relative( CLIENT_ROOT, file ).replaceAll( "\\", "/" );
		if ( relative.includes( "/runtime/" ) && !owned( relative ) ) continue;
		const text = sourceRead( file );
		inputs[relative] = sha256( text );
		sourceCandidates.push( ...sourceSoundCandidates( text, relative ) );
	}
	const itemCategories = new Set();
	for ( let tid = 0; tid < ITEM_TID_COUNT; tid++ ) {
		const label = itemSoundCategory( tid );
		if ( label ) itemCategories.add( label );
	}
	const expected = new Map(
		Object.entries( oracle.categories ).flatMap( ( [k, ids] ) => ids.map( id => [ id, k ] ) )
	);
	for ( let tid = 0; tid < ITEM_TID_COUNT; tid++ ) {
		if ( itemSoundCategory( tid ) !== (expected.get( tid ) ?? "") ) {
			issues.push( { kind: "native-selector-mismatch", tid } );
			break;
		}
	}
	if ( oracle.candidateSha256 !== inputs["src/engine/foundation/audio/item-sounds.ts"] ) {
		issues.push( { kind: "native-selector-evidence-stale" } );
	}
	if (
		!itemSoundCatalogCurrent(
			sourceRead( path.join( CLIENT_ROOT, "src/engine/foundation/audio/item-sound-catalog.ts" ) ),
			catalogBytes
		)
	) issues.push( { kind: "item-catalog-drift" } );
	const animationCues = new Set(), animationOccurrences = [];
	for ( const [model, clips] of Object.entries( animation.models ) ) {
		for ( const [clip, data] of Object.entries( clips ) ) {
			for ( const event of data.soundEvents ?? [] ) {
				const handle = norm( event.cue );
				animationCues.add( handle );
				animationOccurrences.push( { model, clip, handle, cursorMs: event.cursorMs } );
			}
		}
	}
	const uiHandles = new Set( Object.keys( createUiSoundCatalog() ) );
	const rows = catalog.rules.map( row => ({
		id: row.id,
		key: [ row.object, row.handle, row.skillId, row.event1, row.event2, row.event3 ].join( ":" ),
		path: row.publicPath ?? null,
		...classifySoundRow( row, { itemCategories, uiHandles, animationCues, sourceCandidates } )
	}) );
	const missingAssets = [];
	for ( const p of new Set( catalog.rules.map( r => r.publicPath ).filter( Boolean ) ) ) {
		if ( !assetExists( p ) ) missingAssets.push( p );
	}
	if ( missingAssets.length ) issues.push( { kind: "missing-published-assets", paths: missingAssets } );
	// Record each authored direct/script path, without promoting asset admission to
	// producer closure. Includes EFP sound programs, effect stages and environment/BGM.
	const resources = [];
	for (
		const file of [
			"/assets/skill/effectRecords.json",
			EFFECT_PROGRAM_INDEX,
			"/assets/audio/effectenvsnd.json",
			"/assets/audio/skilleffectsound.json",
			"/assets/audio/catalog.json"
		]
	) {
		// The effect programs are one file per effect: walk the whole closure,
		// as the value the reader already parsed (no text round trip).
		const catalogValue = file === EFFECT_PROGRAM_INDEX ? readEffectCatalogSync() : undefined;
		const bytes = catalogValue ? Buffer.from( JSON.stringify( catalogValue ) ) : published( file );
		inputs[file] = sha256( bytes );
		for ( const found of soundResources( catalogValue ?? JSON.parse( bytes ), file ) ) resources.push( found );
	}
	const nativeSites = native.strings.map( s => ({
		value: s.value,
		va: s.va,
		codeReferences: s.codeReferences,
		dataReferences: s.dataReferences,
		productionCandidates: sourceCandidates.filter( c =>
			c.value === norm( s.value ) || c.value.endsWith( "/" + norm( s.value ).split( "/" ).at( -1 ) )
		),
		status: "requires-callsite-and-branch-review"
	}) );
	const closed = new Set( CLOSED_INVENTORY_SITES ),
		nativeCallsites = nativeSites.flatMap( s =>
			s.codeReferences.map( r => ({
				handle: s.value,
				...r,
				status: closed.has( r.va ) ? "declared-regression-not-run" : "unresolved-or-separately-evidenced"
			}) )
		);
	const pack = readPackManifestSync(),
		packed = new Set( pack.assets.map( r => r.path ) );
	const directFiles = native.strings.filter( s => /^prim[\\/]snd[\\/].+\.wav$/i.test( s.value ) ).map( s => {
		const publicPath = "/assets/audio/sfx/" + s.value.replaceAll( "\\", "/" ).toLowerCase();
		return {
			native: s.value,
			literalVa: s.va,
			publicPath,
			published: assetExists( publicPath ),
			packed: packed.has( publicPath )
		};
	} );
	for ( const row of directFiles ) {
		if ( !row.published || !row.packed ) issues.push( { kind: "direct-sound-resource-gap", ...row } );
	}
	const brokenResourcePaths = [
		...new Set( resources.map( r => r.value ).filter( p => p.startsWith( "/assets/audio/" ) ) )
	].filter( p => !assetExists( p ) );
	if ( brokenResourcePaths.length ) {
		issues.push( { kind: "authored-resource-sound-gap", paths: brokenResourcePaths } );
	}
	// Closure tests execute the actual production modules. A manifest, source
	// literal, no-op callback or matching filename cannot turn this check green.
	let verification = { executed: false };
	if ( verify ) {
		const folder = reportFolder( REPORT_FOLDER );
		const run = runCheck( { args: [ "--test", ...AUDIO_TESTS ] } );
		const nativeRun = runCheck( {
			python: true,
			args: [
				NATIVE_VALIDATOR,
				"--binary",
				path.join( gameRoot, "SRO_Client.exe" ),
				"--output",
				path.join( folder, "native-validation.json" )
			]
		} );
		verification = {
			executed: true,
			exitCode: run.exit,
			nativeExitCode: nativeRun.exit,
			log: run.output + "\n" + nativeRun.output
		};
		if ( run.exit !== 0 ) issues.push( { kind: "production-regression-failed" } );
		if ( nativeRun.exit !== 0 ) {
			issues.push( { kind: "native-machine-validation-failed", error: nativeRun.error } );
		}
		if ( run.exit === 0 && nativeRun.exit === 0 ) {
			for ( const row of nativeCallsites ) {
				if ( closed.has( row.va ) ) row.status = "production-regression-covered";
			}
		}
	}
	return {
		schema: "sro-audio-parity-audit-v1",
		qualification:
			"Exhaustive inventory of the supplied native reference export and shipped audio/animation/effect catalogs; not whole-program equivalence. Dynamic dispatch and unclassified call sites prevent parity acceptance.",
		binarySha256: native.binarySha256,
		inputs: {
			...inputs,
			catalog: sha256( catalogBytes ),
			nativeSurface: sha256( read( NATIVE_SURFACE ) )
		},
		nativeSites,
		nativeCallsites,
		ownerReferences: native.ownerReferences,
		rows,
		animationOccurrences,
		resources,
		directFiles,
		sourceCandidates,
		verification,
		issues,
		open: {
			nativeCallsites: nativeCallsites.filter( s => s.status !== "production-regression-covered" ).length,
			managerReferencesRequireReview: native.ownerReferences.length,
			resourceProducerReview: resources.length,
			unclassifiedRules: rows.filter( r => r.reasons.length ).length
		},
		summary: {
			catalogRows: rows.length,
			nativeStrings: nativeSites.length,
			nativeCallsites: nativeCallsites.length,
			managerReferences: native.ownerReferences.length,
			itemCategories: itemCategories.size,
			animationOccurrences: animationOccurrences.length,
			resourceReferences: resources.length,
			issues: issues.length
		}
	};
}
/*
================
main
================
*/
async function main() {
	const report = await audit( { verify: process.argv.includes( "--verify" ) } );
	const folder = reportFolder( REPORT_FOLDER );
	const destination = writeReport( folder, report );
	if ( report.verification.executed ) fs.writeFileSync( path.join( folder, "tests.log" ), report.verification.log );
	console.log(
		JSON.stringify(
			{ summary: report.summary, open: report.open, issues: report.issues, report: destination },
			null,
			2
		)
	);
	const open = Object.values( report.open ).some( Boolean );
	if ( report.issues.length || process.argv.includes( "--strict" ) && open ) process.exitCode = 1;
}

if ( isMainScript( import.meta.url ) ) await main();
