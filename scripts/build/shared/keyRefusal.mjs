/*
===========================================================================

keyRefusal.mjs - the one refusal every key builder calls

A cache key must say what was read, never where it was read from or what
release happened to read it. Each key builder used to decide that alone,
and each drifted to a stand-in at least once: an absolute or checkout
path (#5492, #5456), a whole shared table so one new settings row reran
six lanes (#5499), a whole commit, a whole module closure (#5569).

Every builder now composes its parts through refuseKeyPart: a part that
is an absolute path, a commit id, or the digest of a whole shared table
(build-settings.json, the published-ids pin) is refused with the
builder's name, so the next stand-in fails where it is written instead
of silently cold-keying every cache it reaches. refuseSharedTable is the
same refusal for a part still spelled as a file. The Python twin is
scripts/core/key_refusal.py; keep the two in step.

===========================================================================
*/
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// scripts/data beside this module's tree: the two shared tables a key
// must never digest whole (their owners key them by answers and pins).
const SCRIPTS_DATA = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "..", "..", "data" );
// [name shown in the refusal, file] for each shared table.
const SHARED_TABLES = [
	[ "build-settings.json", path.join( SCRIPTS_DATA, "build-settings.json" ) ],
	[ "published-identities.json", path.join( SCRIPTS_DATA, "published-identities.json" ) ]
];
// The separators a composed part joins its tokens with (journal, rows).
const TOKEN_SEPARATOR = /[\0\n|]/;
// A token that opens as an absolute path: a drive, a UNC share, a root.
const ABSOLUTE_PATH = /^([A-Za-z]:[\\/]|\\\\|\/)/;
// A whole token that is a commit id (git spells sha1 as 40 lower hex;
// 64 hex is a sha256 content digest and stays a lawful key part).
const COMMIT_ID = /^[0-9a-f]{40}$/;

// The shared tables' whole digests, read once per process: key parts are
// checked per row on hot paths (the outdoor file-set digest, #625).
let tableDigests;

/*
================
sharedTableDigests

[[table name, sha256 of its whole bytes]] for each shared table a
checkout holds; a table that cannot be read keys nothing and is skipped.
================
*/
function sharedTableDigests() {
	tableDigests ??= SHARED_TABLES.flatMap( ( [name, file] ) => {
		try {
			return [ [ name, createHash( "sha256" ).update( readFileSync( file ) ).digest( "hex" ) ] ];
		} catch {
			return [];
		}
	} );
	return tableDigests;
}

/*
================
refuse

The refusal itself: it names the builder so a build log says whose key
carried the stand-in and what to key instead.
================
*/
function refuse( builder, reason, token ) {
	throw new Error( `${builder}: key part refused - ${reason}: ${JSON.stringify( token )}` );
}

/*
================
refuseToken

One token of a key part against the three stand-ins.
================
*/
function refuseToken( builder, token ) {
	if ( ABSOLUTE_PATH.test( token ) ) {
		refuse( builder, "an absolute path keys where content was read, not what was read", token );
	}
	if ( COMMIT_ID.test( token ) ) {
		refuse( builder, "a commit id keys a whole checkout, not the content read", token );
	}
	for ( const [name, digest] of sharedTableDigests() ) {
		if ( token === digest ) refuse( builder, `the digest of the whole ${name}; key its answers`, token );
	}
}

/*
================
refuseKeyPart

A key part a builder composed, refused when any token of it is an
absolute path, a commit id, or a whole shared table's digest. Parts are
split on the separators the builders join with (NUL, newline, |), so a
stand-in hiding inside a composed part is refused too. Callers pass
their raw part (a lane's computed key, a step's digest, a file-set row),
never a finished key.
================
*/
export function refuseKeyPart( builder, part ) {
	for ( const token of String( part ).split( TOKEN_SEPARATOR ) ) refuseToken( builder, token );
}

/*
================
refuseSharedTable

The whole-table refusal for a part still spelled as a file (a code
closure that would hash one): keying a shared table whole is refused;
its answers are the key (buildSettings.mjs, the published-ids pin).
================
*/
export function refuseSharedTable( builder, file ) {
	const resolved = path.resolve( file );
	for ( const [name, table] of SHARED_TABLES ) {
		if ( resolved === table ) refuse( builder, `the whole ${name} is no key part; key its answers`, file );
	}
}
