/*
===========================================================================

tooltipStream.test.mjs - release catalogue transfer contract

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { tooltipStream } from "../../build/catalogue/tooltipStream.mjs";

test("only complete item shards go to the archive transfer file", t => {
	const root = mkdtempSync( path.join( os.tmpdir(), "sro-tooltip-" ) );
	t.after( () => rmSync( root, { recursive: true, force: true } ) );
	const out = path.join( root, "freeze" ), dir = path.join( out, "tooltip" );
	mkdirSync( path.join( dir, "items" ), { recursive: true } );
	const stream = tooltipStream( root, out, "freeze" );
	const item = '{"name":"?"}\n';
	stream.write( path.join( dir, "items", "7.json" ), item );
	stream.write( path.join( dir, "golden.json" ), "{}" );
	assert.equal( readFileSync( path.join( dir, "golden.json" ), "utf8" ), "{}" );
	assert.deepEqual( readdirSync( path.join( dir, "items" ) ), [] );
	assert.throws( () => stream.finish( 2 ), /Incomplete/ );
	stream.finish( 1 );
	assert.deepEqual( JSON.parse( readFileSync( path.join( root, "tooltip-items.json" ), "utf8" ) ), {
		release: "freeze",
		count: 1,
		items: [ [ "7.json", item ] ]
	} );
});
