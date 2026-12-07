/*
===========================================================================

fortress-npc-tax.test.mjs - the fortress-bound NPC talk: the smith's
repair row and the shop tax line

A merchant bound to a fortress ends its select grant with the tax ratio
(764EF0), its talk menu prints SN_FORTRESS_SHOP_TAX (5D9337), and 0x3887
subtype 7 (76D28E) refreshes it. The fortress smith's second row (5D84FA)
repairs everything like the shop's Repair All (5D8C6F).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
const fortress = await import( "../../src/engine/foundation/gameplay/fortress.ts" );
const { emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );
const { createTargeting } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/targeting/targeting.ts"
);
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
const { fortressShopTaxLine } = await import( "../../src/engine/foundation/ui/npc-talk.ts" );

const SMITH = 31;
const SELF = 5;
const FORTRESS = 1;
// Talk 2, repair 8 (option 4) and the fortress smith (0x2000000).
const SMITH_CAPABILITY = 0x2000000 | 8 | 2;
// The holder hired its aide, smith and trainer (staffFlags bits 1, 2, 4).
const STAFF_HIRED = 7;
const TAX_TEMPLATE = "The current tax rate of %s is %d%%.";

/*
================
grant

An NPC's 0xB45A grant: [1][u32 gid][u8 0][u32 word][u8 event], and a
fortress-bound NPC's i16 tax ratio after it.
================
*/
function grant( gid, word, tax ) {
	const p = new Uint8Array( tax === undefined ? 11 : 13 );
	const view = new DataView( p.buffer );
	p[0] = 1;
	view.setUint32( 1, gid, true );
	view.setUint32( 6, word, true );
	if ( tax !== undefined ) view.setInt16( 11, tax, true );
	return p;
}

/*
================
taxRefresh

0x3887 subtype 7: [7][u32 fortress][i16 ratio].
================
*/
function taxRefresh( id, rate ) {
	const p = new Uint8Array( 7 );
	p[0] = 7;
	new DataView( p.buffer ).setUint32( 1, id, true );
	new DataView( p.buffer ).setInt16( 5, rate, true );
	return { opcode: 0x3887, payload: p };
}

/*
================
sword

A damaged repairable sword (repair.test.mjs): Repair All costs 120.
================
*/
function sword( durability ) {
	return {
		slot: 6,
		refObjId: 1,
		typeFlags: (3 << 2) | (1 << 5) | (6 << 7) | (2 << 11),
		quantity: 1,
		plus: 0,
		variance: "31",
		durability,
		magic: [],
		tooltip: {
			fields: { varianceIntMin1c0: 40, varianceIntMax1c4: 100, canRepair: 1, repairCostB4: 200, reviveCostB8: 50 }
		}
	};
}

/*
================
talkFixture

An open talk menu with a fortress-bound NPC at Jangan, held by the local
guild "Holders".
================
*/
function talkFixture( t, game ) {
	const sent = [];
	const f = uiFixture( message => {
		if ( message.kind === "gameplay" ) sent.push( message.command );
	} );
	t.after( () => f.dispose() );
	f.state.entities.push( { ...f.state.entities[0], gid: SMITH, refObjId: 2003, kind: "npc", name: "Smith" } );
	Object.assign( f.state.gameplay, {
		target: SMITH,
		npcConversation: { phase: "menu", gid: SMITH },
		fortress: {
			...fortress.fortressBootstrap( {
				gameWorldData: [ { gameWorldId: 7, warName: "FORTRESS_JANGAN" } ],
				siegeFortressData: [ {
					fortressId: FORTRESS,
					codeName: "FORTRESS_JANGAN",
					nameStrId: "SN_FORTRESS_JANGAN",
					requestFee: 1,
					taxTargets: 63
				} ]
			} ),
			worldId: 7,
			staffFlags: STAFF_HIRED,
			wars: [ { id: FORTRESS, name: "Holders", flags: 0 } ],
			serviceSequence: 0
		},
		social: {
			...emptySocial( "Player" ),
			self: SELF,
			guild: {
				id: 9,
				name: "Holders",
				level: 3,
				gp: 0,
				subject: "",
				contents: "",
				crest: 0,
				members: [ { id: SELF, name: "Player", level: 60, permissions: 31, grade: 2, role: 1 } ]
			}
		},
		...game
	} );
	let now = 0, last = null;
	const step = () => {
		for ( let i = 0; i < 16; i++ ) last = f.ui.step( f.state, now += 100 ) ?? last;
		return last;
	};
	return { f, sent, step };
}

test("a fortress-bound NPC's grant ends with the ratio; subtype 7 replaces it for that fortress only", () => {
	const targeting = createTargeting( () => {}, () => /** @type {any} */ ({ kind: "npc", fortressId: FORTRESS }) );
	targeting.select( 900, 0, "npc" );
	assert.equal( targeting.receive( 0xb45a, grant( 900, 2, 12 ) ), true );
	const state =
		/** @type {{ targetTaxRate: number, targetTaxFortress?: number, targetCapabilities?: number, targetArenaManager?: number }} */ (targeting
			.state());
	assert.equal( state.targetTaxRate, 12 );
	assert.equal( state.targetTaxFortress, FORTRESS );
	assert.equal( state.targetCapabilities, 2, "the rest of the grant reads as any NPC's" );
	assert.equal( state.targetArenaManager, undefined, "the tax word is not the arena word" );
	assert.equal( targeting.refreshTax( 2, 5 ), false, "another fortress's ratio leaves this one" );
	assert.equal( targeting.state().targetTaxRate, 12 );
	assert.equal( targeting.refreshTax( FORTRESS, -5 ), true );
	assert.equal( targeting.state().targetTaxRate, -5 );
	targeting.release( 0 );
	targeting.receive( 0xb4b3, new Uint8Array( [ 1 ] ) );
	targeting.select( 900, 0, "npc" );
	assert.throws( () => targeting.receive( 0xb45a, grant( 900, 2 ) ), /Missing fortress tax word/ );

	const unbound = createTargeting( () => {}, () => /** @type {any} */ ({ kind: "npc" }) );
	unbound.select( 901, 0, "npc" );
	unbound.receive( 0xb45a, grant( 901, 2 ) );
	assert.equal( /** @type {{ targetTaxFortress?: number }} */ (unbound.state()).targetTaxFortress, undefined );
	assert.equal( unbound.refreshTax( FORTRESS, 3 ), false );
});

test("subtype 7 reads [u32 fortress][i16 ratio] and leaves the fortress list", () => {
	assert.deepEqual( fortress.fortressTaxRateRefresh( taxRefresh( FORTRESS, -20 ) ), {
		fortress: FORTRESS,
		rate: -20
	} );
	assert.equal( fortress.fortressTaxRateRefresh( { opcode: 0x3887, payload: Uint8Array.of( 8 ) } ), null );
	assert.throws( () => fortress.fortressTaxRateRefresh( { opcode: 0x3887, payload: Uint8Array.of( 7, 1 ) } ) );
	const state = fortress.fortressBootstrap( {} );
	assert.equal( fortress.fortressPacket( state, taxRefresh( FORTRESS, 4 ), 0 ), state );
});

test("the tax line formats the fortress name, the signed ratio and one percent sign", () => {
	assert.equal( fortressShopTaxLine( TAX_TEMPLATE, "Jangan", 12 ), "The current tax rate of Jangan is 12%." );
	assert.equal( fortressShopTaxLine( TAX_TEMPLATE, "Jangan", -5 ), "The current tax rate of Jangan is -5%." );
});

test("a shop bound to a taxed fortress shows the tax line with the current rate", t => {
	const { f, step } = talkFixture( t, { targetCapabilities: 2, targetTaxFortress: FORTRESS, targetTaxRate: 12 } );
	step();
	assert.ok( f.hasText( "The current tax rate of" ), "the tax line is drawn" );
	assert.ok( f.hasText( "12%." ) && !f.hasText( "%d" ), "with the current ratio" );
	Object.assign( f.state.gameplay, { targetTaxRate: -3 } );
	step();
	assert.ok( f.hasText( "-3%." ), "a refreshed ratio redraws it" );
	Object.assign( f.state.gameplay, { targetTaxFortress: undefined } );
	step();
	assert.ok( !f.hasText( "The current tax rate of" ), "an unbound NPC prints none" );
});

test("the fortress smith offers Item repairing, which repairs everything like Repair All", t => {
	const { f, sent, step } = talkFixture( t, {
		targetCapabilities: SMITH_CAPABILITY,
		inventory: [ sword( 40 ) ]
	} );
	const row = step().controls.find( c => c.id === "npc-fortress-repair" );
	assert.ok( row, "the repair row is offered" );
	assert.ok( step().controls.find( c => c.id === "npc-fortress-production:smith" ), "after the production row" );
	f.ui.event( { kind: "activate", id: "npc-fortress-repair" } );
	assert.ok( step().controls.find( c => c.id === "repair-all-confirm" ), "the cost confirmation asks first" );
	f.ui.event( { kind: "activate", id: "repair-all-confirm" } );
	assert.deepEqual( sent.filter( c => c.kind === "shop-repair" ), [ { kind: "shop-repair", mode: 2, slot: 0 } ] );
	// 5D8C91 shows the inventory (CGInterface_ShowInventoryForNpcFunction)
	// before it asks: the bag stays open once the box is answered.
	assert.ok( step().controls.some( c => c.id === "slot:13" ), "the bag is open beside the talk" );
});

test("the smith's repair row confirms nothing when nothing is damaged", t => {
	const { f, sent, step } = talkFixture( t, {
		targetCapabilities: SMITH_CAPABILITY,
		inventory: [ sword( 100 ) ]
	} );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-repair" } );
	const shown = step();
	assert.equal( shown.controls.find( c => c.id === "repair-all-confirm" ), undefined );
	assert.equal( sent.filter( c => c.kind === "shop-repair" ).length, 0 );
	assert.ok( shown.controls.some( c => c.id === "slot:13" ), "5D8C91 opens the bag before the total is known" );
});

test("Repair All at the talking smith sends 0x746F mode 2 with no shop open", () => {
	const sent = [];
	const local = {
		gid: 1,
		refObjId: 1,
		kind: "local-player",
		regionId: 25000,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		name: "Author",
		countryByte9c: 0
	};
	const smith = { ...local, gid: SMITH, refObjId: 2003, kind: "npc", name: "Smith", fortressId: FORTRESS };
	const entities = new Map( [ [ 1, local ], [ SMITH, smith ] ] );
	const g = createGameplay( f => sent.push( f ), () => {}, () => {}, gid => entities.get( gid ) );
	g.bootstrap( {} );
	g.worldReady();
	g.seed( smith );
	g.seed( local );
	g.command( { kind: "select", gid: SMITH }, 0, smith, local );
	g.receive( { opcode: 0xb45a, payload: grant( SMITH, SMITH_CAPABILITY, 7 ) }, 0 );
	assert.equal( g.take()?.targetTaxRate, 7 );
	g.receive( taxRefresh( FORTRESS, 9 ), 0 );
	assert.equal( g.take()?.targetTaxRate, 9, "subtype 7 reaches the talk context" );
	sent.length = 0;
	g.command( { kind: "shop-repair", mode: 2, slot: 0 }, 0, smith, local );
	const repair = sent.find( f => f.opcode === 0x746f );
	assert.ok( repair, "the repair request was sent" );
	assert.deepEqual( [ ...repair.payload ], [ SMITH, 0, 0, 0, 2 ] );
	assert.throws( () => g.command( { kind: "shop-repair", mode: 1, slot: 6 }, 0, smith, local ) );
	g.dispose();
});
