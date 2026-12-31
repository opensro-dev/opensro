/*
===========================================================================

whats-new-guide.ts - release-note guide matching and Experimental row lookup

Port-only, custom. Connects published
Changelog notes (changelog.ts) to interactive setup guides so clicking
"Show me" on a release note opens the Experimental window at the exact tab
and scroll position and highlights the relevant option and Confirm button.

===========================================================================
*/
import type { ChangelogEntry } from "./changelog";
import { experimentalListItems, experimentalListRange } from "./experimental-list";
import type { ExperimentalRow, ExperimentalTab } from "./experimental-row";
import { EXPERIMENTAL_TABS, experimentalRows } from "./experimental-tabs";

export const WHATS_NEW_SEEN_KEY = "opensro.whatsNew.seenRelease";
export const WHATS_NEW_BACK_ID = "whats-new-guide-back";
export const WHATS_NEW_NEXT_ID = "whats-new-guide-next";
export const WHATS_NEW_SHOW_PREFIX = "whats-new-show:";
export const WHATS_NEW_DISMISS_ID = "whats-new-guide-dismiss";
export const EXPERIMENTAL_CONFIRM_ID = "experimental-confirm";

export interface FeatureGuide {
	readonly id: string;
	readonly title: string;
	readonly key: ExperimentalRow["key"];
	readonly hint: string;
	readonly pr?: number;
	readonly keywords?: readonly string[];
}

export interface ExperimentalRowLocation {
	readonly tabIndex: number;
	readonly scroll: number;
	readonly controlId: string;
	readonly label: string;
}

export const WHATS_NEW_CONFIRM_HINT = "Choose Confirm below to save all changes. Cancel discards them.";

// Curated mapping from PR numbers or release-note keywords to their Experimental setting.
export const FEATURE_GUIDES = [
	{
		id: "click-bar",
		title: "Click bar",
		key: "clickBar",
		keywords: [ "click bar" ],
		hint: "Drag skills, items or actions onto ten extra desktop slots. Each character keeps its own shortcuts."
	},
	{
		id: "chat-auto-translate",
		title: "Auto-translate chat",
		key: "chatAutoTranslate",
		keywords: [ "auto-translate chat", "chat translation", "translate chat" ],
		hint: "Toggle this on, then choose your target language in Translate to below."
	},
	{
		id: "temple-reputation",
		title: "Temple area Point",
		key: "templeReputation",
		pr: 6599,
		keywords: [ "temple area standings", "temple area point" ],
		hint: "Enable this to see temple standings under Features when the Temple is open."
	},
	{
		id: "pet-bag-actions",
		title: "Pickup pet transfer & auto-sell",
		key: "petBagActions",
		pr: 6573,
		keywords: [ "petbagactions", "transfer all", "auto-sell", "beside npc shop" ],
		hint: "Toggle this on to add Transfer All (T) and Auto-Sell ($) to the pickup pet's bag."
	},
	{
		id: "pet-gear-filter",
		title: "Attack-pet gear filter",
		key: "petGearFilter",
		pr: 6484,
		keywords: [ "petgearfilter", "attack-pet gear", "attack pet gear", "pet gear filter" ],
		hint: "Enable Pickup pet item filter above, then click Configure here to filter D1-D10, seals & blues."
	},
	{
		id: "pet-pickup-filter",
		title: "Pickup pet item filter",
		key: "petPickupFilter",
		keywords: [ "pickup pet item filter", "pet pickup filter" ],
		hint: "Toggle this on to choose which item categories your pickup pet collects."
	},
	{
		id: "unique-damage-rank",
		title: "Unique damage ranking",
		key: "uniqueDamageRank",
		keywords: [ "unique damage rank" ],
		hint: "See damage ranks for announced Uniques you hit. Apis is excluded."
	},
	{
		id: "unique-status",
		title: "Unique status window",
		key: "uniqueStatus",
		keywords: [ "unique status" ],
		hint: "Toggle this on to track alive/dead uniques and spawn alerts from the Features menu."
	},
	{
		id: "unique-history",
		title: "Unique history window",
		key: "uniqueHistory",
		keywords: [ "unique history" ],
		hint: "Toggle this on to view recent unique kills from the Features menu."
	},
	{
		id: "sro-macro",
		title: "SRO Macro",
		key: "sroMacro",
		keywords: [ "sro macro", "auto-hunt", "auto hunt" ],
		hint: "Toggle this on to enable the SRO Macro window and auto-hunt options."
	},
	{
		id: "macro-party-revive",
		title: "Macro party-only resurrection",
		key: "macroPartyRevive",
		keywords: [ "party-only resurrection", "macropartyrevive" ],
		hint: "Accept normal party revives in Auto Hunt Wait mode."
	},
	{
		id: "attendance-notice",
		title: "Attendance reward notice",
		key: "attendanceNotice",
		keywords: [ "attendance notice", "attendance reward notice" ],
		hint: "Show a Receive notice when an attendance reward is ready."
	},
	{
		id: "attendance-calendar",
		title: "Attendance calendar",
		key: "attendanceCalendar",
		keywords: [ "attendance calendar" ],
		hint: "Toggle this on to access the monthly Attendance Calendar in the Features menu."
	},
	{
		id: "event-calendar",
		title: "Event calendar",
		key: "eventCalendar",
		keywords: [ "event calendar", "event schedule" ],
		hint: "Toggle this on to view the server Event Schedule in the Features menu."
	},
	{
		id: "pvp-queue",
		title: "Ranked PvP queue",
		key: "pvpQueue",
		keywords: [ "pvp queue", "duel queue", "pvp kings" ],
		hint: "Toggle this on to show the 1v1/2v2 ranked PvP queue and PvP Kings board."
	},
	{
		id: "warlock-dot-icons",
		title: "Warlock DoT icons",
		key: "warlockDotIcons",
		keywords: [ "warlock dot" ],
		hint: "Toggle this on to show your outgoing Warlock DoT icons in the buff board."
	},
	{
		id: "hd-textures",
		title: "HD textures",
		key: "hdTextures",
		keywords: [ "hd textures", "hd texture" ],
		hint: "Toggle this on to download and use the 2x upscaled world texture pack."
	},
	{
		id: "skip-title-scene",
		title: "Skip 3D intro",
		key: "skipTitleScene",
		keywords: [ "skip 3d intro", "skip title" ],
		hint: "Toggle this on to skip the 3D title scenery on future launches."
	},
	{
		id: "v1696-interface",
		title: "v1.696 interface",
		key: "v1696Interface",
		keywords: [ "v1.696 interface" ],
		hint: "Toggle this on to switch to the v1.696 HUD and window layout."
	},
	{
		id: "unlimited-zoom",
		title: "Unlimited zoom out",
		key: "unlimitedZoom",
		keywords: [ "unlimited zoom" ],
		hint: "Toggle this on to zoom the camera past the default distance rail."
	},
	{
		id: "quest-tracker-markers",
		title: "All quest target markers",
		key: "questTrackerMarkers",
		keywords: [ "quest target marker", "questtrackermarkers" ],
		hint: "Toggle this on to show every active quest's NPC target on the map and minimap."
	},
	{
		id: "sun-drop-marker",
		title: "Seal of Sun drop marker",
		key: "sunDropMarker",
		keywords: [ "sun drop marker", "seal of sun drop" ],
		hint: "Toggle this on to highlight your own D9+ Seal of Sun drops on the ground."
	},
	{
		id: "hide-junk-drops",
		title: "Hide junk drops",
		key: "hideJunkDrops",
		keywords: [ "hide junk drops", "junk drops" ],
		hint: "Toggle this on to hide potions, pills, ammo, alchemy materials and return scrolls on the ground."
	},
	{
		id: "flexible-game-windows",
		title: "Flexible game windows",
		key: "flexibleGameWindows",
		keywords: [ "flexible game windows" ],
		hint: "Toggle this on to keep multiple game windows open together."
	}
] as const;

/*
================
isReleaseUnseen

True when a non-empty published release string differs from the last release
the player acknowledged.
================
*/
export function isReleaseUnseen( release: string, seenRelease: string ): boolean {
	return release.length > 0 && release !== seenRelease;
}

/*
================
guideForChangelogEntry

Resolves a Changelog note to its interactive FeatureGuide (exact PR match
first, then keyword match on area + text), or null when the note has no
matching Experimental setting.
================
*/
export function guideForChangelogEntry( entry: ChangelogEntry ): FeatureGuide | null {
	const guides: readonly FeatureGuide[] = FEATURE_GUIDES;
	if ( entry.pr > 0 ) {
		const byPr = guides.find( guide => guide.pr === entry.pr );
		if ( byPr ) return byPr;
	}
	const haystack = `${entry.area} ${entry.text}`.toLowerCase();
	const curated = guides.find( guide => guide.keywords?.some( kw => haystack.includes( kw ) ) );
	if ( curated ) return curated;
	// Automatic fallback: match any Experimental row's label or key mentioned in the note.
	for ( const tab of EXPERIMENTAL_TABS ) {
		for ( const row of experimentalRows( tab ) ) {
			const label = row.label.toLowerCase();
			const key = row.key.toLowerCase();
			if ( label.length >= 6 && haystack.includes( label ) || key.length >= 6 && haystack.includes( key ) ) {
				return {
					id: `auto-${row.key}`,
					title: row.label,
					key: row.key,
					hint: row.description
				};
			}
		}
	}
	return null;
}

/*
================
locateExperimentalRow

Finds the tab index, clamped scroll step, control id and label of an
Experimental row inside the currently listed tabs, or null if hidden.
================
*/
export function locateExperimentalRow(
	tabs: readonly ExperimentalTab[],
	key: ExperimentalRow["key"]
): ExperimentalRowLocation | null {
	for ( let tabIndex = 0; tabIndex < tabs.length; tabIndex++ ) {
		const tab = tabs[tabIndex]!;
		const items = experimentalListItems( tab.sections );
		const range = experimentalListRange( items );
		let rowStep = 0;
		for ( const item of items ) {
			if ( item.kind !== "rows" ) continue;
			const row = item.rows.find( candidate => candidate.key === key );
			if ( row ) {
				return {
					tabIndex,
					scroll: Math.min( range, Math.max( 0, rowStep - 1 ) ),
					controlId: row.key === "petGearFilter" ? `${row.id}:open` : row.id,
					label: row.label
				};
			}
			rowStep++;
		}
	}
	return null;
}
