/*
===========================================================================

craft-windows-ui.test.mjs - crafting through the production interface

An NPC's talk opens its lessons, the menu opens the recipes, the bag feeds
the craft window as it does the alchemy window, and closing it ends the batch
(#4575). The windows' own rules are craft-windows.test.mjs.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { craftGame, NPC } from "../helpers/craft-recipes.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const GID = 77;

/*
================
crafterFixture

The interface of a character beside the NPC, with what it sends.
================
*/
function crafterFixture( t ) {
	const sent = /** @type {any[]} */ ([]), f = uiFixture( command => sent.push( command ) );
	t.after( () => f.dispose() );
	const { craftRecipes, craft, inventory } = craftGame();
	Object.assign( f.state.gameplay, { craftRecipes, craft, inventory, inventorySlotCount: 45, target: GID } );
	f.state.entities = [
		...f.state.entities,
		/** @type {any} */ ({
			...f.state.entities[0],
			gid: GID,
			kind: "npc",
			name: "Yangyun",
			codename: NPC,
			mountedOn: 0
		})
	];
	let now = 1000, controls = /** @type {readonly any[]} */ ([]);
	const settle = () => {
		for ( let i = 0; i < 20; i++ ) controls = f.ui.step( f.state, now += 50 )?.controls ?? controls;
		return controls.map( row => row.id );
	};
	const press = ( id, more = {} ) => {
		f.ui.event( { kind: "activate", id, ...more } );
		return settle();
	};
	settle();
	press( "mall-notice-close" );
	return { f, sent, settle, press, rect: id => controls.find( row => row.id === id )?.rect };
}

/*
================
commands
================
*/
const commands = ( sent, prefix ) =>
	sent.filter( row => row.command?.kind.startsWith( prefix ) ).map( row => row.command );

test("a lesson asks its price and is a window of its own", t => {
	const { f, sent, settle, press } = crafterFixture( t );
	Object.assign( f.state.gameplay, {
		npcConversation: { phase: "menu", gid: GID, dialogueRevision: 0 },
		targetCapabilities: 1
	} );
	assert.ok( settle().includes( "craft-lesson-open" ), "the NPC's talk offers it" );
	assert.ok( press( "craft-lesson-open" ).includes( "craft-row:2" ) );
	assert.equal( commands( sent, "npc-close" ).length, 1, "the talk ends" );
	press( "craft-row:2" );
	assert.ok( press( "craft-learn" ).includes( "craft-learn-yes" ) );
	assert.deepEqual( commands( sent, "craft" ), [], "nothing is sent before the answer" );
	assert.equal( press( "craft-learn-yes" ).includes( "craft-learn-yes" ), false );
	assert.deepEqual( commands( sent, "craft" ), [ { kind: "craft-learn", gid: GID, recipe: 2 } ] );
});

test("the bag feeds the craft window by click, Ctrl+click and drop", t => {
	const { f, sent, settle, press, rect } = crafterFixture( t );
	press( "toggle-window:Craft recipes" );
	press( "craft-row:1" );
	assert.ok( press( "craft-use" ).includes( "slot:13" ), "the bag stands beside it" );
	f.ui.event( { kind: "double-activate", id: "slot:13" } );
	assert.ok( settle().includes( "craft-slot:13" ) );
	const [x, y, w, h] = rect( "craft-empty:1" );
	f.ui.event( { kind: "drag", id: "slot:14", dx: 50, dy: 0 } );
	f.ui.event( { kind: "drag-end", id: "slot:14", x: x + w / 2, y: y + h / 2 } );
	assert.ok( settle().includes( "craft-slot:14" ), "dropped" );
	assert.equal( press( "craft-slot:14" ).includes( "craft-slot:14" ), false, "a click takes it out" );
	assert.ok( press( "slot:14", { ctrl: true } ).includes( "craft-slot:14" ), "Ctrl+click" );
	f.ui.event( { kind: "edit", id: "craft-count", value: "2", start: 1, end: 1, composing: false } );
	press( "craft-make" );
	assert.deepEqual( commands( sent, "craft" ), [ { kind: "craft-start", recipe: 1, slots: [ 13, 14 ], count: 2 } ] );
});

test("closing the craft window ends the running batch", t => {
	const { f, sent, settle, press } = crafterFixture( t );
	press( "toggle-window:Craft recipes" );
	press( "craft-row:1" );
	press( "craft-use" );
	f.state.gameplay = {
		...f.state.gameplay,
		craft: { learned: [ 1 ], waits: [], batch: { recipe: 1, count: 3, done: 0, pieceStartedAtMs: 0 } }
	};
	assert.ok( settle().includes( "craft-stop" ) );
	assert.equal( press( "close-window:Craft" ).includes( "craft-stop" ), false );
	assert.deepEqual( commands( sent, "craft" ), [ { kind: "craft-stop" } ] );
});

test("a batch ended at once, before the worker reported it, is stopped too", t => {
	const { sent, press, f, settle } = crafterFixture( t );
	press( "toggle-window:Craft recipes" );
	press( "craft-row:1" );
	press( "craft-use" );
	press( "slot:13", { ctrl: true } );
	press( "slot:14", { ctrl: true } );
	f.ui.event( { kind: "activate", id: "craft-make" } );
	f.ui.event( { kind: "activate", id: "close-window:Craft" } );
	settle();
	assert.deepEqual( commands( sent, "craft" ).map( command => command.kind ), [ "craft-start", "craft-stop" ] );
});
