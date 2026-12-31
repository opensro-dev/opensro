/*
===========================================================================

buildWrites.test.mjs - the build-writes gate and what it refuses

Each shape of a raw write is refused in a build module; the owners'
calls, reads and prose are not, and a stated exception lifts only the
rule it names.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import { findBuildWrites, isBuildModule } from "../../checks/check_build_writes.mjs";
import { sourceTexts } from "../../checks/trackedSource.mjs";

/*
================
refused

The rule one line of code breaks in a file, or null.
================
*/
function refused( text, file = "scripts/build/some/builder.mjs" ) {
	const hits = findBuildWrites( text + "\n", file );
	return hits.length ? hits[0].why : null;
}

test("a raw write in a build module is refused", () => {
	const raw = [
		[ "\tawait writeFile( target, bytes );", "writeFile" ],
		[ "\twriteFileSync( target, bytes );", "writeFile" ],
		[ "\tawait fs.promises.writeFile( job.target, output );", "writeFile" ],
		[ "\tfs.copyFileSync( source, target );", "copyFile" ],
		[ "\tawait appendFile( log, line );", "appendFile" ],
		[ "\tconst out = createWriteStream( target );", "createWriteStream" ],
		[ "\tcpSync( from, to, { recursive: true } );", "cpSync" ]
	];
	for ( const [line, why] of raw ) assert.equal( refused( line ), why, line );
});

test("the owners' calls, reads and prose pass", () => {
	const fine = [
		"\tawait publishBytesAtomically( target, bytes );",
		"\treplaceFileSync( target, bytes );",
		"\tawait publishLinked( source, target );",
		"\tconst bytes = await readFile( source );",
		"\t// writeFileSync( target, bytes ) was the old way",
		"\t/* copyFile( a, b ) */ await publishLinked( a, b );",
		"/*\nwriteFile( target, bytes ) in a banner\n*/"
	];
	for ( const text of fine ) assert.equal( refused( text ), null, text );
});

test("a stated exception lifts only the rule it names", () => {
	const scratch = "scripts/build/laterV1696Imports.mjs";
	assert.equal( refused( "\tawait writeFile( listFile, list );", scratch ), null );
	assert.equal( refused( "\tawait copyFile( source, target );", scratch ), "copyFile" );
});

test("the gate covers the build and its library and leaves the owners out", () => {
	assert.ok( isBuildModule( "scripts/build/world/io.mjs" ) );
	assert.ok( isBuildModule( "scripts/lib/runTemp.mjs" ) );
	assert.equal( isBuildModule( "scripts/build/shared/atomicPublish.mjs" ), false );
	assert.equal( isBuildModule( "scripts/build/shared/fileLink.mjs" ), false );
	assert.equal( isBuildModule( "scripts/test/pipeline/buildWrites.test.mjs" ), false );
	assert.equal( isBuildModule( "scripts/build/import_skill.py" ), false );
});

test("the write scan skips a deleted tracked file and fails on another read fault", () => {
	const read = file => {
		if ( file === "scripts/build/deleted.mjs" ) {
			throw Object.assign( new Error( `ENOENT: ${file}` ), { code: "ENOENT" } );
		}
		if ( file === "scripts/build/unreadable.mjs" ) {
			throw Object.assign( new Error( `EACCES: ${file}` ), { code: "EACCES" } );
		}
		return "text";
	};
	assert.deepEqual(
		[ ...sourceTexts( [ "scripts/build/deleted.mjs", "scripts/build/kept.mjs" ], read ) ],
		[ [ "scripts/build/kept.mjs", "text" ] ]
	);
	assert.throws( () => [ ...sourceTexts( [ "scripts/build/unreadable.mjs" ], read ) ], /EACCES/ );
});
