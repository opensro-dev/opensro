/*
===========================================================================

json-documents.test.mjs - a published JSON file many loads share is parsed once

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";

const { createJsonDocuments } = await import( "../../src/engine/foundation/assets/json-documents.ts" );

const PATH = "/assets/world/outdoor/object-resources.json";

/*
================
reader

A reader whose files the test answers by hand.
================
*/
function reader() {
	const asked = [];
	return {
		asked,
		read: path =>
			new Promise( ( resolve, reject ) => {
				asked.push( { path, answer: value => resolve( Buffer.from( JSON.stringify( value ) ) ), reject } );
			} )
	};
}

test("two loads that ask for one document share one read and one value", async () => {
	const document = createJsonDocuments(), walk = reader(), scene = reader();
	const first = document( PATH, walk.read ), second = document( PATH, scene.read );
	await new Promise( setImmediate );
	walk.asked[0].answer( { bsr: [] } );
	assert.equal( await first, await second );
	assert.equal( await document( PATH, scene.read ), await first );
	assert.deepEqual( [ walk.asked.length, scene.asked.length ], [ 1, 0 ] );
});

test("a cancelled load fails alone: the waiting one reads for itself", async () => {
	const document = createJsonDocuments(), walk = reader(), scene = reader();
	const first = document( PATH, walk.read ), second = document( PATH, scene.read );
	await new Promise( setImmediate );
	walk.asked[0].reject( new Error( "cancelled" ) );
	await assert.rejects( first, /cancelled/ );
	await new Promise( setImmediate );
	scene.asked[0].answer( { bsr: [ 1 ] } );
	assert.deepEqual( await second, { bsr: [ 1 ] } );
});

test("a reader that throws at the call does not block the next one", async () => {
	const document = createJsonDocuments(), scene = reader();
	await assert.rejects(
		document( PATH, () => {
			throw new Error( "no such path" );
		} ),
		/no such path/
	);
	const second = document( PATH, scene.read );
	await new Promise( setImmediate );
	scene.asked[0].answer( { bsr: [ 2 ] } );
	assert.deepEqual( await second, { bsr: [ 2 ] } );
});
