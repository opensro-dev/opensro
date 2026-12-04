/*
===========================================================================

ui-drawn-art-first.test.mjs - a drawn window's art is loaded before warm-only art

The retail client opens a window on the frame its answer arrives (the
fortress war application, client 75518D -> 69EA10, builds, centres and
shows it in one call). The port holds a window until its art is resident
(frame/admission.ts), and since #5468 world entry demands about 1,800
images it only warms. ui/resources/resources.ts must therefore request
the art of the windows the frame draws before the warm set, or an open
window waits behind the warm-up (#5595).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createUiAssets } = await import( "../../src/engine/runtime/ui/resources/resources.ts" );

const ORIGIN = "https://fixture.invalid/";
// The interface lane's concurrent requests, and the loads served per step.
const LANE_SLOTS = 2;
const SERVED_PER_STEP = 2;
const WARM_IMAGES = 1200;
const WINDOW_IMAGES = 8;
// A loader that serves the window's art first needs ceil(8 / 2) steps plus
// the requests already in flight when the window opened.
const MAX_STEPS = 8;

/*
================
laneFake

An asset owner with a small interface lane that serves a few images per
step, oldest request first, as the worker does.
================
*/
function laneFake() {
	const pending = new Map();
	let nextId = 0, ready = new Set();
	return {
		available: () => Math.max( 0, LANE_SLOTS - pending.size ),
		request: url => {
			pending.set( ++nextId, new URL( url ).pathname );
			return nextId;
		},
		take: id => {
			if ( !ready.has( id ) ) return null;
			pending.delete( id );
			ready.delete( id );
			return { kind: "image", id, image: { width: 1, height: 1, close() {} } };
		},
		cancel: id => pending.delete( id ),
		// One worker tick: the oldest requests finish.
		tick() {
			ready = new Set( [ ...pending.keys() ].slice( 0, SERVED_PER_STEP ) );
		}
	};
}

const images = ( prefix, count ) => Array.from( { length: count }, ( _, i ) => `/assets/${prefix}${i}.png` );

test("a window opened during the warm-up gets its art before the warm set", () => {
	const assets = laneFake();
	const loader = createUiAssets( /** @type {any} */ (assets), () => {}, ORIGIN, () => {} );
	const early = images( "warm-early/", WARM_IMAGES / 2 ), late = images( "warm-late/", WARM_IMAGES / 2 );
	let now = 0;
	// World entry: the warm-up is under way.
	for ( let i = 0; i < 10; i++ ) {
		assets.tick();
		loader.step( Object.freeze( [ ...early, ...late ] ), now += 16 );
	}
	// The answer arrives: the window's art sits among the warm demand, as a
	// window drawn after the HUD's inline warm pushes does in ui.ts.
	const window = images( "window/", WINDOW_IMAGES );
	const demand = Object.freeze( [ ...early, ...window, ...late ] );
	let steps = 0;
	while ( !window.every( path => loader.has( path ) ) && steps < WARM_IMAGES ) {
		const drawn = window.filter( path => !loader.has( path ) );
		assets.tick();
		loader.step( demand, now += 16, drawn );
		steps++;
	}
	assert.ok( steps <= MAX_STEPS, `the window's art took ${steps} steps behind the warm set` );
});

test("drawn art outside the demand is not requested", () => {
	const assets = laneFake();
	const loader = createUiAssets( /** @type {any} */ (assets), () => {}, ORIGIN, () => {} );
	const requested = [];
	const request = assets.request;
	assets.request = url => {
		requested.push( new URL( url ).pathname );
		return request( url );
	};
	loader.step( Object.freeze( [ "/assets/a.png" ] ), 0, [ "/assets/stale.png" ] );
	assert.deepEqual( requested, [ "/assets/a.png" ] );
});
