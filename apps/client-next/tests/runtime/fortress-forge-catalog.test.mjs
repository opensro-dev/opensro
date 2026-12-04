/*
===========================================================================

fortress-forge-catalog.test.mjs - each fortress's smith and trainer list

The bootstrap carries one siegeItemForgeGroups entry per fortress (the
group id is the fortress id, the key client 7F22D0 files it under); the
production window and the hire rows read only the current fortress's
group, as 5D7AD0 looks it up (#5433).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const production = await import( "../../src/engine/foundation/gameplay/fortress-production.ts" );

// Jangan's v1.150 list (17 rows; the two trainer creatures 19569/19570).
const JANGAN_SMITH = [
	19227,
	19228,
	19231,
	19232,
	19233,
	19234,
	19572,
	19573,
	19578,
	19579,
	19580,
	19605,
	19606,
	19609,
	19610
];
const JANGAN_TRAINER = [ 19569, 19570 ];
// Bandit's imported list: v1.188's rows at v1.150 ids, no trainer rows.
const BANDIT = [ 19231, 19232, 19233, 19234, 19605, 19606, 19609 ];

/*
================
group
================
*/
function group( groupId, smith, trainer ) {
	return {
		groupId,
		smithItemRefs: smith,
		trainerItemRefs: trainer,
		items: [ ...smith, ...trainer ].map( refObjId => ({ refObjId, gold: groupId, gp: 1, minutes: 1 }) )
	};
}

const catalog = production.fortressForgeCatalog( {
	siegeItemForgeGroups: [ group( 1, JANGAN_SMITH, JANGAN_TRAINER ), group( 6, BANDIT, [] ) ]
} );

test("a Bandit NPC's catalog lists only Bandit's group", () => {
	const bandit = production.fortressForgeItems( catalog, 6 );
	assert.deepEqual( bandit.map( item => item.refObjId ), BANDIT );
	assert.ok( bandit.every( item => item.staff === "smith" && item.gold === 6 ) );
	assert.deepEqual( production.fortressForgeItems( catalog, 6, "trainer" ), [] );
});

test("a Jangan NPC's catalog lists only Jangan's 17 rows", () => {
	const jangan = production.fortressForgeItems( catalog, 1 );
	assert.equal( jangan.length, 17 );
	assert.ok( jangan.every( item => item.gold === 1 ) );
	assert.deepEqual(
		production.fortressForgeItems( catalog, 1, "trainer" ).map( item => item.refObjId ),
		JANGAN_TRAINER
	);
});

test("a fortress the table does not name, or no fortress, has no rows", () => {
	assert.deepEqual( production.fortressForgeItems( catalog, 3 ), [] );
	assert.deepEqual( production.fortressForgeItems( catalog, undefined ), [] );
});

test("the manager offers each staff hire only while the fortress's group has rows for it", () => {
	assert.deepEqual( production.fortressHireRows( catalog, 1 ).map( ( [flag] ) => flag ), [ 1, 2, 4 ] );
	// Bandit's group has no trainer rows: no trainer hire.
	assert.deepEqual( production.fortressHireRows( catalog, 6 ).map( ( [flag] ) => flag ), [ 1, 2 ] );
	assert.deepEqual( production.fortressHireRows( catalog, 3 ).map( ( [flag] ) => flag ), [ 1 ] );
});

test("a group without a fortress id is refused", () => {
	assert.throws(
		() => production.fortressForgeCatalog( { siegeItemForgeGroups: [ { items: [] } ] } ),
		/forge group/
	);
});
