/*
===========================================================================

guild-window-step.ts - the Guild panel's window step

The compact community page and the desktop guild window: the compact page
when the viewport is narrow, otherwise the authored guild window, followed
by the friend and letter dialogs.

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
	laterPanel(): boolean;
}

/*
================
GuildWindowStepResult

The state updated by the step; the caller writes it back.
================
*/
export interface GuildWindowStepResult {
	readonly socialPage: number;
	readonly friendSelected: number;
	readonly friendOffset: number;
}

/*
================
drawGuildWindowStep

Draws the compact community page or the desktop guild window, then the
friend and letter dialogs. Returns the kept page, selection and offset.
================
*/
export function drawGuildWindowStep(
	frame: UiAuthoredFrame,
	paint: CompactPaint & GuildPaint,
	view: GuildWindowStepView
): GuildWindowStepResult {
	const social = view.game?.social, friends = view.game?.friends?.rows ?? [];
	if ( view.compact ) {
		const admission = paint.beginWindow( frame );
		const result = drawCompactCommunityPage( frame, paint, {
			width: view.width,
			height: view.height,
			guildTab: view.guildTab,
			hudData: view.hudData,
			social,
			friends,
			socialMember: view.socialMember,
			socialPage: view.socialPage,
			friendSelected: view.friendSelected,
			friendOffset: view.friendOffset,
			sort: view.list.sort,
			descending: view.list.descending,
			nameMode: view.list.nameMode,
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
			copy: view.copy
		} );
		(paint.endWindow as (
			frame: UiAuthoredFrame,
			mark: readonly [number, number, number, number],
			owner?: string
		) => void)( frame, admission, "compact-guild" );
		if ( view.friendDialog ) view.friendDialogBox();
		if ( view.letterHud.deleting() ) {
			view.letterHud.dialogBox( frame );
			view.syncControls();
		}
		return {
			socialPage: result.socialPage,
			friendSelected: result.friendSelected,
			friendOffset: result.friendOffset
		};
	}
	if ( !view.laterPanel() ) {
		const result = drawGuildWindow( frame, paint as GuildPaint, {
			tab: view.guildTab,
			hudData: view.hudData,
			social,
			socialMember: view.socialMember,
			friends: {
				rows: friends,
				selected: view.friendSelected,
				offset: view.friendOffset
			},
			info: {
				list: view.list,
				noticeOpen: view.noticeOpen,
				noticePanel: view.noticePanel,
				grantOpen: view.grantOpen,
				grantRows: () => view.grantRows( view.grantRowCount ),
				grantRowCount: view.grantRowCount,
				grantRights: view.grantRights
			},
			unionOrder: view.unionOrder,
			war: view.war,
			letters: view.letterHud,
			letterPaint: view.letterPaint,
			copy: view.copy
		} );
		view.settleList( result.memberOffset );
		if ( view.friendDialog ) view.friendDialogBox();
		if ( view.letterHud.deleting() ) {
			view.letterHud.dialogBox( frame );
			view.syncControls();
		}
		return {
			socialPage: view.socialPage,
			friendSelected: result.friendSelected,
			friendOffset: result.friendOffset
		};
	}
	return {
		socialPage: view.socialPage,
		friendSelected: view.friendSelected,
		friendOffset: view.friendOffset
	};
}
