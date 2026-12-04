/*
===========================================================================

peer-fortress-role.test.mjs - 0x37D4 sets the officer title on the entity

#5513: the client handler in 768EA0 finds the named player and, only when
one is in view, stores the role on it (client 768F76, +0x7E0 at 869973).
The spawn row calls the same setter (client 86A1BE), so a fresh spawn row
replaces the title and nothing is kept for a player out of view.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { defined } from "../helpers/defined.mjs";
const { createEntities } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/entities/entities.ts"
);
const { overheadLayout } = await import( "../../src/engine/foundation/ui/overhead-layout.ts" );
const { socialPacket, emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );
const { fortressBootstrap } = await import( "../../src/engine/foundation/gameplay/fortress.ts" );
const { defaultGameOptions } = await import( "../../src/engine/foundation/gameplay/game-options.ts" );
const peer = JSON.parse( readFileSync(
	new URL( "../../../server/internal/game/world/simulation/testdata/peer_spawn_row_fixture.json", import.meta.url ),
	"utf8"
) ).scenarios[0];
const LOCAL_GID = 7, ROLE_OPCODE = 0x37d4, DESPAWN_OPCODE = 0x36ab, SPAWN_OPCODE = 0x30d7;
const ENGINEER = 0x20, GUILD_ID = 42;

/*
================
world
================
*/
function world() {
	const owner = createEntities();
	owner.bootstrap( {
		protocolVersion: 3,
		nativeResult: 1,
		refObjSnapshot: [ { refObjId: peer.modelRefObjId, kind: "player", tidWord: peer.modelTidWord } ],
		localPlayerEntry: {
			modelRef: peer.modelRefObjId,
			pvpState: 3,
			startProfile: { regionId: 257, x: 1, y: 2, z: 3, angle: 0 }
		}
	} );
	const payload = Buffer.alloc( 8 );
	payload.writeUInt32LE( LOCAL_GID );
	owner.receive( { opcode: 0x32a6, payload } );
	owner.ack( defined( owner.take() ).sequence );
	return owner;
}

/*
================
spawn / despawn
================
*/
function spawn( owner ) {
	owner.receive( { opcode: SPAWN_OPCODE, payload: Buffer.from( peer.payloadHex, "hex" ) } );
}
function despawn( owner ) {
	const payload = Buffer.alloc( 4 );
	payload.writeUInt32LE( peer.gid );
	owner.receive( { opcode: DESPAWN_OPCODE, payload } );
}

/*
================
roleFrame

The server's EncodePeerFortressRole layout: u32 guild, ascii name, u8 role.
================
*/
function roleFrame( name, role ) {
	const head = Buffer.alloc( 6 );
	head.writeUInt32LE( GUILD_ID, 0 );
	head.writeUInt16LE( name.length, 4 );
	return {
		opcode: ROLE_OPCODE,
		payload: Buffer.concat( [ head, Buffer.from( name, "latin1" ), Buffer.of( role ) ] )
	};
}

test("0x37D4 sets the in-view player's role, and a later spawn row's role wins", () => {
	const owner = world();
	spawn( owner );
	const spawnRole = defined( owner.read( peer.gid ) ).guildWarTeam;
	assert.notEqual( spawnRole, ENGINEER );
	owner.receive( roleFrame( peer.characterName, ENGINEER ) );
	assert.equal( defined( owner.read( peer.gid ) ).guildWarTeam, ENGINEER );
	despawn( owner );
	spawn( owner );
	assert.equal( defined( owner.read( peer.gid ) ).guildWarTeam, spawnRole );
	owner.dispose();
});

test("0x37D4 for a player out of view is dropped, not applied at their spawn", () => {
	const owner = world();
	spawn( owner );
	const before = defined( owner.read( peer.gid ) ).guildWarTeam;
	despawn( owner );
	owner.receive( roleFrame( peer.characterName, ENGINEER ) );
	spawn( owner );
	assert.equal( defined( owner.read( peer.gid ) ).guildWarTeam, before );
	owner.dispose();
});

test("a 0x37D4 the social lane saw does not override the entity's spawn-row title", () => {
	/** @type {any} */
	const guild = { id: GUILD_ID, name: "Local", members: [ { name: "Peer", role: 0 } ] };
	const social = socialPacket( { ...emptySocial( "Self" ), guild }, roleFrame( "Peer", ENGINEER ) );
	// The own guild list row still follows the frame (client 768FA2).
	assert.equal( defined( defined( social ).guild ).members[0]?.role, ENGINEER );
	/** @type {any} */
	const entity = {
		gid: 2,
		kind: "player",
		name: "Peer",
		regionId: 257,
		x: 0,
		y: 0,
		z: 0,
		guildName: "Other",
		guildId: 9,
		guildWarTeam: 1
	};
	/** @type {any} */
	const game = {
		localGid: 1,
		vitals: [],
		social,
		fortress: { ...fortressBootstrap( {} ), wars: [ { id: 1, name: "Other", flags: 1 } ] }
	};
	const row = overheadLayout( entity, undefined, game, defaultGameOptions(), key => key );
	assert.match( row.guildText, /UIIT_STT_FORT_GUILD_COMMANDER/ );
});
