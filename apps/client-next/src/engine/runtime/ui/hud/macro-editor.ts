/*
===========================================================================

macro-editor.ts - keep the T draft independent of Hunt and Skill changes

===========================================================================
*/
import type { UiView } from "@/engine/contracts/ui";
import type { ExperimentalOptions } from "@/engine/foundation/ui/experimental-options";
import { MACRO_POTION, macroAvailable, potionSlot, withPotionRowPercent } from "@/engine/foundation/gameplay/sro-macro";
import { type createSroMacroHud, MACRO_ID, MACRO_POTION_ROWS, macroAcquiredSkills } from "./sro-macro-hud";

type Editor = ReturnType<typeof createSroMacroHud>;

export function inventoryRecovery( view: UiView | null, options: ExperimentalOptions ) {
	const live = view?.gameplay?.sroMacro;
	return options.unifiedPotionRecovery && !!live && macroAvailable( live, MACRO_POTION );
}

function context( view: UiView, options: ExperimentalOptions, recovery: boolean ) {
	const name = view.gameplay?.social?.localName || view.session?.character || "";
	// A suspended skills draft must never write an older copy of Vigor over a T save.
	const saved = inventoryRecovery( view, options ) ? { ...options, macroPotionSliders: recovery } : options;
	return { saved, name };
}

export function beginRecovery( editor: Editor, view: UiView, options: ExperimentalOptions ) {
	const game = view.gameplay!;
	const live = game.sroMacro!;
	let potion = live.potion;
	for ( const row of [ ...MACRO_POTION_ROWS.character, ...MACRO_POTION_ROWS.pet ] ) {
		if ( !row.gauge ) continue;
		const entry = potionSlot( potion, row.slot );
		// The empty profile is all zeroes; an unconfigured row still starts at 50.
		if ( entry.a === 0 && !entry.item && !entry.b ) continue;
		const value = Math.max( 1, Math.min( 99, entry.a ) );
		if ( entry.a !== value ) potion = withPotionRowPercent( potion, row.slot, value );
	}
	editor.click(
		MACRO_ID + "options:0",
		{ ...live, potion },
		[],
		game.inventory,
		game.skillIndex,
		context( view, options, true )
	);
	return !!game.sroMacro?.potionOn;
}

export function editMacro(
	editor: Editor,
	id: string,
	view: UiView,
	options: ExperimentalOptions,
	board: Parameters<typeof macroAcquiredSkills>[2],
	enabled: boolean | undefined
) {
	const game = view.gameplay, recovery = enabled !== undefined;
	const local = context( view, options, recovery );
	const preferences = editor.preferences( local.saved );
	const commands = editor.click(
		id === "sro-macro-close" ? MACRO_ID + "close" : id,
		game?.sroMacro,
		recovery ? [] : macroAcquiredSkills( game?.skills ?? [], game?.skillIndex, board ),
		game?.inventory ?? [],
		game?.skillIndex,
		local
	).filter( command => {
		if ( command.kind !== "macro-save" || !inventoryRecovery( view, options ) ) return true;
		return (command.macro === MACRO_POTION) === recovery;
	} );
	const confirm = id === MACRO_ID + "save" && commands.length > 0;
	if ( confirm && enabled !== undefined && game?.sroMacro && enabled !== game.sroMacro.potionOn ) {
		commands.push( { kind: "macro-switch", macro: MACRO_POTION, on: enabled } );
	}
	const saved = confirm && Object.keys( preferences ).length ? { ...options, ...preferences } : undefined;
	return { commands, saved, confirmedRecovery: confirm && recovery };
}
