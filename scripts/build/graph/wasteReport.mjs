/*
===========================================================================

wasteReport.mjs - the reruns that wrote the bytes the build already had

A build already sees when a step reruns and produces byte-identical
output: the action store keeps an object whose bytes it already holds
(store.mjs putObject), and a lane's claims hash to the digests the last
build committed. Until now that was at most a log line, and the reason a
step ran again could stay vague ("code lane changed" named no file,
2026-12-04); each over-keyed input was found by hand, about 40 minutes
per rehearsal.

The store now keeps each key's parts with its record, and the last two
runs of every action by name (store.mjs noteByName); lanes keep per-file
code digests and output digests (laneMemo.mjs). This module diffs the
run a build just stored against the run it replaced: a rerun whose
outputs are byte-identical is waste, and the diff names the key part
that moved (an input file, a code file, a discovered read, the params,
the toolchain). formatWasteLines puts the rows and their total seconds
in the build summary; writeWasteReport keeps them as the run's evidence
(.generated/build-waste.json).

Rows are advice for whoever trims the keys, never a gate: a row needs a
previous run, identical output bytes and a part that can be named, so a
first build and a rerun only an output tamper explains stay silent.

===========================================================================
*/
import { readdir } from "node:fs/promises";
import path from "node:path";
import { generatedPath } from "../../lib/generatedRoot.mjs";
import { publishBytesAtomically } from "../shared/atomicPublish.mjs";
import { readJsonOrUndefined } from "../shared/jsonOut.mjs";
import { BY_NAME_FOLDER, BY_NAME_FORMAT, BY_NAME_VERSION } from "./store.mjs";

// The evidence file's name in the generated root, beside the claim
// audit's (publicationAudit.mjs unclaimed-assets.json).
const WASTE_REPORT_NAME = "build-waste.json";
// The evidence file's format tag and version.
const WASTE_REPORT_FORMAT = "sro-build-waste";
const WASTE_REPORT_VERSION = 1;
// How many moved parts one summary row names before the rest are a count.
const MAX_MOVED_SHOWN = 5;
// Decimal places a row's seconds keep in the evidence file.
const SECOND_PLACES = 3;

/*
================
movedPairNames

The names whose digest differs between two [name, digest] lists, or
that only one side holds, in the later list's order then the earlier
list's. The lists a record keeps (inputs, code files, reads) are sorted
when written; the digests are opaque strings compared whole.
================
*/
export function movedPairNames( before, after ) {
	const beforeByName = new Map( before ?? [] );
	const afterByName = new Map( after ?? [] );
	const moved = [];
	for ( const [name, digest] of afterByName ) {
		if ( beforeByName.get( name ) !== digest ) moved.push( name );
	}
	for ( const name of beforeByName.keys() ) {
		if ( !afterByName.has( name ) ) moved.push( name );
	}
	return moved;
}

/*
================
movedActionParts

What moved between the previous run a by-name note keeps and the run
that replaced it, named as a reader needs: an input file, a file of the
code closures, a discovered read (root/name), the params, the Python
toolchain. A code entry whose hash moved while no counted file did (a
toolchain-only move is named as such; anything else is the entry itself)
is named by its file. Empty when the parts cannot say — a record from
before parts were kept, or nothing the parts cover moved.
================
*/
export function movedActionParts( previous, current ) {
	if ( !previous?.parts || !current?.parts ) return [];
	const before = previous.parts, after = current.parts;
	const moved = [];
	for ( const name of movedPairNames( before.inputs, after.inputs ) ) moved.push( `input ${name}` );
	const codeFiles = movedPairNames( before.codeFiles, after.codeFiles );
	for ( const file of codeFiles ) moved.push( `code file ${file}` );
	if ( codeFiles.length === 0 ) {
		for ( const entry of movedPairNames( before.code, after.code ) ) moved.push( `code ${path.basename( entry )}` );
	}
	if ( (before.toolchain ?? null) !== (after.toolchain ?? null) ) moved.push( "python toolchain" );
	if ( JSON.stringify( before.params ?? null ) !== JSON.stringify( after.params ?? null ) ) moved.push( "params" );
	for ( const name of movedPairNames( discoveredPairs( previous ), discoveredPairs( current ) ) ) {
		moved.push( `read ${name}` );
	}
	return moved;
}

/*
================
discoveredPairs

A run's discovered reads (store.mjs records [root, name, digest]) as the
[name, digest] pairs movedPairNames diffs.
================
*/
function discoveredPairs( run ) {
	return (run.discovered ?? []).map( ( [root, name, digest] ) => [ `${root}/${name}`, digest ] );
}

/*
================
outputsMatch

Whether two by-name runs wrote the same outputs: the same names with
the same content digests.
================
*/
function outputsMatch( previous, current ) {
	const pairs = run => JSON.stringify( [ ...(run.outputs ?? []) ].sort() );
	return pairs( previous ) === pairs( current );
}

/*
================
collectGraphWaste

The waste rows of the graph actions one build stored, read from the
store's by-name notes: every action whose latest run was stored at or
after sinceMs, replaced a run under another key or over moved reads,
wrote byte-identical outputs, and has a moved part to name. Sorted by
wasted seconds, slowest first.
================
*/
export async function collectGraphWaste( storeRoot, sinceMs ) {
	const folder = path.join( storeRoot, BY_NAME_FOLDER );
	const rows = [];
	for ( const file of await readdir( folder ).catch( () => [] ) ) {
		if ( !file.endsWith( ".json" ) ) continue;
		const row = wasteRow( await readJsonOrUndefined( path.join( folder, file ) ), sinceMs );
		if ( row ) rows.push( row );
	}
	return rows.sort( ( left, right ) => right.seconds - left.seconds );
}

/*
================
wasteRow

One by-name note as a waste row, or undefined: the note must be current
(stored by the build that asks), hold a previous run, price the run, and
the run must have written the previous run's bytes for a named reason.
================
*/
function wasteRow( noted, sinceMs ) {
	if ( noted?.format !== BY_NAME_FORMAT || noted.version !== BY_NAME_VERSION ) return undefined;
	if ( typeof noted.at !== "number" || noted.at < sinceMs ) return undefined;
	const { current, previous } = noted;
	if ( !current || !previous || typeof current.seconds !== "number" ) return undefined;
	if ( !outputsMatch( previous, current ) ) return undefined;
	const moved = movedActionParts( previous, current );
	if ( moved.length === 0 ) return undefined;
	return { step: noted.name, seconds: current.seconds, moved };
}

/*
================
formatWasteLines

The summary's waste report: the total wasted seconds and one line per
row (slowest first, as collectGraphWaste and the lane memo hand them
over), each naming the parts that moved. No row still prints the total.
================
*/
export function formatWasteLines( rows ) {
	const total = rows.reduce( ( sum, row ) => sum + row.seconds, 0 );
	if ( rows.length === 0 ) return [ "Wasted reruns: none (0.0s)" ];
	const lines = [ `Wasted reruns (ran again and wrote the same bytes): ${total.toFixed( 1 )}s total` ];
	for ( const row of rows ) {
		lines.push( `  ${row.step}: ${row.seconds.toFixed( 1 )}s - moved: ${shownMoved( row.moved )}` );
	}
	return lines;
}

/*
================
shownMoved

A row's moved parts for one summary line: the first MAX_MOVED_SHOWN,
then how many more.
================
*/
function shownMoved( moved ) {
	if ( moved.length <= MAX_MOVED_SHOWN ) return moved.join( ", " );
	const rest = moved.length - MAX_MOVED_SHOWN;
	return `${moved.slice( 0, MAX_MOVED_SHOWN ).join( ", " )} (+${rest} more)`;
}

/*
================
writeWasteReport

The run's evidence: the rows and their total, as JSON in the generated
root (build-waste.json). Returns the file written.
================
*/
export async function writeWasteReport( rows ) {
	const rounded = rows.map( row => ({ ...row, seconds: roundSeconds( row.seconds ) }) );
	const total = rounded.reduce( ( sum, row ) => sum + row.seconds, 0 );
	const report = {
		format: WASTE_REPORT_FORMAT,
		version: WASTE_REPORT_VERSION,
		at: new Date().toISOString(),
		totalSeconds: roundSeconds( total ),
		rows: rounded
	};
	const file = generatedPath( WASTE_REPORT_NAME );
	await publishBytesAtomically( file, Buffer.from( `${JSON.stringify( report, null, "\t" )}\n` ), { claim: false } );
	return file;
}

/*
================
roundSeconds
================
*/
function roundSeconds( seconds ) {
	const factor = 10 ** SECOND_PLACES;
	return Math.round( seconds * factor ) / factor;
}
