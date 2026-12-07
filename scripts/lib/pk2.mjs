/*
===========================================================================

pk2.mjs - read a v1.150 Joymax PK2 archive in place

The JavaScript twin of scripts/core/sro_pk2.py, with the same rules: the
directory is a chain of 2560-byte blocks of twenty 128-byte entries,
Blowfish-encrypted (ECB, each 32-bit word byte-swapped around the
cipher); file payloads are stored plainly, so a file's bytes are a range
of the archive and are read from it, never extracted. The walk keeps
sro_pk2's range, cycle and duplicate guards. Nothing here writes into an
archive.

Names are CP949 bytes. Only ASCII letters are case-folded, the
convention of every JMX reader here (foldAscii).

Node's OpenSSL 3 build refuses Blowfish (a legacy-provider cipher), so
the cipher is here, decrypt only. Its initial state is the fraction of
pi, as the cipher defines it; it is computed once (piFractionWords)
rather than carried as a 4 KB table, and the published test vector holds
it (pk2.test.mjs).

===========================================================================
*/
import { closeSync, fstatSync, openSync, readSync } from "node:fs";

export const SIGNATURE = Buffer.from( "JoyMax File Manager!\n", "latin1" );
// The directory key as the v1.150 client derives it (sro_pk2.DIRECTORY_KEY).
export const DIRECTORY_KEY = Buffer.from( "32cedd7cbca8", "hex" );
export const ROOT_BLOCK = 256;
export const BLOCK_BYTES = 2560;
export const ENTRY_BYTES = 128;
export const ENTRIES_PER_BLOCK = 20;
const NAME_BYTES = 81;
// Entry fields after the name: <QIQ start, size, next-block chain. Only the
// last entry's chain links the folder's next directory block.
const ENTRY_EXTENT_OFFSET = 106;
const ENTRY_SIZE_OFFSET = ENTRY_EXTENT_OFFSET + 8;
const ENTRY_CHAIN_OFFSET = ENTRY_SIZE_OFFSET + 4;
export const ENTRY_EMPTY = 0;
export const ENTRY_FOLDER = 1;
export const ENTRY_FILE = 2;
const NAME_DECODER = new TextDecoder( "euc-kr", { fatal: true } );

// Blowfish: 18 subkeys and four 256-entry S-boxes, all from pi's fraction.
const BLOWFISH_ROUNDS = 16;
const SUBKEYS = BLOWFISH_ROUNDS + 2;
const SBOX_ENTRIES = 256;
const SBOX_COUNT = 4;
const STATE_WORDS = SUBKEYS + SBOX_COUNT * SBOX_ENTRIES;
const WORD_BITS = 32n;
// Bits past the last word kept while computing pi, so rounding never
// reaches it.
const PI_GUARD_BITS = 64n;
// Machin's formula: pi = 16 atan(1/5) - 4 atan(1/239).
const MACHIN_FIRST = 5n;
const MACHIN_FIRST_FACTOR = 16n;
const MACHIN_SECOND = 239n;
const MACHIN_SECOND_FACTOR = 4n;
const CIPHER_BLOCK = 8;
const BYTE_MASK = 0xff;

// ASCII capitals, the only letters foldAscii lowers.
const ASCII_UPPER = /[A-Z]/g;

let piWords = null;

/*
================
foldAscii

Lowercase ASCII letters only, leaving every other character.
================
*/
export function foldAscii( name ) {
	return name.replace( ASCII_UPPER, letter => letter.toLowerCase() );
}

/*
================
arctangentInverse

atan( 1 / x ) in fixed point: the value times scale.
================
*/
/**
 * @param {bigint} x
 * @param {bigint} scale
 * @returns {bigint}
 */
function arctangentInverse( x, scale ) {
	const square = x * x;
	let power = scale / x;
	let sum = power;
	for ( let k = 1n; power !== 0n; k++ ) {
		power /= square;
		const term = power / (2n * k + 1n);
		sum += k % 2n === 1n ? -term : term;
	}
	return sum;
}

/*
================
piFractionWords

The first STATE_WORDS 32-bit words of pi's fraction: Blowfish's initial
subkeys and S-boxes, in that order.
================
*/
function piFractionWords() {
	if ( piWords ) {
		return piWords;
	}
	const bits = WORD_BITS * BigInt( STATE_WORDS );
	const scale = 1n << (bits + PI_GUARD_BITS);
	const pi = MACHIN_FIRST_FACTOR * arctangentInverse( MACHIN_FIRST, scale ) -
		MACHIN_SECOND_FACTOR * arctangentInverse( MACHIN_SECOND, scale );
	let fraction = (pi % scale) >> PI_GUARD_BITS;
	piWords = new Uint32Array( STATE_WORDS );
	for ( let index = STATE_WORDS - 1; index >= 0; index-- ) {
		piWords[index] = Number( fraction & 0xffffffffn );
		fraction >>= WORD_BITS;
	}
	return piWords;
}

/*
================
roundFunction
================
*/
function roundFunction( sbox, x ) {
	const a = sbox[x >>> 24];
	const b = sbox[SBOX_ENTRIES + ((x >>> 16) & BYTE_MASK)];
	const c = sbox[2 * SBOX_ENTRIES + ((x >>> 8) & BYTE_MASK)];
	const d = sbox[3 * SBOX_ENTRIES + (x & BYTE_MASK)];
	return (((a + b) ^ c) + d) >>> 0;
}

/*
================
encryptWords

One Blowfish block, [ left, right ] in place, rounds in subkey order.
================
*/
function encryptWords( cipher, pair ) {
	let [left, right] = pair;
	for ( let round = 0; round < BLOWFISH_ROUNDS; round++ ) {
		left = (left ^ cipher.subkeys[round]) >>> 0;
		right = (right ^ roundFunction( cipher.sbox, left )) >>> 0;
		[left, right] = [ right, left ];
	}
	pair[0] = (right ^ cipher.subkeys[SUBKEYS - 1]) >>> 0;
	pair[1] = (left ^ cipher.subkeys[SUBKEYS - 2]) >>> 0;
}

/*
================
decryptWords

One Blowfish block, [ left, right ] in place, rounds in reverse order.
================
*/
function decryptWords( cipher, pair ) {
	let [left, right] = pair;
	for ( let round = SUBKEYS - 1; round > 1; round-- ) {
		left = (left ^ cipher.subkeys[round]) >>> 0;
		right = (right ^ roundFunction( cipher.sbox, left )) >>> 0;
		[left, right] = [ right, left ];
	}
	pair[0] = (right ^ cipher.subkeys[0]) >>> 0;
	pair[1] = (left ^ cipher.subkeys[1]) >>> 0;
}

/*
================
keyWord

The key's next four bytes as a big-endian word, the key repeating.
================
*/
function keyWord( key, start ) {
	let word = 0;
	for ( let byte = 0; byte < 4; byte++ ) {
		word = ((word << 8) | key[(start + byte) % key.length]) >>> 0;
	}
	return word;
}

/*
================
createCipher

Blowfish's key schedule: the subkeys mixed with the key, then every
subkey and S-box entry replaced, two at a time, by the running cipher.
================
*/
export function createCipher( key ) {
	const words = piFractionWords();
	const cipher = { subkeys: words.slice( 0, SUBKEYS ), sbox: words.slice( SUBKEYS ) };
	for ( let index = 0; index < SUBKEYS; index++ ) {
		cipher.subkeys[index] = (cipher.subkeys[index] ^ keyWord( key, index * 4 )) >>> 0;
	}
	const pair = [ 0, 0 ];
	for ( const table of [ cipher.subkeys, cipher.sbox ] ) {
		for ( let index = 0; index < table.length; index += 2 ) {
			encryptWords( cipher, pair );
			table.set( pair, index );
		}
	}
	return cipher;
}

/*
================
encryptBlock

One 8-byte block of standard (big-endian) Blowfish, for the test vector
and the tests' archive writer.
================
*/
export function encryptBlock( cipher, block ) {
	const pair = [ block.readUInt32BE( 0 ), block.readUInt32BE( 4 ) ];
	encryptWords( cipher, pair );
	const out = Buffer.alloc( CIPHER_BLOCK );
	out.writeUInt32BE( pair[0], 0 );
	out.writeUInt32BE( pair[1], 4 );
	return out;
}

/*
================
directoryCipher

The PK2 directory-block cipher. This is the retail archive format, not a
security choice (sro_pk2.directory_cipher).
================
*/
export function directoryCipher() {
	return createCipher( DIRECTORY_KEY );
}

/*
================
decryptDirectoryBlock

A stored directory block in its plain form. The archive swaps the bytes
of every 32-bit word around the cipher, so a word read little-endian is
the cipher's big-endian word: no swap pass at all.
================
*/
export function decryptDirectoryBlock( cipher, stored ) {
	const plain = Buffer.alloc( stored.length );
	const pair = [ 0, 0 ];
	for ( let offset = 0; offset < stored.length; offset += CIPHER_BLOCK ) {
		pair[0] = stored.readUInt32LE( offset );
		pair[1] = stored.readUInt32LE( offset + 4 );
		decryptWords( cipher, pair );
		plain.writeUInt32LE( pair[0], offset );
		plain.writeUInt32LE( pair[1], offset + 4 );
	}
	return plain;
}

/*
================
encryptDirectoryBlock

decryptDirectoryBlock's inverse, for the tests' archive writer.
================
*/
export function encryptDirectoryBlock( cipher, plain ) {
	const stored = Buffer.alloc( plain.length );
	const pair = [ 0, 0 ];
	for ( let offset = 0; offset < plain.length; offset += CIPHER_BLOCK ) {
		pair[0] = plain.readUInt32LE( offset );
		pair[1] = plain.readUInt32LE( offset + 4 );
		encryptWords( cipher, pair );
		stored.writeUInt32LE( pair[0], offset );
		stored.writeUInt32LE( pair[1], offset + 4 );
	}
	return stored;
}

/*
================
readRange
================
*/
function readRange( archive, offset, length ) {
	const bytes = Buffer.alloc( length );
	let done = 0;
	while ( done < length ) {
		const read = readSync( archive.fd, bytes, done, length - done, offset + done );
		if ( read === 0 ) {
			throw new Error( `${archive.path}: ended at ${offset + done} reading ${length} bytes at ${offset}` );
		}
		done += read;
	}
	return bytes;
}

/*
================
entryName

One entry's name, or null for an empty entry or a "." / ".." link.
================
*/
function entryName( row ) {
	const kind = row[0];
	if ( kind !== ENTRY_EMPTY && kind !== ENTRY_FOLDER && kind !== ENTRY_FILE ) {
		throw new Error( `Invalid entry type ${kind}` );
	}
	const field = row.subarray( 1, 1 + NAME_BYTES );
	const end = field.indexOf( 0 );
	const raw = end < 0 ? field : field.subarray( 0, end );
	const dots = raw.toString( "latin1" );
	if ( kind === ENTRY_EMPTY || dots === "." || dots === ".." ) {
		return null;
	}
	const name = NAME_DECODER.decode( raw );
	if ( !name || name.includes( "/" ) || name.includes( "\\" ) ) {
		throw new Error( `Invalid archive filename ${JSON.stringify( dots )}` );
	}
	return name;
}

/*
================
walkFolder

A folder's chain of directory blocks, from its first.
================
*/
function walkFolder( archive, walk, offset, prefix ) {
	while ( offset ) {
		offset = walkBlock( archive, walk, offset, prefix );
	}
}

/*
================
walkBlock

One directory block's entries into walk.files, each subfolder walked
where its entry stands (sro_pk2's order). Returns the folder's next
block, 0 at its end.
================
*/
function walkBlock( archive, walk, offset, prefix ) {
	if ( walk.seen.has( offset ) || offset < ROOT_BLOCK || offset > archive.size - BLOCK_BYTES ) {
		throw new Error( `Invalid or cyclic directory block ${offset}` );
	}
	walk.seen.add( offset );
	const block = decryptDirectoryBlock( walk.cipher, readRange( archive, offset, BLOCK_BYTES ) );
	for ( let index = 0; index < ENTRIES_PER_BLOCK; index++ ) {
		const row = block.subarray( index * ENTRY_BYTES, (index + 1) * ENTRY_BYTES );
		const name = entryName( row );
		if ( name === null ) {
			continue;
		}
		const start = Number( row.readBigUInt64LE( ENTRY_EXTENT_OFFSET ) );
		if ( row[0] === ENTRY_FOLDER ) {
			walkFolder( archive, walk, start, `${prefix}${name}/` );
			continue;
		}
		addFile( archive, walk, { path: prefix + name, offset: start, size: row.readUInt32LE( ENTRY_SIZE_OFFSET ) } );
	}
	return Number( block.readBigUInt64LE( (ENTRIES_PER_BLOCK - 1) * ENTRY_BYTES + ENTRY_CHAIN_OFFSET ) );
}

/*
================
addFile
================
*/
function addFile( archive, walk, entry ) {
	const folded = foldAscii( entry.path );
	if ( entry.offset + entry.size > archive.size || walk.files.has( folded ) ) {
		throw new Error( `Invalid or duplicate archive file ${entry.path}` );
	}
	walk.files.set( folded, entry );
}

/*
================
readDirectory

Every file entry of an open archive: a Map from the folded path to
{ path, offset, size }, path in its original case, in sro_pk2's
directory order. Throws on a malformed, cyclic or out-of-range
directory, or when two entries fold to the same path.
================
*/
export function readDirectory( archive ) {
	if ( !readRange( archive, 0, SIGNATURE.length ).equals( SIGNATURE ) ) {
		throw new Error( `${archive.path}: invalid PK2 signature` );
	}
	const walk = { cipher: directoryCipher(), seen: new Set(), files: new Map() };
	walkFolder( archive, walk, ROOT_BLOCK, "" );
	return walk.files;
}

/*
================
openArchive

An archive open for reading, with its directory walked: { path, fd,
size, files }. closeArchive releases it.
================
*/
export function openArchive( path ) {
	const fd = openSync( path, "r" );
	const archive = { path, fd, size: fstatSync( fd ).size, files: /** @type {Map<string, any> | null} */ (null) };
	try {
		archive.files = readDirectory( archive );
	} catch ( error ) {
		closeSync( fd );
		throw error;
	}
	return archive;
}

/*
================
closeArchive
================
*/
export function closeArchive( archive ) {
	closeSync( archive.fd );
}

/*
================
readPayload

The stored bytes of one file entry: a range of the archive, read as is.
================
*/
export function readPayload( archive, entry ) {
	return readRange( archive, entry.offset, entry.size );
}
