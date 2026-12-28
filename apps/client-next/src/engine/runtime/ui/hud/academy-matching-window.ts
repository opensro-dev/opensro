/*
===========================================================================

academy-matching-window.ts - draws the Academy Matching window

The Academy Matching window: its frame, the sorted/filtered listing rows,
the selection and the filter controls, drawn through the shared
academy-layout projection. The sort, filter and selection stay in ui.ts.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { AcademyListing } from "@/engine/foundation/gameplay/academy";
import { academyLayout } from "@/engine/foundation/ui/academy-layout";
import { frameParts, frameRing } from "@/engine/foundation/ui/frame-ring";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type { CloseControlId, UiAuthoredFrame } from "../frame/frame-contract";

const ROOT = "Media/";
const FRAME = ROOT + "interface/frame/mframe_wnd_";
const PARTS = frameParts();
const WINDOW_WIDTH = 786;
const WINDOW_HEIGHT = 482;
const CLOSE_RIGHT = 760;
const CLOSE_TOP = 10;
const FIELDS: Readonly<Record<string, keyof AcademyListing>> = {
	ID_BTN: "id",
	LEVEL_BTN: "level",
	RACE_BTN: "model",
	NAME_BTN: "name",
	GRADUATE_BTN: "graduates",
	NUM_BTN: "students",
	GRADE_BTN: "grade"
};

/*
================
AcademyMatchingPaint

The step's bound drawing helpers, lent by ui.ts.
================
*/
export interface AcademyMatchingPaint {
	beginWindow(): readonly [number, number, number, number];
	endWindow( admission: readonly [number, number, number, number] ): void;
	windowOrigin( name: string, initial: readonly [number, number, number, number] ): UiRect;
	closeButton( x: number, y: number, id: CloseControlId ): void;
	frameCaption( caption: string, r: UiRect ): void;
}

/*
================
AcademyMatchingView

One frame of the window: the academy state and level, the listing title,
the sort and filter inputs and the layout source.
================
*/
export interface AcademyMatchingView {
	readonly academy: NonNullable<GameplayState["academy"]>;
	readonly guideData: Parameters<typeof academyLayout>[0]["data"];
	readonly level: number | undefined;
	readonly title: string;
	readonly sort: string;
	readonly ascending: boolean;
	readonly selection: number;
	readonly name: string;
	readonly grade: number;
	readonly kind: number;
	readonly comboOpen: number;
	readonly filter: { readonly name: string; readonly grade: number; readonly kind: number; };
}

/*
================
drawAcademyMatchingWindow
================
*/
export function drawAcademyMatchingWindow(
	frame: UiAuthoredFrame,
	draw: AcademyMatchingPaint,
	view: AcademyMatchingView
) {
	const admission = draw.beginWindow(),
		[ax, ay] = draw.windowOrigin( "Academy Matching", [
			Math.max( 0, (frame.w - WINDOW_WIDTH) / 2 ),
			Math.max( 0, (frame.h - WINDOW_HEIGHT) / 2 ),
			WINDOW_WIDTH,
			WINDOW_HEIGHT
		] ),
		r: UiRect = [ ax, ay, WINDOW_WIDTH, WINDOW_HEIGHT ];
	frame.blocks.push( r );
	frame.quads.push(
		...frameRing(
			r,
			PARTS.map( p => nativeImage( FRAME + p + ".ddj" ) ),
			PARTS.map( p => frame.resources.size( nativeImage( FRAME + p + ".ddj" ) ) ),
			frame.full
		)
	);
	draw.frameCaption( view.title, r );
	draw.closeButton( ax + CLOSE_RIGHT, ay + CLOSE_TOP, panelCloseId( "Academy Matching" ) );
	const order = FIELDS[view.sort] ?? "id",
		rows = view.academy.rows.filter( row =>
			(!view.filter.name ||
				row.name.toLowerCase().includes( view.filter.name.toLowerCase() )) &&
			(view.filter.grade === 5 || row.grade === view.filter.grade + 1) &&
			(view.filter.kind === 2 || row.kind === view.filter.kind)
		).sort( ( a, b ) => {
			const av = a[order], bv = b[order];
			return (typeof av === "number" && typeof bv === "number" ?
				av - bv :
				String( av ).localeCompare( String( bv ) )) * (view.ascending ? 1 : -1);
		} );
	const projected = academyLayout( {
		data: view.guideData,
		state: { ...view.academy, rows },
		selected: view.selection,
		x: ax,
		y: ay,
		clip: frame.full,
		size: frame.resources.size,
		text: ( s, rect, clip, color, style ) => frame.text.quads( s, rect, clip, color, style ),
		measure: ( value, fontIndex ) => frame.text.run( value, 0, fontIndex ).width,
		hover: frame.hover,
		pressed: frame.pressed,
		filter: { name: view.name, grade: view.grade, kind: view.kind, open: view.comboOpen },
		level: view.level
	} );
	frame.quads.push( ...projected.quads );
	frame.paths.push( ...projected.paths );
	frame.controls.push( ...projected.controls );
	draw.endWindow( admission );
}
