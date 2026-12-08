/*
===========================================================================

ui-demand-reorder.test.mjs - a reordered UI demand on a settled owner

The HUD rebuilds its image demand list on every layout, and its order
moves while the set of images stays put. ui/resources/resources.ts lets a
settled owner skip such a list (nothing to load, nothing to release), but an
owner still loading must follow the new order, and a real change must still
load and release.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createUiAssets } = await import( "../../src/engine/runtime/ui/resources/resources.ts" );

const ORIGIN = "https://fixture.invalid/";
// The interface lane's concurrent requests.
const LANE_SLOTS = 2;

/*
================
laneFake

An asset owner whose requests finish when the test serves them, with a
log of every request and cancellation.
================
*/
function laneFake() {
	const pending = new Map(), ready = new Set(), log = [];
	let nextId = 0;
	return {
		log,
		available: () => Math.max( 0, LANE_SLOTS - pending.size ),
		request: url => {
			const path = new URL( url ).pathname;
			pending.set( ++nextId, path );
			log.push( "request " + path );
			return nextId;
		},
		take: id => {
			if ( !ready.has( id ) ) return null;
			pending.delete( id );
			ready.delete( id );
			return { kind: "image", id, image: { width: 1, height: 1, close() {} } };
		},
		cancel: id => {
			log.push( "cancel " + pending.get( id ) );
			pending.delete( id );
		},
		// Every request in flight finishes.
		serve() {
			for ( const id of pending.keys() ) ready.add( id );
		}
	};
}

const images = ( prefix, count ) => Array.from( { length: count }, ( _, i ) => `/assets/${prefix}${i}.png` );

/*
================
settledOwner

An owner that has loaded every path of demand.
================
*/
function settledOwner( demand ) {
	const assets = laneFake();
	const loader = createUiAssets( /** @type {any} */ (assets), () => {}, ORIGIN, () => {} );
	let now = 0;
	for ( let i = 0; i < demand.length && !demand.every( path => loader.has( path ) ); i++ ) {
		loader.step( demand, now += 16 );
		assets.serve();
	}
	loader.step( demand, now += 16 );
	assert.ok( demand.every( path => loader.has( path ) ), "the fixture demand loads" );
	return { assets, loader, now };
}

test("a settled owner ignores a reordered and repeated demand", () => {
	const demand = images( "hud/", 6 );
	const { assets, loader, now } = settledOwner( demand );
	const before = assets.log.length;
	const reordered = [ ...demand ].reverse().concat( demand[2], demand[0] );
	assert.equal( loader.step( reordered, now + 16 ), false );
	assert.equal( loader.step( [ ...reordered ], now + 32 ), false );
	assert.deepEqual( assets.log.slice( before ), [], "no request or cancellation" );
	assert.ok( demand.every( path => loader.has( path ) ) );
});

test("a settled owner still loads a new image and keeps the old ones", () => {
	const demand = images( "hud/", 6 );
	const { assets, loader, now } = settledOwner( demand );
	const before = assets.log.length;
	const grown = [ ...demand ].reverse().concat( "/assets/new.png" );
	loader.step( grown, now + 16 );
	assert.deepEqual( assets.log.slice( before ), [ "request /assets/new.png" ] );
	// A demand of the same size as the wanted set but naming another image
	// is a change too.
	const swapped = [ ...demand.slice( 1 ), "/assets/other.png", "/assets/new.png" ];
	assets.serve();
	loader.step( swapped, now + 32 );
	assert.ok( assets.log.includes( "request /assets/other.png" ) );
	assert.ok( loader.has( "/assets/new.png" ) );
});

test("an owner still loading follows a reordered demand", () => {
	const assets = laneFake();
	const loader = createUiAssets( /** @type {any} */ (assets), () => {}, ORIGIN, () => {} );
	const demand = images( "warm/", 8 );
	loader.step( demand, 16 );
	assert.deepEqual( assets.log, [ "request /assets/warm/0.png", "request /assets/warm/1.png" ] );
	assets.serve();
	// The same set, last image first: the next free slots go to it.
	loader.step( [ demand[7], ...demand.slice( 0, 7 ) ], 32 );
	assert.deepEqual( assets.log.slice( 2 ), [ "request /assets/warm/7.png", "request /assets/warm/2.png" ] );
});
