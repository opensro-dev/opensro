/*
===========================================================================

community-war-page.ts - the guild window's hostility and war-score tabs

600120's hostile guild list and the authored war-score page share the
selection. Unknown enemy details stay the native unknown labels. ui.ts
keeps the war state and the copies; this module draws both pages.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { GuildMember, GuildWar } from "@/engine/foundation/gameplay/social";
import { barChrome, barParts } from "@/engine/foundation/ui/bar";
import type { AuthoredControl, AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import type { UiAuthoredFrame } from "../frame/frame-contract";

type Color = readonly [number, number, number, number];
type RankedMember = GuildMember & { readonly rank: number; };

const ROOT = "Media/";

/*
================
WarPagePaint

The frame's own drawing steps, lent by ui.ts: the authored page, its
controls and the four authored steps these two pages draw with.
================
*/
export interface WarPagePaint {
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
	authoredClientRect( node: AuthoredControl, ox: number, oy: number ): UiRect;
}

/*
================
WarPageView

Which of the two pages this is (the score page or the hostile list), the
page's layout and the slot layout of the hostile list, where they stand,
and the war state the rows and members come from.
================
*/
export interface WarPageView {
	readonly scores: boolean;
	readonly x: number;
	readonly y: number;
	readonly page: AuthoredLayout;
	readonly slot: AuthoredLayout | undefined;
	readonly selected: number;
	readonly offset: number;
	readonly contributionOffset: number;
	readonly rows: readonly GuildWar[];
	readonly members: readonly RankedMember[];
	readonly master: boolean;
	readonly scoreLimits: readonly number[];
	readonly unlimited: number;
	readonly copy: ( key: string ) => string;
}

/*
================
drawWarPage

The hostile guild list (declaring and surrendering a war) or the war
score page (the selected war's terms and the three top contributors),
with the list's bar skin and scroll bars.
================
*/
export function drawWarPage( paint: WarPagePaint, view: WarPageView ) {
	const { frame } = paint, { scores, x: gx, y: gy, page, slot, rows, selected: selectedId, copy } = view;
	const state = { selected: selectedId, offset: view.offset, contributionOffset: view.contributionOffset };
	const selected = rows.find( row => row.id === state.selected );
	const at = ( id: number ) => Object.values( page ).find( n => n.id === id )!;
	const put = ( id: number, value: string ) => {
		// Inference: keep localized Guild detail ink inside its authored field;
		// overflowing it can cover another pane or value.
		if ( at( id ) ) paint.authoredText( at( id ), gx, gy, value, true );
	};
	paint.nativePage(
		page,
		gx,
		gy,
		scores ?
			[ 12, 30, 60, 61, 62, 90, 91, 92, 93, 100, 101, 102, 108 ] :
			[ 12, 13, 14, 15, 16, 22, 33, 34, 51, 52 ]
	);
	const count = scores ? 6 : 9, first = Math.min( state.offset, Math.max( 0, rows.length - count ) );
	for ( let i = 0; i < count; i++ ) {
		const row = rows[first + i],
			r: UiRect = scores ?
				[ gx + 11, gy + 33 + i * 23, 144, 24 ] :
				[ gx + 236, gy + 35 + i * 23, 177, 24 ];
		// 5FF670 fills nine empty rows with the native bar skin.
		const bar = barChrome(
			r,
			barParts().map( part =>
				nativeImage(
					ROOT + "interface/ifcommon/com_bar01" +
						(row?.id === state.selected ? "select_" : "_") + part + ".ddj"
				)
			),
			frame.resources.size,
			frame.full
		);
		frame.paths.push( ...bar.paths );
		frame.quads.push( ...bar.quads );
		if ( row ) {
			const name = !scores && slot?.GDR_HOSTILE_GUILD_NAME;
			frame.quads.push(
				...frame.text.quads(
					row.name,
					name ? paint.authoredClientRect( name, r[0], r[1] ) : [ r[0] + 6, r[1] + 7, r[2] - 12, 14 ],
					r,
					frame.white as Color,
					{ overflow: "clip" }
				)
			);
			frame.controls.push( {
				id: "war-select:" + row.id,
				label: row.name,
				rect: r,
				kind: "button",
				selected: row.id === state.selected
			} );
		}
	}
	const scroll = chatScrollbar(
		"war-scroll",
		scores ? [ gx + 155, gy + 48, 16, 93 ] : [ gx + 413, gy + 51, 16, 159 ],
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
		for ( const id of selected ? [ 12, 13, 14, 15 ] : [ 12 ] ) put( id, copy( at( id ).text ) );
		if ( selected ) {
			paint.authoredImage( at( 16 ), gx, gy );
			put( 17, selected.name );
			for ( const id of [ 20, 21 ] ) put( id, copy( "UIIT_CTL_GUILD_DONOTKNOW" ) );
		} else put( 22, copy( at( 22 ).text ) );
		for ( const id of [ 33, 34 ] ) {
			paint.authoredLabeledButton( at( id ), gx, gy, "war-sort:" + id, copy( at( id ).text ) );
		}
		paint.authoredLabeledButton( at( 51 ), gx, gy, "war-declare", copy( at( 51 ).text ), !view.master );
		paint.authoredLabeledButton(
			at( 52 ),
			gx,
			gy,
			"war-surrender",
			copy( at( 52 ).text ),
			!view.master || !selected || !!selected.ending
		);
		return;
	}
	for ( const id of [ 30, 60, 61, 62 ] ) {
		paint.authoredLabeledButton(
			at( id ),
			gx,
			gy,
			id === 30 ? "war-sort" : "war-contribution-sort:" + id,
			copy( at( id ).text )
		);
	}
	for ( const id of selected ? [ 90, 91, 92, 93, 100, 101, 102 ] : [ 90 ] ) {
		put( id, copy( at( id ).text ) );
	}
	if ( selected ) {
		paint.authoredImage( at( 12 ), gx, gy );
		put( 95, selected.name );
		put( 96, String( selected.localScore ) );
		put( 97, String( selected.enemyScore ) );
		put(
			105,
			selected.type === 0 ? copy( "UIIT_CTL_GUILDWAR_UNLIMITED" ) : String( view.scoreLimits[selected.type] ?? 0 )
		);
		put( 106, selected.word38.toLocaleString( "en-US" ) + " " + copy( "UIIT_STT_GOLD" ) );
		put(
			107,
			selected.word3c === view.unlimited ?
				copy( "UIIT_CTL_GUILDWAR_UNLIMITED" ) :
				[
					Math.trunc( (selected.word3c | 0) / 3600 ),
					Math.trunc( ((selected.word3c | 0) % 3600) / 60 ),
					(selected.word3c | 0) % 60
				].map( n => String( n ).padStart( 2, "0" ) ).join( " : " )
		);
	} else put( 108, copy( at( 108 ).text ) );
	const members = view.members;
	members.slice( state.contributionOffset, state.contributionOffset + 3 ).forEach( ( row, i ) => {
		const y = gy + 211 + i * 23;
		for (
			const [value, x, width] of [ [ row.name, gx + 17, 162 ], [ String( row.rank ), gx + 187, 52 ], [
				String( row.warScore ?? 0 ),
				gx + 244,
				151
			] ] as const
		) frame.quads.push( ...frame.text.quads( value, [ x, y, width, 14 ], frame.full, frame.white as Color ) );
	} );
	const memberScroll = chatScrollbar(
		"war-members",
		[ gx + 414, gy + 220, 16, 24 ],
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
