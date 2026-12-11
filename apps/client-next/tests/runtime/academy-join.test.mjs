/*
===========================================================================

academy-join.test.mjs - an Academy Matching join, both sides (#6205)

A student's join (0x7592) reaches the listing's master as the same opcode
inbound (769E30); the master's box (52F460 kind 0xE) answers on 0x35D5
(6971B0 case 0xB), and its 15 s timer answers a refusal (526580). The
joiner waits in the CIFPartyJoinProgress pane, not in a label inside the
Academy window. Before #6205 the master saw nothing and every join hung.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
const {
	ACADEMY_JOIN_NO,
	ACADEMY_JOIN_REQUEST_TIMEOUT_MS,
	ACADEMY_JOIN_YES,
	academyJoinAnswer,
	academyJoinBoxLines,
	academyJoinRequestPacket
} = await import( "../../src/engine/foundation/gameplay/academy-join.ts" );
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
const { uiFixture } = await import( "../helpers/ui-fixture.mjs" );

const ECHO_A = 0x11223344, ECHO_B = 0x55667788, MODEL = 14875;
const COPY = {
	UIIT_STT_TC_JOIN_REQUEST: "%s wants to join.",
	UIIT_CTL_WARENETWORK_RESULT_LEVEL: "Level",
	UIIT_CTL_PARTYMATCH_PSEARCH_LIST_RACE: "Race",
	UIIT_CTL_PARTYMATCH_AUTOMATCH_RACE_CH: "Chinese",
	UIIT_CTL_PARTYMATCH_AUTOMATCH_RACE_EU: "Europe"
};

/*
================
joinNotify

The server's EncodeMentorJoinNotify7592: {u32 a, u32 b, u32 0, u32 0,
u8 level, u8 max level, u32 model, u16 length, narrow name}.
================
*/
function joinNotify( name = "Pupil", level = 23, maxLevel = 25 ) {
	const bytes = new TextEncoder().encode( name ), p = new Uint8Array( 24 + bytes.length );
	const v = new DataView( p.buffer );
	v.setUint32( 0, ECHO_A, true );
	v.setUint32( 4, ECHO_B, true );
	p[16] = level;
	p[17] = maxLevel;
	v.setUint32( 18, MODEL, true );
	v.setUint16( 22, bytes.length, true );
	p.set( bytes, 24 );
	return { opcode: 0x7592, payload: p };
}

test("the master's copy of a join decodes the echo pair, levels, model and name (768200)", () => {
	const request = defined( academyJoinRequestPacket( joinNotify(), 1000 ) );
	assert.deepEqual(
		{ ...request },
		{ a: ECHO_A, b: ECHO_B, level: 23, maxLevel: 25, model: MODEL, name: "Pupil", expires: 16000 }
	);
	assert.equal( academyJoinRequestPacket( { opcode: 0xb592, payload: new Uint8Array( 1 ) }, 0 ), null );
	const cut = joinNotify();
	assert.throws( () =>
		academyJoinRequestPacket( { opcode: 0x7592, payload: cut.payload.subarray( 0, cut.payload.length - 1 ) }, 0 )
	);
});

test("the answer echoes the pair and sends 1 to accept, 0 to refuse (6FE690)", () => {
	const request = defined( academyJoinRequestPacket( joinNotify(), 0 ) );
	const yes = academyJoinAnswer( request, true ), no = academyJoinAnswer( request, false );
	assert.equal( yes.opcode, 0x35d5 );
	assert.deepEqual( [ ...yes.payload ], [ 0x44, 0x33, 0x22, 0x11, 0x88, 0x77, 0x66, 0x55, 1 ] );
	assert.equal( no.payload[8], 0 );
});

test("the box names the joiner, the level pair and the race when the model is known (52F460)", () => {
	const request = defined( academyJoinRequestPacket( joinNotify(), 0 ) );
	assert.deepEqual( academyJoinBoxLines( { ...request, country: 1 }, COPY ), [
		"Pupil wants to join.",
		"Level: 23(25)",
		"Race: Europe"
	] );
	assert.deepEqual( academyJoinBoxLines( request, COPY ), [ "Pupil wants to join.", "Level: 23(25)" ] );
});

/*
================
master

A worker in an Academy with a bound country lookup, the given join
request received at time 0.
================
*/
function master() {
	const sent = [], g = createGameplay( frame => sent.push( frame ) );
	g.bindReferences( {
		country: model => model === MODEL ? 0 : undefined,
		playerModels: () => [],
		item: () => undefined,
		monster: () => undefined,
		npcs: () => []
	} );
	g.bootstrap( { academyMember: true } );
	g.seed( /** @type {any} */ ({ gid: 1, regionId: 1, x: 0, y: 0, z: 0, heading: 0 }) );
	g.take();
	g.receive( joinNotify(), 0 );
	return { g, sent };
}

test("the worker holds the request with its race and answers the master's choice once", () => {
	const { g, sent } = master();
	const held = defined( defined( g.take() ).academy?.joinRequest );
	assert.equal( held.country, 0 );
	assert.equal( held.name, "Pupil" );
	g.command( { kind: "academy-join-answer", accept: true }, 10, undefined );
	assert.deepEqual( sent.map( f => [ f.opcode, f.payload[8] ] ), [ [ 0x35d5, 1 ] ] );
	assert.equal( defined( g.take() ).academy?.joinRequest, null );
	assert.equal( g.command( { kind: "academy-join-answer", accept: true }, 20, undefined ), null );
	g.step( ACADEMY_JOIN_REQUEST_TIMEOUT_MS );
	assert.equal( sent.length, 1 );
	g.dispose();
});

test("an unanswered box refuses when its 15 s timer runs out (526580)", () => {
	const { g, sent } = master();
	g.step( ACADEMY_JOIN_REQUEST_TIMEOUT_MS - 1 );
	assert.equal( sent.length, 0 );
	g.step( ACADEMY_JOIN_REQUEST_TIMEOUT_MS );
	assert.deepEqual( sent.map( f => [ f.opcode, f.payload[8] ] ), [ [ 0x35d5, 0 ] ] );
	assert.equal( g.command( { kind: "academy-join-answer", accept: true }, 15001, undefined ), null );
	assert.equal( sent.length, 1 );
	g.dispose();
});

/*
================
academyUi

A UI whose Academy state is the given one. Returns the commands it sends
and a step returning the controls by id.
================
*/
function academyUi( academy ) {
	const commands = [], f = uiFixture( command => commands.push( command ) );
	let now = 1000, seen = null;
	const step = () => {
		for ( let i = 0; i < 20; i++ ) seen = f.ui.step( f.state, now += 50 ) ?? seen;
		return new Map( (seen?.controls ?? []).map( control => [ control.id, control ] ) );
	};
	f.state.gameplay = {
		...f.state.gameplay,
		academy: {
			member: false,
			page: 0,
			pages: 1,
			rows: [ { id: 9, name: "Camp" } ],
			own: null,
			request: null,
			result: null,
			members: [],
			localMemberId: 0,
			...academy
		}
	};
	return { f, commands, step };
}

const answers = commands => commands.map( c => c.command ).filter( c => c?.kind === "academy-join-answer" );

test("the master's box is modal: Yes accepts, Escape refuses", () => {
	const request = { ...defined( academyJoinRequestPacket( joinNotify(), 0 ) ), country: 1 };
	const { f, commands, step } = academyUi( { joinRequest: request } );
	try {
		const controls = step();
		assert.ok( controls.get( ACADEMY_JOIN_YES ), "the box's Yes" );
		assert.ok( controls.get( ACADEMY_JOIN_NO ), "the box's No" );
		f.ui.event( { kind: "activate", id: ACADEMY_JOIN_YES } );
		f.ui.event( { kind: "key", code: "Escape" } );
		assert.deepEqual( answers( commands ), [
			{ kind: "academy-join-answer", accept: true },
			{ kind: "academy-join-answer", accept: false }
		] );
	} finally {
		f.dispose();
	}
});

test("the joiner waits in the join pane, not in the Academy window (GDR_MENTORMATCH_JOIN_PROGRESS)", () => {
	const { f, step } = academyUi( { request: { kind: "join", id: 9 }, joinStarted: 1000 } );
	try {
		assert.ok( step().get( "party-join-progress" ), "the join pane" );
	} finally {
		f.dispose();
	}
});
