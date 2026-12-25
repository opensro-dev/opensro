/*
===========================================================================

pythonImports.test.mjs - the gate finds every way a file edits sys.path

check_python_imports.mjs refuses a scripts Python file that edits sys.path
(#5038). These cases are the shapes the tree held before: insert, append,
extend and assignment, indented or not; a comparison or a read is not an
edit.

===========================================================================
*/

import assert from "node:assert/strict";
import test from "node:test";
import { findPathEdits, pythonImportViolations, rootPython } from "../../checks/check_python_imports.mjs";

test("every shape of sys.path edit is found, with its line", () => {
	const source = [
		"import sys",
		"sys.path.insert(0, str(Path(__file__).resolve().parent))",
		"\tsys.path.append(folder)",
		"sys.path.extend(more)",
		"sys.path = [root] + sys.path",
		"sys.path += [root]"
	].join( "\n" );
	assert.deepEqual( findPathEdits( source ).map( hit => hit.line ), [ 2, 3, 4, 5, 6 ] );
});

test("reading or comparing sys.path is not an edit", () => {
	const source = [
		"print(sys.path)",
		"if sys.path == before:",
		"\tpass",
		"# sys.path.insert(0, x) in a comment",
		"found = str(root) in sys.path"
	].join( "\n" );
	assert.deepEqual( findPathEdits( source ), [] );
});

test("a Python file directly in scripts/ is refused; one in a package is not", () => {
	const files = [
		"scripts/sro_paths.py",
		"scripts/core/sro_paths.py",
		"scripts/build/data/loot.py",
		"scripts/README.md"
	];
	assert.deepEqual( rootPython( files ), [ "scripts/sro_paths.py" ] );
});

test("the gate skips a deleted tracked file and fails on another read fault", () => {
	const read = file => {
		if ( file === "scripts/deleted.py" ) {
			throw Object.assign( new Error( `ENOENT: ${file}` ), { code: "ENOENT" } );
		}
		if ( file === "scripts/unreadable.py" ) {
			throw Object.assign( new Error( `EACCES: ${file}` ), { code: "EACCES" } );
		}
		return "import sys\nsys.path.insert(0, root)\n";
	};
	assert.deepEqual( pythonImportViolations( [ "scripts/deleted.py" ], read ), [] );
	assert.equal( pythonImportViolations( [ "scripts/kept.py" ], read ).length, 1 );
	assert.throws( () => pythonImportViolations( [ "scripts/unreadable.py" ], read ), /EACCES/ );
});
