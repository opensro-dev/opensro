/*
===========================================================================

bug-report-actors.test.mjs - a report carries the poses it complains about

Issue #2997 parked as needs-info because a report sent while a ground
item or a pet stood sunk held no actor pose to check: state.json knew
only how many entities there were. diagnosticActors shapes the
presented entities for state.json - gid, kind, name, region and the
drawn pose at millimetre precision, nearest the local player first and
capped - so the next sunk-actor report names the pose at its own XZ.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { diagnosticActors, diagnosticMovers } = await import(
	"../../src/engine/runtime/bug-report/bug-report.ts"
);
const { DIAGNOSTIC_MOVER_FIELDS, MAX_DIAGNOSTIC_MOVERS } = await import(
	"../../src/engine/runtime/bug-report/diagnostic-state.ts"
);

/*
================
entity

One presented entity, only the fields the shaping reads.
================
*/
function entity( gid, x, z, y = 392.01227 ) {
	return { gid, kind: "item", name: "drop-" + gid, regionId: 0x8005, x, y, z, heading: 0, refObjId: 0 };
}

test("actor rows carry gid, kind, name, region and the pose at millimetre precision", () => {
	const rows = diagnosticActors( [ entity( 9001, -373, -5087 ) ], undefined );
	assert.deepEqual( rows, [ {
		gid: 9001,
		kind: "item",
		name: "drop-9001",
		region: "0x8005",
		x: -373,
		y: 392.012,
		z: -5087
	} ] );
});

test("actors are nearest the local pose first and the input order is untouched", () => {
	const entities = [ entity( 3, 30, 0 ), entity( 1, 10, 0 ), entity( 2, 20, 0 ) ];
	const rows = diagnosticActors( entities, { regionId: 0x8005, x: 0, z: 0 } );
	assert.deepEqual( rows.map( row => row.gid ), [ 1, 2, 3 ] );
	assert.deepEqual( entities.map( row => row.gid ), [ 3, 1, 2 ] );
});

test("without a local pose the presented order stands", () => {
	const entities = [ entity( 3, 30, 0 ), entity( 1, 10, 0 ) ];
	assert.deepEqual( diagnosticActors( entities, undefined ).map( row => row.gid ), [ 3, 1 ] );
});

test("the list is capped at the nearest actors", () => {
	const entities = Array.from( { length: 600 }, ( _, index ) => entity( index + 1, index + 1, 0 ) );
	const rows = diagnosticActors( entities, { regionId: 0x8005, x: 0, z: 0 } );
	assert.equal( rows.length, 512 );
	assert.equal( rows[0].gid, 1 );
	assert.equal( rows[511].gid, 512 );
});

test("mover rows say how a nearby entity moves, in numbers alone", () => {
	const walker = {
		...entity( 7, 10, 20, 1 ),
		refObjId: 1907,
		movementMode: 2,
		walkSpeed: 16,
		runSpeed: 50,
		moving: true,
		poseAtMs: 900,
		movementPath: {
			from: { regionId: 0x8005, x: 0, y: 1, z: 20 },
			to: { regionId: 0x8006, x: 30.04, y: 1, z: 40 },
			durationMs: 500,
			startedAtMs: 800
		}
	};
	const rows = diagnosticMovers( [ walker, entity( 8, 0, 0 ) ], { regionId: 0x8005, x: 0, z: 0 } );
	assert.deepEqual( rows, [
		7,
		1907,
		0,
		2,
		16,
		50,
		1,
		900,
		0x8005,
		10,
		1,
		20,
		0x8006,
		30,
		40,
		500,
		800
	] );
	assert.equal( rows.length, DIAGNOSTIC_MOVER_FIELDS );
});

test("mover rows are the nearest ones, and an unset value is -1", () => {
	const entities = Array.from(
		{ length: 40 },
		( _, index ) => ({ ...entity( 40 - index, 40 - index, 0 ), runSpeed: 0 })
	);
	const rows = diagnosticMovers( entities, { regionId: 0x8005, x: 0, z: 0 } );
	assert.equal( rows.length, MAX_DIAGNOSTIC_MOVERS * DIAGNOSTIC_MOVER_FIELDS );
	assert.equal( rows[0], 1 );
	assert.deepEqual( rows.slice( 3, 8 ), [ -1, -1, 0, 0, -1 ] );
});

test("nearest counts across a region border", () => {
	// Regions 0x5a5f and 0x5a60 touch: x 1900 in the first is 30 from x 10 in the second.
	const local = { regionId: 0x5a5f, x: 1900, z: 5 };
	const across = { ...entity( 1, 10, 5 ), regionId: 0x5a60, runSpeed: 50 };
	const far = { ...entity( 2, 1700, 5 ), regionId: 0x5a5f, runSpeed: 50 };
	assert.equal( diagnosticMovers( [ far, across ], local )[0], 1 );
	assert.deepEqual( diagnosticActors( [ far, across ], local ).map( row => row.gid ), [ 1, 2 ] );
});
