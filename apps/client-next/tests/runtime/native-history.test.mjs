/*
===========================================================================
native-history.test.mjs - the live tail and the offline replay drain
===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createPresentation } = await import( "../../src/engine/runtime/presentation/presentation.ts" );

function movement( n, bytes = 20 ) {
	const payload = new Uint8Array( bytes );
	new DataView( payload.buffer ).setUint32( 0, n, true );
	return { kind: /** @type {const} */ ("native"), opcode: 0xb738, payload };
}

test("unobserved movement diagnostics cannot end a session or evict gameplay", () => {
	const live = createPresentation( true, "recent" );
	for ( let sequence = 1; sequence <= 1000; sequence++ ) {
		const events = Array.from( { length: 100 }, ( _, i ) => movement( (sequence - 1) * 100 + i ) );
		live.apply( { sequence, events: [ ...events, { kind: "bootstrap", value: sequence } ] } );
	}
	assert.deepEqual( live.nativeHistory(), {
		retained: 256,
		bytes: 5120,
		retired: 99744,
		opcodes: { [0xb738]: 99744 }
	} );
	assert.equal( live.bootstrap(), 1000 );
	const tail = live.takeNative();
	assert.equal( new DataView( tail[0].payload.buffer ).getUint32( 0, true ), 99744 );
	assert.equal( new DataView( tail[255].payload.buffer ).getUint32( 0, true ), 99999 );
	assert.equal( live.nativeHistory().bytes, 0 );
	assert.deepEqual( live.takeNative(), [] );
});

test("byte bound, failed batch, epoch reset and offline captures remain independent", () => {
	const live = createPresentation( true, "recent" ), capture = createPresentation();
	const rows = Array.from( { length: 300 }, ( _, i ) => movement( i, 2048 ) );
	live.apply( { sequence: 1, events: rows } );
	assert.deepEqual( live.nativeHistory(), {
		retained: 128,
		bytes: 262144,
		retired: 172,
		opcodes: { [0xb738]: 172 }
	} );
	assert.throws( () =>
		live.apply( {
			sequence: 2,
			events: [ { kind: "reset", epoch: 2 }, movement( 2 ), { kind: "synchronized", epoch: 1 } ]
		} )
	);
	assert.deepEqual( live.nativeHistory(), {
		retained: 128,
		bytes: 262144,
		retired: 172,
		opcodes: { [0xb738]: 172 }
	} );
	live.apply( { sequence: 2, events: [ movement( 2 ), { kind: "reset", epoch: 2 }, movement( 3 ) ] } );
	assert.deepEqual( live.nativeHistory(), { retained: 1, bytes: 20, retired: 0, opcodes: {} } );
	assert.deepEqual( live.takeNative(), [ movement( 3 ) ] );
	capture.apply( { sequence: 1, events: rows } );
	assert.deepEqual( capture.takeNative(), rows );
	assert.throws( () => capture.apply( { sequence: 2, events: Array( 8193 ).fill( movement( 4 ) ) } ), /backlog/ );
});
