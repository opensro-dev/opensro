/*
===========================================================================

ledgerRatchet.mjs - the shrinking per-file ledger behind the ownership gates

A gate that refuses a pattern outside its owner, while code that predates
the owner is migrated away, keeps a ledger of `<path> <count>` lines. The
ledger only shrinks:

- a file not in the ledger that has any occurrence fails the gate;
- a file whose count exceeds its ledger entry fails the gate;
- a ledger entry whose count has decreased (or dropped to zero) fails the
  gate until `--update` lowers or removes the entry;
- a ledger entry whose file no longer exists fails the gate.

check_world_space.mjs (#1279), check_plane_branches.mjs (#1646) and
check_server_citations.mjs (#1701) share it. A ledger of plain `<path>`
lines, where only the file counts, is runFileLedger:
check_published_reads.mjs (#5005) and check_game_reads.mjs (#5299).

===========================================================================
*/
import { readFileSync, writeFileSync } from "node:fs";
import { sourceOrGone } from "./trackedSource.mjs";

/*
================
shrinkLedger

A plain per-file ledger's entries after --update: entries still present in
`present` stay, entries no longer present drop, and nothing new is added. A
missing or empty ledger stays empty.
================
*/
export function shrinkLedger( baseline, present ) {
	const listed = new Set( baseline );
	return present.filter( file => listed.has( file ) );
}

/*
================
readFileLedger

A plain per-file ledger's entries. A missing ledger has none; one that
cannot be read is an error.
================
*/
function readFileLedger( ledgerPath ) {
	return (sourceOrGone( file => readFileSync( file, "utf8" ), ledgerPath ) ?? "")
		.split( "\n" )
		.map( line => line.trim() )
		.filter( line => line && !line.startsWith( "#" ) );
}

/*
================
runFileLedger

A plain per-file ledger's gate over the files `present` that break its
rule; returns the exit code. The gate names its ledger { name, path,
header } and its words { added, stale, left }: what a file outside the
ledger must do, why a line leaves it, and what the listed files wait for.
================
*/
export function runFileLedger( gate, present, argv ) {
	const baseline = readFileLedger( gate.path );
	if ( argv.includes( "--update" ) ) {
		const kept = shrinkLedger( baseline, present );
		writeFileSync( gate.path, [ ...gate.header, ...kept ].join( "\n" ) + "\n" );
		console.log( `${gate.name}: ledger holds ${kept.length} file(s)` );
		return 0;
	}
	const added = present.filter( file => !baseline.includes( file ) );
	const stale = baseline.filter( file => !present.includes( file ) );
	reportFiles( gate.name, gate.added, added );
	reportFiles( gate.name, `these ledger lines ${gate.stale}; run --update to drop them:`, stale );
	if ( added.length || stale.length ) return 1;
	console.log( `${gate.name}: ${present.length} ledger file(s) left to move to ${gate.left}; nothing new` );
	return 0;
}

/*
================
reportFiles
================
*/
function reportFiles( name, message, files ) {
	if ( files.length ) console.error( [ `${name}: ${message}`, ...files.map( file => "  " + file ) ].join( "\n" ) );
}

/*
================
parseLedger

The ledger's entries, keyed by path. name labels malformed lines.
================
*/
export function parseLedger( text, name ) {
	const entries = new Map();
	for ( const raw of text.split( /\r?\n/ ) ) {
		const line = raw.trim();
		if ( line.length === 0 || line.startsWith( "#" ) ) {
			continue;
		}
		const match = /^(\S+)\s+(\d+)$/.exec( line );
		if ( !match ) {
			throw new Error( `Malformed ${name} line: ${line}` );
		}
		const file = match[1];
		const count = Number( match[2] );
		if ( count <= 0 || entries.has( file ) ) {
			throw new Error( `Invalid or duplicate ${name} entry: ${line}` );
		}
		entries.set( file, count );
	}
	return entries;
}

/*
================
formatLedger
================
*/
export function formatLedger( header, entries ) {
	const sorted = [ ...entries.entries() ]
		.filter( ( [, count] ) => count > 0 )
		.sort( ( [a], [b] ) => (a < b ? -1 : a > b ? 1 : 0) )
		.map( ( [file, count] ) => `${file} ${count}` );
	return `${[ ...header, ...sorted ].join( "\n" )}\n`;
}

/*
================
evaluateLedgerRatchet

Compares measured per-file counts (`actual` Map<file, count>) and file
existence (`exists` predicate) against `baseline` Map<file, count>.
words names what the gate refuses: { introduce, ledger, updateCommand }.
Returns `{ problems, nextBaseline, loweredCount, removedCount }`.
================
*/
export function evaluateLedgerRatchet( actual, baseline, exists, update, words ) {
	const problems = [];
	const unlisted = [];
	const increased = [];
	const decreased = [];
	const missing = [];
	const nextBaseline = new Map();
	let loweredCount = 0;
	let removedCount = 0;

	for ( const [file, count] of actual.entries() ) {
		if ( count <= 0 ) {
			continue;
		}
		if ( !baseline.has( file ) ) {
			unlisted.push( `\t${file} (${count})` );
			continue;
		}
		const limit = baseline.get( file );
		if ( count > limit ) {
			increased.push( `\t${file} (${count} > baseline ${limit})` );
		}
	}

	for ( const [file, limit] of baseline.entries() ) {
		if ( !exists( file ) ) {
			if ( update ) {
				removedCount++;
			} else {
				missing.push( `\t${file}` );
			}
			continue;
		}
		const count = actual.get( file ) ?? 0;
		if ( count === 0 ) {
			if ( update ) {
				removedCount++;
			} else {
				decreased.push( `\t${file} (0 < baseline ${limit})` );
			}
			continue;
		}
		if ( count < limit ) {
			if ( update ) {
				nextBaseline.set( file, count );
				loweredCount++;
			} else {
				decreased.push( `\t${file} (${count} < baseline ${limit})` );
			}
			continue;
		}
		nextBaseline.set( file, limit );
	}

	if ( unlisted.length > 0 ) {
		problems.push( `${unlisted.length} file(s) introduce ${words.introduce}:\n${unlisted.join( "\n" )}` );
	}
	if ( increased.length > 0 ) {
		problems.push( `${increased.length} file(s) exceed their ${words.ledger} count:\n${increased.join( "\n" )}` );
	}
	if ( decreased.length > 0 ) {
		problems.push(
			`${decreased.length} baseline entr(ies) have fewer occurrences; run \`${words.updateCommand}\`:\n${
				decreased.join( "\n" )
			}`
		);
	}
	if ( missing.length > 0 ) {
		problems.push(
			`${missing.length} baseline entr(ies) name missing files; run \`${words.updateCommand}\`:\n${
				missing.join( "\n" )
			}`
		);
	}

	return { problems, nextBaseline, loweredCount, removedCount };
}
