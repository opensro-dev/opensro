/*
===========================================================================

record.mjs - record a live session for player.mjs in one command

Usage: node tools/perf/replay/record.mjs [--base URL] [--out FILE] [--seconds N]

Opens Chrome on the client (--base, default the probe endpoint; the local
stack's own client is http://127.0.0.1:<LOCAL_CLIENT_PORT>). Log in and
play as usual. Nothing is pasted: the wire recorder (record-wire.js)
goes into the game's worker as soon as it starts, the input and camera
recorder (record-input.js) into the page before its scripts run, so the
session is recorded from the login on, the camera included (the page's
runtime is bound for it, as the player binds it). A reload starts both
again and the file keeps what came before.

Every DRAIN_MS the tool takes what the recorders hold, so a window that
closes loses at most that much. End with Ctrl+C here, close the
window, or let --seconds N run out: the file is written, gzipped, to
--out (default temp/replays/<time>-<character>.sroreplay.json.gz in
this checkout), and the command that plays it is printed.

What came before the world's first socket opened (the login typed, the
character select) is not kept: the player starts at that socket's hello,
and the login's keys are a password. The file still holds the session's
tokens (log out afterwards) and everything the server sent (other
players' names and chat): it is for your own benchmarks, never a player
upload.

===========================================================================
*/
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { launchProbeBrowser } from "../../../../../scripts/lib/probeBrowser.mjs";
import { CLIENT_NEXT_BASE_URL } from "../../../../../scripts/lib/probeEndpoints.mjs";
import { bindPlayableRuntime } from "../../../tests/browser/helpers/playable-session.mjs";

const USAGE = "usage: node tools/perf/replay/record.mjs [--base URL] [--out FILE] [--seconds N]";
const MS_PER_SECOND = 1000;
const HERE = path.dirname( fileURLToPath( import.meta.url ) );
const REPO_ROOT = path.resolve( HERE, "../../../../.." );
const WIRE_RECORDER = path.join( HERE, "record-wire.js" );
const INPUT_RECORDER = path.join( HERE, "record-input.js" );
// The worker the game's session and socket live in (simulation/host.ts).
const SIMULATION_WORKER = "sro-simulation";
// How often the recorders are emptied into this process.
const DRAIN_MS = 1000;
// An HTTP answer whose body has not come back this long after the
// request is taken without it (record-wire.js reads bodies late).
const HTTP_SETTLE_MS = 10000;
// The recording format player.mjs reads (record-wire.js version).
const RECORDING_VERSION = 2;
// The mint whose request names the entered character (player.mjs entryOf).
const ENTER_WORLD_MINT = "/auth/enterworld-token";
const FILE_SUFFIX = ".sroreplay.json.gz";

/*
================
parseArgs
================
*/
export function parseArgs( argv ) {
	// headless is for tests only: a recording is someone playing.
	const options = { base: CLIENT_NEXT_BASE_URL, out: null, seconds: 0, headless: false };
	for ( let i = 0; i < argv.length; i++ ) {
		const arg = argv[i];
		if ( arg === "--base" ) options.base = argv[++i];
		else if ( arg === "--out" ) options.out = argv[++i];
		else if ( arg === "--seconds" ) options.seconds = Number( argv[++i] );
		else throw Error( USAGE );
	}
	return options;
}

/*
================
drainRecorder

Runs in the game's worker: hands over and forgets what the wire recorder
holds. An HTTP answer stays until its body is read or HTTP_SETTLE_MS
passes; each socket comes with its index and only its new frames.
================
*/
export function drainRecorder( settleMs ) {
	const recorder = self.__sroRec;
	if ( !recorder ) return null;
	const rec = recorder.rec, now = performance.timeOrigin + performance.now();
	const http = rec.http.filter( entry => entry.body !== null || now - entry.t > settleMs );
	rec.http = rec.http.filter( entry => !http.includes( entry ) );
	return {
		origin: rec.origin,
		startedAt: rec.startedAt,
		userAgent: rec.userAgent,
		http,
		sockets: rec.sockets.map( ( socket, index ) => ({
			index,
			url: socket.url,
			opened: socket.opened,
			closed: socket.closed,
			in: socket.in.splice( 0 ),
			out: socket.out.splice( 0 )
		}) ),
		input: rec.input.splice( 0 ),
		views: rec.views.splice( 0 ),
		cameras: rec.cameras.splice( 0 )
	};
}

/*
================
appendAll

Pushes items onto target one by one: a drained second of frames can be
longer than a spread's argument limit.
================
*/
function appendAll( target, items ) {
	for ( const item of items ) target.push( item );
}

/*
================
createSession

The recording being assembled: drains from every worker the page starts
(a reload starts another) merged into one file, each worker's sockets
kept apart.
================
*/
export function createSession() {
	const recording = {
		version: RECORDING_VERSION,
		origin: null,
		startedAt: new Date().toISOString(),
		userAgent: null,
		http: [],
		sockets: [],
		input: [],
		views: [],
		cameras: []
	};
	const sockets = new Map();

	/*
	================
	socketOf

	The file's socket for a worker's socket index, made on first sight.
	================
	*/
	function socketOf( workerId, part ) {
		const key = `${workerId}:${part.index}`;
		let socket = sockets.get( key );
		if ( socket ) return socket;
		socket = { url: part.url, opened: part.opened, in: [], out: [], closed: null };
		sockets.set( key, socket );
		recording.sockets.push( socket );
		return socket;
	}

	return {
		recording,
		merge( workerId, drained ) {
			recording.origin ??= drained.origin;
			recording.userAgent ??= drained.userAgent;
			appendAll( recording.http, drained.http );
			appendAll( recording.input, drained.input );
			appendAll( recording.views, drained.views );
			appendAll( recording.cameras, drained.cameras );
			for ( const part of drained.sockets ) {
				const socket = socketOf( workerId, part );
				appendAll( socket.in, part.in );
				appendAll( socket.out, part.out );
				socket.closed = part.closed;
			}
		}
	};
}

/*
================
characterOf

The character the session entered, from the enter-world mint's request;
null when the session never entered the world.
================
*/
function characterOf( recording ) {
	const mint = recording.http.find( entry => new URL( entry.url ).pathname.endsWith( ENTER_WORLD_MINT ) );
	if ( !mint?.request ) return null;
	return JSON.parse( mint.request ).characterName ?? null;
}

/*
================
outputPath

--out, or temp/replays/<time>-<character> in this checkout.
================
*/
function outputPath( options, recording ) {
	if ( options.out ) return path.resolve( options.out );
	const stamp = recording.startedAt.replace( /[:.]/g, "-" );
	const character = (characterOf( recording ) ?? "no-world").replace( /[^\w-]/g, "_" );
	return path.join( REPO_ROOT, "temp", "replays", `${stamp}-${character}${FILE_SUFFIX}` );
}

/*
================
dropBeforeWorld

Removes the input and camera samples taken before the first socket's
hello: the player never plays them, and they hold the login typed.
================
*/
export function dropBeforeWorld( recording ) {
	const hellos = recording.sockets.filter( socket => socket.out.length ).map( socket => socket.out[0][0] );
	const start = hellos.length ? Math.min( ...hellos ) : Infinity;
	recording.input = recording.input.filter( event => event.t >= start );
	recording.cameras = recording.cameras.filter( sample => sample.t >= start );
}

/*
================
save

Writes the recording and answers what the console prints.
================
*/
function save( options, recording ) {
	recording.stoppedAt = new Date().toISOString();
	dropBeforeWorld( recording );
	const file = outputPath( options, recording );
	mkdirSync( path.dirname( file ), { recursive: true } );
	const bytes = gzipSync( JSON.stringify( recording ) );
	writeFileSync( file, bytes );
	const frames = recording.sockets.reduce( ( n, socket ) => n + socket.in.length, 0 );
	return {
		file,
		character: characterOf( recording ),
		frames,
		input: recording.input.length,
		cameras: recording.cameras.length,
		megabytes: +(bytes.length / 1e6).toFixed( 1 ),
		play: `node tools/perf/replay/player.mjs "${file}" --headed --base ${options.base}`
	};
}

/*
================
record

Opens the client, installs the recorders on every page load and game
worker, drains them until the window closes or Ctrl+C, then saves.
================
*/
export async function record( options ) {
	const session = createSession(), workers = new Map();
	let nextWorker = 0;
	const { browser, page } = await launchProbeBrowser( {
		headed: !options.headless,
		viewport: null,
		extraBrowserArgs: [ "--start-maximized" ]
	} );
	const wireSource = readFileSync( WIRE_RECORDER, "utf8" );
	await page.addInitScript( { path: INPUT_RECORDER } );
	page.on( "worker", async worker => {
		const name = await worker.evaluate( () => self.name ).catch( () => "" );
		if ( name !== SIMULATION_WORKER ) return;
		workers.set( worker, nextWorker++ );
		worker.once( "close", () => workers.delete( worker ) );
		await worker.evaluate( wireSource ).catch( () => {} );
		// The page posted its window size before this recorder could hear
		// it; a resize event makes record-input.js post it again.
		await page.evaluate( () => dispatchEvent( new Event( "resize" ) ) ).catch( () => {} );
	} );
	// The camera witness needs the runtime; a release bundle has none, and
	// the recording then plays with the replayed input's camera alone.
	page.on(
		"load",
		() => bindPlayableRuntime( page ).catch( error => console.error( `no camera: ${error.message}` ) )
	);
	let stopping = false;
	const stopped = new Promise( resolve => {
		process.once( "SIGINT", resolve );
		page.once( "close", resolve );
		browser.once( "disconnected", resolve );
		if ( options.seconds > 0 ) setTimeout( resolve, options.seconds * MS_PER_SECOND );
	} ).then( () => stopping = true );
	await page.goto( options.base );
	console.error( "recording: log in and play; Ctrl+C here or close the window to save" );
	while ( !stopping ) {
		await drainAll( session, workers );
		await Promise.race( [ stopped, new Promise( resolve => setTimeout( resolve, DRAIN_MS ) ) ] );
	}
	await drainAll( session, workers, 0 );
	await browser.close().catch( () => {} );
	return save( options, session.recording );
}

/*
================
drainAll

Empties every live game worker's recorder into session; a worker that
is gone (the window closed) is skipped.
================
*/
async function drainAll( session, workers, settleMs = HTTP_SETTLE_MS ) {
	for ( const [worker, id] of workers ) {
		const drained = await worker.evaluate( drainRecorder, settleMs ).catch( () => null );
		if ( drained ) session.merge( id, drained );
	}
}

if ( import.meta.url === pathToFileURL( process.argv[1] ).href ) {
	console.log( JSON.stringify( await record( parseArgs( process.argv.slice( 2 ) ) ), null, "\t" ) );
}
