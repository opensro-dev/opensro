/*
===========================================================================

board-windows.ts - draws the unique status, unique history and ranking boards

Port-only, not native (#3531, #4961, #4960). Each board's view module lists
its shapes and its hud module owns its state; around them stand the same
steps: the remembered place, the HUD's own chrome and the scrolled list.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { DynamicRankingFeed } from "@/engine/contracts/dynamic-ranking";
import type { UniqueHistoryFeed } from "@/engine/contracts/unique-history";
import type { UniqueStatusFeed } from "@/engine/contracts/unique-status";
import { panelCloseId, type UiPanel } from "@/engine/foundation/ui/panels";
import { portWindowTile } from "@/engine/foundation/ui/window-box";
import { type BoardOp, windowOpPictures } from "@/engine/foundation/ui/window-ops";
import type { ScrolledOpsPaint, UiFrame } from "../frame/frame-contract";
import type { createDynamicRankingHud } from "./dynamic-ranking-hud";
import { DYNAMIC_RANKING_HEIGHT, DYNAMIC_RANKING_WIDTH, dynamicRankingView } from "./dynamic-ranking-view";
import { browserNoticeState } from "./browser-notice";
import type { createUniqueHistoryHud } from "./unique-history-hud";
import { UNIQUE_HISTORY_HEIGHT, UNIQUE_HISTORY_WIDTH, uniqueHistoryView } from "./unique-history-view";
import type { createUniqueStatusHud } from "./unique-status-hud";
import { UNIQUE_STATUS_HEIGHT, UNIQUE_STATUS_WIDTH, uniqueStatusView } from "./unique-status-view";

// The close button's place, from the window's top right corner.
const CLOSE_RIGHT = 26, CLOSE_TOP = 10;

/*
================
BoardPaint
================
*/
export interface BoardPaint extends ScrolledOpsPaint {
	button(
		frame: UiFrame,
		spec: { id: string; value: string; x: number; y: number; width: number; disabled: boolean; selected: boolean; }
	): void;
}

// The list's place and lengths, which the hud scrolls by.
interface BoardList {
	readonly rect: UiRect;
	readonly total: number;
	readonly page: number;
}

/*
================
Board

One board: name keys its remembered place, view lists its shapes at the
window's place, and drawn hands its hud the list and the thumb's travel.
================
*/
interface Board {
	readonly panel: UiPanel;
	readonly name: string;
	readonly owner: string;
	readonly size: readonly [number, number];
	readonly view: ( origin: UiRect ) => { readonly ops: readonly BoardOp[]; readonly list: BoardList; };
	readonly drawn: ( list: BoardList, travel: number | undefined ) => void;
}

/*
================
paintBoardOps

Returns the scrollbar thumb's travel, when the board drew one.
================
*/
function paintBoardOps( frame: UiFrame, draw: BoardPaint, panel: UiPanel, ops: readonly BoardOp[] ) {
	let travel: number | undefined;
	frame.paths.push( ...windowOpPictures( ops ) );
	for ( const op of ops ) {
		const [x, y, width, height] = op.rect;
		if ( op.kind === "box" ) {
			draw.windowBox( frame, { title: op.title, x, y, width, height, tile: portWindowTile() } );
			draw.closeButton( frame, x + width - CLOSE_RIGHT, y + CLOSE_TOP, panelCloseId( panel ) );
		} else if ( op.kind === "action" ) {
			const { id, label: value, disabled = false, selected } = op;
			draw.button( frame, { id, value, x, y, width, disabled, selected } );
		} else if ( op.kind === "scrollbar" ) {
			travel = draw.paintScrollbarOp( frame, op );
		} else {
			draw.paintWindowOp( frame, op );
		}
	}
	return travel;
}

/*
================
drawBoard

Opens centred in the screen's upper part, then wherever the player left it.
================
*/
function drawBoard( frame: UiFrame, draw: BoardPaint, board: Board ) {
	const [width, height] = board.size, mark = draw.beginWindow( frame );
	const initial: UiRect = [ (frame.w - width) / 2, Math.max( 0, (frame.h - height) / 3 ), width, height ];
	const view = board.view( draw.windowOrigin( frame, { name: board.name, initial } ) );
	board.drawn( view.list, paintBoardOps( frame, draw, board.panel, view.ops ) );
	draw.endWindow( frame, mark, board.owner );
}

/*
================
drawUniqueStatus

timeMs is the simulation's clock, which the hud reads the server's from.
================
*/
export function drawUniqueStatus(
	frame: UiFrame,
	draw: BoardPaint,
	hud: ReturnType<typeof createUniqueStatusHud>,
	feed: UniqueStatusFeed | null,
	timeMs: number
) {
	drawBoard( frame, draw, {
		panel: "Unique Status",
		name: "UniqueStatus",
		owner: "unique-status",
		size: [ UNIQUE_STATUS_WIDTH, UNIQUE_STATUS_HEIGHT ],
		view: origin =>
			uniqueStatusView( {
				...hud.state(),
				origin,
				feed,
				draft: hud.draft(),
				dirty: hud.dirty(),
				notice: browserNoticeState(),
				hover: frame.hover,
				serverNowMs: hud.serverNowMs( feed, timeMs )
			}, frame.copy ),
		drawn: hud.noteDrawn
	} );
}

/*
================
drawUniqueHistory

Opening the panel asked the shard; until the answer comes the board waits.
================
*/
export function drawUniqueHistory(
	frame: UiFrame,
	draw: BoardPaint,
	hud: ReturnType<typeof createUniqueHistoryHud>,
	feed: UniqueHistoryFeed | null,
	timeMs: number
) {
	const serverNowMs = hud.serverNowMs( feed, timeMs );
	drawBoard( frame, draw, {
		panel: "Unique History",
		name: "UniqueHistory",
		owner: "unique-history",
		size: [ UNIQUE_HISTORY_WIDTH, UNIQUE_HISTORY_HEIGHT ],
		view: origin => uniqueHistoryView( { ...hud.state(), origin, feed, serverNowMs }, frame.copy ),
		drawn: hud.noteDrawn
	} );
}

/*
================
drawDynamicRanking
================
*/
export function drawDynamicRanking(
	frame: UiFrame,
	draw: BoardPaint,
	hud: ReturnType<typeof createDynamicRankingHud>,
	feed: DynamicRankingFeed | null
) {
	drawBoard( frame, draw, {
		panel: "Dynamic Ranking",
		name: "DynamicRanking",
		owner: "dynamic-ranking",
		size: [ DYNAMIC_RANKING_WIDTH, DYNAMIC_RANKING_HEIGHT ],
		view: origin => dynamicRankingView( { ...hud.state(), origin, feed }, frame.copy ),
		drawn: hud.noteDrawn
	} );
}
