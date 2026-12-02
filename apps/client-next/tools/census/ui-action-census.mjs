/*
===========================================================================

ui-action-census.mjs - every published control id, activated and recorded

The action half of the ui.ts wave-0 census (#2515; the static half is
tools/census/ui-census.mjs). For every scene in the catalogue below - the world
HUD, every registered panel, and the service windows the panel sweep
opens - the census settles a fresh fixture, reads the published control
ids, and activates each one, recording the outcome: the session commands
sent, the panel after, the focus after, and the next scene's control
list (as a hash, with the added and removed ids spelled out). Ids that
legitimately do nothing record as `null`: the no-op is a census row too,
so a move that wakes a dead control (or puts a live one to sleep) turns
the census red. The keyboard paths (Escape, Enter, F1-F4, R) and the
wheel targets are recorded per scene the same way.

One fixture serves a whole scene: after any activation whose outcome is
not a no-op, the fixture is rebuilt and the scene re-driven, so every
row is measured from the scene's baseline state, exactly as if its
fixture were fresh. A no-op row provably changed none of the recorded
observables, so it cannot poison the next row. (An activation that arms
an effect invisible to commands, panel, focus and the published control
list for longer than the settle window would break that argument; the
settle runs six seconds of synthetic time, and no control in the file
is known to do this.)

The census is regenerated, never edited: `--write` rewrites the
checked-in table, `--check` (the default) rebuilds it and fails on any
difference. On an expanded build (scripts/lib/expandedBuild.mjs: the
Alexandria variant, Arabia's map guide rows) the published controls hold
more than the native table, so the check there requires every committed
scene, control and row to survive unchanged and lets added ones pass. Scenes build on long-lived worker processes (`--worker` takes scene
names on stdin; `--scene <name>` runs one and prints its row), capped by census/workers.mjs so two
checks on one PC cannot fan out into memory exhaustion (#2766); nothing
in ui.ts moves under this tool.

===========================================================================
*/

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

import { readPublishedAssetBytesSync } from "../../../../scripts/lib/publishedAsset.mjs";
import { pngSize } from "./reads.mjs";
import { censusTable, censusText, censusVerdict } from "./verdict.mjs";
import "../../tests/helpers/native-source-loader.mjs";
import { censusWorkerCount } from "./workers.mjs";
import { root } from "../project.mjs";

const { createUi } = await import( "../../src/engine/runtime/ui/ui.ts" );
const { uiPanels } = await import( "../../src/engine/foundation/ui/panels.ts" );
const { emptyStall, stallRequest } = await import( "../../src/engine/foundation/gameplay/stall.ts" );
const { fortressPacket } = await import( "../../src/engine/foundation/gameplay/fortress.ts" );
const { fortressProductionQuery } = await import(
	"../../src/engine/foundation/gameplay/fortress-production.ts"
);
const { academyBootstrap } = await import( "../../src/engine/foundation/gameplay/academy.ts" );

const CENSUS_PATH = path.join( root, "tests/runtime/ui-action-census.json" );
const KEYS = [ "Escape", "Enter", "F1", "F2", "F3", "F4", "KeyR" ];
const WORKERS = censusWorkerCount();

// The published paths this process's fixtures requested, an absent one
// included. A scene runs alone in its process, so these are its reads:
// the census gate keys each scene on them, and a build that moves only
// other files reuses the scene (#4337).
const requested = new Set();

// Published bytes by path, null for a miss. Every fixture rebuild asked
// the disk again for the same few hundred files, and those reads were
// most of a scene's time; the build does not change under a census run,
// so one read per process is the same bytes.
const publishedBytes = new Map();

const WORKER_FLAG = "--worker";
const WORKER_ERROR_TAIL = 2000; // characters of a failed worker's stderr kept
const FIXTURE_ASSET_SLOTS = 8; // requests the fixture admits at once
const DELIVERED_AS_BYTES = [ ".json", ".txt", ".texture" ];
const IMAGE_SUFFIX = ".png";
const JSON_SUFFIX = ".json";

/*
================
readPublished

Loose or packed, as the client would load it; null for a miss.
================
*/
function readPublished( file ) {
	if ( publishedBytes.has( file ) ) return publishedBytes.get( file );
	let bytes = null;
	try {
		const read = readPublishedAssetBytesSync( file );
		bytes = Buffer.from( read.buffer.slice( read.byteOffset, read.byteOffset + read.byteLength ) );
	} catch {
		bytes = null;
	}
	publishedBytes.set( file, bytes );
	return bytes;
}

/*
================
delivery

What the fixture hands the UI for one path: the bytes, a PNG's size
(the census never decodes pixels), an absent marker for a missing JSON
file, or undefined for anything the UI is never given.
================
*/
function delivery( file ) {
	const bytes = readPublished( file );
	if ( bytes === null ) return file.endsWith( JSON_SUFFIX ) ? { absent: true } : undefined;
	if ( DELIVERED_AS_BYTES.some( suffix => file.endsWith( suffix ) ) ) return bytes;
	if ( file.endsWith( IMAGE_SUFFIX ) ) return imageOf( bytes );
	return undefined;
}

/*
================
imageOf

A PNG's size as an image the UI can close; undefined when the header does
not read, which the fixture treats like a missing image.
================
*/
function imageOf( bytes ) {
	try {
		return { image: { ...pngSize( bytes ), close() {} } };
	} catch {
		return undefined;
	}
}

/*
================
requestAsset
================
*/
function requestAsset( deliveries, url ) {
	const id = ++deliveries.nextId, file = decodeURIComponent( new URL( url ).pathname );
	requested.add( file );
	const value = delivery( file );
	if ( value !== undefined ) deliveries.pending.set( id, value );
	return id;
}

/*
================
takeAsset

Every fixture gets the same ArrayBuffer for the same file, as nothing in
the UI writes into what it takes. That identity is what lets the HUD's
byte-keyed decode memo (hud/resources.ts catalogueByBytes) serve a
rebuilt fixture instead of decoding the skill catalogue again.
================
*/
function takeAsset( deliveries, id ) {
	const value = deliveries.pending.get( id );
	deliveries.pending.delete( id );
	if ( !value ) return null;
	if ( value.absent ) return { kind: "error", id, error: "absent", absent: true };
	if ( value.image ) return { kind: "image", id, image: value.image };
	return { kind: "bytes", id, buffer: value.buffer };
}

// ============================================================================
// The fixture: ui-fixture.mjs's asset delivery without the text-run
// expansion - the census reads controls, not glyph quads, and expansion
// is most of a cold fixture's cost.
// ============================================================================

/*
================
censusFixture

A production HUD fed synchronously from the generated tree, recording
the session commands it sends.
================
*/
function censusFixture( commands ) {
	const deliveries = { pending: new Map(), nextId: 0 };
	const ui = createUi( {
		assets: {
			available: () => FIXTURE_ASSET_SLOTS,
			// The census inventories the published build's full UI; the HD
			// row (#2800) is listed while a set is published, as here.
			hdAvailable: () => true,
			take: id => takeAsset( deliveries, id ),
			request: url => requestAsset( deliveries, url ),
			cancel: id => deliveries.pending.delete( id )
		},
		commands,
		publish: () => {},
		texture: () => {},
		base: "https://fixture.invalid/",
		apiBase: "https://fixture.invalid/",
		sound: () => {},
		saveOptions: () => {},
		audioPreference: () => {},
		saveSight: () => {},
		saveBindings: () => {},
		saveVideo: () => {}
	} );
	const entity = { gid: 1, regionId: 1, x: 0, y: 0, z: 0, heading: 0, kind: "player", name: "Player", mountedOn: 0 };
	const state = {
		session: { phase: "world", revision: 1, character: "Player" },
		gameplay: { localGid: 1, pose: { ...entity, angle: 0 }, vitals: [], inventory: [], target: 0 },
		entities: [ entity ],
		width: 1600,
		height: 900,
		worldReady: true
	};
	return { ui, state, dispose: () => ui.dispose() };
}

/*
================
settle

Step until the published control list is unchanged for two steps (six
seconds of synthetic time at most). An idle HUD republishes nothing, so
the last semantics are carried in and back out; the clock only advances.
================
*/
function settle( held ) {
	let prev = "", stable = 0;
	for ( let i = 0; i < 160; i++ ) {
		held.sem = held.fixture.ui.step( held.fixture.state, held.now += 100 ) ?? held.sem;
		const ids = held.sem ? held.sem.controls.map( control => control.id ).join( "\n" ) : "";
		stable = ids === prev && ids !== "" ? stable + 1 : 0;
		if ( stable >= 2 ) break;
		prev = ids;
	}
	if ( !held.sem ) throw new Error( "the fixture published nothing" );
	const ids = held.sem.controls.map( control => control.id );
	if ( new Set( ids ).size !== ids.length ) throw new Error( "duplicate control ids published" );
	return held.sem;
}

// ============================================================================
// The scene catalogue. Openers mirror tests/runtime/ui-panel-sweep.test.mjs:
// a window must actually open, through the flow that opens it in game.
// ============================================================================

const OFFICIAL = 17;
const GLOBAL_CHAT_TYPE = 0x29ec;
const BAG_SLOT = 13;
const TRADE_GOODS_TYPE = 0x46c;
const TRADER = 18;
const TRANSPORT = 7;

/*
================
talkTo

An open talk menu with a fortress official.
================
*/
function talkTo( f ) {
	f.state.entities.push( { ...f.state.entities[0], gid: OFFICIAL, refObjId: 2011, kind: "npc", name: "Official" } );
	Object.assign( f.state.gameplay, { target: OFFICIAL, npcConversation: { phase: "menu", gid: OFFICIAL } } );
}

/*
================
tradeWithTransport

A trade-goods shop opened with a transport out.
================
*/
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

const OPENERS = {
	"COS inventory"( f ) {
		f.state.gameplay.cosRecords = [ { gid: 7, refObjId: 100, band: 4, hp: 100, mp: 0, status: 0, dead: false } ];
		f.ui.event( { kind: "activate", id: "open-window:COS inventory" } );
	},
	"Storage"( f ) {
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
	"Fortress map"( f, step ) {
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
		talkTo( f );
		Object.assign( f.state.gameplay, {
			targetCapabilities: 0x4000000,
			fortressForge: [ { refObjId: 9001, gold: 1, gp: 1, minutes: 1, staff: "trainer", name: "Cart" } ],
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

const SERVICE_WINDOWS = {
	"Global chat"( f ) {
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
	}
};

/*
================
sceneNames

The catalogue: the world HUD, every registered panel, the service
windows. Order is the census's own and never changes under a move.
================
*/
function sceneNames() {
	return [ "World", ...uiPanels(), ...Object.keys( SERVICE_WINDOWS ) ];
}

/*
================
driveScene

Build a fixture and drive it to the named scene's baseline.
================
*/
function driveScene( name, commands ) {
	const fixture = censusFixture( command => commands.push( command ) );
	const held = { fixture, sem: null, now: 0 };
	try {
		const step = () => settle( held );
		step();
		if ( name !== "World" ) {
			const open = OPENERS[name] ?? SERVICE_WINDOWS[name] ??
				(() => fixture.ui.event( { kind: "activate", id: "open-window:" + name } ));
			open( fixture, step );
			step();
		}
		return held;
	} catch ( error ) {
		fixture.dispose();
		throw error;
	}
}

// ============================================================================
// Recording
// ============================================================================

/*
================
stableJson

A command as stable JSON text: sorted keys at every level, so the same
command always records byte-identically.
================
*/
function stableJson( value ) {
	if ( Array.isArray( value ) ) return value.map( stableJson );
	if ( value && typeof value === "object" ) {
		const out = {};
		for ( const key of Object.keys( value ).sort() ) {
			if ( value[key] !== undefined ) out[key] = stableJson( value[key] );
		}
		return out;
	}
	return value;
}

/*
================
listHash

The short hash of a sorted control-id list.
================
*/
function listHash( ids ) {
	return createHash( "sha256" ).update( ids.join( "\n" ) ).digest( "hex" ).slice( 0, 16 );
}

/*
================
observe

The recorded observables of one settled fixture.
================
*/
function observe( fixture, sem ) {
	return {
		ids: sem.controls.map( control => control.id ).sort(),
		panel: fixture.ui.stats().panel,
		focus: sem.focusRequest?.id ?? null
	};
}

/*
================
outcomeOf

One activation's outcome against the baseline, or null for a no-op.
================
*/
function outcomeOf( baseline, after, commands ) {
	const sent = commands.map( stableJson );
	const added = after.ids.filter( id => !baseline.ids.includes( id ) );
	const removed = baseline.ids.filter( id => !after.ids.includes( id ) );
	if (
		sent.length === 0 && added.length === 0 && removed.length === 0 &&
		after.panel === baseline.panel && after.focus === baseline.focus
	) {
		return null;
	}
	return {
		commands: sent,
		panel: after.panel,
		focus: after.focus,
		hash: listHash( after.ids ),
		added,
		removed
	};
}

/*
================
censusScene

The whole census of one scene. One fixture serves until an activation
changes an observable; then the scene is re-driven, so every row is
measured from the baseline.
================
*/
function censusScene( name ) {
	const commands = [];
	let held = driveScene( name, commands );
	let baseline = observe( held.fixture, held.sem );
	let dirty = false;
	const rebuild = () => {
		held.fixture.dispose();
		commands.length = 0;
		held = driveScene( name, commands );
		baseline = observe( held.fixture, held.sem );
		dirty = false;
	};
	const probe = event => {
		if ( dirty ) rebuild();
		commands.length = 0;
		held.fixture.ui.event( event );
		const outcome = outcomeOf( baseline, observe( held.fixture, settle( held ) ), commands );
		if ( outcome !== null ) dirty = true;
		return outcome;
	};

	const rows = {};
	for ( const id of baseline.ids ) rows[id] = probe( { kind: "activate", id } );
	const keys = {};
	for ( const code of KEYS ) keys[code] = probe( { kind: "key", code } );
	const wheelChanged = {};
	let wheelNoop = 0;
	const targets = held.sem.controls.filter( control => control.rect && control.rect[2] > 0 && control.rect[3] > 0 );
	for ( const control of targets ) {
		const [x, y, w, h] = control.rect;
		const outcome = probe( {
			kind: "scroll",
			x: Math.round( x + w / 2 ),
			y: Math.round( y + h / 2 ),
			delta: -3
		} );
		if ( outcome === null ) wheelNoop++;
		else wheelChanged[control.id] = outcome;
	}
	held.fixture.dispose();
	return {
		controls: baseline.ids,
		panel: baseline.panel,
		focus: baseline.focus,
		hash: listHash( baseline.ids ),
		rows,
		keys,
		wheel: { changed: wheelChanged, noop: wheelNoop }
	};
}

// ============================================================================
// Building, checking, and the worker protocol
// ============================================================================

/*
================
buildScenes

{ name: { census, reads } } for the named scenes, on at most WORKERS
long-lived worker processes.
================
*/
async function buildScenes( names ) {
	const scenes = {}, queue = [ ...names ];
	const count = Math.min( WORKERS, names.length );
	await Promise.all( Array.from( { length: count }, () => runWorker( queue, scenes ) ) );
	return scenes;
}

/*
================
runWorker

One worker process that takes scenes from the shared queue one at a time
until it is empty. A worker keeps its loaded UI modules and its published
bytes between scenes: loading them was a cold second per scene, and the
reads were most of a scene's time. Each result is one line of JSON.
================
*/
function runWorker( queue, scenes ) {
	return new Promise( ( resolvePromise, rejectPromise ) => {
		const child = spawn( process.execPath, [ fileURLToPath( import.meta.url ), WORKER_FLAG ], {
			stdio: [ "pipe", "pipe", "pipe" ]
		} );
		const pool = { child, queue, scenes, current: null, err: "" };
		child.stderr.on( "data", chunk => pool.err = (pool.err + chunk).slice( -WORKER_ERROR_TAIL ) );
		readline.createInterface( { input: child.stdout } ).on( "line", line => acceptScene( pool, line ) );
		child.on( "error", rejectPromise );
		child.on( "close", code => {
			if ( code === 0 && pool.current === null ) resolvePromise();
			else rejectPromise( new Error( `scene ${pool.current} failed (${code}): ${pool.err}` ) );
		} );
		dispatch( pool );
	} );
}

/*
================
dispatch

Hand the worker the next scene, or close its input when none is left.
================
*/
function dispatch( pool ) {
	if ( !pool.queue.length ) {
		pool.current = null;
		pool.child.stdin.end();
		return;
	}
	pool.current = pool.queue.shift();
	pool.child.stdin.write( pool.current + "\n" );
}

/*
================
acceptScene
================
*/
function acceptScene( pool, line ) {
	try {
		pool.scenes[pool.current] = JSON.parse( line );
	} catch {
		pool.child.kill();
		return;
	}
	dispatch( pool );
}

/*
================
serveScenes

The worker side: census each scene named on stdin. The reads are this
scene's alone: the set restarts with every scene, and a cached file is
still recorded each time a fixture requests it.
================
*/
async function serveScenes() {
	for await ( const name of readline.createInterface( { input: process.stdin } ) ) {
		requested.clear();
		const census = censusScene( name );
		process.stdout.write( JSON.stringify( { census, reads: [ ...requested ].sort() } ) + "\n" );
	}
}

/*
================
main
================
*/
async function main() {
	const args = process.argv.slice( 2 );
	if ( args.includes( WORKER_FLAG ) ) {
		await serveScenes();
		return;
	}
	const sceneAt = args.indexOf( "--scene" );
	if ( sceneAt >= 0 ) {
		const name = args[sceneAt + 1];
		const census = censusScene( name );
		process.stdout.write( JSON.stringify( { census, reads: [ ...requested ].sort() } ) );
		return;
	}
	const names = sceneNames();
	// --parts <file> [--scenes a,b]: build only, for the gate, which keeps
	// each scene with its reads and rebuilds only the scenes whose reads
	// moved: { names, scenes: { name: { census, reads } } }.
	const partsAt = args.indexOf( "--parts" );
	if ( partsAt >= 0 ) {
		const scenesAt = args.indexOf( "--scenes" );
		const wanted = scenesAt >= 0 ? args[scenesAt + 1].split( "," ).filter( Boolean ) : names;
		const unknown = wanted.filter( name => !names.includes( name ) );
		if ( unknown.length ) throw new Error( `ui-action-census: no scene ${unknown.join( ", " )}` );
		const parts = { names, scenes: await buildScenes( wanted ) };
		fs.writeFileSync( args[partsAt + 1], JSON.stringify( parts ) );
		return;
	}
	const text = censusText( censusTable( names, await buildScenes( names ) ) );
	if ( args.includes( "--write" ) ) {
		fs.writeFileSync( CENSUS_PATH, text );
		const table = JSON.parse( text );
		const rowCount = Object.values( table.scenes )
			.reduce( ( sum, scene ) => sum + Object.keys( scene.rows ).length, 0 );
		console.log( `ui-action-census: wrote ${Object.keys( table.scenes ).length} scenes, ${rowCount} control rows` );
		return;
	}
	const current = fs.existsSync( CENSUS_PATH ) ? fs.readFileSync( CENSUS_PATH, "utf8" ) : "";
	const verdict = censusVerdict( current, text );
	for ( const line of verdict.lines ) (verdict.ok ? console.log : console.error)( line );
	if ( !verdict.ok ) process.exit( 1 );
}

await main();
