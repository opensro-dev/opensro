/*
===========================================================================

observe_served_transfer.mjs - what a browser really downloads before login

check_served_size.mjs counts what is published. This opens a running client
with an empty cache, skips the intro, waits until the login window is up and
downloads have been quiet for a while, and prints the bytes the browser
received, by pack group (#6782). It signs in nowhere and changes nothing on
the host. What a player downloads after the login is not measured.

The kind of device decides the texture format. The client asks the graphics
adapter what it samples, so hiding a feature from that answer makes this
browser download as such a device does.

	node scripts/checks/observe_served_transfer.mjs --url=http://127.0.0.1:5180 --device=astc

===========================================================================
*/
import { parseArgs } from "node:util";

import { observedTransfer } from "../build/shared/observedTransfer.mjs";
import { downloadsQuiet, pendingPaths, watchDownloads } from "../lib/downloadWatch.mjs";
import { launchProbeBrowser } from "../lib/probeBrowser.mjs";
import { CLIENT_NEXT_BASE_URL } from "../lib/probeEndpoints.mjs";

// What each device's adapter says it samples; every other compressed texture
// feature is hidden.
const DEVICES = {
	bc: "texture-compression-bc",
	astc: "texture-compression-astc",
	none: ""
};
// The software adapter samples every format, so one machine measures them all.
const SOFTWARE_WEBGPU = [ "--enable-unsafe-webgpu", "--use-webgpu-adapter=swiftshader" ];
const ASSET_PREFIX = "/assets/";
const MANIFEST_PATH = "/assets/packs/manifest.json";
// The intro's skip area, and the window it leads to (data-ui-id).
const INTRO = '[data-ui-id="frontend:reveal"]';
const LOGIN = '[data-ui-id="login"]';
// The login page is done when no download was under way for this long.
const QUIET_MS = 8000;
const LIMIT_MS = 180000;
const POLL_MS = 500;

const { values: options } = parseArgs( {
	options: {
		url: { type: "string", default: CLIENT_NEXT_BASE_URL },
		device: { type: "string", default: "bc" }
	}
} );
if ( !Object.hasOwn( DEVICES, options.device ) ) {
	throw Error( `--device is one of ${Object.keys( DEVICES ).join( ", " )}` );
}
await observe( new URL( options.url ), DEVICES[options.device] );

/*
================
observe
================
*/
async function observe( url, sampled ) {
	const { browser, page } = await launchProbeBrowser( { extraBrowserArgs: SOFTWARE_WEBGPU } );
	try {
		print( await measure( page, url, sampled ) );
	} finally {
		await browser.close();
	}
}

/*
================
measure

The downloads from an empty cache to a quiet login window, by pack group.
================
*/
async function measure( page, url, sampled ) {
	await page.addInitScript( hideTextureFeatures, sampled );
	const downloads = watchDownloads( page.context(), ASSET_PREFIX );
	await page.goto( url.href );
	await page.locator( INTRO ).click( { timeout: LIMIT_MS } );
	await page.locator( LOGIN ).waitFor( { timeout: LIMIT_MS } );
	await untilQuiet( page, downloads );
	const manifest = await (await fetch( new URL( MANIFEST_PATH, url ) )).json();
	return { ...observedTransfer( manifest, downloads.finished ), failed: downloads.failed };
}

/*
================
untilQuiet
================
*/
async function untilQuiet( page, downloads ) {
	const deadline = Date.now() + LIMIT_MS;
	while ( !downloadsQuiet( downloads, QUIET_MS ) ) {
		if ( Date.now() > deadline ) {
			throw Error( `Still downloading after ${LIMIT_MS / 1000} s: ${pendingPaths( downloads ).join( ", " )}` );
		}
		await page.waitForTimeout( POLL_MS );
	}
}

/*
================
hideTextureFeatures

Runs in the page before the client: the adapter names no compressed texture
feature but the sampled one.
================
*/
function hideTextureFeatures( sampled ) {
	const own = Object.getOwnPropertyDescriptor( GPUAdapter.prototype, "features" );
	Object.defineProperty( GPUAdapter.prototype, "features", {
		get() {
			return new Set(
				[ ...own.get.call( this ) ].filter( name =>
					!name.startsWith( "texture-compression-" ) || name === sampled
				)
			);
		}
	} );
}

/*
================
print

A download that failed is named: its bytes are missing from the total.
================
*/
function print( seen ) {
	console.log( `Downloaded before login: ${formatBytes( seen.total )} in ${seen.requests} requests` );
	for ( const group of seen.groups ) {
		console.log( `  ${group.name.padEnd( 22 )} ${formatBytes( group.bytes ).padStart( 10 )}` );
	}
	if ( seen.failed.length ) console.log( `Not counted, ${seen.failed.length} failed:` );
	for ( const { pathname, reason } of seen.failed ) console.log( `  ${pathname}: ${reason}` );
}

/*
================
formatBytes
================
*/
function formatBytes( bytes ) {
	return (bytes / 1024 / 1024).toFixed( 1 ) + " MiB";
}
