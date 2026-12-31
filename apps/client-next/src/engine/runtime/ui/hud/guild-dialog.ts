/*
===========================================================================

guild-dialog.ts - the guild's question boxes: notice, donation, rank, title

Four boxes in the client's message frame. The notice editor
(ifguildnotifywrite) also writes the academy's notice, under its own title.
A donation turns skill points into guild points (ifguildpointup), the rank
box gives a member a fortress post (ifguildpositiongrant), and the last one
gives a member a title. The typed text and the chosen member stay in ui.ts,
which also makes each box modal.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { UiRect } from "@/engine/contracts/ui";
import { fortressGrantChoices, fortressGrantRole } from "@/engine/foundation/gameplay/fortress-production";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { type AuthoredControl, type AuthoredLayout, authoredRect } from "@/engine/foundation/ui/authored-layout";
import { noticeText } from "@/engine/foundation/ui/notice-text";
import { tooltipColor } from "@/engine/foundation/ui/tooltip-rows";
import type { AuthoredArtPaint, MessageBoxPaint, UiAuthoredFrame, WindowButtonPaint } from "../frame/frame-contract";

type Size = readonly [width: number, height: number];

const NOTICE_SIZE: Size = [ 440, 310 ];
const DONATE_SIZE: Size = [ 360, 240 ];
const RANK_SIZE: Size = [ 286, 310 ];
const TITLE_SIZE: Size = [ 308, 148 ];
// The frame's fill inside its border, below its title band.
const FILL_INSET = 16;
const FILL_TOP = 40;
const FILL_LESS_HEIGHT = 56;
const CAPTION_INSET = 10;
const CAPTION_Y = 12;
const CAPTION_HEIGHT = 14;
const SUBJECT_MAX_LENGTH = 127;
const CONTENTS_MAX_LENGTH = 1023;
const AMOUNT_MAX_LENGTH = 10;
const TITLE_MAX_LENGTH = 12;
// The authored texts each box fills by itself, by id.
const NOTICE_FILLED: readonly number[] = [ 2 ];
const DONATE_FILLED: readonly number[] = [ 610, 612, 613, 614, 615 ];
const NOTICE = "GDR_GUILD_NOTIFY_WRITE_";
const DONATE = "GDR_GUILD_POINT_UP_";
const RANK = "GDR_GUILD_POSITION_GRANT_";
// The donation's four rules, in the page's words.
const DONATE_RULES = [ 1, 2, 3, 4 ].map( line => DONATE + "STRING_STA" + line );
// The posts by their control number, less one. The last takes the post away
// and so has no limit and no help text.
const POSTS = [ "SUBCOMMANDER", "BATTLEMANAGER", "PRODUCTMANAGER", "TRAINERMANAGER", "ENGINEER", "POSITION_NOT" ];
const NO_POST = 5;
// Client 5F5524 reddens a title whose radio it disables.
const TAKEN_COLOR = tooltipColor( 0xffff4a4a );
const TITLE_EDIT: UiRect = [ 28, 65, 252, 20 ];
const TITLE_EDIT_IMAGE = nativeImage( "Media/interface/messagebox/msgbox_blackbox.ddj" );
const TITLE_BUTTON_Y = 108;
const TITLE_BUTTON_WIDTH = 76;
const TITLE_OK_X = 75;
const TITLE_CANCEL_X = 155;

/*
================
GuildDialogPaint
================
*/
export type GuildDialogPaint =
	& Pick<AuthoredArtPaint, "nativePage" | "authoredText" | "authoredLabeledButton" | "authoredImage" | "image">
	& Pick<MessageBoxPaint, "messageChrome">
	& Pick<WindowButtonPaint, "button">;

/*
================
GuildDialogView

kind is the open box: notice, academy-notice, donate, role or title. member
is the chosen member's id, 0 for none. name, subject, contents and amount
are what is typed so far; amount also holds the chosen post. edit draws one
of the page's text controls.
================
*/
export interface GuildDialogView {
	readonly kind: string;
	readonly windows: Readonly<Record<string, AuthoredLayout>>;
	readonly game: GameplayState;
	readonly member: number;
	readonly name: string;
	readonly subject: string;
	readonly contents: string;
	readonly amount: string;
	readonly edit: (
		spec: { node: AuthoredControl; ox: number; oy: number; id: string; value: string; maxLength: number; }
	) => void;
}

// A box and the corner its controls are placed from.
interface Placed {
	readonly frame: UiAuthoredFrame;
	readonly draw: GuildDialogPaint;
	readonly view: GuildDialogView;
	readonly ox: number;
	readonly oy: number;
}

/*
================
openBox

The message frame, centred.
================
*/
function openBox( frame: UiAuthoredFrame, draw: GuildDialogPaint, view: GuildDialogView, [width, height]: Size ) {
	const ox = Math.max( 0, (frame.w - width) / 2 ), oy = Math.max( 0, (frame.h - height) / 2 );
	draw.messageChrome( frame, {
		frame: [ ox, oy, width, height ],
		background: [ ox + FILL_INSET, oy + FILL_TOP, width - 2 * FILL_INSET, height - FILL_LESS_HEIGHT ],
		title: [ ox, oy, width, 0 ]
	}, "" );
	return { frame, draw, view, ox, oy };
}

/*
================
drawCaption

The title of a box whose page has none.
================
*/
function drawCaption( { frame, ox, oy }: Placed, [width]: Size, key: string ) {
	const band: UiRect = [ ox + CAPTION_INSET, oy + CAPTION_Y, width - 2 * CAPTION_INSET, CAPTION_HEIGHT ];
	frame.quads.push( ...frame.text.quads( frame.copy( key ), band, frame.full, frame.white, { hAlign: 1 } ) );
}

/*
================
drawAnswer
================
*/
function drawAnswer( at: Placed, node: AuthoredControl, id: string, disabled = false ) {
	const { frame, draw, ox, oy } = at;
	draw.authoredLabeledButton( frame, { node, ox, oy, id, caption: frame.copy( node.text ), disabled } );
}

/*
================
drawNotice
================
*/
function drawNotice( frame: UiAuthoredFrame, draw: GuildDialogPaint, view: GuildDialogView ) {
	const { subject, contents, edit } = view, academy = view.kind === "academy-notice";
	const at = openBox( frame, draw, view, NOTICE_SIZE ), { ox, oy } = at, page = view.windows.ifguildnotifywrite!;
	const title = page[NOTICE + "TITLE"]!, reminder = page[NOTICE + "STA_CONTENTS"]!;
	draw.nativePage( frame, {
		layout: academy ? { ...page, [title.name]: { ...title, text: "UIIT_CTL_TC_COMMON" } } : page,
		px: ox,
		py: oy,
		exclude: NOTICE_FILLED
	} );
	draw.authoredText( frame, {
		node: reminder,
		ox,
		oy,
		value: noticeText( frame.copy, {
			key: reminder.text,
			value: 0,
			arguments: [ String( contents.length ), String( CONTENTS_MAX_LENGTH ) ]
		} ),
		clipToControl: true
	} );
	drawAnswer( at, page[NOTICE + "CANCEL_BTN"]!, "guild-dialog-close" );
	drawAnswer( at, page[NOTICE + "OK_BTN"]!, academy ? "academy-notice-submit" : "guild-notice" );
	edit( {
		node: page[NOTICE + "CONTENTS"]!,
		ox,
		oy,
		id: "social-contents",
		value: contents,
		maxLength: CONTENTS_MAX_LENGTH
	} );
	edit( {
		node: page[NOTICE + "SUBJECT"]!,
		ox,
		oy,
		id: "social-subject",
		value: subject,
		maxLength: SUBJECT_MAX_LENGTH
	} );
}

/*
================
drawDonation
================
*/
function drawDonation( frame: UiAuthoredFrame, draw: GuildDialogPaint, view: GuildDialogView ) {
	const { amount, game } = view, at = openBox( frame, draw, view, DONATE_SIZE ), { ox, oy } = at;
	const page = view.windows.ifguildpointup!, result = page[DONATE + "STA2"]!;
	const write = ( node: AuthoredControl, value: string, clipToControl = false ) =>
		draw.authoredText( frame, { node, ox, oy, value, clipToControl } );
	draw.nativePage( frame, { layout: page, px: ox, py: oy, exclude: DONATE_FILLED } );
	write(
		result,
		noticeText( frame.copy, { key: result.text, value: 0, arguments: [ String( Number( amount ) || 0 ) ] } ),
		true
	);
	for ( const rule of DONATE_RULES ) write( page[rule]!, frame.copy( page[rule]!.text ), true );
	view.edit( {
		node: page[DONATE + "EDIT"]!,
		ox,
		oy,
		id: "social-amount",
		value: amount,
		maxLength: AMOUNT_MAX_LENGTH
	} );
	write( page[DONATE + "STA1_NUM"]!, String( game.progression?.skillPoints ?? 0 ) );
	write( page[DONATE + "STRING_GUILD_NAME_STA"]!, game.social?.guild?.name ?? "" );
	drawAnswer( at, page.GDR_GUILD_LEVEL_UP_BTN_CANCEL!, "guild-dialog-close" );
	// No SP comparison: native 5F4B00/5F49F0 have none, and an OK greyed by it
	// gave no reason (#4413); the server's 0xB40F refusal names the SP shortage.
	drawAnswer( at, page[DONATE + "BTN_OK"]!, "guild-donate", !/^\d+$/.test( amount ) || Number( amount ) < 1 );
}

/*
================
drawPost

A post's name with how many are left, and its radio button.
================
*/
function drawPost(
	at: Placed,
	page: AuthoredLayout,
	index: number,
	left: { remaining: number; enabled: boolean; } | undefined
) {
	const { frame, draw, view, ox, oy } = at, copy = frame.copy, post = POSTS[index]!;
	const radio = page[RANK + "CHECK_" + (index + 1)]!, label = page[RANK + "STA_" + (index + 1)]!;
	const title = copy( "UIIT_STT_FORT_GUILD_" + post ), taken = left?.enabled === false;
	const selected = Number( view.amount ) === fortressGrantRole( index );
	draw.authoredText( frame, {
		node: taken ? { ...label, color: TAKEN_COLOR } : label,
		ox,
		oy,
		value: left ? title + " (" + left.remaining + ")" : title,
		clipToControl: true
	} );
	draw.authoredImage( frame, {
		node: radio,
		ox,
		oy,
		path: radio.texture.replace( "_off", selected ? "_on" : "_off" )
	} );
	frame.controls.push( {
		id: "guild-role-choice:" + index,
		helpText: index === NO_POST ? "" : copy( "UIIT_MSG_TP_FORT_GUILD_" + post ),
		label: radio.name,
		rect: authoredRect( radio, ox, oy ),
		kind: "button",
		selected,
		disabled: taken
	} );
}

/*
================
drawRank
================
*/
function drawRank( frame: UiAuthoredFrame, draw: GuildDialogPaint, view: GuildDialogView ) {
	const { game } = view, guild = game.social?.guild, at = openBox( frame, draw, view, RANK_SIZE );
	const page = view.windows.ifguildpositiongrant!,
		holder = game.fortress?.wars.some( war => war.name === guild?.name );
	const choices = fortressGrantChoices( guild?.members.map( member => member.role ?? 0 ) ?? [], !!guild && !!holder );
	draw.nativePage( frame, { layout: page, px: at.ox, py: at.oy } );
	drawCaption( at, RANK_SIZE, "UIIT_STT_GUILD_POSITION" );
	for ( const index of POSTS.keys() ) drawPost( at, page, index, choices[index] );
	drawAnswer( at, page[RANK + "BTN_CANCEL"]!, "guild-dialog-close" );
	drawAnswer( at, page[RANK + "BTN_OK"]!, "guild-role", !view.member );
}

/*
================
drawTitle

Inference: the native name-grant input uses the shared message frame. It
keeps its caption and an opaque edit field, not an invisible hit box.
================
*/
function drawTitle( frame: UiAuthoredFrame, draw: GuildDialogPaint, view: GuildDialogView ) {
	const { name } = view, at = openBox( frame, draw, view, TITLE_SIZE ), { ox, oy } = at;
	const [x, y, width, height] = TITLE_EDIT, r: UiRect = [ ox + x, oy + y, width, height ];
	drawCaption( at, TITLE_SIZE, "UIIT_CTL_GUILD_NAME_GRANT" );
	draw.image( frame, { r, path: TITLE_EDIT_IMAGE } );
	frame.controls.push( {
		id: "social-name",
		label: frame.copy( "UIIT_CTL_GUILD_NAME_GRANT" ),
		rect: r,
		kind: "text",
		value: name,
		maxLength: TITLE_MAX_LENGTH
	} );
	frame.quads.push( ...frame.text.quads( name, r, r, frame.white, { overflow: "clip" } ) );
	const answer = { y: oy + TITLE_BUTTON_Y, width: TITLE_BUTTON_WIDTH };
	draw.button( frame, {
		...answer,
		id: "guild-title",
		value: frame.copy( "UIIT_CTL_CONFIRM" ),
		x: ox + TITLE_OK_X,
		disabled: !name || !view.member
	} );
	draw.button( frame, {
		...answer,
		id: "guild-dialog-close",
		value: frame.copy( "UIIT_CTL_CANCEL" ),
		x: ox + TITLE_CANCEL_X
	} );
}

/*
================
drawGuildDialog
================
*/
export function drawGuildDialog( frame: UiAuthoredFrame, draw: GuildDialogPaint, view: GuildDialogView ) {
	if ( view.kind === "notice" || view.kind === "academy-notice" ) drawNotice( frame, draw, view );
	else if ( view.kind === "donate" ) drawDonation( frame, draw, view );
	else if ( view.kind === "role" ) drawRank( frame, draw, view );
	else drawTitle( frame, draw, view );
}
