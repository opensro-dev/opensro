/*
===========================================================================

fortressFlagRoster.test.mjs - the force_addobject.txt rows the bake places

Client_SpawnWorldEnvironmentObjects (client 7D5360) adds every row; the
roster asks the NPC bake for each named BSR once and carries its rows.
Fixture tables only, laid in the test's game tree.

===========================================================================
*/

import assert from "node:assert/strict";
import test from "node:test";
import { TEXTDATA_FOLDER } from "../../lib/gameTree.mjs";
import { FORTRESS_FLAG_KIND, loadFortressFlagRoster } from "../../build/char/fortressFlagRoster.mjs";
import { useGameFiles } from "./gameFilesFixture.mjs";

// The UTF-16LE byte-order mark the native tables open with.
const BYTE_ORDER_MARK = 0xfeff;
const FLAG = "res\\artifact\\guild\\flag\\fortress_flag.bsr";

/*
================
fixtureTextdata
================
*/
function fixtureTextdata( t, rows ) {
	const header = "// service, bsr, region, pos, rotate, type, guild/union, codename";
	const text = String.fromCharCode( BYTE_ORDER_MARK ) +
		[ header, ...rows.map( row => row.join( "\t" ) ) ].join( "\r\n" ) + "\r\n";
	useGameFiles( t, { [`${TEXTDATA_FOLDER}/force_addobject.txt`]: Buffer.from( text, "utf16le" ) } );
}

test("in-service rows place one BSR with every row's region, position, yaw and key fields", ( t ) => {
	fixtureTextdata( t, [
		[ "1", FLAG, "168", "96", "800", "218", "1620", "0", "0", "0", "FORTRESS_JANGAN", "", "// guild" ],
		[ "0", FLAG, "168", "96", "900", "218", "1620", "0", "0", "0", "FORTRESS_JANGAN" ],
		[ "1", FLAG, "169", "97", "1720", "218", "1660", "1.5707959", "0", "1", "FORTRESS_JANGAN", "// union" ]
	] );
	const roster = loadFortressFlagRoster();
	assert.equal( roster.length, 1 );
	assert.equal( roster[0].bsrPath, "res/artifact/guild/flag/fortress_flag.bsr" );
	assert.equal( roster[0].kind, FORTRESS_FLAG_KIND );
	assert.deepEqual( roster[0].fields.placements, [
		{ regionId: (96 << 8) | 168, x: 800, y: 218, z: 1620, yaw: 0, type: 0, union: 0, fortress: "FORTRESS_JANGAN" },
		{
			regionId: (97 << 8) | 169,
			x: 1720,
			y: 218,
			z: 1660,
			yaw: 1.5707959,
			type: 0,
			union: 1,
			fortress: "FORTRESS_JANGAN"
		}
	] );
});

test("a region byte out of range fails the bake", ( t ) => {
	fixtureTextdata( t, [ [ "1", FLAG, "256", "96", "800", "218", "1620", "0", "0", "0", "FORTRESS_JANGAN" ] ] );
	assert.throws( () => loadFortressFlagRoster(), /row 1: 256/ );
});
