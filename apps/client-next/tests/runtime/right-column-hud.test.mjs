/*
===========================================================================

right-column-hud.test.mjs - the drawn right column never overlaps

Draws the HUD at several screen sizes, with the Server Mission gauge and
the academy guide icon on and off, and checks the members under the
minimap: the gauge, then the SRO Macro icon with the academy icon on its
row (owner, 2026-12-12: "those icons should always be on same row"),
then the extended quickslot bar, stack top to bottom without touching
(right-column-layout.ts). Before the column the bar's default spot
covered the macro icon. Worn gear's durability icons join the same row
(owner, 2026-12-12: a "weird red thingy" hid under the duel icon, the
native window's spot at (width - 42, 224)).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const { defaultMacroSettings } = await import( "../../src/engine/foundation/gameplay/sro-macro.ts" );
const { serverEventLayout } = await import( "../../src/engine/runtime/ui/hud/server-event-hud.ts" );

// Steps that settle the HUD (art loads, the world shows).
const SETTLE_STEPS = 16;
const STEP_MS = 100;
// A level under the academy's cap, so its guide icon shows.
const ACADEMY_LEVEL = 20;
// The native unremembered bar spot (CGInterface_ShowExtendedQuickSlot
// 0x69e330): right edge 0x1a from the screen's, top 0xb5; the vertical
// double bar's header is this wide.
const NATIVE_RIGHT_INSET = 0x1a, NATIVE_TOP = 0xb5, NATIVE_BAR_WIDTH = 80;
// Screen sizes: the smallest desktop, an odd one, and two common ones.
const SIZES = [ [ 1024, 768 ], [ 1281, 721 ], [ 1600, 900 ], [ 1920, 1080 ] ];
// Worn armour (durability-warnings.test.mjs): a type word with family 1,
// at durability 2 of 40 (a warning) and 0 (broken), in worn slots 1 and 3.
const ARMOUR = 0x2c | 1 << 7, MAX_DURABILITY = 40;
const WORN = [ [ 1, 2 ], [ 3, 0 ] ];
const DURABILITY_PREFIX = "durability-warning:";

/*
================
overlaps
================
*/
function overlaps( a, b ) {
	return a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
}

/*
================
union
================
*/
function union( rects ) {
	const x0 = Math.min( ...rects.map( r => r[0] ) ), y0 = Math.min( ...rects.map( r => r[1] ) );
	const x1 = Math.max( ...rects.map( r => r[0] + r[2] ) ), y1 = Math.max( ...rects.map( r => r[1] + r[3] ) );
	return [ x0, y0, x1 - x0, y1 - y0 ];
}

/*
================
barRect

The extended bar as drawn: its header controls and the slots under the
header's span.
================
*/
function barRect( controls ) {
	const header = controls.find( c => c.id === "ext-drag" );
	if ( !header ) return undefined;
	const [hx, hy, hw] = header.rect;
	const slots = controls.filter( c =>
		c.id.startsWith( "hotbar:" ) && c.rect[1] >= hy && c.rect[0] >= hx - hw && c.rect[0] <= hx + hw
	);
	return union( [ ...controls.filter( c => c.id.startsWith( "ext-" ) ), ...slots ].map( c => c.rect ) );
}

/*
================
drawColumn
================
*/
function drawColumn( width, height, gauge, academy, macro = true, worn = [] ) {
	const fixture = uiFixture();
	try {
		fixture.state.width = width;
		fixture.state.height = height;
		const items = worn.map( ( [slot, durability] ) => ({
			slot,
			typeFlags: ARMOUR,
			durability,
			name: "Item " + slot,
			tooltip: { fields: { maxDurability: MAX_DURABILITY } }
		}) );
		Object.assign( fixture.state.gameplay, { inventory: items } );
		if ( macro ) Object.assign( fixture.state.gameplay, { sroMacro: defaultMacroSettings() } );
		if ( gauge ) Object.assign( fixture.state.gameplay, { serverEventGauge: { id: 1, count: 2000, goal: 2008 } } );
		if ( academy ) {
			const progression = { ...(fixture.state.gameplay.progression ?? {}), level: ACADEMY_LEVEL };
			Object.assign( fixture.state.gameplay, { academy: { member: false }, progression } );
		}
		let view, now = 0;
		for ( let i = 0; i < SETTLE_STEPS; i++ ) view = fixture.ui.step( fixture.state, now += STEP_MS ) ?? view;
		assert.ok( view, "the HUD drew" );
		const controls = view.controls, hudCorner = view.hudCorner;
		const rect = id => controls.find( c => c.id === id )?.rect;
		return {
			gauge: gauge && hudCorner ? serverEventLayout( width, hudCorner ).frame : undefined,
			macro: rect( "sro-macro-icon" ),
			bar: barRect( controls ),
			academy: rect( "academy-open" ),
			durability: controls.filter( c => c.id.startsWith( DURABILITY_PREFIX ) ).map( c => c.rect )
		};
	} finally {
		fixture.dispose();
	}
}

for ( const [width, height] of SIZES ) {
	for ( const gauge of [ false, true ] ) {
		for ( const academy of [ false, true ] ) {
			test(`${width}x${height} gauge=${gauge} academy=${academy}: the column stacks without overlaps`, () => {
				const column = drawColumn( width, height, gauge, academy );
				assert.ok( column.macro, "the macro icon draws" );
				assert.ok( column.bar, "the extended bar draws" );
				assert.equal( !!column.academy, academy );
				const names = Object.keys( column ).filter( name => column[name] && name !== "durability" );
				for ( let i = 0; i < names.length; i++ ) {
					for ( let j = i + 1; j < names.length; j++ ) {
						const [a, b] = [ names[i], names[j] ];
						assert.ok( !overlaps( column[a], column[b] ), `${a} ${column[a]} x ${b} ${column[b]}` );
					}
				}
				assert.ok( column.bar[1] >= column.macro[1] + column.macro[3], "the bar hangs under the macro icon" );
				if ( academy ) {
					const [macro, guide] = [ column.macro, column.academy ?? [ 0, -1, 0, 0 ] ];
					assert.equal(
						guide[1] + guide[3] / 2,
						macro[1] + macro[3] / 2,
						"the guide on the macro icon's row"
					);
					assert.ok( guide[0] + guide[2] <= macro[0], "left of the macro icon" );
					assert.ok( column.bar[1] >= guide[1] + guide[3], "the bar under the row" );
				}
			});
		}
	}
}

test("with no port-only icon in the column the bar keeps its native spot (0x69e330)", () => {
	const [width, height] = [ 1600, 900 ];
	const column = drawColumn( width, height, false, false, false );
	assert.equal( column.macro, undefined );
	const bar = column.bar;
	assert.ok( bar, "the extended bar draws" );
	assert.deepEqual( [ bar[0] + NATIVE_BAR_WIDTH, bar[1] ], [ width - NATIVE_RIGHT_INSET, NATIVE_TOP ] );
});

test("worn gear's durability icons join the icon row beside the macro icon, over the bar", () => {
	for ( const [width, height] of SIZES ) {
		const column = drawColumn( width, height, true, true, true, WORN );
		const { macro, academy, bar, durability } = column;
		assert.ok( macro && academy && bar, "the row and the bar draw" );
		assert.equal( durability.length, WORN.length, `${width}: one icon per worn item` );
		const members = [ column.gauge, macro, academy, bar, ...durability ].filter( rect => rect );
		for ( let i = 0; i < members.length; i++ ) {
			for ( let j = i + 1; j < members.length; j++ ) {
				assert.ok( !overlaps( members[i], members[j] ), `${width}: ${members[i]} x ${members[j]}` );
			}
		}
		for ( const icon of durability ) {
			assert.equal( icon[1] + icon[3] / 2, macro[1] + macro[3] / 2, `${width}: on the macro icon's row` );
			assert.ok( icon[0] + icon[2] <= academy[0], `${width}: left of the guides` );
			assert.ok( bar[1] >= icon[1] + icon[3], `${width}: over the bar` );
		}
	}
});

test("hovering a durability icon shows its item and durability (6F32D0's tooltip)", t => {
	// The icons draw before the frame's tooltip lookup reads the hovered
	// control; drawn after it, they had no tooltip (owner, 2026-12-12).
	const fixture = uiFixture();
	t.after( () => fixture.dispose() );
	const items = WORN.map( ( [slot, durability] ) => ({
		slot,
		typeFlags: ARMOUR,
		durability,
		name: "Item " + slot,
		tooltip: { fields: { maxDurability: MAX_DURABILITY } }
	}) );
	Object.assign( fixture.state.gameplay, { inventory: items, sroMacro: defaultMacroSettings() } );
	let now = 0;
	const settle = () => {
		for ( let i = 0; i < SETTLE_STEPS; i++ ) fixture.ui.step( fixture.state, now += STEP_MS );
	};
	settle();
	for ( const [slot, durability] of WORN ) {
		fixture.ui.event( { kind: "hover", id: DURABILITY_PREFIX + slot } );
		settle();
		assert.ok( fixture.hasText( "Item " + slot ), `slot ${slot}: the item's name` );
		assert.ok( fixture.hasText( "Durability : " + durability ), `slot ${slot}: its durability` );
	}
});
