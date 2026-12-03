/*
===========================================================================

v1696-quickslots.test.mjs - local quickslot admission and identity

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const { defaultV1696QuickslotRecord, v1696QuickslotRecord, v1696QuickslotBook, localBinding } = await import(
	"../../src/engine/foundation/ui/v1696-quickslots.ts"
);
const { quickSlotDrop, quickSlotPacket } = await import( "../../src/engine/foundation/gameplay/quickslots.ts" );

test("local records and books validate slot ranges and item identity", () => {
	const base = defaultV1696QuickslotRecord();
	const record = v1696QuickslotRecord( {
		...base,
		rows: [ { slot: 51, kind: 0x49, payload: 7 }, { slot: 52, kind: 0x46, payload: 0, refObjId: 42 } ]
	} );
	assert.deepEqual( v1696QuickslotBook( { character: record } ).character, record );
	assert.throws( () => v1696QuickslotRecord( { ...base, rows: [ { slot: 50, kind: 0, payload: 0 } ] } ) );
	assert.throws( () => v1696QuickslotRecord( { ...base, rows: [ { slot: 51, kind: 0x46, payload: 0 } ] } ) );
	assert.throws( () => v1696QuickslotBook( [] ) );
	assert.throws( () => quickSlotPacket( { slot: 51, kind: 0, payload: 0 } ) );
	const game =
		/** @type {import('../../src/engine/contracts/gameplay.ts').GameplayState} */ (/** @type {unknown} */ ({
			skills: [ 7 ],
			inventory: [ { slot: 13, refObjId: 42 } ]
		}));
	assert.equal( localBinding( record, 51, game )?.payload, 7 );
	assert.equal( localBinding( record, 52, game )?.refObjId, 42 );
	assert.equal( localBinding( record, 51, { ...game, skills: [] } ), null );
	assert.equal( localBinding( record, 52, { ...game, inventory: [] } ), null );
	assert.deepEqual(
		quickSlotDrop( "hotbar:50", 51, {
			...game,
			quickSlots: [
				{ slot: 50, kind: 0x49, payload: 7 },
				{ slot: 51, kind: 0x4a, payload: 1000 }
			]
		}, 121 ),
		[ { slot: 50, kind: 0x4a, payload: 1000 }, { slot: 51, kind: 0x49, payload: 7 } ]
	);
});
