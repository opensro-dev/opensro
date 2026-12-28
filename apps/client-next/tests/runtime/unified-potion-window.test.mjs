/*
===========================================================================

unified-potion-window.test.mjs - shared T panel chrome and recovery controls

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const paint = await import( "../../src/engine/runtime/ui/frame/frame.ts" );
const { defaultMacroSettings } = await import( "../../src/engine/foundation/gameplay/sro-macro.ts" );
const { createSroMacroHud } = await import( "../../src/engine/runtime/ui/hud/sro-macro-hud.ts" );
const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );
const { drawUnifiedPotion } = await import( "../../src/engine/runtime/ui/hud/unified-potion-window.ts" );
const { createPortCopy } = await import( "../../src/engine/foundation/ui/port-copy.ts" );
const portCopy = createPortCopy();

// The two texts the window takes from the client's own table.
/** @type {Readonly<Record<string, string>>} */
const NATIVE_TEXT = { UIIT_PAG_MACROPOTION_TITLE: "Auto potion recovery", UIIT_CTL_CANCEL: "Cancel" };

function render( companion = false, transportEnabled = false, transportPercent = 1, height = 720 ) {
	const hud = createSroMacroHud();
	const live = { ...defaultMacroSettings(), available: 7 };
	const saved = experimentalOptions( { macroPotionSliders: true } );
	hud.click( "sro-macro:options:0", live, [], [], undefined, { saved, name: "Alice" } );
	hud.bindItem( "sro-macro:item:9", { typeFlags: 0x18ec, refObjId: 7, codename: "ITEM_ETC_ALL_SPOTION_01" } );
	hud.click( "sro-macro:check:9", live );
	if ( companion ) hud.click( "sro-macro:page:pet", live );
	/** @type {string[]} */
	const labels = [];
	/** @type {import("../../src/engine/runtime/ui/frame/frame-contract.ts").UiAuthoredFrame} */
	const frame = {
		quads: [],
		controls: [],
		blocks: [],
		paths: [],
		w: 1280,
		h: height,
		full: [ 0, 0, 1280, height ],
		hud: null,
		text: {
			quads: value => {
				labels.push( value );
				return [];
			},
			run: () => ({ width: 0 }),
			box: () => [],
			extentHeight: () => 12,
			boardHeight: () => 16,
			lineInk: () => ({ top: 0, height: 12 }),
			guide: () => ({ quads: [], paths: [], height: 0 })
		},
		copy: key => key,
		buttonFamily: () => [],
		resources: { has: () => true, size: () => [ 24, 24 ] },
		windowPlacement: { frame: ( id, initial ) => initial },
		compact: null,
		chrome: {
			frame: "Media/interface/frame/mframe_wnd_",
			parts: [],
			button: "button",
			buttonFocus: "focus",
			buttonPress: "press",
			buttonDisable: "disable",
			close: "close",
			closePress: "down",
			closeFocus: "over"
		},
		compactPolicy: { windowDrag: () => false, closeControl: control => control },
		white: [ 1, 1, 1, 1 ],
		commonWindowPaths: [],
		admittedWindows: new Map(),
		windowMissing: [],
		contentImages: new Set(),
		phase: "world",
		fontPath: "font",
		pressed: null,
		hover: null,
		focus: null
	};
	drawUnifiedPotion( frame, paint, key => NATIVE_TEXT[key] ?? portCopy( key ), {
		hud: hud.state(),
		live,
		huntPreferences: saved,
		acquired: [],
		skillIndex: undefined,
		potionStock: new Map( [ [ 7, { icon: "vigor", quantity: 42 } ] ] ),
		inventory: [],
		iconPath: () => null,
		enabled: !companion,
		transportEnabled,
		transportPercent
	} );
	/** @param {string} id */
	function control( id ) {
		const found = frame.controls.find( c => c.id === id );
		assert.ok( found, id );
		return found;
	}
	assert.equal( frame.controls.length, new Set( frame.controls.map( c => c.id ) ).size );
	assert.ok( frame.controls.every( c => !/belt|combo|quick/i.test( c.id ) ) );
	return { frame, labels, control };
}

test("T keeps its own drag, master switch and macro bindings under the original title", () => {
	const { frame, control, labels } = render();
	assert.deepEqual( frame.blocks[0], [ 434, 25, 412, 670 ] );
	assert.ok( labels.includes( "Auto potion recovery" ) );
	assert.ok( control( "window-drag:Auto Potion" ).draggable );
	assert.ok( control( "close-window:Auto Potion" ) );
	assert.equal( control( "recovery-enable" ).selected, true );
	assert.equal( control( "sro-macro:page:character" ).label, "Character" );
	assert.equal( control( "sro-macro:page:pet" ).label, "Companion" );
	assert.equal( control( "sro-macro:save" ).label, "Confirm" );
	assert.equal( control( "sro-macro:cancel" ).label, "Cancel" );
	for ( const slot of [ 0, 1, 2, 3, 9 ] ) {
		control( `sro-macro:item:${slot}` );
		control( `sro-macro:check:${slot}` );
	}
	assert.ok( control( "sro-macro:item:9" ).draggable );
	control( "sro-macro:check:9:mp" );
	assert.ok( labels.includes( "Auto recovery settings" ) );
	assert.ok( frame.paths.some( path => path.includes( "com_bg_tile_b" ) ) );
	for ( const slot of [ 0, 1, 2, 3, 9 ] ) {
		const [x, , width] = control( `sro-macro:item:${slot}` ).rect;
		assert.ok( x + width < control( `sro-macro:check:${slot}` ).rect[0] );
	}
	assert.ok( labels.includes( "42" ) && frame.paths.includes( "vigor" ) );
	for ( const key of [ 0, 1, "hp", "mp" ] ) {
		assert.equal( control( `sro-macro:slider:${key}` ).kind, "range" );
		for ( const step of [ -1, 1 ] ) control( `sro-macro:percent:${key}:${step}` );
	}
	assert.ok( !frame.controls.some( c => c.id.includes( "transport" ) ) );
});

test("Companion keeps attack pet and transport HP independent at both transport limits", () => {
	for (
		const { enabled, percent } of [ { enabled: false, percent: 45 }, { enabled: true, percent: 1 }, {
			enabled: true,
			percent: 99
		} ]
	) {
		const { frame, control, labels } = render( true, enabled, percent );
		assert.equal( control( "recovery-enable" ).selected, false );
		assert.equal( control( "sro-macro:page:pet" ).selected, true );
		for ( const slot of [ 4, 5, 6, 7, 8 ] ) {
			control( `sro-macro:item:${slot}` );
			control( `sro-macro:check:${slot}` );
		}
		assert.equal( control( "sro-macro:check:4" ).label, "Attack pet HP" );
		for ( const key of [ 4, 5 ] ) {
			control( `sro-macro:slider:${key}` );
			for ( const step of [ -1, 1 ] ) control( `sro-macro:percent:${key}:${step}` );
		}
		assert.equal( control( "companion-potion-enable:transport" ).selected, enabled );
		const slider = control( "companion-potion-percent:transport" );
		assert.deepEqual( [ slider.kind, slider.min, slider.max, slider.value ], [
			"range",
			1,
			99,
			String( percent )
		] );
		assert.equal( slider.disabled, !enabled );
		assert.ok( labels.includes( "Companion recovery settings" ) );
		for ( const slot of [ 4, 5, 6, 7, 8 ] ) {
			const [left, , size] = control( `sro-macro:item:${slot}` ).rect;
			assert.ok( left + size < control( `sro-macro:check:${slot}` ).rect[0] );
		}
		assert.equal( control( "sro-macro:slider:4" ).min, 1 );
		assert.equal( control( "sro-macro:slider:4" ).max, 99 );
		const [x, y, width, height] = control( "sro-macro:item:4" ).rect;
		assert.ok( x + width < slider.rect[0] );
		assert.ok( control( "sro-macro:slider:4" ).rect[1] < y + height / 2 );
		assert.ok( y + height / 2 < slider.rect[1] && slider.rect[1] < control( "sro-macro:check:5" ).rect[1] );
		assert.equal( frame.controls.filter( c => c.id.startsWith( "sro-macro:item:" ) ).length, 5 );
		assert.ok( labels.includes( `${percent}%` ) );
		for ( const step of [ -1, 1 ] ) {
			assert.equal(
				control( `companion-potion-step:transport:${step}` ).disabled,
				!enabled || percent === (step < 0 ? 1 : 99)
			);
		}
		assert.ok( !frame.controls.some( c => c.id === "sro-macro:item:9" ) );
	}
});
test("T aligns all seven unit ranges and six rows on each page", () => {
	for ( const companion of [ false, true ] ) {
		const { frame } = render( companion );
		const sliders = frame.controls.filter( c => c.kind === "range" );
		assert.equal( sliders.length, companion ? 3 : 4 );
		const first = sliders[0].rect;
		sliders.forEach( ( { rect, min, max }, index ) => {
			assert.deepEqual( [ min, max ], [ 1, 99 ] );
			assert.deepEqual( rect, [ first[0], first[1] + index * 70, 256, 24 ] );
		} );
		const checks = frame.controls.filter( c =>
			c.id.startsWith( "sro-macro:check:" ) || c.id === "companion-potion-enable:transport"
		);
		assert.equal( checks.length, 6 );
		const slots = frame.controls.filter( c => c.id.startsWith( "sro-macro:item:" ) );
		const centers = companion ? [ 0.5, 2, 3, 4, 5 ] : [ 0, 1, 2.5, 4, 5 ];
		slots.forEach( ( { rect }, index ) =>
			assert.deepEqual( rect, [ slots[0].rect[0], checks[0].rect[1] + centers[index] * 70 - 5, 32, 32 ] )
		);
		checks.forEach( ( { rect }, index ) =>
			assert.deepEqual( rect, [ checks[0].rect[0], checks[0].rect[1] + index * 70, 228, 22 ] )
		);
	}
});

test("600px recovery keeps both footer actions visible below the last editable row on both pages", () => {
	for ( const companion of [ false, true ] ) {
		for ( const height of [ 600, 640, 669, 670, 720 ] ) {
			const { frame, control } = render( companion, true, 50, height );
			const panel = frame.blocks[0];
			assert.ok( panel[1] + panel[3] <= height, `window exceeds ${height}px` );
			const last = control( companion ? "sro-macro:check:8" : "sro-macro:check:3" ).rect;
			for ( const id of [ "save", "cancel" ] ) {
				const action = control( `sro-macro:${id}` );
				const [x, y, w, h] = action.rect;
				assert.ok( !action.disabled && w > 0 && h >= 24 );
				assert.ok( y >= last[1] + last[3] && y + h <= height );
				assert.ok( x >= 0 && x + w <= frame.w );
			}
			for ( const { rect } of frame.controls ) assert.ok( rect[1] >= 0 && rect[1] + rect[3] <= height );
		}
	}
});
