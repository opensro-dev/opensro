/*
===========================================================================

delay-bars.test.mjs - the bars of a return scroll and of a quest gathering

A row shows while its delay runs, the gathering above the return scroll, and
each has a Cancel of its own.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { painted } from "../helpers/noted-paint.mjs";
const { delayRows, drawDelayBars } = await import( "../../src/engine/runtime/ui/hud/delay-bars.ts" );

const SCROLL = /** @type {any} */ ({ name: "Return Scroll", startedAtMs: 0, durationMs: 1000 });
const GATHERING = /** @type {any} */ ({ refId: 7, startedAtMs: 0, durationMs: 1000 });
const title = refId => "Quest " + refId;
const ids = ( game, now = 0 ) => delayRows( game, now, title ).map( row => row.id );

test("a row shows while its delay runs", () => {
	const both = { returnScroll: SCROLL, questGathering: GATHERING };
	assert.deepEqual( delayRows( both, 0, title ).map( row => [ row.id, row.name, row.collection ] ), [
		[ "return-cancel", "Return Scroll", false ],
		[ "gathering-cancel", "Quest 7", true ]
	] );
	assert.deepEqual( ids( both, 999 ), [ "return-cancel", "gathering-cancel" ] );
	assert.deepEqual( ids( both, 1000 ), [ "return-cancel" ], "the server ends the scroll" );
	assert.deepEqual( ids( { questGathering: { ...GATHERING, durationMs: 0 } }, 5000 ), [ "gathering-cancel" ] );
	assert.deepEqual( [ ids( {} ), ids( null ) ], [ [], [] ] );
});

test("each bar has its name, its filled part and its Cancel", () => {
	const rows = delayRows( { returnScroll: SCROLL, questGathering: GATHERING }, 500, title );
	const { frame } = painted( frame => {
		frame.hover = "gathering-cancel";
		frame.pressed = "return-cancel";
		drawDelayBars( frame, rows, 500 );
	} );
	const pictures = frame.quads.filter( quad => quad.texture ), art = pictures.map( quad => quad.texture );
	assert.deepEqual( frame.quads.filter( quad => quad.value ).map( quad => quad.value ), [
		"Return Scroll",
		"Quest 7"
	] );
	assert.deepEqual( frame.paths, art );
	assert.deepEqual( art.map( path => /casting_(\w+)\./.exec( path )?.[1] ), [
		"window",
		"cancel_press",
		"gauge_return",
		"window",
		"cancel_focus",
		"gauge_collection"
	] );
	assert.deepEqual( pictures.filter( quad => quad.texture.includes( "gauge" ) ).map( quad => quad.uv[2] ), [
		0.5,
		0.5
	] );
	assert.deepEqual( frame.controls.map( c => [ c.id, c.label, c.kind ] ), [
		[ "return-cancel", "UIIT_CTL_CANCEL", "button" ],
		[ "gathering-cancel", "UIIT_CTL_CANCEL", "button" ]
	] );
	assert.ok( frame.blocks[1][1] + frame.blocks[1][3] <= frame.blocks[0][1], "the second stands above the first" );
	assert.deepEqual(
		frame.controls.map( c => c.rect.slice( 0, 2 ) ),
		[ pictures[1], pictures[4] ].map( q => q.rect.slice( 0, 2 ) )
	);
});

test("a picture that is not there yet is asked for, not drawn", () => {
	const { frame } = painted( frame => {
		frame.resources = { ...frame.resources, has: () => false };
		drawDelayBars( frame, delayRows( { returnScroll: SCROLL }, 500, title ), 500 );
	} );
	assert.equal( frame.paths.length, 3 );
	assert.equal( frame.quads.length, 1 );
});
