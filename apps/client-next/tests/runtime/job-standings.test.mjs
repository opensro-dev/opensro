/*
===========================================================================

job-standings.test.mjs - the job guild standings window's text and pager

The drawer asks the HUD for both native and custom captions.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const { drawJobStandings } = await import( sourceFileUrl( "src/engine/runtime/ui/hud/job-standings.ts" ).href );
const { createPortCopy } = await import(
	sourceFileUrl( "src/engine/foundation/ui/port-copy.ts" ).href
);
const portCopy = createPortCopy();

const RANK = { job: 1, kind: 1, page: 0 };
const EMPTY = { title: "", slots: [], pages: 1, total: 0 };
const OWN = { alias: "Mira", grade: "3", amount: "1234", label: "", note: "" };
const NATIVE = new Map( [
	[ "UIIT_STT_CHAR_ALIAS", "Job alias" ],
	[ "UIIT_CTL_TC_HONOR_RANK", "Rank" ],
	[ "UIIT_CTL_TC_HONOR_CLASS", "Grade" ],
	[ "UIIT_CTL_WNETWORK_THIEF", "Thief" ],
	[ "UIIT_CTL_WNETWORK_HUNTER", "Hunter" ]
] );

/*
================
english

Resolve port captions before the shipped rows, as hudCopy does.
================
*/
function english( key ) {
	return portCopy( key ) || NATIVE.get( key ) || "";
}

/*
================
harness

A frame and the window's paint primitives, recording what the drawer
draws.
================
*/
function harness() {
	/** @type {any[]} */
	const quads = [];
	/** @type {any[]} */
	const buttons = [];
	/** @type {string[]} */
	const boxes = [];
	/** @type {{ w: number, h: number, white: number[], quads: any[], text: { quads: ( value: string, r: any ) => any[] } }} */
	const frame = {
		w: 1280,
		h: 720,
		white: [ 1, 1, 1, 1 ],
		quads: [],
		text: { quads: ( value, r ) => [ { value, r } ] }
	};
	const draw = {
		beginWindow: () => [ 0, 0, 0, 0 ],
		endWindow: () => {},
		windowOrigin: () => [ 0, 0 ],
		windowBox: ( _, spec ) => boxes.push( spec.title ),
		closeButton: () => {},
		rect: () => {},
		image: () => {},
		button: ( _, spec ) => buttons.push( spec )
	};
	const run = ( rank, page, own, copy ) => {
		frame.quads.length = 0;
		buttons.length = 0;
		boxes.length = 0;
		drawJobStandings( frame, "job-rank", draw, rank, page, own, copy );
		return { shown: frame.quads.map( quad => quad.value ), buttons, boxes };
	};
	return { run };
}

test("both standings windows ask the HUD for every caption", () => {
	const { run } = harness();
	const seen = new Set();
	const copy = key => {
		seen.add( key );
		assert.ok( english( key ), key );
		return "{" + key + "}";
	};
	for ( const kind of [ 0, 1 ] ) {
		for ( const own of [ null, OWN ] ) {
			const { shown, buttons, boxes } = run( { ...RANK, kind }, EMPTY, own, copy );
			const captions = [ ...shown, ...boxes, ...buttons.map( button => button.value ) ];
			const numbers = new Set( [ "-", "0", "1,234" ] );
			captions.filter( value => !numbers.has( value ) ).forEach( value => assert.match( value, /^\{UIIT_/ ) );
		}
	}
	run( { ...RANK, job: 2 }, EMPTY, null, copy );
	run( { ...RANK, job: 3 }, EMPTY, null, copy );
	for ( const key of NATIVE.keys() ) assert.ok( seen.has( key ), key );
});

test("weekly standings preserve the score, alias, count and pager", () => {
	const { run } = harness();
	const page = { ...EMPTY, total: 12, pages: 2 };
	const { shown, buttons, boxes } = run( RANK, page, OWN, english );
	assert.equal( boxes[0], "Trader  /  Weekly Donations" );
	assert.ok( shown.includes( "Rank" ) );
	assert.ok( shown.includes( "Mira   /   Grade 3" ) );
	assert.ok( shown.includes( "1,234" ) );
	assert.ok( shown.includes( "Page 1 / 2" ) );
	assert.ok( shown.includes( "12 entries" ) );
	assert.deepEqual( buttons.map( button => button.value ), [ "Previous", "Next" ] );
	assert.equal( buttons[0].disabled, true );
	assert.equal( buttons[1].disabled, false );
});

test("activity standings use native names and a singular count", () => {
	const { run } = harness();
	const slot = { 10: "1", 11: "Mira", 12: "3", 13: "50%", 14: "Scout" };
	const page = { ...EMPTY, total: 1, slots: [ slot ] };
	const { shown, boxes } = run( { ...RANK, job: 3, kind: 0 }, page, null, english );
	assert.equal( boxes[0], "Hunter  /  Activity rankings" );
	assert.ok( shown.includes( "1 entry" ) );
	assert.ok( shown.includes( "Job alias" ) );
	assert.ok( shown.includes( "Grade" ) );
	assert.ok( shown.includes( "50%" ) );
	assert.ok( shown.includes( "Scout" ) );
});
