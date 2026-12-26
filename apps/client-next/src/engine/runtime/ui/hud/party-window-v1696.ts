/*
===========================================================================

party-window-v1696.ts - the optional later-client party window

Draws CNIFPartyMainWnd and CNIFPartyWnd from union.2dt while the UI retains
party commands, portrait ownership and the native settings dialog.

===========================================================================
*/
import { imageFace } from "@/engine/foundation/assets/native-image-path";
import type { UiQuad, UiRect, UiView } from "@/engine/contracts/ui";
import type { SocialState, PartyMember } from "@/engine/foundation/gameplay/social";
import type { AuthoredControl } from "@/engine/foundation/ui/authored-layout";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import { EXP_SHARE, ITEM_SHARE, JOIN_ANYONE, partyInviteAllowed } from "@/engine/foundation/ui/party-options";
import { partyMemberGuild } from "@/engine/foundation/ui/party-overlay";
import { tooltipColor } from "@/engine/foundation/ui/tooltip-rows";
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
const COLOR_MASK = 255, COLOR_SCALE = 255, COLOR_RED = 16, COLOR_GREEN = 8, COLOR_ALPHA = 24;
const PICKED_NAME = [ 1, .84, .34, 1 ] as const;
const GREY = [ .6, .6, .6, 1 ] as const;
// The retail window's no-party tint (0xffa79b7a): the empty leader name,
// the distribution text and its diamonds while no party exists.
const NO_PARTY = [ 167 / 255, 155 / 255, 122 / 255, 1 ] as const;
// The leader's name and guild (v1.696 F39841, F39B12, F39C74).
const LEADER_GOLD = tooltipColor( 0xffffe194 );
const WINDOW_DRAG_ID = "window-drag:party-v1696";
// Shared mframe caption and close insets.
const CAPTION_X = 10, CAPTION_Y = 7, CAPTION_HEIGHT = 18, CLOSE_RIGHT = 26, CLOSE_TOP = 10;
const DRAG_RIGHT = 30, DRAG_HEIGHT = 30;
const RACE_STEM = "interface/ifcommon/com_kindred_";
// Slot child 312 is the slot's CNIFBarWnd (com_bar01): the original draws
// all seven rows, filled or empty (org_ss/party_menu.png).
const SLOT_BAR = "312";
// The union tab (control 4) draws as in the original; union party is not ported.
const UNION_TAB = "4";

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
	appointments: boolean;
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
export function partyNode(
	control: ResLayoutControl,
	images: ResLayoutImages | null,
	type = "CIFStatic"
): AuthoredControl {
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
	// Port-only selection for appoint (later-native slot+0x350).
	selectedMember(): number;
} ) {
	const { authoredChrome, authoredImage, authoredText, closeButton, rect } = deps.draw;

	/*
	================
	copy
	================
	*/
	function copy( paint: PartyPaint, key: string ): string {
		return deps.skin.text( key, paint.input.hudCopy( key ) );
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
	function text(
		paint: PartyPaint,
		key: string,
		value: string,
		color?: readonly [number, number, number, number],
		clip = true
	) {
		const node = partyNode( paint.input.layout.controls[key]!, paint.input.layout.images );
		authoredText( paint.frame, color ? { ...node, color: [ ...color ] } : node, paint.ox, paint.oy, value, clip );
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
		// A button with no action never takes the hover or press face.
		const face = disabled ? off : !id ? normal : frame.pressed === id && frame.hover === id ?
			press :
			frame.pressed === null && (frame.hover === id || frame.focus === id) ?
			focus :
			normal;
		const shown = frame.resources.has( face ) ? face : normal;
		if ( frame.resources.has( shown ) ) rect( frame, r, frame.white, shown );
		// The original lets a long caption run past the button ("Appoint
		// Party master", org_ss/party_menu.png); it is not cut short.
		authoredText( frame, disabled ? { ...node, color: [ ...GREY ] } : node, paint.ox, paint.oy, label );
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
		// The marks are v1.150 art the later index lists only when a layout
		// names it (europe alone), so the china mark is read from v1.150.
		image( paint, key, resLayoutImagePath( RACE_STEM + (country === 0 ? "china" : "europe") + "16" ) );
	}

	/*
	================
	guild
	================
	*/
	function guild( paint: PartyPaint, key: string, name: string | undefined, color?: UiQuad["color"] ) {
		const shown = paint.input.social?.jobParty ? "" : name;
		text( paint, key, shown || copy( paint, "UIIT_STT_NO_GUILD" ), shown ? color : GREY );
	}

	/*
	================
	gauge

	A row's HP or MP gauge: the disabled face while no party exists (the
	retail window's rule), else the fraction filled.
	================
	*/
	function gauge( paint: PartyPaint, key: string, fraction: number | null ) {
		if ( fraction === null ) {
			const node = partyNode( paint.input.layout.controls[key]!, paint.input.layout.images );
			return authoredImage( paint.frame, node, paint.ox, paint.oy, imageFace( node.texture, "_disable" ) );
		}
		image( paint, key, undefined, Math.max( 0, Math.min( 1, fraction ) ) );
	}

	/*
	================
	drawHeader

	The leader's row, as the retail window draws it: with no party, the
	empty portrait frame, the grey no-leader text, disabled gauges and
	the disabled row button ("Leave", org_ss/party_menu.png).
	================
	*/
	function drawHeader( paint: PartyPaint ) {
		const { input } = paint,
			social = input.social,
			leader = social?.members.find( member => member.id === social.leader ),
			self = !!leader && leader.id === social?.self;
		image( paint, "711/112" );
		image( paint, "711/116" );
		image( paint, "711/119" );
		guild( paint, "711/120", leader && partyMemberGuild( social, leader ), LEADER_GOLD );
		if ( !leader ) {
			text( paint, "711/114", copy( paint, "UIIT_STT_NO_PARTY_LEADER" ), NO_PARTY, false );
			gauge( paint, "711/117", null );
			gauge( paint, "711/118", null );
			button( paint, "711/124", null, copy( paint, "UIIT_CTL_LEAVE_PARTY" ) || "Leave", true );
			return;
		}
		input.memberPortrait( leader.id, partyRect( paint, "711/113" ) );
		text( paint, "711/114", (social?.jobParty ? "*" : "") + leader.name, LEADER_GOLD );
		const vitals = input.local;
		gauge(
			paint,
			"711/117",
			self ? (vitals?.maxHp ? (vitals.hp ?? 0) / vitals.maxHp : 0) : (leader.status & STATUS_MASK) / STATUS_SCALE
		);
		gauge(
			paint,
			"711/118",
			self ?
				(vitals?.maxMp ? (vitals.mp ?? 0) / vitals.maxMp : 0) :
				((leader.status >> STATUS_MP_SHIFT) & STATUS_MASK) / STATUS_SCALE
		);
		text( paint, "711/121", copy( paint, "UIIT_STT_LEVEL_LV" ) || "Lv" );
		text( paint, "711/122", String( leader.level ) );
		image( paint, "711/115" );
		race( paint, "711/123", leader.country );
		// Only the leader dismisses; a member leaves from its own slot.
		if ( self ) button( paint, "711/124", "party-disband", copy( paint, "UIIT_STT_PARTY_DISSOLVE" ) || "Dismiss" );
		else button( paint, "711/124", null, copy( paint, "UIIT_CTL_LEAVE_PARTY" ) || "Leave", true );
	}

	/*
	================
	drawMember

	A member's slot: the local player's own slot carries Leave, the
	leader sees Ban on the others (the retail CIFPartySlot rule).
	================
	*/
	function drawMember( paint: PartyPaint, member: PartyMember, index: number ) {
		const key = "711/" + (FIRST_SLOT + index) + "/", social = paint.input.social;
		const leader = !!social?.leader && social.leader === social.self;
		// Later-native slot select (byte +0x350): the leader picks who Appoint names.
		if ( paint.input.appointments && leader && member.id !== social?.self ) {
			const r = partyRect( paint, key + "306" );
			paint.frame.controls.push( {
				id: "party-member-select:" + member.id,
				label: member.name,
				kind: "button",
				rect: r,
				selected: deps.selectedMember() === member.id
			} );
			paint.frame.blocks.push( r );
		}
		paint.input.memberPortrait( member.id, partyRect( paint, key + "302" ) );
		race( paint, key + "301", member.country );
		image( paint, key + "303" );
		gauge( paint, key + "304", (member.status & STATUS_MASK) / STATUS_SCALE );
		gauge( paint, key + "305", ((member.status >> STATUS_MP_SHIFT) & STATUS_MASK) / STATUS_SCALE );
		// CIFPartySlot formats a job-party name with an asterisk (0x5B93A0).
		const selected = paint.input.appointments && leader && deps.selectedMember() === member.id;
		text( paint, key + "306", (social?.jobParty ? "*" : "") + member.name, selected ? PICKED_NAME : undefined );
		text( paint, key + "307", copy( paint, "UIIT_STT_LEVEL_LV" ) || "Lv" );
		text( paint, key + "308", String( member.level ) );
		image( paint, key + "309" );
		guild( paint, key + "310", partyMemberGuild( social, member ) );
		if ( member.id === social?.self ) {
			button( paint, key + "311", "party-leave", copy( paint, "UIIT_CTL_LEAVE_PARTY" ) || "Leave" );
		} else if ( leader ) {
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

	The share settings; tinted, with their diamonds, while no party exists.
	================
	*/
	function drawDistribution( paint: PartyPaint ) {
		const options = paint.input.options, tint = paint.input.social?.leader ? undefined : NO_PARTY;
		image( paint, "711/101" );
		for ( const key of [ "711/104", "711/105" ] ) {
			const node = partyNode( paint.input.layout.controls[key]!, paint.input.layout.images );
			authoredImage( paint.frame, node, paint.ox, paint.oy, undefined, 1, tint );
		}
		text(
			paint,
			"711/102",
			copy( paint, options & EXP_SHARE ? "UIIT_STT_PARTY_EXP_SHARE" : "UIIT_STT_PARTY_EXP_SELF" ),
			tint
		);
		text(
			paint,
			"711/103",
			copy( paint, options & ITEM_SHARE ? "UIIT_STT_PARTY_ITEM_SHARE" : "UIIT_STT_PARTY_ITEM_SELF" ),
			tint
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
		image( paint, UNION_TAB );
		frame.blocks.push( partyRect( paint, "2" ) );
		chrome( paint, "711", "CIFFrame" );
		chrome( paint, "711/106", "CIFNormalTile" );
		// The retail caption: the info text, then the join setting in brackets.
		text(
			paint,
			"711/111",
			copy( paint, "UIIT_STT_PARTY_INFO" ) +
				(input.options & JOIN_ANYONE ? " (" + copy( paint, "UIIT_STT_PARTY_JOIN_ANYONE" ) + ")" : ""),
			undefined,
			false
		);
		const members = input.social?.members.filter( member => member.id !== input.social?.leader ) ?? [];
		for ( let i = 0; i < SLOT_COUNT; i++ ) bar( paint, "711/" + (FIRST_SLOT + i) + "/" + SLOT_BAR );
		drawHeader( paint );
		for ( let i = 0; i < Math.min( SLOT_COUNT, members.length ); i++ ) drawMember( paint, members[i]!, i );
		drawDistribution( paint );
		// v1.696 F396A4: grey for a member of a party only its leader may grow.
		button(
			paint,
			"711/107",
			"party-invite",
			copy( paint, "UIIT_CTL_INVITE_PARTY" ) || "Invite",
			!partyInviteAllowed( input.social )
		);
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
		// Port-only, later-native (v1.696): 0x706E {u32 memberId} for the
		// selected slot. Disabled until the leader picks a non-self member.
		const picked = deps.selectedMember();
		const canAppoint = input.appointments && !!input.social?.leader &&
			input.social.self === input.social.leader &&
			picked !== 0 &&
			picked !== input.social.self &&
			!!input.social.members.some( m => m.id === picked );
		button(
			paint,
			"711/110",
			input.appointments && input.social?.leader && input.social.leader === input.social.self ?
				"party-appoint" :
				null,
			copy( paint, "UIIT_CTL_PARTY_APPOINT_MASTER" ) || "Appoint party",
			input.appointments && !canAppoint
		);
		return window;
	}
	return { draw };
}
