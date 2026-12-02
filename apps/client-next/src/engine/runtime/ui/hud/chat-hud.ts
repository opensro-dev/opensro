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
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { GlyphStyle } from "@/engine/foundation/rendering/ui-glyphs";
import { authoredRect } from "@/engine/foundation/ui/authored-layout";
import { chatLayout } from "@/engine/foundation/ui/chat-layout";
import type { createRetainedLayout } from "@/engine/foundation/ui/retained-layout";
import type { MessageTip } from "@/engine/foundation/ui/message-tips";
import type { SystemNotice } from "@/engine/foundation/gameplay/system-notices";
import { systemMessageLayout } from "@/engine/foundation/ui/system-message-layout";
import { regionBannerQuads } from "@/engine/foundation/ui/region-banner";
import type { createRegionBanner } from "./region-banner";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { createHudDraw } from "./hud-draw";
import type { HudView } from "./hud-view";

/*
================
ChatScroll

The linked scroll owner of the chat and status panels (hud/scroll.ts).
================
*/
interface ChatScroll {
	offset(): number;
	geometry( value: { range: number; travel: number; bounds: UiRect; } ): void;
}

/*
================
ChatHudDeps
================
*/
export interface ChatHudDeps {
	draw: ReturnType<typeof createHudDraw>;
	text: {
		quads( value: string, rect: UiRect, clip: UiRect, color: UiQuad["color"], style?: GlyphStyle ): UiQuad[];
		run( value: string, fontStyle?: number, fontIndex?: number ): { width: number; };
		extentHeight( index?: number, style?: number ): number;
		height(): number;
	};
	hudCopy: ( key: string ) => string;
	experimental: { state(): { saved: { noticeLinks: boolean; eventChatTab: boolean; chatTimestamps: boolean; }; }; };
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
	statusFilters: ReadonlySet<string>;
	ROOT: string;
}

/*
================
createChatHud
================
*/
export function createChatHud( deps: ChatHudDeps ) {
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
		statusFilters,
		ROOT
	} = deps;

	/*
	================
	draw
	================
	*/
	function draw( drawFrame: UiAuthoredFrame, view: HudView ) {
		const {
			hudData,
			game,
			compact,
			character,
			panel,
			options,
			now,
			layoutResourcesRevision,
			chatText,
			chatTab,
			chatRows,
			chatHidden,
			caretVisible,
			composing,
			selection,
			statusRows,
			statusFilterOpen,
			underbarScale,
			underbarHeight,
			regionReady,
			transientBanners: drawTransientBanners
		} = view;
		const { w, h, hover, pressed, focus, quads, controls, blocks, paths, resources } = drawFrame;
		// The chat is part of the native HUD a fine pointer keeps, so it
		// stays drawn under the scaled underbar. In the touch layout it
		// stays behind the "chat" overlay, exactly as before #2406:
		// showing it without the overlay would be a product change,
		// not a degradation of the native layout.
		if ( hudData && panel !== "Chat" && (!compact || compact.overlay === "chat") ) {
			const lines = game?.chat?.lines ?? [],
				key: unknown[] = [
					hudData,
					layoutResourcesRevision,
					w,
					h,
					chatRows,
					compact?.bottom,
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
			key.push( experimental.state().saved.noticeLinks );
			key.push( experimental.state().saved.eventChatTab );
			// Port-only (#3358): the contributor roster retags lines.
			key.push( ...(game?.contributorTitles ?? []) );
			// Port-only (staff-roster.ts): a grant or role edit retags lines.
			for ( const entry of game?.staffRoster ?? [] ) key.push( entry.name, entry.tag, entry.chatColor );
			// Port-only item links: the row and the input's labels change the layout.
			key.push( chatLinksOn() );
			key.push( ...chatLinkHud.labels( "chat-text" ) );
			for ( const line of lines ) {
				key.push(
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
						contributorTitles: game?.contributorTitles,
						staffRoster: game?.staffRoster,
						noticeLinks: experimental.state().saved.noticeLinks,
						chatItemLinks: chatLinksOn(),
						inputLabels: chatLinkHud.labels( "chat-text" ),
						eventTab: experimental.state().saved.eventChatTab,
						compact: compact ?
							{
								bottom: compact.bottom,
								maxRows: Math.max( 1, Math.floor( (h - compact.bottom - 100) / 56 ) )
							} :
							underbarScale < 1 ?
							// The chat bottom rides the scaled underbar; this compact
							// branch only re-anchors it, the width stays the native
							// 399 whenever the window holds it.
							{ bottom: underbarHeight, maxRows: 6 } :
							undefined,
						layout: hudData.chat,
						width: w,
						height: h,
						rows: chatRows,
						tab: chatTab,
						input: chatText,
						lines,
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
							caretHeight: text.height() + 2,
							focused: focus === "chat-text",
							start: selection[0] ?? 0,
							end: selection[1] ?? 0,
							composing
						}
					} )
			);
			chatScroll.geometry( output.scrolling );
			quads.push( ...output.quads );
			paths.push( ...output.paths );
			controls.push( ...output.controls );
			blocks.push( ...output.blocks );
		}
		if ( hudData ) {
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
						text.extentHeight( 4 ),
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
			if ( !compact || compact.overlay === "status" ) {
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
							compact ? compact.top + 90 : h,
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
							compact ? { width: Math.min( 353, w - 8 ) } : {}
						)
				);
				statusScroll.geometry( output.scrolling );
				quads.push( ...output.quads );
				paths.push( ...output.paths );
				controls.push( ...output.controls );
				blocks.push( ...output.blocks );
			}
		}
	}

	/*
	================
	drawPopups
	================
	*/
	function drawPopups( drawFrame: UiAuthoredFrame, view: HudView ) {
		const { hudData, game, compact, whispersOpen, statusFilterOpen, statusRows, underbarHeight, chatStrip } = view;
		const { w, h, full, white, paths, quads, controls, blocks, resources } = drawFrame;
		if ( hudData && whispersOpen && (!compact || compact.overlay === "chat") ) {
			const wx = 0,
				wy = compact ?
					Math.max( 80, compact.top - 200 ) :
					h - underbarHeight - chatStrip,
				node = hudData.chat.GDR_WHISPERLIST!;
			authoredImage( drawFrame, node, wx, wy );
			const r = authoredRect( node, wx, wy );
			blocks.push( r );
			quads.push(
				...text.quads( hudCopy( "UIIT_CTL_WHISPER_LIST" ), [ r[0], r[1] + 7, r[2], 14 ], full, white, {
					hAlign: 1
				} )
			);
			const names = [
				...new Set(
					(game?.chat?.lines ?? []).filter( line => line.channel === 2 && line.name ).map( line =>
						line.name!
					)
				)
			].slice( -6 );
			names.forEach( ( name, i ) => {
				const row: UiRect = [ r[0] + 8, r[1] + 38 + i * 14, 110, 14 ];
				quads.push( ...text.quads( name, row, r, white ) );
				controls.push( { id: "whisper-name:" + name, label: name, rect: row, kind: "button" } );
			} );
		}
		if ( hudData && statusFilterOpen && (!compact || compact.overlay === "status") ) {
			const sx = w - 357,
				sy = compact ? Math.max( 80, compact.top - 200 ) : h - 90 - (statusRows * 42 + 33),
				node = hudData.status.GDR_SYETEM_MESSAGE_OPTBOARD!,
				r = authoredRect( node, sx, sy );
			authoredImage( drawFrame, node, sx, sy );
			blocks.push( r );
			quads.push(
				...text.quads(
					hudCopy( "UIIT_PAG_CHATTING_SYS_MSG_FILTER" ),
					[ r[0] + 8, r[1] + 16, 131, 14 ],
					r,
					white
				)
			);
			const keys = [ "GAIN", "BATTLE", "STATE", "PARTY", "GAME_SYS" ],
				categories = [ "gain", "fight", "status", "party", "game" ],
				ys = [ 46, 67, 87, 107, 128 ];
			categories.forEach( ( category, i ) => {
				const ty = r[1] + ys[i]!,
					check: UiRect = [ r[0] + 114, ty - 2, 16, 16 ],
					path = ROOT + "interface/ifcommon/com_checkbutton_" +
						(statusFilters.has( category ) ? "on" : "off") + ".png";
				paths.push( path );
				if ( resources.has( path ) ) rect( drawFrame, check, white, path );
				quads.push(
					...text.quads(
						hudCopy( "UIIT_STT_CHATTING_" + keys[i] + "_MSG" ),
						[ r[0] + 16, ty, 93, 14 ],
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
	}
	return { draw, drawPopups };
}
