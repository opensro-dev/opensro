/*
===========================================================================

berserk-look.test.mjs - the Berserk look scrolls (port-only, SRO_BERSERK_LOOKS)

The worker decodes who has a running look whole or not at all. A Berserk
player with one wears the look's suit: the armour, the avatars and the
body's own parts leave, the weapon and the shield stay. Its aura is the
look's own record, without the plain Berserk's red body. A build without the
suits or the records shows the plain Berserk. The catalogs are fixtures.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { defined } from "../helpers/defined.mjs";
const { createBerserkLooks, OP_BERSERK_LOOK } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/berserk-look/berserk-look.ts"
);
const { berserkSuit, berserkLookRecord } = await import( "../../src/engine/foundation/animation/berserk-suit.ts" );
const { assembleEquipmentAppearance } = await import(
	"../../src/engine/foundation/animation/equipment-appearance.ts"
);
const { createCharacterEffects } = await import( "../../src/engine/runtime/characters/effects/effects.ts" );
const { createPresentationRandom } = await import( "../../src/engine/runtime/random/random.ts" );
const { effectScript } = await import( "../../src/engine/foundation/animation/effect-script.ts" );

const PLAYER = 7, PANDA = 1, PENGUIN = 2;
const PANDA_SUIT = 2100000001;
const SUITS = { [PANDA]: PANDA_SUIT };
const BERSERK = [ 0, 0, 1 ], CALM = [ 0, 0, 0 ];

function lookFrame( gid, look ) {
	const payload = new Uint8Array( 5 );
	new DataView( payload.buffer ).setUint32( 0, gid, true );
	payload[4] = look;
	return { opcode: OP_BERSERK_LOOK, payload };
}

test("the look frame is 0x3FE5, five bytes: object id then look", () => {
	assert.equal( OP_BERSERK_LOOK, 0x3fe5 );
	const owner = createBerserkLooks();
	assert.equal( owner.receive( { opcode: 0x3fcb, payload: new Uint8Array( 5 ) } ), false );
	assert.equal( owner.receive( lookFrame( 0x01020304, PANDA ) ), true );
	assert.equal( owner.receive( lookFrame( 9, PENGUIN ) ), true );
	assert.deepEqual( owner.all(), { [0x01020304]: PANDA, 9: PENGUIN } );
	owner.receive( lookFrame( 9, 0 ) );
	assert.deepEqual( owner.all(), { [0x01020304]: PANDA } );
	owner.clear();
	assert.deepEqual( owner.all(), {} );
});

test("a malformed look frame is a protocol error", () => {
	const owner = createBerserkLooks();
	assert.throws( () => owner.receive( { opcode: OP_BERSERK_LOOK, payload: new Uint8Array( 4 ) } ), /length/ );
	assert.throws( () => owner.receive( lookFrame( 1, 4 ) ), /look/ );
	assert.deepEqual( owner.all(), {} );
});

test("the suit is worn in Berserk alone, and only when the build has it", () => {
	const looks = { [PLAYER]: PANDA };
	const worn = ( appearanceState, running, suits ) =>
		berserkSuit( { gid: PLAYER, appearanceState }, running, suits )?.map( row => row.refObjId );
	assert.deepEqual( worn( BERSERK, looks, SUITS ), [ PANDA_SUIT ] );
	assert.equal( worn( CALM, looks, SUITS ), undefined );
	assert.equal( worn( undefined, looks, SUITS ), undefined );
	assert.equal( worn( BERSERK, {}, SUITS ), undefined );
	assert.equal( worn( BERSERK, { [PLAYER]: PENGUIN }, SUITS ), undefined );
	assert.equal( worn( BERSERK, looks, undefined ), undefined );
});

test("a look's record follows the Berserk it is worn in, and falls back without one", () => {
	const records = { HWANLOOKS_PANDA_01: {}, HWANLOOKS_PANDA_02: {}, HWANLOOKS_PENGUIN_01: {} };
	assert.equal( berserkLookRecord( PANDA, false, records ), "HWANLOOKS_PANDA_01" );
	assert.equal( berserkLookRecord( PANDA, true, records ), "HWANLOOKS_PANDA_02" );
	assert.equal( berserkLookRecord( PENGUIN, true, records ), undefined );
	assert.equal( berserkLookRecord( undefined, false, records ), undefined );
	assert.equal( berserkLookRecord( PANDA, false, null ), undefined );
});

/*
================
piece

An equipment catalog record with its published body under CH_M.
================
*/
function piece( glb, more ) {
	return {
		slot: null,
		armorClass: 0,
		thiefSuit: false,
		visualMask: 0,
		visualPriority: 150,
		model: "res/test.bsr",
		source: null,
		bodies: { CH_M: { glb, parts: [ "EQ0" ] } },
		...more
	};
}

test("the suit hides the body, the armour and a job suit, and keeps the weapon and the shield", () => {
	const equipment = {
		1: piece( "helmet", { slot: 0, visualMask: 1 } ),
		2: piece( "chest", { slot: 1, visualMask: 2 } ),
		3: piece( "legs", { slot: 4, visualMask: 16 } ),
		4: piece( "sword", { slot: 6, visualMask: 64 } ),
		5: piece( "shield", { slot: 7, visualMask: 128 } ),
		6: piece( "job", { slot: 8, visualMask: 0x700, visualPriority: 50 } ),
		[PANDA_SUIT]: piece( "panda", { avatarSlot: 1, visualMask: 0xf3f, visualPriority: 30, wholeBody: true } )
	};
	const parts = assembleEquipmentAppearance( {
		// The one Chinese woman body whose table leaves prim 7 unnamed.
		resource: {
			codename: "CHAR_CH_MAN_ADVENTURER",
			cover: { 0: 8, 2: 6, 3: 5, 5: 1, 6: 0, 11: 3, 12: 4, 13: 2 }
		},
		dress: { equipment, defaultWear: {} },
		equipment: [ [ 0, 1 ], [ 1, 2 ], [ 4, 3 ], [ 6, 4 ], [ 7, 5 ], [ 8, 6 ] ].map( ( [slot, refObjId] ) => ({
			slot,
			refObjId,
			plus: 0
		}) ),
		avatars: [ { refObjId: PANDA_SUIT } ],
		hwanHair: false,
		mounted: false,
		weaponHidden: false,
		shieldHidden: false,
		attachmentsHidden: false,
		fortressIndex: -1,
		player: true,
		ownerless: false,
		committedWear: [],
		freezeWear: false
	} ).parts;
	assert.deepEqual( parts.map( part => part.model ), [ "sword", "shield", "panda" ] );
	assert.deepEqual( [ ...defined( parts.at( -1 ) ).covers ], [ 0, 1, 2, 3, 4, 5, 6, 7, 8 ] );
});

/*
================
record

A one-stage looping effect record on bone.
================
*/
function record( resource, bone, scripts = /** @type {string[]} */ ([]) ) {
	return {
		overlap: false,
		stages: [ {
			phase: "ACT_L",
			resource,
			bone,
			scripts,
			script: effectScript( scripts ),
			action: "AT_LOOP",
			move: "MOV_NONE",
			startEvent: 0,
			count: 1,
			offset: [ 0, 0, 0 ],
			life: 0,
			sound: null,
			native: { slot: 0, attach: 0, trade: 0, kill: 0, scale: "CHAR_BASE", fadeInMs: 0 }
		} ]
	};
}

/*
================
aura

The models and the body tint of a Berserk player after the effects settle.
================
*/
function aura( berserkLooks ) {
	const catalogs = {
		"-2147483648": record( "system/red.efp", "Bip01 Spine", [
			"SCT_MAT",
			"64",
			"16",
			"0",
			"140",
			"32",
			"0",
			"1000"
		] )
	};
	const named = { HWANLOOKS_PANDA_01: record( "system/panda.efp", "Bip01" ) };
	const jobs = new Map();
	let serial = 0;
	const effects = createCharacterEffects(
		/** @type {any} */ ({
			available: () => 4,
			request( url, _limit, decode ) {
				jobs.set(
					++serial,
					decode === "effects" ?
						{ kind: "effects", catalog: url.includes( "named" ) ? named : catalogs } :
						{
							kind: "bytes",
							buffer: new TextEncoder().encode(
								JSON.stringify( { format: "sro-skill-stage-models", models: {} } )
							).buffer
						}
				);
				return serial;
			},
			take( id ) {
				const result = jobs.get( id );
				jobs.delete( id );
				return result;
			},
			cancel: id => jobs.delete( id )
		}),
		"http://fixture.invalid",
		() => undefined,
		createPresentationRandom( 1 )
	);
	const body = { gid: PLAYER, regionId: 257, x: 0, y: 0, z: 0 };
	let actors = [];
	for ( let i = 1; i < 9; i++ ) {
		actors = effects.step(
			/** @type {any} */ ([ {
				...body,
				refObjId: 1907,
				kind: "player",
				codename: "CHAR_CH_MAN_ADVENTURER",
				heading: 0,
				appearanceState: BERSERK
			} ]),
			/** @type {any} */ ({ casts: [], attachedEffects: [], vitals: [], berserkLooks }),
			i / 20,
			() => true,
			() => 1,
			[],
			undefined,
			/** @type {any} */ ([ {
				gid: PLAYER,
				model: "/assets/body.glb",
				pose: { regionId: 257, x: 0, y: 0, z: 0, yaw: 0 },
				scale: 1,
				effectBaseScale: 1,
				height: 20,
				heightFactor: 1
			} ])
		);
		assert.equal( effects.error(), null );
	}
	const tint = effects.appearance( PLAYER ).materialTint;
	effects.dispose();
	return {
		models: actors.filter( actor => actor.attachment?.gid === PLAYER ).map( actor =>
			decodeURIComponent( actor.model )
		),
		tint
	};
}

test("a look wears its own aura without the red body; the plain Berserk keeps both", () => {
	const plain = aura( {} ), panda = aura( { [PLAYER]: PANDA } ), penguin = aura( { [PLAYER]: PENGUIN } );
	assert.ok( plain.models.length === 1 && plain.models[0].includes( "system/red.efp" ), String( plain.models ) );
	assert.ok( plain.tint );
	assert.ok( panda.models.length === 1 && panda.models[0].includes( "system/panda.efp" ), String( panda.models ) );
	assert.equal( panda.tint, undefined );
	assert.deepEqual( penguin.models, plain.models );
});
