/*
===========================================================================

player.mjs - play a recorded live session back through this client, no server

Usage: node tools/perf/replay/player.mjs FILE [--headed] [--base URL] [--seed N] [--tail MS] [--shot PNG]
       [--probe] [--spans] [--gpu-time] [--trace FILE] [--trace-seconds N] [--until S] [--free-camera]

FILE is a recording from record.mjs, or from the console recorders
record-wire.js / record-input.js / stop.js (.json, or .json.gz). The page is this checkout's client (--base, default the probe
endpoint: a bench bundle preview or the dev server); no Agent and no
GameWorld run. The Unreal counterpart is demo playback (UDemoNetDriver):
the recorded server stream is fed to the client through a stand-in
connection, and the viewer's recorded input drives the view.

What plays back, on one clock anchored at the hello the client sends
(the recorded stream's start):
- the server's frames, into a stand-in WebSocket in the game worker, each
  at its recorded offset; what the client sends is dropped;
- the recorded mouse, wheel and keys, as trusted input (CDP Input.*: the
  canvas captures its pointer, which a synthetic DOM event cannot), each at
  its recorded offset, so the camera, clicks and windows move as they did;
- the recorded window size and pixel ratio;
- the recorded camera (a record.mjs recording): where the replayed one
  drifts from it, a drag turns it back (camera-track.mjs), and the
  report's camera row gives the drift before correction;
- the world references and the token mints the recording answered.

What the recording cannot carry is made equal between runs instead:
Math.random is seeded (page and worker alike), so two plays of one file
draw the same workload, and the video options are fps-bench's (frame
limit uncapped, its shadow detail, Chrome's frame-rate lock off), so a
replay's numbers compare with fps-bench's.

Entry goes straight to the world, as a reload of a tab that was in it
does (#5496): the tab's character mark (platform.ts sro-tab-character)
is set before boot and the boot's session restore names the recorded
character as resumeCharacter, so the session enters from the roster
with no login and no dock. The transport mint waits until the stand-in
socket is in the worker.

Prints one JSON line: the stream and input delivery (how late the latest
event ran, over the whole stream and inside the world), how long entry
took (the hello to world entry complete), and the frames drawn inside
the world while the stream played: fps, p50, p95, p99, max, and the
frames over the 240 fps and the 8 ms budgets. The world frames are the
benchmark; entry is loading and reported apart. The world starts where
the loading screen releases it (RuntimeControl.worldEntered), not at the
session's world phase, which begins while the catalogue, the scene and
the character baselines still load: frames measured from the phase
mixed a second of loading into the fight's figures. --shot saves the last
frame as a PNG.

Captures over the world window, for tools/perf/replay/profile.mjs (one
per pass: each costs the frames it measures):
--probe     the runtime's frame probe (frame-probe.mjs) through measure()
            (frame-measure.mjs): main-thread and world ms per frame, the
            CPU budget figures, long frames and per-frame counters;
--spans     the probe's stage and detail spans as well (implies --probe);
--gpu-time  the renderer's GPU pass timestamps (gpu-timing=1, gpu-time.mjs);
--trace F   a Chrome trace of every thread with V8's sampled CPU profile,
            written to F for analyze/trace.mjs;
--trace-seconds N
            the trace covers N seconds, from TRACE_SETTLE_MS into the world
            (a whole 30 s trace outgrows what the analyzer can read);
--until S   the window ends S seconds into the stream (its frames after S
            and the input after S are not played): a shorter run;
--free-camera
            the recorded camera is measured but never corrected: the
            camera goes where the replayed input alone takes it.

Known differences from the live session: the bug-report settings the
page fetched at boot (before any recorder ran) go unanswered, so the
reporter is offered as unavailable; a v1 recording has no input, so its
camera stays where entry put it, and a console recording has no camera
samples, so its camera follows the replayed input alone.

===========================================================================
*/
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { launchProbeBrowser } from "../../../../../scripts/lib/probeBrowser.mjs";
import { CLIENT_NEXT_BASE_URL } from "../../../../../scripts/lib/probeEndpoints.mjs";
import { bindPlayableRuntime } from "../../../tests/browser/helpers/playable-session.mjs";
import { VIDEO_OPTIONS_KEY, benchVideoOptions } from "../core/client.mjs";
import { instrument } from "../core/frame-probe.mjs";
import { camerasOf, cameraTimeline, createCameraTrack } from "./camera-track.mjs";
import { measure } from "../core/frame-measure.mjs";
import { gpuTimingCursor, gpuTimingSince, summarizeGpuTiming } from "../core/gpu-time.mjs";
import {
	startChromeTraceCapture,
	DEFAULT_BROWSER_EVENT_LOOP_TRACE_CATEGORIES
} from "../../../../../scripts/lib/chromeTraceCapture.mjs";

const USAGE =
	"usage: node tools/perf/replay/player.mjs FILE [--headed] [--base URL] [--seed N] [--tail MS] [--shot PNG] " +
	"[--probe] [--spans] [--gpu-time] [--trace FILE] [--trace-seconds N] [--until S] [--free-camera]";
// The worker the game's session and socket live in (simulation/host.ts).
const SIMULATION_WORKER = "sro-simulation";
// The edge route the replayed shard advertises; nothing serves it, the
// stand-in socket answers every connection.
const REPLAY_SHARD_PATH = "/replay-shard";
const REPLAY_TOKEN = "replay-token";
const TOKEN_LIFETIME_S = 3600;
const MS_PER_SECOND = 1000;
const HTTP_OK = 200, HTTP_NOT_FOUND = 404;
// The character roster contract (decode.ts CHARACTER_ROSTER_CONTRACT_VERSION)
// and the native list answer it requires (action 2, result 1).
const ROSTER_CONTRACT_VERSION = 2, ROSTER_ACTION = 2, ROSTER_RESULT = 1;
// A roster row for the recorded character: the world stream spawns its
// real look; character select only needs a model it can load.
const ROSTER_MODEL = "CHAR_CH_MAN_ADVENTURER", ROSTER_ANIMATION_SET = "default";
const ROSTER_STATS = 100;
// The window a v1 recording (no input, no window size) plays at.
const DEFAULT_VIEW = { width: 1600, height: 900, dpr: 1 };
const DEFAULT_SEED = 42;
// The tab's own character mark (platform.ts TAB_CHARACTER_KEY): a restore
// resumes only the character this tab entered (#5496).
const TAB_CHARACTER_KEY = "sro-tab-character";
// The mint the stand-in must be in place before (the connect follows it).
const TRANSPORT_MINT = "/auth/transport-token";
// How long the page keeps drawing after the last frame, before the report.
const DEFAULT_TAIL_MS = 2000;
// How often the player looks for the stream's start and end in the worker.
const POLL_MS = 5;
// Session phases to wait for, and how long each may take.
const PHASE_TIMEOUT_MS = 60000;
// The input scheduler sleeps until this close to an event, then spins.
const SPIN_MS = 2;
// CDP's mouse buttons by DOM button index, and its modifier bits by ours
// (record-input.js: alt 1, ctrl 2, meta 4, shift 8 - CDP's own order).
const BUTTONS = [ "left", "middle", "right", "back", "forward" ];
const COMMAND_MODIFIERS = 1 | 2 | 4;
// A wheel recorded in lines (deltaMode 1) or pages (2), in CDP's pixels.
const WHEEL_PIXELS = [ 1, 40, 800 ];
// The page query that turns the renderer's GPU pass timestamps on, and how
// long completed samples take to come back after the window.
const GPU_TIMING_QUERY = "gpu-timing=1", GPU_TIMING_SETTLE_MS = 500;
// The trace categories: the event loop, V8's sampled CPU profile, and the
// GPU process's own work (captures.mjs TRACE_CATEGORIES, with the GPU).
const TRACE_CATEGORIES = [
	...DEFAULT_BROWSER_EVENT_LOOP_TRACE_CATEGORIES,
	"disabled-by-default-v8.cpu_profiler",
	"gpu"
];
// A partial trace starts this far into the world, past entry's tail.
const TRACE_SETTLE_MS = 2000;
// measure()'s window length: the stream's end closes it, not a clock.
const MEASURE_UNBOUNDED_MS = 3600000;
// The budgets the frame report counts against: 240 fps and the 8 ms cap.
const FRAME_240_MS = MS_PER_SECOND / 240, FRAME_CAP_MS = 8;
const PERCENTILES = [ 0.5, 0.95, 0.99 ];

/*
================
readRecording
================
*/
function readRecording( file ) {
	const bytes = readFileSync( file );
	const text = (file.endsWith( ".gz" ) ? gunzipSync( bytes ) : bytes).toString( "utf8" );
	const recording = JSON.parse( text );
	if ( recording.version !== 1 && recording.version !== 2 ) throw Error( `${file}: unknown recording version` );
	return recording;
}

/*
================
worldSocket

The socket that carried the world: the one with the most frames. Its
first send is the hello; every offset counts from it.
================
*/
function worldSocket( recording ) {
	const sockets = [ ...recording.sockets ].sort( ( a, b ) => b.in.length - a.in.length );
	const socket = sockets[0];
	if ( !socket || !socket.out.length ) throw Error( "the recording holds no socket with a hello" );
	const hello = socket.out[0][0];
	return { hello, frames: socket.in.filter( frame => frame[1] ).map( ( [t, data] ) => [ t - hello, data ] ) };
}

/*
================
entryOf

The character and division the recording entered with: the enter-world
mint's own request.
================
*/
function entryOf( recording ) {
	const mint = recording.http.find( entry => new URL( entry.url ).pathname.endsWith( "/auth/enterworld-token" ) );
	if ( !mint?.request ) throw Error( "the recording holds no enter-world mint" );
	const { characterName, divisionId } = JSON.parse( mint.request );
	return { character: characterName, division: divisionId };
}

/*
================
inputOf

The recorded input from the hello on, as offsets; what came before (the
roster click, the Enter) is the entry the player makes itself.
================
*/
function inputOf( recording, hello ) {
	return (recording.input ?? []).filter( event => event.t >= hello ).map( event => ({
		...event,
		at: event.t - hello
	}) );
}

/*
================
viewOf

The window size in force at the hello.
================
*/
function viewOf( recording, hello ) {
	const before = (recording.views ?? []).filter( view => view.t <= hello );
	return before.at( -1 ) ?? recording.views?.[0] ?? DEFAULT_VIEW;
}

/*
================
answers

What the replayed Agent answers, by route suffix. The references are the
recorded bodies; the rest is the recorded identity.
================
*/
function answers( recording, entry, origin ) {
	const expires = Math.floor( Date.now() / MS_PER_SECOND ) + TOKEN_LIFETIME_S;
	const token = { ok: true, token: REPLAY_TOKEN, expiresAtUnix: expires };
	const shard = origin + REPLAY_SHARD_PATH;
	const character = {
		id: 1,
		name: entry.character,
		level: 1,
		raceIndex: 0,
		gender: 0,
		figureIndex: 0,
		heightIndex: 0,
		volumeIndex: 0,
		weaponIndex: 0,
		protectorIndex: 0,
		maxHp: ROSTER_STATS,
		maxMp: ROSTER_STATS,
		armorSelected: true,
		weaponSelected: true,
		deletePending: false,
		visualLoadout: {
			modelCodename: ROSTER_MODEL,
			animationSetName: ROSTER_ANIMATION_SET,
			items: [],
			avatars: [],
			heightScale: 1,
			volumeScale: 1
		}
	};
	return {
		"/title/session": {
			ok: true,
			sessionToken: REPLAY_TOKEN,
			divisionId: entry.division,
			transportUrl: shard,
			transportRoute: true,
			nextScene: "character-select",
			resumeCharacter: entry.character
		},
		"/title/servers": [ {
			id: entry.division,
			name: "Replay",
			onlinePlayers: 1,
			capacity: 1,
			nativeServerId: 1,
			nativeFarmId: 0,
			isTest: false,
			operating: true,
			transportUrl: shard
		} ],
		"/title/login": {
			ok: true,
			sessionToken: REPLAY_TOKEN,
			divisionId: entry.division,
			transportUrl: shard,
			transportRoute: true,
			nextScene: "character-select"
		},
		"/character/list": {
			characterRosterContractVersion: ROSTER_CONTRACT_VERSION,
			action: ROSTER_ACTION,
			nativeResult: ROSTER_RESULT,
			characters: [ character ]
		},
		"/auth/transport-token": token,
		"/auth/enterworld-token": token,
		"/client/incident": { ok: true }
	};
}

/*
================
recordedBodies

Every recorded answer with a body, by the path after its last "/api" or
"/transport" root (the replay's origin and shard prefix differ from the
live ones): the world references, the guild crests.
================
*/
function recordedBodies( recording ) {
	const bodies = new Map();
	for ( const entry of recording.http ) {
		if ( entry.body && entry.status === HTTP_OK ) bodies.set( routeKey( new URL( entry.url ).pathname ), entry );
	}
	return bodies;
}

/*
================
routeKey
================
*/
function routeKey( path ) {
	const at = Math.max( path.lastIndexOf( "/api/" ), path.lastIndexOf( "/transport/" ) );
	return at < 0 ? path : path.slice( at );
}

/*
================
routeAgent

Answers the worker's Agent requests from the recording. An unanswered
route is refused and named, never passed to a live server. The transport
mint waits for standIn: the worker's socket must be the stand-in first.
================
*/
async function routeAgent( page, { recording, entry, origin, misses, standIn } ) {
	const routes = answers( recording, entry, origin ), bodies = recordedBodies( recording );
	await page.route( /\/(api|transport)\//, async route => {
		const path = new URL( route.request().url() ).pathname;
		const suffix = Object.keys( routes ).find( key => path.endsWith( key ) );
		if ( suffix === TRANSPORT_MINT ) await standIn;
		if ( suffix ) return route.fulfill( { status: HTTP_OK, json: routes[suffix] } );
		const recorded = bodies.get( routeKey( path ) );
		if ( !recorded ) {
			misses.push( path );
			return route.fulfill( { status: HTTP_NOT_FOUND, json: { ok: false } } );
		}
		return route.fulfill( {
			status: HTTP_OK,
			contentType: recorded.contentType ?? undefined,
			body: Buffer.from( recorded.body, "base64" )
		} );
	} );
}

/*
================
bootState

Runs in the page before the client: the tab's character mark and the
bench's video options, a seeded Math.random, and every drawn frame's
time on the shared epoch clock.
================
*/
function bootState( { seed, character, tabKey, videoKey, video } ) {
	sessionStorage.setItem( tabKey, character );
	localStorage.setItem( videoKey, JSON.stringify( video ) );
	let state = seed >>> 0;
	Math.random = () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = Math.imul( state ^ (state >>> 15), 1 | state );
		t ^= t + Math.imul( t ^ (t >>> 7), 61 | t );
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const frames = globalThis.__replayFrames = [];
	const tick = () => {
		frames.push( performance.timeOrigin + performance.now() );
		requestAnimationFrame( tick );
	};
	requestAnimationFrame( tick );
}

/*
================
workerStandIn

Runs in the game worker: seeds Math.random as the page does, turns
WebTransport off and puts the stand-in socket in place. The stream starts
at the client's first send (its hello) and frames are handed over when
their offset is due; the client's sends go nowhere.
================
*/
function workerStandIn( { frames, seed } ) {
	let state = seed >>> 0;
	Math.random = () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = Math.imul( state ^ (state >>> 15), 1 | state );
		t ^= t + Math.imul( t ^ (t >>> 7), 61 | t );
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const decode = text => Uint8Array.from( atob( text ), c => c.charCodeAt( 0 ) ).buffer;
	const stream = frames.map( ( [at, data] ) => [ at, decode( data ) ] );
	const replay = self.__replay = {
		t0: null,
		delivered: 0,
		total: stream.length,
		done: null,
		late: 0,
		sockets: 0,
		at: 0
	};
	// Each frame's lateness, by index: the player reads it after the world opens.
	const lateness = self.__replayLate = new Float32Array( stream.length );
	const now = () => performance.timeOrigin + performance.now();
	class ReplaySocket {
		static CONNECTING = 0;
		static OPEN = 1;
		static CLOSING = 2;
		static CLOSED = 3;
		constructor( url ) {
			this.url = String( url );
			this.readyState = 0;
			this.binaryType = "blob";
			this.bufferedAmount = 0;
			replay.sockets++;
			setTimeout( () => {
				this.readyState = 1;
				this.onopen?.( { type: "open" } );
			} );
		}
		send() {
			if ( replay.t0 !== null ) return;
			replay.t0 = now();
			this.pump();
		}
		pump() {
			if ( this.readyState !== 1 ) return;
			const elapsed = now() - replay.t0;
			while ( replay.delivered < stream.length && stream[replay.delivered][0] <= elapsed ) {
				const [at, data] = stream[replay.delivered++];
				replay.late = Math.max( replay.late, elapsed - at );
				lateness[replay.delivered - 1] = elapsed - at;
				replay.at = at;
				this.onmessage?.( { data: data.slice( 0 ) } );
			}
			if ( replay.delivered === stream.length ) return void (replay.done = now());
			setTimeout( () => this.pump(), Math.max( 0, stream[replay.delivered][0] - elapsed ) );
		}
		close() {
			this.readyState = 3;
		}
		addEventListener() {}
		removeEventListener() {}
	}
	self.WebSocket = ReplaySocket;
	self.WebTransport = undefined;
}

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
epochNow
================
*/
function epochNow() {
	return performance.timeOrigin + performance.now();
}

/*
================
waitUntil

Sleeps to SPIN_MS before at, then spins: input lands within a millisecond.
================
*/
async function waitUntil( at ) {
	const sleep = at - epochNow() - SPIN_MS;
	if ( sleep > 0 ) await new Promise( resolve => setTimeout( resolve, sleep ) );
	while ( epochNow() < at ) {}
}

/*
================
cdpInput

The CDP command and parameters that replay one recorded event.
================
*/
function cdpInput( event ) {
	const pointer = { x: event.x, y: event.y, modifiers: event.mods, buttons: event.buttons };
	if ( event.type === "mousemove" ) {
		return [ "Input.dispatchMouseEvent", { type: "mouseMoved", button: "none", ...pointer } ];
	}
	if ( event.type === "mousedown" || event.type === "mouseup" ) {
		const type = event.type === "mousedown" ? "mousePressed" : "mouseReleased";
		return [ "Input.dispatchMouseEvent", {
			type,
			button: BUTTONS[event.button] ?? "none",
			clickCount: 1,
			...pointer
		} ];
	}
	if ( event.type === "wheel" ) {
		const scale = WHEEL_PIXELS[event.deltaMode] ?? 1;
		return [ "Input.dispatchMouseEvent", {
			type: "mouseWheel",
			deltaX: event.dx * scale,
			deltaY: event.dy * scale,
			...pointer
		} ];
	}
	const printable = event.key.length === 1 && !(event.mods & COMMAND_MODIFIERS);
	const key = {
		key: event.key,
		code: event.code,
		windowsVirtualKeyCode: event.keyCode,
		nativeVirtualKeyCode: event.keyCode,
		modifiers: event.mods,
		autoRepeat: event.repeat,
		location: event.location
	};
	if ( event.type === "keyup" ) return [ "Input.dispatchKeyEvent", { type: "keyUp", ...key } ];
	return [
		"Input.dispatchKeyEvent",
		printable ?
			{ type: "keyDown", text: event.key, unmodifiedText: event.key, ...key } :
			{ type: "rawKeyDown", ...key }
	];
}

/*
================
playInput

Dispatches each recorded event at t0 plus its offset, and hands each
camera sample to track; answers how late the latest one ran.
================
*/
async function playInput( cdp, timeline, t0, track ) {
	let late = 0;
	for ( const event of timeline ) {
		await waitUntil( t0 + event.at );
		late = Math.max( late, epochNow() - t0 - event.at );
		if ( event.type === "camera" ) {
			await track.check( event );
			continue;
		}
		const [method, params] = cdpInput( event );
		await cdp.send( method, params );
	}
	return late;
}

/*
================
frameReport

The frames drawn between the stream's start and end.
================
*/
function frameReport( stamps, t0, done ) {
	const window = stamps.filter( t => t >= t0 && t <= done );
	const deltas = window.slice( 1 ).map( ( t, i ) => t - window[i] ).sort( ( a, b ) => a - b );
	if ( !deltas.length ) return { frames: 0 };
	const seconds = (window.at( -1 ) - window[0]) / MS_PER_SECOND;
	const percentile = p => +deltas[Math.min( deltas.length - 1, Math.floor( p * deltas.length ) )].toFixed( 2 );
	return {
		frames: deltas.length,
		fps: +(deltas.length / seconds).toFixed( 1 ),
		...Object.fromEntries( PERCENTILES.map( p => [ `p${Math.round( p * 100 )}Ms`, percentile( p ) ] ) ),
		maxMs: +deltas.at( -1 ).toFixed( 2 ),
		over240: deltas.filter( d => d > FRAME_240_MS ).length,
		over8Ms: deltas.filter( d => d > FRAME_CAP_MS ).length
	};
}

/*
================
pageUrl

The client's page, with the GPU timestamps on for --gpu-time.
================
*/
function pageUrl( options ) {
	if ( !options.gpuTime ) return options.base;
	const url = new URL( options.base );
	url.search = url.search ? `${url.search}&${GPU_TIMING_QUERY}` : `?${GPU_TIMING_QUERY}`;
	return url.href;
}

/*
================
windowEnd

The stream offset (ms) the window ends at: the last frame, or until
seconds in.
================
*/
function windowEnd( frames, until ) {
	const last = frames.at( -1 )?.[0] ?? 0;
	return until > 0 ? Math.min( last, until * MS_PER_SECOND ) : last;
}

/*
================
traceWindow

The Chrome trace: the whole window, or traceSeconds of it from
TRACE_SETTLE_MS into the world.
================
*/
async function traceWindow( page, options, ended ) {
	if ( !options.traceSeconds ) {
		const tracing = await startChromeTraceCapture( page, { categories: TRACE_CATEGORIES } );
		await ended;
		return tracing.stop( { rawOutputPath: options.trace } );
	}
	await new Promise( resolve => setTimeout( resolve, TRACE_SETTLE_MS ) );
	const tracing = await startChromeTraceCapture( page, { categories: TRACE_CATEGORIES } );
	await new Promise( resolve => setTimeout( resolve, options.traceSeconds * MS_PER_SECOND ) );
	return tracing.stop( { rawOutputPath: options.trace } );
}

/*
================
captureWindow

Runs the world window until ended() settles, with the captures options
asks for around it: the frame probe's window (measure), the GPU's pass
times, a Chrome trace. Answers what each captured.
================
*/
async function captureWindow( page, options, ended ) {
	const gpuCursor = options.gpuTime ? await gpuTimingCursor( page ) : null;
	const traced = options.trace ? traceWindow( page, options, ended() ) : null;
	const probe = options.probe ?
		await measure( page, "replay", MEASURE_UNBOUNDED_MS, () => ended() ) :
		(await ended(), null);
	if ( traced ) await traced;
	if ( gpuCursor === null ) return { probe };
	await new Promise( resolve => setTimeout( resolve, GPU_TIMING_SETTLE_MS ) );
	const timed = await gpuTimingSince( page, gpuCursor );
	return {
		probe,
		gpuTime: summarizeGpuTiming( timed.samples ),
		gpuTimeFailures: { failed: timed.failed, skipped: timed.skipped, omittedPasses: timed.omittedPasses }
	};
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
		base: CLIENT_NEXT_BASE_URL,
		seed: DEFAULT_SEED,
		tail: DEFAULT_TAIL_MS,
		shot: null,
		probe: false,
		spans: false,
		gpuTime: false,
		trace: null,
		traceSeconds: 0,
		until: 0,
		freeCamera: false
	};
	for ( let i = 0; i < argv.length; i++ ) {
		const arg = argv[i];
		if ( arg === "--headed" ) options.headed = true;
		else if ( arg === "--base" ) options.base = argv[++i];
		else if ( arg === "--seed" ) options.seed = Number( argv[++i] );
		else if ( arg === "--tail" ) options.tail = Number( argv[++i] );
		else if ( arg === "--shot" ) options.shot = argv[++i];
		else if ( arg === "--probe" ) options.probe = true;
		else if ( arg === "--spans" ) options.spans = options.probe = true;
		else if ( arg === "--gpu-time" ) options.gpuTime = true;
		else if ( arg === "--trace" ) options.trace = argv[++i];
		else if ( arg === "--trace-seconds" ) options.traceSeconds = Number( argv[++i] );
		else if ( arg === "--until" ) options.until = Number( argv[++i] );
		else if ( arg === "--free-camera" ) options.freeCamera = true;
		else if ( !options.file ) options.file = arg;
		else throw Error( USAGE );
	}
	if ( !options.file ) throw Error( USAGE );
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
	const { hello, frames } = worldSocket( recording ), entry = entryOf( recording );
	const input = inputOf( recording, hello ), view = viewOf( recording, hello );
	process.env.SRO_PROBE_UNLOCK_FPS = "1";
	const { browser, page } = await launchProbeBrowser( {
		headed: options.headed,
		viewport: { width: view.width, height: view.height },
		deviceScaleFactor: view.dpr
	} );
	try {
		const origin = new URL( options.base ).origin, misses = [];
		let placed;
		const standIn = new Promise( resolve => placed = resolve );
		await routeAgent( page, { recording, entry, origin, misses, standIn } );
		await page.addInitScript( bootState, {
			seed: options.seed,
			character: entry.character,
			tabKey: TAB_CHARACTER_KEY,
			videoKey: VIDEO_OPTIONS_KEY,
			video: benchVideoOptions( { frameLimit: 0, shadowDetail: 0 } )
		} );
		if ( options.probe ) await page.addInitScript( instrument, { spans: options.spans } );
		await page.goto( pageUrl( options ) );
		const worker = await simulationWorker( page );
		await worker.evaluate( workerStandIn, { frames, seed: options.seed } );
		placed();
		await bindPlayableRuntime( page );
		// The bench helpers (gpu-time.mjs, frame-measure.mjs) read the runtime here, as fps-bench sets it.
		await page.evaluate( () => globalThis.__benchRuntime = globalThis.__playableRuntime );
		const ports = { page, worker, misses };
		const t0 = await pollWorker( ports, "the client's hello", state => state.t0, PHASE_TIMEOUT_MS );
		const cdp = await page.context().newCDPSession( page );
		const lastFrame = windowEnd( frames, options.until ), played = input.filter( event => event.at <= lastFrame );
		const track = createCameraTrack( { page, cdp, view, free: options.freeCamera } );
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
		const world = epochNow();
		const captured = await captureWindow( page, options, () => Promise.all( [ inputPlayed, streamDone ] ) );
		const [inputLate, done] = await Promise.all( [ inputPlayed, streamDone ] );
		await new Promise( resolve => setTimeout( resolve, options.tail ) );
		if ( options.shot ) await page.screenshot( { path: options.shot } );
		const [stamps, stream, late, session, video] = await Promise.all( [
			page.evaluate( () => globalThis.__replayFrames ),
			worker.evaluate( () => self.__replay ),
			worker.evaluate( () => Array.from( self.__replayLate ) ),
			page.evaluate( () => __playableRuntime.sessionState()?.phase ),
			page.evaluate( key => JSON.parse( localStorage.getItem( key ) ?? "null" ), VIDEO_OPTIONS_KEY )
		] );
		const worldLate = Math.max( 0, ...late.filter( ( _, i ) => frames[i][0] >= world - t0 ) );
		return {
			file: options.file,
			base: options.base,
			seed: options.seed,
			character: entry.character,
			view,
			session,
			frameLimit: video?.frameLimit,
			unlockedFps: process.env.SRO_PROBE_UNLOCK_FPS === "1",
			stream: {
				frames: stream.total,
				delivered: stream.delivered,
				seconds: +(lastFrame / MS_PER_SECOND).toFixed( 1 ),
				lateMs: +stream.late.toFixed( 2 ),
				worldLateMs: +worldLate.toFixed( 2 ),
				sockets: stream.sockets
			},
			input: { events: played.length, lateMs: +inputLate.toFixed( 2 ) },
			camera: track.report(),
			until: options.until || null,
			entryMs: Math.round( world - t0 ),
			misses,
			frames: frameReport( stamps, world, done ),
			...captured
		};
	} finally {
		await browser.close();
	}
}

if ( import.meta.url === pathToFileURL( process.argv[1] ).href ) {
	console.log( JSON.stringify( await play( parseArgs( process.argv.slice( 2 ) ) ) ) );
}
