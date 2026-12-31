/*
===========================================================================

gameRootJoins.test.mjs - the game-reads gate and what it refuses

A join on a game root reads game files by path, around the game tree
that records the read under its entry name (check_game_reads.mjs,
#5299). The join shapes in JS and Python are refused; mentions of a
root, reads through the tree and prose are not.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import { isOwner, joiningFiles, joinsGameRoot } from "../../checks/check_game_reads.mjs";
import { shrinkLedger } from "../../checks/ledgerRatchet.mjs";

/*
================
refused

Whether one line of code joins a game root in the named file, judged by
the file's spelling.
================
*/
function refused( line, file = "scripts/build/some_step.mjs" ) {
	return joinsGameRoot( line + "\n", file );
}

test("a JS join on a game root is refused", () => {
	const raw = [
		'const bytes = fs.readFileSync( path.join( gameRoot, "Media", "x.txt" ) );',
		"const folder = path.join( extractedRoot, MUSIC_FOLDER );",
		'if ( fs.existsSync( path.join( vsroRoot, "itemtypenumber.txt" ) ) ) {',
		'const here = path.resolve( nativeRoot, "Data" );',
		'const joined = join( gameRoot, "Particles.pk2" );'
	];
	for ( const line of raw ) assert.equal( refused( line ), true, line );
});

test("a Python join on a game root is refused", () => {
	const file = "scripts/content/some_import.py";
	const raw = [
		'handle = open(Path(vsro_root) / "Media.pk2", "rb")',
		'target = game_root / "Media" / "x.txt"',
		'target = os.path.join(extracted_root, "Media")',
		'target = native_root.joinpath("Data", "x.txt")'
	];
	for ( const line of raw ) assert.equal( refused( line, file ), true, line );
});

test("tree reads, root mentions and prose pass", () => {
	const fine = [
		[ 'const bytes = buildGameTree().read( "Media/x.txt" );', "scripts/build/some_step.mjs" ],
		[ "const tree = createGameTree( { archiveRoot: gameRoot } );", "scripts/build/some_step.mjs" ],
		[ "// path.join( gameRoot, ... ) was the old way", "scripts/build/some_step.mjs" ],
		[ 'data = game_tree.read("Media/x.txt")', "scripts/content/some_import.py" ],
		[ '# open(Path(vsro_root) / "Media.pk2") was the old way', "scripts/content/some_import.py" ],
		[ '"""Never join Path(vsro_root) / "Media.pk2" here."""', "scripts/content/some_import.py" ]
	];
	for ( const [line, file] of fine ) assert.equal( refused( line, file ), false, line );
});

test("the roots' owners and the gate itself are exempt", () => {
	const owners = [
		"scripts/build/world/paths.mjs",
		"scripts/lib/gameTree.mjs",
		"scripts/core/game_tree.py",
		"scripts/checks/check_game_reads.mjs"
	];
	for ( const file of owners ) assert.equal( isOwner( file ), true, file );
	assert.equal( isOwner( "scripts/build/world/io.mjs" ), false );
});

test("--update only drops lines and never accepts a new joiner", () => {
	assert.deepEqual(
		shrinkLedger(
			[ "scripts/build/old.mjs", "scripts/build/fixed.mjs" ],
			[ "scripts/build/old.mjs", "scripts/build/new.mjs" ]
		),
		[ "scripts/build/old.mjs" ]
	);
});

test("--update on a missing or empty ledger accepts nothing", () => {
	assert.deepEqual( shrinkLedger( [], [ "scripts/build/new.mjs" ] ), [] );
});

test("a tracked file gone from the working tree is skipped", () => {
	const read = file => {
		if ( file === "scripts/build/deleted.mjs" ) {
			throw Object.assign( new Error( `ENOENT: ${file}` ), { code: "ENOENT" } );
		}
		return file === "scripts/build/joins.mjs" ? 'path.join( gameRoot, "x" )' : "";
	};
	assert.deepEqual(
		joiningFiles( [ "scripts/build/deleted.mjs", "scripts/build/joins.mjs" ], read ),
		[ "scripts/build/joins.mjs" ]
	);
});

test("a file the gate cannot read fails instead of passing as clean", () => {
	const read = file => {
		if ( file === "scripts/build/unreadable.mjs" ) {
			throw Object.assign( new Error( `EACCES: ${file}` ), { code: "EACCES" } );
		}
		return "";
	};
	assert.throws( () => joiningFiles( [ "scripts/build/unreadable.mjs" ], read ), /EACCES/ );
});

test("joiningFiles keeps the files that join, sorted", () => {
	const read = file => file === "scripts/build/b.mjs" ? 'path.join( gameRoot, "x" )' : "";
	assert.deepEqual(
		joiningFiles( [ "scripts/build/z.mjs", "scripts/build/b.mjs", "scripts/build/a.mjs" ], read ),
		[ "scripts/build/b.mjs" ]
	);
});
