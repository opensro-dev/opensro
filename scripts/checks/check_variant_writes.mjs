/*
===========================================================================

check_variant_writes.mjs - one writer for the files the importers lay

Every file an importer lays in a game tree goes through one writer,
prepare_client_resources.write_atomically (variant_files.replace_file
calls it). That writer does three things a raw write does not:

	it names the bytes it holds (WROTE_EVENT), so the variant runner
	records the file without opening it again;
	it replaces a file by rename, never through a hard link, so a file
	that shares its bytes with the store or the native tree stays whole;
	it leaves a file that already holds these bytes alone, time and all,
	so no cache downstream sees a change that did not happen.

A raw write loses all three, silently. For sixteen days the variant
runner was tuned around that loss: each file a step wrote was found by a
snapshot afterwards, read back, hashed and copied into a store, and
recording a step's effect came to cost about as much as the step (441 s
against 494 s over 18 steps, with 2.12 GB of second copies in one
staging, #5087). The runner still reads back a file nobody named, and
says how many in the step's line; this gate keeps that number at zero
for new code.

So this gate refuses, in every tracked Python file under the importer
folders (IMPORTER_ROOTS) but the owners, each shape of a file write that
goes around the writer:

	Path.write_bytes and Path.write_text
	open() with a mode that writes
	shutil.copy, copy2, copyfile, copytree and move

One file may break the rule for a reason it states (EXCEPTIONS): a
report the operator named, scratch for a child converter, a catalogue
an asset-build import writes into its own folder.

Comment lines and docstrings are prose and do not count.

===========================================================================
*/
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rebuildRoot = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "..", ".." );

// The folders whose modules lay game files: the variant's steps, the
// stage 1 import and the importers the asset build runs.
const IMPORTER_ROOTS = [
	"scripts/avatars/",
	"scripts/cap110/",
	"scripts/content/",
	"scripts/variant/",
	"scripts/vsro/"
];

// The modules that own a raw file operation: the tree's link and
// extraction helpers, and the store's copy for a volume that refuses
// links. The writer itself lives in scripts/core, outside the roots.
const OWNERS = new Set( [
	"scripts/variant/variant_blobs.py",
	"scripts/variant/variant_files.py"
] );

const RULES = [
	{ why: "Path.write_bytes", pattern: /\.write_bytes\s*\(/ },
	{ why: "Path.write_text", pattern: /\.write_text\s*\(/ },
	// A mode literal after the path that holds w, a, x or +: "wb", "a", "r+b".
	{
		why: "open() for writing",
		pattern: /\bopen\s*\([^)]*,\s*(?:mode\s*=\s*)?["'](?=[rwaxbt+]{1,4}["'])[rbt]*[wax+][rwaxbt+]*["']/
	},
	{ why: "a shutil copy or move", pattern: /\bshutil\.(?:copy|copy2|copyfile|copytree|move)\s*\(/ }
];

const REPORT = "a report at the path the operator named, outside any game tree";
const SCRATCH = "scratch for a child converter, in a temporary folder";
const ASSET_IMPORT = "an asset-build import writing a catalogue in its own folder, outside the variant's steps";

// Files a rule does not apply to, each with its reason. A new entry is a
// claim that the file's writes are not game-tree content a variant step
// lays; anything else goes through the writer.
const EXCEPTIONS = {
	"scripts/avatars/pack_avatars.py": { "Path.write_text": REPORT },
	"scripts/variant/pack_content.py": { "Path.write_text": REPORT },
	"scripts/content/area_music.py": { "Path.write_bytes": SCRATCH },
	"scripts/vsro/import_v1696_centre_banner.py": { "Path.write_bytes": SCRATCH },
	"scripts/vsro/import_v1696_macro_guide.py": { "Path.write_bytes": SCRATCH },
	"scripts/vsro/import_v1696_worldmap_guide.py": { "Path.write_text": ASSET_IMPORT },
	"scripts/vsro/import_vsro_arena_maps.py": {
		"Path.write_text": ASSET_IMPORT,
		"a shutil copy or move": ASSET_IMPORT
	},
	"scripts/vsro/import_vsro_dungeon_maps.py": {
		"Path.write_text": ASSET_IMPORT,
		"a shutil copy or move": ASSET_IMPORT
	},
	"scripts/vsro/import_vsro_event_interface.py": {
		"Path.write_text": ASSET_IMPORT,
		"a shutil copy or move": ASSET_IMPORT
	},
	"scripts/vsro/import_vsro_renewal_mall.py": {
		"Path.write_text": ASSET_IMPORT,
		"a shutil copy or move": ASSET_IMPORT
	},
	"scripts/vsro/import_vsro_res_layouts.py": { "Path.write_text": ASSET_IMPORT },
	"scripts/vsro/import_vsro_tomb_minimap.py": {
		"Path.write_text": ASSET_IMPORT,
		"a shutil copy or move": ASSET_IMPORT
	}
};

/*
================
codeLines

The lines of one Python file that are code: comment lines and the body
of every triple-quoted string (the file banner, function docstrings)
are prose.
================
*/
function codeLines( text ) {
	const lines = [];
	let quote = null;
	text.split( "\n" ).forEach( ( line, index ) => {
		const trimmed = line.trim();
		if ( quote ) {
			if ( trimmed.includes( quote ) ) quote = null;
			return;
		}
		if ( trimmed.startsWith( "#" ) ) return;
		const opening = trimmed.match( /^(?:[rbuf]{0,2})("""|''')/i );
		if ( opening ) {
			const rest = trimmed.slice( opening[0].length );
			if ( !rest.includes( opening[1] ) ) quote = opening[1];
			return;
		}
		lines.push( { line: index + 1, text: line } );
	} );
	return lines;
}

/*
================
findRawWrites

The lines of one Python file that write a file around the writer, with
the rule each breaks. file (repository-relative) selects the rules
EXCEPTIONS lifts for it.
================
*/
export function findRawWrites( text, file = "" ) {
	const hits = [];
	const lifted = Object.keys( EXCEPTIONS[file] || {} );
	for ( const { line, text: source } of codeLines( text ) ) {
		const code = source.replace( /\s+#.*$/, "" );
		const rule = RULES.find( candidate => !lifted.includes( candidate.why ) && candidate.pattern.test( code ) );
		if ( rule ) hits.push( { line, text: source.trim(), why: rule.why } );
	}
	return hits;
}

/*
================
isImporterModule
================
*/
export function isImporterModule( file ) {
	return file.endsWith( ".py" ) && !OWNERS.has( file ) && IMPORTER_ROOTS.some( root => file.startsWith( root ) );
}

/*
================
trackedImporters
================
*/
function trackedImporters() {
	return execFileSync( "git", [ "ls-files", "-z", "--", ...IMPORTER_ROOTS ], { cwd: rebuildRoot, encoding: "utf8" } )
		.split( "\0" )
		.filter( isImporterModule );
}

/*
================
staleExceptions

The EXCEPTIONS entries whose file no longer breaks the rule they lift:
the list only shrinks, so an entry leaves with the write it excused.
================
*/
function staleExceptions( files ) {
	const stale = [];
	for ( const [file, lifted] of Object.entries( EXCEPTIONS ) ) {
		const text = files.get( file ) || "";
		const code = codeLines( text ).map( entry => entry.text.replace( /\s+#.*$/, "" ) );
		for ( const why of Object.keys( lifted ) ) {
			const rule = RULES.find( candidate => candidate.why === why );
			if ( !rule || !code.some( line => rule.pattern.test( line ) ) ) stale.push( `${file}: ${why}` );
		}
	}
	return stale;
}

/*
================
main
================
*/
export function main() {
	const files = new Map();
	for ( const file of trackedImporters() ) {
		try {
			files.set( file, readFileSync( path.join( rebuildRoot, file ), "utf8" ) );
		} catch {
			continue; // listed but deleted in the working tree
		}
	}
	const violations = [];
	for ( const [file, text] of files ) {
		for ( const hit of findRawWrites( text, file ) ) {
			violations.push( `${file}:${hit.line}: ${hit.why}: ${hit.text}` );
		}
	}
	const stale = staleExceptions( files );
	if ( violations.length ) {
		console.error( "variant-writes: these lay a file around the one writer." );
		console.error(
			"Write through prepare_client_resources.write_atomically (variant_files.replace_file calls it): it names the bytes, " +
				"replaces by rename and keeps an unchanged file."
		);
		for ( const violation of violations ) console.error( "  " + violation );
	}
	if ( stale.length ) {
		console.error( "variant-writes: these EXCEPTIONS entries excuse a write that is gone; remove them." );
		for ( const entry of stale ) console.error( "  " + entry );
	}
	if ( violations.length || stale.length ) process.exit( 1 );
	console.log(
		`variant-writes: ${files.size} importer modules lay files through write_atomically (${
			Object.keys( EXCEPTIONS ).length
		} stated exceptions)`
	);
}
