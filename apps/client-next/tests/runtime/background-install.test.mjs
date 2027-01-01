/*
===========================================================================

background-install.test.mjs - tests for assets/worker/install.ts

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle. Covers the essentials'
walk, and the whole-game tier behind the Experimental row (#3926): the
gate, the pause reasons, and the resume.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const {
	backgroundInstallPaths,
	createBackgroundInstaller,
	BACKGROUND_INSTALL_FORMAT,
	BACKGROUND_INSTALL_VERSION
} = await import( sourceFileUrl( "src/engine/runtime/assets/worker/install.ts" ).href );

const ORIGIN = "https://opensro.test";

/*
================
installList
================
*/
function installList( tiers ) {
	return { format: BACKGROUND_INSTALL_FORMAT, version: BACKGROUND_INSTALL_VERSION, tiers };
}

/*
================
fakeSource

A pack reader that serves the list and records installs. `installed` paths
report as already local; `broken` paths throw; a path in `full` finds no
spare room. `spares` lists what was asked for as spare.
================
*/
/**
 * @param {unknown} list
 * @param {{ installed?: string[], broken?: string[], full?: Set<string> }} [options]
 */
function fakeSource( list, { installed = [], broken = [], full = new Set() } = {} ) {
	/** @type {string[]} */
	const spares = [];
	const calls = [];
	return {
		calls,
		spares,
		async read( url, limit, _signal, report ) {
			calls.push( [ "read", new URL( url ).pathname, report ] );
			const bytes = new TextEncoder().encode( JSON.stringify( list ) );
			if ( bytes.length > limit ) throw new Error( "over the read limit" );
			return bytes;
		},
		/**
		 * @param {URL} url
		 * @param {AbortSignal} [_signal]
		 * @param {{ spare?: boolean }} [options]
		 * @returns {Promise<boolean | "full">}
		 */
		async install( url, _signal, { spare = false } = {} ) {
			const path = new URL( url ).pathname;
			calls.push( [ "install", path ] );
			if ( spare ) spares.push( path );
			if ( full.has( path ) ) return "full";
			if ( broken.includes( path ) ) throw new Error( "unavailable" );
			return !installed.includes( path );
		}
	};
}

/*
================
settle

Runs the installer's async loop to completion under a fake clock.
================
*/
async function settle( installer ) {
	for ( let i = 0; i < 200 && !installer.stats().done; i++ ) {
		await new Promise( ( resolve ) => setImmediate( resolve ) );
	}
}

test("the list is read as tiers in order and rejects anything outside /assets/", () => {
	assert.deepEqual(
		backgroundInstallPaths( installList( [
			{ name: "combat", paths: [ "/assets/audio/sfx/prim/snd/player/a.wav", "/assets/skillfx/b.glb" ] },
			{ name: "world-sounds", paths: [ "/assets/audio/sfx/prim/snd/monster/c.wav" ] }
		] ) ),
		[
			"/assets/audio/sfx/prim/snd/player/a.wav",
			"/assets/skillfx/b.glb",
			"/assets/audio/sfx/prim/snd/monster/c.wav"
		]
	);
	assert.throws(
		() => backgroundInstallPaths( { format: "other", version: 1, tiers: [] } ),
		/Invalid background install list/
	);
	assert.throws( () => backgroundInstallPaths( installList( [ { name: "x", paths: [ "/api/secret" ] } ] ) ), /path/ );
	assert.throws(
		() => backgroundInstallPaths( installList( [ { name: "x", paths: [ "/assets/../x" ] } ] ) ),
		/path/
	);
	assert.throws( () => backgroundInstallPaths( installList( [ { name: "x", paths: [ "/assets\\x" ] } ] ) ), /path/ );
});

test("installs every listed file in order, silently, counting fetched, skipped and failed", async () => {
	const list = installList( [
		{ name: "combat", paths: [ "/assets/a.wav", "/assets/b.wav", "/assets/c.wav" ] },
		{ name: "world-sounds", paths: [ "/assets/d.wav" ] }
	] );
	const source = fakeSource( list, { installed: [ "/assets/b.wav" ], broken: [ "/assets/c.wav" ] } );
	const installer = createBackgroundInstaller( source, async () => {} );
	installer.start( ORIGIN + "/assets/delivery/background-install.json" );
	await settle( installer );

	assert.deepEqual( source.calls, [
		[ "read", "/assets/delivery/background-install.json", false ],
		[ "install", "/assets/a.wav" ],
		[ "install", "/assets/b.wav" ],
		[ "install", "/assets/c.wav" ],
		[ "install", "/assets/d.wav" ]
	] );
	assert.deepEqual( installer.stats(), {
		started: true,
		done: true,
		fetched: 2,
		skipped: 1,
		failed: 1,
		wholeGame: false,
		phase: "complete",
		pauseReason: null,
		installed: 3,
		total: 4,
		essentialsTotal: 4,
		restTotal: 0,
		storage: null
	} );
});

test("waits for the foreground to go idle before each file and starts only once", async () => {
	const source = fakeSource( installList( [ { name: "combat", paths: [ "/assets/a.wav", "/assets/b.wav" ] } ] ) );
	/** @type {( value?: unknown ) => void} */
	let release = () => {};
	let idleCalls = 0;
	// The foreground stays busy until the test releases it.
	const idle = () => {
		idleCalls++;
		return new Promise( ( resolve ) => release = resolve );
	};
	const installer = createBackgroundInstaller( source, idle );
	installer.start( ORIGIN + "/assets/delivery/background-install.json" );
	installer.start( ORIGIN + "/assets/delivery/other.json" );
	for ( let i = 0; i < 20; i++ ) await new Promise( ( resolve ) => setImmediate( resolve ) );

	assert.deepEqual(
		source.calls.map( ( call ) => call[0] ),
		[ "read" ],
		"nothing installs while the foreground is busy"
	);
	assert.equal( source.calls[0][1], "/assets/delivery/background-install.json", "a second start is ignored" );
	release();
	for ( let i = 0; i < 20; i++ ) await new Promise( ( resolve ) => setImmediate( resolve ) );
	release();
	await settle( installer );

	assert.equal( idleCalls, 2, "the installer waits for idle before every file" );
	assert.deepEqual( source.calls.map( ( call ) => call[0] ), [ "read", "install", "install" ] );
});

test("disposal stops the install between files", async () => {
	const source = fakeSource( installList( [ { name: "combat", paths: [ "/assets/a.wav", "/assets/b.wav" ] } ] ) );
	let installer;
	source.install = async ( url ) => {
		source.calls.push( [ "install", new URL( url ).pathname ] );
		installer.dispose();
		return true;
	};
	installer = createBackgroundInstaller( source, async () => {} );
	installer.start( ORIGIN + "/assets/delivery/background-install.json" );
	for ( let i = 0; i < 50; i++ ) await new Promise( ( resolve ) => setImmediate( resolve ) );

	assert.deepEqual( source.calls.filter( ( call ) => call[0] === "install" ), [ [ "install", "/assets/a.wav" ] ] );
	assert.equal( installer.stats().done, false );
});

test("failed install-list delivery can be retried without restarting the asset owner", async () => {
	const source = fakeSource( installList( [ { name: "combat", paths: [ "/assets/a.wav" ] } ] ) );
	const read = source.read;
	let attempts = 0;
	source.read = async ( ...args ) => {
		if ( ++attempts === 1 ) throw Error( "temporary outage" );
		return read( ...args );
	};
	const installer = createBackgroundInstaller( source, async () => {} );
	installer.start( ORIGIN + "/assets/delivery/background-install.json" );
	await settle( installer );
	assert.equal( installer.stats().started, false );
	installer.start( ORIGIN + "/assets/delivery/background-install.json" );
	await settle( installer );
	assert.equal( installer.stats().done, true );
	assert.equal( installer.stats().fetched, 1 );
	assert.equal( attempts, 2 );
	installer.dispose();
});

test("the install document lists only actual release routes and omits compressed sidecars", async () => {
	const { backgroundInstallDocument } = await import(
		"../../../../scripts/build/data/buildBackgroundInstallAsset.mjs"
	);
	const sound = "/assets/audio/sfx/prim/snd/player/swing.wav",
		monster = "/assets/audio/sfx/prim/snd/monster/hit.wav",
		model = "/assets/skillfx/hit.glb",
		tile = "/assets/world/china/tile.dds";
	const document = backgroundInstallDocument( [
		monster,
		sound,
		model,
		sound,
		sound + ".gz",
		model + ".br",
		tile,
		"/assets/audio/music/theme.ogg"
	] );
	// Music is never listed; everything else delivered is, the rest last.
	assert.deepEqual(
		document.tiers.map( tier => tier.name ),
		[ "interface", "combat", "world-sounds", "rest" ]
	);
	assert.deepEqual( backgroundInstallPaths( document ), [ sound, model, monster, tile ] );
});

/*
================
fakeEnvironment

The pause gate's device (#3926), mutable mid-test: `state` is what the
next read answers.
================
*/
/**
 * @param {{ saveData?: boolean, slow?: boolean, storage?: unknown }} [initial]
 */
function fakeEnvironment( { saveData = false, slow = false, storage = null } = {} ) {
	const state = { saveData, slow, storage };
	return {
		state,
		connection: () => ({ saveData: state.saveData, slow: state.slow }),
		storage: async () => state.storage
	};
}

/*
================
wholeGameList
================
*/
function wholeGameList() {
	return installList( [
		{ name: "interface", paths: [ "/assets/ui/a.png" ] },
		{ name: "combat", paths: [ "/assets/fx/b.wav" ] },
		{ name: "rest", paths: [ "/assets/world/c.dds", "/assets/world/d.dds", "/assets/world/e.dds" ] }
	] );
}

const WHOLE_GAME_OPTIONS = ( environment, extra = {} ) => ({
	environment,
	pauseRecheckMs: 1,
	...extra
});

/*
================
settleRest

Runs until the whole list has settled (the rest included), not merely
until the essentials are in.
================
*/
async function settleRest( installer ) {
	for ( let i = 0; i < 1000; i++ ) {
		const stats = installer.stats();
		if ( stats.phase === "complete" && stats.installed + stats.failed >= stats.total ) return;
		await new Promise( ( resolve ) => setImmediate( resolve ) );
	}
	throw new Error( "the install did not settle: " + JSON.stringify( installer.stats() ) );
}

/*
================
settlePaused

Runs until the whole-game pass is waiting out a pause reason.
================
*/
async function settlePaused( installer ) {
	for ( let i = 0; i < 1000 && installer.stats().phase !== "paused"; i++ ) {
		await new Promise( ( resolve ) => setImmediate( resolve ) );
	}
	assert.equal( installer.stats().phase, "paused" );
}

test("whole game off: the essentials install as before and the rest is not walked", async () => {
	const source = fakeSource( wholeGameList() );
	const installer = createBackgroundInstaller( source, async () => {}, WHOLE_GAME_OPTIONS( fakeEnvironment() ) );
	installer.start( ORIGIN + "/assets/delivery/background-install.json" );
	await settle( installer );

	assert.deepEqual( source.calls.map( ( call ) => call[1] ), [
		"/assets/delivery/background-install.json",
		"/assets/ui/a.png",
		"/assets/fx/b.wav"
	] );
	const stats = installer.stats();
	assert.equal( stats.wholeGame, false );
	assert.equal( stats.phase, "complete" );
	assert.equal( stats.restTotal, 3 );
	assert.equal( stats.installed, 2 );
	installer.dispose();
});

test("whole game on from the start: every tier walks in list order, with status published", async () => {
	const source = fakeSource( wholeGameList() );
	const phases = [];
	const installer = createBackgroundInstaller(
		source,
		async () => {},
		WHOLE_GAME_OPTIONS( fakeEnvironment(), { onStatus: ( status ) => phases.push( status.phase ) } )
	);
	installer.setWholeGame( true );
	installer.start( ORIGIN + "/assets/delivery/background-install.json" );
	await settleRest( installer );

	assert.deepEqual( source.calls.map( ( call ) => call[1] ), [
		"/assets/delivery/background-install.json",
		"/assets/ui/a.png",
		"/assets/fx/b.wav",
		"/assets/world/c.dds",
		"/assets/world/d.dds",
		"/assets/world/e.dds"
	] );
	assert.ok( phases.includes( "essential" ) && phases.includes( "rest" ), phases.join( "," ) );
	assert.equal( phases.at( -1 ), "complete" );
	assert.deepEqual( installer.stats(), {
		started: true,
		done: true,
		fetched: 5,
		skipped: 0,
		failed: 0,
		wholeGame: true,
		phase: "complete",
		pauseReason: null,
		installed: 5,
		total: 5,
		essentialsTotal: 2,
		restTotal: 3,
		storage: null
	} );
	installer.dispose();
});

test("turning the row off stops the rest after the file in flight; on resumes at the next file", async () => {
	const source = fakeSource( wholeGameList() );
	/** @type {( value?: unknown ) => void} */
	let releaseD = () => {};
	const gateD = new Promise( ( resolve ) => releaseD = resolve );
	const install = source.install;
	source.install = async ( url ) => {
		if ( new URL( url ).pathname === "/assets/world/d.dds" ) await gateD;
		return install( url );
	};
	const installer = createBackgroundInstaller( source, async () => {}, WHOLE_GAME_OPTIONS( fakeEnvironment() ) );
	installer.start( ORIGIN + "/assets/delivery/background-install.json" );
	await settle( installer );
	installer.setWholeGame( true );
	for ( let i = 0; i < 1000 && !source.calls.some( ( call ) => call[1] === "/assets/world/d.dds" ); i++ ) {
		await new Promise( ( resolve ) => setImmediate( resolve ) );
	}
	installer.setWholeGame( false );
	releaseD();
	await settle( installer );

	assert.deepEqual(
		source.calls.filter( ( call ) => call[0] === "install" ).map( ( call ) => call[1] ),
		[ "/assets/ui/a.png", "/assets/fx/b.wav", "/assets/world/c.dds", "/assets/world/d.dds" ],
		"the file in flight finished; the next one never started"
	);
	assert.equal( installer.stats().phase, "complete" );

	installer.setWholeGame( true );
	await settleRest( installer );
	assert.deepEqual(
		source.calls.filter( ( call ) => call[0] === "install" ).map( ( call ) => call[1] ),
		[
			"/assets/ui/a.png",
			"/assets/fx/b.wav",
			"/assets/world/c.dds",
			"/assets/world/d.dds",
			"/assets/world/e.dds"
		],
		"the resume walked only the file that was left"
	);
	installer.dispose();
});

test("a data saver pauses the rest, never the essentials; clearing it resumes on its own", async () => {
	const source = fakeSource( wholeGameList() );
	const environment = fakeEnvironment( { saveData: true } );
	const installer = createBackgroundInstaller( source, async () => {}, WHOLE_GAME_OPTIONS( environment ) );
	installer.setWholeGame( true );
	installer.start( ORIGIN + "/assets/delivery/background-install.json" );
	await settlePaused( installer );

	assert.equal( installer.stats().pauseReason, "data-saver" );
	assert.deepEqual(
		source.calls.filter( ( call ) => call[0] === "install" ).map( ( call ) => call[1] ),
		[ "/assets/ui/a.png", "/assets/fx/b.wav" ],
		"the essentials installed despite the saver; no rest file started"
	);

	environment.state.saveData = false;
	await settleRest( installer );
	assert.equal( installer.stats().installed, 5 );
	installer.dispose();
});

test("a slow connection pauses the rest with its own reason", async () => {
	const source = fakeSource( wholeGameList() );
	const environment = fakeEnvironment( { slow: true } );
	const installer = createBackgroundInstaller( source, async () => {}, WHOLE_GAME_OPTIONS( environment ) );
	installer.setWholeGame( true );
	installer.start( ORIGIN + "/assets/delivery/background-install.json" );
	await settlePaused( installer );

	assert.equal( installer.stats().pauseReason, "slow-network" );
	assert.equal( installer.stats().installed, 2 );
	installer.dispose();
});

test("too little room under the quota pauses; more room resumes and the estimate is reported", async () => {
	const source = fakeSource( wholeGameList() );
	const environment = fakeEnvironment( {
		storage: { usage: 900, quota: 1000, persisted: true }
	} );
	const installer = createBackgroundInstaller( source, async () => {}, WHOLE_GAME_OPTIONS( environment ) );
	installer.setWholeGame( true );
	installer.start( ORIGIN + "/assets/delivery/background-install.json" );
	await settlePaused( installer );

	assert.equal( installer.stats().pauseReason, "quota" );
	assert.deepEqual( installer.stats().storage, { usage: 900, quota: 1000, persisted: true } );

	environment.state.storage = { usage: 0, quota: 512 << 20, persisted: false };
	await settleRest( installer );
	const stats = installer.stats();
	assert.equal( stats.installed, 5 );
	assert.deepEqual( stats.storage, { usage: 0, quota: 512 << 20, persisted: false } );
	installer.dispose();
});

test("a hidden quota is no reason to wait, however much is stored", async () => {
	const stored = { usage: 2 ** 32, quota: null, persisted: true };
	const installer = createBackgroundInstaller(
		fakeSource( wholeGameList() ),
		async () => {},
		WHOLE_GAME_OPTIONS( fakeEnvironment( { storage: stored } ) )
	);
	installer.setWholeGame( true );
	installer.start( ORIGIN + "/assets/delivery/background-install.json" );
	await settleRest( installer );
	assert.equal( installer.stats().installed, 5 );
	assert.deepEqual( installer.stats().storage, stored );
	installer.dispose();
});

test("a full store ends the whole-game pass; the essentials never ask, and turning the row on tries again", async () => {
	const full = new Set( [ "/assets/world/d.dds" ] ), source = fakeSource( wholeGameList(), { full } );
	const installer = createBackgroundInstaller( source, async () => {}, WHOLE_GAME_OPTIONS( fakeEnvironment() ) );
	installer.setWholeGame( true );
	installer.start( ORIGIN + "/assets/delivery/background-install.json" );
	await settlePaused( installer );
	assert.equal( installer.stats().pauseReason, "quota" );
	assert.equal( installer.stats().failed, 0 );
	assert.equal( installer.stats().installed, 3 );
	assert.deepEqual( source.spares, [ "/assets/world/c.dds", "/assets/world/d.dds" ] );
	full.clear();
	installer.setWholeGame( true );
	await settleRest( installer );
	assert.equal( installer.stats().installed, 5 );
	installer.dispose();
});

test("a resumed whole-game pass skips what the store already holds", async () => {
	const source = fakeSource( wholeGameList(), { installed: [ "/assets/world/c.dds", "/assets/world/e.dds" ] } );
	const installer = createBackgroundInstaller( source, async () => {}, WHOLE_GAME_OPTIONS( fakeEnvironment() ) );
	installer.setWholeGame( true );
	installer.start( ORIGIN + "/assets/delivery/background-install.json" );
	await settleRest( installer );

	const stats = installer.stats();
	assert.equal( stats.fetched, 3 );
	assert.equal( stats.skipped, 2 );
	assert.equal( stats.failed, 0 );
	installer.dispose();
});

test("without an environment the rest walks unpaused and reports no storage", async () => {
	const source = fakeSource( wholeGameList() );
	const installer = createBackgroundInstaller( source, async () => {} );
	installer.setWholeGame( true );
	installer.start( ORIGIN + "/assets/delivery/background-install.json" );
	await settleRest( installer );

	assert.equal( installer.stats().installed, 5 );
	assert.equal( installer.stats().storage, null );
	installer.dispose();
});

test("a whole-game list the size of the live one still installs its essentials", async () => {
	// The live list of 2026-12-22: 57,730 paths in 5.1 MB, over the 4 MB the
	// installer read it under, so no player got anything installed.
	const rest = Array.from( { length: 57730 }, ( _, i ) => `/assets/${i}`.padEnd( 88, "x" ) );
	const source = fakeSource( installList( [
		{ name: "interface", paths: [ "/assets/a.png" ] },
		{ name: "rest", paths: rest }
	] ) );
	const installer = createBackgroundInstaller( source, async () => {} );
	installer.start( ORIGIN + "/assets/delivery/background-install.json" );
	await settle( installer );
	assert.deepEqual( source.calls.filter( call => call[0] === "install" ), [ [ "install", "/assets/a.png" ] ] );
});

/*
================
heldSource

A source whose rest files wait until they are let through one by one:
`waiting` holds the paths asked for and not answered yet.
================
*/
function heldSource( list ) {
	const source = fakeSource( list );
	const install = source.install;
	/** @type {Map<string, () => void>} */
	const waiting = new Map();
	return Object.assign( source, {
		waiting,
		/** @type {typeof install} */
		async install( url, signal, options ) {
			const path = new URL( url ).pathname;
			if ( options?.spare ) await new Promise( resolve => waiting.set( path, () => resolve( undefined ) ) );
			return install( url, signal, options );
		},
		answerAll() {
			const held = [ ...waiting.values() ];
			waiting.clear();
			for ( const answer of held ) answer();
		}
	} );
}

const turn = () => new Promise( resolve => setImmediate( resolve ) );

test("the rest is walked in three places at once, each file once, across a stop", async () => {
	const rest = Array.from( { length: 700 }, ( _, i ) => `/assets/world/${String( i ).padStart( 3, "0" )}.dds` );
	const source = heldSource( installList( [ { name: "rest", paths: rest } ] ) );
	const installer = createBackgroundInstaller( source, async () => {}, WHOLE_GAME_OPTIONS( fakeEnvironment() ) );
	installer.setWholeGame( true );
	installer.start( ORIGIN + "/assets/delivery/background-install.json" );
	for ( let i = 0; i < 100 && source.waiting.size < 3; i++ ) await turn();
	assert.deepEqual( [ ...source.waiting.keys() ], [ rest[0], rest[64], rest[128] ] );

	// Off and on again while the three files are in flight, then off for good.
	installer.setWholeGame( false );
	installer.setWholeGame( true );
	source.answerAll();
	for ( let i = 0; i < 100 && source.waiting.size < 3; i++ ) await turn();
	installer.setWholeGame( false );
	source.answerAll();
	for ( let i = 0; i < 100 && installer.stats().phase !== "complete"; i++ ) await turn();
	assert.equal( installer.stats().installed, 6 );
	assert.equal( source.waiting.size, 0, "nothing new was asked for after the stop" );

	installer.setWholeGame( true );
	for ( let i = 0; i < 5000 && installer.stats().phase !== "complete"; i++ ) {
		assert.ok( source.waiting.size <= 3 );
		source.answerAll();
		await turn();
	}
	const asked = source.calls.filter( call => call[0] === "install" ).map( call => call[1] );
	assert.equal( asked.length, rest.length );
	assert.deepEqual( [ ...asked ].sort(), rest );
	assert.equal( installer.stats().installed, rest.length );
	installer.dispose();
});
