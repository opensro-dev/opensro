/*
===========================================================================

fps-session.mjs - one fps-bench location: open the client and run its scenarios

A session opens the client at the location's fixture, refuses a boot
outside the scene, sets the scene up (the combat monsters, the crowd, the
held weather, the --hide ablations), checks the page draws, then measures
each selected scenario (fps-window.mjs). Its end always runs: captures
finalized, the combat scene cleaned up and its residue recorded, the
client closed and the crowd let go.

The session's state rides one bench object: the page, the run's options,
the location, the combat scene, the crowd, the captures and whether a
capture span is open.

===========================================================================
*/
import { mkdir } from "node:fs/promises";
import { openClient, closeClient } from "../core/client.mjs";
import { createCaptures } from "../core/captures.mjs";
import { obtainCrowd } from "../core/crowd.mjs";
import { assertDrawn, holdSnow, RAIN_MODE, SNOW_MODE } from "../core/scene-evidence.mjs";
import { finishScene, loadScene } from "./fps-combat.mjs";
import { HIDE_MODES } from "./fps-locations.mjs";
import { localPose, measureScenario, samePlace } from "./fps-window.mjs";

// How long the client may take to publish every admitted peer.
const CROWD_PUBLISH_MS = 30000;
// The render scale the page keeps when no other is asked for.
const FULL_RENDER_SCALE = 100;

/*
================
experimentalRecord

The Experimental options the page boots with, or undefined for the saved
defaults: the render scale when it is not full, and the port-only v1.696
interface (#5118) with --v1696ui.
================
*/
function experimentalRecord( options ) {
	const record = {};
	if ( options.renderScale !== FULL_RENDER_SCALE ) record.renderScale = options.renderScale;
	if ( options.v1696ui ) record.v1696Interface = true;
	return Object.keys( record ).length ? record : undefined;
}

/*
================
open

The client booted at location's fixture.
================
*/
function open( options, location ) {
	return openClient( location.fixture, {
		counts: options.counts,
		spans: options.spans,
		uncapped: !options.paced,
		cpuRate: options.cpuRate,
		frameLimit: options.frameLimit,
		shadowDetail: options.shadowDetail,
		// A profile is attribution: line positions matter, its timing is
		// perturbed anyway.
		lineInfo: options.cpu,
		gpuTiming: options.gpuTime,
		experimental: experimentalRecord( options )
	} );
}

/*
================
checkBoot

A stale or replaced session can boot outside the scene; every scenario of
this location would then measure the wrong place.
================
*/
async function checkBoot( bench ) {
	const booted = await localPose( bench.page );
	if ( samePlace( booted, bench.location.fixture.start ) ) return;
	throw Error( `${bench.location.name}: the character booted outside the scene (${JSON.stringify( booted )})` );
}

/*
================
crowdInView

Waits until the client publishes every peer of the crowd.
================
*/
async function crowdInView( page, peers ) {
	await page.waitForFunction(
		names => {
			const entities = globalThis.__benchRuntime.entities();
			return names.every( name => entities.some( entity => entity.name === name ) );
		},
		peers.map( peer => peer.character ),
		{ timeout: CROWD_PUBLISH_MS }
	);
}

/*
================
standCrowd

The location's crowd, admitted or attached, in view. The crowd journals
its accounts in the output directory before the first admission.
================
*/
async function standCrowd( bench ) {
	const { options, location } = bench;
	await mkdir( options.out, { recursive: true } );
	bench.crowd = await obtainCrowd( {
		count: options.crowd,
		fixture: location.fixture,
		act: options.act,
		seed: options.seed,
		hostUrl: options.crowdHost,
		provisioningUrl: options.provisioning,
		tokenPath: options.token,
		journalPath: `${options.out}/crowd-cleanup.json`
	} );
	await crowdInView( bench.page, bench.crowd.peers );
}

/*
================
hideModes

An ablation: the native graphic options' switches turned off
(GRAPHIC_OPTION_*), so --gpu-time weighs what they draw.
================
*/
function hideModes( page, names ) {
	return page.evaluate( modes => {
		for ( const mode of modes ) globalThis.__benchRuntime.setRenderMode( mode, false );
	}, names.map( name => HIDE_MODES[name] ) );
}

/*
================
openCaptures
================
*/
async function openCaptures( bench ) {
	const { options, location } = bench;
	bench.captures = await createCaptures( bench.page, {
		dir: options.out,
		cpu: options.cpu,
		heap: options.heap,
		memory: options.memory,
		trace: options.trace ? `${options.out}/${location.name}.json` : null
	} );
}

/*
================
prepareScene

The scene the location's windows measure, and its captures. Before any
window: a page that presents nothing measures nothing.
================
*/
async function prepareScene( bench ) {
	const { page, options, location } = bench;
	await checkBoot( bench );
	if ( location.name === "combat" ) await loadScene( bench );
	if ( location.crowd ) await standCrowd( bench );
	if ( options.snow || options.rain ) await holdSnow( page, options.rain ? RAIN_MODE : SNOW_MODE );
	if ( options.hide.length ) await hideModes( page, options.hide );
	await assertDrawn( page, location.name );
	await openCaptures( bench );
}

/*
================
finishCaptures

Rejected windows keep their profiles too: an open span is stopped, then
the run's trace finished.
================
*/
async function finishCaptures( bench ) {
	try {
		if ( bench.capturing ) await bench.captures.stop( `${bench.location.name}-rejected` );
		await bench.captures?.finish();
	} catch ( error ) {
		process.exitCode = 1;
		console.log( `  capture finalization failed: ${error?.message ?? error}` );
	}
}

/*
================
closeSession

The session's end, outside every measured window and trace. A crowd this
session admitted is closed (its accounts disabled); a held one is only
detached (its poll stops, or the bench never exits) and stays with its
host.
================
*/
async function closeSession( bench, client, results ) {
	await finishCaptures( bench );
	if ( bench.scene ) await finishScene( bench, results );
	await closeClient( client );
	await bench.crowd?.close();
}

/*
================
session

One location: open the client there and run its selected scenarios.
================
*/
export async function session( options, location, results ) {
	console.log( `Opening ${location.name}: frame limit ${options.frameLimit || "uncapped"}, CPU ${options.cpuRate}x` );
	const client = await open( options, location );
	const bench = { page: client.page, options, location, scene: null, crowd: null, captures: null, capturing: false };
	try {
		await prepareScene( bench );
		for ( const name of location.scenarios.filter( name => options.only.includes( name ) ) ) {
			await measureScenario( bench, name, results );
		}
	} finally {
		await closeSession( bench, client, results );
	}
}
