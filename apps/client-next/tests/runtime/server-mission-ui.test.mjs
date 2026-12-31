/*
===========================================================================

server-mission-ui.test.mjs - the production UI draws the Server Mission gauge

Asset-backed (the production UI fixture reads the published client tree).
Port-only, custom (server SRO_SERVER_MISSIONS): the gauge stands under
the minimap once the shard sends its state, under the Christmas gauge
when that one is present (owner F44); the cross hides it for this
character and its restore icon brings it back (F49); the Experimental
row hides the whole UI (F46). The globe opens the detailed panel, which
stands apart from the gauge (spec §7).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { defined } from "../helpers/defined.mjs";
import { publishedAssetExistsSync } from "../../../../scripts/lib/publishedAsset.mjs";
const { SERVER_EVENT_ART } = await import( "../../src/engine/runtime/ui/hud/server-event-hud.ts" );
const { nativeImage } = await import( "../../src/engine/foundation/assets/native-image-path.ts" );
const { serverMissionGaugeSavedBook } = await import( "../../src/engine/foundation/ui/server-mission.ts" );
const { panelCloseId } = await import( "../../src/engine/foundation/ui/panels.ts" );

const T0 = Date.now();
const MISSION = {
	instance: 1,
	name: "Test Mission",
	description: "",
	status: "active",
	progress: 2,
	target: 3,
	startedAtMs: T0,
	expiresAtMs: T0 + 86_400_000,
	endedAtMs: 0,
	cooldownUntilMs: 0
};
const STATE = { generation: 1, revision: 1, serverNowMs: T0, mission: MISSION, previous: null, events: [] };

test("the production UI draws the mission gauge, hides it to its restore icon and back", t => {
	const published = publishedAssetExistsSync( nativeImage( SERVER_EVENT_ART + "wind.ddj" ) );
	let book = {};
	const f = uiFixture( undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
		serverMissionGaugeBook: () => book,
		saveServerMissionGauge: ( character, hidden ) => {
			book = serverMissionGaugeSavedBook( book, character, hidden );
		}
	} );
	t.after( () => f.dispose() );
	let now = 0, view;
	const settle = steps => {
		for ( let i = 0; i < steps; i++ ) view = f.ui.step( f.state, now += 100 ) ?? view;
	};
	const control = id => defined( view ).controls.find( c => c.id === id );
	settle( 12 );
	assert.equal( control( "server-mission-close" ), undefined, "no state, no gauge" );
	f.state.gameplay = { ...f.state.gameplay, serverMission: STATE };
	settle( 4 );
	assert.equal( !!control( "server-mission-close" ), published );
	if ( !published ) return;
	assert.ok( f.hasText( "2/3" ) );
	assert.match( defined( control( "server-mission-gauge" ) ).helpText ?? "", /^Test Mission\nMission in progress/ );
	const alone = defined( control( "server-mission-globe" ) ).rect;

	f.state.gameplay = { ...f.state.gameplay, serverEventGauge: { id: 30001, count: 59, goal: 118 } };
	settle( 2 );
	const christmas = defined( control( "server-event-close" ) ).rect;
	const under = defined( control( "server-mission-globe" ) ).rect;
	assert.ok( under[1] > christmas[1] + christmas[3], "under the Christmas gauge" );
	assert.ok( under[1] > alone[1], "a present Christmas gauge pushes it down a slot" );
	f.state.gameplay = { ...f.state.gameplay, serverEventGauge: undefined };
	settle( 2 );
	assert.deepEqual(
		defined( control( "server-mission-globe" ) ).rect,
		alone,
		"the Christmas gauge gone, it moves up"
	);
	f.state.gameplay = { ...f.state.gameplay, serverEventGauge: { id: 30001, count: 59, goal: 118 } };
	settle( 2 );

	f.ui.event( { kind: "activate", id: "server-mission-close" } );
	settle( 2 );
	assert.equal( control( "server-mission-close" ), undefined );
	assert.ok( control( "server-mission-restore" ), "the restore icon stands while hidden" );
	assert.equal( Object.keys( book ).length, 1 );
	f.ui.event( { kind: "activate", id: "server-mission-restore" } );
	settle( 2 );
	assert.ok( control( "server-mission-close" ) );
	assert.equal( control( "server-mission-restore" ), undefined );
	assert.deepEqual( book, {} );
});

test("the globe opens the panel; the panel and the gauge close apart", t => {
	const published = publishedAssetExistsSync( nativeImage( SERVER_EVENT_ART + "wind.ddj" ) );
	const f = uiFixture();
	t.after( () => f.dispose() );
	let now = 0, view;
	const settle = steps => {
		for ( let i = 0; i < steps; i++ ) view = f.ui.step( f.state, now += 100 ) ?? view;
	};
	const control = id => defined( view ).controls.find( c => c.id === id );
	const panelClose = panelCloseId( "Server Mission" );
	settle( 12 );
	f.state.gameplay = { ...f.state.gameplay, serverMission: STATE };
	settle( 4 );
	if ( !published ) return;
	f.ui.event( { kind: "activate", id: "server-mission-globe" } );
	settle( 2 );
	assert.equal( f.ui.stats().panel, "Server Mission" );
	assert.ok( control( panelClose ), "the panel's own close" );
	assert.ok( f.hasText( "CURRENT MISSION" ) );
	assert.ok( f.hasText( "Success starts a server event for everyone." ) );

	f.ui.event( { kind: "activate", id: "server-mission-close" } );
	settle( 2 );
	assert.equal( f.ui.stats().panel, "Server Mission", "hiding the gauge leaves the panel" );
	f.ui.event( { kind: "activate", id: "server-mission-restore" } );
	f.ui.event( { kind: "activate", id: panelClose } );
	settle( 2 );
	assert.equal( f.ui.stats().panel, "" );
	assert.ok( control( "server-mission-close" ), "closing the panel leaves the gauge" );

	f.ui.event( { kind: "activate", id: "server-mission-globe" } );
	settle( 2 );
	f.state.gameplay = { ...f.state.gameplay, serverMission: undefined };
	settle( 2 );
	assert.equal( f.ui.stats().panel, "", "the engine's absence closes the panel" );
});

/*
================
detailedEvent

A running event with the most detail rows its kind may send.
================
*/
function detailedEvent( instance ) {
	return {
		instance,
		mission: 1,
		name: "Event " + instance,
		description: "",
		status: "running",
		scheduledAtMs: T0,
		startAtMs: T0,
		startedAtMs: T0,
		endedAtMs: 0,
		done: 0,
		total: 0,
		endsAtMs: T0 + 3_600_000,
		details: Array.from( { length: 16 }, ( _, i ) => ({
			label: `Row ${instance}.${i + 1}`,
			value: "Value",
			tone: i % 2 ? "good" : "",
			untilMs: 0
		}) )
	};
}

test("a panel past the screen's room scrolls by its arrows down to its last line", t => {
	const published = publishedAssetExistsSync( nativeImage( SERVER_EVENT_ART + "wind.ddj" ) );
	const f = uiFixture();
	t.after( () => f.dispose() );
	let now = 0, view;
	const settle = steps => {
		for ( let i = 0; i < steps; i++ ) view = f.ui.step( f.state, now += 100 ) ?? view;
	};
	const control = id => defined( view ).controls.find( c => c.id === id );
	settle( 12 );
	const won = {
		...MISSION,
		status: "succeeded",
		progress: 3,
		target: 3,
		endedAtMs: T0,
		cooldownUntilMs: T0 + 3_600_000
	};
	const events = [ detailedEvent( 1 ), detailedEvent( 2 ), detailedEvent( 3 ) ];
	f.state.gameplay = { ...f.state.gameplay, serverMission: { ...STATE, mission: won, events } };
	settle( 4 );
	if ( !published ) return;
	f.ui.event( { kind: "activate", id: "server-mission-globe" } );
	settle( 2 );
	assert.ok( control( "server-mission-scroll-down" ), "the scrollbar stands" );
	assert.ok( f.hasText( "Test Mission" ) );
	assert.ok( f.hasText( "Row 1.1" ) );
	assert.ok( !f.hasText( "Row 3.16" ), "the last line waits below" );
	for ( let i = 0; i < 200; i++ ) f.ui.event( { kind: "activate", id: "server-mission-scroll-down" } );
	settle( 2 );
	assert.ok( f.hasText( "Row 3.16" ), "the last line shows at the end" );
	assert.ok( !f.hasText( "Test Mission" ), "the first scrolled away" );
	// The last lines are the event's last rows and its section's gap (the
	// server clock stands in the foot, out of the scroll): three lines up
	// bring back taller lines at the top and push its last rows out.
	for ( let i = 0; i < 3; i++ ) f.ui.event( { kind: "activate", id: "server-mission-scroll-up" } );
	settle( 2 );
	assert.ok( !f.hasText( "Row 3.16" ), "three lines up" );
	assert.ok( f.hasText( "Row 3.13" ) );
	// The wheel over the lines scrolls them too (ui.ts routes it to the hud).
	const up = defined( control( "server-mission-scroll-up" ) ).rect;
	for ( let i = 0; i < 3; i++ ) f.ui.event( { kind: "scroll", x: up[0] - 40, y: up[1] + 8, delta: 1 } );
	settle( 2 );
	assert.ok( f.hasText( "Row 3.16" ), "the wheel brought the last line back" );
});
