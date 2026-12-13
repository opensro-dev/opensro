/*
===========================================================================

ui-panel-sweep.test.mjs - every registered window publishes unique controls

BUG-064 hid in windows no test opened: a frame close button and the window's
own Cancel shared one control id. The fixture refuses duplicate ids on every
publication, so opening each registered panel through the production HUD
proves the whole class. A window must actually open (new controls appear).
Most open from their window id; service windows open through the flow that
opens them in game (a storage room, an official's answer, a used scroll).
SERVICE_WINDOWS adds the windows no registered panel opens (Global chat
crashed with a frame close and Cancel sharing "wholechat-exit"), and the
pairs a game state opens together (a trade-goods shop beside its transport
bag, whose frames both published "close").

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
const { uiPanels, panelCloseId, closedPanel } = await import( "../../src/engine/foundation/ui/panels.ts" );
const { emptyStall, stallRequest } = await import( "../../src/engine/foundation/gameplay/stall.ts" );
import {
	MODALS,
	OPENERS,
	OVERLAYS,
	SERVICE_WINDOWS,
	TRADE_GOODS_TYPE,
	tradeWithTransport
} from "../helpers/ui-panel-scenarios.mjs";

/** @typedef {{ state: any, ui: { event: ( event: any ) => void } }} Fixture */

for ( const panel of [ ...uiPanels(), ...Object.keys( SERVICE_WINDOWS ) ] ) {
	test(`${panel} opens with unique control ids`, t => {
		const f = uiFixture();
		t.after( () => f.dispose() );
		let now = 0;
		// A property, not a local: the closure assigns it, and a narrowed local
		// would read as never at the assertions.
		const seen = {
			/** @type {import("../../src/engine/contracts/ui.ts").UiSemantics | null} */ presentation: null
		};
		const step = () => {
			// One step to the same endpoint: the fixture settles assets and
			// the skill catalogue inside a step, so the old sixteen ticks
			// only repainted the settled frame (#2932's party-matching cut).
			seen.presentation = f.ui.step( f.state, now += 1600 ) ?? seen.presentation;
		};
		step();
		const before = new Set( seen.presentation?.controls.map( control => control.id ) ?? [] );
		const open = OPENERS[panel] ?? SERVICE_WINDOWS[panel] ??
			(() => f.ui.event( { kind: "activate", id: "open-window:" + panel } ));
		open( f, step );
		step();
		assert.ok(
			seen.presentation?.controls.some( control => !before.has( control.id ) ),
			`${panel} published no new controls: the window did not open`
		);
		// Each frame's close is named after its own window: a shared "close"
		// was unique only while one window showed (BUG-064, #499, #627, #791).
		const ids = seen.presentation?.controls.map( control => control.id ) ?? [];
		assert.ok( !ids.includes( "close" ), `${panel} publishes a bare "close"` );
		const closes = ids.filter( id => closedPanel( id ) !== undefined );
		if ( closes.length === 0 ) return;
		f.ui.event( { kind: "activate", id: closes[0] } );
		step();
		assert.equal( f.ui.stats().panel, "", `${panel}: ${closes[0]} closes its window` );
	});
}

/*
================
WARMTH_CONTENT

The art a first open may still demand, named as content rather than
chrome (#5467): item icons (the bag, COS and shop contents a window
shows - they ride the item data, not the window), and the world map's
town pages (each a separate picture a pick from the overview loads;
the overview's tiles and markers are warm, hud/world-map.ts). Any
other interface art first requested after a window opens is chrome
that window forgot to declare (window-warm.ts WINDOW_WARM_ART).
================
*/
const WARMTH_CONTENT = [
	/^\/assets\/images\/Media_extracted\/icon\/item\//,
	/^\/assets\/images\/Media_extracted\/interface\/worldmap\/map\/(?!map_world_\d+x\d+\.texture$)[^/]+\.texture$/
];

/*
================
LATER_ART_ON_OPEN

Later-client art the default interface first requests when a window
that borrows it opens (the Title window, #5856): later art is opt-in,
so nothing requests it at world entry (interface-skin-ui.test.mjs), and
the window's first open arms its index. Once armed, the art joins the
warm set (ui.ts declareTitleWarmArt).
================
*/
const LATER_ART_ON_OPEN = /^\/assets\/images\/v1696\//;

test("every window's interface art is warm at world entry", t => {
	const cold = [];
	for ( const panel of [ ...uiPanels(), ...Object.keys( SERVICE_WINDOWS ) ] ) {
		const f = uiFixture();
		try {
			let now = 0;
			const step = () => f.ui.step( f.state, now += 1600 );
			// The duel windows exist only on a shard that names SRO_PVP_QUEUE
			// at world entry, where its icon art is part of the entry demand.
			if ( panel === "PvP Queue" || panel === "PvP Kings" ) f.state.gameplay.pvpQueue = true;
			// Settle: the world-entry demand (HUD and guide warm sets, the
			// declared window art) has all been requested.
			let last = -1, stable = 0;
			for ( let i = 0; i < 120 && stable < 3; i++ ) {
				step();
				if ( f.requested.length === last ) stable++;
				else {
					stable = 0;
					last = f.requested.length;
				}
			}
			const warm = new Set( f.requested );
			const open = OPENERS[panel] ?? SERVICE_WINDOWS[panel] ??
				(() => f.ui.event( { kind: "activate", id: "open-window:" + panel } ));
			open( f, step );
			step();
			step();
			step();
			for ( const path of new Set( f.requested.filter( path => !warm.has( path ) ) ) ) {
				if ( !path.endsWith( ".texture" ) ) continue;
				if ( WARMTH_CONTENT.some( pattern => pattern.test( path ) ) ) continue;
				if ( LATER_ART_ON_OPEN.test( path ) ) continue;
				cold.push( `${panel}: ${path}` );
			}
		} finally {
			f.dispose();
		}
	}
	assert.deepEqual( cold, [], "interface art first demanded after a window opened:\n" + cold.join( "\n" ) );
});

test("the transport bag beside a shop closes the trade through its own control", t => {
	const sent = [], f = uiFixture( command => sent.push( command ) );
	t.after( () => f.dispose() );
	let now = 0;
	// A property, not a local, as in the sweep above: a closure-assigned
	// local narrows to never at the assertions.
	const seen = {
		/** @type {import("../../src/engine/contracts/ui.ts").UiSemantics | null} */ presentation: null
	};
	const step = () => {
		seen.presentation = f.ui.step( f.state, now += 1600 ) ?? seen.presentation;
	};
	step();
	tradeWithTransport( f );
	step();
	const ids = seen.presentation?.controls.map( control => control.id ) ?? [];
	assert.ok( ids.includes( panelCloseId( "Shop" ) ), "the shop has its close" );
	assert.ok( ids.includes( panelCloseId( "COS inventory" ) ), "the transport bag beside it has its own" );
	f.ui.event( { kind: "activate", id: panelCloseId( "COS inventory" ) } );
	step();
	assert.ok(
		sent.some( command => command.kind === "gameplay" && command.command.kind === "npc-close" ),
		"closing the bag ends the trade, as the shop's close does"
	);
	assert.ok(
		!seen.presentation?.controls.some( control => closedPanel( control.id ) !== undefined ),
		"both windows closed"
	);
});

for ( const panel of [ "Storage", "Shop" ] ) {
	test(`Escape on the ${panel} window ends the NPC interaction, as its close control does`, t => {
		const sent = [], f = uiFixture( command => sent.push( command ) );
		t.after( () => f.dispose() );
		let now = 0;
		const step = () => {
			f.ui.step( f.state, now += 1600 );
		};
		step();
		if ( panel === "Shop" ) tradeWithTransport( f );
		else OPENERS.Storage( f, step );
		step();
		assert.equal( f.ui.stats().panel, panel, `the ${panel} window opened` );
		sent.length = 0;
		f.ui.event( { kind: "key", code: "Escape" } );
		step();
		assert.equal( f.ui.stats().panel, "", "Escape closed the window" );
		// Without the release the worker keeps the NPC held and the player
		// cannot move (a player report: closing the warehouse by Escape).
		assert.ok(
			sent.some( command => command.kind === "gameplay" && command.command.kind === "npc-close" ),
			"Escape released the NPC"
		);
	});
	// One panel draws at a time, so another window hides the keeper's.
	// Without the release the server held the player (BR-261213-2209-A796:
	// the PvP Queue icon over an open warehouse, then every walk refused).
	for ( const opener of [ "open-window:Character", "pvp-duel-icon" ] ) {
		test(`${opener} over the ${panel} window ends the NPC interaction once`, t => {
			const sent = [], f = uiFixture( command => sent.push( command ) );
			t.after( () => f.dispose() );
			let now = 0;
			const step = () => {
				f.ui.step( f.state, now += 1600 );
			};
			step();
			if ( panel === "Shop" ) tradeWithTransport( f );
			else OPENERS.Storage( f, step );
			step();
			assert.equal( f.ui.stats().panel, panel, `the ${panel} window opened` );
			sent.length = 0;
			f.ui.event( { kind: "activate", id: opener } );
			step();
			assert.notEqual( f.ui.stats().panel, panel, `${opener} replaced the ${panel} window` );
			const releases = sent.filter( command =>
				command.kind === "gameplay" && command.command.kind === "npc-close"
			);
			assert.equal( releases.length, 1, "the switch released the NPC exactly once" );
		});
	}
}

/*
================
scenario

Runs open on a production HUD. open gets the fixture, a check that steps
the HUD and returns the ids it publishes, and the bare step. The fixture refuses
duplicate ids on every publication.
================
*/
/** @param {(f: Fixture, check: () => Set<string>, step: () => void) => void} open */
function scenario( open ) {
	const f = uiFixture();
	try {
		let now = 0;
		const seen = {
			/** @type {import("../../src/engine/contracts/ui.ts").UiSemantics | null} */ presentation: null
		};
		const step = () => {
			seen.presentation = f.ui.step( f.state, now += 1600 ) ?? seen.presentation;
		};
		const check = () => {
			step();
			return new Set( seen.presentation?.controls.map( control => control.id ) ?? [] );
		};
		open( f, check, step );
	} finally {
		f.dispose();
	}
}

/*
================
markersOf

Each window's markers: the ids it publishes opened alone on a bare HUD that
no other window in the same set publishes, so a marker present proves that
window is open.
================
*/
/** @param {Record<string, (f: any, step: () => void) => unknown>} windows */
function markersOf( windows ) {
	const opened = Object.fromEntries(
		Object.entries( windows ).map( ( [name, open] ) => {
			let ids = /** @type {string[]} */ ([]);
			scenario( ( f, check, step ) => {
				const before = check();
				open( f, step );
				ids = [ ...check() ].filter( id => !before.has( id ) );
			} );
			return [ name, ids ];
		} )
	);
	return Object.fromEntries(
		Object.entries( opened ).map( ( [name, ids] ) => [
			name,
			ids.filter( id =>
				!Object.entries( opened ).some( ( [other, others] ) => other !== name && others.includes( id ) )
			)
		] )
	);
}

const overlayMarkers = markersOf( OVERLAYS ), modalMarkers = markersOf( MODALS );
// An exchange opens the inventory tab in place of the panel (69FBB0): each
// panel case ends with one, beside every overlay still open.
const exchangeMarkers = markersOf( { exchange: SERVICE_WINDOWS["Exchange"], ...OVERLAYS } ).exchange;

test("every overlay and modal has controls of its own to prove it opened", () => {
	for ( const [name, markers] of Object.entries( { ...overlayMarkers, ...modalMarkers } ) ) {
		assert.ok( markers.length, `${name} publishes no control of its own` );
	}
});

/*
================
absent

The windows of markers none of whose marker ids ids holds.
================
*/
/** @param {Record<string, string[]>} markers @param {Set<string>} ids */
function absent( markers, ids ) {
	return Object.entries( markers ).filter( ( [, own] ) => !own.some( id => ids.has( id ) ) ).map( ( [name] ) =>
		name
	);
}

for ( const panel of [ ...uiPanels(), ...Object.keys( SERVICE_WINDOWS ) ] ) {
	test(`${panel} stands beside every overlay and under every modal with unique control ids`, () => {
		scenario( ( f, check, step ) => {
			// A window is never stacked with itself (Global chat, Stall).
			const [first, ...rest] = Object.entries( OVERLAYS ).filter( ( [name] ) => name !== panel.toLowerCase() )
				.map( ( [, overlay] ) => overlay );
			check();
			if ( panel.toLowerCase() !== "global chat" ) first( f, step );
			else rest.unshift( first );
			const before = check();
			const open = OPENERS[panel] ?? SERVICE_WINDOWS[panel] ??
				(() => f.ui.event( { kind: "activate", id: "open-window:" + panel } ));
			open( f, step );
			const own = [ ...check() ].filter( id => !before.has( id ) );
			assert.ok( own.length, `${panel} did not open` );
			for ( const overlay of rest ) overlay( f, step );
			const together = check();
			const others = Object.fromEntries(
				Object.entries( overlayMarkers ).filter( ( [name] ) => name !== panel.toLowerCase() )
			);
			assert.deepEqual( absent( others, together ), [], `${panel}: overlays that did not open beside it` );
			assert.ok( own.some( id => together.has( id ) ), `${panel} closed when the overlays opened` );
			for ( const [name, raise] of Object.entries( MODALS ) ) {
				const lower = raise( f );
				assert.ok( modalMarkers[name].some( id => check().has( id ) ), `${name} did not open over ${panel}` );
				lower();
			}
			SERVICE_WINDOWS["Exchange"]( f, step );
			assert.ok( exchangeMarkers.some( id => check().has( id ) ), `the exchange did not open over ${panel}` );
		} );
	});
}

test("buying trade goods opens the deal box beside the shop and its transport", () => {
	scenario( ( f, check, step ) => {
		check();
		tradeWithTransport( f );
		f.state.gameplay.shop = {
			...f.state.gameplay.shop,
			offers: [ {
				tab: 0,
				slot: 0,
				refObjId: 2001,
				name: "Trade goods",
				price: "100",
				maxStack: 10,
				items: [ { refObjId: 2001, typeFlags: TRADE_GOODS_TYPE, quantity: 10, name: "Trade goods" } ]
			} ]
		};
		const shop = check();
		assert.ok(
			shop.has( panelCloseId( "COS inventory" ) ) && shop.has( panelCloseId( "Shop" ) ),
			"the shop and its transport bag are open"
		);
		f.ui.event( { kind: "activate", id: "shop-offer:0" } );
		const deal = check();
		assert.ok( [ ...deal ].some( id => id.startsWith( "specialty-deal" ) ), "the deal box opened" );
		assert.ok(
			deal.has( panelCloseId( "COS inventory" ) ) && deal.has( panelCloseId( "Shop" ) ),
			"beside the shop and its transport bag"
		);
	} );
});

test("F toggles the stall network through the worker, not a bare panel that never draws", t => {
	const sent = [], f = uiFixture( command => sent.push( command ) );
	t.after( () => f.dispose() );
	let now = 0;
	const step = () => f.ui.step( f.state, now += 1600 );
	step();
	const toggles = () =>
		sent.filter( command => command.kind === "gameplay" && command.command.kind === "stall-network-open" )
			.map( command => command.command.open );
	f.ui.event( { kind: "key", code: "KeyF" } );
	step();
	assert.deepEqual( toggles(), [ true ], "F asks the worker to open the network" );
	assert.notEqual( f.ui.stats().panel, "Stall network", "no bare panel sounds over an undrawn window" );
	// The worker opened it: F again closes it the same way.
	f.state.gameplay.stall = stallRequest( emptyStall(), { kind: "stall-network-open", open: true } ).state;
	step();
	f.ui.event( { kind: "key", code: "KeyF" } );
	step();
	assert.deepEqual( toggles(), [ true, false ] );
});

test("a windowBox window draws the shared frame ring, not a bare fill under its title", t => {
	const f = uiFixture();
	t.after( () => f.dispose() );
	let now = 0;
	const step = () => f.ui.step( f.state, now += 1600 );
	const corners = () =>
		(f.scenes.at( -1 )?.quads ?? []).filter( quad =>
			String( quad.texture ).endsWith( "/mframe_wnd_left_up.texture" )
		)
			.length;
	step();
	const before = corners();
	// The Event Calendar draws through windowBox alone, as the M window does.
	f.ui.event( { kind: "activate", id: "open-window:Event Calendar" } );
	step();
	assert.ok( corners() > before, "the window's own frame corner is drawn" );
});
