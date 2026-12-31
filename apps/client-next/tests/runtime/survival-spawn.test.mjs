/*
===========================================================================

survival-spawn.test.mjs - raised arena stats belong to the individual spawn

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { decodeCharacterSpawn } = await import( "../../src/engine/foundation/gameplay/character-spawn.ts" );

test("a solo arena copy overrides its species level and HP", () => {
	const p = Buffer.alloc( 54 );
	p.writeUInt32LE( 1933 );
	p.writeUInt32LE( 400001, 4 );
	p.writeUInt16LE( 32777, 8 );
	p.writeFloatLE( 100, 40 );
	p[45] = 5;
	p[48] = 104;
	p.writeUInt32LE( 29751, 49 );
	p[53] = 3;
	const entity = decodeCharacterSpawn( p, "monster", 0xc6, false );
	assert.equal( entity.level, 104 );
	assert.equal( entity.maxHp, 29751 );
	assert.equal( entity.rarity, 3 );
	assert.throws( () => decodeCharacterSpawn( p.subarray( 0, 51 ), "monster", 0xc6, false ) );
	p[45] = 1;
	const native = decodeCharacterSpawn( p.subarray( 0, 49 ), "monster", 0xc6, false );
	assert.equal( native.level, undefined );
	assert.equal( native.maxHp, undefined );
});
