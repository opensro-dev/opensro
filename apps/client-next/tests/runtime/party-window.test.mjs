/*
===========================================================================

party-window.test.mjs - the leader's line and the buttons of the Party page

5B8360 paints the page of a party and 5B8A20 the page without one. The
drawing helpers only record what they are asked for, so these tests need no
published layouts.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const { drawPartyPage } = await import( "../../src/engine/runtime/ui/hud/party-window.ts" );
const { tooltipColor } = await import( "../../src/engine/foundation/ui/tooltip-rows.ts" );
const { emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );

const INVITE = 20, SLOT = 30, LEADER_RACE = 15, LEADER_NAME = 42, LEADER_GUILD = 45;
const EXP_RULE = 49, ITEM_RULE = 50, EXP_MARK = 52, ITEM_MARK = 53, SLOT_GUILD = 14;
const GOLD = tooltipColor( 0xffffe194 ), GREY = tooltipColor( 0xff999999 );
const RULE = tooltipColor( 0xfff0d9a5 ), NO_PARTY = tooltipColor( 0xffa79b7a );
const WHITE = [ 1, 1, 1, 1 ];
const NO_GUILD = "UIIT_STT_NO_GUILD";
const SELF = { id: 11, name: "Me", level: 40, status: 0xaa, country: 1, guild: "Stale" };
const PEER = { id: 22, name: "Friend", level: 35, status: 0xaa, country: 0, guild: "Other" };

/*
================
layout
================
*/
function layout( rows ) {
	const controls = rows.map( ( [id, type] ) => ({
		name: "c" + id,
		id,
		type,
		rect: [ 0, 0, 10, 10 ],
		text: "",
		texture: "own.texture",
		color: [ 0, 0, 1, 1 ]
	}) );
	return Object.fromEntries( controls.map( node => [ node.name, node ] ) );
}

const PAGE = layout( [
	[ INVITE, "CIFButton" ],
	[ SLOT, "CIFPartySlot" ],
	...[ LEADER_RACE, LEADER_NAME, LEADER_GUILD, EXP_RULE, ITEM_RULE, EXP_MARK, ITEM_MARK ].map(
		id => [ id, "CIFStatic" ]
	)
] );
const ROW = layout( [ [ SLOT_GUILD, "CIFStatic" ] ] );

/*
================
paint

Every text, picture and button the page draws, as "kind:control id".
================
*/
function paint( social, options = 0 ) {
	const drawn = {};
	const record = kind => ( _frame, spec ) => {
		drawn[`${kind}:${spec.node.id}`] = spec;
	};
	const frame = { quads: [], white: WHITE, full: [ 0, 0, 100, 100 ], copy: key => key };
	drawPartyPage(
		/** @type {any} */ (frame),
		/** @type {any} */ ({
			authoredText: record( "text" ),
			authoredImage: record( "image" ),
			authoredChrome: record( "chrome" ),
			authoredLabeledButton: record( "button" ),
			gauge: record( "gauge" )
		}),
		/** @type {any} */ ({ page: PAGE, slot: ROW, pane: [ 0, 0, 100, 100 ], social, options, face: "face" })
	);
	return drawn;
}

const party = extra => ({ ...emptySocial( "Me" ), self: 11, leader: 11, members: [ SELF, PEER ], ...extra });

test("the leader's mark is the leader's own race", () => {
	const europe = paint( party() ), china = paint( party( { leader: 22 } ) );
	assert.match( europe["image:15"].path, /com_kindred_europe16/ );
	assert.match( china["image:15"].path, /com_kindred_china16/ );
	assert.equal( europe["chrome:15"], undefined, "the layout's own picture stays out" );
	assert.equal( paint( emptySocial( "Me" ) )["image:15"], undefined );
});

test("the leader's name is gold, and starred in a job party", () => {
	const own = paint( party() )["text:42"], job = paint( party( { jobParty: true } ) )["text:42"];
	assert.deepEqual( [ own.value, own.node.color ], [ "Me", GOLD ] );
	assert.deepEqual( [ job.value, job.node.color ], [ "*Me", GOLD ] );
});

test("the leader's guild is gold, and hidden in a job party", () => {
	const guild = social => {
		const { value, node } = paint( social )["text:45"];
		return [ value, node.color ];
	};
	const own = /** @type {any} */ ({ name: "Mine" });
	assert.deepEqual( guild( party( { guild: own } ) ), [ "Mine", GOLD ], "the local leader's own guild" );
	assert.deepEqual( guild( party() ), [ NO_GUILD, GREY ], "the local leader has left the guild" );
	assert.deepEqual( guild( party( { leader: 22 } ) ), [ "Other", GOLD ] );
	assert.deepEqual( guild( party( { leader: 22, jobParty: true } ) ), [ NO_GUILD, GREY ] );
	assert.deepEqual( guild( emptySocial( "Me" ) ), [ NO_GUILD, NO_PARTY ] );
});

test("a member's guild is white, and hidden in a job party", () => {
	const shown = paint( party() )["text:14"], job = paint( party( { jobParty: true } ) )["text:14"];
	assert.deepEqual( [ shown.value, shown.node.color ], [ "Other", WHITE ] );
	assert.deepEqual( [ job.value, job.node.color ], [ NO_GUILD, GREY ] );
});

test("both sharing rules and their marks share one colour", () => {
	for ( const [social, color] of [ [ party(), RULE ], [ emptySocial( "Me" ), NO_PARTY ] ] ) {
		const drawn = paint( social );
		for ( const id of [ EXP_RULE, ITEM_RULE ] ) {
			assert.deepEqual( drawn[`text:${id}`].node.color, color, `rule ${id}` );
		}
		for ( const id of [ EXP_MARK, ITEM_MARK ] ) assert.deepEqual( drawn[`image:${id}`].tint, color, `mark ${id}` );
	}
});

test("Invite is grey only for a member of a party its leader alone may grow", () => {
	const disabled = ( social, options ) => paint( { ...social, options }, options )["button:20"].disabled;
	assert.equal( disabled( emptySocial( "Me" ), 0 ), false );
	assert.equal( disabled( party(), 0 ), false );
	assert.equal( disabled( party( { leader: 22 } ), 3 ), true );
	assert.equal( disabled( party( { leader: 22 } ), 4 ), false );
	assert.equal(
		disabled( party( { leader: 11 } ), 0 ),
		false,
		"the leader's role arrived while the page stays open"
	);
});
