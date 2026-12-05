/*
===========================================================================

laterImportLanes.test.mjs - the later-client tail imports replay warm

Every later-client import in the build's tail is a lane keyed on its
step's code and its importer's declared archive reads (#5204 item 9), so
a second build over an untouched tree replays them instead of running
thirteen archive verifications again. The one exception is the resinfo
step, whose Node half reads a per-run temp staging folder: it has no
stable read set to key on and keeps running (resourceBuild.mjs says
why). This test runs the whole orchestration twice with recording
stubs and counts: the keyed imports run once, the resinfo step and the
(unlaned) pack tail run on both builds.

The generated root is a temp folder named before the build modules
load (SRO_GENERATED_ROOT, scripts/lib/generatedRoot.mjs), so the lane
memo and the claimed outputs land there and never in a shared tree.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const root = await mkdtemp( path.join( os.tmpdir(), "sro-later-lanes-" ) );
process.env.SRO_GENERATED_ROOT = path.join( root, "generated" );

const { buildSroResources, RESOURCE_BUILD_STEPS } = await import( "../../build/resourceBuild.mjs" );
const { CLIENT_PUBLIC_ROOT } = await import( "../../lib/generatedRoot.mjs" );
const { abandonPublication, beginPublication, claimPublicPaths } = await import(
	"../../build/shared/publicationLedger.mjs"
);

// The tail step with no lane (resourceBuild.mjs): keyed on nothing, it
// runs on every build.
const UNKEYED_STEP = "importLaterV1696Resinfo";
// Where a keyed import stub publishes its one claimed file.
const STUB_OUTPUT_ROOT = "/assets/later-lane-test/";
// The minimal results the orchestration itself reads; everything else is {}.
const RESULTS = {
	buildTitleResources: () => ({ primary: { area: "constantinople" }, manifests: [ { area: "constantinople" } ] }),
	buildTitleWorldRegionResources: ( manifest ) => ({ area: manifest.area }),
	buildTextResources: () => ({ textCatalog: {} }),
	buildUiImagePreloadManifest: () => ({ images: [ { path: "/assets/images/ui.png" } ] }),
	copyMissionMinimapTileImages: () => [ { publicPath: "/assets/images/minimap.png" } ],
	loadOutdoorWorldRegionResourceGroup: () => null
};

/*
================
recordingSteps

Every producer in RESOURCE_BUILD_STEPS, counting its calls. A keyed
later import also writes and claims its one public file, as the real
step does, so the memo has an output to sign and re-claim.
================
*/
function recordingSteps( counts ) {
	const steps = {};
	for ( const name of Object.keys( RESOURCE_BUILD_STEPS ) ) {
		steps[name] = async ( ...args ) => {
			counts[name] = (counts[name] ?? 0) + 1;
			if ( name.startsWith( "importLater" ) && name !== UNKEYED_STEP ) {
				const publicPath = `${STUB_OUTPUT_ROOT}${name}.json`;
				const file = path.join( CLIENT_PUBLIC_ROOT, publicPath );
				await mkdir( path.dirname( file ), { recursive: true } );
				await writeFile( file, "{}" );
				claimPublicPaths( [ publicPath ] );
				return { stubbed: name };
			}
			const result = RESULTS[name];
			return result ? result( ...args ) : {};
		};
	}
	return steps;
}

test("the keyed later imports replay on a warm build; the resinfo step and the pack tail run again", async ( t ) => {
	t.after( async () => {
		abandonPublication();
		await rm( root, { recursive: true, force: true } );
	} );
	beginPublication( "later-lane-test", { complete: false } );
	const counts = {};
	const steps = recordingSteps( counts );
	const logs = [];
	const options = { laneCount: 2, log: line => logs.push( line ), laneMemo: { force: false } };

	const first = await buildSroResources( steps, options );
	await first.laneMemo.commit();
	for ( const name of Object.keys( RESOURCE_BUILD_STEPS ) ) {
		assert.equal( counts[name], 1, `${name} ran ${counts[name]} times on the cold build` );
	}

	logs.length = 0;
	const second = await buildSroResources( steps, options );
	await second.laneMemo.commit();
	const keyed = Object.keys( RESOURCE_BUILD_STEPS ).filter(
		name => name.startsWith( "importLater" ) && name !== UNKEYED_STEP
	);
	assert.ok( keyed.length > 0, "the tail still has keyed later imports" );
	for ( const name of keyed ) {
		assert.equal( counts[name], 1, `${name} ran again on the warm build` );
		assert.ok(
			logs.some( line =>
				line.includes( `lane later${name.slice( "importLater".length )}: unchanged, replayed` )
			),
			`${name} left no replay line`
		);
	}
	assert.equal( counts[UNKEYED_STEP], 2, "the resinfo step keeps running: it has no stable read set" );
	assert.equal( counts.packTree, 2, "the pack tail is no lane and runs on both builds" );
	assert.deepEqual(
		second.laterDungeonMaps,
		{ stubbed: "importLaterDungeonMaps" },
		"the replay returns the recorded result"
	);
});
