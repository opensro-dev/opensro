/*
===========================================================================

renderer-start-stall.test.mjs - a device start the browser never answers ends

#5174: two players stood in the world with it drawn black. Their reports
carried the adapter's facts and not one GPU buffer: the start had stopped
between the adapter and the device, with no rejection and no loss, so
nothing ever fired. The renderer bounds each leg of a start
(foundation/rendering/device-start.ts): a start that outlives its leg is
replaced like a lost device, and after two replacements in a row the
failure is final and names the leg, so the runtime surfaces it. The
renderer's own state rides bug reports from now on (startState).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { root } from "../../tools/project.mjs";
import { GPU_GLOBALS, stallingCanvas, stallingGpu } from "../helpers/stalling-gpu.mjs";

// The bounds under test, restated from device-start.ts: a change there
// is a behaviour change these tests must be told about.
const REQUEST_STALL_MS = 20000;
const PIPELINES_STALL_MS = 120000;
// The first start and the two replacements a run of stalls is given.
const STARTS_BEFORE_FAILURE = 3;
const VIEWPORT = { width: 100, height: 100 };
// How long after its start was given up an adapter answers.
const LATE_BY_MS = 7000;
// The pause device recovery keeps before the second replacement of a
// page (device-recovery.ts DEVICE_RECOVERY_DELAYS_MS).
const SECOND_RECOVERY_DELAY_MS = 1000;
// Starts that stall, run, then stall twice more after the running device
// is lost: three stalls on the page, never three in a row.
const STALLS_AROUND_A_RUN = [ "device", null, "device", "device", null ];
// What the failure of a start stalled in each leg must name.
const LEG_CASES = [
	{ stage: "adapter", boundMs: REQUEST_STALL_MS, names: /stalled: .*GPU adapter/ },
	{ stage: "device", boundMs: REQUEST_STALL_MS, names: /stalled: .*GPU device/ },
	{ stage: "pipelines", boundMs: PIPELINES_STALL_MS, names: /stalled: .*pipeline build/ }
];

const { createRenderer } = await import(
	sourceFileUrl( path.join( root, "src/engine/runtime/renderer/renderer.ts" ) ).href
);
const { rendererFailureText } = await import(
	sourceFileUrl( path.join( root, "src/engine/runtime/runtime-frame.ts" ) ).href
);
const { createStartWatch, isStartStall, startStallError } = await import(
	sourceFileUrl( path.join( root, "src/engine/foundation/rendering/device-start.ts" ) ).href
);

/*
================
mockGlobal
================
*/
function mockGlobal( t, name, value ) {
	const original = Object.getOwnPropertyDescriptor( globalThis, name );
	Object.defineProperty( globalThis, name, { configurable: true, value } );
	t.after( () => {
		if ( original ) Object.defineProperty( globalThis, name, original );
		else delete globalThis[name];
	} );
}

/*
================
settle

Let the start's promise chain run as far as it can.
================
*/
async function settle() {
	for ( let turn = 0; turn < 3; turn++ ) await new Promise( resolve => setImmediate( resolve ) );
}

/*
================
stallScene

A renderer over a GPU whose starts stall as stallAt says, with a clock
the test advances. frameAfter( ms ) moves the clock, draws one frame and
lets the promises settle. The scene begins with one frame drawn.
================
*/
async function stallScene( t, stallAt ) {
	for ( const [name, value] of Object.entries( GPU_GLOBALS ) ) mockGlobal( t, name, value );
	const gpu = stallingGpu( stallAt );
	mockGlobal( t, "navigator", { gpu } );
	let nowMs = 0;
	mockGlobal( t, "performance", { now: () => nowMs } );
	const renderer = createRenderer( stallingCanvas() );
	t.after( () => renderer.dispose() );
	await settle();
	const frameAfter = async ms => {
		nowMs += ms;
		renderer.frame( VIEWPORT );
		await settle();
	};
	await frameAfter( 0 );
	return {
		renderer,
		requests: gpu.requests,
		frameAfter,
		loseNewest: gpu.loseNewest,
		answerAdapter: gpu.answerAdapter
	};
}

test("a device request the browser never answers is replaced, and the session runs on", async t => {
	const scene = await stallScene( t, start => start === 0 ? "device" : null );
	await scene.frameAfter( REQUEST_STALL_MS - 1 );
	assert.equal( scene.requests.adapters, 1, "inside the bound the start is only slow" );
	assert.deepEqual(
		scene.renderer.startState(),
		{ devicePhase: "starting", startStage: "device", devicesStarted: 1, deviceAgeMs: REQUEST_STALL_MS - 1 },
		"a report taken now says which request went unanswered, and for how long"
	);
	await scene.frameAfter( 1 );
	assert.equal( scene.requests.adapters, 2, "the stalled start was replaced" );
	await scene.frameAfter( 0 );
	assert.equal( scene.renderer.phase(), "running", scene.renderer.error() ?? undefined );
	const state = scene.renderer.startState();
	assert.equal( state.devicesStarted, 2 );
	assert.equal( state.startStage, "pipelines", "the replacement went through every leg" );
});

/*
================
failsLoudly

Every start stalls at one leg: the first and its two replacements are
each given the leg's bound, then the failure is final and names the leg.
================
*/
async function failsLoudly( t, leg ) {
	const scene = await stallScene( t, () => leg.stage );
	for ( let start = 0; start < STARTS_BEFORE_FAILURE; start++ ) {
		// The frame that sees the start reach its leg, and the one at its bound.
		await scene.frameAfter( 0 );
		await scene.frameAfter( leg.boundMs );
	}
	assert.equal( scene.requests.adapters, STARTS_BEFORE_FAILURE, "the first start and two replacements" );
	assert.equal( scene.renderer.phase(), "failed", "the runtime is told, not left drawing black" );
	assert.match( scene.renderer.error() ?? "", leg.names );
	assert.equal( isStartStall( scene.renderer.error() ), true, "the failure text names what the player can do" );
	assert.equal( scene.renderer.startState().devicePhase, "failed", "the report says so too" );
	await scene.frameAfter( leg.boundMs );
	assert.equal( scene.requests.adapters, STARTS_BEFORE_FAILURE, "a final failure asks for no more devices" );
}

for ( const leg of LEG_CASES ) {
	test(`starts that stall at the ${leg.stage} leg every time fail loudly, naming it`, t => failsLoudly( t, leg ));
}

test("a slow adapter does not use up the device's time", async t => {
	// Three players' starts of 2027-01-01 were given up at 20 s in the device leg.
	const scene = await stallScene( t, start => start === 0 ? "both" : null );
	await scene.frameAfter( REQUEST_STALL_MS - 1 );
	scene.answerAdapter( 0 );
	await settle();
	await scene.frameAfter( 1 );
	await scene.frameAfter( REQUEST_STALL_MS - 1 );
	assert.equal( scene.requests.adapters, 1, "the start goes on" );
	await scene.frameAfter( 1 );
	assert.equal( scene.requests.adapters, 2, "a device never answered still ends it" );
});

test("an answer that comes after the start was given up is reported with its age", async t => {
	const scene = await stallScene( t, () => "adapter" );
	await scene.frameAfter( REQUEST_STALL_MS );
	assert.deepEqual( scene.renderer.takeDegradations().map( report => report.code ), [ "gpu-device-replaced" ] );
	await scene.frameAfter( LATE_BY_MS );
	scene.answerAdapter( 0 );
	await settle();
	assert.deepEqual( scene.renderer.takeDegradations(), [
		{ code: "gpu-answer-late", message: `stage=adapter ageMs=${REQUEST_STALL_MS + LATE_BY_MS} found=true` }
	] );
	assert.deepEqual( scene.renderer.takeDegradations(), [], "said once" );
});

test("the failure text ends with what the player can do, where that is known", () => {
	assert.match(
		rendererFailureText( String( startStallError( "adapter" ) ) ),
		/^Renderer failed: .*GPU adapter\. Your graphics card is not answering\. Close other game windows or tabs/
	);
	assert.match(
		rendererFailureText( "OperationError: requestDevice failed." ),
		/requestDevice failed\. Fully close/
	);
	assert.equal( rendererFailureText( "Error: Invalid layer" ), "Renderer failed: Error: Invalid layer" );
});

test("a pipeline build is given far longer than a request before it counts as stalled", async t => {
	// A first build on a slow GPU compiles every shader cold: replacing
	// the device at the requests' bound would restart that work forever.
	const scene = await stallScene( t, () => "pipelines" );
	await scene.frameAfter( REQUEST_STALL_MS );
	await scene.frameAfter( PIPELINES_STALL_MS - REQUEST_STALL_MS - 1 );
	assert.equal( scene.requests.adapters, 1, "still inside the build's bound" );
	assert.equal( scene.renderer.phase(), "starting" );
});

test("a device that ran earns the stalls after its loss their own replacements", async t => {
	const scene = await stallScene( t, start => STALLS_AROUND_A_RUN[start] );
	await scene.frameAfter( REQUEST_STALL_MS );
	await scene.frameAfter( 0 );
	assert.equal( scene.renderer.phase(), "running", "the first stall was replaced by a device that runs" );
	assert.equal( scene.renderer.startState().sceneWidth, VIEWPORT.width );
	scene.loseNewest();
	await settle();
	// The frame that sees the loss starts the recovery pause; the frame
	// after the pause starts the replacement.
	await scene.frameAfter( 0 );
	await scene.frameAfter( SECOND_RECOVERY_DELAY_MS );
	assert.equal( scene.renderer.startState().sceneWidth, undefined, "a replacement has no prior frame" );
	for ( let stall = 0; stall < 2; stall++ ) {
		await scene.frameAfter( 0 );
		await scene.frameAfter( REQUEST_STALL_MS );
	}
	await scene.frameAfter( 0 );
	assert.equal( scene.requests.adapters, STALLS_AROUND_A_RUN.length, "both later stalls were replaced" );
	assert.equal( scene.renderer.phase(), "running", scene.renderer.error() ?? undefined );
});

test("a start that reaches a frame ends the run of stalls", () => {
	const watch = createStartWatch( 0 );
	assert.equal( watch.replaceStalled(), true );
	assert.equal( watch.replaceStalled(), true );
	assert.equal( watch.replaceStalled(), false, "the third stall in a row is final" );
	watch.running();
	assert.equal( watch.replaceStalled(), true, "a device that ran earns later stalls their replacements" );
});

test("the start clock counts from the newest device", () => {
	const watch = createStartWatch( 1000 );
	assert.equal( watch.stalled( "adapter", 1000 + REQUEST_STALL_MS - 1 ), false );
	assert.equal( watch.stalled( "adapter", 1000 + REQUEST_STALL_MS ), true );
	watch.replaced( 50000, { error: null, stage: "adapter", facts: null, drew: false } );
	assert.deepEqual( watch.takeDegradations(), [ {
		code: "gpu-device-replaced",
		message: "adapter=-/- software=false drew=false ageMs=49000 stage=adapter direct=false bindGroups=- error=-"
	} ], "a start nothing answered names the leg it stood in" );
	assert.equal(
		watch.stalled( "adapter", 50000 + REQUEST_STALL_MS - 1 ),
		false,
		"the replacement starts its own clock"
	);
	assert.equal( watch.devicesStarted(), 2 );
	assert.equal( watch.ageMs( 50250 ), 250 );
});
