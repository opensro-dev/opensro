/*
===========================================================================

sizeCeiling.test.mjs - the line ceilings a ceilinged file may only shrink under

Verifies check_source_file_size.mjs's ceiling ratchet: a file over its
ceiling fails, a file under it fails until --update lowers the ceiling,
--update never raises one, and files the ledger does not name are not
measured against it.

===========================================================================
*/

import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateSizeCeilings } from "../../checks/check_source_file_size.mjs";

const UI = "apps/client-next/src/engine/runtime/ui/ui.ts";
const LEDGER = `# header one\n# header two\n# header three\n${UI} 100\n`;

test("a ceilinged file that grows fails, by even one line", () => {
	const { problems } = evaluateSizeCeilings( LEDGER, new Map( [ [ UI, 101 ] ] ), false );
	assert.equal( problems.length, 1 );
	assert.match( problems[0], /101 > baseline 100/ );
});

test("a ceilinged file that shrinks fails until --update lowers its ceiling", () => {
	const counts = new Map( [ [ UI, 90 ] ] );
	assert.match( evaluateSizeCeilings( LEDGER, counts, false ).problems[0], /90 < baseline 100/ );
	const updated = evaluateSizeCeilings( LEDGER, counts, true );
	assert.deepEqual( updated.problems, [] );
	assert.equal( updated.nextText, `# header one\n# header two\n# header three\n${UI} 90\n` );
});

test("--update never raises a ceiling", () => {
	const updated = evaluateSizeCeilings( LEDGER, new Map( [ [ UI, 120 ] ] ), true );
	assert.equal( updated.problems.length, 1 );
	assert.match( updated.nextText, new RegExp( `${UI} 100` ) );
});

test("files the ledger does not name are not measured, and a missing file fails until --update", () => {
	const others = new Map( [ [ UI, 100 ], [ "apps/other.ts", 5000 ] ] );
	assert.deepEqual( evaluateSizeCeilings( LEDGER, others, false ).problems, [] );
	assert.match( evaluateSizeCeilings( LEDGER, new Map(), false ).problems[0], /missing files/ );
	assert.doesNotMatch( evaluateSizeCeilings( LEDGER, new Map(), true ).nextText, /ui\.ts/ );
});
