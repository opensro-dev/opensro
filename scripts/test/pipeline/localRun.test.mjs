/*
===========================================================================

localRun.test.mjs - `pnpm local` names its own stops (#3081)

The local runner's three pre-boot behaviours over fixtures, never a
live stack: an authority behind the current schema is copied aside and
upgraded (a refused one is never touched), the doctor compares the
client's startup assets against the published pack manifest, and a
stdin close announces itself. The upgrade tool is Go's and has its own
suite; here the tool is the injected `run` seam over a fixture
authority directory.

The world's home is covered too: a run from a git worktree resolves the
main checkout's world, never a second one of its own, and
SRO_LOCAL_STATE_ROOT names a scratch world instead.

===========================================================================
*/
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
	authorityDirFor,
	authorityIsCurrent,
	bundleIdentityAt,
	readWorldGameDataRecord,
	recordedGameDataRoot,
	sameGameData,
	unpublishedStartupAssets,
	upgradeLocalAuthority
} from "../../local/preboot.mjs";
import { agentOriginsEnvironment, clientPort, stopAnnouncement } from "../../local/run.mjs";
import {
	countWorldCharacters,
	describeWorld,
	LOCAL_WORLD_ROOT_ENV,
	resolveLocalWorldRoot,
	WORLD_UNCOUNTED
} from "../../local/worldRoot.mjs";

// The two verdicts the offline upgrader prints
// (cmd/tools/sro-authority-upgrade), and one refusal.
const VALIDATED_BEHIND = {
	status: 0,
	stdout: "Source authority validated; rerun with -commit to upgrade.",
	stderr: ""
};
const VALIDATED_CURRENT = {
	status: 0,
	stdout: "Authority already in the current format; nothing to upgrade.",
	stderr: ""
};
const REFUSED_NEWER = {
	status: 1,
	stdout: "",
	stderr: "authority upgrade: unsupported schema 42 for the current binary"
};

/*
================
fixtureAuthority

A stand-in authority directory: the store's database file plus one
sibling. The run copies nothing itself: the upgrader keeps the copy.
================
*/
function fixtureAuthority( t ) {
	const root = mkdtempSync( path.join( os.tmpdir(), "sro-local-run-" ) );
	t.after( () => rmSync( root, { recursive: true, force: true } ) );
	const dir = path.join( root, "authority" );
	mkdirSync( dir, { recursive: true } );
	writeFileSync( path.join( dir, "state.db" ), "fixture store" );
	writeFileSync( path.join( dir, "notes.txt" ), "fixture" );
	return { dir, backupsDir: path.join( root, "backups" ) };
}

/*
================
recordingRun

The upgrade tool as the runner drives it: scripted verdicts, recorded
calls.
================
*/
function recordingRun( verdicts ) {
	const calls = [];
	const run = ( tool, args ) => {
		calls.push( args );
		return verdicts[calls.length - 1];
	};
	return { calls, run };
}

/*
================
announcedBackup

The backup path out of the runner's own output, as a reader of the
done-when ("a backup named in the output") sees it.
================
*/
function announcedBackup( lines ) {
	const marker = "the pre-upgrade copy stays at ";
	const line = lines.find( candidate => candidate.includes( marker ) );
	assert.ok( line, `no line names the backup: ${lines.join( " | " )}` );
	return line.split( marker )[1];
}

/*
================
upgraderCopy

The commit verdict the offline upgrader prints after keeping its copy
(cmd/tools/sro-authority-upgrade): the copy's path line first.
================
*/
function upgraderCopy( dir ) {
	return path.join( dir, "state.before-upgrade-1.db" );
}

/*
================
TestAuthorityDirResolution
================
*/
test("the local authority directory resolves like the server's", t => {
	const saved = process.env.SRO_AUTHORITY_STATE_DIR;
	t.after( () => {
		if ( saved === undefined ) delete process.env.SRO_AUTHORITY_STATE_DIR;
		else process.env.SRO_AUTHORITY_STATE_DIR = saved;
	} );
	const settings = { env: new Map() };

	const worldRoot = path.join( os.tmpdir(), "a-world" );

	delete process.env.SRO_AUTHORITY_STATE_DIR;
	assert.equal(
		authorityDirFor( settings, "global-official", worldRoot ),
		path.join( worldRoot, "shards", "global-official", "authority" )
	);

	process.env.SRO_AUTHORITY_STATE_DIR = path.join( os.tmpdir(), "from-process" );
	assert.equal(
		authorityDirFor( settings, "global-official", worldRoot ),
		path.join( os.tmpdir(), "from-process" )
	);

	settings.env.set( "SRO_AUTHORITY_STATE_DIR", path.join( os.tmpdir(), "from-settings" ) );
	assert.equal(
		authorityDirFor( settings, "global-official", worldRoot ),
		path.join( os.tmpdir(), "from-settings" )
	);
});

/*
================
TestWorldRootIsTheMainCheckouts

The regression this owner exists for: a linked worktree resolves the
main checkout's world, so a run from it finds the same characters.
================
*/
test("a worktree resolves the main checkout's world, not one of its own", t => {
	const root = mkdtempSync( path.join( os.tmpdir(), "sro-world-root-" ) );
	t.after( () => rmSync( root, { recursive: true, force: true } ) );
	const main = path.join( root, "main" );
	const worktree = path.join( root, "worktrees", "feature" );
	mkdirSync( path.join( main, ".git", "worktrees", "feature" ), { recursive: true } );
	mkdirSync( worktree, { recursive: true } );
	writeFileSync(
		path.join( worktree, ".git" ),
		`gitdir: ${path.join( main, ".git", "worktrees", "feature" )}
`
	);

	const expected = path.join( main, "apps", "server", ".state" );
	assert.equal( resolveLocalWorldRoot( main, {} ), expected );
	assert.equal( resolveLocalWorldRoot( worktree, {} ), expected );
});

/*
================
TestWorldRootOverride
================
*/
test("SRO_LOCAL_STATE_ROOT names a scratch world, and only an absolute one", () => {
	const scratch = path.join( os.tmpdir(), "scratch-world" );
	assert.equal( resolveLocalWorldRoot( os.tmpdir(), { [LOCAL_WORLD_ROOT_ENV]: ` ${scratch} ` } ), scratch );
	assert.throws(
		() => resolveLocalWorldRoot( os.tmpdir(), { [LOCAL_WORLD_ROOT_ENV]: "relative/world" } ),
		/must be an absolute path/
	);
});

/*
================
TestWorldLine

The line a run prints about its world says an empty or missing one in
words, and marks a world another checkout owns.
================
*/
test("the world line names an empty world and a shared one", async t => {
	const root = mkdtempSync( path.join( os.tmpdir(), "sro-world-line-" ) );
	t.after( () => rmSync( root, { recursive: true, force: true } ) );
	assert.equal( await countWorldCharacters( path.join( root, "no-authority" ) ), null );
	// A store that exists but cannot be counted is never called "no world".
	const unreadable = path.join( root, "unreadable" );
	mkdirSync( unreadable );
	writeFileSync( path.join( unreadable, "state.db" ), "not a database" );
	assert.equal( await countWorldCharacters( unreadable ), WORLD_UNCOUNTED );

	const own = path.join( root, ".state" );
	assert.equal( describeWorld( own, own, 4 ), `Local world: ${own} - 4 characters` );
	assert.equal( describeWorld( own, own, 1 ), `Local world: ${own} - 1 character` );
	assert.match( describeWorld( own, own, 0 ), /0 characters: an empty world$/ );
	assert.match( describeWorld( own, own, null ), /no world yet: a new, empty one is created now$/ );
	assert.match(
		describeWorld( own, own, WORLD_UNCOUNTED ),
		/an existing world \(its characters were not counted\)$/
	);
	assert.match(
		describeWorld( own, path.join( root, "other" ), 4 ),
		/\(shared, not this checkout's\) - 4 characters$/
	);
});

/*
================
TestAuthorityUpgradeCopiesAsideThenCommits
================
*/
test("a behind authority is upgraded and the upgrader's own copy is named, with no folder copy", t => {
	const { dir, backupsDir } = fixtureAuthority( t );
	const copy = upgraderCopy( dir );
	const { calls, run } = recordingRun( [
		VALIDATED_BEHIND,
		{
			status: 0,
			stdout: `Upgrade backup path: ${copy}
Authority upgraded to the current format and validated.`,
			stderr: ""
		}
	] );
	const lines = [];
	const outcome = upgradeLocalAuthority( { dir, tool: "tool", run, log: line => lines.push( line ) } );

	assert.equal( outcome, "upgraded" );
	assert.deepEqual( calls.map( args => args.slice( 1 ) ), [
		[ dir ],
		[ dir, "-commit" ]
	] );
	assert.equal( announcedBackup( lines ), copy );
	assert.ok( !existsSync( backupsDir ), "the run made a copy of its own" );
});

/*
================
TestAuthorityUpgradeLeavesCurrentAlone
================
*/
test("a current authority is validated and left alone", t => {
	const { dir, backupsDir } = fixtureAuthority( t );
	const { calls, run } = recordingRun( [ VALIDATED_CURRENT ] );
	const outcome = upgradeLocalAuthority( { dir, tool: "tool", run, log: () => {} } );

	assert.equal( outcome, "current" );
	assert.equal( calls.length, 1 );
	assert.ok( !existsSync( backupsDir ) );
});

/*
================
TestAuthorityUpgradeNeverTouchesRefused
================
*/
test("a schema the upgrader refuses (newer than the binary) is never touched", t => {
	const { dir, backupsDir } = fixtureAuthority( t );
	const { calls, run } = recordingRun( [ REFUSED_NEWER ] );
	assert.throws(
		() => upgradeLocalAuthority( { dir, tool: "tool", run, log: () => {} } ),
		/unsupported schema 42/
	);
	assert.equal( calls.length, 1 );
	assert.ok( !existsSync( backupsDir ) );
});

/*
================
TestAuthorityUpgradeCommitFailureKeepsBackup
================
*/
test("a failed commit stops the run and names the surviving backup", t => {
	const { dir } = fixtureAuthority( t );
	const copy = upgraderCopy( dir );
	const { run } = recordingRun( [
		VALIDATED_BEHIND,
		{ status: 1, stdout: `Upgrade backup path: ${copy}`, stderr: "authority upgrade: commit failed" },
		VALIDATED_BEHIND,
		{ status: 1, stdout: "", stderr: "authority upgrade: store is locked" }
	] );
	const failure = attempt => {
		try {
			upgradeLocalAuthority( { dir, tool: "tool", run, log: () => {} } );
		} catch ( error ) {
			return error;
		}
		assert.fail( `expected the ${attempt} failed commit to stop the run` );
	};
	const late = failure( "late" );
	assert.ok( late.message.includes( "commit failed" ), late.message );
	assert.ok( late.message.includes( `the pre-upgrade copy stays at ${copy}` ), late.message );
	// Refused before any write: no copy exists, and nothing was changed.
	const early = failure( "early" );
	assert.ok( early.message.includes( "store is locked" ), early.message );
	assert.ok( early.message.includes( "nothing was changed" ), early.message );
});

/*
================
TestAuthorityUpgradeSkipsAbsent
================
*/
test("no authority yet: nothing to validate, nothing built", t => {
	const { calls, run } = recordingRun( [] );
	const outcome = upgradeLocalAuthority( {
		dir: path.join( os.tmpdir(), "sro-local-run-no-such-authority" ),
		tool: "tool",
		run,
		log: () => {}
	} );
	assert.equal( outcome, "absent" );
	assert.equal( calls.length, 0 );
});

/*
================
TestAuthorityCurrentPhrase
================
*/
test("the current verdict is the upgrader's own sentence", () => {
	assert.ok( authorityIsCurrent( VALIDATED_CURRENT.stdout ) );
	assert.ok( !authorityIsCurrent( VALIDATED_BEHIND.stdout ) );
});

/*
================
fixturePublicRoot

A minimal built client tree: the loose files exist; the published
manifest says what the packs hold. A null list publishes no manifest.
================
*/
function fixturePublicRoot( t, publishedPaths ) {
	const root = mkdtempSync( path.join( os.tmpdir(), "sro-local-public-" ) );
	t.after( () => rmSync( root, { recursive: true, force: true } ) );
	const publicRoot = path.join( root, "client-public" );
	// The sweep roots the pack collector stats even when empty (the real
	// tree always has them; runtimeTextAssets.test.mjs creates the same).
	for ( const directory of [ "char/vat", "npc/vat", "anim", "audio", "textdata", "config" ] ) {
		mkdirSync( path.join( publicRoot, "assets", directory ), { recursive: true } );
	}
	for (
		const relative of [
			"assets/data/event-interface.json",
			"assets/data/skillData.json",
			"assets/models/m.glb"
		]
	) {
		mkdirSync( path.dirname( path.join( publicRoot, relative ) ), { recursive: true } );
		writeFileSync( path.join( publicRoot, relative ), "{}" );
	}
	if ( publishedPaths !== null ) {
		mkdirSync( path.join( publicRoot, "assets", "packs" ), { recursive: true } );
		writeFileSync(
			path.join( publicRoot, "assets", "packs", "manifest.json" ),
			JSON.stringify( { assets: publishedPaths.map( assetPath => ({ path: assetPath }) ) } )
		);
	}
	return publicRoot;
}

/*
================
TestDoctorNamesMissingStartupPath
================
*/
test("a manifest lacking a HUD startup path names it and the publish command", async t => {
	const publicRoot = fixturePublicRoot( t, [ "/assets/data/skillData.json", "/assets/models/m.glb" ] );
	const problem = await unpublishedStartupAssets( publicRoot );
	assert.ok( problem !== null, "expected the stale manifest to be named a problem" );
	assert.ok( problem.includes( "/assets/data/event-interface.json" ), problem );
	assert.ok( problem.includes( "pnpm assets build full" ), problem );
	assert.ok( !problem.includes( "m.glb" ), `lazy assets are not the doctor's business: ${problem}` );
});

/*
================
TestDoctorAcceptsPublishedStartupSet
================
*/
test("a manifest holding the startup set (one as its .json.gz pack entry) passes", async t => {
	const publicRoot = fixturePublicRoot( t, [
		"/assets/data/event-interface.json.gz",
		"/assets/data/skillData.json",
		"/assets/models/m.glb"
	] );
	assert.equal( await unpublishedStartupAssets( publicRoot ), null );
});

/*
================
TestDoctorAcceptsPublishedOnlyTree

A release staging holds only the packs and their manifest (no loose
build output): nothing there can be unpublished (#5087).
================
*/
test("a tree holding only the published packs passes", async t => {
	const publicRoot = mkdtempSync( path.join( os.tmpdir(), "published-only-" ) );
	t.after( () => rmSync( publicRoot, { recursive: true, force: true } ) );
	mkdirSync( path.join( publicRoot, "assets", "packs" ), { recursive: true } );
	writeFileSync(
		path.join( publicRoot, "assets", "packs", "manifest.json" ),
		JSON.stringify( { assets: [ { path: "/assets/data/event-interface.json" } ] } )
	);
	assert.equal( await unpublishedStartupAssets( publicRoot ), null );
});

/*
================
TestDoctorNamesMissingManifest
================
*/
test("no published manifest yet names the publish command", async t => {
	const publicRoot = fixturePublicRoot( t, null );
	const problem = await unpublishedStartupAssets( publicRoot );
	assert.ok( problem !== null && problem.includes( "pnpm assets build full" ), problem ?? "no problem" );
});

/*
================
TestStopAnnouncement
================
*/
test("a stdin close announces itself; a console stop does not", () => {
	assert.equal(
		stopAnnouncement( "stdin" ),
		"stdin closed: stopping (start with a terminal, or keep stdin open)"
	);
	assert.equal( stopAnnouncement( "console" ), "stopping..." );
});

/*
================
localSettings

The runner's settings shape for a local.env holding these lines.
================
*/
function localSettings( local = {}, env = {} ) {
	return { local: new Map( Object.entries( local ) ), env: new Map( Object.entries( env ) ) };
}

/*
================
withoutOriginsEnvironment

Runs body with SRO_AGENT_ALLOWED_ORIGINS unset in this process, so the
shell the test runs from cannot decide it.
================
*/
function withoutOriginsEnvironment( t, body ) {
	const saved = process.env.SRO_AGENT_ALLOWED_ORIGINS;
	delete process.env.SRO_AGENT_ALLOWED_ORIGINS;
	t.after( () => {
		if ( saved !== undefined ) {
			process.env.SRO_AGENT_ALLOWED_ORIGINS = saved;
		}
	} );
	body();
}

/*
================
TestClientPort
================
*/
test("the client port is 5180 unless local.env names another, and only a real port", () => {
	assert.equal( clientPort( localSettings() ), 5180 );
	assert.equal( clientPort( localSettings( { LOCAL_CLIENT_PORT: "5190" } ) ), 5190 );
	for ( const bad of [ "80", "70000", "51x0", "" ] ) {
		assert.throws( () => clientPort( localSettings( { LOCAL_CLIENT_PORT: bad } ) ), /LOCAL_CLIENT_PORT/ );
	}
});

/*
================
TestAgentOrigins
================
*/
test("the Agent admits the client's port only when it moved, and a named list wins", t => {
	withoutOriginsEnvironment( t, () => {
		assert.deepEqual( agentOriginsEnvironment( localSettings(), 5180 ), {} );
		assert.deepEqual( agentOriginsEnvironment( localSettings(), 5190 ), {
			SRO_AGENT_ALLOWED_ORIGINS: "http://127.0.0.1:5190,http://localhost:5190"
		} );
		const named = localSettings( {}, { SRO_AGENT_ALLOWED_ORIGINS: "https://example.test" } );
		assert.deepEqual( agentOriginsEnvironment( named, 5190 ), {
			SRO_AGENT_ALLOWED_ORIGINS: "https://example.test"
		} );
	} );
});

// The bundle identities the world-record fixtures move between: the
// default tree's, and a variant's over other data.
const retailBundle = { dataVersion: "1.150-retail", imports: [], contentDigest: `sha256:${"a".repeat( 64 )}` };
const variantBundle = {
	dataVersion: "1.150-variant",
	imports: [ "variant-fortresses" ],
	contentDigest: `sha256:${"b".repeat( 64 )}`
};

// An authority over a fixture state.db holding the server's meta
// table; record (the gameDataBundle JSON) rides it, or none.
async function fixtureWorld( t, record ) {
	const root = mkdtempSync( path.join( os.tmpdir(), "sro-world-bundle-" ) );
	t.after( () => rmSync( root, { recursive: true, force: true } ) );
	const authorityDir = path.join( root, "authority" );
	mkdirSync( authorityDir, { recursive: true } );
	if ( record !== undefined ) {
		const { DatabaseSync } = await import( "node:sqlite" );
		const store = new DatabaseSync( path.join( authorityDir, "state.db" ) );
		store.exec( "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID" );
		if ( record !== null ) {
			store.prepare( "INSERT INTO meta (key, value) VALUES ('gameDataBundle', ?)" ).run(
				JSON.stringify( record )
			);
		}
		store.close();
	}
	return { root, authorityDir };
}

// A fixture bundle tree: a manifest naming identity, nothing else.
function fixtureBundle( t, root, name, identity ) {
	const dir = path.join( root, name );
	mkdirSync( dir, { recursive: true } );
	writeFileSync( path.join( dir, "manifest.json" ), JSON.stringify( identity ) );
	return dir;
}

// The runner's settings over a fixture authority (localSettings in
// this file builds the run shapes; these name the authority directly,
// as a settings file naming SRO_AUTHORITY_STATE_DIR does).
function bundleSettings( authorityDir, extra = [] ) {
	return { local: new Map(), env: new Map( [ [ "SRO_AUTHORITY_STATE_DIR", authorityDir ], ...extra ] ) };
}

/*
================
TestWorldGameDataRecord

The world's record is read out of its own store: absent store,
absent key and unreadable bytes all answer null (never a guess),
and a recorded bundle round-trips.
================
*/
test("the world game-data record is read, and never guessed", async t => {
	const bare = await fixtureWorld( t, undefined );
	assert.equal( await readWorldGameDataRecord( bare.authorityDir ), null );
	const keyless = await fixtureWorld( t, null );
	assert.equal( await readWorldGameDataRecord( keyless.authorityDir ), null );

	const unreadable = path.join( keyless.root, "unreadable" );
	mkdirSync( unreadable );
	writeFileSync( path.join( unreadable, "state.db" ), "not a database" );
	assert.equal( await readWorldGameDataRecord( unreadable ), null );

	const { authorityDir } = await fixtureWorld( t, { ...variantBundle, bundleRoot: "/data/variant" } );
	const record = await readWorldGameDataRecord( authorityDir );
	assert.equal( record.dataVersion, variantBundle.dataVersion );
	assert.deepEqual( record.imports, variantBundle.imports );
	assert.equal( record.bundleRoot, "/data/variant" );
});

/*
================
TestRecordedGameDataRoot

The resolution the GameWorld's root comes from: nothing recorded,
nothing chosen (null); the recorded tree wins over an equally
matching default; a moved tree falls back to the default; a bundle
that is gone refuses by name; an operator's named root always wins.
================
*/
test("the recorded bundle chooses the data root, the default only stands by", async t => {
	const fresh = await fixtureWorld( t, undefined );
	assert.equal( await recordedGameDataRoot( bundleSettings( fresh.authorityDir ), "shard" ), null );

	const { root, authorityDir } = await fixtureWorld( t, null );
	const recorded = fixtureBundle( t, root, "recorded", variantBundle );
	const fallback = fixtureBundle( t, root, "fallback", variantBundle );
	const record = { ...variantBundle, bundleRoot: recorded };
	const { DatabaseSync } = await import( "node:sqlite" );
	const store = new DatabaseSync( path.join( authorityDir, "state.db" ) );
	store.prepare( "INSERT INTO meta (key, value) VALUES ('gameDataBundle', ?)" ).run( JSON.stringify( record ) );
	store.close();

	const settings = bundleSettings( authorityDir );
	assert.equal( await recordedGameDataRoot( settings, "shard", { env: {}, defaultRoot: fallback } ), recorded );

	// The recorded tree is gone; the default carries the same data.
	record.bundleRoot = path.join( root, "gone" );
	const moved = new DatabaseSync( path.join( authorityDir, "state.db" ) );
	moved.prepare( "UPDATE meta SET value = ? WHERE key = 'gameDataBundle'" ).run( JSON.stringify( record ) );
	moved.close();
	assert.equal( await recordedGameDataRoot( settings, "shard", { env: {}, defaultRoot: fallback } ), fallback );

	// Nowhere carries the recorded data: a refusal names the bundle.
	writeFileSync( path.join( fallback, "manifest.json" ), JSON.stringify( retailBundle ) );
	await assert.rejects(
		recordedGameDataRoot( settings, "shard", { env: {}, defaultRoot: fallback } ),
		error =>
			error.message.includes( variantBundle.dataVersion ) &&
			error.message.includes( "variant-fortresses" ) &&
			error.message.includes( "sha256:bbbbbbbbbbbb..." ) &&
			error.message.includes( authorityDir )
	);

	// An operator's named root resolves nothing here: it wins, and
	// the GameWorld's own bind is the backstop.
	const named = bundleSettings( authorityDir, [ [ "SRO_SERVER_GAME_DATA_ROOT", fallback ] ] );
	assert.equal( await recordedGameDataRoot( named, "shard", { defaultRoot: recorded } ), null );
});

/*
================
TestSameGameData

Identity comparison: the import list is a set, and any real change
(a moved digest) is other data.
================
*/
test("bundle identities compare as the server compares them", () => {
	const left = { dataVersion: "v", imports: [ "a", "b" ], contentDigest: "sha256:x" };
	assert.equal( sameGameData( left, { dataVersion: "v", imports: [ "b", "a" ], contentDigest: "sha256:x" } ), true );
	assert.equal( sameGameData( left, { dataVersion: "v", imports: [ "a" ], contentDigest: "sha256:x" } ), false );
	assert.equal( sameGameData( left, { dataVersion: "v", imports: [ "a", "b" ], contentDigest: "sha256:y" } ), false );
	assert.equal( bundleIdentityAt( os.tmpdir() ), null );
});
