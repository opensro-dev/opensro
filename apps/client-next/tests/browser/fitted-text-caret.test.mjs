/*
===========================================================================

fitted-text-caret.test.mjs - a click lands on the letter it was aimed at

The canvas draws a text field's value and a transparent browser editor over
it places the caret. A box too large for a small screen is shrunk with its
letters, so the editor's letters must shrink with it: before, a click in
front of the first digit of a gold sum on a phone put the caret behind the
third, and Delete took the wrong digit.

The expected places come from the field's authored geometry, not from the
editor. Real Chromium layout and clicks against the production bridge.

===========================================================================
*/

import assert from "node:assert/strict";
import test from "node:test";
import { launchProbeBrowser } from "../../../../scripts/lib/probeBrowser.mjs";
import { CLIENT_NEXT_BASE_URL } from "../../../../scripts/lib/probeEndpoints.mjs";

const TYPED = "12345678";
const EDITOR = '[data-ui-id="sum"]';
// The gold box: 308 by 148, its field in it, the sum ending 2 before its side.
const BOX = [ 308, 148 ];
const FIELD = [ 128, 71, 107, 14 ];
const INSETS = [ 0, 0, 2, 0 ];
const ALIGNMENTS = [ "left", "center", "right" ];
const SCREENS = [
	{ name: "a phone at UI size 200%", size: [ 195, 422 ], scale: 2 },
	{ name: "a phone at UI size 100%", size: [ 280, 640 ], scale: 1 },
	{ name: "a screen the box fits", size: [ 400, 300 ], scale: 2 }
];

/*
================
presentField

Fits the box into the screen as the UI does and hands its field to the
bridge. Returns where each boundary between two digits is drawn, in page
pixels, and the row's middle.
================
*/
async function presentField( { typed, box, field, insets, align, size, scale } ) {
	const page = /** @type {any} */ (globalThis);
	const layoutPath = "/src/engine/foundation/ui/layout.ts", bridgePath = "/src/engine/runtime/platform/ui/ui.ts";
	const { fitUiGroup } = await import( layoutPath );
	const { createUiBridge } = await import( bridgePath );
	const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById( "world" ));
	const origin = [ Math.trunc( (size[0] - box[0]) / 2 ), Math.trunc( (size[1] - box[1]) / 2 ) ];
	const screen = [ 0, 0, ...size ];
	const quads = [ {
		rect: [ ...origin, ...box ],
		clip: screen,
		color: [ 1, 1, 1, 1 ],
		texture: "",
		uv: [ 0, 0, 1, 1 ]
	} ];
	const rect = [ origin[0] + field[0], origin[1] + field[1], field[2], field[3] ];
	const controls = [ {
		id: "sum",
		label: "Sum",
		kind: "text",
		value: typed,
		maxLength: 20,
		textAlign: align,
		textInsets: insets,
		rect
	} ];
	fitUiGroup( quads, controls, 0, 0, screen, screen, { leaveWhenFits: true } );
	page.bridge?.dispose();
	page.bridge = createUiBridge( canvas, () => {}, () => {}, () => {}, () => scale );
	page.bridge.present( { title: "Sum", message: "", controls } );

	const shrunk = quads[0].rect[2] / box[0], [x, y, width, height] = controls[0].rect;
	const pen = /** @type {CanvasRenderingContext2D} */ (document.createElement( "canvas" ).getContext( "2d" ));
	pen.font = "1200px Arial";
	const digit = pen.measureText( "0" ).width / 100 * shrunk;
	const spare = width - (insets[0] + insets[2]) * shrunk - digit * typed.length;
	const first = x + insets[0] * shrunk + spare * { left: 0, center: .5, right: 1 }[align];
	return {
		shrunk,
		row: (y + height / 2) * scale,
		boundaries: Array.from( { length: typed.length + 1 }, ( _, at ) => (first + at * digit) * scale )
	};
}

/*
================
caretsAt

Clicks each place in turn and reads where the browser put the caret.
================
*/
async function caretsAt( page, places, row ) {
	const landed = [];
	for ( const x of places ) {
		await page.mouse.click( x, row );
		landed.push( await page.locator( EDITOR ).evaluate( element => element.selectionStart ) );
	}
	return landed;
}

test( "a click in a fitted text field lands between the drawn letters", { timeout: 60000 }, async () => {
	const { browser, page } = await launchProbeBrowser( {
		executablePath: process.env.SRO_PROBE_CHROME_EXECUTABLE
	} );
	const cases = SCREENS.flatMap( screen => ALIGNMENTS.map( align => ({ ...screen, align }) ) );
	try {
		await page.goto( new URL( "/tests/browser/fixtures/ui-bridge.html", CLIENT_NEXT_BASE_URL ).href );
		for ( const { name, size, scale, align } of cases ) {
			const spec = { typed: TYPED, box: BOX, field: FIELD, insets: INSETS, align, size, scale };
			const { shrunk, boundaries, row } = await page.evaluate( presentField, spec );
			assert.equal( shrunk < 1, size[0] < BOX[0], name );
			assert.deepEqual(
				await caretsAt( page, boundaries, row ),
				[ 0, 1, 2, 3, 4, 5, 6, 7, 8 ],
				`${name}, ${align}`
			);
			await page.mouse.click( boundaries[0], row );
			await page.keyboard.press( "Delete" );
			assert.equal(
				await page.locator( EDITOR ).inputValue(),
				"2345678",
				`${name}, ${align}: Delete takes the first`
			);
		}
	} finally {
		await browser.close();
	}
} );
