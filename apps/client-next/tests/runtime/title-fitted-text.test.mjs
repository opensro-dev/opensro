/*
===========================================================================

title-fitted-text.test.mjs - the login box's server name keeps to its field

Owner, 2026-12-12: "OpenSRO [TEST]" ran past the server field. A name that
fits draws as authored; one too wide draws in the retail narrow face; one
wider still glides inside the field, its hidden edge fading.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fontAtlas } from "../helpers/ui-fixture.mjs";

const { fittedText, glideOffset } = await import( "../../src/engine/runtime/ui/title/draw/fitted-text.ts" );
const { expandTextRuns } = await import( "../../src/engine/foundation/rendering/text-run.ts" );
const { NARROW_FONT_INDEX, titleTextWidth } = await import(
	"../../src/engine/foundation/rendering/ui-glyphs.ts"
);

// The login layout's server field at 1600x900 (GDR_STA_SERVER: centred, face 0).
const FIELD = /** @type {[number, number, number, number]} */ ([ 766, 545, 86, 20 ]);
const NODE = { hAlign: 1, vAlign: 1, fontIndex: 0 };
// The field's inner margin (fitted-text.ts).
const INSET = 2;
const INNER_LEFT = FIELD[0] + INSET, INNER_RIGHT = FIELD[0] + FIELD[2] - INSET;
const LONG_NAME = "OpenSRO Eternity [TEST] Europe";
// A long enough look to see the glide's whole cycle.
const CYCLE_SAMPLE_MS = 30_000, SAMPLE_STEP_MS = 50;

/*
================
drawName

The glyph quads fittedText lays down for name at now.
================
*/
function drawName( name, now = 0 ) {
	const frame = /** @type {any} */ ({
		data: { font: fontAtlas },
		quads: [],
		paths: [],
		full: [ 0, 0, 1600, 900 ],
		view: { input: { now } }
	});
	fittedText( frame, /** @type {any} */ (NODE), name, FIELD );
	return { runs: frame.quads, glyphs: expandTextRuns( frame.quads ) };
}

/*
================
inkSpan

The left and right of the glyphs' ink, each glyph cut to its clip.
================
*/
function inkSpan( glyphs ) {
	const left = Math.min( ...glyphs.map( q => Math.max( q.rect[0], q.clip[0] ) ) );
	const right = Math.max( ...glyphs.map( q => Math.min( q.rect[0] + q.rect[2], q.clip[0] + q.clip[2] ) ) );
	return { left, right };
}

test("a name that fits draws once, as the field authors it", () => {
	const { runs, glyphs } = drawName( "OpenSRO" );
	assert.equal( runs.length, 1 );
	const { left, right } = inkSpan( glyphs );
	assert.ok( left >= INNER_LEFT && right <= INNER_RIGHT, `${left}..${right}` );
	assert.ok( Math.abs( (left + right) / 2 - (FIELD[0] + FIELD[2] / 2) ) <= 2, "centred" );
});

test("a name too wide for face 0 draws whole in the narrow face, inside the field", () => {
	const name = "OpenSRO [TEST]";
	assert.ok( titleTextWidth( fontAtlas, name ) > INNER_RIGHT - INNER_LEFT, "the case the owner saw" );
	assert.ok( titleTextWidth( fontAtlas, name, { fontIndex: NARROW_FONT_INDEX } ) <= INNER_RIGHT - INNER_LEFT );
	const { runs, glyphs } = drawName( name );
	assert.equal( runs.length, 1, "one still run, no glide" );
	assert.equal( glyphs.length, Array.from( name ).length, "every letter drawn" );
	const { left, right } = inkSpan( glyphs );
	assert.ok( left >= INNER_LEFT && right <= INNER_RIGHT, `${left}..${right}` );
});

test("a name wider still glides inside the field, from its start to its end and back", () => {
	let sawStart = false, sawEnd = false;
	for ( let now = 0; now < CYCLE_SAMPLE_MS; now += SAMPLE_STEP_MS ) {
		const { glyphs } = drawName( LONG_NAME, now );
		for ( const q of glyphs ) {
			const inside = q.clip[0] >= INNER_LEFT && q.clip[0] + q.clip[2] <= INNER_RIGHT;
			assert.ok( inside, `clipped to the field's inside: ${q.clip}` );
		}
		const visible = glyphs.filter( q => q.color[3] === 1 );
		const span = inkSpan( visible );
		sawStart ||= span.left <= INNER_LEFT + 1;
		sawEnd ||= span.right >= INNER_RIGHT - 1;
	}
	assert.ok( sawStart, "the start shows at rest" );
	assert.ok( sawEnd, "the end shows after the glide" );
});

test("letters at an edge that hides more of the name fade; the shown edge stays sharp", () => {
	const { glyphs } = drawName( LONG_NAME, 0 );
	const byLeft = [ ...glyphs ].sort( ( a, b ) => a.rect[0] - b.rect[0] );
	assert.equal( byLeft[0].color[3], 1, "at rest the start is fully shown" );
	assert.ok( byLeft[byLeft.length - 1].color[3] < 1, "the last visible letter fades into the hidden end" );
});

test("the glide rests at both ends and eases between them", () => {
	const travel = 40;
	assert.equal( glideOffset( travel, 0 ), 0 );
	const samples = Array.from(
		{ length: CYCLE_SAMPLE_MS / SAMPLE_STEP_MS },
		( _, i ) => glideOffset( travel, i * SAMPLE_STEP_MS )
	);
	assert.equal( Math.max( ...samples ), travel );
	assert.equal( Math.min( ...samples ), 0 );
	for ( let i = 1; i < samples.length; i++ ) {
		assert.ok( Math.abs( samples[i] - samples[i - 1] ) <= travel / 10, "no jump between samples" );
	}
});
