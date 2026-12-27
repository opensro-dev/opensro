/*
===========================================================================

chat-hud.ts - the chat block, the system messages and their popups

The chat panel the native HUD keeps under the scaled underbar, the
system-message panel (with the region banner before it), and the two
boards the chat's controls open: the whisper list and the status filter.
The step lends every per-frame value through the HUD view; the owners
the blocks read (the text owner, the scrolls, the retained layouts, the
message and region banner owners) come once as deps.

===========================================================================
*/
import { tickBoxArt } from "@/engine/foundation/ui/tick-box-art";
import type { UiControl, UiQuad, UiRect } from "@/engine/contracts/ui";
import type { GlyphStyle } from "@/engine/foundation/rendering/ui-glyphs";
import { authoredRect } from "@/engine/foundation/ui/authored-layout";
import { chatLayout } from "@/engine/foundation/ui/chat-layout";
import { chatActiveTab, chatTabShows } from "@/engine/foundation/gameplay/chat-tabs";
import { createEventViews, EVENT_SECOND, liveEventLines } from "@/engine/foundation/gameplay/event-progress";
import type { ChatLine, GameplayCommand } from "@/engine/contracts/gameplay";
import { visibleTitleFormat } from "@/engine/foundation/ui/overhead-layout";
import type { createRetainedLayout } from "@/engine/foundation/ui/retained-layout";
import type { MessageTip } from "@/engine/foundation/ui/message-tips";
import type { SystemNotice } from "@/engine/foundation/gameplay/system-notices";
import { systemMessageLayout } from "@/engine/foundation/ui/system-message-layout";
import { regionBannerQuads } from "@/engine/foundation/ui/region-banner";
import type { InterfaceSkin } from "./interface-skin";
import type { createV1696Resources } from "./v1696-resources";
import type { createRegionBanner } from "./region-banner";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { createHudDraw } from "./hud-draw";
import {
	CHAT_TRANSLATE_CONTROL_PREFIX,
	CHAT_TRANSLATE_LANGUAGE_DEFAULT,
	type ChatLineTranslation,
	type ChatTranslateLanguage
} from "@/engine/foundation/ui/chat-translate";
import type { HudView } from "./hud-view";
import { ACTIVATION_NONE, ACTIVATION_DIRTY } from "./hud-view";
import type { HudActivation } from "./hud-view";

// Port-only, not native (v1.696 interface, #5118): CIFChatModeViewer, 0x9cfb90 / 0x9d01b4.
const NOTICE_CHANNEL = 7;
const MODE_X = 18, MODE_WIDTH = 136, MODE_ROW_HEIGHT = 14, MODE_EDGE_HEIGHT = 4;
const MODE_ROWS = [
	[ "UIIT_STT_CHAT_FRIEND_INVITE", "Friend" ],
	[ "UIIT_STT_CHAT_GUILD_INVITE", "Guild" ],
	[ "UIIT_STT_CHAT_BLOCK", "Block" ],
	[ "UIIT_STT_CHAT_ADMISSION", "Unblock" ],
	[ "UIIT_STT_CHAT_WHISPER_BLOCK", "Block Whisper" ],
	[ "UIIT_STT_CHAT_WHISPER_ADMISSION", "Unblock Whisper" ],
	[ "UIIT_STT_CHAT_COMMAND_WHISPER1", "/whisper" ],
	[ "UIIT_STT_CHAT_COMMAND_FRIEND_BLOCK", "/BlockFriendInvitation" ],
	[ "UIIT_STT_CHAT_COMMAND_FRIEND_ADMISSION", "/AcceptFriendInvitation" ],
	[ "UIIT_STT_CHAT_COMMAND_GUILD_BLOCK", "/BlockGuildInvitation" ],
	[ "UIIT_STT_CHAT_COMMAND_GUILD_ADMISSION", "/AcceptGuildInvitation" ],
	[ "UIIT_STT_CHAT_COMMAND_TRADE_BLOCK", "/BlockTradeInvitation" ],
	[ "UIIT_STT_CHAT_COMMAND_TRADE_ADMISSION", "/AcceptTradeInvitation" ]
] as const;
const MODE_WHISPER_ROW = 6;
// Inference: the list's authored art (chat_window, black at about 35-50%
// alpha) lets the chat lines beneath show through its rows; a near-opaque
// body under it keeps the rows legible.
const MODE_BODY: readonly [number, number, number, number] = [ 0, 0, 0, .85 ];
// Initial chat and status row counts.
const INITIAL_VISIBLE_ROWS = 2;
// Rectangle tuple width component.
const RECT_WIDTH = 2;
// Maximum chat rows above the scaled underbar.
const SCALED_CHAT_MAX_ROWS = 6;
// Caret height added to the font height.
const CHAT_CARET_EXTRA_HEIGHT = 2;
// Compact status panel vertical offset.
const COMPACT_STATUS_TOP_OFFSET = 90;
// Maximum compact status panel width.
const COMPACT_STATUS_MAX_WIDTH = 353;
// Compact status panel horizontal inset.
const COMPACT_STATUS_SIDE_INSET = 8;
// Font index used by the region banner.
const REGION_FONT_INDEX = 4;
// Minimum compact popup top.
const COMPACT_POPUP_MIN_TOP = 80;
// Compact popup offset from the top of the underbar.
const COMPACT_POPUP_TOP_OFFSET = 200;
// Whisper heading top inset.
const WHISPER_HEADING_TOP = 7;
// Chat popup text row height.
const CHAT_ROW_HEIGHT = 14;
// Whisper chat channel.
const WHISPER_CHANNEL = 2;
// Maximum remembered whisper names shown.
const WHISPER_MAX_NAMES = 6;
// Popup text left inset.
const POPUP_TEXT_LEFT = 8;
// Whisper first row top inset.
const WHISPER_FIRST_ROW_TOP = 38;
// Whisper name row width.
const WHISPER_ROW_WIDTH = 110;
// Status filter distance from the right edge.
const STATUS_FILTER_RIGHT_INSET = 357;
// Status filter bottom offset.
const STATUS_FILTER_BOTTOM_OFFSET = 90;
// Status filter position change per message row.
const STATUS_FILTER_ROW_HEIGHT = 42;
// Status filter bottom margin.
const STATUS_FILTER_BOTTOM_MARGIN = 33;
// Status filter heading top inset.
const STATUS_FILTER_HEADING_TOP = 16;
// Status filter heading width.
const STATUS_FILTER_HEADING_WIDTH = 131;
// Status filter checkbox left inset.
const STATUS_FILTER_CHECK_LEFT = 114;
// Status filter checkbox vertical inset.
const STATUS_FILTER_CHECK_TOP_INSET = 2;
// Status filter checkbox width and height.
const STATUS_FILTER_CHECK_SIZE = 16;
// Status filter row label left inset.
const STATUS_FILTER_LABEL_LEFT = 16;
// Status filter row label width.
const STATUS_FILTER_LABEL_WIDTH = 93;
// Gain filter row top.
const STATUS_FILTER_GAIN_Y = 46;
// Fight filter row top.
const STATUS_FILTER_FIGHT_Y = 67;
// Status filter row top.
const STATUS_FILTER_STATUS_Y = 87;
// Party filter row top.
const STATUS_FILTER_PARTY_Y = 107;
// Game filter row top.
const STATUS_FILTER_GAME_Y = 128;
// Whisper route prefix length.
const WHISPER_NAME_PREFIX_LENGTH = 13;
// Status filter route prefix length.
const STATUS_FILTER_PREFIX_LENGTH = 14;
// Number of status row settings.
const STATUS_ROW_CYCLE = 6;
// Number of chat row settings.
const CHAT_ROW_CYCLE = 7;

/*
================
ChatScroll

The linked scroll owner of the chat and status panels (hud/scroll.ts).
================
*/
interface ChatScroll {
	offset(): number;
	geometry( value: { range: number; travel: number; bounds: UiRect; } ): void;
	followTail(): void;
}

/*
================
ChatHudDeps
================
*/
export interface ChatHudDeps {
	sendGameplay: ( command: GameplayCommand ) => void;
	draw: ReturnType<typeof createHudDraw>;
	skin: InterfaceSkin;
	v1696Resources: ReturnType<typeof createV1696Resources>;
	text: {
		quads( value: string, rect: UiRect, clip: UiRect, color: UiQuad["color"], style?: GlyphStyle ): UiQuad[];
		run( value: string, fontStyle?: number, fontIndex?: number ): { width: number; };
		extentHeight( index?: number, style?: number ): number;
		height(): number;
	};
	hudCopy: ( key: string ) => string;
	experimental: {
		state(): {
			saved: {
				noticeLinks: boolean;
				eventChatTab: boolean;
				pvpQueue?: boolean;
				chatTimestamps: boolean;
				chatAutoTranslate?: boolean;
				chatTranslateLanguage?: ChatTranslateLanguage;
			};
		};
	};
	chatTranslate?: {
		revision(): number;
		sync(
			lines: readonly ChatLine[],
			enabled: boolean,
			targetLanguage: ChatTranslateLanguage
		): ReadonlyMap<number, ChatLineTranslation> | undefined;
		toggleOriginal( sequence: number ): boolean;
	};
	chatLinkHud: { labels( editor: string ): readonly string[]; };
	chatLinksOn(): boolean;
	chatScroll: ChatScroll;
	statusScroll: ChatScroll;
	chatLayoutCache: ReturnType<typeof createRetainedLayout<ReturnType<typeof chatLayout>>>;
	statusLayoutCache: ReturnType<typeof createRetainedLayout<ReturnType<typeof systemMessageLayout>>>;
	chatWrapCache: Map<string, readonly string[]>;
	hudMessages: {
		step(
			now: number,
			tips: readonly MessageTip[],
			level: number,
			country: number | undefined,
			notices: readonly SystemNotice[],
			copy: ( key: string ) => string,
			guides?: boolean,
			filters?: ReadonlySet<string>
		): readonly { value: string; colorArgb: number; }[];
	};
	regionBanner: ReturnType<typeof createRegionBanner>;
	beginWhisper( name: string ): void;
	ROOT: string;
}

/*
================
chatTitleFormats

The shown title format by character name for the chat lines
(#3502): every player in view wearing a title, after the
own/other title options (overhead-layout.ts visibleTitleFormat).
A sender out of view is absent and prints the plain name, as
natively - the native chat viewer resolves the speaker it knows.
================
*/
function chatTitleFormats( view: HudView ): ReadonlyMap<string, string> {
	const formats = new Map<string, string>();
	const localGid = view.game?.localGid;
	for ( const entity of view.next?.entities ?? [] ) {
		if ( entity.kind !== "player" ) continue;
		const format = visibleTitleFormat( entity, localGid, view.options );
		const name = entity.name || (entity.gid === localGid ? view.character?.name ?? "" : "");
		if ( format && name ) formats.set( name, format );
	}
	return formats;
}

/*
================
createChatHud
================
*/
export function createChatHud( deps: ChatHudDeps ) {
	const reportViews = createEventViews();
	let chatHidden = false, whispersOpen = false, statusFilterOpen = false;
	let modeOpen = false, selectedPlayer = "";
	// The mode button's top this frame; the list opens above it.
	let modeTop = -1;
	const statusFilters = new Set<string>( [ "gain", "fight", "status", "party", "game" ] );
	let chatRows = INITIAL_VISIBLE_ROWS, statusRows = INITIAL_VISIBLE_ROWS, chatPage = 0;
	// The blocks and controls the two strips drew last: their own frames
	// and hit areas, which a wheel turn over the strips must not read as
	// a window above them (#5165).
	let chatWheelBlocks: readonly UiRect[] = [], statusWheelBlocks: readonly UiRect[] = [];
	let chatWheelControls: readonly UiControl[] = [], statusWheelControls: readonly UiControl[] = [];
	// The newest chat line's sequence this pane has drawn (followOpenTab).
	let chatSeen = 0;
	const state = {
		get chatHidden() {
			return chatHidden;
		},
		set chatHidden( value: boolean ) {
			chatHidden = value;
		},
		get whispersOpen() {
			return whispersOpen;
		},
		set whispersOpen( value: boolean ) {
			whispersOpen = value;
		},
		get statusFilterOpen() {
			return statusFilterOpen;
		},
		set statusFilterOpen( value: boolean ) {
			statusFilterOpen = value;
		},
		get chatRows() {
			return chatRows;
		},
		set chatRows( value: number ) {
			chatRows = value;
		},
		get statusRows() {
			return statusRows;
		},
		set statusRows( value: number ) {
			statusRows = value;
		},
		get chatPage() {
			return chatPage;
		},
		set chatPage( value: number ) {
			chatPage = value;
		}
	};
	const { rect, authoredImage } = deps.draw;
	const {
		text,
		hudCopy,
		experimental,
		chatLinkHud,
		chatLinksOn,
		chatScroll,
		statusScroll,
		chatLayoutCache,
		statusLayoutCache,
		chatWrapCache,
		hudMessages,
		regionBanner,
		ROOT
	} = deps;

	/*
	================
	followOpenTab

	A line that arrives for the open tab brings the pane back to its newest
	row, as the native list does on every insertion (53A150 -> 524FDC ->
	523B70 -> 544E00 moves the scrollbar to its end; OpenVSRO
	CIFChatViewer.cpp 1143-1148). A line only another tab shows leaves
	the scrollback where the reader put it (#6225).
	================
	*/
	function followOpenTab(
		lines: readonly ChatLine[],
		tab: number,
		eventTab: boolean,
		academyTab: boolean,
		pvpTab: boolean
	) {
		const newest = lines.at( -1 )?.sequence ?? 0;
		const seen = chatSeen;
		chatSeen = newest;
		// A fresh log (relog, replayed history) restarts the sequence.
		if ( newest <= seen ) return;
		const open = chatActiveTab( tab, eventTab, academyTab, pvpTab );
		const arrived = lines.filter( line => (line.sequence ?? 0) > seen );
		if (
			arrived.some( line =>
				chatTabShows(
					line.channel,
					open,
					eventTab,
					!!line.event,
					!!line.everyTab,
					academyTab,
					pvpTab,
					!!line.queueInvite
				)
			)
		) {
			chatScroll.followTail();
		}
	}

	/*
	================
	drawChat
	================
	*/
	function drawChat( drawFrame: UiAuthoredFrame, view: HudView ) {
		const {
			game,
			compact,
			layoutResourcesRevision,
			chatText,
			chatTab,
			caretVisible,
			composing,
			selection,
			underbarScale,
			underbarHeight
		} = view;
		const hudData = view.hudData!;
		// Port-only, not native (v1.696 interface, #5118): use the later art only after admission.
		const later = deps.skin.v1696() ? deps.v1696Resources.hud()?.layouts.ifchatviewer : undefined;
		const modeButton = later?.GDR_CHAT_MODE_BTN?.texture;
		selectedPlayer = view.target?.kind === "player" ? view.target.name : "";
		const academyTab = deps.skin.v1696(),
			pvpTab = game?.pvpQueue === true && experimental.state().saved.pvpQueue === true;
		followOpenTab( game?.chat?.lines ?? [], chatTab, experimental.state().saved.eventChatTab, academyTab, pvpTab );
		const { w, h, hover, pressed, focus, quads, controls, blocks, paths, resources } = drawFrame;
		const lines = game?.chat?.lines ?? [],
			key: unknown[] = [
				hudData,
				layoutResourcesRevision,
				w,
				h,
				view.chatRows,
				compact?.bottom ?? underbarHeight,
				chatTab,
				chatText,
				hover,
				pressed,
				chatScroll.offset(),
				chatHidden,
				caretVisible,
				focus === "chat-text",
				selection[0] ?? 0,
				selection[1] ?? 0,
				composing
			];
		key.push( later, modeButton );
		key.push( experimental.state().saved.noticeLinks );
		key.push( experimental.state().saved.eventChatTab );
		key.push( academyTab, pvpTab );
		// Port-only (#3358): the contributor roster retags lines.
		key.push( ...(game?.contributorTitles ?? []) );
		// The titled senders in view retitle lines (#3502).
		const titleFormats = chatTitleFormats( view );
		for ( const [name, format] of titleFormats ) key.push( name, format );
		// Port-only (staff-roster.ts): a grant or role edit retags lines.
		for ( const entry of game?.staffRoster ?? [] ) key.push( entry.name, entry.tag, entry.chatColor );
		// Port-only item links: the row and the input's labels change the layout.
		key.push( chatLinksOn() );
		key.push( ...chatLinkHud.labels( "chat-text" ) );
		const translateOn = experimental.state().saved.chatAutoTranslate === true;
		const translateLang = experimental.state().saved.chatTranslateLanguage ?? CHAT_TRANSLATE_LANGUAGE_DEFAULT;
		const translations = deps.chatTranslate?.sync( lines, translateOn, translateLang );
		key.push( translateOn, translateLang, deps.chatTranslate?.revision() ?? 0 );
		const now = Date.now();
		let live = false;
		for ( const line of lines ) {
			const progress = line.eventCall?.progress;
			if ( progress ) {
				live = true;
				key.push(
					progress.expires,
					progress.expires > now ? Math.ceil( (progress.expires - now) / EVENT_SECOND ) : 0
				);
			}
			key.push(
				line.eventCall?.registration,
				line.sequence,
				line.channel,
				line.name,
				line.gid,
				line.text,
				line.outgoing,
				line.notice?.name,
				line.notice?.item,
				line.links
			);
		}
		const output = chatLayoutCache.read(
			key,
			() =>
				chatLayout( {
					chatTimestamps: experimental.state().saved.chatTimestamps,
					translations,
					contributorTitles: game?.contributorTitles,
					staffRoster: game?.staffRoster,
					titleFormats,
					noticeLinks: experimental.state().saved.noticeLinks,
					chatItemLinks: chatLinksOn(),
					inputLabels: chatLinkHud.labels( "chat-text" ),
					eventTab: experimental.state().saved.eventChatTab,
					pvpTab,
					academyTab,
					compact: compact ?
						{
							bottom: compact.bottom,
							maxRows: compact.chatCapacity
						} :
						underbarScale < 1 ?
						// The chat bottom rides the scaled underbar; this compact
						// branch only re-anchors it, the width stays the native
						// 399 whenever the window holds it.
						{ bottom: underbarHeight, maxRows: SCALED_CHAT_MAX_ROWS } :
						undefined,
					bottom: underbarHeight,
					layout: later ?? hudData.chat,
					modeButton,
					width: w,
					height: h,
					rows: view.chatRows,
					tab: chatTab,
					input: chatText,
					lines: live ? liveEventLines( lines, now ) : lines,
					welcome: hudCopy( "UIIT_STT_STARTING_MSG" ),
					copy: hudCopy,
					size: resources.size,
					text: ( value, r, c, color, style ) => text.quads( value, r, c, color, style ),
					hover,
					pressed,
					offset: chatScroll.offset(),
					hidden: chatHidden,
					measure: ( value, style ) => text.run( value, style?.fontStyle ?? 0 ).width,
					wrapCache: chatWrapCache,
					editState: {
						caretVisible,
						caretHeight: text.height() + CHAT_CARET_EXTRA_HEIGHT,
						focused: focus === "chat-text",
						start: selection[0] ?? 0,
						end: selection[1] ?? 0,
						composing
					}
				} )
		);
		if ( live ) {
			const eventTab = experimental.state().saved.eventChatTab;
			const active = chatActiveTab( chatTab, eventTab, academyTab, pvpTab );
			const shown = chatTabShows( NOTICE_CHANNEL, active, eventTab, false, false, academyTab, pvpTab );
			for ( const command of reportViews( output.controls, lines, now, chatHidden, shown ) ) {
				deps.sendGameplay( command );
			}
		}
		chatScroll.geometry( output.scrolling );
		chatWheelBlocks = output.blocks;
		chatWheelControls = output.controls;
		quads.push( ...output.quads );
		paths.push( ...output.paths );
		controls.push( ...output.controls );
		blocks.push( ...output.blocks );
		for ( const control of output.controls ) if ( control.id === "chat-mode" ) modeTop = control.rect[1];
	}
	/*
	================
	drawStatus
	================
	*/
	function drawStatus(
		drawFrame: UiAuthoredFrame,
		view: HudView,
		lines: readonly { value: string; colorArgb: number; }[]
	) {
		const { compact, layoutResourcesRevision, options } = view;
		const hudData = view.hudData!;
		const { w, h, hover, pressed, quads, controls, blocks, paths, resources } = drawFrame;
		const output = statusLayoutCache.read(
			[
				hudData,
				layoutResourcesRevision,
				w,
				h,
				compact?.top,
				statusRows,
				hover,
				pressed,
				statusScroll.offset(),
				!!compact || statusFilterOpen || !options.hideSystemMessages,
				...lines.flatMap( row => [ row.value, row.colorArgb ] )
			],
			() =>
				systemMessageLayout(
					hudData.status,
					w,
					compact ? compact.top + COMPACT_STATUS_TOP_OFFSET : h,
					compact ? Math.min( statusRows, 1 ) : statusRows,
					lines,
					resources.size,
					( value, r, c, color ) =>
						text.quads( value, r, c, color, {
							fontIndex: 0,
							fontStyle: 0,
							hAlign: 0,
							vAlign: 0
						} ),
					hover,
					pressed,
					statusScroll.offset(),
					value => text.run( value ).width,
					!!compact || statusFilterOpen || !options.hideSystemMessages,
					compact ? { width: Math.min( COMPACT_STATUS_MAX_WIDTH, w - COMPACT_STATUS_SIDE_INSET ) } : {}
				)
		);
		statusScroll.geometry( output.scrolling );
		statusWheelBlocks = output.blocks;
		statusWheelControls = output.controls;
		quads.push( ...output.quads );
		paths.push( ...output.paths );
		controls.push( ...output.controls );
		blocks.push( ...output.blocks );
	}
	/*
	================
	drawMessages
	================
	*/
	function drawMessages( drawFrame: UiAuthoredFrame, view: HudView ) {
		const { game, compact, character, options, now, regionReady, transientBanners: drawTransientBanners } = view;
		const hudData = view.hudData!;
		const { w, h, quads, paths } = drawFrame;
		if ( !compact ) drawTransientBanners();
		const regionArt = hudData.root.GDR_REGION_INFO_VIEW;
		if ( regionArt?.texture ) paths.push( regionArt.texture );
		const banner = regionBanner.value();
		if ( banner && regionReady ) {
			quads.push(
				...regionBannerQuads(
					banner,
					regionBanner.alpha(),
					w,
					h,
					text.quads,
					text.extentHeight( REGION_FONT_INDEX ),
					regionArt
				)
			);
		}
		const lines = hudMessages.step(
			now,
			hudData.tips,
			game?.progression?.level ?? character?.level ?? 1,
			game?.guide?.country,
			game?.notices ?? [],
			hudCopy,
			options.guide,
			statusFilters
		);
		if ( !compact || compact.overlay === "status" ) drawStatus( drawFrame, view, lines );
	}
	/*
	================
	draw
	================
	*/
	function draw( drawFrame: UiAuthoredFrame, view: HudView ) {
		const { hudData, panel, compact } = view;
		// The chat is part of the native HUD a fine pointer keeps, so it
		// stays drawn under the scaled underbar. In the touch layout it
		// stays behind the "chat" overlay, exactly as before #2406:
		// showing it without the overlay would be a product change,
		// not a degradation of the native layout.
		modeTop = -1;
		if ( hudData && panel !== "Chat" && (!compact || compact.overlay === "chat") ) drawChat( drawFrame, view );
		if ( hudData ) drawMessages( drawFrame, view );
	}

	/*
	================
	drawWhispers
	================
	*/
	function drawWhispers( drawFrame: UiAuthoredFrame, view: HudView ) {
		const { game, compact, underbarHeight, chatStrip } = view;
		const hudData = view.hudData!;
		const { h, full, white, quads, controls, blocks } = drawFrame;
		const wx = 0,
			wy = compact ?
				Math.max( COMPACT_POPUP_MIN_TOP, compact.top - COMPACT_POPUP_TOP_OFFSET ) :
				h - underbarHeight - chatStrip,
			node = hudData.chat.GDR_WHISPERLIST!;
		authoredImage( drawFrame, node, wx, wy );
		const r = authoredRect( node, wx, wy );
		blocks.push( r );
		quads.push(
			...text.quads(
				hudCopy( "UIIT_CTL_WHISPER_LIST" ),
				[ r[0], r[1] + WHISPER_HEADING_TOP, r[RECT_WIDTH], CHAT_ROW_HEIGHT ],
				full,
				white,
				{
					hAlign: 1
				}
			)
		);
		const names = [
			...new Set(
				(game?.chat?.lines ?? []).filter( line => line.channel === WHISPER_CHANNEL && line.name ).map( line =>
					line.name!
				)
			)
		].slice( -WHISPER_MAX_NAMES );
		names.forEach( ( name, i ) => {
			const row: UiRect = [
				r[0] + POPUP_TEXT_LEFT,
				r[1] + WHISPER_FIRST_ROW_TOP + i * CHAT_ROW_HEIGHT,
				WHISPER_ROW_WIDTH,
				CHAT_ROW_HEIGHT
			];
			quads.push( ...text.quads( name, row, r, white ) );
			controls.push( { id: "whisper-name:" + name, label: name, rect: row, kind: "button" } );
		} );
	}
	/*
	================
	drawStatusFilter
	================
	*/
	function drawStatusFilter( drawFrame: UiAuthoredFrame, view: HudView ) {
		const { compact } = view;
		const hudData = view.hudData!;
		const { w, h, white, paths, quads, controls, blocks, resources } = drawFrame;
		const sx = w - STATUS_FILTER_RIGHT_INSET,
			sy = compact ?
				Math.max( COMPACT_POPUP_MIN_TOP, compact.top - COMPACT_POPUP_TOP_OFFSET ) :
				h - STATUS_FILTER_BOTTOM_OFFSET - (statusRows * STATUS_FILTER_ROW_HEIGHT + STATUS_FILTER_BOTTOM_MARGIN),
			node = hudData.status.GDR_SYETEM_MESSAGE_OPTBOARD!,
			r = authoredRect( node, sx, sy );
		authoredImage( drawFrame, node, sx, sy );
		blocks.push( r );
		quads.push(
			...text.quads(
				hudCopy( "UIIT_PAG_CHATTING_SYS_MSG_FILTER" ),
				[
					r[0] + POPUP_TEXT_LEFT,
					r[1] + STATUS_FILTER_HEADING_TOP,
					STATUS_FILTER_HEADING_WIDTH,
					CHAT_ROW_HEIGHT
				],
				r,
				white
			)
		);
		const keys = [ "GAIN", "BATTLE", "STATE", "PARTY", "GAME_SYS" ],
			categories = [ "gain", "fight", "status", "party", "game" ],
			ys = [
				STATUS_FILTER_GAIN_Y,
				STATUS_FILTER_FIGHT_Y,
				STATUS_FILTER_STATUS_Y,
				STATUS_FILTER_PARTY_Y,
				STATUS_FILTER_GAME_Y
			];
		categories.forEach( ( category, i ) => {
			const ty = r[1] + ys[i]!,
				check: UiRect = [
					r[0] + STATUS_FILTER_CHECK_LEFT,
					ty - STATUS_FILTER_CHECK_TOP_INSET,
					STATUS_FILTER_CHECK_SIZE,
					STATUS_FILTER_CHECK_SIZE
				],
				path = tickBoxArt( "check", statusFilters.has( category ) );
			paths.push( path );
			if ( resources.has( path ) ) rect( drawFrame, check, white, path );
			quads.push(
				...text.quads(
					hudCopy( "UIIT_STT_CHATTING_" + keys[i] + "_MSG" ),
					[ r[0] + STATUS_FILTER_LABEL_LEFT, ty, STATUS_FILTER_LABEL_WIDTH, CHAT_ROW_HEIGHT ],
					r,
					white
				)
			);
			controls.push( {
				id: "status-filter:" + category,
				label: hudCopy( "UIIT_STT_CHATTING_" + keys[i] + "_MSG" ),
				rect: check,
				kind: "button",
				selected: statusFilters.has( category )
			} );
		} );
	}
	/*
	================
	drawMode
	================
	*/
	function drawMode( drawFrame: UiAuthoredFrame, view: HudView ) {
		const layout = deps.v1696Resources.hud()?.layouts.ifchatviewer;
		if ( !deps.skin.v1696() || !layout || !modeOpen || modeTop < 0 ) return;
		const { full, white, controls, blocks, quads, paths } = drawFrame;
		// Port-only, not native (v1.696 interface, #5118): the open position is
		// inferred, above the mode button wherever the chat input sits.
		const height = MODE_ROWS.length * MODE_ROW_HEIGHT + MODE_EDGE_HEIGHT * 2;
		const box: UiRect = [ MODE_X, modeTop - height, MODE_WIDTH, height ];
		const upper = layout.GDR_CHAT_MODE_BG_UP,
			middle = layout.GDR_CHAT_MODE_BG_MID,
			lower = layout.GDR_CHAT_MODE_BG_DOWN;
		quads.push( { rect: box, color: MODE_BODY, texture: "", uv: [ 0, 0, 1, 1 ], clip: full } );
		if ( upper && middle && lower ) {
			paths.push( upper.texture, middle.texture, lower.texture );
			rect( drawFrame, [ box[0], box[1], box[2], MODE_EDGE_HEIGHT ], white, upper.texture, upper.uv );
			rect(
				drawFrame,
				[ box[0], box[1] + MODE_EDGE_HEIGHT, box[2], height - MODE_EDGE_HEIGHT * 2 ],
				white,
				middle.texture,
				middle.uv
			);
			rect(
				drawFrame,
				[ box[0], box[1] + height - MODE_EDGE_HEIGHT, box[2], MODE_EDGE_HEIGHT ],
				white,
				lower.texture,
				lower.uv
			);
		}
		blocks.push( box );
		for ( let i = 0; i < MODE_ROWS.length; i++ ) {
			const [key, fallback] = MODE_ROWS[i]!;
			const label = deps.skin.text( key, fallback );
			const row: UiRect = [ box[0], box[1] + MODE_EDGE_HEIGHT + i * MODE_ROW_HEIGHT, box[2], MODE_ROW_HEIGHT ];
			const disabled = i !== MODE_WHISPER_ROW;
			controls.push( { id: "chat-mode-row:" + i, label, kind: "button", rect: row, disabled } );
			quads.push( ...text.quads( label, row, full, disabled ? [ .5, .5, .5, 1 ] : white ) );
		}
	}
	/*
	================
	drawPopups
	================
	*/
	function drawPopups( drawFrame: UiAuthoredFrame, view: HudView ) {
		const { hudData, compact } = view;
		if ( hudData && (!compact || compact.overlay === "chat") ) drawMode( drawFrame, view );
		if ( hudData && whispersOpen && (!compact || compact.overlay === "chat") ) drawWhispers( drawFrame, view );
		if ( hudData && statusFilterOpen && (!compact || compact.overlay === "status") ) {
			drawStatusFilter( drawFrame, view );
		}
	}
	/*
	================
	activate
	================
	*/
	function activate( id: string, controls: readonly UiControl[] ): HudActivation {
		if ( id === "chat-mode" ) modeOpen = !modeOpen;
		else if ( id === "chat-mode-row:6" ) {
			modeOpen = false;
			// Port-only, not native (v1.696 interface, #5118): the row writes the
			// "$" whisper prefix, then a selected player's name (0x9d0d50, 0x9d113d);
			// an empty name leaves the bare prefix in the input.
			deps.beginWhisper( selectedPlayer );
		} else if ( id === "chat-hide" ) {
			chatHidden = !chatHidden;
			modeOpen = false;
		} else if ( id === "chat-whispers" ) whispersOpen = !whispersOpen;
		else if ( id.startsWith( "whisper-name:" ) ) {
			deps.beginWhisper( id.slice( WHISPER_NAME_PREFIX_LENGTH ) );
		} else if ( id.startsWith( CHAT_TRANSLATE_CONTROL_PREFIX ) ) {
			const seq = Number( id.slice( CHAT_TRANSLATE_CONTROL_PREFIX.length ) );
			if ( Number.isInteger( seq ) && deps.chatTranslate?.toggleOriginal( seq ) ) return ACTIVATION_DIRTY;
			return ACTIVATION_NONE;
		} else if ( id.startsWith( "chat-line:" ) || id.startsWith( "notice-name:" ) ) {
			// A named line, or a notice's linked player (port-only, notice-links.ts).
			const recipient = controls.find( control => control.id === id && !control.disabled )?.whisperTarget;
			if ( recipient ) deps.beginWhisper( recipient );
		} else if ( id === "status-filter" ) statusFilterOpen = !statusFilterOpen;
		else if ( id.startsWith( "status-filter:" ) ) {
			const key = id.slice( STATUS_FILTER_PREFIX_LENGTH );
			if ( statusFilters.has( key ) ) statusFilters.delete( key );
			else statusFilters.add( key );
		} else if ( id === "status-size" ) statusRows = statusRows % STATUS_ROW_CYCLE + 1;
		else if ( id === "chat-size" ) chatRows = (chatRows + 1) % CHAT_ROW_CYCLE;
		else if ( id === "chat-older" ) chatPage++;
		else if ( id === "chat-newer" ) chatPage = Math.max( 0, chatPage - 1 );
		else return ACTIVATION_NONE;
		return ACTIVATION_DIRTY;
	}
	/*
	================
	chatState
	================
	*/
	function chatState() {
		return state;
	}
	/*
	================
	stripBlock

	Whether a drawn block is one of the strips' own frames.
	================
	*/
	function stripBlock( block: UiRect ) {
		return chatWheelBlocks.includes( block ) || statusWheelBlocks.includes( block );
	}
	/*
	================
	stripControl

	Whether a drawn control is one of the strips' own hit areas.
	================
	*/
	function stripControl( control: UiControl ) {
		return chatWheelControls.includes( control ) || statusWheelControls.includes( control );
	}
	/*
	================
	reset

	A character change shows both panes again at their first sizes, with no
	popup open.
	================
	*/
	function reset() {
		chatHidden = whispersOpen = statusFilterOpen = false;
		chatRows = statusRows = INITIAL_VISIBLE_ROWS;
	}
	return { draw, drawPopups, activate, reset, state: chatState, stripBlock, stripControl };
}
