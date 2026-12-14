/*
===========================================================================

shard-recovery.test.mjs - agent proxy outages during character entry

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { root } from "../../tools/project.mjs";

const { createSession } = await import(
	sourceFileUrl( path.join( root, "src/engine/runtime/simulation/worker/session/session.ts" ) ).href
);
const command = {
	kind: "login",
	apiBase: "http://localhost:8787",
	id: "fixture",
	password: "fixture-password",
	serverId: "shard"
};
const response = {
	ok: true,
	sessionToken: "private-test-token",
	divisionId: "shard",
	transportUrl: "http://localhost:9000",
	nextScene: "character-select"
};
const settle = () => new Promise( resolve => setImmediate( resolve ) );

const character = {
	id: 1,
	name: "fixture",
	level: 1,
	raceIndex: 0,
	gender: 0,
	figureIndex: 0,
	heightIndex: 0,
	volumeIndex: 0,
	weaponIndex: 0,
	protectorIndex: 0,
	maxHp: 100,
	maxMp: 100,
	armorSelected: true,
	weaponSelected: true,
	deletePending: false,
	visualLoadout: {
		modelCodename: "CHAR_TEST",
		animationSetName: "test",
		items: [ { refObjId: 11, plus: 0 }, { refObjId: 3644, plus: 3 } ],
		avatars: [],
		heightScale: 1,
		volumeScale: 1
	}
};
const roster = { characterRosterContractVersion: 2, action: 2, nativeResult: 1, characters: [ character ] };
/*
================
entry

Drive the real session through the character dock and the first mint.
================
*/
async function entry( t, answer ) {
	const requests = [];
	t.mock.method( globalThis, "fetch", async url => {
		if ( url.endsWith( "/title/login" ) ) return Response.json( response );
		if ( url.endsWith( "/character/list" ) ) return Response.json( roster );
		if ( !url.includes( "/auth/" ) ) return Response.json( { ok: true } );
		requests.push( url );
		return answer( requests.length );
	} );
	const session = createSession();
	t.after( () => session.dispose() );
	for ( const action of [ command, { kind: "roster" } ] ) {
		session.command( action );
		session.step( 0 );
		await settle();
		session.step( 0 );
	}
	session.command( { kind: "enter-world", character: "fixture" } );
	session.step( 1 );
	await settle();
	return { session, requests };
}

for ( const status of [ 502, 503 ] ) {
	test(`plain ${status} shard outage retries the mint and respects a subsequent maintenance gate`, async t => {
		const { session, requests } = await entry( t, count =>
			count === 1 ?
				new Response( "shard unavailable\n", { status } ) :
				Response.json( { ok: false, code: "MAINTENANCE" }, { status: 503 } ) );
		assert.equal( session.step( 2 ).phase, "reconnecting" );
		session.step( 251 );
		assert.equal( requests.length, 1 );
		session.step( 252 );
		await settle();
		const result = session.step( 253 );
		assert.equal( result.phase, "character-select" );
		assert.match( result.error, /under maintenance/ );
		session.step( 60000 );
		assert.equal( requests.length, 2 );
	});
}

test("a persistent outage returns to the dock with a useful message after the retry budget", async t => {
	const { session, requests } = await entry( t, () => new Response( "shard unavailable", { status: 503 } ) );
	assert.equal( session.step( 2 ).phase, "reconnecting" );
	for ( let now = 252; now < 36000; now += 250 ) {
		session.step( now );
		await settle();
		const value = session.step( now );
		if ( value?.phase !== "character-select" ) continue;
		assert.ok( now >= 30002 );
		assert.match( value.error, /temporarily unavailable/ );
		assert.ok( requests.length > 2 && requests.length <= 12 );
		return;
	}
	assert.fail( "entry never returned to character select" );
});
