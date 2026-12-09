/*
===========================================================================

pet-name-board.test.mjs - a COS name board: its yellow and its brackets

CICCos_DeserializeSpawn (8557B0) sets the name font colour 0xFFFFFF55
before CICCos_SetName for every COS, whatever its sub-kind; the ability
(pickup) pet's spawn carries no PvP byte, so a colour taken only through
the PvP refresh (858810) left it white. CICharactor_SetName (85ABF0) boards
a named CICCos as "< " + name + " >" (L"< " C11C84, L" >" C11C7C).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { decodeCharacterSpawn } = await import( "../../src/engine/foundation/gameplay/character-spawn.ts" );
const { NAME_COLOR_COS } = await import( "../../src/engine/foundation/gameplay/name-color.ts" );
const { boardText } = await import( "../../src/engine/foundation/ui/name-visibility.ts" );

// The COS type word: 0x1C6 plus its sub-kind band above bit 11.
const COS_TYPE_WORD = 0x1c6, BAND_SHIFT = 11;
// The growth (attack) and ability (pickup) pets' bands.
const GROWTH_BAND = 3, ABILITY_BAND = 4;

/*
================
str

A length-prefixed spawn string.
================
*/
function str( s ) {
	const text = Buffer.from( s ), len = Buffer.alloc( 2 );
	len.writeUInt16LE( text.length );
	return Buffer.concat( [ len, text ] );
}

/*
================
u32
================
*/
function u32( n ) {
	const p = Buffer.alloc( 4 );
	p.writeUInt32LE( n );
	return p;
}

/*
================
petSpawn

A standing COS spawn of one band, named "Bobby" and owned by "Owner"; only
the growth pet's tail carries the PvP byte.
================
*/
function petSpawn( band ) {
	const base = Buffer.alloc( 44 );
	base.writeUInt32LE( 3914 );
	base.writeUInt32LE( 7, 4 );
	base.writeUInt16LE( 257, 8 );
	base[25] = 2;
	base.writeFloatLE( 10, 32 );
	base.writeFloatLE( 20, 36 );
	base.writeFloatLE( 100, 40 );
	const parts = [ base, Buffer.from( [ 0, 3 ] ), str( "Pet" ), u32( 99 ), str( "Bobby" ), str( "Owner" ) ];
	parts.push( Buffer.from( [ 2 ] ) );
	if ( band !== ABILITY_BAND ) parts.push( Buffer.from( [ 0 ] ) );
	parts.push( u32( 123 ), Buffer.from( [ 1 ] ) );
	return Buffer.concat( parts );
}

test("every pet's name spawns yellow, the ability pet's without a PvP byte too", () => {
	for ( const band of [ GROWTH_BAND, ABILITY_BAND ] ) {
		const pet = decodeCharacterSpawn( petSpawn( band ), "cos", COS_TYPE_WORD | (band << BAND_SHIFT), true );
		assert.equal( pet.name, "Bobby" );
		assert.equal( pet.pvpState, band === ABILITY_BAND ? undefined : 0 );
		assert.equal( pet.nameColor, NAME_COLOR_COS, `band ${band} pet name is not yellow` );
	}
});

test("a named COS boards its name between angle brackets", () => {
	assert.equal( boardText( { kind: "cos" }, "Bobby" ), "< Bobby >" );
	assert.equal( boardText( { kind: "cos" }, "" ), "", "an unnamed horse or transport boards nothing" );
	assert.equal( boardText( { kind: "monster" }, "Mangyang" ), "Mangyang" );
	assert.equal( boardText( { kind: "npc" }, "Storekeeper" ), "Storekeeper" );
	assert.equal( boardText( { kind: "player", activeJob: 2 }, "Thief" ), "*Thief" );
});
