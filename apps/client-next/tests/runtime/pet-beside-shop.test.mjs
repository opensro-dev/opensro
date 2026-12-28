/*
===========================================================================

pet-beside-shop.test.mjs - the pet window and the shop open together

Drives the production HUD: neither window closes the other (69D920 shows
the pet window as one of its own), whatever the Experimental options say.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const { panelCloseId } = await import( "../../src/engine/foundation/ui/panels.ts" );

const NPC = 42, PICK_PET = 7, WOLF = 8;
const POTION = { slot: 0, refObjId: 8, quantity: 4 };
const OFFER = { tab: 0, slot: 0, refObjId: 8, name: "Potion", price: "10", maxStack: 50, items: [ POTION ] };
const SHOP_CLOSE = panelCloseId( "Shop" ), PET_CLOSE = panelCloseId( "COS inventory" );

/*
================
townFixture

A pickup pet with one potion and an attack pet, next to a selected NPC.
================
*/
function townFixture() {
	const commands = [], f = uiFixture( c => commands.push( c.command ) );
	const companion = { mp: 0, dead: false, hp: 100 };
	let now = 0;
	const set = patch => {
		f.state.gameplay = { ...f.state.gameplay, ...patch };
		f.ui.step( f.state, now += 50 );
	};
	const click = id => {
		f.ui.event( { kind: "activate", id } );
		f.ui.step( f.state, now += 50 );
	};
	const ids = () => new Set( (f.presented()?.controls ?? []).map( c => c.id ) );
	const openShop = () => {
		click( "shop-open" );
		set( { shop: { npc: NPC, name: "Smith", offers: [ OFFER ], buyback: [] }, shopCompletionRevision: 1 } );
	};
	set( {
		target: NPC,
		targetCapabilities: 1,
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		inventory: [],
		cosRecords: [
			{
				...companion,
				gid: PICK_PET,
				refObjId: 102,
				band: 4,
				name: "Pet",
				status: 28,
				inventory: [ POTION ]
			},
			{ ...companion, gid: WOLF, refObjId: 100, band: 3, name: "Wolf", status: 0 }
		]
	} );
	return { f, commands, click, ids, openShop };
}

/*
================
drop

Drags one control onto another's middle.
================
*/
function drop( f, id, target ) {
	const rect = f.presented().controls.find( c => c.id.startsWith( target ) ).rect;
	f.ui.event( { kind: "drag", id, dx: 50, dy: 0 } );
	f.ui.event( { kind: "drag-end", id, x: rect[0] + rect[2] / 2, y: rect[1] + rect[3] / 2 } );
}

test("opening a shop keeps the open pet window, and closing the pet window keeps the shop", () => {
	const { f, click, ids, openShop } = townFixture();
	try {
		click( "cos-status:" + PICK_PET );
		assert.ok( ids().has( PET_CLOSE ) );
		openShop();
		assert.ok( ids().has( SHOP_CLOSE ) && ids().has( PET_CLOSE ), "both windows are open" );
		assert.ok( ids().has( "cos-slot:0" ), "the pet's bag is shown" );
		click( PET_CLOSE );
		assert.ok( ids().has( SHOP_CLOSE ) && !ids().has( PET_CLOSE ), "only the shop is left" );
	} finally {
		f.dispose();
	}
});

test("a pet portrait opens, switches and closes its window without leaving the shop", () => {
	const { f, commands, click, ids, openShop } = townFixture();
	try {
		openShop();
		commands.length = 0;
		click( "cos-status:" + PICK_PET );
		assert.ok( ids().has( SHOP_CLOSE ) && ids().has( "cos-slot:0" ), "the pet's bag opened beside the shop" );
		click( "cos-status:" + WOLF );
		assert.ok( ids().has( PET_CLOSE ) && !ids().has( "cos-slot:0" ), "the attack pet's page took its place" );
		click( "cos-status:" + WOLF );
		assert.ok( ids().has( SHOP_CLOSE ) && !ids().has( PET_CLOSE ), "the second click closed it" );
		assert.ok( !commands.some( c => c?.kind === "npc-close" ), "the shop was never left" );
	} finally {
		f.dispose();
	}
});

test("a pet's item dropped on the shop is refused with the shop's own line", () => {
	const { f, commands, click, openShop } = townFixture();
	try {
		openShop();
		click( "cos-status:" + PICK_PET );
		commands.length = 0;
		drop( f, "cos-slot:0", "shop-offer:" );
		assert.equal( commands.at( -1 )?.notice?.key, "UIIT_MSG_COSPETERR_CANT_TRADE_SHOP" );
	} finally {
		f.dispose();
	}
});
