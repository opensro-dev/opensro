/*
===========================================================================

guild-war-dialog.ts - the guild war's request, confirmation and answer boxes

CIFRequestGuildWar shows three pages in the message frame: the master fills
in the request (ifguildwarrequest), reads it back (ifguildwarconfirm), and
the other master answers it (ifguildwaragree). The surrender question and
the war's result stand here too. guild-war-hud.ts keeps what is chosen;
ui.ts puts each box in front of the world.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { nativeImagePrefix } from "@/engine/foundation/assets/native-image-path";
import {
	type GuildWarTerms,
	WAR_UNLIMITED,
	warPeriodParts,
	warScoreLimits
} from "@/engine/foundation/gameplay/guild-war";
import type { SocialState } from "@/engine/foundation/gameplay/social";
import { type AuthoredControl, type AuthoredLayout, authoredRect } from "@/engine/foundation/ui/authored-layout";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import {
	WAR_CHOICE_HEIGHT,
	WAR_DAYS,
	WAR_HOURS,
	WAR_MINUTES,
	WAR_SCORE,
	WAR_SCROLL_PARTS,
	warList
} from "@/engine/foundation/ui/guild-war-list";
import { noticeDialog } from "@/engine/foundation/ui/notice-dialog";
import { noticeText } from "@/engine/foundation/ui/notice-text";
import { MESSAGE_FRAME } from "@/engine/foundation/ui/party-proposal";
import type {
	AuthoredFormPaint,
	CloseControlId,
	MessageBoxPaint,
	UiAuthoredFrame,
	WindowButtonPaint
} from "../frame/frame-contract";
import type { QuestionBoxView } from "./question-box";

const WIDTH = 350;
const REQUEST_HEIGHT = 257;
const TERMS_HEIGHT = 222;
// A nativeFrame texture is the published prefix of its parts, not a file.
const FRAME_TEXTURE = nativeImagePrefix( MESSAGE_FRAME );
const NAME_MAX_LENGTH = 12;
const UNLIMITED = "UIIT_CTL_GUILDWAR_UNLIMITED";
// Control ids all three pages share.
const OK = 5;
const CANCEL = 6;
const STAKE = 40;
// The request's controls.
const REQUEST_LABELS = [ 10, 29, 30, 31, 32, 56 ];
const MONEY_BUTTON = 28;
const NAME_EDIT = 55;
const SELECTORS = [ WAR_SCORE, WAR_DAYS, WAR_HOURS, WAR_MINUTES ];
// The controls of the confirmation and the answer.
const TERMS_LABELS = [ 11, 27, 28, 29, 30 ];
const QUESTION = 10;
const TERMS_SQUARES = [ 23, 24, 25, 26 ];
const SCORE = 31;
const PERIOD = 32;
// The controls the boxes draw by themselves, on every page.
const FILLED = [ 5, 6, 10, 11, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 40, 55, 56 ];
// The open list hangs below its closed box.
const LIST_DROP = 20;
const SCROLL_WIDTH = 16;
const BLACK = [ 0, 0, 0, 1 ] as const;
// 52A0F0 sets the notice's line spacing.
const RESULT_LINE_HEIGHT = 23;

type WarResult = NonNullable<SocialState["warResult"]>;

/*
================
WarRequest

The request in progress: the page it is on, what is chosen so far, the open
selector (0 for none) and the row its list starts on.
================
*/
interface WarRequest {
	readonly mode: string;
	readonly draft: {
		readonly name: string;
		readonly scoreIndex: number;
		readonly days: number;
		readonly hours: number;
		readonly minutes: number;
	};
	readonly terms: GuildWarTerms;
	readonly combo: number;
	readonly comboOffset: number;
}

/*
================
GuildWarPaint
================
*/
export type GuildWarPaint =
	& Pick<
		AuthoredFormPaint,
		| "nativeFrame"
		| "nativePage"
		| "authoredText"
		| "authoredButton"
		| "authoredLabeledButton"
		| "authoredChrome"
		| "comboBox"
		| "rect"
	>
	& Pick<MessageBoxPaint, "messageChrome">
	& Pick<WindowButtonPaint, "button">;

/*
================
GuildWarView

root is the window's own control. invite holds the terms another guild
offers and takes precedence over a request in progress. gold is what the
character carries. edit draws one of the page's text controls.
================
*/
export interface GuildWarView {
	readonly root: AuthoredControl;
	readonly windows: Readonly<Record<string, AuthoredLayout>>;
	readonly war: WarRequest;
	readonly invite: GuildWarTerms | undefined;
	readonly gold: number;
	readonly edit: (
		spec: { node: AuthoredControl; ox: number; oy: number; id: string; value: string; maxLength: number; }
	) => void;
}

// One open page and where it stands.
interface Page {
	readonly frame: UiAuthoredFrame;
	readonly draw: GuildWarPaint;
	readonly layout: AuthoredLayout;
	readonly ox: number;
	readonly oy: number;
}

/*
================
controlOf
================
*/
function controlOf( page: Page, id: number ) {
	return Object.values( page.layout ).find( node => node.id === id )!;
}

/*
================
write
================
*/
function write( page: Page, id: number, value: string ) {
	const { frame, draw, ox, oy } = page;
	draw.authoredText( frame, { node: controlOf( page, id ), ox, oy, value } );
}

/*
================
writeLabels

Texts the page itself holds.
================
*/
function writeLabels( page: Page, ids: readonly number[] ) {
	for ( const id of ids ) write( page, id, page.frame.copy( controlOf( page, id ).text ) );
}

/*
================
choiceText

What a selector says for one of its values: a score, or a time with its
unit. Each has one value without a limit.
================
*/
function choiceText( copy: UiAuthoredFrame["copy"], selector: number, value: number ) {
	if ( selector === WAR_SCORE ) return value === 0 ? copy( UNLIMITED ) : String( warScoreLimits()[value] );
	if ( value === warList( selector ).count - 1 ) return copy( UNLIMITED );
	if ( selector === WAR_DAYS ) return value + " " + copy( "PARAM_DAY" );
	if ( selector === WAR_HOURS ) return value + " " + copy( "UIIT_STT_HOUR" );
	return value * 10 + " " + copy( "UIIT_STT_MINUTE" );
}

/*
================
openPage
================
*/
function openPage(
	frame: UiAuthoredFrame,
	draw: GuildWarPaint,
	view: GuildWarView,
	spec: { layout: string; height: number; caption: string; closeId: CloseControlId; }
): Page {
	const { height, caption, closeId } = spec, layout = view.windows[spec.layout]!;
	const ox = Math.floor( (frame.w - WIDTH) / 2 ), oy = Math.floor( (frame.h - height) / 2 );
	const node = { ...view.root, texture: FRAME_TEXTURE, rect: [ 0, 0, WIDTH, height ] as UiRect };
	draw.nativeFrame( frame, { node, px: ox, py: oy, caption: frame.copy( caption ), closeId } );
	draw.nativePage( frame, { layout, px: ox, py: oy, exclude: FILLED } );
	return { frame, draw, layout, ox, oy };
}

/*
================
drawAnswers
================
*/
function drawAnswers( page: Page, answers: { yes: string; no: string; refused: boolean; } ) {
	const { frame, draw, ox, oy } = page;
	for (
		const [node, id, disabled] of [
			[ controlOf( page, OK ), answers.yes, answers.refused ],
			[ controlOf( page, CANCEL ), answers.no, false ]
		] as const
	) {
		draw.authoredLabeledButton( frame, { node, ox, oy, id, caption: frame.copy( node.text ), disabled } );
	}
}

/*
================
drawOpenList

The open selector's values, with a scroll bar when they outrun the rows.
================
*/
function drawOpenList( page: Page, { combo, comboOffset }: WarRequest ) {
	const { frame, draw, ox, oy } = page, { count, visible } = warList( combo );
	const first = Math.min( comboOffset, count - visible ), scrolls = count > visible;
	const [x, y, width, height] = authoredRect( controlOf( page, combo ), ox, oy );
	const list: UiRect = [ x, y + LIST_DROP, width, visible * WAR_CHOICE_HEIGHT ];
	draw.rect( frame, { r: list, color: BLACK } );
	frame.blocks.push( list );
	for ( let value = first; value < first + visible; value++ ) {
		const label = choiceText( frame.copy, combo, value );
		const top = list[1] + (value - first) * WAR_CHOICE_HEIGHT;
		const cell: UiRect = [ x, top, width - (scrolls ? SCROLL_WIDTH : 0), WAR_CHOICE_HEIGHT ];
		frame.quads.push( ...frame.text.quads( label, cell, cell, frame.white ) );
		frame.controls.push( { id: "war-choice:" + value, label, rect: cell, kind: "button" } );
	}
	if ( !scrolls ) return;
	const scroll = chatScrollbar(
		"war-combo",
		[ x + width - SCROLL_WIDTH, list[1] + SCROLL_WIDTH, SCROLL_WIDTH, list[3] - WAR_SCROLL_PARTS ],
		count,
		visible,
		count - visible - first,
		frame.resources.size,
		frame.full,
		frame.hover,
		frame.pressed
	);
	frame.paths.push( ...scroll.paths );
	frame.quads.push( ...scroll.quads );
	frame.controls.push( ...scroll.controls );
}

/*
================
drawRequest
================
*/
function drawRequest( frame: UiAuthoredFrame, draw: GuildWarPaint, view: GuildWarView ) {
	const { war } = view,
		{ draft, terms } = war,
		page = openPage( frame, draw, view, {
			layout: "ifguildwarrequest",
			height: REQUEST_HEIGHT,
			caption: "UIIT_STT_INPUT_BOX",
			closeId: "war-close"
		} );
	const { ox, oy } = page, chosen = [ draft.scoreIndex, draft.days, draft.hours, draft.minutes ];
	writeLabels( page, REQUEST_LABELS );
	write( page, STAKE, String( terms.stake ) );
	view.edit( {
		node: controlOf( page, NAME_EDIT ),
		ox,
		oy,
		id: "war-name",
		value: draft.name,
		maxLength: NAME_MAX_LENGTH
	} );
	draw.authoredButton( frame, {
		node: controlOf( page, MONEY_BUTTON ),
		ox,
		oy,
		id: "war-money-open",
		label: frame.copy( "UIIT_STT_AMOUNT_MONEY" )
	} );
	for ( const [i, selector] of SELECTORS.entries() ) {
		const value = choiceText( frame.copy, selector, chosen[i]! );
		const r = authoredRect( controlOf( page, selector ), ox, oy );
		draw.comboBox( frame, { r, id: "war-combo:" + selector, label: value, value } );
	}
	// 619620 refuses a bad name or stake with its own notices
	// (guildWarNameRefusal), so only an empty period disables OK.
	drawAnswers( page, { yes: "war-confirm", no: "war-cancel", refused: terms.period === 0 } );
	if ( war.combo ) drawOpenList( page, war );
}

/*
================
drawTerms

What the confirmation and the answer both read back.
================
*/
function drawTerms( page: Page, terms: GuildWarTerms ) {
	const { frame, draw, ox, oy } = page, copy = frame.copy;
	const { days, hours, minutes } = warPeriodParts( terms.period );
	const period = [
		choiceText( copy, WAR_DAYS, days ),
		choiceText( copy, WAR_HOURS, hours ),
		choiceText( copy, WAR_MINUTES, minutes )
	].join( " " );
	writeLabels( page, TERMS_LABELS );
	write( page, QUESTION, copy( controlOf( page, QUESTION ).text ).replace( "%s", () => terms.name ) );
	for ( const id of TERMS_SQUARES ) draw.authoredChrome( frame, { node: controlOf( page, id ), ox, oy } );
	write( page, SCORE, choiceText( copy, WAR_SCORE, terms.scoreIndex ) );
	write( page, STAKE, String( terms.stake ) );
	write( page, PERIOD, terms.period >= WAR_UNLIMITED ? copy( UNLIMITED ) : period );
}

/*
================
drawGuildWarDialog
================
*/
export function drawGuildWarDialog( frame: UiAuthoredFrame, draw: GuildWarPaint, view: GuildWarView ) {
	const { invite, war } = view;
	if ( invite ) {
		const page = openPage( frame, draw, view, {
			layout: "ifguildwaragree",
			height: TERMS_HEIGHT,
			caption: "UIIT_STT_AGREEMENT_BOX",
			closeId: "invite-close"
		} );
		drawTerms( page, invite );
		drawAnswers( page, { yes: "invite-accept", no: "invite-refuse", refused: view.gold < invite.stake } );
		return;
	}
	if ( war.mode === "input" ) return drawRequest( frame, draw, view );
	const page = openPage( frame, draw, view, {
		layout: "ifguildwarconfirm",
		height: TERMS_HEIGHT,
		caption: "UIIT_STT_CONFIRM_BOX",
		closeId: "war-close"
	} );
	drawTerms( page, war.terms );
	drawAnswers( page, { yes: "war-confirm", no: "war-cancel", refused: false } );
}

/*
================
surrenderQuestion
================
*/
export function surrenderQuestion( copy: UiAuthoredFrame["copy"], enemy: string ): Omit<QuestionBoxView, "chrome"> {
	return {
		caption: copy( "UIIT_STT_CONFIRM_BOX" ),
		question: {
			lines: [
				copy( "UIIT_MSG_GUILDWAR_SANCTION_ENDWAR_01" ).replace( "%s", () => enemy ),
				copy( "UIIT_MSG_GUILDWAR_SANCTION_ENDWAR_02" )
			]
		},
		yes: "war-confirm",
		no: "war-cancel"
	};
}

/*
================
drawGuildWarResult
================
*/
export function drawGuildWarResult( frame: UiAuthoredFrame, draw: GuildWarPaint, result: WarResult ) {
	const { copy, text, full, white } = frame, more = result.additionalKey;
	const value = noticeText( copy, { key: result.key, value: 0, arguments: result.names } );
	const words = more ? value + "\n" + copy( more ) : value;
	const box = noticeDialog( frame.w, frame.h, words, part => text.run( part ).width ), [x, y, width] = box.body;
	draw.messageChrome( frame, box, copy( "UIIT_STT_EVENTGUIDE" ) );
	for ( const [i, line] of box.lines.entries() ) {
		const row: UiRect = [ x, y + i * RESULT_LINE_HEIGHT, width, RESULT_LINE_HEIGHT ];
		frame.quads.push( ...text.quads( line, row, full, white, { hAlign: 1 } ) );
	}
	draw.button( frame, {
		id: "war-result-close",
		value: copy( "UIIT_CTL_CONFIRM" ),
		x: box.confirm[0],
		y: box.confirm[1],
		width: box.confirm[2]
	} );
}
