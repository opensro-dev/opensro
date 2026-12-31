/*
===========================================================================

loading-detail.test.mjs - tests for loading-detail.ts

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const { loadingDetailText, loadingFileLabel, transferRateText, LOADING_STALL_MS } = await import(
	sourceFileUrl( "src/engine/foundation/ui/loading-detail.ts" ).href
);

/*
================
progress
================
*/
function progress( overrides ) {
	return {
		bytesReceived: 4_000_000,
		bytesPerSecond: 1_234_567,
		filesReady: 3,
		filesActive: 1,
		cacheHits: 0,
		currentFile: "https://opensro.online/assets/packs/game-images-004-49d89ab4c651.bin",
		...overrides
	};
}

test("pack files are named by their group in player words", () => {
	assert.equal( loadingFileLabel( "/assets/packs/game-images-004-49d89ab4c651.bin" ), "interface images" );
	assert.equal( loadingFileLabel( "/assets/packs/outdoor/outdoor-world-001-ca0f58a9a930.bin" ), "world terrain" );
	assert.equal(
		loadingFileLabel( "https://opensro.online/assets/packs/game-data-002-46b77966d6a9.bin" ),
		"game data"
	);
	assert.equal( loadingFileLabel( "/assets/packs/new-group-001-abcdef.bin" ), "new group" );
	assert.equal( loadingFileLabel( "/assets/char/europe/europeman_knight.glb" ), "characters" );
	assert.equal( loadingFileLabel( "/api/title/servers" ), "" );
	assert.equal( loadingFileLabel( "" ), "" );
});

test("rates switch from KB/s to MB/s at one megabyte per second", () => {
	assert.equal( transferRateText( 640_400 ), "640 KB/s" );
	assert.equal( transferRateText( 999_999 ), "1000 KB/s" );
	assert.equal( transferRateText( 1_000_000 ), "1.0 MB/s" );
	assert.equal( transferRateText( 1_840_000 ), "1.8 MB/s" );
	assert.equal( transferRateText( 12 ), "1 KB/s" );
});

test("the detail line names the step, what is fetched and how fast", () => {
	assert.equal(
		loadingDetailText( "Loading scene models", progress(), 0 ),
		"Loading scene models · interface images · 1.2 MB/s"
	);
	assert.equal(
		loadingDetailText( "Loading characters...", progress(), 0 ),
		"Loading characters · interface images · 1.2 MB/s"
	);
	assert.equal(
		loadingDetailText( "Loading Silkroad Online…", progress(), 0 ),
		"Loading Silkroad Online · interface images · 1.2 MB/s"
	);
});

test("a transfer with no bytes for the stall window says it is waiting", () => {
	assert.equal(
		loadingDetailText( "Loading world", progress(), LOADING_STALL_MS ),
		"Loading world · interface images · waiting for server"
	);
	assert.equal(
		loadingDetailText( "Loading world", progress(), LOADING_STALL_MS - 1 ),
		"Loading world · interface images · 1.2 MB/s"
	);
});

test("with nothing downloading the line is just the step", () => {
	assert.equal( loadingDetailText( "Loading world", progress( { filesActive: 0 } ), 0 ), "Loading world" );
	assert.equal( loadingDetailText( "Loading world", null, 0 ), "Loading world" );
	assert.equal(
		loadingDetailText( "Loading world", progress( { bytesPerSecond: 0 } ), 0 ),
		"Loading world · interface images"
	);
});

test("unfinished streamed files visibly advance without inventing a total percentage", () => {
	const before = loadingDetailText( "Preparing world", progress( { bytesRead: 1_000_000, bytesPerSecond: 0 } ), 0 );
	const after = loadingDetailText( "Preparing world", progress( { bytesRead: 1_500_000, bytesPerSecond: 0 } ), 0 );
	assert.match( before, /1.0 MB read/ );
	assert.match( after, /1.5 MB read/ );
	assert.match( after, /3 files ready/ );
	assert.doesNotMatch( after, /%/ );
});

test("startup reports bytes before the first file completes", () => {
	const detail = filesReady => loadingDetailText( "Loading", progress( { bytesRead: 1_000_000, filesReady } ), 0 );
	assert.match( detail( 0 ), /1\.0 MB read/ );
	assert.doesNotMatch( detail( 0 ), /files ready/ );
	assert.match( detail( 1 ), /1 file ready/ );
});

test("a prolonged silent transfer offers recovery and clears on resumed progress", () => {
	assert.match( loadingDetailText( "Loading", progress(), 30_000 ), /reload to retry/ );
	assert.doesNotMatch( loadingDetailText( "Loading", progress(), 0 ), /reload/ );
	assert.equal( loadingDetailText( "Loading", null, 30_000 ), "Loading" );
});

test("world entry records a silent gate once and still admits the recovered scene", async () => {
	const { createWorldEntry } = await import( sourceFileUrl( "src/engine/runtime/runtime-world-entry.ts" ).href );
	let drawn = false, releases = 0;
	const ready = () => true;
	const entry = createWorldEntry( {
		streamReady: () => drawn,
		worldStats: () => ({ visibleGroups: 1, pendingGroups: 0, pendingTextures: 0 }),
		localReady: ready,
		navReady: ready,
		audioReady: ready,
		baselineReady: ready,
		inWorld: ready,
		progress: () => 0,
		frontendReady: ready,
		install: ready,
		gameReady: () => releases++
	} );
	entry.assess();
	const sample = progress( { filesReady: 1512 } );
	assert.equal( entry.stall( 0, true, sample ), null );
	assert.equal( entry.stall( 21_000, false, sample ), null );
	assert.equal( entry.stall( 42_000, true, sample ), null );
	sample.filesReady++;
	assert.equal( entry.stall( 60_000, true, sample ), null );
	assert.equal( entry.stall( 75_000, true, sample ), null );
	const report = entry.stall( 81_000, true, sample );
	assert.match( report, /ready=1513 .*stream=false/ );
	assert.doesNotMatch( report, /http/ );
	assert.equal( entry.stall( 120_000, true, sample ), null );
	entry.release( true );
	assert.equal( releases, 0 );
	drawn = true;
	entry.assess();
	entry.release( true );
	entry.release( true );
	assert.equal( releases, 1 );
	entry.reset();
	drawn = false;
	entry.assess();
	assert.equal( entry.stall( 140_000, true, sample ), null );
	assert.match( entry.stall( 161_000, true, sample ), /stream=false/ );
});
