/*
===========================================================================

heardBuildSettings.test.mjs - a build keys the settings it heard (#5659)

The resource build's skip record once folded every setting's answer, so
one new shard flag no step reads reran the build's tail and the client
gate. A heard build (heardSettings.mjs hearBuild) keys the setting reads
it heard alone, and keeps every answer whenever its account may be
partial: a child process with no hearing sink, or a replayed lane keyed
on every answer.

===========================================================================
*/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import path from "node:path";
import { HEARD_ENV, hearSettings, markUnheard, noteSettingRead, trackReads } from "../../build/graph/reads.mjs";
import { hearBuild, isHearingSink } from "../../lib/heardSettings.mjs";
import { heardSettingsPart, movedRoots, settingsMoved } from "../../build/shared/resourceBuildFingerprint.mjs";

// Two setting reads as buildSettings.mjs names them.
const TOMB = "deployed SRO_QINSHI_TOMB";
const PROBE = "deployed SRO_REHEARSAL_PROBE";
// A child that reports one setting read to the sink it inherits, as
// build_env.py and heardSettings.mjs hearSetting do.
const REPORTING_CHILD = `require( "node:fs" ).appendFileSync( process.env.${HEARD_ENV}, ${
	JSON.stringify( `${TOMB}\tnode\n` )
} )`;

/*
================
fingerprint

A fingerprint as computeResourceBuildFingerprint returns it, with only
the settings part filled.
================
*/
function fingerprint( settings ) {
	return { hash: "h", fileCount: 0, settings, roots: [] };
}

test("a build hears its own setting reads and those a child reports to its sink", async () => {
	const heard = await hearBuild( () => {
		noteSettingRead( PROBE );
		const child = spawnSync( process.execPath, [ "-e", REPORTING_CHILD ] );
		assert.equal( child.status, 0, String( child.stderr ) );
		return "built";
	} );
	assert.equal( heard.result, "built" );
	assert.deepEqual( heard.settings, [ TOMB, PROBE ].sort() );
	assert.equal( heard.unheard, undefined );
	assert.equal( process.env[HEARD_ENV], undefined, "the sink leaves this process's environment" );
});

test("reading the sink back is no read of the step around the build (#5958)", async () => {
	let sink;
	const { reads } = await trackReads( () =>
		hearBuild( () => {
			sink = process.env[HEARD_ENV];
			const child = spawnSync( process.execPath, [ "-e", REPORTING_CHILD ] );
			assert.equal( child.status, 0, String( child.stderr ) );
		} ), { complete: true } );
	assert.ok( sink && isHearingSink( sink ), sink );
	assert.ok(
		![ ...reads ].some( read => read.includes( path.basename( path.dirname( sink ) ) ) ),
		[ ...reads ].join( " " )
	);
	assert.ok( [ ...reads ].includes( "setting:" + TOMB ), "the child's setting read is still heard" );
});

test("a hearing sink is named by its folder and file, and nothing else is", () => {
	assert.equal(
		isHearingSink( path.join( "H:", "temp", "sro-runs", "1-a", "sro-heard-rByOAK", "heard.txt" ) ),
		true
	);
	assert.equal( isHearingSink( path.join( "H:", "temp", "sro-heard-rByOAK", "other.txt" ) ), false );
	assert.equal( isHearingSink( path.join( "H:", "game", "heard.txt" ) ), false );
});

test("a child whose environment names no live sink makes the account partial", async () => {
	const heard = await hearSettings( () => {
		spawnSync( process.execPath, [ "-e", "0" ], { env: { PATH: process.env.PATH } } );
	} );
	assert.match( heard.unheard, /child process \(spawnSync\) with no hearing sink/ );
	const inBuild = await hearBuild( () => {
		spawnSync( process.execPath, [ "-e", "0" ], { env: { PATH: process.env.PATH } } );
	} );
	assert.match( inBuild.unheard, /no hearing sink/, "a child that drops the inherited sink is not heard" );
});

test("a replayed lane keyed on every answer makes the account partial", async () => {
	const heard = await hearBuild( () => markUnheard( "lane npc replayed a record keyed on every setting" ) );
	assert.equal( heard.unheard, "lane npc replayed a record keyed on every setting" );
});

test("a heard record ignores a new row nothing read, and misses on a read it heard", () => {
	const before = { [TOMB]: "off" };
	const recorded = heardSettingsPart( fingerprint( before ), { settings: [ TOMB ], unheard: undefined } );
	assert.equal( recorded.settingsHeard, true );
	assert.equal( settingsMoved( recorded, fingerprint( { [TOMB]: "off", [PROBE]: "off" } ) ), false );
	assert.ok( settingsMoved( recorded, fingerprint( { [TOMB]: "on", [PROBE]: "off" } ) ) );
	assert.deepEqual( movedRoots( recorded, fingerprint( { [TOMB]: "on" } ) ), [ `setting ${TOMB}` ] );
	// A heard read whose row is gone answers nothing: a miss.
	assert.ok( settingsMoved( recorded, fingerprint( { [PROBE]: "off" } ) ) );
});

test("a partial account keeps every answer, so a new row still misses", () => {
	const all = fingerprint( { [TOMB]: "off" } );
	const recorded = heardSettingsPart( all, { settings: [], unheard: "child process (spawn) with no hearing sink" } );
	assert.equal( recorded, all );
	assert.ok( settingsMoved( recorded, fingerprint( { [TOMB]: "off", [PROBE]: "off" } ) ) );
});
