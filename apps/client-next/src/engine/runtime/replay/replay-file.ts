/*
===========================================================================

replay-file.ts - a finished recording as the gzip file the player reads

Port-only, custom (Experimental "Replay recorder", #6049). Version 3 of
the recording tools/perf/replay/player.mjs plays: JSON, gzipped by the
browser's CompressionStream, written as Blob parts so the stream's
buffers are encoded one at a time and never joined into one string.
The file holds no token: the snapshot's WELCOME is the player's own.

{ version: 3, origin, userAgent, character, startedAt, stoppedAt, limit,
  frames, snapshot: base64, stream: [base64 per buffer],
  http: [the references file as { url, method, status, contentType, body }],
  input, views, cameras, census }

Times are epoch ms for startedAt and stoppedAt, ms after startedAt for
the stream (contracts/replay.ts), the input, the views and the cameras.
census is the world the client showed at Stop, every entity as
[gid, kind] in gid order: the player takes the same census at the clip's
end and names each entity one side has and the other lacks.

===========================================================================
*/
import type { ReplayTake } from "@/engine/contracts/replay";
import type { ReplayCamera, ReplayInput, ReplayView } from "./input-capture";

const REPLAY_VERSION = 3;
const HTTP_OK = 200;
const JSON_TYPE = "application/json";
// btoa takes a binary string; String.fromCharCode takes this many bytes at once.
const BASE64_SLICE_BYTES = 32768;
const FILE_SUFFIX = ".sroreplay.json.gz";

/*
================
ReplayCapture
================
*/
export interface ReplayCapture {
	readonly input: readonly ReplayInput[];
	readonly views: readonly ReplayView[];
	readonly cameras: readonly ReplayCamera[];
	readonly census: readonly (readonly [number, string])[];
}

/*
================
base64
================
*/
function base64( bytes: Uint8Array ): string {
	let binary = "";
	for ( let at = 0; at < bytes.length; at += BASE64_SLICE_BYTES ) {
		binary += String.fromCharCode( ...bytes.subarray( at, at + BASE64_SLICE_BYTES ) );
	}
	return btoa( binary );
}

/*
================
referenceEntry

The references file the snapshot names, from the browser's cache (the
session loaded it at entry); a recording without it still plays when
the player's world serves the same file.
================
*/
async function referenceEntry( url: string | undefined ) {
	if ( !url ) return [];
	const response = await fetch( url, { cache: "force-cache" } );
	if ( response.status !== HTTP_OK ) return [];
	const body = base64( new Uint8Array( await response.arrayBuffer() ) );
	return [ { t: 0, url, method: "GET", status: HTTP_OK, contentType: JSON_TYPE, body } ];
}

/*
================
replayFileName

<start time>-<character>.sroreplay.json.gz, safe on every file system.
================
*/
export function replayFileName( take: ReplayTake ): string {
	const stamp = new Date( take.startedAt ).toISOString().replace( /[:.]/g, "-" );
	const name = take.character.replace( /[^\w-]/g, "_" ) || "replay";
	return `${stamp}-${name}${FILE_SUFFIX}`;
}

/*
================
replayFile
================
*/
export async function replayFile( take: ReplayTake, capture: ReplayCapture ): Promise<Blob> {
	const head = {
		version: REPLAY_VERSION,
		origin: location.origin,
		userAgent: navigator.userAgent,
		character: take.character,
		startedAt: take.startedAt,
		stoppedAt: take.stoppedAt,
		limit: take.limit ?? null,
		frames: take.frames,
		snapshot: base64( take.snapshot ),
		http: await referenceEntry( take.reference ),
		input: capture.input,
		views: capture.views,
		cameras: capture.cameras,
		census: capture.census
	};
	// The head's JSON without its closing brace, then the stream's buffers.
	const parts: BlobPart[] = [ JSON.stringify( head ).slice( 0, -1 ), ',"stream":[' ];
	take.chunks.forEach( ( chunk, index ) => {
		const comma = index === 0 ? "" : ",";
		parts.push( `${comma}"${base64( new Uint8Array( chunk, 0, take.lengths[index] ) )}"` );
	} );
	parts.push( "]}" );
	const gzip = new Blob( parts ).stream().pipeThrough( new CompressionStream( "gzip" ) );
	return new Response( gzip ).blob();
}
