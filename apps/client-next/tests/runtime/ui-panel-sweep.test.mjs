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
import { publishedAssetExistsSync } from "../../../../scripts/lib/publishedAsset.mjs";
import { OFF } from "../helpers/experimental-off.mjs";
import { topmostControlAt } from "../../src/engine/foundation/ui/hit-test.ts";
import { uiFixture } from "../helpers/ui-fixture.mjs";
const { defaultMacroSettings } = await import( "../../src/engine/foundation/gameplay/sro-macro.ts" );
const { emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );
const { uiPanels, panelCloseId, closedPanel } = await import( "../../src/engine/foundation/ui/panels.ts" );
const { emptyStall, stallRequest } = await import( "../../src/engine/foundation/gameplay/stall.ts" );
const { fortressPacket } = await import( "../../src/engine/foundation/gameplay/fortress.ts" );
const { fortressProductionQuery } = await import( "../../src/engine/foundation/gameplay/fortress-production.ts" );
const { academyBootstrap } = await import( "../../src/engine/foundation/gameplay/academy.ts" );

const OFFICIAL = 17;
// A type word isGlobalChatItem accepts (global-chat.ts): TID 3/3/5/2.
const GLOBAL_CHAT_TYPE = 0x29ec;
const BAG_SLOT = 13;
// A trade goods type word (specialty-deal.ts isTradeGoods: TID 3/3/8).
const TRADE_GOODS_TYPE = 0x46c;
// A trader beside the player and the transport the trade goods load into.
const TRADER = 18;
const TRANSPORT = 7;

/** @typedef {{ state: any, ui: { event: ( event: any ) => void } }} Fixture */

/*
================
talkTo

An open talk menu with a fortress official, the state every fortress
service window is requested from.
================
*/
/** @param {Fixture} f */
function talkTo( f ) {
	f.state.entities.push( { ...f.state.entities[0], gid: OFFICIAL, refObjId: 2011, kind: "npc", name: "Official" } );
	Object.assign( f.state.gameplay, { target: OFFICIAL, npcConversation: { phase: "menu", gid: OFFICIAL } } );
}

/*
================
OPENERS

How a window opens when its window id alone does not open it. Each returns
after the event that opens the window; the sweep then settles the HUD.
================
*/
/** @type {Record<string, (f: Fixture, step: () => void) => void>} */
const OPENERS = {
	"PvP Queue"( f ) {
		// Port-only, custom: the shard names SRO_PVP_QUEUE at world entry.
		f.state.gameplay.pvpQueue = true;
		f.ui.event( { kind: "activate", id: "open-window:PvP Queue" } );
	},
	"PvP Kings"( f ) {
		f.state.gameplay.pvpQueue = true;
		f.ui.event( { kind: "activate", id: "open-window:PvP Kings" } );
	},
	"COS inventory"( f ) {
		f.state.gameplay.cosRecords = [ { gid: 7, refObjId: 100, band: 4, hp: 100, mp: 0, status: 0, dead: false } ];
		f.ui.event( { kind: "activate", id: "open-window:COS inventory" } );
	},
	"Storage"( f ) {
		// A storage room the worker opened (a warehouse ticket or the talk menu).
		// A new gameplay object: the HUD opens the room on its arrival.
		f.state.gameplay = {
			...f.state.gameplay,
			storage: { npc: OFFICIAL, phase: "open", capacity: 150, gold: "0", items: [] }
		};
		f.ui.event( { kind: "activate", id: "open-window:Storage" } );
	},
	"Academy Matching"( f ) {
		f.state.gameplay.academy = academyBootstrap( { academyMember: false } );
		f.ui.event( { kind: "activate", id: "open-window:Academy Matching" } );
	},
	"Academy honor"( f ) {
		f.state.gameplay.academy = {
			...academyBootstrap( { academyMember: false } ),
			honorRanks: {
				rows: [ { ranking: 1, rank: 1, name: "Mentor", level: 60, maxLevel: 80, graduates: 3, guild: "" } ],
				sequence: 1
			}
		};
	},
	"Stall network"( f ) {
		f.state.gameplay.stall = stallRequest( emptyStall(), { kind: "stall-network-open", open: true } ).state;
		f.ui.event( { kind: "activate", id: "open-window:Stall network" } );
	},
	"Skin change"( f, step ) {
		Object.assign( f.state.entities[0], { refObjId: 1907, bodyShape: 0x22 } );
		Object.assign( f.state.gameplay, {
			inventorySlotCount: 45,
			equipmentSlotCount: 13,
			playerModels: [ { refObjId: 1907, sex: 1 }, { refObjId: 1920, sex: 0 } ],
			inventory: [ {
				slot: 13,
				refObjId: 1,
				typeFlags: (3 << 2) | (3 << 5) | (13 << 7) | (9 << 11),
				quantity: 1,
				name: "Skin scroll",
				icon: "item/etc/hp_potion_01.ddj"
			} ]
		} );
		f.ui.event( { kind: "key", code: "KeyI" } );
		step();
		f.ui.event( { kind: "double-activate", id: "slot:13" } );
	},
	"Fortress war application"( f, step ) {
		talkTo( f );
		step();
		f.ui.event( { kind: "activate", id: "npc-fortress-war" } );
		f.state.gameplay.fortressApplication = { warStart: null, applied: null, sequence: 1 };
	},
	"Job ranking"( f ) {
		// A 0xB37E answer opens its window (job-hud.ts observe).
		f.state.gameplay.jobRanks = {
			lists: [ { job: 1, kind: 0, rows: [ { rank: 1, alias: "Trader", grade: 2, value: 40 } ] } ],
			opened: { job: 1, kind: 0, sequence: 1 }
		};
	},
	"Fortress war schedule"( f, step ) {
		talkTo( f );
		Object.assign( f.state.gameplay, {
			fortress: {
				...f.state.gameplay.fortress,
				worldId: 7,
				worlds: [ { id: 7, code: "FORTRESS_JANGAN" } ],
				fortresses: [ { id: 1, code: "FORTRESS_JANGAN", nameStrId: "FORTRESS_NAME" } ],
				wars: [],
				registered: [],
				serviceSequence: 0
			}
		} );
		step();
		f.ui.event( { kind: "activate", id: "npc-fortress-schedule" } );
		f.state.gameplay.fortress = {
			...f.state.gameplay.fortress,
			serviceSequence: 1,
			service: { action: 5, result: 1, applicants: [] }
		};
	},
	"Fortress tax"( f, step ) {
		// The manager's tax row shows the window at once (5D8930 action 0x33 row 1).
		talkTo( f );
		Object.assign( f.state.gameplay, {
			fortress: {
				...f.state.gameplay.fortress,
				worldId: 7,
				worlds: [ { id: 7, code: "FORTRESS_JANGAN" } ],
				fortresses: [ { id: 1, code: "FORTRESS_JANGAN", nameStrId: "FORTRESS_NAME", taxTargets: 63 } ],
				wars: [],
				registered: [],
				serviceSequence: 0
			}
		} );
		step();
		f.ui.event( { kind: "activate", id: "npc-fortress-tax" } );
		f.state.gameplay.fortress = {
			...f.state.gameplay.fortress,
			serviceSequence: 1,
			service: { action: 0, result: 1, fortress: 1, taxRate: 10, gold: "1234" }
		};
	},
	"Cave of Discipline"( f, step ) {
		// The manager's cave row shows the window at once (#5880).
		talkTo( f );
		Object.assign( f.state.gameplay, {
			fortress: {
				...f.state.gameplay.fortress,
				worldId: 7,
				worlds: [ { id: 7, code: "FORTRESS_JANGAN" } ],
				fortresses: [ { id: 1, code: "FORTRESS_JANGAN", nameStrId: "FORTRESS_NAME" } ],
				wars: [],
				registered: [],
				serviceSequence: 0
			}
		} );
		step();
		f.ui.event( { kind: "activate", id: "npc-fortress-dungeon" } );
		f.state.gameplay.fortress = {
			...f.state.gameplay.fortress,
			serviceSequence: 1,
			service: { action: 0x1d, result: 1, creations: 0, dungeonOpen: false, freeAdmission: false }
		};
	},
	"Fortress Introduction"( f, step ) {
		// The manager's introduction row shows the window at once (#5341).
		talkTo( f );
		Object.assign( f.state.gameplay, {
			fortress: {
				...f.state.gameplay.fortress,
				worldId: 7,
				worlds: [ { id: 7, code: "FORTRESS_JANGAN" } ],
				fortresses: [ { id: 1, code: "FORTRESS_JANGAN", nameStrId: "FORTRESS_NAME" } ],
				wars: [],
				registered: [],
				serviceSequence: 0
			}
		} );
		step();
		f.ui.event( { kind: "activate", id: "npc-fortress-intro" } );
		f.state.gameplay.fortress = {
			...f.state.gameplay.fortress,
			serviceSequence: 1,
			service: { action: 0x19, result: 1, fortress: 1, introduction: "We hold this gate." }
		};
	},
	"Fortress map"( f, step ) {
		// The aide's structure row asks for the list; its answer opens the map
		// (754A40 0x18 -> 5D22B0).
		talkTo( f );
		Object.assign( f.state.gameplay, {
			fortress: {
				...f.state.gameplay.fortress,
				worldId: 7,
				worlds: [ { id: 7, code: "FORTRESS_JANGAN" } ],
				fortresses: [ { id: 1, code: "FORTRESS_JANGAN", nameStrId: "FORTRESS_NAME" } ],
				wars: [],
				registered: [],
				serviceSequence: 0
			}
		} );
		step();
		f.ui.event( { kind: "activate", id: "npc-fortress-structure" } );
		f.state.gameplay.fortress = {
			...f.state.gameplay.fortress,
			serviceSequence: 1,
			service: { action: 0x18, result: 1, fortress: 1, structures: [] }
		};
	},
	"Fortress production"( f, step ) {
		// The trainer's row queries; the answer opens the window (754A40 0x11).
		talkTo( f );
		Object.assign( f.state.gameplay, {
			targetCapabilities: 0x4000000,
			fortressForge: [ {
				fortress: 1,
				refObjId: 9001,
				gold: 1,
				gp: 1,
				minutes: 1,
				staff: "trainer",
				name: "Cart"
			} ],
			fortress: {
				...f.state.gameplay.fortress,
				worldId: 7,
				worlds: [ { id: 7, code: "FORTRESS_JANGAN" } ],
				fortresses: [ { id: 1, code: "FORTRESS_JANGAN", nameStrId: "FORTRESS_NAME", taxTargets: 63 } ],
				wars: [],
				registered: [],
				serviceSequence: 0
			}
		} );
		step();
		f.ui.event( { kind: "activate", id: "npc-fortress-production:trainer" } );
		f.state.gameplay.fortress.production = fortressProductionQuery( undefined, "trainer", 1, 1 );
		f.state.gameplay.fortress = fortressPacket( f.state.gameplay.fortress, {
			opcode: 0xb1e1,
			payload: Uint8Array.from( [ 0x11, 1, 1, 0, 0, 0, 0 ] )
		} );
	}
};

/*
================
SERVICE_WINDOWS

Windows drawn outside the panel registry, each opened by its game flow.
================
*/
/** @type {Record<string, (f: Fixture, step: () => void) => void>} */
const SERVICE_WINDOWS = {
	"Global chat"( f ) {
		// 69D4F0: using the Global Chatting item opens CIFWholeChat on its slot.
		Object.assign( f.state.gameplay, {
			inventorySlotCount: 45,
			inventory: [ { slot: BAG_SLOT, refObjId: 24600, typeFlags: GLOBAL_CHAT_TYPE, quantity: 3 } ]
		} );
		f.ui.event( { kind: "double-activate", id: "slot:" + BAG_SLOT } );
	},
	"Exchange"( f ) {
		f.state.gameplay.exchange = {
			open: true,
			partner: 2,
			own: [],
			theirs: [],
			ownGold: 0,
			theirGold: 0,
			ownLocked: false,
			theirLocked: false,
			approved: false,
			requesting: false
		};
	},
	"Stall"( f ) {
		f.state.gameplay.stall = { ...emptyStall(), phase: "owner", title: "Stall" };
	},
	"Shop with a transport out"( f ) {
		tradeWithTransport( f );
	},
	// Port-only (SRO_SERVER_MISSIONS): the panel stands while the shard
	// sends the engine's state.
	"Server Mission"( f ) {
		f.state.gameplay.serverMission = {
			generation: 1,
			revision: 1,
			serverNowMs: 0,
			mission: null,
			previous: null,
			events: []
		};
		f.ui.event( { kind: "activate", id: "open-window:Server Mission" } );
	}
};

/*
================
tradeWithTransport

A trade-goods shop opened with a transport out: the shop names the
transport, and its bag opens beside the shop.
================
*/
/** @param {Fixture} f */
function tradeWithTransport( f ) {
	f.state.entities.push( { ...f.state.entities[0], gid: TRADER, refObjId: 2011, kind: "npc", name: "Trader" } );
	f.state.gameplay.cosRecords = [
		{ gid: TRANSPORT, refObjId: 100, band: 4, hp: 100, mp: 0, status: 0, dead: false, inventory: [] }
	];
	Object.assign( f.state.gameplay, {
		target: TRADER,
		shop: { npc: TRADER, name: "Trader", offers: [], cosGid: TRANSPORT }
	} );
	f.ui.event( { kind: "activate", id: "open-window:Shop" } );
}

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
}

/*
================
OVERLAYS

The windows game state opens over whatever panel is open: ui.ts draws each
outside the panel switch, so any of them can stand beside any panel.
	global chat      the Global Chatting item used from the bag, opened
	                 first: in a service window a bag double-click is that
	                 service's action, not the item's use
	talk menu        gameplay.npcConversation (hidden beside its own Shop)
	stall            gameplay.stall, owner or visitor
	stall network    gameplay.stall.network.open
	pet status       gameplay.cosRecords (the pet bars)
An exchange is no overlay: it opens the inventory tab in place of any panel
(69FBB0), so it stands only beside the inventory (VARIANTS).
================
*/
/** @type {Record<string, (f: Fixture, step: () => void) => void>} */
const OVERLAYS = {
	"global chat"( f, step ) {
		SERVICE_WINDOWS["Global chat"]( f, step );
	},
	"talk menu"( f ) {
		talkTo( f );
	},
	"stall"( f ) {
		// Merged into the stall state, so a network window already open stays.
		f.state.gameplay.stall = { ...(f.state.gameplay.stall ?? emptyStall()), phase: "owner", title: "Stall" };
	},
	"stall network"( f ) {
		f.state.gameplay.stall = stallRequest( f.state.gameplay.stall ?? emptyStall(), {
			kind: "stall-network-open",
			open: true
		} ).state;
	},
	"pet status"( f ) {
		f.state.gameplay.cosRecords ??= [
			{ gid: TRANSPORT, refObjId: 100, band: 4, hp: 100, mp: 0, status: 0, dead: false, inventory: [] }
		];
	}
};

/*
================
MODALS

The boxes that own the screen while they stand (ui.ts clears every other
control for them), raised over a panel and its overlays one at a time.
	party request    gameplay.partyMatching.request
	reverse return   gameplay.reverseReturnChoice
Each returns the undo that lowers it again.
================
*/
/** @type {Record<string, (f: Fixture) => () => void>} */
const MODALS = {
	"party request"( f ) {
		f.state.gameplay.partyMatching = {
			page: 0,
			pages: 1,
			rows: [],
			own: null,
			pending: null,
			result: null,
			auto: [],
			request: { a: 7, b: 42, member: { id: 77, name: "Peer", model: 1907, level: 20, region: 1 }, expires: 1e9 }
		};
		return () => {
			f.state.gameplay.partyMatching = { ...f.state.gameplay.partyMatching, request: null };
		};
	},
	"reverse return"( f ) {
		f.state.gameplay.reverseReturnChoice = true;
		return () => {
			f.state.gameplay.reverseReturnChoice = false;
		};
	}
};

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

/*
================
checkTitle

Exercise the visible title through the same hit rule as the input bridge.
A moved control alone is insufficient: at least one piece of the painted
window must move by the same delta.
================
*/
function checkTitle( f, step ) {
	const list = () => f.presented().controls;
	const body = [ ...list() ].reverse().find( c =>
		c.id.startsWith( "flex-body:" ) && c.id !== "flex-body:mall-notice"
	);
	assert.ok( body, "missing window layer" );
	const group = list().slice( list().indexOf( body ) );
	const drag = group.find( c =>
		c.draggable &&
		(c.id.endsWith( "-drag" ) || c.id.startsWith( "flex-title:" ) || c.id.startsWith( "window-drag:" ))
	);
	assert.ok( drag, body.id );
	const [x, y, w] = drag.rect;
	const hit = topmostControlAt( list(), x + w / 2, y + 8 );
	assert.equal( hit?.id, drag.id, body.id );
	const before = f.products.at( -1 ).quads;
	const dx = x > 100 ? -17 : 17, dy = y > 100 ? -13 : 13;
	f.ui.event( { kind: "press", id: drag.id } );
	f.ui.event( { kind: "drag", id: drag.id, dx, dy } );
	step();
	const after = list().find( c => c.id === drag.id ).rect;
	assert.ok( after[0] !== x || after[1] !== y, drag.id + " did not move" );
	const art = f.products.at( -1 ).quads;
	const [left, top, width, height] = body.rect;
	assert.ok(
		before.some( q =>
			q.rect[0] >= left && q.rect[0] < left + width && q.rect[1] >= top && q.rect[1] < top + height &&
			art.some( a =>
				a.texture === q.texture && a.rect[0] === q.rect[0] + after[0] - x &&
				a.rect[1] === q.rect[1] + after[1] - y
			)
		),
		drag.id + " paint did not move"
	);
}

const EXTRA_WINDOWS = {
	"Item Mall"( f ) {
		f.ui.event( { kind: "activate", id: "item-mall" } );
	},
	"Macro"( f ) {
		f.state.gameplay.sroMacro = { ...defaultMacroSettings(), available: 7 };
		f.ui.event( { kind: "activate", id: "sro-macro-icon" } );
	},
	"Macro options"( f, step ) {
		EXTRA_WINDOWS.Macro( f );
		step();
		f.ui.event( { kind: "activate", id: "sro-macro:options:0" } );
	},
	"Pet Info"( f, step ) {
		OVERLAYS["pet status"]( f, step );
		step();
		f.ui.event( { kind: "activate", id: "cos-status:7" } );
	}
};
for (
	const panel of [
		...uiPanels(),
		...Object.keys( SERVICE_WINDOWS ),
		...Object.keys( MODALS ),
		...Object.keys( EXTRA_WINDOWS ),
		"talk menu"
	]
) {
	test(`flexible title: ${panel}`, t => {
		if (
			panel === "Quests" &&
			[ "questlist", "questminilist" ].some( name =>
				!publishedAssetExistsSync( `/assets/data/res-ui-v1696/${name}.json` )
			)
		) return t.skip( "Quest layouts missing from the published build" );
		const f = uiFixture();
		t.after( () => f.dispose() );
		let now = 0;
		const step = () => {
			f.ui.step( f.state, now += 1600 );
		};
		f.ui.event( { kind: "experimental-preferences", value: { ...OFF, flexibleGameWindows: true } } );
		step();
		const open = OPENERS[panel] ?? SERVICE_WINDOWS[panel] ?? MODALS[panel] ?? OVERLAYS[panel] ??
			EXTRA_WINDOWS[panel] ??
			(() => f.ui.event( { kind: "activate", id: "open-window:" + panel } ));
		open( f, step );
		step();
		checkTitle( f, step );
	});
}
for (
	const popout of [
		"Party settings",
		"Letter read",
		"Letter write",
		"Letter delete",
		"Fellow loadout",
		"Guild invite",
		"Exchange invite",
		"Party invite",
		"Union invite",
		"Resurrection",
		"Instance invite"
	]
) {
	test(`flexible child: ${popout}`, t => {
		const f = uiFixture();
		t.after( () => f.dispose() );
		let now = 0;
		const step = () => {
			f.ui.step( f.state, now += 200 );
			return f.presented()?.controls ?? [];
		};
		const activate = id => f.ui.event( { kind: "activate", id } );
		f.ui.event( { kind: "experimental-preferences", value: { ...OFF, flexibleGameWindows: true } } );
		const social = emptySocial( "Player" );
		const row = { sender: "Berk", modelRefId: 1907, received: 0, read: false, body: "Hello" };
		Object.assign( f.state.gameplay, { social, letters: { rows: [ row ], reading: -1, alarm: false } } );
		step();
		const letter = popout.startsWith( "Letter" );
		activate( "open-window:" + (letter ? "Guild" : popout === "Party settings" ? "Party" : "Inventory") );
		step();
		if ( letter ) {
			activate( "guild-tab:5" );
			step();
		}
		const layers = () => step().filter( c => c.id.startsWith( "flex-body:" ) ).map( c => c.id );
		const previous = layers();
		if ( popout === "Party settings" ) activate( "party-settings" );
		else if ( popout === "Letter write" ) activate( "letter-write" );
		else if ( letter ) {
			Object.assign( f.state.gameplay, { letters: { rows: [ row ], reading: 0, alarm: false } } );
			step();
			if ( popout === "Letter delete" ) activate( "letter-read-delete" );
		} else if ( popout === "Fellow loadout" ) {
			Object.assign( f.state.gameplay, {
				fellowLoadoutRule: true,
				cosRecords: [ { gid: 7, refObjId: 100, band: 3, hp: 100, mp: 0, status: 0, dead: false } ],
				fellowLoadout: { gid: 7, ref: 100, role: 3, gear: [], skills: [], storedSp: 0 }
			} );
			step();
			activate( "fellow-loadout:open" );
		} else {
			Object.assign( f.state.entities[0], { guildName: "Silkroad" } );
			const type = popout === "Guild invite" ?
				5 :
				popout === "Union invite" ?
				6 :
				popout === "Party invite" ?
				2 :
				1;
			const ask = popout === "Resurrection" ?
				{ resurrection: { gid: 2 } } :
				popout === "Instance invite" ?
				{ instance: { gid: 2 } } :
				{ invitation: { type, gid: 1 } };
			Object.assign( f.state.gameplay, { social: { ...social, ...ask } } );
		}
		const opened = layers();
		assert.ok( previous.every( id => opened.includes( id ) ), "parent retired: " + opened );
		assert.ok( opened.length > previous.length, "missing independent popout: " + opened );
		if ( popout === "Letter delete" ) assert.ok( step().some( c => c.id === "letter-delete-ok" ) );
		checkTitle( f, step );
		assert.equal( f.ui.blocks( 400, 200 ), false );
		// The write window focuses its recipient. A typing field owns character keys until blur.
		f.ui.event( { kind: "focus", id: null } );
		f.ui.event( { kind: "key", code: "KeyC" } );
		step();
		assert.equal( f.ui.stats().panel, "Character" );
	});
}
