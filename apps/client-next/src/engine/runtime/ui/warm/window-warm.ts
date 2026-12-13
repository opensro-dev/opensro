/*
===========================================================================

window-warm.ts - build every window once, unseen, so its first open is instant

The retail client loads interface art synchronously from local PK2, so any
window opens on the frame its key is pressed. This port fetches and decodes
art on demand, and a window is admitted only once every image it draws has
decoded; the first press of I, S, C, M and the rest therefore waited on a
burst of fetch and decode work.

After world entry, while no window is open, the UI builds one window per
frame through its own draw code and keeps only the image demand that build
produced. That demand stays wanted for the session, so the images remain
decoded and every later open is admitted on its first frame. The frame
that builds a window publishes nothing; the previous product stays on
screen for that one frame.

===========================================================================
*/
import type { UiPanel } from "@/engine/foundation/ui/panels";
import type { SkillUi } from "@/engine/foundation/ui/skill-layout";
import type { ActionSlot } from "@/engine/foundation/ui/action-layout";
import { offeredActions } from "@/engine/foundation/ui/action-layout";
import { nativeImage, nativeImageState } from "@/engine/foundation/assets/native-image-path";
import { stretchRingParts } from "@/engine/foundation/ui/stretch-ring";
import { frameParts } from "@/engine/foundation/ui/frame-ring";
import { cosCommandArt } from "@/engine/foundation/ui/cos-command";
import { JOB_MARKS } from "@/engine/foundation/ui/name-visibility";
import { itemCountArt } from "@/engine/foundation/ui/item-count";

// The art roots and shared families the window declarations below are
// built from (each family's draw site is named at its declaration).
const IFCOMMON = "Media/interface/ifcommon/";
const GUILD_ART = "Media/interface/guild/";
const ANIMAL = "Media/interface/animal/";
// A CNIFBarWnd bar: three pieces, _left, _mid and _right (the arena
// view's BAR_HEADER/BAR_ROW; every matching and honor list draws them).
function barPieces( prefix: string ): string[] {
	return [ "_left", "_mid", "_right" ].map( piece => nativeImage( IFCOMMON + prefix + piece + ".ddj" ) );
}
const BAR01 = barPieces( "com_bar01" );
const BAR02 = barPieces( "com_bar02" );
const BAR01_SELECT = barPieces( "com_bar01select" );
// The quest combo's arrow in its three button states (nativeImageState
// with "" is the plain face).
const DOWN_ARROW = [ "", "_focus", "_press" ].map( state =>
	nativeImageState( IFCOMMON + "com_qst_downarrow_button.ddj", state )
);
const LONG_TABS = [ "com_long_tab_on", "com_long_tab_off" ].map( name => nativeImage( IFCOMMON + name + ".ddj" ) );
// The fortress windows' target and minimap art (the aide/manager draws).
const FORTRESS_MARKS = [
	nativeImage( "Media/interface/targetwindow/tw_gem_player.ddj" ),
	nativeImage( "Media/interface/minimap/mm_sign_npc.ddj" )
];
// The key-binding tile the attendance and job honor windows borrow
// from the option art (their key rows), and the Option window's own.
const OPT_KEY = nativeImage( "Media/interface/option/opt_key02.ddj" );
// Academy honor badges, tiers 1..5 (academy-hud.ts academyHonorBadge).
const HONOR_LEVELS = [ 1, 2, 3, 4, 5 ].map( rank => nativeImage( IFCOMMON + `com_honor_level_${rank}.ddj` ) );
// The Battle Arena score digits (battle-arena-view.ts SMALL_DIGIT /
// LARGE_DIGIT) and the colon faces beside them.
const ARENA_DIGITS = [
	...Array.from( { length: 10 }, ( _, digit ) => nativeImage( GUILD_ART + "gil_small_count_" + digit + ".ddj" ) ),
	...Array.from( { length: 10 }, ( _, digit ) => nativeImage( GUILD_ART + "gil_count_" + digit + ".ddj" ) ),
	nativeImage( GUILD_ART + "gil_small_count.ddj" ),
	nativeImage( GUILD_ART + "gil_count.ddj" )
];

/*
================
WARM_WINDOWS

Windows whose opening is a pure view. Shop, COS inventory, Alchemy, Magic
Pop and the two matching boards open server workflows (or need a live
counterpart); Academy and Game Guide raise guide events while drawn. They
are left out of the builds: their authored art is in the HUD and guide
warm sets, and the art they name in code is declared below
(WINDOW_WARM_ART, #5467).

The world map is left out of the builds too: an unseen build is the
wrong shape for it. Its opening view, chrome and every overview tile
are demanded by the map's own frame code instead (hud/world-map.ts;
the tiles are 13 MiB decoded, measured in #5467 - native creates every
tile when the window is built). The town pages a player picks from the
overview stay content: they load when picked.
================
*/
const WARM_WINDOWS = [
	"Inventory",
	"Character",
	"Skills",
	"Actions",
	"Quests",
	"Party",
	"Guild",
	"Guild tools",
	"Chat",
	"Blocking",
	"Option",
	"Auto Potion",
	"System"
] as const;

/*
================
createWindowWarm
================
*/
export function createWindowWarm( windows: readonly UiPanel[] = WARM_WINDOWS ) {
	let next = 0, current: UiPanel | null = null, declared = false;
	const demand = new Set<string>();
	return {
		/*
================
begin

The window to build unseen this frame, or null when every window is warm
or the caller is not idle.
================
		*/
		begin( idle: boolean ): UiPanel | null {
			if ( current !== null ) throw new Error( "Window warm frame already open" );
			if ( !idle || next >= windows.length ) return null;
			current = windows[next++]!;
			return current;
		},
		/*
================
end

Keeps the image demand of the frame that built the window.
================
		*/
		end( paths: readonly string[] ) {
			if ( current === null ) throw new Error( "No window warm frame open" );
			for ( const path of paths ) demand.add( path );
			current = null;
		},
		/*
================
add

Extra demand a window reaches only through interaction (another mastery
tab, for example).
================
		*/
		add( paths: Iterable<string> ) {
			for ( const path of paths ) demand.add( path );
		},
		/*
================
declare

Every window's declared chrome (windowWarmArt) joins the demand once
per session; ui.ts offers it every frame the HUD has data and only the
first offer lands. reset() re-arms it for the next world session.
================
		*/
		declared: () => declared,
		declare( paths: Iterable<string> ) {
			if ( declared ) return;
			declared = true;
			for ( const path of paths ) demand.add( path );
		},
		active: () => current !== null,
		paths: () => demand,
		/*
================
reset

A new world session warms again (race, masteries and items may differ).
================
		*/
		reset() {
			next = 0;
			current = null;
			declared = false;
			demand.clear();
		}
	};
}

/*
================
skillWindowIcons

The raw icon names the skill window can draw for the given masteries: each
mastery's own icon, its groups' icons and every skill slot. The window
draws one mastery tab at a time, so a warm build of it reaches only the
selected mastery; this covers the other tabs.
================
*/
/*
================
Declared window art (#5467)

A window's authored layout art is already warm: every layout's
resourcesByDdjPath joins the HUD warm set (hud/resources.ts). What is
left is the art a window names in code or from a data catalogue - tab
states, bar pieces, command icons, animation frames - which no layout
names, so it decoded on the window's first open and that open waited.

Each window below declares that art beside its draw code's naming (the
draw site is in each entry's comment). createWindowWarm's caller adds
the whole declaration to the session demand at world entry (ui.ts), so
every window's chrome is decoded before its first open, not during it.
The panel sweep (ui-panel-sweep.test.mjs) opens every window over the
fixture and fails on any interface art outside this declaration, the
HUD and guide warm sets and the content classes it names - a window
that grows new code-named art fails there until it declares it here.
================
*/

/*
================
gachaArt

The Magic Pang reel and effect frames (gacha-window.ts: reel frames
gacha_roll0000..0020 even, effect frames ga_effect_01..19), the still
reel, the success sheet and the prepare sheet the window shares with
Alchemy. ui.ts's gachaWindow demands the same set while it is open.
================
*/
function gachaArt(): string[] {
	const art = ( name: string ) => nativeImage( "Media/interface/game/" + name + ".ddj" );
	const paths: string[] = [];
	for ( let frame = 0; frame <= 20; frame += 2 ) {
		paths.push( art( "gacha_roll" + String( frame ).padStart( 4, "0" ) ) );
	}
	for ( let frame = 1; frame <= 19; frame++ ) paths.push( art( "ga_effect_" + String( frame ).padStart( 2, "0" ) ) );
	paths.push(
		art( "gacha_roll_original" ),
		art( "ga_effect_sucess" ),
		nativeImage( "Media/interface/alchemy/alcm_effect_prepare.ddj" )
	);
	return paths;
}

export const WINDOW_WARM_ART: Partial<Record<UiPanel, readonly string[]>> = {
	// gil_windo02_off: the academy window's frame (ui.ts Academy draw).
	"Academy": [ nativeImage( GUILD_ART + "gil_windo02_off.ddj" ) ],
	"Academy honor": [ ...BAR02, ...BAR01, ...HONOR_LEVELS ],
	"Academy Matching": [ ...BAR02, ...BAR01, ...DOWN_ARROW ],
	// The alchemy box's own art (ui.ts Alchemy draw): the box face, the
	// two mode tabs and lamps in both states, the closed slot, and the
	// result sheets (alchemy-result.ts) beside the shared prepare sheet.
	"Alchemy": [
		nativeImage( "Media/interface/alchemy/alcm_window_2.ddj" ),
		...[ "_on", "_off" ].map( state => nativeImageState( "Media/interface/alchemy/alcm_tab.ddj", state ) ),
		...[ "enchant", "reinforcement" ].flatMap( lamp =>
			[ "_on", "_off" ].map( state => nativeImageState( `Media/interface/alchemy/alcm_lamp_${lamp}.ddj`, state ) )
		),
		nativeImage( "Media/interface/alchemy/alcm_slot_closed.ddj" ),
		nativeImage( "Media/interface/alchemy/alcm_effect_prepare.ddj" ),
		nativeImage( "Media/interface/alchemy/alcm_effect_success.ddj" ),
		nativeImage( "Media/interface/alchemy/alcm_effect_fail_1.ddj" )
	],
	"Attendance Calendar": [ OPT_KEY ],
	// The Title window's message frame (title-window-view.ts, a "frame"
	// op): the black-square ring's v1.150 parts. Its later-client art
	// joins through ui.ts declareTitleWarmArt.
	"Title": frameParts().map( part => nativeImage( IFCOMMON + "com_blacksquare_" + part + ".ddj" ) ),
	"Auto Potion": [ ...LONG_TABS, ...DOWN_ARROW ],
	// battle-arena-view.ts: the bar families, the message frame's black
	// squares, the team marks, badges, verdicts and score digits.
	"Battle Arena": [
		...BAR02,
		...BAR01,
		...BAR01_SELECT,
		// The black squares are CNIFStretch borders: six pieces, no mid_*.
		...[ ...new Set( stretchRingParts() ) ].map( part =>
			nativeImage( IFCOMMON + "com_blacksquare_" + part + ".ddj" )
		),
		...[
			"gil_red_dregon",
			"gil_blue_tiger",
			"gil_arena_dragon_team",
			"gil_arena_tiger_team",
			"gil_win",
			"gil_lose",
			"gil_draw",
			"gil_list_frame",
			"gil_shape",
			"gil_right_arrow",
			"gil_left_arrow"
		]
			.map( name => nativeImage( GUILD_ART + name + ".ddj" ) ),
		...ARENA_DIGITS
	],
	"Blocking": [
		nativeImage( GUILD_ART + "gil_subj_tab_on.ddj" ),
		nativeImage( GUILD_ART + "gil_subj_tab_off.ddj" ),
		...BAR01,
		nativeImage( GUILD_ART + "gil_bar02_select.ddj" ),
		nativeImage( GUILD_ART + "gil_bar02_deselect.ddj" )
	],
	// The COS window and command bar (ui.ts COS draw; the command icons
	// and status chrome join in windowWarmArt from cos-command.ts).
	"COS inventory": [
		...LONG_TABS,
		nativeImage( ANIMAL + "am_ctrl_tab.ddj" ),
		...[ "am_ctrl_close", "am_ctrl_open" ].flatMap( name =>
			[ "", "_focus", "_press" ].map( state => nativeImageState( ANIMAL + name + ".ddj", state ) )
		)
	],
	"Fortress map": [
		...FORTRESS_MARKS,
		nativeImage( "Media/interface/worldmap/map/map_fort_jangan.ddj" ),
		nativeImage( "Media/interface/worldmap/map/gate.ddj" )
	],
	"Fortress production": [
		...FORTRESS_MARKS,
		...BAR02,
		...BAR01,
		nativeImage( GUILD_ART + "gil_bar02_deselect.ddj" )
	],
	"Fortress tax": [ ...FORTRESS_MARKS ],
	"Fortress war application": [ ...FORTRESS_MARKS ],
	"Fortress war schedule": [ ...FORTRESS_MARKS ],
	// The guide window's scroll chrome (ui.ts Game Guide draw); the
	// guide's own content set is warm through guide/resources.ts.
	"Game Guide": [
		...[ "gd_scroll_up", "gd_scroll_down", "gd_scroll_button" ]
			.map( name => nativeImage( "Media/interface/guide/" + name + ".ddj" ) )
	],
	"Guild": [
		...LONG_TABS,
		nativeImage( GUILD_ART + "gil_windo02_off.ddj" ),
		nativeImage( GUILD_ART + "gil_bar02_select.ddj" ),
		nativeImage( GUILD_ART + "gil_bar02_deselect.ddj" )
	],
	"Guild tools": [
		...LONG_TABS,
		nativeImage( GUILD_ART + "gil_windo02_off.ddj" ),
		nativeImage( GUILD_ART + "gil_bar02_select.ddj" ),
		nativeImage( GUILD_ART + "gil_bar02_deselect.ddj" )
	],
	"Job Honor Rank": [ OPT_KEY ],
	"Job ranking": JOB_MARKS.map( name => nativeImage( IFCOMMON + name + ".ddj" ) ),
	"Magic Pang": gachaArt(),
	"Option": [
		nativeImage( "Media/interface/option/opt_video_control_02.ddj" ),
		OPT_KEY,
		...DOWN_ARROW
	],
	"Party Matching": [ ...DOWN_ARROW, ...BAR02, ...BAR01 ],
	"Stall network": [ ...DOWN_ARROW, ...BAR01 ]
};

// Windows the panel registry does not name (ui-panel-sweep.test.mjs
// SERVICE_WINDOWS), declared the same way.
const SERVICE_WARM_ART: Partial<Record<string, readonly string[]>> = {
	// stall-hud.ts stallTradingPresentation / STALL_SLOT_IMAGES.
	"Stall": [
		...LONG_TABS,
		nativeImage( "Media/interface/stall/stl_condition_icon_01.ddj" ),
		nativeImage( "Media/interface/stall/stl_condition_icon_02.ddj" ),
		nativeImage( "Media/interface/stall/stl_slot_02.ddj" ),
		nativeImage( "Media/interface/stall/stl_slot_05.ddj" )
	]
};

/*
================
windowWarmArt

The whole declared set for one admitted HUD data: WINDOW_WARM_ART, the
COS command set (cos-command.ts cosCommandArt), the slot count digits
(item-count.ts itemCountArt) and the Actions window's catalogue icons
(its rows come from actionwnddata, so the icons ride the data like the
skill window's do in skillWindowIcons - offeredActions with the
Experimental auto-select row, so its icon is warm under either flag).
================
*/
export function windowWarmArt( actions: readonly ActionSlot[] ): string[] {
	const paths = new Set<string>();
	for ( const list of Object.values( WINDOW_WARM_ART ) ) if ( list ) { for ( const path of list ) paths.add( path ); }
	for ( const list of Object.values( SERVICE_WARM_ART ) ) {
		if ( list ) {
			for ( const path of list ) paths.add( path );
		}
	}
	for ( const path of cosCommandArt() ) paths.add( path );
	for ( const path of itemCountArt() ) paths.add( path );
	for ( const slot of offeredActions( actions, true ) ) paths.add( nativeImage( "Media/icon/" + slot.icon ) );
	return [ ...paths ];
}

export function skillWindowIcons(
	catalog: SkillUi,
	masteries: readonly number[]
): { icons: string[]; groups: string[]; } {
	const owned = new Set( masteries );
	const icons = new Set<string>(), groups = new Set<string>();
	for ( const mastery of catalog.masteries ) if ( owned.has( mastery.id ) ) icons.add( mastery.icon );
	for ( const group of catalog.groups ) if ( owned.has( group.mastery ) ) groups.add( group.icon );
	for ( const skill of catalog.skills ) if ( owned.has( skill.mastery ) ) icons.add( skill.icon );
	return { icons: [ ...icons ], groups: [ ...groups ] };
}
