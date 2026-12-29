/*
===========================================================================

ui-panel-scenarios.mjs - open panels with the same game state in both HUD sweeps

===========================================================================
*/
import { CRAFT_OPENERS } from "../../tools/ui-gallery/craft-recipes.mjs";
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
	...CRAFT_OPENERS,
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

export { MODALS, OPENERS, OVERLAYS, SERVICE_WINDOWS, TRADE_GOODS_TYPE, tradeWithTransport };
