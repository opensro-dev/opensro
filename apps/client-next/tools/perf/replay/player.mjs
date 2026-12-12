/*
===========================================================================

player.mjs - play a recorded live session back through this client, no server

Usage: node tools/perf/replay/player.mjs FILE [--headed] [--base URL] [--seed N] [--tail MS] [--shot PNG]
       [--probe] [--spans] [--gpu-time] [--trace FILE] [--trace-seconds N] [--until S]
       [--free-camera] [--crowd-refresh] [--presentation [--gc]] [--unlocked] [--frame-limit N]

FILE is a recording (.json or .json.gz): version 3 from the client's own
Replay recorder (Experimental, #6049; recording.mjs), or an older one from
the retired console recorders (versions 1 and 2). The page is this
checkout's client (--base, default the probe endpoint: a bench bundle
preview or the dev server); no Agent and no GameWorld run. The Unreal counterpart is demo playback (UDemoNetDriver):
the recorded server stream is fed to the client through a stand-in
connection, and the viewer's recorded input drives the view.

What plays back, on one clock anchored at the recorded stream's start (the
client's hello for versions 1 and 2; for version 3, whose entry is the
server's replay snapshot, handed over in its two halves when the client
asks to enter and says it is ready, the moment the world opens, as the
recorded world was open at the press):
- the server's frames, into a stand-in WebSocket in the game worker, each
  at its recorded offset; what the client sends is dropped;
- the recorded mouse, wheel and keys, as trusted input (CDP Input.*: the
  canvas captures its pointer, which a synthetic DOM event cannot), each at
  its recorded offset, so the camera, clicks and windows move as they did;
- the recorded camera (version 3): at each sample the camera is put back
  where the recording had it (camera-track.mjs, through the runtime's
  placeCamera), so a replayed ground click lands where the recorded one
  did; the report's camera row gives the drift seen before each hold;
- the recorded window size and pixel ratio;
- the world references and the token mints the recording answered.

What the recording cannot carry is made equal between runs instead:
Math.random is seeded (page and worker alike), so two plays of one file
draw the same workload, and the video options are fps-bench's (frame
limit zero, its shadow detail). Headed playback follows the display.
Headless throughput runs and --unlocked disable Chrome's frame limit.

Entry goes straight to the world, as a reload of a tab that was in it
does (#5496): the tab's character mark (platform.ts sro-tab-character)
is set before boot and the boot's session restore names the recorded
character as resumeCharacter, so the session enters from the roster
with no login and no dock. The transport mint waits until the stand-in
socket is in the worker.

Prints one JSON line: the stream and input delivery (how late the latest
event ran, over the whole stream and inside the world), how long entry
took (the hello to world entry complete), and the intervals between
visible game frame completions. Callbacks count RAF opportunities.
--presentation reports full Chrome presentations. pressStampsUs retains
their timestamps in microseconds from the start of the hold. With
--spans it also matches game callbacks to Chrome main-frame intervals.
Run tools/perf/analyze/replay-frames.mjs FILE --press for drag costs.
The world starts where
the loading screen releases it (RuntimeControl.worldEntered), not at the
session's world phase, which begins while the catalogue, the scene and
the character baselines still load: frames measured from the phase
mixed a second of loading into the fight's figures. --shot saves the last
frame as a PNG. A version 3 run of the whole clip adds the census: the
shown world at its end against the one recorded at Stop (census.mjs).

Captures over the world window, for tools/perf/replay/profile.mjs (one
per pass: each costs the frames it measures):
--probe     the runtime's frame probe (frame-probe.mjs) through measure()
            (frame-measure.mjs): main-thread and world ms per frame, the
            CPU budget figures, long frames and per-frame counters;
--deep      time individual draw batches and HUD sections (implies --spans)
--spans     the probe's stage and detail spans with per-frame stageRows
            for analyze/replay-frames.mjs (implies --probe);
--counts    count GPU commands with the probe; pair with --spans for grouping;
--gpu-time  the renderer's GPU pass timestamps (gpu-timing=1, gpu-time.mjs);
--crowd-refresh  enable Experimental > Graphics > High FPS in crowds;
--presentation  measure Chrome compositor presentations in a headed window;
--unlocked  allow throughput testing above the display rate;
--frame-limit N  set the game's own limit (0, 60, 120 or 240);
--trace F   a Chrome trace of every thread with V8's sampled CPU profile,
            written to F for analyze/trace.mjs;
--cpu DIR   sample main-thread stacks into DIR/replay.cpuprofile
--gc        join renderer main-thread GC pauses and gaps over 10ms with
            --presentation. Add --spans for the interrupted callback ID.
--survivors exclude samples collected by minor GC from --allocations.
            Includes unswept young objects and samples freed by major GC.
--allocations DIR
            sample allocated bytes including garbage into DIR/replay.heapprofile
            with a heap timeline summary. Run separately from presentation.
--trace-seconds N
            the trace covers N seconds, from TRACE_SETTLE_MS into the world
            (a whole 30 s trace outgrows what the analyzer can read);
--until S   the window ends S seconds into the stream (its frames after S
            and the input after S are not played): a shorter run, with
            no census;
--free-camera
            the recorded camera is measured but never held: the
            camera goes where the replayed input alone takes it.

The parts: recording.mjs reads the file, stand-in-agent.mjs answers the
page's Agent, in-page.mjs is the code that runs in the page and the worker,
input-replay.mjs replays the input, camera-track.mjs holds the camera,
census.mjs compares the world and window-capture.mjs measures.

Known differences from the live session: the bug-report settings the
page fetched at boot are answered with the reporter off; a version 1
recording has no input, so its camera stays where entry put it, and
versions 1 and 2 carry no camera samples, so theirs follows the
replayed input alone.

===========================================================================
*/
import { pathToFileURL } from "node:url";
import { launchProbeBrowser } from "../../../../../scripts/lib/probeBrowser.mjs";
import { CLIENT_NEXT_BASE_URL } from "../../../../../scripts/lib/probeEndpoints.mjs";
import { bindPlayableRuntime } from "../../../tests/browser/helpers/playable-session.mjs";
import { buildIdentity, verifyMeasuredIdentity } from "../core/build-identity.mjs";
import { EXPERIMENTAL_KEY, VIDEO_OPTIONS_KEY, benchVideoOptions, storeAtBoot } from "../core/client.mjs";
import { instrument } from "../core/frame-probe.mjs";
import { countGpuCommands } from "../core/gpu-counters.mjs";
import { entryOf, inputOf, readRecording, viewOf, worldSocket } from "./recording.mjs";
import { routeAgent } from "./stand-in-agent.mjs";
import { bootState, workerStandIn } from "./in-page.mjs";
import { camerasOf, cameraTimeline, createCameraTrack } from "./camera-track.mjs";
import { censusDiff, readCensus } from "./census.mjs";
import { epochNow, playInput } from "./input-replay.mjs";
import { captureWindow, frameReport, pageUrl, windowEnd } from "./window-capture.mjs";

const USAGE =
	"usage: node tools/perf/replay/player.mjs FILE [--headed] [--base URL] [--seed N] [--tail MS] [--shot PNG] " +
	"[--probe] [--spans] [--deep] [--counts] [--gpu-time] [--trace FILE] [--trace-seconds N] [--until S] [--free-camera] [--crowd-refresh] " +
	"[--presentation [--gc]] [--allocations DIR [--survivors] | --cpu DIR] [--unlocked] [--frame-limit N]";
// The worker the game's session and socket live in (simulation/host.ts).
const SIMULATION_WORKER = "sro-simulation";
const MS_PER_SECOND = 1000;
const DEFAULT_SEED = 42;
// The tab's own character mark (platform.ts TAB_CHARACTER_KEY): a restore
// resumes only the character this tab entered (#5496).
const TAB_CHARACTER_KEY = "sro-tab-character";
// How long the page keeps drawing after the last frame, before the report.
const DEFAULT_TAIL_MS = 2000;
// How often the player looks for the stream's start and end in the worker.
const POLL_MS = 5;
// Session phases to wait for, and how long each may take.
const PHASE_TIMEOUT_MS = 60000;

/*
================
simulationWorker

The game's worker, as soon as it runs.
================
*/
async function simulationWorker( page ) {
	const deadline = Date.now() + PHASE_TIMEOUT_MS;
	while ( Date.now() < deadline ) {
		const named = await Promise.all(
			page.workers().map( worker => worker.evaluate( () => self.name ).catch( () => "" ) )
		);
		const index = named.indexOf( SIMULATION_WORKER );
		if ( index >= 0 ) return page.workers()[index];
		await new Promise( resolve => setTimeout( resolve, POLL_MS ) );
	}
	throw Error( `no ${SIMULATION_WORKER} worker started in ${PHASE_TIMEOUT_MS} ms` );
}

/*
================
waitPhase
================
*/
function waitPhase( page, phase ) {
	return page.waitForFunction(
		phase => {
			const state = __playableRuntime.sessionState();
			if ( state?.phase === "failed" ) throw Error( state.error ?? "session failed" );
			return state?.phase === phase;
		},
		phase,
		{ timeout: PHASE_TIMEOUT_MS, polling: POLL_MS }
	);
}

/*
================
waitEntered

Resolves when world entry is complete (worldEntered): the loading
screen's own test, so the window holds no loading.
================
*/
function waitEntered( page ) {
	return page.waitForFunction( () => __playableRuntime.worldEntered(), null, {
		timeout: PHASE_TIMEOUT_MS,
		polling: POLL_MS
	} );
}

/*
================
openThenStart

Version 3: the stream and the input start when the interface shows the
world (worldShown), never inside the loading screen: it holds the whole
screen until a moment after entry completes (worldEntered), and a press
there never reaches the world.
================
*/
async function openThenStart( page, worker ) {
	await waitPhase( page, "world" );
	await page.waitForFunction( () => __playableRuntime.worldShown(), null, {
		timeout: PHASE_TIMEOUT_MS,
		polling: POLL_MS
	} );
	await worker.evaluate( () => self.__replayStart() );
}

/*
================
pollWorker

Polls the stand-in's state until pick(state) answers. A stall names the
mark it waited for and everything that says why: the session's phase,
error and entry failure, the stand-in's counters and every route the
recording could not answer.
================
*/
async function pollWorker( { page, worker, misses }, mark, pick, timeout ) {
	const deadline = Date.now() + timeout;
	while ( Date.now() < deadline ) {
		const value = pick( await worker.evaluate( () => self.__replay ) );
		if ( value !== null && value !== undefined ) return value;
		await new Promise( resolve => setTimeout( resolve, POLL_MS ) );
	}
	const [session, stream] = await Promise.all( [
		page.evaluate( () => __playableRuntime.sessionState() ),
		worker.evaluate( () => self.__replay )
	] );
	const facts = {
		session: { phase: session?.phase, error: session?.error, entryFailure: session?.entryFailure },
		stream,
		misses
	};
	throw Error( `the replay never reached ${mark} in ${timeout} ms: ${JSON.stringify( facts )}` );
}

/*
================
parseArgs
================
*/
export function parseArgs( argv ) {
	const options = {
		file: null,
		headed: false,
		unlocked: false,
		frameLimit: 0,
		presentation: false,
		gc: false,
		survivors: false,
		allocations: null,
		cpu: null,
		crowdRefresh: false,
		base: CLIENT_NEXT_BASE_URL,
		seed: DEFAULT_SEED,
		tail: DEFAULT_TAIL_MS,
		shot: null,
		probe: false,
		spans: false,
		deep: false,
		counts: false,
		gpuTime: false,
		trace: null,
		traceSeconds: 0,
		until: 0,
		freeCamera: false
	};
	for ( let i = 0; i < argv.length; i++ ) {
		const arg = argv[i];
		if ( arg === "--headed" ) options.headed = true;
		else if ( arg === "--unlocked" ) options.unlocked = true;
		else if ( arg === "--presentation" ) options.presentation = true;
		else if ( arg === "--gc" ) options.gc = true;
		else if ( arg === "--survivors" ) options.survivors = true;
		else if ( arg === "--cpu" ) {
			options.cpu = argv[++i];
			if ( !options.cpu || options.cpu.startsWith( "--" ) ) throw Error( USAGE );
		} else if ( arg === "--allocations" ) {
			options.allocations = argv[++i];
			if ( !options.allocations || options.allocations.startsWith( "--" ) ) throw Error( USAGE );
		} else if ( arg === "--frame-limit" ) options.frameLimit = Number( argv[++i] );
		else if ( arg === "--crowd-refresh" ) options.crowdRefresh = true;
		else if ( arg === "--base" ) options.base = argv[++i];
		else if ( arg === "--seed" ) options.seed = Number( argv[++i] );
		else if ( arg === "--tail" ) options.tail = Number( argv[++i] );
		else if ( arg === "--shot" ) options.shot = argv[++i];
		else if ( arg === "--probe" ) options.probe = true;
		else if ( arg === "--counts" ) options.counts = options.probe = true;
		else if ( arg === "--deep" ) options.deep = options.spans = options.probe = true;
		else if ( arg === "--spans" ) options.spans = options.probe = true;
		else if ( arg === "--gpu-time" ) options.gpuTime = true;
		else if ( arg === "--trace" ) options.trace = argv[++i];
		else if ( arg === "--trace-seconds" ) options.traceSeconds = Number( argv[++i] );
		else if ( arg === "--until" ) options.until = Number( argv[++i] );
		else if ( arg === "--free-camera" ) options.freeCamera = true;
		else if ( !options.file ) options.file = arg;
		else throw Error( USAGE );
	}
	if ( !options.file || ![ 0, 60, 120, 240 ].includes( options.frameLimit ) ) throw Error( USAGE );
	if ( options.gc && !options.presentation ) throw Error( "--gc requires --presentation" );
	if ( options.survivors && !options.allocations ) throw Error( "--survivors requires --allocations" );
	if ( options.cpu && (options.allocations || options.trace || options.presentation) ) {
		throw Error( "--cpu requires a separate pass from --trace, --presentation and --allocations" );
	}
	if ( options.presentation && (!options.headed || options.trace || options.allocations) ) {
		throw Error( "--presentation requires --headed and a separate pass from --trace and --allocations" );
	}
	return options;
}

/*
================
play

Boots the client against the recording, enters the world, plays the
stream and the input on one clock, and reports.
================
*/
export async function play( options ) {
	const recording = readRecording( options.file );
	const { hello, frames, opening } = worldSocket( recording ), entry = entryOf( recording );
	const input = inputOf( recording, hello ), view = viewOf( recording, hello );
	process.env.SRO_PROBE_UNLOCK_FPS = !options.headed || options.unlocked ? "1" : "0";
	const { browser, page } = await launchProbeBrowser( {
		headed: options.headed,
		viewport: { width: view.width, height: view.height },
		deviceScaleFactor: view.dpr
	} );
	try {
		const origin = new URL( options.base ).origin, misses = [], errors = [];
		// Every console error and uncaught throw, the page's and its workers'
		// (Chromium forwards a dedicated worker's console to the page).
		page.on( "console", message => message.type() === "error" && errors.push( message.text() ) );
		page.on( "pageerror", error => errors.push( `uncaught: ${error.message}` ) );
		let placed;
		const standIn = new Promise( resolve => placed = resolve );
		await routeAgent( page, { recording, entry, origin, misses, standIn } );
		if ( options.crowdRefresh ) await storeAtBoot( page, EXPERIMENTAL_KEY, { crowdRefresh: true } );
		await page.addInitScript( bootState, {
			seed: options.seed,
			character: entry.character,
			tabKey: TAB_CHARACTER_KEY,
			videoKey: VIDEO_OPTIONS_KEY,
			video: benchVideoOptions( { frameLimit: options.frameLimit ?? 0, shadowDetail: 0 } )
		} );
		if ( options.probe ) await page.addInitScript( instrument, { spans: options.spans, deep: options.deep } );
		if ( options.counts ) await page.addInitScript( countGpuCommands );
		await page.goto( pageUrl( options ) );
		const worker = await simulationWorker( page );
		await worker.evaluate( workerStandIn, { frames, opening, seed: options.seed } );
		await bindPlayableRuntime( page );
		// Read the manifest outside the stream so measuring the build cannot
		// delay input playback, world entry or the final census.
		const identity = await buildIdentity( page );
		placed();
		// The bench helpers (gpu-time.mjs, frame-measure.mjs) read the runtime here, as fps-bench sets it.
		await page.evaluate( () => globalThis.__benchRuntime = globalThis.__playableRuntime );
		const ports = { page, worker, misses };
		if ( opening ) await openThenStart( page, worker );
		const t0 = await pollWorker( ports, "the stream's start", state => state.t0, PHASE_TIMEOUT_MS );
		const cdp = await page.context().newCDPSession( page );
		const lastFrame = windowEnd( frames, options.until ), played = input.filter( event => event.at <= lastFrame );
		const track = createCameraTrack( { page, free: options.freeCamera } );
		const cameras = camerasOf( recording, hello ).filter( sample => sample.at <= lastFrame );
		const inputPlayed = playInput( cdp, cameraTimeline( played, cameras ), t0, track );
		const ended = state => state.done ?? (state.at >= lastFrame ? epochNow() : null);
		const streamDone = pollWorker( ports, "the window's last frame", ended, lastFrame + PHASE_TIMEOUT_MS );
		// A step below that fails closes the browser under these two; their
		// own rejection must not replace that step's error as the one reported.
		inputPlayed.catch( () => {} );
		streamDone.catch( () => {} );
		await waitPhase( page, "world" );
		await waitEntered( page );
		if ( options.headed ) {
			await page.bringToFront();
			await page.evaluate( () => document.querySelector( '#fps-toggle[aria-expanded="false"]' )?.click() );
		}
		const world = epochNow();
		const captured = await captureWindow( page, options, () => Promise.all( [ inputPlayed, streamDone ] ) );
		const [inputLate, done] = await Promise.all( [ inputPlayed, streamDone ] );
		await new Promise( resolve => setTimeout( resolve, options.tail ) );
		if ( options.shot ) await page.screenshot( { path: options.shot } );
		const whole = recording.census && lastFrame >= (frames.at( -1 )?.[0] ?? 0);
		const census = whole ? censusDiff( recording.census, await readCensus( page ) ) : null;
		const identityAfter = await buildIdentity( page, identity.harnessCommit );
		verifyMeasuredIdentity( identity, identityAfter );
		const [stamps, stream, late, session, video] = await Promise.all( [
			page.evaluate( () => ({
				callbacks: globalThis.__replayFrames,
				rendered: globalThis.__replayRendered,
				press: globalThis.__replayPress
			}) ),
			worker.evaluate( () => self.__replay ),
			worker.evaluate( () => Array.from( self.__replayLate ) ),
			page.evaluate( () => __playableRuntime.sessionState()?.phase ),
			page.evaluate( key => JSON.parse( localStorage.getItem( key ) ?? "null" ), VIDEO_OPTIONS_KEY )
		] );
		if ( !stamps.rendered.length ) {
			throw Error( "No game frame completions recorded. Rebuild the bench bundle with the matching player." );
		}
		const worldLate = Math.max( 0, ...late.filter( ( _, i ) => frames[i][0] >= world - t0 ) );
		return {
			file: options.file,
			identity,
			identityAfter,
			base: options.base,
			seed: options.seed,
			character: entry.character,
			view,
			session,
			frameLimit: video?.frameLimit,
			unlockedFps: process.env.SRO_PROBE_UNLOCK_FPS === "1",
			crowdRefresh: options.crowdRefresh === true,
			hidden: await page.evaluate( () => globalThis.__replayHidden ),
			stream: {
				frames: stream.total,
				delivered: stream.delivered,
				seconds: +(lastFrame / MS_PER_SECOND).toFixed( 1 ),
				lateMs: +stream.late.toFixed( 2 ),
				worldLateMs: +worldLate.toFixed( 2 ),
				sockets: stream.sockets,
				// Predicted-move answers the replayed input never asked for (in-page.mjs).
				droppedAnswers: stream.dropped
			},
			input: { events: played.length, lateMs: +inputLate.toFixed( 2 ) },
			press: stamps.press && {
				button: stamps.press.button,
				shown: stamps.press.shown,
				startAtMs: stamps.press.start,
				endAtMs: stamps.press.end,
				startMs: Math.round( stamps.press.start - t0 ),
				endMs: Math.round( stamps.press.end - t0 ),
				frames: frameReport(
					stamps.rendered,
					Math.max( stamps.press.start, world ),
					Math.min( stamps.press.end, done )
				)
			},
			camera: track.report(),
			// The shown world at the clip's end against the recording's at Stop (census.mjs).
			census,
			until: options.until || null,
			entryMs: Math.round( world - stream.hello ),
			misses,
			errors,
			callbacks: frameReport( stamps.callbacks, world, done ),
			postReplay: frameReport( stamps.rendered, done, Infinity ),
			frames: frameReport( stamps.rendered, world, done ),
			...captured
		};
	} finally {
		await browser.close();
	}
}

if ( import.meta.url === pathToFileURL( process.argv[1] ).href ) {
	console.log( JSON.stringify( await play( parseArgs( process.argv.slice( 2 ) ) ) ) );
}
