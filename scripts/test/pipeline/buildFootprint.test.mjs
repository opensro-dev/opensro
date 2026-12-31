/*
===========================================================================

buildFootprint.test.mjs - the build side may not grow (#5005)

The footprint gate counts what the generated tree and build state keep
beside the served packs, each inode once, finds byte-identical copies that
are not hard links, and fails a rise past the ledger. The doc-commands gate
refuses a documented pnpm command that does not exist.

===========================================================================
*/
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { findDuplicates, measureFootprint, verdict, walkFiles } from "../../checks/check_build_footprint.mjs";
import { checkCommand, findCommands } from "../../checks/check_doc_commands.mjs";
import { isWriter, namesPublishedRoot, readingFiles } from "../../checks/check_published_reads.mjs";
import { shrinkLedger } from "../../checks/ledgerRatchet.mjs";

const KB = 1024;

/*
================
scratchTree

A generated tree with one served pack, a loose copy of a file, a hard link
and a build state cache.
================
*/
function scratchTree( t ) {
	const root = fs.mkdtempSync( path.join( os.tmpdir(), "footprint-" ) );
	t.after( () => fs.rmSync( root, { recursive: true, force: true } ) );
	const generated = path.join( root, ".generated" );
	const state = path.join( root, ".state" );
	const assets = path.join( generated, "client-public", "assets" );
	fs.mkdirSync( path.join( assets, "packs" ), { recursive: true } );
	fs.mkdirSync( path.join( generated, "intermediate" ), { recursive: true } );
	fs.mkdirSync( path.join( state, "cache" ), { recursive: true } );
	fs.writeFileSync( path.join( assets, "packs", "game-001.bin" ), Buffer.alloc( 400 * KB, 1 ) );
	const payload = Buffer.alloc( 100 * KB, 7 );
	fs.writeFileSync( path.join( assets, "loose.bin" ), payload );
	fs.writeFileSync( path.join( generated, "intermediate", "copy.bin" ), payload );
	fs.linkSync( path.join( assets, "loose.bin" ), path.join( assets, "linked.bin" ) );
	fs.writeFileSync( path.join( state, "cache", "memo.json" ), Buffer.alloc( 10 * KB, 2 ) );
	const manifest = {
		groups: [ {
			name: "game",
			load: "startup",
			packs: [ { path: "/assets/packs/game-001.bin", bytes: 400 * KB } ]
		} ]
	};
	return { generatedRoot: generated, stateRoot: state, manifest };
}

test("a hard link counts once and is no duplicate; a byte copy is one", async t => {
	const tree = scratchTree( t );
	const files = await walkFiles( tree.generatedRoot );
	assert.equal( files.filter( file => file.size === 100 * KB ).length, 2 );
	const groups = await findDuplicates( files );
	assert.equal( groups.length, 1 );
	// The linked pair is one inode, reported under whichever name the walk met first.
	const names = groups[0].map( file => path.basename( file.path ) ).sort();
	assert.equal( names[0], "copy.bin" );
	assert.ok( [ "linked.bin", "loose.bin" ].includes( names[1] ), names.join( ", " ) );
});

test("kept bytes exclude the served packs and are read per served byte", async t => {
	const measured = await measureFootprint( scratchTree( t ) );
	assert.equal( measured.served, 400 * KB );
	assert.equal( measured.kept, 210 * KB );
	assert.equal( measured.keptPerServed, 210 / 400 );
	assert.equal( measured.duplicateBytes, 100 * KB );
});

test("a rise past the ledger fails; the same or less holds", () => {
	const ledger = { keptPerServed: 5, duplicateBytes: 1000 };
	assert.deepEqual( verdict( { keptPerServed: 5, duplicateBytes: 1000 }, ledger ), [] );
	assert.deepEqual( verdict( { keptPerServed: 4, duplicateBytes: 10 }, ledger ), [] );
	assert.equal( verdict( { keptPerServed: 5.5, duplicateBytes: 1000 }, ledger ).length, 1 );
	assert.equal( verdict( { keptPerServed: 5, duplicateBytes: 2000 }, ledger ).length, 1 );
});

test("a documented command must name a script or task that exists", () => {
	const packages = {
		byName: new Map( [ [ "@sro/client-next", { "dev:https": "vite" } ] ] ),
		byFolder: new Map( [ [ "", {
			assets: "node scripts/tasks/task.mjs assets",
			task: "node scripts/tasks/task.mjs"
		} ] ] )
	};
	const tasks = new Set( [ "assets:check:served", "assets:refresh:fonts" ] );
	const lookup = ( name, open ) =>
		tasks.has( name ) || (open && [ ...tasks ].some( task => task.startsWith( name + ":" ) ));
	const root = packages.byFolder.get( "" );
	assert.equal( checkCommand( "assets check served", packages, root, lookup ), "" );
	assert.equal( checkCommand( "assets refresh <family>", packages, root, lookup ), "" );
	assert.equal( checkCommand( "task list --kind assets", packages, root, lookup ), "" );
	assert.equal( checkCommand( "--filter @sro/client-next dev:https", packages, root, lookup ), "" );
	assert.equal( checkCommand( "-w assets check served", packages, {}, lookup ), "" );
	assert.match( checkCommand( "assets compact", packages, root, lookup ), /no task "assets:compact"/ );
	assert.match( checkCommand( "dev:https", packages, root, lookup ), /pnpm --filter @sro\/client-next dev:https/ );
	assert.match( checkCommand( "--filter @sro/client-next nope", packages, root, lookup ), /no script "nope"/ );
});

test("only code names a command: inline spans and fenced blocks, not prose", () => {
	const text = [ "pnpm writes through the link", "Run `pnpm assets check served`.", "```", "pnpm task list", "```" ]
		.join(
			"\n"
		);
	assert.deepEqual( findCommands( text ).map( found => found.args.trim() ), [ "assets check served", "task list" ] );
});

test("a reader of the published tree by path is seen; comments and the writers are not", () => {
	// Built from parts so this file does not name the root itself.
	const root = [ "CLIENT", "PUBLIC", "ROOT" ].join( "_" );
	assert.equal( namesPublishedRoot( `const a = readFileSync( path.join( ${root}, "assets", "x.json" ) );` ), true );
	assert.equal( namesPublishedRoot( `// reads ${root} through the owner` ), false );
	assert.equal( namesPublishedRoot( 'const a = readPublishedAssetJsonSync( "/assets/x.json" );' ), false );
	assert.equal( isWriter( "scripts/build/world/buildOutdoorWorldRegionResources.mjs" ), true );
	assert.equal( isWriter( "scripts/lib/publishedAsset.mjs" ), true );
	assert.equal( isWriter( "apps/client-next/tests/runtime/asset-delivery.test.mjs" ), false );
	const option = [ "public", "AssetsRoot" ].join( "" );
	assert.equal( namesPublishedRoot( `resourceGlbOutput( file, { ${option}: scratch } );` ), false );
	assert.equal( namesPublishedRoot( `fs.mkdir( context.${option} );` ), false );
	assert.equal( namesPublishedRoot( `const { ${root}: published } = await import( "./generatedRoot.mjs" );` ), true );
	assert.equal( namesPublishedRoot( `env: { SRO_GENERATED_ROOT: scratch }\nfs.readFileSync( ${root} );` ), false );
});

test("--update only drops published-reader lines and never accepts a new reader", () => {
	assert.deepEqual(
		shrinkLedger(
			[ "scripts/old_reader.mjs", "scripts/fixed_reader.mjs" ],
			[ "scripts/old_reader.mjs", "scripts/new_reader.mjs" ]
		),
		[ "scripts/old_reader.mjs" ]
	);
	assert.deepEqual( shrinkLedger( [], [ "scripts/new_reader.mjs" ] ), [] );
});

test("a tracked file gone from the working tree is skipped by the published-reads gate", () => {
	const read = file => {
		if ( file === "scripts/deleted.mjs" ) {
			throw Object.assign( new Error( `ENOENT: ${file}` ), { code: "ENOENT" } );
		}
		return file === "scripts/b_reader.mjs" ? "readFileSync( path.join( publicAssetsRoot, 'x' ) );" : "";
	};
	assert.deepEqual(
		readingFiles( [ "scripts/deleted.mjs", "scripts/b_reader.mjs" ], read ),
		[ "scripts/b_reader.mjs" ]
	);
});

test("a file the published-reads gate cannot read fails instead of passing as clean", () => {
	const read = file => {
		if ( file === "scripts/unreadable.mjs" ) {
			throw Object.assign( new Error( `EACCES: ${file}` ), { code: "EACCES" } );
		}
		return "";
	};
	assert.throws( () => readingFiles( [ "scripts/unreadable.mjs" ], read ), /EACCES/ );
});

test("readingFiles keeps the files that name the root, sorted", () => {
	const read = file => file === "scripts/b_reader.mjs" ? "readFileSync( path.join( publicAssetsRoot, 'x' ) );" : "";
	assert.deepEqual(
		readingFiles( [ "scripts/z_reader.mjs", "scripts/b_reader.mjs", "scripts/a.mjs" ], read ),
		[ "scripts/b_reader.mjs" ]
	);
});
