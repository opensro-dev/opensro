/*
===========================================================================

ui-enter-after-click.test.mjs - Enter after a mouse click reaches the game

BR-261214-2311-3AE7: the player clicked a mastery, the confirm dialog
opened, and Enter did nothing. The click had left browser focus on the
mastery's button, so Enter clicked that button again (reopening the same
dialog) and never reached the game's key handling, where the dialog's
Enter rule lives. The original client has no browser focus: Enter goes to
the open window. A button focused by the keyboard (Tab) still activates
on Enter, which keyboard navigation needs.

Real Chromium focus against the production bridge.

===========================================================================
*/

import assert from "node:assert/strict";
import test from "node:test";
import { launchProbeBrowser } from "../../../../scripts/lib/probeBrowser.mjs";
import { CLIENT_NEXT_BASE_URL } from "../../../../scripts/lib/probeEndpoints.mjs";

test(
	"Enter after a mouse click is a game key; Enter on a Tab-focused button activates it",
	{ timeout: 45000 },
	async () => {
		const { browser, page } = await launchProbeBrowser( {
			executablePath: process.env.SRO_PROBE_CHROME_EXECUTABLE
		} );
		try {
			await page.goto( new URL( "/tests/browser/fixtures/ui-bridge.html", CLIENT_NEXT_BASE_URL ).href );
			const observed = await page.evaluateHandle( async () => {
				const modulePath = "/src/engine/runtime/platform/ui/ui.ts";
				const { createUiBridge } = await import( modulePath );
				const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById( "world" ));
				const events = [], bridge = createUiBridge( canvas, event => events.push( event ), () => {} );
				bridge.present( {
					title: "Enter routing",
					message: "",
					controls: [
						{ id: "mastery:257", label: "Bicheon", kind: "button", rect: [ 20, 20, 160, 30 ] },
						{ id: "skill-confirm-ok", label: "Confirm", kind: "button", rect: [ 20, 80, 160, 30 ] }
					]
				} );
				return events;
			} );
			const read = () =>
				observed.evaluate( events => {
					const copy = events.map( event => ({ kind: event.kind, id: event.id, code: event.code }) );
					events.length = 0;
					return copy;
				} );
			const mastery = page.locator( '[data-ui-id="mastery:257"]' );

			await mastery.click();
			assert.equal( await mastery.evaluate( element => element === document.activeElement ), true );
			await read();
			await page.keyboard.press( "Enter" );
			const afterClick = await read();
			assert.ok(
				afterClick.some( event => event.kind === "key" && event.code === "Enter" ),
				`Enter after a click must reach the game as a key: ${JSON.stringify( afterClick )}`
			);
			assert.equal(
				afterClick.some( event => event.kind === "activate" && event.id === "mastery:257" ),
				false,
				"Enter after a click must not click the mastery again"
			);

			await page.mouse.click( 600, 450 );
			await page.keyboard.press( "Tab" );
			const tabbed = await page.evaluate( () => document.activeElement?.getAttribute( "data-ui-id" ) );
			assert.ok( tabbed, "Tab focuses a control" );
			await read();
			await page.keyboard.press( "Enter" );
			const afterTab = await read();
			assert.ok(
				afterTab.some( event => event.kind === "activate" && event.id === tabbed ),
				`Enter on a Tab-focused button activates it: ${JSON.stringify( afterTab )}`
			);
			assert.equal( afterTab.some( event => event.kind === "key" && event.code === "Enter" ), false );
		} finally {
			await browser.close();
		}
	}
);
