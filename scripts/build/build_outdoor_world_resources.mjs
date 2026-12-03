/*
===========================================================================

build_outdoor_world_resources.mjs - every outdoor region as a streamable bundle

`pnpm assets build world-outdoor` (and the first half of `assets build full`):
builds the extracted outdoor world region by region and publishes the
outdoor index once every discovered bundle exists. The ordinary resource
build reuses what this writes.

The process side only: the arguments, the generated-assets lock and the
report. The run itself is world/outdoorBuildRun.mjs.

===========================================================================
*/
// First: it sizes libuv's thread pool before anything starts it.
import "./shared/buildParallelism.mjs";
import {
	OUTDOOR_WORLD_INDEX_PUBLIC_PATH,
	buildOutdoorWorldRegionResources
} from "./world/buildOutdoorWorldRegionResources.mjs";
import { outdoorBuildReport, parseOutdoorArguments, runOutdoorBuild } from "./world/outdoorBuildRun.mjs";
import { runConvertImages } from "./shared/convertImagesRunner.mjs";
import { beginPublication, commitPublication } from "./shared/publicationLedger.mjs";
import { withGeneratedAssetsLock } from "../lib/rebuildLock.mjs";
import { assertClientInputs } from "./shared/clientInputs.mjs";

// process.argv holds node and this script before any argument.
const OWN_ARGUMENTS = 2;
const HELP = `Build the complete extracted outdoor world as independent streamable regions.

Usage:
  node scripts/build/build_outdoor_world_resources.mjs [options]

Options:
  --plan                 Discover and report without writing files.
  --force                Rebuild selected region files and shared resources.
  --force-shared         Rebuild only the shared render/object resource stores.
  --jobs=N               Concurrent region builders (default SRO_BUILD_JOBS, else buildJobs()).
  --region=HEX[,HEX...]  Incrementally build specific valid region ids.
  --no-catalog           Do not update the global world-region catalog.
  --help                 Show this help.

Without --region, all valid MAPM+MAPT+MAPO2+JMXVNVM sectors are emitted. The
global index is published only when every discovered bundle exists.`;
// The run's steps as this process provides them.
const STEPS = Object.freeze( {
	convertImages: runConvertImages,
	build: buildOutdoorWorldRegionResources,
	beginPublication,
	commitPublication
} );

/*
================
run

One run and its report.
================
*/
async function run( options ) {
	const report = outdoorBuildReport( await runOutdoorBuild( options, STEPS ), OUTDOOR_WORLD_INDEX_PUBLIC_PATH );
	for ( const line of report.log ) console.log( line );
	for ( const line of report.warn ) console.warn( line );
}

/*
================
main

A plan writes nothing, so it takes no lock.
================
*/
async function main() {
	const options = parseOutdoorArguments( process.argv.slice( OWN_ARGUMENTS ) );
	if ( options.help ) {
		console.log( HELP );
		return;
	}
	assertClientInputs( "outdoor world build" );
	if ( options.planOnly ) return run( options );
	return withGeneratedAssetsLock( "outdoor world resource build", () => run( options ) );
}

await main();
