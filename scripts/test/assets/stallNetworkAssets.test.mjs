/*
===========================================================================

stallNetworkAssets.test.mjs - the stall network tables' publication

buildStallNetworkAssets copies fmncategorytreedata.txt and
fmntidgroupmapdata.txt byte for byte (they are UTF-16 text) and skips a
missing one.

===========================================================================
*/

import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { withGameFiles } from "../pipeline/gameFilesFixture.mjs";
import { buildStallNetworkAssets } from "../../build/data/buildStallNetworkAssets.mjs";

/*
================
withTemporaryRoots

The build's game tree over an empty textdata folder (sourceRoot, on
disk, for the test's tables) and a temp publish root.
================
*/
async function withTemporaryRoots( run ) {
	await withGameFiles(
		{},
		( { root, textdata } ) => run( { sourceRoot: textdata, targetRoot: path.join( root, "client-public" ) } )
	);
}

test("both tables are published byte for byte; a missing one is skipped", async () => {
	await withTemporaryRoots( async ( roots ) => {
		const tree = Buffer.from( "﻿1\tWK_ETC\tUIIT_CTL_WK_ETC\txxx\t0\t0\r\n", "utf16le" );
		await writeFile( path.join( roots.sourceRoot, "fmncategorytreedata.txt" ), tree );
		const result = await buildStallNetworkAssets( { targetRoot: roots.targetRoot } );
		assert.deepEqual( result, { written: 1, bytes: tree.length } );
		const published = await readFile(
			path.join( roots.targetRoot, "assets", "textdata", "fmncategorytreedata.txt" )
		);
		assert.deepEqual( published, tree );
		await assert.rejects(
			readFile( path.join( roots.targetRoot, "assets", "textdata", "fmntidgroupmapdata.txt" ) ),
			{ code: "ENOENT" }
		);
	} );
});
