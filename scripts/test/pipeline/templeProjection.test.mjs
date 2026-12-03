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
import path from "node:path";

import { buildTempleProjection } from "../../build/server/buildServerGameDataBundle.mjs";
import { TEXTDATA_FOLDER } from "../../lib/gameTree.mjs";
import { withGameFiles } from "./gameFilesFixture.mjs";

const TRIGGERS = "temple-triggers.json";
const ATTENDANTS = "temple-attendants.json";

/*
================
withTextdata

A game tree whose textdata folder holds the named files, and a bundle
root beside it; check gets the bundle root and the files' folder on disk.
================
*/
async function withTextdata( files, check ) {
	const laid = Object.fromEntries(
		Object.entries( files ).map( ( [name, body] ) => [ `${TEXTDATA_FOLDER}/${name}`, body ] )
	);
	await withGameFiles( laid, ( { root, textdata } ) => check( path.join( root, "bundle" ), textdata ) );
}

test("a game root without the import adds no file to the projection", async () => {
	await withTextdata( {}, async ( bundle, textdata ) => {
		await buildTempleProjection( bundle );
		assert.equal( fs.existsSync( bundle ), false );
	} );
});

test("the staged files join the textdata byte for byte", async () => {
	const files = { [TRIGGERS]: '{"format":"t"}\n', [ATTENDANTS]: '{"format":"a"}\n' };
	await withTextdata( files, async ( bundle, textdata ) => {
		await buildTempleProjection( bundle );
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
			await assert.rejects( buildTempleProjection( bundle ), /Forgotten World/ );
		} );
	}
});
