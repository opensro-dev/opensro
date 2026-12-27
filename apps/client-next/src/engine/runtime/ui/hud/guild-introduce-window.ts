/*
===========================================================================

guild-introduce-window.ts - the guild introduction editor

The later interface's guild_intro window and its CNIFEdit board: the
draft's wrapped lines, the selection and the caret. ui.ts keeps the draft,
the selection and the focus; this module draws the window and returns
whether it stays open.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { GUILD_INTRODUCE_MAX_CHARS, introduceCharCount } from "@/engine/foundation/gameplay/guild-introduce";
import type { TextBoard, UiAuthoredFrame } from "../frame/frame-contract";
import type { V1696Windows } from "./v1696-windows";

const TEXT_ID = "guild-introduce-text";

/*
================
GuildIntroducePaint

The frame, its close button and text board, and the text lookup, lent by
ui.ts.
================
*/
export interface GuildIntroducePaint {
	readonly frame: UiAuthoredFrame;
	closeButton( x: number, y: number, id: string ): void;
	textBoard( board: TextBoard ): void;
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
	paint.textBoard( {
		r: edit,
		id: TEXT_ID,
		label: "About Guild",
		value: view.draft,
		maxLength: GUILD_INTRODUCE_MAX_CHARS,
		focused: view.focused,
		selection: view.selection,
		caretVisible: view.caretVisible
	} );
	paint.closeButton( placed[0] + placed[2] - 19, placed[1] + 2, "guild-introduce-close" );
	return true;
}
