/*
===========================================================================

read-bytes.ts - bounded stream reads

Stateless stream operations shared by the asset and simulation workers. The
caller owns cancellation and the returned bytes.

===========================================================================
*/

import { viewOf } from "@/engine/foundation/binary/byte-view";
import { freeBytes } from "@/engine/foundation/binary/free-bytes";

// A gzip member ends with its decoded size (RFC 1952 ISIZE).
const GZIP_SIZE_BYTES = 4;

/*
================
isResponseByteLimitError

Observed overflow is corruption evidence; backend errors and cancellation are
not. A discriminant preserves that distinction without matching error prose.
================
*/
export function isResponseByteLimitError( error: unknown ): boolean {
	return error instanceof Error && "code" in error && error.code === "ASSET_BYTE_LIMIT";
}

/*
================
isDecodedSizeError

Whether a read ended at another size than its exactSize named: the body is
cut or damaged, unlike a failed connection.
================
*/
export function isDecodedSizeError( error: unknown ): boolean {
	return error instanceof Error && "code" in error && error.code === "ASSET_DECODED_SIZE";
}

/*
================
ReadBytesOptions

The owner may account for asynchronous cancellation without delaying failure.
kept sees every chunk as it is accepted, so an owner can hold on to the
bytes of a read that later fails (the asset loader's resume, #3354); it
owns them from then on. Without it a chunk is freed once it is copied.
================
*/
export interface ReadBytesOptions {
	received?: ( bytes: number ) => void;
	// Exact decoded size, when known and bounded. Avoid holding all chunks beside their joined copy.
	exactSize?: number;
	kept?: ( chunk: Uint8Array ) => void;
	signal?: AbortSignal;
	onCancel?: ( completion: Promise<void> ) => void;
}

/*
================
overLimit
================
*/
function overLimit() {
	return Object.assign( new Error( "Response exceeds byte limit" ), { code: "ASSET_BYTE_LIMIT" } );
}

/*
================
wrongSize
================
*/
function wrongSize( message: string ) {
	return Object.assign( new Error( message ), { code: "ASSET_DECODED_SIZE" } );
}

/*
================
readBytes

Reads a stream into one buffer, failing once it exceeds limit bytes. A
single-chunk stream returns that chunk's own buffer instead of a copy.
An aborted signal cancels the reader and throws its reason: a cancelled
read must never return the bytes received so far as a whole response.
================
*/
export async function readBytes(
	stream: ReadableStream<Uint8Array>,
	limit: number,
	{ received, kept, signal, onCancel, exactSize }: ReadBytesOptions = {}
): Promise<Uint8Array<ArrayBuffer>> {
	if ( !Number.isSafeInteger( limit ) || limit < 1 ) throw new Error( "Invalid byte limit" );
	signal?.throwIfAborted();
	if ( exactSize !== undefined && (!Number.isSafeInteger( exactSize ) || exactSize < 0) ) {
		throw Error( "Invalid decoded size" );
	}
	if ( exactSize !== undefined && exactSize > limit ) throw overLimit();
	const output = exactSize === undefined ? undefined : new Uint8Array( exactSize );
	const reader = stream.getReader(), chunks: Uint8Array[] = [];
	let cancelling = false;
	const cancel = () => {
		if ( cancelling ) return;
		cancelling = true;
		const completion = reader.cancel( signal?.reason ).catch( () => {} );
		onCancel?.( completion );
	};
	const abort = () => cancel();
	signal?.addEventListener( "abort", abort, { once: true } );
	let size = 0;
	try {
		while ( true ) {
			const part = await reader.read();
			signal?.throwIfAborted();
			if ( part.done ) break;
			const length = part.value.byteLength;
			size += length;
			if ( size > limit ) {
				throw overLimit();
			}
			if ( output && size > output.length ) throw wrongSize( "Unexpected decoded size" );
			if ( output ) output.set( part.value, size - length );
			else chunks.push( part.value );
			if ( kept ) kept( part.value );
			else if ( output ) freeBytes( part.value );
			received?.( length );
		}
	} catch ( error ) {
		// Not awaited: a source whose cancel never settles must not hold the read.
		cancel();
		throw error;
	} finally {
		signal?.removeEventListener( "abort", abort );
		reader.releaseLock();
	}
	if ( output && output.length !== size ) throw wrongSize( "Incomplete decoded body" );
	if ( output ) return output;
	const only = chunks.length === 1 ? chunks[0]! : null;
	if (
		only && only.buffer instanceof ArrayBuffer && only.byteOffset === 0 &&
		only.byteLength === only.buffer.byteLength
	) {
		return only as Uint8Array<ArrayBuffer>;
	}
	const bytes = joinChunks( chunks, size );
	if ( !kept ) chunks.forEach( freeBytes );
	return bytes;
}

/*
================
joinChunks

The chunks' size bytes in one buffer, in order.
================
*/
export function joinChunks( chunks: readonly Uint8Array[], size: number ): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array( size );
	let offset = 0;
	for ( const chunk of chunks ) {
		bytes.set( chunk, offset );
		offset += chunk.length;
	}
	return bytes;
}

/*
================
gzipSize

The decoded size a single-member gzip names in its little-endian trailer.
The reader's limit still governs allocation, and DecompressionStream
verifies the size and the CRC.
================
*/
export function gzipSize( bytes: Uint8Array<ArrayBuffer> ): number {
	return viewOf( bytes ).getUint32( bytes.length - GZIP_SIZE_BYTES, true );
}

/*
================
gunzipBytes

Inflates gzip bytes already in memory, bounded by limit. The bytes enter the
DecompressionStream as one chunk: wrapping them in a Blob first registers
and copies them through the browser's blob registry (1 s of worker time in
a 17 s streaming trace). The input is read, never detached. With its exact
size known the output is written once, not joined from its pieces.
================
*/
export function gunzipBytes(
	bytes: Uint8Array<ArrayBuffer>,
	limit: number,
	exactSize?: number
): Promise<Uint8Array<ArrayBuffer>> {
	const source = new ReadableStream<BufferSource>( {
		/*
		================
		start
		================
		*/
		start( controller ) {
			controller.enqueue( bytes );
			controller.close();
		}
	} );
	return readBytes( source.pipeThrough( new DecompressionStream( "gzip" ) ), limit, { exactSize } );
}
