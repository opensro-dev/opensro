/*
===========================================================================

treeIdentity.test.mjs - each root's identity owner, on synthetic trees

Temp trees stand in for the checkout (a fresh git repository), the
variant tree (settled by the real variant_settle.py, with a stamp) and the public
tree (a publication ledger folder, a pack manifest and packs). No game
data and no build: each case runs in milliseconds.

The rules under test: an mtime alone never moves a source; a byte change
moves only that file's line; an incomplete or foreign record is never
taken for a complete one (the caller walks instead); a missing,
truncated or unfinished output moves the public identity.

===========================================================================
*/
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, truncate, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runPython } from "../../build/shared/pythonRun.mjs";
import {
	forgetGitState,
	gitRootLines,
	gitWorkTreeIdentity,
	producedTreeLines,
	publishedTreeLines
} from "../../build/shared/treeIdentity.mjs";

const SCRIPTS_ROOT = fileURLToPath( new URL( "../../", import.meta.url ) );

/*
================
tempRoot
================
*/
async function tempRoot( t, name ) {
	const root = await mkdtemp( path.join( os.tmpdir(), `sro-tree-identity-${name}-` ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	return root;
}

/*
================
gitFixture

A repository with src/a.txt, src/b.txt and other/c.txt committed.
================
*/
async function gitFixture( t ) {
	const root = await tempRoot( t, "git" );
	const git = ( ...args ) => execFileSync( "git", [ "-C", root, ...args ], { stdio: "pipe" } );
	git( "init", "-q" );
	git( "config", "user.email", "fixture@example.invalid" );
	git( "config", "user.name", "fixture" );
	git( "config", "core.autocrlf", "false" );
	await mkdir( path.join( root, "src" ) );
	await mkdir( path.join( root, "other" ) );
	await writeFile( path.join( root, "src", "a.txt" ), "alpha" );
	await writeFile( path.join( root, "src", "b.txt" ), "beta" );
	await writeFile( path.join( root, "other", "c.txt" ), "gamma" );
	git( "add", "." );
	git( "commit", "-q", "-m", "fixture" );
	forgetGitState();
	return { root, src: { label: "src", absolutePath: path.join( root, "src" ), source: true } };
}

/*
================
lines

A root's lines after the work tree changed: the git state is per process.
================
*/
async function lines( root ) {
	forgetGitState();
	return gitRootLines( root );
}

test("a clean source root is its blob ids, and an mtime does not move it", async t => {
	const { root, src } = await gitFixture( t );
	const before = await lines( src );
	assert.equal( before.length, 2 );
	assert.ok( before.every( line => line.includes( "|git|" ) ) );
	const later = new Date( Date.now() + 120000 );
	await utimes( path.join( root, "src", "a.txt" ), later, later );
	assert.deepEqual( await lines( src ), before );
});

test("one changed file moves only its own line", async t => {
	const { root, src } = await gitFixture( t );
	const before = await lines( src );
	await writeFile( path.join( root, "src", "a.txt" ), "alphA" );
	const after = await lines( src );
	const moved = after.filter( line => !before.includes( line ) );
	assert.equal( moved.length, 1 );
	assert.match( moved[0], /^src\/a\.txt\|dirty\|[0-9a-f]{64}$/ );
	assert.ok( after.includes( before.find( line => line.startsWith( "src/b.txt" ) ) ) );
});

test("an untracked file joins its root and a deleted one is named absent", async t => {
	const { root, src } = await gitFixture( t );
	await mkdir( path.join( root, "src", "new" ) );
	await writeFile( path.join( root, "src", "new", "d.txt" ), "delta" );
	await rm( path.join( root, "src", "b.txt" ) );
	const after = await lines( src );
	assert.ok( after.some( line => /^src\/new\/d\.txt\|dirty\|/.test( line ) ) );
	assert.ok( after.includes( "src/b.txt|<absent>" ) );
});

test("a change in another root does not move this one, and moves the work tree", async t => {
	const { root, src } = await gitFixture( t );
	const before = await lines( src );
	const tree = await gitWorkTreeIdentity( root );
	await writeFile( path.join( root, "other", "c.txt" ), "gammA" );
	assert.deepEqual( await lines( src ), before );
	forgetGitState();
	assert.notEqual( await gitWorkTreeIdentity( root ), tree );
});

test("a root outside any work tree answers null (the caller walks it)", async t => {
	const root = await tempRoot( t, "nogit" );
	await writeFile( path.join( root, "x.txt" ), "x" );
	forgetGitState();
	assert.equal( await gitRootLines( { label: "x", absolutePath: path.join( root, "x.txt" ), source: true } ), null );
});

/*
================
settle

Runs the producer itself (variant_settle.settle) over a variant root:
the identity is read from what the real settle commits, not from a
hand-written stand-in. changed undefined is a full settle.
================
*/
async function settle( root, changed = undefined ) {
	const code = [
		"import sys, json",
		`sys.path.insert(0, ${JSON.stringify( SCRIPTS_ROOT )})`,
		"from pathlib import Path",
		"from variant import variant_settle",
		`changed = ${changed === undefined ? "None" : JSON.stringify( changed )}`,
		`print(json.dumps(variant_settle.settle(Path(${JSON.stringify( root )}), 2, changed=changed)))`
	].join( "\n" );
	const { stdout } = await runPython( [ "-c", code ], { task: "treeIdentity test settle" } );
	return JSON.parse( stdout.trim().split( "\n" ).pop() );
}

/*
================
variantFixture

A variant root: extracted/Data/a and extracted/Data/b with one file each,
settled by the producer, and the finished build's stamp in .state.
================
*/
async function variantFixture( t ) {
	const root = await tempRoot( t, "variant" );
	const a = path.join( root, "extracted", "Data", "a", "one.bin" );
	const b = path.join( root, "extracted", "Data", "b", "two.bin" );
	await mkdir( path.dirname( a ), { recursive: true } );
	await mkdir( path.dirname( b ), { recursive: true } );
	await writeFile( a, "one" );
	await writeFile( b, "two" );
	await settle( root );
	const stampPath = path.join( root, ".state", "variant-stamp.json" );
	await writeFile( stampPath, JSON.stringify( { format: "sro-variant-stamp", inputs: { code: "1" }, version: 1 } ) );
	const extracted = { label: "extracted", absolutePath: path.join( root, "extracted" ) };
	return { root, a, b, stampPath, extracted };
}

test("a settled tree is its producer's folder digests, and no file is read", async t => {
	const { extracted } = await variantFixture( t );
	const lines = await producedTreeLines( extracted );
	assert.equal( lines.length, 3 );
	assert.match( lines[0], /^extracted\/Data\/a\|1\|[0-9a-f]{64}$/ );
	assert.match( lines[1], /^extracted\/Data\/b\|1\|[0-9a-f]{64}$/ );
	// The asset build's own folder beside the content, absent until it runs.
	assert.equal( lines[2], "extracted/VsroOptionalTeleport_extracted|<absent>" );
});

test("the stamp gates the record but is not its content", async t => {
	const { stampPath, extracted } = await variantFixture( t );
	const before = await producedTreeLines( extracted );
	await writeFile( stampPath, JSON.stringify( { format: "sro-variant-stamp", inputs: { code: "2" }, version: 1 } ) );
	assert.deepEqual( await producedTreeLines( extracted ), before, "new build inputs, same bytes" );
	await writeFile( stampPath, JSON.stringify( { format: "other" } ) );
	assert.equal( await producedTreeLines( extracted ), null, "a foreign stamp" );
	await rm( stampPath );
	assert.equal( await producedTreeLines( extracted ), null, "no stamp: an unfinished build" );
});

test("one changed file moves only its folder's line, after the producer commits it", async t => {
	const { root, a, extracted } = await variantFixture( t );
	const before = await producedTreeLines( extracted );
	await writeFile( a, "one, changed" );
	const counts = await settle( root, [ "extracted/Data/a/one.bin" ] );
	assert.equal( counts.folders, 1 );
	const after = await producedTreeLines( extracted );
	assert.notEqual( after[0], before[0] );
	assert.equal( after[1], before[1], "the other folder's identity holds" );
});

test("a file added or deleted behind the producer's back is never covered by its record", async t => {
	const { a, b, extracted } = await variantFixture( t );
	await writeFile( path.join( path.dirname( b ), "three.bin" ), "three" );
	assert.equal( await producedTreeLines( extracted ), null, "an added file" );
	await rm( path.join( path.dirname( b ), "three.bin" ) );
	await rm( a );
	assert.equal( await producedTreeLines( extracted ), null, "a deleted file" );
});

test("a foreign, torn or empty index is no identity", async t => {
	const { root, extracted } = await variantFixture( t );
	const index = path.join( root, ".state", "variant-content", "index.json" );
	await writeFile( index, "{ torn" );
	assert.equal( await producedTreeLines( extracted ), null, "a torn index" );
	await writeFile( index, JSON.stringify( { format: "sro-variant-content", version: 2, index: {} } ) );
	assert.equal( await producedTreeLines( extracted ), null, "a shard, not the index" );
	await writeFile(
		index,
		JSON.stringify( {
			format: "sro-variant-content-index",
			version: 2,
			index: { groups: {}, directories: {}, top: [] }
		} )
	);
	assert.equal( await producedTreeLines( extracted ), null, "an empty record" );
});

/*
================
publicFixture

A public tree (assets/ with one folder, a manifest and two packs) and its
publication ledger folder with one owner record.
================
*/
async function publicFixture( t ) {
	const root = await tempRoot( t, "public" );
	const publicRoot = path.join( root, "client-public" ), assetsRoot = path.join( publicRoot, "assets" );
	const ledgerRoot = path.join( root, "publication-ledger" );
	await mkdir( path.join( assetsRoot, "packs" ), { recursive: true } );
	await mkdir( path.join( assetsRoot, "images" ) );
	await mkdir( ledgerRoot );
	await writeFile( path.join( assetsRoot, "manifest.json" ), '{"files":2}' );
	await writeFile( path.join( assetsRoot, "packs", "a-001.bin" ), "pack-a" );
	await writeFile( path.join( assetsRoot, "packs", "b-001.bin" ), "pack-b" );
	await writeFile( path.join( ledgerRoot, "resource-build.json" ), '{"digests":{}}' );
	const identity = () =>
		publishedTreeLines( { label: "public", absolutePath: publicRoot }, { ledgerRoot, assetsRoot } );
	return { assetsRoot, ledgerRoot, identity };
}

test("the public identity moves on a committed record, an unfinished owner or the manifest", async t => {
	const { assetsRoot, ledgerRoot, identity } = await publicFixture( t );
	const before = await identity();
	assert.deepEqual( await identity(), before );
	await writeFile( path.join( ledgerRoot, "resource-build.json" ), '{"digests":{"/assets/x":1}}' );
	const committed = await identity();
	assert.notDeepEqual( committed, before, "a new commit" );
	await writeFile( path.join( ledgerRoot, "outdoor-world.dirty" ), "" );
	assert.notDeepEqual( await identity(), committed, "an unfinished publication" );
	await rm( path.join( ledgerRoot, "outdoor-world.dirty" ) );
	await writeFile( path.join( assetsRoot, "manifest.json" ), '{"files":3}' );
	assert.notDeepEqual( await identity(), committed, "a new manifest" );
});

test("a missing or truncated pack, or a rebuilt folder, is not the same public tree", async t => {
	const { assetsRoot, identity } = await publicFixture( t );
	const before = await identity();
	await truncate( path.join( assetsRoot, "packs", "a-001.bin" ), 2 );
	const truncated = await identity();
	assert.notDeepEqual( truncated, before, "a truncated pack" );
	await rm( path.join( assetsRoot, "packs", "a-001.bin" ) );
	assert.notDeepEqual( await identity(), truncated, "a missing pack" );
	const withoutPack = await identity();
	await rm( path.join( assetsRoot, "images" ), { recursive: true } );
	// Windows reuses a name's birth time for a few seconds (file tunnelling);
	// the inode moves either way.
	await mkdir( path.join( assetsRoot, "images" ) );
	assert.notDeepEqual( await identity(), withoutPack, "a wiped and recreated folder" );
});
