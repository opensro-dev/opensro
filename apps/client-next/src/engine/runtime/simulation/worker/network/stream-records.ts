/*
===========================================================================

stream-records.ts - the WebTransport control stream's record form

On the control stream every frame travels as one record: a u32 LE length
prefix, then the frame's codec bytes (the server envelope's stream form).
The prefix's top bit marks a gzip-compressed record (conn_wt_compress.go).
Records arrive split and merged across chunks: the reader reassembles them
in order, and an impossible length makes the stream malformed.

===========================================================================
*/
import { gunzipBytes } from "@/engine/foundation/assets/read-bytes";
const RECORD_PREFIX_BYTES = 4;
// The prefix's top bit marks a compressed record; the rest is its size.
const STREAM_COMPRESSED_FLAG = 0x80000000;
const STREAM_SIZE_MASK = 0x7fffffff;
// A record holds a frame: at least its u16 opcode, at most this many bytes
// (inflated or not).
const MIN_RECORD_BYTES = 2;
const MAX_STREAM_FRAME_BYTES = 16 << 20;

/*
================
StreamRecord
================
*/
export interface StreamRecord {
	readonly bytes: Uint8Array<ArrayBuffer>;
	readonly compressed: boolean;
}

/*
================
RecordBatch

The records one chunk completed, in order. invalid: a malformed length
followed them, and the stream must fail after they are delivered.
================
*/
export interface RecordBatch {
	readonly records: readonly StreamRecord[];
	readonly invalid: boolean;
}

/*
================
frameRecord

One frame's codec bytes as a stream record (never compressed outbound).
================
*/
export function frameRecord( bytes: Uint8Array ): Uint8Array {
	const framed = new Uint8Array( bytes.byteLength + RECORD_PREFIX_BYTES );
	new DataView( framed.buffer ).setUint32( 0, bytes.byteLength, true );
	framed.set( bytes, RECORD_PREFIX_BYTES );
	return framed;
}

/*
================
inflateRecord

A compressed record's frame bytes, or null when they do not inflate within
MAX_STREAM_FRAME_BYTES (a malformed stream).
================
*/
export function inflateRecord( record: StreamRecord ): Promise<Uint8Array | null> {
	return gunzipBytes( record.bytes, MAX_STREAM_FRAME_BYTES ).catch( () => null );
}

/*
================
createRecordReader
================
*/
export function createRecordReader() {
	let pending = new Uint8Array( 0 );
	return {
		/*
		================
		push

		Append one chunk and take every record it completed.
		================
		*/
		push( chunk: Uint8Array ): RecordBatch {
			const merged = new Uint8Array( pending.byteLength + chunk.byteLength );
			merged.set( pending );
			merged.set( chunk, pending.byteLength );
			pending = merged;
			const records: StreamRecord[] = [];
			let offset = 0;
			while ( pending.byteLength - offset >= RECORD_PREFIX_BYTES ) {
				const prefix = new DataView( pending.buffer, pending.byteOffset + offset, RECORD_PREFIX_BYTES )
					.getUint32( 0, true );
				const size = prefix & STREAM_SIZE_MASK;
				if ( size < MIN_RECORD_BYTES || size > MAX_STREAM_FRAME_BYTES ) return { records, invalid: true };
				if ( pending.byteLength - offset - RECORD_PREFIX_BYTES < size ) break;
				const start = offset + RECORD_PREFIX_BYTES;
				records.push( {
					bytes: pending.slice( start, start + size ),
					compressed: (prefix & STREAM_COMPRESSED_FLAG) !== 0
				} );
				offset = start + size;
			}
			pending = pending.slice( offset );
			return { records, invalid: false };
		}
	};
}
