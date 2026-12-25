/*
===========================================================================

fileLedger.test.mjs - the plain per-file ledger's gate (ledgerRatchet.mjs)

check:game-reads and check:published-reads hand runFileLedger the files
that break their rule. A file outside the ledger and a line whose file is
clean both fail; --update only drops lines.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runFileLedger } from "../../checks/ledgerRatchet.mjs";

/*
================
ledgerRun

The gate over a scratch ledger: its exit code, what it printed and the
ledger it left.
================
*/
function ledgerRun( t, text, present, argv = [] ) {
	const folder = mkdtempSync( path.join( os.tmpdir(), "file-ledger-" ) );
	t.after( () => rmSync( folder, { recursive: true, force: true } ) );
	const ledger = path.join( folder, "ledger.txt" );
	if ( text !== undefined ) writeFileSync( ledger, text );
	const printed = [];
	t.mock.method( console, "log", line => printed.push( line ) );
	t.mock.method( console, "error", line => printed.push( line ) );
	const gate = {
		name: "gate",
		path: ledger,
		header: [ "# Header" ],
		added: "move these:",
		stale: "are clean",
		left: "it"
	};
	const code = runFileLedger( gate, present, argv );
	return { code, printed: printed.join( "\n" ), left: () => readFileSync( ledger, "utf8" ) };
}

test("the ledger's own files pass", t => {
	const run = ledgerRun( t, "# Header\na.mjs\nb.mjs\n", [ "a.mjs", "b.mjs" ] );
	assert.equal( run.code, 0 );
	assert.equal( run.printed, "gate: 2 ledger file(s) left to move to it; nothing new" );
});

test("a file outside the ledger fails and is named", t => {
	const run = ledgerRun( t, "a.mjs\n", [ "a.mjs", "new.mjs" ] );
	assert.equal( run.code, 1 );
	assert.equal( run.printed, "gate: move these:\n  new.mjs" );
});

test("a line whose file is clean fails until --update drops it", t => {
	const run = ledgerRun( t, "a.mjs\nfixed.mjs\n", [ "a.mjs" ] );
	assert.equal( run.code, 1 );
	assert.equal( run.printed, "gate: these ledger lines are clean; run --update to drop them:\n  fixed.mjs" );
});

test("--update drops clean lines and never adds a file", t => {
	const run = ledgerRun( t, "a.mjs\nfixed.mjs\n", [ "a.mjs", "new.mjs" ], [ "--update" ] );
	assert.equal( run.code, 0 );
	assert.equal( run.left(), "# Header\na.mjs\n" );
});

test("a missing ledger lists nothing", t => {
	assert.equal( ledgerRun( t, undefined, [] ).code, 0 );
	assert.equal( ledgerRun( t, undefined, [ "new.mjs" ] ).code, 1 );
});

test("a ledger that cannot be read is an error, not an empty one", t => {
	const folder = mkdtempSync( path.join( os.tmpdir(), "file-ledger-" ) );
	t.after( () => rmSync( folder, { recursive: true, force: true } ) );
	const gate = { name: "gate", path: folder, header: [], added: "", stale: "", left: "" };
	assert.throws( () => runFileLedger( gate, [], [] ), { code: "EISDIR" } );
});
