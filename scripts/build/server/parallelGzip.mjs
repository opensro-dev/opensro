/*
===========================================================================
parallelGzip.mjs - bounded compression for one deterministic gzip stream

Independent raw deflate blocks start with empty dictionaries. Sync flush
byte-aligns every block without setting the final flag. A final empty
block ends the stream, followed by the checksum of the original bytes.
===========================================================================
*/
import { promisify } from "node:util";
import { constants, crc32, deflateRaw } from "node:zlib";

const compress = promisify( deflateRaw );
const BLOCK_BYTES = 4 * 1024 * 1024;
const MAX_PENDING = 4;
const GZIP_HEADER = Buffer.from( "1f8b08000000000000ff", "hex" );
const FINAL_EMPTY_BLOCK = Buffer.from( [ 3, 0 ] );
const OPTIONS = { level: 6, finishFlush: constants.Z_SYNC_FLUSH };

/*
================
gzipBlocks

Queue blocks in input order. Observe errors immediately, including when a
later read fails before the corresponding compression promise is consumed.
================
*/
export async function* gzipBlocks( chunks ) {
	const pending = [];
	let checksum = 0, size = 0, used = 0;
	let buffer = Buffer.allocUnsafe( BLOCK_BYTES );
	const submit = bytes => {
		checksum = crc32( bytes, checksum );
		size = (size + bytes.length) >>> 0;
		const block = compress( bytes, OPTIONS );
		block.catch( () => {} );
		pending.push( block );
	};
	try {
		yield GZIP_HEADER;
		for await ( const chunk of chunks ) {
			for ( let pos = 0; pos < chunk.length; ) {
				const copied = chunk.copy( buffer, used, pos );
				pos += copied;
				used += copied;
				if ( used < BLOCK_BYTES ) continue;
				submit( buffer );
				if ( pending.length === MAX_PENDING ) yield await pending.shift();
				buffer = Buffer.allocUnsafe( BLOCK_BYTES );
				used = 0;
			}
		}
		if ( used ) submit( buffer.subarray( 0, used ) );
		for ( const block of pending ) yield await block;
		const trailer = Buffer.alloc( 8 );
		trailer.writeUInt32LE( checksum );
		trailer.writeUInt32LE( size, 4 );
		yield FINAL_EMPTY_BLOCK;
		yield trailer;
	} finally {
		await Promise.allSettled( pending );
	}
}
