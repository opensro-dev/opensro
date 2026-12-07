/*
===========================================================================

perf-build-identity.test.mjs - identify the served page, not the harness tree

Execute the real page callback in an isolated browser-like context. The
fixture controls script URLs, capture state and the served asset manifest
without rewriting sources. Two machines serving one commit can serve
different generated assets (2026-11-28), so the manifest is identity too.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import { createContext, runInContext } from "node:vm";
import {
	buildIdentity,
	verifyMeasuredIdentity,
	verifyServedAssets,
	verifyServedCommit
} from "../../tools/perf/core/build-identity.mjs";

/*
================
fixture
================
*/
function fixture( scripts = [ "/assets/index-old-build.js" ], video = /** @type {any} */ (null) ) {
	const state = {
		scripts,
		video,
		timeOrigin: 1000,
		preference: null,
		manifest: /** @type {any} */ ({ manifestHash: "f0cd9a737c2a45ec", generatedAt: "2026-11-26T06:41:59Z" })
	};
	const context = createContext( {
		URL,
		location: { origin: "http://other-checkout.test", href: "http://other-checkout.test/play" },
		performance: {
			get timeOrigin() {
				return state.timeOrigin;
			}
		},
		localStorage: { getItem: () => state.preference },
		document: {
			querySelectorAll: () => state.scripts.map( src => ({ getAttribute: () => src }) ),
			querySelector: selector => selector === "video.sro-replay-source" ? state.video : { srcObject: {} }
		}
	} );
	// The harness reads the manifest from the page's origin, outside the
	// page: a parse inside it charged the timed window.
	const readManifest = async url =>
		String( url ) === "http://other-checkout.test/assets/manifest.json" && state.manifest ?
			{ ok: true, json: async () => state.manifest } :
			{ ok: false, json: async () => null };
	return {
		state,
		read: () =>
			buildIdentity(
				{ evaluate: async fn => runInContext( `(${fn.toString()})()`, context ) },
				"new-harness-commit",
				readManifest
			)
	};
}

/*
================
capture
================
*/
function capture( extra = {} ) {
	return {
		paused: false,
		ended: false,
		readyState: 2,
		currentTime: 1,
		srcObject: { getVideoTracks: () => [ { readyState: "live" } ] },
		...extra
	};
}

test("another checkout or stale bundle never inherits the harness commit", async () => {
	const identity = await fixture().read();
	assert.equal( identity.entry, "http://other-checkout.test/assets/index-old-build.js" );
	assert.equal( identity.harnessCommit, "new-harness-commit" );
	assert.equal( identity.servedCommit, "unknown" );
	assert.equal( identity.build, "bundle" );
	assert.equal( identity.replay, "off", "unrelated videos do not imply replay capture" );
});

test("Vite is development and an unrecognized page is unknown", async () => {
	assert.equal( (await fixture( [ "/@vite/client", "/src/bootstrap.ts" ] ).read()).build, "dev-server" );
	const identity = await fixture( [ "/other.js" ] ).read();
	assert.equal( identity.build, "unknown" );
	assert.throws( () => verifyMeasuredIdentity( identity, identity ), /unknown/ );
});

test("the native dev-update page remains identifiable after removing Vite's websocket client", async () => {
	const f = fixture( [ "/src/bootstrap.ts" ] ), before = await f.read();
	assert.equal( before.build, "dev-server" );
	assert.equal( before.entry, "http://other-checkout.test/src/bootstrap.ts" );
	verifyMeasuredIdentity( before, await f.read() );
	f.state.scripts = [ "/src/bootstrap.ts?revision=2" ];
	const changed = await f.read();
	assert.throws( () => verifyMeasuredIdentity( before, changed ), /entry/ );
});

test("a foreign source entry cannot identify the served application", async () => {
	const identity = await fixture( [ "https://foreign.test/src/bootstrap.ts" ] ).read();
	assert.equal( identity.build, "unknown" );
});

for (
	const extra of [ { paused: true }, { ended: true }, { readyState: 1 }, { srcObject: null }, {
		srcObject: { getVideoTracks: () => [ { readyState: "ended" } ] }
	} ]
) {
	test(`inactive recorder is unknown: ${JSON.stringify( extra )}`, async () => {
		const identity = await fixture( undefined, capture( extra ) ).read();
		assert.equal( identity.replay, "unknown" );
		assert.throws( () => verifyMeasuredIdentity( identity, identity ), /unknown/ );
	});
}

test("capture must advance between measurement boundaries", async () => {
	const video = capture(), f = fixture( undefined, video );
	const before = await f.read();
	assert.equal( before.replay, "capture-playing" );
	assert.throws( () => verifyMeasuredIdentity( before, before ), /did not advance/ );
	video.currentTime = 2;
	verifyMeasuredIdentity( before, await f.read() );
});

test("late recorder startup, reload and changed entry invalidate a measurement", async () => {
	const f = fixture(), before = await f.read();
	verifyMeasuredIdentity( before, await f.read() );
	f.state.video = capture();
	const started = await f.read();
	assert.throws( () => verifyMeasuredIdentity( before, started ), /replay/ );
	f.state.video = null;
	f.state.timeOrigin++;
	const reloaded = await f.read();
	assert.throws( () => verifyMeasuredIdentity( before, reloaded ), /documentTimeOrigin/ );
	f.state.scripts = [ "/assets/index-new-build.js" ];
	const after = await f.read();
	assert.throws( () => verifyMeasuredIdentity( before, after ), /entry/ );
});

test("the served asset manifest is part of the identity, and an expected one is enforced", async () => {
	const f = fixture(), identity = await f.read();
	assert.equal( identity.servedAssets.manifestHash, "f0cd9a737c2a45ec" );
	assert.equal( identity.servedAssets.generatedAt, "2026-11-26T06:41:59Z" );
	verifyServedAssets( identity, "" );
	verifyServedAssets( identity, "f0cd9a737c" );
	assert.throws( () => verifyServedAssets( identity, "b449d34ad8" ), /Served assets f0cd9a737c2a45ec are not/ );
	f.state.manifest = null;
	const none = await f.read();
	assert.equal( none.servedAssets, null );
	assert.throws( () => verifyServedAssets( none, "f0cd" ), /Served assets none/ );
	assert.throws( () => verifyServedCommit( identity, "497d468" ), /unknown/ );
});
