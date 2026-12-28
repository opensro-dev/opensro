/*
===========================================================================

auto-potion-hud.ts - the Auto Potion window's state

Owns the character's draft, the open drop-down list and its place, and
takes the window's clicks. The companions' and the vigor drafts stay with
companion-potions.ts, which this owner calls. Nothing is kept until OK.
auto-potion-window.ts draws from it.

===========================================================================
*/
import { verticalScrollIds } from "@/engine/foundation/ui/vertical-scroll";
import type { GameplayCommand } from "@/engine/contracts/gameplay";
import type { UiControl } from "@/engine/contracts/ui";
import {
	type AutoPotionDraft,
	autoPotionDraft,
	autoPotionDraftChoice,
	autoPotionEntry,
	type AutoPotionSettings,
	autoPotionWord,
	defaultAutoPotion
} from "@/engine/foundation/gameplay/auto-potion";
import type { createCompanionPotions } from "./companion-potions";

export const POTION_COMBO_ID = "potion-combo";
// The open drop-down's scroll bar: its arrows and its thumb.
const COMBO_SCROLL = verticalScrollIds( POTION_COMBO_ID );
// The open list shows four of its rows, so the ten keys scroll by six.
export const POTION_LIST_ROWS = 4;

const COMBO_PREFIX = POTION_COMBO_ID + ":";
const CHOICE_PREFIX = "potion-choice:";
const ENABLE_PREFIX = "potion-enable:";
const STEP_PREFIX = "potion-step:";
const PERCENT_PREFIX = "potion-percent:";
const COMPANION_ENABLE_PREFIX = "companion-potion-enable:";
const COMPANION_STEP_PREFIX = "companion-potion-step:";
const COMPANION_PERCENT_PREFIX = "companion-potion-percent:";

const LIST_TRAVEL = 6;
// Pixels of thumb travel for one row, and the scrollbar beside the rows.
const DRAG_PER_ROW = 4;
const SCROLLBAR_WIDTH = 16;

const PERCENT_LIMIT = 100;
// The timing byte: bit 7 turns the delay on, the rest is tenths of a second.
export const POTION_DELAY_ON = 128;
export const POTION_DELAY_TENTHS = 127;
// 63E3BF..63E3CE: 500..9500 ms in 500 ms steps, the enable bit kept.
const DELAY_MIN = 5;
const DELAY_MAX = 95;
const DELAY_STEP = 5;

type GaugeKey = "hp" | "mp";
type VigorKey = "vigorHp" | "vigorMp";
type PetKey = "transport" | "attack";

/*
================
AutoPotionDeps

saved is what the server last confirmed, or null before it has.
================
*/
interface AutoPotionDeps {
	readonly companion: ReturnType<typeof createCompanionPotions>;
	readonly saved: () => AutoPotionSettings | null;
	readonly send: ( command: GameplayCommand ) => void;
}

// What a click did: nothing here (null), handled, or OK, which closes the window.
export type AutoPotionPress = "handled" | "close" | null;

/*
================
isGauge
================
*/
function isGauge( key: string | undefined ): key is GaugeKey {
	return key === "hp" || key === "mp";
}
/*
================
isVigor
================
*/
function isVigor( key: string | undefined ): key is VigorKey {
	return key === "vigorHp" || key === "vigorMp";
}
/*
================
isPet
================
*/
function isPet( key: string | undefined ): key is PetKey {
	return key === "transport" || key === "attack";
}
/*
================
clampPercent
================
*/
function clampPercent( percent: number ): number {
	return Math.max( 1, Math.min( PERCENT_LIMIT, percent ) );
}
/*
================
clampOffset
================
*/
function clampOffset( offset: number ): number {
	return Math.max( 0, Math.min( LIST_TRAVEL, offset ) );
}

/*
================
createAutoPotionHud
================
*/
export function createAutoPotionHud( { companion, saved, send }: AutoPotionDeps ) {
	let draft: AutoPotionDraft = autoPotionDraft( defaultAutoPotion() );
	// The open drop-down's id ("" when none is), and its first row.
	let combo = "", comboOffset = 0;
	/*
	================
	setPercent
	================
	*/
	function setPercent( key: GaugeKey, percent: number ) {
		const entry = autoPotionEntry( draft[key] );
		if ( !entry.enabled ) return;
		draft = { ...draft, [key]: autoPotionWord( { ...entry, percent } ) };
	}
	/*
	================
	toggle
	================
	*/
	function toggle( key: string ) {
		if ( isVigor( key ) ) return companion.toggle( key );
		if ( !isGauge( key ) && key !== "cure" ) return;
		const entry = autoPotionEntry( draft[key] );
		// 63DC30 restores the committed threshold when re-enabling a slider.
		const percent = !entry.enabled && key !== "cure" ?
			clampPercent( autoPotionEntry( (saved() ?? defaultAutoPotion())[key] ).percent ) :
			entry.percent;
		draft = { ...draft, [key]: autoPotionWord( { ...entry, percent, enabled: !entry.enabled } ) };
	}
	/*
	================
	choose
	================
	*/
	function choose( [key, part, value]: readonly string[] ) {
		combo = "";
		if ( part !== "page" && part !== "key" ) return;
		if ( isGauge( key ) || key === "cure" ) {
			draft = autoPotionDraftChoice( draft, key, part, Number( value ) );
		} else if ( isVigor( key ) ) {
			companion.choice( key, part, Number( value ) );
		} else if ( key === "companionHp" || key === "companionCure" ) {
			companion.choice( key === "companionHp" ? "hp" : "cure", part, Number( value ) );
		}
	}
	/*
	================
	step
	================
	*/
	function step( [key, delta]: readonly string[] ) {
		if ( isVigor( key ) ) {
			const { percent } = autoPotionEntry( companion.state().draft[key] );
			companion.percent( key, clampPercent( percent + Number( delta ) ) );
		} else if ( isGauge( key ) ) {
			setPercent( key, clampPercent( autoPotionEntry( draft[key] ).percent + Number( delta ) ) );
		}
	}
	/*
	================
	stepDelay
	================
	*/
	function stepDelay( tenths: number ) {
		const delay = Math.max( DELAY_MIN, Math.min( DELAY_MAX, (draft.timing & POTION_DELAY_TENTHS) + tenths ) );
		draft = { ...draft, timing: (draft.timing & POTION_DELAY_ON) | delay };
	}
	/*
	================
	pressCompanion
	================
	*/
	function pressCompanion( id: string ): AutoPotionPress {
		if ( id.startsWith( COMPANION_STEP_PREFIX ) ) {
			const [key, delta] = id.slice( COMPANION_STEP_PREFIX.length ).split( ":" );
			if ( isPet( key ) && (delta === "-1" || delta === "1") ) companion.step( key, Number( delta ) );
			return "handled";
		}
		if ( !id.startsWith( COMPANION_ENABLE_PREFIX ) ) return null;
		const key = id.slice( COMPANION_ENABLE_PREFIX.length );
		if ( isPet( key ) || key === "cure" ) companion.toggle( key );
		return "handled";
	}
	/*
	================
	pressList

	The drop-downs: a box opens or closes its list, the arrows scroll it
	and a row chooses.
	================
	*/
	function pressList( id: string ): AutoPotionPress {
		if ( id.startsWith( COMBO_PREFIX ) ) {
			combo = combo === id ? "" : id;
			comboOffset = 0;
		} else if ( id === COMBO_SCROLL.up ) comboOffset = clampOffset( comboOffset - 1 );
		else if ( id === COMBO_SCROLL.down ) comboOffset = clampOffset( comboOffset + 1 );
		else if ( id.startsWith( CHOICE_PREFIX ) ) choose( id.slice( CHOICE_PREFIX.length ).split( ":" ) );
		else return null;
		return "handled";
	}
	/*
	================
	pressCharacter
	================
	*/
	function pressCharacter( id: string ): AutoPotionPress {
		if ( id.startsWith( ENABLE_PREFIX ) ) toggle( id.slice( ENABLE_PREFIX.length ) );
		else if ( id.startsWith( STEP_PREFIX ) ) step( id.slice( STEP_PREFIX.length ).split( ":" ) );
		else if ( id === "potion-delay" ) draft = { ...draft, timing: draft.timing ^ POTION_DELAY_ON };
		else if ( id === "potion-time-up" ) stepDelay( DELAY_STEP );
		else if ( id === "potion-time-down" ) stepDelay( -DELAY_STEP );
		else return null;
		return "handled";
	}

	return {
		/*
		================
		state
		================
		*/
		state() {
			const { draft: companionDraft, tab } = companion.state();
			return { draft, combo, comboOffset, companion: companionDraft, tab };
		},
		/*
		================
		begin

		The window opens on a fresh copy of the saved settings.
		================
		*/
		begin() {
			draft = autoPotionDraft( saved() ?? defaultAutoPotion() );
			companion.begin();
			combo = "";
		},
		/*
		================
		press
		================
		*/
		press( id: string ): AutoPotionPress {
			if ( id === "potion-save" ) {
				send( { kind: "auto-potion-save", settings: draft } );
				companion.save();
				return "close";
			}
			if ( id === "potion-tab:character" || id === "potion-tab:companion" ) {
				companion.selectTab( id === "potion-tab:character" ? "character" : "companion" );
				combo = "";
				return "handled";
			}
			return pressCompanion( id ) ?? pressList( id ) ?? pressCharacter( id );
		},
		/*
		================
		edit

		A slider's new percent. False when the field is not this window's.
		================
		*/
		edit( id: string, value: string ): boolean {
			const percent = Number( value );
			if ( id.startsWith( COMPANION_PERCENT_PREFIX ) ) {
				const pet = id.slice( COMPANION_PERCENT_PREFIX.length );
				if ( isPet( pet ) ) companion.percent( pet, percent );
				return true;
			}
			if ( !id.startsWith( PERCENT_PREFIX ) ) return false;
			const key = id.slice( PERCENT_PREFIX.length );
			if ( isVigor( key ) ) companion.percent( key, percent );
			else if ( isGauge( key ) && Number.isInteger( percent ) && percent === clampPercent( percent ) ) {
				setPercent( key, percent );
			}
			return true;
		},
		/*
		================
		drag

		The open list's thumb. False when the drag is not on it.
		================
		*/
		drag( id: string, dy: number, controls: readonly UiControl[] ): boolean {
			if ( id !== COMBO_SCROLL.thumb || !combo ) return false;
			if ( !controls.some( c => c.id === id && !c.disabled ) ) return false;
			comboOffset = clampOffset( comboOffset + dy / DRAG_PER_ROW );
			return true;
		},
		/*
		================
		wheel

		Scrolls the open list while the pointer is on its rows or scrollbar.
		================
		*/
		wheel( x: number, y: number, delta: number, controls: readonly UiControl[] ): boolean {
			const over = controls.some( ( { id, rect } ) =>
				id.startsWith( CHOICE_PREFIX ) && x >= rect[0] && x < rect[0] + rect[2] + SCROLLBAR_WIDTH &&
				y >= rect[1] && y < rect[1] + rect[3]
			);
			if ( over ) comboOffset = clampOffset( comboOffset + Math.sign( delta ) );
			return over;
		}
	};
}
