/*
===========================================================================

notice-banners.test.mjs - where the top-centre notice lines are drawn

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { BANNER_GAP, drawNoticeBanners } = await import( "../../src/engine/runtime/ui/hud/notice-banners.ts" );
const { NOTICE_ROW_Y } = await import( "../../src/engine/runtime/ui/hud/unique-banner.ts" );

const LINE_HEIGHT = 14;
const LETTER_WIDTH = 10;
const WARNING_ROW_Y = 130;
const QUEST_ROW_Y = 160;

/** @param {string} text */
const line = text => ({ value: () => text, alpha: () => text ? 1 : 0 });

/*
================
drawn - each text line with its height on the screen, and the returned end
================
*/
/** @param {{ warning?: string, notice?: string, quest?: string, w?: number, top?: number, limit?: number }} given */
function drawn( { warning = "", notice = "", quest = "", w = 1024, top, limit = Infinity } ) {
	/** @type {(string | number)[][]} */
	const lines = [];
	/** @type {any} */
	const frame = {
		w,
		h: 768,
		full: [ 0, 0, w, 768 ],
		quads: [],
		paths: [],
		copy: ( /** @type {string} */ key ) => key,
		resources: { size: () => [ 40, 10 ] },
		text: {
			run: ( /** @type {string} */ value ) => ({ width: value.length * LETTER_WIDTH }),
			extentHeight: () => LINE_HEIGHT,
			quads: ( /** @type {string} */ value, /** @type {number[]} */ rect ) => {
				lines.push( [ value, rect[1] ?? NaN ] );
				return [];
			}
		}
	};
	const plain = { sealTier: () => undefined, centreSuccess: () => false, missionNotice: () => false };
	const banners = { warning: line( warning ), notice: { ...line( notice ), ...plain }, quest: line( quest ) };
	const bottom = drawNoticeBanners( frame, banners, { top, limit } );
	return { lines, bottom };
}

test("a desktop draws each line at its native height, the warning first", () => {
	const { lines } = drawn( { warning: "boss", notice: "drop", quest: "done" } );
	assert.deepEqual( lines, [ [ "boss", WARNING_ROW_Y ], [ "drop", NOTICE_ROW_Y ], [ "done", QUEST_ROW_Y ] ] );
});

test("under a header the lines stack from the highest native one and wrap", () => {
	const step = LINE_HEIGHT + BANNER_GAP;
	const { lines, bottom } = drawn( { warning: "boss", notice: "two words", w: 140, top: 200 } );
	assert.deepEqual( lines, [ [ "two", 200 ], [ "words", 200 + LINE_HEIGHT ], [ "boss", 200 + LINE_HEIGHT + step ] ] );
	assert.equal( bottom, 200 + LINE_HEIGHT + 2 * step );
});

test("a line that would reach the limit is left out and takes no room", () => {
	const given = { warning: "boss", notice: "two words", w: 140, top: 200 };
	const { lines, bottom } = drawn( { ...given, limit: 200 + LINE_HEIGHT + 4 } );
	assert.deepEqual( lines, [ [ "boss", 200 ] ] );
	assert.equal( bottom, 200 + LINE_HEIGHT + BANNER_GAP );
});

test("with no line up the given top comes back", () => {
	assert.equal( drawn( { top: 77 } ).bottom, 77 );
	assert.equal( drawn( {} ).bottom, 0 );
});
