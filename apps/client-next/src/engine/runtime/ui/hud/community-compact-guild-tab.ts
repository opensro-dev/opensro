/*
===========================================================================

community-compact-guild-tab.ts - the compact community page's guild tab

The guild tab of the compact (three- or six-column) community page: the
guild's name, level, leader, member count and gp, its notice, the grant
powers panel, the sortable member list with its pager and the seven guild
commands. The page's own helpers (put, field, command, memberRow, button,
image, authoredImage, at) are lent by ui.ts, which also keeps the state;
the clamped page number comes back.

===========================================================================
*/
import type { UiControl, UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { guildMemberCountText } from "@/engine/foundation/ui/alliance-guild";
import type { AuthoredControl, AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { tickBoxArt } from "@/engine/foundation/ui/tick-box-art";
import { guildMemberTextColor, guildRankSymbol } from "@/engine/foundation/gameplay/social-roster";

type Color = UiQuad["color"];

const ROOT = "Media/";

/*
================
CompactGuildPaint

The compact page's helpers, lent by ui.ts.
================
*/
export interface CompactGuildPaint {
	put( value: string, r: UiRect, color?: Color ): void;
	field( layout: AuthoredLayout, id: number, value: string, r: UiRect ): void;
	command( node: AuthoredControl, r: UiRect, action: string, disabled?: boolean ): void;
	memberRow( id: string, label: string, r: UiRect, selected: boolean ): void;
	button( id: string, caption: string, x: number, y: number, width: number, disabled?: boolean ): void;
	image( r: UiRect, path: string, color?: Color ): void;
	authoredImage( node: AuthoredControl, ox: number, oy: number, path?: string ): void;
	at( layout: AuthoredLayout, id: number ): AuthoredControl;
	noticePanel( x: number, y: number, width: number, height: number ): void;
	readonly controls: UiControl[];
}

/*
================
CompactGuildMember

One guild member as the list shows it.
================
*/
export interface CompactGuildMember {
	readonly id: number;
	readonly name: string;
	readonly grant: string;
	readonly level: number;
	readonly grade: number;
	readonly donated: number;
	readonly role: number;
	readonly offline: number;
	readonly model: number;
}

/*
================
CompactGuildGrantRow

One member's row in the grant powers panel.
================
*/
export interface CompactGuildGrantRow {
	readonly row: { readonly id: number; readonly name: string; };
	readonly mask: number;
}

/*
================
CompactGuildGuild

The guild as the compact tab draws it.
================
*/
export interface CompactGuildGuild {
	readonly name: string;
	readonly level: number;
	readonly gp: number;
	readonly subject: string;
	readonly contents: string;
	readonly members: readonly CompactGuildMember[];
}

/*
================
CompactGuildView

Where the compact page's columns stand, the guild and the player's own
membership, the sort and page state, the grant and notice owners and the
text lookup.
================
*/
export interface CompactGuildView {
	readonly columns: number;
	readonly left: number;
	readonly top: number;
	readonly inner: number;
	readonly bottom: number;
	readonly lineHeight: number;
	readonly rowHeight: number;
	readonly page: AuthoredLayout;
	readonly grantPage: AuthoredLayout | undefined;
	readonly grantSlot: AuthoredLayout | undefined;
	readonly memberSlot: AuthoredLayout | undefined;
	readonly countries: Readonly<Record<number, number>>;
	readonly guild: CompactGuildGuild | null | undefined;
	readonly self: { readonly grade: number; readonly permissions: number; } | undefined;
	readonly socialMember: number;
	readonly sort: number;
	readonly descending: boolean;
	readonly nameMode: number;
	readonly socialPage: number;
	readonly noticeOpen: boolean;
	readonly grantOpen: boolean;
	readonly grantRights: readonly number[];
	readonly grantRows: ( capacity: number ) => readonly CompactGuildGrantRow[];
	// Asked after grantRows, which sets how many rows a page holds.
	readonly grantCanScroll: ( delta: number ) => boolean;
	readonly authorityButton: number;
	readonly authorityLabel: ( master: boolean ) => string;
	readonly copy: ( key: string ) => string;
}

/*
================
drawCompactGuildTab

The compact guild tab; returns the clamped page number.
================
*/
export function drawCompactGuildTab( paint: CompactGuildPaint, view: CompactGuildView ) {
	const columns = view.columns,
		left = view.left,
		top = view.top,
		inner = view.inner,
		bottom = view.bottom,
		LINE_HEIGHT = view.lineHeight,
		ROW_HEIGHT = view.rowHeight,
		guild = view.guild;
	const half = Math.floor( inner / 2 );
	const leader = guild?.members.find( member => member.grade === 0 );
	paint.put( guild?.name ?? view.copy( "UIIT_STT_NO_GUILD" ), [ left, top, half, LINE_HEIGHT ] );
	if ( !guild ) return view.socialPage;
	paint.field( view.page, 33, String( guild.level ), [ left + half, top, half, LINE_HEIGHT ] );
	paint.field( view.page, 34, leader?.name ?? "", [ left, top + LINE_HEIGHT, inner, LINE_HEIGHT ] );
	paint.field( view.page, 35, guildMemberCountText( guild.members.length, guild.level ), [
		left,
		top + LINE_HEIGHT * 2,
		half,
		LINE_HEIGHT
	] );
	paint.field( view.page, 36, String( guild.gp ), [ left + half, top + LINE_HEIGHT * 2, half, LINE_HEIGHT ] );
	const noticeY = top + LINE_HEIGHT * 3;
	paint.image( [ left, noticeY, inner, 24 ], nativeImage( ROOT + "interface/guild/gil_windo02_off.ddj" ) );
	paint.put( guild.subject || view.copy( "UIIT_MSG_GUILD_COMMON_NOTEXIST" ), [ left + 4, noticeY, inner - 8, 24 ] );
	const listTop = noticeY + 28;
	paint.controls.push( {
		id: "guild-notice-read",
		label: guild.subject,
		rect: [ left, noticeY, inner, 24 ],
		kind: "button",
		disabled: !guild.contents
	} );
	if ( view.noticeOpen ) {
		paint.noticePanel( left - 15, listTop, inner + 30, Math.max( 130, bottom - listTop ) );
		return view.socialPage;
	}
	if ( view.grantOpen && view.grantPage && view.grantSlot ) {
		const grants = view.grantPage,
			slot = view.grantSlot,
			nameWidth = Math.floor( inner * .35 ),
			cell = (inner - nameWidth) / view.grantRights.length,
			footerY = bottom - 24,
			pagerY = footerY - 28,
			rowsY = listTop + 24,
			capacity = Math.max( 1, Math.floor( (pagerY - rowsY - 4) / ROW_HEIGHT ) ),
			visible = view.grantRows( capacity );
		for ( const [column, right] of view.grantRights.entries() ) {
			paint.put( view.copy( paint.at( grants, 12 + column ).text ), [
				left + nameWidth + column * cell,
				listTop,
				cell - 2,
				24
			] );
		}
		for ( const [i, entry] of visible.entries() ) {
			const row = entry.row, mask = entry.mask, ry = rowsY + i * ROW_HEIGHT;
			paint.put( row.name, [ left, ry, nameWidth - 4, ROW_HEIGHT ] );
			for ( const [column, right] of view.grantRights.entries() ) {
				const node = paint.at( slot, 11 + column ),
					r: UiRect = [ left + nameWidth + column * cell, ry, cell - 2, ROW_HEIGHT ],
					box: UiRect = [ Math.floor( r[0] + (cell - 16) / 2 ), ry + 3, 0, 0 ];
				// The selected mark is an ifcheckbox child, not a sibling of
				// com_checkbutton02_off. Keep both authored texture dimensions.
				paint.authoredImage( { ...node, rect: box }, 0, 0 );
				if ( mask & right ) paint.image( [ box[0], box[1], 16, 16 ], tickBoxArt( "check", true ) );
				paint.controls.push( {
					id: "guild-grant:" + row.id + ":" + right,
					label: view.copy( paint.at( grants, 12 + column ).text ),
					rect: r,
					kind: "button",
					selected: !!(mask & right),
					disabled: view.self?.grade !== 0
				} );
			}
		}
		paint.button( "guild-grant-prev", "<", left, pagerY, 40, !view.grantCanScroll( -1 ) );
		paint.button( "guild-grant-next", ">", left + inner - 40, pagerY, 40, !view.grantCanScroll( 1 ) );
		paint.command(
			paint.at( grants, 4 ),
			[ left, footerY, half - 2, 24 ],
			"guild-grant-ok",
			view.self?.grade !== 0
		);
		paint.command( paint.at( grants, 5 ), [ left + half, footerY, half - 2, 24 ], "guild-grant-cancel" );
		return view.socialPage;
	}
	const actionColumns = columns === 3 ? 3 : 4,
		actionRows = Math.ceil( 7 / actionColumns ),
		actionTop = bottom - actionRows * 26,
		count = Math.max( 1, Math.min( 6, Math.floor( (actionTop - listTop - 50) / ROW_HEIGHT ) ) ),
		rows = [ ...guild.members ].sort( ( a, b ) =>
			(view.sort === 122 ?
				a.level - b.level :
				view.sort === 123 ?
				a.grade - b.grade :
				view.sort === 124 ?
				a.donated - b.donated :
				a.name.localeCompare( b.name )) * (view.descending ? -1 : 1)
		),
		cellWidths = [ inner * .39, inner * .13, inner * .22, inner * .26 ],
		cellLeft = [ 0, cellWidths[0]!, cellWidths[0]! + cellWidths[1]!, inner - cellWidths[3]! ];
	for ( const [i, id] of [ 121, 122, 123, 124 ].entries() ) {
		paint.command(
			paint.at( view.page, id ),
			[ left + cellLeft[i]!, listTop, cellWidths[i]! - 2, 24 ],
			"guild-sort:" + id
		);
	}
	const socialPage = Math.min( view.socialPage, Math.max( 0, Math.ceil( rows.length / count ) - 1 ) );
	// The list blocks the world behind its empty area; member buttons must follow
	// it in hit order so a touch selects the painted row.
	paint.controls.push( {
		id: "guild-list",
		label: view.copy( "UIIT_STT_GUILD_INFO" ),
		rect: [ left, listTop + 26, inner, count * ROW_HEIGHT ],
		kind: "region"
	} );
	const shown = rows.slice( socialPage * count, socialPage * count + count );
	for ( const [i, row] of shown.entries() ) {
		const ry = listTop + 26 + i * ROW_HEIGHT;
		paint.memberRow(
			"social-member:" + row.id,
			row.name,
			[ left, ry, inner, ROW_HEIGHT ],
			row.id === view.socialMember
		);
		const role = ({
				1: "COMMANDER",
				2: "SUBCOMMANDER",
				4: "BATTLEMANAGER",
				8: "PRODUCTMANAGER",
				16: "TRAINERMANAGER",
				32: "ENGINEER"
			} as Record<number, string>)[row.role],
			caption = view.nameMode === 0 ?
				row.name :
				view.nameMode === 1 ?
				row.grant :
				role ?
				view.copy( "UIIT_STT_FORT_GUILD_" + role ) :
				"";
		// Column 3 is the grade column: the rank of the grade byte, never the
		// grant name (0x5F2ED0), in the row's native colour.
		const rankSymbol = guildRankSymbol( row.grade ),
			rowColor = guildMemberTextColor( row.grade, row.offline );
		const cells = [
			caption,
			String( row.level ),
			rankSymbol ? view.copy( rankSymbol ) : "",
			String( row.donated )
		];
		for ( const [column, value] of cells.entries() ) {
			paint.put( value, [
				left + cellLeft[column]! + (column === 0 ? 31 : 3),
				ry,
				cellWidths[column]! - (column === 0 ? 34 : 6),
				ROW_HEIGHT
			], rowColor );
		}
		for ( const [icon, id] of [ 9, 10 ].entries() ) {
			const node = paint.at( view.memberSlot!, id );
			paint.authoredImage(
				{ ...node, rect: [ left + 2 + icon * 14, ry + 4, 14, 14 ] },
				0,
				0,
				id === 9 ?
					node.texture.replace( "_off", row.offline ? "_off" : "_on" ) :
					node.texture.replace( "china", view.countries[row.model] === 1 ? "europe" : "china" )
			);
		}
	}
	paint.button( "social-prev", "<", left, actionTop - 24, 28, socialPage === 0 );
	paint.command( paint.at( view.page, 126 ), [ left + 32, actionTop - 24, 24, 24 ], "guild-sort:126" );
	paint.put(
		view.copy( [ "UIIT_STT_GUILDSMAN", "UIIT_STT_TITLE", "UIIT_STT_GUILD_POSITION" ][view.nameMode]! ),
		[ left + 60, actionTop - 24, inner - 92, 24 ]
	);
	paint.button( "social-next", ">", left + inner - 28, actionTop - 24, 28, (socialPage + 1) * count >= rows.length );
	const commands = [
		[ 101, "guild-invite" ],
		[ 102, "guild-dialog:authority" ],
		[ 103, "guild-kick" ],
		[ 105, "guild-dialog:title" ],
		[ 106, "guild-dialog:role" ],
		[ 45, "guild-dialog:donate" ],
		[ 62, "guild-dialog:notice" ]
	] as const;
	for ( const [i, [number, action]] of commands.entries() ) {
		const allowed = number === 45 ? !!view.self : number === 101 ?
			!!(view.self?.permissions! & 1) :
			number === 103 ?
			!!(view.self?.permissions! & 2) :
			number === 62 ?
			!!(view.self?.permissions! & 16) :
			number === 102 ?
			true :
			view.self?.grade === 0 && (number !== 105 || guild.level >= 4);
		paint.command(
			number === view.authorityButton ?
				{ ...paint.at( view.page, number ), text: view.authorityLabel( view.self?.grade === 0 ) } :
				paint.at( view.page, number ),
			[
				left + (i % actionColumns) * (inner / actionColumns),
				actionTop + Math.floor( i / actionColumns ) * 26,
				inner / actionColumns - 2,
				24
			],
			String( action ),
			!allowed
		);
	}
	return socialPage;
}
