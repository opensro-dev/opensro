/*
===========================================================================

codeStamp.test.mjs - a reuse stamp follows the code that fills the cache

The stamp must change when any file the entry can run changes bytes: a
module in its import closure, a Python file a module names however the path
is assembled, a repository module that Python file imports, or a Node
script that Python file runs. Prose in
comments is ignored, and a Python name the stamp cannot resolve is an error
rather than a silent gap.

exportsCodeHash keys a cache by the functions its bytes come from: the
pass around them (its records, claims and the Python only it names) may
change without moving the hash, and anything those functions reach moves
it.

===========================================================================
*/
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const temporaryRoot = await mkdtemp( path.join( os.tmpdir(), "sro-code-stamp-" ) );
process.env.SRO_GENERATED_ROOT = path.join( temporaryRoot, "generated" );
const {
	codeClosure,
	codeHash,
	exportsCodeHash,
	exportsReach,
	invalidateStamp,
	moduleClosure,
	stampIsCurrent,
	writeStamp
} = await import( "../../build/shared/codeStamp.mjs" );

test.after( () => rm( temporaryRoot, { recursive: true, force: true } ) );

/*
================
writeRepository

A small repository: an entry module imports a helper (static and dynamic);
the helper names one Python file beside it and one by path.join pieces in
another root; that script imports a module from scripts/ through sys.path,
and the Python helper runs a Node script by name and reads a JSON file
beside it and one by its path under scripts/. Comments name files that do not exist, and a JSON file named but
not beside the module is input, not code.
================
*/
async function writeRepository( root ) {
	const files = {
		"scripts/build/entry.mjs": [
			'// see "./missing.mjs" and "gone.py" for history',
			'/* import "./also-missing.mjs" */',
			'import { helper } from "./lib/helper.mjs";',
			'const late = await import( "./lib/late.mjs" );',
			"export const value = helper + late.value;"
		].join( "\n" ),
		"scripts/build/lib/helper.mjs": [
			'export const encoder = new URL( "encode.py", import.meta.url );',
			'export const helper = [ "apps", "client-next", "tools", "project.py" ].join( "/" );'
		].join( "\n" ),
		"scripts/build/lib/late.mjs": "export const value = 2;\n",
		"scripts/build/lib/encode.py": [
			"import os",
			"# node gone.mjs once did this",
			'AUDIT = ["node", os.path.join("scripts", "analysis", "audit.mjs")]',
			'PINS = "pins.json"',
			'TEXTS = "build/shared/texts.json"',
			'OUTPUT = "report.json"'
		].join( "\n" ),
		"scripts/build/lib/pins.json": "{}\n",
		"scripts/build/shared/texts.json": "{}\n",
		"scripts/report.json": "{}\n",
		"scripts/analysis/audit.mjs": 'import { rule } from "./rule.mjs";\nconsole.log( rule );\n',
		"scripts/analysis/rule.mjs": "export const rule = 1;\n",
		"apps/client-next/tools/project.py": "import sys\nfrom paths import ROOT\nprint(ROOT)\n",
		"scripts/paths.py": "ROOT = 1\n"
	};
	for ( const [name, text] of Object.entries( files ) ) {
		await mkdir( path.dirname( path.join( root, name ) ), { recursive: true } );
		await writeFile( path.join( root, name ), text );
	}
}

test("the closure covers imports, named Python files and the modules they import, not comments", async () => {
	const root = path.join( temporaryRoot, "closure" );
	await writeRepository( root );
	const closure = await codeClosure( path.join( root, "scripts/build/entry.mjs" ), root );
	assert.deepEqual(
		closure.map( ( file ) => path.relative( root, file ).split( path.sep ).join( "/" ) ).sort(),
		[
			"apps/client-next/tools/project.py",
			"scripts/analysis/audit.mjs",
			"scripts/analysis/rule.mjs",
			"scripts/build/entry.mjs",
			"scripts/build/lib/encode.py",
			"scripts/build/lib/helper.mjs",
			"scripts/build/lib/late.mjs",
			"scripts/build/lib/pins.json",
			"scripts/build/shared/texts.json",
			"scripts/paths.py"
		]
	);
});

test("a byte change in a Python file the entry can run changes the hash", async () => {
	const root = path.join( temporaryRoot, "hash" );
	await writeRepository( root );
	const entryUrl = pathToFileURL( path.join( root, "scripts/build/entry.mjs" ) ).href;
	const before = await codeHash( entryUrl, root );
	assert.equal( await codeHash( entryUrl, root ), before );
	await writeFile( path.join( root, "scripts/paths.py" ), "ROOT = 2\n" );
	assert.notEqual( await codeHash( entryUrl, root ), before );
});

test("an omitted file leaves the hash standing; any other still moves it", async () => {
	const root = path.join( temporaryRoot, "omit" );
	await writeRepository( root );
	const entryUrl = pathToFileURL( path.join( root, "scripts/build/entry.mjs" ) ).href;
	const pins = path.join( root, "scripts/build/lib/pins.json" );
	const before = await codeHash( entryUrl, root, [ pins ] );
	assert.notEqual( before, await codeHash( entryUrl, root ), "the omitted file was in the hash" );
	await writeFile( pins, '{ "row": 1 }\n' );
	assert.equal( await codeHash( entryUrl, root, [ pins ] ), before );
	await writeFile( path.join( root, "scripts/paths.py" ), "ROOT = 3\n" );
	assert.notEqual( await codeHash( entryUrl, root, [ pins ] ), before );
});

test("a closure file outside the repository is refused, naming the code stamp", async () => {
	const root = path.join( temporaryRoot, "outside" );
	const repo = path.join( root, "repo" );
	await mkdir( path.join( repo, "scripts" ), { recursive: true } );
	await writeFile( path.join( root, "outside.mjs" ), "export const outside = 1;\n" );
	const entry = path.join( repo, "scripts/entry.mjs" );
	await writeFile( entry, 'import { outside } from "../../outside.mjs";\nexport const value = outside;\n' );
	await assert.rejects( codeHash( entry, repo ), /codeStamp: key part refused - an absolute path/ );
	await assert.rejects(
		exportsCodeHash( [ { file: entry, names: [ "value" ] } ], repo ),
		/codeStamp: key part refused - an absolute path/
	);
});

test("the hash follows reached Node code: an unused export stands, a load-time statement moves it", async () => {
	const root = path.join( temporaryRoot, "reach" );
	await writeRepository( root );
	const entryUrl = pathToFileURL( path.join( root, "scripts/build/entry.mjs" ) ).href;
	const helper = path.join( root, "scripts/build/lib/helper.mjs" );
	const before = await codeHash( entryUrl, root );
	await appendFile( helper, "\nexport const UNUSED = 1;\n" );
	assert.equal( await codeHash( entryUrl, root ), before );
	await appendFile( helper, "\nglobalThis.helperLoaded = true;\n" );
	assert.notEqual( await codeHash( entryUrl, root ), before );
});

test("a Python name the stamp cannot resolve fails instead of leaving a gap", async () => {
	const root = path.join( temporaryRoot, "unresolved" );
	await writeRepository( root );
	await writeFile( path.join( root, "scripts/build/lib/late.mjs" ), 'export const value = "renamed_away.py";\n' );
	await assert.rejects(
		codeClosure( path.join( root, "scripts/build/entry.mjs" ), root ),
		/renamed_away\.py.*matches 0/
	);
});

test("the module closure follows module-level Python imports only, from every entry", async () => {
	const root = path.join( temporaryRoot, "module" );
	await mkdir( path.join( root, "scripts" ), { recursive: true } );
	const files = {
		// The step ran step.py: its module-level import is code, the import
		// inside a function it never called is not.
		"scripts/step.py": "import table\n\n\ndef rare():\n\timport monsters\n\treturn monsters.X\n",
		"scripts/table.py": 'PINS = "table_pins.json"\n',
		"scripts/table_pins.json": "{}\n",
		"scripts/monsters.py": "X = 1\n",
		"scripts/other.py": "import table\n"
	};
	for ( const [name, text] of Object.entries( files ) ) await writeFile( path.join( root, name ), text );
	const relative = ( list ) => list.map( ( file ) => path.relative( root, file ).split( path.sep ).join( "/" ) );
	assert.deepEqual( relative( await moduleClosure( [ path.join( root, "scripts/step.py" ) ], root ) ), [
		"scripts/step.py",
		"scripts/table.py",
		"scripts/table_pins.json"
	] );
	// The full closure still follows the function-level import.
	assert.ok(
		relative( await codeClosure( path.join( root, "scripts/step.py" ), root ) ).includes( "scripts/monsters.py" )
	);
	// Several entries: their union, each file once.
	assert.deepEqual(
		relative(
			await moduleClosure( [ "scripts/step.py", "scripts/other.py" ].map( ( f ) => path.join( root, f ) ), root )
		),
		[ "scripts/other.py", "scripts/step.py", "scripts/table.py", "scripts/table_pins.json" ]
	);
});

test("a module only imported brings its imports and pins, not the scripts it names", async () => {
	const root = path.join( temporaryRoot, "imported" );
	await mkdir( path.join( root, "scripts", "analysis" ), { recursive: true } );
	const files = {
		// The shop step ran shop.py, which imports items.py at module level;
		// items.py runs deps.mjs from a function the step never called.
		"scripts/shop.py": "import items\n",
		"scripts/items.py": 'import table\nSCRIPT = "deps.mjs"\n',
		"scripts/table.py": "X = 1\n",
		"scripts/analysis/deps.mjs": 'import { y } from "./pipeline.mjs";\n',
		"scripts/analysis/pipeline.mjs": "export const y = 1;\n"
	};
	for ( const [name, text] of Object.entries( files ) ) await writeFile( path.join( root, name ), text );
	const relative = ( list ) => list.map( ( file ) => path.relative( root, file ).split( path.sep ).join( "/" ) );
	const shop = path.join( root, "scripts/shop.py" );
	const items = path.join( root, "scripts/items.py" );
	assert.deepEqual( relative( await moduleClosure( [ shop ], root ) ), [
		"scripts/items.py",
		"scripts/shop.py",
		"scripts/table.py"
	] );
	assert.deepEqual( relative( await moduleClosure( [], root, [ items ] ) ), [
		"scripts/items.py",
		"scripts/table.py"
	] );
	// Once items.py's own code ran, its script and what that imports count.
	assert.deepEqual( relative( await moduleClosure( [ shop, items ], root ) ), [
		"scripts/analysis/deps.mjs",
		"scripts/analysis/pipeline.mjs",
		"scripts/items.py",
		"scripts/shop.py",
		"scripts/table.py"
	] );
	// Reached by import first and as run code later, it is walked again.
	assert.ok( relative( await moduleClosure( [ items ], root, [ items ] ) ).includes( "scripts/analysis/deps.mjs" ) );
});

test("a stamp is current only for the hash it recorded", async () => {
	assert.equal( await stampIsCurrent( "example", "a" ), false );
	await writeStamp( "example", "a" );
	assert.equal( await stampIsCurrent( "example", "a" ), true );
	assert.equal( await stampIsCurrent( "example", "b" ), false );
});

test("a run under other code drops the old stamp before it writes", async () => {
	await writeStamp( "mixed", "revision-a" );
	// Revision B starts writing; if it fails, nothing may still vouch for A.
	await invalidateStamp( "mixed" );
	assert.equal( await stampIsCurrent( "mixed", "revision-a" ), false );
	await invalidateStamp( "mixed" );
});

/*
================
writeByteCodeRepository

A builder as the outdoor one is shaped: a pass that calls a pure
generate() and then records and claims what it made. generate reaches a
codec and names an encoder script; the pass alone reaches the ledger and
names an extraction script; both import from one shared module on one
import line.
================
*/
async function writeByteCodeRepository( root ) {
	const files = {
		"scripts/build/pass.mjs": [
			'import { encode } from "./codec.mjs";',
			'import { record } from "./ledger.mjs";',
			'import { format, place } from "./shared.mjs";',
			"export function generate( input ) {",
			"\treturn encode( format( input ) );",
			"}",
			"export function run( input ) {",
			'\tconst extract = "extract.py";',
			"\treturn record( place( generate( input ) ), extract );",
			"}"
		].join( "\n" ),
		"scripts/build/codec.mjs": [
			'const ENCODER = new URL( "encoder.py", import.meta.url );',
			"export function encode( text ) {",
			"\treturn [ ENCODER, text ];",
			"}"
		].join( "\n" ),
		"scripts/build/ledger.mjs": "export function record( bytes, by ) {\n\treturn [ bytes, by ];\n}\n",
		"scripts/build/shared.mjs": [
			"export function format( input ) {",
			"\treturn String( input );",
			"}",
			"export function place( bytes ) {",
			"\treturn bytes;",
			"}"
		].join( "\n" ),
		"scripts/build/encoder.py": "LEVEL = 1\n",
		"scripts/build/extract.py": "ROOT = 1\n"
	};
	for ( const [name, text] of Object.entries( files ) ) {
		await mkdir( path.dirname( path.join( root, name ) ), { recursive: true } );
		await writeFile( path.join( root, name ), text );
	}
	const seeds = [ { file: path.join( root, "scripts/build/pass.mjs" ), names: [ "generate" ] } ];
	const edit = async ( name, from, to ) => {
		const file = path.join( root, name );
		const text = await readFile( file, "utf8" );
		assert.ok( text.includes( from ), `${name} holds ${from}` );
		await writeFile( file, text.replace( from, to ) );
	};
	return { seeds, edit, hash: () => exportsCodeHash( seeds, root ) };
}

test("a hash of named exports stands while the pass around them changes", async () => {
	const { edit, hash } = await writeByteCodeRepository( path.join( temporaryRoot, "byte-code-pass" ) );
	const before = await hash();
	// The pass's own body, the ledger it writes, a function it alone takes
	// from the import line generate shares, and the Python only it names.
	await edit( "scripts/build/pass.mjs", "return record(", "void 0;\n\treturn record(" );
	await edit( "scripts/build/ledger.mjs", "return [ bytes, by ]", "return [ by, bytes ]" );
	await edit( "scripts/build/shared.mjs", "return bytes;", "return bytes ?? null;" );
	await edit( "scripts/build/extract.py", "ROOT = 1", "ROOT = 2" );
	assert.equal( await hash(), before );
});

test("a hash of named exports moves with anything they reach", async () => {
	const root = path.join( temporaryRoot, "byte-code-reach" );
	for (
		const [name, from, to] of [
			[ "scripts/build/pass.mjs", "encode( format( input ) )", "encode( format( input ) + 1 )" ],
			[ "scripts/build/codec.mjs", "[ ENCODER, text ]", "[ text, ENCODER ]" ],
			[ "scripts/build/shared.mjs", "String( input )", "`${input}`" ],
			// Python a reached function names counts by its bytes.
			[ "scripts/build/encoder.py", "LEVEL = 1", "LEVEL = 2" ]
		]
	) {
		const { edit, hash } = await writeByteCodeRepository( path.join( root, path.basename( name ) ) );
		const before = await hash();
		await edit( name, from, to );
		assert.notEqual( await hash(), before, name );
	}
});

test("a seed naming an export its file does not have is refused", async () => {
	const { seeds } = await writeByteCodeRepository( path.join( temporaryRoot, "byte-code-seed" ) );
	await assert.rejects(
		exportsCodeHash( [ { file: seeds[0].file, names: [ "generated" ] } ], path.dirname( seeds[0].file ) ),
		/does not export generated/
	);
});

/*
================
writeStoppedByteCodeRepository

A byte-code repository whose seed reaches a launcher too: generate
reaches codec.mjs (it forms the bytes) and launch.mjs (the plumbing
that starts a helper), and launch.mjs alone imports launchpad.mjs, so a
reach that stops at launch.mjs leaves both behind.
================
*/
async function writeStoppedByteCodeRepository( root ) {
	const files = {
		"scripts/build/pass.mjs": [
			'import { encode } from "./codec.mjs";',
			'import { launch } from "./launch.mjs";',
			"export function generate( input ) {",
			"\treturn encode( launch( input ) );",
			"}"
		].join( "\n" ),
		"scripts/build/codec.mjs": "export function encode( text ) {\n\treturn text;\n}\n",
		"scripts/build/launch.mjs": [
			'import { stamp } from "./launchpad.mjs";',
			"export function launch( text ) {",
			"\treturn stamp( text );",
			"}"
		].join( "\n" ),
		"scripts/build/launchpad.mjs": "export function stamp( text ) {\n\treturn text;\n}\n"
	};
	for ( const [name, text] of Object.entries( files ) ) {
		await mkdir( path.dirname( path.join( root, name ) ), { recursive: true } );
		await writeFile( path.join( root, name ), text );
	}
	const seeds = [ { file: path.join( root, "scripts/build/pass.mjs" ), names: [ "generate" ] } ];
	const edit = async ( name, from, to ) => {
		const file = path.join( root, name );
		const text = await readFile( file, "utf8" );
		assert.ok( text.includes( from ), `${name} holds ${from}` );
		await writeFile( file, text.replace( from, to ) );
	};
	return { seeds, edit, launchFile: path.join( root, "scripts/build/launch.mjs" ) };
}

test("a stopped module leaves an exports hash standing, a byte module moves it", async () => {
	const root = path.join( temporaryRoot, "byte-code-stops" );
	const { seeds, edit, launchFile } = await writeStoppedByteCodeRepository( root );
	const unstopped = () => exportsCodeHash( seeds, root );
	const stopped = () => exportsCodeHash( seeds, root, [ launchFile ] );
	const before = await unstopped();
	const stoppedBefore = await stopped();
	// The stop itself re-keys once: the plumbing leaves the hashed set.
	assert.notEqual( stoppedBefore, before );
	const reached = await exportsReach( seeds, root, [ launchFile ] );
	assert.ok( reached.some( ( file ) => file.endsWith( "codec.mjs" ) ) );
	assert.ok( !reached.some( ( file ) => file.endsWith( "launch.mjs" ) || file.endsWith( "launchpad.mjs" ) ) );
	// A body edit inside the stopped module: keyed without the stop,
	// inert with it.
	await edit( "scripts/build/launch.mjs", "return stamp( text );", "return stamp( String( text ) );" );
	assert.notEqual( await unstopped(), before );
	assert.equal( await stopped(), stoppedBefore );
	// What only the stopped module names leaves with it.
	await edit( "scripts/build/launchpad.mjs", "return text;", "return String( text );" );
	assert.equal( await stopped(), stoppedBefore );
	// A module that forms the bytes still moves it.
	await edit( "scripts/build/codec.mjs", "return text;", "return String( text );" );
	assert.notEqual( await stopped(), stoppedBefore );
});

/*
================
writeStoppedDataRepository

A byte-code repository whose seed runs a Python tool that names a data
table in scripts/data, the way a lane reaches build-settings.json.
================
*/
async function writeStoppedDataRepository( root ) {
	const files = {
		"scripts/build/pass.mjs": [
			"export function generate( run ) {",
			'\treturn run( "tool.py" );',
			"}"
		].join( "\n" ),
		"scripts/build/tool.py": 'TABLE = "table.json"\nprint(TABLE)\n',
		"scripts/data/table.json": '{ "rows": 1 }\n'
	};
	for ( const [name, text] of Object.entries( files ) ) {
		await mkdir( path.dirname( path.join( root, name ) ), { recursive: true } );
		await writeFile( path.join( root, name ), text );
	}
	return {
		seeds: [ { file: path.join( root, "scripts/build/pass.mjs" ), names: [ "generate" ] } ],
		tableFile: path.join( root, "scripts/data/table.json" ),
		toolFile: path.join( root, "scripts/build/tool.py" )
	};
}

test("a stopped data table leaves an exports hash standing, the tool naming it moves it", async () => {
	const root = path.join( temporaryRoot, "data-stops" );
	const { seeds, tableFile, toolFile } = await writeStoppedDataRepository( root );
	const unstopped = () => exportsCodeHash( seeds, root );
	const stopped = () => exportsCodeHash( seeds, root, [ tableFile ] );
	const before = await unstopped();
	const stoppedBefore = await stopped();
	// A new row: keyed without the stop, inert with it (laneMemo keys the
	// settings table's rows by the answers its lanes read).
	await writeFile( tableFile, '{ "rows": 1, "added": 2 }\n' );
	assert.notEqual( await unstopped(), before );
	assert.equal( await stopped(), stoppedBefore );
	// The tool that reads the table is still code.
	await writeFile( toolFile, 'TABLE = "table.json"\nprint(TABLE, 1)\n' );
	assert.notEqual( await stopped(), stoppedBefore );
});

/*
================
readWorkerLine

The worker's first JSON reply line, without reading the stream to its end
so a later answer can hit a closed pipe.
================
*/
function readWorkerLine( stream ) {
	return new Promise( ( resolve, reject ) => {
		let text = "";
		stream.setEncoding( "utf8" );
		const onData = chunk => {
			text += chunk;
			const newline = text.indexOf( "\n" );
			if ( newline < 0 ) return;
			stream.off( "data", onData );
			resolve( text.slice( 0, newline ) );
		};
		stream.on( "data", onData );
		stream.once( "error", reject );
	} );
}

test("the worker ends quietly when its parent closes its output", async () => {
	const workerFile = path.resolve(
		path.dirname( fileURLToPath( import.meta.url ) ),
		"../../build/shared/codeStampWorker.mjs"
	);
	const worker = spawn( process.execPath, [ workerFile ], { stdio: [ "pipe", "pipe", "pipe" ] } );
	let stderr = "";
	worker.stderr.setEncoding( "utf8" );
	worker.stderr.on( "data", chunk => {
		stderr += chunk;
	} );
	try {
		const request = JSON.stringify( { export: "served-none", args: [] } ) + "\n";
		worker.stdin.write( request );
		const first = JSON.parse( await readWorkerLine( worker.stdout ) );
		assert.equal( first.ok, false );
		// Closing our read end leaves the worker's next answer with nothing to write to.
		worker.stdout.destroy();
		worker.stdin.write( request );
		const [code] = await once( worker, "exit" );
		assert.equal( code, 0, stderr );
		assert.equal( stderr.includes( "EPIPE" ), false, stderr );
	} finally {
		if ( worker.exitCode === null ) worker.kill();
	}
});
