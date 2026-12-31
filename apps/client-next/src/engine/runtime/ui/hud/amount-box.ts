/*
===========================================================================

amount-box.ts - the boxes that ask for an amount

Splitting a stack and offering part of one ask for a count (529E90); dropping,
storing, trading and staking gold ask for a sum (528670). Each shows what it is about,
one line to type in and two answers. ui.ts keeps what is typed and what the
answers do.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { messageBox } from "@/engine/foundation/ui/message-box";
import type { EditCursor, MessageBoxPaint, UiAuthoredFrame, UiFrame } from "../frame/frame-contract";

type Color = UiQuad["color"];

const BOX_IMAGES = "Media/interface/messagebox/";
const ITEM_FRAME = nativeImage( BOX_IMAGES + "msgbox_itemwindow.ddj" );
const COUNT_INFO = nativeImage( BOX_IMAGES + "msgbox_iteminfo_3.ddj" );
const COUNT_FIELD = nativeImage( BOX_IMAGES + "msgbox_quantity.ddj" );
const GOLD_INFO = nativeImage( BOX_IMAGES + "msgbox_iteminfo.ddj" );
const GOLD_ICON = nativeImage( "Media/icon/mini_gold_icon.ddj" );

// MsgBoxDivideCount is authored 300x183, the gold box 308x148; the places
// below are from the box's corner.
const COUNT_WIDTH = 300;
const COUNT_HEIGHT = 183;
const GOLD_WIDTH = 308;
const GOLD_HEIGHT = 148;
const ITEM_FRAME_PLACE = [ 18, 44, 48, 48 ] as const;
const ICON_PLACE = [ 25, 51, 32, 32 ] as const;
const INFO_PLACE = [ 73, 44, 212, 48 ] as const;
const COUNT_FIELD_PLACE = [ 223, 102, 42, 24 ] as const;
const NAME_PLACE = [ 77, 47, 202, 19 ] as const;
const DIVIDED_PLACE = [ 77, 68, 202, 19 ] as const;
const HELD_LABEL_PLACE = [ 34, 106, 64, 19 ] as const;
const HELD_PLACE = [ 105, 106, 41, 19 ] as const;
const COUNT_LABEL_PLACE = [ 153, 106, 64, 19 ] as const;
const COUNT_PLACE = [ 230, 107, 28, 14 ] as const;
const SUM_LABEL_PLACE = [ 73, 51, 212, 12 ] as const;
const SUM_PLACE = [ 128, 71, 107, 14 ] as const;
const UNIT_PLACE = [ 255, 72, 23, 12 ] as const;
// The sum ends this far before its field's right side.
const SUM_INSET = 2;
const COUNT_MAX_LENGTH = 5;
const SUM_MAX_LENGTH = 20;

const BUTTON_WIDTH = 76;
const COUNT_ANSWERS = { y: 143, confirm: 71, cancel: 151, clientTop: 6 } as const;
const SUM_ANSWERS = { y: 101, confirm: 123, cancel: 203 } as const;

const NAME_COLOR: Color = [ 238 / 255, 218 / 255, 164 / 255, 1 ];
const COUNT_LABEL_COLOR: Color = [ 239 / 255, 218 / 255, 164 / 255, 1 ];
const SELECTION_COLOR: Color = [ .2, .4, .7, .5 ];
const CARET_WIDTH = 2;

const LEFT_TOP = { hAlign: 0, vAlign: 0 } as const;
const CENTRE_TOP = { hAlign: 1, vAlign: 0 } as const;
const CENTRE = { hAlign: 1, vAlign: 1 } as const;
const RIGHT_TOP = { hAlign: 2, vAlign: 0 } as const;

// 528920 titles every gold box alike and names it by what the gold is for:
// modes 3 and 4 are the storage's (528D90, 528EFD), 8 the exchange's and 9
// the ground's (528FC6, 529125), which the war stake shares (617E4F).
interface GoldWords {
	readonly label: string;
	readonly confirm: string;
}
const PLAIN_WORDS: GoldWords = { label: "UIIT_STT_AMOUNT_MONEY", confirm: "UIIT_CTL_CONFIRM" };
const GOLD_WORDS: Readonly<Record<GoldUse, GoldWords>> = {
	drop: PLAIN_WORDS,
	exchange: PLAIN_WORDS,
	stake: PLAIN_WORDS,
	deposit: { label: "UIIT_STT_DEPOSITMONEY", confirm: "UIIT_STT_DEPOSIT" },
	withdraw: { label: "UIIT_STT_WITHDRAWMONEY", confirm: "UIIT_STT_WITHDRAW" }
};

/*
================
GoldUse
================
*/
export type GoldUse = "drop" | "deposit" | "withdraw" | "exchange" | "stake";

/*
================
AmountPaint
================
*/
export interface AmountPaint extends Pick<MessageBoxPaint, "messageChrome"> {
	image( frame: UiAuthoredFrame, spec: { r: UiRect; path: string; } ): void;
	rect( frame: UiAuthoredFrame, spec: { r: UiRect; color: Color; clip?: UiRect; } ): void;
	button(
		frame: UiFrame,
		spec: {
			id: string;
			value: string;
			x: number;
			y: number;
			width: number;
			disabled?: boolean;
			clientTop?: number;
		}
	): void;
}

/*
================
AmountView

field is the control the amount is typed in. busy greys the confirm while the
bag waits for the server.
================
*/
export interface AmountView {
	readonly field: string;
	readonly confirm: string;
	readonly cancel: string;
	readonly amount: string;
	readonly busy: boolean;
	readonly cursor: EditCursor;
}

/*
================
StackView

icon is the item's picture, if it has one; held is how many the stack holds.
================
*/
export interface StackView extends AmountView {
	readonly name: string;
	readonly icon: string | null;
	readonly held: number;
}

/*
================
GoldView
================
*/
export interface GoldView extends AmountView {
	readonly use: GoldUse;
}

// The line the amount is typed in. area is what the text aligns in: the
// field, or less of it.
interface AmountField {
	readonly r: UiRect;
	readonly area: UiRect;
	readonly label: string;
	readonly maxLength: number;
	readonly align: typeof CENTRE | typeof RIGHT_TOP;
}

// Where a box's two answers stand, and how far down their captions do.
interface AnswerPlaces {
	readonly y: number;
	readonly confirm: number;
	readonly cancel: number;
	readonly clientTop?: number;
}

/*
================
placed

A place in the box, on the screen.
================
*/
function placed( [x, y]: UiRect, [dx, dy, width, height]: UiRect ): UiRect {
	return [ x + dx, y + dy, width, height ];
}

/*
================
drawCursor

The selected part and the caret, over the text.
================
*/
function drawCursor( frame: UiAuthoredFrame, draw: AmountPaint, field: AmountField, view: AmountView ) {
	const { amount, cursor } = view, { r, area, align } = field;
	const measure = ( length: number ) => frame.text.run( amount.slice( 0, length ) ).width;
	const [from = 0, to = 0] = cursor.selection;
	const start = Math.min( from, to, amount.length ), end = Math.min( Math.max( from, to ), amount.length );
	const left = area[0] + (area[2] - measure( amount.length )) * align.hAlign / 2;
	const before = measure( start ), through = measure( end );
	if ( end > start ) {
		draw.rect( frame, { r: [ left + before, r[1], through - before, r[3] ], color: SELECTION_COLOR, clip: r } );
	}
	if ( cursor.caretVisible ) {
		draw.rect( frame, { r: [ left + through, r[1], CARET_WIDTH, r[3] ], color: frame.white, clip: r } );
	}
}

/*
================
drawField
================
*/
function drawField( frame: UiAuthoredFrame, draw: AmountPaint, field: AmountField, view: AmountView ) {
	const { r, area, align, label, maxLength } = field;
	frame.controls.push( {
		id: view.field,
		label,
		kind: "text",
		value: view.amount,
		rect: r,
		maxLength,
		textAlign: align === CENTRE ? "center" : "right",
		textInsets: [ 0, 0, r[2] - area[2], 0 ]
	} );
	frame.quads.push(
		...frame.text.quads( view.amount, area, r, frame.white, { ...align, overflow: "clip" } )
	);
	if ( view.cursor.focused ) drawCursor( frame, draw, field, view );
}

/*
================
drawAnswers
================
*/
function drawAnswers(
	frame: UiAuthoredFrame,
	draw: AmountPaint,
	[x, y]: UiRect,
	at: AnswerPlaces,
	caption: string,
	view: AmountView
) {
	const answer = { y: y + at.y, width: BUTTON_WIDTH, clientTop: at.clientTop };
	draw.button( frame, {
		...answer,
		id: view.confirm,
		value: frame.copy( caption ),
		x: x + at.confirm,
		disabled: view.busy
	} );
	draw.button( frame, {
		...answer,
		id: view.cancel,
		value: frame.copy( "UIIT_CTL_CANCEL" ),
		x: x + at.cancel
	} );
}

/*
================
drawStackCount

How many of a stack to split off or to offer. A long name shrinks into its
line, before the count beside it.
================
*/
export function drawStackCount( frame: UiAuthoredFrame, draw: AmountPaint, view: StackView ) {
	const { text, quads, full, white, copy } = frame;
	const layout = messageBox( frame.w, frame.h, COUNT_WIDTH, COUNT_HEIGHT ), box = layout.frame;
	const line = ( value: string, place: UiRect, color: Color, style: typeof CENTRE | typeof CENTRE_TOP ) =>
		quads.push( ...text.quads( value, placed( box, place ), full, color, style ) );
	draw.messageChrome( frame, layout, copy( "UIIT_STT_INPUT_BOX" ) );
	draw.image( frame, { r: placed( box, ITEM_FRAME_PLACE ), path: ITEM_FRAME } );
	draw.image( frame, { r: placed( box, INFO_PLACE ), path: COUNT_INFO } );
	draw.image( frame, { r: placed( box, COUNT_FIELD_PLACE ), path: COUNT_FIELD } );
	if ( view.icon ) draw.image( frame, { r: placed( box, ICON_PLACE ), path: view.icon } );
	const label = copy( "UIIT_MSG_MSGBOX_DIVIDE_COUNT" );
	line( view.name, NAME_PLACE, NAME_COLOR, CENTRE );
	line( copy( "UIIT_MSG_MSGBOX_DIVIDE_CURRENT_ITEM" ), DIVIDED_PLACE, white, CENTRE );
	line( copy( "UIIT_MSG_MSGBOX_CURRENT_COUNT" ), HELD_LABEL_PLACE, white, CENTRE_TOP );
	line( label, COUNT_LABEL_PLACE, COUNT_LABEL_COLOR, CENTRE_TOP );
	const held = placed( box, HELD_PLACE ), r = placed( box, COUNT_PLACE );
	quads.push( ...text.quads( String( view.held ), held, held, white, LEFT_TOP ) );
	drawField( frame, draw, { r, area: r, label, maxLength: COUNT_MAX_LENGTH, align: CENTRE }, view );
	drawAnswers( frame, draw, box, COUNT_ANSWERS, "UIIT_CTL_CONFIRM", view );
}

/*
================
drawGoldAmount
================
*/
export function drawGoldAmount( frame: UiAuthoredFrame, draw: AmountPaint, view: GoldView ) {
	const { text, quads, full, white, copy } = frame, words = GOLD_WORDS[view.use];
	const layout = messageBox( frame.w, frame.h, GOLD_WIDTH, GOLD_HEIGHT ), box = layout.frame;
	const label = copy( words.label ), r = placed( box, SUM_PLACE );
	draw.messageChrome( frame, layout, copy( "UIIT_STT_CONFIRM_BOX" ) );
	draw.image( frame, { r: placed( box, ITEM_FRAME_PLACE ), path: ITEM_FRAME } );
	draw.image( frame, { r: placed( box, ICON_PLACE ), path: GOLD_ICON } );
	draw.image( frame, { r: placed( box, INFO_PLACE ), path: GOLD_INFO } );
	quads.push(
		...text.quads( label, placed( box, SUM_LABEL_PLACE ), full, white, CENTRE_TOP ),
		...text.quads( copy( "UIIT_STT_GOLD" ), placed( box, UNIT_PLACE ), full, white )
	);
	const area: UiRect = [ r[0], r[1], r[2] - SUM_INSET, r[3] ];
	drawField( frame, draw, { r, area, label, maxLength: SUM_MAX_LENGTH, align: RIGHT_TOP }, view );
	drawAnswers( frame, draw, box, SUM_ANSWERS, words.confirm, view );
}
