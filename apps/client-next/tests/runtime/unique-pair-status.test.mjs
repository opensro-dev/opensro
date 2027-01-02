/*
===========================================================================

unique-pair-status.test.mjs - a STR and INT pair in the Unique Status window

A field unique that spawned as its two copies has a row for each in the
0x3FC4 snapshot (wire uniquestatus.go). The window keeps the two together
under one mark, and an alert tells one appearance and each copy's own
death. Port-only, not native.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { defined } from "../helpers/defined.mjs";
const { emptyUniqueNotify, uniqueStatusAlertText, uniqueStatusFlips, uniqueStatusRows } = await import(
	"../../src/engine/foundation/gameplay/unique-status.ts"
);
const { createUniqueStatusHud } = await import( "../../src/engine/runtime/ui/hud/unique-status-hud.ts" );
const { uniqueStatusView } = await import( "../../src/engine/runtime/ui/hud/unique-status-view.ts" );

const TIGER_GIRL = 1954;
const DEAD_A = {
	refObjId: TIGER_GIRL,
	baseRefObjId: 0,
	name: "Tiger Girl",
	level: 20,
	alive: false,
	diedAtMs: 1_700_000_000_000,
	killer: "Ann"
};
const ALIVE_A = { ...DEAD_A, alive: true };
const DEAD_C = { ...DEAD_A, refObjId: 2002, name: "Isyutaru", level: 45 };
// A field unique that spawned as its two copies: STR dead, INT alive.
const STR_DEAD = {
	refObjId: 5001000,
	baseRefObjId: TIGER_GIRL,
	name: "Tiger Girl (STR)",
	level: 20,
	alive: false,
	diedAtMs: 1_700_000_000_000,
	killer: "Ann"
};
const INT_ALIVE = {
	...STR_DEAD,
	refObjId: 5001001,
	name: "Tiger Girl (INT)",
	alive: true,
	diedAtMs: 0,
	killer: ""
};
const STR_ALIVE = { ...INT_ALIVE, refObjId: 5001000, name: "Tiger Girl (STR)" };

test("a pair's two rows stay together under one mark", () => {
	const rows = [ DEAD_C, STR_DEAD, INT_ALIVE ];
	const names = ( tab ) => uniqueStatusRows( rows, tab, [ TIGER_GIRL ] ).map( ( row ) => row.name );
	assert.deepEqual( names( "all" ), [ "Tiger Girl (INT)", "Tiger Girl (STR)", "Isyutaru" ] );
	assert.deepEqual( names( "notify" ), [ "Tiger Girl (INT)", "Tiger Girl (STR)" ] );
	assert.deepEqual( names( "alive" ), [ "Tiger Girl (INT)" ] );
	assert.deepEqual( names( "dead" ), [ "Isyutaru", "Tiger Girl (STR)" ] );

	const view = uniqueStatusView( {
		origin: /** @type {const} */ ([ 0, 0, 0, 0 ]),
		feed: { serverNowMs: 1_700_000_300_000, rows, revision: 1 },
		tab: "all",
		firstRow: 0,
		draft: { ...emptyUniqueNotify(), refs: [ TIGER_GIRL ] },
		dirty: false,
		notice: "granted",
		hover: null,
		serverNowMs: 1_700_000_300_000
	}, ( key ) => key );
	const ids = view.ops.flatMap( ( op ) => op.kind === "button" ? [ op.id ] : [] );
	// Two controls with one identity stop the whole client.
	assert.equal( new Set( ids ).size, ids.length );
	const mark = defined( ids.find( ( id ) => id.endsWith( ":5001000" ) ) );
	const hud = createUniqueStatusHud( {} );
	hud.attach( "Ann" );
	hud.click( mark );
	assert.deepEqual( hud.draft().refs, [ TIGER_GIRL ] );
	hud.click( mark.replace( "5001000", "5001001" ) );
	assert.deepEqual( hud.draft().refs, [] );
});

test("a pair appears once under the unique's name and each copy dies on its own", () => {
	const species = ( row ) => ({ row: { ...row, name: "Tiger Girl" }, spawned: true });
	assert.deepEqual( uniqueStatusFlips( [ DEAD_A ], [ STR_ALIVE, INT_ALIVE ] ), [ species( STR_ALIVE ) ] );
	assert.deepEqual( uniqueStatusFlips( [], [ STR_ALIVE, INT_ALIVE ] ), [] );
	const deaths = uniqueStatusFlips( [ STR_ALIVE, INT_ALIVE ], [ STR_DEAD, INT_ALIVE ] );
	assert.deepEqual( deaths, [ { row: STR_DEAD, spawned: false } ] );
	assert.equal( uniqueStatusAlertText( defined( deaths[0] ) ), "Tiger Girl (STR) was killed by Ann." );
	// The copy left over makes way: a new spawn, and no death.
	assert.deepEqual( uniqueStatusFlips( [ STR_DEAD, INT_ALIVE ], [ STR_ALIVE, INT_ALIVE ] ), [
		species( STR_ALIVE )
	] );
	assert.deepEqual( uniqueStatusFlips( [ STR_DEAD, INT_ALIVE ], [ ALIVE_A ] ), [ { row: ALIVE_A, spawned: true } ] );

	const hud = createUniqueStatusHud( {
		Ann: { refs: [ TIGER_GIRL ], spawns: true, deathsToo: true, sound: false, browser: false }
	} );
	hud.attach( "Ann" );
	hud.reconcile( { serverNowMs: 1, rows: [ DEAD_A ], revision: 1 }, true );
	assert.equal( hud.reconcile( { serverNowMs: 2, rows: [ STR_ALIVE, INT_ALIVE ], revision: 2 }, true ).length, 1 );
	assert.equal( hud.reconcile( { serverNowMs: 3, rows: [ STR_DEAD, INT_ALIVE ], revision: 3 }, true ).length, 1 );
});
