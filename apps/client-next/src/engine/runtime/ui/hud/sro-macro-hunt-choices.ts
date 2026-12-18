/*
===========================================================================

sro-macro-hunt-choices.ts - native choices shared by both Auto-Hunt controls

The hunt bytes and their captions, plus the port's own preferences and the
dropdown page's rows: every Auto-Hunt surface reads them from here, so the
two skins cannot disagree about an option or a label.

===========================================================================
*/
import {
	HUNT_BERSERK_MODES,
	HUNT_BYTE_BERSERK,
	HUNT_BYTE_RESURRECT,
	HUNT_RESURRECT_WAIT,
	type HuntBerserkMode,
	HUNT_MONSTER_PRIORITIES,
	type HuntMonsterPriority
} from "@/engine/foundation/gameplay/sro-macro-hunt";
import { withHuntByte } from "@/engine/foundation/gameplay/sro-macro";
import type { ExperimentalOptions } from "@/engine/foundation/ui/experimental-options";
/*
================
MacroHuntChoice

One radio of a hunt option group: the label and the byte value native
stores (not always the radio index — range and return-timer encode
specially; see sro-macro.md).
================
*/
export interface MacroHuntChoice {
	readonly value: number;
	readonly label: string;
}

/*
================
MacroHuntGroup

One pick-one option group of the hunt block: its byte and its choices.
================
*/
export interface MacroHuntGroup {
	readonly byte: number;
	readonly caption: string;
	readonly choices: readonly MacroHuntChoice[];
}

// Group order from macro_3.2dt / 00da8bb0; values from 0068e700 (range),
// 00687130 (return hours), 006862d0 / 00686b50 (resurrect / repair).
// Only the editor sees this fourth choice. The server stores its original Wait mode.
const PARTY_REVIVE_CHOICE = 3;

export const MACRO_HUNT_GROUPS: readonly MacroHuntGroup[] = [
	{
		byte: 0,
		caption: "Configure Hunting Range",
		choices: [
			{ value: 0, label: "In place" },
			{ value: 1, label: "30 m" },
			{ value: 2, label: "50 m" },
			{ value: 3, label: "70 m" },
			{ value: 4, label: "100 m" }
		]
	},
	{
		byte: 2,
		caption: "Configure Berserk Mode",
		choices: [ { value: 0, label: "All" }, { value: 1, label: "Not use" } ]
	},
	{
		byte: HUNT_BYTE_RESURRECT,
		caption: "Auto-Resurrect",
		choices: [
			{ value: 0, label: "Revive scroll" },
			{ value: 1, label: "Back to town" },
			{ value: HUNT_RESURRECT_WAIT, label: "Ask me first" },
			{ value: PARTY_REVIVE_CHOICE, label: "Auto-accept party" }
		]
	},
	{
		byte: 5,
		caption: "Configure Auto-Return",
		choices: [
			{ value: 0, label: "Not use" },
			{ value: 1, label: "In 1 hour" },
			{ value: 3, label: "In 3 hours" },
			{ value: 5, label: "In 5 hours" },
			{ value: 10, label: "In 10 hours" }
		]
	},
	{
		byte: 7,
		caption: "Configure Auto-Repair",
		choices: [ { value: 0, label: "Repair hammer" }, { value: 1, label: "Return to town" } ]
	}
];

export const MACRO_HUNT_CHECKS: readonly { readonly byte: number; readonly caption: string; }[] = [
	{ byte: 3, caption: "Use Energy of Life" },
	{ byte: 6, caption: "Return below 10 HP or MP potions" },
	{ byte: 8, caption: "Auto-Pickup" },
	// Native UI bytes (caption slots in MacroWindowBuild -> MacroSettingsLoad
	// entries): Spirit = hunt[11] (006872d0 casts the worn Spirit's granted
	// skills), pillar = hunt[10] (00686720 → 68c3d0). Byte 9 (TIME_FIN_TOWN)
	// has no v1.696 engine reader; the port's usage-time return reads the
	// byte its caption writes.
	{ byte: 11, caption: "Use Devil's Spirit, Angel's Spirit" },
	{ byte: 10, caption: "Ignore Dimension Pillars" },
	{ byte: 9, caption: "Return to town when Macro time runs out" }
];

export const MACRO_HUNT_PREFERENCES = [
	{ key: "macroStayInCenter", caption: "Stay in center" },
	{ key: "macroDotLimit", caption: "Warlock: 2 DoTs per target" },
	{ key: "macroMunitionReturn", caption: "Return below 10 arrows or bolts" }
] as const;
export type MacroHuntPreference = (typeof MACRO_HUNT_PREFERENCES)[number]["key"];
export type MacroHuntPolicy = "macroBerserkMode" | "macroMonsterPriority";
export type MacroHuntPreferences = Pick<
	ExperimentalOptions,
	MacroHuntPreference | MacroHuntPolicy | "macroPartyRevive" | "macroHuntPolicies" | "macroHuntDropdowns"
>;
export const MACRO_HUNT_PRIORITY_CAPTION = "Configure Monster Priority";
/*
================
nextHuntPreference

Cycle the local choices in their displayed order; never edit a native byte.
================
*/
export function nextHuntPreference<T>( choices: readonly T[], held: T ): T {
	return choices[(choices.indexOf( held ) + 1) % choices.length]!;
}

/*
================
MacroHuntDropdownRow

One row of the Auto Hunt page while the dropdown option is on: the menu key
the click carries, its caption, the choices the list offers and what the
closed row reads. Only pick-one groups use menus; checks keep their own routes.
================
*/
export interface MacroHuntDropdownChoice {
	readonly value: number | string;
	readonly label: string;
}

export interface MacroHuntDropdownRow {
	readonly key: string;
	readonly caption: string;
	readonly choice: string;
	readonly choices: readonly MacroHuntDropdownChoice[];
}

/*
================
macroHuntDropdownRows

The dropdown page's rows in native order. The Berserk group becomes the
policy's mode list when that feature ships, and Monster Priority keeps the
header slot; both read the port's preferences, never a hunt byte.
================
*/
export function macroHuntDropdownRows(
	preferences: MacroHuntPreferences,
	hunt: readonly number[]
): readonly MacroHuntDropdownRow[] {
	const rows: MacroHuntDropdownRow[] = [];
	for ( const group of MACRO_HUNT_GROUPS ) {
		if ( preferences.macroHuntPolicies && group.byte === HUNT_BYTE_BERSERK ) {
			const mode = preferences.macroBerserkMode;
			rows.push( {
				key: "macroBerserkMode",
				caption: group.caption,
				choice: MACRO_HUNT_BERSERK_LABELS[mode],
				choices: HUNT_BERSERK_MODES.map( entry => ({ value: entry, label: MACRO_HUNT_BERSERK_LABELS[entry] }) )
			} );
			continue;
		}
		const held = displayedHuntChoice( group, hunt, preferences.macroPartyRevive );
		const choice = group.choices.find( entry => entry.value === held ) ?? group.choices[0]!;
		rows.push( {
			key: String( group.byte ),
			caption: group.caption,
			choice: choice.label,
			choices: group.choices
		} );
	}
	if ( preferences.macroHuntPolicies ) {
		const priority = preferences.macroMonsterPriority;
		rows.push( {
			key: "macroMonsterPriority",
			caption: MACRO_HUNT_PRIORITY_CAPTION,
			choice: MACRO_HUNT_PRIORITY_LABELS[priority],
			choices: HUNT_MONSTER_PRIORITIES.map( entry => ({
				value: entry,
				label: MACRO_HUNT_PRIORITY_LABELS[entry]
			}) )
		} );
	}
	return rows;
}

export const MACRO_HUNT_BERSERK_LABELS: Readonly<Record<HuntBerserkMode, string>> = {
	none: "None",
	giant: "Giant",
	"party-general": "Party General",
	"party-champion": "Party Champion",
	"party-giant": "Party Giant",
	titan: "Titan",
	"elite-strong": "Elite/Strong",
	unique: "Unique",
	all: "All"
};
export const MACRO_HUNT_PRIORITY_LABELS: Readonly<Record<HuntMonsterPriority, string>> = {
	none: "None",
	weakest: "Weakest first",
	strongest: "Strongest first"
};

/*
================
displayedHuntChoice

Only Wait has a local variant. A corrupt byte must never opt a player in.
================
*/
function displayedHuntChoice( group: MacroHuntGroup, hunt: readonly number[], party: boolean ) {
	const held = hunt[group.byte] ?? 0;
	if ( group.byte !== HUNT_BYTE_RESURRECT ) return held;
	if ( held === PARTY_REVIVE_CHOICE ) return HUNT_RESURRECT_WAIT;
	return held === HUNT_RESURRECT_WAIT && party ? PARTY_REVIVE_CHOICE : held;
}

/*
================
editHuntChoice

Both skins cycle or select the same choices. Cancel discards both drafts.
================
*/
export function editHuntChoice(
	group: MacroHuntGroup,
	hunt: readonly number[],
	preferences: Partial<MacroHuntPreferences>,
	savedParty: boolean,
	value?: number
) {
	const held = displayedHuntChoice( group, hunt, preferences.macroPartyRevive ?? savedParty );
	const index = group.choices.findIndex( row => row.value === held );
	const picked = value ?? group.choices[(index + 1) % group.choices.length]!.value;
	if ( group.byte !== HUNT_BYTE_RESURRECT ) {
		return { hunt: withHuntByte( hunt, group.byte, picked ), preferences };
	}
	const party = picked === PARTY_REVIVE_CHOICE;
	return {
		hunt: withHuntByte( hunt, group.byte, party ? HUNT_RESURRECT_WAIT : picked ),
		preferences: { ...preferences, macroPartyRevive: party }
	};
}

/*
================
pickHuntMenu

Decode a visible menu choice without changing the saved Hunt settings.
================
*/
export function pickHuntMenu(
	key: string,
	value: string,
	hunt: readonly number[],
	preferences: Partial<MacroHuntPreferences>,
	savedParty: boolean
) {
	if ( key === "macroMonsterPriority" ) {
		const priority = HUNT_MONSTER_PRIORITIES.find( item => item === value );
		if ( priority ) return { hunt, preferences: { ...preferences, macroMonsterPriority: priority } };
		return;
	}
	if ( key === "macroBerserkMode" ) {
		const mode = HUNT_BERSERK_MODES.find( item => item === value );
		if ( mode ) return { hunt, preferences: { ...preferences, macroBerserkMode: mode } };
		return;
	}
	const group = MACRO_HUNT_GROUPS.find( row => String( row.byte ) === key );
	const choice = group?.choices.find( entry => String( entry.value ) === value );
	if ( group && choice ) return editHuntChoice( group, hunt, preferences, savedParty, choice.value );
}
