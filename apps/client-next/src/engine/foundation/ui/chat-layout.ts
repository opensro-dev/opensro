/*
===========================================================================

chat-layout.ts - native chat geometry and semantic message rows

The layout owns wrapping and maps every displayed continuation to its sender.
Draft selection remains with the HUD, and never sends a message by itself.
===========================================================================
*/
import { chatLineText, chatLineColor } from "./chat-presentation";
import {
	CHAT_TRANSLATE_BADGE_COLOR,
	CHAT_TRANSLATE_CONTROL_PREFIX,
	type ChatLineTranslation,
	chatTranslateBadge,
	chatTranslateHelpText
} from "./chat-translate";
import {
	nameWithoutStaffTag,
	staffChatColor,
	staffEntry,
	type StaffRosterEntry
} from "@/engine/foundation/gameplay/staff-roster";
import { chatLineTime } from "./chat-time";
import { sealTier } from "../gameplay/item-seal";
import type { GlyphStyle } from "@/engine/foundation/rendering/ui-glyphs";
import type { DecorRoster } from "@/engine/contracts/decor";
import type { ChatLine, EventCall } from "@/engine/contracts/gameplay";
import type { UiQuad, UiRect, UiControl } from "@/engine/contracts/ui";
import type { AuthoredLayout } from "./authored-layout";
import { chatScrollbar } from "./chat-scrollbar";
import { imageFace, nativeImage } from "@/engine/foundation/assets/native-image-path";
import { textLines } from "./text-lines";
import { CHAT_TAB_LINES, chatActiveTab, chatTabCount, chatTabShows } from "@/engine/foundation/gameplay/chat-tabs";
import { PVP_AD_ID } from "@/engine/foundation/gameplay/pvp-duel";
import { EVENT_CALL_LABEL, eventCallControlId } from "@/engine/foundation/gameplay/event-calls";
import { type NoticeRowLink, noticeWrappedLinks, projectSpans } from "@/engine/foundation/gameplay/notice-links";
import { CHAT_LINK_MARKER, chatLinkSpans, replaceChatMarkers } from "@/engine/foundation/gameplay/chat-item-links";
import { titleLabel } from "@/engine/foundation/gameplay/title-format";
import {
	isSunDropNoticeText,
	SEAL_NOTICE_COLOR_MOON,
	SEAL_NOTICE_COLOR_STAR,
	SEAL_NOTICE_COLOR_SUN,
	sealNoticeColorArgb
} from "@/engine/foundation/gameplay/system-notices";
// Port-only, not native (v1.696 interface, #5118): CIFChatViewer 0x9cfcc0 input geometry.
const LATER_INPUT_X = 38, LATER_INPUT_WIDTH = 360, LATER_MODE_X = 18, LATER_MODE_WIDTH = 20;
const AD_TEXT = "PVP Arena is open! Click here to queue up";
const INVITE_LINK = "Click here";
const INVITE_SUFFIX = "Click here to join!";
const PVP_TAB = "PvP";
const INVITE_INK = [ 0.35, 1, 0.83, 1 ] as const;
const ACADEMY_CHAT_KEY = "UIIT_CTL_CHATMENU_TRAININGCAMP";
// 6aeaa0 seeds two 56px rows; 6acd30 cycles 0..6. The bottom anchor is 52px.

/*
================
inviteControl

A chat link's control id and label: the 1v1 advertisement queues, a
queue invitation opens the PvP Queue, and an event call joins its event
(event-calls.ts).
================
*/
function inviteControl(
	kind: "direct" | "pvp" | "event",
	call: EventCall | undefined,
	sequence: number,
	part: number
): { id: string; label: string; } {
	if ( kind === "event" && call ) {
		return {
			id: eventCallControlId( call, sequence, part ),
			label: call.registration ? "Cancel event registration" : EVENT_CALL_LABEL
		};
	}
	if ( kind === "direct" ) return { id: PVP_AD_ID + sequence + ":" + part, label: "Queue for 1v1 PvP" };
	return { id: "chat-pvp:" + sequence + ":" + part, label: "Open PvP Queue" };
}

/*
================
sunDropChatColor

Port-only, not native: Seal of Sun drop lines in the chat log draw in bold
gold instead of the standard channel-7 pink (0xffaec3).
================
*/
export function sunDropChatColor(): UiQuad["color"] {
	return [ 1, 215 / 255, 80 / 255, 1 ];
}

/*
================
CONTRIBUTOR_TAG / CONTRIBUTOR_TAG_COLOR

Port-only, not native (#3358): a line whose sender is in the shown
Contributor roster (contributor-titles.ts) carries this tag before the
sender. The tag is gold-orange (0xffb000) on every channel: the global
channel (6) already paints every line yellow (0xffff00), so a yellow
tag would vanish exactly where contributors are most visible. Drawn
in the outline glyph style (CONTRIBUTOR_TAG_STYLE) it also stands
apart from the line's own text.
================
*/
export const CONTRIBUTOR_TAG = "[Contributor] ";
export const CONTRIBUTOR_TAG_COLOR = 0xffb000;
const CONTRIBUTOR_TAG_STYLE = { fontStyle: 2 } as const;
// A titled sender's chat label (the later client's
// CIFChatViewer_FormatLinePrefix, #3502): the title prints in
// yellow (native 0xFFFFFF00) directly against the name, no space.
export const TITLE_CHAT_COLOR = 0xffff00;

/*
================
chatLeadSpans

The coloured tags that lead a chat line, in order: the Contributor tag,
then a staff role's tag (staff-roster.ts). Both draw in the outline face
and the one tag colour (CONTRIBUTOR_TAG_COLOR), and each ends in a space,
so a line reads "[GM] Name:" as it reads "[Contributor] Name:" (owner,
2026-11-27: "[GM]HarryBotter" ran the tag into the name, in a different
gold from [Contributor]). The role's name colour stays on the overhead
board (name-color.ts).
Port-only, not native: the native client tags a GM only by a name that
starts with [GM].
================
*/
export interface ChatLeadSpan {
	readonly text: string;
	// 0xRRGGBB.
	readonly color: number;
}

const noLeadSpans = [] as const;

// A role tag is console data ("[GM]", "[MOD]"): its chat span gets the
// separating space CONTRIBUTOR_TAG carries, unless the tag already has one.
function chatTagText( tag: string ): string {
	return tag.endsWith( " " ) ? tag : tag + " ";
}

export function chatLeadSpans(
	contributor: boolean,
	staff: { readonly tag: string; } | undefined
): readonly ChatLeadSpan[] {
	if ( !contributor && !staff?.tag ) return noLeadSpans;
	const spans: ChatLeadSpan[] = [];
	if ( contributor ) spans.push( { text: CONTRIBUTOR_TAG, color: CONTRIBUTOR_TAG_COLOR } );
	if ( staff?.tag ) spans.push( { text: chatTagText( staff.tag ), color: CONTRIBUTOR_TAG_COLOR } );
	return spans;
}

/*
================
titleLeadSpan

A titled sender's lead span (#3502): the format's label ("Big
Spender") in the native yellow, ahead of the role and name. The later client prints "<Title>Name"
(CIFChatViewer_FormatLinePrefix), no space; the port's labels are bare
(owner, 2026-12-17), so a space parts them as it parts the tags. Notice lines carry no
sender and are never titled; a sender the caller does not know,
or a format with no label in it, prints the plain name.
================
*/
function titleLeadSpan( state: ChatLayoutInput, line: ChatLine ): readonly ChatLeadSpan[] {
	if ( line.channel === 7 || !line.name ) return noLeadSpans;
	const label = titleLabel( state.titleFormats?.get( line.name ) ?? "" );
	return label ? [ { text: chatTagText( label ), color: TITLE_CHAT_COLOR } ] : noLeadSpans;
}

/*
================
decorTagSpan

A sender's own tag (port-only, custom, contracts/decor.ts), bracketed as the
Contributor tag is.
================
*/
function decorTagSpan( decor: DecorRoster | undefined, line: ChatLine ): readonly ChatLeadSpan[] {
	if ( !decor?.worn.length || line.channel === 7 || !line.name ) return noLeadSpans;
	const tag = decor.worn.find( worn => worn.name === line.name )?.tag;
	return tag ? [ { text: `[${tag.text}] `, color: tag.color } ] : noLeadSpans;
}

/*
================
isSunDropChatLine

Whether a channel-7 notice line announces a Seal of Sun drop: prefers the
decoded item link's seal when present and falls back to the notice text.
================
*/
export function isSunDropChatLine( line: Pick<ChatLine, "channel" | "text" | "notice"> ): boolean {
	if ( line.channel !== 7 || !line.text.includes( " has dropped " ) ) return false;
	const fields = line.notice?.item?.tooltip?.fields;
	if ( fields ) {
		const itemClass = fields.itemClass ?? 0;
		return sealTier( fields.rarity, itemClass ) === 2;
	}
	return isSunDropNoticeText( line.text );
}

/*
================
noticeColorQuad

An ARGB notice colour as a glyph colour.
================
*/
function noticeColorQuad( argb: number ): UiQuad["color"] {
	return [ ((argb >>> 16) & 255) / 255, ((argb >>> 8) & 255) / 255, (argb & 255) / 255, (argb >>> 24) / 255 ];
}

/*
================
sealNoticeChatColor

Port-only, not native (#1640): a drop or plus notice line's colour by
its item's seal tier (system-notices' seal colours). The decoded item
link's fields decide when present - plus lines colour the same - and
a drop line without them reads its tier off the text. Undefined keeps
the channel's own colour.
================
*/
export function sealNoticeChatColor(
	line: Pick<ChatLine, "channel" | "text" | "notice">
): UiQuad["color"] | undefined {
	if ( line.channel !== 7 ) return undefined;
	const fields = line.notice?.item?.tooltip?.fields;
	if ( fields ) {
		const argb = sealNoticeColorArgb( fields.rarity, fields.itemClass );
		if ( argb !== undefined ) return noticeColorQuad( argb );
	}
	if ( !line.text.includes( " has dropped " ) ) return undefined;
	if ( isSunDropNoticeText( line.text ) ) return noticeColorQuad( SEAL_NOTICE_COLOR_SUN );
	if ( line.text.includes( "(Seal Of Moon)" ) ) return noticeColorQuad( SEAL_NOTICE_COLOR_MOON );
	if ( line.text.includes( "(Seal Of Star)" ) ) return noticeColorQuad( SEAL_NOTICE_COLOR_STAR );
	return undefined;
}
/*
================
ChatLayoutInput

Keep view state and rendering services together so wrapped rows retain the
sender supplied by the chat protocol, independently of displayed text.
================
*/
export interface ChatLayoutInput {
	layout: AuthoredLayout;
	// Port-only, not native (v1.696 interface, #5118): command helper button.
	modeButton?: string;
	width: number;
	height: number;
	// Port-only adaptive layout; omitted retains the native desktop geometry.
	// bottom reserves pixels below chat; maxRows caps the native 56px row groups.
	compact?: { bottom: number; maxRows: number; };
	// Port-only, not native (v1.696 interface, #5118): the desktop bar height under the
	// later skin (chat sits on the bar, 0x80ab49); omitted keeps the native 52.
	bottom?: number;
	rows: number;
	tab: number;
	input: string;
	lines: readonly ChatLine[];
	// Port-only, not native (#3358): the shown Contributor roster; a
	// line whose sender is named here carries the contributor tag.
	// Omitted or empty keeps every line untagged.
	contributorTitles?: readonly string[];
	// Port-only, custom (decor.ts): a sender's own tag, in place of its title and
	// the contributor tag.
	decor?: DecorRoster;
	// Port-only (staff-roster.ts): a rostered sender's public lines carry
	// its role tag and chat colour. Omitted or empty keeps every line native.
	staffRoster?: readonly StaffRosterEntry[];
	// The shown title format by sender name (#3502): a titled sender's
	// line leads with its bracketed label. The caller has already
	// applied the own/other title options; a sender it does not know
	// (not in view) prints the plain name, as natively.
	titleFormats?: ReadonlyMap<string, string>;
	chatTimestamps?: boolean;
	// Port-only, custom: on-device browser translations keyed by line sequence.
	translations?: ReadonlyMap<number, ChatLineTranslation>;
	// Port-only: link a drop/plus notice's player and item (Experimental
	// "Links in notices"); omitted or false keeps every line plain.
	noticeLinks?: boolean;
	// Port-only (SRO_CHAT_ITEM_LINKS, Experimental "Item links in chat"),
	// true only while the server switch and the row are both on: a player
	// line's item labels are hover regions showing the item's tooltip and
	// the input keeps its focus on Alt presses; omitted or false is native.
	chatItemLinks?: boolean;
	// Port-only (SRO_CHAT_ITEM_LINKS): the labels of the links in the input,
	// drawn where their markers sit (chat-link-hud.ts).
	inputLabels?: readonly string[];
	// Port-only, not native (#1976, Experimental "Event chat tab"): a tab
	// holding the channel-7 event notices, which All then skips.
	// Omitted or false keeps notices in All.
	eventTab?: boolean;
	// v1.696 (#5996): the training-camp tab (channel 16) after Ally.
	// Omitted or false keeps the four-tab strip.
	academyTab?: boolean;
	pvpTab?: boolean;
	welcome: string;
	copy: ( key: string ) => string;
	size: ( path: string ) => readonly [number, number] | undefined;
	text: ( value: string, r: UiRect, clip: UiRect, color: UiQuad["color"], style?: GlyphStyle ) => readonly UiQuad[];
	hover: string | null;
	pressed: string | null;
	offset?: number;
	hidden?: boolean;
	measure: ( value: string, style?: GlyphStyle ) => number;
	// Port-only (#3176): the caller's kept wraps, one (text, width,
	// fontStyle) per entry, so a rebuild wraps only the lines that are
	// new. The HUD owns one beside its retained layouts; omitted, every
	// line wraps on every rebuild. Entries are pure wraps of the input
	// measure, so a cache must never be shared across measures.
	wrapCache?: Map<string, readonly string[]>;
	editState?: {
		focused: boolean;
		start: number;
		end: number;
		composing: boolean;
		caretHeight?: number;
		caretVisible?: boolean;
	};
}
// The kind prefix of an item-link span (chat-item-links.ts chatLinkSpans).
const CHAT_ITEM_KIND = "chat-item:";
// The wraps one cache holds at most (#3176): a tab draws at most
// CHAT_TAB_LINES lines, so this holds several widths' worth of a whole
// tab before the oldest wraps age out.
const CHAT_WRAP_CACHE_MAX = 512;
// Advances exclude trailing ink, outline and the shadow. Leave room inside
// the scissor even when the last word would exactly fill the row.
const CHAT_INK_MARGIN = 3;

/*
================
chatWrappedLines

One line's wrapped rows through the caller's wrap cache: a hit comes
back as wrapped before (and is refreshed as most-recent), a miss wraps
once and is kept. The key carries the style's fontStyle because the
measure depends on the style only through it.
================
*/
function chatWrappedLines(
	cache: Map<string, readonly string[]> | undefined,
	full: string,
	width: number,
	fontStyle: number,
	wrap: () => readonly string[],
	tagLength = 0
): readonly string[] {
	if ( !cache ) return wrap();
	const key = fontStyle + ":" + width + ":" + tagLength + ":" + full;
	const kept = cache.get( key );
	if ( kept ) {
		cache.delete( key );
		cache.set( key, kept );
		return kept;
	}
	const wrapped = wrap();
	if ( cache.size >= CHAT_WRAP_CACHE_MAX ) cache.delete( cache.keys().next().value! );
	cache.set( key, wrapped );
	return wrapped;
}

/*
================
ChatRowItemLink

One piece of an item link's label on a displayed row.
================
*/
type ChatRowItemLink = ReturnType<typeof projectSpans<`chat-item:${number}`>>[number][number];

/*
================
chatLayout

6ACD90 selects a chat row; 6AC0F0 builds the whisper draft. Preserve the
author across filtering, wrapping and scrolling instead of parsing captions.
================
*/
export function chatLayout( state: ChatLayoutInput ) {
	// The rows of a line without item links share one empty list (port-only
	// item links; one list per pass, not per row).
	const noItemLinks: readonly ChatRowItemLink[] = [];
	const {
		layout,
		width,
		height,
		rows: requestedRows,
		tab,
		input,
		lines,
		welcome,
		hover,
		pressed,
		offset = 0,
		hidden = false,
		editState
	} = state;
	const copy = state.copy, size = state.size, text = state.text, measure = state.measure;
	/*
	================
	chatCopy

	The v1.150 catalogue lacks the later tab key
	(UIIT_CTL_CHATMENU_TRAININGCAMP, English "&Academy"). The line
	prefix is a different key, UIIT_CTL_TC_TRAININGCAMP ("Academy",
	v1.696 0x9d1624), so this fallback is the tab only.
	================
	*/
	function chatCopy( key: string ): string {
		const label = copy( key );
		if ( key !== ACADEMY_CHAT_KEY || label ) return label;
		return copy( "UIIT_CTL_TC_TRAININGCAMP" ) || "Academy";
	}
	const quads: UiQuad[] = [],
		controls: UiControl[] = [],
		paths: string[] = [],
		blocks: UiRect[] = [],
		white = [ 1, 1, 1, 1 ] as const,
		gold = [ 219 / 255, 201 / 255, 155 / 255, 1 ] as const,
		full: UiRect = [ 0, 0, width, height ];
	// v1.696 (#5996): the training-camp tab sits after Ally. The Event tab
	// follows it when both are offered. A saved selection past the tabs
	// the row currently offers reads as the last offered tab.
	const academyTab = !!state.academyTab,
		tabCount = chatTabCount( !!state.eventTab, academyTab, state.pvpTab ),
		activeTab = chatActiveTab( tab, !!state.eventTab, academyTab, state.pvpTab );
	// Only the displayed rows change: resizing must not overwrite the saved size.
	const chatWidth = state.compact ? Math.max( 0, Math.min( 399, width ) ) : 399,
		bottom = state.compact ? Math.max( 0, Math.min( height - 20, state.compact.bottom ) ) : state.bottom ?? 52,
		rows = state.compact ?
			Math.max(
				0,
				Math.min(
					Math.floor( requestedRows ),
					Math.floor( state.compact.maxRows ),
					Math.floor( (height - bottom - 62) / 56 )
				)
			) :
			requestedRows,
		backgroundWidth = Math.max( 0, chatWidth - 18 ),
		textWidth = Math.max( 1, chatWidth - 34 ),
		wrapWidth = Math.max( 1, textWidth - CHAT_INK_MARGIN ),
		// Reserve the bold caption plus lamp and edge padding even when
		// Academy is inactive, so selecting it never moves the Event tab.
		tabSpace = Math.max( 0, chatWidth - 46 ),
		academyExtra = academyTab ?
			Math.min(
				tabSpace / tabCount,
				Math.max( 0, measure( chatCopy( ACADEMY_CHAT_KEY ), { fontStyle: 2 } ) + 14 - 51 )
			) :
			0,
		tabPitch = Math.min( 51, (tabSpace - academyExtra) / tabCount ),
		total = rows ? 62 + rows * 56 : 20,
		y = height - bottom - total;
	let scrolling = { range: 0, travel: 0, bounds: [ 0, 0, 0, 0 ] as UiRect };
	/*
================
image
================
	*/
	function image( path: string, r: UiRect, uv: UiRect = [ 0, 0, 1, 1 ] ) {
		paths.push( path );
		if ( size( path ) ) quads.push( { texture: path, rect: r, uv, color: white, clip: full } );
	}
	/*
================
button
================
	*/
	function button( id: string, label: string, path: string, r: UiRect ) {
		const variants = [ "", "_focus", "_press" ].map( s => imageFace( path, s ) );
		paths.push( ...variants );
		image( variants[pressed === id ? 2 : hover === id ? 1 : 0]!, r );
		controls.push( { id, label, rect: r, kind: "button" } );
		blocks.push( r );
	}
	if ( rows ) {
		const bg = layout.GDR_CHAT_BG_MID!.texture;
		image( bg, [ 18, y + 21, backgroundWidth, 4 ], layout.GDR_CHAT_BG_UP!.uv );
		image( bg, [ 18, y + 25, backgroundWidth, rows * 56 + 12 ], layout.GDR_CHAT_BG_MID!.uv );
		image( bg, [ 18, y + 37 + rows * 56, backgroundWidth, 4 ], layout.GDR_CHAT_BG_DOWN!.uv );
		button( "chat-whispers", "Whisper list", layout.GDR_BUTTON_WHISPERLIST!.texture, [ 15, y, 16, 20 ] );
		button( "chat-hide", "See/hide chatting", layout.GDR_BUTTON_CHATTABHIDE!.texture, [ 30, y, 16, 20 ] );
		// The native four captions come from the string table; the port-only
		// Event tab has no native string and captions itself.
		const keys: readonly (string | null)[] = [
			"UIIT_CTL_CHAT_ALL",
			"UIIT_CTL_PARTY",
			"UIIT_CTL_GUILD",
			"UIIT_STT_GUILD_RESPECT_ALLY",
			...(academyTab ? [ ACADEMY_CHAT_KEY ] : []),
			...(state.eventTab ? [ null ] : []),
			...(state.pvpTab ? [ PVP_TAB ] : [])
		];
		if ( !hidden ) {
			let tabX = 45;
			keys.forEach( ( key, i ) => {
				const label = key === null ? "Event" : key === PVP_TAB ? key : chatCopy( key );
				const pitch = tabPitch + (key === ACADEMY_CHAT_KEY ? academyExtra : 0);
				const r: UiRect = [ tabX, y, pitch + 1, 20 ];
				tabX += pitch;
				image( nativeImage( "Media/interface/chattingwnd/chat_tab.ddj" ), r );
				const caption: UiRect = [ r[0] + 5, r[1] + 4, Math.max( 0, r[2] - 5 ), 14 ];
				quads.push(
					...text(
						label,
						caption,
						caption,
						i === activeTab ? white : [ 180 / 255, 180 / 255, 180 / 255, 1 ],
						{ hAlign: 1, fontStyle: i === activeTab ? 2 : 0 }
					)
				);
				controls.push( {
					id: "chat-tab:" + i,
					label,
					kind: "button",
					rect: r,
					selected: activeTab === i
				} );
				blocks.push( r );
				// The authored lamps cover the native four tabs only; the
				// Event tab selects by its bold white caption alone.
				if ( i === activeTab && i < 4 ) {
					const lamp = layout[
						[
							"GDR_STATIC_ALLLAMP",
							"GDR_STATIC_PARTYLAMP",
							"GDR_STATIC_GUILDLAMP",
							"GDR_STATIC_ALLYLAMP"
						][i]!
					]!;
					image( lamp.texture, [
						lamp.rect[0] + i * (tabPitch - 51),
						y + lamp.rect[1],
						lamp.rect[2],
						lamp.rect[3]
					] );
				}
			} );
		}
		const clip: UiRect = [ 27, y + 28, textWidth, rows * 56 + 7 ];
		const all = [
			// The welcome heads the All tab. Its old "log under 128 lines" gate
			// dates from a 128-line log; the 100-line log always passed it, and
			// a log that keeps every tab's lines must not hide it either.
			...(activeTab === 0 ?
				chatWrappedLines(
					state.wrapCache,
					welcome,
					wrapWidth,
					0,
					() => textLines( welcome, wrapWidth, measure, true )
				).map( value => ({
					value,
					tag: "",
					lead: noLeadSpans,
					color: gold,
					style: undefined as GlyphStyle | undefined,
					recipient: undefined as string | undefined,
					sentAt: undefined as number | undefined,
					notice: undefined as ChatLine["notice"],
					links: [] as readonly NoticeRowLink[],
					itemLinks: noItemLinks,
					invite: undefined,
					eventCall: undefined as EventCall | undefined,
					sequence: undefined as number | undefined,
					translation: undefined as ChatLineTranslation | undefined,
					translateBadge: "",
					originalText: ""
				}) ) :
				[]),
			// Each native tab list keeps its own last CHAT_TAB_LINES (6ac81e);
			// the shared log may hold more for the other tabs (chatLogKept).
			...lines.filter( l =>
				chatTabShows(
					l.channel,
					activeTab,
					!!state.eventTab,
					!!l.event,
					!!l.everyTab,
					academyTab,
					state.pvpTab,
					!!l.queueInvite
				)
			)
				.slice( -CHAT_TAB_LINES )
				.flatMap(
					l => {
						const sun = isSunDropChatLine( l ),
							staff = l.channel !== 7 ? staffEntry( state.staffRoster, l.name ) : undefined,
							color = sealNoticeChatColor( l ) ??
								staffChatColor( state.staffRoster, l.channel, l.name ) ??
								chatLineColor( l.channel ),
							style: GlyphStyle | undefined = sun ? { fontStyle: 2 } : undefined,
							// Port-only, not native (#3358): the contributor tag
							// before a rostered sender, notices (channel 7)
							// carry no sender and are never tagged.
							// Port-only, not native (#4415): a staff sender's role tag
							// is a lead span too, drawn exactly as [Contributor] is
							// (chatLeadSpans).
							translation = l.sequence !== undefined ? state.translations?.get( l.sequence ) : undefined,
							translateBadge = translation ? chatTranslateBadge( translation ) : "",
							ownTag = decorTagSpan( state.decor, l ),
							wornTitle = ownTag.length ? ownTag : titleLeadSpan( state, l ),
							lead = [
								...(translateBadge ?
									[ { text: translateBadge, color: CHAT_TRANSLATE_BADGE_COLOR } ] :
									[]),
								...wornTitle,
								...chatLeadSpans(
									!wornTitle.length && l.channel !== 7 && l.name !== "" &&
										!!state.contributorTitles?.includes( l.name ),
									staff && l.name ? staff : undefined
								)
							],
							tag = lead.map( span => span.text ).join( "" ),
							shownLine = translation && !translation.showOriginal && translation.translated ?
								{ ...l, text: translation.translated } :
								l,
							// Port-only item links: each marker shows its item's label. A line
							// without a marker takes none of this path (the per-frame budget).
							raw = tag +
								chatLineText(
									staff?.tag && shownLine.name ?
										{ ...shownLine, name: nameWithoutStaffTag( shownLine.name, staff.tag ) } :
										shownLine,
									chatCopy
								),
							labelled = raw.includes( CHAT_LINK_MARKER ) ?
								chatLinkSpans( raw, l.links, state.chatItemLinks === true ) :
								null,
							full = labelled?.text ?? raw,
							wrapped = chatWrappedLines(
								state.wrapCache,
								full,
								wrapWidth,
								style?.fontStyle ?? 0,
								() => {
									const extra = tag ?
										Math.max( 0, measure( tag, CONTRIBUTOR_TAG_STYLE ) - measure( tag, style ) ) :
										0;
									return textLines(
										full,
										wrapWidth,
										value => measure( value, style ),
										true,
										Math.max( 1, wrapWidth - extra )
									);
								},
								tag.length
							),
							ad = l.queueInvite && l.text === AD_TEXT,
							inviteAt = ad ?
								full.lastIndexOf( INVITE_LINK ) :
								(l.queueInvite || l.eventCall) &&
									full.endsWith(
										l.eventCall?.registration ? "Click here to cancel!" : INVITE_SUFFIX
									) ?
								full.lastIndexOf( INVITE_LINK ) :
								-1,
							invites = inviteAt < 0 ?
								undefined :
								projectSpans( full, wrapped, [ {
									kind: ad ? "direct" : l.eventCall ? "event" : "pvp",
									start: inviteAt,
									end: inviteAt + INVITE_LINK.length
								} ] ),
							links = noticeWrappedLinks( full, wrapped, state.noticeLinks ? l.notice : undefined ),
							itemLinks = labelled?.spans.length ? projectSpans( full, wrapped, labelled.spans ) : null;
						return wrapped.map( ( value, index ) => ({
							value,
							tag: index === 0 ? tag : "",
							lead: index === 0 ? lead : noLeadSpans,
							color,
							style,
							recipient: l.channel !== 7 ? l.name : undefined,
							sentAt: l.sentAt,
							notice: state.noticeLinks ? l.notice : undefined,
							links: links[index] ?? ([] as readonly NoticeRowLink[]),
							invite: invites?.[index]?.[0],
							eventCall: l.eventCall,
							itemLinks: itemLinks?.[index] ?? noItemLinks,
							sequence: l.sequence,
							translation,
							translateBadge: index === 0 ? translateBadge : "",
							originalText: l.text
						}) );
					}
				)
		];
		const end = all.length - Math.min( Math.max( 0, offset ), Math.max( 0, all.length - rows * 4 ) ),
			display = hidden ? [] : all.slice( Math.max( 0, end - rows * 4 ), end );
		const scroll = chatScrollbar(
			"chat-scroll",
			[ 0, y + 36, 16, rows * 56 - 28 ],
			all.length,
			rows * 4,
			offset,
			size,
			full,
			hover,
			pressed
		);
		scrolling = { range: scroll.range, travel: scroll.travel, bounds: [ 0, y, chatWidth, total - 20 ] };
		quads.push( ...scroll.quads );
		paths.push( ...scroll.paths );
		controls.push( ...scroll.controls );
		blocks.push( [ 0, y + 20, 16, rows * 56 + 4 ] );
		for ( let i = 0; i < display.length; i++ ) {
			const line = display[i]!,
				id = "chat-line:" + i,
				r: UiRect = [ clip[0], clip[1] + clip[3] - 7 - display.length * 14 + i * 14, clip[2], 14 ];
			// CIFListCtrl hot row: 14px pitch, 15px quad, ARGB 66FFFFFF. System messages do not enable this branch.
			const timeText = state.chatTimestamps ? chatLineTime( line.sentAt ) || undefined : undefined;
			const helpText = line.translation ?
				chatTranslateHelpText( line.originalText, line.translation, timeText ) :
				timeText;
			controls.push( {
				id,
				label: line.value,
				kind: line.recipient ? "button" : "region",
				rect: r,
				whisperTarget: line.recipient,
				helpText
			} );
			if ( line.translateBadge && line.sequence !== undefined ) {
				const badgeId = CHAT_TRANSLATE_CONTROL_PREFIX + line.sequence;
				const badgeWidth = measure( line.translateBadge.trimEnd(), CONTRIBUTOR_TAG_STYLE );
				controls.push( {
					id: badgeId,
					label: line.translateBadge.trim(),
					kind: "button",
					rect: [ r[0], r[1], badgeWidth, 14 ],
					helpText
				} );
				if ( hover === badgeId ) {
					quads.push( {
						texture: "",
						rect: [ r[0], r[1] + 13, badgeWidth, 1 ],
						clip,
						uv: [ 0, 0, 1, 1 ],
						color: noticeColorQuad( 0xff000000 | CHAT_TRANSLATE_BADGE_COLOR )
					} );
				}
			}
			if ( hover === id ) {
				quads.push( {
					texture: "",
					rect: [ r[0], r[1], measure( line.value, line.style ), 15 ],
					clip,
					uv: [ 0, 0, 1, 1 ],
					color: [ 1, 1, 1, 102 / 255 ]
				} );
			}
			// Port-only, not native (#3358): a tagged row draws its tag
			// in the tag colour and style, the rest in the line's own.
			let tagWidth = 0;
			if ( line.tag && line.value.startsWith( line.tag ) ) {
				for ( const span of line.lead ) {
					quads.push(
						...text(
							span.text,
							[ r[0] + tagWidth, r[1], r[2] - tagWidth, r[3] ],
							clip,
							noticeColorQuad( 0xff000000 | span.color ),
							CONTRIBUTOR_TAG_STYLE
						)
					);
					tagWidth += measure( span.text, CONTRIBUTOR_TAG_STYLE );
				}
				quads.push(
					...text(
						line.value.slice( line.tag.length ),
						[ r[0] + tagWidth, r[1], r[2] - tagWidth, r[3] ],
						clip,
						line.color,
						line.style
					)
				);
			} else {
				quads.push( ...text( line.value, r, clip, line.color, line.style ) );
			}
			const prefixWidth = ( at: number ) =>
				tagWidth + measure( line.value.slice( tagWidth ? line.tag.length : 0, at ), line.style );
			// Only the dedicated server channel grants a queue action.
			if ( line.invite ) {
				const { at, value, part } = line.invite;
				const x = r[0] + prefixWidth( at ), width = measure( value, line.style );
				const rect: UiRect = [ x, r[1], width, r[3] ];
				controls.push( {
					...inviteControl( line.invite.kind, line.eventCall, line.sequence ?? 0, part ?? 0 ),
					kind: "button",
					rect
				} );
				quads.push( ...text( value, rect, clip, INVITE_INK, line.style ), {
					texture: "",
					rect: [ x, r[1] + r[3] - 1, width, 1 ],
					clip,
					uv: [ 0, 0, 1, 1 ],
					color: INVITE_INK
				} );
			}
			// Port-only notice links (notice-links.ts): the player's name whispers,
			// the item's name shows its tooltip; each underlines while hovered.
			if ( line.links.length > 0 && line.sequence !== undefined ) {
				for ( const link of line.links ) {
					const baseId = "notice-" + link.kind + ":" + line.sequence,
						linkId = link.part ? baseId + ":" + link.part : baseId,
						rect: UiRect = [
							r[0] + prefixWidth( link.at ),
							r[1],
							measure( link.value, line.style ),
							14
						];
					controls.push( {
						id: linkId,
						label: link.value,
						kind: link.kind === "name" ? "button" : "region",
						rect,
						whisperTarget: link.kind === "name" ? (line.notice?.name ?? link.value) : undefined
					} );
					if ( hover === baseId || (hover !== null && hover.startsWith( baseId + ":" )) ) {
						quads.push( {
							texture: "",
							rect: [ rect[0], rect[1] + 13, rect[2], 1 ],
							clip,
							uv: [ 0, 0, 1, 1 ],
							color: line.color
						} );
					}
				}
			}
			// Port-only item links (chat-item-links.ts): a label shows the
			// linked item's tooltip and underlines while hovered.
			if ( line.sequence !== undefined ) {
				for ( const link of line.itemLinks ) {
					const baseId = "chat-item:" + line.sequence + ":" + link.kind.slice( CHAT_ITEM_KIND.length ),
						rect: UiRect = [
							r[0] + prefixWidth( link.at ),
							r[1],
							measure( link.value, line.style ),
							14
						];
					controls.push( {
						id: link.part ? baseId + ":" + link.part : baseId,
						label: link.value,
						kind: "region",
						rect
					} );
					if ( hover === baseId || (hover !== null && hover.startsWith( baseId + ":" )) ) {
						quads.push( {
							texture: "",
							rect: [ rect[0], rect[1] + 13, rect[2], 1 ],
							clip,
							uv: [ 0, 0, 1, 1 ],
							color: line.color
						} );
					}
				}
			}
		}
		blocks.push( [ 18, y + 21, backgroundWidth, rows * 56 + 20 ] );
	}
	const inputY = height - bottom - 20;
	button( "chat-size", "Change chat size", layout.GDR_BTN_CHAT_SIZE!.texture, [ 0, inputY, 16, 20 ] );
	if ( state.modeButton ) {
		button( "chat-mode", "Chat commands", state.modeButton, [ LATER_MODE_X, inputY, LATER_MODE_WIDTH, 20 ] );
	}
	image(
		layout.GDR_CHAT_INPUTBOX!.texture,
		state.modeButton ? [ LATER_INPUT_X, inputY, LATER_INPUT_WIDTH, 20 ] : [ 18, inputY, backgroundWidth, 20 ],
		layout.GDR_CHAT_INPUTBOX!.uv
	);
	const edit: UiRect = state.modeButton ?
			[ LATER_INPUT_X + 4, inputY + 3, LATER_INPUT_WIDTH - 8, 14 ] :
			[ 22, inputY + 3, Math.max( 0, chatWidth - 26 ), 14 ],
		start = Math.max( 0, Math.min( input.length, editState?.start ?? 0 ) ),
		end = Math.max( start, Math.min( input.length, editState?.end ?? start ) );
	// Port-only item links: a marker draws as its label (chat-link-hud.ts).
	const shown = ( value: string ) =>
		state.inputLabels?.length ? replaceChatMarkers( value, state.inputLabels ) : value;
	const before = measure( shown( input.slice( 0, start ) ) ),
		through = measure( shown( input.slice( 0, end ) ) ),
		scroll = editState?.focused ? Math.max( 0, through - edit[2] + 3 ) : 0;
	const ink = ( r: UiRect, color: UiQuad["color"] ) =>
		quads.push( { rect: r, clip: edit, texture: "", uv: [ 0, 0, 1, 1 ], color } );
	if ( editState?.focused && end > start ) {
		ink( [ edit[0] + before - scroll, edit[1], through - before, edit[3] ], [ .2, .4, .7, .6 ] );
	}
	quads.push(
		...text(
			shown( input ),
			[ edit[0] - scroll, edit[1], Math.max( edit[2], measure( shown( input ) ) ), edit[3] ],
			edit,
			white
		)
	);
	if ( editState?.focused ) {
		if ( editState.caretVisible !== false ) {
			ink( [ edit[0] + through - scroll, edit[1], 2, editState.caretHeight ?? 11 ], white );
		}
		if ( editState.composing ) {
			ink( [ edit[0] + before - scroll, edit[1] + edit[3] - 1, Math.max( 1, through - before ), 1 ], white );
		}
	}
	controls.push( {
		id: "chat-text",
		label: "Chat",
		kind: "text",
		rect: edit,
		value: input,
		maxLength: 100,
		...(state.chatItemLinks ? { keepFocusOnAltPress: true } : {})
	} );
	blocks.push( [ 18, inputY, backgroundWidth, 20 ] );
	return { quads, controls, paths, blocks, scrolling };
}
