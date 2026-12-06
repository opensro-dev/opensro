/*
===========================================================================

build_sro_resources.mjs - `pnpm assets build`: the full browser asset build

The command-line entry. It takes the generated-assets lock, checks the
client inputs, skips the whole build when the fingerprint over every input
and output matches the last successful build, checks the Python modules the
build needs, runs buildSroResources (build/resourceBuild.mjs) and prints its
summary, then records the new fingerprint.

The build takes no arguments. It used to ignore them, so `--help` started
a full build of the shared generated tree.

===========================================================================
*/

// First: it sizes libuv's thread pool before anything starts it.
import "./shared/buildParallelism.mjs";
import { assertClientInputs, PYTHON_BUILD_MODULES, PYTHON_INSTALL_HINT } from "./shared/clientInputs.mjs";
import { runPython } from "./shared/pythonRun.mjs";
import { describeSettings } from "../lib/buildSettings.mjs";
import { hearBuild } from "../lib/heardSettings.mjs";
import {
	computeResourceBuildFingerprint,
	describeMovedRoots,
	heardSettingsPart,
	movedRoots,
	readRecordedFingerprint,
	settingsMoved,
	writeRecordedFingerprint
} from "./shared/resourceBuildFingerprint.mjs";
import { buildSroResources } from "./resourceBuild.mjs";
import { FORCE_ENV, resourceBuildPosture } from "./shared/resourceBuildPosture.mjs";
import { formatResourceBuildSummary } from "./resourceBuildSummary.mjs";
import { writeWasteReport } from "./graph/wasteReport.mjs";
import { beginPublication, commitPublication, ownerUnfinished } from "./shared/publicationLedger.mjs";
import { withGeneratedAssetsLock } from "../lib/rebuildLock.mjs";
import { timedStep } from "./shared/timedStep.mjs";

// The publication ledger's name for what this build writes.
const LEDGER_OWNER = "resource-build";
// process.argv holds node and this script before any argument.
const OWN_ARGUMENTS = 2;
// Exit status for a command line the build refuses.
const EXIT_USAGE = 2;
// How much of a fingerprint a log line shows.
const SHORT_HASH_LENGTH = 12;
const MS_PER_SECOND = 1000;

/*
================
checkPythonBuildDeps

Fail before publication when required image or font dependencies are
missing. The importers' PNG pages need Pillow; the font steps (Pillow +
fontTools) throw late, deep in the build. Runs only when the fingerprint
gate has already decided a rebuild is needed. runPython owns the py -3 ->
python fallback and picks the remediation hint from what actually failed
(no interpreter vs missing module) instead of a fixed "install the deps"
line the evidence may contradict.
================
*/
async function checkPythonBuildDeps() {
	// Importing (not only finding) each module lets a missing one surface as
	// ModuleNotFoundError, which runPython classifies with its remediation.
	const modules = PYTHON_BUILD_MODULES.filter( row => row.build ).map( row => row.module );
	const probeScript = "import importlib; print(', '.join(m + ' ' + str(getattr(importlib.import_module(m), " +
		`'__version__', '?')) for m in ${JSON.stringify( modules )}))`;
	const probe = await runPython( [ "-c", probeScript ], {
		task: "[resource-preflight] Python build-dependency check",
		context: [
			`The resource build needs Python 3 with its modules installed (${PYTHON_INSTALL_HINT}): ` +
			"Pillow + fontTools (image conversion, font atlas and repair) and pefile (cursors from SRO_Client.exe)."
		]
	} );
	console.log( `[resource-preflight] ${probe.command}: ${probe.stdout.trim()}` );
}

/*
================
refuseArguments
================
*/
function refuseArguments( given ) {
	if ( given.length === 0 ) return;
	console.error(
		`build_sro_resources: takes no arguments; got ${given.join( " " )}
` +
			"Settings are environment variables: SRO_BUILD_JOBS, SRO_BUILD_MEMORY_MB, SRO_FORCE_RESOURCE_BUILD, SRO_LANE_MEMO."
	);
	process.exit( EXIT_USAGE );
}

/*
================
upToDate

Whether nothing the pipeline reads or writes has changed since the last
successful build, said either way. The fingerprint is stat-level (path,
size, mtime) over inputs AND outputs, recorded only after a build
completes, so a skip can never hide a change - at worst a bare timestamp
touch causes an unnecessary (and internally incremental) rebuild.
================
*/
async function upToDate( recorded ) {
	const current = await computeResourceBuildFingerprint();
	const seconds = (current.elapsedMs / MS_PER_SECOND).toFixed( 1 );
	if ( current.hash !== recorded.hash || settingsMoved( recorded, current ) ) {
		console.log(
			`SRO resource inputs/outputs changed since the last build ` +
				`(fingerprint miss over ${current.fileCount} files, ${seconds}s; moved: ${
					describeMovedRoots( movedRoots( recorded, current ) )
				}); building.`
		);
		return false;
	}
	console.log(
		`SRO resources up to date: fingerprint ${current.hash.slice( 0, SHORT_HASH_LENGTH )} over ` +
			`${current.fileCount} files matches the last successful build ` +
			`(verified in ${seconds}s); skipping. ` +
			`Set ${FORCE_ENV}=1 to rebuild anyway.`
	);
	return true;
}

/*
================
commitRefusingLanes

Commits the publication. When it refuses kept outputs, the lane memo drops
the records that kept them before the error goes on, so the next build
reruns those lanes, as the refusal says.
================
*/
async function commitRefusingLanes( laneMemo ) {
	try {
		await commitPublication();
	} catch ( error ) {
		if ( laneMemo && Array.isArray( error?.refused ) ) await laneMemo.forget( error.refused );
		throw error;
	}
}

/*
================
build

One resource build under the generated-assets lock.
================
*/
async function build() {
	assertClientInputs( "asset build" );
	console.log( `[resource-build] ${describeSettings()}` );
	// An unfinished earlier run (its ledger marker) may have overwritten
	// outputs the fingerprint recorded: never skip past it. That is all
	// it costs: the lanes it finished still replay
	// (resourceBuildPosture.mjs).
	const posture = resourceBuildPosture( process.env, ownerUnfinished( LEDGER_OWNER ) );
	const recorded = posture.trustFingerprint ? await readRecordedFingerprint() : null;
	if ( recorded !== null && await upToDate( recorded ) ) return;

	await checkPythonBuildDeps();
	// Everything this run writes or keeps is claimed for the resource build;
	// a failed run throws before the commit and leaves the old record.
	beginPublication( LEDGER_OWNER );
	// Every setting the build reads is heard (heardSettings.mjs hearBuild),
	// so the record keys those alone: a new shard flag no step reads no
	// longer misses the skip and reruns the tail and the client gate (#5659).
	const heard = await hearBuild( () => buildAndCommit( posture ) );
	console.log(
		heard.unheard ?
			`[resource-build] settings: every answer keys the record (${heard.unheard})` :
			`[resource-build] settings: ${heard.settings.length} heard reads key the record`
	);
	await writeRecordedFingerprint( heardSettingsPart( heard.result, heard ) );
}

/*
================
buildAndCommit

The build proper, inside the hearing scope: the lanes and steps, the
publication and lane memo commits, and the fingerprint over what it
wrote (whose own setting reads are heard too).
================
*/
async function buildAndCommit( posture ) {
	// A lane whose inputs did not change replays its last result
	// (laneMemo.mjs); SRO_LANE_MEMO=0 runs every lane. After an unfinished
	// run only the lanes that ran in it rerun (their running markers): the
	// rest did not write, and replay checks their outputs.
	const results = await buildSroResources( undefined, { laneMemo: posture.laneMemo } );
	// The closing phases are timed too: 39 s after the prune said nothing
	// in staging run 9 (#5204).
	const timed = timedStep( "resource-build" );
	await timed( "publicationCommit", () => commitRefusingLanes( results.laneMemo ) );
	await timed( "laneMemoCommit", async () => results.laneMemo?.commit() );
	for ( const line of formatResourceBuildSummary( results ) ) console.log( line );
	// The summary's waste report as the run's evidence (graph/wasteReport.mjs).
	await writeWasteReport( results.wasteRows ?? [] );
	console.log( "[resource-build] waste report: .generated/build-waste.json" );
	return timed( "fingerprint", () => computeResourceBuildFingerprint() );
}

refuseArguments( process.argv.slice( OWN_ARGUMENTS ) );
await withGeneratedAssetsLock( "SRO resource build", build );
