/*
===========================================================================
pet-gear.test.mjs - elemental damage and skill bonus descriptions
===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { petAffixLine } = await import( "../../src/engine/foundation/ui/pet-training.ts" );
const { PET_DESIGN } = await import( "../../src/engine/foundation/ui/pet-design-data.ts" );

test("pet gear shows scaled elemental damage and keeps poison duration and percentage options", () => {
	const line = ( code, roll ) => petAffixLine( String( (BigInt( roll ) << 32n) | BigInt( 0x8000 + code ) ) );
	assert.equal( line( 214, 1000 ), "Adds 150 lightning damage" );
	assert.equal( line( 12, 10 ), "Adds 2 fire damage" );
	assert.equal( line( 12, 150 ), "Adds 23 fire damage" );
	assert.equal( line( 16, 3 ), "Adds 1 cold damage" );
	assert.equal( line( 16, 0 ), "Adds 0 cold damage" );
	assert.equal( line( 24, 80 ), "Adds 12 poison damage over 4 s" );
	assert.equal( line( 1, 7 ), "+7% physical damage" );
});

test("individual pet skill blues name the skill rather than a generic skill bonus", () => {
	const affixes = PET_DESIGN.affixes.filter( a => "skillId" in a );
	assert.equal( affixes.length, 20 );
	for ( const a of affixes ) {
		const encoded = (5n << 32n) | BigInt( 0x8000 + a.code );
		assert.equal( petAffixLine( encoded.toString() ), a.effect.replaceAll( "{v}", "5" ) );
		assert.deepEqual( a.slots, [ "Collar", "Harness", "Charm" ] );
	}
});
