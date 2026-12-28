/*
===========================================================================

title-window.ts - draws the Title window

The Title window (#3502) in the later client's own layout, title_main.2dt
(#5856, title-window-view.ts), inside the HUD's window chrome. This module
only paints its shapes; title-window-hud.ts owns the state, and the worn
title follows the wearer's own echo.

===========================================================================
*/
import type { AchievementWindowFeed } from "@/engine/contracts/achievement-window";
import type { TitleWindowFeed } from "@/engine/contracts/title-window";
import type { UiRect } from "@/engine/contracts/ui";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type { ScrolledOpsPaint, UiAuthoredFrame } from "../frame/frame-contract";
import type { createTitleWindowHud } from "./title-window-hud";
import { titleWindowPictures, titleWindowSize, titleWindowView, type TitleWindowViewInput } from "./title-window-view";

// The close button's place, from the window's top right corner.
const CLOSE_RIGHT = 26, CLOSE_TOP = 10;

/*
================
TitleWindowInput

layout is null while it loads, each feed until the shard answers.
================
*/
export interface TitleWindowInput {
	readonly hud: ReturnType<typeof createTitleWindowHud>;
	readonly layout: TitleWindowViewInput["layout"];
	readonly titles: TitleWindowFeed | null;
	readonly achievements: AchievementWindowFeed | null;
}

/*
================
drawTitleWindow
================
*/
export function drawTitleWindow( frame: UiAuthoredFrame, draw: ScrolledOpsPaint, input: TitleWindowInput ) {
	const { hud, layout } = input, state = hud.state(), mark = draw.beginWindow( frame );
	const [width, height] = titleWindowSize( layout );
	const initial: UiRect = [ (frame.w - width) / 2, Math.max( 0, (frame.h - height) / 3 ), width, height ];
	const [x, y] = draw.windowOrigin( frame, { name: "TitleWindow", initial } );
	draw.windowBox( frame, { title: frame.copy( "UIIT_STT_TITLE_TITLE" ) || "Title", x, y, width, height } );
	draw.closeButton( frame, x + width - CLOSE_RIGHT, y + CLOSE_TOP, panelCloseId( "Title" ) );
	const view = titleWindowView( {
		...state,
		origin: [ x, y ],
		achievement: { ...state.achievement, feed: input.achievements },
		feed: input.titles,
		layout,
		copy: frame.copy,
		measure: ( value, font ) => frame.text.run( value, 0, font ).width
	} );
	let travel: number | undefined;
	frame.paths.push( ...titleWindowPictures( view.ops ) );
	for ( const op of view.ops ) {
		if ( op.kind === "scrollbar" ) travel = draw.paintScrollbarOp( frame, op );
		else draw.paintWindowOp( frame, op );
	}
	hud.noteDrawn( view.list, view.ids, travel );
	draw.endWindow( frame, mark, "title-window" );
}
