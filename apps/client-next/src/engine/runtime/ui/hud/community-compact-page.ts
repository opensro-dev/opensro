/*
===========================================================================

community-compact-page.ts - the compact community page's shell

The compact (three- or six-column) community page: its frame and tab bar,
the guild, friends and message tabs, and the union, hostility and war-score
pages, reflowed to the small screen. Glyph metrics stay native; the desktop
resource layouts are untouched. The tab bodies live in
community-compact-guild-tab.ts, community-compact-friends.ts and
letter-hud.ts; ui.ts lends the page's drawing primitives and keeps the
state, and the clamped page number, friend selection and offset go back.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { WAR_UNLIMITED, warScoreLimits } from "@/engine/foundation/gameplay/guild-war";
import type { GuildMember, GuildWar, SocialState } from "@/engine/foundation/gameplay/social";
import { guildSelf } from "@/engine/foundation/gameplay/social-roster";
import {
	allianceButtons,
	allianceGuildCountText,
	allianceLeader,
	allianceMemberCountText
} from "@/engine/foundation/ui/alliance-guild";
import type { AuthoredControl, AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type { CloseControlId, HudData, UiAuthoredFrame } from "../frame/frame-contract";
import { drawCompactFriends } from "./community-compact-friends";
import { drawCompactGuildTab, type CompactGuildGrantRow } from "./community-compact-guild-tab";
import type { LetterHudCompact } from "./letter-hud";
import type { LetterHudPaint } from "./letter-windows";

type Color = UiQuad["color"];
type AllianceRow = NonNullable<SocialState["alliances"]>[number];
type RankedMember = GuildMember & { readonly rank: number; };
type FriendRow = {
	readonly jid: number;
	readonly name: string;
	readonly online: boolean;
	readonly modelRefId: number;
};

const ROOT = "Media/";
const NATIVE_WIDTH = 477;
const ROW_HEIGHT = 23;
const LINE_HEIGHT = 18;
const TAB_HEIGHT = 24;
const TAB_KEYS = [
	"UIIT_STT_GUILD_INFO",
	"UIIT_CTL_GUILD_RESPECT",
	"UIIT_CTL_WARSIT_WARSITUATION",
	"UIIT_CTL_FRIEND",
	"UIIT_STT_BLOCKMAN_BLOCK",
	"UIIT_STT_LETTER"
] as const;

/*
================
CompactPagePaint

The drawing steps ui.ts lends the compact page: a picture, a fill, a plain
button, the frame and its tab bar, an authored node and the guild notice
panel.
================
*/
export interface CompactPagePaint {
	image( r: UiRect, path: string, color?: Color ): void;
	rect( r: UiRect, color: Color ): void;
	button(
		id: string,
		caption: string,
		x: number,
		y: number,
		width?: number,
		disabled?: boolean,
		selected?: boolean,
		clientTop?: number
	): void;
	nativeFrame(
		node: AuthoredControl,
		px: number,
		py: number,
		caption: string,
		closeId: CloseControlId
	): void;
	nativeTab(
		id: string,
		caption: string,
		r: UiRect,
		selected: boolean,
		style: { family: string; disabled?: boolean; busy?: boolean; client?: UiRect; }
	): void;
	authoredImage( node: AuthoredControl, ox: number, oy: number, path?: string ): void;
	authoredButton(
		node: AuthoredControl,
		ox: number,
		oy: number,
		id: string,
		label: string,
		disabled?: boolean
	): void;
	noticePanel( x: number, y: number, width: number, height: number ): void;
}

/*
================
CompactWarView

The war state owner's reads and its reconcile, lent by ui.ts.
================
*/
export interface CompactWarView {
	relation(): number;
	reconcile( social: SocialState | undefined ): void;
	state(): {
		readonly selected: number;
		readonly offset: number;
		readonly contributionOffset: number;
	};
	order( rows: readonly GuildWar[] ): readonly GuildWar[];
	members( members: readonly GuildMember[] ): readonly RankedMember[];
}

/*
================
CompactLetterView

The letter page's compact draw, lent by ui.ts together with its edit
painter.
================
*/
export interface CompactLetterView {
	compactGuild(
		frame: UiAuthoredFrame,
		paint: LetterHudPaint,
		hudData: HudData,
		ctx: LetterHudCompact
	): void;
}

/*
================
CompactPageView

One frame of the compact page: the screen size, the active tab, the
windows, the social state, the kept page, selection and offset, the grant
and notice owners, the war, union and letter owners, and the text lookup.
================
*/
export interface CompactPageView {
	readonly width: number;
	readonly height: number;
	readonly guildTab: number;
	readonly hudData: HudData;
	readonly social: SocialState | undefined;
	readonly friends: readonly FriendRow[];
	readonly socialMember: number;
	readonly socialPage: number;
	readonly friendSelected: number;
	readonly friendOffset: number;
	readonly sort: number;
	readonly descending: boolean;
	readonly nameMode: number;
	readonly noticeOpen: boolean;
	readonly grantOpen: boolean;
	readonly grantRows: ( capacity: number ) => readonly CompactGuildGrantRow[];
	readonly grantCanScroll: ( delta: number ) => boolean;
	readonly grantRights: readonly number[];
	readonly authorityButton: number;
	readonly authorityLabel: ( master: boolean ) => string;
	readonly unionOrder: ( rows: readonly AllianceRow[] ) => readonly AllianceRow[];
	readonly war: CompactWarView;
	readonly letterHud: CompactLetterView;
	readonly letterPaint: LetterHudPaint;
	readonly copy: ( key: string ) => string;
}

/*
================
CompactPageResult

The clamped page number, friend selection and friend offset the page
returns to ui.ts.
================
*/
export interface CompactPageResult {
	readonly socialPage: number;
	readonly friendSelected: number;
	readonly friendOffset: number;
}

interface Geometry {
	readonly width: number;
	readonly columns: number;
	readonly height: number;
	readonly x: number;
	readonly y: number;
	readonly left: number;
	readonly inner: number;
	readonly top: number;
	readonly bottom: number;
}

interface Page {
	readonly frame: UiAuthoredFrame;
	readonly draw: CompactPagePaint;
	readonly view: CompactPageView;
	readonly social: SocialState | undefined;
	readonly guild: SocialState["guild"] | undefined;
	readonly self: GuildMember | undefined;
	readonly put: ( value: string, r: UiRect, color?: Color ) => void;
	readonly at: ( layout: AuthoredLayout, id: number ) => AuthoredControl;
	readonly command: ( node: AuthoredControl, r: UiRect, action: string, disabled?: boolean ) => void;
	readonly field: ( layout: AuthoredLayout, id: number, value: string, r: UiRect ) => void;
	readonly memberRow: ( id: string, label: string, r: UiRect, selected: boolean ) => void;
}

/*
================
drawUnionTab

The union tab's reflow: the leading and the selected guild's lines, the
union's guild list and its three commands.
================
*/
function drawUnionTab( page: Page, geometry: Geometry, contentTop: number ) {
	const { view, social } = page, { left, inner, bottom } = geometry, { copy } = view;
	const alliance = view.hudData.windows.ifallianceguild;
	if ( !alliance ) return;
	const leader = allianceLeader( social ),
		selected = social?.alliances?.find( row => row.id === view.socialMember ),
		armed = allianceButtons( social ),
		rows = view.unionOrder( social?.alliances ?? [] ),
		half = Math.floor( inner / 2 ),
		listX = left + half,
		count = Math.max( 1, Math.floor( (bottom - contentTop - 54) / ROW_HEIGHT ) );
	const fields: readonly (readonly [number, string])[] = [
		[ 22, leader?.name ?? "" ],
		[ 23, leader?.master ?? "" ],
		[ 24, allianceGuildCountText( rows.length ) ],
		[ 43, selected?.name ?? "" ],
		[ 64, selected ? String( selected.level ) : "" ],
		[ 44, selected?.master ?? "" ],
		[ 45, selected ? allianceMemberCountText( selected.flags, selected.level ) : "" ]
	];
	for ( const [i, [id, value]] of fields.entries() ) {
		page.field( alliance, id, String( value ), [ left, contentTop + i * 28, half - 6, 24 ] );
	}
	page.command( page.at( alliance, 63 ), [ listX, contentTop, half * .7 - 2, 24 ], "union-sort:name" );
	page.command( page.at( alliance, 64 ), [ listX + half * .7, contentTop, half * .3 - 2, 24 ], "union-sort:level" );
	for ( const [i, row] of rows.slice( 0, count ).entries() ) {
		const ry = contentTop + 26 + i * ROW_HEIGHT;
		page.memberRow(
			"social-member:" + row.id,
			row.name,
			[ listX, ry, half, ROW_HEIGHT ],
			row.id === view.socialMember
		);
		page.put( row.name, [ listX + 3, ry, half * .7 - 6, ROW_HEIGHT ] );
		page.put( String( row.level ), [ listX + half * .7, ry, half * .3, ROW_HEIGHT ] );
	}
	const commands: readonly (readonly [number, string, boolean])[] = [
		[ 81, "guild-union-invite", armed.invite ],
		[ 82, "guild-union-exit", armed.exit ],
		[ 83, "guild-union-expel", armed.expel ]
	];
	for ( const [i, [id, action, allowed]] of commands.entries() ) {
		page.command(
			page.at( alliance, id ),
			[ left + i * (inner / 3), bottom - 24, inner / 3 - 2, 24 ],
			action,
			!allowed
		);
	}
}

/*
================
drawWarTab

600120's hostile guild list and the authored war-score page share
selection. Unknown enemy details remain native unknown labels.
================
*/
function drawWarTab( page: Page, geometry: Geometry, contentTop: number, scores: boolean ) {
	const { view, frame, social, guild, self } = page, { left, inner, top, bottom } = geometry;
	const { copy, hudData } = view;
	const war = hudData.windows[scores ? "ifguildwar" : "ifhostileguild"];
	if ( !war ) return;
	view.war.reconcile( social );
	const state = view.war.state(),
		rows = view.war.order( social?.wars ?? [] ),
		selected = rows.find( row => row.id === state.selected ),
		count = scores ? 6 : 9,
		first = Math.min( state.offset, Math.max( 0, rows.length - count ) ),
		half = Math.floor( inner / 2 ),
		listWidth = half - 20,
		listY = scores ? top + 26 : contentTop + 26,
		pitch = Math.min( ROW_HEIGHT, Math.floor( (bottom - listY - (scores ? 98 : 28)) / count ) );
	page.command(
		page.at( war, scores ? 30 : 33 ),
		[ left, listY - 26, listWidth, 24 ],
		scores ? "war-sort" : "war-sort:33"
	);
	if ( !scores ) page.command( page.at( war, 34 ), [ left + half, listY - 26, half, 24 ], "war-sort:34" );
	for ( const [i, row] of rows.slice( first, first + count ).entries() ) {
		const r: UiRect = [ left, listY + i * pitch, listWidth, pitch ];
		page.memberRow( "war-select:" + row.id, row.name, r, row.id === state.selected );
		page.put( row.name, [ r[0] + 3, r[1], r[2] - 6, r[3] ] );
	}
	// Thumb travel is shared with the existing event owner (93 / 159 / 24).
	const scroll = chatScrollbar(
		"war-scroll",
		[ left + listWidth, listY + 16, 16, scores ? 93 : 159 ],
		rows.length,
		count,
		Math.max( 0, rows.length - count - first ),
		frame.resources.size,
		frame.full,
		frame.hover,
		frame.pressed
	);
	frame.paths.push( ...scroll.paths );
	frame.quads.push( ...scroll.quads );
	frame.controls.push( ...scroll.controls );
	if ( !scores ) {
		page.put( selected?.name ?? copy( page.at( war, 22 ).text ), [ left + half, listY, half, 24 ] );
		for ( const i of selected ? [ 0, 1 ] : [] ) {
			page.put( copy( "UIIT_CTL_GUILD_DONOTKNOW" ), [ left + half, listY + 26 + i * 24, half, 24 ] );
		}
		page.command(
			page.at( war, 51 ),
			[ left, bottom - 24, half - 2, 24 ],
			"war-declare",
			self?.grade !== 0
		);
		page.command(
			page.at( war, 52 ),
			[ left + half, bottom - 24, half - 2, 24 ],
			"war-surrender",
			self?.grade !== 0 || !selected || !!selected.ending
		);
		return;
	}
	const values = selected ?
		[
			selected.name,
			String( selected.localScore ),
			String( selected.enemyScore ),
			selected.type === 0 ?
				copy( "UIIT_CTL_GUILDWAR_UNLIMITED" ) :
				String( warScoreLimits()[selected.type] ?? 0 ),
			selected.word38.toLocaleString( "en-US" ) + " " + copy( "UIIT_STT_GOLD" ),
			selected.word3c === WAR_UNLIMITED ?
				copy( "UIIT_CTL_GUILDWAR_UNLIMITED" ) :
				[
					Math.trunc( (selected.word3c | 0) / 3600 ),
					Math.trunc( ((selected.word3c | 0) % 3600) / 60 ),
					(selected.word3c | 0) % 60
				].map( n => String( n ).padStart( 2, "0" ) ).join( " : " )
		] :
		[];
	for ( const [i, id] of [ 91, 92, 93, 100, 101, 102 ].entries() ) {
		page.field( war, id, values[i] ?? "", [ left + half, top + i * 24, half, 24 ] );
	}
	const memberY = bottom - 3 * ROW_HEIGHT,
		memberWidths = [ inner * .45, inner * .2, inner * .35 ],
		memberLeft = [ 0, inner * .45, inner * .65 ],
		members = view.war.members( guild?.members ?? [] );
	for ( const [i, id] of [ 60, 61, 62 ].entries() ) {
		page.command(
			page.at( war, id ),
			[
				left + memberLeft[i]!,
				memberY - 24,
				memberWidths[i]! - (i === 2 ? 18 : 2),
				24
			],
			"war-contribution-sort:" + id
		);
	}
	for (
		const [i, row] of members
			.slice( state.contributionOffset, state.contributionOffset + 3 )
			.entries()
	) {
		const values = [ row.name, String( row.rank ), String( row.warScore ?? 0 ) ];
		for ( const [column, value] of values.entries() ) {
			page.put( value, [
				left + memberLeft[column]!,
				memberY + i * ROW_HEIGHT,
				memberWidths[column]! - (column === 2 ? 18 : 2),
				ROW_HEIGHT
			] );
		}
	}
	const memberScroll = chatScrollbar(
		"war-members",
		[ left + inner - 16, memberY + 16, 16, 24 ],
		members.length,
		3,
		Math.max( 0, members.length - 3 - state.contributionOffset ),
		frame.resources.size,
		frame.full,
		frame.hover,
		frame.pressed
	);
	frame.paths.push( ...memberScroll.paths );
	frame.quads.push( ...memberScroll.quads );
	frame.controls.push( ...memberScroll.controls );
}

/*
================
drawCompactCommunityPage

The compact community page: the frame, the tab bar and the active tab's
body. The page reflows controls before text layout; glyph metrics stay
native. Existing action IDs retain the social, grant and war state owners;
the clamped page number, friend selection and offset go back to ui.ts.
================
*/
export function drawCompactCommunityPage(
	frame: UiAuthoredFrame,
	draw: CompactPagePaint,
	view: CompactPageView
): CompactPageResult {
	const { width: screenWidth, height: screenHeight, hudData, social, copy, guildTab } = view;
	const width = Math.min( screenWidth, NATIVE_WIDTH ),
		columns = width < NATIVE_WIDTH ? 3 : 6,
		height = Math.min( screenHeight, columns === 3 ? 443 : 375 ),
		x = Math.floor( (screenWidth - width) / 2 ),
		y = Math.floor( (screenHeight - height) / 2 ),
		left = x + 12,
		inner = width - 24,
		top = y + 39 + (6 / columns) * TAB_HEIGHT + 4,
		bottom = y + height - 10,
		geometry: Geometry = { width, columns, height, x, y, left, inner, top, bottom },
		root = hudData.root.GDR_COMMUNITY!,
		page = hudData.windows.ifguild!,
		guild = social?.guild,
		self = guildSelf( social );
	const white: Color = frame.white;
	const at = ( layout: AuthoredLayout, id: number ) => Object.values( layout ).find( node => node.id === id )!;
	/*
	================
	put

	Clip/ellipsize within the new cell before glyph quads are generated.
	================
	*/
	const put = ( value: string, r: UiRect, color: Color = white ) => {
		const cell: UiRect = [
			Math.floor( r[0] ),
			Math.floor( r[1] ),
			Math.floor( r[2] ),
			Math.floor( r[3] )
		];
		frame.quads.push( ...frame.text.quads( value, cell, cell, color, { overflow: "ellipsis", vAlign: 1 } ) );
	};
	const command = ( node: AuthoredControl, r: UiRect, action: string, disabled = false ) => {
		const caption = action === "guild-sort:123" ? "Rank" : copy( node.text );
		draw.authoredButton( { ...node, rect: r }, 0, 0, action, caption, disabled );
		put( caption, [ r[0] + 4, r[1], r[2] - 8, r[3] ] );
	};
	const field = ( layout: AuthoredLayout, id: number, value: string, r: UiRect ) => {
		put( copy( at( layout, id ).text ) + " " + value, r );
	};
	const memberRow = ( id: string, label: string, r: UiRect, selected: boolean ) => {
		draw.image( r, nativeImage( ROOT + "interface/guild/gil_bar02_deselect.ddj" ) );
		if ( selected ) draw.rect( r, [ .25, .3, .35, .6 ] );
		frame.controls.push( { id, label, rect: r, kind: "button", selected } );
	};
	draw.image( [ x + 6, y + 28, width - 12, height - 34 ], at( page, 1 ).texture );
	draw.nativeFrame(
		{ ...root, rect: [ 0, 0, width, height ] },
		x,
		y,
		copy( root.text ),
		panelCloseId( "Guild" )
	);
	const unchanged: CompactPageResult = {
		socialPage: view.socialPage,
		friendSelected: view.friendSelected,
		friendOffset: view.friendOffset
	};
	const ctx: Page = { frame, draw, view, social, guild, self, put, at, command, field, memberRow };
	for ( const [i, key] of TAB_KEYS.entries() ) {
		draw.nativeTab(
			"guild-tab:" + i,
			copy( key ),
			[
				left + (i % columns) * (inner / columns),
				y + 39 + Math.floor( i / columns ) * TAB_HEIGHT,
				inner / columns - 2,
				TAB_HEIGHT
			],
			guildTab === i,
			{
				family: "com_long_tab",
				client: [ 6, 5, 6, 0 ],
				disabled: ![ 0, 1, 2, 3, 4, 5 ].includes( i )
			}
		);
	}
	if ( guildTab === 0 ) {
		const socialPage = drawCompactGuildTab(
			{
				put,
				field,
				command,
				memberRow,
				button: draw.button,
				image: draw.image,
				authoredImage: draw.authoredImage,
				at,
				noticePanel: draw.noticePanel,
				controls: frame.controls
			},
			{
				columns,
				left,
				top,
				inner,
				bottom,
				lineHeight: LINE_HEIGHT,
				rowHeight: ROW_HEIGHT,
				page,
				grantPage: hudData.windows.ifguildgrantpower,
				grantSlot: hudData.windows.ifguildgrantpowerslot,
				memberSlot: hudData.windows.ifguildmemberslot,
				countries: hudData.countries,
				guild,
				self,
				socialMember: view.socialMember,
				sort: view.sort,
				descending: view.descending,
				nameMode: view.nameMode,
				socialPage: view.socialPage,
				noticeOpen: view.noticeOpen,
				grantOpen: view.grantOpen,
				grantRights: view.grantRights,
				grantRows: view.grantRows,
				grantCanScroll: view.grantCanScroll,
				authorityButton: view.authorityButton,
				authorityLabel: view.authorityLabel,
				copy
			}
		);
		return { ...unchanged, socialPage };
	}
	if ( guildTab === 3 ) {
		const result = drawCompactFriends(
			{
				put,
				memberRow,
				button: draw.button,
				image: draw.image,
				region: ( id, label, rect ) => frame.controls.push( { id, label, rect, kind: "button" } )
			},
			{
				left,
				top,
				inner,
				bottom,
				rows: view.friends,
				selected: view.friendSelected,
				offset: view.friendOffset,
				lineHeight: LINE_HEIGHT,
				rowHeight: ROW_HEIGHT,
				copy
			}
		);
		return { ...unchanged, friendSelected: result.selected, friendOffset: result.offset };
	}
	if ( guildTab === 5 ) {
		view.letterHud.compactGuild( frame, view.letterPaint, hudData, {
			put,
			memberRow,
			button: draw.button,
			image: draw.image,
			left,
			top,
			inner,
			bottom,
			LINE_HEIGHT,
			ROW_HEIGHT
		} );
		return unchanged;
	}
	const contentTop = top + 30;
	if ( guildTab === 1 ) {
		const relation = view.war.relation();
		for ( const [i, key] of [ "UIIT_STT_GUILD_RESPECT_ALLY", "UIIT_STT_GUILD_RESPECT_WAR" ].entries() ) {
			draw.button(
				"war-relation:" + i,
				copy( key ),
				left + i * (inner / 2),
				top,
				inner / 2 - 2,
				false,
				relation === i
			);
		}
	}
	if ( guildTab === 1 && view.war.relation() === 0 ) {
		drawUnionTab( ctx, geometry, contentTop );
		return unchanged;
	}
	drawWarTab( ctx, geometry, contentTop, guildTab === 2 );
	return unchanged;
}
