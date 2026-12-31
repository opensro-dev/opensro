/*
===========================================================================

intro-skip.test.mjs - the startup choice works before the bundle arrives

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { launchProbeBrowser } from "../../../../scripts/lib/probeBrowser.mjs";
import { CLIENT_NEXT_BASE_URL } from "../../../../scripts/lib/probeEndpoints.mjs";

const SHELL = fileURLToPath( new URL( "../../index.html", import.meta.url ) );
const STYLE = fileURLToPath( new URL( "../../src/engine/runtime/platform/loading.css", import.meta.url ) );
const DETAIL = "Loading scene models · world terrain · 538.7 MB read · 4106 files ready · waiting for server";
const SIZES = [ [ 390, 844 ], [ 844, 390 ], [ 568, 320 ], [ 320, 568 ], [ 1280, 720 ] ];

test("intro skip stays under the pointer while loading and works before JavaScript", async t => {
	const { browser, page } = await launchProbeBrowser();
	t.after( () => browser.close() );
	await page.route( "**/*", route => {
		const request = route.request();
		if ( request.resourceType() === "document" ) return route.fulfill( { path: SHELL } );
		if ( request.url().endsWith( "/platform/loading.css" ) ) return route.fulfill( { path: STYLE } );
		return route.abort();
	} );
	await page.goto( CLIENT_NEXT_BASE_URL );
	const skip = page.locator( "#skip-intro" );
	const status = page.locator( ".sro-boot-loading__detail" );
	for ( const [width, height] of SIZES ) {
		await page.setViewportSize( { width, height } );
		await status.evaluate( el => el.textContent = "Loading" );
		const target = await skip.boundingBox();
		assert.ok( target && target.height >= 44 && target.y + target.height <= height );
		await status.evaluate( ( el, text ) => el.textContent = text, DETAIL );
		assert.deepEqual( await skip.boundingBox(), target );
		assert.ok( await status.evaluate( el => el.scrollHeight <= el.clientHeight + 1 ) );
		const bar = await page.locator( ".sro-boot-loading__bar" ).boundingBox();
		assert.ok( bar && bar.y + bar.height < target.y );
	}
	await skip.focus();
	await page.keyboard.press( "Space" );
	assert.ok( await skip.isChecked() );
	assert.ok( await page.locator( ".sro-boot-loading__skip strong" ).isVisible() );
	await skip.uncheck();
	await skip.check();
	await page.locator( "#startup-loading" ).evaluate( el => el.setAttribute( "data-native", "true" ) );
	assert.ok( await skip.isHidden() );
});
