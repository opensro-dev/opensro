/*
===========================================================================

guide-events-hud.test.mjs - which guide article is asked for, waits or opens

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const { createGuideEventsHud } = await import( "../../src/engine/runtime/ui/hud/guide-events-hud.ts" );

const PICTURE = "/assets/images/lesson.texture";
const TOWN = { regionId: 0x6000, x: 10, z: 20 };
const ALL_BUT_WALKING = 0x1fffff & ~2;

/*
================
open
================
*/
function open() {
	const sent = [], heard = [], loaded = new Set();
	const hud = createGuideEventsHud( { send: command => sent.push( command ), sound: name => heard.push( name ) } );
	const frame = /** @type {any} */ ({ paths: [], fontPath: "font", resources: { has: path => loaded.has( path ) } });
	const words = [ { kind: "image", path: PICTURE } ];
	const facts = /** @type {any} */ ({
		guide: { seenMask: 0, event: 0, country: 0 },
		bubble: undefined,
		articles: [ 1, 2, 5, 13 ].map( id => ({
			id,
			title: "Lesson " + id,
			tokens: words,
			european: id === 13 ? null : words
		}) ),
		pose: TOWN,
		monster: false,
		hp: 100,
		maxHp: 100
	});
	return { hud, frame, facts, sent, heard, loaded };
}

test("an event is asked for once, when its pictures are loaded", () => {
	const { hud, frame, facts, sent, loaded } = open();
	hud.follow( frame, facts );
	assert.deepEqual( [ sent.length, frame.paths ], [ 0, [ PICTURE ] ] );
	loaded.add( PICTURE );
	hud.follow( { ...frame, fontPath: null }, facts );
	assert.equal( sent.length, 0 );
	hud.follow( frame, facts );
	hud.follow( frame, facts );
	assert.deepEqual( sent, [ { kind: "guide-event", event: 1 } ] );
	hud.reset();
	hud.follow( frame, facts );
	assert.equal( sent.length, 2 );
});
test("the walking article waits for a step away from where the player started", () => {
	const { hud, frame, facts, sent, loaded } = open();
	loaded.add( PICTURE );
	const guide = { ...facts.guide, seenMask: ALL_BUT_WALKING };
	hud.follow( frame, { ...facts, guide, pose: null } );
	hud.follow( frame, { ...facts, guide } );
	hud.follow( frame, { ...facts, guide } );
	assert.equal( sent.length, 0 );
	hud.follow( frame, { ...facts, guide, pose: { ...TOWN, x: 11 } } );
	assert.deepEqual( sent, [ { kind: "guide-event", event: 2 } ] );
});
test("an event the European race has no article for is passed over", () => {
	const { hud, frame, facts, sent, loaded } = open();
	loaded.add( PICTURE );
	hud.follow( frame, { ...facts, guide: { seenMask: 1, event: 0, country: 1, pending: [ 13, 5 ] } } );
	assert.deepEqual( sent, [ { kind: "guide-event", event: 5 } ] );
});
test("the welcome and an open guide show at once; other events wait behind one sound", () => {
	const { hud, heard } = open();
	assert.equal( hud.observe( 0, false ), 0 );
	assert.equal( hud.observe( 1, false ), 1 );
	assert.equal( hud.observe( 1, false ), 0, "already shown" );
	assert.equal( hud.observe( 2, true ), 2 );
	assert.equal( hud.observe( 5, false ), 0 );
	assert.equal( hud.observe( 13, false ), 0 );
	assert.deepEqual( [ hud.waiting().event, heard ], [ 13, [ "quest" ] ] );
});
test("the bubble names the waiting article until its own bit is acked, and opening it says so", () => {
	const { hud, frame, facts, sent } = open();
	hud.observe( 5, false );
	hud.follow( frame, facts );
	assert.equal( hud.waiting().bubble, null, "a shard without bubbles" );
	hud.follow( frame, { ...facts, bubble: { seenMask: 0 } } );
	assert.deepEqual( hud.waiting().bubble, { event: 5, title: "Lesson 5" } );
	hud.follow( frame, { ...facts, bubble: { seenMask: 16 } } );
	assert.equal( hud.waiting().bubble, null );
	assert.equal( hud.take( true ), 5 );
	assert.deepEqual( sent, [ { kind: "bubble-guide-dismiss", event: 5 } ] );
	assert.deepEqual( [ hud.take( true ), sent.length, hud.waiting().event ], [ 0, 1, 0 ] );
});
