/*
===========================================================================

hotbar-later-cells.test.mjs - the v1.696 hotbar resolves its cells once

The later under-menu bar's cell controls, rects and digit art depend only
on the layout, yet the draw runs every frame. #5424 measured the
per-frame re-resolution (child walks, image-path spelling) as the
v1.696 HUD's largest avoidable allocation. These tests pin the contract:
one resolution per layout object, identical output on every frame, and
a fresh resolution when a new layout object is published.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const { createHotbarHud } = await import( "../../src/engine/runtime/ui/hud/hotbar-hud.ts" );
const { child } = await import( "../../src/engine/runtime/ui/hud/under-menu-bar-v1696.ts" );

// Later-bar control ids (nifundermenubar_title.2dt), as in hotbar-hud.ts.
const MOUSE_CELL = 50, FIRST_CELL = 40, MOUSE_DIGIT = 102, FIRST_DIGIT = 92;
// Cells on the later bar: the mouse cell plus ten keyed cells.
const CELL_COUNT = 11;
// The layout root's rect in the fakes below; cell rects are authored
// against it, and controlRect resolves them relative to it.
const ROOT_RECT = [ 10, 20, 800, 68 ];
// Frame origins the two draws of one layout use.
const ORIGIN_A = [ 100, 200 ], ORIGIN_B = [ 340, 200 ];

/*
================
control

One fake res-layout control with the importer's full field shape.
================
*/
function control( id, rect, texture = "", uv = [ 0, 0, 1, 0, 1, 1, 0, 1 ] ) {
	return {
		key: "k" + id,
		id,
		parent: "root",
		children: [],
		type: 0,
		className: "",
		rect,
		uv,
		frame: "",
		texture,
		text: "",
		textKey: "",
		color: 0,
		flags: 0,
		rootWord: 0
	};
}

/*
================
fakeLayout

A later under-menu layout holding every hotbar cell and digit, behind
a controls record that counts its own reads: how the tests observe a
re-resolution without instrumenting the draw.
================
*/
function fakeLayout() {
	const raw = {};
	const put = ( node ) => {
		raw[node.key] = node;
	};
	put( control( MOUSE_CELL, [ 30, 24, 32, 32 ] ) );
	for ( let n = 1; n < CELL_COUNT; n++ ) put( control( FIRST_CELL + n - 1, [ 30 + n * 36, 24, 32, 32 ] ) );
	put( control( MOUSE_DIGIT, [ 30, 58, 10, 12 ], "interface/ifcommon/com_qs_mouse.ddj" ) );
	for ( let n = 1; n < CELL_COUNT; n++ ) {
		put( control(
			FIRST_DIGIT + n - 1,
			[ 30 + n * 36, 58, 10, 12 ],
			"interface/ifcommon/com_qs_number.ddj",
			n === 1 ? [ 0, 0, 0.5, 0, 0.5, 1, 0, 1 ] : [ 0, 0, 1, 0, 1, 1, 0, 1 ]
		) );
	}
	let reads = 0;
	const controls = new Proxy( raw, {
		get( target, key, receiver ) {
			reads++;
			return Reflect.get( target, key, receiver );
		}
	} );
	const root = {
		...control( 1, ROOT_RECT ),
		key: "root",
		parent: null,
		children: Object.keys( raw )
	};
	return {
		layout: /** @type {any} */ ({
			format: "res-ui-layout",
			version: 2,
			reparented: [],
			images: null,
			name: "fake",
			root,
			controls
		}),
		reads: () => reads,
		resetReads: () => {
			reads = 0;
		}
	};
}

/*
================
fakeFrame

The authored frame the hotbar draw writes into, with stub draw helpers
that keep the quads they are handed.
================
*/
function fakeFrame() {
	return /** @type {any} */ ({
		w: 1024,
		h: 768,
		quads: [],
		controls: [],
		blocks: [],
		paths: [],
		full: [ 0, 0, 1024, 768 ],
		white: [ 1, 1, 1, 1 ],
		hover: null,
		pressed: null,
		focus: null,
		resources: { has: () => false },
		text: { quads: () => [] }
	});
}

/*
================
fakeHotbar

The hotbar under test: every dependency stubbed to the empty world, so a
draw is the later cells and digits and nothing else.
================
*/
function fakeHotbar() {
	return createHotbarHud(
		/** @type {any} */ ({
			draw: {
				rect: ( frame, r, color, texture, uv ) => frame.quads.push( { rect: r, texture, uv } ),
				image: ( frame, r, path, tint, uv ) => frame.quads.push( { rect: r, texture: path, uv } ),
				button: () => {},
				authoredImage: () => {},
				itemEffects: () => {},
				itemCount: () => {}
			},
			localization: { text: ( symbol, fallback ) => fallback },
			experimental: { state: () => ({ saved: { autoSelect: false } }) },
			iconPath: () => null,
			cosCommandContext: () => ({}),
			hudCopy: ( key ) => key,
			resources: { has: () => false },
			askPetTrainingState: () => {},
			keyMark: () => false
		})
	);
}

/*
================
fakeView

The HUD view lent to one draw: no game, no compact layout, the later
under-menu bar at the given origin.
================
*/
function fakeView( layout, origin ) {
	return /** @type {any} */ ({
		hudData: { bar: {} },
		game: null,
		compact: null,
		barX: 0,
		barY: 0,
		quickslotTime: 0,
		training: { skill: () => undefined },
		itemSlots: {},
		localQuickslots: [],
		underMenuBar: { layout, origin }
	});
}

test("child stops at the first matching child", () => {
	const fake = fakeLayout();
	const { layout } = fake;
	const target = child( layout, layout.root, FIRST_CELL );
	assert.equal( target?.id, FIRST_CELL );
	// The root lists the mouse cell first and the keyed cells after it;
	// the match is the second key, so a walk that stops there reads two
	// controls where a whole-list copy reads every one.
	assert.equal( fake.reads(), 2 );
	assert.equal( child( layout, layout.root, 9999 ), undefined );
});

test("later cells resolve once per layout and draw identically after", () => {
	const fake = fakeLayout();
	const hotbar = fakeHotbar();
	const first = fakeFrame();
	hotbar.draw( first, fakeView( fake.layout, ORIGIN_A ) );
	assert.ok( fake.reads() > 0 );
	assert.equal( first.controls.length, CELL_COUNT );
	assert.deepEqual(
		first.controls.map( c => c.id ),
		Array.from( { length: CELL_COUNT }, ( _, n ) => "hotbar:" + n )
	);
	// The mouse cell: origin + (cell rect - root rect).
	assert.deepEqual( first.controls[0].rect, [
		ORIGIN_A[0] + 30 - ROOT_RECT[0],
		ORIGIN_A[1] + 24 - ROOT_RECT[1],
		32,
		32
	] );
	const firstDigits = first.quads.map( q => [ q.texture, q.uv ] );
	assert.equal( firstDigits.length, CELL_COUNT );
	assert.ok( firstDigits.every( ( [path] ) => typeof path === "string" && path.length > 0 ) );

	fake.resetReads();
	const second = fakeFrame();
	hotbar.draw( second, fakeView( fake.layout, ORIGIN_B ) );
	// The same layout object is never resolved twice.
	assert.equal( fake.reads(), 0 );
	// The draw is unchanged apart from the origin shift.
	assert.deepEqual( second.quads.map( q => [ q.texture, q.uv ] ), firstDigits );
	assert.deepEqual( second.controls[0].rect, [
		ORIGIN_B[0] + 30 - ROOT_RECT[0],
		ORIGIN_B[1] + 24 - ROOT_RECT[1],
		32,
		32
	] );

	// A republished layout is a new object and resolves again.
	const republished = fakeLayout();
	const third = fakeFrame();
	hotbar.draw( third, fakeView( republished.layout, ORIGIN_A ) );
	assert.ok( republished.reads() > 0 );
	assert.deepEqual( third.quads.map( q => [ q.texture, q.uv ] ), firstDigits );
});
