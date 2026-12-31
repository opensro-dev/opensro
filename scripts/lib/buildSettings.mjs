/*
===========================================================================

buildSettings.mjs - the build's settings, as Node reads them

The one resolver is scripts/core/build_env.py: the shard registry's rows,
the build-only rows (scripts/data/build-settings.json), each row's
trimmed value or default, each shard switch's deployed word, and the
answer every read keys by. This module asks it once per distinct set of
settings variables (buildSettings) and keeps no second copy of the
rules: the bake once read an unset switch as off while the shard read
its Default on (#2024), and two copies of the registry regex could
drift the same way.

Every read is heard where it is keyed (heardSettings.mjs): the action or
lane reading it, and a hearing parent when this process is its child.

A name with no row is refused where it is read, naming it: a setting no
row declares would key nothing, or every lane, by accident. The digest
of every answer and the files they came from are the resolver's too
(settingsDigest, describeSettings).

===========================================================================
*/
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { BUILD_ROWS, resolvedSettings } from "./settingsResolution.mjs";
import { hearSetting } from "./heardSettings.mjs";

// How much of the settings digest a build's line shows (build_env.DIGEST_SHOWN).
const DIGEST_SHOWN = 12;
// The kinds of read (build_env.SETTING_READ, DEPLOYED_READ).
const SETTING_KIND = "flag";
const DEPLOYED_KIND = "deployed";
// The table's block of variables that steer how the build runs (build_env.RUN_BLOCK).
const RUN_BLOCK = "run";
const SWITCH_ON = [ "1", "on", "true" ];
const SWITCH_OFF = [ "0", "off", "false" ];

// The three settings documents by their repository tail: the shard
// profile and registry under apps/server (SERVER_FILES) and the
// build-only table (BUILD_ROWS). A step depends on the settings it
// reads BY NAME (environmentKey: the whole table as a key reran every
// lane, #5638), so no key ever names these files; a record written
// before the stamps ran untracked may still carry one by path (#5569).
const SETTINGS_DOCUMENT_TAILS = [
	[ "apps", "server", "config", "shard-settings.json" ],
	[ "apps", "server", "internal", "config", "shardsettings", "shardsettings.go" ],
	[ "scripts", "data", "build-settings.json" ]
];

/*
================
isSettingsDocument

Whether a file is one of the three settings documents, by the
repository tail of its path (the checkout it was read from does not
matter). Readers that held such a path as a dependency drop it: a
settings dependency is a row's value, never the table's bytes.
================
*/
export function isSettingsDocument( file ) {
	const segments = String( file ).split( /[\\/]/ );
	return SETTINGS_DOCUMENT_TAILS.some( ( tail ) =>
		tail.every( ( segment, index ) => segments[segments.length - tail.length + index] === segment )
	);
}

/*
================
buildSettings

The settings document of env: build_env.py's resolution of it, once
per distinct set of SRO_* values in this process.
================
*/
export function buildSettings( env = process.env ) {
	return resolvedSettings( env, null );
}

/*
================
setting

A setting's value: its trimmed variable, else its default; "" for an
unnamed source. Heard as "flag NAME".
================
*/
export function setting( name, env = process.env ) {
	const document = resolvedSettings( env, SETTING_KIND + " " + name );
	if ( !(name in document.values) ) throw refusal( name );
	hearSetting( `${SETTING_KIND} ${name}` );
	return document.values[name];
}

/*
================
switchOn

Whether a switch is on for this build: its value, else its default.
================
*/
export function switchOn( name, env = process.env ) {
	return switchWord( name, setting( name, env ) );
}

/*
================
deployedSwitchOn

Whether the deployed shard has a switch on: its value, else the
deployed profile's, else the registry's Default (#2024). Heard as
"deployed NAME".
================
*/
export function deployedSwitchOn( name, env = process.env ) {
	return switchWord( name, deployedWord( name, env ) );
}

/*
================
deployedWord

A shard switch's deployed word as the server reads it: its value, else
the deployed profile's, else the registry's Default (#2024). For a
switch whose Go reader takes words of its own (shardSwitch.mjs). Heard
as "deployed NAME".
================
*/
export function deployedWord( name, env = process.env ) {
	const document = resolvedSettings( env, DEPLOYED_KIND + " " + name );
	if ( !(name in document.deployed) ) throw refusal( name );
	hearSetting( `${DEPLOYED_KIND} ${name}` );
	return document.deployed[name];
}

/*
================
readAnswer

What one heard read ("flag NAME", "deployed NAME") answers in env's
document: its key. null for a read no row answers.
================
*/
export function readAnswer( read, env = process.env ) {
	return resolvedSettings( env, read ).answers[read] ?? null;
}

/*
================
settingsDigest

The sha256 of every answer in env's document (build_env.answers_digest):
the key of a scope that started what it cannot hear (an opaque lane,
laneMemo.mjs), which may have read any setting.
================
*/
export function settingsDigest( env = process.env ) {
	return buildSettings( env ).digest;
}

/*
================
answerDigests

Every read's answer in env's document as a sha256, by read ("flag
SRO_X", "deployed SRO_X"), sorted: the settings part of a key that must
name which setting moved (the resource fingerprint, the client test
cache). Digests only, so a value set beside a secret never reaches a
record.
================
*/
export function answerDigests( env = process.env ) {
	const answers = buildSettings( env ).answers;
	return Object.fromEntries(
		Object.keys( answers ).sort().map(
			read => [ read, createHash( "sha256" ).update( answers[read] ).digest( "hex" ) ]
		)
	);
}

/*
================
describeSettings

A build's one line about its settings (build_env.describe): how many
rows, the digest a moved answer moves, and the files they came from.
================
*/
export function describeSettings( env = process.env ) {
	const { values, deployed, digest, files } = buildSettings( env );
	const rows = Object.keys( values ).length, shard = Object.keys( deployed ).length;
	return `settings: ${rows} rows (${shard} shard, ${rows - shard} build-only), ` +
		`digest ${digest.slice( 0, DIGEST_SHOWN )}; registry ${files.registry}, ` +
		`profile ${files.profile}, table ${files.table}`;
}

/*
================
switchWord

A switch word as a boolean, or refused (build_env.switch_word).
================
*/
function switchWord( name, word ) {
	const folded = String( word ).trim().toLowerCase();
	if ( SWITCH_ON.includes( folded ) ) return true;
	if ( SWITCH_OFF.includes( folded ) ) return false;
	throw new Error( `${name} must be one of ${[ ...SWITCH_ON, ...SWITCH_OFF ].join( ", " )} or unset, not ${word}` );
}

/*
================
refusal
================
*/
function refusal( name ) {
	const run = JSON.parse( readFileSync( BUILD_ROWS, "utf8" ) )[RUN_BLOCK] ?? {};
	if ( name in run ) {
		return new Error(
			`${name} steers how the build runs and keys nothing (build-settings.json "${RUN_BLOCK}"): ` +
				"read it where it is used, not through the settings reader"
		);
	}
	return new Error(
		`${name} is no setting: add its row to scripts/data/build-settings.json (or apps/server shardsettings.go)`
	);
}
