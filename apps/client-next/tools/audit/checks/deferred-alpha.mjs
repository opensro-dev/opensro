/*
===========================================================================

deferred-alpha.mjs - the port's deferred particles against original AEC0D0, 410890 and AEC4B0

Run by the BSR audit (pnpm audit:bsr --verify). Three comparisons, each
against tools/native/native-deferred-alpha.py in one of its modes:

  alpha   the deferred fader's step (AEC0D0) over alpha, last frame,
          request and delta, with the instance null
  points  the query point's normalization (410890) on float triples
  routes  the render route (AEC4B0): hidden, deferred or immediate, with
          the backend and instance held active and the transform, tick,
          draw and queue as stubs (the route is compared, not the callees)

Writes temp/artifacts/bsr-parity/deferred-alpha-native.json with the
source's hash, so the report names the code it checked.

===========================================================================
*/
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { CLIENT_ROOT, loadClientModule, reportFolder, runOracle, sha256, writeReport } from "../harness.mjs";

const SOURCE = "src/engine/foundation/animation/deferred-particles.ts";
const ORACLE = "tools/native/native-deferred-alpha.py";
const REPORT = "deferred-alpha-native.json";
const FORMAT = "sro-original-deferred-alpha-v1";
// The fader's inputs: alpha bytes at the ends and middle, the last frame
// before, at and after the current one, and deltas from none to 3 s.
const ALPHAS = [ 0, 1, 127, 254, 255 ];
const LAST_FRAMES = [ 98, 99, 100 ];
const DELTAS = [ 0, 1, 4, 16, 50, 199, 3000 ];
const CURRENT_FRAME = 100;
// Fixed triples (zero, ordinary, negative, tiny and huge), then 100
// trigonometric ones rounded to float32.
const FIXED_POINTS = [ [ 0, 0, 0 ], [ 1, 2, 3 ], [ -1, -2, 3 ], [ 1e-30, 2e-30, 3e-30 ], [ 1e20, 1e20, 1e20 ] ];
const GENERATED_POINTS = 100;
const ORIGIN = [ 0, 0, 0 ];
const QUERY_SCALE = 2;
// The render route's inputs: the night offset byte and four switches.
const ROUTE_OFFSETS = [ 0, 1, 11, 255 ];
const SWITCH = [ false, true ];
const FUNCTION_VA = 0xAEC0D0;
const NORMALIZATION_VA = 0x410890;
const ROUTE_VA = 0xAEC4B0;
const CONTROL_WORD = "0x027f";
const QUALIFICATION = "Original AEC0D0/410890/AEC4B0 instructions. Alpha comparison uses a null instance. " +
	"Route comparison holds backend/instance active and stubs transform, tick, draw and queue boundaries; " +
	"it does not certify those callees.";

/*
================
grid

Every combination of the named axes, the first axis outermost.
================
*/
function grid( axes ) {
	let rows = [ {} ];
	for ( const [name, values] of axes ) {
		rows = rows.flatMap( row => values.map( value => ({ ...row, [name]: value }) ) );
	}
	return rows;
}

/*
================
generatedPoint
================
*/
function generatedPoint( i ) {
	return [ Math.sin( i ) * 1234, Math.cos( i * 1.7 ) * 9876, Math.sin( i * 0.1 ) * 0.001 ].map( Math.fround );
}

/*
================
compareAlpha

The fader cases; returns how many ran.
================
*/
function compareAlpha( deferred ) {
	const cases = grid( [ [ "alpha", ALPHAS ], [ "last", LAST_FRAMES ], [ "requested", SWITCH ], [ "delta", DELTAS ] ] )
		.map( c => ({ ...c, visible: !c.requested, frame: CURRENT_FRAME }) );
	const projected = cases.map( c => {
		const row = { alpha: c.alpha, last: c.last, visible: c.visible };
		deferred.advanceDeferredAlpha( row, c.requested, c.frame, c.delta );
		return row;
	} );
	assert.deepEqual( projected, runOracle( ORACLE, cases ) );
	return cases.length;
}

/*
================
comparePoints

The normalization cases; returns how many ran.
================
*/
function comparePoints( deferred ) {
	const generated = Array.from( { length: GENERATED_POINTS }, ( _, i ) => generatedPoint( i + 1 ) );
	const vectors = [ ...FIXED_POINTS, ...generated ];
	const port = vectors.map( v => deferred.particleQueryPoint( ORIGIN, v, QUERY_SCALE ) );
	assert.deepEqual( port, runOracle( ORACLE, vectors, [ "--points" ] ) );
	return vectors.length;
}

/*
================
compareRoutes

The render route cases; returns how many ran.
================
*/
function compareRoutes( deferred ) {
	const routes = grid( [
		[ "offset", ROUTE_OFFSETS ],
		[ "supported", SWITCH ],
		[ "enabled", SWITCH ],
		[ "nightOnly", SWITCH ],
		[ "night", SWITCH ]
	] );
	const port = routes.map( r =>
		deferred.particleRenderRoute( r.offset, r.supported, r.enabled, r.nightOnly, r.night )
	);
	assert.deepEqual( port, runOracle( ORACLE, routes, [ "--routes" ] ) );
	return routes.length;
}

/*
================
main
================
*/
async function main() {
	const deferred = await loadClientModule( SOURCE );
	const cases = compareAlpha( deferred );
	const normalizationCases = comparePoints( deferred );
	const routeCases = compareRoutes( deferred );
	const report = {
		routeCases,
		routeFunctionVa: ROUTE_VA,
		normalizationCases,
		format: FORMAT,
		functionVa: FUNCTION_VA,
		normalizationFunctionVa: NORMALIZATION_VA,
		floatingControlWord: CONTROL_WORD,
		cases,
		sourceSha256: sha256( fs.readFileSync( path.join( CLIENT_ROOT, SOURCE ) ) ),
		differences: 0,
		qualification: QUALIFICATION
	};
	writeReport( reportFolder( "bsr-parity" ), report, REPORT );
	console.log( JSON.stringify( report ) );
}

await main();
