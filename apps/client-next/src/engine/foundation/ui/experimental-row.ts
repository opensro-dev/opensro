/*
===========================================================================

experimental-row.ts - the shape of the Experimental window's catalogue

Port-only, custom. A row names its preference key, its control id, its
label, its one-line help and its origin (#5934); a section is a titled
run of rows, a tab a list of sections. The catalogue itself is
experimental-tabs.ts.

===========================================================================
*/
import type { ExperimentalKey } from "@/engine/foundation/ui/experimental-options";

/*
================
ExperimentalOrigin

Where a row's feature comes from (#5934), spelled as the server's
shardsettings.Origin spells it: "later-native:v1.696" follows that
later original client's data and behaviour, "custom" has no original,
"tuning" changes a native number (the native value is the off value),
"port-fix" covers a problem only the port has.
================
*/
export type ExperimentalOrigin = "custom" | "tuning" | "port-fix" | `later-native:v${string}`;

/*
================
ExperimentalRow

A checkbox or numeric selection: its preference key, control id, label
and one-line help, and the origin a new row names (#5934). Numeric
preferences never pass through toggle(). A row with a parent only
acts while its parent is on (the pickup filter's kinds): it is drawn
indented, and dimmed while the parent is off.
================
*/
export interface ExperimentalRow {
	readonly key:
		| ExperimentalKey
		| "renderScale"
		| "uiScale"
		| "otherPlayerEffects"
		| "petGearFilter"
		| "quickbarKeyEditor"
		| "chatTranslateLanguage";
	readonly id: string;
	readonly label: string;
	readonly description: string;
	readonly help?: string;
	// The origin a new row sets (#5934): which spec a change to this row
	// is held to. Rows without one predate the field and stay pinned
	// unclassified by the origin test until the follow-up labels them.
	readonly origin?: ExperimentalOrigin;
	readonly parent?: ExperimentalKey;
}

/*
================
ExperimentalSection

One titled run of rows inside a tab's list.
================
*/
export interface ExperimentalSection {
	readonly title: string;
	readonly rows: readonly ExperimentalRow[];
}

/*
================
ExperimentalTab
================
*/
export interface ExperimentalTab {
	readonly title: string;
	readonly sections: readonly ExperimentalSection[];
}

/*
================
experimentalRows

Every row of a tab, its sections in order.
================
*/
export function experimentalRows( tab: ExperimentalTab ): readonly ExperimentalRow[] {
	return tab.sections.flatMap( section => section.rows );
}
