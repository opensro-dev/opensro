/*
===========================================================================

outdoorRegenerationProof.test.mjs - a kept output is made again only when the code moved

The outdoor builder holds each kept output to its record by generating a
sample again (#5111). That ran on every build and took a warm pass from
1.5 s to 5.9 s (#5184). These tests pin the proof that replaced it: a
check that passed is not run again while the program and the records
stand, and it does run again when the program moves, when a record
moves, and after a check that failed. They also pin the program's stat
list: the code closure is walked once and stands until a listed file
changes.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
	commitProof,
	currentProgram,
	holdKeptToItsCode,
	proofKey,
	proveMade
} from "../../build/world/outdoorRegenerationProof.mjs";

// Two programs and two states of one record.
const PROGRAM_A = "program-a";
const PROGRAM_B = "program-b";
const RECORD = [ "render-assets", "builder", "inputs", "output-1" ];
const RECORD_REBUILT = [ "render-assets", "builder", "inputs", "output-2" ];
const KIND = "render-assets";
const OTHER_KIND = "object-index";
// A time safely apart from a fresh file's, for a touched source.
const LATER = new Date( "2030-01-01T00:00:00Z" );

/*
================
recordsRoot

A records root of the test's own, removed when it ends.
================
*/
async function recordsRoot( t ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-regeneration-proof-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	return root;
}

/*
================
countedCheck

A regeneration check that counts its runs and fails while failing.fails
is set.
================
*/
function countedCheck( failing = { fails: false } ) {
	const check = { runs: 0 };
	check.regenerate = async () => {
		check.runs += 1;
		if ( failing.fails ) throw new Error( "the kept output is not what this code generates" );
	};
	return check;
}

/*
================
hold

holdKeptToItsCode for one kind under a named program.
================
*/
function hold( root, check, programHash, parts, kind = KIND ) {
	return holdKeptToItsCode( { recordsRoot: root, kind, parts, regenerate: check.regenerate, programHash } );
}

/*
================
sourceProgram

A builder program of two source files in a folder of the test's, as
currentProgram takes it: its walks are counted in walks.count and
answered with walks.hash.
================
*/
async function sourceProgram( sources, walks ) {
	await mkdir( sources );
	const entry = path.join( sources, "entry.mjs" ), helper = path.join( sources, "helper.mjs" );
	await writeFile( entry, "entry" );
	await writeFile( helper, "helper" );
	const hash = async () => {
		walks.count += 1;
		return walks.hash;
	};
	return { entry, helper, root: sources, walk: { closure: async () => [ entry, helper ], hash } };
}

test("a check that passed is not run again while the program and the record stand", async t => {
	const root = await recordsRoot( t );
	const check = countedCheck();
	assert.equal( await hold( root, check, PROGRAM_A, RECORD ), true, "no proof yet: the check runs" );
	assert.equal( await hold( root, check, PROGRAM_A, RECORD ), false, "proven: nothing is generated" );
	assert.equal( await hold( root, check, PROGRAM_A, RECORD ), false );
	assert.equal( check.runs, 1 );
});

test("a moved program or a moved record is checked again", async t => {
	const root = await recordsRoot( t );
	const check = countedCheck();
	await hold( root, check, PROGRAM_A, RECORD );
	assert.equal( await hold( root, check, PROGRAM_B, RECORD ), true, "code changed: the claim is tested again" );
	assert.equal( await hold( root, check, PROGRAM_B, RECORD_REBUILT ), true, "another checkout rebuilt the output" );
	assert.equal( await hold( root, check, PROGRAM_B, RECORD_REBUILT ), false );
	assert.equal( check.runs, 3 );
});

test("a check that failed leaves no proof", async t => {
	const root = await recordsRoot( t );
	const failing = { fails: true };
	const check = countedCheck( failing );
	await assert.rejects( hold( root, check, PROGRAM_A, RECORD ), /not what this code generates/ );
	await assert.rejects( hold( root, check, PROGRAM_A, RECORD ), /not what this code generates/ );
	failing.fails = false;
	assert.equal( await hold( root, check, PROGRAM_A, RECORD ), true, "still unproven after two failures" );
	assert.equal( check.runs, 3 );
});

test("what a run built is proven without a check, for that program only", async t => {
	const root = await recordsRoot( t );
	const check = countedCheck();
	await proveMade( { recordsRoot: root, kind: KIND, parts: RECORD, programHash: PROGRAM_A } );
	assert.equal(
		await hold( root, check, PROGRAM_A, RECORD ),
		false,
		"the program that built it need not rebuild it"
	);
	assert.equal( await hold( root, check, PROGRAM_B, RECORD ), true, "another program must" );
});

test("proofs of two kinds committed together both stand", async t => {
	// The two shared stores finish together; one write must not lose the other's.
	const root = await recordsRoot( t );
	await Promise.all( [
		commitProof( root, KIND, proofKey( PROGRAM_A, RECORD ) ),
		commitProof( root, OTHER_KIND, proofKey( PROGRAM_A, RECORD_REBUILT ) )
	] );
	const check = countedCheck();
	assert.equal( await hold( root, check, PROGRAM_A, RECORD ), false );
	assert.equal( await hold( root, check, PROGRAM_A, RECORD_REBUILT, OTHER_KIND ), false );
	assert.equal( check.runs, 0 );
});

test("the program is walked once and stands until a listed file changes", async t => {
	const root = await recordsRoot( t );
	const walks = { count: 0, hash: PROGRAM_A };
	const program = await sourceProgram( path.join( root, "sources" ), walks );
	assert.equal( await currentProgram( root, program ), PROGRAM_A );
	assert.equal( await currentProgram( root, program ), PROGRAM_A );
	assert.equal( walks.count, 1, "the kept list answered the second ask" );
	walks.hash = PROGRAM_B;
	await utimes( program.helper, LATER, LATER );
	assert.equal( await currentProgram( root, program ), PROGRAM_B, "a touched file is a walk" );
	assert.equal( await currentProgram( root, program ), PROGRAM_B );
	assert.equal( walks.count, 2 );
	await rm( program.helper );
	await currentProgram( root, program );
	assert.equal( walks.count, 3, "a listed file that is gone is a walk" );
});

test("another checkout's stat list is not this one's, and its proofs are", async t => {
	const root = await recordsRoot( t );
	const walks = { count: 0, hash: PROGRAM_A };
	const one = await sourceProgram( path.join( root, "first" ), walks );
	const two = await sourceProgram( path.join( root, "second" ), walks );
	await currentProgram( root, one );
	await currentProgram( root, two );
	assert.equal( walks.count, 2, "each checkout walks its own files" );
	const check = countedCheck();
	await hold( root, check, await currentProgram( root, two ), RECORD );
	assert.equal(
		await hold( root, check, await currentProgram( root, one ), RECORD ),
		false,
		"same code, same proof"
	);
	assert.equal( check.runs, 1 );
});
