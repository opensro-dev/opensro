/*
===========================================================================

uiLayoutTokens.test.mjs - the native UI cookbook's counting script

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { buttonRows, count, readControls, table } from "../../analysis/uiLayoutTokens.mjs";

/*
================
button
================
*/
function button( width, picture = "interface/ifcommon/com_button.ddj" ) {
	return { type: "CIFButton", rect: { width, height: 24 }, ddj: { sourcePath: picture } };
}

/*
================
readFixture

The controls of layouts, written as a published layout file each.
================
*/
function readFixture( layouts ) {
	const folder = mkdtempSync( path.join( os.tmpdir(), "ui-layouts-" ) );
	try {
		for ( const [name, nodes] of Object.entries( layouts ) ) {
			const twice = { controlsById: { 1: nodes[0] }, controlsByName: { A: nodes[0] } };
			writeFileSync(
				path.join( folder, `${name}.json` ),
				JSON.stringify( { ...twice, sections: [ { nodes } ] } )
			);
		}
		return readControls( folder );
	} finally {
		rmSync( folder, { recursive: true } );
	}
}

test("a control listed by section, id and name is counted once", () => {
	const controls = readFixture( { iftest: [ button( 76 ) ], ifother: [ button( 0 ), button( 0 ) ] } );
	assert.equal( controls.length, 3 );
	assert.deepEqual( count( controls, control => control.type ), [ [ "CIFButton", 3, 2 ] ] );
});

test("a button picture lists its sizes, most used first", () => {
	const controls = readFixture( {
		iftest: [ button( 76 ), button( 0 ), button( 0 ), { ...button( 9 ), ddj: undefined } ]
	} );
	assert.deepEqual( buttonRows( controls ), [ [ "`ifcommon/com_button.ddj`: 0x24 (2), 76x24 (1)", 3, 1 ] ] );
});

test("a long table sums its last rows", () => {
	const rows = Array.from( { length: 14 }, ( _, index ) => [ `row${index}`, 14 - index, 1 ] );
	assert.match( table( "Title", "Name", rows ), /\| 2 more \| 3 \| \|\n$/ );
});
