/*
===========================================================================

viewer-batch.test.mjs - a batch still page draws its next monster

The catalogue's portraits run in one page (batch=1): after a monster's
still, or its failure, the viewer keeps its owners (frame() answers "idle",
never "done") and scope.window.__viewerNext puts the next monster in its place
under a new gid. The character owner keeps per-gid state, so reusing the
old gid drew the previous model.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createViewer } = await import( "../../src/engine/runtime/viewer/viewer.ts" );
const { createViewerTimeline } = await import( "../../src/engine/runtime/viewer/viewer-timeline.ts" );

/*
================
quietTimeline

The load timeline a test host carries: a still clock and no log.
================
*/
function quietTimeline() {
	return {
		timeline: createViewerTimeline( false, { now: () => 0, origin: 0, log() {} } ),
		downloads: () => []
	};
}
// The page globals the viewer installs (__viewerStill, __viewerNext), untyped
// in this test: the fakes stand in for browser objects.
const scope = /** @type {any} */ (globalThis);

/*
================
fakeHost

A viewer host whose character owner knows only the given monsters and
records every lifecycle event. Nothing ever draws, so a known monster
stays loading.
================
*/
function fakeHost( search, known ) {
	const lifecycle = /** @type {any[]} */ ([]);
	let wakes = 0;
	const host = {
		...quietTimeline(),
		canvas: { width: 0, height: 0 },
		picture: { clientWidth: 0, clientHeight: 0, addEventListener() {} },
		search,
		wake: () => wakes++,
		renderer: { setViewerLight() {}, phase: () => "running", setUi() {}, frame() {} },
		characters: {
			receiveLifecycle: events => lifecycle.push( ...events ),
			step() {},
			ready: () => false,
			knows: entity => known.includes( entity.refObjId ),
			itemType: () => undefined,
			dressed: () => false,
			describe: entity => known.includes( entity.refObjId ) ? { model: "described" } : undefined,
			linkedRide: () => undefined,
			error: () => null
		}
	};
	return { host: /** @type {any} */ (host), lifecycle, wakes: () => wakes };
}

/*
================
withBrowserGlobals

window and navigator.gpu as the viewer page has them, restored after.
================
*/
async function withBrowserGlobals( run ) {
	const window = Object.getOwnPropertyDescriptor( globalThis, "window" ),
		navigator = Object.getOwnPropertyDescriptor( globalThis, "navigator" ),
		ratio = Object.getOwnPropertyDescriptor( globalThis, "devicePixelRatio" );
	const page = /** @type {any} */ ({ opener: null, addEventListener() {}, removeEventListener() {} });
	page.parent = page;
	Object.defineProperty( globalThis, "window", { value: page, configurable: true, writable: true } );
	Object.defineProperty( globalThis, "navigator", { value: { gpu: {} }, configurable: true } );
	Object.defineProperty( globalThis, "devicePixelRatio", { value: 1, configurable: true } );
	try {
		await run();
	} finally {
		if ( window ) Object.defineProperty( globalThis, "window", window );
		else delete scope.window;
		if ( navigator ) Object.defineProperty( globalThis, "navigator", navigator );
		else delete scope.navigator;
		if ( ratio ) Object.defineProperty( globalThis, "devicePixelRatio", ratio );
		else delete scope.devicePixelRatio;
	}
}

test("a batch page keeps its owners after a failed monster and draws the next under a new gid", () =>
	withBrowserGlobals( async () => {
		const { host, lifecycle, wakes } = fakeHost( "?monster=99&still=1&batch=1", [ 1933 ] );
		const viewer = createViewer( host );
		assert.deepEqual( lifecycle.map( e => [ e.kind, e.gid ?? e.entity.gid ] ), [ [ "spawn", 1 ] ] );
		const first = scope.window.__viewerStill;
		// 99 is unknown: the still fails, but the batch keeps its owners.
		assert.equal( viewer.frame( 0 ), "idle" );
		await assert.rejects( first, /unknown-monster/ );
		assert.equal( viewer.frame( 16 ), "idle" );
		// The next monster replaces it under the following gid and wakes the loop.
		const before = wakes();
		const next = scope.window.__viewerNext( 1933 );
		assert.equal( scope.window.__viewerStill, next );
		assert.deepEqual( lifecycle.slice( 1 ).map( e => [ e.kind, e.gid ?? e.entity.gid, e.entity?.refObjId ] ), [
			[ "despawn", 1, undefined ],
			[ "spawn", 2, 1933 ]
		] );
		assert.equal( wakes(), before + 1 );
		// Still loading: the page draws on.
		assert.equal( viewer.frame( 32 ), "draw" );
		// A second request before this one settles is refused, not interleaved.
		await assert.rejects( scope.window.__viewerNext( 1933 ), /bad-request/ );
	} ));

test("the gap between two monsters passes before the next one spawns, and its particles start over", () =>
	withBrowserGlobals( async () => {
		const { host } = fakeHost( "?monster=99&still=1&batch=1", [ 1933 ] );
		const order = /** @type {string[]} */ ([]);
		let clock = 0;
		const receive = host.characters.receiveLifecycle;
		host.characters.receiveLifecycle = events => {
			order.push( ...events.map( event => event.kind ) );
			receive( events );
		};
		host.characters.step = ( entities, _gameplay, seconds ) => {
			order.push( `step ${entities.length}` );
			clock = seconds;
		};
		host.renderer.restartParticleRandom = () => order.push( "random" );
		const viewer = createViewer( host );
		const first = scope.window.__viewerStill;
		viewer.frame( 0 );
		await assert.rejects( first, /unknown-monster/ );
		order.length = 0;
		void scope.window.__viewerNext( 1933 );
		assert.deepEqual( order, [ "despawn", "step 0", "spawn", "random" ] );
		const gapEnd = clock;
		assert.equal( gapEnd % 1, 0, "every monster begins on a whole second" );
		viewer.frame( 16 );
		assert.equal( clock, gapEnd, "the new monster's first step adds no time to its animation" );
	} ));

test("a batch page describes a monster without drawing it, then draws the next", () =>
	withBrowserGlobals( async () => {
		const { host, lifecycle } = fakeHost( "?monster=1933&still=1&batch=1", [ 1933 ] );
		const viewer = createViewer( host );
		const described = scope.window.__viewerDescribe( 1933 );
		// The described monster replaced the page's own under a new gid.
		assert.deepEqual( lifecycle.map( e => [ e.kind, e.gid ?? e.entity.gid ] ), [
			[ "spawn", 1 ],
			[ "despawn", 1 ],
			[ "spawn", 2 ]
		] );
		// One frame steps the presentation and settles the description.
		assert.equal( viewer.frame( 0 ), "idle" );
		assert.deepEqual( await described, { model: "described" } );
		// A second description while one is in flight is refused.
		const second = scope.window.__viewerDescribe( 1933 );
		await assert.rejects( scope.window.__viewerDescribe( 1933 ), /bad-request/ );
		assert.equal( viewer.frame( 16 ), "idle" );
		assert.deepEqual( await second, { model: "described" } );
		// After a description the page can still draw: __viewerNext arms a still.
		const still = scope.window.__viewerNext( 1933 );
		assert.equal( scope.window.__viewerStill, still );
	} ));

test("a batch description of an unknown monster fails like its still", () =>
	withBrowserGlobals( async () => {
		const { host } = fakeHost( "?monster=99&still=1&batch=1", [] );
		const viewer = createViewer( host );
		const described = scope.window.__viewerDescribe( 99 );
		// The frame names the monster unknown, which rejects the description.
		assert.equal( viewer.frame( 0 ), "idle" );
		await assert.rejects( described, /unknown-monster/ );
	} ));

test("a single still still disposes its owners when it ends", () =>
	withBrowserGlobals( async () => {
		const { host } = fakeHost( "?monster=99&still=1", [] );
		const viewer = createViewer( host );
		assert.equal( viewer.frame( 0 ), "done" );
		await assert.rejects( scope.window.__viewerStill, /unknown-monster/ );
		assert.equal( scope.window.__viewerNext, undefined );
	} ));

/*
================
framingHost

A viewer host whose known monsters load at once and frame, and whose
character owner reports a glow (8EA960) on the gids in glowing, never yet
drawn. Counts the still readbacks, which never answer.
================
*/
function framingHost( search, known, glowing ) {
	let reads = 0;
	const host = {
		...quietTimeline(),
		canvas: { width: 100, height: 100 },
		picture: { clientWidth: 100, clientHeight: 100, addEventListener() {} },
		search,
		wake: () => {},
		renderer: {
			setViewerLight() {},
			phase: () => "running",
			adapterFacts: () => null,
			setUi() {},
			frame() {},
			characterBounds: () => [ -1, 0, -1, 1, 2, 1 ],
			readDoll: () => {
				reads++;
				return new Promise( () => {} );
			}
		},
		characters: {
			receiveLifecycle() {},
			step() {},
			ready: () => true,
			knows: entity => known.includes( entity.refObjId ),
			itemType: () => undefined,
			dressed: () => true,
			glows: gid => glowing.includes( gid ),
			effects: () => "none",
			glowing: () => false,
			linkedRide: () => undefined,
			error: () => null
		}
	};
	return { host: /** @type {any} */ (host), reads: () => reads };
}

test("a batch page's next monster waits for its own glow", () =>
	withBrowserGlobals( async () => {
		// The first monster (gid 1) is unknown; the next (gid 2) glows.
		const { host, reads } = framingHost( "?monster=99&still=1&batch=1", [ 1933 ], [ 2 ] );
		const viewer = createViewer( host );
		assert.equal( viewer.frame( 0 ), "idle" );
		await assert.rejects( scope.window.__viewerStill, /unknown-monster/ );
		scope.window.__viewerNext( 1933 ).catch( () => {} );
		for ( let t = 16; t <= 1000; t += 16 ) assert.equal( viewer.frame( t ), "draw" );
		assert.equal( reads(), 0, "no still is read before the glow draws" );
	} ));

/*
================
latchHost

A viewer host whose character owner latches a named load failure on
demand and whose known monster becomes ready when told. Readbacks never
answer, so a still that reaches one is known by the read count alone.
================
*/
function latchHost( search ) {
	let reads = 0, latched = null, readyNow = false;
	const host = {
		...quietTimeline(),
		canvas: { width: 100, height: 100 },
		picture: { clientWidth: 100, clientHeight: 100, addEventListener() {} },
		search,
		wake: () => {},
		renderer: {
			setViewerLight() {},
			phase: () => "running",
			adapterFacts: () => null,
			setUi() {},
			frame() {},
			characterBounds: () => [ -1, 0, -1, 1, 2, 1 ],
			readDoll: () => {
				reads++;
				return new Promise( () => {} );
			}
		},
		characters: {
			receiveLifecycle() {},
			step() {},
			ready: () => readyNow,
			knows: () => true,
			itemType: () => undefined,
			dressed: () => true,
			glows: () => false,
			effects: () => "none",
			glowing: () => false,
			linkedRide: () => undefined,
			error: () => latched,
			failure: () => latched ? { path: "/assets/res/tomb/flame.bsr", message: "model part failed to load" } : null
		}
	};
	return {
		host: /** @type {any} */ (host),
		reads: () => reads,
		latch: ( value ) => {
			latched = value;
		},
		setReady: ( value ) => {
			readyNow = value;
		}
	};
}

test("a still waits out a latched failure and reaches its readback once healed", () =>
	withBrowserGlobals( async () => {
		const { host, reads, latch, setReady } = latchHost( "?monster=1933&still=1&batch=1" );
		const viewer = createViewer( host );
		let rejected = /** @type {any} */ (null);
		scope.window.__viewerStill.then( () => {}, error => {
			rejected = error;
		} );
		// The latch is up and the model has not landed: the still draws on
		// instead of failing on a failure that may not even be its own.
		latch( "asset failed" );
		assert.equal( viewer.frame( 0 ), "draw" );
		assert.equal( viewer.frame( 16 ), "draw" );
		// Healed, and the model lands: the still reaches its readback.
		latch( null );
		setReady( true );
		for ( let now = 32; now <= 400 && reads() === 0; now += 16 ) viewer.frame( now );
		assert.equal( reads(), 1, "the healed still reaches its readback" );
		await Promise.resolve();
		assert.equal( rejected, null, "the healed still never rejected" );
	} ));

test("a still fails named at the drawing bound, and the next row is not condemned by the stale latch", () =>
	withBrowserGlobals( async () => {
		const { host, reads, latch, setReady } = latchHost( "?monster=1933&still=1&batch=1" );
		const viewer = createViewer( host );
		const first = scope.window.__viewerStill;
		let rejected = /** @type {any} */ (null);
		first.then( () => {}, error => {
			rejected = error;
		} );
		latch( "asset failed" );
		// The model never lands. 300 frames in, the still is still pending:
		// a deterministic failure now costs the full window, by design.
		for ( let now = 0; now <= 300000; now += 1000 ) viewer.frame( now );
		await Promise.resolve();
		assert.equal( rejected, null, "no rejection before the drawing bound" );
		// One more frame crosses it: the failure names its asset.
		assert.equal( viewer.frame( 301000 ), "idle" );
		await assert.rejects( first, /asset-load: \/assets\/res\/tomb\/flame\.bsr: model part failed to load$/ );
		// The latch is still up - it is the previous row's failure - but the
		// next monster loads fine and must reach its own readback.
		const second = scope.window.__viewerNext( 1933 );
		let rejectedSecond = /** @type {any} */ (null);
		second.then( () => {}, error => {
			rejectedSecond = error;
		} );
		setReady( true );
		for ( let now = 302000; now <= 302400 && reads() === 0; now += 16 ) viewer.frame( now );
		assert.equal( reads(), 1, "the next row reaches its readback behind the stale latch" );
		await Promise.resolve();
		assert.equal( rejectedSecond, null, "the next row never rejected" );
	} ));

test("an interactive view waits out a latched failure and fails named at the drawing bound", () =>
	withBrowserGlobals( async () => {
		const { host, latch, setReady } = latchHost( "?monster=1933" );
		const viewer = createViewer( host );
		let rejected = /** @type {any} */ (null);
		scope.window.__viewerStill.then( () => {}, error => {
			rejected = error;
		} );
		latch( "asset failed" );
		setReady( true );
		// No early death (#2772): the latch may be one refused part the
		// wearer still draws without, so the view draws on like a still.
		assert.equal( viewer.frame( 0 ), "draw" );
		for ( let now = 1000; now <= 300000; now += 1000 ) viewer.frame( now );
		await Promise.resolve();
		assert.equal( rejected, null, "no rejection before the drawing bound" );
		// One more frame crosses it: the failure names its asset.
		assert.equal( viewer.frame( 301000 ), "done" );
		await assert.rejects(
			scope.window.__viewerStill,
			/asset-load: \/assets\/res\/tomb\/flame\.bsr: model part failed to load$/
		);
	} ));

/*
================
clockHost

A viewer host whose known monster lands after loadFrames frames and
frames at once; it records the presentation seconds of every step. Its
readbacks never answer, so the last step before the first read is the
moment the still shows.
================
*/
function clockHost( search, loadFrames ) {
	let reads = 0, frames = 0;
	const steps = /** @type {number[]} */ ([]);
	const host = {
		...quietTimeline(),
		canvas: { width: 100, height: 100 },
		picture: { clientWidth: 100, clientHeight: 100, addEventListener() {} },
		search,
		wake: () => {},
		renderer: {
			setViewerLight() {},
			phase: () => "running",
			adapterFacts: () => null,
			setUi() {},
			frame() {},
			characterBounds: () => [ -1, 0, -1, 1, 2, 1 ],
			readDoll: () => {
				reads++;
				return new Promise( () => {} );
			}
		},
		characters: {
			receiveLifecycle() {},
			step: ( _entities, _input, seconds ) => {
				frames++;
				steps.push( seconds );
			},
			ready: () => frames > loadFrames,
			knows: () => true,
			itemType: () => undefined,
			dressed: () => true,
			glows: () => false,
			effects: () => "none",
			glowing: () => false,
			linkedRide: () => undefined,
			error: () => null
		}
	};
	return {
		host: /** @type {any} */ (host),
		reads: () => reads,
		steps,
		reset: ( frames_ ) => {
			frames = 0;
			loadFrames = frames_;
		}
	};
}

/*
================
shownAt

Draws with the given frame times until the first readback and returns
the presentation seconds of the frame it reads.
================
*/
function shownAt( viewer, harness, times ) {
	for ( const now of times ) {
		viewer.frame( now );
		if ( harness.reads() ) return harness.steps.at( -1 );
	}
	throw Error( "the still never reached its readback" );
}

test("a still shows the same moment however long its model took and however the frames fell", () =>
	withBrowserGlobals( async () => {
		const quick = clockHost( "?monster=1933&still=1&batch=1", 1 );
		scope.window.__viewerStill?.catch( () => {} );
		const fast = shownAt( createViewer( quick.host ), quick, [ 0, 16, 33, 50, 66, 83, 100, 116 ] );
		const slow = clockHost( "?monster=1933&still=1&batch=1", 40 );
		const irregular = Array.from( { length: 200 }, ( _, i ) => i * 97 + (i % 3) * 41 );
		const late = shownAt( createViewer( slow.host ), slow, irregular );
		// Wall time would show the slow model seconds later in its animation.
		assert.equal( late, fast );
		assert.ok( fast < 1, "the still shows its first presentation moments, not a load's length" );
	} ));

test("a batch's presentation clock never runs back between monsters", () =>
	withBrowserGlobals( async () => {
		const harness = clockHost( "?monster=1933&still=1&batch=1", 1 );
		const viewer = createViewer( harness.host );
		const first = scope.window.__viewerStill;
		first.catch( () => {} );
		shownAt( viewer, harness, Array.from( { length: 20 }, ( _, i ) => i * 16 ) );
		// The readback never answers: the drawing bound ends this monster, so
		// the batch takes the next one.
		for ( let now = 1000; now <= 301000; now += 1000 ) viewer.frame( now );
		await assert.rejects( first, /timeout/ );
		const lastOfFirst = Math.max( ...harness.steps );
		harness.reset( 1 );
		const from = harness.steps.length;
		scope.window.__viewerNext( 1933 ).catch( () => {} );
		viewer.frame( 302000 );
		viewer.frame( 302016 );
		const next = harness.steps.slice( from );
		assert.ok( next.length > 0, "the next monster steps" );
		// Past the 1.5 s a departed doll's fading copy lives
		// (characters.ts retireDespawned): it retires before the next draws.
		assert.ok( Math.min( ...next ) - lastOfFirst >= 1.5, `next ${next} after ${lastOfFirst}` );
	} ));

/*
================
batchStill

Draws one monster of a batch until its readback is asked for, then lets
the drawing bound end it so the batch takes the next. Returns the monster's
own presentation time at the moment its still shows (seconds since its
first step) and the batch clock's absolute seconds then.
================
*/
async function batchStill( viewer, harness, still, start ) {
	still.catch( () => {} );
	const from = harness.steps.length, reads = harness.reads();
	let now = start;
	while ( harness.reads() === reads ) {
		viewer.frame( now );
		now += 16;
		if ( now - start > 60000 ) throw Error( "the still never reached its readback" );
	}
	const shown = harness.steps.at( -1 ), first = harness.steps[from];
	for ( let at = now + 1000; at <= now + 301000; at += 1000 ) viewer.frame( at );
	await assert.rejects( still, /timeout/ );
	return { own: shown - first, absolute: shown, next: now + 302000 };
}

test("a monster's still is the same moment wherever it falls in a batch", () =>
	withBrowserGlobals( async () => {
		// The batch clock keeps running across monsters (BATCH_GAP_MS), but a
		// new monster is a new gid, and actor-motion.ts starts its idle at its
		// own first step (state.started, age = seconds - started). So the
		// picture reads the monster's own time, which must not depend on what
		// was drawn before it.
		const harness = clockHost( "?monster=1933&still=1&batch=1", 1 );
		const viewer = createViewer( harness.host );
		const first = await batchStill( viewer, harness, scope.window.__viewerStill, 0 );
		harness.reset( 25 );
		const other = await batchStill( viewer, harness, scope.window.__viewerNext( 1934 ), first.next );
		harness.reset( 7 );
		const third = await batchStill( viewer, harness, scope.window.__viewerNext( 1933 ), other.next );
		assert.ok( third.absolute - first.absolute >= 4, "the batch clock ran on between the two draws" );
		assert.equal( third.own, first.own );
	} ));
