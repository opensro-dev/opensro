/*
===========================================================================

consent-box.test.mjs - the questions another player's act opens

The boxes run with painters that only note what they are asked to draw. Each
question has its own words and window, a later one leaves the earlier ones'
answers usable, and every one stays where the player dragged it until
somebody else asks.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";
import { defined } from "../helpers/defined.mjs";
import { LETTER_WIDTH, painted } from "../helpers/noted-paint.mjs";
const { emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );
const { consentKeeps, consentLayout, openConsents, recallConsent } = await import(
	"../../src/engine/foundation/ui/consent.ts"
);
const { drawConsent } = await import( "../../src/engine/runtime/ui/hud/consent-box.ts" );
const { createConsentHud } = await import( "../../src/engine/runtime/ui/hud/consent-hud.ts" );

// A name a careless text replacement would read as a pattern.
const NAME = "Ann $& %s";
const WHITE = "white";
const SCREEN = { width: 1600, height: 900 };
const LATER = 9e15;
const COPY = {
	UIIT_MSG_MSGBOX_ASK_REBIRTH_MUTATION: "<sml2><left>First<br><br>Third</left></sml2>",
	UIIT_STT_PARTY_SUMMON_CONFIRM_BOX: "[%s] invites you",
	UIIT_STT_GNGWC_PARTY_MEMBER_CALL: "[%s] calls\nGo there?",
	UIIT_MSG_GUILD_RECALL_ANSWER: "The guild master has recalled everybody.\nAgree?"
};
const WORDS = { copy: key => COPY[key] ?? key, measure: line => line.length * LETTER_WIDTH };
const ASKED = {
	resurrection: { resurrection: { gid: 7 } },
	mutation: { resurrection: { gid: 7, mutation: true } },
	instance: { instance: { gid: 7 } },
	"party-summon": { summonPrompt: { gid: 7, name: NAME } },
	"party-recall": { partyRecallPrompt: { serial: 3, name: NAME, expiresAt: LATER } },
	"guild-recall": { guildRecallPrompt: { echoA: 1, echoB: 2, expiresAt: LATER } }
};
const social = more => ({ ...emptySocial( "Player" ), ...more });

/*
================
consentOf

The one question asked, by its row of ASKED.
================
*/
function consentOf( name ) {
	const state = social( ASKED[name] );
	return defined( openConsents( state, WORDS )[0] ?? recallConsent( state, WORDS ) );
}

/*
================
opened

Draws the question. Returns its caption, its lines with their places from the
box's corner, and its answers' places.
================
*/
function opened( name, /** @type {readonly [number, number] | null} */ position = null ) {
	const consent = consentOf( name );
	const { calls, frame, control } = painted( ( at, paint ) => {
		at.copy = WORDS.copy;
		at.white = WHITE;
		at.text.quads = ( value, rect, _, color, style ) => [ { value, rect, color, style } ];
		drawConsent( at, paint, consent, position );
	} );
	const [[box, caption]] = calls.messageChrome, [x, y] = box.frame;
	const from = ( [left, top, ...size] ) => [ left - x, top - y, ...size ];
	return {
		caption,
		control,
		box: box.frame,
		tile: from( box.background ),
		drag: from( control( consent.id + "-drag" ).rect ),
		texts: frame.quads.map( q => q.value ),
		places: frame.quads.map( q => from( q.rect ) ),
		styles: frame.quads.map( q => q.style ),
		colors: frame.quads.map( q => q.color ),
		answers: Object.fromEntries( calls.button.map( b => [ b.id, [ b.value, ...from( [ b.x, b.y, b.width ] ) ] ] ) )
	};
}

test("each question asks in its own words, and a name is taken as it is", () => {
	const asked = name => {
		const { caption, texts } = opened( name );
		return [ caption, ...texts ];
	};
	assert.deepEqual( asked( "resurrection" ), [
		"UIIT_STT_AGREEMENT_BOX",
		"UIIT_MSG_MSGBOX_ASK_SKL_RESURRECTION_0",
		"UIIT_MSG_MSGBOX_ASK_SKL_RESURRECTION_1",
		"UIIT_MSG_MSGBOX_ASK_SKL_RESURRECTION_2"
	] );
	assert.deepEqual( asked( "mutation" ), [ "UIIT_STT_AGREEMENT_BOX", "First", "", "Third" ] );
	assert.deepEqual( asked( "instance" ), [ "UIIT_STT_CONFIRM_BOX", "UIIT_MSG_QUEST_ENTER_INSTANCE" ] );
	assert.deepEqual( asked( "party-summon" ), [ "UIIT_STT_CONFIRM_BOX", `[${NAME}] invites you` ] );
	assert.deepEqual( asked( "party-recall" ), [ "UIIT_STT_CONFIRM_BOX", `[${NAME}] calls`, "Go there?" ] );
	assert.deepEqual( asked( "guild-recall" ), [
		"UIIT_STT_AGREEMENT_BOX",
		"The guild master has recalled everybody.",
		"Agree?"
	] );
	assert.equal( recallConsent( social( {} ), WORDS ), null );
	assert.deepEqual( openConsents( undefined, WORDS ), [] );
});

test("only the last line of a plain revival has its own colour", () => {
	const { colors } = opened( "resurrection" );
	assert.deepEqual( colors.slice( 0, 2 ), [ WHITE, WHITE ] );
	assert.deepEqual( colors[2], [ 1, 0xf1 / 255, 0xd3 / 255, 1 ] );
	assert.deepEqual( opened( "mutation" ).colors, [ WHITE, WHITE, WHITE ] );
	assert.deepEqual(
		opened( "mutation" ).styles,
		Array( 3 ).fill( { vAlign: 0 } ),
		"a revival's lines start at the left"
	);
});

test("the simple message box holds the three system questions, their lines centred", () => {
	for ( const name of [ "instance", "party-summon", "party-recall" ] ) {
		const { box, places, styles, answers } = opened( name );
		assert.deepEqual( box.slice( 2 ), [ 360, name === "party-recall" ? 168 : 151 ], name );
		assert.deepEqual( places, places.map( ( _, row ) => [ 30, 65 + row * 23, 300, 23 ] ), name );
		assert.deepEqual( styles, styles.map( () => ({ hAlign: 1, vAlign: 1 }) ), name );
		assert.deepEqual( answers, {
			[name + "-accept"]: [ "UIIT_CTL_YES", 99, box[3] - 37, 76 ],
			[name + "-refuse"]: [ "UIIT_CTL_NO", 185, box[3] - 37, 76 ]
		} );
	}
});

test("a guild's recall opens in its own window", () => {
	const { box, tile, drag, places, styles, answers } = opened( "guild-recall" );
	assert.deepEqual( box, [ 620, 370, 360, 160 ] );
	assert.deepEqual( tile, [ 16, 40, 330, 110 ] );
	assert.deepEqual( drag, [ 10, 0, 339, 34 ] );
	assert.deepEqual( places, [ [ 60, 56, 240, 23 ], [ 60, 79, 240, 23 ] ] );
	assert.deepEqual( styles, [ { hAlign: 1, vAlign: 0 }, { hAlign: 1, vAlign: 0 } ] );
	assert.deepEqual( answers, {
		"guild-recall-accept": [ "UIIT_CTL_YES", 92, 116, 76 ],
		"guild-recall-refuse": [ "UIIT_CTL_NO", 192, 116, 76 ]
	} );
	const { accept, refuse } = consentLayout( consentOf( "guild-recall" ), 1600, 900, null );
	assert.deepEqual( [ accept, refuse ], [ [ 712, 486, 76, 24 ], [ 812, 486, 76, 24 ] ] );
	const wide = recallConsent( social( ASKED["guild-recall"] ), { ...WORDS, measure: line => line.length * 8.5 } );
	assert.deepEqual( wide?.lines, [ "The guild master has", "recalled everybody.", "Agree?" ], "240 a line" );
});

test("a question leaves the earlier ones' answers usable, and no other control", () => {
	const keeps = ( id, ...controls ) => controls.map( control => consentKeeps( id, control ) );
	for ( const under of [ "rebirth-point", "invite-accept", "resurrection-drag" ] ) {
		assert.deepEqual( keeps( "resurrection", under ), [ true ], under );
	}
	assert.deepEqual( keeps( "resurrection", "instance-accept", "party-summon-accept" ), [ false, false ] );
	assert.deepEqual( keeps( "instance", "resurrection-accept", "party-summon-accept" ), [ true, false ] );
	assert.deepEqual( keeps( "instance", "instance-accept", "instances" ), [ true, false ] );
	assert.deepEqual( keeps( "party-summon", "instance-accept", "party-summon-refuse" ), [ true, true ] );
	assert.deepEqual( keeps( "party-summon", "party-recall-accept", "guild-recall-accept" ), [ false, false ] );
	assert.deepEqual( keeps( "party-recall", "party-summon-accept", "party-recall-accept", "guild-recall-accept" ), [
		true,
		true,
		true
	] );
	assert.deepEqual( keeps( "guild-recall", "party-summon-accept", "guild-recall-accept" ), [ true, true ] );
	assert.deepEqual( keeps( "guild-recall", null, "chat-text", "inventory-close" ), [ false, false, false ] );
});

test("every question moves with its title and stays inside the screen", () => {
	for ( const name of Object.keys( ASKED ) ) {
		const hud = createConsentHud(), state = social( ASKED[name] ), { id } = consentOf( name );
		const [x, y, width, height] = opened( name ).box;
		const pull = ( dx, dy ) => hud.drag( { id: id + "-drag", dx, dy }, SCREEN, state, WORDS );
		hud.sync( state );
		assert.equal( hud.position( id ), null, name );
		assert.equal( pull( 40, -30 ), true, name );
		assert.deepEqual( hud.position( id ), [ x + 40, y - 30 ], name );
		pull( -5, 6 );
		assert.deepEqual( hud.position( id ), [ x + 35, y - 24 ], "from where it stands" );
		pull( 9000, 9000 );
		assert.deepEqual( hud.position( id ), [ SCREEN.width - width, SCREEN.height - height ], name );
		assert.deepEqual( opened( name, hud.position( id ) ).box.slice( 0, 2 ), hud.position( id ), name );
	}
});

test("the box and its title bar carry the question's name", () => {
	for ( const name of Object.keys( ASKED ) ) {
		const { caption, control, box } = opened( name ), consent = consentOf( name );
		const { drag } = consentLayout( consent, SCREEN.width, SCREEN.height, null );
		const { rect, kind } = control( consent.id + "-body" ), title = control( consent.id + "-drag" );
		assert.deepEqual( [ rect, kind ], [ box, "region" ], name );
		assert.deepEqual( [ title.rect, title.kind, title.draggable ], [ drag, "region", true ], name );
		assert.deepEqual( [ control( consent.id + "-body" ).label, title.label ], [ caption, caption ], name );
	}
});

test("only an open question's title moves it", () => {
	const hud = createConsentHud(), state = social( ASKED.instance );
	hud.sync( state );
	for ( const id of [ "resurrection-drag", "instance-body", "guild-recall-drag", "invite-drag" ] ) {
		assert.equal( hud.drag( { id, dx: 5, dy: 5 }, SCREEN, state, WORDS ), false, id );
	}
	assert.equal( hud.position( "instance" ), null );
});

test("a question from somebody else, or the next one, opens in the middle again", () => {
	const others = {
		resurrection: { resurrection: { gid: 8 } },
		instance: { instance: { gid: 8 } },
		"party-summon": { summonPrompt: { gid: 8, name: NAME } },
		"party-recall": { partyRecallPrompt: { serial: 4, name: NAME, expiresAt: LATER } },
		"guild-recall": { guildRecallPrompt: { echoA: 1, echoB: 3, expiresAt: LATER } }
	};
	for ( const [name, other] of Object.entries( others ) ) {
		for ( const next of [ other, {} ] ) {
			const hud = createConsentHud(), state = social( ASKED[name] ), { id } = consentOf( name );
			hud.sync( state );
			hud.drag( { id: id + "-drag", dx: 40, dy: 30 }, SCREEN, state, WORDS );
			hud.sync( state );
			assert.notEqual( hud.position( id ), null, name + " keeps its place while it is asked" );
			hud.sync( social( next ) );
			assert.equal( hud.position( id ), null, name );
		}
	}
});

test("only a new revival is told, since it retires the death box", () => {
	const hud = createConsentHud();
	assert.equal( hud.sync( social( { ...ASKED.instance, ...ASKED["guild-recall"] } ) ), false );
	assert.equal( hud.sync( social( ASKED.resurrection ) ), true );
	assert.equal( hud.sync( social( ASKED.resurrection ) ), false );
	assert.equal( hud.sync( social( { resurrection: { gid: 8 } } ) ), true );
	assert.equal( hud.sync( null ), false );
	assert.equal( hud.sync( social( { resurrection: { gid: 8 } } ) ), true, "asked again" );
});

test("the plain revival keeps its authored box", () => {
	const { frame, accept, refuse, lines } = consentLayout( consentOf( "resurrection" ), 1600, 900, [ 100, 100 ] );
	assert.deepEqual( frame, [ 100, 100, 400, 210 ] );
	assert.deepEqual( [ accept, refuse ], [ [ 223, 268, 76, 24 ], [ 303, 268, 76, 24 ] ] );
	assert.equal( lines.length, 3 );
});
