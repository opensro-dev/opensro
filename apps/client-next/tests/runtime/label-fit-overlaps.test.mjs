/*
===========================================================================

label-fit-overlaps.test.mjs - the label fitting keeps colliding text whole

Issue #3674: the port's overlap repair (ui-glyphs resolveTextOverlaps)
cut every label whose ink entered a neighbouring text box to "Compe...",
"Retained ...", "Guild ma...". Port-only, not native (owner 2026-11-21:
the default, no row): a colliding label wraps inside its box, slides
clear of its neighbours' boxes, or stays whole where its ink misses
theirs; only a label none of those places is shortened.

The unit cases lay text with the published font; the window cases drive
the UI gallery recipes the issue names and read the scene back to text.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { classicUiFixture, fontAtlas } from "../helpers/ui-fixture.mjs";

const { titleText, resolveTextOverlaps } = await import( "../../src/engine/foundation/rendering/ui-glyphs.ts" );
const { expandTextRuns } = await import( "../../src/engine/foundation/rendering/text-run.ts" );
const { extendedRecipes } = await import( "../../tools/ui-gallery/extended.ts" );
const { OPENERS } = await import( "../../tools/ui-gallery/entry-recipes.mjs" );
const { guildSnapshot, seedJourney } = await import( "../../tools/ui-gallery/scenarios.ts" );

/**
 * @typedef {[number, number, number, number]} Rect
 */

/** @type {Rect} */
const CLIP = [ 0, 0, 1600, 900 ];
/** @type {Rect} */
const WHITE = [ 1, 1, 1, 1 ];
// Glyphs on one baseline further apart than this are separate texts.
const WORD_GAP = 6;
// Glyphs of one line end within the font's descent of each other.
const BASELINE_SLACK = 4;
// Glyph cells may share an edge; an overlap deeper than this is ink on ink.
const INK_SLACK = .5;

// Each atlas cell's character, by its top-left corner.
const CHARACTERS = new Map();
for ( const face of Object.values( fontAtlas.fonts ) ) {
	for ( const [code, glyph] of Object.entries( face.glyphs ) ) {
		const key = Math.round( glyph.x ) + "," + Math.round( glyph.y );
		if ( !CHARACTERS.has( key ) ) CHARACTERS.set( key, String.fromCodePoint( Number( code ) ) );
	}
}

/*
================
character
================
*/
function character( glyph ) {
	const key = Math.round( glyph.uv[0] * fontAtlas.atlasWidth ) + "," +
		Math.round( glyph.uv[1] * fontAtlas.atlasHeight );
	return CHARACTERS.get( key ) ?? "?";
}

/*
================
lines

The text of each drawn line: consecutive glyphs on one bottom edge (within
the font's descent) with no gap wider than WORD_GAP, in paint order, as
{ text, rect } with the line's left, top, right and bottom.
================
*/
function lines( quads ) {
	/** @type {{ text: string; rect: number[]; }[]} */
	const out = [];
	/** @type {readonly number[] | null} */
	let previous = null;
	for ( const glyph of expandTextRuns( quads ).filter( q => q.texture === fontAtlas.image ) ) {
		const [x, y, w, h] = glyph.rect, line = out.at( -1 );
		if (
			!line || !previous || Math.abs( y + h - (previous[1] + previous[3]) ) > BASELINE_SLACK ||
			x < previous[0] || x - (previous[0] + previous[2]) > WORD_GAP
		) {
			out.push( { text: character( glyph ), rect: [ x, y, x + w, y + h ] } );
		} else {
			line.text += character( glyph );
			line.rect = [
				Math.min( line.rect[0], x ),
				Math.min( line.rect[1], y ),
				Math.max( line.rect[2], x + w ),
				Math.max( line.rect[3], y + h )
			];
		}
		previous = glyph.rect;
	}
	return out;
}

/*
================
inkCrossings

The pairs of text runs whose glyphs overlap: one label drawn on another.
================
*/
function inkCrossings( quads ) {
	const runs = quads.filter( q => q.run && q.texture === fontAtlas.image ).map( q => expandTextRuns( [ q ] ) );
	const out = [];
	for ( let i = 0; i < runs.length; i++ ) {
		for ( let j = i + 1; j < runs.length; j++ ) {
			const crossed = runs[i].some( a =>
				runs[j].some( b =>
					Math.min( a.rect[0] + a.rect[2], b.rect[0] + b.rect[2] ) - Math.max( a.rect[0], b.rect[0] ) >
						INK_SLACK &&
					Math.min( a.rect[1] + a.rect[3], b.rect[1] + b.rect[3] ) - Math.max( a.rect[1], b.rect[1] ) >
						INK_SLACK
				)
			);
			if ( crossed ) {
				out.push( [
					lines( [ quads.filter( q => q.run )[i] ] ),
					lines( [ quads.filter( q => q.run )[j] ] )
				] );
			}
		}
	}
	return out;
}

/*
================
inkRight

The right edge of a run's drawn glyphs.
================
*/
function inkRight( quads ) {
	return Math.max( ...expandTextRuns( quads ).map( q => q.rect[0] + q.rect[2] ) );
}

// ============================================================================

test("a label with a space wraps inside its box's columns", () => {
	/** @type {Rect} */
	const box = [ 34, 106, 64, 19 ];
	const label = titleText( fontAtlas, "Retained number", box, CLIP, WHITE, { hAlign: 1, vAlign: 0 } );
	const count = titleText( fontAtlas, "48", [ 105, 106, 41, 19 ], CLIP, WHITE, { overflow: "clip", vAlign: 0 } );
	const drawn = lines( resolveTextOverlaps( [ ...label, ...count ] ) );
	assert.deepEqual( drawn.map( l => l.text ), [ "Retained", "number", "48" ] );
	for ( const line of drawn.slice( 0, 2 ) ) {
		assert.ok( line.rect[0] >= box[0] && line.rect[2] <= box[0] + box[2], `${line.text} inside its box` );
	}
	assert.ok( drawn[0].rect[3] <= drawn[1].rect[1] + 3, "the second line sits under the first" );
});

test("a wrap that would reach the rows above and below is refused", () => {
	// The split box's label with a row 2 pixels over and under its box:
	// the pair (two ink heights and a pixel) is taller than the 19-pixel
	// box, so it would put ink in both rows.
	/** @type {Rect} */
	const box = [ 34, 106, 64, 19 ];
	const label = titleText( fontAtlas, "Retained number", box, CLIP, WHITE, { hAlign: 1, vAlign: 0 } );
	const count = titleText( fontAtlas, "48", [ 105, 106, 41, 19 ], CLIP, WHITE, { overflow: "clip", vAlign: 0 } );
	const above = titleText( fontAtlas, "Above", [ 34, 92, 64, 12 ], CLIP, WHITE, { hAlign: 1, vAlign: 1 } );
	const below = titleText( fontAtlas, "Below", [ 34, 127, 64, 12 ], CLIP, WHITE, { hAlign: 1, vAlign: 1 } );
	const painted = resolveTextOverlaps( [ ...above, ...label, ...count, ...below ] );
	const drawn = lines( painted ).map( l => l.text );
	assert.ok( !drawn.includes( "number" ), `no wrapped second line in ${JSON.stringify( drawn )}` );
	assert.ok( drawn.includes( "Retained ..." ), "a value-style label falls back to its shortened run" );
	assert.deepEqual( inkCrossings( painted ), [] );
	// Without the rows the same label wraps (the case above).
	assert.ok( lines( resolveTextOverlaps( [ ...label, ...count ] ) ).some( l => l.text === "number" ) );
});

test("a single word slides clear of its neighbour's box, at most its overflow", () => {
	// ifguildwaragree.txt: the stake label (33, 51 wide) and the gold field
	// at 108, laid at the window's origin.
	/** @type {Rect} */
	const box = [ 33, 117, 51, 14 ];
	/** @type {Rect} */
	const field = [ 108, 117, 71, 14 ];
	const label = titleText( fontAtlas, "Compensation", box, CLIP, WHITE, { vAlign: 1, label: true } );
	const gold = titleText( fontAtlas, "400", field, CLIP, WHITE, { hAlign: 2, vAlign: 1 } );
	const painted = resolveTextOverlaps( [ ...label, ...gold ] );
	const [stake] = lines( painted );
	assert.equal( stake.text, "Compensation" );
	assert.ok( stake.rect[2] <= field[0], `ends at ${stake.rect[2]}, before the field` );
	assert.ok(
		inkRight( label ) - stake.rect[2] <= inkRight( label ) - box[0] - box[2],
		"moved no more than it overflowed"
	);
});

test("a label stays whole where its ink misses a centred neighbour's ink; a value keeps to its field", () => {
	// ifapprenticeship.txt row: "Lv" (156, 14), the slot at 172 (19 wide)
	// with no room to slide, the rank name centred in 104 at 201.
	const lv = titleText( fontAtlas, "Lv", [ 156, 46, 14, 17 ], CLIP, WHITE, { vAlign: 1 } );
	const rank = titleText( fontAtlas, "Member", [ 201, 46, 104, 17 ], CLIP, WHITE, { hAlign: 1, vAlign: 1 } );
	const slot = label =>
		titleText( fontAtlas, "80(80)", [ 172, 46, 19, 17 ], CLIP, WHITE, { vAlign: 1, ...(label ? { label } : {}) } );
	const drawn = label => lines( resolveTextOverlaps( [ ...lv, ...slot( label ), ...rank ] ) ).map( l => l.text );
	assert.deepEqual( drawn( true ), [ "Lv80(80)", "Member" ] );
	// The character panel's honour value cut to its 28-pixel field is the
	// same rule: a value never runs past its field's art.
	assert.deepEqual( drawn( false ), [ "Lv8...", "Member" ] );
});

// ============================================================================

/*
================
openRecipe

The scene a gallery recipe settles into. "open-window:<panel>" opens a registry panel the way its sidebar
button does; "opener:<name>" runs the gallery's opener of that name;
"seeded" opens nothing, for a window seed's state shows by itself. seed
edits the fixture's state before anything opens.
================
*/
async function openRecipe( id, seed = state => state ) {
	const recipe = id === "seeded" ? { open: () => {} } : id.startsWith( "open-window:" ) ?
		{ open: context => context.ui.event( { kind: "activate", id } ) } :
		id.startsWith( "opener:" ) ?
		{ open: context => OPENERS[id.slice( "opener:".length )]( context, context.step ) } :
		extendedRecipes.find( r => r.id === id );
	assert.ok( recipe, id );
	// The native windows, the classic Item Mall too (#3971).
	const f = classicUiFixture();
	let now = 0, seen = null;
	f.state.gameplay.social = guildSnapshot();
	seed( f.state );
	const step = async () => {
		for ( let i = 0; i < 6; i++ ) seen = f.ui.step( f.state, now += 300 ) ?? seen;
	};
	await step();
	// The gallery's recipe context, built on the test fixture (extended.ts RecipeContext).
	await recipe.open(
		/** @type {any} */ ({
			...f,
			state: f.state,
			step,
			advance: milliseconds => {
				now += milliseconds;
			},
			controls: () => seen?.controls ?? []
		})
	);
	await step();
	await step();
	const quads = f.scenes.at( -1 ).quads;
	f.dispose();
	return quads;
}

// Each recipe the issue names, the lines its label is drawn in and the
// shortened run the old repair cut it to.
const WINDOWS = [
	{ id: "breadth:guild-union", on: [ "Number of", "guilds" ], cut: "Number o..." },
	{ id: "open-window:Guild", on: [ "Guild master" ], cut: "Guild ma..." },
	{ id: "reach:guild-war-agreement", on: [ "Reward" ], cut: "Compe..." },
	{ id: "inspect:guild-war-declaration", on: [ "Reward" ], cut: "Compe..." },
	{ id: "inspect:inventory-split", on: [ "Retained", "number", "Distributed", "number" ], cut: "Retained ..." },
	// #3712: the academy's level value, the matching search labels and
	// the job ranking's title of level.
	{ id: "breadth:academy-master", on: [ "Lv80(80)" ], cut: "Lv8..." },
	{ id: "inspect:academy-matching", on: [ "Recruitment", "Condition", "Honor", "Grade" ], cut: "Recr..." },
	{ id: "opener:Job ranking", on: [ "Apprentice Merchant" ], cut: "Apprentice M..." }
];

for ( const { id, on, cut } of WINDOWS ) {
	test(`${id}: ${on.join( " " )} is drawn whole and on no other text`, async () => {
		const quads = await openRecipe( id );
		const drawn = lines( quads ).map( l => l.text );
		for ( const text of on ) assert.ok( drawn.includes( text ), `${text} in ${JSON.stringify( drawn )}` );
		assert.ok( !drawn.some( text => text.endsWith( "..." ) && text.startsWith( cut.slice( 0, 3 ) ) ), "no cut" );
		assert.deepEqual( inkCrossings( quads ), [] );
	});
}

test("job standings separate personal and published scores across all jobs", async () => {
	for ( const job of [ 1, 2, 3 ] ) {
		const quads = await openRecipe( "seeded", state => {
			state.gameplay.job = { type: job, grade: 1, exp: 500, alias: "Reviewer", contribution: 6000 };
			state.gameplay.jobRanks = {
				opened: { job, kind: 1, sequence: 1 },
				lists: [ { job, kind: 1, rows: [ { rank: 1, alias: "GuildMember", grade: 1, value: 12655 } ] } ]
			};
		} );
		const drawn = lines( quads ).map( l => l.text );
		for (
			const label of [
				"Rank",
				"6,000",
				"12,655",
				"Your score this week",
				"Latest weekly standings",
				job === 1 ? "Donations" : "Contribution",
				"Page 1 / 1"
			]
		) {
			assert.ok( drawn.includes( label ), label + " in " + JSON.stringify( drawn ) );
		}
		assert.deepEqual( inkCrossings( quads ), [] );
	}
});

// The academy's dismiss plate (party/pt_button.ddj) is 44 pixels wide.
const DISMISS_PLATE = 44;

/*
================
lineNamed
================
*/
function lineNamed( quads, text ) {
	const line = lines( quads ).find( l => l.text === text );
	assert.ok( line, `${text} in ${JSON.stringify( lines( quads ).map( l => l.text ) )}` );
	return line;
}

test("a caption wider than its plate takes the narrow face (#3712)", async () => {
	const matching = await openRecipe( "inspect:academy-matching" );
	// The heads keep a gap; natively "Graduates" runs into "Member", and even
	// the narrow face fills its head to the rims.
	const alumni = lineNamed( matching, "Alumni" ), member = lineNamed( matching, "Member" );
	assert.ok( alumni.rect[2] + 4 < member.rect[0], `${alumni.rect} | ${member.rect}` );
	const dismiss = lineNamed( await openRecipe( "breadth:academy-master" ), "Dismiss" );
	assert.ok( dismiss.rect[2] - dismiss.rect[0] < DISMISS_PLATE - 4, `${dismiss.rect}` );
});

test("a grade column is headed Grade, not level (#3712)", async () => {
	for ( const id of [ "open-window:Guild", "opener:Job ranking" ] ) {
		const drawn = lines( await openRecipe( id ) ).map( l => l.text );
		assert.ok( drawn.some( text => text.startsWith( "Grade" ) ), `${id}: ${JSON.stringify( drawn )}` );
		assert.ok( !drawn.some( text => /^level|Level ?level/.test( text ) ), `${id}: ${JSON.stringify( drawn )}` );
	}
});

/*
================
artRect

The rect of a quad drawn from a texture whose path ends with name: the
first, or the nearest left of x (the window's own frame, not another
window's).
================
*/
function artRect( quads, name, x = Infinity ) {
	const rects = quads.filter( q => String( q.texture?.src ?? q.texture ).endsWith( name ) ).map( q => q.rect );
	const rect = x === Infinity ? rects[0] : rects.filter( r => r[0] < x ).sort( ( a, b ) => b[0] - a[0] )[0];
	assert.ok( rect, name );
	return rect;
}

// A full bag of 32 and one of 30 behind the 13 equipment slots.
const MALL_BAG = { inventorySlotCount: 13 + 32 + 30, equipmentSlotCount: 13 };

test("the merchant, stall and Item Mall labels stay inside their art (#3728)", async () => {
	// Merchant: natively "Repurchase" runs left out of the window; "Buy"
	// over "back" sits between the window frame and the buyback strip.
	const merchant = await openRecipe( "breadth:merchant" );
	const strip = artRect( merchant, "com_redeem_window.texture" ),
		frame = artRect( merchant, "mframe_wnd_left_side.texture", strip[0] );
	for ( const text of [ "Buy", "back" ] ) {
		const line = lineNamed( merchant, text );
		assert.ok( line.rect[0] > frame[0] && line.rect[2] <= strip[0], `${text} at ${line.rect}` );
		// The UI pass draws in push order, and the page's background tiles
		// are opaque: none under the line may come after its glyphs.
		const run = merchant.findIndex( q =>
			expandTextRuns( [ q ] ).some( g =>
				g.texture === fontAtlas.image && g.rect[0] >= line.rect[0] && g.rect[0] < line.rect[2] &&
				g.rect[1] < line.rect[3] && g.rect[1] + g.rect[3] > line.rect[1]
			)
		);
		const coverIndex = merchant.findLastIndex( q =>
			/com_bg_tile_\w+\.texture$/.test( String( q.texture?.src ?? q.texture ) ) &&
			q.rect[0] < line.rect[2] && q.rect[0] + q.rect[2] > line.rect[0] &&
			q.rect[1] < line.rect[3] && q.rect[1] + q.rect[3] > line.rect[1]
		);
		assert.ok(
			run >= 0 && coverIndex < run,
			`${text}: glyphs at ${run}, a background tile over them at ${coverIndex}`
		);
	}
	// The gallery's shop names its tab, as a real shop's refshoptab does:
	// "Potion", selected and so bold (glyphs this file's map does not name).
	const shopTab = artRect( merchant, "com_short_tab_on.texture" );
	assert.ok(
		lines( merchant ).some( l =>
			l.text.length === "Potion".length && l.rect[0] > shopTab[0] && l.rect[2] < shopTab[0] + shopTab[2] &&
			l.rect[1] > shopTab[1] && l.rect[3] < shopTab[1] + shopTab[3]
		),
		"a caption on the shop tab"
	);

	// Tabs: Magic Pang's selected "Equipment" (69 pixels bold) ran past
	// both edges of its 60-pixel tab; on, it reads in the narrow face
	// inside it. The stall's "Items to sell" (77 of its tab's 80 pixels in
	// bold) takes the regular weight.
	const pang = await openRecipe( "opener:Magic Pang" ), equipment = lineNamed( pang, "Equipment" );
	const pangTab = pang.find( q =>
		String( q.texture?.src ?? q.texture ).endsWith( "com_tab_on.texture" ) &&
		q.rect[0] < equipment.rect[2] && q.rect[0] + q.rect[2] > equipment.rect[0] &&
		q.rect[1] < equipment.rect[3] && q.rect[1] + q.rect[3] > equipment.rect[1]
	).rect;
	assert.ok(
		equipment.rect[0] >= pangTab[0] && equipment.rect[2] <= pangTab[0] + pangTab[2],
		`${equipment.rect} on ${pangTab}`
	);
	const stall = await openRecipe( "seeded", state => {
		state.gameplay.stall = seedJourney( "stall-owner" ).gameplay.stall;
	} );
	const sell = lineNamed( stall, "Items to sell" ).rect, sellTab = artRect( stall, "com_long_tab_on.texture" );
	assert.ok( sell[0] >= sellTab[0] + 4 && sell[2] <= sellTab[0] + sellTab[2] - 4, `${sell} on ${sellTab}` );

	// Item Mall: natively "32 spaces" is drawn on its bag icon; "32" over
	// "spaces" starts right of it.
	const onMall = await openRecipe( "dialog:item-mall", state => Object.assign( state.gameplay, MALL_BAG ) ),
		icon = artRect( onMall, "mall_inven_icon.texture" );
	for ( const text of [ "32", "spaces" ] ) assert.ok( lineNamed( onMall, text ).rect[0] > icon[0] + icon[2] );
});
