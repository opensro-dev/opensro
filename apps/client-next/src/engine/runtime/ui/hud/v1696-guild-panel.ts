/*
===========================================================================

v1696-guild-panel.ts - the guild and blocking panels, later skin step

Port-only, not native (v1.696 interface, #5118): the guild and community
pages under the later skin, over the v1.150 state and click ids. False
keeps the v1.150 window for this frame (the skin is off or the layouts are
still loading). The note tab draws the later mailbox list over the v1.150
letter wire.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { GuildMember, GuildWar, SocialState } from "@/engine/foundation/gameplay/social";
import { guildSelf } from "@/engine/foundation/gameplay/social-roster";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type { CloseControlId, HudData, UiAuthoredFrame } from "../frame/frame-contract";
import type { createBlockListHud } from "./block-list-hud";
import type { createLetterHud } from "./letter-hud";
import type { LetterHudPaint } from "./letter-windows";
import { drawV1696Guild } from "./v1696-guild-window";
import type { V1696Windows } from "./v1696-windows";

type GuildInput = Parameters<typeof drawV1696Guild>[1];

/*
================
GuildPanelWarHud

The war state owner's reads, lent by ui.ts.
================
*/
interface GuildPanelWarHud {
	reconcile( social: SocialState | undefined ): void;
	order( rows: readonly GuildWar[] ): readonly GuildWar[];
	members( members: readonly GuildMember[] ): GuildInput["warMembers"];
	state(): GuildInput["warState"];
}

/*
================
GuildPanelGrantHud

The grant powers owner's reads, lent by ui.ts.
================
*/
interface GuildPanelGrantHud {
	isOpen(): boolean;
	visible( count: number, limit: number ): GuildInput["grantRows"];
	span(): { readonly first: number; readonly total: number; };
	canScroll( delta: number ): boolean;
}

/*
================
GuildPanelUnionHud

The union list order, lent by ui.ts.
================
*/
interface GuildPanelUnionHud {
	order<T extends { readonly name: string; readonly level: number; }>( rows: readonly T[] ): T[];
}

/*
================
V1696GuildPanelPaint

The coordinator steps the panel borrows: window admission, close control,
the letter edit painter and the child dialogs that stay in ui.ts.
================
*/
export interface V1696GuildPanelPaint {
	beginWindow(): readonly [number, number, number, number];
	endWindow( admission: readonly [number, number, number, number] ): void;
	closeButton( x: number, y: number, id: CloseControlId ): void;
	readonly letterPaint: LetterHudPaint;
	friendDialogBox(): void;
	syncControls(): void;
	guildIntroduceWindow(): void;
}

/*
================
V1696GuildPanelView

One panel draw: the page name and tab, the windows and social state, the
kept list and page state, the grant and notice owners, and the war, union,
block and letter owners.
================
*/
export interface V1696GuildPanelView {
	readonly name: "Guild" | "Blocking";
	readonly tab: number;
	readonly noteTab: boolean;
	readonly hudData: HudData;
	readonly game: GameplayState | null;
	readonly windows: V1696Windows;
	readonly copy: ( key: string ) => string;
	readonly socialMember: number;
	readonly guildMemberOffset: number;
	readonly guildSort: number;
	readonly guildDescending: boolean;
	readonly guildNameMode: number;
	readonly gpHistoryOffset: number;
	readonly friendSelected: number;
	readonly friendOffset: number;
	readonly friendDialog: boolean;
	readonly grantRights: readonly number[];
	readonly grantCapacity: number;
	readonly letterLimit: number;
	readonly guildWarHud: GuildPanelWarHud;
	readonly grantPowerHud: GuildPanelGrantHud;
	readonly guildNoticeHud: { isOpen(): boolean; };
	readonly unionHud: GuildPanelUnionHud;
	readonly blockList: ReturnType<typeof createBlockListHud>;
	readonly letterHud: ReturnType<typeof createLetterHud>;
}

/*
================
V1696GuildPanelResult

The state the panel clamped and kept; the caller writes it back.
================
*/
export interface V1696GuildPanelResult {
	readonly drawn: boolean;
	readonly guildMemberOffset: number;
	readonly gpHistoryOffset: number;
	readonly gpHistoryRange: number;
	readonly friendOffset: number;
	readonly friendSelected: number;
}

const NOTHING: V1696GuildPanelResult = {
	drawn: false,
	guildMemberOffset: 0,
	gpHistoryOffset: 0,
	gpHistoryRange: 0,
	friendOffset: 0,
	friendSelected: 0
};

/*
================
drawV1696GuildPanel

The later-skin guild or blocking panel: draws through drawV1696Guild,
closes over its admissions, opens the letter child window and the guild
dialog, and returns the state fields it clamped.
================
*/
export function drawV1696GuildPanel(
	frame: UiAuthoredFrame,
	paint: V1696GuildPanelPaint,
	view: V1696GuildPanelView
): V1696GuildPanelResult {
	const { game, letterHud, blockList } = view;
	const letterRows = letterHud.v1696Rows( game, view.tab ),
		social = game?.social,
		admission = paint.beginWindow();
	view.guildWarHud.reconcile( social );
	const result = drawV1696Guild( frame, {
		windows: view.windows,
		tab: view.tab,
		social,
		socialMember: view.socialMember,
		guildMemberOffset: view.guildMemberOffset,
		guildSort: view.guildSort,
		guildDescending: view.guildDescending,
		guildNameMode: view.guildNameMode,
		countries: view.hudData.countries,
		grantOpen: view.grantPowerHud.isOpen(),
		grantRows: view.grantPowerHud.visible( view.grantCapacity, view.grantCapacity ),
		grantFirst: view.grantPowerHud.span().first,
		grantTotal: view.grantPowerHud.span().total,
		grantRights: view.grantRights,
		grantEditable: guildSelf( social )?.grade === 0,
		grantCanPrevious: view.grantPowerHud.canScroll( -1 ),
		grantCanNext: view.grantPowerHud.canScroll( 1 ),
		noticeOpen: view.guildNoticeHud.isOpen(),
		gpHistory: social?.gpHistory,
		gpHistoryOffset: view.gpHistoryOffset,
		unionRows: view.unionHud.order( social?.alliances ?? [] ),
		warRows: view.guildWarHud.order( social?.wars ?? [] ),
		warMembers: view.guildWarHud.members( social?.guild?.members ?? [] ),
		warState: view.guildWarHud.state(),
		friends: game?.friends,
		friendOffset: view.friendOffset,
		friendSelected: view.friendSelected,
		blockTab: blockList.state().tab,
		blockOffset: blockList.state().offset,
		blockSelected: blockList.state().selected,
		blockedWhisper: game?.chat?.blocked ?? [],
		blockedAll: blockList.state().own,
		blockPending: !!game?.chat?.blockPending,
		blockError: game?.chat?.blockError ?? null,
		letterRows,
		letterSelected: letterHud.selected(),
		letterOffset: letterHud.offset(),
		letterLimit: view.letterLimit,
		copy: view.copy
	} );
	if ( !result.drawn || !result.rect ) {
		// Nothing drew: drop the admitted common paths before v1.150 admits its own.
		frame.paths.length = admission[3];
		return NOTHING;
	}
	blockList.sync( result );
	if ( view.noteTab ) letterHud.syncOffset( result.letterOffset );
	const r = result.rect;
	paint.closeButton( r[0] + r[2] - 19, r[1] + 2, panelCloseId( view.name ) );
	// The read and write windows stay v1.150's popups over the later list.
	if ( view.noteTab ) letterHud.childWindow( frame, paint.letterPaint, view.hudData );
	paint.endWindow( admission );
	if ( view.name === "Guild" && view.friendDialog ) paint.friendDialogBox();
	if ( view.noteTab && letterHud.deleting() ) {
		letterHud.dialogBox( frame );
		paint.syncControls();
	}
	if ( view.name === "Guild" ) paint.guildIntroduceWindow();
	return {
		drawn: true,
		guildMemberOffset: result.guildMemberOffset,
		gpHistoryOffset: result.gpHistoryOffset,
		gpHistoryRange: result.gpHistoryRange,
		friendOffset: result.friendOffset,
		friendSelected: result.friendSelected
	};
}
