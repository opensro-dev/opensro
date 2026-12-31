/*
===========================================================================

port-copy.test.mjs - tests for port-copy.ts

Each window keeps its words in its own table and portCopy reads them all,
so a key two tables define would silently lose one of its texts. Loads the
TypeScript sources through the shared native loader.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createPortCopy, portCopyTables } = await import( "../../src/engine/foundation/ui/port-copy.ts" );
const portCopy = createPortCopy();

test("no key is in two tables, and every row answers its text", () => {
	const seen = new Set();
	for ( const [key, text] of portCopyTables().flatMap( table => Object.entries( table ) ) ) {
		assert.ok( !seen.has( key ), key + " is defined twice" );
		seen.add( key );
		assert.notEqual( text, "", key );
		assert.equal( portCopy( key ), text, key );
	}
});

test("a shop tab and a caravan line answer beside the tables", () => {
	assert.equal( portCopy( "UIIT_PORT_ALCHEMY_D10_STONES" ), "10th degree" );
	assert.equal( portCopy( "UIIT_PORT_CARAVAN:Kwan is on the road." ), "Kwan is on the road." );
});

test("any other key falls through to the text tables", () => {
	for ( const key of [ "", "UIIT_CTL_CANCEL", "UIIT_PORT_SOOK_STAGE_6", "toString", "__proto__" ] ) {
		assert.equal( portCopy( key ), "", key );
	}
});
