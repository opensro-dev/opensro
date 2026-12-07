/*
===========================================================================

outdoorBuildRun.mjs - one run of the outdoor world build, and its command line

What `pnpm assets build world-outdoor` does between taking the lock and
releasing it: convert the source images the outdoor writers read, open
the outdoor world's publication, build the regions, commit. The entry
(build_outdoor_world_resources.mjs) owns the process: the lock, the
arguments and the exit.

A killed run resumes. This run used to force every region and both shared
stores to rebuild whenever the last one had not finished, because the
publication ledger would not record a kept output after an unfinished
run. Nothing needed rebuilding: a region is kept only while its bundle
and every file it names hash to its own committed record
(outdoorRegionLedger.mjs regionOutputStands, regionReferencesStand), a
shared store only while its outputs do (outdoorSharedStores.mjs), and the
builder's own kill test already showed the finished regions kept
(outdoorEndToEnd.test.mjs). The owner now opens its publication as
vouched (publicationLedger.mjs), and the run passes no force of its own
(#5087).

===========================================================================
*/

import { fileURLToPath } from "node:url";
import { DEFAULT_STORE_ROOT } from "../graph/store.mjs";
import { collectGraphWaste, formatWasteLines } from "../graph/wasteReport.mjs";

// The publication ledger's name for what this build writes.
export const OUTDOOR_LEDGER_OWNER = "outdoor-world";
// The pass's lane in the lane memo, and the code its key covers: what the
// builder reaches (codeStamp.mjs exportsCodeHash).
const PASS_LANE = "outdoor-world";
const PASS_SEEDS = Object.freeze( [ {
	file: fileURLToPath( new URL( "./buildOutdoorWorldRegionResources.mjs", import.meta.url ) ),
	names: [ "buildOutdoorWorldRegionResources" ]
} ] );
// The switches that take no value, and the option each sets.
const FLAGS = Object.freeze( {
	"--plan": { planOnly: true },
	"--force": { force: true },
	"--force-shared": { forceShared: true },
	"--no-catalog": { updateCatalog: false },
	"--help": { help: true },
	"-h": { help: true }
} );
const JOBS_PREFIX = "--jobs=";
const REGION_PREFIX = "--region=";
const DECIMAL = 10;

/*
================
parseOutdoorArguments

The command line as build options. An unknown option is refused: it used
to be easy to mistype one and build everything.
================
*/
export function parseOutdoorArguments( args ) {
	const parsed = {
		planOnly: false,
		force: false,
		forceShared: false,
		updateCatalog: true,
		jobs: undefined,
		regionIds: [],
		help: false
	};
	for ( const argument of args ) {
		if ( FLAGS[argument] ) Object.assign( parsed, FLAGS[argument] );
		else if ( argument.startsWith( JOBS_PREFIX ) ) {
			parsed.jobs = Number.parseInt( argument.slice( JOBS_PREFIX.length ), DECIMAL );
		} else if ( argument.startsWith( REGION_PREFIX ) ) parsed.regionIds.push( ...regionList( argument ) );
		else throw new Error( `Unknown outdoor build option ${argument}` );
	}
	return parsed;
}

/*
================
regionList
================
*/
function regionList( argument ) {
	return argument.slice( REGION_PREFIX.length ).split( "," ).map( value => value.trim() ).filter( Boolean );
}

/*
================
runOutdoorBuild

One run. steps: build
(buildOutdoorWorldRegionResources), beginPublication and
commitPublication (the ledger), and createMemo( { force } ), the pass
memo (a lane memo, or null when SRO_LANE_MEMO=0). Returns the builder's
result, or the summary a replayed pass recorded.

A plan reads and reports: it opens no publication.
A --region run claims only its regions and merges into the full record.
The options reach the builder as given: an unfinished earlier run adds
no force (the header).

A full run is one lane of the lane memo (laneMemo.mjs). With every region
kept, the pass still took 75 s to learn that nothing moved (2026-12-04
release: shared stores 38.0 s, regions 14.6 s, routing 22.4 s): every
sector's .o2 parsed, every store input and output proven, the routing
proven again (#5204 item 4). A pass that kept every region started no
worker, so its read scope saw everything it read: its record replays
while those reads, its code and its claimed outputs stand. A pass that
generated a region read inside its workers too, so it is not recorded
(readsOnly), and the next unchanged pass records.
================
*/
export async function runOutdoorBuild( options, steps ) {
	if ( options.planOnly ) return steps.build( options );
	// The waste report (graph/wasteReport.mjs) counts the runs stored
	// from here on: a rerun this build wrote over its last one.
	const buildStartedAt = Date.now();
	steps.beginPublication( OUTDOOR_LEDGER_OWNER, { complete: options.regionIds.length === 0, vouched: true } );
	const memo = passMemo( options, steps );
	const result = memo ?
		await memo.lane( PASS_LANE, { seeds: PASS_SEEDS }, async () => passSummary( await steps.build( options ) ) ) :
		await steps.build( options );
	await steps.commitPublication();
	await memo?.commit();
	// The pass lane and the graph actions below it that ran again and
	// wrote the bytes the build already had, slowest first. The report
	// reads them off the result; a replayed pass's recorded summary is
	// returned as it stands, with no rows of its own.
	result.wasteRows = [
		...(memo?.wasted ?? []),
		...await collectGraphWaste( DEFAULT_STORE_ROOT, buildStartedAt )
	].sort( ( left, right ) => right.seconds - left.seconds );
	return result;
}

/*
================
passMemo

The pass memo for a full run, or null: a --region run is not the pass
the record describes, and a caller with no memo step (a test) runs as
before. --force and --force-shared run the pass and record it.
================
*/
function passMemo( options, steps ) {
	if ( !steps.createMemo || options.regionIds.length > 0 ) return null;
	return steps.createMemo( { force: options.force || options.forceShared } );
}

/*
================
passSummary

What the report reads of a pass (outdoorBuildReport), as plain data the
memo can record. The phase times are left out: a replay did not take them.
================
*/
function passSummary( result ) {
	return {
		planOnly: false,
		built: result.built,
		reused: result.reused,
		sectorCount: result.sectorCount,
		sharedObjectIndex: {
			bsrCount: result.sharedObjectIndex.bsrCount,
			meshCount: result.sharedObjectIndex.meshCount
		},
		published: result.published,
		missingBundlePaths: [ ...(result.missingBundlePaths ?? []) ]
	};
}

/*
================
outdoorBuildReport

What a finished run says, as { log, warn } lines.
================
*/
export function outdoorBuildReport( result, indexPublicPath ) {
	if ( result.planOnly ) {
		return {
			log: [ `Outdoor build plan: ${result.sectorCount} valid sectors, ${result.selectedSectorCount} selected.` ],
			warn: []
		};
	}
	const built = `Outdoor regions: ${result.built} built, ${result.reused} reused, ` +
		`${result.sectorCount} globally addressable; shared objects ` +
		`${result.sharedObjectIndex.bsrCount} BSR / ${result.sharedObjectIndex.meshCount} BMS.`;
	if ( result.published ) {
		return {
			log: [
				built,
				`Published ${indexPublicPath} and global catalog coverage.`,
				...formatWasteLines( result.wasteRows ?? [] )
			],
			warn: []
		};
	}
	return {
		log: [ built, ...formatWasteLines( result.wasteRows ?? [] ) ],
		warn: [
			`Routing was not republished because ${result.missingBundlePaths.length} global bundle(s) remain missing.`
		]
	};
}
