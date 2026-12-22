/*
===========================================================================

job-standings.ts - job guild standings and personal weekly progress

Keep the personal week separate from the published results.

===========================================================================
*/
import { portWindowTile, type WindowBoxSpec } from "@/engine/foundation/ui/window-box";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { JOB_MARKS } from "@/engine/foundation/ui/name-visibility";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { JobContributionSelf, JobRankPage } from "@/engine/foundation/gameplay/job-rank";
import { JOB_RANK_CONTRIBUTION } from "@/engine/foundation/gameplay/job-guild";
import type { JobRankList } from "@/engine/foundation/gameplay/job-guild";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { HudDrawPrimitives } from "./hud-draw";
/*
================
StandingsPaint

Frame operations used by the job ranking window.
================
*/
export type StandingsPaint = Pick<HudDrawPrimitives, "rect" | "button" | "image" | "beginWindow" | "closeButton"> & {
	endWindow( frame: UiAuthoredFrame, mark: readonly [number, number, number, number], owner: string ): void;
	windowOrigin( frame: UiAuthoredFrame, spec: { name: string; initial: UiRect; id: string; } ): UiRect;
	windowBox(
		frame: UiAuthoredFrame,
		spec: WindowBoxSpec
	): void;
};

const WIDTH = 516, HEIGHT = 476, INSET = 16, BODY = WIDTH - 2 * INSET;
const ROW = 27, ROW_TOP = 153, FOOT = 435;
const GOLD = [ 1, .83, .47, 1 ] as const;
const FADED = [ .74, .73, .68, 1 ] as const;
const JADE = [ .45, .94, .81, 1 ] as const;
const PODIUM = [ GOLD, [ .82, .9, 1, 1 ], [ 1, .65, .42, 1 ] ] as const;
const NAMES = [ "", "Trader", "Thief", "Hunter" ] as const;
const DARK = [ .025, .035, .038, .97 ] as const;
const STRIPE = [ .072, .081, .09, .96 ] as const;
const RULE = [ .54, .43, .25, .58 ] as const;
const SELF = [ .045, .18, .16, .96 ] as const;
const HEADER = [ .17, .145, .105, .97 ] as const;
type Color = UiQuad["color"];

/*
================
drawJobStandings

Draw the personal summary above the current page of results.
================
*/
export function drawJobStandings(
	frame: UiAuthoredFrame,
	panel: string,
	draw: StandingsPaint,
	rank: Pick<JobRankList, "job" | "kind"> & { page: number; },
	page: JobRankPage,
	own: JobContributionSelf | null,
	total: number
) {
	const mark = draw.beginWindow( frame );
	const [x, y] = draw.windowOrigin( frame, {
		name: panel,
		initial: [
			Math.max( 0, Math.floor( (frame.w - WIDTH) / 2 ) ),
			Math.max( 0, Math.floor( (frame.h - HEIGHT) / 2 ) ),
			WIDTH,
			HEIGHT
		],
		id: "window-drag:" + panel
	} );
	const weekly = rank.kind === JOB_RANK_CONTRIBUTION;
	const metric = rank.job === 1 ? "Donations" : "Contribution";
	const role = NAMES[rank.job];
	const left = x + INSET;
	/*
	================
	box

	Position a plate relative to the body inset.
	================
	*/
	const box = ( dx: number, dy: number, w: number, h: number, color: Color ) =>
		draw.rect( frame, { r: [ left + dx, y + dy, w, h ], color } );
	/*
	================
	text

	Clip a label to its column.
	================
	*/
	function text(
		value: string,
		dx: number,
		dy: number,
		w: number,
		h: number,
		color: Color = frame.white,
		align: 0 | 1 | 2 = 0
	) {
		const r: UiRect = [ left + dx, y + dy, w, h ];
		frame.quads.push(
			...frame.text.quads( value, r, r, color, { hAlign: align, vAlign: 1, overflow: "ellipsis" } )
		);
	}
	draw.windowBox( frame, {
		tile: portWindowTile(),
		title: role + (weekly ? "  /  Weekly " + metric : "  /  Activity rankings"),
		x,
		y,
		width: WIDTH,
		height: HEIGHT
	} );
	draw.closeButton( frame, x + WIDTH - 26, y + 10, "job-rank-close" );
	box( 0, 39, BODY, 55, DARK );
	box( 0, 39, 2, 55, GOLD );
	draw.image( frame, {
		r: [ left + 14, y + 52, 28, 28 ],
		path: nativeImage( "Media/interface/ifcommon/" + JOB_MARKS[rank.job - 1] + ".ddj" )
	} );
	text( weekly ? "Your score this week" : role + " guild", 54, 44, 240, 21, GOLD );
	text(
		own ? own.alias + "   /   Grade " + own.grade : "No personal entry for this job",
		54,
		65,
		278,
		20,
		own ? frame.white : FADED
	);
	text( weekly ? metric : "Listed players", 330, 44, 140, 21, FADED, 2 );
	text(
		weekly ? (own ? Number( own.amount ).toLocaleString( "en-US" ) : "-") : total.toLocaleString( "en-US" ),
		330,
		65,
		140,
		20,
		JADE,
		2
	);
	text( weekly ? "Latest weekly standings" : "Last week by grade and experience", 0, 96, 260, 28, GOLD );
	text( total === 1 ? "1 entry" : total.toLocaleString( "en-US" ) + " entries", 286, 96, 198, 28, FADED, 2 );
	box( 0, 125, BODY, 28, HEADER );
	box( 0, 152, BODY, 1, RULE );
	text( "Rank", 0, 125, 48, ROW, GOLD, 1 );
	text( "Job alias", 56, 125, 138, ROW, GOLD );
	text( "Grade", 199, 125, 54, ROW, GOLD, 1 );
	if ( weekly ) text( metric, 260, 125, 210, ROW, GOLD, 2 );
	else {
		text( "Progress", 258, 125, 72, ROW, GOLD, 1 );
		text( "Job title", 342, 125, 136, ROW, GOLD );
	}
	box( 0, ROW_TOP, BODY, ROW * 10, DARK );
	page.slots.forEach( ( slot, i ) => {
		const dy = ROW_TOP + i * ROW;
		const self = !!own && own.alias === slot[11];
		const podium = PODIUM[Number( slot[10] ) - 1];
		if ( self || i % 2 ) box( 0, dy, BODY, ROW, self ? SELF : STRIPE );
		if ( podium ) box( 0, dy + 4, 3, ROW - 8, podium );
		text( slot[10] ?? "", 0, dy, 48, ROW, podium ?? FADED, 1 );
		text( slot[11] ?? "", 56, dy, 138, ROW, self ? JADE : frame.white );
		text( slot[12] ?? "", 199, dy, 54, ROW, FADED, 1 );
		if ( weekly ) {
			text( slot[13] ?? "", 260, dy, 210, ROW, podium ?? frame.white, 2 );
			return;
		}
		const progress = Math.min( 100, Number.parseInt( slot[13] ?? "0", 10 ) || 0 );
		box( 263, dy + 21, 62, 2, RULE );
		box( 263, dy + 21, Math.round( progress * 62 / 100 ), 2, JADE );
		text( slot[13] ?? "", 258, dy, 72, 22, JADE, 1 );
		text( slot[14] ?? "", 342, dy, 138, ROW );
	} );
	if ( !page.slots.length ) {
		text(
			weekly ? "No weekly scores published yet." : "No activity recorded last week.",
			0,
			ROW_TOP + 100,
			BODY,
			ROW,
			FADED,
			1
		);
	}
	box( 0, ROW_TOP + ROW * 10, BODY, 1, RULE );
	draw.button( frame, {
		id: "job-rank-prev",
		value: "Previous",
		x: left + 94,
		y: y + FOOT,
		width: 88,
		disabled: rank.page === 0
	} );
	text( "Page " + (rank.page + 1) + " / " + page.pages, 182, FOOT, 120, 24, frame.white, 1 );
	draw.button( frame, {
		id: "job-rank-next",
		value: "Next",
		x: left + 302,
		y: y + FOOT,
		width: 88,
		disabled: rank.page + 1 >= page.pages
	} );
	draw.endWindow( frame, mark, "service:" + panel );
}
