/*
===========================================================================

qinshiTombOverlay.test.mjs - the Qin-Shi tomb overlay bake gates

The v1.150 textdata has no Qin-Shi Emperor Tomb rows; the server appends
its committed overlays behind SRO_QINSHI_TOMB (port-only, not native).
The client bake must see the Tomb references exactly when the shard can
spawn them: opted-in character row loads merge the overlay
characterdata, unopted loads (the server's own game-data projection)
never do, and a flag-off bake is the retail table alone. An unset flag
takes the shard's deployed posture (profile, else registry default), so
a default build bakes what the default shard spawns (#2024).

===========================================================================
*/
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { TEXTDATA_FOLDER } from "../../lib/gameTree.mjs";
import { loadCharacterDataRows } from "../../build/char/resolveCharRoster.mjs";
import { useGameFiles } from "../pipeline/gameFilesFixture.mjs";
import {
	BAKE_SWITCH_POSTURES,
	buildKnobLines,
	computeResourceBuildFingerprint
} from "../../build/shared/resourceBuildFingerprint.mjs";
import { STUB_FINGERPRINT_KEYS } from "../helpers/fingerprintKeys.mjs";
import { fixtureServerRoot } from "../helpers/shardSwitchFixture.mjs";
import { serverSourceRoot } from "../../build/world/paths.mjs";
import {
	loadQinShiTombCharacterRows,
	loadQinShiTombSkillRows,
	loadQinShiTombTeleportLinkRows,
	qinshiTombEnabled,
	qinshiTombCombatEnabled,
	qinshiTombBranchFallback
} from "../../build/shared/qinshiTomb.mjs";

// The checkout's own shard settings registry, read before any fixture
// points SRO_SERVER_SOURCE_ROOT elsewhere: every fixture registry is a
// copy of it, so each bake switch keeps its real row and default (#3779).
const REAL_REGISTRY = fs.readFileSync(
	path.join( serverSourceRoot(), "internal", "config", "shardsettings", "shardsettings.go" ),
	"utf8"
);
// The tomb's registry row, whose Default a fixture sets to the value under test.
const TOMB_DEFAULT = /(\{\s*Env:\s*"SRO_QINSHI_TOMB"[^}]*?Default:\s*")[^"]*(")/;

/*
================
tombServerRoot

A server root whose profile holds the tomb's value (undefined leaves the
key out) and whose registry is the checkout's own with only the tomb's
Default set to the value under test. The fingerprint reads every bake
switch's posture (buildKnobLines), so every other switch keeps its real
row, and a new bake switch needs no fixture change (#3779).
================
*/
function tombServerRoot( t, profileValue, registryDefault ) {
	assert.match( REAL_REGISTRY, TOMB_DEFAULT, "the registry has a SRO_QINSHI_TOMB row with a Default" );
	const profile = profileValue === undefined ? {} : { SRO_QINSHI_TOMB: profileValue };
	return fixtureServerRoot( t, {
		profile,
		registry: REAL_REGISTRY.replace( TOMB_DEFAULT, `$1${registryDefault}$2` )
	} );
}

/*
================
withTombFlag

Set SRO_QINSHI_TOMB for one test and restore the caller's value after.
================
*/
function withTombFlag( t, value ) {
	const saved = process.env.SRO_QINSHI_TOMB;
	t.after( () => {
		if ( saved === undefined ) delete process.env.SRO_QINSHI_TOMB;
		else process.env.SRO_QINSHI_TOMB = saved;
	} );
	if ( value === undefined ) delete process.env.SRO_QINSHI_TOMB;
	else process.env.SRO_QINSHI_TOMB = value;
}

/*
================
fixtureTextdata

A one-row characterdata shard in the test's game tree (#5294): the fixture
NPC plus whatever the overlay contributes. Returns the game folder the
readers take; laid once per test however often a test asks.
================
*/
const TEXTDATA_FIXTURED = new WeakSet();
function fixtureTextdata( t ) {
	if ( !TEXTDATA_FIXTURED.has( t ) ) {
		TEXTDATA_FIXTURED.add( t );
		useGameFiles( t, {
			[`${TEXTDATA_FOLDER}/characterdata_10000.txt`]: Buffer.from( "1\t999001\tNPC_FIXTURE\r\n", "utf16le" )
		} );
	}
	return TEXTDATA_FOLDER;
}

test("qinshiTombEnabled mirrors the server flag words", ( t ) => {
	withTombFlag( t, "off" );
	for ( const word of [ "1", "on", "true", "yes", " ON ", "True" ] ) {
		process.env.SRO_QINSHI_TOMB = word;
		assert.equal( qinshiTombEnabled(), true, word );
	}
	for ( const word of [ "0", "off", "false", "no", "2" ] ) {
		process.env.SRO_QINSHI_TOMB = word;
		assert.equal( qinshiTombEnabled(), false, word );
	}
});

test("an unset tomb flag takes the shard's deployed posture (#2024)", ( t ) => {
	// The checkout's own posture: the shard spawns the tomb by default, so
	// a default build must bake it - the split that shipped invisible
	// tomb monsters.
	for ( const unset of [ undefined, "", "  " ] ) {
		withTombFlag( t, unset );
		assert.equal( qinshiTombEnabled(), true, `unset ${JSON.stringify( unset )} reads the shard default` );
	}
	// The registry default decides when the profile is silent...
	withTombFlag( t, undefined );
	tombServerRoot( t, undefined, "off" );
	assert.equal( qinshiTombEnabled(), false );
	// ...the deployed profile overrides it...
	tombServerRoot( t, "on", "off" );
	assert.equal( qinshiTombEnabled(), true );
	tombServerRoot( t, "off", "on" );
	assert.equal( qinshiTombEnabled(), false );
	// ...and an explicit build env still wins over both.
	process.env.SRO_QINSHI_TOMB = "on";
	assert.equal( qinshiTombEnabled(), true );
});

test("a registry the bake cannot read stops the build", ( t ) => {
	withTombFlag( t, undefined );
	tombServerRoot( t, undefined, "on" );
	fs.writeFileSync(
		path.join( process.env.SRO_SERVER_SOURCE_ROOT, "internal", "config", "shardsettings", "shardsettings.go" ),
		"var Settings = []Setting{}\n"
	);
	assert.throws( () => qinshiTombEnabled(), /cannot see the shard's posture/ );
});

test("tomb character rows join only an opted-in load with the flag on", ( t ) => {
	const textdataDir = fixtureTextdata( t );
	const overlayCount = loadQinShiTombCharacterRows().rows.length;
	assert.ok( overlayCount > 0, "the committed characterdata overlay is empty" );

	withTombFlag( t, "off" );
	const flagOff = loadCharacterDataRows( textdataDir, { codenamePattern: /./, qinshiTombOverlay: true } );
	assert.equal( flagOff.size, 1 );
	assert.ok( flagOff.has( "NPC_FIXTURE" ) );
	assert.ok( !flagOff.has( "MOB_TQ_TOMBSOLDIER" ) );

	process.env.SRO_QINSHI_TOMB = "on";
	const flagOn = loadCharacterDataRows( textdataDir, { codenamePattern: /./, qinshiTombOverlay: true } );
	assert.equal( flagOn.size, 1 + overlayCount );
	assert.ok( flagOn.has( "MOB_TQ_TOMBSOLDIER" ) );
	assert.ok( flagOn.has( "MOB_QT_TQ_THIEF_01_COS" ) );

	// The server's own game-data projection stays out even with the flag
	// on: the server appends the overlay itself and would meet its rows
	// twice.
	const unopted = loadCharacterDataRows( textdataDir, { codenamePattern: /./ } );
	assert.equal( unopted.size, 1 );
	assert.ok( !unopted.has( "MOB_TQ_TOMBSOLDIER" ) );
});

test("flipping the tomb flag changes the resource build fingerprint", async ( t ) => {
	// Otherwise an up-to-date tree would skip the build and keep the
	// flag-off assets after the flag turns on (lane memos hash the same
	// knob list).
	withTombFlag( t, "off" );
	const off = await computeResourceBuildFingerprint( STUB_FINGERPRINT_KEYS );
	process.env.SRO_QINSHI_TOMB = "on";
	const on = await computeResourceBuildFingerprint( STUB_FINGERPRINT_KEYS );
	assert.notEqual( on.hash, off.hash );
});

test("a profile or registry flip with the env unset changes the fingerprint and the lane knobs", async ( t ) => {
	// The env stays unset and the server root stays the same folder, so
	// neither the raw knobs nor SRO_SERVER_SOURCE_ROOT move: only the
	// posture the bake derives from the profile and the registry does.
	// Hashing the raw env alone would skip the bake here and ship the
	// other posture's assets (#2024 in reverse).
	withTombFlag( t, undefined );
	tombServerRoot( t, "off", "on" );
	const root = process.env.SRO_SERVER_SOURCE_ROOT;
	const profilePath = path.join( root, "config", "shard-settings.json" );
	const registryPath = path.join( root, "internal", "config", "shardsettings", "shardsettings.go" );
	const read = async () => ({
		fingerprint: (await computeResourceBuildFingerprint( STUB_FINGERPRINT_KEYS )).hash,
		knobs: buildKnobLines().join( "\n" )
	});

	const profileOff = await read();
	fs.writeFileSync( profilePath, JSON.stringify( { SRO_QINSHI_TOMB: "on" } ) );
	const profileOn = await read();
	assert.notEqual( profileOn.fingerprint, profileOff.fingerprint, "a profile flip kept the fingerprint" );
	assert.notEqual( profileOn.knobs, profileOff.knobs, "a profile flip kept the lane knobs" );

	fs.writeFileSync( profilePath, JSON.stringify( {} ) );
	const registryOn = await read();
	fs.writeFileSync(
		registryPath,
		// The tomb's own row: the fixture registry is the checkout's whole
		// registry (#3814), and its first Default "on" is another switch.
		fs.readFileSync( registryPath, "utf8" ).replace( TOMB_DEFAULT, "$1off$2" )
	);
	const registryOff = await read();
	assert.notEqual( registryOff.fingerprint, registryOn.fingerprint, "a registry flip kept the fingerprint" );
	assert.notEqual( registryOff.knobs, registryOn.knobs, "a registry flip kept the lane knobs" );
});

test("every bake switch reads its posture from the fixture's copy of the registry (#3779)", async ( t ) => {
	// #3779: a switch added to the knob list had no row in a hand-written
	// fixture registry, and the fingerprint threw. The fixture now copies
	// the checkout's registry, so every listed switch finds its row.
	withTombFlag( t, undefined );
	// The other switches' envs are cleared too, so each reads its registry
	// row; the tomb's is withTombFlag's to save and restore.
	for ( const { env } of BAKE_SWITCH_POSTURES ) {
		if ( env === "SRO_QINSHI_TOMB" ) continue;
		const saved = process.env[env];
		t.after( () => {
			if ( saved === undefined ) delete process.env[env];
			else process.env[env] = saved;
		} );
		delete process.env[env];
	}
	tombServerRoot( t, "off", "on" );
	const fingerprint = await computeResourceBuildFingerprint( STUB_FINGERPRINT_KEYS );
	assert.equal( typeof fingerprint.hash, "string" );
	const knobs = buildKnobLines();
	// Each listed switch joins the lane knobs once, read from its registry
	// row. Other posture lines may join beside them (a stamped later
	// client, #3823), so this checks the listed ones only.
	for ( const { env } of BAKE_SWITCH_POSTURES ) {
		const lines = knobs.filter( line => line.startsWith( `posture ${env}=` ) );
		assert.equal( lines.length, 1, `${env} has one posture line` );
	}
});

test("tomb overlay rows are collision-free", () => {
	const characters = loadQinShiTombCharacterRows().rows;
	const codenames = characters.map( ( cols ) => cols[2] );
	assert.equal( new Set( codenames ).size, codenames.length, "duplicate overlay codename" );
	const characterIds = characters.map( ( cols ) => Number( cols[1] ) );
	assert.equal( new Set( characterIds ).size, characterIds.length, "duplicate overlay RefObjID" );
	assert.ok( characterIds.every( ( id ) => Number.isSafeInteger( id ) && id > 0 ) );
	for ( const cols of characters ) {
		assert.equal( cols.length, 120, `${cols[2]} column count` );
	}

	const skills = loadQinShiTombSkillRows().rows;
	assert.ok( skills.length > 0, "the committed skilldata overlay is empty" );
	const skillIds = skills.map( ( cols ) => Number( cols[1] ) );
	assert.equal( new Set( skillIds ).size, skillIds.length, "duplicate overlay skill id" );
	assert.ok( skillIds.every( ( id ) => Number.isSafeInteger( id ) && id > 0 ) );
	// Every overlay skill survives the skill bake's Service==1 / width
	// admission, or the bake would silently drop a Tomb skill.
	for ( const cols of skills ) {
		assert.ok( cols.length >= 118 && cols[0].trim() === "1", cols[3] );
	}

	const teleportLinks = loadQinShiTombTeleportLinkRows().rows;
	assert.equal( teleportLinks.length, 77, "expected 77 Tomb teleport link rows" );
	for ( const cols of teleportLinks ) {
		assert.equal( cols.length, 21 );
	}
});

test("arena combat overlays do not enable tomb teleport links", ( t ) => {
	withTombFlag( t, "off" );
	const saved = process.env.SRO_SOOK_SURVIVAL_ARENA;
	t.after( () => {
		if ( saved === undefined ) delete process.env.SRO_SOOK_SURVIVAL_ARENA;
		else process.env.SRO_SOOK_SURVIVAL_ARENA = saved;
	} );
	for ( const flag of [ "yes", "off", "on" ] ) {
		process.env.SRO_SOOK_SURVIVAL_ARENA = flag;
		assert.equal( qinshiTombCombatEnabled(), flag === "on" );
		assert.equal( qinshiTombEnabled(), false );
		const rows = loadCharacterDataRows( fixtureTextdata( t ), { codenamePattern: /./, qinshiTombOverlay: true } );
		assert.equal( rows.size, flag === "on" ? 80 : 1 );
	}
	assert.ok( buildKnobLines().includes( "env SRO_SOOK_SURVIVAL_ARENA=on" ) );
});

/*
================
Arena asset opt-in must not opt into the cave world.
================
*/
test("arena and tomb switches have an explicit combat-only bake matrix", t => {
	withTombFlag( t, "off" );
	const saved = process.env.SRO_SOOK_SURVIVAL_ARENA;
	t.after( () => {
		if ( saved === undefined ) delete process.env.SRO_SOOK_SURVIVAL_ARENA;
		else process.env.SRO_SOOK_SURVIVAL_ARENA = saved;
	} );
	for ( const tomb of [ "off", "on" ] ) {
		for ( const arena of [ "off", "on" ] ) {
			process.env.SRO_QINSHI_TOMB = tomb;
			process.env.SRO_SOOK_SURVIVAL_ARENA = arena;
			const combat = tomb === "on" || arena === "on";
			assert.equal( qinshiTombEnabled(), tomb === "on" );
			assert.equal( qinshiTombCombatEnabled(), combat );
			assert.equal(
				qinshiTombBranchFallback( "res/item/china/man/armor/heavy_10_aa.bsr" ),
				combat ? "res/item/china/man/armor/heavy_09_aa.bsr" : null
			);
			assert.equal( qinshiTombBranchFallback( "res/native.bsr" ), null );
		}
	}
});
