/*
===========================================================================

stand-in-agent.mjs - the Agent a replay answers from its recording

The page's Agent and transport requests are answered here, never by a
live server: the recorded identity (a session, one server, a one-row
roster that resumes the recorded character, the token mints) and every
recorded body (the world references, the guild crests). An unanswered
route is refused and named in the report's misses. The transport mint
waits until the stand-in socket is in the worker (in-page.mjs).

===========================================================================
*/
const MS_PER_SECOND = 1000;
// The edge route the replayed shard advertises; nothing serves it, the
// stand-in socket answers every connection.
const REPLAY_SHARD_PATH = "/replay-shard";
const REPLAY_TOKEN = "replay-token";
const TOKEN_LIFETIME_S = 3600;
const HTTP_OK = 200, HTTP_NOT_FOUND = 404;
// The character roster contract (decode.ts CHARACTER_ROSTER_CONTRACT_VERSION)
// and the native list answer it requires (action 2, result 1).
const ROSTER_CONTRACT_VERSION = 2, ROSTER_ACTION = 2, ROSTER_RESULT = 1;
// A roster row for the recorded character: the world stream spawns its
// real look; character select only needs a model it can load.
const ROSTER_MODEL = "CHAR_CH_MAN_ADVENTURER", ROSTER_ANIMATION_SET = "default";
const ROSTER_STATS = 100;
// The mint the stand-in must be in place before (the connect follows it).
const TRANSPORT_MINT = "/auth/transport-token";

/*
================
answers

What the replayed Agent answers, by route suffix. The references are the
recorded bodies; the rest is the recorded identity.
================
*/
function answers( recording, entry, origin ) {
	const expires = Math.floor( Date.now() / MS_PER_SECOND ) + TOKEN_LIFETIME_S;
	const token = { ok: true, token: REPLAY_TOKEN, expiresAtUnix: expires };
	const shard = origin + REPLAY_SHARD_PATH;
	const character = {
		id: 1,
		name: entry.character,
		level: 1,
		raceIndex: 0,
		gender: 0,
		figureIndex: 0,
		heightIndex: 0,
		volumeIndex: 0,
		weaponIndex: 0,
		protectorIndex: 0,
		maxHp: ROSTER_STATS,
		maxMp: ROSTER_STATS,
		armorSelected: true,
		weaponSelected: true,
		deletePending: false,
		visualLoadout: {
			modelCodename: ROSTER_MODEL,
			animationSetName: ROSTER_ANIMATION_SET,
			items: [],
			avatars: [],
			heightScale: 1,
			volumeScale: 1
		}
	};
	return {
		"/title/session": {
			ok: true,
			sessionToken: REPLAY_TOKEN,
			divisionId: entry.division,
			transportUrl: shard,
			transportRoute: true,
			nextScene: "character-select",
			resumeCharacter: entry.character
		},
		"/title/servers": [ {
			id: entry.division,
			name: "Replay",
			onlinePlayers: 1,
			capacity: 1,
			nativeServerId: 1,
			nativeFarmId: 0,
			isTest: false,
			operating: true,
			transportUrl: shard
		} ],
		"/title/login": {
			ok: true,
			sessionToken: REPLAY_TOKEN,
			divisionId: entry.division,
			transportUrl: shard,
			transportRoute: true,
			nextScene: "character-select"
		},
		"/character/list": {
			characterRosterContractVersion: ROSTER_CONTRACT_VERSION,
			action: ROSTER_ACTION,
			nativeResult: ROSTER_RESULT,
			characters: [ character ]
		},
		"/auth/transport-token": token,
		"/auth/enterworld-token": token,
		"/client/incident": { ok: true },
		// A replay has no Agent to file a bug report with: the reporter is off.
		"/title/bug-report": { bugReports: { enabled: false } }
	};
}

/*
================
recordedBodies

Every recorded answer with a body, by the path after its last "/api" or
"/transport" root (the replay's origin and shard prefix differ from the
live ones): the world references, the guild crests.
================
*/
function recordedBodies( recording ) {
	const bodies = new Map();
	for ( const entry of recording.http ) {
		if ( entry.body && entry.status === HTTP_OK ) bodies.set( routeKey( new URL( entry.url ).pathname ), entry );
	}
	return bodies;
}

/*
================
routeKey
================
*/
function routeKey( path ) {
	const at = Math.max( path.lastIndexOf( "/api/" ), path.lastIndexOf( "/transport/" ) );
	return at < 0 ? path : path.slice( at );
}

/*
================
routeAgent

Answers the worker's Agent requests from the recording. An unanswered
route is refused and named, never passed to a live server. The transport
mint waits for standIn: the worker's socket must be the stand-in first.
================
*/
export async function routeAgent( page, { recording, entry, origin, misses, standIn } ) {
	const routes = answers( recording, entry, origin ), bodies = recordedBodies( recording );
	await page.route( /\/(api|transport)\//, async route => {
		const path = new URL( route.request().url() ).pathname;
		const suffix = Object.keys( routes ).find( key => path.endsWith( key ) );
		if ( suffix === TRANSPORT_MINT ) await standIn;
		if ( suffix ) return route.fulfill( { status: HTTP_OK, json: routes[suffix] } );
		const recorded = bodies.get( routeKey( path ) );
		if ( !recorded ) {
			misses.push( path );
			return route.fulfill( { status: HTTP_NOT_FOUND, json: { ok: false } } );
		}
		return route.fulfill( {
			status: HTTP_OK,
			contentType: recorded.contentType ?? undefined,
			body: Buffer.from( recorded.body, "base64" )
		} );
	} );
}
