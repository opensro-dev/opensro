/*
===========================================================================

npc-selection-lifecycle.test.mjs - selection and conversation lifetime

Drives the shipped gameplay dispatcher rather than testing only the target
or dialogue owner in isolation. NPCs and teleport buildings share this
boundary, including service windows that retain an authoritative selection.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
const { createTargeting, talkPaneOpens } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/targeting/targeting.ts"
);

const SELECT = 0x745a;
const SELECT_RESULT = 0xb45a;
const RELEASE = 0x74b3;
const RELEASE_RESULT = 0xb4b3;
const RESTORATION_OPEN = 0x3230;
const DIALOGUE = 0x3773;
const NPC_GID = 7;
const MOVEMENT_REQUEST = 9;
const MOVEMENT_RESULT = 10;
const REGION_SIZE = 1920;
const TILE_SIZE = 20;
const TILES_PER_AXIS = REGION_SIZE / TILE_SIZE;

/*
================
fixture
================
*/
/**
 * @param {string} [codename] the clicked entity's codename, when the
 * fixture resolves the clicked entity (the attendants)
 */
function fixture( kind = "npc", fortress = false, codename = undefined, level = 1 ) {
	/** @type {import("../../src/engine/contracts/network.ts").WireFrame[]} */
	const sent = [];
	const transport = { fail: false };
	const entity = {
		refObjId: 1,
		gid: NPC_GID,
		name: "NPC fixture",
		kind,
		regionId: 1,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		...(codename === undefined ? {} : { codename }),
		...(kind === "teleport" ? { teleport: { radius: 10, height: 25, fortressId: fortress ? 1 : 0 } } : {})
	};
	const sendFrame = frame => {
		if ( transport.fail ) throw Error( "transport unavailable" );
		sent.push( frame );
	};
	// Only the attendant fixtures resolve the clicked entity; every other
	// fixture keeps the unspawned-target grant-shape path.
	const game = codename === undefined ?
		createGameplay( sendFrame ) :
		createGameplay( sendFrame, () => {}, () => {}, gid => gid === NPC_GID ? entity : undefined );
	game.bootstrap( { simulationProtocolVersion: 1, character: { level } } );
	game.seed( { ...entity, gid: 1, kind: "player" } );
	/*
	================
	grant
	================
	*/
	function grant( gid = NPC_GID, capabilities = kind === "teleport" ? 0xc0 : 3 ) {
		const payload = Buffer.alloc( kind === "teleport" && !fortress ? 9 : 11 );
		payload[0] = 1;
		payload.writeUInt32LE( gid, 1 );
		payload.writeUInt32LE( capabilities, kind === "teleport" ? 5 : 6 );
		if ( fortress ) payload.writeInt16LE( 17, 9 );
		game.receive( { opcode: SELECT_RESULT, payload }, 1 );
	}
	/*
	================
	vitalsGrant

	A monster's or COS's grant: [u8 vitals=1][u32 hp][u32 word].
	================
	*/
	function vitalsGrant( gid = NPC_GID, word = 0 ) {
		const payload = Buffer.alloc( 14 );
		payload[0] = 1;
		payload.writeUInt32LE( gid, 1 );
		payload[5] = 1;
		payload.writeUInt32LE( 100, 6 );
		payload.writeUInt32LE( word, 10 );
		game.receive( { opcode: SELECT_RESULT, payload }, 1 );
	}
	/*
	================
	select
	================
	*/
	function select( now = 0 ) {
		return game.command( { kind: "select", gid: NPC_GID }, now, entity );
	}
	/*
	================
	snapshot

	A command under test must publish its gameplay and conversation state.
	================
	*/
	function snapshot() {
		const state = defined( game.take(), "gameplay snapshot" );
		return { ...state, npcConversation: defined( state.npcConversation, "NPC conversation" ) };
	}
	return { game, sent, transport, entity, grant, vitalsGrant, select, snapshot };
}

test("a zero-capability NPC is selected without a talk window, as native", () => {
	// CPSMission_OnNpcSelectResponse0xB45A hides the NPC window (764F73) and
	// CIFNPCTalk_CommitMenuRows shows it again only for a nonzero word
	// (5D8FC3): a fortress guard or flag answered with word 0 stays a
	// plain selection.
	const f = fixture();
	try {
		f.select();
		f.grant( NPC_GID, 0 );
		const state = f.snapshot();
		assert.equal( state.npcConversation.phase, "closed", "No talk window" );
		assert.equal( state.target, NPC_GID, "The target stays selected" );
		assert.equal( state.targetCapabilities, undefined, "No service rows" );
	} finally {
		f.game.dispose();
	}
});

test("the Forgotten World attendants open their talk window on a zero-word grant", () => {
	// The attendants are later-client NPCs: their services (recall, exit)
	// have no v1.150 capability-word bit, so their grant word is 0 and the
	// native zero-word rule above would keep the window shut. The later
	// client opens the window from the select answer's option set and its
	// rows send the roster and exit requests, so the port opens the pane
	// for the two attendant codenames (party-recall.ts).
	for ( const codename of [ "NPC_FWORLD_RECALL_PARTY", "NPC_INS_EXIT_TELEPORT" ] ) {
		const f = fixture( "npc", false, codename );
		try {
			f.select();
			f.grant( NPC_GID, 0 );
			const state = f.snapshot();
			assert.equal( state.npcConversation.phase, "menu", codename );
			assert.equal( state.target, NPC_GID, codename );
		} finally {
			f.game.dispose();
		}
	}
	// Any other codename answered with word 0 still selects silently.
	const plain = fixture( "npc", false, "NPC_CH_SMITH" );
	try {
		plain.select();
		plain.grant( NPC_GID, 0 );
		assert.equal( plain.snapshot().npcConversation.phase, "closed" );
	} finally {
		plain.game.dispose();
	}
});

test("a teleport gate opens its talk window only for a nonzero grant word", () => {
	// The CITeleportGate branch (0x7650b8) commits through the same
	// CIFNPCTalk_CommitMenuRows (765198), which shows the window again
	// only for a nonzero word (5D8FC3).
	for ( const { word, phase } of [ { word: 0, phase: "closed" }, { word: 0xc0, phase: "menu" } ] ) {
		const f = fixture( "teleport" );
		try {
			f.select();
			f.grant( NPC_GID, word );
			assert.equal( f.snapshot().npcConversation.phase, phase, `word ${word}` );
		} finally {
			f.game.dispose();
		}
	}
});

test("a monster opens the talk pane only for the talk bit without 0x10", () => {
	// CICMonster and CICCos are the only gated kinds:
	// (bits & 0x10) == 0 && (bits & 2) != 0.
	for (
		const { word, phase } of [
			{ word: 0, phase: "closed" },
			{ word: 2, phase: "menu" },
			{ word: 0x12, phase: "closed" },
			{ word: 0x10, phase: "closed" }
		]
	) {
		const f = fixture( "monster" );
		try {
			f.select();
			f.vitalsGrant( NPC_GID, word );
			assert.equal( f.snapshot().npcConversation.phase, phase, `word ${word}` );
		} finally {
			f.game.dispose();
		}
	}
});

test("an unspawned target's talk pane follows the grant's shape", () => {
	const npc = Buffer.alloc( 11 );
	npc[0] = 1;
	const vitals = Buffer.alloc( 14 );
	vitals[0] = 1;
	vitals[5] = 1;
	assert.equal( talkPaneOpens( undefined, false, npc ), false, "The NPC arm with no capability shows no window" );
	npc.writeUInt32LE( 1, 6 );
	assert.equal( talkPaneOpens( undefined, false, npc ), true, "The NPC arm with a capability opens" );
	assert.equal( talkPaneOpens( undefined, false, vitals ), false, "The vitals arm takes the monster rule" );
	vitals.writeUInt32LE( 2, 10 );
	assert.equal( talkPaneOpens( undefined, false, vitals ), true );
	assert.equal( talkPaneOpens( "cos", false, vitals ), true, "A COS shares the monster rule" );
	assert.equal( talkPaneOpens( "player", false, npc ), false, "A player never opens the pane" );
});

test("a fortress guard or flag granted no capability is selected without a talk window", () => {
	// 5D8FC3: CommitMenuRows shows the NPC window again only for a nonzero
	// capability word, so a CICGuard answered with word 0 opens nothing.
	const npcArm = Buffer.alloc( 11 );
	npcArm[0] = 1;
	const vitalsArm = Buffer.alloc( 14 );
	vitalsArm[0] = 1;
	vitalsArm[5] = 1;
	vitalsArm.writeUInt32LE( 5000, 6 );
	assert.equal( talkPaneOpens( "npc", false, npcArm ), false, "NPC arm, word 0" );
	assert.equal( talkPaneOpens( "npc", false, vitalsArm ), false, "vitals arm, word 0 after the HP" );
	npcArm.writeUInt32LE( 0x1, 6 );
	assert.equal( talkPaneOpens( "npc", false, npcArm ), true, "an NPC with a capability still talks" );
	vitalsArm.writeUInt32LE( 0x1, 10 );
	assert.equal( talkPaneOpens( "npc", false, vitalsArm ), true );
});

test("the Bandit Den gate's return-point grant alone opens the talk menu", () => {
	// The den gate has no link out, so its word carries 0x100 (row 0x10,
	// "Teleport to return point") and no teleport bit.
	const f = fixture( "teleport" );
	try {
		f.select();
		f.grant( NPC_GID, 0x100 );
		assert.equal( f.snapshot().npcConversation.phase, "menu" );
	} finally {
		f.game.dispose();
	}
});

/*
================
navigation

An empty outdoor cell lets the dispatcher exercise its real movement owner.
================
*/
function navigation() {
	const tileCount = TILES_PER_AXIS * TILES_PER_AXIS;
	return {
		navmesh: {
			regionSize: REGION_SIZE,
			tileSize: TILE_SIZE,
			tilesPerAxis: TILES_PER_AXIS,
			regions: [ {
				dx: 0,
				dz: 0,
				blockedTiles: Buffer.alloc( tileCount ).toString( "base64" ),
				tileCellIds: Buffer.alloc( tileCount * Uint32Array.BYTES_PER_ELEMENT ).toString( "base64" ),
				cells: { count: 1 },
				objects: []
			} ]
		}
	};
}

/*
================
arrive

Commit the server receipt for an actual dispatched movement request.
================
*/
function arrive( f, request, x, now ) {
	assert.equal( request.opcode, MOVEMENT_REQUEST );
	const id = new DataView( request.payload.buffer, request.payload.byteOffset ).getUint32( 1, true );
	f.game.receive( {
		opcode: MOVEMENT_RESULT,
		payload: Buffer.from( JSON.stringify( {
			v: 1,
			id,
			gid: 1,
			accepted: true,
			serverTimeMs: now,
			world: { spawn: { regionId: 1, x, y: 0, z: 0, angle: 0 } }
		} ) )
	}, now );
}

test("gate approach reacquires a retained gate selection after the conversation closes", () => {
	for ( const fortress of [ false, true ] ) {
		const f = fixture( "teleport", fortress );
		const local = { ...f.entity, gid: 1, kind: "player" };
		try {
			f.game.command( { kind: "navigation", regionId: 1, bundle: navigation() }, 0, undefined );
			f.select();
			f.grant();
			const away = f.game.command(
				{ kind: "move", destination: { regionId: 1, x: 1200, y: 0, z: 0, angle: 0 } },
				2,
				undefined
			);
			arrive( f, defined( away ), 1200, 3 );
			const approach = f.select( 4 );
			assert.equal( f.snapshot().npcConversation.phase, "closed" );
			arrive( f, defined( approach ), 640, 5 );
			f.game.step( 6, local );
			assert.equal( f.sent.at( -1 )?.opcode, SELECT, "Arrival must request a fresh grant for the retained gate" );
			f.grant();
			assert.equal( f.snapshot().npcConversation.phase, "menu" );
		} finally {
			f.game.dispose();
		}
	}
});

test("coalesced selection retains the acknowledged NPC interaction lock", () => {
	const f = fixture();
	const text = Buffer.from( "SN_TALK_COMMON_END" );
	const notice = Buffer.alloc( Uint16Array.BYTES_PER_ELEMENT + text.length );
	notice.writeUInt16LE( text.length );
	text.copy( notice, Uint16Array.BYTES_PER_ELEMENT );
	try {
		f.select();
		f.grant();
		f.game.receive( { opcode: 0xb338, payload: Uint8Array.of( 1, 2, 0, 0, 0 ) }, 2 );
		f.game.receive( { opcode: 0x36bf, payload: notice }, 3 );
		const before = f.snapshot().notices;
		f.select( 4 );
		f.game.receive( { opcode: 0x36bf, payload: notice }, 5 );
		assert.deepEqual(
			f.snapshot().notices,
			before,
			"Repeated quest notices stay suppressed while the NPC owns the lock"
		);
	} finally {
		f.game.dispose();
	}
});

test("repeated granted NPC and gate selection preserves the menu without another transaction", () => {
	for (
		const { kind, fortress } of [ { kind: "npc", fortress: false }, { kind: "teleport", fortress: false }, {
			kind: "teleport",
			fortress: true
		} ]
	) {
		const f = fixture( kind, fortress );
		try {
			f.select();
			f.grant();
			const before = f.snapshot();
			assert.equal( before.npcConversation.phase, "menu" );
			assert.equal( f.select( 2 ), null );
			const after = f.snapshot();
			assert.deepEqual( after.npcConversation, before.npcConversation, kind );
			assert.equal( after.target, NPC_GID );
			assert.equal( after.targetPending, 0 );
			assert.equal( after.targetTaxRate, before.targetTaxRate );
			assert.equal( f.sent.length, 1 );
		} finally {
			f.game.dispose();
		}
	}
});

test("repeated selection preserves waiting, uncertain and ready dialogue transactions", () => {
	for ( const phase of [ "waiting", "uncertain", "ready" ] ) {
		const f = fixture();
		try {
			f.select();
			f.grant();
			f.game.command( { kind: "npc-talk" }, 2, undefined );
			if ( phase === "uncertain" ) f.game.step( 10002 );
			if ( phase === "ready" ) f.game.receive( { opcode: DIALOGUE, payload: Buffer.from( [ 1, 0, 0 ] ) }, 3 );
			const before = f.snapshot().npcConversation;
			assert.equal( before.phase, phase );
			const count = f.sent.length;
			f.select( 10003 );
			assert.deepEqual( f.snapshot().npcConversation, before, phase );
			assert.equal( f.sent.length, count );
		} finally {
			f.game.dispose();
		}
	}
});

test("a service window can close the talk pane while retaining a target that must be selectable again", () => {
	const f = fixture();
	try {
		f.select();
		f.grant();
		f.game.command( { kind: "npc-talk" }, 2, undefined );
		f.game.receive( { opcode: RESTORATION_OPEN, payload: new Uint8Array() }, 3 );
		const closed = f.snapshot();
		assert.equal( closed.npcConversation.phase, "closed" );
		assert.equal( closed.target, NPC_GID );
		assert.equal( f.select( 4 )?.opcode, SELECT, "Closed talk window requires a fresh native grant" );
		assert.equal( f.select( 5 ), null, "Pending reselect still coalesces" );
		f.grant();
		assert.equal( f.snapshot().npcConversation.phase, "menu" );
	} finally {
		f.game.dispose();
	}
});

test("an open NPC function blocks world-click movement until the window closes", () => {
	// 698740 opens with CGInterface_IsInteractionBlocked (67D090): the shop's
	// interaction lock refuses the click, so the player cannot walk away from
	// an open shop and keep trading. Closing the window releases the lock.
	const f = fixture();
	const move = now =>
		f.game.command( { kind: "move", destination: { regionId: 1, x: 600, y: 0, z: 0, angle: 0 } }, now, undefined );
	try {
		f.game.command( { kind: "navigation", regionId: 1, bundle: navigation() }, 0, undefined );
		f.select();
		f.grant();
		f.game.receive( { opcode: 0xb338, payload: Uint8Array.of( 1, 1, 0, 0, 0 ) }, 2 );
		const before = f.sent.length;
		assert.equal( move( 3 ), null, "a click is ignored while the shop holds the lock" );
		assert.equal( f.sent.length, before );
		f.game.command( { kind: "npc-close" }, 4, undefined );
		f.game.receive( { opcode: RELEASE_RESULT, payload: Uint8Array.of( 1 ) }, 5 );
		assert.equal( move( 6 )?.opcode, MOVEMENT_REQUEST, "the closed window lets the player walk" );
	} finally {
		f.game.dispose();
	}
});

test("a shop closed after the target window's X still ends the interaction", () => {
	// BR-261223-1713-6D27: the X forgot the NPC, so the shop's own close sent
	// nothing and the server refused every walk from then on.
	const f = fixture();
	const move = now =>
		f.game.command( { kind: "move", destination: { regionId: 1, x: 600, y: 0, z: 0, angle: 0 } }, now, undefined );
	try {
		f.game.command( { kind: "navigation", regionId: 1, bundle: navigation() }, 0, undefined );
		f.select();
		f.grant();
		f.game.receive( { opcode: 0xb338, payload: Uint8Array.of( 1, 1, 0, 0, 0 ) }, 2 );
		const before = f.sent.length;
		f.game.command( { kind: "release-target" }, 3, undefined );
		assert.equal( f.sent.length, before, "the X sends nothing: the shop stays usable" );
		const release = defined( f.game.command( { kind: "npc-close" }, 5, undefined ), "release" );
		assert.equal( release.opcode, RELEASE );
		assert.deepEqual( [ ...release.payload ], [ NPC_GID, 0, 0, 0 ], "the release names the shop's NPC" );
		f.game.receive( { opcode: RELEASE_RESULT, payload: Uint8Array.of( 1 ) }, 6 );
		assert.equal( move( 7 )?.opcode, MOVEMENT_REQUEST, "the closed shop lets the player walk" );
		assert.equal( f.game.command( { kind: "npc-close" }, 8, undefined ), null, "one release is enough" );
	} finally {
		f.game.dispose();
	}
});

test("a shop closed after the player selected themselves releases the NPC", () => {
	// A self or player click is a local selection: the server still holds the
	// NPC and refuses a release that names anyone else.
	const f = fixture();
	try {
		f.select();
		f.grant();
		f.game.receive( { opcode: 0xb338, payload: Uint8Array.of( 1, 1, 0, 0, 0 ) }, 2 );
		f.game.command( { kind: "select", gid: 1 }, 3, { ...f.entity, gid: 1, kind: "local-player" } );
		const release = defined( f.game.command( { kind: "npc-close" }, 4, undefined ), "release" );
		assert.deepEqual( [ ...release.payload ], [ NPC_GID, 0, 0, 0 ] );
	} finally {
		f.game.dispose();
	}
});

test("a window closed while another select is in flight waits for its answer", () => {
	const OTHER_GID = 8;
	const refusal = { opcode: SELECT_RESULT, payload: Uint8Array.of( 2, 4 ) };
	for ( const close of [ "npc-close", "magic-option-close" ] ) {
		for ( const refused of [ true, false ] ) {
			const f = fixture();
			try {
				f.select();
				f.grant();
				f.game.receive( { opcode: 0xb338, payload: Uint8Array.of( 1, 1, 0, 0, 0 ) }, 2 );
				f.game.command( { kind: "release-target" }, 3, undefined );
				f.game.command( { kind: "select", gid: OTHER_GID }, 4, { ...f.entity, gid: OTHER_GID } );
				const before = f.sent.length;
				f.game.command( { kind: close }, 5, undefined );
				assert.equal( f.sent.length, before, `${close}: nothing leaves before the answer` );
				if ( refused ) f.game.receive( refusal, 6 );
				else f.grant( OTHER_GID );
				assert.deepEqual(
					f.sent.slice( before ).map( frame => [ frame.opcode, frame.payload[0] ] ),
					refused ? [ [ RELEASE, NPC_GID ] ] : [],
					`${close}: only a refusal leaves the first NPC held`
				);
				if ( !refused ) assert.equal( f.snapshot().target, OTHER_GID );
			} finally {
				f.game.dispose();
			}
		}
	}
});

test("a refused player select leaves the shop's NPC to release", () => {
	const PLAYER_GID = 8;
	const refusal = { opcode: SELECT_RESULT, payload: Uint8Array.of( 2, 3 ) };
	for ( const closedFirst of [ false, true ] ) {
		/** @type {import("../../src/engine/contracts/network.ts").WireFrame[]} */
		const sent = [];
		const targeting = createTargeting( frame => sent.push( frame ) );
		targeting.select( NPC_GID, 0, "player" );
		targeting.select( PLAYER_GID, 1, "player" );
		if ( closedFirst ) targeting.release( 2 );
		targeting.receive( refusal.opcode, refusal.payload, 3 );
		if ( closedFirst ) targeting.receive( RELEASE_RESULT, Uint8Array.of( 2, 1 ), 4 );
		else targeting.release( 4 );
		const last = defined( sent.at( -1 ), "release" );
		assert.deepEqual( [ last.opcode, last.payload[0] ], [ RELEASE, NPC_GID ] );
		assert.equal( targeting.step( 5 ), false, "the release keeps its full reply window" );
	}
});

test("a despawned NPC's shop still releases the server's selection", () => {
	/** @type {import("../../src/engine/contracts/network.ts").WireFrame[]} */
	const sent = [];
	const targeting = createTargeting( frame => sent.push( frame ) );
	targeting.select( NPC_GID, 0, "player" );
	targeting.remove( NPC_GID );
	assert.equal( targeting.release( 1 )?.payload[0], NPC_GID );

	// The next select's object despawns while a close waits for its answer.
	targeting.clear();
	targeting.select( NPC_GID, 2, "player" );
	targeting.select( 8, 3, "npc" );
	assert.equal( targeting.release( 4 ), null );
	targeting.remove( 8, 5 );
	assert.deepEqual( [ sent.at( -1 )?.opcode, sent.at( -1 )?.payload[0] ], [ RELEASE, NPC_GID ] );
});

test("the grant window releases the smith only when no talk menu is left to", () => {
	for ( const orphaned of [ false, true ] ) {
		const f = fixture();
		try {
			f.select();
			f.grant();
			if ( orphaned ) f.game.command( { kind: "release-target" }, 2, undefined );
			const before = f.sent.length;
			f.game.command( { kind: "magic-option-close" }, 3, undefined );
			assert.deepEqual( f.sent.slice( before ).map( frame => frame.opcode ), orphaned ? [ RELEASE ] : [] );
		} finally {
			f.game.dispose();
		}
	}
});

test("a new selection ends the interaction the target window's X left behind", () => {
	const f = fixture();
	try {
		f.select();
		f.grant();
		f.game.receive( { opcode: 0xb338, payload: Uint8Array.of( 1, 1, 0, 0, 0 ) }, 2 );
		f.game.command( { kind: "release-target" }, 3, undefined );
		assert.equal( f.select( 4 )?.opcode, SELECT );
		f.grant();
		f.game.command( { kind: "release-target" }, 5, undefined );
		const release = defined( f.game.command( { kind: "npc-close" }, 6, undefined ), "release" );
		assert.equal( release.opcode, RELEASE );
	} finally {
		f.game.dispose();
	}
});

test("an open alchemy window blocks world-click movement until it closes", () => {
	// 67D090 refuses the click while the alchemy box exists (67D0A3), not
	// only under the NPC interaction lock.
	const f = fixture();
	const move = now =>
		f.game.command( { kind: "move", destination: { regionId: 1, x: 600, y: 0, z: 0, angle: 0 } }, now, undefined );
	try {
		f.game.command( { kind: "navigation", regionId: 1, bundle: navigation() }, 0, undefined );
		f.game.command( { kind: "alchemy-open" }, 1, undefined );
		const before = f.sent.length;
		assert.equal( move( 2 ), null, "a click is ignored while the alchemy box is open" );
		assert.equal( f.sent.length, before );
		f.game.command( { kind: "alchemy-close" }, 3, undefined );
		assert.equal( move( 4 )?.opcode, MOVEMENT_REQUEST, "the closed window lets the player walk" );
	} finally {
		f.game.dispose();
	}
});

test("a stall or an open exchange pins the player: no walk and no skill until it closes", () => {
	// #3433: the server refuses both (action PlayerInteractionLocked), so the
	// client sends neither and predicts no walk or teleport.
	const STALL_CREATE_RESULT = 0xb049, STALL_CLOSE_RESULT = 0xb42c;
	const EXCHANGE_OPENED = 0x3219, EXCHANGE_CANCEL_RESULT = 0xb2db;
	const cases = [
		{
			name: "stall",
			open: { opcode: STALL_CREATE_RESULT, payload: Uint8Array.of( 1 ) },
			close: { opcode: STALL_CLOSE_RESULT, payload: Uint8Array.of( 1 ) }
		},
		{
			name: "exchange",
			open: { opcode: EXCHANGE_OPENED, payload: Uint8Array.of( 9, 0, 0, 0 ) },
			close: { opcode: EXCHANGE_CANCEL_RESULT, payload: Uint8Array.of( 1 ) }
		}
	];
	for ( const { name, open, close } of cases ) {
		const f = fixture();
		const move = now =>
			f.game.command(
				{ kind: "move", destination: { regionId: 1, x: 600, y: 0, z: 0, angle: 0 } },
				now,
				undefined
			);
		const press = now => f.game.command( { kind: "skill", skillId: 1 }, now, undefined );
		try {
			f.game.command( { kind: "navigation", regionId: 1, bundle: navigation() }, 0, undefined );
			f.game.receive( open, 1 );
			const before = f.sent.length;
			assert.equal( move( 2 ), null, `${name}: a click is ignored` );
			assert.equal( press( 3 ), null, `${name}: a skill press is ignored` );
			assert.equal( f.sent.length, before, `${name}: nothing is sent` );
			f.game.receive( close, 4 );
			assert.equal( move( 5 )?.opcode, MOVEMENT_REQUEST, `${name}: the closed window lets the player walk` );
			// The press now reaches the skill path, which refuses the unlearned row.
			assert.throws( () => press( 6 ), /not learned/, `${name}: the closed window lets the press through` );
		} finally {
			f.game.dispose();
		}
	}
});

test("close and release barrier retire a conversation before the same NPC opens again", () => {
	// The NPC window's close sends the release (693790). The target window's
	// X sends nothing (582020): it retires the conversation and no barrier.
	{
		const f = fixture();
		try {
			f.select();
			f.grant();
			const before = f.sent.length;
			f.game.command( { kind: "release-target" }, 2, undefined );
			assert.equal( f.snapshot().npcConversation.phase, "closed" );
			assert.equal( f.sent.length, before, "the target window's X sends no release" );
		} finally {
			f.game.dispose();
		}
	}
	{
		const f = fixture();
		try {
			f.select();
			f.grant();
			f.game.command( { kind: "npc-close" }, 2, undefined );
			assert.equal( f.snapshot().npcConversation.phase, "closed" );
			assert.throws( () => f.select( 3 ), /pending/ );
			f.grant();
			assert.equal( f.snapshot().npcConversation.phase, "closed", "Late select cannot cross release barrier" );
			f.game.receive( { opcode: RELEASE_RESULT, payload: Uint8Array.of( 1 ) }, 4 );
			assert.equal( f.select( 5 )?.opcode, SELECT );
			f.grant();
			assert.equal( f.snapshot().npcConversation.phase, "menu" );
		} finally {
			f.game.dispose();
		}
	}
});

test("a gate pulley grant seeds the operate latch and the operate command flips it", () => {
	// 764E82: the pulley bit's word is followed by the gate's state word
	// (764E8C), seeded into the talk latch, and only then the event byte
	// (764EAC, #5504); a pulley command latches the state it sends
	// (5D8E45), so the next row offers the opposite action.
	const f = fixture();
	try {
		f.select();
		const grant = Buffer.alloc( 13 );
		grant[0] = 1;
		grant.writeUInt32LE( NPC_GID, 1 );
		grant.writeUInt32LE( 0x40000000, 6 );
		grant.writeUInt16LE( 0x0300, 10 );
		grant[12] = 1;
		f.game.receive( { opcode: SELECT_RESULT, payload: grant }, 1 );
		let state = f.snapshot();
		assert.equal( state.npcConversation.phase, "menu" );
		assert.equal( state.targetGateState, 0x0300, "the state word at offsets 10..11" );
		assert.equal( state.targetFlagWarMode, 1, "the event byte at offset 12" );
		f.game.command( { kind: "fortress-gate", gid: NPC_GID, fortress: 1, state: 2 }, 2, undefined );
		const frame = f.sent.find( row => row.opcode === 0x71e1 );
		assert.deepEqual(
			[ ...defined( frame, "the 0x71E1 frame" ).payload ],
			[ 7, 0, 0, 0, 0x15, 1, 0, 0, 0, 2, 0 ],
			"target, action 0x15, fortress, requested state 2"
		);
		assert.equal( f.snapshot().targetGateState, 2 );
	} finally {
		f.game.dispose();
	}
});

test("a gate pulley request names the granted pulley and nothing else", () => {
	// The operate command exists only on the selected pulley: another
	// NPC's word (no pulley bit) refuses it before any frame is sent.
	const f = fixture();
	try {
		f.select();
		f.grant( NPC_GID, 3 );
		assert.equal( f.snapshot().targetGateState, undefined );
		assert.throws(
			() => f.game.command( { kind: "fortress-gate", gid: NPC_GID, fortress: 1, state: 2 }, 2, undefined ),
			/Select a fortress gate pulley/
		);
		assert.equal( f.sent.some( row => row.opcode === 0x71e1 ), false );
	} finally {
		f.game.dispose();
	}
});

test("failed target switch preserves the existing menu and a successful switch retires it", () => {
	const f = fixture();
	try {
		f.select();
		f.grant();
		const before = f.snapshot().npcConversation;
		const next = { ...f.entity, gid: 8 };
		f.transport.fail = true;
		assert.throws( () => f.game.command( { kind: "select", gid: 8 }, 2, next ), /transport unavailable/ );
		assert.deepEqual( f.snapshot().npcConversation, before );
		f.transport.fail = false;
		f.game.command( { kind: "select", gid: 8 }, 3, next );
		assert.equal( f.snapshot().npcConversation.phase, "closed" );
		f.grant( 8 );
		const conversation = f.snapshot().npcConversation;
		assert.equal( conversation.phase, "menu" );
		assert.equal( conversation.gid, 8 );
	} finally {
		f.game.dispose();
	}
});

test("So-Ok switches Join to Cancel and back on the same grant, once per acknowledgement", () => {
	const f = fixture( "npc", false, undefined, 90 );
	try {
		f.select();
		const grant = Buffer.alloc( 11 );
		grant[0] = 1;
		grant.writeUInt32LE( NPC_GID, 1 );
		grant.writeUInt32LE( 3, 6 );
		grant[10] = 1;
		f.game.receive( { opcode: SELECT_RESULT, payload: grant }, 1 );
		const click = ( mode = 1 ) => f.game.command( { kind: "flagwar-register", mode }, 2, undefined );
		const requests = () => f.sent.filter( row => row.opcode === 0x7753 ).length;
		const reply = code => f.game.receive( { opcode: 0x30a9, payload: Uint8Array.of( 255, code ) }, 3 );
		assert.equal( f.snapshot().targetFlagWarMode, 1 );
		click();
		click();
		assert.equal( requests(), 1 );
		reply( 0 );
		const joined = f.snapshot();
		assert.equal( joined.targetFlagWarMode, 2 );
		assert.equal( joined.notices?.at( -1 )?.key, "UIIT_MSG_FLAGWAR_GAME_JOIN_SUCCES" );
		click();
		assert.equal( requests(), 1, "a queued Join click cannot withdraw after the acknowledgement" );
		click( 2 );
		reply( 0 );
		assert.equal( requests(), 2 );
		const cancelled = f.snapshot();
		assert.equal( cancelled.targetFlagWarMode, 1 );
		assert.equal( cancelled.notices?.at( -1 )?.key, "UIIT_MSG_FLAGWAR_GAME_JOIN_CANCEL" );
		reply( 6 );
		click();
		assert.equal( requests(), 2 );
		assert.equal( f.snapshot().targetFlagWarMode, undefined );
	} finally {
		f.game.dispose();
	}
});

test("CTF shows the flag skill over the current carrier and retires it on drop, score or timer stop", async () => {
	const { overheadLayout } = await import( "../../src/engine/foundation/ui/overhead-layout.ts" );
	const { defaultGameOptions } = await import( "../../src/engine/foundation/gameplay/game-options.ts" );
	const { nativeImage } = await import( "../../src/engine/foundation/assets/native-image-path.ts" );
	const options = defaultGameOptions();
	const f = fixture( "npc", false, undefined, 90 );
	try {
		let state;
		const receive = ( ...bytes ) => {
			f.game.receive( { opcode: 0x30a9, payload: Uint8Array.of( ...bytes ) }, 3 );
			state = f.snapshot();
		};
		const local = { ...f.entity, gid: 1, name: "One", kind: "local-player" };
		const other = { gid: 2, name: "Two", kind: "player" };
		const board = e => overheadLayout( e, local, state, options, () => "" );
		const art = nativeImage( "Media/icon/skill/etc/flagwar_buff.ddj" );
		receive( 8, 0, 0 );
		for ( const end of [ [ 10, 0, 0, 0, 0 ], [ 255, 15 ], [ 255, 16, 0, 1, 0, 65 ], [ 9 ] ] ) {
			receive( 10, 1, 0, 0, 0 );
			assert.equal( board( local ).fortressMark?.path, art );
			assert.equal( board( other ).fortressMark, null );
			receive( 10, 2, 0, 0, 0 );
			assert.equal( board( local ).fortressMark, null );
			assert.equal( board( other ).fortressMark?.path, art );
			assert.ok( board( other ).speechY <= defined( board( other ).fortressMark, "carrier icon" ).y );
			receive( ...end );
			assert.equal( board( other ).fortressMark, null );
		}
	} finally {
		f.game.dispose();
	}
});
