/*
===========================================================================

guild-introduce-window.ts - the guild introduction editor

The later interface's guild_intro window and its CNIFEdit board: the
draft's wrapped lines, the selection and the caret. ui.ts keeps the draft,
the selection and the focus; this module draws the window and returns
whether it stays open.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { GUILD_INTRODUCE_MAX_CHARS, introduceCharCount } from "@/engine/foundation/gameplay/guild-introduce";
import { textBoardLines } from "@/engine/foundation/ui/text-lines";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { V1696Windows } from "./v1696-windows";

type Color = UiQuad["color"];

// The editor's board: one line of its own wrapped text.
const LINE_HEIGHT = 16;
// The selection's tint on the focused board.
const SELECTION_COLOR: Color = [ .2, .4, .7, .6 ];
const TEXT_ID = "guild-introduce-text";

/*
================
GuildIntroducePaint

The frame, the frame's close button and rectangle, and the text lookup,
lent by ui.ts.
================
*/
export interface GuildIntroducePaint {
	readonly frame: UiAuthoredFrame;
	closeButton( x: number, y: number, id: string ): void;
	rect( r: UiRect, color: Color, textureId?: string, uv?: UiRect, clip?: UiRect ): void;
	copy( key: string ): string;
}

/*
================
GuildIntroduceView

The later interface's windows, whether the editor is open and whether
the player still has a guild, the draft and its selection, and whether
the board has the focus and shows its caret. The returned flag is the
editor's open state.
================
*/
export interface GuildIntroduceView {
	readonly windows: V1696Windows;
	readonly open: boolean;
	readonly hasGuild: boolean;
	readonly draft: string;
	readonly selection: readonly (number | undefined)[];
	readonly focused: boolean;
	readonly caretVisible: boolean;
}

/*
================
drawGuildIntroduce

The editor window at its placed origin: the title, the character count,
the tip and the confirm caption, then the board with its text, selection
and caret. The editor closes when the guild is gone.
================
*/
export function drawGuildIntroduce( paint: GuildIntroducePaint, view: GuildIntroduceView ): boolean {
	if ( !view.open ) return false;
	// The editor belongs to a guild: leaving or losing it closes the editor
	// with the window.
	if ( !view.hasGuild ) return false;
	const win = view.windows.window( "guild_intro" );
	if ( !win ) return true;
	const frame = paint.frame,
		placed = view.windows.place( frame, "guild-introduce", win.layout ),
		root = win.layout.root,
		at = ( key: string ): UiRect => {
			const r = win.control( key )!.rect;
			return [ placed[0] + r[0] - root.rect[0], placed[1] + r[1] - root.rect[1], r[2], r[3] ];
		};
	win.setText( root.key, paint.copy( "UIIT_PAG_GUILD_INTRODUCE" ) );
	win.setId( "1228", "guild-introduce-confirm" );
	win.setStates( "1228", {
		focus: frame.hover === "guild-introduce-confirm",
		press: frame.pressed === "guild-introduce-confirm" && frame.hover === "guild-introduce-confirm"
	} );
	const count = introduceCharCount( view.draft );
	win.setText(
		"1216",
		paint.copy( "UIIT_STT_GUILD_INTRODUCE_LIMIT" )
			.replace( "%d", String( count ) )
			.replace( "%d", String( GUILD_INTRODUCE_MAX_CHARS ) )
	);
	win.draw( frame, placed[0], placed[1] );
	const tip = at( "1214" ), edit = at( "1215" ), confirm = at( "1228" );
	frame.quads.push(
		...frame.text.quads(
			paint.copy( "UIIT_STT_GUILD_INTRODUCE_TIP" ),
			tip,
			tip,
			frame.white,
			{ vAlign: 0, overflow: "clip" }
		),
		...frame.text.quads(
			paint.copy( "UIIT_CTL_CONFIRM" ),
			confirm,
			confirm,
			frame.white,
			{ hAlign: 1, vAlign: 1, overflow: "clip" }
		)
	);
	drawIntroduceEdit( paint, view, edit );
	paint.closeButton( placed[0] + placed[2] - 19, placed[1] + 2, "guild-introduce-close" );
	return true;
}

/*
================
drawIntroduceEdit

The editor's draft over its CNIFEdit: the board's wrapped lines, the
selection and the caret, as the notice board draws them (partyEdit's
multiline arm).
================
*/
function drawIntroduceEdit( paint: GuildIntroducePaint, view: GuildIntroduceView, r: UiRect ) {
	const frame = paint.frame, value = view.draft, id = TEXT_ID;
	frame.controls.push( {
		id,
		label: "About Guild",
		kind: "text",
		value,
		rect: r,
		maxLength: GUILD_INTRODUCE_MAX_CHARS,
		multiline: true,
		textAlign: "left"
	} );
	const measure = ( line: string ) => frame.text.run( line ).width,
		lines = textBoardLines( value, r[2], measure ),
		start = Math.min( value.length, view.selection[0] ?? 0 ),
		end = Math.min( value.length, view.selection[1] ?? start ),
		caretLines = textBoardLines( value.slice( 0, end ), r[2], measure ),
		capacity = Math.max( 1, Math.floor( r[3] / LINE_HEIGHT ) ),
		first = view.focused ? Math.max( 0, caretLines.length - capacity ) : 0;
	let offset = 0;
	for ( const [index, line] of lines.entries() ) {
		const y = r[1] + (index - first) * LINE_HEIGHT;
		if ( index >= first && index < first + capacity ) {
			if ( view.focused && end > offset && start < offset + line.length ) {
				const left = measure( line.slice( 0, Math.max( 0, start - offset ) ) ),
					right = measure( line.slice( 0, Math.min( line.length, end - offset ) ) );
				paint.rect( [ r[0] + left, y, right - left, LINE_HEIGHT ], SELECTION_COLOR, "", [ 0, 0, 1, 1 ], r );
			}
			frame.quads.push(
				...frame.text.quads( line, [ r[0], y, r[2], LINE_HEIGHT ], r, frame.white, {
					vAlign: 0,
					overflow: "clip"
				} )
			);
		}
		offset += line.length;
		if ( value[offset] === "\n" ) offset++;
	}
	if ( view.focused && view.caretVisible ) {
		paint.rect(
			[
				r[0] + measure( caretLines.at( -1 ) ?? "" ),
				r[1] + (caretLines.length - 1 - first) * LINE_HEIGHT,
				1,
				LINE_HEIGHT
			],
			frame.white,
			"",
			[ 0, 0, 1, 1 ],
			r
		);
	}
}
