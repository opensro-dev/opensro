/*
===========================================================================

loading-compact.test.mjs - readable native loading status through rotation

Load production CSS and scene geometry together so the DOM status cannot
overlap the native progress artwork or widen the viewport with long text.
A failure's text shows whole, on the boot page and on the native screen.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { launchProbeBrowser } from "../../../../scripts/lib/probeBrowser.mjs";
import { CLIENT_NEXT_BASE_URL } from "../../../../scripts/lib/probeEndpoints.mjs";

test( "compact native loading status fits below the artwork and restores desktop", { timeout: 30000 }, async t => {
	const { browser, page } = await launchProbeBrowser();
	t.after( () => browser.close() );
	await page.route( CLIENT_NEXT_BASE_URL + "/", route =>
		route.fulfill( {
			contentType: "text/html",
			body: `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/src/engine/runtime/platform/loading.css">
<div id="root"><div class="sro-boot-loading" data-native="true" data-active="true">
<div class="sro-boot-loading__inner"><div class="sro-boot-loading__copy">
<div class="sro-boot-loading__label">Loading world assets</div>
<div class="sro-boot-loading__detail">Loading world assets · images · 538.7 MB read · 4106 files ready · waiting for server · a very long scene resource path that must not increase the grid's intrinsic width or push status outside the screen</div>
</div></div></div></div>`
		} ) );
	await page.goto( CLIENT_NEXT_BASE_URL );
	let desktop;
	for (
		const [width, height] of [ [ 1024, 768 ], [ 360, 858 ], [ 375, 667 ], [ 667, 375 ], [ 320, 568 ], [
			1024,
			768
		] ]
	) {
		await page.setViewportSize( { width, height } );
		const result = await page.evaluate( async () => {
			const { loadingScreenQuads } = await import(
				new URL( "/src/engine/foundation/ui/mission-loading.ts", location.origin ).href
			);
			const label = document.querySelector( ".sro-boot-loading__label" );
			const detail = document.querySelector( ".sro-boot-loading__detail" );
			if ( !label || !detail ) throw Error( "Missing loading status" );
			const rows = [ label, detail ].map( element => {
				const r = element.getBoundingClientRect();
				return {
					rect: [ r.x, r.y, r.width, r.height ],
					font: parseFloat( getComputedStyle( element ).fontSize )
				};
			} );
			return {
				rows,
				width: document.documentElement.scrollWidth,
				label: loadingScreenQuads( innerWidth, innerHeight, "scene.png", .5 ).find( q =>
					q.texture.endsWith( "/nowloading.texture" )
				)?.rect
			};
		} );
		if ( width === 1024 ) {
			if ( desktop ) assert.deepEqual( result, desktop );
			else desktop = result;
			continue;
		}
		assert.equal( result.width, width );
		assert.ok( result.rows[0].font >= 13 && result.rows[1].font >= 12 );
		for ( const { rect: [x, y, w, h] } of result.rows ) {
			assert.ok( x >= 0 && x + w <= width );
			assert.ok( y >= result.label[1] + result.label[3] && y + h <= height );
		}
	}
} );

// Desktops, phones upright and a phone on its side.
const FAILURE_SIZES = [ [ 1920, 1080 ], [ 1280, 720 ], [ 800, 600 ], [ 390, 844 ], [ 320, 568 ], [ 667, 375 ] ];
// A scroll size is rounded to whole pixels, the lines are not.
const ROUNDING_PX = 1;
// The longest failure text with advice (runtime-frame.ts rendererFailureText).
const FAILURE_TEXT =
	"Renderer failed: Error: Renderer start stalled: the browser never answered the request for a GPU " +
	"adapter. Your graphics card is not answering. Close other game windows or tabs, then reload this page.";

test( "a failure's text shows whole, with the advice at its end", { timeout: 30000 }, async t => {
	const { browser } = await launchProbeBrowser();
	t.after( () => browser.close() );
	// The real page with its scripts off, so the client does not start behind it.
	const page = await browser.newPage( { javaScriptEnabled: false } );
	const html = (await readFile( new URL( "../../index.html", import.meta.url ), "utf8" ))
		.replace( "</head>", '<link rel="stylesheet" href="/src/engine/runtime/platform/loading.css"></head>' );
	await page.route( CLIENT_NEXT_BASE_URL + "/", route => route.fulfill( { contentType: "text/html", body: html } ) );
	await page.goto( CLIENT_NEXT_BASE_URL );
	for ( const native of [ "false", "true" ] ) {
		for ( const [width, height] of FAILURE_SIZES ) {
			await page.setViewportSize( { width, height } );
			const shown = await page.evaluate( ( [text, nativeScreen] ) => {
				const screen = document.getElementById( "startup-loading" );
				const detail = screen?.querySelector( ".sro-boot-loading__detail" );
				if ( !screen || !detail ) throw Error( "Missing loading status" );
				screen.dataset.error = "true";
				screen.dataset.native = nativeScreen;
				detail.textContent = text;
				const { top, bottom, left, right } = detail.getBoundingClientRect();
				return {
					cutX: detail.scrollWidth - detail.clientWidth,
					cutY: detail.scrollHeight - detail.clientHeight,
					outside: top < 0 || left < 0 || bottom > innerHeight || right > innerWidth
				};
			}, [ FAILURE_TEXT, native ] );
			const where = `${width}x${height}, native ${native}: ${JSON.stringify( shown )}`;
			assert.ok( shown.cutX <= ROUNDING_PX && shown.cutY <= ROUNDING_PX && !shown.outside, where );
		}
	}
} );
