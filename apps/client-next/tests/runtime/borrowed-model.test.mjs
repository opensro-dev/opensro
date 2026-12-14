/*
===========================================================================
borrowed-model.test.mjs - a borrowed model yields to a reference's own one.

Port-only, custom (SRO_SERVER_MISSIONS): an Enraged unique wears its base
unique's model (modelRefObjId); a Treasure Rush chest names the Pandora box
as its borrowed model but wears its own published model when the build has
one (scripts/build/char/treasureChests.mjs).
===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createAppearanceLookup } = await import( "../../src/engine/runtime/characters/appearance-lookup.ts" );
const { clipFacts } = await import( "../../src/engine/runtime/characters/presentation-catalog.ts" );

const PANDORA = 1933;
const SILVER_CHEST = 5004002;
const ENRAGED = 5003001;

/*
================
row
================
*/
function row( refObjId, glb ) {
	return { refObjId, codename: "ROW_" + refObjId, glb, clips: [], clipFacts: clipFacts( [] ) };
}

/*
================
lookupOver
================
*/
function lookupOver( rows ) {
	return createAppearanceLookup( {
		referenceAppearances: { skin: () => undefined, get: () => undefined },
		published: {
			catalog: new Map( rows.map( value => [ value.refObjId, value ] ) ),
			deathModels: new Map(),
			tradeSkinPools: { china: [], europe: [] },
			tradeBandits: new Map(),
			itemIds: new Map(),
			dress: {}
		},
		structureVisuals: { appearance: () => undefined },
		deathShown: () => false
	} );
}

test("a reference with its own published model wears it over the borrowed one", () => {
	const pandora = row( PANDORA, "/pandora.glb" ), chest = row( SILVER_CHEST, "/silver.glb" );
	const entity = { gid: 1, kind: "monster", regionId: 24744, x: 0, y: 0, z: 0, heading: 0, name: "Chest" };
	const chestEntity = { ...entity, refObjId: SILVER_CHEST, modelRefObjId: PANDORA, modelScale: 1.2 };
	const built = lookupOver( [ pandora, chest ] );
	assert.equal( built.appearanceRef( chestEntity ), SILVER_CHEST );
	assert.equal( built.resourceFor( chestEntity ), chest );
	// A build without the chest's model keeps the borrowed one.
	assert.equal( lookupOver( [ pandora ] ).resourceFor( chestEntity ), pandora );
	// An Enraged unique has no row of its own: it still wears its base.
	const enraged = { ...entity, refObjId: ENRAGED, modelRefObjId: PANDORA, modelScale: 1.3 };
	assert.equal( built.appearanceRef( enraged ), PANDORA );
	// A reference that borrows nothing is itself.
	assert.equal( built.appearanceRef( { ...entity, refObjId: PANDORA } ), PANDORA );
});
