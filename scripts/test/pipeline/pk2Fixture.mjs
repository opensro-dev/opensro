/*
===========================================================================

pk2Fixture.mjs - small PK2 archives for the reader's tests

Writes an archive the way the client's tools do (pk2.mjs's directory
cipher, one directory block per folder), so the readers are tested
without game data. The JavaScript twin of test_client_preparation.py's
ArchiveBuilder.

===========================================================================
*/
import {
	BLOCK_BYTES,
	directoryCipher,
	encryptDirectoryBlock,
	ENTRIES_PER_BLOCK,
	ENTRY_BYTES,
	ENTRY_FILE,
	ENTRY_FOLDER,
	ROOT_BLOCK,
	SIGNATURE
} from "../../lib/pk2.mjs";

const EXTENT_OFFSET = 106;
const SIZE_OFFSET = EXTENT_OFFSET + 8;
const CHAIN_OFFSET = SIZE_OFFSET + 4;
const LAST_ENTRY = (ENTRIES_PER_BLOCK - 1) * ENTRY_BYTES;
// "텍스쳐" and "검.ddj" in CP949.
const KOREAN_FOLDER = Buffer.from( "c5d8bdbac3c4", "hex" );
const KOREAN_FILE = Buffer.from( "b0cb2e64646a", "hex" );

/*
================
createArchiveBuilder

folder( rows ) reserves a directory block and returns its offset; rows
are [ kind, name bytes, start, size ], a folder's start being its block
and a file's its offset in the payloads (addPayload). build( chains )
returns the archive, chains mapping a block to the next block of its
folder.
================
*/
export function createArchiveBuilder() {
	const builder = { blocks: new Map(), payloads: [], payloadBytes: 0, nextBlock: ROOT_BLOCK };
	return {
		folder: ( rows = [] ) => reserveFolder( builder, rows ),
		setRows: ( offset, rows ) => builder.blocks.set( offset, rows ),
		addPayload: bytes => addPayload( builder, bytes ),
		build: ( chains = new Map() ) => buildArchive( builder, chains )
	};
}

/*
================
reserveFolder
================
*/
function reserveFolder( builder, rows ) {
	const offset = builder.nextBlock;
	builder.nextBlock += BLOCK_BYTES;
	builder.blocks.set( offset, rows );
	return offset;
}

/*
================
addPayload

[ start, size ] of bytes among the payloads.
================
*/
function addPayload( builder, bytes ) {
	const start = builder.payloadBytes;
	builder.payloads.push( Buffer.from( bytes ) );
	builder.payloadBytes += bytes.length;
	return [ start, bytes.length ];
}

/*
================
plainBlock
================
*/
function plainBlock( rows, payloadBase, chain ) {
	const block = Buffer.alloc( BLOCK_BYTES );
	rows.forEach( ( [kind, name, start, size], index ) => {
		const row = block.subarray( index * ENTRY_BYTES, (index + 1) * ENTRY_BYTES );
		row[0] = kind;
		Buffer.from( name ).copy( row, 1 );
		row.writeBigUInt64LE( BigInt( kind === ENTRY_FOLDER ? start : payloadBase + start ), EXTENT_OFFSET );
		row.writeUInt32LE( size, SIZE_OFFSET );
	} );
	if ( chain ) {
		block.writeBigUInt64LE( BigInt( chain ), LAST_ENTRY + CHAIN_OFFSET );
	}
	return block;
}

/*
================
buildArchive
================
*/
function buildArchive( builder, chains ) {
	const header = Buffer.alloc( ROOT_BLOCK );
	SIGNATURE.copy( header );
	const cipher = directoryCipher();
	const offsets = [ ...builder.blocks.keys() ].sort( ( one, other ) => one - other );
	const blocks = offsets.map( offset =>
		encryptDirectoryBlock(
			cipher,
			plainBlock( builder.blocks.get( offset ), builder.nextBlock, chains.get( offset ) )
		)
	);
	return Buffer.concat( [ header, ...blocks, ...builder.payloads ] );
}

/*
================
sampleArchive

root: Readme.TXT, 텍스쳐/검.ddj (with a "." link), nested/deep.bin.
================
*/
export function sampleArchive() {
	const builder = createArchiveBuilder();
	const root = builder.folder();
	const korean = builder.folder();
	const nested = builder.folder();
	const readme = builder.addPayload( Buffer.from( "hello" ) );
	const sword = builder.addPayload( Buffer.from( [ 1, 2, 3 ] ) );
	const deep = builder.addPayload( Buffer.from( "deep bytes" ) );
	builder.setRows( root, [
		[ ENTRY_FILE, Buffer.from( "Readme.TXT" ), ...readme ],
		[ ENTRY_FOLDER, KOREAN_FOLDER, korean, 0 ],
		[ ENTRY_FOLDER, Buffer.from( "nested" ), nested, 0 ]
	] );
	builder.setRows( korean, [ [ ENTRY_FOLDER, Buffer.from( "." ), korean, 0 ], [
		ENTRY_FILE,
		KOREAN_FILE,
		...sword
	] ] );
	builder.setRows( nested, [ [ ENTRY_FILE, Buffer.from( "deep.bin" ), ...deep ] ] );
	return builder.build();
}

/*
================
emptyArchive

An archive whose root folder holds nothing: a fixture game root's
<Archive>.pk2 when every file it needs lies in its extracted tree.
================
*/
export function emptyArchive() {
	const builder = createArchiveBuilder();
	builder.folder();
	return builder.build();
}
