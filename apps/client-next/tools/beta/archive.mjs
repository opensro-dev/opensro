/*
===========================================================================

archive.mjs - the beta release archive: a narrow USTAR writer and reader

Regular files only: no links, no PAX headers, no traversal, no extraction
and no subprocesses. The writer packs release.json and every manifest file;
the reader accepts an archive only when it holds exactly those files, each
with the manifest's length and sha256, and nothing after the end blocks.

===========================================================================
*/

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, readFile, statfs } from "node:fs/promises";
import path from "node:path";
import { safeName, verifyDirectory } from "./policy.mjs";

const RELEASE_FILE = "release.json";
const BLOCK = 512; // USTAR block and header size
const END_BLOCKS = 2 * BLOCK; // two zero blocks close the archive
const NAME_AT = 0, NAME_SIZE = 100;
const MODE_AT = 100, MODE_SIZE = 8;
const UID_AT = 108, GID_AT = 116, ID_SIZE = 8;
const SIZE_AT = 124, SIZE_SIZE = 12;
const MTIME_AT = 136, MTIME_SIZE = 12;
const CHECKSUM_AT = 148, CHECKSUM_SIZE = 8, CHECKSUM_END = 156;
const TYPE_AT = 156;
const MAGIC_AT = 257, MAGIC = "ustar\0", MAGIC_TEXT = "ustar", MAGIC_SIZE = 6;
const VERSION_AT = 263, VERSION = "00";
const PREFIX_AT = 345, PREFIX_SIZE = 155;
const FILE_MODE = 0o644;
const REGULAR_FILE = 48; // "0"
const SPACE = 32; // the checksum field counts as spaces while summed
const OCTAL = 8;
const READ_CHUNK = 1 << 20;

/*
================
padding

Zero bytes after a payload of the given length, up to the next block.
================
*/
function padding( length ) {
	return (BLOCK - length % BLOCK) % BLOCK;
}

/*
================
checksum
================
*/
function checksum( header ) {
	return header.reduce( ( sum, byte ) => sum + byte, 0 );
}

/*
================
writeOctal
================
*/
function writeOctal( header, value, at, width ) {
	header.write( value.toString( OCTAL ).padStart( width - 1, "0" ) + "\0", at, width );
}

/*
================
splitName

A path past the name field moves its folders into the prefix field.
================
*/
function splitName( file ) {
	if ( Buffer.byteLength( file ) <= NAME_SIZE ) return { name: file, prefix: "" };
	const cut = file.lastIndexOf( "/" );
	return { name: file.slice( cut + 1 ), prefix: file.slice( 0, cut ) };
}

/*
================
entryHeader
================
*/
function entryHeader( entry ) {
	safeName( entry.path );
	const { name, prefix } = splitName( entry.path );
	if ( Buffer.byteLength( name ) > NAME_SIZE || Buffer.byteLength( prefix ) > PREFIX_SIZE ) {
		throw Error( "USTAR path too long: " + entry.path );
	}
	const header = Buffer.alloc( BLOCK );
	header.write( name, NAME_AT, NAME_SIZE );
	header.write( prefix, PREFIX_AT, PREFIX_SIZE );
	writeOctal( header, FILE_MODE, MODE_AT, MODE_SIZE );
	writeOctal( header, 0, UID_AT, ID_SIZE );
	writeOctal( header, 0, GID_AT, ID_SIZE );
	writeOctal( header, entry.length, SIZE_AT, SIZE_SIZE );
	writeOctal( header, 0, MTIME_AT, MTIME_SIZE );
	header.fill( SPACE, CHECKSUM_AT, CHECKSUM_END );
	header[TYPE_AT] = REGULAR_FILE;
	header.write( MAGIC, MAGIC_AT );
	header.write( VERSION, VERSION_AT );
	writeOctal( header, checksum( header ), CHECKSUM_AT, CHECKSUM_SIZE );
	return header;
}

/*
================
writeAll

A file handle write can be short; loop until every byte is down.
================
*/
async function writeAll( output, bytes ) {
	let offset = 0;
	while ( offset < bytes.length ) {
		const { bytesWritten } = await output.write( bytes, offset, bytes.length - offset );
		if ( !bytesWritten ) throw Error( "Archive write made no progress" );
		offset += bytesWritten;
	}
}

/*
================
writeEntry
================
*/
async function writeEntry( output, root, entry ) {
	await writeAll( output, entryHeader( entry ) );
	for await ( const chunk of createReadStream( path.join( root, entry.path ) ) ) await writeAll( output, chunk );
	await writeAll( output, Buffer.alloc( padding( entry.length ) ) );
}

/*
================
archiveRelease

Refuses to start when the destination's disk cannot hold the archive, and
verifies what it wrote before returning.
================
*/
export async function archiveRelease( root, destination ) {
	const manifest = await verifyDirectory( root );
	const release = await readFile( path.join( root, RELEASE_FILE ) );
	const entries = [ { path: RELEASE_FILE, length: release.length }, ...manifest.files ];
	const disk = await statfs( path.dirname( destination ) );
	const needed = entries.reduce(
		( sum, entry ) => sum + BLOCK + Math.ceil( entry.length / BLOCK ) * BLOCK,
		END_BLOCKS
	);
	if ( disk.bavail * disk.bsize < needed ) throw Error( "Insufficient space for release archive" );
	const output = await open( destination, "wx" );
	try {
		for ( const entry of entries ) await writeEntry( output, root, entry );
		await writeAll( output, Buffer.alloc( END_BLOCKS ) );
	} finally {
		await output.close();
	}
	await verifyArchive( destination, root );
	return manifest;
}

// ============================================================================

/*
================
openReader

A byte reader over the archive stream: take( n ) returns exactly n bytes or
throws on a truncated archive.
================
*/
function openReader( archive ) {
	const input = createReadStream( archive );
	return { input, chunks: input[Symbol.asyncIterator](), pending: Buffer.alloc( 0 ) };
}

/*
================
take
================
*/
async function take( reader, count ) {
	const pieces = [];
	while ( count ) {
		if ( !reader.pending.length ) reader.pending = await nextChunk( reader );
		const size = Math.min( count, reader.pending.length );
		pieces.push( reader.pending.subarray( 0, size ) );
		reader.pending = reader.pending.subarray( size );
		count -= size;
	}
	return Buffer.concat( pieces );
}

/*
================
nextChunk
================
*/
async function nextChunk( reader ) {
	const next = await reader.chunks.next();
	if ( next.done ) throw Error( "Truncated archive" );
	return next.value;
}

/*
================
isZero
================
*/
function isZero( bytes ) {
	return bytes.every( byte => byte === 0 );
}

/*
================
field

A NUL-terminated header field as text.
================
*/
function field( header, at, size ) {
	return header.subarray( at, at + size ).toString().split( "\0" )[0];
}

/*
================
finishArchive

After the first zero block: a second one, every manifest file seen, and
nothing but zeros to the end of the stream.
================
*/
async function finishArchive( reader, expected ) {
	if ( !isZero( await take( reader, BLOCK ) ) || expected.size ) throw Error( "Incomplete archive" );
	if ( !isZero( reader.pending ) ) throw Error( "Trailing archive data" );
	for await ( const chunk of { [Symbol.asyncIterator]: () => reader.chunks } ) {
		if ( !isZero( chunk ) ) throw Error( "Trailing archive data" );
	}
}

/*
================
checkHeader
================
*/
function checkHeader( header ) {
	const stored = parseInt( field( header, CHECKSUM_AT, CHECKSUM_SIZE ), OCTAL );
	const copy = Buffer.from( header );
	copy.fill( SPACE, CHECKSUM_AT, CHECKSUM_END );
	const valid = checksum( copy ) === stored && header[TYPE_AT] === REGULAR_FILE &&
		field( header, MAGIC_AT, MAGIC_SIZE ) === MAGIC_TEXT;
	if ( !valid ) throw Error( "Unsupported/corrupt archive entry" );
}

/*
================
readEntry

One entry: its header, its payload hashed against the manifest, its padding.
================
*/
async function readEntry( reader, header, expected ) {
	checkHeader( header );
	const prefix = field( header, PREFIX_AT, PREFIX_SIZE );
	const name = safeName( (prefix ? prefix + "/" : "") + field( header, NAME_AT, NAME_SIZE ) );
	const size = parseInt( field( header, SIZE_AT, SIZE_SIZE ), OCTAL ), entry = expected.get( name );
	if ( !entry || entry.length !== size ) throw Error( "Unmanifested/duplicate archive entry: " + name );
	expected.delete( name );
	const hash = createHash( "sha256" );
	let left = size;
	while ( left ) {
		const bytes = await take( reader, Math.min( left, READ_CHUNK ) );
		hash.update( bytes );
		left -= bytes.length;
	}
	if ( hash.digest( "hex" ) !== entry.sha256 ) throw Error( "Archive payload mismatch: " + name );
	if ( !isZero( await take( reader, padding( size ) ) ) ) throw Error( "Invalid archive padding" );
}

/*
================
verifyArchive
================
*/
export async function verifyArchive( archive, root ) {
	const manifest = await verifyDirectory( root );
	const raw = await readFile( path.join( root, RELEASE_FILE ) );
	const release = {
		path: RELEASE_FILE,
		length: raw.length,
		sha256: createHash( "sha256" ).update( raw ).digest( "hex" )
	};
	const expected = new Map( [ release, ...manifest.files ].map( entry => [ entry.path, entry ] ) );
	const reader = openReader( archive );
	try {
		for ( let header = await take( reader, BLOCK ); !isZero( header ); header = await take( reader, BLOCK ) ) {
			await readEntry( reader, header, expected );
		}
		await finishArchive( reader, expected );
	} finally {
		reader.input.destroy();
	}
	return manifest;
}
