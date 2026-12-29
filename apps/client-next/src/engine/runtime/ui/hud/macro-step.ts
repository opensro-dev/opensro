/*
===========================================================================

macro-step.ts - the macro and auto-potion window step

Builds the view all three windows share, then draws one of them: the
unified auto-potion window, the later skin's macro window, or the classic
macro window while that skin is off or still loading.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import { autoPotionEntry } from "@/engine/foundation/gameplay/auto-potion";
import type { HudData, UiAuthoredFrame } from "../frame/frame-contract";
import { macroAcquiredSkills } from "./sro-macro-hud";
import { drawSroMacro, macroPotionStock } from "./sro-macro-window";
import { drawUnifiedPotion } from "./unified-potion-window";
import { drawV1696Macro } from "./v1696-macro-window";

type MacroView = Parameters<typeof drawSroMacro>[2];
type MacroPaint = Parameters<typeof drawSroMacro>[1];
type V1696MacroView = Parameters<typeof drawV1696Macro>[2];

/*
================
MacroStepView

One frame of the macro/auto-potion step.
================
*/
export interface MacroStepView {
	readonly frame: UiAuthoredFrame;
	readonly paint: MacroPaint;
	readonly game: GameplayState;
	readonly live: MacroView["live"];
	readonly hudData: HudData | null | undefined;
	readonly hud: MacroView["hud"];
	readonly huntPreferences: MacroView["huntPreferences"];
	readonly skillEditor: MacroView["skillEditor"];
	readonly iconPath: MacroView["iconPath"];
	readonly copy: ( key: string ) => string;
	readonly windows: V1696MacroView["windows"];
	readonly v1696Copy: V1696MacroView["copy"];
	// A drag that began on the classic window.
	readonly carriedFallback: boolean;
	// Set when the auto-potion window is the open one.
	readonly recovery: { readonly enabled: boolean; readonly transport: Parameters<typeof autoPotionEntry>[0]; } | null;
}

/*
================
drawMacroStep
================
*/
export function drawMacroStep( view: MacroStepView ) {
	const { game, iconPath } = view;
	const inventory = game.inventory ?? [];
	const macroView: MacroView = {
		hud: view.hud,
		live: view.live,
		huntPreferences: view.huntPreferences,
		skillEditor: view.skillEditor,
		acquired: macroAcquiredSkills(
			game.skills ?? [],
			game.skillIndex,
			view.hudData?.skillUi.skills
		).map( skill => ({
			...skill,
			// skillUi / NameSymbol → "Castle shield"; Codename is a fallback.
			name: view.copy( skill.nameSymbol ?? skill.name ) || skill.name
		}) ),
		skillIndex: game.skillIndex,
		potionStock: macroPotionStock( inventory, iconPath ),
		inventory,
		iconPath
	};
	if ( view.recovery ) {
		const transport = autoPotionEntry( view.recovery.transport );
		drawUnifiedPotion( view.frame, view.paint, view.copy, {
			...macroView,
			enabled: view.recovery.enabled,
			transportEnabled: transport.enabled,
			transportPercent: transport.percent
		} );
		return;
	}
	if (
		// Keep the fallback grid stationary during a drag while the later skin loads.
		view.carriedFallback || !view.windows.enabled() ||
		!drawV1696Macro( view.frame, view.paint, {
			...macroView,
			windows: view.windows,
			copy: view.v1696Copy
		} )
	) {
		drawSroMacro( view.frame, view.paint, macroView, view.copy );
	}
}
