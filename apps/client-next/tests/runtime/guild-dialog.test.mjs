/*
===========================================================================

guild-dialog.test.mjs - the guild's notice, donation, rank and title boxes

Each box runs with painters that only note what they are asked to draw. The
notice counts its letters and also serves the academy. A donation takes whole
points only. The rank box shows how many of each post are left and greys
those the guild may not give. Rank and title need a chosen member.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";
import { defined } from "../helpers/defined.mjs";
import { layout, node, painted } from "../helpers/noted-paint.mjs";
const { drawGuildDialog } = await import( "../../src/engine/runtime/ui/hud/guild-dialog.ts" );
const { tooltipColor } = await import( "../../src/engine/foundation/ui/tooltip-rows.ts" );
const { fortressGrantRole } = await import( "../../src/engine/foundation/gameplay/fortress-production.ts" );

const NOTICE = "GDR_GUILD_NOTIFY_WRITE_", DONATE = "GDR_GUILD_POINT_UP_", RANK = "GDR_GUILD_POSITION_GRANT_";
const POSTS = 6, OTHER = 7;
// The posts only a guild with a fortress may give, by their place in the box.
const FORTRESS_POSTS = [ 1, 2, 3 ];
const RED = String( tooltipColor( 0xffff4a4a ) );
// The role a member of the first post has.
const DEPUTY = fortressGrantRole( 0 );
// The authored text ids the assertions read.
const REMINDER = 2, NOTICE_TITLE = 53, RESULT = 610, GUILD_NAME = 611, POINTS = 608, FIRST_POST = 712;

const named = ( id, name, more = {} ) => node( id, { name, ...more } );
const several = ( count, make ) => Array.from( { length: count }, ( _, index ) => make( index ) );
const WINDOWS = {
	ifguildnotifywrite: layout(
		named( REMINDER, NOTICE + "STA_CONTENTS", { text: "%s of %s" } ),
		named( NOTICE_TITLE, NOTICE + "TITLE" ),
		named( 10, NOTICE + "SUBJECT" ),
		named( 11, NOTICE + "CONTENTS" ),
		named( 12, NOTICE + "OK_BTN" ),
		named( 13, NOTICE + "CANCEL_BTN" )
	),
	ifguildpointup: layout(
		named( RESULT, DONATE + "STA2", { text: "gives %s" } ),
		named( GUILD_NAME, DONATE + "STRING_GUILD_NAME_STA" ),
		named( POINTS, DONATE + "STA1_NUM" ),
		named( 609, DONATE + "EDIT" ),
		named( 604, DONATE + "BTN_OK" ),
		named( 605, "GDR_GUILD_LEVEL_UP_BTN_CANCEL" ),
		...several( 4, i => named( 612 + i, DONATE + "STRING_STA" + (i + 1) ) )
	),
	ifguildpositiongrant: layout(
		named( 704, RANK + "BTN_OK" ),
		named( 705, RANK + "BTN_CANCEL" ),
		...several( POSTS, i => named( 706 + i, RANK + "CHECK_" + (i + 1), { texture: "radio_off.ddj" } ) ),
		...several( POSTS, i => named( FIRST_POST + i, RANK + "STA_" + (i + 1) ) )
	)
};

/*
================
box

One open box. more replaces parts of the view, game parts of the character.
================
*/
function box( kind, more = {}, game = {} ) {
	/** @type {any[]} */ const edits = [];
	const members = [ { id: 5, role: 0 }, { id: 6, role: DEPUTY }, { id: OTHER, role: 0 } ];
	const shown = painted( ( frame, draw ) =>
		drawGuildDialog( frame, draw, {
			kind,
			windows: WINDOWS,
			game: /** @type {any} */ ({
				social: { guild: { name: "Holders", members } },
				progression: { skillPoints: 1234 },
				...game
			}),
			member: OTHER,
			name: "",
			subject: "",
			contents: "",
			amount: "",
			edit: spec => edits.push( spec ),
			...more
		} )
	);
	const answers = [ ...(shown.calls.authoredLabeledButton ?? []), ...(shown.calls.button ?? []) ];
	return { ...shown, edits, answer: id => defined( answers.find( b => b.id === id ) ) };
}

const fortress = name => ({ fortress: { wars: [ { id: 1, name, flags: 1 } ] } });
const posts = shown => several( POSTS, i => shown.control( "guild-role-choice:" + i ) );

test("the notice shows both texts and counts the letters", () => {
	const shown = box( "notice", { subject: "Hi", contents: "Hello" } );
	assert.deepEqual( shown.edits.map( e => [ e.id, e.value, e.maxLength ] ).sort(), [
		[ "social-contents", "Hello", 1023 ],
		[ "social-subject", "Hi", 127 ]
	] );
	assert.equal( shown.texts[REMINDER], "5 of 1023" );
	assert.ok( !shown.answer( "guild-notice" ).disabled );
	assert.ok( !shown.answer( "guild-dialog-close" ).disabled );
});

test("the academy's notice has its own title and answer", () => {
	const titleOf = shown => shown.calls.nativePage[0].layout[NOTICE + "TITLE"].text;
	const academy = box( "academy-notice" );
	assert.equal( titleOf( academy ), "UIIT_CTL_TC_COMMON" );
	assert.equal( titleOf( box( "notice" ) ), "T" + NOTICE_TITLE );
	assert.ok( academy.answer( "academy-notice-submit" ) );
});

test("a donation shows the points held and what they give", () => {
	const shown = box( "donate", { amount: "250" } );
	assert.equal( shown.texts[POINTS], "1234" );
	assert.equal( shown.texts[GUILD_NAME], "Holders" );
	assert.equal( shown.texts[RESULT], "gives 250" );
	assert.deepEqual( several( 4, i => shown.texts[612 + i] ), [ "T612", "T613", "T614", "T615" ] );
	assert.deepEqual( shown.edits.map( e => [ e.id, e.value, e.maxLength ] ), [ [ "social-amount", "250", 10 ] ] );
});

test("a donation takes whole points, one or more", () => {
	const refused = amount => box( "donate", { amount } ).answer( "guild-donate" ).disabled;
	assert.deepEqual( [ "", "0", "12x", "1.5", "1", "99999" ].map( refused ), [
		true,
		true,
		true,
		true,
		false,
		false
	] );
	assert.equal( box( "donate", { amount: "12x" } ).texts[RESULT], "gives 0" );
});

test("without a fortress three posts are red and cannot be chosen", () => {
	for ( const shown of [ box( "role" ), box( "role", {}, fortress( "Others" ) ) ] ) {
		const taken = posts( shown ).flatMap( ( post, index ) => post.disabled ? [ index ] : [] );
		assert.deepEqual( taken, FORTRESS_POSTS );
		const red = shown.calls.authoredText.filter( t => String( t.node.color ) === RED ).map( t =>
			t.node.id - FIRST_POST
		);
		assert.deepEqual( red, FORTRESS_POSTS );
	}
	assert.ok( posts( box( "role", {}, fortress( "Holders" ) ) ).every( post => !post.disabled ) );
});

test("each post tells how many are left, and the last takes a post away", () => {
	const shown = box( "role" ), title = index => shown.texts[FIRST_POST + index];
	const left = index => Number( /\((\d+)\)$/.exec( title( index ) )?.[1] );
	const nobody = box( "role", {}, { social: { guild: { name: "Holders", members: [] } } } );
	assert.equal( Number( /\((\d+)\)$/.exec( nobody.texts[FIRST_POST] )?.[1] ) - left( 0 ), 1 );
	assert.equal( title( POSTS - 1 ), "UIIT_STT_FORT_GUILD_POSITION_NOT" );
	assert.deepEqual( posts( shown ).map( post => !!post.helpText ), [ true, true, true, true, true, false ] );
});

test("the member's post is marked", () => {
	const marked = amount => {
		const shown = box( "role", { amount } );
		const images = shown.calls.authoredImage.map( i => i.path === "radio_on.ddj" );
		assert.deepEqual( posts( shown ).map( post => post.selected ), images );
		return images.indexOf( true );
	};
	assert.equal( marked( String( DEPUTY ) ), 0 );
	assert.equal( marked( "0" ), POSTS - 1 );
});

test("a rank and a title need a chosen member, a title also its text", () => {
	assert.equal( box( "role" ).answer( "guild-role" ).disabled, false );
	assert.equal( box( "role", { member: 0 } ).answer( "guild-role" ).disabled, true );
	assert.equal( box( "title", { name: "Hero" } ).answer( "guild-title" ).disabled, false );
	assert.equal( box( "title" ).answer( "guild-title" ).disabled, true );
	assert.equal( box( "title", { name: "Hero", member: 0 } ).answer( "guild-title" ).disabled, true );
});

test("the title's field takes twelve letters and shows them", () => {
	const shown = box( "title", { name: "Hero" } ), field = shown.control( "social-name" );
	assert.deepEqual( [ field.value, field.maxLength ], [ "Hero", 12 ] );
	assert.deepEqual( shown.frame.quads.find( q => q.value === "Hero" ).rect, field.rect );
});

test("every box stands in the middle of the screen", () => {
	for ( const kind of [ "notice", "academy-notice", "donate", "role", "title" ] ) {
		const [x, y, width, height] = box( kind ).calls.messageChrome[0][0].frame;
		assert.deepEqual( [ 2 * x + width, 2 * y + height ], [ 1600, 900 ], kind );
	}
});
