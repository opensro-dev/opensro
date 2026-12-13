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
	type HuntBerserkMode,
	HUNT_MONSTER_PRIORITIES,
	type HuntMonsterPriority
} from "@/engine/foundation/gameplay/sro-macro-hunt";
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
		byte: 4,
		caption: "Configure Auto-Resurrect",
		choices: [
			{ value: 0, label: "Use Resurrection Scroll" },
			{ value: 1, label: "Resurrect in town" },
			{ value: 2, label: "Wait for resurrection" }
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
		choices: [ { value: 0, label: "Use Repair Hammer" }, { value: 1, label: "Return to town" } ]
	}
];

export const MACRO_HUNT_CHECKS: readonly { readonly byte: number; readonly caption: string; }[] = [
	{ byte: 3, caption: "Use Energy of Life" },
	{ byte: 6, caption: "Auto - Return when HP/MP potion remain less than 10" },
	{ byte: 8, caption: "Auto-Pickup" },
	// Native UI bytes (caption slots in MacroWindowBuild -> MacroSettingsLoad
	// entries): Spirit = hunt[11] (006872d0 casts the worn Spirit's granted
	// skills), pillar = hunt[10] (00686720 → 68c3d0). Byte 9 (TIME_FIN_TOWN)
	// has no v1.696 engine reader; the port's usage-time return reads the
	// byte its caption writes.
	{ byte: 11, caption: "Use Devil's Spirit, Angel's Spirit" },
	{ byte: 10, caption: "Do not attack Dimension pillar" },
	{ byte: 9, caption: "Whether to return to the town when the usage time ends" }
];

export const MACRO_HUNT_PREFERENCES = [
	{ key: "macroStayInCenter", caption: "Stay in center" },
	{ key: "macroDotLimit", caption: "Warlock: 2 DoTs per target" },
	{ key: "macroMunitionReturn", caption: "Auto - Return below 10 ammo" }
] as const;
export type MacroHuntPreference = (typeof MACRO_HUNT_PREFERENCES)[number]["key"];
export type MacroHuntPolicy = "macroBerserkMode" | "macroMonsterPriority";
export type MacroHuntPreferences = Pick<
	ExperimentalOptions,
	MacroHuntPreference | MacroHuntPolicy | "macroHuntPolicies" | "macroHuntDropdowns"
>;
export const MACRO_HUNT_PRIORITY_CAPTION = "Configure Monster Priority";
// The On/Off pair every check box and port-only preference offers as a list.
export const HUNT_SWITCH = [ { value: 1, label: "On" }, { value: 0, label: "Off" } ] as const;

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
closed row reads. Native group bytes, native checks and the port's browser
preferences all share this shape, so both skins lay them out the same way.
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
	const switchRows = [
		{ value: 1, label: "On" },
		{ value: 0, label: "Off" }
	];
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
		const held = hunt[group.byte] ?? 0;
		const choice = group.choices.find( entry => entry.value === held ) ?? group.choices[0]!;
		rows.push( {
			key: String( group.byte ),
			caption: group.caption,
			choice: choice.label,
			choices: group.choices.map( entry => ({ value: entry.value, label: entry.label }) )
		} );
	}
	for ( const check of MACRO_HUNT_CHECKS ) {
		rows.push( {
			key: String( check.byte ),
			caption: check.caption,
			choice: (hunt[check.byte] ?? 0) !== 0 ? "On" : "Off",
			choices: switchRows
		} );
	}
	for ( const entry of MACRO_HUNT_PREFERENCES ) {
		rows.push( {
			key: entry.key,
			caption: entry.caption,
			choice: preferences[entry.key] ? "On" : "Off",
			choices: switchRows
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
