/*
===========================================================================

fortress-order-question.test.mjs - the fortress map's question before an order

The heading and the filled text for each kind of order (530CCC, 527420).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { fortressOrderQuestion } = await import( "../../src/engine/foundation/ui/fortress-order-question.ts" );

const WINDOW = "UIIT_MSG_FORT_BATTLEAIDE_";
const copy = key => key.startsWith( WINDOW ) ? key.slice( WINDOW.length ) + " [%s] [%d] [%d]" : key;
/** @type {any} */
const TOWER = {
	name: "TOWER",
	maxHp: 1000,
	costRepair: 5000,
	costRevive: 700,
	upgradeGold: 9000,
	upgradeGuildPoints: 40
};

test("a repair is headed as one and names its price", () => {
	assert.deepEqual( fortressOrderQuestion( copy, { kind: "repair", structure: TOWER, hp: 600 } ), {
		heading: "UIIT_STT_FORT_BATTLEAIDE_REPAIR_TITLE",
		order: "REPAIR_WINDOW [TOWER] [2000] [%d]"
	} );
});

test("a construction and an upgrade share the structure heading and name gold and guild points", () => {
	for ( const [kind, text] of /** @type {const} */ ([ [ "construct", "CONSTRUCTION" ], [ "upgrade", "UPGRADE" ] ]) ) {
		assert.deepEqual( fortressOrderQuestion( copy, { kind, structure: TOWER, hp: 600 } ), {
			heading: "SN_FORTRESS_BATTLEAIDE_STRUCTURE",
			order: text + "_WINDOW [TOWER] [9000] [40]"
		} );
	}
});

test("an order whose structure has not loaded still asks", () => {
	const { order } = fortressOrderQuestion( copy, { kind: "repair", structure: undefined, hp: 0 } );
	assert.equal( order, "REPAIR_WINDOW [] [0] [%d]" );
});
