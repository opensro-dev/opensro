/*
===========================================================================

cos-pickup.test.mjs - native pet pickup filters, wire and retry lifecycle

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createCosPickup, cosPickupRequest } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/cos-pickup.ts"
);
const {
	PICKUP_KIND_ALL,
	PICKUP_KIND_ALCHEMY,
	PICKUP_KIND_EQUIPMENT,
	PICKUP_KIND_GOLD,
	PICKUP_KIND_EVENT,
	PICKUP_KIND_OTHER,
	PICKUP_KIND_POTIONS,
	PICKUP_KIND_STONES,
	pickupItemKind
} = await import( "../../src/engine/foundation/gameplay/ground-item.ts" );
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);

test("gameplay frame loop sends automatic pickup and consumes native completion", () => {
	const f = fixture();
	const sent = [];
	const gameplay = createGameplay( frame => sent.push( frame ), undefined, undefined, f.frame.read );
	gameplay.bootstrap( {
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		refObjSnapshot: [ { kind: "cos", refObjId: 9, tidWord: 0x21c6 } ]
	} );
	gameplay.worldReady();
	gameplay.seed( f.frame.local );
	const record = new Uint8Array( 29 );
	const view = new DataView( record.buffer );
	view.setUint32( 0, 2, true );
	view.setUint32( 4, 9, true );
	view.setUint32( 8, 100, true );
	view.setUint32( 16, 0xc7, true );
	record[22] = 28;
	gameplay.receive( { opcode: 0x3158, payload: record }, 0 );
	gameplay.entityLifecycle( { kind: "spawn", entity: f.drop( 10, 20 ) } );
	gameplay.entityLifecycle( { kind: "spawn", entity: f.drop( 11, 30 ) } );
	gameplay.step( 0, f.frame.local );
	assert.deepEqual( sent, [ cosPickupRequest( 2, 10 ) ] );
	gameplay.step( 1, f.frame.local );
	assert.equal( sent.length, 1 );
	gameplay.command( { kind: "cos-pickup", gid: 2, target: 12 }, 1, f.pet, f.frame.local );
	const receipt = { opcode: 0xb06d, payload: Uint8Array.of( 1, 0x11, 2, 0, 0, 0, 254, 10, 0, 0, 0 ) };
	gameplay.receive( receipt, 1 );
	assert.equal( gameplay.take()?.inventoryPending, true );
	gameplay.receive( { opcode: 0xb69e, payload: Uint8Array.of( 1, 8, 2, 0, 0, 0, 10, 0, 0, 0 ) }, 2 );
	gameplay.receive( { opcode: 0xb06d, payload: Uint8Array.of( 2, 1 ) }, 2 );
	assert.equal( gameplay.take()?.inventoryPending, false );
	// A pet pickup holds no lock: a stray receipt applies and arms nothing.
	gameplay.receive( receipt, 2 );
	assert.equal( gameplay.take()?.inventoryPending ?? false, false );
	gameplay.step( 2, f.frame.local );
	assert.deepEqual( sent[2], cosPickupRequest( 2, 11 ) );
	gameplay.receive( { opcode: 0xb69e, payload: Uint8Array.of( 2, 8, 0xb4, 2, 0, 0, 0, 11, 0, 0, 0 ) }, 3 );
	// Port-only, not native (owner 2026-11-21: the default, no row): a full
	// bag sends no 0x705B disable; pickup stays on (cos-pickup.ts result).
	assert.equal( sent.length, 3 );
	const fullBag = gameplay.take();
	assert.equal( fullBag?.cosRecords?.[0]?.commandMode, 0xc7 );
	assert.equal( fullBag?.notices?.at( -1 )?.key, "UIIT_MSG_COSPETERR_CANT_PICKITEM1" );
	gameplay.receive( { opcode: 0xb69e, payload: Uint8Array.of( 2, 8, 0xb5, 2, 0, 0, 0, 11, 0, 0, 0 ) }, 3 );
	assert.equal( gameplay.take()?.notices?.at( -1 )?.key, "UIIT_MSG_COSPETERR_CANT_PICKITEM2" );
	gameplay.receive( { opcode: 0xb05b, payload: Uint8Array.of( 1, 2, 0, 0, 0, 2, 0x47, 0, 0, 0 ) }, 3 );
	assert.equal( gameplay.take()?.cosRecords?.[0]?.commandMode, 0x47 );
	const follow = gameplay.command( { kind: "cos-follow", gid: 2 }, 4, f.pet, f.frame.local );
	assert.deepEqual( follow, { opcode: 0x769e, payload: Uint8Array.of( 2, 0, 0, 0, 9 ) } );
	assert.throws( () =>
		gameplay.command( { kind: "cos-follow", gid: 2 }, 5, { ...f.pet, ownerGid: 99 }, f.frame.local )
	);
	assert.throws( () =>
		gameplay.command( { kind: "cos-follow", gid: 2 }, 5, f.pet, { ...f.frame.local, mountedOn: 2 } )
	);
	// A world reset retires the pickup work: the next step sends nothing.
	const before = sent.length;
	gameplay.resetWorld();
	gameplay.step( 6, f.frame.local );
	assert.equal( sent.length, before );
});

test("a resumed entry restores the pickup pet's record and pickup (#5173)", () => {
	const f = fixture();
	const sent = [];
	const gameplay = createGameplay( frame => sent.push( frame ), undefined, undefined, f.frame.read );
	// The band-4 record as the server sends it: pickup on (0xc7), an
	// empty 28-slot bag.
	const petRecord = () => {
		const record = new Uint8Array( 29 );
		const view = new DataView( record.buffer );
		view.setUint32( 0, 2, true );
		view.setUint32( 4, 9, true );
		view.setUint32( 8, 100, true );
		view.setUint32( 16, 0xc7, true );
		record[22] = 28;
		return record;
	};
	gameplay.bootstrap( {
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		refObjSnapshot: [ { kind: "cos", refObjId: 9, tidWord: 0x21c6 } ]
	} );
	gameplay.worldReady();
	gameplay.seed( f.frame.local );
	gameplay.receive( { opcode: 0x3158, payload: petRecord() }, 0 );
	assert.equal( gameplay.take()?.cosRecords?.[0]?.gid, 2 );
	gameplay.entityLifecycle( { kind: "spawn", entity: f.drop( 10, 20 ) } );
	gameplay.step( 0, f.frame.local );
	assert.deepEqual( sent, [ cosPickupRequest( 2, 10 ) ] );
	// The transport drops and resumes in the same worker: the re-entry
	// answer states the constants digest it travels under, so its
	// refObjSnapshot stays home (#4421) while the bootstrap re-sends
	// the pet's record and spawns.
	gameplay.bootstrap( {
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		refObjSnapshot: null
	}, true );
	gameplay.worldReady();
	gameplay.seed( f.frame.local );
	gameplay.receive( { opcode: 0x3158, payload: petRecord() }, 1 );
	// The pet's controls bind again (its record is published) ...
	const restored = gameplay.take();
	assert.equal( restored?.cosRecords?.[0]?.gid, 2 );
	assert.equal( restored?.cosRecords?.[0]?.commandMode, 0xc7 );
	// ... and the pickup loop proposes drops again.
	gameplay.entityLifecycle( { kind: "spawn", entity: f.drop( 11, 20 ) } );
	gameplay.step( 2, f.frame.local );
	assert.deepEqual( sent.at( -1 ), cosPickupRequest( 2, 11 ) );
	gameplay.dispose();
});

/*
================
a pet pickup waits out the pet's approach

The server allows the approach 9000 ms (cosground.go) and answers on the
pet's next tick; the shared 10 s inventory wait left one second for that
tick and the network, and prod sessions ended on "(0xB06D move 17)". An
answer that never comes still resumes the session (world.ts).
================
*/
test("a pet pickup waits out the pet's approach before it times out", () => {
	const f = fixture();
	const gameplay = createGameplay( () => {}, undefined, undefined, f.frame.read );
	gameplay.bootstrap( {
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		refObjSnapshot: [ { kind: "cos", refObjId: 9, tidWord: 0x21c6 } ]
	} );
	gameplay.worldReady();
	gameplay.seed( f.frame.local );
	const record = new Uint8Array( 29 );
	const view = new DataView( record.buffer );
	view.setUint32( 0, 2, true );
	view.setUint32( 4, 9, true );
	view.setUint32( 8, 100, true );
	view.setUint32( 16, 0x47, true );
	record[22] = 28;
	gameplay.receive( { opcode: 0x3158, payload: record }, 0 );
	gameplay.command( { kind: "cos-pickup", gid: 2, target: 12 }, 1000, f.pet, f.frame.local );
	assert.equal( gameplay.take()?.inventoryPending, true );
	// The approach budget, the pet's next tick and a slow round trip.
	assert.doesNotThrow( () => gameplay.step( 1000 + 9000 + 2500, f.frame.local ) );
	assert.throws(
		() => gameplay.step( 1000 + 15000, f.frame.local ),
		/** @param {Error} error */ error =>
			error.cause === "inventory_transaction_timeout" && /0xB06D move 17/.test( error.message )
	);
});

test("pet cancellation retains the record until its removal notice and rejects foreign ownership", () => {
	const f = fixture();
	const sent = [];
	const gameplay = createGameplay( frame => sent.push( frame ) );
	gameplay.bootstrap( { refObjSnapshot: [ { kind: "cos", refObjId: 9, tidWord: 0x21c6 } ] } );
	gameplay.worldReady();
	gameplay.seed( f.frame.local );
	const record = new Uint8Array( 28 );
	const view = new DataView( record.buffer );
	view.setUint32( 0, 2, true );
	view.setUint32( 4, 9, true );
	view.setUint32( 8, 100, true );
	gameplay.receive( { opcode: 0x3158, payload: record }, 0 );
	gameplay.command( { kind: "cos-cancel", gid: 2 }, 1, f.pet, f.frame.local );
	assert.deepEqual( sent, [ { opcode: 0x756c, payload: Uint8Array.of( 2, 0, 0, 0 ) } ] );
	gameplay.receive( { opcode: 0xb56c, payload: Uint8Array.of( 1 ) }, 2 );
	assert.equal( gameplay.take()?.cosRecords?.length, 1 );
	for ( const payload of [ new Uint8Array(), Uint8Array.of( 2 ), Uint8Array.of( 1, 0 ), Uint8Array.of( 3 ) ] ) {
		assert.throws( () => gameplay.receive( { opcode: 0xb56c, payload }, 3 ), /cancellation/ );
	}
	assert.throws( () =>
		gameplay.command( { kind: "cos-cancel", gid: 2 }, 4, { ...f.pet, ownerGid: 99 }, f.frame.local )
	);
	assert.equal( sent.length, 1 );
	// The server's removal notice (0x3508 case 1, 4D2140) precedes the despawn.
	gameplay.receive( { opcode: 0x3508, payload: Uint8Array.of( 2, 0, 0, 0, 1 ) }, 5 );
	gameplay.receive( { opcode: 0x36ab, payload: Uint8Array.of( 2, 0, 0, 0 ) }, 5 );
	assert.equal( gameplay.take()?.cosRecords?.length, 0 );
	view.setUint32( 8, 0, true );
	record[23] = 1;
	gameplay.receive( { opcode: 0x3158, payload: record }, 6 );
	assert.throws( () => gameplay.command( { kind: "cos-follow", gid: 2 }, 7, f.pet, f.frame.local ) );
	gameplay.command( { kind: "cos-cancel", gid: 2 }, 7, f.pet, f.frame.local );
	assert.equal( sent.length, 2 );
	assert.equal( sent[1].opcode, 0x756c );
	gameplay.dispose();
});

test("ride toggle keeps native state-byte ordering and waits for server authority", () => {
	const f = fixture();
	const sent = [];
	const gameplay = createGameplay( frame => sent.push( frame ) );
	gameplay.bootstrap( { refObjSnapshot: [ { kind: "cos", refObjId: 9, tidWord: 0x11c6 } ] } );
	gameplay.worldReady();
	gameplay.seed( f.frame.local );
	const record = new Uint8Array( 21 );
	const view = new DataView( record.buffer );
	view.setUint32( 0, 2, true );
	view.setUint32( 4, 9, true );
	view.setUint32( 8, 100, true );
	gameplay.receive( { opcode: 0x3158, payload: record }, 0 );
	const command = { kind: "cos-ride", gid: 2, mounted: true };
	gameplay.command( { ...command, kind: "cos-ride" }, 0, f.pet, f.frame.local );
	assert.deepEqual( sent, [ { opcode: 0x74b5, payload: Uint8Array.of( 1, 2, 0, 0, 0 ) } ] );
	assert.equal( f.frame.local.mountedOn, undefined );
	assert.equal( gameplay.receive( { opcode: 0xb4b5, payload: Uint8Array.of( 2, 4 ) }, 1 ), true );
	assert.equal( gameplay.take()?.cosRecords?.[0]?.gid, 2 );
	for ( const payload of [ Uint8Array.of( 2 ), Uint8Array.of( 2, 4, 0 ), Uint8Array.of( 3, 4 ) ] ) {
		assert.throws( () => gameplay.receive( { opcode: 0xb4b5, payload }, 1 ), /ride result/ );
	}
	assert.throws( () => gameplay.command( { kind: "cos-ride", gid: 2, mounted: false }, 0, f.pet, f.frame.local ) );
	gameplay.command( { kind: "cos-ride", gid: 2, mounted: false }, 1, f.pet, { ...f.frame.local, mountedOn: 2 } );
	assert.deepEqual( sent[1], { opcode: 0x74b5, payload: Uint8Array.of( 0, 2, 0, 0, 0 ) } );
	assert.throws( () =>
		gameplay.command( { kind: "cos-ride", gid: 2, mounted: true }, 2, { ...f.pet, ownerGid: 99 }, f.frame.local )
	);
});

/*
================
fixture
================
*/
function fixture( mode = 0xc7 ) {
	const owner = createCosPickup();
	/** @type {import('../../src/engine/contracts/world').EntityState} */
	const local = {
		gid: 1,
		refObjId: 1,
		kind: "local-player",
		regionId: 0x6b4f,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		name: "Owner"
	};
	/** @type {import('../../src/engine/contracts/world').EntityState} */
	const pet = { ...local, gid: 2, refObjId: 9, kind: "cos", ownerGid: 1 };
	/** @type {import('../../src/engine/contracts/gameplay').CosRecord} */
	const record = { gid: 2, refObjId: 9, band: 4, hp: 100, mp: 0, status: 28, dead: false, commandMode: mode };
	const entities = new Map( [ [ local.gid, local ], [ pet.gid, pet ] ] );
	const frame = {
		now: 0,
		local,
		records: [ record ],
		sharedOwners: new Set( [ 3 ] ),
		read: gid => entities.get( gid )
	};
	/*
================
drop
================
	*/
	function drop( gid, x, typeFlags = 0x2ec, ownerJid = 0 ) {
		/** @type {import('../../src/engine/contracts/world').EntityState} */
		const entity = {
			...local,
			gid,
			kind: "ground-item",
			x,
			groundItem: { typeFlags, goldAmount: 10, ownerJid, tint: 0 }
		};
		entities.set( gid, entity );
		owner.track( { kind: "spawn", entity } );
		return entity;
	}
	return { owner, frame, entities, drop, pet };
}

test("native tag 8 request and nearest candidate preserve ordered-map tie breaks", () => {
	assert.deepEqual( [ ...cosPickupRequest( 2, 9 ).payload ], [ 2, 0, 0, 0, 8, 9, 0, 0, 0 ] );
	const f = fixture();
	f.drop( 11, 20 );
	f.drop( 10, 20 );
	f.drop( 9, 500 );
	assert.deepEqual( f.owner.step( f.frame ), [ cosPickupRequest( 2, 10 ) ] );
	assert.deepEqual( f.owner.step( { ...f.frame, now: 100 } ), [] );
	f.owner.result( { subtype: 1, selector: 8, gid: 2, itemGid: 10 }, 100 );
	assert.deepEqual( f.owner.step( { ...f.frame, now: 100 } ), [ cosPickupRequest( 2, 11 ) ] );
});

test("native category and reservation filters cover own, party, public and quest drops", () => {
	const f = fixture( 0x81 );
	f.drop( 4, 1, 0x2ec, 99 );
	f.drop( 5, 2, 0x2ec );
	f.drop( 6, 3, 0x2ec, 3 );
	f.drop( 7, 1, 0x82c, 1 );
	f.drop( 8, 1, 0x46c, 1 );
	assert.deepEqual( f.owner.step( f.frame ), [ cosPickupRequest( 2, 6 ) ] );
	f.owner.result( { subtype: 1, selector: 8, gid: 2, itemGid: 6 }, 0 );
	assert.deepEqual( f.owner.step( f.frame ), [] );
});

/*
================
the experimental item filter narrows the native loop by kind

Port-only (#841): with a kind mask the loop proposes only drops whose
kind (ground-item's pickupItemKind, from the documented type words) is
in the mask. It never widens: the native quest-special gate still wins
over a full mask, and no mask at all is the native loop.
================
*/
test("the experimental item filter narrows the native loop by kind and never widens it", () => {
	// Documented type words: gold heap 0x2ec, equipment 0x82c, HP potion
	// 0x08ec, elixir 0x0d6c, tablet 0x1dec, plain etc 0x06c.
	const cases = [
		[ 0x2ec, PICKUP_KIND_GOLD ],
		[ 0x82c, PICKUP_KIND_EQUIPMENT ],
		[ 0x08ec, PICKUP_KIND_POTIONS ],
		[ 0x0d6c, PICKUP_KIND_ALCHEMY ],
		[ 0x1dec, PICKUP_KIND_ALCHEMY ],
		[ 0x0dec, PICKUP_KIND_STONES ],
		[ 0x06c, PICKUP_KIND_OTHER ]
	];
	for ( const [typeFlags, kind] of cases ) {
		const admitted = fixture();
		admitted.drop( 10, 1, typeFlags );
		assert.deepEqual(
			admitted.owner.step( { ...admitted.frame, pickupKinds: kind } ),
			[ cosPickupRequest( 2, 10 ) ],
			`mask ${kind} admits its own drop 0x${typeFlags.toString( 16 )}`
		);
		const refused = fixture();
		refused.drop( 10, 1, typeFlags );
		assert.deepEqual(
			refused.owner.step( { ...refused.frame, pickupKinds: PICKUP_KIND_ALL & ~kind } ),
			[],
			`mask without ${kind} refuses 0x${typeFlags.toString( 16 )}`
		);
	}
	const empty = fixture();
	empty.drop( 10, 1, 0x2ec );
	assert.deepEqual( empty.owner.step( { ...empty.frame, pickupKinds: 0 } ), [] );
	const quest = fixture();
	quest.drop( 10, 1, 0x46c );
	assert.deepEqual( quest.owner.step( { ...quest.frame, pickupKinds: PICKUP_KIND_ALL } ), [] );
	const native = fixture();
	native.drop( 10, 1, 0x0d6c );
	assert.deepEqual( native.owner.step( native.frame ), [ cosPickupRequest( 2, 10 ) ] );
});

test("the item filter tells stones from the other alchemy items and knows the event items", () => {
	// Magic, attribute and special stones (TID4 1, 2, 7) against the elixir,
	// powder, tablet, material (4, 12) and catalyst (17) words.
	for ( const word of [ 0x0dec, 0x15ec, 0x3dec ] ) assert.equal( pickupItemKind( word ), PICKUP_KIND_STONES );
	for ( const word of [ 0x0d6c, 0x156c, 0x1dec, 0x25ec, 0x65ec, 0x8dec ] ) {
		assert.equal( pickupItemKind( word ), PICKUP_KIND_ALCHEMY );
	}
	// The Jewel Box and the snowflake share the plain 3/3/9 word with others.
	assert.equal( pickupItemKind( 0x04ec, 3862 ), PICKUP_KIND_EVENT );
	assert.equal( pickupItemKind( 0x04ec, 640028 ), PICKUP_KIND_EVENT );
	assert.equal( pickupItemKind( 0x04ec, 3863 ), PICKUP_KIND_OTHER );
});

test("native retry classes expire on simulation time and stale results cannot release a new command", () => {
	const f = fixture();
	f.drop( 4, 1 );
	f.owner.step( f.frame );
	f.owner.result( { subtype: 2, selector: 8, result: 0x13, gid: 2, itemGid: 4 }, 0 );
	assert.deepEqual( f.owner.step( { ...f.frame, now: 4999 } ), [] );
	assert.equal( f.owner.step( { ...f.frame, now: 5000 } ).length, 1 );
	f.owner.result( { subtype: 1, selector: 8, gid: 2, itemGid: 99 }, 5000 );
	assert.deepEqual( f.owner.step( { ...f.frame, now: 6000 } ), [] );
	f.owner.result( { subtype: 2, selector: 8, result: 0x14, gid: 2, itemGid: 4 }, 6000 );
	assert.deepEqual( f.owner.step( { ...f.frame, now: 8999 } ), [] );
	assert.equal( f.owner.step( { ...f.frame, now: 9000 } ).length, 1 );
});

/*
================
an owner-bag refusal holds back only its own drop

Port-only, not native (owner 2026-11-21: the default, no row): 0xB5 says
the owner's player bag is full, which
only a drop bound for that bag (a personal quest item) needs. The pet's own
bag still has room, so the next drop (here equipment) is proposed at once;
the refused drop returns after its hold or when bag space changes.
================
*/
test("an owner-bag refusal holds back only its own drop, never the pet", () => {
	const f = fixture();
	f.drop( 10, 1, 0x4ec, 1 );
	f.drop( 11, 5, 0x82c, 1 );
	assert.deepEqual( f.owner.step( f.frame ), [ cosPickupRequest( 2, 10 ) ] );
	f.owner.result( { subtype: 2, selector: 8, result: 0xb5, gid: 2, itemGid: 10 }, 0 );
	assert.deepEqual( f.owner.step( { ...f.frame, now: 1 } ), [ cosPickupRequest( 2, 11 ) ] );
	f.owner.result( { subtype: 1, selector: 8, gid: 2, itemGid: 11 }, 2 );
	f.entities.delete( 11 );
	f.owner.track( { kind: "despawn", gid: 11 } );
	assert.deepEqual( f.owner.step( { ...f.frame, now: 29999 } ), [] );
	assert.deepEqual( f.owner.step( { ...f.frame, now: 30000 } ), [ cosPickupRequest( 2, 10 ) ] );
	f.owner.result( { subtype: 2, selector: 8, result: 0xb5, gid: 2, itemGid: 10 }, 30000 );
	f.owner.spaceChanged();
	assert.deepEqual( f.owner.step( { ...f.frame, now: 30001 } ), [ cosPickupRequest( 2, 10 ) ] );
	// An item-share retry (0x9C) holds back the drop, not the pet.
	const share = fixture();
	share.drop( 10, 1, 0x4ec, 1 );
	share.drop( 11, 5, 0x82c, 1 );
	share.owner.step( share.frame );
	share.owner.result( { subtype: 2, selector: 8, result: 0x9c, gid: 2, itemGid: 10 }, 0 );
	assert.deepEqual( share.owner.step( { ...share.frame, now: 1 } ), [
		cosPickupRequest( 2, 11 )
	] );
	// The pet's own full bag (0xB4) still pauses every non-gold drop.
	f.owner.result( { subtype: 2, selector: 8, result: 0xb4, gid: 2, itemGid: 10 }, 30002 );
	f.drop( 12, 5, 0x82c, 1 );
	assert.deepEqual( f.owner.step( { ...f.frame, now: 40000 } ), [] );
});

test("a full bag keeps 0x80 enabled on 0xB4/0xB5, pauses non-gold items without spam, and resumes when bag space changes", () => {
	const f = fixture();
	const sent = [];
	const gameplay = createGameplay( frame => sent.push( frame ), undefined, undefined, f.frame.read );
	gameplay.bootstrap( {
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		refObjSnapshot: [ { kind: "cos", refObjId: 9, tidWord: 0x21c6 } ]
	} );
	gameplay.worldReady();
	gameplay.seed( f.frame.local );
	const record = new Uint8Array( 29 );
	const view = new DataView( record.buffer );
	view.setUint32( 0, 2, true );
	view.setUint32( 4, 9, true );
	view.setUint32( 8, 100, true );
	view.setUint32( 16, 0xc7, true );
	record[22] = 28;
	gameplay.receive( { opcode: 0x3158, payload: record }, 0 );
	// Spawn an equipment drop (20, typeFlags 0x82c), another non-gold drop (21, 0x06c), and a gold drop (22, 0x2ec).
	gameplay.entityLifecycle( { kind: "spawn", entity: f.drop( 20, 10, 0x82c ) } );
	gameplay.entityLifecycle( { kind: "spawn", entity: f.drop( 21, 20, 0x06c ) } );
	gameplay.entityLifecycle( { kind: "spawn", entity: f.drop( 22, 30, 0x2ec ) } );
	gameplay.step( 0, f.frame.local );
	assert.deepEqual( sent, [ cosPickupRequest( 2, 20 ) ] );
	// Server rejects equipment drop 20 with 0xB4 (pet bag full).
	gameplay.receive( { opcode: 0xb69e, payload: Uint8Array.of( 2, 8, 0xb4, 2, 0, 0, 0, 20, 0, 0, 0 ) }, 1 );
	// Port-only: no 0x705B disable is sent; bit 0x80 remains set.
	assert.equal( sent.length, 1 );
	const afterFull = gameplay.take();
	assert.equal( afterFull?.cosRecords?.[0]?.commandMode, 0xc7 );
	assert.equal( afterFull?.notices?.at( -1 )?.key, "UIIT_MSG_COSPETERR_CANT_PICKITEM1" );
	// Next step skips non-gold drops 20 and 21 (even past the 5000ms retry window) and picks up gold drop 22.
	gameplay.step( 6000, f.frame.local );
	assert.deepEqual( sent[1], cosPickupRequest( 2, 22 ) );
	gameplay.receive( { opcode: 0xb69e, payload: Uint8Array.of( 1, 8, 2, 0, 0, 0, 22, 0, 0, 0 ) }, 6001 );
	gameplay.step( 12000, f.frame.local );
	assert.equal( sent.length, 2 );
	// Freeing space in the pet bag (0xB06D 0x12 drop or 0xB05B behavior receipt) clears the non-gold pause.
	gameplay.receive( { opcode: 0xb05b, payload: Uint8Array.of( 1, 2, 0, 0, 0, 2, 0xc7, 0, 0, 0 ) }, 12002 );
	gameplay.step( 12003, f.frame.local );
	assert.deepEqual( sent[2], cosPickupRequest( 2, 20 ) );
	gameplay.dispose();
});

/*
================
the item filter reaches the pickup loop through the experimental slice

Port-only (#841): no mask (the row off) is the native loop; a gold-only
mask holds an elixir drop the native loop would take; clearing the mask
restores the native proposal.
================
*/
test("the item filter reaches the pickup loop through the experimental slice", () => {
	const f = fixture();
	const sent = [];
	const gameplay = createGameplay( frame => sent.push( frame ), undefined, undefined, f.frame.read );
	gameplay.bootstrap( {
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		refObjSnapshot: [ { kind: "cos", refObjId: 9, tidWord: 0x21c6 } ]
	} );
	gameplay.worldReady();
	gameplay.seed( f.frame.local );
	const record = new Uint8Array( 29 );
	const view = new DataView( record.buffer );
	view.setUint32( 0, 2, true );
	view.setUint32( 4, 9, true );
	view.setUint32( 8, 100, true );
	view.setUint32( 16, 0xc7, true );
	record[22] = 28;
	gameplay.receive( { opcode: 0x3158, payload: record }, 0 );
	gameplay.entityLifecycle( { kind: "spawn", entity: f.drop( 20, 10, 0x0d6c ) } );
	gameplay.entityLifecycle( { kind: "spawn", entity: f.drop( 21, 20, 0x0d6c ) } );
	gameplay.step( 0, f.frame.local );
	assert.deepEqual( sent, [ cosPickupRequest( 2, 20 ) ] );
	gameplay.receive( { opcode: 0xb69e, payload: Uint8Array.of( 1, 8, 2, 0, 0, 0, 20, 0, 0, 0 ) }, 1 );
	gameplay.experimental( {
		predictedRunUp: false,
		webTransport: false,
		jobKillNotices: true,
		dropPlusNotices: true,
		breakNotices: true,
		petPickupKinds: PICKUP_KIND_GOLD
	} );
	gameplay.step( 2, f.frame.local );
	assert.equal( sent.length, 1 );
	gameplay.experimental( {
		predictedRunUp: false,
		webTransport: false,
		jobKillNotices: true,
		dropPlusNotices: true,
		breakNotices: true,
		petPickupKinds: undefined
	} );
	gameplay.step( 3, f.frame.local );
	assert.deepEqual( sent[1], cosPickupRequest( 2, 21 ) );
	gameplay.dispose();
});

test("a pet walking behind its owner still asks for the drops it passes", () => {
	const f = fixture();
	f.drop( 4, 1 );
	f.entities.set( 2, { ...f.pet, moving: true } );
	assert.deepEqual( f.owner.step( f.frame ), [ cosPickupRequest( 2, 4 ) ] );
	assert.deepEqual( f.owner.step( f.frame ), [], "one request at a time" );
});

test("dead, disabled and foreign pets do not issue pickup; reset retires all work", () => {
	for ( const patch of [ { dead: true }, { hp: 0 }, { band: 3 }, { commandMode: 7 } ] ) {
		const f = fixture();
		f.drop( 4, 1 );
		assert.deepEqual( f.owner.step( { ...f.frame, records: [ { ...f.frame.records[0], ...patch } ] } ), [] );
	}
	const f = fixture();
	f.drop( 4, 1 );
	f.entities.set( 2, { ...f.pet, ownerGid: 99 } );
	assert.deepEqual( f.owner.step( f.frame ), [] );
	f.owner.clear();
	f.entities.set( 2, { ...f.pet, ownerGid: 1 } );
	assert.deepEqual( f.owner.step( f.frame ), [] );
});

test("ordinary riding horse uses its private record without a public owner tail", () => {
	const f = fixture();
	const sent = [];
	const gameplay = createGameplay( frame => sent.push( frame ) );
	gameplay.bootstrap( { refObjSnapshot: [ { kind: "cos", refObjId: 9, tidWord: 0x9c6 } ] } );
	gameplay.worldReady();
	gameplay.seed( f.frame.local );
	const horse = { ...f.pet, ownerGid: undefined };
	const record = new Uint8Array( 17 );
	const view = new DataView( record.buffer );
	view.setUint32( 0, 2, true );
	view.setUint32( 4, 9, true );
	view.setUint32( 8, 100, true );
	assert.throws( () =>
		gameplay.command( { kind: "cos-ride", gid: 2, mounted: false }, 0, horse, { ...f.frame.local, mountedOn: 2 } )
	);
	gameplay.receive( { opcode: 0x3158, payload: record }, 0 );
	gameplay.command( { kind: "cos-ride", gid: 2, mounted: false }, 1, horse, { ...f.frame.local, mountedOn: 2 } );
	assert.deepEqual( sent, [ { opcode: 0x74b5, payload: Uint8Array.of( 0, 2, 0, 0, 0 ) } ] );
	assert.equal( gameplay.take()?.activeCos?.gid, 2 );
	// The server's removal notice (0x3508 case 1, 4D2140) precedes the despawn.
	gameplay.receive( { opcode: 0x3508, payload: Uint8Array.of( 2, 0, 0, 0, 1 ) }, 2 );
	gameplay.receive( { opcode: 0x36ab, payload: Uint8Array.of( 2, 0, 0, 0 ) }, 2 );
	assert.equal( gameplay.take()?.cosRecords?.length, 0 );
	assert.throws( () => gameplay.command( { kind: "cos-ride", gid: 2, mounted: true }, 3, horse, f.frame.local ) );
	gameplay.dispose();
});

test("only a siege engine is ordered against a structure by its rider", () => {
	const f = fixture(), sent = /** @type {any[]} */ ([]);
	const gate = /** @type {const} */ ({
		gid: 50,
		kind: "structure",
		name: "Gate",
		refObjId: 77,
		heading: 0,
		regionId: 1,
		x: 0,
		y: 0,
		z: 0
	});
	const rider = { ...f.frame.local, mountedOn: 2 };
	const order = { opcode: 0x769e, payload: Uint8Array.of( 2, 0, 0, 0, 2, 50, 0, 0, 0 ) };
	for ( const band of [ 2, 10, 11 ] ) {
		const strikes = band !== 2;
		const gameplay = createGameplay( frame => sent.push( frame ) );
		gameplay.bootstrap( { refObjSnapshot: [ { kind: "cos", refObjId: 9, tidWord: 0x1c6 | band << 11 } ] } );
		gameplay.worldReady();
		gameplay.seed( f.frame.local );
		const record = new Uint8Array( 21 ), view = new DataView( record.buffer );
		view.setUint32( 0, 2, true );
		view.setUint32( 4, 9, true );
		view.setUint32( 8, 100, true );
		gameplay.receive( { opcode: 0x3158, payload: record }, 0 );
		sent.length = 0;
		const strike = () => gameplay.command( { kind: "cos-attack", gid: 50 }, 1, gate, rider );
		if ( strikes ) strike();
		else assert.throws( strike );
		assert.deepEqual( sent, strikes ? [ order ] : [], "band " + band );
		gameplay.dispose();
	}
});

/*
================
an arrival spawn burst proposes only drops the pet may take

BR-261126-1224-8083, the town-arrival shape: entering an area
republishes every ground item around the pet in one burst, and the
reporter read the result as his bag scrolls wandering into the pet.
The loop's whole vocabulary is the native tag-8 request (77DFA0): it
owns no frame that could move a bag item, so a burst can only ever
ask for ground drops. With pickup enabled and categories on but
"other players' items" off (0x87), of three Reverse Return Scroll
heaps - public, a stranger's, the owner's - only the owner's is
proposed; a public heap waits for the 0x40 bit. With pickup off
(7, the mode a freshly summoned pet carries) the same burst
proposes nothing at all.
================
*/
test("an arrival spawn burst proposes only drops the pet may take", () => {
	const scroll = 0x19ec; // ITEM_MALL_REVERSE_RETURN_SCROLL (3/3/3/3)
	const f = fixture();
	const sent = [];
	const gameplay = createGameplay( frame => sent.push( frame ), undefined, undefined, f.frame.read );
	gameplay.bootstrap( {
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		refObjSnapshot: [ { kind: "cos", refObjId: 9, tidWord: 0x21c6 } ]
	} );
	gameplay.worldReady();
	gameplay.seed( f.frame.local );
	const record = new Uint8Array( 29 );
	const view = new DataView( record.buffer );
	view.setUint32( 0, 2, true );
	view.setUint32( 4, 9, true );
	view.setUint32( 8, 100, true );
	view.setUint32( 16, 0x87, true );
	record[22] = 28;
	gameplay.receive( { opcode: 0x3158, payload: record }, 0 );
	// The arrival burst: three scroll heaps at once.
	gameplay.entityLifecycle( { kind: "spawn", entity: f.drop( 20, 3, scroll, 0 ) } );
	gameplay.entityLifecycle( { kind: "spawn", entity: f.drop( 21, 5, scroll, 99 ) } );
	gameplay.entityLifecycle( { kind: "spawn", entity: f.drop( 22, 10, scroll, 1 ) } );
	gameplay.step( 0, f.frame.local );
	assert.deepEqual( sent, [ cosPickupRequest( 2, 22 ) ] );
	gameplay.receive( { opcode: 0xb69e, payload: Uint8Array.of( 1, 8, 2, 0, 0, 0, 22, 0, 0, 0 ) }, 1 );
	gameplay.step( 2, f.frame.local );
	// The public and stranger heaps stay unproposed, and every frame
	// the loop ever sent is a COS command, never an item move.
	assert.equal( sent.length, 1 );
	assert.ok( sent.every( frame => frame.opcode === 0x769e ) );
	gameplay.dispose();

	const off = fixture( 7 );
	off.drop( 20, 3, scroll, 1 );
	assert.deepEqual( off.owner.step( off.frame ), [] );
});

test("a refused target stays retired through a republication until it despawns", () => {
	const f = fixture();
	const entity = f.drop( 901, 10 );
	f.owner.result( { selector: 8, subtype: 2, itemGid: 901, gid: 7, result: 2 }, 0 );
	f.owner.track( { kind: "spawn", entity } );
	assert.equal( f.owner.isRetired( 901 ), true );
	f.owner.track( { kind: "despawn", gid: 901 } );
	assert.equal( f.owner.isRetired( 901 ), false );
});

/*
================
a party member's quest drop waits until it turns public

Proposing it would earn a refusal that retires the drop for good, so the
pet would miss it once the reservation ends and anyone may take it.
================
*/
test("a party member's quest drop is not proposed until it turns public", () => {
	const QUEST = 0x4ec, TOMB_KEY = 22626, ALCHEMY_QUEST_ITEM = 24171, PET_GEAR = 30100;
	const f = fixture();
	const key = f.drop( 10, 10, QUEST, 3 );
	const tombKey = { ...key, refObjId: TOMB_KEY };
	f.entities.set( 10, tombKey );
	f.drop( 11, 20, 0x2ec, 1 );
	assert.deepEqual( f.owner.step( f.frame ), [ cosPickupRequest( 2, 11 ) ], "own loot comes first" );
	f.owner.result( { subtype: 1, selector: 8, gid: 2, itemGid: 11 }, 0 );
	assert.deepEqual( f.owner.step( f.frame ), [], "the member's key is left alone" );
	f.entities.set( 10, { ...tombKey, groundItem: { typeFlags: QUEST, goldAmount: 0, tint: 0 } } );
	assert.deepEqual( f.owner.step( { ...f.frame, now: 30001 } ), [ cosPickupRequest( 2, 10 ) ], "public" );

	for ( const [refObjId, owner] of [ [ TOMB_KEY, 1 ], [ ALCHEMY_QUEST_ITEM, 3 ], [ PET_GEAR, 3 ] ] ) {
		const g = fixture();
		g.entities.set( 10, { ...g.drop( 10, 10, QUEST, owner ), refObjId } );
		assert.deepEqual( g.owner.step( g.frame ), [ cosPickupRequest( 2, 10 ) ], refObjId + " of " + owner );
	}
});
