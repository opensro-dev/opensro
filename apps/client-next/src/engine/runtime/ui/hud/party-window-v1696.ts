/*
===========================================================================

party-window-v1696.ts - the optional later-client party window

Draws CNIFPartyMainWnd and CNIFPartyWnd from union.2dt while the UI retains
party commands, portrait ownership and the native settings dialog.

===========================================================================
*/
import { imageFace } from "@/engine/foundation/assets/native-image-path";
import type { UiRect, UiView } from "@/engine/contracts/ui";
import type { SocialState, PartyMember } from "@/engine/foundation/gameplay/social";
import type { AuthoredControl } from "@/engine/foundation/ui/authored-layout";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import {
	resLayoutBarParts,
	resLayoutBarRects,
	resLayoutFramePrefix,
	resLayoutImagePath,
	resLayoutUvRect,
	type ResLayout,
	type ResLayoutControl,
	type ResLayoutImages
} from "@/engine/foundation/ui/res-layout";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { createHudDraw } from "./hud-draw";

// CNIFPartyWndSlot controls 400-406; member status has HP and MP tenths.
const FIRST_SLOT = 400, SLOT_COUNT = 7, STATUS_MASK = 15, STATUS_MP_SHIFT = 4, STATUS_SCALE = 10;
const EXP_SHARE = 1, ITEM_SHARE = 2;
const COLOR_MASK = 255, COLOR_SCALE = 255, COLOR_RED = 16, COLOR_GREEN = 8, COLOR_ALPHA = 24;
const GREY = [ .6, .6, .6, 1 ] as const;
const WINDOW_DRAG_ID = "window-drag:party-v1696";
// Shared mframe caption and close insets.
const CAPTION_X = 10, CAPTION_Y = 7, CAPTION_HEIGHT = 18, CLOSE_RIGHT = 26, CLOSE_TOP = 10;
const DRAG_RIGHT = 30, DRAG_HEIGHT = 30;
const RACE_STEM = "interface/ifcommon/com_kindred_";
// Slot child 312 is the member row's CNIFBarWnd (com_bar01_mid).
const SLOT_BAR = "312";
// The union tab (control 4) shows dimmed: union party is not ported.
const UNION_TAB = "4", UNION_TINT = [ 1, 1, 1, .5 ] as const;

/*
================
PartyWindowInput
================
*/
export interface PartyWindowInput {
	layout: ResLayout;
	social: SocialState | undefined;
	local: NonNullable<UiView["gameplay"]>["vitals"][number] | undefined;
	localName: string;
	localLevel: number | undefined;
	localCountry: number | undefined;
	options: number;
	ownListing: boolean;
	memberPortrait( memberId: number, rect: UiRect ): void;
	hudCopy( key: string ): string;
}

/*
================
PartyPaint
================
*/
interface PartyPaint {
	frame: UiAuthoredFrame;
	input: PartyWindowInput;
	ox: number;
	oy: number;
}

/*
================
partyNode

Convert designer-canvas coordinates and art into an authored drawing node.
================
*/
function partyNode( control: ResLayoutControl, images: ResLayoutImages | null, type = "CIFStatic" ): AuthoredControl {
	const color = control.color, uv = resLayoutUvRect( control.uv );
	const texture = type === "CIFFrame" ?
		resLayoutFramePrefix( control.frame, images ) :
		resLayoutImagePath( control.texture || control.frame, images );
	return {
		name: control.key,
		id: control.id,
		type,
		rect: control.rect,
		client: [ 0, 0, 0, 0 ],
		uv: uv ? [ uv[0], uv[1], uv[2] - uv[0], uv[3] - uv[1] ] : [ 0, 0, 1, 1 ],
		texture,
		size: [ control.rect[2], control.rect[3] ],
		text: "",
		color: [
			((color >>> COLOR_RED) & COLOR_MASK) / COLOR_SCALE,
			((color >>> COLOR_GREEN) & COLOR_MASK) / COLOR_SCALE,
			(color & COLOR_MASK) / COLOR_SCALE,
			(color >>> COLOR_ALPHA) / COLOR_SCALE
		],
		fontIndex: 0,
		hAlign: 1,
		vAlign: 1
	};
}

/*
================
partyRect
================
*/
function partyRect( paint: PartyPaint, key: string ): UiRect {
	const r = paint.input.layout.controls[key]!.rect;
	return [ paint.ox + r[0], paint.oy + r[1], r[2], r[3] ];
}

/*
================
createPartyWindowV1696
================
*/
export function createPartyWindowV1696( deps: {
	draw: ReturnType<typeof createHudDraw>;
	skin: { text( key: string, fallback: string ): string; };
} ) {
	const { authoredChrome, authoredImage, authoredText, closeButton, rect } = deps.draw;

	/*
	================
	copy
	================
	*/
	function copy( paint: PartyPaint, key: string ): string {
		return paint.input.hudCopy( key );
	}

	/*
	================
	image
	================
	*/
	function image( paint: PartyPaint, key: string, path?: string, fraction = 1 ) {
		const node = partyNode( paint.input.layout.controls[key]!, paint.input.layout.images );
		authoredImage( paint.frame, node, paint.ox, paint.oy, path, fraction );
	}

	/*
	================
	text
	================
	*/
	function text( paint: PartyPaint, key: string, value: string, grey = false ) {
		const node = partyNode( paint.input.layout.controls[key]!, paint.input.layout.images );
		authoredText( paint.frame, grey ? { ...node, color: GREY } : node, paint.ox, paint.oy, value, true );
	}

	/*
	================
	chrome
	================
	*/
	function chrome( paint: PartyPaint, key: string, type: string ) {
		authoredChrome(
			paint.frame,
			partyNode( paint.input.layout.controls[key]!, paint.input.layout.images, type ),
			paint.ox,
			paint.oy
		);
	}

	/*
	================
	button

	Later faces are requested directly because the native family index only
	contains v1.150 art. Appoint is painted disabled without a control id.
	================
	*/
	function button( paint: PartyPaint, key: string, id: string | null, fallback: string, disabled = false ) {
		const control = paint.input.layout.controls[key]!,
			node = partyNode( control, paint.input.layout.images, "CIFButton" );
		const { frame } = paint, r = partyRect( paint, key ), normal = node.texture;
		const focus = imageFace( normal, "_focus" ),
			press = imageFace( normal, "_press" ),
			off = imageFace( normal, "_disable" );
		frame.paths.push( normal, focus, press, off );
		const label = control.textKey ? deps.skin.text( control.textKey, fallback ) : fallback;
		if ( id ) {
			frame.controls.push( { id, label, kind: "button", rect: r, disabled } );
			frame.blocks.push( r );
		}
		const face = disabled ? off : frame.pressed === id && frame.hover === id ?
			press :
			frame.pressed === null && (frame.hover === id || frame.focus === id) ?
			focus :
			normal;
		const shown = frame.resources.has( face ) ? face : normal;
		if ( frame.resources.has( shown ) ) rect( frame, r, frame.white, shown );
		authoredText( frame, disabled ? { ...node, color: GREY } : node, paint.ox, paint.oy, label, true );
	}

	/*
	================
	bar

	CNIFBarWnd: its left, middle and right pieces (0x538330), as the
	layout runtime draws them.
	================
	*/
	function bar( paint: PartyPaint, key: string ) {
		const { frame } = paint,
			control = paint.input.layout.controls[key]!,
			parts = resLayoutBarParts( control.texture, paint.input.layout.images );
		if ( !parts ) return image( paint, key );
		frame.paths.push( ...parts );
		const rects = resLayoutBarRects(
			partyRect( paint, key ),
			frame.resources.size( parts[0] )?.[0] ?? 0,
			frame.resources.size( parts[2] )?.[0] ?? 0
		);
		for ( let i = 0; i < parts.length; i++ ) {
			if ( frame.resources.has( parts[i]! ) ) rect( frame, rects[i]!, frame.white, parts[i]! );
		}
	}

	/*
	================
	race
	================
	*/
	function race( paint: PartyPaint, key: string, country: number | undefined ) {
		if ( country !== 0 && country !== 1 ) return;
		image(
			paint,
			key,
			resLayoutImagePath( RACE_STEM + (country === 0 ? "china" : "europe") + "16", paint.input.layout.images )
		);
	}

	/*
	================
	guild
	================
	*/
	function guild( paint: PartyPaint, key: string, name: string | undefined ) {
		const shown = paint.input.social?.jobParty ? "" : name;
		text( paint, key, shown || copy( paint, "UIIT_STT_NO_GUILD" ), !shown );
	}

	/*
	================
	drawHeader
	================
	*/
	function drawHeader( paint: PartyPaint ) {
		const { input } = paint,
			social = input.social,
			self = social?.members.find( member => member.id === social.self );
		const leader = !!social?.leader && social.leader === social.self;
		image( paint, "711/112" );
		input.memberPortrait( social?.self ?? 0, partyRect( paint, "711/113" ) );
		text( paint, "711/114", (social?.jobParty ? "*" : "") + (self?.name || input.localName) );
		image( paint, "711/116" );
		const hp = input.local?.maxHp ? (input.local.hp ?? 0) / input.local.maxHp : 0;
		const mp = input.local?.maxMp ? (input.local.mp ?? 0) / input.local.maxMp : 0;
		image( paint, "711/117", undefined, Math.max( 0, Math.min( 1, hp ) ) );
		image( paint, "711/118", undefined, Math.max( 0, Math.min( 1, mp ) ) );
		image( paint, "711/119" );
		guild( paint, "711/120", self?.guild || social?.guild?.name );
		text( paint, "711/121", copy( paint, "UIIT_STT_LEVEL_LV" ) || "Lv" );
		text( paint, "711/122", String( self?.level ?? input.localLevel ?? "" ) );
		if ( leader ) image( paint, "711/115" );
		race( paint, "711/123", self?.country ?? input.localCountry );
		const inParty = !!social?.leader;
		const action = !inParty || leader ? "party-disband" : "party-leave";
		const label = action === "party-leave" ?
			copy( paint, "UIIT_CTL_LEAVE_PARTY" ) || "Leave" :
			copy( paint, "UIIT_STT_PARTY_DISSOLVE" ) || "Disband";
		button( paint, "711/124", action, label, !inParty );
	}

	/*
	================
	drawMember
	================
	*/
	function drawMember( paint: PartyPaint, member: PartyMember, index: number ) {
		const key = "711/" + (FIRST_SLOT + index) + "/";
		bar( paint, key + SLOT_BAR );
		paint.input.memberPortrait( member.id, partyRect( paint, key + "302" ) );
		race( paint, key + "301", member.country );
		image( paint, key + "303" );
		image( paint, key + "304", undefined, Math.min( 1, (member.status & STATUS_MASK) / STATUS_SCALE ) );
		image(
			paint,
			key + "305",
			undefined,
			Math.min( 1, ((member.status >> STATUS_MP_SHIFT) & STATUS_MASK) / STATUS_SCALE )
		);
		// CIFPartySlot formats a job-party name with an asterisk (0x5B93A0).
		text( paint, key + "306", (paint.input.social?.jobParty ? "*" : "") + member.name );
		text( paint, key + "307", copy( paint, "UIIT_STT_LEVEL_LV" ) || "Lv" );
		text( paint, key + "308", String( member.level ) );
		image( paint, key + "309" );
		guild( paint, key + "310", member.guild );
		if ( paint.input.social?.leader && paint.input.social.leader === paint.input.social.self ) {
			button(
				paint,
				key + "311",
				"party-member-kick:" + member.id,
				copy( paint, "UIIT_CTL_BAN_PARTY" ) || "Kick"
			);
		}
	}

	/*
	================
	drawDistribution
	================
	*/
	function drawDistribution( paint: PartyPaint ) {
		image( paint, "711/101" );
		image( paint, "711/104" );
		image( paint, "711/105" );
		text(
			paint,
			"711/102",
			copy( paint, paint.input.options & EXP_SHARE ? "UIIT_STT_PARTY_EXP_SHARE" : "UIIT_STT_PARTY_EXP_SELF" )
		);
		text(
			paint,
			"711/103",
			copy( paint, paint.input.options & ITEM_SHARE ? "UIIT_STT_PARTY_ITEM_SHARE" : "UIIT_STT_PARTY_ITEM_SELF" )
		);
	}

	/*
	================
	draw
	================
	*/
	function draw( frame: UiAuthoredFrame, input: PartyWindowInput ): UiRect {
		// Port-only, not native (v1.696 interface, #5118): the free-standing party window.
		const root = input.layout.root, width = root.rect[2], height = root.rect[3];
		const window = frame.windowPlacement.frame( WINDOW_DRAG_ID, [
			Math.trunc( (frame.w - width) / 2 ),
			Math.trunc( (frame.h - height) / 2 ),
			width,
			height
		], [ frame.w, frame.h ] );
		const [x, y] = window, paint: PartyPaint = { frame, input, ox: x - root.rect[0], oy: y - root.rect[1] };
		frame.blocks.push( window );
		chrome( paint, root.key, "CIFFrame" );
		const title = deps.skin.text( root.textKey, copy( paint, "UIIT_PAG_PARTY" ) || "Party" );
		frame.controls.push( {
			id: WINDOW_DRAG_ID,
			label: title,
			kind: "button",
			draggable: true,
			rect: [ x + CAPTION_X, y, width - DRAG_RIGHT, DRAG_HEIGHT ]
		} );
		closeButton( frame, x + width - CLOSE_RIGHT, y + CLOSE_TOP, panelCloseId( "Party" ) );
		frame.quads.push(
			...frame.text.quads(
				title,
				[ x + CAPTION_X, y + CAPTION_Y, width - DRAG_RIGHT, CAPTION_HEIGHT ],
				frame.full,
				frame.white,
				{ hAlign: 1, vAlign: 0 }
			)
		);
		image( paint, "2" );
		// The selected party tab has no action; union party is not ported.
		const tab = partyNode( input.layout.controls["3"]!, input.layout.images );
		authoredImage( frame, tab, paint.ox, paint.oy, imageFace( tab.texture, "_press" ) );
		const union = partyNode( input.layout.controls[UNION_TAB]!, input.layout.images );
		authoredImage( frame, union, paint.ox, paint.oy, union.texture, 1, UNION_TINT );
		frame.blocks.push( partyRect( paint, "2" ) );
		chrome( paint, "711", "CIFFrame" );
		chrome( paint, "711/106", "CIFNormalTile" );
		text( paint, "711/111", input.layout.controls["711/111"]!.text );
		drawHeader( paint );
		const members = input.social?.members.filter( member => member.id !== input.social?.self ) ?? [];
		for ( let i = 0; i < Math.min( SLOT_COUNT, members.length ); i++ ) drawMember( paint, members[i]!, i );
		drawDistribution( paint );
		button( paint, "711/107", "party-invite", copy( paint, "UIIT_CTL_INVITE_PARTY" ) || "Invite" );
		button(
			paint,
			"711/108",
			"party-settings",
			copy( paint, "UIIT_CTL_PARTY_SETTING" ) || "Set",
			!!input.social?.leader || input.ownListing
		);
		button(
			paint,
			"711/109",
			"open-window:Party Matching",
			copy( paint, "UIIT_CTL_PARTYMATCH_MAINBUTTEN" ) || "Party match"
		);
		// Leader appoint sends 0x706e, which the server does not implement (#5118 backlog).
		button( paint, "711/110", null, copy( paint, "UIIT_CTL_PARTY_APPOINT_MASTER" ) || "Appoint party", true );
		return window;
	}
	return { draw };
}
