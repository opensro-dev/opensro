/*
===========================================================================

inventory-window.test.mjs - the bag, the worn equipment and the avatar view

The window runs with painters that only note what they are asked to draw. A
bag shows one page and ends at its size, a two-handed weapon also stands in
the shield's slot, and the avatar view swaps the equipment for the avatar
pieces, with a socket more for a Spirit and for a balloon.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
import { layout, node, painted } from "../helpers/noted-paint.mjs";
const { drawInventoryWindow } = await import( "../../src/engine/runtime/ui/hud/inventory-window.ts" );

const range = ( first, last ) => Array.from( { length: last - first + 1 }, ( _, i ) => first + i );
const SLOT = [ 5, 86, 32, 32 ];
const EQUIPMENT = layout(
	...[ 4, 5, 10, 11, 12, 13, 14 ].map( id => node( id ) ),
	...range( 100, 116 ).map( id => node( id, { rect: SLOT } ) )
);
const BAG = layout(
	node( 0, { name: "GDR_INVENTORY_FRAME" } ),
	node( 2, { name: "GDR_INVENTORY_LATTICE" } ),
	node( 1, { name: "GDR_INVENTORY_LATTICE_OUTLINE" } ),
	node( 10, { name: "GDR_INVENTORY_STA_MONEY" } ),
	node( 11, { name: "GDR_INVENTORY_BTN_MONEY" } ),
	node( 12, { name: "GDR_INVENTORY_STA_GOLD" } )
);
const HUD = /** @type {any} */ ({
	windows: {
		ifinventory: BAG,
		ifequipment: EQUIPMENT,
		ifmainpopup: layout( node( 1, { name: "GDR_EQUIPMENT", rect: [ 190, 30, 178, 355 ] } ) )
	},
	popupArt: {
		blocked: "blocked",
		sockets: Object.fromEntries( range( 0, 12 ).map( slot => [ slot, "plate" + slot ] ) )
	}
});
const DOLL = [ 200, 40 ];
const INT_EFFECT = "/assets/images/Media_extracted/effect/icon/int_effect.texture";

// Type words (avatar-socket.ts): kind in the low bits, TypeID4 from bit 11.
const TID4 = 11;
const SPEAR = 4 << TID4, SWORD = 2 << TID4;
const AVATAR = 0x6ac;
const BALLOON = { typeFlags: 0x6ec, codename: "ITEM_MALL_BALLOON_RED" };
const avatarPiece = ( type, more = {} ) => ({
	slot: type - 1,
	typeFlags: AVATAR | type << TID4,
	icon: "a" + type,
	...more
});
const dress = whole => avatarPiece( 2, { tooltip: { fields: { avatarAttachment51d: whole ? 0 : 1 } } } );

/*
================
shown

The window with this game and view. on( id ) is a control's place and flags.
================
*/
function shown( game = {}, more = {} ) {
	const order = [];
	const noted = painted( ( frame, draw ) =>
		drawInventoryWindow( frame, draw, {
			hud: HUD,
			game: /** @type {any} */ ({ inventory: [], inventorySlotCount: 45, equipmentSlotCount: 13, ...game }),
			owner: "primary",
			page: 0,
			selected: -1,
			worn: "equipment",
			dollYaw: 0,
			clock: 0,
			repairing: false,
			itemSlots: /** @type {any} */ ({
				iconPath: icon => icon ? "icon:" + icon : null,
				carryFree: () => true,
				touchInspect: () => false
			}),
			lentSkills: /** @type {any} */ ({ skill: () => undefined, used: () => true, iconPath: () => null }),
			popup: () => ({ frame: [ 10, 10, 379, 398 ], pane: [ 20, 40, 176, 333 ] }),
			over: () => order.push( frame.controls.length ),
			...more
		} )
	);
	const pictures = (noted.calls.image ?? []).map( ( { path, r } ) => [ path, ...r.slice( 0, 2 ) ] );
	const art = noted.frame.quads.map( quad => quad.texture );
	return { ...noted, order, pictures, art, on: id => defined( noted.control( id ) ) };
}

const ids = ( { frame }, prefix ) => frame.controls.map( c => c.id ).filter( id => id.startsWith( prefix ) );

test("the bag shows the page asked for, or its last", () => {
	const second = shown( { inventorySlotCount: 90 }, { page: 1 } );
	assert.equal( second.result, 1 );
	assert.deepEqual( second.calls.nativeTab.map( tab => [ tab.id, tab.caption, tab.selected, tab.style.family ] ), [
		[ "inventory-page:0", "1", false, "com_tab" ],
		[ "inventory-page:2", "3", false, "com_tab" ],
		[ "inventory-page:1", "2", true, "com_tab" ]
	] );
	assert.equal( ids( second, "slot:" )[0], "slot:45" );
	const last = shown( {}, { page: 7 } );
	assert.deepEqual( [ last.result, last.calls.nativeTab[0].selected ], [ 0, true ] );
});

test("slots past the bag's size are blocked, and none has a size before the bag is known", () => {
	const ui = shown( { inventorySlotCount: 15 } );
	assert.deepEqual( [ 13, 14, 15, 44 ].map( slot => ui.on( "slot:" + slot ).disabled ), [
		false,
		false,
		true,
		true
	] );
	assert.equal( ui.pictures.filter( ( [path] ) => path === "blocked" ).length, 30 );
	const unknown = shown( { inventorySlotCount: undefined, equipmentSlotCount: undefined } );
	assert.equal( unknown.pictures.length, 32 );
	assert.equal( unknown.on( "slot:13" ).label, "Empty bag slot 0" );
	assert.equal( unknown.on( "slot:12" ).label, "Equipment slot 12" );
});

test("an item has its picture, marks and count, and can be used, dragged and carried", () => {
	const potion = { slot: 14, name: "Potion", icon: "p", quantity: 5, typeFlags: 0 };
	const ui = shown( { inventory: [ potion ] }, { selected: 14 } ), item = ui.on( "slot:14" );
	assert.deepEqual( ui.pictures, [ [ "icon:p", ...item.rect.slice( 0, 2 ) ] ] );
	assert.deepEqual( ui.calls.equipmentOverlay, [ { item: potion, r: item.rect } ] );
	assert.deepEqual( ui.calls.itemEffects, [ { id: "slot:14", owned: potion, r: item.rect } ] );
	assert.deepEqual( ui.calls.itemCount, [ { item: potion, r: item.rect } ] );
	const { label, selected, rightActivate, draggable, carry, inspect } = item;
	assert.deepEqual( [ label, selected, rightActivate, draggable, carry, inspect ], [
		"Potion",
		true,
		true,
		true,
		true,
		false
	] );
	assert.ok( item.hitRect[0] < item.rect[0], "a drop beside the cell still lands in it" );
	const empty = ui.on( "slot:13" );
	assert.deepEqual( [ empty.selected, empty.rightActivate, empty.draggable, empty.carry ], [
		false,
		false,
		false,
		false
	] );
});

test("a repair takes the click on every slot and stops the carrying", () => {
	const itemSlots = /** @type {any} */ ({ iconPath: () => null, carryFree: () => false, touchInspect: () => true });
	const ui = shown( { inventory: [ { slot: 13, typeFlags: 0 } ] }, { repairing: true, itemSlots } );
	const flags = ( { rightActivate, draggable, carry, inspect } ) => [ rightActivate, draggable, carry, inspect ];
	assert.deepEqual( flags( ui.on( "slot:13" ) ), [ true, false, false, true ] );
	assert.deepEqual( flags( ui.on( "slot:14" ) ), [ true, false, false, false ] );
	assert.equal( ui.calls.image, undefined, "an item without a picture draws none" );
	assert.equal( ui.calls.itemEffects, undefined );
});

test("an item on its cooldown is swept", () => {
	const cooling = { category: 18, startedAtMs: 0, durationMs: 1000, typeFlags: 0x6ec, refObjId: 9 };
	const item = { slot: 13, icon: "p", typeFlags: 0x6ec, refObjId: 9 };
	const swept = shown( { inventory: [ item ], itemCooldowns: [ cooling ] }, { clock: 500 } );
	const still = shown( { inventory: [ item ], itemCooldowns: [ cooling ] }, { clock: 5000 } );
	const sheets = swept.art.filter( path => !still.art.includes( path ) );
	assert.ok( sheets.length > 0 );
	assert.ok( sheets.every( path => swept.frame.paths.includes( path ) ), "its pictures are asked for" );
});

test("a two-handed weapon also stands in the empty shield's slot, greyed", () => {
	const spear = { slot: 6, icon: "spear", typeFlags: SPEAR };
	const ui = shown( { inventory: [ spear ] } ), shield = ui.on( "slot:7" );
	assert.equal( ui.pictures.filter( ( [path] ) => path === "icon:spear" ).length, 2 );
	assert.equal( ui.art.filter( path => path === INT_EFFECT ).length, 1 );
	assert.deepEqual( [ shield.disabled, shield.draggable, shield.label ], [ true, false, "Equipment slot 7" ] );
	assert.equal( ui.calls.itemEffects.length, 1, "only the weapon itself has effects" );
	for (
		const inventory of [
			[ { ...spear, typeFlags: SWORD } ],
			[ spear, { slot: 7, icon: "shield", typeFlags: 0 } ]
		]
	) {
		const other = shown( { inventory } );
		assert.equal( other.on( "slot:7" ).disabled, false );
		assert.equal( other.art.includes( INT_EFFECT ), false );
	}
});

test("the equipment stands on its plates, the hands on wider ones", () => {
	const ui = shown(), plates = ui.frame.quads.filter( quad => quad.texture?.startsWith( "plate" ) );
	const [x, y] = [ DOLL[0] + SLOT[0], DOLL[1] + SLOT[1] ];
	assert.deepEqual( ids( ui, "slot:" ).slice( 32 ), range( 0, 12 ).map( slot => "slot:" + slot ) );
	assert.deepEqual( plates.map( quad => quad.texture ), range( 0, 12 ).map( slot => "plate" + slot ) );
	for ( const [slot, { rect }] of plates.entries() ) {
		const wide = slot === 6 || slot === 7;
		assert.deepEqual( rect, wide ? [ x - 12, y - 12, 56, 56 ] : [ x - 4, y - 4, 40, 40 ] );
	}
	assert.deepEqual( ids( ui, "avatar:" ), [] );
});

test("the avatar view keeps the special dress and swaps the rest", () => {
	const ui = shown( {}, { worn: "avatar" } );
	assert.deepEqual( ids( ui, "slot:" ).slice( 32 ), [ "slot:8" ] );
	assert.deepEqual( ids( ui, "avatar:" ), [ 1, 2, 3, 4 ].map( type => "avatar:" + type ) );
	const plates = ui.art.filter( path => path?.includes( "equip_slot_" ) ).map( path =>
		/slot_(\w+)\./.exec( path )?.[1]
	);
	assert.deepEqual( plates, [ "helm", "cloth", "pandernt", "plag" ] );
	assert.deepEqual( ids( ui, "skill:" ), [] );
	assert.equal( ui.on( "avatar:1" ).label, "Avatar slot 1" );
	const buttons = view => view.calls.authoredButton.slice( 0, 4 ).map( b => [ b.node.id, b.id, b.label ] );
	const turns = [
		[ 10, "doll-left", "Rotate left" ],
		[ 11, "doll-right", "Rotate right" ],
		[ 12, "doll-reset", "Reset rotation" ]
	];
	assert.deepEqual( buttons( ui ), [ [ 14, "equipment-view", "Equipment" ], ...turns ] );
	assert.deepEqual( buttons( shown() ), [ [ 13, "equipment-view", "Avatar" ], ...turns ] );
});

test("a one-piece dress blocks the empty attachment, not a worn one", () => {
	const blocked = pieces => {
		const ui = shown( { avatarInventory: pieces }, { worn: "avatar" } );
		return [ ui.on( "avatar:3" ).disabled, ui.on( "avatar:2" ).disabled, ui.art.includes( INT_EFFECT ) ];
	};
	assert.deepEqual( blocked( [ dress( true ) ] ), [ true, false, true ] );
	assert.deepEqual( blocked( [ dress( false ) ] ), [ false, false, false ] );
	assert.deepEqual( blocked( [ dress( true ), avatarPiece( 3 ) ] ), [ false, false, false ] );
});

test("a worn piece stands in its own socket", () => {
	const hat = avatarPiece( 1, { name: "Hat" } ), ui = shown( { avatarInventory: [ hat ] }, { worn: "avatar" } );
	const { rect, label, draggable } = ui.on( "avatar:1" );
	assert.deepEqual( [ label, draggable ], [ "Hat", true ] );
	assert.deepEqual( ui.calls.itemEffects, [ { id: "avatar:1", owned: hat, r: rect } ] );
	assert.equal( ui.on( "avatar:2" ).draggable, false );
});

test("the server's switch adds the Spirit's socket, its lent skills their strip", () => {
	const plates = ui => ui.art.filter( path => path?.includes( "pt_block02" ) ).length;
	const empty = shown( { spiritSocket: true }, { worn: "avatar" } );
	assert.deepEqual( empty.on( "avatar:5" ).rect, [ DOLL[0] + 5, DOLL[1] + 172, 32, 32 ] );
	assert.equal( plates( empty ), 1 );
	const lent = shown( { spiritSocket: true, spiritSkills: [ 3, 39 ] }, { worn: "avatar" } );
	assert.equal( plates( lent ), 2 );
	assert.deepEqual( [ 3, 39 ].map( id => lent.on( "skill:" + id ).rect.slice( 0, 2 ) ), [
		[ DOLL[0] + 11, DOLL[1] + 244 ],
		[ DOLL[0] + 52, DOLL[1] + 244 ]
	] );
	assert.equal( plates( shown( {}, { worn: "avatar" } ) ), 0 );
	assert.deepEqual( ids( shown( { spiritSocket: true } ), "avatar:" ), [] );
});

test("a balloon has a socket while it is worn or carried", () => {
	const carried = { inventory: [ { slot: 13, ...BALLOON } ] },
		worn = { avatarInventory: [ { slot: 5, ...BALLOON } ] };
	for ( const game of [ carried, worn ] ) {
		const { rect } = shown( game, { worn: "avatar" } ).on( "avatar:6" );
		assert.deepEqual( rect, [ DOLL[0] + 41, DOLL[1] + 172, 32, 32 ] );
	}
});

test("the job page has the equipment's places, and the button goes round three pages", () => {
	const hat = { slot: 0, typeFlags: 0x42c | 1 << TID4, icon: "h", name: "Hat" };
	const ui = shown( { jobGear: [ hat ] }, { worn: "job" } );
	assert.deepEqual( ids( ui, "job-gear:" ), range( 0, 10 ).map( slot => "job-gear:" + slot ) );
	assert.deepEqual( [ ui.on( "job-gear:0" ).label, ui.on( "job-gear:0" ).draggable ], [ "Hat", true ] );
	assert.deepEqual( [ ui.on( "job-gear:6" ).label, ui.on( "job-gear:6" ).draggable ], [
		"Job equipment slot 6",
		false
	] );
	assert.deepEqual( ids( ui, "avatar:" ), [] );
	const button = view => view.calls.authoredButton.find( ( { id } ) => id === "equipment-view" );
	const opens = [ "equipment", "avatar", "job" ].map( worn => button( shown( { jobGear: [] }, { worn } ) ) );
	assert.deepEqual( opens.map( ( { label } ) => label ), [ "Avatar", "Job equipment", "Equipment" ] );
	assert.match( opens[1].node.texture, /v1696\/interface\/equipment\/equip_slot_job_button\.texture$/ );
});

test("the doll takes drops, and turns with its character", () => {
	const ui = shown( { localGid: 7 }, { dollYaw: 1.5 } ), rect = [ DOLL[0] + 2, DOLL[1] + 15, 176, 318 ];
	const doll = ui.frame.quads.find( quad => quad.doll );
	assert.deepEqual( [ doll.doll, doll.rect, doll.uv ], [ { gid: 7, yaw: 1.5 }, rect, [ 0, 0, 1, 1 ] ] );
	assert.deepEqual( [ ui.on( "equipment-drop-zone" ).rect, ui.on( "equipment-drop-zone" ).disabled ], [
		rect,
		false
	] );
	assert.equal( shown().frame.quads.some( quad => quad.doll ), false );
	assert.deepEqual( ui.calls.authoredChrome.map( c => [ c.node.name, c.ox ] ), [
		[ "GDR_INVENTORY_FRAME", 20 ],
		[ "GDR_INVENTORY_LATTICE", 20 ],
		[ "GDR_INVENTORY_LATTICE_OUTLINE", 20 ],
		[ "N4", DOLL[0] ],
		[ "N5", DOLL[0] ]
	] );
});

test("the gold line waits for the amount", () => {
	assert.deepEqual( shown().texts, { 12: "UIIT_STT_GOLD" } );
	assert.deepEqual( shown( { progression: { gold: "1234567" } } ).texts, { 10: "1,234,567", 12: "UIIT_STT_GOLD" } );
	const colours = [ "5", "1234567" ].map( gold =>
		String( shown( { progression: { gold } } ).calls.authoredText.at( -1 ).node.color )
	);
	assert.notEqual( colours[0], colours[1], "the amount has the colour of its size" );
	const { node: button, id, label } = shown().calls.authoredButton.at( -1 );
	assert.deepEqual( [ button.name, id, label ], [ "GDR_INVENTORY_BTN_MONEY", "inventory-gold", "UIIT_STT_GOLD" ] );
});

test("what lies over the window is drawn last, inside it", () => {
	const ui = shown( {}, { owner: "companion:Inventory" } );
	assert.deepEqual( ui.order, [ ui.frame.controls.length ] );
	assert.deepEqual( ui.calls.endWindow, [ "companion:Inventory" ] );
});
