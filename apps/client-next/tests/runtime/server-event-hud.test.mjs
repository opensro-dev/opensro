/*
===========================================================================

server-event-hud.test.mjs - the Server Mission gauge widget (v1.696 native)

The later client's CNIFServerEvent at its nifserverevent.2dt rects,
anchored to the right edge; its gauge fill and "count/goal" text; shown
whenever the server sends a mission, hidden by its close button until the
mission goes away. The production UI's draw is server-event-hud-ui.test.mjs
(asset-backed).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const { serverEventLayout, gaugeRatio, gaugeText, createServerEventHud } = await import(
	"../../src/engine/runtime/ui/hud/server-event-hud.ts"
);
const { macroGuideIconRect } = await import( "../../src/engine/runtime/ui/hud/sro-macro-hud.ts" );

const GAUGE = { id: 30001, count: 59, goal: 118 };

test("the widget sits at the native rects, 244 px from the right edge", () => {
	assert.deepEqual( serverEventLayout( 1024 ), {
		frame: [ 780, 56, 120, 24 ],
		gauge: [ 803, 59, 80, 4 ],
		text: [ 802, 67, 80, 13 ],
		snow: [ 779, 56, 24, 24 ],
		close: [ 885, 61, 16, 16 ],
		closed: [ 877, 56, 24, 24 ]
	} );
	assert.deepEqual( serverEventLayout( 1280 ).frame, [ 1036, 56, 120, 24 ] );
});

test("with the minimap drawn, the widget sits under it, 8 px from the right edge", () => {
	// The owner's placement (2026-11-17, moved 2026-11-28): the native spot
	// covers the pet's portrait on this HUD. The widget spans the snow icon
	// to the close button, 122 px, its right end 8 px from the screen's
	// edge, its top 5 px into the minimap's lower rim.
	assert.deepEqual( serverEventLayout( 1024, [ 895, 0, 140, 184 ] ), {
		frame: [ 895, 179, 120, 24 ],
		gauge: [ 918, 182, 80, 4 ],
		text: [ 917, 190, 80, 13 ],
		snow: [ 894, 179, 24, 24 ],
		close: [ 1000, 184, 16, 16 ],
		closed: [ 992, 179, 24, 24 ]
	} );
});

test("the closed gauge's snow icon snaps to the slot's right end", () => {
	// Owner 2026-12-12: closing the gauge left its snow icon at the
	// gauge's left end; it now stands at the right, in line with the
	// column's icons under it.
	const at = serverEventLayout( 1024, [ 895, 0, 140, 184 ] );
	assert.equal( at.closed[0] + at.closed[2], at.close[0] + at.close[2], "flush with the gauge's right end" );
	assert.equal( at.closed[0] + at.closed[2], 1024 - 8, "8 px from the screen's edge" );
	assert.equal( at.closed[1], at.snow[1], "on the gauge's line" );
});

test("the gauge steps left of an extended quickslot bar at its default spot", () => {
	// Owner 2026-12-11: the bar's default (right edge, y 181) sat under the
	// gauge. The gauge's right end now stops 4 px left of the bar; a bar
	// moved elsewhere leaves the gauge under the minimap.
	/** @type {[number, number, number, number]} */
	const bar = [ 962, 181, 36, 400 ];
	const beside = serverEventLayout( 1024, [ 895, 0, 140, 184 ], bar );
	assert.equal( beside.snow[0] + 122, 962 - 4 );
	assert.equal( beside.frame[1], 179 );
	const away = serverEventLayout( 1024, [ 895, 0, 140, 184 ], [ 300, 500, 36, 400 ] );
	assert.deepEqual( away.frame, [ 895, 179, 120, 24 ] );
});

test("the SRO Macro icon sits 8 px from the right edge under the gauge's slot", () => {
	const gauge = serverEventLayout( 1024, [ 895, 0, 140, 184 ] );
	const icon = macroGuideIconRect( 1024, [ 32, 32 ], gauge.snow[1] + gauge.snow[3] );
	assert.deepEqual( icon, [ 984, 207, 32, 32 ] );
	assert.ok( icon[1] >= gauge.snow[1] + gauge.snow[3], "the icon clears the gauge" );
	// Without a minimap it keeps the guide icons' spot (CIFQuestInfoGuide).
	assert.deepEqual( macroGuideIconRect( 1024, [ 32, 32 ] ), [ 1024 - 0x57, 0xb3, 32, 32 ] );
});

test("the gauge fills count over goal, never past either end", () => {
	assert.equal( gaugeRatio( 59, 118 ), .5 );
	assert.equal( gaugeRatio( 5, 0 ), 0 );
	assert.equal( gaugeRatio( 150, 118 ), 1 );
	assert.equal( gaugeRatio( 0, 118 ), 0 );
	assert.equal( gaugeText( 7, 118 ), "7/118" );
});

test("a mission shows; close hides it until the mission goes away", () => {
	const hud = createServerEventHud();
	hud.reconcile( undefined );
	assert.equal( hud.shown(), null );
	hud.reconcile( GAUGE );
	assert.deepEqual( hud.shown(), GAUGE );
	hud.close();
	assert.equal( hud.shown(), null );
	hud.reconcile( { ...GAUGE, count: 60 } );
	assert.equal( hud.shown(), null, "a new count keeps it closed" );
	hud.reconcile( undefined );
	hud.reconcile( GAUGE );
	assert.deepEqual( hud.shown(), GAUGE, "the next mission shows again" );
});

test("a new login forgets the close; the same session keeps it", () => {
	const hud = createServerEventHud();
	hud.reconcile( GAUGE );
	hud.close();
	hud.reconcile( GAUGE );
	assert.equal( hud.shown(), null );
	hud.reset();
	hud.reconcile( GAUGE );
	assert.deepEqual( hud.shown(), GAUGE );
});

test("a closed gauge offers its snow icon, which opens it again", () => {
	// Port-only (serverEventReopen, owner 2026-12-06): the native close
	// lasts until the next login; the icon brings the running mission back.
	const hud = createServerEventHud();
	hud.reconcile( GAUGE );
	assert.equal( hud.closedIcon(), false, "an open gauge needs no icon" );
	hud.close();
	hud.reconcile( GAUGE );
	assert.equal( hud.closedIcon(), true );
	hud.reopen();
	hud.reconcile( { ...GAUGE, count: 60 } );
	assert.deepEqual( hud.shown(), { ...GAUGE, count: 60 } );
	assert.equal( hud.closedIcon(), false );
	hud.close();
	hud.reconcile( undefined );
	assert.equal( hud.closedIcon(), false, "no mission, no icon" );
});
