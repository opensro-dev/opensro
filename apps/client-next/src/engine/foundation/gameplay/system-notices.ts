/*
===========================================================================

system-notices.ts - server frames that become a notice or a banner

Decodes the fortress announcements (0x3887), the server notification and
the shard's job-kill and drop/plus notices (0x3667), and the command restriction notice
(0x36EA) into SystemNotice rows the gameplay owner queues for the HUD.

===========================================================================
*/
import { sealTier } from "./item-seal";
import {
	CHAT_BROADCAST_OPCODE,
	FORTRESS_WAR_STATE_OPCODE,
	GM_RESTRICTION_NOTICE_OPCODE
} from "@/engine/contracts/opcodes";
import { viewOf } from "@/engine/foundation/binary/byte-view";

/*
================
SystemNotice
================
*/
/*
================
NoticeDialogAnswers

Port-only, not native: a notice dialog that answers the server. Each
button sends its chat line (a server command such as "/contributor
here"), so the answer needs no frame of its own. Without answers the
dialog is the native one-button confirm.
================
*/
export interface NoticeDialogAnswers {
	readonly confirmLabel: string;
	readonly confirmChat: string;
	// A second button only when given; the confirm alone still answers.
	readonly cancelLabel?: string;
	readonly cancelChat?: string;
}

// OpenSRO gives advance match warnings the later client's red status
// type and a simultaneous top-center notification.
export const MATCH_COUNTDOWN = { nativeType: 9, notificationBanner: true } as const;

export interface SystemNotice {
	readonly localizedArguments?: readonly (string | null)[];
	readonly formatKinds?: readonly ("d" | "s")[];
	readonly formatCapacity?: number;
	readonly dialog?: {
		readonly title: string;
		readonly lines: readonly string[];
		readonly answers?: NoticeDialogAnswers;
	};
	readonly nativeType?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
	readonly colorArgb?: number;
	readonly sequence?: number;
	readonly key: string;
	readonly value: number;
	readonly text?: string;
	// Port-only, not native (#4136): a literal tail the one notice text
	// formatter appends after the localized line; native data has none.
	readonly suffix?: string;
	readonly arguments?: readonly string[];
	readonly banner?: true;
	readonly bannerUsesFormattedKey?: true;
	readonly questBanner?: true;
	readonly notificationBanner?: true;
	readonly bannerOnly?: true;
	readonly jobKill?: true;
	readonly dropPlus?: true;
	readonly itemBreak?: true;
	readonly sunDrop?: true;
	readonly shardEvent?: true;
	// Port-only, custom (SRO_SERVER_MISSIONS): a Server Mission notice
	// (MISSION_NOTICE_CHANNEL), on the blue banner plate.
	readonly missionNotice?: true;
}

// Port-only, not native (SRO_FORTRESS_QUESTS, #4979): a siege quest's scroll
// found no room in the bag. The v1.188 server sends this kind and its client
// ignores it, so there the scroll is lost without a word. The port's second
// byte says an open stall or exchange held the bag instead.
const SIEGE_REWARD_LOST = 0x18;
const SIEGE_REWARD_BUSY = 1;
const SIEGE_REWARD_BUSY_TEXT = "The siege reward was lost: your stall or exchange was open.";

/*
================
fortressNotice

76C870, registered as 3887 by 76E850. These six announcement arms read
only their subtype byte; their minutes are constants in the client. Each
arm prints its line to chat (CGInterface_ChatSystemMessage) and to the
top notice banner (CGInterface_ShowNoticeText, client 67D030).
================
*/
export function fortressNotice( opcode: number, p: Uint8Array ): SystemNotice | null {
	if ( opcode === FORTRESS_WAR_STATE_OPCODE && p[0] === SIEGE_REWARD_LOST && p.length === 1 ) {
		return { key: "UIIT_MSG_STRGERR_INVENTORY_FULL", value: 0 };
	}
	if (
		opcode === FORTRESS_WAR_STATE_OPCODE && p[0] === SIEGE_REWARD_LOST && p[1] === SIEGE_REWARD_BUSY &&
		p.length === 2
	) {
		return { key: "", text: SIEGE_REWARD_BUSY_TEXT, value: 0 };
	}
	if ( opcode !== FORTRESS_WAR_STATE_OPCODE || p[0] === undefined || p[0] < 1 || (p[0] > 6 && p[0] !== 9) ) {
		return null;
	}
	if ( p.length !== 1 ) throw Error( "Trailing fortress announcement bytes" );
	const subtype = p[0];
	return {
		key: subtype === 1 ?
			"UIIT_MSG_FORT_WAR_BEFOREBEGIN" :
			subtype === 2 ?
			"UIIT_MSG_FORT_WAR_BEGIN" :
			subtype === 6 ?
			"UIIT_MSG_FORT_WAR_END" :
			"UIIT_MSG_FORT_WAR_BEFOREEND",
		value: subtype === 9 ? 1 : subtype === 1 || subtype === 3 ? 30 : subtype === 4 ? 20 : subtype === 5 ? 10 : 0,
		banner: true
	};
}

// Port-only, not native: the shard's job-kill announcement channel (server
// wire.JobKillNoticeChannel). v1.150 (753760) sends any channel outside its
// table, 0x80 included, to its named-sender arm (753D8A), so the channel is
// safe only because the browser client is the only client. Here it shows as
// channel 7 unless the Experimental "Job kill notices" row is off.
export const JOB_KILL_NOTICE_CHANNEL = 0x80;

// Port-only, not native: the shard's seal-drop and plus announcement
// channel (server wire.DropPlusNoticeChannel), shown as channel 7 unless
// its Experimental row is off. Reinforcement notices start at +8 (server
// announcePlusMin, #3493), so the channel carries no +7 bucket and the
// "Plus +7 notices" row is retired (#3681).
export const DROP_PLUS_NOTICE_CHANNEL = 0x81;

// Port-only, not native: the shard's item-break announcement channel
// (server wire.BreakNoticeChannel; SRO_ALCHEMY_BREAK_NOTICE, #1738),
// shown as channel 7 unless the Experimental "Item break notices" row
// is off. A break notice links nothing; a failed-reinforcement notice
// (#3260) may carry the drop/plus link section holding only its item's
// body - never a player name - so the job alias it names never leads
// to a character.
export const BREAK_NOTICE_CHANNEL = 0x82;

// Port-only, not native: the name-change notice channel (server
// wire.RenameNoticeChannel, #1689). "X is now known as Y" reaches only
// the renamed character's online friends and guild members, so it shows
// as channel 7 with no Experimental row: it is the feature's own
// feedback, not a broadcast a player opts out of.
export const RENAME_NOTICE_CHANNEL = 0x83;

// Port-only, not native: the guide notice channel (server
// wire.GuideNoticeChannel), for the shard's recurring reminders such as
// the hot route of the hour. Laid out like channel 7, it prints only in
// the bottom-right message log, light blue like the [Guide] message tips
// (native type 6, 0x67A600), never in chat or on the banner: a reminder
// that repeats every hour must not crowd out what players say. It is no
// server notice channel (isServerNoticeChannel), so chat never sees it;
// an older client's chat decoder drops the unknown channel.
export const GUIDE_NOTICE_CHANNEL = 0x84;

// Port-only, custom: a player's own status lines (server
// wire.StatusNoticeChannel), Activity Honor's earned, spent and balance
// lines. Laid out like channel 7, it prints only in the bottom-right
// message log as a gain line, like a gold or item gain, never in chat or
// on the banner: it came as a whisper from "Honor" a player could click
// and answer (owner, 2026-12-11). Like the guide channel it is no server
// notice channel, so chat never sees it.
export const STATUS_NOTICE_CHANNEL = 0x85;

// Port-only, custom (SRO_SERVER_MISSIONS): the Server Mission Engine's
// notice channel (server wire.MissionNoticeChannel). A mission or its
// event starting, progressing or ending prints on the notice banner in
// the centre of the screen on a blue plate (unique-banner.ts
// noticeBannerRow) and in the message log in the guide's light blue,
// never in chat (owner, after the in-game test).
export const MISSION_NOTICE_CHANNEL = 0x86;

// The message log's guide line type (6875F0 timer 2 sends the message
// tips as type 6 through 67A600, which colours it light blue).
const GUIDE_MESSAGE_TYPE = 6;
// The private beta refusal only. Login reminders never open a modal.
const REBUILD_COMMAND = "/rebuild confirm";
const REBUILD_PREFIX = "SP locked. Stop auto-training first. Type ";
const REBUILD_SUFFIX = " in All chat to unlock.";

/*
================
rebuildDialog

Only called for the exact trusted guide frame. Never send text from the packet.
================
*/
function rebuildDialog(): SystemNotice["dialog"] {
	return {
		title: "UIIT_PORT_REBUILD_TITLE",
		lines: [ "UIIT_PORT_REBUILD_BODY" ],
		answers: {
			confirmLabel: "UIIT_PORT_REBUILD_UNLOCK",
			confirmChat: REBUILD_COMMAND,
			cancelLabel: "UIIT_PORT_REBUILD_LATER"
		}
	};
}
// The message log's gain line type (CGInterface_ChatSystemMessageFormatted
// channel 1, as the gold gain, pickup-notice.ts).
const GAIN_MESSAGE_TYPE = 1;

// Activity Honor uses mint to stand apart from ordinary gold and loot.
const HONOR_STATUS_COLOR_ARGB = 0xff72f1c0;

/*
================
isServerNoticeChannel

Channel 7 and the two port-only channels laid out like it.
================
*/
export function isServerNoticeChannel( channel: number | undefined ): boolean {
	return channel === 7 || channel === JOB_KILL_NOTICE_CHANNEL || channel === DROP_PLUS_NOTICE_CHANNEL ||
		channel === BREAK_NOTICE_CHANNEL || channel === RENAME_NOTICE_CHANNEL;
}

/*
================
isSunDropNoticeText

Whether a drop notice's text announces a Seal of Sun drop (#1640). The
tiered wording leads with "SEAL OF SUN:"; a server without it writes
the seal in parentheses, and the parenthesis alone also appears in
plus notices, which stay unhighlighted - those never say "has dropped".
================
*/
export function isSunDropNoticeText( text: string ): boolean {
	return text.startsWith( "SEAL OF SUN: " ) ||
		(text.includes( "(Seal Of Sun)" ) && text.includes( " has dropped " ));
}

/*
================
Seal notice colours

Port-only, not native (#1640, owner decision 2026-10-26: "Colour by
tier + Sun prefix"): a drop or plus notice line colours by the linked
item's seal tier - the Star in the rare gold the item tooltip names it
with (item-tooltip.ts), the Moon in pale silver-blue, the Sun in
bright orange-red. Unsealed items keep the channel's own colour. The
colours ride the "Drop & plus notices" Experimental row: row off, the
channel never reaches the log at all.
================
*/
export const SEAL_NOTICE_COLOR_STAR = 0xffffd953;
export const SEAL_NOTICE_COLOR_MOON = 0xffc9d9f2;
export const SEAL_NOTICE_COLOR_SUN = 0xffff4517;

/*
================
EVENT_NOTICE_COLOR_ARGB

Port-only, not native (#2727, owner ask 2026-11-06): a shard event
notice (the shardEvent arm above) prints in this red in the bottom-right
message log, so an event announcement stands out from ordinary lines.
The native box has no event colour to adopt: CGInterface_ChatSystem-
Message 0x67A600 (asm 67A624-67A633) colours only category 6 light blue
(0xFFBACFF2) and every other category, 7 included, the default
0xFFDBC99B; the one other appender, CGInterface_PrintColoredNotice
0x67A6D0, is passed that same beige by every server-driven caller
(0x75C001, 0x75C0E4, 0x75E298). The red is the client's house red
(buff-tooltip.ts). It rides the "Highlight event notices" Experimental
row, on by default at the owner's ask; off restores the native beige.
================
*/
export const EVENT_NOTICE_COLOR_ARGB = 0xffff4a4a;
// Port-only: the words every drop notice carries (server sealDropText).
const SEAL_DROP_VERB = " has dropped ";
// Port-only: the lowest "LEGENDARY!" plus (server announcePlusLegendaryAt),
// and the plus a success line ends with.
const LEGENDARY_PLUS = 11;
const REACHED_PLUS = />> to \[\+(\d+)\]\.$/;

/*
================
sealNoticeColorArgb

The notice colour for an item's seal fields (a sealed rarity and the
itemClass whose (itemClass - 1) % 3 is Star, Moon, Sun), or undefined
when the item carries no seal.
================
*/
export function sealNoticeColorArgb(
	rarity: number | undefined,
	itemClass: number | undefined
): number | undefined {
	const tier = sealTier( rarity, itemClass );
	if ( tier === undefined ) return undefined;
	return [ SEAL_NOTICE_COLOR_STAR, SEAL_NOTICE_COLOR_MOON, SEAL_NOTICE_COLOR_SUN ][tier];
}

/*
================
sealDropTierFromText

The seal tier a drop line's text names (0 Star, 1 Moon, 2 Sun), or
undefined when the line announces no seal drop. This is the chat
colour's text fallback (chat-layout's sealNoticeChatColor) shared with
the top-centre banner: only drop lines carry a tier, so a plus line's
parenthesised seal names none.
================
*/
export function sealDropTierFromText( text: string ): 0 | 1 | 2 | undefined {
	if ( !text.includes( SEAL_DROP_VERB ) ) return undefined;
	if ( isSunDropNoticeText( text ) ) return 2;
	if ( text.includes( "(Seal Of Moon)" ) ) return 1;
	if ( text.includes( "(Seal Of Star)" ) ) return 0;
	return undefined;
}

/*
================
isReinforceSuccessText

Port-only, not native (#3260): whether a notice's text is the shard's
reinforcement success announcement (server announce.go's one wording,
pinned by its Go tests). The later client centres these lines on its
centre banner (UIIT_MSG_REINFORCERR_SUCCESS_CENTER); a failed line says
"has failed in augmenting" and a seal drop "has dropped", so the one
verb phrase picks the successes out of the shared drop/plus bucket.
================
*/
export function isReinforceSuccessText( text: string ): boolean {
	return text.includes( " has succeded in augmenting " );
}

/*
================
reinforceSuccessNotice

Whether a notice is a reinforcement success announcement: a drop/plus
line carrying the success wording. The break channel's failures never
qualify (the later client has no centre banner for them), and neither
does a seal drop or a shard event on the same channel - neither says
"augmenting".
================
*/
export function reinforceSuccessNotice( notice: SystemNotice ): boolean {
	return notice.dropPlus === true && notice.text !== undefined && isReinforceSuccessText( notice.text );
}

/*
================
legendaryPlus

Port-only: the plus a "LEGENDARY!" success reached (server announce.go,
announcePlusLegendaryAt), or undefined for every other notice. Read off the
[+N] that ends the line, because an over-long line gives up its lead word.
================
*/
export function legendaryPlus( notice: SystemNotice ): number | undefined {
	const plus = reinforceSuccessNotice( notice ) ? reachedPlus( notice.text ) : undefined;
	return plus !== undefined && plus >= LEGENDARY_PLUS ? plus : undefined;
}

/*
================
outshoneByPlus

Port-only (owner, 2026-12-25): whether a notice must not take the banner from
a legendary success at plus: a lower success, any failed or broken item, or an
item drop. Every other notice still may.
================
*/
export function outshoneByPlus( notice: SystemNotice, plus: number ): boolean {
	if ( notice.itemBreak ) return true;
	if ( !notice.dropPlus || !notice.text ) return false;
	if ( reinforceSuccessNotice( notice ) ) return (reachedPlus( notice.text ) ?? 0) < plus;
	return !notice.shardEvent && notice.text.includes( SEAL_DROP_VERB );
}

/*
================
reachedPlus
================
*/
function reachedPlus( text: string | undefined ): number | undefined {
	const digits = text && REACHED_PLUS.exec( text )?.[1];
	return digits ? Number( digits ) : undefined;
}

/*
================
serverNotification

753A6F -> 752ABD -> 67A140/6B3180: the native type-7 server notification,
and the port-only job-kill, drop/plus and item-break channels laid out the same way
(flagged jobKill, dropPlus or itemBreak, so the gameplay owner can hide them). The chat owner separately retains the
(Notify): line in the main log.
================
*/
export function serverNotification( opcode: number, p: Uint8Array ): SystemNotice | null {
	if ( opcode !== CHAT_BROADCAST_OPCODE ) return null;
	// Port-only trainer receipts belong to the system log, never player chat.
	const trainer = p[0] === 2 && p.length >= 14 && p[1] === 11 && p[2] === 0 &&
		new TextDecoder( "utf-8", { fatal: true } ).decode( p.subarray( 3, 14 ) ) === "Pet trainer";
	if ( trainer ) {
		if ( p.length < 16 ) throw Error( "Truncated pet trainer receipt" );
		const length = viewOf( p ).getUint16( 14, true );
		if ( length > 100 || p.length !== 16 + length * 2 ) throw Error( "Invalid pet trainer receipt length" );
		return {
			key: "",
			value: 0,
			nativeType: 5,
			text: new TextDecoder( "utf-16le", { fatal: true } ).decode( p.subarray( 16 ) )
		};
	}
	const guide = p[0] === GUIDE_NOTICE_CHANNEL, mission = p[0] === MISSION_NOTICE_CHANNEL;
	if ( !guide && !mission && p[0] !== STATUS_NOTICE_CHANNEL && !isServerNoticeChannel( p[0] ) ) return null;
	if ( p.length < 3 ) throw Error( "Truncated server notification" );
	const n = viewOf( p ).getUint16( 1, true );
	// Port-only: a drop/plus notice may carry its links after the text
	// (notice-links.ts), and so may a failed-reinforcement notice on the
	// break channel (#3260); the banner shows the text alone either way.
	const links = (p[0] === DROP_PLUS_NOTICE_CHANNEL || p[0] === BREAK_NOTICE_CHANNEL) && p.length > 3 + 2 * n;
	if ( n > 100 || !links && p.length !== 3 + 2 * n || p.length < 3 + 2 * n ) {
		throw Error( "Invalid server notification length" );
	}
	const text = new TextDecoder( "utf-16le", { fatal: true } ).decode( p.subarray( 3, 3 + 2 * n ) );
	if ( p[0] === STATUS_NOTICE_CHANNEL ) {
		return { key: "", text, value: 0, nativeType: GAIN_MESSAGE_TYPE, colorArgb: HONOR_STATUS_COLOR_ARGB };
	}
	if ( guide && text === REBUILD_PREFIX + REBUILD_COMMAND + REBUILD_SUFFIX ) {
		return { key: "", text, value: 0, nativeType: GUIDE_MESSAGE_TYPE, dialog: rebuildDialog() };
	}
	if ( guide ) return { key: "", text, value: 0, nativeType: GUIDE_MESSAGE_TYPE };
	if ( mission ) {
		return {
			key: "",
			text,
			value: 0,
			nativeType: GUIDE_MESSAGE_TYPE,
			notificationBanner: true,
			missionNotice: true
		};
	}
	const notice: SystemNotice = { key: "", text, value: 0, bannerOnly: true };
	if ( p[0] === JOB_KILL_NOTICE_CHANNEL ) return { ...notice, notificationBanner: true, jobKill: true };
	if ( p[0] === BREAK_NOTICE_CHANNEL ) return { ...notice, notificationBanner: true, itemBreak: true };
	if ( p[0] === DROP_PLUS_NOTICE_CHANNEL ) {
		// Port-only, not native (owner 2026-11-05): a shard event notice
		// (the Halloween waves) also prints in the bottom-right message log,
		// under its game tab as a native type-7 line would sort, because a
		// player who missed the banner has nowhere else to read it. It stays
		// dropPlus: the drop/plus row has always hidden these too.
		if ( links && announcedShardEvent( p, 3 + 2 * n ) ) {
			return {
				key: "",
				text,
				value: 0,
				nativeType: 7,
				notificationBanner: true,
				dropPlus: true,
				shardEvent: true
			};
		}
		// Port-only, not native: Seal of Sun drop announcements highlight in
		// gold on the top banner and chat log; Star/Moon and plus notices stay unchanged.
		const sun = isSunDropNoticeText( text ) ? ({ sunDrop: true } as const) : {};
		// Port-only, not native (owner decision 2026-11-01): a Seal of Star
		// drop is too common for the top-centre banner, so its line keeps
		// only the Event chat tab; Moon and Sun drops keep the banner.
		const banner = sealDropTierFromText( text ) === 0 ? {} : { notificationBanner: true as const };
		return { ...notice, ...banner, dropPlus: true, ...sun };
	}
	return { ...notice, notificationBanner: true };
}

/*
================
announcedShardEvent

Whether a drop/plus frame is a shard event notice: its link section is
exactly the empty one, a zero name length and a zero body length.
Every seal drop names its dropper and every plus notice its player and
item (server announce.go), so only the event notices
(halloween_waves.go, sent with an empty wire.NoticeLink) read this way.
decodeNoticeLinks answers null for this section, as it does for a
malformed one, so the four bytes are read here.
================
*/
const EMPTY_NOTICE_LINKS_BYTES = 4;

function announcedShardEvent( p: Uint8Array, linksOffset: number ): boolean {
	if ( p.length !== linksOffset + EMPTY_NOTICE_LINKS_BYTES ) return false;
	return p.subarray( linksOffset ).every( b => b === 0 );
}

/*
================
restrictionNotice

74BFF0 -> 9C422E -> 67D030 / 67A600. Fields are bit slices, not a JS Date:
zero/overflow calendar values remain numbers; noon is still Forenoon.
================
*/
export function restrictionNotice( opcode: number, p: Uint8Array ): SystemNotice | null {
	if ( opcode !== GM_RESTRICTION_NOTICE_OPCODE ) return null;
	if ( p.length !== 5 ) throw Error( "Invalid command restriction notice" );
	const kind = p[0]!;
	if ( kind !== 0 && kind !== 1 ) return null;
	const date = viewOf( p ).getUint32( 1, true );
	const hour = (date >>> 15) & 31, afternoon = hour > 12;
	return {
		key: kind === 0 ? "UIIT_MSG_GM_PUNISHMENT_CHAT_BLOCK" : "UIIT_MSG_GM_PUNISHMENT_TRADE_BLOCK",
		value: 0,
		arguments: [
			String( (date & 63) + 2000 ),
			String( (date >>> 6) & 15 ),
			String( (date >>> 10) & 31 ),
			"",
			String( afternoon ? hour - 12 : hour ),
			String( (date >>> 20) & 63 )
		],
		localizedArguments: [
			null,
			null,
			null,
			afternoon ? "UIIT_STT_LETTER_AFTEMOON" : "UIIT_STT_LETTER_FORENOON",
			null,
			null
		],
		formatKinds: [ "d", "d", "d", "s", "d", "d" ],
		formatCapacity: 511,
		nativeType: 5,
		notificationBanner: true
	};
}
