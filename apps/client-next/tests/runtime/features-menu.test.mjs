/*
===========================================================================

features-menu.test.mjs - the Escape menu and the Features menu

The Escape menu holds the native rows and the Experimental row only
(5D1920 / BF5540). Every port-only window a player opens by choice is an
entry of the Features menu beside the minimap (#5856): the model decides
the entries from the rows and the shard's switches, the production UI
publishes them as UiSemantics.featureMenu, and each entry's id opens its
window. Achievements and Changelog (#4962) stand only while both their
Experimental row and the shard's SRO_MAIN_MENU switch are on; the
Achievements entry opens the Title window on its Achievement page
(#6176).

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
const { featureMenuEntries, sameFeatureMenu } = await import(
	sourceFileUrl( "src/engine/foundation/ui/feature-menu.ts" ).href
);
const { systemMenu, SYSTEM_MENU_HEIGHT } = await import(
	sourceFileUrl( "src/engine/foundation/ui/system-menu.ts" ).href
);

// Every row and switch off: the state the model's tests start from.
const NOTHING = Object.freeze( {
	world: true,
	panel: "",
	consignment: false,
	marketOpen: false,
	eventCalendar: false,
	uniqueStatus: false,
	uniqueHistory: false,
	dynamicRanking: false,
	jobHonor: false,
	news: false,
	collectionBook: false,
	laterBar: false
} );

/*
================
menuFixture

The production UI with the Experimental row and the shard's switch set
as asked; the fixture's gameplay carries the switch the way the
world-entry bootstrap publishes it.
================
*/
function menuFixture( rowOn, switchOn, commands = [] ) {
	const f = uiFixture( command => commands.push( command ) );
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

The fixture with the steps settled; settle returns the latest view.
================
*/
function begin( t, rowOn, switchOn ) {
	const commands = [];
	const f = menuFixture( rowOn, switchOn, commands );
	t.after( () => f.dispose() );
	let now = 0;
	let view;
	const settle = steps => {
		for ( let i = 0; i < steps; i++ ) view = f.ui.step( f.state, now += 100 ) ?? view;
		return defined( view );
	};
	settle( 12 );
	return { f, settle, commands };
}

/*
================
entryIds
================
*/
function entryIds( view ) {
	return (view.featureMenu ?? []).map( entry => entry.id );
}

test("the Escape menu is the native four rows plus Experimental", () => {
	const layout = Object.fromEntries(
		[ 10, 11, 12, 13, 14 ].map(
			id => [ "node" + id, { id, text: "UIIT_" + id, size: [ 160, 26 ], rect: [ 0, 0, 160, 26 ] } ]
		)
	);
	layout.GDR_SYSTEM_FRAME = { id: 0, text: "GDR_SYSTEM_FRAME", size: [ 214, 212 ], rect: [ 0, 0, 214, 212 ] };
	layout.GDR_SYSTEM_BGTILE = { id: 0, text: "GDR_SYSTEM_BGTILE", size: [ 214, 146 ], rect: [ 0, 0, 214, 146 ] };
	const menu = systemMenu( layout );
	// Customer support (12) never stands.
	assert.deepEqual( menu.buttons.map( button => button.row ), [
		"option",
		"experimental",
		"guide",
		"restart",
		"exit"
	] );
	assert.deepEqual( menu.buttons.map( button => button.node.id ), [ 10, 10, 11, 13, 14 ] );
	assert.deepEqual( menu.buttons.map( button => button.node.rect[1] ), [ 58, 92, 126, 160, 194 ] );
	assert.equal( menu.frame.rect[3], SYSTEM_MENU_HEIGHT );
});

test("the production Escape menu carries no port-only row", t => {
	const { f, settle } = begin( t, true, true );
	f.ui.event( { kind: "activate", id: "open-window:System" } );
	const view = settle( 2 );
	assert.ok( view.controls.some( control => control.id === "open-window:Experimental" ) );
	for ( const id of [ "open-window:Title", "open-window:Collection Book", "toggle-window:Title" ] ) {
		assert.ok( !view.controls.some( control => control.id === id ), id );
	}
	assert.ok( !f.hasText( "Main Menu" ) );
});

test("outside the world there is no Features button", () => {
	assert.equal( featureMenuEntries( { ...NOTHING, world: false, uniqueStatus: true } ), undefined );
});

test("with every row off the v1.150 menu still offers the Title window", () => {
	assert.deepEqual(
		featureMenuEntries( NOTHING )?.map( entry => entry.id ),
		[ "toggle-window:Title" ]
	);
	assert.equal( featureMenuEntries( { ...NOTHING, laterBar: true } ), undefined, "the v1.696 bar carries it" );
});

test("every port-only window lists in order, each opening its own window", () => {
	const all = featureMenuEntries( {
		...NOTHING,
		attendance: "due",
		consignment: true,
		eventCalendar: true,
		uniqueStatus: true,
		uniqueHistory: true,
		dynamicRanking: true,
		pvpKings: true,
		jobHonor: true,
		news: true,
		collectionBook: true
	} );
	assert.deepEqual( all?.map( entry => entry.id ), [
		"toggle-window:Attendance Calendar",
		"toggle-window:Event Calendar",
		"market-toggle",
		"toggle-window:Unique Status",
		"toggle-window:Unique History",
		"toggle-window:Dynamic Ranking",
		"toggle-window:PvP Kings",
		"toggle-window:Job Honor Rank",
		"achievements-open",
		"toggle-window:Changelog",
		"toggle-window:Collection Book",
		"toggle-window:Title"
	] );
	assert.equal( all?.[0].due, true, "a due check-in wears the dot" );
	assert.ok( all?.slice( 1 ).every( entry => !entry.due ) );
	const later = featureMenuEntries( { ...NOTHING, collectionBook: true, laterBar: true, jobHonor: true } );
	assert.deepEqual( later?.map( entry => entry.id ), [ "toggle-window:Job Honor Rank" ] );
});

test("a shard that crafts lists its recipes, which the v1.696 bar has a row for", () => {
	const ids = more => featureMenuEntries( { ...NOTHING, crafting: true, ...more } )?.map( entry => entry.id );
	assert.deepEqual( ids( {} ), [ "toggle-window:Craft recipes", "toggle-window:Title" ] );
	assert.equal( ids( { laterBar: true } ), undefined );
});

test("the shard's SRO_MAIN_MENU set also lists the Event Calendar once", () => {
	const ids = featureMenuEntries( { ...NOTHING, news: true, eventCalendar: true } )?.map( entry => entry.id ) ?? [];
	assert.equal( ids.filter( id => id === "toggle-window:Event Calendar" ).length, 1 );
});

test("an entry reads open while its window is up", () => {
	const entries = featureMenuEntries( {
		...NOTHING,
		uniqueStatus: true,
		panel: "Unique Status",
		marketOpen: true,
		consignment: true
	} );
	assert.equal( entries?.find( entry => entry.id === "toggle-window:Unique Status" )?.open, true );
	assert.equal( entries?.find( entry => entry.id === "market-toggle" )?.open, true );
	assert.equal( entries?.find( entry => entry.id === "toggle-window:Title" )?.open, false );
});

test("menus compare equal only when every entry field matches", () => {
	const a = featureMenuEntries( { ...NOTHING, uniqueStatus: true } );
	assert.ok( sameFeatureMenu( a, featureMenuEntries( { ...NOTHING, uniqueStatus: true } ) ) );
	assert.ok( !sameFeatureMenu( a, featureMenuEntries( { ...NOTHING, uniqueStatus: true, panel: "Title" } ) ) );
	assert.ok( !sameFeatureMenu( a, featureMenuEntries( NOTHING ) ) );
	assert.ok( !sameFeatureMenu( a, undefined ) );
});

test("the listing rows default on and turn off only explicitly (owner, #5856)", () => {
	for (
		const key of [ "eventCalendar", "uniqueStatus", "uniqueHistory", "dynamicRanking", "jobHonor", "mainMenu" ]
	) {
		assert.equal( experimentalOptions( {} )[key], true, key );
		assert.equal( experimentalOptions( { [key]: false } )[key], false, key );
	}
	assert.equal( "grantName" in experimentalOptions( { grantName: true } ), false, "the retired row is never read" );
	assert.equal( "consignmentMarket" in experimentalOptions( { consignmentMarket: true } ), false );
});

test("with row and switch on, the production menu offers Achievements and Changelog", t => {
	const { settle } = begin( t, true, true );
	const ids = entryIds( settle( 2 ) );
	assert.ok( ids.includes( "achievements-open" ) );
	assert.ok( ids.includes( "toggle-window:Changelog" ) );
	assert.ok( ids.includes( "toggle-window:Title" ) );
});

test("with only one of row and switch on, Achievements and Changelog stay absent", t => {
	for ( const [rowOn, switchOn] of [ [ true, false ], [ false, true ] ] ) {
		const { settle } = begin( t, rowOn, switchOn );
		const ids = entryIds( settle( 2 ) );
		assert.ok( !ids.includes( "achievements-open" ), `row ${rowOn} switch ${switchOn}` );
		assert.ok( !ids.includes( "toggle-window:Changelog" ) );
	}
});

test("choosing an entry toggles its window", t => {
	const { f, settle } = begin( t, true, true );
	f.ui.event( { kind: "activate", id: "toggle-window:Unique History" } );
	let view = settle( 2 );
	assert.ok( view.controls.some( control => control.id === "close-window:Unique History" ) );
	assert.equal( view.featureMenu?.find( entry => entry.id === "toggle-window:Unique History" )?.open, true );
	f.ui.event( { kind: "activate", id: "toggle-window:Unique History" } );
	view = settle( 2 );
	assert.ok( !view.controls.some( control => control.id === "close-window:Unique History" ) );
});

test("Achievements opens the Title window on its Achievement page and asks for the snapshot", t => {
	const { f, settle, commands } = begin( t, true, true );
	f.ui.event( { kind: "activate", id: "achievements-open" } );
	let view = settle( 2 );
	assert.ok( view.controls.some( control => control.id === "close-window:Title" ) );
	assert.equal( view.featureMenu?.find( entry => entry.id === "achievements-open" )?.open, true );
	const kinds = commands.map( c => c.command?.kind );
	assert.ok( kinds.includes( "title-window" ) );
	assert.equal( kinds.filter( kind => kind === "achievement-window" ).length, 1 );
	// Again while the page shows closes the window.
	f.ui.event( { kind: "activate", id: "achievements-open" } );
	view = settle( 2 );
	assert.ok( !view.controls.some( control => control.id === "close-window:Title" ) );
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
	f.ui.event( { kind: "activate", id: "toggle-window:Changelog" } );
	settle( 2 );
	assert.ok( settle( 1 ).controls.some( control => control.id === "close-window:Changelog" ) );
	// Nothing is published on this origin, so the window is fetching or
	// says so; it never draws invented notes.
	const fetching = f.hasText( "Loading the patch notes..." );
	const failed = f.hasText( "The patch notes could not be loaded." );
	assert.ok( fetching || failed );
	assert.ok( !f.hasText( "This release carries no notes." ) );
});
