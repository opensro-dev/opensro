/*
===========================================================================

bug-report-page-lifetime.test.mjs - the previous page's death certificate

Drives page-lifetime.ts with a fake storage and clock: a page that
dies in the world leaves a marker the next boot turns into
previousPage; a page that ends cleanly leaves nothing; storage that
throws (private mode) never breaks any of it. The last test carries a
dead page's marker through the shared upload's environment filter
(archive.ts), the copy a report actually sends.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readZipEntries } from "../helpers/zip-reader.mjs";

const {
	PAGE_LIFETIME_BEAT_MS,
	STARTUP_BEAT_MS,
	beatPageLifetime,
	endPageLifetime,
	holdRestart,
	gpuTotalsOrNull,
	startPageLifetime,
	takePreviousPage,
	mobileRestartSummary,
	takeRestart
} = await import( sourceFileUrl( "src/engine/runtime/bug-report/page-lifetime.ts" ).href );
const { restartReportable } = await import( sourceFileUrl( "src/engine/runtime/runtime-phases.ts" ).href );
const { createDiagnosticUpload } = await import( sourceFileUrl( "src/engine/runtime/bug-report/archive.ts" ).href );

const KEY = "sro:page-lifetime:1";
const UNFILED_KEY = "sro:unfiled-restart:1";
const SCALED_SCENE = {
	sceneWidth: 720,
	sceneHeight: 728,
	sceneScalePercent: 50,
	bloom: true,
	floatBloom: false,
	hdrToneMap: true,
	msaa: false,
	sceneFxaa: false,
	sunShadow: true,
	ambientOcclusion: false,
	lowerInputDelay: false
};
// The renderer's state as a report taken in the #5174 black world would
// have carried it: a device request unanswered for half a minute.
const RENDERER_STARTING = { devicePhase: "starting", startStage: "device", devicesStarted: 2, deviceAgeMs: 31000 };
const T0 = 1_700_000_000_000;
const EARLY_WORLD_MS = 2_000;
const EARLY_WINDOW_MS = 120_000;
const MIB = 1_048_576;
const HISTORY_LIMIT = EARLY_WINDOW_MS / EARLY_WORLD_MS + 16;
const LONG_RUN_BEATS = HISTORY_LIMIT + 1;

/*
================
harness

A fake storage over a Map, a clock the test sets, and the live sample
the marker reads. The module's heartbeat is frame-driven: the tests
offer beats by calling beatPageLifetime with the clock's time, as the
reporter's frame does.
================
*/
function harness() {
	const stored = new Map();
	let nowMs = T0;
	const live = {
		entities: 3,
		phase: "entering-world",
		gpu: /** @type {import("../../src/engine/foundation/rendering/gpu-allocations.ts").GpuAllocationTotals | null} */ (
			null
		)
	};
	const hooks = {
		storage: {
			getItem: key => stored.get( key ) ?? null,
			setItem: ( key, value ) => stored.set( key, value ),
			removeItem: key => stored.delete( key )
		},
		now: () => nowMs
	};
	return {
		stored,
		live,
		hooks,
		setNow( ms ) {
			nowMs = ms;
		},
		start() {
			startPageLifetime( () => ({ entities: live.entities, phase: live.phase, gpu: live.gpu }), hooks );
		},
		marker() {
			const raw = stored.get( KEY );
			return raw === undefined ? null : JSON.parse( raw );
		}
	};
}

test("a marker left by a killed page becomes the next boot's previousPage", () => {
	const h = harness();
	h.start();
	h.live.entities = 42;
	h.live.phase = "world";
	beatPageLifetime( T0 + 240_000 );
	// The page dies here: no end, no pagehide, the marker survives.
	const previous = takePreviousPage( T0 + 300_000, h.hooks );
	assert.deepEqual( previous, {
		died: true,
		uptimeS: 240,
		lastEntities: 42,
		lastPhase: "world",
		lastGpu: null,
		secondsSinceLastBeat: 60
	} );
	assert.equal( h.stored.has( KEY ), false, "the read cleared the marker" );
	assert.equal( takePreviousPage( T0 + 300_000, h.hooks ), null, "read once: a second read finds nothing" );
});

test("a clean end leaves no marker and no death", () => {
	const h = harness();
	h.start();
	beatPageLifetime( T0 + 90_000 );
	endPageLifetime();
	assert.equal( h.stored.has( KEY ), false, "the marker was removed" );
	assert.equal( takePreviousPage( T0 + 90_000, h.hooks ), null );
});

test("a short failed startup leaves a recent GPU sample before the world HUD exists", () => {
	const h = harness();
	h.live.phase = "startup";
	h.start();
	h.live.gpu = { buffers: 33, bufferBytes: 120000, textures: 4, textureBytes: 31000 };
	beatPageLifetime( T0 + STARTUP_BEAT_MS - 1 );
	assert.equal( h.marker().gpu, null );
	beatPageLifetime( T0 + STARTUP_BEAT_MS );
	const previous = takePreviousPage( T0 + STARTUP_BEAT_MS + 5000, h.hooks );
	assert.equal( previous.lastPhase, "startup" );
	assert.deepEqual( previous.lastGpu, h.live.gpu );
	assert.equal( previous.secondsSinceLastBeat, 5 );
	endPageLifetime();
});

test("iOS samples the first two minutes of world play even after a slow login", () => {
	const h = harness();
	const entered = T0 + EARLY_WINDOW_MS;
	const gpu = { buffers: 2, bufferBytes: 15 * MIB, textures: 1, textureBytes: 40 * MIB };
	h.live.gpu = gpu;
	startPageLifetime( () => h.live, { ...h.hooks, agent: "iPhone" } );
	h.live.phase = "world";
	beatPageLifetime( entered );
	gpu.bufferBytes += MIB;
	beatPageLifetime( entered + EARLY_WORLD_MS - 1 );
	assert.equal( h.marker().lastBeatMs, entered );
	beatPageLifetime( entered + EARLY_WORLD_MS );
	assert.equal( h.marker().lastBeatMs, entered + EARLY_WORLD_MS );
	const previous = takePreviousPage( entered + EARLY_WORLD_MS, h.hooks );
	const text = mobileRestartSummary( previous, "iPhone" );
	assert.match( text, /spanSec=2 startMiB=55 startBuffersMiB=15 startTexturesMiB=40/ );
	endPageLifetime();
});

test("iOS returns to the ordinary interval and keeps a bounded history after the first world entry", () => {
	const h = harness();
	h.live.phase = "world";
	h.live.gpu = { buffers: 2, bufferBytes: MIB, textures: 1, textureBytes: MIB };
	startPageLifetime( () => h.live, { ...h.hooks, agent: "iPad" } );
	for ( let ms = EARLY_WORLD_MS; ms <= EARLY_WINDOW_MS; ms += EARLY_WORLD_MS ) beatPageLifetime( T0 + ms );
	const end = T0 + EARLY_WINDOW_MS;
	assert.equal( h.marker().history.length, 1 + EARLY_WINDOW_MS / EARLY_WORLD_MS );
	assert.equal( h.marker().lastBeatMs, end );
	beatPageLifetime( end + PAGE_LIFETIME_BEAT_MS - 1 );
	assert.equal( h.marker().lastBeatMs, end );
	for ( let step = 1; step <= LONG_RUN_BEATS; step++ ) beatPageLifetime( end + step * PAGE_LIFETIME_BEAT_MS );
	assert.equal( h.marker().history.length, HISTORY_LIMIT );
	endPageLifetime();
});

test("the in-world heartbeat writes on its 30 s boundary, never before", () => {
	const h = harness();
	h.live.phase = "world";
	h.start();
	assert.deepEqual( h.marker(), {
		startedAtMs: T0,
		lastBeatMs: T0,
		entities: 3,
		phase: "world",
		gpu: null
	} );
	h.live.entities = 77;
	h.live.phase = "world";
	beatPageLifetime( T0 + PAGE_LIFETIME_BEAT_MS - 1 );
	assert.equal( h.marker().entities, 3, "a frame inside the boundary writes nothing" );
	beatPageLifetime( T0 + PAGE_LIFETIME_BEAT_MS );
	assert.deepEqual( h.marker(), {
		startedAtMs: T0,
		lastBeatMs: T0 + PAGE_LIFETIME_BEAT_MS,
		entities: 77,
		phase: "world",
		gpu: null
	} );
	endPageLifetime();
});

test("a dead page's last GPU totals ride its death certificate", () => {
	const h = harness();
	h.live.gpu = { buffers: 120, bufferBytes: 40_000_000, textures: 55, textureBytes: 900_000_000 };
	h.start();
	beatPageLifetime( T0 + 120_000 );
	const previous = takePreviousPage( T0 + 150_000, h.hooks );
	assert.deepEqual( previous.lastGpu, {
		buffers: 120,
		bufferBytes: 40_000_000,
		textures: 55,
		textureBytes: 900_000_000
	} );
});

test("a corrupt GPU total reads as none, never as an accusation", () => {
	const h = harness();
	h.stored.set(
		KEY,
		JSON.stringify( {
			startedAtMs: T0,
			lastBeatMs: T0 + 60_000,
			entities: 9,
			phase: "world",
			gpu: { buffers: 3, bufferBytes: -1, textures: 2, textureBytes: 10 }
		} )
	);
	const previous = takePreviousPage( T0 + 60_000, h.hooks );
	assert.equal( previous.lastGpu, null, "a negative figure voids the whole total" );
	assert.equal( previous.lastEntities, 9, "the rest of the certificate stands" );
});

test("a page that enters the world again starts a fresh segment", () => {
	const h = harness();
	h.start();
	h.setNow( T0 + 600_000 );
	h.start();
	assert.equal( h.marker().startedAtMs, T0 + 600_000 );
	endPageLifetime();
});

test("storage that throws never breaks the page", () => {
	const broken = {
		getItem() {
			throw new Error( "denied" );
		},
		setItem() {
			throw new Error( "denied" );
		},
		removeItem() {
			throw new Error( "denied" );
		}
	};
	const hooks = { storage: broken, now: () => T0 };
	startPageLifetime( () => ({ entities: 1, phase: "world" }), hooks );
	beatPageLifetime( T0 + PAGE_LIFETIME_BEAT_MS );
	endPageLifetime();
	assert.equal( takePreviousPage( T0, hooks ), null );
});

test("a corrupt marker is cleared, not inherited", () => {
	const h = harness();
	h.stored.set( KEY, "{not json" );
	assert.equal( takePreviousPage( T0, h.hooks ), null );
	assert.equal( h.stored.has( KEY ), false, "the corrupt marker was cleared" );
	h.stored.set( KEY, JSON.stringify( { startedAtMs: "soon", lastBeatMs: 5 } ) );
	assert.equal( takePreviousPage( T0, h.hooks ), null, "non-numeric stamps accuse nobody" );
	assert.equal( h.stored.has( KEY ), false );
});

test("shared reports retain the reload history without admitting raw marker fields (#4545)", async () => {
	const h = harness();
	h.live.phase = "world";
	h.live.gpu = {
		buffers: 4,
		bufferBytes: 500,
		textures: 2,
		textureBytes: 300,
		actorBytes: 120,
		particleBytes: 150,
		bindGroups: 1500
	};
	h.start();
	beatPageLifetime( T0 + PAGE_LIFETIME_BEAT_MS );
	const page = takePreviousPage( T0 + PAGE_LIFETIME_BEAT_MS, h.hooks );
	endPageLifetime();
	const sample = { ...page.gpuHistory.at( -1 ), hidden: false, macroHunt: true };
	const invalid = { ...sample, bufferBytes: -1 };
	const history = [ { ...sample, name: "PRIVATE" }, invalid, { ...sample, actorBytes: 501, macroHunt: "PRIVATE" } ];
	const files = {
		"environment.json": JSON.stringify( {
			previousPage: { ...page, gpuHistory: history },
			renderer: { ...SCALED_SCENE, label: "PRIVATE" },
			gpuAllocations: { ...h.live.gpu, token: "PRIVATE" }
		} )
	};
	const blob = await createDiagnosticUpload( files, { id: "BR-TEST", clip: null, maxBytes: 2 * 1024 * 1024 } );
	const entries = readZipEntries( await blob.arrayBuffer() );
	const environment = JSON.parse( entries.get( "environment.json" ).data.toString() );
	assert.deepEqual( environment.previousPage.gpuHistory, [
		sample,
		{ elapsedS: 30, entities: 3, bufferBytes: 500, textureBytes: 300, world: true, hidden: false }
	] );
	assert.deepEqual( environment.previousPage.lastGpu, h.live.gpu );
	assert.deepEqual( environment.gpuAllocations, h.live.gpu );
	assert.deepEqual( environment.renderer, SCALED_SCENE );
	assert.ok( !JSON.stringify( environment ).includes( "PRIVATE" ) );
});

test("a report leaves out a bind group count that is no count", () => {
	const totals = { buffers: 1, bufferBytes: 10, textures: 1, textureBytes: 10 };
	for ( const bindGroups of [ -1, 1.5, "PRIVATE", null, undefined ] ) {
		assert.deepEqual( gpuTotalsOrNull( { ...totals, bindGroups } ), totals );
	}
	assert.deepEqual( gpuTotalsOrNull( { ...totals, bindGroups: 0 } ), { ...totals, bindGroups: 0 } );
});

test("a dead page's marker rides the shared environment, private fields do not", async () => {
	const files = {
		"environment.json": JSON.stringify( {
			userAgent: "test",
			cpuThreads: 4,
			gpuAllocations: { buffers: 10, bufferBytes: 100, textures: 2, textureBytes: 200 },
			renderer: { ...RENDERER_STARTING, failure: "PRIVATE_FREE_TEXT" },
			previousPage: {
				died: true,
				uptimeS: 240,
				lastEntities: 42,
				lastPhase: "world",
				lastGpu: { buffers: 120, bufferBytes: 40_000_000, textures: 55, textureBytes: 900_000_000 },
				secondsSinceLastBeat: 60
			},
			preferences: { token: "PRIVATE_STORAGE" }
		} ),
		"timeline.json": "{}",
		"state.json": "{}",
		"movement.json": "{}",
		"network.json": "{}",
		"assets.json": "{}"
	};
	const blob = await createDiagnosticUpload( files, { id: "BR-TEST", clip: null, maxBytes: 2 * 1024 * 1024 } );
	const entries = readZipEntries( await blob.arrayBuffer() );
	const environment = JSON.parse( entries.get( "environment.json" ).data.toString() );
	assert.deepEqual( environment.previousPage, {
		died: true,
		uptimeS: 240,
		lastEntities: 42,
		lastPhase: "world",
		lastGpu: { buffers: 120, bufferBytes: 40_000_000, textures: 55, textureBytes: 900_000_000 },
		secondsSinceLastBeat: 60
	} );
	assert.deepEqual( environment.gpuAllocations, { buffers: 10, bufferBytes: 100, textures: 2, textureBytes: 200 } );
	assert.deepEqual( environment.renderer, RENDERER_STARTING, "the renderer's state is shared, free text is not" );
	assert.equal( "preferences" in environment, false );
});

test("a reload preserves a bounded numeric GPU trend, a new tab segment starts clean", () => {
	const h = harness();
	h.live.phase = "world";
	h.start();
	for ( let i = 1; i <= HISTORY_LIMIT + 4; i++ ) {
		h.live.gpu = { buffers: i, bufferBytes: i * 100, textures: 1, textureBytes: 400 };
		beatPageLifetime( T0 + i * PAGE_LIFETIME_BEAT_MS );
	}
	const marker = h.marker();
	assert.equal( marker.history.length, HISTORY_LIMIT );
	marker.history[0].name = "private";
	Object.assign( marker.history[0], { particleBytes: 500, actorBytes: 400, macroHunt: "bad" } );
	Object.assign( marker.history[2], { particleBytes: 200, actorBytes: 400, macroHunt: true } );
	marker.history[1].entities = "bad";
	h.stored.set( KEY, JSON.stringify( marker ) );
	const { gpuHistory } = takePreviousPage( T0 + (HISTORY_LIMIT + 5) * PAGE_LIFETIME_BEAT_MS, h.hooks );
	assert.equal( gpuHistory.length, HISTORY_LIMIT - 1 );
	assert.equal( gpuHistory[1].particleBytes, 200 );
	assert.equal( gpuHistory[1].actorBytes, 400 );
	assert.equal( gpuHistory[1].macroHunt, true );
	assert.deepEqual( gpuHistory[0], { elapsedS: 150, entities: 3, bufferBytes: 500, textureBytes: 400, world: true } );
	assert.equal( gpuHistory.at( -1 ).bufferBytes, (HISTORY_LIMIT + 4) * 100 );
	h.live.gpu = null;
	h.start();
	assert.equal( h.marker().history, undefined );
	endPageLifetime();
});

test("only recent interrupted iOS pages send bounded phase and allocation counters", () => {
	const page = {
		died: true,
		lastPhase: "private text",
		uptimeS: 33,
		lastEntities: 21,
		secondsSinceLastBeat: 10,
		lastGpu: { bufferBytes: 1048576, textureBytes: 2097152 },
		gpuHistory: [ { bufferBytes: 1048576, textureBytes: 4194304 } ]
	};
	assert.equal( mobileRestartSummary( null, "iPhone" ), undefined );
	assert.equal( mobileRestartSummary( page, "desktop" ), undefined );
	assert.equal( mobileRestartSummary( { ...page, secondsSinceLastBeat: 121 }, "iPhone" ), undefined );
	assert.equal(
		mobileRestartSummary( page, "iPhone" ),
		"iOS unclean restart phase=unknown ageSec=33 gapSec=10 entities=21 gpuMiB=3 recentPeakMiB=5"
	);
});

test("restart telemetry separates a world hunt from loading and a later background sample", () => {
	const h = harness();
	const mib = 1_048_576;
	const sample = {
		phase: "entering-world",
		entities: 12,
		hidden: false,
		macroHunt: true,
		gpu: { buffers: 2, bufferBytes: mib, textures: 1, textureBytes: mib, actorBytes: 0, particleBytes: 0 }
	};
	startPageLifetime( () => sample, h.hooks );
	sample.phase = "world";
	sample.gpu.textureBytes = 90 * mib;
	beatPageLifetime( T0 + PAGE_LIFETIME_BEAT_MS );
	sample.gpu.textureBytes = 120 * mib;
	sample.gpu.actorBytes = mib;
	beatPageLifetime( T0 + 2 * PAGE_LIFETIME_BEAT_MS );
	const page = takePreviousPage( T0 + 2 * PAGE_LIFETIME_BEAT_MS, h.hooks );
	const text = mobileRestartSummary( page, "iPhone" );
	assert.match( text, /texturesMiB=120 buffersMiB=1/ );
	assert.match( text, /actorsMiB=1 particlesMiB=0/ );
	assert.match( text, /hunt=on visible=yes spanSec=30 startMiB=91/ );
	const last = page.gpuHistory.at( -1 );
	last.hidden = true;
	assert.match( mobileRestartSummary( page, "iPhone" ), /visible=no spanSec=0/ );
	last.elapsedS = 1;
	assert.doesNotMatch( mobileRestartSummary( page, "iPhone" ), /hunt=/ );
	endPageLifetime();
});
test("a page that resumes its session reports the previous one before the world opens", () => {
	for ( const phase of [ "connecting", "entering-world", "character-select", "world" ] ) {
		assert.equal( restartReportable( phase ), true, phase );
	}
	for ( const phase of [ "signed-out", "authenticating", "failed" ] ) {
		assert.equal( restartReportable( phase ), false, phase );
	}
});

test("a page that dies before its sign-in does not replace the crash before it", () => {
	const h = harness();
	h.live.phase = "world";
	h.start();
	beatPageLifetime( T0 + PAGE_LIFETIME_BEAT_MS );
	h.live.phase = "startup";
	for ( const second of [ 35, 36, 37 ] ) {
		h.setNow( T0 + second * 1000 );
		holdRestart( takePreviousPage( T0 + second * 1000, h.hooks ), "iPhone", h.hooks );
		h.start();
	}
	const message = takeRestart( h.hooks );
	assert.match( message, /^iOS unclean restart phase=world ageSec=30 gapSec=5 / );
	assert.match( message, / laterRestarts=2$/ );
	assert.equal( takeRestart( h.hooks ), undefined, "a restart is filed once" );
	endPageLifetime();
});

test("a reload before the sign-in keeps the crash, and a computer's is never held", () => {
	const h = harness();
	h.live.phase = "world";
	h.start();
	const page = takePreviousPage( T0 + 1000, h.hooks );
	holdRestart( page, "desktop", h.hooks );
	assert.equal( takeRestart( h.hooks ), undefined );
	holdRestart( page, "iPhone", h.hooks );
	h.start();
	endPageLifetime();
	holdRestart( takePreviousPage( T0 + 2000, h.hooks ), "iPhone", h.hooks );
	assert.match( takeRestart( h.hooks ), /phase=world ageSec=0 gapSec=1 entities=3 [^]*$/ );
});

test("text another page or player left in the storage never reaches the report", () => {
	const h = harness();
	for (
		const raw of [
			"not json",
			"null",
			JSON.stringify( { text: "someone's name" } ),
			JSON.stringify( { text: "iOS unclean restart phase=world name=Some One" } ),
			JSON.stringify( { text: "iOS unclean restart phase=world" + " a=1".repeat( 200 ) } )
		]
	) {
		h.stored.set( UNFILED_KEY, raw );
		assert.equal( takeRestart( h.hooks ), undefined, raw.slice( 0, 60 ) );
	}
});
