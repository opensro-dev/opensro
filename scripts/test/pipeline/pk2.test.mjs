/*
===========================================================================

pk2.test.mjs - the JavaScript PK2 reader reads what sro_pk2.py reads

The cipher is held to Blowfish's published test vectors. Archives
written here (pk2Fixture.mjs) hold the walk to sro_pk2's rules: nested
folders, CP949 names, ASCII-only folding, and the cycle, duplicate and
signature guards. Where the original archives are on this machine,
every entry of all four is held to sro_pk2.py's walk, entry for entry
and in order; without them that test skips.

===========================================================================
*/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { pythonEnvironment, pythonExecutable } from "../../build/shared/pythonRun.mjs";
import { gameRoot } from "../../build/world/paths.mjs";
import { GAME_ARCHIVES } from "../../lib/gameTree.mjs";
import {
	closeArchive,
	createCipher,
	encryptBlock,
	ENTRY_FILE,
	foldAscii,
	openArchive,
	readPayload
} from "../../lib/pk2.mjs";
import { createArchiveBuilder, sampleArchive } from "./pk2Fixture.mjs";

// Blowfish's published vectors: [ key, plaintext, ciphertext ].
const BLOWFISH_VECTORS = [
	[ "0000000000000000", "0000000000000000", "4ef997456198dd78" ],
	[ "ffffffffffffffff", "ffffffffffffffff", "51866fd5b85ecb8a" ],
	[ "0123456789abcdef", "1111111111111111", "61f9c3802281b096" ]
];
// Prints every entry of the archive named in argv[1] as path, offset, size.
const PYTHON_LISTING = [
	"import sys",
	"from core import sro_pk2",
	"sys.stdout.reconfigure(encoding='utf-8', newline='\\n')",
	"data = sro_pk2.map_archive(sys.argv[1])",
	"print('\\n'.join(f'{e.path}\\t{e.offset}\\t{e.size}' for e in sro_pk2.read_directory(data)))"
].join( "\n" );
const LISTING_BUFFER = 64 * 1024 * 1024;

/*
================
withArchive

bytes written to a temp file, opened with openArchive, then removed.
================
*/
function withArchive( bytes, run ) {
	const root = mkdtempSync( path.join( os.tmpdir(), "sro-pk2-" ) );
	const file = path.join( root, "Test.pk2" );
	writeFileSync( file, bytes );
	try {
		return run( file );
	} finally {
		rmSync( root, { recursive: true, force: true } );
	}
}

/*
================
readAll

{ stored path: payload text as hex } of an archive file.
================
*/
function readAll( file ) {
	const archive = openArchive( file );
	try {
		return Object.fromEntries( [ ...archive.files.values() ].map( entry => [
			entry.path,
			readPayload( archive, entry ).toString( "hex" )
		] ) );
	} finally {
		closeArchive( archive );
	}
}

test("the cipher meets Blowfish's published vectors", () => {
	for ( const [key, plain, expected] of BLOWFISH_VECTORS ) {
		const cipher = createCipher( Buffer.from( key, "hex" ) );
		assert.equal( encryptBlock( cipher, Buffer.from( plain, "hex" ) ).toString( "hex" ), expected );
	}
});

test("nested folders read with their original names, in directory order", () => {
	const entries = withArchive( sampleArchive(), readAll );
	assert.deepEqual( entries, {
		"Readme.TXT": Buffer.from( "hello" ).toString( "hex" ),
		"텍스쳐/검.ddj": "010203",
		"nested/deep.bin": Buffer.from( "deep bytes" ).toString( "hex" )
	} );
});

test("only ASCII letters fold", () => {
	assert.equal( foldAscii( "Dunhuang/돈황.OGG" ), "dunhuang/돈황.ogg" );
	assert.equal( foldAscii( "\xc5\xc0" ), "\xc5\xc0" );
});

test("two names that fold together are refused", () => {
	const builder = createArchiveBuilder();
	const root = builder.folder();
	const first = builder.addPayload( Buffer.from( "a" ) );
	const second = builder.addPayload( Buffer.from( "b" ) );
	builder.setRows( root, [ [ ENTRY_FILE, Buffer.from( "Same.txt" ), ...first ], [
		ENTRY_FILE,
		Buffer.from( "same.TXT" ),
		...second
	] ] );
	assert.throws( () => withArchive( builder.build(), readAll ), /duplicate/ );
});

test("a cyclic chain is refused", () => {
	const builder = createArchiveBuilder();
	const root = builder.folder( [ [ ENTRY_FILE, Buffer.from( "x" ), 0, 0 ] ] );
	assert.throws( () => withArchive( builder.build( new Map( [ [ root, root ] ] ) ), readAll ), /cyclic/ );
});

test("another signature is refused", () => {
	assert.throws( () => withArchive( Buffer.alloc( 4096 ), readAll ), /signature/ );
});

test("every entry of the original archives is the entry sro_pk2 reads", t => {
	const archives = GAME_ARCHIVES.map( name => path.join( gameRoot, `${name}.pk2` ) );
	if ( !archives.every( existsSync ) ) {
		t.skip( `no original archives in ${gameRoot}` );
		return;
	}
	const python = pythonExecutable();
	for ( const file of archives ) {
		const run = spawnSync( python.command, [ ...python.args, "-B", "-c", PYTHON_LISTING, file ], {
			encoding: "utf8",
			env: pythonEnvironment(),
			maxBuffer: LISTING_BUFFER,
			windowsHide: true
		} );
		assert.equal( run.status, 0, run.stderr );
		const archive = openArchive( file );
		const listed = [ ...archive.files.values() ].map( entry => `${entry.path}\t${entry.offset}\t${entry.size}` );
		closeArchive( archive );
		assert.deepEqual( listed, run.stdout.trimEnd().split( "\n" ), path.basename( file ) );
	}
});
