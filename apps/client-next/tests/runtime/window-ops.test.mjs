/*
===========================================================================

window-ops.test.mjs - the later-client and board windows' shared shapes

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { windowOpPictures } = await import( "../../src/engine/foundation/ui/window-ops.ts" );
const { paintWindowOps } = await import( "../../src/engine/runtime/ui/frame/window-ops.ts" );

const ART = "/assets/images/button.texture";
const FOCUS = "/assets/images/button_focus.texture";
const PRESS = "/assets/images/button_press.texture";
const WHITE = /** @type {const} */ ([ 1, 1, 1, 1 ]);
/** @type {import("../../src/engine/contracts/ui.ts").UiRect} */
const FULL = [ 0, 0, 800, 600 ];
/** @type {import("../../src/engine/contracts/ui.ts").UiRect} */
const RECT = [ 10, 20, 112, 24 ];

/*
================
fixture - a frame that holds the named pictures and records its text calls
================
*/
/** @param {{ loaded?: string[], hover?: string | null, pressed?: string | null }} [state] */
function fixture( { loaded = [ ART, FOCUS, PRESS ], hover = null, pressed = null } = {} ) {
	/** @type {any[]} */
	const lines = [];
	/** @type {any} */
	const frame = {
		quads: [],
		controls: [],
		paths: [],
		full: FULL,
		white: WHITE,
		hover,
		pressed,
		resources: { has: ( /** @type {string} */ path ) => loaded.includes( path ), size: () => [ 16, 16 ] },
		text: {
			quads( /** @type {unknown[]} */ ...[value, rect, clip, color, style] ) {
				lines.push( { value, rect, clip, color, style } );
				return [];
			}
		}
	};
	return { frame, lines };
}

/*
================
button - one skinned button shape
================
*/
/**
 * @param {Partial<import("../../src/engine/foundation/ui/window-ops.ts").WindowButtonOp>} [over]
 * @returns {import("../../src/engine/foundation/ui/window-ops.ts").WindowButtonOp}
 */
function button( over = {} ) {
	return { kind: "button", id: "go", label: "Go", rect: RECT, texture: ART, color: WHITE, selected: false, ...over };
}

/*
================
drawnArt - the picture one button draws in a frame
================
*/
/**
 * @param {import("../../src/engine/foundation/ui/window-ops.ts").WindowOp} op
 * @param {Parameters<typeof fixture>[0]} state
 */
function drawnArt( op, state ) {
	const { frame } = fixture( state );
	paintWindowOps( frame, [ op ] );
	return frame.quads.map( ( /** @type {{ texture: string }} */ quad ) => quad.texture );
}

test("a button lights under the cursor and while held", () => {
	assert.deepEqual( drawnArt( button(), {} ), [ ART ] );
	assert.deepEqual( drawnArt( button(), { hover: "go" } ), [ FOCUS ] );
	assert.deepEqual( drawnArt( button(), { hover: "go", pressed: "go" } ), [ PRESS ] );
	assert.deepEqual( drawnArt( button(), { hover: "other", pressed: "go" } ), [ ART ] );
});

test("a button keeps its authored art where no other face is wanted or loaded", () => {
	assert.deepEqual( drawnArt( button( { flat: true } ), { hover: "go" } ), [ ART ] );
	assert.deepEqual( drawnArt( button( { disabled: true } ), { hover: "go" } ), [ ART ] );
	assert.deepEqual( drawnArt( button(), { hover: "go", loaded: [ ART ] } ), [ ART ] );
	assert.deepEqual( drawnArt( button( { texture: "" } ), { hover: "go" } ), [] );
});

test("a button's control carries its state", () => {
	const { frame } = fixture();
	paintWindowOps( frame, [ button( { disabled: true } ), button( { id: "stop", label: "Stop", selected: true } ) ] );
	assert.deepEqual( frame.controls, [
		{ id: "go", label: "Go", rect: RECT, kind: "button", selected: false, disabled: true },
		{ id: "stop", label: "Stop", rect: RECT, kind: "button", selected: true, disabled: false }
	] );
});

test("every face is admitted before it is needed, and one-picture art asks for no face", () => {
	assert.deepEqual( windowOpPictures( [ button() ] ), [ ART, FOCUS, PRESS ] );
	assert.deepEqual( windowOpPictures( [ button( { flat: true } ) ] ), [ ART ] );
	assert.deepEqual( windowOpPictures( [ button( { texture: "" } ) ] ), [] );
	const { frame } = fixture();
	paintWindowOps( frame, [ button() ] );
	assert.deepEqual( frame.paths, [ ART, FOCUS, PRESS ] );
});

test("text is cut at its own board when it has one, else at the screen", () => {
	const { frame, lines } = fixture();
	/** @type {import("../../src/engine/foundation/ui/window-ops.ts").WindowOp} */
	const text = { kind: "text", value: "Hi", rect: RECT, color: WHITE, hAlign: 1, vAlign: 1 };
	paintWindowOps( frame, [ text, { ...text, clip: RECT, fontIndex: 1, overflow: "ellipsis" } ] );
	assert.deepEqual( lines[0].clip, FULL );
	assert.deepEqual( lines[0].style, { hAlign: 1, vAlign: 1 } );
	assert.deepEqual( lines[1].clip, RECT );
	assert.deepEqual( lines[1].style, { hAlign: 1, vAlign: 1, fontIndex: 1, overflow: "ellipsis" } );
});

test("a hover area is a region and draws nothing", () => {
	const { frame } = fixture();
	paintWindowOps( frame, [ { kind: "hover", id: "tip", label: "Reward", rect: RECT } ] );
	assert.deepEqual( frame.controls, [ { id: "tip", label: "Reward", rect: RECT, kind: "region" } ] );
	assert.deepEqual( frame.quads, [] );
});

test("a ring admits its pieces and draws whole", () => {
	const { frame } = fixture();
	paintWindowOps( frame, [ { kind: "frame", prefix: "Media/interface/frame/mframe_wnd_", rect: [ 0, 0, 64, 64 ] } ] );
	assert.equal( frame.paths.length, 8 );
	assert.ok( frame.quads.length >= 8 );
});
