/*
===========================================================================

item-tooltip-recipe.test.mjs - tests for item-tooltip-recipe.ts

The fuse takes the exact elements a tablet names and refuses all others, so
the tooltip must name them (native 562E10). Loads the TypeScript sources
through the shared native loader.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { itemTooltip } = await import( "../../src/engine/foundation/ui/item-tooltip.ts" );
const { itemTooltipReference } = await import( "../../src/engine/foundation/gameplay/item-tooltip-reference.ts" );

const TABLET = 0x1dec, MATERIAL = 0x25ec, ELEMENT = 0x2dec, MAGIC_STONE = 0x0dec;
const BAG_SLOT = 13;
const PARTS = [ { name: "Earth element (Lvl.5)", count: 74 }, { name: "Water element (Lvl.3)", count: 126 } ];

/*
================
block

The tooltip's rows from the sort line to the end of its block.
================
*/
function block( typeFlags, recipe, length ) {
	const item = {
		slot: BAG_SLOT,
		refObjId: 1,
		name: "Jade tablet of immunity",
		typeFlags,
		plus: 0,
		magic: [],
		variance: "0",
		durability: 0,
		quantity: 1,
		tooltip: itemTooltipReference( { maxStack: 50 }, undefined, recipe )
	};
	const values = itemTooltip( item, { masteries: [] }, key => key ).map( r => r.value );
	const sort = values.findIndex( v => v.startsWith( "UIIT_STT_ITEM_TYPE: " ) );
	return sort < 0 ? [] : values.slice( sort, sort + length );
}

test("a tablet names its stone, the stone's text and every element with its amount", () => {
	assert.deepEqual(
		block( TABLET, { product: "Stone of immunity", productDescription: "STONE_TEXT", parts: PARTS }, 8 ),
		[
			"UIIT_STT_ITEM_TYPE: UIIT_STT_ITEM_TYPE_ALCHEMY_TABLET",
			" ",
			"UIIT_STT_MAKE_ITEM: Stone of immunity",
			" ",
			"STONE_TEXT",
			" ",
			"Earth element (Lvl.5) 74 UIIT_STT_UNIT",
			"Water element (Lvl.3) 126 UIIT_STT_UNIT"
		]
	);
});

test("a monster material lists what it yields, and an element only its sort", () => {
	assert.deepEqual( block( MATERIAL, { parts: PARTS }, 4 ), [
		"UIIT_STT_ITEM_TYPE: UIIT_STT_ITEM_TYPE_ALCHEMY_MATERIAL",
		" ",
		"Earth element (Lvl.5) 74 UIIT_STT_UNIT",
		"Water element (Lvl.3) 126 UIIT_STT_UNIT"
	] );
	assert.deepEqual( block( ELEMENT, undefined, 1 ), [ "UIIT_STT_ITEM_TYPE: UIIT_STT_ITEM_TYPE_ALCHEMY_ELEMENTAL" ] );
});

test("a tablet from a server without recipes keeps its sort line, and a stone gets no recipe rows", () => {
	assert.deepEqual( block( TABLET, undefined, 1 ), [ "UIIT_STT_ITEM_TYPE: UIIT_STT_ITEM_TYPE_ALCHEMY_TABLET" ] );
	assert.ok( !block( MAGIC_STONE, { parts: PARTS }, 20 ).some( v => v.includes( "Earth element" ) ) );
});

test("a malformed recipe is refused", () => {
	for (
		const recipe of [
			null,
			{},
			{ parts: [ { name: "Earth", count: -1 } ] },
			{ parts: [ { count: 1 } ] },
			{ parts: PARTS, product: 7 },
			{ parts: Array( 6 ).fill( PARTS[0] ) }
		]
	) assert.throws( () => itemTooltipReference( {}, undefined, recipe ), /Invalid item recipe/ );
});
