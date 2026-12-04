/*
===========================================================================

auditCodeClosure.test.mjs - the resource audit's key covers parsers only

The resource audit keeps each parsed outcome in the shared cache under
its code key: the codeHash of cap110_asset_dependencies.mjs's module
closure (cap110_item_import.audit_code). When that closure reached the
build's path resolvers, publication ledger and task runner, it changed
7 to 22 times a day, and every release re-parsed 2376 resources to keep
none (ops #625). The closure may hold format parsers and their shared
readers, never the build's plumbing.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { codeClosure } from "../../build/shared/codeStamp.mjs";

const repositoryRoot = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "../../.." );
const AUDIT_ENTRY = "scripts/analysis/cap110_asset_dependencies.mjs";
// Folders whose files may key the audit: the entry and the format parsers.
const PARSER_FOLDERS = [
	"scripts/analysis/",
	"scripts/build/char/",
	"scripts/build/effects/",
	"scripts/build/shared/",
	"scripts/build/world/jmx/",
	"scripts/build/world/objects/"
];
// Shared modules that are plumbing, not parsing, even inside those folders.
const PLUMBING = [
	"scripts/build/shared/jmxAssetIO.mjs",
	"scripts/build/shared/pythonRun.mjs",
	"scripts/build/shared/atomicPublish.mjs",
	"scripts/build/shared/jsonOut.mjs"
];

/*
================
audit closure
================
*/
test("the audit's code key covers parser modules only", async () => {
	const closure = (await codeClosure( path.join( repositoryRoot, AUDIT_ENTRY ), repositoryRoot ))
		.map( ( file ) => path.relative( repositoryRoot, file ).split( path.sep ).join( "/" ) );
	const outside = closure.filter( ( file ) => !PARSER_FOLDERS.some( ( folder ) => file.startsWith( folder ) ) );
	assert.deepEqual( outside, [ "scripts/build/world/constants.mjs" ] );
	assert.deepEqual( closure.filter( ( file ) => PLUMBING.includes( file ) ), [] );
});
