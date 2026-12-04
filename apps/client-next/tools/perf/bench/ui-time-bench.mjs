/*
===========================================================================

ui-time-bench.mjs - the UI's CPU time per frame, by phase, in a real browser

Usage (with the UI gallery running, tools/ui-gallery/README.md):
  node tools/perf/bench/ui-time-bench.mjs [--base URL] [--seconds N] [scenario ...]

Opens each UI gallery scenario (production UI owners and renderer over fake
data, no game server) in the probe browser with the frame rate unlocked,
lets it settle, then CPU-profiles it and divides each phase's inclusive
time by the frames drawn in the window:

  ui step      runtime/ui ui.ts step: semantics, layout, retained caches
  ui geometry  runtime/ui/frame frame.ts draw: draw commands and controls
  ui finish    runtime/ui/frame frame.ts finish: the frame's buffers
  renderer     runtime/renderer renderer.ts frame: every pass, UI included

fullplan2 P1.2 asks for the UI's render-critical cost by phase (target
0.25 ms). The Node fixture (ui-allocation-gauge.mjs) has no device and no
text rasterizer, so this reads the browser. A world with live actors,
nameplates and chat needs the game stack (fps-bench.mjs).

===========================================================================
*/
import { pathToFileURL } from "node:url";
import { launchProbeBrowser } from "../../../../../scripts/lib/probeBrowser.mjs";
import { UI_GALLERY_PORT } from "../../ui-gallery/settings.mjs";

const DEFAULT_SCENARIOS = [ "hud-tools", "inventory-gold", "guild-roster" ];
const DEFAULT_SECONDS = 6;
// An entry reads about 400 assets as it opens (frame.ts schedule).
const SETTLE_MS = 25000;
// Profiler sampling interval, microseconds.
const SAMPLE_US = 200;
const MS_PER_SECOND = 1000;
const US_PER_MS = 1000;
// Each phase: its label and the profile frame that owns it, as
// "function file" (the last two path parts of the source URL).
const PHASES = [
	[ "ui step", "step ui/ui.ts" ],
	[ "ui geometry", "draw frame/frame.ts" ],
	[ "ui finish", "finish frame/frame.ts" ],
	[ "renderer", "frame renderer/renderer.ts" ]
];

/*
================
parseArgs
================
*/
function parseArgs( argv ) {
	const options = { base: `http://127.0.0.1:${UI_GALLERY_PORT}`, seconds: DEFAULT_SECONDS, scenarios: [] };
	for ( let i = 0; i < argv.length; i++ ) {
		if ( argv[i] === "--base" ) options.base = argv[++i];
		else if ( argv[i] === "--seconds" ) options.seconds = Number( argv[++i] );
		else options.scenarios.push( argv[i] );
	}
	if ( !options.scenarios.length ) options.scenarios = DEFAULT_SCENARIOS;
	return options;
}

/*
================
frameKey

A profile node's "function file" key, without the dev server's query.
================
*/
function frameKey( node ) {
	const { functionName, url } = node.callFrame;
	return `${functionName || "(anon)"} ${url.split( "?" )[0].split( "/" ).slice( -2 ).join( "/" )}`;
}

/*
================
phaseTimes

Inclusive milliseconds of each phase key over the profile: a sample counts
once for every distinct key on its stack.
================
*/
export function phaseTimes( profile, keys ) {
	const nodes = new Map( profile.nodes.map( node => [ node.id, node ] ) ), parent = new Map();
	for ( const node of profile.nodes ) {
		for ( const child of node.children ?? [] ) parent.set( child, node.id );
	}
	const totals = Object.fromEntries( keys.map( key => [ key, 0 ] ) );
	for ( let i = 0; i < profile.samples.length; i++ ) {
		const seen = new Set();
		for ( let id = profile.samples[i]; id !== undefined; id = parent.get( id ) ) {
			seen.add( frameKey( nodes.get( id ) ) );
		}
		for ( const key of keys ) totals[key] += seen.has( key ) ? profile.timeDeltas[i] / US_PER_MS : 0;
	}
	return totals;
}

/*
================
measureScenario

Opens one scenario, lets it settle, and profiles options.seconds of frames.
Returns the frame count and each phase's milliseconds per frame.
================
*/
async function measureScenario( page, scenario, options ) {
	await page.goto( `${options.base}/tools/ui-gallery/frame.html?scenario=${encodeURIComponent( scenario )}` );
	await page.waitForTimeout( SETTLE_MS );
	const cdp = await page.context().newCDPSession( page );
	await cdp.send( "Profiler.enable" );
	await cdp.send( "Profiler.setSamplingInterval", { interval: SAMPLE_US } );
	await page.evaluate( () => {
		globalThis.__uiTimeFrames = 0;
		const count = () => {
			globalThis.__uiTimeFrames++;
			requestAnimationFrame( count );
		};
		requestAnimationFrame( count );
	} );
	await cdp.send( "Profiler.start" );
	await page.waitForTimeout( options.seconds * MS_PER_SECOND );
	const { profile } = await cdp.send( "Profiler.stop" );
	const frames = await page.evaluate( () => globalThis.__uiTimeFrames );
	await cdp.detach();
	const totals = phaseTimes( profile, PHASES.map( ( [, key] ) => key ) );
	const perFrame = Object.fromEntries(
		PHASES.map( ( [label, key] ) => [ label, totals[key] / Math.max( 1, frames ) ] )
	);
	return { scenario, frames, perFrame };
}

/*
================
main
================
*/
async function main( argv ) {
	process.env.SRO_PROBE_UNLOCK_FPS = "1";
	const options = parseArgs( argv );
	const { browser, page } = await launchProbeBrowser( {} );
	try {
		for ( const scenario of options.scenarios ) {
			const row = await measureScenario( page, scenario, options );
			const phases = Object.entries( row.perFrame ).map( ( [label, ms] ) => `${label} ${ms.toFixed( 3 )}` );
			console.log( `${scenario.padEnd( 16 )} ${row.frames} frames  ms/frame: ${phases.join( ", " )}` );
		}
	} finally {
		await browser.close();
	}
}

if ( import.meta.url === pathToFileURL( process.argv[1] ).href ) {
	main( process.argv.slice( 2 ) ).catch( error => {
		console.error( error );
		process.exitCode = 1;
	} );
}
