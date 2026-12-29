/*
===========================================================================

under-menu-bar.ts - v1.696 underbar progression and menu model

Keeps authored menu routes and progression arithmetic independent of drawing.

===========================================================================
*/

// Port-only, not native (v1.696 interface, #5118): later-client slot ranges.
export const V1696_QUICK_SLOT_COUNT = 121; // 0xe3831e
export const SERVER_QUICK_SLOT_COUNT = 51; // v1.150 wire limit
export const EXT_FIRST_SLOT = 41; // 0xa4ad42
export const EXT_SECOND_FIRST_SLOT = 81; // 0xa4d388
export const EXT_PAGE_COUNT = 4; // 0xa4ad42
const SLOTS_PER_PAGE = 10; // 0xe39f63
const PERCENT_MAX = 99.99; // 0xe36191
const PERCENT_SCALE = 100; // 0xe36191
const SEGMENT_ROUNDING = 0.005; // 0xe3620d
const SKILL_EXPERIENCE_MAX = 400; // 0x12e8000

// Port-only, not native (v1.696 interface, #5118): routes into existing windows.
export const MENU_ROWS = [
	{ id: 83, textKey: "UIIT_STT_TOGGLE_PARTY", icon: "ub_new_icon_pt", target: "toggle-window:Party" },
	{ id: 93, textKey: "UIIT_STT_TOGGLE_PARTYMATCH", icon: "ub_new_icon_ptm", target: "toggle-window:Party Matching" },
	{ id: 96, textKey: "UIIT_STT_TOGGLE_GUILD", icon: "ub_new_icon_guild", target: "toggle-window:Guild" },
	{ id: 99, textKey: "UIIT_CTL_TC_SHORTKEY_L", icon: "ub_new_icon_apprenticeship", target: "academy-open" },
	{
		id: 102,
		textKey: "UIIT_STT_TC_MACHING_TITLE",
		icon: "ub_new_icon_apprenticeship_m",
		target: "toggle-window:Academy Matching"
	},
	{ id: 105, textKey: "UIIT_STT_TOGGLE_ACTION", icon: "ub_new_icon_action", target: "toggle-window:Actions" },
	{ id: 108, textKey: "UIIT_STT_TOGGLE_COMMUNITY", icon: "ub_new_icon_commu", target: "toggle-window:Guild" },
	{ id: 111, textKey: "UIIT_STT_TOGGLE_QUEST", icon: "ub_new_icon_quest", target: "toggle-window:Quests" },
	{ id: 114, textKey: "UIIT_STT_TOGGLE_ENCHANT", icon: "ub_new_icon_alchemy", target: "toggle-window:Alchemy" },
	{ id: 115, textKey: "UIIT_STT_MK", icon: "ub_new_icon_making", target: "toggle-window:Craft recipes" },
	{
		id: 104,
		textKey: "UIIT_PAG_COLLECTION_WINDOW",
		icon: "ub_new_icon_collection",
		target: "open-window:Collection Book"
	},
	// CNIFUnderMenuBar's handler (E37E90) shows the Title window (0x2EE) for button 0x7F.
	{ id: 127, textKey: "UIIT_STT_TOGGLE_TITLE", icon: "title/title_menuicon", target: "open-window:Title" },
	{ id: 117, textKey: "UIIT_CTL_OPEN_STORE", icon: "ub_new_icon_stall", target: "action:1009" },
	{
		id: 123,
		textKey: "UIIT_STT_TOGGLE_AUTOPOTION",
		icon: "ub_new_icon_recovery",
		target: "toggle-window:Auto Potion"
	},
	{ id: 126, textKey: "UIIT_STT_TOGGLE_SYSTEM", icon: "ub_new_icon_system", target: "toggle-window:System" }
] as const;

// The rows whose captions the original composes from a hotkey template
// (org_ss/bottem_menu.png reads "Party Match ( E )" and "Auto Potion ( T )",
// which only UIIT_STT_TOGGLE_CONTENTS_MENU_* spell): the template and the
// port's default key. Inference: the original fills %s with the bound key.
export const MENU_HOTKEYS = {
	83: [ "UIIT_STT_TOGGLE_CONTENTS_MENU_PARTY", "P" ],
	93: [ "UIIT_STT_TOGGLE_CONTENTS_MENU_PARTYMATCH", "E" ],
	96: [ "UIIT_STT_TOGGLE_CONTENTS_MENU_GUILD", "U" ],
	99: [ "UIIT_STT_TOGGLE_CONTENTS_MENU_TRAININGCAMP", "L" ],
	105: [ "UIIT_STT_TOGGLE_CONTENTS_MENU_ACTION", "A" ],
	108: [ "UIIT_STT_TOGGLE_CONTENTS_MENU_COMMUNITY", "U" ],
	111: [ "UIIT_STT_TOGGLE_CONTENTS_MENU_QUEST", "Q" ],
	114: [ "UIIT_STT_TOGGLE_CONTENTS_MENU_ENCHANT", "Y" ],
	123: [ "UIIT_STT_TOGGLE_CONTENTS_MENU_AUTOPOTION", "T" ]
} as const;

/*
================
expPercent
================
*/
export function expPercent( exp: number, required: number ): number {
	return required <= 0 ? 0 : Math.min( exp * PERCENT_SCALE / required, PERCENT_MAX );
}

/*
================
expSegments
================
*/
export function expSegments( percent: number ) {
	const full = Math.trunc( Math.trunc( percent ) / SLOTS_PER_PAGE );
	const segmentPercent = Math.trunc( (percent - SLOTS_PER_PAGE * full + SEGMENT_ROUNDING) * SLOTS_PER_PAGE );
	const fills = Array.from(
		{ length: SLOTS_PER_PAGE },
		( _, i ) => Math.max( 0, Math.min( 1, percent / SLOTS_PER_PAGE - i ) )
	);
	return { full, segmentPercent, fills };
}

/*
================
spRatio
================
*/
export function spRatio( skillExperience: number ): number {
	return Math.max( 0, Math.min( 1, skillExperience / SKILL_EXPERIENCE_MAX ) );
}

/*
================
extPageSlot
================
*/
export function extPageSlot( bar: 1 | 2, page: number, n: number ): number {
	if (
		(bar !== 1 && bar !== 2) || !Number.isInteger( page ) || page < 0 || page >= EXT_PAGE_COUNT ||
		!Number.isInteger( n ) || n < 0 || n >= SLOTS_PER_PAGE
	) throw Error( "Invalid extended quickslot index" );
	return (bar === 1 ? EXT_FIRST_SLOT : EXT_SECOND_FIRST_SLOT) + page * SLOTS_PER_PAGE + n;
}
