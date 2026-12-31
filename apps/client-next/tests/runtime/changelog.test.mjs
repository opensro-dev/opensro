/*
===========================================================================

changelog.test.mjs - the Changelog's catalogue parsers and HUD state

Port-only, not native (#4962): the window reads the notes the catalogue
already publishes (latest.json then <release>/notes.json) and refuses
malformed answers wholesale, mirroring the schedule feed. These tests
pin the strictness the renderer relies on, the two-step load, that a
failure keeps the last good notes, and that the view shows the notes
newest first.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

async function load( path ) {
	return import( sourceFileUrl( "src/engine/" + path ).href );
}
const { catalogueLatest, catalogueNotes, catalogueReleaseRoute } = await load(
	"foundation/ui/changelog.ts"
);
const { textLines: wrapNote } = await load( "foundation/ui/text-lines.ts" );
const { createChangelogHud } = await load( "runtime/ui/hud/changelog-hud.ts" );
const { changelogView, createNoteList } = await load( "runtime/ui/hud/changelog-view.ts" );

// A published notes.json row, as catalogue NotesFile writes it (its
// field names and value shapes are the contract these parsers read).
const NOTES = {
	schemaVersion: 1,
	release: "test-release",
	generatedAt: "2026-11-23T00:00:00Z",
	since: "",
	entries: [
		{ date: "2026-11-20", area: "UI", text: "The map window remembers its place.", pr: 123 },
		{ date: "2026-11-23", area: "Game", text: "Bandit Den opening is a week earlier.", pr: 124 }
	]
};

test("the strict reader takes the published latest pointer", () => {
	assert.deepEqual( catalogueLatest( { schemaVersion: 1, release: "f12", generatedAt: "x" } ), { release: "f12" } );
});

test("malformed latest pointers refuse the whole answer", () => {
	assert.throws( () => catalogueLatest( null ), /Invalid catalogue latest/ );
	assert.throws( () => catalogueLatest( {} ), /Invalid catalogue latest/ );
	assert.throws( () => catalogueLatest( { release: "" } ), /Invalid catalogue latest/ );
});

test("the strict reader takes published notes", () => {
	const notes = catalogueNotes( NOTES );
	assert.equal( notes.release, "test-release" );
	assert.equal( notes.entries.length, 2 );
	assert.deepEqual( notes.entries[0], NOTES.entries[0] );
});

test("malformed note rows refuse the whole answer", () => {
	assert.throws(
		() => catalogueNotes( { entries: [ { ...NOTES.entries[0], date: "20-11-2026" } ] } ),
		/Invalid catalogue note/
	);
	assert.throws(
		() => catalogueNotes( { entries: [ { ...NOTES.entries[0], area: "" } ] } ),
		/Invalid catalogue note/
	);
	assert.throws(
		() => catalogueNotes( { entries: [ { ...NOTES.entries[0], text: "" } ] } ),
		/Invalid catalogue note/
	);
	assert.throws( () => catalogueNotes( { entries: [ { ...NOTES.entries[0], pr: -1 } ] } ), /Invalid catalogue note/ );
	assert.throws(
		() => catalogueNotes( { entries: [ { ...NOTES.entries[0], pr: "124" } ] } ),
		/Invalid catalogue note/
	);
	assert.throws( () => catalogueNotes( {} ), /Invalid catalogue notes/ );
});

test("the notes route names the release's published file", () => {
	assert.equal( catalogueReleaseRoute( "f12" ), "/catalogue/f12/notes.json" );
});

test("the hud loads latest then that release's notes, newest listed first", async () => {
	const seen = [];
	const hud = createChangelogHud(
		async () => ({ schemaVersion: 1, release: "test-release", generatedAt: "x" }),
		async release => {
			seen.push( release );
			return NOTES;
		}
	);
	assert.equal( hud.state().status, "idle" );
	hud.frame( 1000, true );
	assert.equal( hud.state().status, "loading" );
	await new Promise( resolve => setTimeout( resolve, 0 ) );
	assert.deepEqual( seen, [ "test-release" ] );
	assert.equal( hud.needsPaint(), true, "wake the idle HUD even without a hover event" );
	hud.frame( 1001, true );
	assert.equal( hud.needsPaint(), false, "only invalidate one frame" );
	const state = hud.state();
	assert.equal( state.status, "ready" );
	assert.equal( state.release, "test-release" );
	const texts = changelogView( { origin: [ 0, 0 ], tile: "", state } )
		.filter( op => op.kind === "text" )
		.map( op => op.value );
	// The notes are published oldest first; the window reads newest first.
	assert.ok(
		texts.indexOf( "Bandit Den opening is a week earlier." ) <
			texts.indexOf( "The map window remembers its place." )
	);
	assert.ok( texts.includes( "Release test-release" ) );
});

test("a failed refresh keeps the last good notes", async () => {
	let fail = false;
	const hud = createChangelogHud(
		async () => {
			if ( fail ) throw Error( "down" );
			return { release: "test-release" };
		},
		async () => NOTES
	);
	hud.frame( 0, true );
	await new Promise( resolve => setTimeout( resolve, 0 ) );
	assert.equal( hud.state().status, "ready" );
	fail = true;
	hud.frame( 60_001, true );
	await new Promise( resolve => setTimeout( resolve, 0 ) );
	assert.equal( hud.state().status, "ready" );
	assert.equal( hud.state().entries.length, 2 );
});

test("a malformed answer refuses instead of replacing the window", async () => {
	const hud = createChangelogHud(
		async () => ({ release: "test-release" }),
		async () => ({ entries: [ { date: "x", area: "UI", text: "Bad.", pr: 1 } ] })
	);
	hud.frame( 0, true );
	await new Promise( resolve => setTimeout( resolve, 0 ) );
	assert.equal( hud.state().status, "failed" );
	const texts = changelogView( { origin: [ 0, 0 ], tile: "", state: hud.state() } )
		.filter( op => op.kind === "text" )
		.map( op => op.value );
	assert.ok( texts.includes( "The patch notes could not be loaded." ) );
});

test("an empty release says it carries no notes", () => {
	const texts = changelogView( {
		origin: [ 0, 0 ],
		tile: "",
		state: { status: "ready", release: "f12", entries: [] }
	} ).filter( op => op.kind === "text" ).map( op => op.value );
	assert.ok( texts.includes( "This release carries no notes." ) );
});

test("closing the window mid-load drops the answer; reset clears it", async () => {
	const hud = createChangelogHud(
		async () => ({ release: "test-release" }),
		async () => NOTES
	);
	hud.frame( 0, true );
	hud.frame( 1, false );
	await new Promise( resolve => setTimeout( resolve, 0 ) );
	assert.equal( hud.state().status, "idle" );
	hud.frame( 2, true );
	await new Promise( resolve => setTimeout( resolve, 0 ) );
	assert.equal( hud.state().status, "ready" );
	hud.reset();
	assert.equal( hud.state().status, "idle" );
	assert.deepEqual( hud.state().entries, [] );
});

test("world entry checks only the pointer and an unchanged release reuses its notes", async () => {
	let pointers = 0, reads = 0;
	const hud = createChangelogHud(
		async () => {
			pointers++;
			return { release: NOTES.release };
		},
		async () => {
			reads++;
			return NOTES;
		}
	);
	hud.frame( 0, false, false );
	assert.equal( pointers, 0 );
	hud.frame( 1, false, true );
	await new Promise( resolve => setTimeout( resolve, 0 ) );
	hud.frame( 60_002, false, true );
	assert.equal( pointers, 1 );
	assert.equal( reads, 0 );
	assert.equal( hud.latestRelease(), NOTES.release );
	hud.frame( 60_003, true, true );
	await new Promise( resolve => setTimeout( resolve, 0 ) );
	assert.equal( reads, 1 );
	hud.frame( 1_000_000, true, true );
	await new Promise( resolve => setTimeout( resolve, 0 ) );
	assert.equal( pointers, 2 );
	assert.equal( reads, 1 );
	hud.reset();
	assert.equal( hud.latestRelease(), "" );
});

test("a stale notes response cannot clear the new badge or trigger a request every frame", async () => {
	let reads = 0;
	const hud = createChangelogHud(
		async () => ({ release: "newer" }),
		async () => {
			reads++;
			return NOTES;
		}
	);
	hud.frame( 1, true, true );
	await new Promise( resolve => setTimeout( resolve, 0 ) );
	hud.frame( 2, true, true );
	assert.equal( reads, 1 );
	assert.equal( hud.latestRelease(), "newer" );
	assert.equal( hud.state().release, "" );
	assert.equal( hud.state().status, "failed" );
});

test("ignore merge trailers and exact duplicates without losing distinct notes from one PR", () => {
	const note = NOTES.entries[0];
	const other = { ...note, text: "A second change." };
	const entries = [ note, { ...note, text: "none - merge of main." }, note, other ];
	assert.deepEqual( catalogueNotes( { entries } ).entries, [ note, other ] );
});

test("fold, wheel and drag through the whole release, resetting on a new one", () => {
	const entries = Array.from( { length: 28 }, ( _, pr ) => ({ ...NOTES.entries[0], text: "Note " + pr, pr }) );
	const list = createNoteList();
	const state = { status: "ready", release: "first", entries };
	const paint = () => changelogView( { origin: [ 0, 0 ], tile: "", state, list } );
	const visible = () => paint().filter( op => op.kind === "text" ).map( op => op.value );
	assert.ok( visible().includes( "Note 27" ) );
	assert.ok( !visible().includes( "Note 0" ) );
	list.wheel( 120 );
	assert.ok( !visible().includes( "Note 27" ) );
	assert.ok( list.drag( "notes-scroll-thumb", 300 ) );
	assert.ok( visible().includes( "Note 0" ) );
	list.activate( "notes-toggle-all" );
	assert.ok( !visible().includes( "Note 0" ) );
	assert.ok( !paint().some( op => op.id === "notes-scroll-thumb" ) );
	list.activate( "notes-section:UI" );
	assert.ok( visible().includes( "Note 27" ) );
	list.wheel( 120 );
	state.release = "second";
	assert.ok( visible().includes( "Note 27" ) );
});

test("guide lines respect measured glyph widths even inside a single long word", () => {
	const measure = word => word.length * 8;
	const lines = wrapNote( "abc defghijklmnop.", 32, measure );
	assert.ok( lines.every( value => measure( value ) <= 32 ) );
	assert.equal( lines.join( "" ), "abcdefghijklmnop." );
});
