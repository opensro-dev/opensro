/*
===========================================================================

beta-pack-links.test.mjs - an unchanged pack is linked into the package, not copied

The beta package used to write every pack's payload out again beside the
packs it was read from (2026-12-02: 4.46 GB twice in one staging). A
payload that is its pack byte for byte is now a hard link to the pack;
a changed payload is still written as its own file.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/*
================
scratch
================
*/
async function scratch( t ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "beta-pack-links-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	return root;
}

test("a payload equal to its pack names the pack; a changed one names nothing", async () => {
	const { unchangedPack } = await import( "../../tools/beta/build.mjs" );
	const pack = Buffer.from( "pack bytes" );
	assert.equal( unchangedPack( pack, pack, "/packs/a.bin" ), "/packs/a.bin" );
	assert.equal( unchangedPack( Buffer.from( "pack bytes" ), pack, "/packs/a.bin" ), "/packs/a.bin" );
	assert.equal( unchangedPack( Buffer.from( "projected" ), pack, "/packs/a.bin" ), null );
});

test("an unchanged pack becomes one file with the package's payload", async ( t ) => {
	const { linkOrWrite } = await import( "../../tools/beta/build.mjs" );
	const root = await scratch( t );
	const packFile = path.join( root, "client-public", "assets", "packs", "world-001-abc.bin" );
	await mkdir( path.dirname( packFile ), { recursive: true } );
	const bytes = Buffer.from( "pack bytes" );
	await writeFile( packFile, bytes );
	const payload = path.join( root, "package", "payload", "abc.bin" );
	await linkOrWrite( payload, bytes, packFile );
	assert.equal( (await stat( payload )).ino, (await stat( packFile )).ino, "one file, not a copy" );
	assert.deepEqual( await readFile( payload ), bytes );
	await assert.rejects( linkOrWrite( payload, bytes, packFile ), { code: "EEXIST" }, "never over an existing file" );
});
