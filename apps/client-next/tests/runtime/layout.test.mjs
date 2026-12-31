/*
===========================================================================

layout.test.mjs - fitted artwork and input share one coordinate transform

Modal screen coverage survives fitting; masks and deferred text fallbacks
follow the artwork without mutating cached source geometry.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const { fitUiGroup } = await import( "../../src/engine/foundation/ui/layout.ts" );
const { chatReservation, compactHudLayout, compactWindowDrag, hudToolsPlace } = await import(
	"../../src/engine/runtime/ui/hud/compact-hud.ts"
);
const { textRunQuad, expandTextRuns } = await import( "../../src/engine/foundation/rendering/text-run.ts" );
const { resolveTextOverlaps } = await import( "../../src/engine/foundation/rendering/ui-glyphs.ts" );

/** @typedef {import("../../src/engine/contracts/ui").UiQuad} UiQuad */
/** @typedef {import("../../src/engine/contracts/ui").UiRect} UiRect */
/** @typedef {import("../../src/engine/contracts/ui").UiControl} UiControl */

/*
================
quad
================
*/
/** @param {UiRect} rect @param {UiRect} clip @returns {UiQuad} */
function quad( rect, clip ) {
	return { rect, clip, uv: [ 0, 0, 1, 1 ], color: [ 1, 1, 1, 1 ], texture: "fixture" };
}

test("exhausted inset bounds retain a positive common transform for every group member", () => {
	const screen = /** @type {UiRect} */ ([ 0, 0, 1, 1 ]);
	const source = /** @type {UiRect} */ ([ 20, 20, 100, 50 ]);
	for ( const [width, height] of [ [ -15, -16 ], [ 0, 0 ], [ -15, 50 ], [ 100, -16 ] ] ) {
		for ( const explicit of [ false, true ] ) {
			const local = /** @type {UiRect} */ ([ 30, 30, 20, 10 ]);
			const run = textRunQuad( [ quad( local, local ) ] );
			assert.ok( run );
			const quads = [ quad( source, screen ), {
				...run,
				mask: { texture: "mask", rect: local },
				textLayout: { box: local, fitted: run }
			} ];
			/** @type {UiControl[]} */
			const controls = [ { id: "button", kind: "button", label: "Button", rect: local } ];
			const blocks = [ local, screen ];
			fitUiGroup( quads, controls, 0, 0, [ 8, 9, width, height ], screen, {
				blocks,
				...(explicit ? { sourceBounds: source } : {})
			} );
			const scale = width <= 0 ? 0.01 : 0.02;
			const x = width <= 0 ? 8 : 69, y = height <= 0 ? 9 : 44.75;
			assert.deepEqual( quads[0].rect, [ x, y, 100 * scale, 50 * scale ] );
			const expected = [ x + 10 * scale, y + 10 * scale, 20 * scale, 10 * scale ];
			assert.deepEqual( controls[0].rect, expected );
			assert.deepEqual( blocks[0], expected );
			assert.equal( blocks[1], screen );
			assert.equal( quads[0].clip, screen );
			assert.deepEqual( quads[1].clip, expected );
			assert.deepEqual( quads[1].mask?.rect, expected );
			assert.deepEqual( quads[1].textLayout?.box, expected );
			assert.deepEqual( quads[1].textLayout?.fitted?.rect, expected );
			assert.deepEqual( expandTextRuns( [ quads[1] ] )[0].rect, expected );
			assert.deepEqual( run.rect, local, "cached text geometry stays reusable" );
		}
	}
});

test("fitting transforms only the selected artwork, controls and blocks", () => {
	const screen = /** @type {const} */ ([ 0, 0, 200, 150 ]);
	const prefix = quad( [ 1, 2, 3, 4 ], screen );
	const art = Object.freeze( {
		...quad( [ 100, 50, 400, 200 ], screen ),
		mask: { texture: "mask", rect: /** @type {const} */ ([ 120, 70, 80, 40 ]) }
	} );
	const quads = [ prefix, art, quad( [ 120, 70, 80, 40 ], [ 110, 60, 100, 60 ] ) ];
	/** @type {UiControl[]} */
	const controls = [
		{ id: "outside", kind: "button", label: "Outside", rect: [ 1, 2, 3, 4 ], draggable: true },
		{ id: "inside", kind: "button", label: "Inside", rect: [ 120, 70, 80, 40 ], draggable: true, carry: true }
	];
	const firstControl = controls[0];
	/** @type {UiRect[]} */
	const blocks = [ [ 1, 2, 3, 4 ], [ 100, 50, 400, 200 ], screen, [ ...screen ] ];
	const firstBlock = blocks[0], modalCopy = blocks[3];
	fitUiGroup( quads, controls, 1, 1, screen, screen, { blocks, firstBlock: 1, disableDrag: true } );
	assert.equal( quads[0], prefix );
	assert.equal( controls[0], firstControl );
	assert.equal( blocks[0], firstBlock );
	assert.deepEqual( quads[1].rect, [ 0, 50, 200, 100 ] );
	assert.equal( quads[1].clip, screen );
	assert.deepEqual( quads[1].mask, { texture: "mask", rect: [ 10, 60, 40, 20 ] } );
	assert.deepEqual( quads[2].clip, [ 5, 55, 50, 30 ] );
	assert.deepEqual( controls[1].rect, quads[2].rect );
	assert.equal( controls[1].draggable, false );
	assert.equal( controls[1].carry, true );
	assert.deepEqual( blocks[1], quads[1].rect );
	assert.equal( blocks[2], screen );
	assert.equal( blocks[3], modalCopy );
	assert.deepEqual( art.mask.rect, [ 120, 70, 80, 40 ] );
});

test("fitted text keeps overlap boxes, shared identity and replacement glyphs aligned", () => {
	const screen = /** @type {const} */ ([ 0, 0, 100, 100 ]);
	const fitted = textRunQuad( [ quad( [ 0, 0, 3, 10 ], screen ) ] );
	const wide = textRunQuad( [ quad( [ 0, 0, 6, 10 ], screen ), quad( [ 24, 0, 6, 10 ], screen ) ] );
	const shared = textRunQuad( [ quad( [ 0, 0, 1, 1 ], screen ) ] );
	const neighbor = textRunQuad( [ quad( [ 22, 0, 6, 10 ], screen ) ] );
	assert.ok( fitted && wide && shared && neighbor );
	const layout = Object.freeze( { box: /** @type {const} */ ([ 0, 0, 15, 12 ]), fitted } );
	/** @type {UiQuad[]} */
	const quads = [
		quad( [ 0, 0, 200, 200 ], screen ),
		{ ...wide, textLayout: layout },
		{ ...shared, textLayout: layout },
		{ ...neighbor, textLayout: { box: [ 20, 0, 20, 12 ], fitted: null } }
	];
	fitUiGroup( quads, [], 0, 0, screen, screen );
	assert.equal( quads[1].textLayout, quads[2].textLayout );
	assert.deepEqual( quads[1].textLayout?.box, [ 0, 0, 7.5, 6 ] );
	assert.equal( quads[3].textLayout?.fitted, null );
	assert.deepEqual( expandTextRuns( resolveTextOverlaps( quads ) ).map( q => q.rect ), [
		[ 0, 0, 100, 100 ],
		[ 0, 0, 1.5, 5 ],
		[ 11, 0, 3, 5 ]
	] );
	assert.deepEqual( fitted.rect, [ 0, 0, 3, 10 ] );
});

test("legacy no-op preserves identities while explicit drag suppression also works without fitting", () => {
	const screen = /** @type {const} */ ([ 0, 0, 200, 150 ]);
	const art = quad( [ 20, 30, 40, 50 ], screen );
	/** @type {UiControl} */
	const control = { id: "drag", kind: "button", label: "Drag", rect: art.rect, draggable: true };
	const quads = [ art ], controls = [ control ];
	fitUiGroup( quads, controls, 0, 0, screen, screen );
	assert.equal( quads[0], art );
	assert.equal( controls[0], control );
	fitUiGroup( quads, controls, 0, 0, screen, screen, { disableDrag: true } );
	assert.equal( quads[0], art );
	assert.deepEqual( controls[0], { ...control, draggable: false } );
	fitUiGroup( [], controls, 0, 0, screen, screen, { blocks: [] } );
});

test("compact fitting preserves gameplay drags and carries while suppressing window positions and map pan", () => {
	const cases = [
		{ id: "slot:13", draggable: true, carry: true, expected: true },
		{ id: "storage-slot:0", draggable: true, carry: true, expected: true },
		{ id: "skill:100", draggable: true, carry: undefined, expected: true },
		{ id: "action:1000", draggable: true, carry: undefined, expected: true },
		{ id: "hotbar:1", draggable: true, carry: undefined, expected: true },
		{ id: "hotbar:41", draggable: true, carry: undefined, expected: true },
		{ id: "hotbar:42", draggable: false, carry: undefined, expected: false },
		{ id: "main-popup-drag", draggable: true, carry: undefined, expected: false },
		{ id: "ext-drag", draggable: true, carry: undefined, expected: true },
		{ id: "window-drag:Inventory", draggable: true, carry: undefined, expected: false },
		{ id: "map-drag", draggable: true, carry: undefined, expected: false },
		{ id: "map-pan", draggable: true, carry: undefined, expected: true }
	];
	// Suppression must also apply when the group already fits. A blanket
	// disableDrag would lose binding drags and break click-carry admission.
	for ( const scale of [ 1, 0.5 ] ) {
		const screen = /** @type {UiRect} */ ([ 0, 0, 400 * scale, 200 * scale ]);
		const art = quad( [ 0, 0, 400, 200 ], screen );
		const prefix = quad( [ 1, 2, 3, 4 ], screen );
		/** @type {UiControl} */
		const outside = Object.freeze( {
			id: "window-drag:Outside",
			kind: "button",
			label: "Outside",
			rect: /** @type {UiRect} */ ([ 1, 2, 3, 4 ]),
			draggable: true
		} );
		/** @type {UiControl[]} */
		const originals = cases.map( row =>
			Object.freeze( {
				id: row.id,
				kind: row.id === "map-pan" ? "region" : "button",
				label: row.id,
				rect: /** @type {UiRect} */ ([ 40, 40, 32, 32 ]),
				draggable: row.draggable,
				carry: row.carry
			} )
		);
		const quads = [ prefix, art ], controls = [ outside, ...originals ];
		fitUiGroup( quads, controls, 1, 1, screen, screen, { disableDrag: compactWindowDrag } );
		assert.equal( quads[0], prefix );
		assert.equal( controls[0], outside, "predicate only affects the selected group" );
		assert.deepEqual( quads[1].rect, screen );
		for ( const [index, row] of cases.entries() ) {
			assert.deepEqual( controls[index + 1], {
				...originals[index],
				draggable: row.expected,
				rect: [ 40 * scale, 40 * scale, 32 * scale, 32 * scale ]
			}, `${row.id}: scale ${scale} retains carry and activation fields` );
			assert.equal( originals[index].draggable, row.draggable, "source control remains reusable" );
			assert.deepEqual( originals[index].rect, [ 40, 40, 32, 32 ] );
		}
	}
});

test("explicit source bounds keep a minimap stable as clipped neighboring tiles arrive", () => {
	const screen = /** @type {const} */ ([ 0, 0, 667, 375 ]);
	const sourceBounds = /** @type {const} */ ([ 400, 100, 160, 160 ]);
	const bounds = /** @type {const} */ ([ 0, 89, 667, 194 ]);
	const frame = quad( sourceBounds, screen );
	const tile = quad( [ 240, -60, 480, 480 ], [ 416, 116, 128, 128 ] );
	for ( const tiles of [ [], [ tile ] ] ) {
		const quads = [ frame, ...tiles ];
		/** @type {UiControl[]} */
		const controls = [ { id: "minimap-in", label: "Zoom in", kind: "button", rect: [ 540, 110, 16, 16 ] } ];
		fitUiGroup( quads, controls, 0, 0, bounds, screen, { sourceBounds } );
		assert.equal( quads[0], frame, "visible frame already fits; off-window tile coverage cannot shrink it" );
		assert.deepEqual( controls[0].rect, [ 540, 110, 16, 16 ] );
		if ( tiles.length ) assert.equal( quads[1], tile );
	}
});

test("explicit source fitting transforms oversized tiles, masks, controls and blocks together", () => {
	const screen = /** @type {const} */ ([ 0, 0, 400, 300 ]);
	const sourceBounds = /** @type {const} */ ([ 100, 50, 160, 160 ]);
	const aperture = /** @type {const} */ ([ 116, 66, 128, 128 ]);
	const prefix = quad( [ 1, 2, 3, 4 ], screen );
	const tile = Object.freeze( {
		...quad( [ -60, -110, 480, 480 ], aperture ),
		mask: { texture: "mask", rect: aperture }
	} );
	const quads = [ prefix, quad( sourceBounds, screen ), tile ];
	/** @type {UiControl[]} */
	const controls = [ { id: "minimap-in", label: "Zoom in", kind: "button", rect: [ 240, 60, 16, 16 ] } ];
	/** @type {UiRect[]} */
	const blocks = [ sourceBounds, screen ];
	fitUiGroup( quads, controls, 1, 0, [ 0, 0, 80, 80 ], screen, { sourceBounds, blocks } );
	assert.equal( quads[0], prefix );
	assert.deepEqual( quads[1].rect, [ 0, 0, 80, 80 ] );
	assert.deepEqual( quads[2].rect, [ -80, -80, 240, 240 ] );
	assert.deepEqual( quads[2].clip, [ 8, 8, 64, 64 ] );
	assert.deepEqual( quads[2].mask?.rect, quads[2].clip );
	assert.deepEqual( controls[0].rect, [ 70, 5, 8, 8 ] );
	assert.deepEqual( blocks[0], quads[1].rect );
	assert.equal( blocks[1], screen );
	assert.deepEqual( tile.rect, [ -60, -110, 480, 480 ] );
});

test("copied viewport clips stay on screen for text and its fitted replacement", () => {
	const screen = /** @type {const} */ ([ 0, 0, 200, 150 ]);
	const copiedScreen = Object.freeze( /** @type {UiRect} */ ([ ...screen ]) );
	const fitted = textRunQuad( [ quad( [ 440, 80, 6, 10 ], copiedScreen ) ] );
	const run = textRunQuad( [ quad( [ 440, 80, 12, 10 ], copiedScreen ) ] );
	assert.ok( fitted && run );
	/** @type {UiQuad[]} */
	const quads = [
		quad( [ 100, 50, 400, 200 ], screen ),
		{ ...run, textLayout: { box: [ 440, 80, 6, 10 ], fitted } },
		quad( [ 440, 80, 12, 10 ], [ 400, 50, 100, 100 ] )
	];
	fitUiGroup( quads, [], 0, 0, screen, screen );
	assert.deepEqual( quads[1].rect, [ 170, 65, 6, 5 ] );
	assert.equal( quads[1].clip, screen, "the old transformed viewport ended at x=50 and hid this label" );
	assert.equal( quads[1].textLayout?.fitted?.clip, screen );
	assert.deepEqual( quads[2].clip, [ 150, 50, 50, 50 ], "local clips still follow their content" );
	assert.deepEqual( copiedScreen, [ 0, 0, 200, 150 ] );
});

test("fitting keeps every run's sampling: shrunk bitmap runs stay nearest for the shader's area path", () => {
	const screen = /** @type {const} */ ([ 0, 0, 400, 300 ]);
	const glyph = { ...quad( [ 110, 110, 6, 10 ], screen ), sampling: /** @type {const} */ ("nearest") };
	const run = textRunQuad( [ glyph ] );
	assert.ok( run );
	const sourceBounds = /** @type {const} */ ([ 100, 100, 200, 100 ]);
	for ( const scale of [ 1, 0.5 ] ) {
		/** @type {UiQuad[]} */
		const quads = [
			{ ...quad( sourceBounds, screen ), sampling: "nearest" },
			{ ...run, textLayout: { box: [ 110, 110, 6, 10 ], fitted: run } },
			{ ...run, sampling: "linear" }
		];
		fitUiGroup( quads, [], 0, 0, [ 0, 0, 200 * scale, 100 * scale ], screen, { sourceBounds } );
		assert.equal( quads[0].sampling, "nearest", "artwork sampling is unchanged" );
		// The ui-quads shader area-averages a nearest run at a fractional ratio;
		// switching it to linear here made fitted text (the world map) weak.
		assert.equal( quads[1].sampling, "nearest" );
		assert.equal( quads[1].textLayout?.fitted?.sampling, quads[1].sampling );
		assert.equal( quads[2].sampling, "linear" );
		assert.deepEqual( expandTextRuns( [ quads[1] ] )[0].rect, [ 10 * scale, 10 * scale, 6 * scale, 10 * scale ] );
		assert.deepEqual( quads[1].run?.glyphs[0].uv, run.run?.glyphs[0].uv );
	}
	assert.equal( run.sampling, "nearest", "the native cached run stays reusable on desktop" );
});

test("compactHudLayout reserves a progression strip between quickslots and tools while keeping window bounds above slots", () => {
	assert.equal( compactHudLayout( 800, 600, true ), null );
	for (
		const [width, height, expectedExpWidth] of [
			[ 375, 667, 256 ],
			[ 609, 327, 406 ],
			[ 667, 375, 406 ],
			[ 320, 568, 256 ]
		]
	) {
		const layout = compactHudLayout( width, height, true );
		assert.ok( layout && layout.exp, `${width}x${height}: compact layout with exp strip` );
		assert.deepEqual( layout.bounds, [ 0, 0, width, layout.top ] );
		assert.equal( layout.exp[2], expectedExpWidth );
		assert.equal( layout.exp[3], 20 );
		const maxSlotBottom = Math.max( ...layout.slots.map( s => s[1] + s[3] ) );
		const minSlotTop = Math.min( ...layout.slots.map( s => s[1] ) );
		const minToolTop = Math.min( ...layout.tools.map( t => t[1] ) );
		assert.ok( layout.bounds[3] <= minSlotTop, `${width}x${height}: window bounds stay above hotbar` );
		assert.equal( layout.exp[1], maxSlotBottom, `${width}x${height}: exp strip sits directly below hotbar` );
		assert.ok( layout.exp[1] + layout.exp[3] <= minToolTop, `${width}x${height}: exp strip stays above tools` );
	}
	const tiny = compactHudLayout( 200, 200, true );
	assert.ok( tiny );
	assert.equal( tiny.exp, null );
});

test("the compact HUD is the touch layout: a fine pointer keeps the desktop HUD at any window size", () => {
	assert.equal( compactHudLayout( 800, 600, true ), null, "desktop size stays desktop on touch" );
	assert.equal( compactHudLayout( 854, 393, false ), null, "fine pointer, short landscape window" );
	assert.equal( compactHudLayout( 640, 480, false ), null, "fine pointer, narrow window" );
	assert.ok( compactHudLayout( 854, 393, true ), "touch below desktop size keeps the compact layout" );
	assert.equal(
		compactHudLayout( 393, 854, false ),
		null,
		"a fine pointer in a phone-shaped window keeps the native HUD"
	);
});

test("a fitted text control carries the size of its letters and its insets", () => {
	const screen = /** @type {UiRect} */ ([ 0, 0, 100, 100 ]), rect = /** @type {UiRect} */ ([ 20, 40, 60, 20 ]);
	/** @type {UiControl[]} */
	const controls = [
		{ id: "sum", kind: "text", label: "", rect, textInsets: [ 2, 4, 6, 8 ] },
		{ id: "secret", kind: "password", label: "", rect },
		{ id: "ok", kind: "button", label: "", rect }
	];
	fitUiGroup( [ quad( [ 0, 0, 200, 200 ], screen ) ], controls, 0, 0, screen, screen );
	assert.deepEqual( controls.map( c => [ c.textScale, c.textInsets ] ), [
		[ .5, [ 1, 2, 3, 4 ] ],
		[ .5, undefined ],
		[ undefined, undefined ]
	] );
	// A window can be fitted inside a fitted group.
	fitUiGroup( [ quad( [ 0, 0, 200, 200 ], screen ) ], controls, 0, 0, screen, screen );
	assert.deepEqual( [ controls[0].textScale, controls[0].textInsets ], [ .25, [ .5, 1, 1.5, 2 ] ] );
});

test("fitUiGroup leaves an already-fitting group exactly where the caller placed it", () => {
	const screen = /** @type {UiRect} */ ([ 0, 0, 1024, 600 ]);
	const local = /** @type {UiRect} */ ([ 100, 120, 200, 150 ]);
	const quads = [ quad( local, screen ) ];
	/** @type {UiControl[]} */
	const controls = [ {
		id: "window-drag:Inventory",
		kind: "region",
		label: "Inventory",
		rect: local,
		draggable: true
	} ];
	const blocks = [ local ];
	fitUiGroup( quads, controls, 0, 0, screen, screen, { blocks, leaveWhenFits: true } );
	assert.deepEqual( quads[0].rect, local );
	assert.deepEqual( controls[0].rect, local );
	assert.equal( controls[0].draggable, true, "a fitting window keeps its drag" );
	assert.deepEqual( blocks[0], local );
	// An oversized group still scales into the bounds (0.75 keeps the expected
	// geometry exact in binary floating point).
	const tall = /** @type {UiRect} */ ([ 0, 0, 700, 800 ]);
	const over = [ quad( tall, screen ) ];
	/** @type {UiControl[]} */
	const overControls = [ {
		id: "window-drag:Inventory",
		kind: "region",
		label: "Inventory",
		rect: tall,
		draggable: true
	} ];
	fitUiGroup( over, overControls, 0, 0, screen, screen, { leaveWhenFits: true } );
	const scale = 0.75;
	assert.deepEqual( over[0].rect, [ 87.5, 0, 525, 600 ] );
	assert.equal( overControls[0].rect[3], 600 );
	assert.equal( overControls[0].draggable, true );
});

test("fitUiGroup disables drag on an empty group, and leaveWhenFits spares only a fitting one", () => {
	const screen = /** @type {UiRect} */ ([ 0, 0, 1024, 600 ]);
	// No quads and no sourceBounds: there is nothing to transform, but a
	// caller that asked for drag to be disabled still gets it disabled.
	/** @type {UiControl[]} */
	const emptyControls = [ {
		id: "window-drag:Inventory",
		kind: "region",
		label: "Inventory",
		rect: /** @type {UiRect} */ ([ 10, 10, 50, 50 ]),
		draggable: true
	} ];
	fitUiGroup( [], emptyControls, 0, 0, screen, screen, { disableDrag: true } );
	assert.equal( emptyControls[0].draggable, false, "an empty group still loses its drag" );
	fitUiGroup( [], emptyControls, 0, 0, screen, screen, { disableDrag: true, leaveWhenFits: true } );
	assert.equal( emptyControls[0].draggable, false, "leaveWhenFits cannot spare a group with no extent" );
	// A fitting group keeps its drag under leaveWhenFits; an oversized one
	// is fitted and loses it.
	const local = /** @type {UiRect} */ ([ 100, 120, 200, 150 ]);
	/** @type {UiControl[]} */
	const fittingControls = [ {
		id: "window-drag:Inventory",
		kind: "region",
		label: "Inventory",
		rect: local,
		draggable: true
	} ];
	fitUiGroup( [ quad( local, screen ) ], fittingControls, 0, 0, screen, screen, {
		disableDrag: true,
		leaveWhenFits: true
	} );
	assert.equal( fittingControls[0].draggable, true, "a fitting group keeps its drag" );
	const tall = /** @type {UiRect} */ ([ 0, 0, 700, 800 ]);
	/** @type {UiControl[]} */
	const overControls = [ {
		id: "window-drag:Inventory",
		kind: "region",
		label: "Inventory",
		rect: tall,
		draggable: true
	} ];
	fitUiGroup( [ quad( tall, screen ) ], overControls, 0, 0, screen, screen, {
		disableDrag: true,
		leaveWhenFits: true
	} );
	assert.equal( overControls[0].draggable, false, "an oversized group is fitted and loses its drag" );
});

test("the chat gives a party board room in a short desktop window, never its last row", () => {
	// 640x360: the main bar, scaled to the window, starts at 318.
	const short = chatReservation( null, 318, 2, true );
	assert.equal( short.chatRows, 1 );
	assert.equal( short.partyFloor, 318 - 118 - 4 );
	assert.equal( chatReservation( null, 200, 6, true ).chatRows, 1, "the last row stays" );
	assert.equal( chatReservation( null, 318, 0, true ).chatRows, 0, "a chat the player closed stays closed" );
	// 1000x550: two rows leave the board 183 pixels, six would leave it none.
	assert.equal( chatReservation( null, 498, 2, true ).chatRows, 2 );
	const large = chatReservation( null, 498, 6, true );
	assert.equal( large.chatRows, 4 );
	assert.ok( large.partyFloor - 137 >= 56, "a full board row fits" );
	assert.equal( chatReservation( null, 318, 6, false ).chatRows, 6, "no party, the player's own size" );
	assert.equal( chatReservation( { top: 200, overlay: "chat", chatCapacity: 1 }, 200, 6, true ).chatRows, 1 );
});

test("the page's tool row steps below the target window where it would cover its close button", () => {
	const minimap = width => /** @type {UiRect} */ ([ width - 126, 0, 126, 184 ]);
	const top = ( width, target ) => hudToolsPlace( null, width, minimap( width ), 4, target ).hudToolsTop;
	assert.equal( top( 640, 89 ), 89 );
	assert.equal( top( 640, 0 ), undefined, "no target, the row stays beside the minimap" );
	assert.equal( top( 800, 89 ), undefined, "the original's smallest width has room" );
	assert.equal( top( 375, 89 ), undefined, "the button is right of the row already" );
	assert.deepEqual( hudToolsPlace( {}, 640, undefined, 120, 89 ), {
		hudCorner: [ 640, 120, 0, 0 ],
		hudToolsTop: undefined
	} );
});
