/*
===========================================================================

text-audit.mjs - opens every gallery entry and lists its misplaced text

  node tools/ui-gallery/text-audit.mjs [filter] [picture folder]

Needs the gallery's server (README.md). filter is a regular expression over
entry ids. Every entry opens in one small headless browser; text-faults.ts
decides what is misplaced. A picture folder also keeps one picture an entry.

===========================================================================
*/
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { launchProbeBrowser } from "../../../../scripts/lib/probeBrowser.mjs";
import { UI_GALLERY_PORT } from "./settings.mjs";

const PORT = Number( process.env.UI_GALLERY_PORT ?? UI_GALLERY_PORT );
const GALLERY = `http://127.0.0.1:${PORT}/tools/ui-gallery/frame.html`;
const VIEWPORT = { width: 1280, height: 800 };
const OPEN_TIMEOUT_MS = 90000;
// Draws after an entry opened before its scene is read: late art has loaded.
const SETTLED_FRAMES = 12;
const HUD_ENTRY = "hud-tools";

/*
================
openEntry

Opens one entry and waits until its window has settled, or says why not.
================
*/
async function openEntry( page, id ) {
	await page.goto( GALLERY + "?levelCap=110&scenario=" + encodeURIComponent( id ) );
	await page.waitForFunction(
		frames => {
			const state = window.__uiGallery?.snapshot();
			if ( !state?.ready ) return false;
			return !!state.error ||
				(state.stats.pending === 0 && (!state.entry || (!state.entry.busy && state.entry.frames > frames)));
		},
		SETTLED_FRAMES,
		{ timeout: OPEN_TIMEOUT_MS }
	);
}

/*
================
auditEntry
================
*/
async function auditEntry( page, id, folder ) {
	let faults;
	try {
		await openEntry( page, id );
		if ( folder ) await page.screenshot( { path: path.join( folder, id.replace( /[^\w-]+/g, "_" ) + ".png" ) } );
		faults = await page.evaluate( () => window.__uiGallery.textReport() );
	} catch ( error ) {
		console.log( `${id}\tnot opened\t${String( error.message ).split( "\n" )[0]}` );
		return;
	}
	for ( const fault of faults ) {
		const at = fault.rect.map( Math.round ).join( "," ), place = fault.otherRect.map( Math.round ).join( "," );
		console.log( [ id, fault.kind, fault.text, at, fault.other, place ].join( "\t" ) );
	}
}

const [filter = "", folder] = process.argv.slice( 2 );
if ( folder ) await mkdir( folder, { recursive: true } );
const { browser, page } = await launchProbeBrowser( { viewport: VIEWPORT } );
try {
	await openEntry( page, HUD_ENTRY );
	const ids = await page.evaluate( () => window.__uiGallery.ids );
	for ( const id of ids.filter( name => new RegExp( filter ).test( name ) ) ) await auditEntry( page, id, folder );
} finally {
	await browser.close();
}
