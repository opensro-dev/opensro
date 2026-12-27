/*
===========================================================================

quest-details-window.ts - draws the quest details window

CIFQuestReward on the v1.150 plate (resinfo ifquestreward.txt): the quest's
text, or for a quest with a reward block (#3920; a daily's values-only one,
#6167) the text over the reward's values and the items to choose from, laid
out as the later client does. quest-details-hud.ts owns what is shown,
picked and scrolled.

===========================================================================
*/
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { authoredRect, type AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { guideTokens } from "@/engine/foundation/ui/guide-content";
import {
	type QuestReward,
	type QuestRewardChoice,
	questRewardValueRows
} from "@/engine/foundation/ui/quest-presentation";
import type { GlyphStyle } from "@/engine/foundation/rendering/ui-glyphs";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { AuthoredArtPaint, CloseControlId, UiAuthoredFrame } from "../frame/frame-contract";
import {
	type createQuestDetailsHud,
	QUEST_DETAILS_DRAG_ID,
	QUEST_DETAILS_HEIGHT,
	QUEST_DETAILS_THUMB_TRAVEL,
	QUEST_DETAILS_WIDTH
} from "./quest-details-hud";

const OWNER = "quest-details";
const CLOSE_ID = "quest-details-close";
const TITLE = "GDR_QUESTREWARD_TITLE";
const CONTENTS = "GDR_QUESTREWARD_CONTENTS";
const GIVE_UP = "GDR_QUESTREWARD_GIVEUP";
const CLOSE = "GDR_QUESTREWARD_CLOSE";
const SCROLL = "GDR_QUESTREWARD_SCROLL";
const BUTTON_TYPES: readonly string[] = [ "CIFButton", "CIFCloseButton" ];
// The default color of a body without its own font tag. Every v1.150 quest
// text sets 255,44,15,1 itself; the later client's strings (the cap-110
// chains) leave the section bodies to the default, which must read on the
// parchment.
const TEXT_COLOR: UiQuad["color"] = [ 44 / 255, 15 / 255, 1 / 255, 1 ];
const PICKED_COLOR: UiQuad["color"] = [ 1, 156 / 255, 104 / 255, 0.45 ];
const TOP_LEFT: GlyphStyle = { hAlign: 0, vAlign: 0 };
const TOP_RIGHT: GlyphStyle = { hAlign: 2, vAlign: 0 };
const MIDDLE_LEFT: GlyphStyle = { hAlign: 0, vAlign: 1 };
// The reward layout on the contents plate: the body band, then the values
// two to a line, then one row per choice.
const BODY_HEIGHT = 84;
const VALUES_TOP = 8;
const VALUES_BOTTOM = 13;
const VALUE_LINE = 15;
const VALUE_HEIGHT = 13;
const VALUE_COLUMN = 150;
const LABEL_WIDTH = 64;
// A row alone on its line (the honor row) has the room of both label cells.
const LONE_LABEL_WIDTH = 100;
const AMOUNT_LEFT = 66;
const AMOUNT_WIDTH = 74;
const CHOICE_PITCH = 36;
const CHOICE_GAP = 4;
const ICON_INSET = 2;
const ICON_SIZE = 28;
const NAME_LEFT = 38;
const SCROLL_ART = "Media/interface/guide/gd_scroll_";
const SCROLL_BUTTON = 16;
const DOWN_TOP = 222;

/*
================
QuestDetailsPaint

The authored page's drawing, plus the common close button and a filled box.
================
*/
export interface QuestDetailsPaint extends AuthoredArtPaint {
	closeButton( frame: UiAuthoredFrame, x: number, y: number, id: CloseControlId ): void;
	rect( frame: UiAuthoredFrame, spec: { r: UiRect; color: UiQuad["color"]; clip?: UiRect; } ): void;
	image( frame: UiAuthoredFrame, spec: { r: UiRect; path: string; clip?: UiRect; } ): void;
}

/*
================
QuestDetailsView

title and body are the quest's reward texts. held is false once the
character no longer has the quest, which leaves the plate empty; ready means
the quest can be claimed.
================
*/
interface QuestDetailsView {
	readonly layout: AuthoredLayout;
	readonly details: ReturnType<typeof createQuestDetailsHud>;
	readonly title: string;
	readonly body: string;
	readonly held: boolean;
	readonly ready: boolean;
	readonly activityHonor: boolean;
	readonly iconPath: ( icon: string ) => string | null;
}

interface Page {
	readonly frame: UiAuthoredFrame;
	readonly draw: QuestDetailsPaint;
	readonly view: QuestDetailsView;
	readonly plate: UiRect;
}

/*
================
drawText

The original PML scrolls by the text overflow (5342E0). On a combined
page keep the amounts visible. The same thumb first moves the text,
then passes any remaining travel to the choices below it.
================
*/
function drawText( { frame, view }: Page, box: UiRect, choiceRange = 0 ): number {
	const [x, y, width, height] = box, { details } = view;
	const tokens = guideTokens( view.body );
	/*
	================
	layout

	Move the line origins while the visible box stays fixed.
	================
	*/
	const layout = ( offset: number ) =>
		frame.text.guide( tokens, [ x, y - offset, width, height ], box, TEXT_COLOR, frame.resources.size );
	const { scroll, scrollMax } = details.state();
	const offset = Math.min( scroll, Math.max( 0, scrollMax - choiceRange ) );
	let out = layout( offset );
	const range = Math.max( 0, out.height - height );
	details.fit( range + choiceRange );
	// A new line wrap or a late image can move the boundary during a drag.
	const current = details.state().scroll;
	const bodyOffset = Math.min( current, range );
	if ( offset !== bodyOffset ) out = layout( bodyOffset );
	// A fifth line can start one pixel before the reward band ends.
	// Keep its measured height for scrolling, but show whole text runs.
	// Images and unusually tall runs still need ordinary clipping.
	for ( const q of out.quads ) {
		const [, top, , ink] = q.rect;
		if ( height === BODY_HEIGHT && q.run && ink <= height && (top < y || top + ink > y + height) ) continue;
		frame.quads.push( q );
	}
	frame.paths.push( ...out.paths );
	return Math.max( 0, current - range );
}

/*
================
drawValues

The reward's values. Returns the top of what follows them.
================
*/
function drawValues( { frame, view, plate }: Page, reward: QuestReward ): number {
	const values = questRewardValueRows( reward, view.activityHonor ), top = plate[1] + BODY_HEIGHT;
	for ( const [i, [key, amount]] of values.entries() ) {
		const alone = i % 2 === 0 && i === values.length - 1;
		const x = plate[0] + i % 2 * VALUE_COLUMN, y = top + VALUES_TOP + Math.floor( i / 2 ) * VALUE_LINE;
		const label: UiRect = [ x, y, alone ? LONE_LABEL_WIDTH : LABEL_WIDTH, VALUE_HEIGHT ];
		const value: UiRect = [ x + AMOUNT_LEFT, y, AMOUNT_WIDTH, VALUE_HEIGHT ];
		frame.quads.push(
			...frame.text.quads( frame.copy( key ), label, frame.full, TEXT_COLOR, TOP_LEFT ),
			...frame.text.quads( String( amount ), value, frame.full, TEXT_COLOR, TOP_RIGHT )
		);
	}
	return top + VALUES_BOTTOM + Math.ceil( values.length / 2 ) * VALUE_LINE;
}

/*
================
drawChoice
================
*/
function drawChoice( { frame, draw, view }: Page, choice: QuestRewardChoice, row: UiRect, clip: UiRect ) {
	const [x, y, width, height] = row, icon = choice.icon ? view.iconPath( choice.icon ) : null;
	if ( view.details.state().picks.includes( choice.refId ) ) draw.rect( frame, { r: clip, color: PICKED_COLOR } );
	if ( icon ) draw.image( frame, { r: [ x + ICON_INSET, y + ICON_INSET, ICON_SIZE, ICON_SIZE ], path: icon, clip } );
	const name = choice.count > 1 ? `${choice.name} x${choice.count}` : choice.name;
	const box: UiRect = [ x + NAME_LEFT, y, width - NAME_LEFT, height ];
	frame.quads.push( ...frame.text.quads( name, box, clip, TEXT_COLOR, MIDDLE_LEFT ) );
	frame.controls.push( { id: "quest-choice:" + choice.refId, label: choice.name, rect: clip, kind: "button" } );
}

/*
================
drawChoices

Clip the hit area and artwork together. A partially visible choice must
never intercept a click on the amounts or below the parchment.
================
*/
function drawChoices( page: Page, choices: readonly QuestRewardChoice[], top: number ) {
	const [x, y, width, height] = page.plate, bottom = y + height;
	const range = Math.max( 0, choices.length * CHOICE_PITCH - (bottom - top) );
	const first = top - drawText( page, [ x, y, width, BODY_HEIGHT ], range );
	for ( const [i, choice] of choices.entries() ) {
		const row: UiRect = [ x, first + i * CHOICE_PITCH, width, CHOICE_PITCH - CHOICE_GAP ];
		const start = Math.max( top, row[1] ), end = Math.min( bottom, row[1] + row[3] );
		if ( end > start ) drawChoice( page, choice, row, [ x, start, width, end - start ] );
	}
}

/*
================
drawContents
================
*/
function drawContents( page: Page ) {
	const { view: { details }, plate } = page, reward = details.reward();
	if ( !reward ) {
		drawText( page, plate );
		return;
	}
	drawChoices( page, reward.choices, drawValues( page, reward ) );
}

/*
================
drawScrollbar

The arrows beyond the ends of the layout's track, and the thumb on it.
================
*/
function drawScrollbar( { frame, draw, view }: Page, track: UiRect ) {
	const { scroll, scrollMax } = view.details.state(), [x, y] = track;
	const thumb = scrollMax ? Math.trunc( scroll * QUEST_DETAILS_THUMB_TRAVEL / scrollMax ) : 0;
	const parts = [
		{ id: "quest-detail-up", label: "Scroll up", skin: "up", top: y - SCROLL_BUTTON },
		{ id: "quest-detail-down", label: "Scroll down", skin: "down", top: y + DOWN_TOP },
		{ id: "quest-detail-thumb", label: "Scroll quest details", skin: "button", top: y + thumb }
	];
	for ( const { id, label, skin, top } of parts ) {
		const r: UiRect = [ x, top, SCROLL_BUTTON, SCROLL_BUTTON ];
		draw.image( frame, { r, path: nativeImage( SCROLL_ART + skin + ".ddj" ) } );
		frame.controls.push( { id, label, rect: r, kind: "button", draggable: skin === "button" } );
	}
}

/*
================
drawQuestDetailsWindow
================
*/
export function drawQuestDetailsWindow( frame: UiAuthoredFrame, draw: QuestDetailsPaint, view: QuestDetailsView ) {
	const { layout, ready } = view, { x, y } = view.details.state();
	const page: Page = { frame, draw, view, plate: authoredRect( layout[CONTENTS]!, x, y ) };
	const surface: UiRect = [ x, y, QUEST_DETAILS_WIDTH, QUEST_DETAILS_HEIGHT ];
	const buttons = Object.values( layout ).filter( node => BUTTON_TYPES.includes( node.type ) );
	const mark = draw.beginWindow( frame );

	frame.blocks.push( surface );
	frame.controls.push( {
		id: QUEST_DETAILS_DRAG_ID,
		label: "Move quest details",
		kind: "button",
		draggable: true,
		rect: surface
	} );
	draw.nativePage( frame, { layout, px: x, py: y, exclude: buttons.map( node => node.id ) } );
	draw.authoredText( frame, { node: layout[TITLE]!, ox: x, oy: y, value: view.title } );
	if ( view.held ) drawContents( page );
	draw.authoredLabeledButton( frame, {
		node: layout[GIVE_UP]!,
		ox: x,
		oy: y,
		id: ready ? "quest-reward" : "quest-abandon",
		caption: frame.copy( ready ? "UIIT_STT_QUEST_REWARD" : "UIIT_STT_QUEST_GIVEUP" )
	} );
	const [closeX, closeY] = layout[CLOSE]!.rect;
	draw.closeButton( frame, x + closeX, y + closeY, CLOSE_ID );
	drawScrollbar( page, authoredRect( layout[SCROLL]!, x, y ) );
	draw.endWindow( frame, mark, OWNER );
}
