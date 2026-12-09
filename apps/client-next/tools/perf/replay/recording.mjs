/*
===========================================================================

recording.mjs - what a replay recording holds, read for the player

A recording (.json or .json.gz) as player.mjs needs it: the socket that
carried the world and its frames as offsets from the stream's start, the
character and division it entered with, the input from that start on,
and the window size in force then.

Versions 1 and 2 come from the retired console recorders: their
stream starts at the client's hello. Version 3 comes from the client's
own Record control (runtime/replay, #6049): the server's replay snapshot
opens it, and its stream, input and views are already offsets from the
snapshot's arrival. Such a file holds no WELCOME and no token, so the
player gives the client a fresh one (opening.welcome), the snapshot's
entry frames when it asks to enter (opening.entry) and the rest, the
game-ready answers and the scene, when it says it is ready
(opening.ready): the server marks where the entry ends, and a fresh
entry receives the two halves at those two moments. The stream starts
once the world has opened, so loading never overlaps the clip.

===========================================================================
*/
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

// The window a v1 recording (no input, no window size) plays at.
const DEFAULT_VIEW = { width: 1600, height: 900, dpr: 1 };
const VERSIONS = [ 1, 2, 3 ];
const IN_CLIENT_VERSION = 3;
// The division a version 3 file enters: the stand-in Agent serves only it.
const REPLAY_DIVISION = "replay";
// The fresh WELCOME a version 3 file is given (envelope.go EncodeWelcome):
// [u16 opcode][ver][resumed][u64 session id][u8 token length][token].
const WELCOME_OPCODE = 0x0002, PROTOCOL_VERSION = 2, REPLAY_SESSION_ID = 1n, WELCOME_TOKEN_BYTES = 16;
const OPCODE_BYTES = 2, WELCOME_HEADER_BYTES = 11, WELCOME_SESSION_OFFSET = 2, WELCOME_TOKEN_LENGTH_OFFSET = 10;
// The snapshot's [u32 count] and each frame's [u32 length] (contracts/replay.ts).
const U32_BYTES = 4;
// The snapshot's header: [u32 count][u32 entry] (transport doc.go 0x0018).
const SNAPSHOT_HEADER_BYTES = 2 * U32_BYTES;
// A stream record's [f64 ms][u32 length] before its opcode and payload.
const RECORD_TIME_BYTES = 8, RECORD_HEADER_BYTES = 12;

/*
================
readRecording
================
*/
export function readRecording( file ) {
	const bytes = readFileSync( file );
	const text = (file.endsWith( ".gz" ) ? gunzipSync( bytes ) : bytes).toString( "utf8" );
	const recording = JSON.parse( text );
	if ( !VERSIONS.includes( recording.version ) ) throw Error( `${file}: unknown recording version` );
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
	if ( recording.version === IN_CLIENT_VERSION ) return inClientSocket( recording );
	const sockets = [ ...recording.sockets ].sort( ( a, b ) => b.in.length - a.in.length );
	const socket = sockets[0];
	if ( !socket || !socket.out.length ) throw Error( "the recording holds no socket with a hello" );
	const hello = socket.out[0][0];
	return {
		hello,
		frames: socket.in.filter( frame => frame[1] ).map( ( [t, data] ) => [ t - hello, data ] ),
		opening: null
	};
}

/*
================
welcomeFrame

A fresh session's WELCOME, as one socket message in base64.
================
*/
function welcomeFrame() {
	const bytes = Buffer.alloc( OPCODE_BYTES + WELCOME_HEADER_BYTES + WELCOME_TOKEN_BYTES );
	bytes.writeUInt16LE( WELCOME_OPCODE, 0 );
	bytes[OPCODE_BYTES] = PROTOCOL_VERSION;
	bytes.writeBigUInt64LE( REPLAY_SESSION_ID, OPCODE_BYTES + WELCOME_SESSION_OFFSET );
	bytes[OPCODE_BYTES + WELCOME_TOKEN_LENGTH_OFFSET] = WELCOME_TOKEN_BYTES;
	return bytes.toString( "base64" );
}

/*
================
snapshotFrames

The snapshot's frames, each as one socket message ([u16 opcode][payload])
in base64: entry answers the client's ENTER_WORLD, ready its GAME_READY.
================
*/
function snapshotFrames( snapshot ) {
	const bytes = Buffer.from( snapshot, "base64" ), frames = [];
	if ( bytes.length < SNAPSHOT_HEADER_BYTES ) throw Error( "the recording's snapshot has no header" );
	const count = bytes.readUInt32LE( 0 ), entry = bytes.readUInt32LE( U32_BYTES );
	for ( let i = 0, at = SNAPSHOT_HEADER_BYTES; i < count; i++ ) {
		const length = bytes.readUInt32LE( at );
		frames.push( bytes.subarray( at + U32_BYTES, at + U32_BYTES + length ).toString( "base64" ) );
		at += U32_BYTES + length;
	}
	return { entry: frames.slice( 0, entry ), ready: frames.slice( entry ) };
}

/*
================
streamFrames

The live stream's records as [offset, message in base64].
================
*/
function streamFrames( stream ) {
	const frames = [];
	for ( const chunk of stream ) {
		const bytes = Buffer.from( chunk, "base64" );
		for ( let at = 0; at < bytes.length; ) {
			const length = bytes.readUInt32LE( at + RECORD_TIME_BYTES );
			const message = bytes.subarray( at + RECORD_HEADER_BYTES, at + RECORD_HEADER_BYTES + length );
			frames.push( [ bytes.readDoubleLE( at ), message.toString( "base64" ) ] );
			at += RECORD_HEADER_BYTES + length;
		}
	}
	return frames;
}

/*
================
inClientSocket

A version 3 file's stream: offsets from the snapshot, with the WELCOME,
the entry and the game-ready half the stand-in hands over first.
================
*/
function inClientSocket( recording ) {
	return {
		hello: 0,
		frames: streamFrames( recording.stream ),
		opening: { welcome: welcomeFrame(), ...snapshotFrames( recording.snapshot ) }
	};
}

/*
================
entryOf

The character and division the recording entered with: the enter-world
mint's own request.
================
*/
export function entryOf( recording ) {
	if ( recording.version === IN_CLIENT_VERSION ) return { character: recording.character, division: REPLAY_DIVISION };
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
