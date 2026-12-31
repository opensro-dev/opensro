/*
===========================================================================

fortress-blessing.test.mjs - the fortress blessing at the manager (#4980)

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const load = path => import( sourceFileUrl( "src/engine/" + path ).href );
const services = await load( "foundation/gameplay/fortress-services.ts" );
const blessing = await load( "foundation/gameplay/fortress-blessing.ts" );
const { createFortressBlessingHud } = await load( "runtime/ui/hud/fortress-blessing-hud.ts" );

const JANGAN = 1, HOTAN = 3, BIJEOKDAN = 6;

const reply = bytes =>
	services.fortressServiceReply( {
		opcode: services.FORTRESS_SERVICE_REPLY,
		payload: Uint8Array.from( bytes )
	} );
const catalog = codes => codes.map( ( name, id ) => ({ id, name, nameSymbol: "SN_" + name }) );
const ALL = catalog( [
	"SKILL_FORT_BUFF_PHYSICAL_DMG_UP_01",
	"SKILL_FORT_BUFF_MAGIC_DMG_UP_01",
	"SKILL_FORT_BUFF_DMG_ABS_01",
	"SKILL_FORT_BUFF_SPEEDUP_01",
	"SKILL_FORT_BUFF_EVATION_01",
	"SKILL_FORT_BUFF_HIT_01"
] );

test("the request is the later dispatcher's thirteen bytes, the success empty", () => {
	const frame = services.fortressServiceRequest( {
		action: services.FORTRESS_BLESSING,
		target: 0x11223344,
		fortress: 6,
		reference: 5
	} );
	assert.equal( frame.opcode, 0x71e1 );
	assert.equal( Buffer.from( frame.payload ).toString( "hex" ), "443322111c0600000005000000" );
	assert.throws( () => services.fortressServiceRequest( { action: 0x1c, target: 1, fortress: 6 } ) );
	assert.deepEqual( reply( [ 0x1c, 1 ] ), { action: 0x1c, result: 1 } );
	assert.throws( () => reply( [ 0x1c, 1, 0 ] ), /Trailing/ );
});

test("each fortress offers its own rows at the later table's prices", () => {
	const ids = fortress => blessing.fortressBlessings( fortress, ALL ).map( r => [ r.id, r.gold, r.points ] );
	assert.deepEqual( ids( JANGAN ), [ [ 1, 700_000, 1_800 ], [ 2, 700_000, 1_800 ], [ 3, 120_000, 800 ] ] );
	assert.deepEqual( ids( BIJEOKDAN ), [ [ 4, 700_000, 1_800 ], [ 5, 120_000, 800 ] ] );
	assert.deepEqual( ids( HOTAN ), [ [ 6, 700_000, 1_800 ], [ 7, 700_000, 1_800 ], [ 8, 120_000, 800 ] ] );
	assert.deepEqual( ids( 2 ), [] );
});

test("a build without the skills offers nothing", () => {
	assert.deepEqual( blessing.fortressBlessings( JANGAN, catalog( [ "SKILL_CH_SWORD_BASE_01" ] ) ), [] );
	assert.deepEqual( blessing.fortressBlessings( JANGAN, undefined ), [] );
	assert.deepEqual( blessing.fortressBlessings( undefined, ALL ), [] );
});

test("the answer speaks for what the fortress notices leave silent", () => {
	const key = service => blessing.fortressBlessingNotice( service )?.key;
	assert.equal( key( { action: 0x1c, result: 1 } ), "UIIT_MSG_FORTRESS_BUFF" );
	assert.equal( key( { action: 0x1c, result: 2, error: 0x41 } ), "UIIT_MSG_FORTRESS_ERR_CANT_ENGAGE_BLESS_BUFF" );
	assert.equal( key( { action: 0x1c, result: 2, error: 0x4a } ), "UIIT_MSG_STRGERR_WAIT_FOR_REUSE_DELAY" );
	// Gold short has a v1.150 notice, and another action's answer is not ours.
	assert.equal( key( { action: 0x1c, result: 2, error: 0x0f } ), undefined );
	assert.equal( key( { action: 0, result: 2, error: 0x41 } ), undefined );
	assert.equal( key( undefined ), undefined );
});

test("a choice sends once and closes the list", () => {
	const hud = createFortressBlessingHud();
	assert.equal( hud.choose( 1 ), null );
	hud.open( 7, JANGAN );
	assert.deepEqual( hud.target(), { gid: 7, fortress: JANGAN } );
	assert.deepEqual( hud.choose( 3 ), { kind: "fortress-blessing", gid: 7, fortress: JANGAN, blessing: 3 } );
	assert.equal( hud.choose( 3 ), null );
	hud.open( 7, JANGAN );
	hud.observe( 7 );
	assert.ok( hud.target() );
	hud.observe( undefined );
	assert.equal( hud.target(), null );
});
