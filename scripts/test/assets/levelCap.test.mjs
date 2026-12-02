/*
===========================================================================

levelCap.test.mjs - SRO_LEVEL_CAP is read with the server's own vocabulary

The bake reads the flag exactly as progression.LevelCapFromEnv does
(#4943): the native words keep 90, "100" is the degree-10 stopping level
and not the expansion, "110" is the expansion, and anything else stops
the build with the server's refusal.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import {
	cap110ExpansionEnabled,
	configuredLevelCap,
	DEGREE10_LEVEL_CAP,
	EXPANSION_LEVEL_CAP,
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

test("a word the server refuses stops the build", () => {
	for ( const value of [ "99", "on", "true", "1", "yes" ] ) {
		assert.throws(
			() => configuredLevelCap( { SRO_LEVEL_CAP: value } ),
			/SRO_LEVEL_CAP must be off, 90, 100 or 110/,
			value
		);
	}
});

test("the degree-10 stop does not switch the expansion on", () => {
	const at100 = withEnv( { SRO_LEVEL_CAP: "100", SRO_CAP110_ITEMS: "on" }, () => cap110ExpansionEnabled() );
	assert.equal( at100, false );
	const at110 = withEnv( { SRO_LEVEL_CAP: "110", SRO_CAP110_ITEMS: "on" }, () => cap110ExpansionEnabled() );
	assert.equal( at110, true );
});
