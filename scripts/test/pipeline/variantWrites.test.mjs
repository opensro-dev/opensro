/*
===========================================================================

variantWrites.test.mjs - the one-writer gate and what it refuses

Each shape of a file write that goes around
prepare_client_resources.write_atomically is refused in an importer
module; the writer, reads and prose are not, and a stated exception
lifts only the rule it names.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import { findRawWrites, isImporterModule } from "../../checks/check_variant_writes.mjs";

/*
================
refused

The rule one line of code breaks in a file, or null.
================
*/
function refused( line, file = "scripts/content/some_import.py" ) {
	const hits = findRawWrites( line + "\n", file );
	return hits.length ? hits[0].why : null;
}

test("a file laid around the writer is refused", () => {
	const raw = [
		[ "\tout.write_bytes(body)", "Path.write_bytes" ],
		[ '\tcatalog.write_text(json.dumps(rows), encoding="utf-8")', "Path.write_text" ],
		[ '\twith open(target, "wb") as handle:', "open() for writing" ],
		[ "\twith open(path, 'a') as handle:", "open() for writing" ],
		[ '\thandle = open(path, "r+b")', "open() for writing" ],
		[ "\tshutil.copy2(source, target)", "a shutil copy or move" ],
		[ "\tshutil.move(str(staged), target)", "a shutil copy or move" ]
	];
	for ( const [line, why] of raw ) assert.equal( refused( line ), why, line );
});

test("the writer, reads and prose pass", () => {
	const fine = [
		"\twrite_atomically(target, payload)",
		"\tvariant.replace_file(target, sro_pk2.payload(data, entry))",
		'\twith open(path, "rb") as handle:',
		'\ttext = path.read_text(encoding="utf-8")',
		"\t# out.write_bytes(body) was the old way",
		'\t"""Never call target.write_bytes(data) here."""'
	];
	for ( const line of fine ) assert.equal( refused( line ), null, line );
});

test("a stated exception lifts only the rule it names", () => {
	const report = "scripts/variant/pack_content.py";
	assert.equal( refused( '\targs.report.write_text(text, encoding="utf-8")', report ), null );
	assert.equal( refused( "\ttarget.write_bytes(payload)", report ), "Path.write_bytes" );
});

test("the gate covers the importer folders and leaves the owners out", () => {
	assert.equal( isImporterModule( "scripts/content/god_import.py" ), true );
	assert.equal( isImporterModule( "scripts/cap110/cap110_monsters.py" ), true );
	assert.equal( isImporterModule( "scripts/variant/variant_files.py" ), false );
	assert.equal( isImporterModule( "scripts/variant/variant_blobs.py" ), false );
	assert.equal( isImporterModule( "scripts/core/prepare_client_resources.py" ), false );
	assert.equal( isImporterModule( "scripts/test/python/test_variant_steps.py" ), false );
});
