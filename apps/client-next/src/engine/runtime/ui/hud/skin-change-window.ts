/*
===========================================================================

skin-change-window.ts - draws the skin change scroll's window

CIFChangePlayerModel (ginterface GDR_CHANGE_PLAYER_MODEL, resinfo
ifchangeplayermodel.txt): the two sex buttons, the figure, height and
volume sliders, and the mannequin with its rotate buttons. The open scroll
and the draft stay with skin-change-hud.ts; ui.ts takes the clicks.

===========================================================================
*/
import { authoredRect, type AuthoredControl } from "@/engine/foundation/ui/authored-layout";
import { skinDraftRange, type SkinDraftKey, type SkinWindow } from "@/engine/foundation/gameplay/skin-change";
import type { UiRect } from "@/engine/contracts/ui";
import type { AuthoredArtPaint, UiAuthoredFrame } from "../frame/frame-contract";

// The controls drawn below with live values, left out of the page's chrome:
// the sex buttons, the sliders and their parts, rotate, confirm and cancel.
const LIVE_CONTROLS = [ 17, 18, 31, 32, 33, 34, 35, 41, 42, 43, 71, 72, 73, 100 ] as const;
const INFO_BUTTON = "GDR_CHANGE_PLAYER_MODEL_INFO_BTN_";
const INFO_SLIDER = "GDR_CHANGE_PLAYER_MODEL_INFO_SLI_";
const VIEW_BUTTON = "GDR_CHANGE_PLAYER_MODEL_VIEW_BTN_";
const VIEW_NAME = "GDR_CHANGE_PLAYER_MODEL_VIEW";
const PREV_NAME = "GDR_SLIDER_CTRL_BTN_PREV";
const NEXT_NAME = "GDR_SLIDER_CTRL_BTN_NEXT";
const THUMB_NAME = "GDR_SLIDER_CTRL_BTN_THUMB";
// Control id, sex (skin-change.ts: 1 male, 0 female) and control name.
const SEX_BUTTONS = [ [ "skin:male", 1, "MALE" ], [ "skin:female", 0, "FEMALE" ] ] as const;
const SLIDERS: readonly SkinDraftKey[] = [ "figure", "height", "volume" ];
const ROTATE_BUTTONS = [
	[ "skin-rotate:left", "LEFT" ],
	[ "skin-rotate:reset", "RESET" ],
	[ "skin-rotate:right", "RIGHT" ]
] as const;
// The slider's thumb travel inside GDR_SLIDER_CTRL (prev 2..22, next at 125).
const SLIDER_TRAVEL = 85;
// The quad the character renderer fills with the mannequin.
const DOLL_TEXTURE = "__doll";

/*
================
SkinChangePaint

The frame primitives ui.ts lends this window.
================
*/
export interface SkinChangePaint extends AuthoredArtPaint {
	authoredButton(
		frame: UiAuthoredFrame,
		spec: { node: AuthoredControl; ox: number; oy: number; id: string; label: string; disabled?: boolean; }
	): void;
}

/*
================
SkinChangeView

One frame of the window. panel names its placement, canConfirm says the
draft changed and no item use is waiting, and doll is the mannequin's
entity once it is built.
================
*/
interface SkinChangeView {
	readonly panel: string;
	readonly skin: SkinWindow;
	readonly canConfirm: boolean;
	readonly doll: number | undefined;
}

/*
================
SkinPage

The placed window its parts draw into.
================
*/
interface SkinPage {
	readonly frame: UiAuthoredFrame;
	readonly draw: SkinChangePaint;
	readonly ox: number;
	readonly oy: number;
	readonly byName: ( name: string ) => AuthoredControl | undefined;
}

/*
================
labeledButton
================
*/
function labeledButton( page: SkinPage, name: string, id: string, disabled: boolean ) {
	const { frame, draw, ox, oy } = page, node = page.byName( name );
	if ( !node ) return;
	draw.authoredLabeledButton( frame, { node, ox, oy, id, caption: frame.copy( node.text ), disabled } );
}

/*
================
drawSlider

One body slider: its track, the two step buttons and the thumb at the
draft's place in the range. The parts are authored relative to the track.
================
*/
function drawSlider( page: SkinPage, skin: SkinWindow, key: SkinDraftKey ) {
	const { frame, draw } = page;
	const node = page.byName( INFO_SLIDER + key.toUpperCase() );
	const prev = page.byName( PREV_NAME ), next = page.byName( NEXT_NAME ), thumb = page.byName( THUMB_NAME );
	if ( !node || !prev || !next || !thumb ) return;
	const [min, max] = skinDraftRange( skin.models, skin.draft, key ), value = skin.draft[key];
	const [ox, oy] = authoredRect( node, page.ox, page.oy );
	const travel = max > min ? (value - min) / (max - min) * SLIDER_TRAVEL : 0;

	draw.authoredImage( frame, { node, ox: page.ox, oy: page.oy } );
	draw.authoredButton( frame, { node: prev, ox, oy, id: `skin:${key}:prev`, label: "", disabled: value <= min } );
	draw.authoredButton( frame, { node: next, ox, oy, id: `skin:${key}:next`, label: "", disabled: value >= max } );
	draw.authoredImage( frame, { node: thumb, ox: ox + travel, oy } );
}

/*
================
drawDoll
================
*/
function drawDoll( page: SkinPage, yaw: number, gid: number | undefined ) {
	const view = page.byName( VIEW_NAME );
	if ( !view || gid === undefined ) return;
	page.frame.quads.push( {
		doll: { gid, yaw },
		texture: DOLL_TEXTURE,
		rect: authoredRect( view, page.ox, page.oy ),
		uv: [ 0, 0, 1, 1 ],
		color: page.frame.white,
		clip: page.frame.full
	} );
}

/*
================
drawSkinChangeWindow

The frame's close and Cancel have the same effect but need two control ids.
================
*/
export function drawSkinChangeWindow( frame: UiAuthoredFrame, draw: SkinChangePaint, view: SkinChangeView ) {
	const layout = frame.hud?.windows.ifchangeplayermodel, root = frame.hud?.root.GDR_CHANGE_PLAYER_MODEL;
	if ( !layout || !root ) return;
	const [, , width, height] = root.rect, nodes = Object.values( layout ), skin = view.skin;
	const initial: UiRect = [
		Math.max( 0, (frame.w - width) / 2 ),
		Math.max( 0, (frame.h - height) / 2 ),
		width,
		height
	];
	const mark = draw.beginWindow( frame );
	const [ox, oy] = draw.windowOrigin( frame, { name: view.panel, initial } );
	const page: SkinPage = { frame, draw, ox, oy, byName: name => nodes.find( node => node.name === name ) };

	const caption = frame.copy( "UIIT_PAG_CHAR_SKIN_CHANGE" );
	draw.nativeFrame( frame, { node: root, px: ox, py: oy, caption, closeId: "skin-close" } );
	draw.nativePage( frame, { layout, px: ox, py: oy, exclude: LIVE_CONTROLS } );
	for ( const [id, sex, name] of SEX_BUTTONS ) labeledButton( page, INFO_BUTTON + name, id, skin.draft.sex === sex );
	for ( const key of SLIDERS ) drawSlider( page, skin, key );
	for ( const [id, name] of ROTATE_BUTTONS ) {
		const node = page.byName( VIEW_BUTTON + name );
		if ( node ) draw.authoredButton( frame, { node, ox, oy, id, label: "" } );
	}
	labeledButton( page, INFO_BUTTON + "OK", "skin-confirm", !view.canConfirm );
	labeledButton( page, INFO_BUTTON + "CANCEL", "skin-cancel", false );
	drawDoll( page, skin.yaw, view.doll );
	draw.endWindow( frame, mark, "service:" + view.panel );
}
