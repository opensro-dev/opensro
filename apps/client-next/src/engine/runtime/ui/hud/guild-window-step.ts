/*
===========================================================================

guild-window-step.ts - the Guild panel's window step

The compact community page when the viewport is narrow, otherwise the later
skin's guild panel (v1.696 interface, #5118) or the v1.150 guild window. The
friend and letter dialogs follow; the later panel draws its own.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { HudData, UiAuthoredFrame } from "../frame/frame-contract";
import { drawCompactCommunityPage } from "./community-compact-page";
import { drawGuildWindow } from "./guild-window";

type CompactView = Parameters<typeof drawCompactCommunityPage>[2];
type GuildView = Parameters<typeof drawGuildWindow>[2];
type CompactPaint = Parameters<typeof drawCompactCommunityPage>[1];
type GuildPaint = Parameters<typeof drawGuildWindow>[1];
type WindowMark = ReturnType<GuildPaint["beginWindow"]>;

// The compact page's controls belong to this owner.
const COMPACT_OWNER = "compact-guild";

/*
================
GuildWindowStepPaint

What both windows draw with, and a window end that names an owner.
================
*/
export type GuildWindowStepPaint = CompactPaint & GuildPaint & {
	endWindow( frame: UiAuthoredFrame, mark: WindowMark, owner?: string ): void;
};

/*
================
GuildWindowStepView

One frame of the Guild panel step.
================
*/
export interface GuildWindowStepView {
	readonly compact: boolean;
	readonly width: number;
	readonly height: number;
	readonly guildTab: number;
	readonly hudData: HudData;
	readonly game: GameplayState | null | undefined;
	readonly list: GuildView["info"]["list"];
	readonly socialMember: number;
	readonly socialPage: number;
	readonly friendSelected: number;
	readonly friendOffset: number;
	readonly noticeOpen: boolean;
	readonly noticePanel: CompactView["noticePanel"];
	readonly grantOpen: boolean;
	readonly grantRows: CompactView["grantRows"];
	readonly grantCanScroll: CompactView["grantCanScroll"];
	readonly grantRowCount: number;
	readonly grantRights: CompactView["grantRights"];
	readonly unionOrder: CompactView["unionOrder"];
	readonly war: CompactView["war"];
	readonly letterHud: CompactView["letterHud"] & GuildView["letters"] & {
		deleting(): boolean;
		dialogBox( frame: UiAuthoredFrame ): void;
	};
	readonly letterPaint: CompactView["letterPaint"];
	readonly copy: ( key: string ) => string;
	readonly friendDialog: boolean;
	friendDialogBox(): void;
	syncControls(): void;
	settleList( offset: number ): void;
	// Draws the later skin's panel and keeps its own state. False: nothing drew.
	laterPanel(): boolean;
}

/*
================
GuildWindowStepResult

The page, friend choice and friend scroll, clamped to their rows, for the
caller to keep.
================
*/
export interface GuildWindowStepResult {
	readonly socialPage: number;
	readonly friendSelected: number;
	readonly friendOffset: number;
}

/*
================
drawCompactWindow
================
*/
function drawCompactWindow(
	frame: UiAuthoredFrame,
	paint: GuildWindowStepPaint,
	view: GuildWindowStepView
): GuildWindowStepResult {
	const { list, game } = view, admission = paint.beginWindow( frame );
	const result = drawCompactCommunityPage( frame, paint, {
		width: view.width,
		height: view.height,
		guildTab: view.guildTab,
		hudData: view.hudData,
		socialMember: view.socialMember,
		socialPage: view.socialPage,
		friendSelected: view.friendSelected,
		friendOffset: view.friendOffset,
		noticeOpen: view.noticeOpen,
		noticePanel: view.noticePanel,
		grantOpen: view.grantOpen,
		grantRows: view.grantRows,
		grantCanScroll: view.grantCanScroll,
		grantRights: view.grantRights,
		unionOrder: view.unionOrder,
		war: view.war,
		letterHud: view.letterHud,
		letterPaint: view.letterPaint,
		copy: view.copy,
		social: game?.social,
		friends: game?.friends?.rows ?? [],
		sort: list.sort,
		descending: list.descending,
		nameMode: list.nameMode
	} );
	paint.endWindow( frame, admission, COMPACT_OWNER );
	return result;
}

/*
================
drawDesktopWindow
================
*/
function drawDesktopWindow(
	frame: UiAuthoredFrame,
	paint: GuildWindowStepPaint,
	view: GuildWindowStepView
): GuildWindowStepResult {
	const { game, grantRowCount } = view;
	const { memberOffset, friendSelected, friendOffset } = drawGuildWindow( frame, paint, {
		tab: view.guildTab,
		hudData: view.hudData,
		social: game?.social,
		socialMember: view.socialMember,
		friends: { rows: game?.friends?.rows ?? [], selected: view.friendSelected, offset: view.friendOffset },
		info: {
			list: view.list,
			noticeOpen: view.noticeOpen,
			noticePanel: view.noticePanel,
			grantOpen: view.grantOpen,
			grantRows: () => view.grantRows( grantRowCount ),
			grantRowCount,
			grantRights: view.grantRights
		},
		unionOrder: view.unionOrder,
		war: view.war,
		letters: view.letterHud,
		letterPaint: view.letterPaint,
		copy: view.copy
	} );
	view.settleList( memberOffset );
	return { socialPage: view.socialPage, friendSelected, friendOffset };
}

/*
================
drawGuildWindowStep

Undefined when the later panel drew: it already kept its own clamped friend
choice and scroll, and this step's values are the ones from before.
================
*/
export function drawGuildWindowStep(
	frame: UiAuthoredFrame,
	paint: GuildWindowStepPaint,
	view: GuildWindowStepView
): GuildWindowStepResult | undefined {
	if ( !view.compact && view.laterPanel() ) return undefined;
	const result = view.compact ? drawCompactWindow( frame, paint, view ) : drawDesktopWindow( frame, paint, view );
	if ( view.friendDialog ) view.friendDialogBox();
	if ( view.letterHud.deleting() ) {
		view.letterHud.dialogBox( frame );
		view.syncControls();
	}
	return result;
}
