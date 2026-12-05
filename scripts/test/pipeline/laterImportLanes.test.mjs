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

The build runs on a fixture game tree (gameFilesFixture.mjs): three
textdata tables carrying one placed NPC, so the npc lane's roster key
(sro-evidence over the laid textdata) resolves with no installed
client, and the memo's game-read digests list an archive-free tree.
The counts below are therefore the same on a data-free machine (CI's
source-check) as beside a client.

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
const { generatedPath } = await import( "../../lib/generatedRoot.mjs" );
const { abandonPublication, beginPublication, claimPublicPaths } = await import(
	"../../build/shared/publicationLedger.mjs"
);
const { TEXTDATA_FOLDER } = await import( "../../lib/gameTree.mjs" );
const { useGameFiles } = await import( "./gameFilesFixture.mjs" );

// The tail step with no lane (resourceBuild.mjs): keyed on nothing, it
// runs on every build.
const UNKEYED_STEP = "importLaterV1696Resinfo";
// Where a keyed import stub publishes its one claimed file.
const STUB_OUTPUT_ROOT = "/assets/later-lane-test/";
// The characterdata columns the server roster loader reads, copied from
// apps/server/cmd/tools/sro-evidence/spawnable_npcs_test.go, whose
// fixture proves this row shape resolves one placed NPC.
const CHARACTER_COLUMN_COUNT = 100; // the loader reads up to column 59
const CHARACTER_SERVICE = 0; // 1: the row is enabled
const CHARACTER_REF_OBJ_ID = 1; // the roster identity
const CHARACTER_CODENAME = 2;
const CHARACTER_NAME_STR_ID = 5;
const CHARACTER_BIT = 8; // nonzero: an NPC-class row
const CHARACTER_TYPE_ID1 = 9; // 1/2/2 with the bit: the native NPC class gate
const CHARACTER_TYPE_ID2 = 10;
const CHARACTER_TYPE_ID3 = 11;
const CHARACTER_SCALE = 48; // percent; the loader refuses a zero scale
const CHARACTER_MODEL = 52;
const TEST_NPC_REF_OBJ_ID = 2001; // the Go fixture's placed-NPC identity
const TEST_NPC_CODENAME = "NPC_LATER_LANE_TEST";
// The Go exports behind the npc lane's roster key read these switches in
// force; pinned off, their added kinds (arena, Forgotten World) need no
// rows in the fixture tables.
const ROSTER_SWITCHES = [ "SRO_STYRIA_CLASH", "SRO_BATTLE_ARENA", "SRO_FORGOTTEN_WORLD_ENTRY" ];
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
				// The public tree under this test's scratch generated root
				// (generatedRoot.mjs's client-public folder), named through
				// its path helper: the file is written, never read by path.
				const file = generatedPath( "client-public", ...publicPath.split( "/" ).filter( Boolean ) );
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

/*
================
characterRow

One enabled characterdata row in the NPC class the roster loader
admits (TID 1/2/2, the NPC bit set), the fixture's single placed NPC.
================
*/
function characterRow() {
	const cols = new Array( CHARACTER_COLUMN_COUNT ).fill( "0" );
	cols[CHARACTER_SERVICE] = "1";
	cols[CHARACTER_REF_OBJ_ID] = String( TEST_NPC_REF_OBJ_ID );
	cols[CHARACTER_CODENAME] = TEST_NPC_CODENAME;
	cols[CHARACTER_NAME_STR_ID] = `SN_${TEST_NPC_CODENAME}`;
	cols[CHARACTER_BIT] = "1";
	cols[CHARACTER_TYPE_ID1] = "1";
	cols[CHARACTER_TYPE_ID2] = "2";
	cols[CHARACTER_TYPE_ID3] = "2";
	cols[CHARACTER_SCALE] = "100";
	cols[CHARACTER_MODEL] = "npc\\test.bsr";
	return cols.join( "\t" ) + "\n";
}

test("the keyed later imports replay on a warm build; the resinfo step and the pack tail run again", async ( t ) => {
	// The fixture tree (one placed NPC's tables) is the build's for the
	// test; useGameFiles puts the previous tree back when it ends.
	useGameFiles( t, {
		[`${TEXTDATA_FOLDER}/characterdata_370000.txt`]: characterRow(),
		[`${TEXTDATA_FOLDER}/npcpos.txt`]: `${TEST_NPC_REF_OBJ_ID}\t25000\t0\t0\t0\n`,
		[`${TEXTDATA_FOLDER}/textdataname.txt`]: `1\tSN_${TEST_NPC_CODENAME}\tx\tx\tx\tx\tx\tx\tLane Test NPC\n`
	} );
	const switchValues = ROSTER_SWITCHES.map( name => [ name, process.env[name] ] );
	for ( const [name] of switchValues ) process.env[name] = "off";
	t.after( async () => {
		for ( const [name, value] of switchValues ) {
			if ( value === undefined ) delete process.env[name];
			else process.env[name] = value;
		}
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
