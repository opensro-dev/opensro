/*
===========================================================================

sound-preparation.test.mjs - first-use sound readiness and ownership

Cold asset completion and Web Audio decode are separate boundaries. The
first combat cue must play from a decoded buffer without starting either.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { assetRequestBudget } = await import( "../../src/engine/foundation/assets/asset-budget.ts" );
const { createSoundPreparation } = await import( "../../src/engine/runtime/audio/preparation.ts" );
const { createAudio } = await import( "../../src/engine/runtime/audio/audio.ts" );
const { createPresentationRandom } = await import( "../../src/engine/runtime/random/random.ts" );
const ROOT = "https://audio.invalid";
const SWING = "/assets/audio/sfx/swing.wav";
const HIT = "/assets/audio/sfx/hit.wav";
const VOICE = "/assets/audio/sfx/voice.wav";
const SPELL = "/assets/audio/sfx/spell.wav";
// Sorted before the player's own, so their place in the list is a choice.
const PEER_CAST = "/assets/audio/sfx/a-peer-cast.wav";
const PEER_VOICE = "/assets/audio/sfx/a-peer-voice.wav";
// The character effects owner's admitted catalogue: skill 3's stage sound.
const EFFECTS = { 3: { stages: [ { sound: SPELL } ] } };
// effectsound, roster, npc, anim and skillAudioData: the effect records
// are the effects owner's, never requested here.
const CATALOGUE_REQUESTS = 5;

/*
================
fixture
================
*/
function fixture() {
	const documents = {
		"/assets/audio/effectsound.json": {
			rules: [
				{ object: "PLAYER", skillId: "-", publicPath: SWING },
				{ object: "PLAYER", skillId: "BASIC", publicPath: HIT },
				{ object: "PCM", skillId: "-", publicPath: VOICE },
				{ object: "PLAYER", skillId: "UNLEARNED", publicPath: "/assets/audio/unlearned.wav" },
				{ object: "PEER", skillId: "-", publicPath: PEER_VOICE },
				{ object: "PLAYER", skillId: "PEER_CAST", publicPath: PEER_CAST }
			]
		},
		"/assets/char/roster.json": {
			models: [ { refObjId: 1, codename: "HERO" }, { refObjId: 7, codename: "PEER" } ]
		},
		"/assets/npc/manifest.json": { models: { auxiliary: { codename: "res/auxiliary.bsr" } } },
		"/assets/anim/manifest.json": { models: { HERO: { soundProfileName: "PCM" } } },
		"/assets/data/skillAudioData.json": {
			format: "sro-skill-audio",
			skillAudioRows: [ "2\t0\tBASIC_01\tBASIC", "3\t2\tCHILD\tCHILD", "5\t0\tPEER_CAST_01\tPEER_CAST" ]
		}
	};
	const calls = [], pending = new Map();
	let next = 0;
	/** @type {import("../../src/engine/contracts/assets.ts").AssetOwner} */
	const assets = {
		progress: () => null,
		health: () => ({ phase: "running" }),
		install() {},
		textureFeatures() {},
		hdTextures() {},
		wholeGameInstall() {},
		dispose() {},
		available: () => 4 - pending.size,
		/*
		================
		request
		================
		*/
		request( url, limit = 16 << 20, decode ) {
			assert.ok( limit <= assetRequestBudget( decode ), "request must fit the production decoder budget" );
			const path = new URL( url ).pathname;
			calls.push( path );
			pending.set( ++next, path );
			return next;
		},
		/*
		================
		take
		================
		*/
		take( id ) {
			const path = pending.get( id );
			if ( !path ) return null;
			pending.delete( id );
			return {
				kind: "bytes",
				id,
				buffer: documents[path] ?
					new TextEncoder().encode( JSON.stringify( documents[path] ) ).buffer :
					new ArrayBuffer( 4 )
			};
		},
		/*
		================
		cancel
		================
		*/
		cancel( id ) {
			pending.delete( id );
		}
	};
	return { assets, calls, pending, documents };
}
const gameplay = { localGid: 10, skills: [ 3 ], casts: [], inventory: [] };
// A neighbour, and the skill only they cast.
const neighbour = { gid: 11, refObjId: 7, kind: "player" };
const peerCast = /** @type {import("../../src/engine/contracts/gameplay.ts").CastState} */ (
	/** @type {unknown} */ ({ skill: 5 })
);
const entities = [ { gid: 10, refObjId: 1, kind: "local-player" } ];

test("preparation resolves inherited skill groups and only resident sound profiles", () => {
	const { assets, calls } = fixture(), owner = createSoundPreparation( assets, ROOT );
	for ( let i = 0; i < 8; i++ ) owner.step( gameplay, entities, EFFECTS );
	assert.equal( owner.error(), null );
	assert.equal( owner.ready(), true );
	assert.deepEqual( owner.paths(), [ HIT, SPELL, SWING, VOICE ].sort() );
	assert.equal( calls.length, CATALOGUE_REQUESTS );
	assert.ok( !calls.includes( "/assets/skill/effectRecords.json" ), "the effect records are not loaded again" );
	owner.step( { ...gameplay, skills: [] }, entities, EFFECTS );
	assert.deepEqual( owner.paths(), [ SWING, VOICE ].sort() );
	owner.dispose();
});

test("everyone else's sounds follow the player's own and never hold world entry", () => {
	const { assets } = fixture(), owner = createSoundPreparation( assets, ROOT );
	const crowd = [ neighbour, ...entities ];
	const scene = { ...gameplay, casts: [ peerCast ] };
	for ( let i = 0; i < 8; i++ ) owner.step( scene, crowd, EFFECTS );
	const own = [ HIT, SPELL, SWING, VOICE ].sort();
	assert.deepEqual( owner.required(), own );
	assert.deepEqual( owner.paths(), [ ...own, PEER_CAST, PEER_VOICE ] );
	// Learning the skill a neighbour casts makes its sound the player's own.
	owner.step( { ...scene, skills: [ 3, 5 ] }, crowd, EFFECTS );
	assert.ok( owner.required().includes( PEER_CAST ) );
	owner.dispose();
});

test("selection waits for the effects owner's catalogue", () => {
	const { assets } = fixture(), owner = createSoundPreparation( assets, ROOT );
	for ( let i = 0; i < 8; i++ ) owner.step( gameplay, entities, null );
	assert.equal( owner.ready(), false, "the skill stage sounds are not known yet" );
	assert.deepEqual( owner.paths(), [] );
	owner.step( gameplay, entities, EFFECTS );
	assert.equal( owner.ready(), true );
	assert.deepEqual( owner.paths(), [ HIT, SPELL, SWING, VOICE ].sort() );
	owner.dispose();
});

test("leaving the scene still collects an admitted catalogue and disposal releases its slot", () => {
	const { assets, pending } = fixture(), owner = createSoundPreparation( assets, ROOT );
	owner.step( gameplay, entities, EFFECTS );
	assert.equal( pending.size, 1 );
	owner.step( null, [], EFFECTS );
	assert.equal( pending.size, 0 );
	assert.deepEqual( owner.paths(), [] );
	owner.step( gameplay, entities, EFFECTS );
	assert.equal( pending.size, 1 );
	owner.dispose();
	assert.equal( pending.size, 0 );
});

test("a missing required catalogue exposes an error instead of declaring readiness", () => {
	const { assets } = fixture();
	assets.take = id => ({ kind: "error", id, error: "Asset HTTP 404" });
	const owner = createSoundPreparation( assets, ROOT );
	owner.step( gameplay, entities, EFFECTS );
	owner.step( gameplay, entities, EFFECTS );
	assert.equal( owner.ready(), false );
	assert.match( owner.error() ?? "", /404/ );
	owner.dispose();
});

test("first attack waits for decode readiness then plays without a new asset request", async t => {
	const { assets, calls } = fixture(), decodes = [], started = [];
	installAudioContext( t, decodes, started );
	const audio = createAudio( assets, ROOT, createPresentationRandom( 1 ) );
	t.after( () => audio.dispose() );
	audio.unlock();
	for ( let i = 0; i < 10; i++ ) {
		audio.prepareCombat( gameplay, entities, EFFECTS );
		audio.step( i / 60, [ 0, 0, 0 ] );
	}
	assert.equal( audio.ready(), false, "downloaded bytes are not yet decoded" );
	for ( let i = 0; i < 30 && !audio.ready(); i++ ) {
		for ( const resolve of decodes.splice( 0 ) ) {
			resolve( { length: 7 << 18, numberOfChannels: 1, sampleRate: 48000 } );
		}
		await new Promise( setImmediate );
		audio.prepareCombat( gameplay, entities, EFFECTS );
		audio.step( 1 + i / 60, [ 0, 0, 0 ] );
	}
	assert.equal( audio.ready(), true );
	assert.equal( started.length, 0, "warming must be silent" );
	const before = calls.length;
	audio.enqueue( { id: "first-hit", path: HIT, gain: 1, x: 0, y: 0, z: 0, expires: 3 } );
	audio.step( 2, [ 0, 0, 0 ] );
	assert.equal( started.length, 1 );
	assert.equal( calls.length, before, "first hit performs no network or asset lookup" );
	const peerSound = "/assets/audio/peer-spell.wav";
	audio.enqueue( { id: "peer-spell", path: peerSound, gain: 1, x: 0, y: 0, z: 0, expires: 5 } );
	audio.step( 2.1, [ 0, 0, 0 ] );
	audio.step( 2.2, [ 0, 0, 0 ] );
	for ( const resolve of decodes.splice( 0 ) ) resolve( { length: 8 << 18, numberOfChannels: 1, sampleRate: 48000 } );
	await new Promise( setImmediate );
	audio.step( 2.3, [ 0, 0, 0 ] );
	assert.equal( audio.error(), null, "Inactive warmed sounds yield room to new audible cues" );
	assert.equal( started.length, 2 );
	const afterPeer = calls.length;
	for ( let frame = 0; frame < 20; frame++ ) {
		audio.prepareCombat( gameplay, entities, EFFECTS );
		audio.step( 3 + frame / 60, [ 0, 0, 0 ] );
	}
	assert.equal( calls.length, afterPeer, "Evicted speculative warmup does not refill in a loop" );
	assert.equal( audio.ready(), true );
});

/*
================
installAudioContext
================
*/
function installAudioContext( t, decodes, started ) {
	const previous = globalThis.AudioContext;
	const node = () => ({ connect() {}, disconnect() {} });
	/*
	================
	Context
	================
	*/
	class Context {
		state = "running";
		destination = {};
		listener = { positionX: {}, positionY: {}, positionZ: {} };
		/*
		================
		resume
		================
		*/
		resume() {
			return Promise.resolve();
		}
		/*
		================
		close
		================
		*/
		close() {
			return Promise.resolve();
		}
		/*
		================
		decodeAudioData
		================
		*/
		decodeAudioData() {
			return new Promise( resolve => decodes.push( resolve ) );
		}
		/*
		================
		createGain
		================
		*/
		createGain() {
			return { ...node(), gain: {} };
		}
		/*
		================
		createPanner
		================
		*/
		createPanner() {
			return { ...node(), positionX: {}, positionY: {}, positionZ: {} };
		}
		/*
		================
		createBufferSource
		================
		*/
		createBufferSource() {
			return {
				...node(),
				onended: () => {},
				/*
				================
				start
				================
				*/
				start() {
					started.push( this );
				},
				/*
				================
				stop
				================
				*/
				stop() {
					this.onended?.();
				}
			};
		}
	}
	Object.defineProperty( globalThis, "AudioContext", { value: Context, writable: true, configurable: true } );
	t.after( () => {
		if ( previous ) globalThis.AudioContext = previous;
		else Reflect.deleteProperty( globalThis, "AudioContext" );
	} );
}

/*
================
settleAudioFrame
================
*/
async function settleAudioFrame( state, seconds, bytes, around = entities ) {
	for ( const resolve of state.decodes.splice( 0 ) ) {
		resolve( { length: bytes / 4, numberOfChannels: 1, sampleRate: 96000 } );
	}
	await new Promise( setImmediate );
	state.audio.prepareCombat( gameplay, around, EFFECTS );
	state.audio.step( seconds, [ 0, 0, 0 ] );
}

/*
================
residencyFixture
================
*/
function residencyFixture( t ) {
	const { assets, calls } = fixture(), decodes = [], started = [];
	installAudioContext( t, decodes, started );
	const audio = createAudio( assets, ROOT, createPresentationRandom( 1 ) );
	t.after( () => audio.dispose() );
	audio.unlock();
	audio.prepareCombat( gameplay, entities, EFFECTS );
	return { audio, assets, calls, decodes, started };
}

test("a prepared scene larger than the cache admits without endless warmup", async t => {
	const state = residencyFixture( t );
	// Four 10 MiB decoded sounds cannot all fit in the 32 MiB cache.
	for ( let frame = 0; frame < 50 && !state.audio.ready(); frame++ ) {
		await settleAudioFrame( state, frame / 60, 10 << 20 );
	}
	assert.equal( state.audio.ready(), true );
	assert.equal( state.audio.error(), null );
	assert.equal( state.started.length, 0 );
	const snapshot = state.audio.snapshot();
	assert.ok( snapshot.residentBytes <= snapshot.limitBytes );
	assert.equal( snapshot.buffers.length, 3 );
	const warmed = state.calls.length;
	for ( let frame = 0; frame < 30; frame++ ) await settleAudioFrame( state, 1 + frame / 60, 10 << 20 );
	assert.equal( state.calls.length, warmed, "Eviction cannot reopen speculative preparation" );
	const missing = snapshot.required.find( path => !snapshot.buffers.some( buffer => buffer.path === path ) );
	assert.ok( missing );
	state.audio.enqueue( { id: "demand", path: missing, gain: 1, x: 0, y: 0, z: 0, expires: 10 } );
	for ( let frame = 0; frame < 5; frame++ ) await settleAudioFrame( state, 2 + frame / 60, 10 << 20 );
	assert.equal( state.started.length, 1, "An evicted sound is available on renewed demand" );
	assert.equal( state.audio.error(), null );
});

// Decoded MiB of each sound: at 6 the neighbour's fits beside the player's
// four until a cue needs its room, at 7 it never fits and must not push.
for ( const size of [ 6, 7 ] ) {
	test(`a neighbour's ${size} MiB sound loads after entry and never displaces the player's own`, async t => {
		const state = residencyFixture( t );
		const crowd = [ ...entities, neighbour ];
		for ( let frame = 0; frame < 50 && !state.audio.ready(); frame++ ) {
			await settleAudioFrame( state, frame / 60, size << 20, crowd );
		}
		assert.equal( state.audio.ready(), true );
		const held = () => state.audio.snapshot().buffers.map( buffer => buffer.path ).sort();
		assert.ok( !held().includes( PEER_VOICE ), "entry did not wait" );
		for ( let frame = 0; frame < 10; frame++ ) await settleAudioFrame( state, 1 + frame / 60, size << 20, crowd );
		assert.ok( state.calls.includes( PEER_VOICE ), "the neighbour's sound still loads" );
		assert.equal( held().includes( PEER_VOICE ), size === 6 );
		const cue = "/assets/audio/cue.wav";
		state.audio.enqueue( { id: "cue", path: cue, gain: 1, x: 0, y: 0, z: 0, expires: 10 } );
		for ( let frame = 0; frame < 5; frame++ ) await settleAudioFrame( state, 2 + frame / 60, 4 << 20, crowd );
		assert.deepEqual( held(), [ HIT, SPELL, SWING, VOICE, cue ].sort() );
		assert.equal( state.audio.error(), null );
	});
}

test("the interface's sounds load before a neighbour's and outlast them", async t => {
	const state = residencyFixture( t );
	const crowd = [ ...entities, neighbour ];
	state.audio.prepareUi( true );
	// Half a MiB each: the own four and the interface's leave 1 MiB of the cache.
	for ( let frame = 0; frame < 300 && !state.audio.ready(); frame++ ) {
		await settleAudioFrame( state, frame / 60, 1 << 19, crowd );
	}
	assert.equal( state.audio.ready(), true );
	const entry = state.audio.snapshot().buffers.map( buffer => buffer.path ).sort();
	assert.ok( !entry.includes( PEER_VOICE ), "entry waits for the interface, not for the crowd" );
	for ( let frame = 0; frame < 10; frame++ ) await settleAudioFrame( state, 6 + frame / 60, 1 << 19, crowd );
	const held = () => state.audio.snapshot().buffers.map( buffer => buffer.path ).sort();
	assert.ok( held().includes( PEER_VOICE ) );
	assert.equal( state.calls.at( -1 ), PEER_VOICE, "the crowd's sound is asked for last" );
	const cue = "/assets/audio/cue.wav";
	state.audio.enqueue( { id: "cue", path: cue, gain: 1, x: 0, y: 0, z: 0, expires: 10 } );
	for ( let frame = 0; frame < 5; frame++ ) await settleAudioFrame( state, 7 + frame / 60, 1 << 20, crowd );
	assert.deepEqual( held(), [ ...entry, cue ].sort() );
});

test("a neighbour's sound that cannot be downloaded is no session failure", async t => {
	const state = residencyFixture( t );
	const crowd = [ ...entities, neighbour ];
	const take = state.assets.take, request = state.assets.request, refused = new Set();
	state.assets.request = ( url, limit, decode ) => {
		const id = request( url, limit, decode );
		if ( url.endsWith( PEER_VOICE ) ) refused.add( id );
		return id;
	};
	state.assets.take = id => {
		const result = take( id );
		if ( !result || !refused.has( id ) ) return result;
		return { kind: /** @type {const} */ ("error"), id, error: "offline", transient: true };
	};
	for ( let frame = 0; frame < 60; frame++ ) await settleAudioFrame( state, frame / 60, 1 << 20, crowd );
	assert.ok( refused.size > 0 );
	assert.equal( state.audio.ready(), true );
	assert.equal( state.audio.error(), null );
});

test("active voices keep their residency while blocked demand retries after they end", async t => {
	const state = residencyFixture( t );
	for ( let frame = 0; frame < 50 && !state.audio.ready(); frame++ ) {
		await settleAudioFrame( state, frame / 60, 8 << 20 );
	}
	assert.equal( state.audio.ready(), true );
	for ( const path of [ HIT, SPELL, SWING, VOICE ] ) {
		state.audio.enqueue( { id: path, path, gain: 1, x: 0, y: 0, z: 0, expires: 10 } );
	}
	state.audio.step( 1, [ 0, 0, 0 ] );
	assert.equal( state.started.length, 4 );
	const path = "/assets/audio/new-demand.wav";
	state.audio.enqueue( { id: "waiting", path, gain: 1, x: 0, y: 0, z: 0, expires: 10 } );
	for ( let frame = 0; frame < 5; frame++ ) await settleAudioFrame( state, 2 + frame / 60, 8 << 20 );
	assert.equal( state.audio.error(), null, "Capacity pressure is not a corrupt asset" );
	assert.equal( state.audio.snapshot().residentBytes, 32 << 20 );
	assert.equal( state.started.length, 4 );
	const blocked = state.calls.length;
	for ( let frame = 0; frame < 10; frame++ ) await settleAudioFrame( state, 3 + frame / 60, 8 << 20 );
	assert.equal( state.calls.length, blocked, "Blocked demand must not decode every frame" );
	state.started[0].onended();
	for ( let frame = 0; frame < 5; frame++ ) await settleAudioFrame( state, 5 + frame / 60, 8 << 20 );
	assert.equal( state.started.length, 5 );
	assert.equal( state.audio.snapshot().residentBytes, 32 << 20 );
	assert.equal( state.audio.error(), null );
});

test("UI and world preparation share a bounded cache without permanently pinning UI", async t => {
	const state = residencyFixture( t );
	state.audio.prepareUi( true );
	for ( let frame = 0; frame < 300 && !state.audio.ready(); frame++ ) {
		await settleAudioFrame( state, frame / 60, 2 << 20 );
	}
	assert.equal( state.audio.ready(), true );
	assert.equal( state.audio.error(), null );
	const snapshot = state.audio.snapshot();
	assert.ok( snapshot.residentBytes <= snapshot.limitBytes );
	const completed = state.calls.length;
	for ( let frame = 0; frame < 20; frame++ ) await settleAudioFrame( state, 6 + frame / 60, 2 << 20 );
	assert.equal( state.calls.length, completed );
	state.audio.prepareUi( false );
	state.audio.nativeUi( "SND_BUTTON_CLICK", 7 );
	for ( let frame = 0; frame < 5; frame++ ) await settleAudioFrame( state, 7 + frame / 60, 2 << 20 );
	assert.equal( state.started.length, 1 );
	assert.equal( state.audio.error(), null );
});

for ( const enabled of [ false, true ] ) {
	test(`bear skill cue preparation respects expansion ${enabled}`, () => {
		const { assets, documents } = fixture();
		Object.assign( documents["/assets/npc/manifest.json"].models.auxiliary, {
			refObjId: 2,
			soundProfileName: "COS_P_BEAR2"
		} );
		const owner = createSoundPreparation( assets, ROOT );
		const scene = {
			...gameplay,
			petTraining: enabled ?
				{
					gid: 2,
					points: 0,
					attackPercent: 0,
					defensePercent: 0,
					rows: [],
					slotted: [],
					skills: [],
					gear: [],
					receivedAtMs: 0
				} :
				undefined
		};
		for ( let i = 0; i < 8; i++ ) owner.step( scene, [ ...entities, { gid: 11, refObjId: 2 } ], EFFECTS );
		assert.equal( owner.error(), null );
		assert.equal( owner.paths().includes( "/assets/audio/sfx/prim/snd/cos/cos_bear2_shout1.wav" ), enabled );
		for ( const name of [ "usk_cleric_heal_target_a.wav", "usk_cleric_rebirth_target_a.wav" ] ) {
			assert.equal( owner.paths().includes( `/assets/audio/sfx/prim/snd/skill2/${name}` ), enabled );
		}
		assert.equal(
			owner.paths().includes( "/assets/audio/sfx/prim/snd/skill2/usk_warrior_guard_phyfence_a.wav" ),
			enabled
		);
		assert.equal(
			owner.paths().includes( "/assets/audio/sfx/prim/snd/skill2/usk_warlock_blood_explosion_bomb.wav" ),
			enabled
		);
		owner.dispose();
	});
}
