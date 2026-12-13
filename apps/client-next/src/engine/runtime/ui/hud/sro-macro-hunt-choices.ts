/*
===========================================================================

sro-macro-hunt-choices.ts - native choices shared by both Auto-Hunt controls

===========================================================================
*/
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
