/*
===========================================================================

renewal-mall-title.test.mjs - the title band over the renewal mall's goods

Owner, 2026-12-12: switching categories in F10 listed the goods with no
title saying which page was open. With the Experimental row
mallGoodsTitle on, a band from the later client's mall art (the bronze
section plate, the arrow) names the category, the selected sub in the
rail's bold yellow, and the goods count, over the first card row; a
search names its words. Off, and on the main page, the window is the
v1.696 one.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { renewalMall, state, view } from "../helpers/renewal-mall-fixture.mjs";
const { RENEWAL_GOODS_COLUMNS, renewalGoodsRect } = await import( "../../src/engine/foundation/ui/renewal-mall.ts" );
const { RENEWAL_YELLOW } = await import( "../../src/engine/foundation/ui/renewal-mall-ops.ts" );

// The band's pictures (renewal-mall-title.ts), as published.
const PLATE = "mall_subj_03.texture", ARROW = "mall_arrow.texture";
// The fixture's avatar category (renewal-mall-fixture.mjs strings).
const AVATAR_TEXT = "AVATA", AVATAR_CAPTION = "Avatar";
// The category's first sub, which browsing a category selects.
const FIRST_SUB = "Booth";

/*
================
picture
================
*/
function picture( ops, name ) {
	return ops.find( op => op.kind === "image" && op.path.endsWith( name ) );
}

/*
================
avatarMall

The mall owner browsing the avatar category.
================
*/
function avatarMall() {
	const mall = renewalMall();
	const index = mall.read( state() ).categories.findIndex( category => category.text === AVATAR_TEXT );
	assert.ok( index >= 0, "the fixture lists the avatar category" );
	mall.browse( index );
	return mall;
}

test("a category's page wears a title over its goods: category, arrow, sub in bold yellow, the count", () => {
	const mall = avatarMall();
	const ops = view( mall, { goodsTitle: true } ), goods = mall.read( state() ).count;
	const plate = picture( ops, PLATE ), arrow = picture( ops, ARROW );
	assert.ok( plate && arrow, "the plate and the arrow draw" );
	const first = renewalGoodsRect( 0 ), last = renewalGoodsRect( RENEWAL_GOODS_COLUMNS - 1 );
	assert.ok( plate.rect[1] + plate.rect[3] <= first[1], `over the first card row: ${plate.rect}` );
	assert.ok( plate.rect[0] >= first[0] && plate.rect[0] + plate.rect[2] <= last[0] + last[2], "inside the grid" );
	const texts = ops.filter( op => op.kind === "text" ).filter( op => op.rect[1] === plate.rect[1] );
	const section = texts.find( op => op.value === AVATAR_CAPTION );
	const sub = texts.find( op => op.bold && op.color === RENEWAL_YELLOW && op.value === FIRST_SUB );
	const count = texts.find( op => op.value === `${goods} ${goods === 1 ? "item" : "items"}` );
	assert.ok( section && sub && count, texts.map( op => op.value ).join( "|" ) );
	assert.ok( section.rect[0] < arrow.rect[0] && arrow.rect[0] < sub.rect[0], "category, arrow, sub" );
	assert.equal( count.rect[0] + count.rect[2], last[0] + last[2], "the count ends at the grid's right" );
});

test("a search names its words; the main page and the row off draw no title", () => {
	const searching = avatarMall();
	searching.setSearchDraft( "dress" );
	searching.applySearch();
	const found = view( searching, { goodsTitle: true } );
	assert.ok( found.some( op => op.kind === "text" && op.bold && op.value === "dress" ), "the search words" );
	assert.equal( picture( view( renewalMall(), { goodsTitle: true } ), PLATE ), undefined, "the main page" );
	assert.equal( picture( view( avatarMall() ), PLATE ), undefined, "the row off is the v1.696 window" );
});
