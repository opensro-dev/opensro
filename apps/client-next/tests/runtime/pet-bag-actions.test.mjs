import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const {
	isPetItemAutoSellable,
	isPetItemSealed,
	nextPetAutoSellTarget,
	nextPetTransferMove,
	petAutoSellTargets,
	PICK_PET_BAND
} = await import( "../../src/engine/foundation/gameplay/pet-bag-actions.ts" );
const { createPetBagRun } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/pet-bag-run.ts"
);
const {
	activePickPet,
	canSellPetBag,
	canTransferPetBag,
	createPetBagHud,
	PET_BAG_SELL_ID,
	PET_BAG_SELL_NO_ID,
	PET_BAG_SELL_SHOP_ID,
	PET_BAG_SELL_YES_ID,
	PET_BAG_TRANSFER_ID
} = await import( "../../src/engine/runtime/ui/hud/pet-bag-hud.ts" );

/**
 * @param {number} slot
 * @param {number} refObjId
 * @param {Partial<import("../../src/engine/contracts/gameplay").InventoryItem>} [extra]
 * @returns {import("../../src/engine/contracts/gameplay").InventoryItem}
 */
function item( slot, refObjId, extra = {} ) {
	return {
		slot,
		refObjId,
		typeFlags: 3 << 2 | 1 << 5 | 6 << 7 | 2 << 11,
		quantity: 1,
		plus: 0,
		durability: 100,
		variance: "0",
		magic: [],
		...extra
	};
}

/**
 * @param {readonly import("../../src/engine/contracts/gameplay").InventoryItem[]} inventory
 * @param {number} [band]
 * @returns {import("../../src/engine/contracts/gameplay").CosRecord}
 */
function pet( inventory, band = PICK_PET_BAND ) {
	return {
		gid: 500,
		refObjId: 2000,
		band,
		name: "Sylph",
		hp: 100,
		mp: 0,
		status: 28,
		dead: false,
		inventory
	};
}

test("isPetItemSealed protects SoS, SoM, SoSun equipment and sealed pet gear", () => {
	// Normal weapon (rarity 0, itemClass 28)
	const normal = item( 0, 1001, { nativeFields: { rarity: 0, itemClass: 28 } } );
	// SoS (rarity 2, itemClass 28 -> tier 0), SoM (29 -> tier 1), SoSun (30 -> tier 2)
	const sos = item( 1, 1002, { nativeFields: { rarity: 2, itemClass: 28 } } );
	const som = item( 2, 1003, { nativeFields: { rarity: 2, itemClass: 29 } } );
	const sun = item( 3, 1004, { nativeFields: { rarity: 2, itemClass: 30 } } );
	// Pet gear: 30101 = D1 Normal Collar, 30111 = D1 SoS Collar, 30121 = D1 SoM Collar, 30131 = D1 SoSun Collar
	const normalPetGear = item( 4, 30101 );
	const sosPetGear = item( 5, 30111 );
	const somPetGear = item( 6, 30121 );
	const sunPetGear = item( 7, 30131 );
	const bound = item( 8, 1009, { binding: "character", nativeFields: { rarity: 0, itemClass: 28 } } );

	assert.equal( isPetItemSealed( normal ), false );
	assert.equal( isPetItemSealed( sos ), true );
	assert.equal( isPetItemSealed( som ), true );
	assert.equal( isPetItemSealed( sun ), true );
	assert.equal( isPetItemSealed( normalPetGear ), false );
	assert.equal( isPetItemSealed( sosPetGear ), true );
	assert.equal( isPetItemSealed( somPetGear ), true );
	assert.equal( isPetItemSealed( sunPetGear ), true );

	assert.equal( isPetItemAutoSellable( normal ), true );
	assert.equal( isPetItemAutoSellable( normalPetGear ), true );
	assert.equal( isPetItemAutoSellable( sos ), false );
	assert.equal( isPetItemAutoSellable( som ), false );
	assert.equal( isPetItemAutoSellable( sun ), false );
	assert.equal( isPetItemAutoSellable( sosPetGear ), false );
	assert.equal( isPetItemAutoSellable( bound ), false );

	const targets = petAutoSellTargets( [ normal, sos, som, sun, normalPetGear, sosPetGear, bound ] );
	assert.deepEqual( targets, [ { slot: 0, quantity: 1 }, { slot: 4, quantity: 1 } ] );
	assert.deepEqual( nextPetAutoSellTarget( [ sos, normal ], new Set() ), { slot: 0, quantity: 1 } );
});

test("nextPetTransferMove merges partial stacks first, then fills empty player slots", () => {
	const stackFlags = 3 << 2 | 3 << 5 | 1 << 7 | 1 << 11;
	const potInPet = item( 0, 50, { typeFlags: stackFlags, quantity: 5 } );
	const swordInPet = item( 1, 1001 );
	const potInBag = item( 13, 50, { typeFlags: stackFlags, quantity: 10 } );
	const caps = new Map( [ [ 50, 50 ] ] );

	const move1 = nextPetTransferMove(
		pet( [ potInPet, swordInPet ] ),
		[ potInBag ],
		{ capacity: 15, equipment: 13 },
		caps
	);
	assert.deepEqual( move1, { source: 0, destination: 13 } );

	const move2 = nextPetTransferMove( pet( [ swordInPet ] ), [ potInBag ], { capacity: 15, equipment: 13 }, caps );
	assert.deepEqual( move2, { source: 1, destination: 14 } );

	// Full bag with no mergeable stack returns null.
	const fullBag = [ potInBag, item( 14, 2002 ) ];
	assert.equal( nextPetTransferMove( pet( [ swordInPet ] ), fullBag, { capacity: 15, equipment: 13 }, caps ), null );
});

test("createPetBagRun skips refused slots and sells all non-seal items sequentially", () => {
	const run = createPetBagRun();
	const quest = item( 0, 777 );
	const junk = item( 1, 888, { quantity: 3 } );
	const sun = item( 2, 999, { nativeFields: { rarity: 2, itemClass: 30 } } );
	let bag = [ quest, junk, sun ];
	const slots = { capacity: 45, equipment: 13 };
	const caps = new Map();

	run.start( "sell", 500 );
	const s1 = run.step( {
		record: pet( bag ),
		petItems: bag,
		playerItems: [],
		slots,
		caps,
		pending: false,
		error: null,
		locked: false
	} );
	assert.deepEqual( s1, { move: null, sell: { slot: 0, quantity: 1 }, ended: false } );

	// Server refuses slot 0 (e.g. unsellable quest item); runner skips slot 0 and moves to slot 1.
	const s2 = run.step( {
		record: pet( bag ),
		petItems: bag,
		playerItems: [],
		slots,
		caps,
		pending: false,
		error: "Cannot deal at shop",
		locked: false
	} );
	assert.deepEqual( s2, { move: null, sell: { slot: 1, quantity: 3 }, ended: false } );

	// Slot 1 sold; only quest (skipped) and SoSun (kept) remain -> run ends cleanly.
	bag = [ quest, sun ];
	const s3 = run.step( {
		record: pet( bag ),
		petItems: bag,
		playerItems: [],
		slots,
		caps,
		pending: false,
		error: null,
		locked: false
	} );
	assert.deepEqual( s3, { move: null, sell: null, ended: true } );
	assert.equal( run.action(), null );
});

test("createPetBagHud gates pick-pet actions and beside-shop on Experimental petBagActions (off vs on)", () => {
	const hud = createPetBagHud();
	const junk = item( 0, 888 );
	const sun = item( 1, 999, { nativeFields: { rarity: 2, itemClass: 30 } } );
	const record = pet( [ junk, sun ] );
	/** @type {any} */
	const game = {
		target: 42,
		cosRecords: [ record ],
		shop: { npc: 42, name: "Blacksmith", offers: [], tabs: [], buyback: [] },
		inventoryPending: false
	};

	assert.equal( activePickPet( game )?.gid, 500 );
	assert.equal( canTransferPetBag( record, game ), true );
	assert.equal( canSellPetBag( record, game ), true );
	assert.equal( canSellPetBag( pet( [ sun ] ), game ), false );

	// Off (native default): pick-pet activations, beside-shop, and sell modal are all inactive.
	assert.deepEqual( hud.activate( PET_BAG_TRANSFER_ID, 500, game, false ), { kind: "none" } );
	assert.deepEqual( hud.activate( PET_BAG_SELL_ID, 500, game, false ), { kind: "none" } );
	assert.deepEqual( hud.activate( PET_BAG_SELL_SHOP_ID, 500, game, false ), { kind: "none" } );
	hud.openBesideShop( 500, false );
	assert.equal( hud.besideShop(), false );
	assert.equal( hud.toggleBesideShop( 500, false ), false );
	assert.equal( hud.activeBesideShopGid( game, false ), 0 );
	hud.openPetSellConfirm( 500 );
	assert.equal( hud.modalPrompt( game, false ), null );

	// Native transport Sell All still works with petBagActions off.
	/** @type {any} */
	const transportGame = { ...game, shop: { ...game.shop, cosGid: 700 } };
	assert.deepEqual( hud.activate( "cos-allsell", 700, transportGame, false ), { kind: "prices", npc: 42 } );
	assert.equal( hud.modalPrompt( transportGame, false )?.yes, "cos-allsell-yes" );
	assert.equal( hud.handleModalInput( { kind: "activate", id: "cos-allsell-no" }, false ).kind, "dirty" );

	// On (Experimental petBagActions enabled): transfer, sell confirmation, and beside-shop all work.
	assert.deepEqual( hud.activate( PET_BAG_TRANSFER_ID, 500, game, true ), { kind: "transfer", gid: 500 } );
	assert.deepEqual( hud.activate( PET_BAG_SELL_SHOP_ID, 500, game, true ), { kind: "handled" } );
	const prompt = hud.modalPrompt( game, true );
	assert.ok( prompt );
	assert.ok( prompt.lines );
	assert.match( prompt.lines[0], /Sell 1 item/ );
	assert.match( prompt.lines[1], /SoS, SoM, and SoSun/ );

	// Clicking No cancels without selling.
	const no = hud.handleModalInput( { kind: "activate", id: PET_BAG_SELL_NO_ID }, false );
	assert.equal( no.kind, "dirty" );
	assert.equal( hud.modalPrompt( game, true ), null );

	// Reopen via pet bag Sell button and click Yes -> triggers pet-sell for gid 500.
	assert.deepEqual( hud.activate( PET_BAG_SELL_ID, 500, game, true ), { kind: "handled" } );
	const yes = hud.handleModalInput( { kind: "activate", id: PET_BAG_SELL_YES_ID }, false );
	assert.deepEqual( yes, { kind: "pet-sell", gid: 500 } );

	// Beside-shop opens/toggles when enabled, and clears if toggled off.
	hud.openBesideShop( 500, true );
	assert.equal( hud.besideShop(), true );
	assert.equal( hud.activeBesideShopGid( game, true ), 500 );
	assert.equal( hud.activeBesideShopGid( game, false ), 0 );
	assert.equal( hud.besideShop(), false );
	assert.equal( hud.toggleBesideShop( 500, true ), true );
	assert.equal( hud.toggleBesideShop( 500, true ), false );
});
