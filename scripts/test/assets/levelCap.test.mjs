/*
===========================================================================

levelCap.test.mjs - the shard's max level is read with the server's own vocabulary

The bake reads the two spellings exactly as progression.MaxLevelFromEnv
does (#5013): SRO_MAX_LEVEL names any whole level the installed curve
carries, SRO_LEVEL_CAP is its kept alias, the native words keep 90 on
either spelling, and junk in either spelling stops the build with the
server's refusal. The expansion's game data rides the item switch with
the max at the Alexandria steps' band (105), not the 100 stop.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import {
	BLUE_BERSERK_FIRST_LEVEL,
	blueBerserkVisualsEnabled,
	cap110ExpansionEnabled,
	configuredLevelCap,
	DEGREE10_LEVEL_CAP,
	EXPANSION_LEVEL_CAP,
	MAX_LEVEL_MAX,
	NATIVE_LEVEL_CAP
} from "../../build/shared/levelCap.mjs";

/*
================
withEnv
================
*/
function withEnv( values, run ) {
	const saved = Object.fromEntries( Object.keys( values ).map( key => [ key, process.env[key] ] ) );
	Object.assign( process.env, values );
	try {
		return run();
	} finally {
		for ( const [key, value] of Object.entries( saved ) ) {
			if ( value === undefined ) delete process.env[key];
			else process.env[key] = value;
		}
	}
}

test("the native words keep the v1.150 cap", () => {
	for ( const value of [ "0", "off", "OFF", "false", "90", " 90 " ] ) {
		assert.equal( configuredLevelCap( { SRO_LEVEL_CAP: value } ), NATIVE_LEVEL_CAP, value );
		assert.equal( configuredLevelCap( { SRO_MAX_LEVEL: value } ), NATIVE_LEVEL_CAP, value );
	}
});

test("100 is the degree-10 stop, not the expansion", () => {
	assert.equal( configuredLevelCap( { SRO_LEVEL_CAP: "100" } ), DEGREE10_LEVEL_CAP );
	assert.equal( configuredLevelCap( { SRO_LEVEL_CAP: " 100 " } ), DEGREE10_LEVEL_CAP );
	assert.equal( DEGREE10_LEVEL_CAP, 100 );
	assert.notEqual( DEGREE10_LEVEL_CAP, EXPANSION_LEVEL_CAP );
});

test("110 is the expansion cap", () => {
	assert.equal( configuredLevelCap( { SRO_LEVEL_CAP: "110" } ), EXPANSION_LEVEL_CAP );
});

test("any whole level in the curve's range is a max", () => {
	for ( const [value, want] of [ [ "99", 99 ], [ "120", 120 ], [ "140", MAX_LEVEL_MAX ] ] ) {
		assert.equal( configuredLevelCap( { SRO_LEVEL_CAP: value } ), want, value );
		assert.equal( configuredLevelCap( { SRO_MAX_LEVEL: value } ), want, value );
	}
	assert.equal( MAX_LEVEL_MAX, 140 );
});

test("the numeric setting wins over its alias, and the alias speaks alone", () => {
	assert.equal( configuredLevelCap( { SRO_MAX_LEVEL: "120", SRO_LEVEL_CAP: "110" } ), 120 );
	assert.equal( configuredLevelCap( { SRO_MAX_LEVEL: "", SRO_LEVEL_CAP: "100" } ), DEGREE10_LEVEL_CAP );
});

test("a word the server refuses stops the build", () => {
	for ( const value of [ "89", "141", "on", "true", "1", "yes" ] ) {
		assert.throws(
			() => configuredLevelCap( { SRO_LEVEL_CAP: value } ),
			/must be off or a whole level from 90 to 140/,
			value
		);
	}
	assert.throws(
		() => configuredLevelCap( { SRO_MAX_LEVEL: "junk", SRO_LEVEL_CAP: "110" } ),
		/SRO_MAX_LEVEL must be off or a whole level from 90 to 140/
	);
});

test("the degree-10 stop does not switch the expansion on", () => {
	const at100 = withEnv( { SRO_LEVEL_CAP: "100", SRO_CAP110_ITEMS: "on" }, () => cap110ExpansionEnabled() );
	assert.equal( at100, false );
	const at110 = withEnv( { SRO_LEVEL_CAP: "110", SRO_CAP110_ITEMS: "on" }, () => cap110ExpansionEnabled() );
	assert.equal( at110, true );
});

test("the expansion rides the item switch from the Alexandria band up", () => {
	const atBand = withEnv( { SRO_MAX_LEVEL: "105", SRO_CAP110_ITEMS: "on" }, () => cap110ExpansionEnabled() );
	assert.equal( atBand, true );
	const belowBand = withEnv( { SRO_MAX_LEVEL: "104", SRO_CAP110_ITEMS: "on" }, () => cap110ExpansionEnabled() );
	assert.equal( belowBand, false );
	const noItems = withEnv( { SRO_MAX_LEVEL: "140", SRO_CAP110_ITEMS: "off" }, () => cap110ExpansionEnabled() );
	assert.equal( noItems, false );
});

test("the quest chain can show its trap and Blue Berserk before Alexandria", () => {
	assert.equal( BLUE_BERSERK_FIRST_LEVEL, 95 );
	for ( const cap of [ 90, 94, 95, 100, 104, 105, 110 ] ) {
		const env = { SRO_MAX_LEVEL: String( cap ), SRO_CAP110_QUESTS: "on", SRO_CAP110_ITEMS: "off" };
		assert.equal( withEnv( env, blueBerserkVisualsEnabled ), cap >= 95 );
		assert.equal( withEnv( { ...env, SRO_CAP110_QUESTS: "off" }, blueBerserkVisualsEnabled ), false );
	}
});
