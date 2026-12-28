/*
===========================================================================

rebirth-box-screen.test.mjs - the death box on the screens it must fit

A dead player who cannot reach the box's buttons cannot stand up.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { defined } from "../helpers/defined.mjs";
import { OFF } from "../helpers/experimental-off.mjs";

/** @type {[number, number][]} */
const SCREENS = [ [ 1280, 800 ], [ 568, 320 ], [ 320, 568 ], [ 195, 420 ] ];
const FAR = 9999;

/*
================
dead

The interface at the given size, with its player dead for long enough.
================
*/
function dead( [width, height], flexible ) {
	const f = uiFixture();
	f.ui.event( { kind: "experimental-preferences", value: { ...OFF, flexibleGameWindows: flexible } } );
	f.state = /** @type {any} */ ({
		...f.state,
		width,
		height,
		entities: [ { ...f.state.entities[0], appearanceState: [ 2, 0, 0 ] } ],
		gameplay: { ...f.state.gameplay, vitals: [ { gid: 1, hp: 0, mp: 0, deathState: true } ] }
	});
	let now = 0;
	/** @type {any} */ let scene = null;
	const steps = count => {
		for ( const last = now + count * 100; now < last; now += 100 ) scene = f.ui.step( f.state, now ) ?? scene;
		return scene.controls.filter( control => control.id.startsWith( "rebirth-" ) );
	};
	return { f, steps };
}

/*
================
assertOnScreen
================
*/
function assertOnScreen( controls, [width, height] ) {
	assert.deepEqual( controls.map( control => control.id ), [
		"rebirth-body",
		"rebirth-drag",
		"rebirth-point",
		"rebirth-alternate"
	] );
	for ( const { id, rect: [x, y, w, h] } of controls ) {
		assert.ok( x >= 0 && y >= 0 && x + w <= width + 0.01 && y + h <= height + 0.01, `${id} on ${width}x${height}` );
	}
}

for ( const flexible of [ false, true ] ) {
	test(`the death box stays on every screen, also dragged (${flexible ? "movable" : "fixed"} windows)`, () => {
		for ( const screen of SCREENS ) {
			const { f, steps } = dead( screen, flexible );
			assertOnScreen( steps( 90 ), screen );
			f.ui.event( { kind: "drag", id: "rebirth-drag", dx: FAR, dy: FAR } );
			const moved = steps( 2 ), [x, y, w, h] = defined( moved[0] ).rect;
			assertOnScreen( moved, screen );
			assert.equal( f.ui.blocks( x + w / 2, y + h / 2 ), true, "a click on the box stays on it" );
			f.dispose();
		}
	});
}
