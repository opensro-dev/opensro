/*
===========================================================================

audio-listener.test.mjs - the audio owner places its listener by change

Every AudioParam write crosses to the audio thread, so audio.ts writes a
listener value only when it changed (placeListener). The fake context
counts the writes each listener param receives and keeps the last value.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createAudio } = await import( "../../src/engine/runtime/audio/audio.ts" );
const { createPresentationRandom } = await import( "../../src/engine/runtime/random/random.ts" );

const PARAMS = [ "positionX", "positionY", "positionZ", "forwardX", "forwardY", "forwardZ", "upX", "upY", "upZ" ];

/*
================
countedParam

An AudioParam stand-in that counts its value writes.
================
*/
function countedParam() {
	let value = 0;
	return {
		writes: 0,
		get value() {
			return value;
		},
		set value( next ) {
			value = next;
			this.writes++;
		}
	};
}

/*
================
installContext

A minimal AudioContext whose listener counts writes; the contexts made
are kept in made.
================
*/
function installContext( t, made ) {
	const node = () => ({ connect() {}, disconnect() {} });
	class Context {
		state = "running";
		destination = {};
		listener = Object.fromEntries( PARAMS.map( name => [ name, countedParam() ] ) );
		constructor() {
			made.push( this );
		}
		resume() {
			return Promise.resolve();
		}
		close() {
			return Promise.resolve();
		}
		createGain() {
			return { ...node(), gain: {} };
		}
	}
	const previous = Object.getOwnPropertyDescriptor( globalThis, "AudioContext" );
	Object.defineProperty( globalThis, "AudioContext", { value: Context, configurable: true } );
	t.after( () => {
		if ( previous ) Object.defineProperty( globalThis, "AudioContext", previous );
		else Reflect.deleteProperty( globalThis, "AudioContext" );
	} );
}

/*
================
writes
================
*/
function writes( listener ) {
	return Object.fromEntries( PARAMS.map( name => [ name, listener[name].writes ] ) );
}

// audio.ts reads only these four of the asset owner's calls.
const ASSETS = /** @type {import("../../src/engine/contracts/assets.ts").AssetOwner} */ (/** @type {unknown} */ ({
	available: () => 4,
	request: () => 1,
	take: () => null,
	cancel() {}
}));
/** @type {Pick<import("../../src/engine/contracts/audio.ts").SoundListener, "forward" | "up">} */
const FACING = { forward: [ 0, 0, 1 ], up: [ 0, 1, 0 ] };

test("an unchanged listener writes nothing, and a moved one writes only what moved", t => {
	const made = [];
	installContext( t, made );
	const audio = createAudio( ASSETS, "http://fixture.invalid", createPresentationRandom( 1 ) );
	t.after( () => audio.dispose() );
	audio.unlock();
	audio.step( 0, [ 1, 2, 3 ], FACING );
	const listener = made[0].listener;
	const first = writes( listener );
	assert.ok( PARAMS.every( name => first[name] === 1 ), "the first placement writes every value once" );
	audio.step( 0.01, [ 1, 2, 3 ], FACING );
	assert.deepEqual( writes( listener ), first, "an unchanged listener writes nothing" );
	audio.step( 0.02, [ 4, 2, 3 ], FACING );
	const moved = writes( listener );
	const changed = PARAMS.filter( name => moved[name] !== first[name] );
	assert.equal( changed.length, 1, "one moved coordinate writes one param" );
	assert.equal( listener[changed[0]].writes, 2 );
	audio.step( 0.03, [ 4, 2, 3 ] );
	assert.deepEqual( writes( listener ), moved, "a step without orientation keeps the last one" );
});

test("a new context's listener is placed in full", t => {
	const made = [];
	installContext( t, made );
	const audio = createAudio( ASSETS, "http://fixture.invalid", createPresentationRandom( 1 ) );
	t.after( () => audio.dispose() );
	audio.unlock();
	audio.step( 0, [ 1, 2, 3 ], FACING );
	audio.dispose();
	const again = createAudio( ASSETS, "http://fixture.invalid", createPresentationRandom( 1 ) );
	t.after( () => again.dispose() );
	again.unlock();
	again.step( 0, [ 1, 2, 3 ], FACING );
	assert.equal( made.length, 2 );
	assert.ok( PARAMS.every( name => made[1].listener[name].writes === 1 ) );
});
