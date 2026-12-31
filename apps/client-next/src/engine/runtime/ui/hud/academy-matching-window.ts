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
import type { AcademyListing } from "@/engine/foundation/gameplay/academy";
import { academyLayout } from "@/engine/foundation/ui/academy-layout";
import { frameRing, nativeFrameParts } from "@/engine/foundation/ui/frame-ring";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type { UiAuthoredFrame, WindowPaint } from "../frame/frame-contract";

const PANEL = "Academy Matching";
const FRAME_PARTS = nativeFrameParts( "Media/interface/frame/mframe_wnd_" );
const WINDOW_WIDTH = 786;
const WINDOW_HEIGHT = 482;
const CLOSE_RIGHT = 760;
const CLOSE_TOP = 10;
// The two filter lists' last entries, which let every grade and kind through.
const ANY_GRADE = 5;
const ANY_KIND = 2;
// What each column's button sorts by.
const FIELDS: Readonly<Record<string, keyof AcademyListing>> = {
	ID_BTN: "id",
	LEVEL_BTN: "level",
	RACE_BTN: "model",
	NAME_BTN: "name",
	GRADUATE_BTN: "graduates",
	NUM_BTN: "students",
	GRADE_BTN: "grade"
};

type AcademyMatchingPaint = Pick<WindowPaint, "beginWindow" | "endWindow" | "windowOrigin" | "closeButton"> & {
	frameCaption( frame: UiAuthoredFrame, caption: string, r: UiRect ): void;
};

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
listed

The rows the filter lets through, in the picked column's order.
================
*/
function listed( { academy, filter, sort, ascending }: AcademyMatchingView ): AcademyListing[] {
	const order = FIELDS[sort] ?? "id", name = filter.name.toLowerCase(), direction = ascending ? 1 : -1;
	const rows = academy.rows.filter( row =>
		row.name.toLowerCase().includes( name ) &&
		(filter.grade === ANY_GRADE || row.grade === filter.grade + 1) &&
		(filter.kind === ANY_KIND || row.kind === filter.kind)
	);
	return rows.sort( ( a, b ) => {
		const av = a[order], bv = b[order];
		const compared = typeof av === "number" && typeof bv === "number" ?
			av - bv :
			String( av ).localeCompare( String( bv ) );
		return compared * direction;
	} );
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
	const { full, resources, text, hover, pressed } = frame, mark = draw.beginWindow( frame );
	const [x, y] = draw.windowOrigin( frame, {
		name: PANEL,
		initial: [
			Math.max( 0, (frame.w - WINDOW_WIDTH) / 2 ),
			Math.max( 0, (frame.h - WINDOW_HEIGHT) / 2 ),
			WINDOW_WIDTH,
			WINDOW_HEIGHT
		]
	} );
	const r: UiRect = [ x, y, WINDOW_WIDTH, WINDOW_HEIGHT ];
	frame.blocks.push( r );
	frame.quads.push( ...frameRing( r, FRAME_PARTS, FRAME_PARTS.map( resources.size ), full ) );
	draw.frameCaption( frame, view.title, r );
	draw.closeButton( frame, x + CLOSE_RIGHT, y + CLOSE_TOP, panelCloseId( PANEL ) );
	const projected = academyLayout( {
		data: view.guideData,
		state: { ...view.academy, rows: listed( view ) },
		selected: view.selection,
		x,
		y,
		clip: full,
		size: resources.size,
		text: ( s, rect, clip, color, style ) => text.quads( s, rect, clip, color, style ),
		measure: ( value, fontIndex ) => text.run( value, 0, fontIndex ).width,
		hover,
		pressed,
		filter: { name: view.name, grade: view.grade, kind: view.kind, open: view.comboOpen },
		level: view.level
	} );
	frame.quads.push( ...projected.quads );
	frame.paths.push( ...projected.paths );
	frame.controls.push( ...projected.controls );
	draw.endWindow( frame, mark );
}
