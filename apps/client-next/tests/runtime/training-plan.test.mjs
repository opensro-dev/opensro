/*
===========================================================================
training-plan.test.mjs - preview, receipts and interruption of rank purchases
===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
const { createTrainingHud } = await import( "../../src/engine/runtime/ui/hud/training-hud.ts" );
const { trainingQuote, masteryBudget } = await import( "../../src/engine/runtime/ui/hud/training-plan.ts" );
const { createTraining } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/training/training.ts"
);
const data = { countries: {}, masteryCosts: { 1: 2, 2: 4, 3: 8 } };
const mastery = /** @type {const} */ ({ mode: 1, id: 257 }), skill = /** @type {const} */ ({ mode: 0, id: 3 });

/*
================
fixture
================
*/
function fixture( t ) {
	const f = uiFixture();
	t.after( () => f.dispose() );
	const game = f.state.gameplay;
	const view = /** @type {import("../../src/engine/contracts/ui").UiView} */ (/** @type {unknown} */ (f.state));
	const first = { id: 3, group: 174, level: 1, spCost: 2, trainable: true, masteries: [], prerequisites: [] };
	game.masteryTotalOverride = 300;
	game.trainingReceipt = 0;
	game.progression = { level: 90, skillPoints: 6, masteries: [ { id: 257, level: 0 } ] };
	game.skills = [];
	game.skillCatalog = [ first, { ...first, id: 291, level: 2, spCost: 4 }, {
		...first,
		id: 122,
		level: 3,
		spCost: 1,
		masteries: [ { ID: 257, Level: 3 } ]
	} ];
	const sent = [], hud = createTrainingHud( c => sent.push( c ) );
	const click = id => hud.control( "skill-confirm-" + id, view, data );
	const tick = now => hud.step( view, now, true, data );
	return { f, view, game, sent, hud, click, tick };
}

test("quotes the free first rank, the remaining shared budget and each skill prerequisite", t => {
	const { f, view, game } = fixture( t );
	const quote = req =>
		trainingQuote( req, view.gameplay ?? assert.fail(), data.masteryCosts, masteryBudget( view, data.countries ) );
	assert.deepEqual( quote( mastery ).steps.map( r => r.total ), [ 0, 2, 6 ] );
	game.progression.masteries.push( { id: 258, level: 299 } );
	assert.equal( quote( mastery ).steps.length, 1 );
	game.masteryTotalOverride = 299;
	assert.equal( quote( mastery ).steps.length, 0 );
	delete game.masteryTotalOverride;
	game.guide = { country: 1, event: 0, seenMask: 0 };
	assert.equal( masteryBudget( view, {} ), 180 );
	game.progression.skillPoints = 12;
	assert.deepEqual( quote( skill ).steps.map( r => r.id ), [ 3, 291 ] );
	assert.match( quote( skill ).limit, /Mastery/ );
	game.skillCatalog.splice( 1, 1 );
	assert.equal( quote( skill ).steps.length, 1 );
});

test("one confirmation follows the learned group, not numeric IDs, and waits for each receipt", t => {
	const { game, hud, click, sent, tick, f, view } = fixture( t );
	hud.open( skill, view, data );
	click( "max" );
	assert.equal( hud.read()?.target, 2 );
	assert.equal( sent.length, 0 );
	click( "ok" );
	click( "ok" );
	tick( 30 );
	assert.deepEqual( sent, [ { kind: "skill-train", id: 3 } ] );
	game.skills = [ 3 ];
	tick( 150 );
	assert.equal( sent.length, 1, "rank without receipt" );
	game.trainingReceipt = 1;
	game.progression.skillPoints = 4;
	tick( 200 );
	tick( 210 );
	assert.deepEqual( sent.at( -1 ), { kind: "skill-train", id: 291 } );
	game.skills = [ 291 ];
	game.trainingReceipt = 2;
	tick( 380 );
	tick( 900 );
	assert.equal( hud.read(), null );
	assert.equal( sent.length, 2 );
});

for ( const why of [ "stop", "world", "timeout", "refusal", "SP", "character", "reset", "panel", "cap" ] ) {
	test( "no extra spend after " + why, t => {
		const { game, hud, click, sent, tick, f, view } = fixture( t );
		hud.open( mastery, view, data );
		click( "max" );
		click( "ok" );
		if ( why === "stop" ) click( "cancel" );
		if ( why === "world" ) f.state.worldReady = false;
		if ( why === "timeout" ) tick( 11000 );
		if ( why === "character" ) game.localGid++;
		if ( why === "panel" ) hud.step( view, 100, false, data );
		game.trainingReceipt = 1;
		if ( why !== "refusal" ) game.progression.masteries[0].level = 1;
		tick( 120 );
		if ( why === "SP" ) game.progression.skillPoints = 1;
		if ( why === "reset" ) game.progression.masteries[0].level = 0;
		if ( why === "cap" ) game.masteryTotalOverride = 1;
		tick( 220 );
		tick( 320 );
		assert.equal( sent.length, 1 );
		assert.ok( !hud.read() || hud.read()?.error );
	} );
}

test("only matched native receipts advance training, including refusals", () => {
	const owner = createTraining( () => {} );
	owner.request( { opcode: 0x7165, payload: new Uint8Array() }, 257, 0 );
	owner.receipt( 0xb165, 258 );
	assert.equal( owner.state().trainingReceipt, 0 );
	owner.receipt( 0xb165, 257 );
	owner.receipt( 0xb165, 257 );
	assert.equal( owner.state().trainingReceipt, 1 );
	owner.request( { opcode: 0x72cb, payload: new Uint8Array() }, 3, 5 );
	owner.receipt( 0xb2cb );
	assert.equal( owner.state().trainingReceipt, 2 );
	owner.reset();
	assert.equal( owner.state().trainingReceipt, 0 );
});

test("one confirm trains 90 mastery levels one at a time and spends the quoted SP", t => {
	const { hud, game, view, sent } = fixture( t );
	const resources = {
		countries: {},
		masteryCosts: Object.fromEntries( Array.from( { length: 90 }, ( _, i ) => [ i, i ] ) )
	};
	game.progression.skillPoints = 4005;
	hud.open( mastery, view, resources );
	hud.control( "skill-confirm-max", view, resources );
	assert.equal( hud.read()?.quote.steps.at( -1 )?.total, 4005 );
	hud.control( "skill-confirm-ok", view, resources );
	for ( let i = 1; i <= 90; i++ ) {
		assert.equal( sent.length, i );
		assert.deepEqual( sent.at( -1 ), { kind: "mastery-train", id: 257 } );
		game.trainingPending = true;
		hud.step( view, i * 150 - 50, true, resources );
		assert.equal( sent.length, i );
		game.trainingPending = false;
		game.progression.masteries[0].level = i;
		game.progression.skillPoints -= i - 1;
		game.trainingReceipt = i;
		hud.step( view, i * 150, true, resources );
		hud.step( view, i * 150 + 1, true, resources );
	}
	assert.equal( hud.read(), null );
	assert.equal( sent.length, 90 );
	assert.equal( game.progression.skillPoints, 0 );
});

test("in the normal HUD the rank picker drags without blocking the world or buying on Enter", t => {
	const commands = [], f = uiFixture( c => commands.push( c.command ) );
	t.after( () => f.dispose() );
	const game = f.state.gameplay;
	game.masteryTotalOverride = 300;
	game.progression = { level: 90, skillPoints: 100000, masteries: [ { id: 257, level: 0 } ] };
	let now = 0;
	function step() {
		f.ui.step( f.state, now += 100 );
		return f.presented()?.controls ?? [];
	}
	function click( id ) {
		f.ui.event( { kind: "activate", id } );
		return step();
	}
	step();
	click( "open-window:Skills" );
	const rect = list => list.find( c => c.id === "window-drag:Training" )?.rect;
	const start = rect( click( "mastery:257" ) );
	assert.ok( start );
	assert.equal( f.ui.blocks( 80, 210 ), false );
	f.ui.event( { kind: "drag", id: "window-drag:Training", dx: 18, dy: -12 } );
	assert.deepEqual( rect( step() ), [ start[0] + 18, start[1] - 12, start[2], start[3] ] );
	click( "skill-confirm-max" );
	f.ui.event( { kind: "key", code: "Enter" } );
	step();
	assert.equal( commands.length, 0 );
	click( "skill-confirm-ok" );
	assert.deepEqual( commands, [ { kind: "mastery-train", id: 257 } ] );
	click( "skill-confirm-cancel" );
	assert.equal( rect( step() ), undefined );
});
