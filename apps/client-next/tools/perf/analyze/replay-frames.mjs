/*
===========================================================================
replay-frames.mjs - group a --spans replay by work actually admitted.

node tools/perf/analyze/replay-frames.mjs FILE [--press]

The outer stages partition elapsed work. Renderer children are a second
breakdown of the render stage, never added to it. Between frames includes
scheduling, other tasks and idle time. It does not measure GPU duration.
===========================================================================
*/
import { readFileSync } from "node:fs";

const budget = 1000 / 240;
const outer = [
	"crowd-publication",
	"input-state-frontend",
	"character-presentation",
	"world-stream",
	"ui",
	"render-preparation-submit",
	"hover",
	"audio"
];
const inner = [ "renderer-setup", "world-prepare", "character-prepare", "labels-portraits", "submit" ];
const commands = [
	"createBuffer",
	"createBindGroup",
	"writeBuffer",
	"writeBuffer bytes",
	"bundle draws recorded",
	"recorded draw",
	"recorded drawIndexed",
	"recorded drawIndirect",
	"recorded drawIndexedIndirect",
	"bundles executed",
	"bundle draws executed",
	"pass draws",
	"terrain dispatches",
	"dispatches"
];

function mean( values ) {
	return values.reduce( ( a, b ) => a + b, 0 ) / values.length;
}

function percentile( sorted, fraction ) {
	return sorted[Math.ceil( sorted.length * fraction ) - 1];
}

function signature( counters ) {
	const tags = [];
	if ( counters["hud-motion n"] ) tags.push( "pins" );
	if ( counters["ui-assembly n"] ) tags.push( "HUD" );
	if ( counters["presentation-selection n"] ) tags.push( "events" );
	if ( counters["crowd-completed"] ) tags.push( "publish" );
	if ( counters["crowd-planned"] ) tags.push( "plan" );
	if ( counters["crowd-upload"] ) tags.push( "upload" );
	else if ( !counters["crowd-reused"] && counters["@character-prepare"] !== undefined ) tags.push( "prepare" );
	return tags.join( "+" ) || "reuse";
}

function costs( rows, fields, prefix = "" ) {
	return Object.fromEntries( fields.map( field => [ field, mean( rows.map( r => r[2][prefix + field] ?? 0 ) ) ] ) );
}

/*
================
details

Nested measurements overlap their owners. Compare late and on-time
frames within the same kind of work, including zeros for skipped work.
A difference is an association, not the time saved by removing a stage.
================
*/
function details( rows ) {
	const names = new Set(), late = [], onTime = [];
	for ( const row of rows ) {
		(row[0] > budget ? late : onTime).push( row );
		for ( const name of Object.keys( row[2] ) ) {
			if (
				name.startsWith( "@" ) && /^@(batch|hud)-/.test( name ) || name === "encode-frame" ||
				(name.startsWith( "upload-" ) || name.startsWith( "ui-" )) && name + " n" in row[2]
			) names.add( name );
		}
	}
	return Object.fromEntries( [ ...names ].map( name => {
		const value = row => row[2][name] ?? 0;
		const sorted = rows.map( value ).sort( ( a, b ) => a - b );
		return [ name, {
			meanMs: mean( sorted ),
			p95Ms: percentile( sorted, .95 ),
			lateMinusOnTimeMs: late.length && onTime.length ?
				mean( late.map( value ) ) - mean( onTime.map( value ) ) :
				null
		} ];
	} ) );
}

function summarize( [work, rows] ) {
	const times = rows.map( row => row[0] ).sort( ( a, b ) => a - b );
	const outerMs = costs( rows, outer, "@" );
	const renderMs = costs( rows, inner, "@" );
	return {
		work,
		frames: rows.length,
		meanMs: mean( times ),
		p50Ms: percentile( times, 0.5 ),
		p95Ms: percentile( times, 0.95 ),
		p99Ms: percentile( times, 0.99 ),
		maxMs: times.at( -1 ),
		overBudget: times.filter( t => t > budget ).length,
		excessMs: times.reduce( ( sum, t ) => sum + Math.max( 0, t - budget ), 0 ),
		outerMs,
		unattributedMs: mean( times ) - Object.values( outerMs ).reduce( ( a, b ) => a + b, 0 ),
		renderMs,
		details: details( rows ),
		renderOtherMs: outerMs["render-preparation-submit"] - Object.values( renderMs ).reduce( ( a, b ) => a + b, 0 ),
		commands: rows.some( r => r[2].writeBuffer !== undefined ) ? costs( rows, commands ) : undefined
	};
}

const replay = JSON.parse( readFileSync( process.argv[2], "utf8" ).replace( /^\uFEFF/, "" ) );
let rows = replay.probe?.stageRows;
if ( !rows?.length ) throw Error( "Capture the replay with --spans first" );
if ( process.argv.includes( "--press" ) ) {
	const { startAtMs, endAtMs } = replay.press ?? {};
	if ( !Number.isFinite( startAtMs ) || !Number.isFinite( endAtMs ) ) throw Error( "Missing press timestamps" );
	rows = rows.filter( row => {
		const at = replay.probe.timeOriginMs + row[3];
		return at >= startAtMs && at <= endAtMs;
	} );
	if ( !rows.length ) throw Error( "No frames within the recorded press" );
}
const groups = new Map(), between = [];
for ( const [index, row] of rows.entries() ) {
	const key = signature( row[2] );
	if ( !groups.has( key ) ) groups.set( key, [] );
	groups.get( key ).push( row );
	if ( index ) between.push( row[3] - rows[index - 1][3] - rows[index - 1][0] );
}
console.log( JSON.stringify(
	{
		budgetMs: budget,
		hidden: replay.hidden,
		entryMs: replay.entryMs,
		input: replay.input,
		cameraQueries: replay.probe.countTotals["camera-queries"],
		meanBetweenMs: between.length ? mean( between ) : null,
		frames: replay.frames,
		presentation: replay.presentation,
		groups: [ ...groups ].map( summarize ).sort( ( a, b ) => b.excessMs - a.excessMs )
	},
	( key, value ) => typeof value === "number" ? Number( value.toFixed( 3 ) ) : value,
	2
) );
