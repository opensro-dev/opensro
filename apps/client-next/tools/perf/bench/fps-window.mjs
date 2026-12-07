/*
===========================================================================

fps-window.mjs - one measured scenario window of fps-bench

measureScenario revives the character where the scene expects it, drives
the scenario's input through a timed window (core/frame-measure.mjs) with
the run's captures around it, and builds the row: what it ran against
(served bundle, commit and assets, refused when stale), the machine it ran
on, the GPU's own time with --gpu-time, the crowd's and the combat scene's
evidence, and its allocation rate. Then the optional verify and traced
windows run, the row is printed and kept, and a busy crowd is held to its
combat workload.

===========================================================================
*/
import { mkdir, writeFile } from "node:fs/promises";
import { measure, verifyCombatWorkload } from "../core/frame-measure.mjs";
import { revive } from "../core/revive.mjs";
import {
	buildIdentity,
	verifyMeasuredIdentity,
	verifyServedAssets,
	verifyServedCommit
} from "../core/build-identity.mjs";
import { parseActivity } from "../core/crowd-activity.mjs";
import { gpuTimingCursor, gpuTimingSince, summarizeGpuTiming } from "../core/gpu-time.mjs";
import { benchEnvironment } from "../core/bench-environment.mjs";
import { fpsRow } from "./fps-rows.mjs";
import { drive } from "./fps-drive.mjs";
import { recordScene } from "./fps-combat.mjs";
import { gpuProcessPass } from "./fps-gpu-process.mjs";
import { reportScene, verifyWindow } from "./fps-verify.mjs";

const MS_PER_SECOND = 1000;
const BYTES_PER_MB = 1048576;
// Units the character may stand from where a sample expects it (the boot
// fixture start, or its place before a revive) before the sample is rejected.
export const REVIVE_TOLERANCE = 50;
// --gpu-time: how long after a window its last timestamp queries resolve.
const GPU_TIMING_SETTLE_MS = 500;
// A window needs at least this many frame samples.
const MIN_FRAMES = 2;
// The manifest hash's printed prefix.
const ASSET_HASH_DIGITS = 12;
// The JSON artifacts' indentation.
const JSON_INDENT = 2;

/*
================
localPose

The local character's region and position, or null before it is placed.
================
*/
export function localPose( page ) {
	return page.evaluate( () => {
		const pose = globalThis.__benchRuntime.gameplay().pose;
		return pose ? { regionId: pose.regionId, x: pose.x, z: pose.z } : null;
	} );
}

/*
================
samePlace

Whether two poses stand in one region within REVIVE_TOLERANCE.
================
*/
export function samePlace( a, b ) {
	if ( !a || !b || a.regionId !== b.regionId ) return false;
	return Math.hypot( a.x - b.x, a.z - b.z ) <= REVIVE_TOLERANCE;
}

/*
================
reviveInPlace

A revive at the resurrection point (choice 2) can move the character out
of the scene; such a sample measures elsewhere, so it is refused.
================
*/
async function reviveInPlace( bench, name ) {
	const before = await localPose( bench.page );
	await revive( bench.page );
	const after = await localPose( bench.page );
	if ( samePlace( before, after ) ) return;
	throw Error( `${bench.location.name}/${name}: the character is not where the scene expects after revive` );
}

/*
================
servedIdentity

What the window runs against, printed, and refused when the served bundle
or assets are not the ones the run expects.
================
*/
async function servedIdentity( bench ) {
	const identity = await buildIdentity( bench.page ), assets = identity.servedAssets;
	console.log(
		`  measuring ${identity.build} ${identity.entry ?? identity.origin}, replay ${identity.replay}; ` +
			`harness ${identity.harnessCommit}, served commit ${identity.servedCommit}, ` +
			`assets ${assets?.manifestHash.slice( 0, ASSET_HASH_DIGITS ) ?? "none"} ` +
			`(${assets?.generatedAt ?? "unknown"})`
	);
	verifyServedCommit( identity, bench.options.expectCommit );
	verifyServedAssets( identity, bench.options.expectAssets );
	return identity;
}

/*
================
addGpuTime

The frames' GPU time since cursor. Late samples resolve a few frames
after the window: they are waited for.
================
*/
async function addGpuTime( page, cursor, result ) {
	await page.waitForTimeout( GPU_TIMING_SETTLE_MS );
	const timed = await gpuTimingSince( page, cursor );
	result.gpuTime = summarizeGpuTiming( timed.samples );
	result.gpuTimeFailures = { failed: timed.failed, skipped: timed.skipped, omittedPasses: timed.omittedPasses };
}

/*
================
screenshot

The page as the window ended (after it, so it never touches the timed
numbers).
================
*/
async function screenshot( bench, name ) {
	await mkdir( bench.options.out, { recursive: true } );
	await bench.page.screenshot( { path: `${bench.options.out}/${bench.location.name}-${name}.png` } );
}

/*
================
poseEligibility

Which poses ran on the CPU as the window ended, and why: the skeleton
work the GPU path did not take (characters.ts stats).
================
*/
function poseEligibility( page ) {
	return page.evaluate( () => globalThis.__benchRuntime.characterStats().poseEligibility ?? null );
}

/*
================
crowdEvidence

The activity's evidence as the window ended: what ran, its seed and what
the server answered, so a standing row never reads as a living one.
================
*/
function crowdEvidence( crowd ) {
	return {
		peers: crowd.peers.length,
		held: !!crowd.held,
		source: crowd.source ?? { kind: "fresh", accounts: crowd.peers.length },
		activity: { ...crowd.activity }
	};
}

/*
================
describeRow

The run's settings and evidence on the row.
================
*/
async function describeRow( bench, result, identity ) {
	const options = bench.options;
	result.frameLimit = options.frameLimit;
	result.cpuRate = options.cpuRate;
	result.shadowDetail = options.shadowDetail;
	result.identity = identity;
	result.v1696ui = options.v1696ui;
	if ( bench.crowd ) result.crowd = crowdEvidence( bench.crowd );
	if ( bench.scene ) await recordScene( result, bench.scene );
}

/*
================
verifyIdentity

The served build must not have changed during the window; refused
evidence is kept apart from valid FPS rows.
================
*/
async function verifyIdentity( bench, name, before, after ) {
	try {
		verifyMeasuredIdentity( before, after );
	} catch ( error ) {
		const evidence = { valid: false, error: String( error ), before, after };
		console.error( "Rejected measurement identity:", JSON.stringify( evidence ) );
		await mkdir( bench.options.out, { recursive: true } );
		const file = `${bench.options.out}/${bench.location.name}-${name}-identity-rejected.json`;
		await writeFile( file, JSON.stringify( evidence, null, JSON_INDENT ) );
		throw error;
	}
}

/*
================
timedWindow

The scenario's timed window of ms driven by input, with the run's
captures around it; returns the row and when the window started.
================
*/
async function timedWindow( bench, name, [ms, input] ) {
	const { page, options, location } = bench;
	// P0.4: the machine, browser, display and GPU, read idle before the window.
	const environment = await benchEnvironment( page );
	const gpuCursor = options.gpuTime ? await gpuTimingCursor( page ) : null;
	await bench.captures.start();
	bench.capturing = true;
	const started = Date.now();
	const result = await measure( page, `${location.name}/${name}`, ms, input, options.frameLimit );
	result.environment = environment;
	if ( gpuCursor !== null ) await addGpuTime( page, gpuCursor, result );
	return { result, started };
}

/*
================
requireFrames

The page's frame probe fills the intervals; none means the client never
called it, as in a release bundle, which compiles it away.
================
*/
function requireFrames( bench, name, result ) {
	if ( result.frames >= MIN_FRAMES ) return;
	throw Error(
		`${bench.location.name}/${name}: no frame samples; benchmark the dev server or a bench bundle (pnpm build:bench)`
	);
}

/*
================
closeWindow

Stops the window's captures, checks the served build held, and adds the
allocation rate and heap span.
================
*/
async function closeWindow( bench, name, result, started ) {
	const allocated = await bench.captures.stop( `${bench.location.name}-${name}` );
	bench.capturing = false;
	result.identityAfter = await buildIdentity( bench.page, result.identity.harnessCommit );
	await verifyIdentity( bench, name, result.identity, result.identityAfter );
	const seconds = (Date.now() - started) / MS_PER_SECOND;
	result.allocatedMBs = allocated === null ? null : allocated / BYTES_PER_MB / seconds;
	result.memory = bench.captures.memorySpan();
}

/*
================
extraWindows

The verify window (--frames) and the traced window (--gpu-process).
================
*/
async function extraWindows( bench, name, result ) {
	if ( bench.options.frames > 0 ) {
		result.verify = await verifyWindow( bench, name );
		if ( !result.verify.pass ) process.exitCode = 1;
	}
	if ( bench.options.gpuProcess ) result.gpuProcess = await gpuProcessPass( bench, name );
}

/*
================
keepRow

The row kept, written with --json and printed. A busy crowd is a combat
window: it fails unless its frames drew the effects (the row and JSON
keep the evidence).
================
*/
async function keepRow( bench, name, result, results ) {
	const options = bench.options;
	results.push( result );
	if ( options.json ) await writeFile( options.json, JSON.stringify( results, null, JSON_INDENT ) );
	console.log( fpsRow( result ) );
	if ( !bench.crowd || parseActivity( options.act ).busy <= 0 ) return;
	verifyCombatWorkload( result.workload, `${bench.location.name}/${name}` );
}

/*
================
measureScenario

One scenario of the session: revive in place, the timed window and its
row, the optional extra windows, and the scene's evidence after it.
================
*/
export async function measureScenario( bench, name, results ) {
	await reviveInPlace( bench, name );
	const scenario = await drive( bench, name, bench.options.seconds * MS_PER_SECOND );
	const identity = await servedIdentity( bench );
	const { result, started } = await timedWindow( bench, name, scenario );
	if ( bench.options.screenshot ) await screenshot( bench, name );
	requireFrames( bench, name, result );
	if ( bench.options.counts ) result.poseEligibility = await poseEligibility( bench.page );
	await describeRow( bench, result, identity );
	await closeWindow( bench, name, result, started );
	await extraWindows( bench, name, result );
	await keepRow( bench, name, result, results );
	await reportScene( bench, name );
}
