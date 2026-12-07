/*
===========================================================================

buildSettings.test.mjs - Node's door to the build's one settings resolution

buildSettings.mjs asks build_env.py for the settings document once per
environment and keeps it. These cases hold what that may and may not
do: a rewrite of the profile or the registry is still seen, even one
that keeps the file's size (the document is keyed on size and mtime
together); a name with no row is refused where it is read; a source
answers only whether it is named; white space and a variable with no
row never move an opaque lane's digest; and a read is heard by the
scope it is made in and, through the sink, by a child's parent.

===========================================================================
*/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
	buildSettings,
	deployedWord,
	describeSettings,
	isSettingsDocument,
	readAnswer,
	setting,
	settingsDigest
} from "../../lib/buildSettings.mjs";
import { childHearing } from "../../lib/heardSettings.mjs";
import { SETTING_READ, trackReads } from "../../build/graph/reads.mjs";
import { fixtureServerRoot, registryOf } from "../helpers/shardSwitchFixture.mjs";

// The fixture registry's one shard switch.
const ENV = "SRO_POSTURE_TEST";
// Rows of the shipped build-settings.json: a switch and a source.
const BUILD_SWITCH = "SRO_PETS";
const SOURCE = "SRO_VSRO_ROOT";
// A row of the checkout's own registry, for a child that reads the real one.
const SHARD_SWITCH = "SRO_QINSHI_TOMB";
// A variable no row declares.
const UNROWED = "SRO_UNROWED_TEST_VARIABLE";
// A variable that steers how the build runs (build-settings.json "run").
const RUN_VARIABLE = "SRO_BUILD_JOBS";
// How far a rewrite moves a file's mtime, so it is a new stat on any clock.
const LATER_MS = 60_000;
const BUILD_SETTINGS = fileURLToPath( new URL( "../../lib/buildSettings.mjs", import.meta.url ) );

/*
================
postureServerRoot

A server root with the given profile and a registry row for ENV.
================
*/
function postureServerRoot( t, profile, registryDefault ) {
	const row = { env: ENV, nomadVar: "posture_test", defaultValue: registryDefault };
	return fixtureServerRoot( t, { profile, registry: registryOf( [ row ] ) } );
}

/*
================
rewriteLater

Writes a file and moves its mtime a minute on, so the rewrite is a new
stat even on a file system with a coarse clock.
================
*/
function rewriteLater( file, text ) {
	const before = fs.statSync( file ).mtime;
	fs.writeFileSync( file, text );
	const later = new Date( before.getTime() + LATER_MS );
	fs.utimesSync( file, later, later );
}

test("the three settings documents are named by their repository tail (#5569)", () => {
	const root = path.join( "H:", "Projects", "OpenSRO", "build", "worktrees", "some-checkout" );
	assert.equal( isSettingsDocument( path.join( root, "apps", "server", "config", "shard-settings.json" ) ), true );
	assert.equal(
		isSettingsDocument(
			path.join( root, "apps", "server", "internal", "config", "shardsettings", "shardsettings.go" )
		),
		true
	);
	assert.equal( isSettingsDocument( path.join( root, "scripts", "data", "build-settings.json" ) ), true );
	assert.equal( isSettingsDocument( path.join( root, "apps", "server", "config", "other.json" ) ), false );
	assert.equal(
		isSettingsDocument( path.join( root, "shard-settings.json" ) ),
		false,
		"the bare name names nothing"
	);
	assert.equal( isSettingsDocument( "generated:client-public/assets/x.json" ), false, "portable keys are not paths" );
});

test("a same-size profile rewrite changes the deployed word", t => {
	const root = postureServerRoot( t, { [ENV]: "on" }, "off" );
	assert.equal( deployedWord( ENV ), "on" );
	assert.equal( deployedWord( ENV ), "on" );
	const profile = path.join( root, "config", "shard-settings.json" );
	const rewritten = JSON.stringify( { [ENV]: "no" } );
	assert.equal( rewritten.length, fs.statSync( profile ).size, "the rewrite keeps the size" );
	rewriteLater( profile, rewritten );
	assert.equal( deployedWord( ENV ), "no" );
});

test("a registry rewrite changes the deployed word when the profile is silent", t => {
	const root = postureServerRoot( t, {}, "on" );
	assert.equal( deployedWord( ENV ), "on" );
	const registry = path.join( root, "internal", "config", "shardsettings", "shardsettings.go" );
	rewriteLater( registry, fs.readFileSync( registry, "utf8" ).replace( 'Default: "on"', 'Default: "no"' ) );
	assert.equal( deployedWord( ENV ), "no" );
});

test("a name with no row is refused where it is read", () => {
	assert.throws( () => setting( UNROWED ), new RegExp( `${UNROWED} is no setting` ) );
	// A build-only row has a value and no deployed word.
	assert.throws( () => deployedWord( BUILD_SWITCH ), new RegExp( `${BUILD_SWITCH} is no setting` ) );
	// A run variable keys nothing: the reader refuses it with that reason.
	assert.throws( () => setting( RUN_VARIABLE ), new RegExp( `${RUN_VARIABLE} steers how the build runs` ) );
});

test("a source answers whether it is named, never where", () => {
	const read = `flag ${SOURCE}`;
	const here = readAnswer( read, { ...process.env, [SOURCE]: "C:/clients/vsro" } );
	assert.equal( readAnswer( read, { ...process.env, [SOURCE]: "D:\\elsewhere\\vsro " } ), here );
	assert.notEqual( readAnswer( read, { ...process.env, [SOURCE]: "" } ), here );
	// The value itself is the path, for the reader that opens it.
	assert.equal( setting( SOURCE, { ...process.env, [SOURCE]: " C:/clients/vsro " } ), "C:/clients/vsro" );
});

test("white space and a variable with no row never move the settings digest", () => {
	const on = settingsDigest( { ...process.env, [BUILD_SWITCH]: "on" } );
	assert.equal( settingsDigest( { ...process.env, [BUILD_SWITCH]: " on\r\n" } ), on );
	assert.equal( settingsDigest( { ...process.env, [BUILD_SWITCH]: "on", [UNROWED]: "moved" } ), on );
	assert.notEqual( settingsDigest( { ...process.env, [BUILD_SWITCH]: "off" } ), on );
});

test("a build's line names the resolver's digest and files", () => {
	const { digest, files } = buildSettings();
	const line = describeSettings();
	assert.equal( settingsDigest(), digest );
	assert.ok( line.includes( digest.slice( 0, 12 ) ), line );
	for ( const file of [ files.registry, files.profile, files.table ] ) assert.ok( line.includes( file ), line );
});

test("a setting read is the setting, not the files the resolver keys its cache by", async () => {
	// A lane's complete scope sees every fs stat: the registry's would make
	// it depend on every row, so one new flag reran every asset lane.
	const { reads } = await trackReads( () => deployedWord( SHARD_SWITCH ), { complete: true } );
	assert.deepEqual( [ ...reads ], [ `${SETTING_READ}deployed ${SHARD_SWITCH}` ] );
});

test("a read is heard by its scope, and a child's by its parent", async () => {
	const own = await trackReads( () => setting( BUILD_SWITCH ) );
	assert.deepEqual( [ ...own.reads ], [ `${SETTING_READ}flag ${BUILD_SWITCH}` ] );
	const child = await trackReads( () => {
		const hearing = childHearing();
		const script =
			`const m = await import(${JSON.stringify( "file:///" + BUILD_SETTINGS.split( path.sep ).join( "/" ) )});` +
			`m.deployedWord(${JSON.stringify( SHARD_SWITCH )});`;
		const run = spawnSync( process.execPath, [ "--input-type=module", "-e", script ], {
			env: { ...process.env, ...hearing.env },
			encoding: "utf8"
		} );
		assert.equal( run.status, 0, run.stderr );
		hearing.collect();
	} );
	assert.deepEqual( [ ...child.reads ], [ `${SETTING_READ}deployed ${SHARD_SWITCH}` ] );
});
