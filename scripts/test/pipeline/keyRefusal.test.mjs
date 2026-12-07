/*
===========================================================================

keyRefusal.test.mjs - a key part that stands in for content is refused

The shared refusal (scripts/build/shared/keyRefusal.mjs, #5569): every
key builder composes its parts through it, and a part that is an
absolute path, a commit id or the digest of a whole shared table is
refused with the builder's name. Content digests, relative names and
the trees' own relative ids stay lawful parts.

Temp trees only; the shared tables are read, never written.

===========================================================================
*/
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { refuseKeyPart, refuseSharedTable } from "../../build/shared/keyRefusal.mjs";
import { rebuildRoot } from "../../build/world/paths.mjs";

const sha256 = async ( file ) => createHash( "sha256" ).update( await readFile( file ) ).digest( "hex" );

test("an absolute path part is refused with the builder's name", () => {
	for ( const part of [ "C:\\Users\\builder\\tree", "D:/builds/tree", "/home/builder/tree", "\\\\share\\tree" ] ) {
		assert.throws( () => refuseKeyPart( "a builder", part ), /a builder: key part refused - an absolute path/ );
	}
	// A stand-in inside a composed part (a file-set row) is refused too.
	assert.throws(
		() => refuseKeyPart( "a builder", "C:\\tree\\file.bin\0" + "0".repeat( 64 ) ),
		/a builder: key part refused - an absolute path/
	);
	assert.throws(
		() => refuseKeyPart( "a builder", "game:Data/res/a.bsr\n/tmp/tree/file.bin" ),
		/a builder: key part refused - an absolute path/
	);
});

test("a commit id part is refused; a content digest is not", () => {
	assert.throws(
		() => refuseKeyPart( "a builder", "0123456789abcdef0123456789abcdef01234567" ),
		/a builder: key part refused - a commit id/
	);
	assert.doesNotThrow( () => refuseKeyPart( "a builder", "0".repeat( 64 ) ), "a sha256 keys content" );
});

test("the whole shared tables are refused, by digest and by file", async () => {
	for ( const name of [ "build-settings.json", "published-identities.json" ] ) {
		const file = path.join( rebuildRoot, "scripts", "data", name );
		const digest = await sha256( file );
		assert.throws( () => refuseKeyPart( "a builder", digest ), new RegExp( `whole ${name}` ) );
		assert.throws( () => refuseSharedTable( "a builder", file ), new RegExp( `whole ${name}` ) );
	}
});

test("content-shaped parts pass: relative names, tree ids and digests", () => {
	const lawful = [
		"",
		"rosters-a",
		"Media_extracted/server_dep",
		"game:Data/res/object.bsr",
		"generated:assets/images/a.dds",
		"~/tests/a.test.mjs",
		"@generated/intermediate/a.json",
		"pin:" + "0".repeat( 64 ),
		"(set)",
		"missing"
	];
	for ( const part of lawful ) assert.doesNotThrow( () => refuseKeyPart( "a builder", part ), part );
	assert.doesNotThrow( () =>
		refuseSharedTable( "a builder", path.join( rebuildRoot, "scripts", "data", "input-sets.json" ) )
	);
});
