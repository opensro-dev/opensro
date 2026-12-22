/*
===========================================================================

item-tooltip-pet.test.mjs - summon scrolls name their pet's skills (#6613)

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { itemTooltip } = await import( "../../src/engine/foundation/ui/item-tooltip.ts" );
const { petScrollRows } = await import( "../../src/engine/foundation/ui/item-tooltip-pet.ts" );
const { mallProjection } = await import( "../../src/engine/foundation/gameplay/item-mall-catalog.ts" );
const { PET_DESIGN } = await import( "../../src/engine/foundation/ui/pet-design-data.ts" );

// typeFlags of TID 3/2/1/x.
const ATTACK_SCROLL = 0x8cc, PICKUP_SCROLL = 0x10cc;
const POTION = 0x8ec;
// Every kind of scroll the shops sell, with the tree the server gives its pet.
const SCROLLS = [
	[ "ITEM_COS_P_BEAR_SCROLL", ATTACK_SCROLL, "Bear" ],
	[ "ITEM_PRE_COS_P_BEAR_SCROLL", ATTACK_SCROLL, "Bear" ],
	[ "ITEM_COS_P_PENGUIN_SCROLL", ATTACK_SCROLL, "Penguin" ],
	[ "ITEM_COS_P_RAVEN_SCROLL", ATTACK_SCROLL, "Crow" ],
	[ "ITEM_COS_P_FLUTE", ATTACK_SCROLL, "Wolf" ],
	[ "ITEM_COS_P_FLUTE_WHITE", ATTACK_SCROLL, "Wolf" ],
	[ "ITEM_COS_P_FOX_SCROLL", ATTACK_SCROLL, "Wolf" ],
	[ "ITEM_COS_P_JINN_SCROLL", ATTACK_SCROLL, "Wolf" ],
	[ "ITEM_PET2_SCROLL_PRO_BEAR_A", ATTACK_SCROLL, "Wolf" ],
	[ "ITEM_PET2_SCROLL_ASS_DRAGON_A", ATTACK_SCROLL, "Wolf" ]
];

/*
================
petRows

The scroll's "Pet skills" block, or nothing when the tooltip has none.
================
*/
function petRows( codename, typeFlags, attackPets = true ) {
	const item = {
		slot: 13,
		name: "Summon Scroll",
		codename,
		refObjId: 1,
		typeFlags,
		quantity: 1,
		plus: 0,
		magic: [],
		variance: "0",
		durability: 0,
		tooltip: { fields: { maxStack: 1 }, descriptionSymbol: "" }
	};
	const values = itemTooltip( item, { masteries: [] }, symbol => symbol, { attackPets } ).map( row => row.value );
	const start = values.indexOf( "Pet skills" );
	return start < 0 ? [] : values.slice( start, start + 3 );
}

test("each scroll names every skill family of its pet's tree, actives first", () => {
	for ( const [codename, typeFlags, tree] of SCROLLS ) {
		const rows = petRows( codename, typeFlags );
		const named = rows.slice( 1 ).join( ", " ).replace( "Active: ", "" ).replace( "Passive: ", "" ).split( ", " );
		const trained = new Set( PET_DESIGN.treeSkills.filter( s => s.pet === tree ).map( s => s.family ) );
		assert.equal( named.length, 5, codename );
		assert.deepEqual( new Set( named ), trained, codename );
	}
	assert.deepEqual( petRows( "ITEM_COS_P_BEAR_SCROLL", ATTACK_SCROLL ), [
		"Pet skills",
		"Active: Challenging Roar, Iron Hide",
		"Passive: Unbroken Spirit, Guardian's Bond, Crushing Paw"
	] );
});

test("a pickup pet, another item, an unknown scroll and a shard without the expansion stay native", () => {
	assert.deepEqual( petRows( "ITEM_COS_P_RABBIT_SCROLL", PICKUP_SCROLL ), [] );
	assert.deepEqual( petRows( "ITEM_COS_P_CIRCUSBEAR_SCROLL", PICKUP_SCROLL ), [] );
	assert.deepEqual( petRows( "ITEM_ETC_HP_POTION_01", POTION ), [] );
	assert.deepEqual( petRows( undefined, ATTACK_SCROLL ), [] );
	assert.deepEqual( petRows( "ITEM_COS_P_BEAR_SCROLL", ATTACK_SCROLL, false ), [] );
});

/*
================
mallOffers

The mall's published offers with these petScroll fields, decoded.
================
*/
function mallOffers( ...scrolls ) {
	const offers = scrolls.map( ( scroll, slot ) => ({
		group: 852,
		shop: 0,
		tab: 0,
		slot,
		currencyMask: 2,
		packageId: 90000 + slot,
		name: "Package " + slot,
		description: "Description",
		icon: "item/example.ddj",
		silk: 5,
		giftSilk: 0,
		allowsPoints: false,
		purchaseLimit: 5,
		itemIds: [ 42 ],
		...scroll
	}) );
	return mallProjection( new TextEncoder().encode( JSON.stringify( {
		version: 1,
		tabs: [ { shop: 0, tab: 0, category: "MALL_PET", label: "Pet" } ],
		offers,
		silk: 0,
		earnedSilk: 0,
		giftSilk: 0,
		points: 0
	} ) ) ).state.offers;
}

test("a mall offer keeps the scroll it delivers and names the same skills as the item", () => {
	const [scroll, plain] = mallOffers( { petScroll: "ITEM_COS_P_RAVEN_SCROLL" }, {} );
	const rows = petScrollRows( scroll.petScroll ).map( row => row.value );
	assert.deepEqual( rows, petRows( "ITEM_COS_P_RAVEN_SCROLL", ATTACK_SCROLL ) );
	assert.equal( petScrollRows( scroll.petScroll ), petScrollRows( scroll.petScroll ), "built once per tree" );
	assert.equal( "petScroll" in plain, false );
	assert.deepEqual( petScrollRows( plain.petScroll ), [] );
	assert.throws( () => mallOffers( { petScroll: 7 } ), /Invalid mall caption/ );
});
