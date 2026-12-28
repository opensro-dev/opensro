/*
===========================================================================

invitation-box.ts - draws what another player asks: join, trade or befriend

An inbound proposal (0x3393, 7644E0) opens one of CIFMessageBox's kinds
(52F460): the party's, the exchange's, the guild's or the union's. A friend
request opens another (760C90, kind 0x23). ui.ts owns the box's place, the
answers and what they send; the guild war's terms are guild-war-dialog.ts's.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { SocialState } from "@/engine/foundation/gameplay/social";
import { guildProposalLayout, PARTY_OPTION, proposalLayout } from "@/engine/foundation/ui/party-proposal";
import type { MessageBoxPaint, UiAuthoredFrame, UiFrame } from "../frame/frame-contract";

// 7644E0's proposal types; every other one that opens this box is a party's.
const EXCHANGE = 1;
const GUILD = 5;
const UNION = 6;
const GUILD_WAR = 10;
// The party option bits the two black boxes name.
const SHARED_EXP = 1;
const SHARED_ITEMS = 2;
// MsgBoxINIF's lines are authored centred and top aligned, and so are its
// buttons' captions, 6 pixels down.
const LINE_STYLE = { hAlign: 1, vAlign: 0 } as const;
const BUTTON_CLIENT_TOP = 6;

// The text keys of one kind. first names the player, or the guild for the
// union, which asks on that single line; second names the guild.
interface ProposalWords {
	readonly caption: string;
	readonly first: string;
	readonly second?: string;
	readonly accept: string;
	readonly refuse: string;
}
const PARTY_WORDS: ProposalWords = {
	caption: "UIIT_STT_CONFIRM_BOX",
	first: "UIIT_STT_PARTY_SOMEUSER",
	second: "UIIT_STT_PARTY_PROPOSAL_ASK",
	accept: "UIIT_STT_ACCEPT",
	refuse: "UIIT_STT_REFUSE"
};
const EXCHANGE_WORDS: ProposalWords = {
	caption: "UIIT_STT_CONFIRM_BOX",
	first: "UIIT_STT_PARTY_SOMEUSER",
	second: "UIIT_MSG_DEAL_ASK",
	accept: "UIIT_STT_ACCEPT",
	refuse: "UIIT_STT_REFUSE"
};
const GUILD_WORDS: ProposalWords = {
	caption: "UIIT_STT_AGREEMENT_BOX",
	first: "UIIT_MSG_GUILD_JOIN_REQUEST",
	second: "UIIT_MSG_GUILD_QUESTION_JOIN",
	accept: "UIIT_CTL_YES",
	refuse: "UIIT_CTL_NO"
};
// Kind 0x1D (53219B) asks with the inviter's guild on one line.
const UNION_WORDS: ProposalWords = {
	caption: "UIIT_STT_GUILD_RESPECT_ALLY_JOIN",
	first: "UIIT_MSG_QUESTION_GUILD_RESPECT_ALLY_JOIN",
	accept: "UIIT_CTL_YES",
	refuse: "UIIT_CTL_NO"
};

type Invitation = NonNullable<SocialState["invitation"]>;

/*
================
InvitationPaint
================
*/
export interface InvitationPaint extends MessageBoxPaint {
	image( frame: UiAuthoredFrame, spec: { r: UiRect; path: string; } ): void;
	button(
		frame: UiFrame,
		spec: { id: string; value: string; x: number; y: number; width: number; clientTop?: number; }
	): void;
}

/*
================
InvitationView

name and guildName are the inviter's, as far as the player sees them.
position is where the player dragged the box.
================
*/
export interface InvitationView {
	readonly invite: Invitation;
	readonly name: string;
	readonly guildName: string;
	readonly position: readonly [number, number] | null;
}

/*
================
invitationOpens

A guild's or a union's proposal waits until its inviter's guild is known; a
guild war's has its own window.
================
*/
export function invitationOpens( { type }: Invitation, guildName: string ) {
	return type !== GUILD_WAR && (type !== GUILD && type !== UNION || !!guildName);
}

/*
================
wordsOf
================
*/
function wordsOf( type: Invitation["type"] ) {
	if ( type === EXCHANGE ) return EXCHANGE_WORDS;
	if ( type === GUILD ) return GUILD_WORDS;
	return type === UNION ? UNION_WORDS : PARTY_WORDS;
}

/*
================
drawLine
================
*/
function drawLine( { text, quads, full, white }: UiAuthoredFrame, value: string, r: UiRect ) {
	quads.push( ...text.quads( value, r, full, white, LINE_STYLE ) );
}

/*
================
drawAnswer
================
*/
function drawAnswer( frame: UiAuthoredFrame, draw: InvitationPaint, id: string, key: string, r: UiRect ) {
	draw.button( frame, {
		id,
		value: frame.copy( key ),
		x: r[0],
		y: r[1],
		width: r[2],
		clientTop: BUTTON_CLIENT_TOP
	} );
}

/*
================
drawInvitation
================
*/
export function drawInvitation(
	frame: UiAuthoredFrame,
	draw: InvitationPaint,
	{ invite, name, guildName, position }: InvitationView
) {
	const words = wordsOf( invite.type ), art = nativeImage( PARTY_OPTION ), bits = invite.options ?? 0;
	const layout = proposalLayout( invite.type, frame.w, frame.h, frame.resources.size( art ), position );
	const caption = frame.copy( words.caption );
	frame.controls.push( {
		id: "invite-drag",
		label: caption,
		kind: "region",
		draggable: true,
		rect: layout.drag
	} );
	draw.messageChrome( frame, layout, caption );
	const asking = words === UNION_WORDS ? guildName : name;
	drawLine( frame, frame.copy( words.first ).replace( "%s", () => asking ), layout.name );
	if ( words.second ) {
		drawLine( frame, frame.copy( words.second ).replace( "%s", () => guildName ), layout.question );
	}
	const terms = [
		bits & SHARED_EXP ? "UIIT_STT_PARTY_EXP_SHARE" : "UIIT_STT_PARTY_EXP_SELF",
		bits & SHARED_ITEMS ? "UIIT_STT_PARTY_ITEM_SHARE" : "UIIT_STT_PARTY_ITEM_SELF"
	];
	for ( const [index, option] of layout.options.entries() ) {
		draw.image( frame, { r: option.image, path: art } );
		drawLine( frame, frame.copy( terms[index]! ), option.text );
	}
	drawAnswer( frame, draw, "invite-accept", words.accept, layout.accept );
	drawAnswer( frame, draw, "invite-refuse", words.refuse, layout.refuse );
}

/*
================
drawFriendRequest

760C90 opens kind 0x23: "'name' proposed to make friends with you." over
"Will you accept it?", answered Yes or No.
================
*/
export function drawFriendRequest( frame: UiAuthoredFrame, draw: InvitationPaint, name: string ) {
	const layout = guildProposalLayout( frame.w, frame.h );
	draw.messageChrome( frame, layout, frame.copy( "UIIT_STT_CONFIRM_BOX" ) );
	drawLine( frame, "'" + name + "' " + frame.copy( "UIIT_MSG_FRIEND_REQUEST_01" ), layout.name );
	drawLine( frame, frame.copy( "UIIT_MSG_FRIEND_REQUEST_02" ), layout.question );
	drawAnswer( frame, draw, "friend-accept", "UIIT_CTL_YES", layout.accept );
	drawAnswer( frame, draw, "friend-refuse", "UIIT_CTL_NO", layout.refuse );
}
