/*
===========================================================================

recording.mjs - what a replay recording holds, read for the player

A recording (version 1 or 2, .json or .json.gz) as player.mjs needs it:
the socket that carried the world and its frames as offsets from the
client's hello, the character and division it entered with, the input
from the hello on, and the window size in force then.

===========================================================================
*/
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

// The window a v1 recording (no input, no window size) plays at.
const DEFAULT_VIEW = { width: 1600, height: 900, dpr: 1 };

/*
================
readRecording
================
*/
export function readRecording( file ) {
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
export function worldSocket( recording ) {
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
export function entryOf( recording ) {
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
export function inputOf( recording, hello ) {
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
export function viewOf( recording, hello ) {
	const before = (recording.views ?? []).filter( view => view.t <= hello );
	return before.at( -1 ) ?? recording.views?.[0] ?? DEFAULT_VIEW;
}
