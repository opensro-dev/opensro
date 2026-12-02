/*
===========================================================================

templeProjection.test.mjs - the server projection's Forgotten World files

The trigger import stages temple-triggers.json and temple-attendants.json
beside the textdata. They join the server textdata byte for byte; a game
root without the import projects nothing, and one file without the other
is refused. Synthetic files; no game data is read.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { buildTempleProjection } from "../../build/server/buildServerGameDataBundle.mjs";

const TRIGGERS = "temple-triggers.json";
const ATTENDANTS = "temple-attendants.json";

/*
================
withTextdata

A temporary textdata root holding the named files, and a bundle root beside it.
================
*/
async function withTextdata( files, check ) {
	const root = fs.mkdtempSync( path.join( os.tmpdir(), "temple-projection-" ) );
	try {
		const textdata = path.join( root, "textdata" );
		fs.mkdirSync( textdata );
		for ( const [name, body] of Object.entries( files ) ) {
			fs.writeFileSync( path.join( textdata, name ), body );
		}
		await check( path.join( root, "bundle" ), textdata );
	} finally {
		fs.rmSync( root, { recursive: true, force: true } );
	}
}

test("a game root without the import adds no file to the projection", async () => {
	await withTextdata( {}, async ( bundle, textdata ) => {
		await buildTempleProjection( bundle, textdata );
		assert.equal( fs.existsSync( bundle ), false );
	} );
});

test("the staged files join the textdata byte for byte", async () => {
	const files = { [TRIGGERS]: '{"format":"t"}\n', [ATTENDANTS]: '{"format":"a"}\n' };
	await withTextdata( files, async ( bundle, textdata ) => {
		await buildTempleProjection( bundle, textdata );
		for ( const name of [ TRIGGERS, ATTENDANTS ] ) {
			assert.deepEqual(
				fs.readFileSync( path.join( bundle, "textdata", name ) ),
				fs.readFileSync( path.join( textdata, name ) )
			);
		}
	} );
});

test("one staged file without the other is refused", async () => {
	for ( const name of [ TRIGGERS, ATTENDANTS ] ) {
		await withTextdata( { [name]: "{}" }, async ( bundle, textdata ) => {
			await assert.rejects( buildTempleProjection( bundle, textdata ), /Forgotten World/ );
		} );
	}
});
