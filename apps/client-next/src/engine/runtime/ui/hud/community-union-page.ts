/*
===========================================================================

community-union-page.ts - the guild window's union tab

The union tab of the community window (ifallianceguild, drawn over its
slot layout): the leading guild, the selected guild, the union's guild
list with its scroll bar and the three union commands. ui.ts keeps the
state and the copies; this module draws the page.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { SocialState } from "@/engine/foundation/gameplay/social";
import {
	allianceButtons,
	allianceGuildCountText,
	allianceLeader,
	allianceMemberCountText
} from "@/engine/foundation/ui/alliance-guild";
import { barChrome, barParts } from "@/engine/foundation/ui/bar";
import { type AuthoredControl, type AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import type { UiAuthoredFrame } from "../frame/frame-contract";

type Color = UiQuad["color"];
type AllianceRow = NonNullable<SocialState["alliances"]>[number];

const ROOT = "Media/";
// The guild page's own gold (ui.ts's gold), the selected guild's level.
const GOLD = [ .94, .85, .63, 1 ] as const;

/*
================
UnionPagePaint

The frame's own drawing steps, lent by ui.ts: the authored page, its
controls and the three kinds of authored node this page draws.
================
*/
export interface UnionPagePaint {
	readonly frame: UiAuthoredFrame;
	authoredText( node: AuthoredControl, ox: number, oy: number, value: string, fit?: boolean ): void;
	authoredImage( node: AuthoredControl, ox: number, oy: number, path?: string ): void;
	authoredLabeledButton(
		node: AuthoredControl,
		ox: number,
		oy: number,
		id: string,
		caption: string,
		disabled?: boolean
	): void;
	nativePage( layout: AuthoredLayout, ox: number, oy: number, exclude?: readonly number[] ): void;
}

/*
================
UnionPageView

The page's layouts, where they stand, and the facts the tab shows: the
social state, the player's own guild, the country table and the ordered
union rows.
================
*/
export interface UnionPageView {
	readonly page: AuthoredLayout;
	readonly slot: AuthoredLayout;
	readonly x: number;
	readonly y: number;
	readonly social: SocialState | undefined;
	readonly socialMember: number;
	readonly countries: Readonly<Record<number, number>>;
	readonly rows: readonly AllianceRow[];
	readonly copy: ( key: string ) => string;
}

/*
================
drawUnionPage

The union tab's page: the leading and the selected guild's details, the
list of the union's guilds with its bar, and the invite, leave and expel
commands the player's role allows.
================
*/
export function drawUnionPage( paint: UnionPagePaint, view: UnionPageView ) {
	const { frame } = paint, { page, slot, x, y, social, socialMember, countries, rows, copy } = view;
	const at = ( id: number ) => Object.values( page ).find( n => n.id === id )!,
		slotAt = ( id: number ) => Object.values( slot ).find( n => n.id === id )!,
		alliances = social?.alliances ?? [],
		leader = allianceLeader( social ),
		selected = alliances.find( row => row.id === socialMember ),
		armed = allianceButtons( social );
	// 5F6FA0 / 5F72B0: empty notices replace the detail controls.
	// Do not let nativePage paint both visibility branches first.
	paint.nativePage( page, x, y, [
		22,
		23,
		24,
		25,
		26,
		27,
		28,
		29,
		30,
		43,
		44,
		45,
		46,
		47,
		48,
		49,
		50,
		51,
		52,
		63,
		64,
		81,
		82,
		83
	] );
	for ( const id of [ ...(leader ? [ 22, 23, 24 ] : []), ...(selected ? [ 43, 44, 45 ] : []) ] ) {
		paint.authoredText( at( id ), x, y, copy( at( id ).text ), true );
	}
	if ( !leader ) paint.authoredText( at( 30 ), x, y, copy( "UIIT_STT_NOT_EXIST_GUILD_RESPECT_ALLY" ) );
	else {
		paint.authoredImage( at( 25 ), x, y );
		paint.authoredImage(
			at( 27 ),
			x,
			y,
			at( 27 ).texture.replace( "china", countries[leader.model] === 1 ? "europe" : "china" )
		);
		paint.authoredText( at( 26 ), x, y, leader.name );
		paint.authoredText( at( 28 ), x, y, leader.master );
		paint.authoredText( at( 29 ), x, y, allianceGuildCountText( alliances.length ) );
	}
	if ( !selected ) paint.authoredText( at( 52 ), x, y, copy( "UIIT_STT_NOT_EXIST_GUILD" ) );
	else {
		paint.authoredImage( at( 46 ), x, y );
		paint.authoredImage(
			at( 49 ),
			x,
			y,
			at( 49 ).texture.replace( "china", countries[selected.model] === 1 ? "europe" : "china" )
		);
		paint.authoredText( at( 47 ), x, y, selected.name );
		paint.authoredText( { ...at( 48 ), color: GOLD as Color }, x, y, String( selected.level ) );
		paint.authoredText( at( 50 ), x, y, selected.master );
		paint.authoredText( at( 51 ), x, y, allianceMemberCountText( selected.flags, selected.level ) );
	}
	paint.authoredLabeledButton( at( 63 ), x, y, "union-sort:name", copy( at( 63 ).text ) );
	paint.authoredLabeledButton( at( 64 ), x, y, "union-sort:level", copy( at( 64 ).text ) );
	const list = at( 62 );
	// The scroll manager has no skin. Its CIFBarWnd children supply it;
	// 5FB790 switches between com_bar01_ and com_bar01select_.
	for ( let i = 0; i < Math.floor( list.rect[3] / 23 ); i++ ) {
		const bar = barChrome(
			[ x + list.rect[0], y + list.rect[1] + i * 23, 177, 24 ],
			barParts().map( part =>
				nativeImage(
					ROOT + "interface/ifcommon/com_bar01" + (rows[i]?.id === socialMember ? "select_" : "_") +
						part + ".ddj"
				)
			),
			frame.resources.size,
			frame.full
		);
		frame.paths.push( ...bar.paths );
		frame.quads.push( ...bar.quads );
	}
	// The scroll manager draws its vertical scroll even when every row fits,
	// as the sibling Hostility list (600120). A union holds at most
	// ALLIANCE_MAX_GUILDS (8) guilds against nine rows, so it never moves.
	const unionScroll = chatScrollbar(
		"union-scroll",
		[ x + list.rect[0] + list.rect[2] - 16, y + list.rect[1] + 16, 16, list.rect[3] - 32 ],
		rows.length,
		Math.floor( list.rect[3] / 23 ),
		0,
		frame.resources.size,
		frame.full,
		frame.hover,
		frame.pressed
	);
	frame.paths.push( ...unionScroll.paths );
	frame.quads.push( ...unionScroll.quads );
	frame.controls.push( ...unionScroll.controls );
	rows.slice( 0, Math.floor( list.rect[3] / 23 ) ).forEach( ( row, i ) => {
		const ox = x + list.rect[0], oy = y + list.rect[1] + i * 23;
		paint.authoredText( slotAt( 11 ), ox, oy, row.name );
		paint.authoredText( slotAt( 12 ), ox, oy, String( row.level ) );
		frame.controls.push( {
			id: "social-member:" + row.id,
			label: row.name,
			rect: [ ox, oy, 177, 23 ],
			kind: "button",
			selected: row.id === socialMember
		} );
	} );
	for (
		const [id, action, allowed] of [
			[ 81, "guild-union-invite", armed.invite ],
			[ 82, "guild-union-exit", armed.exit ],
			[ 83, "guild-union-expel", armed.expel ]
		] as const
	) {
		paint.authoredLabeledButton( at( id ), x, y, action, copy( at( id ).text ), !allowed );
	}
}
