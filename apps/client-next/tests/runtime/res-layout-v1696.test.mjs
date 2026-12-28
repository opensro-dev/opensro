/*
===========================================================================
res-layout-v1696.test.mjs - later res-ui decoding and geometry
===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
const model = await import( "../../src/engine/foundation/ui/res-layout.ts" );
const { createResLayoutWindow } = await import( "../../src/engine/runtime/ui/res-layout/res-layout.ts" );
const raw = JSON.parse(
	readFileSync( new URL( "../fixtures/res-ui-v1696/nifundermenubar_title.json", import.meta.url ), "utf8" )
);
// The v1.696 set with nothing shared, and with one texture and one whole
// frame shared with v1.150 (the index's shared list, #5148).
const V1696_IMAGES = model.resLayoutImages( model.RES_LAYOUT_V1696_IMAGE_ROOT );
const SHARED_IMAGES = model.resLayoutImages( model.RES_LAYOUT_V1696_IMAGE_ROOT, [
	"interface/same",
	"interface/frame_",
	"interface/frame_left_up",
	"interface/frame_mid_up"
] );
const V1150_ROOT = "/assets/images/Media_extracted/";
const BUTTON_TYPE = 4;
const BUTTON_TEXTURE = "interface/button.ddj";
const BUTTON_BASE = "/assets/images/v1696/interface/button.texture";
const BUTTON_ID = "test-button";
const BUTTON_KEY = "1";
const INTERACTIONS = [ [ "hover", "focus" ], [ "pressed", "press" ] ];

test("v2 underbar decodes and draws at its anchored origin", () => {
	const layout = model.decodeResLayout( raw, V1696_IMAGES );
	const v1 = model.decodeResLayout( {
		...raw,
		version: 1,
		reparented: undefined,
		controls: raw.controls.map( ( { uv, ...rest } ) => rest )
	} );
	assert.equal( v1.version, 1 );
	assert.deepEqual( v1.root.uv, model.RES_LAYOUT_DEFAULT_UV );
	assert.deepEqual( v1.reparented, [] );
	assert.equal( layout.version, 2 );
	assert.equal( layout.order.length, 114 );
	assert.deepEqual( layout.reparented, [] );
	assert.deepEqual( layout.root.uv, model.RES_LAYOUT_DEFAULT_UV );
	assert.deepEqual( model.anchorResLayout( layout, "bottomCentre", { width: 1024, height: 768 } ), [ 112, 700 ] );
	assert.deepEqual( model.anchorResLayout( layout, "topRight129", { width: 800, height: 600 } ), [ 671, 0 ] );
	assert.deepEqual( model.anchorResLayout( layout, "rightEdge324", { width: 1024, height: 768 } ), [ 700, 438 ] );
	assert.deepEqual( model.anchorResLayout( layout, "free", { width: 800, height: 600 } ), [ 107, 438 ] );
	assert.throws( () => model.decodeResLayout( { ...raw, version: 3 } ) );
	assert.throws( () =>
		model.decodeResLayout( { ...raw, controls: [ { ...raw.controls[0], uv: null }, ...raw.controls.slice( 1 ) ] } )
	);
	assert.throws( () =>
		model.decodeResLayout( { ...raw, controls: [ { ...raw.controls[0], uv: [ 0 ] }, ...raw.controls.slice( 1 ) ] } )
	);
	assert.throws( () => model.decodeResLayout( { ...raw, reparented: [ "missing" ] } ) );
	assert.throws( () => model.decodeResLayout( { ...raw, reparented: null } ) );
	const frame = /** @type {any} */ ({
		paths: [],
		quads: [],
		controls: [],
		full: [ 0, 0, 1024, 768 ],
		white: [ 1, 1, 1, 1 ],
		resources: { has: () => true, size: () => [ 8, 8 ] },
		text: { quads: () => [] }
	});
	const window = createResLayoutWindow( layout );
	window.setId( "40", "slot" );
	window.setGauge( "20", .5 );
	window.draw( frame, 112, 700 );
	assert.ok(
		frame.quads.some( q =>
			q.texture === "/assets/images/v1696/interface/underbar/ub_new_mainbar2.texture" &&
			q.rect.join() === "112,700,800,68"
		)
	);
	assert.ok( frame.controls.some( c => c.id === "slot" && c.rect.join() === "373,718,32,32" ) );
	assert.ok( frame.quads.some( q => q.rect[2] === 38 && q.uv[2] === .5 ) );
});
test("geometry helpers clip and resolve art", () => {
	assert.equal( model.resLayoutUvRect( model.RES_LAYOUT_DEFAULT_UV ), null );
	assert.deepEqual( model.resLayoutUvRect( [ .1, .2, .8, .2, .8, .9, .1, .9 ] ), [ .1, .2, .8, .9 ] );
	assert.equal( model.resLayoutGaugeQuad( [ 0, 0, 10, 2 ], 0, null ), null );
	for ( const ratio of [ NaN, Infinity, -Infinity ] ) {
		assert.equal( model.resLayoutGaugeQuad( [ 0, 0, 10, 2 ], ratio, null ), null );
	}
	assert.equal(
		model.resLayoutImagePath( "interface/a.ddj", V1696_IMAGES ),
		"/assets/images/v1696/interface/a.texture"
	);
	assert.equal(
		model.resLayoutFramePrefix( "interface/frame_", V1696_IMAGES ),
		"/assets/images/v1696/interface/frame_"
	);
	assert.deepEqual( model.resLayoutFrameParts( "interface/frame_", V1696_IMAGES ), [
		"/assets/images/v1696/interface/frame_left_up.texture",
		"/assets/images/v1696/interface/frame_right_up.texture",
		"/assets/images/v1696/interface/frame_right_down.texture",
		"/assets/images/v1696/interface/frame_left_down.texture",
		"/assets/images/v1696/interface/frame_left_side.texture",
		"/assets/images/v1696/interface/frame_mid_up.texture",
		"/assets/images/v1696/interface/frame_right_side.texture",
		"/assets/images/v1696/interface/frame_mid_down.texture"
	] );
	assert.deepEqual( model.resLayoutGaugeQuad( [ 0, 0, 10, 2 ], .5, null )?.uv, [ 0, 0, .5, 1 ] );
	assert.equal( model.resLayoutBarParts( "interface/a" ), null );
	assert.equal(
		model.resLayoutBarParts( "interface/a_mid.ddj" )?.[0],
		"/assets/images/Media_extracted/interface/a_left.texture"
	);
	assert.deepEqual( model.resLayoutBarRects( [ 0, 0, 10, 2 ], 3, 4 )[1], [ 3, 0, 3, 2 ] );
	assert.equal(
		model.resLayoutAnimationFramePath( "interface/a", 1 ),
		"/assets/images/Media_extracted/interface/a01.texture"
	);
	assert.equal( model.resLayoutAnimationFramePath( "interface/a", 0 ), "" );
	for ( const frame of [ NaN, Infinity, -Infinity ] ) {
		assert.equal( model.resLayoutAnimationFramePath( "interface/a", frame ), "" );
	}
	assert.equal( model.resLayoutFaceStem( "a_off.ddj", true ), "a_on.ddj" );
});

test("later control types select their art and resolve keyed text", () => {
	const control = ( key, type, extra = {} ) => ({
		key,
		id: Number( key ),
		parent: "0",
		children: [],
		type,
		className: "",
		rect: [ 0, 0, 20, 10 ],
		frame: "",
		texture: "",
		text: "",
		color: 0xffffffff,
		flags: 0,
		rootWord: 0,
		...extra
	});
	const root = { ...control( "0", 18 ), parent: null, children: [ "1", "2", "3", "4", "5", "6", "7" ] };
	const layout = model.decodeResLayout( {
		format: "res-ui-layout",
		version: 2,
		name: "synthetic",
		root: "0",
		controls: [
			root,
			control( "1", 15, { texture: "interface/bar_mid.ddj" } ),
			control( "2", 16, { texture: "interface/tab_off.ddj", uv: [ .2, .1, .8, .1, .8, .9, .2, .9 ] } ),
			control( "3", 18, { frame: "interface/frame_" } ),
			control( "4", 21, { texture: "interface/anim" } ),
			control( "5", 22, { texture: "interface/radio_off.ddj" } ),
			control( "6", 5, { text: "fallback", textKey: "KEY" } ),
			control( "7", 4, { texture: "interface/button.ddj" } )
		]
	}, V1696_IMAGES );
	const labels = [];
	const frame = /** @type {any} */ ({
		paths: [],
		quads: [],
		controls: [],
		full: [ 0, 0, 100, 100 ],
		white: [ 1, 1, 1, 1 ],
		resources: { has: () => true, size: () => [ 4, 4 ] },
		text: {
			quads: value => {
				labels.push( value );
				return [];
			}
		}
	});
	const window = createResLayoutWindow( layout, {
		text: ( key, fallback ) => key === "KEY" ? "translated" : fallback
	} );
	window.setChecked( "2", true );
	window.setChecked( "5", true );
	window.setFrame( "4", 3 );
	window.setStates( "7", { focus: true } );
	window.draw( frame, 0, 0 );
	for (
		const path of [
			"/assets/images/v1696/interface/bar_left.texture",
			"/assets/images/v1696/interface/bar_mid.texture",
			"/assets/images/v1696/interface/bar_right.texture",
			"/assets/images/v1696/interface/frame_left_up.texture",
			"/assets/images/v1696/interface/anim03.texture",
			"/assets/images/v1696/interface/radio_on.texture",
			"/assets/images/v1696/interface/button_focus.texture"
		]
	) assert.ok( frame.paths.includes( path ), path );
	assert.ok(
		frame.quads.some( q =>
			q.texture === "/assets/images/v1696/interface/tab_on.texture" && q.uv.join() === "0.2,0.1,0.8,0.9"
		)
	);
	assert.deepEqual( labels, [ "translated" ] );
});

/*
================
fixtureFrame

Record image quads and text while treating all textures as resident.
================
*/
function fixtureFrame() {
	const lines = [];
	const frame = /** @type {any} */ ({
		paths: [],
		quads: [],
		controls: [],
		full: [ 0, 0, 1024, 768 ],
		white: [ 1, 1, 1, 1 ],
		resources: {
			has: () => true,
			size: path => path === "/assets/images/v1696/interface/bar_left.texture" ? [ 3, 10 ] : [ 5, 10 ]
		},
		text: {
			quads: value => {
				lines.push( value );
				return [];
			}
		}
	});
	return { frame, lines };
}

/*
================
singleControlLayout

A small layout with one child for testing a draw rule independently.
================
*/
function singleControlLayout( type, fields ) {
	const root = {
		...raw.controls[0],
		key: "0",
		id: 0,
		parent: null,
		children: [ "1" ],
		rect: [ 0, 0, 30, 10 ],
		texture: "",
		frame: ""
	};
	const child = { ...root, key: "1", id: 1, parent: "0", children: [], type, rect: [ 0, 0, 30, 10 ], ...fields };
	return model.decodeResLayout( {
		format: "res-ui-layout",
		version: 2,
		name: "single",
		root: "0",
		controls: [ root, child ]
	}, V1696_IMAGES );
}

test("a button stays admitted while its focus or press image loads", () => {
	const window = createResLayoutWindow( singleControlLayout( BUTTON_TYPE, { texture: BUTTON_TEXTURE } ) );
	window.setId( BUTTON_KEY, BUTTON_ID );
	for ( const [state, face] of INTERACTIONS ) {
		const path = `/assets/images/v1696/interface/button_${face}.texture`;
		const { frame } = fixtureFrame();
		frame.contentImages = new Set();
		frame[state] = BUTTON_ID;
		frame.resources.has = image => image !== path;
		window.draw( frame, 0, 0 );
		assert.ok( frame.paths.includes( path ) );
		assert.ok( frame.contentImages.has( path ) );
		assert.ok( !frame.contentImages.has( BUTTON_BASE ) );
		assert.ok( frame.quads.some( q => q.texture === BUTTON_BASE ) );
		assert.ok( frame.controls.some( c => c.id === BUTTON_ID && !c.disabled ) );

		const ready = fixtureFrame().frame;
		ready[state] = BUTTON_ID;
		window.draw( ready, 0, 0 );
		assert.ok( ready.quads.some( q => q.texture === path ) );
	}
});

test("all EXP gauges start empty", () => {
	const layout = model.decodeResLayout( raw, V1696_IMAGES );
	for ( let i = 20; i <= 29; i++ ) assert.equal( layout.controls[String( i )]?.type, 10 );
	const { frame } = fixtureFrame();
	createResLayoutWindow( layout ).draw( frame, 112, 700 );
	assert.equal(
		frame.quads.filter( q => q.texture === "/assets/images/v1696/interface/underbar/ub_new_exp_bar.texture" )
			.length,
		0
	);
});

test("anchors retain their native offsets at both viewport sizes", () => {
	const layout = model.decodeResLayout( raw );
	assert.deepEqual( model.anchorResLayout( layout, "bottomCentre", { width: 800, height: 600 } ), [ 0, 532 ] );
	assert.deepEqual( model.anchorResLayout( layout, "rightEdge324", { width: 800, height: 600 } ), [ 476, 438 ] );
	assert.deepEqual( model.anchorResLayout( layout, "topRight129", { width: 1024, height: 768 } ), [ 895, 0 ] );
});

test("a bar sizes its end pieces from their resident art", () => {
	const layout = singleControlLayout( 15, { texture: "interface/bar_mid.ddj" } );
	const { frame } = fixtureFrame();
	createResLayoutWindow( layout ).draw( frame, 10, 20 );
	assert.deepEqual(
		[ "left", "mid", "right" ].map( part =>
			frame.quads.find( q => q.texture === `/assets/images/v1696/interface/bar_${part}.texture` )?.rect
		),
		[
			[ 10, 20, 3, 10 ],
			[ 13, 20, 22, 10 ],
			[ 35, 20, 5, 10 ]
		]
	);
});

test("keyed text keeps its authored fallback without a translation", () => {
	const layout = singleControlLayout( 5, { text: "authored", textKey: "KEY" } );
	const first = fixtureFrame();
	createResLayoutWindow( layout ).draw( first.frame, 0, 0 );
	assert.deepEqual( first.lines, [ "authored" ] );
	const second = fixtureFrame();
	createResLayoutWindow( layout, { text: ( _key, fallback ) => fallback } ).draw( second.frame, 0, 0 );
	assert.deepEqual( second.lines, [ "authored" ] );
});

test("v1 layouts use the legacy image root", () => {
	const layout = model.decodeResLayout( { ...raw, version: 1 } );
	assert.equal( layout.images, null );
	const { frame } = fixtureFrame();
	createResLayoutWindow( layout ).draw( frame, 0, 0 );
	assert.ok( frame.paths.includes( "/assets/images/Media_extracted/interface/underbar/ub_new_mainbar2.texture" ) );
});

test("a stem the v1.696 set shares with v1.150 reads the v1.150 file", () => {
	assert.equal(
		model.resLayoutImagePath( "interface/same.ddj", SHARED_IMAGES ),
		V1150_ROOT + "interface/same.texture"
	);
	assert.equal(
		model.resLayoutImagePath( "interface/changed.ddj", SHARED_IMAGES ),
		"/assets/images/v1696/interface/changed.texture"
	);
	assert.equal( model.resLayoutFramePrefix( "interface/frame_", SHARED_IMAGES ), V1150_ROOT + "interface/frame_" );
	assert.equal(
		model.resLayoutFrameParts( "interface/frame_", SHARED_IMAGES )[0],
		V1150_ROOT + "interface/frame_left_up.texture"
	);
	// A v1.150 layout has no images: every stem is a v1.150 path.
	assert.equal( model.resLayoutImagePath( "interface/same.ddj", null ), V1150_ROOT + "interface/same.texture" );
});

test("only the v1.696 set shares, and only interface stems", () => {
	assert.throws( () => model.resLayoutImages( V1150_ROOT, [ "interface/same" ] ), /outside v1\.696/ );
	assert.throws(
		() => model.resLayoutImages( model.RES_LAYOUT_V1696_IMAGE_ROOT, [ "icon/etc/x" ] ),
		/shared stem/
	);
	assert.throws( () => model.resLayoutImages( "/elsewhere/" ), /image root/ );
});

test("a CNIFStretch draws the six-piece border, the black square when it names none", () => {
	// v1.696 CNIFLayout_CreateControlByType case 3 (0x5327A0): the layout's
	// frame stem, else com_blacksquare_, through the six-piece loader
	// 0x5648D0 (corners and sides; no mid_* piece is ever requested).
	const control = ( key, extra = {} ) => ({
		key,
		id: Number( key ),
		parent: "0",
		children: [],
		type: 3,
		className: "",
		rect: [ 0, 0, 40, 30 ],
		frame: "",
		texture: "",
		text: "",
		color: 0xffffffff,
		flags: 0,
		rootWord: 0,
		...extra
	});
	const root = { ...control( "0" ), type: 18, parent: null, children: [ "1", "2" ] };
	const layout = model.decodeResLayout( {
		format: "res-ui-layout",
		version: 2,
		name: "stretch",
		root: "0",
		controls: [
			root,
			control( "1", { frame: "interface/ifcommon/lattice_window/com_lattice_outline_" } ),
			control( "2" )
		]
	}, V1696_IMAGES );
	const frame = /** @type {any} */ ({
		paths: [],
		quads: [],
		controls: [],
		full: [ 0, 0, 100, 100 ],
		white: [ 1, 1, 1, 1 ],
		resources: { has: () => true, size: () => [ 4, 4 ] },
		text: { quads: () => [] }
	});
	createResLayoutWindow( layout ).draw( frame, 0, 0 );
	const root6 = "/assets/images/v1696/interface/ifcommon/";
	for ( const stem of [ "lattice_window/com_lattice_outline_", "com_blacksquare_" ] ) {
		for ( const part of [ "left_up", "right_up", "right_down", "left_down", "left_side", "right_side" ] ) {
			assert.ok( frame.paths.includes( root6 + stem + part + ".texture" ), stem + part );
		}
	}
	assert.ok( !frame.paths.some( path => path.includes( "mid_up" ) || path.includes( "mid_down" ) ) );
	// Two borders of eight quads each: four corners, four strips.
	assert.equal( frame.quads.filter( quad => quad.texture.includes( "com_" ) ).length, 16 );
});
