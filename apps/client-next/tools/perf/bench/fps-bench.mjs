/*
===========================================================================

fps-bench.mjs - frame rate of the real client in the scenarios that matter

Usage:
  node tools/perf/bench/fps-bench.mjs [--seconds N] [--at a,b] [--only a,b]
       [--counts] [--spans] [--cpu] [--heap] [--out DIR] [--trace] [--gpu-process] [--json FILE]
       [--screenshot] [--clear] [--frames N] [--frame-ms MS] [--memory] [--gpu-time]
       [--hide ground,sky,objects,characters] [--render-scale 100|75|50]
       [--paced] [--cpu-rate N] [--frame-limit 0|60|120|240] [--shadow-detail 0|1|2]
       [--expect-commit SHA] [--v1696ui] [--cpu-budget MEAN,P95,P99] [--missed-budget SHARE]

For each location (--at) resets the scratch character there, boots the dev
client uncapped at 1600x900 (core/client.mjs) and runs the location's
scenarios (scenarios.mjs):

  still   - nothing moves but the world itself;
  drag    - a right-button camera drag;
  move    - walking back and forth;
  skill   - skills and attacks on a live monster;
  cross   - walking across a region boundary until arrival.

The crowd location (--at crowd, run only when named) stands --crowd N real
peers in a grid in front of the character (core/crowd.mjs crowdLayout):
authenticated characters on real GameWorld sockets, admitted through the
local provisioning endpoint (--provisioning, --token; at most 32), or
attached from a crowd-host.mjs that holds a matching crowd (any size its
accounts file holds; docs/guides/PROFILING.md). --crowd-fixture FILE.json
stands the character and the crowd at that fixture instead of the Europe
field; a held crowd matches only at its own fixture, and --crowd-host URL
names the host to ask (default core/crowd.mjs CROWD_HOST_URL). It measures what
every drawn character costs (#3563); its rows record the crowd's size,
where it came from and its activity.
--act walk=0.5,chat=0.2 [--seed N] sets the crowd's life (core/crowd-activity.mjs):
shares of it walk, chat, roam or stay busy (roam while changing clothes
and recasting an imbue, the default busy=1; --act still stands it), each
peer wielding the Seal of Sun sword (crowd-activity.mjs CROWD_LOADOUT).

Each row reports frames per second, frame-interval percentiles, and the
main thread's frame and world-preparation time per frame. Options add:

  --counts  WebGPU commands per frame (draws, bundles, writes, submits);
            counting slows the frame, so timings are not comparable;
  --spans   the runtime's stage marks ("@stage" ms per frame) and detail
            spans ("stage" ms and "stage n" per frame, such as ui-assembly:
            how often the HUD rebuilds and what a rebuild costs);
  --cpu     a CPU profile per scenario, OUT/<location>-<scenario>.cpuprofile
            (V8 detailed line info on, so profile.mjs --lines can name lines;
            line attribution also needs an unminified build);
  --heap    a sampled allocation profile per scenario (.heapprofile) and
            the allocation rate in the row;
  --trace   a Chrome trace per location, OUT/<location>.json.
  --screenshot  the page as each timed window ends, OUT/<location>-<scenario>.png
            (taken after the window, so it never touches the timed numbers):
            the before/after picture a performance PR carries.
  every run holds the client's weather at full snow (owner, 2026-12-05;
            core/scene-evidence.mjs holdSnow; the observer must be a GM,
            SRO_GM_CHARACTERS on the scratch stack); --clear keeps the
            server's weather, --rain holds full rain (weather mode 2).
  --frames N  after each timed window, a verify window of N frames (one
            every --frame-ms, default 500) with the scenario's input still
            running: OUT/<location>-<scenario>-NN.png beside a record of
            what the client held (camera, each peer's position, chest
            garment and imbue, weather, heap), and a verdict in the row
            that fails the run when the scene was not what it claims
            (the camera turned in a drag, the actors moved, dressed and
            imbued in a busy crowd, it snowed unless --clear or --rain).
  --memory  the JS heap's start, peak and end MB per timed window, and the
            MB collections freed in it (sampled every 250 ms); with --heap
            the sampled allocation profile names who allocated.
  --gpu-process  CPU time in Chrome's GPU process per frame: after each
            timed window, a second, traced window of the same scenario
            (reduced as it arrives; no trace file); the row gains the
            GPU main thread's CPU and wall ms per frame, every GPU-process
            thread above 2% busy and the frames they divide by, and the
            CPU ms per frame of every page thread above 2% busy: its main
            thread, the simulation, asset and particle workers and the
            compositor, so no thread's cost goes unread. Tracing
            slows frames, so this never touches the timed numbers. The
            cross and combat scenarios run once and get no traced window.
  --hide    switch native graphic options off (ground, sky, objects,
            characters) before measuring: with --gpu-time, what each costs.
  --v1696ui  the Experimental v1.696 interface option on (port-only, #5118):
            the later client's HUD and windows instead of v1.150's.
  --render-scale  the Experimental render scale (port-only): the scene at
            75% or 50% resolution; with --gpu-time, whether the pass is fill-bound.
  --cpu-budget MEAN,P95,P99  fail the run unless every row's main-thread
            CPU ms per frame meets these (core/frame-budget.mjs); the
            240 Hz definition of done is 3,3.5,4 on the bench bundle.
  --frame-p99 MS  fail the run unless every row's frame-interval p99 is at
            most MS.
  --certify  the 500 FPS drag milestone's gate (core/certify.mjs).
  --missed-budget SHARE  fail the run unless every row misses a
            presentation opportunity (an interval past 1.5 display
            periods) in at most this share of frames, such as 0.01;
            meaningful with --paced or --frame-limit.
  --gpu-time  the GPU's own time per frame: the page opens with the
            renderer's pass timestamps on (gpu-timing=1) and each row gains
            the frames' GPU ms (mean, p50, p99) and the costliest passes
            (core/gpu-time.mjs). The timestamps ride the measured frames, so
            compare a --gpu-time run only with another.
  --paced   retain display pacing; the default remains uncapped throughput.
  --cpu-rate N  apply Chrome CPU throttling after warm-up (for example 4).
  --frame-limit N  use the player's presentation limit; default 0 preserves
                  the uncapped throughput benchmark.
  --expect-commit SHA  fail the run unless the served bundle's stamped
            revision is this commit (core/build-identity.mjs): an A/B side
            served by a stale preview is refused, not measured.
  --expect-assets HASH  fail the run unless the served /assets/manifest.json
            manifestHash starts with HASH: one machine's stale generated
            tree is refused, not measured.
A busy crowd (--act busy=...) is a combat window: the run fails unless at
least COMBAT_FRAME_SHARE of its frames drew effect actors and particles
(core/frame-measure.mjs verifyCombatWorkload). Every row records the per-second
workload timeline (workload in --json).

Read the captures with tools/perf/analyze (profile.mjs, trace.mjs).

This file owns the options, the run over the selected locations and the
verdict. The locations are fps-locations.mjs's, one location's session
fps-session.mjs's, one scenario window fps-window.mjs's; the combat scene,
the verify windows and the traced GPU-process window have their own
owners (fps-combat.mjs, fps-verify.mjs, fps-gpu-process.mjs).

The goal these measure: 500 frames a second in every scenario, on the
built bundle. The dev server serves unbundled modules and is slower to
start, so its numbers are development readings. A release bundle cannot be
measured (it keeps neither the runtime export nor the frame probe); the
bench bundle is the release build with exactly those two kept:

  pnpm --filter @sro/client-next build:bench
  pnpm --filter @sro/client-next preview:bench
  SRO_PROBE_CLIENT_NEXT_BASE_URL=http://127.0.0.1:4181 node tools/perf/bench/fps-bench.mjs

Every row records what it ran against (identity: dev server or bundle,
origin, served entry URL, separate harness revision, replay capture state).
Both boundaries are recorded; changed or unknown state invalidates the row.
It also records the machine, browser, display (resolution, measured idle
refresh rate) and WebGPU adapter it ran on (core/bench-environment.mjs).

===========================================================================
*/
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFile, writeFile } from "node:fs/promises";
import { parseOptions } from "../core/report.mjs";
import { frameLimits } from "../../../src/engine/foundation/rendering/video-options.ts";
import { applyCertification, CERTIFY_FPS } from "../core/certify.mjs";
import { CROWD_HOST_URL, DEFAULT_ACTIVITY_SEED } from "../core/crowd.mjs";
import { parseActivity } from "../core/crowd-activity.mjs";
import { budgetFailures, parseBudget } from "../core/frame-budget.mjs";
import { DEFAULT_LOCATIONS, HIDE_MODES, SCENARIOS, selectLocations } from "./fps-locations.mjs";
import { session } from "./fps-session.mjs";

const REPO_ROOT = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "../../../../.." );
const GOAL_FPS = 500;
// The render scales and shadow details a run may ask for.
const RENDER_SCALES = [ 100, 75, 50 ];
const SHADOW_DETAILS = [ 0, 1, 2 ];
// The local Agent's account provisioning endpoint (crowd admission).
const PROVISIONING_URL = "http://127.0.0.1:8789";
// The JSON artifacts' indentation.
const JSON_INDENT = 2;
const USAGE =
	"fps-bench.mjs [--certify] [--frame-p99 MS] [--seconds N] [--at a,b] [--only a,b] [--counts] [--spans] [--cpu] [--heap] [--out DIR] " +
	"[--trace] [--screenshot] [--gpu-process] [--json FILE] [--paced] [--cpu-rate N] [--frame-limit 0|60|120|240] [--shadow-detail 0|1|2] " +
	"[--combat codename:count:CHAMP|GIANT|NORMAL] [--vulnerable] [--combat-camera] [--crowd N] [--crowd-fixture FILE.json] " +
	"[--crowd-host URL] [--act walk=SHARE,chat=SHARE,roam=SHARE,busy=SHARE] [--seed N] [--provisioning URL] " +
	"[--token FILE] [--clear] [--rain] [--frames N] [--frame-ms MS] [--memory] [--gpu-time] [--expect-commit SHA] [--expect-assets HASH] [--v1696ui]";
// Every option and its default.
const DEFAULTS = {
	seconds: 3,
	at: DEFAULT_LOCATIONS,
	only: SCENARIOS,
	counts: false,
	paced: false,
	cpuRate: 1,
	frameLimit: 0,
	shadowDetail: 0,
	spans: false,
	cpu: false,
	heap: false,
	trace: false,
	screenshot: false,
	// Snow is held unless --clear or --rain (owner, 2026-12-05).
	snow: false,
	clear: false,
	rain: false,
	frames: 0,
	frameMs: 500,
	memory: false,
	gpuProcess: false,
	gpuTime: false,
	v1696ui: false,
	hide: [],
	renderScale: 100,
	combat: "MOB_CH_TIGER:10:GIANT",
	vulnerable: false,
	// --combat-camera: a right-button camera drag runs through the fight.
	combatCamera: false,
	crowd: 32,
	crowdFixture: "",
	crowdHost: CROWD_HOST_URL,
	act: "busy=1",
	seed: DEFAULT_ACTIVITY_SEED,
	provisioning: PROVISIONING_URL,
	token: path.join( REPO_ROOT, "apps/server/.state/cluster/agent-provisioning-token" ),
	out: "temp/artifacts/fps-bench",
	// The CPU frame budget every row must meet: mean,p95,p99 ms of the
	// main thread (frame-budget.mjs); empty for none.
	cpuBudget: [],
	// The largest share of frames that may miss a presentation opportunity
	// (0 for no limit).
	missedBudget: 0,
	// The frame-interval p99 (ms) every row must meet (0 for no limit).
	frameP99: 0,
	// The drag milestone's certification (CERTIFY_*).
	certify: false,
	// The commit the served bundle must name (build-identity.mjs verifyServedCommit).
	expectCommit: "",
	// The asset manifest hash the page must serve (verifyServedAssets).
	expectAssets: "",
	json: ""
};

/*
================
checkOptions

Refuses options no run can honour, and settles the held weather: snow
unless --clear or --rain.
================
*/
function checkOptions( options ) {
	if ( !frameLimits().includes( options.frameLimit ) ) throw Error( `unsupported frame limit ${options.frameLimit}` );
	const unknownScenario = options.only.find( name => !SCENARIOS.includes( name ) );
	if ( unknownScenario ) throw Error( `unknown scenario ${unknownScenario}` );
	if ( !RENDER_SCALES.includes( options.renderScale ) ) throw Error( "--render-scale must be 100, 75 or 50" );
	const unknownHide = options.hide.find( name => !(name in HIDE_MODES) );
	if ( unknownHide ) throw Error( `unknown --hide ${unknownHide}` );
	// Chrome runs one trace at a time.
	if ( options.trace && options.gpuProcess ) {
		throw Error( "choose --trace or --gpu-process per run; each records a trace" );
	}
	if ( !SHADOW_DETAILS.includes( options.shadowDetail ) ) {
		throw Error( `unsupported shadow detail ${options.shadowDetail}` );
	}
	if ( !Number.isInteger( options.seed ) || options.seed < 0 ) throw Error( `--seed must be a whole number` );
	parseActivity( options.act );
	if ( !Number.isInteger( options.frames ) || options.frames < 0 ) throw Error( "--frames must be a whole number" );
	options.snow = !options.clear && !options.rain;
}

/*
================
writeResults
================
*/
async function writeResults( options, results ) {
	if ( options.json ) await writeFile( options.json, JSON.stringify( results, null, JSON_INDENT ) );
}

/*
================
printVerdict

The slowest row against GOAL_FPS on the builds the rows measured, without
assuming player defaults; a paced run points at its interval percentiles.
================
*/
function printVerdict( options, results ) {
	const worst = Math.min( ...results.map( result => result.fps ) );
	if ( options.paced || options.frameLimit ) {
		console.log( `slowest paced scenario ${worst.toFixed( 0 )} fps; see frame-interval percentiles` );
		return;
	}
	const builds = new Set( results.map( result => `${result.identity.build}, replay ${result.identity.replay}` ) );
	const verdict = worst >= GOAL_FPS ? "MET" : "not met";
	const dev = results.some( result => result.identity.build === "dev-server" );
	console.log(
		`slowest scenario ${worst.toFixed( 0 )} fps; goal ${GOAL_FPS} ${verdict} on ${[ ...builds ].join( " / " )}` +
			(dev ? " (dev server: not a release verdict)" : "")
	);
}

/*
================
checkBudget

Every row against the CPU frame budget, the frame-interval p99 and, with
--certify, the milestone's frame rate.
================
*/
function checkBudget( options, results ) {
	const limits = { frameP99: options.frameP99, minFps: options.certify ? CERTIFY_FPS : 0 };
	const budget = parseBudget( options.cpuBudget, options.missedBudget, limits );
	if ( !budget ) return;
	const failures = budgetFailures( results, budget );
	if ( failures.length ) throw Error( `CPU frame budget not met:\n  ${failures.join( "\n  " )}` );
	console.log( `CPU frame budget met by every row (${results.length})` );
}

/*
================
run
================
*/
async function run( options ) {
	const crowdFixture = options.crowdFixture ? JSON.parse( await readFile( options.crowdFixture, "utf8" ) ) : null;
	const selected = selectLocations( options.at, options.only, crowdFixture );
	const results = [];
	for ( const location of selected ) await session( options, location, results );
	await writeResults( options, results );
	if ( !results.length || results.some( result => !Number.isFinite( result.fps ) || result.fps <= 0 ) ) {
		throw Error( "no valid frame-rate verdict: missing or invalid measurements" );
	}
	printVerdict( options, results );
	checkBudget( options, results );
}

const options = parseOptions( process.argv.slice( 2 ), DEFAULTS, USAGE );
if ( options.certify ) applyCertification( options, SCENARIOS );
checkOptions( options );
await run( options );
