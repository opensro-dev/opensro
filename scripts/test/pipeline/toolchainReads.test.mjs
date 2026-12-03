/*
===========================================================================

toolchainReads.test.mjs - a lane keys the Python toolchain its child ran under

A declared Python child (declaredPython.mjs) writes what its interpreter
and modules make of its inputs: a Pillow upgrade changes the bytes while
no file moves. The child's toolchain is therefore a read of every
enclosing scope ("toolchain:PIL,fontTools"), digested by the versions the
probe reports (readDigests.mjs toolchainReadDigest), and kept as it is
through action roots and replays like a game or setting read (#5431).
The probe is injected: no interpreter runs here.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";

import { discoveredName, TOOLCHAIN_ROOT } from "../../build/graph/action.mjs";
import { TOOLCHAIN_SEPARATOR, toolchainReadDigest } from "../../build/graph/readDigests.mjs";
import {
	GAME_READ,
	isNamedRead,
	noteToolchainRead,
	replayReads,
	SETTING_READ,
	TOOLCHAIN_READ,
	trackReads
} from "../../build/graph/reads.mjs";

// The modules a child declares, as the read names them.
const MODULES = [ "PIL", "fontTools" ];
const MODULE_LIST = MODULES.join( TOOLCHAIN_SEPARATOR );
// Two installs of the same modules, one Pillow apart.
const INSTALLED = "python 3.12.10; PIL 12.3.0; fontTools 4.60.1";
const UPGRADED = "python 3.12.10; PIL 12.4.0; fontTools 4.60.1";

/*
================
probeReporting

A toolchain probe that reports versions and records the module lists it
was asked for.
================
*/
function probeReporting( versions, asked = [] ) {
	return async modules => {
		asked.push( modules );
		return versions;
	};
}

test("a toolchain read is a read of every enclosing scope, named by its modules", async () => {
	const inner = { reads: undefined };
	const outer = await trackReads( async () => {
		inner.reads = (await trackReads( async () => noteToolchainRead( MODULE_LIST ), { complete: true } )).reads;
	}, { complete: true } );
	const read = TOOLCHAIN_READ + MODULE_LIST;
	assert.deepEqual( [ ...inner.reads ], [ read ] );
	assert.deepEqual( [ ...outer.reads ], [ read ] );
	assert.equal( outer.opaque, undefined );
});

test("a replayed toolchain read stays a toolchain read, not a file of that name", async () => {
	const read = TOOLCHAIN_READ + MODULE_LIST;
	const { reads } = await trackReads( async () => replayReads( [ read ] ), { complete: true } );
	assert.deepEqual( [ ...reads ], [ read ] );
});

test("the digest follows the versions: a Pillow upgrade moves it, the same install keeps it", async () => {
	const asked = [];
	const before = await toolchainReadDigest( MODULE_LIST, probeReporting( INSTALLED, asked ) );
	const again = await toolchainReadDigest( MODULE_LIST, probeReporting( INSTALLED, asked ) );
	const after = await toolchainReadDigest( MODULE_LIST, probeReporting( UPGRADED, asked ) );
	assert.equal( before, again );
	assert.notEqual( before, after );
	assert.deepEqual( asked[0], MODULES, "the probe is asked for the read's modules, in order" );
});

test("an empty module list keys the interpreter alone", async () => {
	const asked = [];
	await toolchainReadDigest( "", probeReporting( INSTALLED, asked ) );
	assert.deepEqual( asked, [ [] ] );
});

test("a toolchain read is named, and an action records it under the toolchain root", () => {
	const read = TOOLCHAIN_READ + MODULE_LIST;
	assert.ok( isNamedRead( read ) );
	assert.ok( isNamedRead( `${GAME_READ}Media/readme.txt` ) );
	assert.ok( isNamedRead( `${SETTING_READ}flag SRO_X` ) );
	assert.ok( !isNamedRead( "C:/game/Media.pk2" ), "a path is not a named read" );
	assert.deepEqual( discoveredName( { discoverRoots: {} }, read ), [ TOOLCHAIN_ROOT, MODULE_LIST ] );
});
