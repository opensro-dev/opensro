/*
===========================================================================

battle-arena-step.ts - the Battle Arena panel's window and confirmation step

The Battle Arena panel step: the rule-select window and the confirm box over
it. The arena HUD owns the state; ui.ts keeps its drawing and modal
primitives.

===========================================================================
*/
import type { UiControl } from "@/engine/contracts/ui";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { battleArenaConfirmLine } from "./battle-arena-view";
import { battleArenaWindow } from "./battle-arena-window";

/*
================
BattleArenaStepPaint

The coordinator's window operations and modal helpers, lent by ui.ts.
================
*/
export interface BattleArenaStepPaint {
	drawOpsWindow( operation: ReturnType<typeof battleArenaWindow> ): void;
	modalWindow( body: () => void ): UiControl[];
	simpleMessageBox( box: { title: string; lines: string[]; yes: string; no: string; } ): void;
}

/*
================
BattleArenaStepView

One frame of the Battle Arena panel step.
================
*/
export interface BattleArenaStepView {
	readonly frame: UiAuthoredFrame;
	readonly hud: { state(): Parameters<typeof battleArenaWindow>[1]["state"]; };
	readonly guild: Parameters<typeof battleArenaWindow>[1]["guild"];
	readonly copy: ( key: string ) => string;
}

/*
================
drawBattleArenaStep

Draws the arena window and returns the confirm box's controls when the
selected rule asks one, otherwise undefined.
================
*/
export function drawBattleArenaStep(
	paint: BattleArenaStepPaint,
	view: BattleArenaStepView
): UiControl[] | undefined {
	const state = view.hud.state();
	paint.drawOpsWindow(
		battleArenaWindow( view.frame, {
			state,
			guild: view.guild,
			copy: view.copy
		} )
	);
	const question = battleArenaConfirmLine( { state, copy: view.copy } );
	if ( !question ) return undefined;
	// In front of the window: the rule select's confirm is a confirm box over it.
	return paint.modalWindow( () => {
		paint.simpleMessageBox( {
			title: view.copy( "UIIT_STT_CONFIRM_BOX" ),
			lines: [ question ],
			yes: "battle-arena-confirm-yes",
			no: "battle-arena-confirm-no"
		} );
	} );
}
