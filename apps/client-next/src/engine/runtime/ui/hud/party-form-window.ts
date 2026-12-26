/*
===========================================================================

party-form-window.ts - draws the boxes over the Party Matching window

The record form (resinfo ifpartymatchregister.txt), the automatic join
(ifpartymatchauto.txt) and another player's wish to join
(ifpartymatchreqjoin.txt), each in the message box ring. ui.ts keeps what
lies behind them out of reach; party-form-hud.ts owns the choices.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import {
	PARTY_PURPOSE_KEYS,
	PARTY_TITLE_MAX_LENGTH,
	type PartyJoinRequest
} from "@/engine/foundation/gameplay/party-matching";
import {
	type AuthoredControl,
	type AuthoredLayout,
	authoredPaintOrder,
	authoredRect
} from "@/engine/foundation/ui/authored-layout";
import { frameRing, nativeFrameParts } from "@/engine/foundation/ui/frame-ring";
import { guideTokens } from "@/engine/foundation/ui/guide-content";
import { EXP_SHARE, ITEM_SHARE } from "@/engine/foundation/ui/party-options";
import { MESSAGE_FRAME } from "@/engine/foundation/ui/party-proposal";
import { tickBoxArt } from "@/engine/foundation/ui/tick-box-art";
import type { AuthoredControlPaint, UiAuthoredFrame } from "../frame/frame-contract";
import { type createPartyFormHud, PARTY_FORM_LEVEL_LENGTH } from "./party-form-hud";

const FORM_WIDTH = 314;
const RECORD_HEIGHT = 373;
const AUTO_HEIGHT = 337;
const REQUEST_WIDTH = 360;
const REQUEST_HEIGHT = 315;
// The caption's band in the ring's top, kept clear of both corners.
const CAPTION_INSET = 10;
const CAPTION_TOP = 11;
const CAPTION_HEIGHT = 12;

// Control ids of ifpartymatchregister.txt.
const RECORD_CONFIRM = 60;
const LEAST_LEVEL = 42;
const EXP_RULE = 45;
const ITEM_RULE = 47;
const TITLE_EDIT = 49;
// Control ids of ifpartymatchauto.txt.
const AUTO_CONFIRM = 50;
const AUTO_PURPOSE = 35;
const AUTO_RACE = 37;
const AUTO_EXP = 39;
// Control ids of ifpartymatchreqjoin.txt.
const REQUEST_ACCEPT = 45;
const REQUEST_TEXT = 21;
const REQUEST_LEVEL = 30;
const REQUEST_RACE = 31;
const REQUEST_PLACE = 32;
const REQUEST_GUILD = 33;
const FIRST_MASTERY = 34;
const SECOND_MASTERY = 35;
const REQUEST_VALUES: readonly number[] = [
	REQUEST_TEXT,
	REQUEST_LEVEL,
	REQUEST_RACE,
	REQUEST_PLACE,
	REQUEST_GUILD
];

// A radio line: the button, its caption to the right, and the step to the
// next one of a row or a column.
const RADIO = 16;
const RADIO_CAPTION_LEFT = 22;
const RADIO_CAPTION_TOP = 2;
const RADIO_CAPTION_HEIGHT = 12;
const COLUMN_STEP = 22;
const COLUMN_WIDTH = 120;
const COLUMN_CAPTION = 95;
const ROW_WIDTH = 66;
const ROW_CAPTION = 60;
const RACE_STEP = 88;
// The record form's purposes, whose captions stop at the next button.
const PURPOSE_CAPTION = 44;
const REFUSED: UiQuad["color"] = [ .5, .5, .5, 1 ];

const RACE_COPY = "UIIT_CTL_PARTYMATCH_AUTOMATCH_RACE_";
const COUNTRY_CHINA = 0;
const COUNTRY_EUROPE = 1;
// The join request's flags value that carries the asker's guild.
const REQUEST_NAMES_GUILD = 4;

/*
================
PartyFormView

options are the sharing rules a new listing takes. ask draws the Yes or No
question before a listing is deleted.
================
*/
export interface PartyFormView {
	readonly hud: ReturnType<typeof createPartyFormHud>;
	readonly request: PartyJoinRequest | null | undefined;
	readonly options: number;
	readonly iconPath: ( icon: string | undefined ) => string | null;
	readonly edit: (
		spec: { node: AuthoredControl; ox: number; oy: number; id: string; value: string; maxLength: number; }
	) => void;
	readonly ask: (
		box: { title: string; lines: readonly string[]; yes: string; no: string; }
	) => void;
}

/*
================
RadioLine
================
*/
interface RadioLine {
	readonly id: string;
	readonly x: number;
	readonly y: number;
	readonly on: boolean;
	readonly caption: string;
	readonly captionWidth: number;
	readonly width: number;
	readonly disabled?: boolean;
}

/*
================
drawBox

The ring and caption of a centred box; returns its corner.
================
*/
function drawBox(
	frame: UiAuthoredFrame,
	width: number,
	height: number,
	captionKey: string
): readonly [number, number] {
	const px = Math.floor( (frame.w - width) / 2 ), py = Math.floor( (frame.h - height) / 2 );
	const parts = nativeFrameParts( MESSAGE_FRAME ), { full, white } = frame;
	const caption: UiRect = [ px + CAPTION_INSET, py + CAPTION_TOP, width - 2 * CAPTION_INSET, CAPTION_HEIGHT ];
	frame.paths.push( ...parts );
	frame.quads.push(
		...frameRing( [ px, py, width, height ], parts, parts.map( frame.resources.size ), full ),
		...frame.text.quads( frame.copy( captionKey ), caption, full, white, { hAlign: 1 } )
	);
	return [ px, py ];
}

/*
================
drawRadio
================
*/
function drawRadio( frame: UiAuthoredFrame, draw: AuthoredControlPaint, node: AuthoredControl, line: RadioLine ) {
	const { id, x, y, on, caption, captionWidth, width, disabled } = line, label = frame.copy( caption );
	const text: UiRect = [ x + RADIO_CAPTION_LEFT, y + RADIO_CAPTION_TOP, captionWidth, RADIO_CAPTION_HEIGHT ];
	draw.authoredImage( frame, {
		node: { ...node, rect: [ 0, 0, RADIO, RADIO ], uv: [ 0, 0, 1, 1 ] },
		ox: x,
		oy: y,
		path: tickBoxArt( "radio", on ),
		tint: disabled ? REFUSED : frame.white
	} );
	frame.quads.push( ...frame.text.quads( label, text, frame.full, frame.white ) );
	const control = { id, label, rect: [ x, y, width, RADIO ] as UiRect, kind: "button" as const };
	frame.controls.push( disabled === undefined ? control : { ...control, disabled } );
}

/*
================
drawFormButton
================
*/
function drawFormButton(
	frame: UiAuthoredFrame,
	draw: AuthoredControlPaint,
	{ node, ox, oy, confirm }: { node: AuthoredControl; ox: number; oy: number; confirm: number; }
) {
	const yes = node.id === confirm;
	draw.authoredLabeledButton( frame, {
		node,
		ox,
		oy,
		id: yes ? "party-form-confirm" : "party-form-cancel",
		caption: frame.copy( yes ? "UIIT_CTL_CONFIRM" : "UIIT_CTL_CANCEL" )
	} );
}

/*
================
shareCopy
================
*/
function shareCopy( exp: boolean, shared: boolean ): string {
	return `UIIT_STT_PARTY_${exp ? "EXP" : "ITEM"}_${shared ? "SHARE" : "SELF"}`;
}

/*
================
autoGroup

One radio group of the automatic join. 63AD00 labels the race radio CH, EU
and ANYTHING ("Open").
================
*/
function autoGroup( id: number ) {
	if ( id === AUTO_PURPOSE ) {
		return { key: "purpose", copies: PARTY_PURPOSE_KEYS.slice( 0, 4 ), step: ROW_WIDTH } as const;
	}
	if ( id === AUTO_RACE ) {
		return {
			key: "race",
			copies: [ "CH", "EU", "ANYTHING" ].map( race => RACE_COPY + race ),
			step: RACE_STEP
		} as const;
	}
	const exp = id === AUTO_EXP;
	return { key: exp ? "exp" : "item", copies: [ shareCopy( exp, true ), shareCopy( exp, false ) ], step: 0 } as const;
}

/*
================
drawAutoGroup

The purposes and races stand in a row, the sharing rules one below the
other.
================
*/
function drawAutoGroup(
	frame: UiAuthoredFrame,
	draw: AuthoredControlPaint,
	{ node, ox, oy }: { node: AuthoredControl; ox: number; oy: number; },
	chosen: ReturnType<PartyFormView["hud"]["state"]>["auto"]
) {
	const { key, copies, step } = autoGroup( node.id );
	for ( const [i, caption] of copies.entries() ) {
		drawRadio( frame, draw, node, {
			id: "party-form-auto:" + key + ":" + i,
			x: ox + node.rect[0] + i * step,
			y: oy + node.rect[1] + (step ? 0 : i * COLUMN_STEP),
			on: chosen[key] === i,
			caption,
			captionWidth: step ? ROW_CAPTION : COLUMN_CAPTION,
			width: step ? ROW_WIDTH : COLUMN_WIDTH
		} );
	}
}

/*
================
drawAuto
================
*/
function drawAuto( frame: UiAuthoredFrame, draw: AuthoredControlPaint, view: PartyFormView, layout: AuthoredLayout ) {
	const [ox, oy] = drawBox( frame, FORM_WIDTH, AUTO_HEIGHT, "UIIT_PAG_PARTYMATCH_AUTOMATCH" );
	const { auto } = view.hud.state();
	for ( const node of authoredPaintOrder( layout ) ) {
		if ( node.type === "CIFButton" ) drawFormButton( frame, draw, { node, ox, oy, confirm: AUTO_CONFIRM } );
		else if ( node.type === "CIFRadioButton" ) drawAutoGroup( frame, draw, { node, ox, oy }, auto );
		else draw.authoredChrome( frame, { node, ox, oy } );
	}
}

/*
================
drawPurposes

The purposes of the player's job; the others are faded.
================
*/
function drawPurposes(
	frame: UiAuthoredFrame,
	draw: AuthoredControlPaint,
	{ node, ox, oy }: { node: AuthoredControl; ox: number; oy: number; },
	hud: PartyFormView["hud"]
) {
	const { form } = hud.state();
	for ( const [i, caption] of PARTY_PURPOSE_KEYS.slice( 0, 4 ).entries() ) {
		drawRadio( frame, draw, node, {
			id: "party-form-purpose:" + i,
			x: ox + node.rect[0] + i * ROW_WIDTH,
			y: oy + node.rect[1],
			on: form.purpose === i,
			caption,
			captionWidth: PURPOSE_CAPTION,
			width: ROW_WIDTH,
			disabled: !hud.allowed( i )
		} );
	}
}

/*
================
drawField
================
*/
function drawField( view: PartyFormView, { node, ox, oy }: { node: AuthoredControl; ox: number; oy: number; } ) {
	const key = node.id === TITLE_EDIT ? "title" : node.id === LEAST_LEVEL ? "min" : "max";
	const maxLength = key === "title" ? PARTY_TITLE_MAX_LENGTH : PARTY_FORM_LEVEL_LENGTH;
	view.edit( { node, ox, oy, id: "party-form-" + key, value: view.hud.state().form[key], maxLength } );
}

/*
================
drawRecord
================
*/
function drawRecord( frame: UiAuthoredFrame, draw: AuthoredControlPaint, view: PartyFormView, layout: AuthoredLayout ) {
	const [ox, oy] = drawBox( frame, FORM_WIDTH, RECORD_HEIGHT, "UIIT_PAG_PARTYMATCH_RECORD" );
	for ( const node of authoredPaintOrder( layout ) ) {
		if ( node.type === "CIFButton" ) drawFormButton( frame, draw, { node, ox, oy, confirm: RECORD_CONFIRM } );
		else if ( node.type === "CIFEdit" ) drawField( view, { node, ox, oy } );
		else if ( node.type === "CIFRadioButton" ) drawPurposes( frame, draw, { node, ox, oy }, view.hud );
		else if ( node.id === EXP_RULE || node.id === ITEM_RULE ) {
			const exp = node.id === EXP_RULE, shared = !!(view.options & (exp ? EXP_SHARE : ITEM_SHARE));
			draw.authoredText( frame, { node, ox, oy, value: frame.copy( shareCopy( exp, shared ) ) } );
		} else draw.authoredChrome( frame, { node, ox, oy } );
	}
}

/*
================
drawMastery

One of the asker's two masteries: its icon and, on hover, its name.
================
*/
function drawMastery(
	frame: UiAuthoredFrame,
	draw: AuthoredControlPaint,
	{ node, ox, oy, id }: { node: AuthoredControl; ox: number; oy: number; id: number; },
	iconPath: PartyFormView["iconPath"]
) {
	const mastery = frame.hud!.skillUi.masteries.find( row => row.id === id );
	if ( !mastery ) return;
	const path = iconPath( mastery.icon ), rect = authoredRect( node, ox, oy ), label = frame.copy( mastery.name );
	if ( path ) draw.image( frame, { r: rect, path } );
	frame.controls.push( { id: "party-request-mastery:" + node.id, label, helpText: label, kind: "region", rect } );
}

/*
================
requestValue

What the request's page says about the asker.
================
*/
function requestValue( frame: UiAuthoredFrame, { member, flags }: PartyJoinRequest, id: number ): string {
	const { countries, zones, regionCodes } = frame.hud!;
	if ( id === REQUEST_TEXT ) return frame.copy( "UIIT_STT_PARTYMATCH_JOIN_REQUEST" ).replace( "%s", member.name );
	if ( id === REQUEST_LEVEL ) return String( member.level );
	if ( id === REQUEST_RACE ) {
		const country = countries[member.model];
		return frame.copy( RACE_COPY + (country === COUNTRY_CHINA ? "CH" : country === COUNTRY_EUROPE ? "EU" : "") );
	}
	if ( id === REQUEST_PLACE ) return zones[(regionCodes[String( member.region )] ?? "") + "_01"] ?? "";
	return flags === REQUEST_NAMES_GUILD ? member.guild ?? "" : "";
}

/*
================
drawRequestValue
================
*/
function drawRequestValue(
	frame: UiAuthoredFrame,
	draw: AuthoredControlPaint,
	{ node, ox, oy, value }: { node: AuthoredControl; ox: number; oy: number; value: string; }
) {
	if ( node.type !== "CIFPML" ) {
		draw.authoredText( frame, { node, ox, oy, value } );
		return;
	}
	const r = authoredRect( node, ox, oy );
	const out = frame.text.guide( guideTokens( value ), r, r, frame.white, frame.resources.size );
	frame.quads.push( ...out.quads );
	frame.paths.push( ...out.paths );
}

/*
================
drawRequest
================
*/
function drawRequest(
	frame: UiAuthoredFrame,
	draw: AuthoredControlPaint,
	view: PartyFormView,
	request: PartyJoinRequest
) {
	const [ox, oy] = drawBox( frame, REQUEST_WIDTH, REQUEST_HEIGHT, "UIIT_PAG_PARTYMATCH_JOINREQUEST" );
	for ( const node of authoredPaintOrder( frame.hud!.windows.ifpartymatchreqjoin! ) ) {
		if ( node.type === "CIFButton" ) {
			const id = "party-answer:" + (node.id === REQUEST_ACCEPT ? 1 : 0);
			draw.authoredLabeledButton( frame, { node, ox, oy, id, caption: frame.copy( node.text ) } );
		} else if ( node.id === FIRST_MASTERY || node.id === SECOND_MASTERY ) {
			const id = node.id === FIRST_MASTERY ? request.primary : request.secondary;
			drawMastery( frame, draw, { node, ox, oy, id }, view.iconPath );
		} else if ( REQUEST_VALUES.includes( node.id ) ) {
			drawRequestValue( frame, draw, { node, ox, oy, value: requestValue( frame, request, node.id ) } );
		} else draw.authoredChrome( frame, { node, ox, oy } );
	}
}

/*
================
drawDelete

635300 asks through a 6888C0 simple message box, type 1 (Yes/No).
================
*/
function drawDelete( frame: UiAuthoredFrame, { ask }: PartyFormView ) {
	ask( {
		title: frame.copy( "UIIT_STT_CONFIRM_BOX" ),
		lines: [ frame.copy( "UIIT_STT_PARTYMATCH_DELETE_CONFIRM" ) ],
		yes: "party-form-confirm",
		no: "party-form-cancel"
	} );
}

/*
================
drawPartyForm

Draws the one box that party-form-hud.ts puts on the screen.
================
*/
export function drawPartyForm( frame: UiAuthoredFrame, draw: AuthoredControlPaint, view: PartyFormView ) {
	const { windows } = frame.hud!, dialog = view.hud.dialog();
	if ( dialog === "request" && view.request ) drawRequest( frame, draw, view, view.request );
	else if ( dialog === "delete" ) drawDelete( frame, view );
	else if ( dialog === "auto" ) drawAuto( frame, draw, view, windows.ifpartymatchauto! );
	else if ( dialog ) drawRecord( frame, draw, view, windows.ifpartymatchregister! );
}
