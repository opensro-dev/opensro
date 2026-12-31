/*
===========================================================================

npc-storage-window.test.mjs - warehouse actions hide the NPC window itself

Exercise the shipped dispatcher and HUD: v1.150 hides the parent before the
storage request, keeps the NPC selected, and does not restore the menu when
another panel opens. Selecting the NPC again owns showing its menu. A
storage command the worker refuses owes the HUD a restorative receipt, or
the hide from its click is never lifted.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
const { createNpcConversation } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/npc/npc.ts"
);
const { createNpcPanel } = await import( "../../src/engine/runtime/ui/hud/npc-panel.ts" );

const NPC = { gid: 7, refObjId: 1, kind: "npc", regionId: 1, x: 0, y: 0, z: 0, heading: 0, name: "Warehouse" };
const STORAGE_LIST_REQUEST = 0x72c3;
const NPC_ACTION = 0x7338;
const NPC_RELEASE = 0x74b3;
const NPC_RELEASED = 0xb4b3;
const GUILD_CLAIMED = 0xb515;
const GUILD_LISTED = 0xb33d;
const GUILD_RELEASE = 0x7428;
// The server's code for a guild whose fortress war is running.
const NOT_ALLOWED = 0x72;
const MOVEMENT_REQUEST = 9;
const TARGET_REQUEST = 0x745a;
const PERSONAL_STORAGE = 4;
const GUILD_STORAGE = 0x4000;

/*
================
storageFixture

Read the published state inside send(), before the request leaves the owner.
This checks ordering as well as the snapshot eventually received by the HUD.
================
*/
function storageFixture( guild = false ) {
	const frames = [], requests = [];
	let latest, now = 0;
	const game = createGameplay( frame => {
		frames.push( frame );
		if ( frame.opcode === STORAGE_LIST_REQUEST || frame.opcode === NPC_ACTION ) {
			latest = defined( game.take() );
			requests.push( { frame, state: latest } );
		}
	} );
	game.bootstrap( { simulationProtocolVersion: 1, inventorySlotCount: 45, equipmentSlotCount: 13 } );
	game.seed( { ...NPC, gid: 1, kind: "player" } );
	/*
	================
	command
	================
	*/
	function command( value ) {
		game.command( value, ++now, NPC );
	}
	/*
	================
	select
	================
	*/
	function select() {
		command( { kind: "select", gid: NPC.gid } );
		const grant = Buffer.alloc( 11 );
		grant[0] = 1;
		grant.writeUInt32LE( NPC.gid, 1 );
		grant.writeUInt32LE( (guild ? GUILD_STORAGE : PERSONAL_STORAGE) | 2, 6 );
		game.receive( { opcode: 0xb45a, payload: grant }, ++now );
	}
	/*
	================
	read
	================
	*/
	function read() {
		latest = game.take() ?? latest;
		return defined( latest );
	}
	/*
	================
	openPersonalRoom
	================
	*/
	function openPersonalRoom() {
		game.receive( { opcode: 0x3126, payload: new Uint8Array( 8 ) }, ++now );
		game.receive( { opcode: 0x321a, payload: Uint8Array.of( 150, 0 ) }, ++now );
		game.receive( { opcode: 0xb338, payload: Uint8Array.of( 1, PERSONAL_STORAGE, 0, 0, 0 ) }, ++now );
	}
	/*
	================
	receive
	================
	*/
	function receive( frame ) {
		game.receive( frame, ++now );
	}
	select();
	read();
	return { game, frames, requests, command, select, read, receive, openPersonalRoom };
}

/*
================
guildBlockPayload

A 0xB663 create body for a guild of the given level, master Echo (id 1).
================
*/
function guildBlockPayload( level ) {
	const payload = [];
	const u32 = value => payload.push( value & 255, value >>> 8 & 255, value >>> 16 & 255, value >>> 24 );
	const str = value => {
		const raw = Buffer.from( value );
		payload.push( raw.length & 255, raw.length >>> 8, ...raw );
	};
	payload.push( 1 );
	u32( 7 );
	str( "Alpha" );
	payload.push( level );
	u32( 0 );
	str( "" );
	str( "" );
	u32( 0 );
	payload.push( 0, 1 );
	u32( 1 );
	str( "Echo" );
	payload.push( 0, 1 );
	u32( 0 );
	u32( 0 );
	u32( 0 );
	u32( 0 );
	u32( 0 );
	str( "" );
	u32( 1907 );
	payload.push( 0, 0, 0 );
	return Uint8Array.from( payload );
}

test("personal storage hides the NPC window before the first and every later list request without releasing it", () => {
	const f = storageFixture();
	try {
		assert.equal( f.read().npcWindow.hidden, false );
		f.command( { kind: "storage-open", gid: NPC.gid } );
		const first = defined( f.requests[0] );
		assert.equal( first.frame.opcode, STORAGE_LIST_REQUEST );
		assert.equal( first.state.npcWindow.hidden, true, "hidden before the first list request" );
		assert.equal( first.state.target, NPC.gid );
		assert.equal( first.state.npcConversation.phase, "menu" );
		assert.equal( first.state.storage.phase, "listing" );
		f.openPersonalRoom();
		assert.equal( f.read().storage.phase, "open" );
		assert.equal( f.read().npcWindow.hidden, true );
		f.command( { kind: "storage-close" } );
		assert.equal( f.read().npcWindow.hidden, true, "closing only the room does not show the NPC window" );
		f.command( { kind: "storage-open", gid: NPC.gid } );
		// Every visit lists the room again (storage-room.ts, port-only).
		const again = defined( f.requests.at( -1 ) );
		assert.equal( again.frame.opcode, STORAGE_LIST_REQUEST );
		assert.deepEqual( [ ...again.frame.payload ], [ NPC.gid, 0, 0, 0, 0 ] );
		assert.equal( again.state.npcWindow.hidden, true );
		assert.equal( again.state.storage.phase, "listing" );
		assert.equal( f.frames.filter( frame => frame.opcode === NPC_RELEASE ).length, 0 );
	} finally {
		f.game.dispose();
	}
});

test("guild storage hides the NPC window before its function request", () => {
	const f = storageFixture( true );
	try {
		f.command( { kind: "storage-open-guild", gid: NPC.gid } );
		const request = defined( f.requests[0] );
		assert.equal( request.frame.opcode, NPC_ACTION );
		assert.deepEqual( [ ...request.frame.payload ], [ NPC.gid, 0, 0, 0, 0, 0x40, 0, 0 ] );
		assert.equal( request.state.npcWindow.hidden, true );
		assert.equal( request.state.target, NPC.gid );
		assert.equal( request.state.npcConversation.phase, "menu" );
		assert.equal( f.frames.filter( frame => frame.opcode === NPC_RELEASE ).length, 0 );
	} finally {
		f.game.dispose();
	}
});

test("a guild under level 2 gets the limit line and no function request (5DA1B0)", () => {
	const f = storageFixture( true );
	try {
		f.receive( { opcode: 0xb663, payload: guildBlockPayload( 1 ) } );
		f.command( { kind: "storage-open-guild", gid: NPC.gid } );
		assert.equal( f.requests.length, 0 );
		const state = f.read();
		assert.equal( state.npcWindow.hidden, false, "the refusal restores the talk window" );
		const notice = state.notices?.find( n => n.key === "UIIT_MSG_GUILD_WAREHOUSE_LIMIT" );
		assert.ok( notice, "the limit line is queued" );
		assert.equal( notice.nativeType, 0 );
		assert.equal( notice.notificationBanner, true );
		assert.equal( notice.bannerOnly, undefined );
	} finally {
		f.game.dispose();
	}
});

test("a level 2 guild passes the warehouse gate, as its menu row and the server say (BR-261127-1322-3980)", () => {
	const f = storageFixture( true );
	try {
		f.receive( { opcode: 0xb663, payload: guildBlockPayload( 2 ) } );
		f.command( { kind: "storage-open-guild", gid: NPC.gid } );
		const request = defined( f.requests[0] );
		assert.equal( request.frame.opcode, NPC_ACTION );
		const limits = [ "UIIT_MSG_GUILD_WAREHOUSE_LIMIT", "UIIT_MSG_GUILD_STORE_LIMIT" ];
		assert.ok( !f.read().notices?.some( n => limits.includes( n.key ) ) );
	} finally {
		f.game.dispose();
	}
});

test("hidden NPC menus survive panel changes and coalesced reselection shows the same NPC again", () => {
	const f = storageFixture(), pending = [], hud = uiFixture( message => pending.push( message.command ) );
	let semantics, now = 0;
	hud.state.entities.push( { ...hud.state.entities[0], ...NPC } );
	/*
	================
	draw
	================
	*/
	function draw() {
		const view = { ...hud.state, gameplay: f.read() };
		for ( let i = 0; i < 50; i++ ) semantics = hud.ui.step( view, ++now ) ?? semantics;
		return defined( semantics ).controls;
	}
	try {
		assert.ok( draw().some( control => control.id === "storage-open" ) );
		hud.ui.event( { kind: "activate", id: "storage-open" } );
		assert.ok(
			!draw().some( control => control.id === "npc-close" ),
			"hidden before the worker processes the click"
		);
		assert.deepEqual( pending, [ { kind: "storage-open", gid: NPC.gid } ] );
		f.command( pending.shift() );
		assert.ok( !draw().some( control => control.id === "npc-close" ), "worker receipt keeps the window hidden" );
		f.openPersonalRoom();
		assert.ok( draw().some( control => control.id === "storage-gold" ) );
		for ( const panel of [ "Inventory", "Character", "Inventory" ] ) {
			hud.ui.event( { kind: "activate", id: "open-window:" + panel } );
			const controls = draw();
			assert.ok( !controls.some( control => control.id === "storage-gold" ), "the primary panel changed" );
			assert.ok(
				!controls.some( control =>
					[ "npc-close", "npc-talk", "npc-talkend", "storage-open" ].includes( control.id )
				),
				"another panel must not restore the hidden NPC window"
			);
		}
		assert.equal( f.frames.filter( frame => frame.opcode === NPC_RELEASE ).length, 0 );
		f.command( { kind: "npc-close" } );
		f.game.receive( { opcode: 0xb4b3, payload: Uint8Array.of( 1 ) }, ++now );
		f.select();
		assert.equal( f.read().npcWindow.hidden, false );
		assert.ok( draw().some( control => control.id === "storage-open" ), "new selection shows the menu" );
	} finally {
		hud.dispose();
		f.game.dispose();
	}
});

test("clicking the same NPC again requests selection only while its window is hidden", () => {
	const f = storageFixture();
	/*
	================
	selectRequests
	================
	*/
	const selectRequests = () => f.frames.filter( frame => frame.opcode === TARGET_REQUEST ).length;
	try {
		const initial = selectRequests();
		f.command( { kind: "select", gid: NPC.gid } );
		assert.equal( selectRequests(), initial, "a visible menu suppresses the repeated click" );
		f.command( { kind: "storage-open", gid: NPC.gid } );
		f.openPersonalRoom();
		f.command( { kind: "storage-close" } );
		assert.equal( f.read().npcWindow.hidden, true );
		f.select();
		assert.equal( selectRequests(), initial + 1, "a hidden menu lets the click select again" );
		assert.equal( f.read().npcWindow.hidden, false );
		assert.equal( f.read().npcConversation.phase, "menu" );
	} finally {
		f.game.dispose();
	}
});

test("hiding a window preserves the NPC lock and clear or selection resets its visibility", () => {
	const npc = createNpcConversation( () => {} );
	npc.select( NPC.gid );
	npc.interaction( Uint8Array.of( 1, PERSONAL_STORAGE, 0, 0, 0 ), PERSONAL_STORAGE );
	npc.hideWindow();
	assert.equal( npc.window().hidden, true );
	assert.equal( npc.interactionLocked(), true );
	assert.equal( npc.state().phase, "menu" );
	npc.select( NPC.gid );
	assert.equal( npc.window().hidden, false, "even a new selection of the same NPC shows its window" );
	npc.hideWindow();
	npc.clear();
	assert.equal( npc.window().hidden, false );
	assert.equal( npc.interactionLocked(), false );
	assert.equal( npc.state().phase, "closed" );
});

test("a storage command refused after the NPC left view restores the menu the click hid", () => {
	const f = storageFixture(), pending = [], hud = uiFixture( message => pending.push( message.command ) );
	let semantics, now = 0;
	hud.state.entities.push( { ...hud.state.entities[0], ...NPC } );
	/*
	================
	draw
	================
	*/
	function draw() {
		const view = { ...hud.state, gameplay: f.read() };
		for ( let i = 0; i < 50; i++ ) semantics = hud.ui.step( view, ++now ) ?? semantics;
		return defined( semantics ).controls;
	}
	const selectRequests = () => f.frames.filter( frame => frame.opcode === TARGET_REQUEST ).length;
	try {
		assert.ok( draw().some( control => control.id === "storage-open" ) );
		hud.ui.event( { kind: "activate", id: "storage-open" } );
		assert.ok( !draw().some( control => control.id === "npc-close" ), "the click hides the menu at once" );
		// The NPC leaves view in the worker after the snapshot the player
		// clicked on: its selection is gone when the queued click is processed,
		// but its conversation is still in the menu phase.
		const removed = new Uint8Array( 4 );
		new DataView( removed.buffer ).setUint32( 0, NPC.gid, true );
		f.game.receive( { opcode: 0x36ab, payload: removed }, ++now );
		const before = selectRequests();
		assert.throws( () => f.command( pending.shift() ), /Select a warehouse NPC/ );
		assert.equal( f.requests.length, 0, "a refused command sends no storage request" );
		assert.equal( f.read().npcConversation.phase, "menu", "the refusal leaves the conversation open" );
		assert.equal( f.read().npcWindow.hidden, false );
		assert.ok(
			draw().some( control => control.id === "npc-close" ),
			"the refusal receipt makes the menu drawable again"
		);
		assert.equal( selectRequests(), before, "no reselection was needed" );
	} finally {
		hud.dispose();
		f.game.dispose();
	}
});

test("a refused guild storage command restores the window receipt the click hid", () => {
	const f = storageFixture( true ), panel = createNpcPanel();
	let now = 0;
	try {
		const shown = f.read();
		panel.observe( shown.npcConversation, shown.npcWindow );
		assert.equal( panel.hidden(), false );
		panel.hide();
		const removed = new Uint8Array( 4 );
		new DataView( removed.buffer ).setUint32( 0, NPC.gid, true );
		f.game.receive( { opcode: 0x36ab, payload: removed }, ++now );
		const revision = f.read().npcWindow.revision;
		assert.throws( () => f.command( { kind: "storage-open-guild", gid: NPC.gid } ), /Select a guild manager/ );
		assert.equal( f.requests.length, 0, "a refused command sends no storage request" );
		const refused = f.read();
		assert.equal( refused.npcConversation.phase, "menu" );
		assert.equal( refused.npcWindow.hidden, false );
		assert.ok( refused.npcWindow.revision > revision, "the refusal publishes a newer receipt" );
		assert.equal( panel.observe( refused.npcConversation, refused.npcWindow ), true );
		assert.equal( panel.hidden(), false, "the panel lifts the click's hide from the refusal receipt" );
	} finally {
		f.game.dispose();
	}
});

test("stale window receipts cannot undo a click or let a hidden NPC consume scroll input", () => {
	const npc = createNpcConversation( () => {} ), panel = createNpcPanel();
	npc.select( NPC.gid );
	panel.observe( npc.state(), npc.window() );
	panel.geometry( { range: 30, travel: 272, bounds: [ 23, 23, 302, 343 ] } );
	panel.event( { kind: "scroll", x: 30, y: 30, delta: 1 } );
	assert.equal( panel.top(), 3 );
	panel.hide();
	assert.equal( panel.observe( npc.state(), npc.window() ), false );
	assert.equal( panel.hidden(), true );
	assert.equal( panel.event( { kind: "scroll", x: 30, y: 30, delta: 1 } ), false );
	assert.equal( panel.top(), 3 );
	npc.hideWindow();
	assert.equal( panel.observe( npc.state(), npc.window() ), true );
	assert.equal( panel.hidden(), true );
	npc.clear();
	npc.select( NPC.gid );
	assert.equal( panel.observe( npc.state(), npc.window() ), true );
	assert.equal( panel.hidden(), false, "a new selection shows even when the HUD missed the closed state" );
	assert.equal( panel.top(), 0, "the new selection rebuilds the menu even when its text is identical" );
});

/*
================
flatNavigation

One open region, enough for a walk to be planned.
================
*/
function flatNavigation() {
	const regionSize = 1920, tileSize = 20, tilesPerAxis = regionSize / tileSize, tiles = tilesPerAxis ** 2;
	return {
		navmesh: {
			regionSize,
			tileSize,
			tilesPerAxis,
			regions: [ {
				dx: 0,
				dz: 0,
				blockedTiles: Buffer.alloc( tiles ).toString( "base64" ),
				tileCellIds: Buffer.alloc( tiles * Uint32Array.BYTES_PER_ELEMENT ).toString( "base64" ),
				cells: { count: 1 },
				objects: []
			} ]
		}
	};
}

for (
	const [step, frames, roomReleases] of /** @type {const} */ ([
		[ "claim", [ { opcode: GUILD_CLAIMED, payload: Uint8Array.of( 2, NOT_ALLOWED ) } ], 0 ],
		[ "list", [
			{ opcode: GUILD_CLAIMED, payload: Uint8Array.of( 1 ) },
			{ opcode: GUILD_LISTED, payload: Uint8Array.of( 2, NOT_ALLOWED ) }
		], 1 ]
	])
) {
	test(`a refused guild storage ${step} releases the NPC, so the player walks again (7682F0)`, () => {
		const f = storageFixture( true );
		try {
			f.game.command( { kind: "navigation", regionId: 1, bundle: flatNavigation() }, 0, undefined );
			f.command( { kind: "storage-open-guild", gid: NPC.gid } );
			f.receive( { opcode: 0xb338, payload: Uint8Array.of( 1, 0, 0x40, 0, 0 ) } );
			assert.equal( f.frames.filter( frame => frame.opcode === NPC_RELEASE ).length, 0 );
			for ( const frame of frames ) f.receive( frame );
			const released = f.frames.filter( frame => frame.opcode === NPC_RELEASE );
			assert.equal( released.length, 1, "One release for the one NPC" );
			assert.equal( Buffer.from( released[0].payload ).readUInt32LE( 0 ), NPC.gid );
			assert.equal( f.frames.filter( frame => frame.opcode === GUILD_RELEASE ).length, roomReleases );
			const state = f.read();
			assert.equal( state.storage ?? null, null );
			assert.equal( defined( state.npcConversation ).phase, "closed" );
			f.receive( { opcode: NPC_RELEASED, payload: Uint8Array.of( 1 ) } );
			f.command( { kind: "move", destination: { regionId: 1, x: 600, y: 0, z: 0, angle: 0 } } );
			assert.ok( f.frames.some( frame => frame.opcode === MOVEMENT_REQUEST ), "The walk leaves the client" );
		} finally {
			f.game.dispose();
		}
	});
}
