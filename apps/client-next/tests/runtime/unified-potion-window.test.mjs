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

function render( companion = false, transportEnabled = false, transportPercent = 1 ) {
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
		h: 720,
		full: [ 0, 0, 1280, 720 ],
		hud: null,
		text: {
			quads: value => {
				labels.push( value );
				return [];
			},
			run: () => ({ width: 0 }),
			extentHeight: () => 12,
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
	drawUnifiedPotion( frame, {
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
	}, paint );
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
			percent: 100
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
			100,
			String( percent )
		] );
		assert.equal( slider.disabled, !enabled );
		assert.ok( labels.includes( `${percent}%` ) );
		for ( const step of [ -1, 1 ] ) {
			assert.equal(
				control( `companion-potion-step:transport:${step}` ).disabled,
				!enabled || percent === (step < 0 ? 1 : 100)
			);
		}
		assert.ok( !frame.controls.some( c => c.id === "sro-macro:item:9" ) );
	}
});
