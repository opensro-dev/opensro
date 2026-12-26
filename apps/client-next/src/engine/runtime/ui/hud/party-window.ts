/*
===========================================================================

party-window.ts - draws the Party page of the main popup

CIFParty (resinfo ifparty.txt, its member rows ifpartyslot.txt): the
leader's line, seven members, the sharing rules and the buttons. ui.ts opens
the popup around the page and takes the clicks; party-window-v1696.ts draws
the later interface's window.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { imageFace, nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { SocialState } from "@/engine/foundation/gameplay/social";
import {
	type AuthoredControl,
	type AuthoredLayout,
	authoredPaintOrder,
	authoredRect
} from "@/engine/foundation/ui/authored-layout";
import { EXP_SHARE, ITEM_SHARE, JOIN_ANYONE, partyInviteAllowed } from "@/engine/foundation/ui/party-options";
import { partyMemberGuild, partyPortraitGid } from "@/engine/foundation/ui/party-overlay";
import { tooltipColor } from "@/engine/foundation/ui/tooltip-rows";
import type { AuthoredControlPaint, UiAuthoredFrame } from "../frame/frame-contract";

// Control ids of ifparty.txt.
const TITLE_FRAME = 1;
const INVITE = 20;
const SETTINGS = 21;
const MATCHING = 22;
const FIRST_SLOT = 30;
const LEADER_RACE = 15;
const LEADER_PICTURE = 41;
const LEADER_NAME = 42;
const LEADER_LEVEL = 44;
const LEADER_GUILD = 45;
const LEADER_HP = 46;
const DISBAND = 48;
const EXP_RULE = 49;
const ITEM_RULE = 50;
const RULE_MARKS: readonly number[] = [ 52, 53 ];
// The leader's crown, race mark, picture and level, hidden without a party.
const LEADER_NODES: readonly number[] = [ 14, LEADER_RACE, LEADER_PICTURE, 43, LEADER_LEVEL ];
// Control ids of ifpartyslot.txt.
const SLOT_PICTURE = 9;
const SLOT_RACE = 10;
const SLOT_NAME = 11;
const SLOT_LEVEL = 13;
const SLOT_GUILD = 14;
const SLOT_HP = 16;

const TITLE_TEXT: UiRect = [ 10, 7, 344, 12 ];
const NO_PARTY_COLOR = tooltipColor( 0xffa79b7a );
const GREY = tooltipColor( 0xff999999 );
// The leader's name and guild (5B8554, 5B8691, 5B86E3), and both sharing rules
// with their marks (5B83F3), whose own colours in the layout differ.
const LEADER_COLOR = tooltipColor( 0xffffe194 );
const RULE_COLOR = tooltipColor( 0xfff0d9a5 );
const RACE_MARK = "Media/interface/ifcommon/com_kindred_";
const COUNTRY_CHINA = 0;
const COUNTRY_EUROPE = 1;

// A member's status byte: HP in the low four bits and MP in the high four,
// in tenths.
const STATUS_MP_SHIFT = 4;
const STATUS_MASK = 15;
const STATUS_FULL = 10;

type PartyMember = SocialState["members"][number];
type Vitals = GameplayState["vitals"][number];

/*
================
PartyPaint
================
*/
export interface PartyPaint extends AuthoredControlPaint {
	gauge(
		frame: UiAuthoredFrame,
		spec: { slot: string; identity: number; node: AuthoredControl; ox: number; oy: number; fraction: number; }
	): void;
}

/*
================
PartyPageView

options are the party's sharing rules, or the ones chosen for the next
party. face is the disc that cuts a portrait round.
================
*/
export interface PartyPageView {
	readonly page: AuthoredLayout;
	readonly slot: AuthoredLayout;
	readonly pane: UiRect;
	readonly social: SocialState | undefined;
	readonly local: Vitals | undefined;
	readonly level: number | undefined;
	readonly options: number;
	readonly ownListing: boolean;
	readonly face: string;
	readonly localGid: number | undefined;
}

/*
================
drawPartyPortrait

GDR_PTY_PICTURE and GDR_PTYSLOT_PICTURE are CIFStaticWithPictureClip: no
texture of their own, a rendered head shot of the member. The identities
are the ones the HUD already renders (the local player's gid,
partyPortraitGid for the others), so the window adds none.
================
*/
export function drawPartyPortrait(
	frame: UiAuthoredFrame,
	{ gid, rect, face }: { gid: number | undefined; rect: UiRect; face: string; }
) {
	if ( !gid ) return;
	frame.quads.push( {
		portraitGid: gid,
		texture: "__portrait",
		rect,
		uv: [ 0, 0, 1, 1 ],
		color: frame.white,
		clip: frame.full,
		mask: { texture: face, rect }
	} );
}

/*
================
portraitGid
================
*/
function portraitGid( { social, localGid }: PartyPageView, member: PartyMember ): number | undefined {
	return member.id === social?.self ? localGid : partyPortraitGid( member.id );
}

/*
================
localFraction
================
*/
function localFraction( local: Vitals | undefined, hp: boolean ): number {
	const current = hp ? local?.hp : local?.mp, max = hp ? local?.maxHp : local?.maxMp;
	return max && current !== undefined ? Math.max( 0, Math.min( 1, current / max ) ) : 0;
}

/*
================
statusFraction
================
*/
function statusFraction( { status }: PartyMember, hp: boolean ): number {
	return Math.min( 1, ((status >> (hp ? 0 : STATUS_MP_SHIFT)) & STATUS_MASK) / STATUS_FULL );
}

/*
================
drawTitle
================
*/
function drawTitle( frame: UiAuthoredFrame, draw: PartyPaint, node: AuthoredControl, view: PartyPageView ) {
	const [ox, oy] = view.pane;
	const anyone = view.options & JOIN_ANYONE ? ` (${frame.copy( "UIIT_STT_PARTY_JOIN_ANYONE" )})` : "";
	draw.authoredChrome( frame, { node: { ...node, text: "" }, ox, oy } );
	frame.quads.push(
		...frame.text.quads(
			frame.copy( node.text ) + anyone,
			[ ox + TITLE_TEXT[0], oy + TITLE_TEXT[1], TITLE_TEXT[2], TITLE_TEXT[3] ],
			frame.full,
			node.color,
			{ hAlign: 1, vAlign: 0 }
		)
	);
}

/*
================
drawGuild

The guild, or the no-guild text.
================
*/
function drawGuild(
	frame: UiAuthoredFrame,
	draw: PartyPaint,
	{ node, ox, oy, guild, color, empty = GREY }: {
		node: AuthoredControl;
		ox: number;
		oy: number;
		guild: string | undefined;
		color: UiQuad["color"];
		empty?: UiQuad["color"];
	}
) {
	draw.authoredText( frame, {
		node: { ...node, color: guild ? color : empty },
		ox,
		oy,
		value: guild || frame.copy( "UIIT_STT_NO_GUILD" )
	} );
}

/*
================
drawRace

81D5B0: the kindred mark of the member's own reference.
================
*/
function drawRace(
	frame: UiAuthoredFrame,
	draw: PartyPaint,
	{ node, ox, oy, country }: { node: AuthoredControl; ox: number; oy: number; country: number | undefined; }
) {
	if ( country !== COUNTRY_CHINA && country !== COUNTRY_EUROPE ) return;
	const race = country === COUNTRY_CHINA ? "china" : "europe";
	draw.authoredImage( frame, { node, ox, oy, path: nativeImage( RACE_MARK + race + "16.ddj" ) } );
}

/*
================
memberName

5B857E, 5B9665: "*%s" in a job party, "%s" otherwise.
================
*/
function memberName( social: SocialState | undefined, { name }: PartyMember ): string {
	return (social?.jobParty ? "*" : "") + name;
}

/*
================
drawLeaderNode

One control of the leader's line. A job party hides the guild (5B8626).
================
*/
function drawLeaderNode(
	frame: UiAuthoredFrame,
	draw: PartyPaint,
	node: AuthoredControl,
	view: PartyPageView,
	leader: PartyMember | undefined
) {
	const [ox, oy] = view.pane, { social } = view;
	if ( node.id === LEADER_NAME ) {
		draw.authoredText( frame, {
			node: leader ? { ...node, color: LEADER_COLOR } : { ...node, color: NO_PARTY_COLOR, hAlign: 1 },
			ox,
			oy,
			value: leader ? memberName( social, leader ) : frame.copy( "UIIT_STT_NO_PARTY_LEADER" )
		} );
	}
	if ( node.id === LEADER_RACE ) drawRace( frame, draw, { node, ox, oy, country: leader?.country } );
	if ( node.id === LEADER_LEVEL ) {
		draw.authoredText( frame, { node, ox, oy, value: String( leader?.level ?? view.level ?? "" ) } );
	}
	if ( node.id === LEADER_GUILD ) {
		const guild = leader && !social?.jobParty ? partyMemberGuild( social, leader ) : undefined;
		const empty = social?.leader ? GREY : NO_PARTY_COLOR;
		drawGuild( frame, draw, { node, ox, oy, guild, color: LEADER_COLOR, empty } );
	}
	if ( node.id !== LEADER_PICTURE ) return;
	draw.authoredImage( frame, { node, ox, oy, path: view.face } );
	if ( !leader ) return;
	const rect = authoredRect( node, ox, oy );
	drawPartyPortrait( frame, { gid: portraitGid( view, leader ), rect, face: view.face } );
}

/*
================
drawLeaderGauge
================
*/
function drawLeaderGauge(
	frame: UiAuthoredFrame,
	draw: PartyPaint,
	node: AuthoredControl,
	{ social, local, pane: [ox, oy] }: PartyPageView,
	leader: PartyMember | undefined
) {
	if ( !social?.leader ) {
		draw.authoredImage( frame, { node, ox, oy, path: imageFace( node.texture, "_disable" ) } );
		return;
	}
	const hp = node.id === LEADER_HP, other = leader && leader.id !== social.self;
	const fraction = other ? statusFraction( leader, hp ) : localFraction( local, hp );
	draw.authoredImage( frame, { node, ox, oy, fraction } );
}

/*
================
drawRule

How the party shares experience or items.
================
*/
function drawRule( frame: UiAuthoredFrame, draw: PartyPaint, node: AuthoredControl, view: PartyPageView ) {
	const exp = node.id === EXP_RULE, shared = view.options & (exp ? EXP_SHARE : ITEM_SHARE);
	draw.authoredText( frame, {
		node: { ...node, color: view.social?.leader ? RULE_COLOR : NO_PARTY_COLOR },
		ox: view.pane[0],
		oy: view.pane[1],
		value: frame.copy( `UIIT_STT_PARTY_${exp ? "EXP" : "ITEM"}_${shared ? "SHARE" : "SELF"}` )
	} );
}

/*
================
pageButton

5B849C: Invite is grey for a member of a party only its leader may grow.
75E3A0 / 75B220 -> CIFParty_SetMatchingButtonEnabled (5B7A20): settings lock
while an own listing exists.
================
*/
function pageButton( { social, ownListing }: PartyPageView, id: number ) {
	const hasParty = !!social?.leader;
	if ( id === INVITE ) return { id: "party-invite", disabled: !partyInviteAllowed( social ) };
	if ( id === SETTINGS ) return { id: "party-settings", disabled: hasParty || ownListing };
	if ( id === MATCHING ) return { id: "open-window:Party Matching", disabled: false };
	return { id: "party-disband", disabled: !hasParty || social?.self !== social?.leader };
}

/*
================
drawPageButton
================
*/
function drawPageButton( frame: UiAuthoredFrame, draw: PartyPaint, node: AuthoredControl, view: PartyPageView ) {
	const { id, disabled } = pageButton( view, node.id );
	draw.authoredLabeledButton( frame, {
		node: disabled ? { ...node, color: GREY } : node,
		ox: view.pane[0],
		oy: view.pane[1],
		id,
		caption: frame.copy( node.id === DISBAND ? "UIIT_STT_PARTY_DISSOLVE" : node.text ),
		disabled
	} );
}

/*
================
drawSlotButton

A member leaves from its own row; the leader bans from the others'.
================
*/
function drawSlotButton(
	frame: UiAuthoredFrame,
	draw: PartyPaint,
	{ node, ox, oy, member, social }: {
		node: AuthoredControl;
		ox: number;
		oy: number;
		member: PartyMember;
		social: SocialState | undefined;
	}
) {
	const self = member.id === social?.self;
	if ( !self && social?.self !== social?.leader ) return;
	draw.authoredLabeledButton( frame, {
		node,
		ox,
		oy,
		id: self ? "party-leave" : "party-member-kick:" + member.id,
		caption: frame.copy( self ? "UIIT_CTL_LEAVE_PARTY" : "UIIT_CTL_BAN_PARTY" )
	} );
}

/*
================
drawSlotGauge
================
*/
function drawSlotGauge(
	frame: UiAuthoredFrame,
	draw: PartyPaint,
	{ node, ox, oy, member }: { node: AuthoredControl; ox: number; oy: number; member: PartyMember; },
	{ social, local }: PartyPageView
) {
	const hp = node.id === SLOT_HP;
	if ( member.id !== social?.self ) {
		draw.authoredImage( frame, { node, ox, oy, fraction: statusFraction( member, hp ) } );
		return;
	}
	const slot = "party-self-" + node.id;
	draw.gauge( frame, { slot, identity: member.id, node, ox, oy, fraction: localFraction( local, hp ) } );
}

/*
================
drawSlotNode

5B93A0: the member's guild in white, or the grey no-guild text (always, in a
job party).
================
*/
function drawSlotNode(
	frame: UiAuthoredFrame,
	draw: PartyPaint,
	{ node, ox, oy, member }: { node: AuthoredControl; ox: number; oy: number; member: PartyMember; },
	view: PartyPageView
) {
	const { social } = view;
	draw.authoredChrome( frame, { node, ox, oy } );
	if ( node.id === SLOT_NAME ) draw.authoredText( frame, { node, ox, oy, value: memberName( social, member ) } );
	if ( node.id === SLOT_LEVEL ) draw.authoredText( frame, { node, ox, oy, value: String( member.level ) } );
	if ( node.id === SLOT_GUILD ) {
		const guild = social?.jobParty ? undefined : partyMemberGuild( social, member );
		drawGuild( frame, draw, { node, ox, oy, guild, color: frame.white } );
	}
	if ( node.id === SLOT_PICTURE ) {
		const rect = authoredRect( node, ox, oy );
		drawPartyPortrait( frame, { gid: portraitGid( view, member ), rect, face: view.face } );
	}
	if ( node.id === SLOT_RACE ) drawRace( frame, draw, { node, ox, oy, country: member.country } );
	if ( node.type === "CIFGauge" ) drawSlotGauge( frame, draw, { node, ox, oy, member }, view );
}

/*
================
drawSlot
================
*/
function drawSlot(
	frame: UiAuthoredFrame,
	draw: PartyPaint,
	node: AuthoredControl,
	view: PartyPageView,
	member: PartyMember
) {
	const ox = view.pane[0] + node.rect[0], oy = view.pane[1] + node.rect[1], { social } = view;
	for ( const child of authoredPaintOrder( view.slot ) ) {
		if ( child.type === "CIFButton" ) drawSlotButton( frame, draw, { node: child, ox, oy, member, social } );
		else drawSlotNode( frame, draw, { node: child, ox, oy, member }, view );
	}
}

/*
================
drawPartyPage
================
*/
export function drawPartyPage( frame: UiAuthoredFrame, draw: PartyPaint, view: PartyPageView ) {
	const { social, pane: [ox, oy] } = view, hasParty = !!social?.leader;
	const leader = social?.members.find( m => m.id === social.leader );
	const members = social?.members.filter( m => m.id !== social.leader ) ?? [];
	for ( const node of authoredPaintOrder( view.page ) ) {
		if ( !hasParty && LEADER_NODES.includes( node.id ) ) continue;
		if ( RULE_MARKS.includes( node.id ) ) {
			draw.authoredImage( frame, { node, ox, oy, tint: hasParty ? RULE_COLOR : NO_PARTY_COLOR } );
			continue;
		}
		if ( node.id === TITLE_FRAME ) {
			drawTitle( frame, draw, node, view );
			continue;
		}
		// The layout gives the leader's race mark one race's picture.
		if ( node.id !== LEADER_RACE ) draw.authoredChrome( frame, { node, ox, oy } );
		drawLeaderNode( frame, draw, node, view, leader );
		if ( node.type === "CIFGauge" ) drawLeaderGauge( frame, draw, node, view, leader );
		if ( node.id === EXP_RULE || node.id === ITEM_RULE ) drawRule( frame, draw, node, view );
		if ( node.type === "CIFButton" ) drawPageButton( frame, draw, node, view );
		const member = node.type === "CIFPartySlot" ? members[node.id - FIRST_SLOT] : undefined;
		if ( member ) drawSlot( frame, draw, node, view, member );
	}
}
