/*
===========================================================================

fellow-loadout-hud.test.mjs - the Fellow loadout window's and evolution
chooser's state owner (port-only, later-native v1.696; #4797)

The owner decides what reaches the server: the loadout query only while
the shard's entry names the switch, the evolution use only with a
destination the potion offers, and window changes only from the shown
Fellow. These tests drive it through its own functions with a fake send.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createFellowLoadoutHud, FELLOW_EVOLUTION_PREFIX, FELLOW_LOADOUT_PREFIX } = await import(
	sourceFileUrl( "src/engine/runtime/ui/hud/fellow-loadout-hud.ts" ).href
);
const { fellowEvolutionRefusal } = await import(
	sourceFileUrl( "src/engine/foundation/gameplay/fellow-evolution.ts" ).href
);

// The projected 3/3/15/30 evolution potion and a 3/2/1 summoning scroll.
const POTION_TYPE = 0xf7ec;
const SCROLL_TYPE = 0xcc;
const POTION_CODE = "ITEM_MALL_PET2_SYS_EVOLUTION";
const STATE_SUMMONED = 2;
const STATE_DISMISSED = 3;
const STATE_DEAD = 4;
const POTION_SLOT = 20;
const PET_SLOT = 25;
const PET_REF = 7001;
const FELLOW_GID = 42;
const FELLOW_REF = 9001;
const OP_QUERY = 0;
const OP_EQUIP = 1;

const potion = { slot: POTION_SLOT, typeFlags: POTION_TYPE, codename: POTION_CODE, refObjId: 1 };
const pet = ( state, codename = "ITEM_COS_P_WOLF_SCROLL" ) => ({
	slot: PET_SLOT,
	typeFlags: SCROLL_TYPE,
	codename,
	refObjId: PET_REF,
	summon: { state }
});
const fellow = { gid: FELLOW_GID, refObjId: FELLOW_REF };
const shard = ( rule, inventory = [] ) => ({
	fellowLoadoutRule: rule,
	inventory,
	cosRecords: [ fellow ],
	fellowLoadout: { gid: FELLOW_GID, ref: FELLOW_REF }
});

/*
================
recorder

A send that keeps every command it is given.
================
*/
function recorder() {
	const sent = [];
	return { sent, send: command => sent.push( command ) };
}

test("the evolution potion refuses with v1.696's own rows", () => {
	assert.equal(
		fellowEvolutionRefusal( { ...potion, codename: "ITEM_ETC_OTHER" }, pet( STATE_DISMISSED ) ),
		"UIIT_STT_PET2_ERR6"
	);
	assert.equal( fellowEvolutionRefusal( potion, undefined ), "UIIT_STT_PET2_GROW_ERR_1" );
	assert.equal(
		fellowEvolutionRefusal( potion, { ...pet( STATE_DISMISSED ), typeFlags: 0 } ),
		"UIIT_STT_PET2_GROW_ERR_1"
	);
	assert.equal(
		fellowEvolutionRefusal( potion, pet( STATE_DISMISSED, "ITEM_PET2_SCROLL_WOLF" ) ),
		"UIIT_STT_PET2_GROW_ERR_4"
	);
	assert.equal( fellowEvolutionRefusal( potion, pet( STATE_DEAD ) ), "UIIT_STT_PET2_GROW_ERR_2" );
	assert.equal( fellowEvolutionRefusal( potion, pet( STATE_SUMMONED ) ), "UIIT_STT_PET2_GROW_ERR_3" );
	assert.equal( fellowEvolutionRefusal( potion, pet( STATE_DISMISSED ) ), null );
});

test("the loadout is asked for once per Fellow, and only while the shard runs the switch", () => {
	const hud = createFellowLoadoutHud(), { sent, send } = recorder();
	hud.syncPet( fellow, shard( false ), send );
	assert.deepEqual( sent, [] );
	hud.syncPet( fellow, shard( true ), send );
	hud.syncPet( fellow, shard( true ), send );
	assert.deepEqual( sent, [ {
		kind: "fellow-loadout",
		gid: FELLOW_GID,
		operation: OP_QUERY,
		position: 0,
		slot: 0
	} ] );
	hud.syncPet( undefined, shard( true ), send );
	hud.syncPet( fellow, shard( true ), send );
	assert.equal( sent.length, 2 );
});

test("an evolution use waits for its destination, then sends the choice", () => {
	const hud = createFellowLoadoutHud(), { sent, send } = recorder(), refused = [];
	const game = shard( true, [ potion, pet( STATE_DISMISSED ) ] );
	const use = { kind: "item-use", slot: POTION_SLOT, summonerSlot: PET_SLOT };
	assert.equal( hud.holdEvolution( use, game, key => refused.push( key ) ), true );
	assert.equal( hud.modal( game ), true );
	assert.equal( hud.holdEvolution( { ...use, fellowEvolutionChoice: 1 }, game, () => {} ), false );
	assert.equal( hud.holdEvolution( { kind: "item-use", slot: PET_SLOT }, game, () => {} ), false );
	assert.equal( hud.activate( FELLOW_EVOLUTION_PREFIX + "1", game, send ), true );
	assert.deepEqual( sent, [ { ...use, fellowEvolutionChoice: 1 } ] );
	assert.deepEqual( refused, [] );
	assert.equal( hud.evolution(), null );
});

test("a refused evolution says why and opens nothing", () => {
	const hud = createFellowLoadoutHud(), refused = [];
	const game = shard( true, [ potion, pet( STATE_SUMMONED ) ] );
	const use = { kind: "item-use", slot: POTION_SLOT, summonerSlot: PET_SLOT };
	assert.equal( hud.holdEvolution( use, game, key => refused.push( key ) ), true );
	assert.deepEqual( refused, [ "UIIT_STT_PET2_GROW_ERR_3" ] );
	assert.equal( hud.evolution(), null );
});

test("a bag change under the chooser cancels the request", () => {
	const hud = createFellowLoadoutHud(), { sent, send } = recorder();
	const use = { kind: "item-use", slot: POTION_SLOT, summonerSlot: PET_SLOT };
	hud.holdEvolution( use, shard( true, [ potion, pet( STATE_DISMISSED ) ] ), () => {} );
	const moved = shard( true, [ potion, { ...pet( STATE_DISMISSED ), refObjId: PET_REF + 1 } ] );
	hud.activate( FELLOW_EVOLUTION_PREFIX + "0", moved, send );
	assert.deepEqual( sent, [] );
});

test("the window takes its own clicks: a bag row equips, Escape closes", () => {
	const hud = createFellowLoadoutHud(), { sent, send } = recorder();
	const game = shard( true );
	hud.activate( FELLOW_LOADOUT_PREFIX + "open", game, send );
	assert.equal( hud.modal( game ), true );
	hud.activate( FELLOW_LOADOUT_PREFIX + "bag-30", { ...game, inventoryPending: true }, send );
	hud.activate( FELLOW_LOADOUT_PREFIX + "bag-30", game, send );
	assert.deepEqual( sent.map( command => [ command.operation, command.slot ] ), [ [ OP_QUERY, 0 ], [
		OP_EQUIP,
		30
	] ] );
	const disabled = [ { id: FELLOW_LOADOUT_PREFIX + "bag-31", disabled: true } ];
	assert.equal( hud.input( { kind: "activate", id: FELLOW_LOADOUT_PREFIX + "bag-31" }, disabled, game, send ), true );
	assert.equal( sent.length, 2 );
	assert.equal( hud.input( { kind: "key", code: "Escape" }, [], game, send ), true );
	assert.equal( hud.modal( game ), false );
	assert.equal( hud.activate( "inventory:close", game, send ), false );
});
