/*
===========================================================================

party-proposal.ts - the geometry of the peer proposal boxes

The party, guild and union proposal boxes CIFMessageBox_ConfigureByType
(52F460) builds over the MsgBoxINIF geometry: frame size, the name and
question lines and the two answer buttons.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { AuthoredControl } from "./authored-layout";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { frameParts } from "./frame-ring";
import { messageBox } from "./message-box";

export const MESSAGE_FRAME = "Media/interface/messagebox/msgbox2_window_";
export const MESSAGE_TILE = "Media/interface/ifcommon/bg_tile/com_bg_tile_b.ddj";
export const PARTY_OPTION = "Media/interface/messagebox/msgbox_blackbox.ddj";

// The MsgBoxINIF box 5C82D0 seeds for every proposal kind: 308x148
// (kind 6 alone seeds 308x160, and its case resizes anyway). A kind whose
// 52F460 case sets no size (7 the exchange box, 15 the guild box) draws
// its controls at the authored places below: GDR_MBIN_STATIC_MESSAGE1
// (id 1), GDR_MBIN_STATIC_MESSAGE2 (id 2), GDR_MBIN_BTN_OK (id 200) and
// GDR_MBIN_BTN_CANCEL (id 201).
const AUTHORED_BOX_WIDTH = 308;
const AUTHORED_BOX_HEIGHT = 148;

// 52F460 case 0x1C: the union box resizes to 470x144 and moves the name
// line by 0x4C and both buttons by 0x51 from the guild box's places.
const UNION_BOX_WIDTH = 470;
const UNION_BOX_HEIGHT = 144;
const UNION_LINE_SHIFT = 0x4c;
const UNION_BUTTON_SHIFT = 0x51;

// 52F460 kinds 0x22 and 0x23 (5327BD, 532998): the two friend boxes resize to
// 360x151, with their lines and buttons at these places.
const FRIEND_BOX_WIDTH = 0x168;
const FRIEND_BOX_HEIGHT = 0x97;
const FRIEND_NAMES = [ 0x08, 0x31, 0x157, 12 ] as const;
const FRIEND_MESSAGE = [ 0x19, 0x4e, 0x134, 12 ] as const;
const FRIEND_BUTTON_Y = 0x72;
const FRIEND_ACCEPT_X = 0x62;
const FRIEND_REFUSE_X = 0xba;
const FRIEND_SINGLE_X = 0x8d;

/*
================
partyProposalAssets
================
*/
export function partyProposalAssets() {
	return [
		nativeImage( MESSAGE_TILE ),
		nativeImage( PARTY_OPTION ),
		...frameParts().map( p => nativeImage( MESSAGE_FRAME + p + ".ddj" ) )
	];
}

/*
================
partyProposalLayout

52F460 kinds 6/8 (5305AA..53097E), 525D60 and MsgBoxINIF: the party box
resizes the 5C82D0 seed to 300x176 and puts the name, question and
buttons over the two option blackboxes. 7644E0 types 2 and 3 open it as
kind 6 with the option bits; type 1 is the exchange box
(exchangeProposalLayout), not this one. The option art's natural extent
and (3,7,3,6) client insets are native; the old port's 100x14 stretched
option rectangles are not.
================
*/
export function partyProposalLayout(
	width: number,
	height: number,
	optionSize: readonly [number, number] | undefined,
	position: readonly [number, number] | null = null
) {
	const box = messageBox( width, height, 300, 176, position ), [x, y] = box.frame;
	const at = ( dx: number, dy: number, w: number, h: number ): UiRect => [ x + dx, y + dy, w, h ];
	return {
		...box,
		name: at( 16, 48, 300, 12 ),
		question: at( 16, 64, 300, 12 ),
		options: optionSize ?
			[ 44, 156 ].map( dx => ({
				image: at( dx, 93, ...optionSize ),
				text: at( dx + 3, 100, optionSize[0] - 6, optionSize[1] - 13 )
			}) ) :
			[],
		accept: at( 72, 139, 76, 24 ),
		refuse: at( 152, 139, 76, 24 )
	};
}

/*
================
authoredProposalLayout

The proposal box at its authored places in the 5C82D0 seed: the name and
question lines and the two answer buttons where MsgBoxINIF put them.
Kinds whose 52F460 case sets no size or position keep this geometry
exactly; the resizing kinds (the party and union boxes) start from the
same controls and move them.
================
*/
function authoredProposalLayout(
	width: number,
	height: number,
	position: readonly [number, number] | null = null
) {
	const box = messageBox( width, height, AUTHORED_BOX_WIDTH, AUTHORED_BOX_HEIGHT, position ), [x, y] = box.frame;
	const at = ( dx: number, dy: number, w: number, h: number ): UiRect => [ x + dx, y + dy, w, h ];
	return {
		...box,
		name: at( 0, 52, 300, 12 ),
		question: at( 6, 70, 300, 12 ),
		options: [],
		accept: at( 72, 99, 76, 24 ),
		refuse: at( 152, 99, 76, 24 )
	};
}

/*
================
guildProposalLayout

7644E0 type 5 -> kind 15; 52F460 retains the MsgBoxINIF geometry.
================
*/
export function guildProposalLayout(
	width: number,
	height: number,
	position: readonly [number, number] | null = null
) {
	return authoredProposalLayout( width, height, position );
}

/*
================
exchangeProposalLayout

7644E0 type 1 -> kind 7 (53097F): the case sets the name, question and
button texts only, so the exchange box keeps the seed at the authored
places - the guild box's geometry, with none of the party box's resize.
================
*/
export function exchangeProposalLayout(
	width: number,
	height: number,
	position: readonly [number, number] | null = null
) {
	return authoredProposalLayout( width, height, position );
}

// The message's room in guildProposalLayout: from its top (52) to the
// buttons (99) with a 4-pixel gap, or to the alias field (70) above it.
const QUESTION_MESSAGE_ROOM = 43;
const QUESTION_MESSAGE_ROOM_ABOVE_FIELD = 18;
// The message's left inset within the 308-pixel box.
const QUESTION_MESSAGE_INSET = 4;
// A wrapped message line's pitch, and the second message's top under the
// first line in guildProposalLayout (question 70 - name 52).
export const GUILD_MESSAGE_LINE = 14;
export const GUILD_MESSAGE_SECOND_TOP = 18;

/*
================
guildQuestionLayout

guildProposalLayout grown to fit a message measureHeight tall, as
CIFSimpleMessageBox_ResizeToText (52BCF0) grows the native box to its text:
the box gains the overflow, and the field and buttons below move down by
it. A message that fits leaves the port's 308 x 148 box unchanged (the
native box is 360 x 151, 6888C0).
================
*/
export function guildQuestionLayout( width: number, height: number, messageHeight: number, field: boolean ) {
	const room = field ? QUESTION_MESSAGE_ROOM_ABOVE_FIELD : QUESTION_MESSAGE_ROOM;
	const extra = Math.max( 0, Math.ceil( messageHeight ) - room );
	const box = messageBox( width, height, 308, 148 + extra ), [x, y] = box.frame;
	const at = ( dx: number, dy: number, w: number, h: number ): UiRect => [ x + dx, y + dy, w, h ];
	return {
		...box,
		// Inset like the native message control (52E720 places it inside the frame).
		name: at( QUESTION_MESSAGE_INSET, 52, 300, Math.max( 12, Math.ceil( messageHeight ) ) ),
		question: at( 6, 70 + extra, 300, 12 ),
		options: [],
		accept: at( 72, 99 + extra, 76, 24 ),
		refuse: at( 152, 99 + extra, 76, 24 )
	};
}

// 52F460 types 0x21 and 0x24 (53259C..5327AE) give the MsgBoxINIF box
// three stacked buttons in this art: ids 200 and 202 the two points, 201
// Cancel. CIFButton's texture setter (541100, slot 0x34 of its +0x84
// vtable) derives the _focus, _press and _disable siblings.
export const REVERSE_RETURN_BUTTON = "Media/interface/ifcommon/com_return_button.ddj";
// The box (5325CF), the question line (id 1, 5325EF and 532608) and the
// buttons (53264A..5326DA): 252 x 24 at x 25, from y 76 at a 31 px pitch.
const REVERSE_RETURN_WIDTH = 300;
const REVERSE_RETURN_HEIGHT = 180;
const REVERSE_RETURN_BUTTON_X = 25;
const REVERSE_RETURN_BUTTON_Y = 76;
const REVERSE_RETURN_BUTTON_WIDTH = 252;
const REVERSE_RETURN_BUTTON_HEIGHT = 24;
const REVERSE_RETURN_ROW = 31;

/*
================
reverseReturnLayout

The reverse return box: the question, then one button per point and
Cancel under them. A port-only third point (the map, reverse-return-map.ts)
takes Cancel's place, and Cancel and the box move down by one row pitch.
The port-only weapon switch box (weapon-switch.ts) grows the same way, a
row per offered kind.
================
*/
export function reverseReturnLayout( width: number, height: number, rows: number ) {
	const extra = (rows - 2) * REVERSE_RETURN_ROW;
	const box = messageBox( width, height, REVERSE_RETURN_WIDTH, REVERSE_RETURN_HEIGHT + extra ),
		[x, y] = box.frame;
	const row = ( index: number ): UiRect => [
		x + REVERSE_RETURN_BUTTON_X,
		y + REVERSE_RETURN_BUTTON_Y + index * REVERSE_RETURN_ROW,
		REVERSE_RETURN_BUTTON_WIDTH,
		REVERSE_RETURN_BUTTON_HEIGHT
	];
	return {
		...box,
		question: [ x + 27, y + 48, 246, 20 ] as UiRect,
		points: Array.from( { length: rows }, ( _, index ) => row( index ) ),
		refuse: row( rows )
	};
}

/*
================
reverseReturnButton

One of the box's buttons at r: a MsgBoxINIF button (GDR_MBIN_BTN_OK,
_CERTIFY or _CANCEL, all authored alike: font 0, colour 254,251,216,
client inset 0,6,0,0, centred, top-aligned) wearing the return art.
================
*/
export function reverseReturnButton( r: UiRect ): AuthoredControl {
	return {
		name: "",
		id: 0,
		type: "CIFButton",
		rect: r,
		client: [ 0, 6, 0, 0 ],
		uv: [ 0, 0, 1, 1 ],
		texture: nativeImage( REVERSE_RETURN_BUTTON ),
		size: [ REVERSE_RETURN_BUTTON_WIDTH, REVERSE_RETURN_BUTTON_HEIGHT ],
		text: "",
		color: [ 254 / 255, 251 / 255, 216 / 255, 1 ],
		fontIndex: 0,
		hAlign: 1,
		vAlign: 0
	};
}

/*
================
unionProposalLayout

7644E0 type 6 -> kind 0x1D: one line carries the whole question, the
second line stays unset.
================
*/
export function unionProposalLayout(
	width: number,
	height: number,
	position: readonly [number, number] | null = null
) {
	const box = messageBox( width, height, UNION_BOX_WIDTH, UNION_BOX_HEIGHT, position ), [x, y] = box.frame;
	const at = ( dx: number, dy: number, w: number, h: number ): UiRect => [ x + dx, y + dy, w, h ];
	return {
		...box,
		name: at( UNION_LINE_SHIFT, 52, 300, 12 ),
		question: at( 6, 70, 0, 0 ),
		options: [],
		accept: at( 72 + UNION_BUTTON_SHIFT, 99, 76, 24 ),
		refuse: at( 152 + UNION_BUTTON_SHIFT, 99, 76, 24 )
	};
}

/*
================
friendBoxLayout

The friend request (kind 0x23) and the note that one was accepted (0x22):
the line with the names, the message under it, and the two answers or the
single one.
================
*/
export function friendBoxLayout( width: number, height: number ) {
	const box = messageBox( width, height, FRIEND_BOX_WIDTH, FRIEND_BOX_HEIGHT ), [x, y] = box.frame;
	const at = ( [dx, dy, w, h]: UiRect ): UiRect => [ x + dx, y + dy, w, h ];
	const button = ( dx: number ) => at( [ dx, FRIEND_BUTTON_Y, 76, 24 ] );
	return {
		...box,
		names: at( FRIEND_NAMES ),
		message: at( FRIEND_MESSAGE ),
		accept: button( FRIEND_ACCEPT_X ),
		refuse: button( FRIEND_REFUSE_X ),
		single: button( FRIEND_SINGLE_X )
	};
}

/*
================
proposalLayout

The box an inbound 0x3393 invitation opens: 1 the exchange box, 5 the
guild box, 6 the union box, the party box otherwise (types 2 and 3).
================
*/
export function proposalLayout(
	type: number | undefined,
	width: number,
	height: number,
	optionSize: readonly [number, number] | undefined,
	position: readonly [number, number] | null = null
) {
	if ( type === 1 ) return exchangeProposalLayout( width, height, position );
	if ( type === 5 ) return guildProposalLayout( width, height, position );
	if ( type === 6 ) return unionProposalLayout( width, height, position );
	return partyProposalLayout( width, height, optionSize, position );
}
