/*
===========================================================================

picking.test.mjs - canvas click capability excludes UI, drag, cancelled
gestures and disposed owners

===========================================================================
*/

import { test } from "node:test";
import assert from "node:assert/strict";
import { launchProbeBrowser } from "../../../../scripts/lib/probeBrowser.mjs";
import { CLIENT_NEXT_BASE_URL } from "../../../../scripts/lib/probeEndpoints.mjs";
test(
	"a left press on the canvas acts once, at once; presses on the UI and disposed owners do not",
	{ timeout: 30000 },
	async () => {
		const { browser, page } = await launchProbeBrowser();
		try {
			await page.goto( CLIENT_NEXT_BASE_URL );
			const result = await page.evaluate( async () => {
				const { runtime } = await import( "/src/bootstrap.ts" );
				runtime.dispose();
				const { createPlatform } = await import( "/src/engine/runtime/platform/platform.ts" );
				const canvas = document.querySelector( "canvas" ), hits = [], inputs = [];
				const platform = createPlatform(
					canvas,
					document.querySelector( "output" ),
					() => {},
					event => inputs.push( event ),
					() => {},
					() => {},
					x => x < 100,
					( x, y ) => hits.push( [ x, y ] )
				);
				const rect = canvas.getBoundingClientRect();
				function event( type, x, y, buttons = 0 ) {
					const Kind = type.startsWith( "pointer" ) ? PointerEvent : MouseEvent;
					canvas.dispatchEvent(
						new Kind( type, {
							clientX: rect.left + x,
							clientY: rect.top + y,
							button: 0,
							buttons,
							pointerId: 1,
							bubbles: true
						} )
					);
				}
				// This is an event-routing test. Synthetic events use a capture stub
				// because no browser pointer is active.
				canvas.setPointerCapture = () => {};
				// A browser sends both for one press; the canvas acts on mousedown.
				function press( x, y ) {
					event( "pointerdown", x, y, 1 );
					event( "mousedown", x, y, 1 );
				}
				press( 200, 200 );
				event( "pointerup", 200, 200 );
				event( "click", 200, 200 );
				press( 20, 200 );
				event( "pointerup", 200, 200 );
				event( "click", 200, 200 );
				// Neither a drag nor a cancel takes back the press that began it.
				press( 200, 200 );
				event( "pointermove", 250, 200, 1 );
				event( "pointerup", 250, 200 );
				event( "click", 250, 200 );
				press( 200, 200 );
				event( "pointercancel", 200, 200 );
				event( "click", 200, 200 );
				platform.dispose();
				press( 200, 200 );
				event( "pointerup", 200, 200 );
				event( "click", 200, 200 );
				return {
					hits,
					expected: [ 200 / rect.width, 200 / rect.height ],
					releases: inputs.filter( e => e.kind === "release" ).length
				};
			} );
			// The plain press, the dragged one and the cancelled one.
			assert.deepEqual( result.hits, [ result.expected, result.expected, result.expected ] );
			assert.ok( result.releases >= 2 );
		} finally {
			await browser.close();
		}
	}
);
