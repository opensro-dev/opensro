/*
===========================================================================

outdoorBuildRun.test.mjs - one run of the outdoor world build

The run between the lock and the report (world/outdoorBuildRun.mjs), with
its steps handed in. What it must hold: a run after an unfinished one
passes the builder no force of its own, so the regions a killed run
finished are kept (the builder proves them, outdoorEndToEnd.test.mjs; the
ledger records them, publicationLedger.test.mjs "a vouched owner keeps
what its killed run finished"); a plan writes nothing; a failed build
commits no publication. Images convert inside the build now, one archive
image at a time (shared/convertedImages.mjs), so the run has no image
pass of its own.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import {
	OUTDOOR_LEDGER_OWNER,
	outdoorBuildReport,
	parseOutdoorArguments,
	runOutdoorBuild
} from "../../build/world/outdoorBuildRun.mjs";

const INDEX = "/assets/world/outdoor/world-regions.json";

/*
================
recordedSteps

The run's steps as fakes that record their calls, in order, into calls.
overrides replaces any of them.
================
*/
function recordedSteps( calls, overrides = {} ) {
	return {
		beginPublication: ( owner, options ) => calls.push( [ "beginPublication", owner, options ] ),
		build: async options => {
			calls.push( [ "build", options ] );
			return { built: 0, reused: 3 };
		},
		commitPublication: async () => calls.push( [ "commitPublication" ] ),
		...overrides
	};
}

test("a run opens a vouched publication, builds and commits, forcing nothing", async () => {
	const calls = [];
	const options = parseOutdoorArguments( [] );
	const result = await runOutdoorBuild( options, recordedSteps( calls ) );
	assert.deepEqual( result, { built: 0, reused: 3 } );
	assert.deepEqual( calls, [
		[ "beginPublication", OUTDOOR_LEDGER_OWNER, { complete: true, vouched: true } ],
		[ "build", options ],
		[ "commitPublication" ]
	] );
	assert.equal( calls[1][1].force, false, "no force but the command line's, whatever the last run left" );
});

test("a --region run is a partial publication, and --force is the caller's alone", async () => {
	const calls = [];
	const options = parseOutdoorArguments( [ "--region=6a48, 6a49", "--force", "--jobs=2" ] );
	await runOutdoorBuild( options, recordedSteps( calls ) );
	assert.deepEqual( calls[0], [ "beginPublication", OUTDOOR_LEDGER_OWNER, { complete: false, vouched: true } ] );
	assert.deepEqual( calls[1][1].regionIds, [ "6a48", "6a49" ] );
	assert.equal( calls[1][1].force, true );
	assert.equal( calls[1][1].jobs, 2 );
});

test("a plan builds nothing and opens no publication", async () => {
	const calls = [];
	await runOutdoorBuild( parseOutdoorArguments( [ "--plan" ] ), recordedSteps( calls ) );
	assert.deepEqual( calls.map( call => call[0] ), [ "build" ] );
});

test("a failed build commits no publication", async () => {
	const calls = [];
	const steps = recordedSteps( calls, {
		build: async options => {
			calls.push( [ "build", options ] );
			throw new Error( "exit status 3" );
		}
	} );
	await assert.rejects( runOutdoorBuild( parseOutdoorArguments( [] ), steps ), /exit status 3/ );
	assert.deepEqual( calls.map( call => call[0] ), [ "beginPublication", "build" ] );
});

test("an unknown option is refused, and the switches set what they name", () => {
	assert.throws( () => parseOutdoorArguments( [ "--forced" ] ), /Unknown outdoor build option --forced/ );
	const parsed = parseOutdoorArguments( [ "--force-shared", "--no-catalog", "-h" ] );
	assert.deepEqual( [ parsed.forceShared, parsed.updateCatalog, parsed.help, parsed.force ], [
		true,
		false,
		true,
		false
	] );
});

test("the report says what was built and whether routing was published", () => {
	const result = { built: 1, reused: 2, sectorCount: 3, sharedObjectIndex: { bsrCount: 4, meshCount: 5 } };
	const published = outdoorBuildReport( { ...result, published: true }, INDEX );
	assert.match( published.log[0], /1 built, 2 reused, 3 globally addressable; shared objects 4 BSR \/ 5 BMS/ );
	assert.match( published.log[1], /Published \/assets\/world\/outdoor\/world-regions\.json/ );
	const held = outdoorBuildReport( { ...result, published: false, missingBundlePaths: [ "a", "b" ] }, INDEX );
	assert.match( held.warn[0], /2 global bundle\(s\) remain missing/ );
	const plan = outdoorBuildReport( { planOnly: true, sectorCount: 9, selectedSectorCount: 2 }, INDEX );
	assert.deepEqual( plan.log, [ "Outdoor build plan: 9 valid sectors, 2 selected." ] );
});
