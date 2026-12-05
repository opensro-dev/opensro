/*
===========================================================================

main-menu.test.mjs - the Main Menu entries in the production UI

Port-only, not native (#4962): the Main Menu window lists Event
Schedule, Achievements and Changelog only while both the Experimental
Main Menu row and the shard's SRO_MAIN_MENU switch (published at world
entry as gameplay.mainMenu) are on; the System menu's Main Menu row
stands while their row is on. Event Schedule hands off to the existing
Event Calendar window; Achievements shows the snapshot's level; the
Changelog reads the catalogue's published notes. These tests drive the
production UI with the row and the switch in every combination.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const { experimentalOptions } = await import(
	sourceFileUrl( "src/engine/foundation/ui/experimental-options.ts" ).href
);
const { createGameplay } = await import(
	sourceFileUrl( "src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts" ).href
);

/*
================
menuFixture

The production UI with the Experimental row and the shard's switch set
as asked; the fixture's gameplay carries the switch the way the
world-entry bootstrap publishes it.
================
*/
function menuFixture( rowOn, switchOn ) {
	const f = uiFixture( () => {} );
	f.ui.event( { kind: "experimental-preferences", value: experimentalOptions( { mainMenu: rowOn } ) } );
	Object.assign( f.state.gameplay, {
		...(switchOn ? { mainMenu: true } : {}),
		progression: { level: 42 }
	} );
	return f;
}

/*
================
defined

A view the UI published, or a thrown failure.
================
*/
function defined( view ) {
	if ( !view ) throw Error( "the UI published no view" );
	return view;
}

/*
================
begin

The fixture with the steps settled and the System menu open.
================
*/
function begin( t, rowOn, switchOn ) {
	const f = menuFixture( rowOn, switchOn );
	t.after( () => f.dispose() );
	let now = 0;
	let view;
	const settle = steps => {
		for ( let i = 0; i < steps; i++ ) view = f.ui.step( f.state, now += 100 ) ?? view;
		return defined( view );
	};
	settle( 12 );
	f.ui.event( { kind: "activate", id: "open-window:System" } );
	settle( 2 );
	return { f, settle };
}

/*
================
openMenu

From begin's System menu into the Main Menu window.
================
*/
function openMenu( f, settle ) {
	f.ui.event( { kind: "activate", id: "open-window:Main Menu" } );
	settle( 2 );
}

test("with row and switch on, the Main Menu offers all three entries", t => {
	const { f, settle } = begin( t, true, true );
	assert.ok( f.hasText( "Main Menu" ), "the System menu stands the Main Menu row" );
	openMenu( f, settle );
	assert.ok( f.hasText( "Event Schedule" ) );
	assert.ok( f.hasText( "Achievements" ) );
	assert.ok( f.hasText( "Changelog" ) );
	assert.ok( f.hasText( "Settings" ) );
});

test("with the row on and the switch off, the Main Menu offers none of them", t => {
	const { f, settle } = begin( t, true, false );
	openMenu( f, settle );
	assert.ok( f.hasText( "Settings" ), "the shell itself still opens" );
	assert.ok( !f.hasText( "Event Schedule" ) );
	assert.ok( !f.hasText( "Achievements" ) );
	assert.ok( !f.hasText( "Changelog" ) );
});

test("with the switch on and the row off, no Main Menu row stands", t => {
	const { f } = begin( t, false, true );
	assert.ok( !f.hasText( "Main Menu" ) );
	assert.ok( !f.hasText( "Event Schedule" ) );
	assert.ok( !f.hasText( "Achievements" ) );
	assert.ok( !f.hasText( "Changelog" ) );
});

test("Event Schedule hands off to the existing Event Calendar window", t => {
	const { f, settle } = begin( t, true, true );
	openMenu( f, settle );
	f.ui.event( { kind: "activate", id: "open-window:Event Calendar" } );
	settle( 2 );
	assert.ok( settle( 1 ).controls.some( control => control.id === "close-window:Event Calendar" ) );
});

test("Achievements opens and shows the snapshot's level", t => {
	const { f, settle } = begin( t, true, true );
	openMenu( f, settle );
	f.ui.event( { kind: "activate", id: "open-window:Achievements" } );
	settle( 2 );
	assert.ok( settle( 1 ).controls.some( control => control.id === "close-window:Achievements" ) );
	assert.ok( f.hasText( "Level 42" ) );
	assert.ok( f.hasText( "Achievement grants are not tracked yet, so no" ) );
});

test("the server's SRO_MAIN_MENU switch reaches the HUD snapshot and clears on a shard without it", () => {
	const game = createGameplay( () => {} );
	// The seeded local pose the snapshot publishes (as market.test.mjs).
	const pose = {
		gid: 7,
		refObjId: 1907,
		kind: "player",
		name: "Tester",
		regionId: 0x6b4f,
		x: 60,
		y: 10,
		z: 100,
		heading: 0
	};
	game.bootstrap( { simulationProtocolVersion: 1, mainMenu: true } );
	game.seed( pose );
	assert.equal( game.take()?.mainMenu, true );
	game.bootstrap( { simulationProtocolVersion: 1 } );
	game.seed( pose );
	assert.equal( game.take()?.mainMenu, undefined );
	game.dispose();
});

test("Changelog opens onto its catalogue window", t => {
	const { f, settle } = begin( t, true, true );
	openMenu( f, settle );
	f.ui.event( { kind: "activate", id: "open-window:Changelog" } );
	settle( 2 );
	assert.ok( settle( 1 ).controls.some( control => control.id === "close-window:Changelog" ) );
	// Nothing is published on this origin, so the window is fetching or
	// says so; it never draws invented notes.
	const fetching = f.hasText( "Loading the patch notes..." );
	const failed = f.hasText( "The patch notes could not be loaded." );
	assert.ok( fetching || failed );
	assert.ok( !f.hasText( "This release carries no notes." ) );
});
