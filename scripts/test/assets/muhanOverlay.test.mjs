/*
===========================================================================

muhanOverlay.test.mjs - the Muhan teleport overlay bake gates

Port-only, not native (#3314): the v1.150 textdata has no Muhan rows;
the server appends its committed teleport overlays behind SRO_MUHAN
(monster.MuhanEnabled, default off). The bake must publish the arena
manager hub, the eight gates and their 16 links exactly when the shard
admits them, and a flag-off bake is the retail table alone. An unset
flag takes the shard's deployed posture (profile, else registry
default), so a default build bakes what the default shard spawns.

===========================================================================
*/
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
	computeResourceBuildFingerprint,
	movedRoots,
	settingsMoved
} from "../../build/shared/resourceBuildFingerprint.mjs";
import { ROOTLESS, STUB_FINGERPRINT_KEYS } from "../helpers/fingerprintKeys.mjs";
import { switchServerRoot } from "../helpers/shardSwitchFixture.mjs";
import { loadMuhanTeleportDataRows, loadMuhanTeleportLinkRows, muhanEnabled } from "../../build/shared/muhan.mjs";

/*
================
muhanRow

SRO_MUHAN's registry row with the Default under test.
================
*/
function muhanRow( defaultValue ) {
	return { env: "SRO_MUHAN", nomadVar: "muhan", defaultValue, catalogue: true };
}

/*
================
withMuhanFlag

Set SRO_MUHAN for one test and restore the caller's value after.
================
*/
function withMuhanFlag( t, value ) {
	const saved = process.env.SRO_MUHAN;
	t.after( () => {
		if ( saved === undefined ) delete process.env.SRO_MUHAN;
		else process.env.SRO_MUHAN = saved;
	} );
	if ( value === undefined ) delete process.env.SRO_MUHAN;
	else process.env.SRO_MUHAN = value;
}

test("muhanEnabled mirrors the server flag words", ( t ) => {
	withMuhanFlag( t, "off" );
	for ( const word of [ "1", "on", "true", " ON ", "True" ] ) {
		process.env.SRO_MUHAN = word;
		assert.equal( muhanEnabled(), true, word );
	}
	// monster.MuhanEnabled knows no "yes": the bake must not admit the
	// gates on a word the server reads as off.
	for ( const word of [ "0", "off", "false", "no", "yes", "2" ] ) {
		process.env.SRO_MUHAN = word;
		assert.equal( muhanEnabled(), false, word );
	}
});

test("an unset muhan flag takes the shard's deployed posture", ( t ) => {
	// The checkout's own posture: what the shard profile it ships
	// (apps/server/config/shard-settings.json) says, so a default build
	// bakes what the live shard runs.
	const profile = JSON.parse(
		fs.readFileSync( new URL( "../../../apps/server/config/shard-settings.json", import.meta.url ), "utf8" )
	);
	const deployed = profile.SRO_MUHAN === "on";
	for ( const unset of [ undefined, "", "  " ] ) {
		withMuhanFlag( t, unset );
		assert.equal( muhanEnabled(), deployed, `unset ${JSON.stringify( unset )} reads the shard profile` );
	}
	// The registry default decides when the profile is silent...
	withMuhanFlag( t, undefined );
	switchServerRoot( t, muhanRow( "on" ), undefined );
	assert.equal( muhanEnabled(), true );
	// ...the deployed profile overrides it...
	switchServerRoot( t, muhanRow( "off" ), "on" );
	assert.equal( muhanEnabled(), true );
	switchServerRoot( t, muhanRow( "on" ), "off" );
	assert.equal( muhanEnabled(), false );
	// ...and an explicit build env still wins over both.
	process.env.SRO_MUHAN = "on";
	assert.equal( muhanEnabled(), true );
});

test("a registry the bake cannot read stops the build", ( t ) => {
	withMuhanFlag( t, undefined );
	switchServerRoot( t, muhanRow( "on" ), undefined );
	fs.writeFileSync(
		path.join( process.env.SRO_SERVER_SOURCE_ROOT, "internal", "config", "shardsettings", "shardsettings.go" ),
		"var Settings = []Setting{}\n"
	);
	assert.throws( () => muhanEnabled(), /SRO_MUHAN is no setting/ );
});

test("flipping the muhan flag misses the resource build skip, by name", async ( t ) => {
	// Otherwise an up-to-date tree would skip the build and keep the
	// flag-off teleport asset after the flag turns on; each lane then
	// replays by the settings it was heard reading.
	withMuhanFlag( t, "off" );
	const off = await computeResourceBuildFingerprint( STUB_FINGERPRINT_KEYS, ROOTLESS );
	process.env.SRO_MUHAN = "on";
	const on = await computeResourceBuildFingerprint( STUB_FINGERPRINT_KEYS, ROOTLESS );
	assert.ok( settingsMoved( off, on ) );
	assert.deepEqual( movedRoots( off, on ), [ "setting deployed SRO_MUHAN", "setting flag SRO_MUHAN" ] );
});

test("muhan overlay rows are collision-free and complete", () => {
	const rows = loadMuhanTeleportDataRows().rows;
	assert.equal( rows.length, 9, "expected the hub and eight gates" );
	const ids = rows.map( ( cols ) => Number( cols[1] ) );
	assert.deepEqual( [ ...ids ].sort( ( a, b ) => a - b ), [ 227, 228, 229, 230, 231, 232, 233, 234, 235 ] );
	assert.equal( new Set( ids ).size, ids.length, "duplicate overlay teleport id" );
	for ( const cols of rows ) {
		assert.equal( cols.length, 13, `${cols[2]} column count` );
		assert.equal( cols[0].trim(), "1", cols[2] );
	}

	const links = loadMuhanTeleportLinkRows().rows;
	assert.equal( links.length, 16, "expected hub-to-gates and gates-to-town links" );
	for ( const cols of links ) {
		assert.equal( cols.length, 21 );
		assert.equal( cols[3], "0", "fee" );
	}
	const pairs = new Set( links.map( ( cols ) => `${cols[1]}>${cols[2]}` ) );
	for ( let gate = 228; gate <= 235; gate++ ) {
		assert.ok( pairs.has( `227>${gate}` ), `hub link 227>${gate}` );
		assert.ok( pairs.has( `${gate}>5` ), `exit link ${gate}>5` );
	}
});
