/*
===========================================================================

gold-caps.test.mjs - the port-only raised stall and warehouse gold caps

SRO_RAISED_GOLD_CAPS raises the stall price editor from 1,000,000,000 to
10,000,000,000 and the warehouse gold deposit dialog from 100,000,000 to
1,000,000,000; a shard may instead publish its own deposit cap (up to the
u32 a gold move carries), and the dialog clamps to that. Off, both stay
native, and the offer wire stays u32.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const stall = await import( "../../src/engine/foundation/gameplay/stall.ts" );
const hud = await import( "../../src/engine/runtime/ui/hud/stall-hud.ts" );
const storage = await import( "../../src/engine/foundation/gameplay/storage-room.ts" );
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);

const POTION = 3630, OWNER = 0x30d41;
const refs = new Map( [ [ POTION, 0x60 | 0x0c ] ] );
const u16 = ( /** @type {number} */ v ) => [ v & 255, v >> 8 & 255 ];
const u32 = ( /** @type {number} */ v ) => [ v & 255, v >> 8 & 255, v >> 16 & 255, v >>> 24 ];
const u64 = ( /** @type {number|bigint} */ v ) => {
	const b = BigInt( v );
	return Array.from( { length: 8 }, ( _, i ) => Number( b >> BigInt( i * 8 ) & 255n ) );
};
const wstr = ( /** @type {string} */ s ) => [
	...u16( s.length ),
	...Array.from( s ).flatMap( c => u16( c.charCodeAt( 0 ) ) )
];
const frame = ( /** @type {number} */ opcode, /** @type {number[]} */ bytes ) => ({
	opcode,
	payload: Uint8Array.from( bytes )
});

/*
================
pricePrompt

The owner's price prompt for five potions.
================
*/
const pricePrompt = () => ({
	kind: /** @type {const} */ ("price"),
	slot: 0,
	bagSlot: 13,
	carried: 5,
	quantity: "5",
	price: "0",
	modify: false
});

test("the price prompt clamps at the native billion or the raised ten billion", () => {
	for (
		const [raised, limit] of /** @type {[boolean, number][]} */ ([
			[ false, hud.STALL_PRICE_LIMIT ],
			[ true, hud.STALL_PRICE_LIMIT_RAISED ]
		])
	) {
		const box = hud.createStallHud( raised );
		box.open( pricePrompt() );
		box.type( "price", "99999999999" );
		assert.equal( /** @type {any} */ (box.prompt()).price, String( limit ) );
		// The raised cap needs the eleventh digit; the native one stops at ten.
		assert.equal( String( limit ).length, raised ? 11 : 10 );
	}
});

test("raised gold caps carry a ten-billion offer across the stall wire", () => {
	const owner = { ...stall.emptyStall(), phase: /** @type {const} */ ("owner") };
	const added = stall.stallRequest( owner, {
		kind: "stall-add",
		slot: 0,
		bagSlot: 13,
		quantity: 1,
		price: 10000000000
	}, true );
	const p = added.frames[0].payload;
	const v = new DataView( p.buffer, p.byteOffset, p.byteLength );
	// [kind 2][slot][bag][u16 count][u64 price][u32 category][u8]
	assert.equal( p[0], 2 );
	assert.equal( v.getBigUint64( 5, true ), 10000000000n );

	// [1][u32 owner][wstr greeting][u8 open][u8 mode] offers [u8 visitors]
	const visit = frame( 0xb61f, [
		1,
		...u32( OWNER ),
		...wstr( "Hi" ),
		1,
		0,
		0,
		...u32( POTION ),
		...u16( 1 ),
		13,
		...u16( 1 ),
		...u64( 10000000000 ),
		0xff,
		0
	] );
	const outcome = defined( stall.stallFrame( stall.emptyStall(), visit, {
		localGid: OWNER,
		refs,
		widePrice: true
	} ) );
	assert.equal( outcome.state.offers[0]?.price, 10000000000 );

	// Off, the same command keeps the native u32 field.
	const narrow = stall.stallRequest(
		owner,
		{ kind: "stall-add", slot: 0, bagSlot: 13, quantity: 1, price: 1 },
		false
	);
	assert.equal( narrow.frames[0].payload.length, p.length - 4 );
});

test("the warehouse deposit dialog caps at 100m without a published cap and at the shard's cap with one", () => {
	assert.equal( storage.storageGoldDepositLimit( undefined ), 100000000n );
	assert.equal( storage.storageGoldDepositLimit( 1000000000 ), 1000000000n );
	assert.equal( storage.storageGoldDepositLimit( 4294967295 ), 4294967295n );
	assert.equal( storage.storageGoldDepositLimit( 0 ), 100000000n );
	assert.equal( storage.storageGoldDepositLimit( 1.5 ), 100000000n );
	assert.equal( storage.storageGoldDepositLimit( 10000000000 ), 10000000000n );
	assert.equal( storage.storageGoldDepositLimit( Number.MAX_SAFE_INTEGER + 1 ), 100000000n );
	for (
		const [published, limit] of /** @type {[number | undefined, number][]} */ ([
			[ undefined, 100000000 ],
			[ 2000000000, 2000000000 ]
		])
	) {
		const sent = [],
			f = uiFixture(
				/** @type {() => void} */ (/** @param {any} command */ command => {
					sent.push( command );
				})
			);
		try {
			const game = {
				...f.state.gameplay,
				inventoryPending: false,
				...(published !== undefined ? { storageGoldDepositLimit: published } : {}),
				progression: { gold: "5000000000", masteries: [] },
				storage: { npc: 7, phase: "open", capacity: 150, gold: "0", items: [] }
			};
			const state = { ...f.state, gameplay: game };
			let now = 0, scene;
			const click = ( /** @type {string} */ id ) => {
				f.ui.event( { kind: "activate", id } );
				scene = f.ui.step( state, ++now ) ?? scene;
			};
			f.ui.step( state, now );
			click( "inventory-gold" );
			const raw = String( limit * 2 );
			f.ui.event( {
				kind: "edit",
				id: "gold-amount",
				value: raw,
				start: raw.length,
				end: raw.length,
				composing: false
			} );
			scene = f.ui.step( state, ++now ) ?? scene;
			assert.equal(
				defined( scene ).controls.find( c => c.id === "gold-amount" )?.value,
				String( limit ),
				"the deposit draft clamps to the shard's cap"
			);
			click( "drop-gold" );
			assert.deepEqual( sent.pop(), {
				kind: "gameplay",
				command: {
					kind: "storage-move",
					move: { type: 0x0c, source: 0, destination: 0, quantity: 0, gold: limit }
				}
			} );
		} finally {
			f.dispose();
		}
	}
});

test("a retained shop catalog does not block the storage deposit dialog", () => {
	for ( const raised of [ false, true ] ) {
		const sent = [],
			f = uiFixture(
				/** @type {() => void} */ (/** @param {any} command */ command => {
					sent.push( command );
				})
			);
		try {
			const game = {
				...f.state.gameplay,
				inventoryPending: false,
				raisedGoldCaps: raised,
				progression: { gold: "2000000000", masteries: [] },
				// The merchant is closed: its catalog is retained, but no
				// shop panel is open. The warehouse keeper holds storage.
				shop: { npc: 9, name: "Merchant", offers: [] },
				target: 7,
				storage: { npc: 7, phase: "open", capacity: 150, gold: "500", items: [] }
			};
			const state = { ...f.state, gameplay: game };
			let now = 0, scene;
			const click = ( /** @type {string} */ id ) => {
				f.ui.event( { kind: "activate", id } );
				scene = f.ui.step( state, ++now ) ?? scene;
			};
			f.ui.step( state, now );
			// Withdraw opens in the same fixture.
			click( "storage-gold" );
			scene = f.ui.step( state, ++now ) ?? scene;
			assert.ok(
				defined( scene ).controls.some( c => c.id === "gold-amount" ),
				"the withdraw dialog opens"
			);
			click( "gold-cancel" );
			// The inventory Gold button still routes to deposit despite
			// the retained catalog.
			click( "inventory-gold" );
			scene = f.ui.step( state, ++now ) ?? scene;
			assert.ok(
				defined( scene ).controls.some( c => c.id === "gold-amount" ),
				"the deposit dialog opens after shopping"
			);
			f.ui.event( {
				kind: "edit",
				id: "gold-amount",
				value: "100",
				start: 3,
				end: 3,
				composing: false
			} );
			scene = f.ui.step( state, ++now ) ?? scene;
			click( "drop-gold" );
			assert.deepEqual( sent.pop(), {
				kind: "gameplay",
				command: {
					kind: "storage-move",
					move: { type: 0x0c, source: 0, destination: 0, quantity: 0, gold: 100 }
				}
			} );
		} finally {
			f.dispose();
		}
	}
});

/*
================
str

A length-prefixed byte string (the sold notice's buyer name).
================
*/
const str = ( /** @type {string} */ value ) => [
	...u16( value.length ),
	...Array.from( value, c => c.charCodeAt( 0 ) )
];

/*
================
priceOffer

An owner's offer in the local state, before a frame replaces its price.
================
*/
const priceOffer = ( /** @type {number} */ slot, /** @type {number} */ price ) => ({
	slot,
	bagSlot: 13 + slot,
	quantity: 5,
	price,
	item: {
		slot: 13 + slot,
		refObjId: POTION,
		typeFlags: 0x60c,
		quantity: 5,
		plus: 0,
		durability: 0,
		variance: "0",
		magic: [],
		name: "Potion"
	}
});

test("the stall-modify request and both offer decoders follow the price width", () => {
	const owner = { ...stall.emptyStall(), phase: /** @type {const} */ ("owner") };
	const wide = stall.stallRequest( owner, {
		kind: "stall-modify",
		slot: 0,
		quantity: 5,
		price: 10000000000
	}, true );
	const widePayload = wide.frames[0].payload;
	const wideView = new DataView( widePayload.buffer, widePayload.byteOffset, widePayload.byteLength );
	// [kind 1][slot][u16 count][u64 price][u8]
	assert.equal( widePayload.length, 13 );
	assert.equal( wideView.getBigUint64( 4, true ), 10000000000n );

	const narrow = stall.stallRequest( owner, {
		kind: "stall-modify",
		slot: 0,
		quantity: 5,
		price: 1000000000
	}, false );
	const narrowPayload = narrow.frames[0].payload;
	assert.equal( narrowPayload.length, 9 );
	assert.equal( new DataView( narrowPayload.buffer ).getUint32( 4, true ), 1000000000 );

	// 0xB1A8 kind 1: [1][kind][slot][u16 count][price][u8 code]
	const ownerState = { ...owner, offers: [ priceOffer( 0, 1 ) ] };
	const modified = ( /** @type {number[]} */ priceBytes ) =>
		frame( 0xb1a8, [ 1, 1, 0, ...u16( 5 ), ...priceBytes, 0 ] );
	const wideOutcome = defined( stall.stallFrame(
		ownerState,
		modified( u64( 10000000000 ) ),
		{ localGid: OWNER, refs, widePrice: true }
	) );
	assert.equal( wideOutcome.state.offers[0]?.price, 10000000000 );
	const narrowOutcome = defined( stall.stallFrame(
		ownerState,
		modified( u32( 1000000000 ) ),
		{ localGid: OWNER, refs, widePrice: false }
	) );
	assert.equal( narrowOutcome.state.offers[0]?.price, 1000000000 );

	// 0x3260 kind 4: [4][slot][str buyer] offers left.
	const sold = ( /** @type {number[]} */ priceBytes ) =>
		frame( 0x3260, [
			4,
			0,
			...str( "Buyer" ),
			1,
			...u32( POTION ),
			...u16( 5 ),
			14,
			...u16( 5 ),
			...priceBytes,
			0xff
		] );
	const soldState = { ...owner, offers: [ priceOffer( 0, 1 ), priceOffer( 1, 1 ) ] };
	const wideSold = defined( stall.stallFrame( soldState, sold( u64( 10000000000 ) ), {
		localGid: OWNER,
		refs,
		widePrice: true
	} ) );
	assert.equal( wideSold.state.offers[0]?.price, 10000000000 );
	const narrowSold = defined( stall.stallFrame( soldState, sold( u32( 1000000000 ) ), {
		localGid: OWNER,
		refs,
		widePrice: false
	} ) );
	assert.equal( narrowSold.state.offers[0]?.price, 1000000000 );
});

test("the price edit control publishes the raised digit width and accepts eleven digits", () => {
	for (
		const [raised, maxLength, expected] of /** @type {[boolean, number, string][]} */ ([
			[ false, 10, "1000000000" ],
			[ true, 11, "10000000000" ]
		])
	) {
		const f = uiFixture();
		try {
			const item = {
				slot: 13,
				refObjId: POTION,
				typeFlags: 0x60c,
				quantity: 5,
				plus: 0,
				durability: 0,
				variance: "0",
				magic: [],
				name: "Potion",
				icon: "item/etc/hp_potion_01.ddj"
			};
			Object.assign( f.state.gameplay, {
				raisedGoldCaps: raised,
				inventory: [ item ],
				stall: {
					...stall.emptyStall(),
					phase: /** @type {const} */ ("owner"),
					owner: 1,
					open: false,
					offers: [ { slot: 0, bagSlot: 13, quantity: 5, price: 1, item } ]
				}
			} );
			f.ui.step( f.state, 0 );
			f.ui.event( { kind: "key", code: "KeyI" } );
			let scene = f.ui.step( f.state, 1 );
			f.ui.event( { kind: "activate", id: "stall-modify:0" } );
			scene = f.ui.step( f.state, 2 ) ?? scene;
			const priceControl = () => defined( scene ).controls.find( c => c.id === "stall-prompt-price" );
			assert.equal( priceControl()?.maxLength, maxLength );
			f.ui.event( {
				kind: "edit",
				id: "stall-prompt-price",
				value: "10000000000",
				start: 11,
				end: 11,
				composing: false
			} );
			scene = f.ui.step( f.state, 3 ) ?? scene;
			assert.equal( priceControl()?.value, expected );
		} finally {
			f.dispose();
		}
	}
});

test("a warehouse deposit above the u32 range travels wide; every other gold move stays native", () => {
	const move = ( type, gold ) =>
		storage.storageMoveRequest( 17, { type, source: 0, destination: 0, quantity: 0, gold } );
	// The native four bytes up to 4,294,967,295.
	const narrow = move( storage.STORAGE_GOLD_DEPOSIT, 4294967295 );
	assert.equal( narrow.payload.length, 5 );
	assert.equal( new DataView( narrow.payload.buffer ).getUint32( 1, true ), 4294967295 );
	// Above it, a deposit carries a u64 (server item/wire WideGoldDeposit).
	const wide = move( storage.STORAGE_GOLD_DEPOSIT, 10000000000 );
	assert.equal( wide.payload.length, 9 );
	assert.equal( wide.payload[0], storage.STORAGE_GOLD_DEPOSIT );
	assert.equal( new DataView( wide.payload.buffer ).getBigUint64( 1, true ), 10000000000n );
	// The guild warehouse's deposit takes the same wide form.
	const guild = storage.storageMoveRequest( 17, {
		type: storage.STORAGE_GOLD_DEPOSIT,
		source: 0,
		destination: 0,
		quantity: 0,
		gold: 10000000000
	}, true );
	assert.equal( guild.payload.length, 9 );
	assert.equal( guild.payload[0], 0x20 );
	// A withdrawal takes a raised deposit back in the same wide form (#6112).
	const back = move( storage.STORAGE_GOLD_WITHDRAW, 10000000000 );
	assert.equal( back.payload.length, 9 );
	assert.equal( back.payload[0], storage.STORAGE_GOLD_WITHDRAW );
	assert.equal( new DataView( back.payload.buffer ).getBigUint64( 1, true ), 10000000000n );
	const guildBack = storage.storageMoveRequest( 17, {
		type: storage.STORAGE_GOLD_WITHDRAW,
		source: 0,
		destination: 0,
		quantity: 0,
		gold: 10000000000
	}, true );
	assert.equal( guildBack.payload.length, 9 );
	assert.equal( guildBack.payload[0], 0x21 );
	assert.equal( move( storage.STORAGE_GOLD_WITHDRAW, 4294967295 ).payload.length, 5 );
});

test("the withdraw cap is the native u32 unless the shard publishes a wider deposit cap", () => {
	assert.equal( storage.storageGoldWithdrawLimit(), 4294967295n );
	assert.equal( storage.storageGoldWithdrawLimit( 100000000 ), 4294967295n );
	assert.equal( storage.storageGoldWithdrawLimit( 10000000000 ), 10000000000n );
});

test("a wide deposit's echo settles the room instead of ending the session", () => {
	const sent = [];
	const game = createGameplay( frame => sent.push( frame ) );
	game.bootstrap( {
		simulationProtocolVersion: 1,
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		storageGoldDepositLimit: 10000000000,
		character: { gold: "12000000000" },
		refItemSnapshot: [ { refObjId: 1, typeFlags: 0xec } ]
	} );
	const npc = {
		refObjId: 1,
		gid: 7,
		name: "Warehouse",
		kind: /** @type {const} */ ("npc"),
		regionId: 1,
		x: 0,
		y: 0,
		z: 0,
		heading: 0
	};
	game.seed( { ...npc, gid: 1, kind: /** @type {const} */ ("player") } );
	game.command( { kind: "select", gid: 7 }, 0, npc );
	const grant = Buffer.alloc( 11 );
	grant[0] = 1;
	grant.writeUInt32LE( 7, 1 );
	grant.writeUInt32LE( 4, 6 );
	game.receive( frame( 0xb45a, [ ...grant ] ), 1 );
	game.command( { kind: "storage-open", gid: 7 }, 2, undefined );
	game.receive( frame( 0x3126, u64( 0 ) ), 3 );
	game.receive( frame( 0x321a, [ 150, 0 ] ), 4 );
	game.receive( frame( 0xb338, [ 1, 4, 0, 0, 0 ] ), 5 );

	game.command(
		{ kind: "storage-move", move: { type: 0x0c, source: 0, destination: 0, quantity: 0, gold: 6000000000 } },
		6,
		undefined
	);
	const request = defined( sent.pop(), "deposit request" );
	assert.equal( request.opcode, 0x706d );
	assert.equal( request.payload.length, 9 );
	// The wide echo: [1][0x0C][u64 amount]. The settle used to match only
	// the six-byte narrow form and threw on this one, which ended the
	// session on the first deposit past 4,294,967,295
	// (BR-261129-1959-9E49); the deposit itself had already committed.
	game.receive( frame( 0xb06d, [ 1, 0x0c, ...u64( 6000000000 ) ] ), 7 );
	game.receive( frame( 0x30b3, [ 1, ...u64( 6000000000 ), 0 ] ), 8 );
	const after = defined( game.take(), "snapshot" );
	assert.equal( after.storage?.gold, "6000000000" );
	assert.equal( after.progression?.gold, "6000000000" );
	// The same amount comes back in one wide withdrawal, echoed wide (#6112).
	game.command(
		{ kind: "storage-move", move: { type: 0x0b, source: 0, destination: 0, quantity: 0, gold: 6000000000 } },
		9,
		undefined
	);
	const withdraw = defined( sent.pop(), "withdraw request" );
	assert.equal( withdraw.payload.length, 9 );
	game.receive( frame( 0xb06d, [ 1, 0x0b, ...u64( 6000000000 ) ] ), 10 );
	game.receive( frame( 0x30b3, [ 1, ...u64( 12000000000 ), 0 ] ), 11 );
	const back = defined( game.take(), "snapshot after the withdrawal" );
	assert.equal( back.storage?.gold, "0" );
	assert.equal( back.progression?.gold, "12000000000" );
});

test("the withdraw draft clamps to one move's width, so confirming always sends", () => {
	for (
		const [room, draft, gold, published] of /** @type {[string, string, number, number | undefined][]} */ ([
			[ "6000000000", "4294967295", 4294967295, undefined ],
			[ "3000000000", "3000000000", 3000000000, undefined ],
			// A shard with a wider deposit cap takes the room back in one move (#6112).
			[ "6000000000", "6000000000", 6000000000, 10000000000 ],
			[ "12000000000", "10000000000", 10000000000, 10000000000 ]
		])
	) {
		const sent = [],
			f = uiFixture(
				/** @type {() => void} */ (/** @param {any} command */ command => {
					sent.push( command );
				})
			);
		try {
			const game = {
				...f.state.gameplay,
				inventoryPending: false,
				progression: { gold: "0", masteries: [] },
				storage: { npc: 7, phase: "open", capacity: 150, gold: room, items: [] },
				...(published !== undefined ? { storageGoldDepositLimit: published } : {})
			};
			const state = { ...f.state, gameplay: game };
			let now = 0, scene;
			const click = ( /** @type {string} */ id ) => {
				f.ui.event( { kind: "activate", id } );
				scene = f.ui.step( state, ++now ) ?? scene;
			};
			f.ui.step( state, now );
			click( "storage-gold" );
			f.ui.event( {
				kind: "edit",
				id: "gold-amount",
				value: room,
				start: room.length,
				end: room.length,
				composing: false
			} );
			scene = f.ui.step( state, ++now ) ?? scene;
			assert.equal(
				defined( scene ).controls.find( c => c.id === "gold-amount" )?.value,
				draft,
				"the withdraw draft clamps to the move's width"
			);
			// 528EFD and 528F2A name the storage's box and its button.
			const { label } = defined( defined( scene ).controls.find( c => c.id === "drop-gold" ) );
			assert.equal( label, "Take" );
			click( "drop-gold" );
			assert.deepEqual( sent.pop(), {
				kind: "gameplay",
				command: {
					kind: "storage-move",
					move: { type: 0x0b, source: 0, destination: 0, quantity: 0, gold }
				}
			} );
		} finally {
			f.dispose();
		}
	}
});

test("the ground drop draft clamps to the item move's native ceiling, so what is typed is what drops", () => {
	for (
		const [carried, typed, draft, amount] of /** @type {[string, string, string, number][]} */ ([
			[ "500000000", "500000000", "100000000", 100000000 ],
			[ "50000000", "50000000", "50000000", 50000000 ],
			[ "30000000", "99999999", "30000000", 30000000 ]
		])
	) {
		const sent = [],
			f = uiFixture(
				/** @type {() => void} */ (/** @param {any} command */ command => {
					sent.push( command );
				})
			);
		try {
			const game = {
				...f.state.gameplay,
				inventoryPending: false,
				progression: { gold: carried, masteries: [] }
			};
			const state = { ...f.state, gameplay: game };
			let now = 0, scene;
			const click = ( /** @type {string} */ id ) => {
				f.ui.event( { kind: "activate", id } );
				scene = f.ui.step( state, ++now ) ?? scene;
			};
			f.ui.step( state, now );
			f.ui.event( { kind: "key", code: "KeyI" } );
			scene = f.ui.step( state, ++now ) ?? scene;
			click( "inventory-gold" );
			f.ui.event( {
				kind: "edit",
				id: "gold-amount",
				value: typed,
				start: typed.length,
				end: typed.length,
				composing: false
			} );
			scene = f.ui.step( state, ++now ) ?? scene;
			assert.equal(
				defined( scene ).controls.find( c => c.id === "gold-amount" )?.value,
				draft,
				"the drop draft clamps to the native ceiling over the carried gold"
			);
			click( "drop-gold" );
			assert.deepEqual( sent.pop(), {
				kind: "gameplay",
				command: { kind: "gold-drop", amount }
			} );
		} finally {
			f.dispose();
		}
	}
});

test("the world entry's deposit cap above the u32 range reaches the dialog", () => {
	// The worker reads the published value through this rule; a u32-only
	// check dropped 10,000,000,000 and kept the native 100,000,000.
	assert.equal( storage.publishedStorageGoldDepositLimit( 10000000000 ), 10000000000 );
	assert.equal( storage.publishedStorageGoldDepositLimit( 1000000000 ), 1000000000 );
	assert.equal( storage.publishedStorageGoldDepositLimit( 0 ), undefined );
	assert.equal( storage.publishedStorageGoldDepositLimit( 2 ** 53 ), undefined );
	assert.equal( storage.publishedStorageGoldDepositLimit( "10000000000" ), undefined );
	assert.equal( storage.publishedStorageGoldDepositLimit( undefined ), undefined );
	assert.equal( storage.storageGoldDepositLimit( 10000000000 ), 10000000000n );
});
