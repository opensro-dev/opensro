/*
===========================================================================

experimental-hud.ts - saved and draft experimental preferences

Opening starts a fresh draft on the first tab. Only Confirm changes
effective preferences; closing or Escape leaves the saved value intact.
The window's tabs only choose which rows show;
every tab edits the same draft.

===========================================================================
*/

import {
	experimentalOptions,
	V1696_INTERFACE_ROW_VISIBLE,
	type ExperimentalKey,
	type ExperimentalOptions,
	renderScales,
	uiScaleStop
} from "@/engine/foundation/ui/experimental-options";
import { OTHER_PLAYER_EFFECTS_STEPS } from "@/engine/foundation/animation/effect-owner";
import type { SessionState } from "@/engine/contracts/session";
import type { BackgroundInstallPauseReason, BackgroundInstallStatus } from "@/engine/contracts/assets";

/*
================
ExperimentalRow

A checkbox or numeric selection: its preference key, control id, label
and one-line help. Numeric preferences never pass through toggle(). A row
with a parent only acts while its parent is on (the pickup filter's
kinds): it is drawn indented, and dimmed while the parent is off.
================
*/
export interface ExperimentalRow {
	readonly key: ExperimentalKey | "renderScale" | "uiScale" | "otherPlayerEffects";
	readonly id: string;
	readonly label: string;
	readonly description: string;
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

/*
================
EXPERIMENTAL_TABS

Port-only, not native. Six tabs by subject - Graphics, Interface, Game,
Map, Notices, Pets - each one scrolling list of titled sections
(foundation/ui/experimental-list.ts), so a tab holds any number of rows
and every title reads in full. Opening the window returns to Graphics.
================
*/
export { V1696_INTERFACE_ROW_VISIBLE };

export const EXPERIMENTAL_TABS: readonly ExperimentalTab[] = [
	{
		title: "Graphics",
		sections: [
			{
				title: "Image",
				rows: [
					{
						key: "renderScale",
						id: "experimental-render-scale",
						label: "Render scale",
						description: "100% is native; lower values soften the scene."
					},
					{
						key: "phoneRenderCap",
						id: "experimental-phone-render-cap",
						label: "Phone resolution",
						description: "Phones: lighter scene while Render scale is 100%."
					},
					{
						key: "uiScale",
						id: "experimental-ui-scale",
						label: "UI size",
						description: "Scale windows and text; 100% is native size."
					},
					{
						key: "postProcessing",
						id: "experimental-post-processing",
						label: "Anti-aliasing and color grade",
						description: "Smooths edges and adjusts color, including UI."
					},
					{
						// Port-only, not native: beside the post-process
						// anti-aliasing, the other edge smoothing. 4x is the
						// one multisample count WebGPU guarantees besides 1.
						key: "msaa",
						id: "experimental-msaa",
						label: "MSAA 4x",
						description: "Scene edges smooth through 4x multisampling."
					},
					{
						// Port-only, not native: the cheap edge smoothing, the
						// scene alone, so the labels and the UI stay sharp.
						key: "sceneFxaa",
						id: "experimental-scene-fxaa",
						label: "FXAA",
						description: "Light scene edge smoothing; text stays sharp."
					},
					{
						key: "anisotropicFiltering",
						id: "experimental-anisotropic-filtering",
						label: "Anisotropic filtering",
						description: "Sharper textures viewed at shallow angles."
					},
					{
						key: "floatBloom",
						id: "experimental-float-bloom",
						label: "Smooth bloom",
						description: "Requires Bloom effect in Video options."
					},
					{
						key: "hdrToneMap",
						id: "experimental-hdr-tone-map",
						label: "HDR tone map",
						description: "Float frame with filmic highlight roll-off."
					}
				]
			},
			{
				title: "Light and sky",
				rows: [
					{
						key: "sunShadow",
						id: "experimental-sun-shadow",
						label: "Sun shadows",
						description: "Scene shadows cast by the sunlight."
					},
					{
						key: "dynamicSun",
						id: "experimental-dynamic-sun",
						label: "Moving sunlight",
						description: "Lighting follows the time of day."
					},
					{
						key: "perPixelLighting",
						id: "experimental-per-pixel-lighting",
						label: "Per-pixel character light",
						description: "Smooth lighting on characters and objects."
					},
					{
						key: "heightFog",
						id: "experimental-height-fog",
						label: "Height fog",
						description: "Distance haze that thins with height."
					},
					{
						key: "skyDetail",
						id: "experimental-sky-detail",
						label: "Sky detail",
						description: "Drifting clouds, sun glow and rim light."
					},
					{
						// Port-only, not native: the world is drawn clear.
						key: "hideWeather",
						id: "experimental-hide-weather",
						label: "Hide weather",
						description: "No rain, snow or storm sky on your screen."
					},
					{
						// Port-only, not native (#2094).
						key: "ambientOcclusion",
						id: "experimental-ambient-occlusion",
						label: "Ambient occlusion",
						description: "Shade corners and contact seams from depth."
					}
				]
			},
			{
				title: "Textures and effects",
				rows: [
					{
						key: "enchantSparks",
						id: "experimental-enchant-sparks",
						label: "Enhanced item glow",
						description: "Richer glow and sparks on reinforced gear."
					},
					{
						key: "staffNameplateFx",
						id: "experimental-staff-nameplate-fx",
						label: "Staff nameplates",
						description: "GM names glow, with sparks rising off them."
					},
					{
						key: "compressedTextures",
						id: "experimental-compressed-textures",
						label: "Compressed textures",
						description: "Phones and tablets: less memory. After reload."
					},
					{
						// Port-only, not native (#2060): read when the asset
						// worker starts, like Compressed textures above, so
						// the row applies from the next load.
						key: "bc7Textures",
						id: "experimental-bc7-textures",
						label: "BC7 textures",
						description: "Desktop GPUs: BC7 alpha textures. After reload."
					},
					{
						// Port-only, not native (#2061): the row is live, no reload -
						// switching it on fetches the set's own index and starts its
						// download; off stops the download and the originals serve.
						// Listed only while the build carries the set (#2800,
						// experimentalTabs), so it is never a dead toggle.
						key: "hdTextures",
						id: "experimental-hd-textures",
						label: "HD textures",
						description: "Sharper world textures; downloads while on."
					},
					{
						// Port-only, not native (#3921): a three-step choice,
						// never a toggle; All is the native frame.
						key: "otherPlayerEffects",
						id: "experimental-other-player-effects",
						label: "Other players' effects",
						description: "All, marks or none; yours and monsters' always show."
					}
				]
			}
		]
	},
	{
		title: "Interface",
		sections: [
			{
				title: "Windows",
				rows: [
					{
						key: "exchangeClickShortcuts",
						id: "experimental-exchange-click-shortcuts",
						label: "Exchange click shortcuts",
						description: "Ctrl+click, right-click or double-click a bag item to offer it."
					},
					{
						key: "touchInspect",
						id: "experimental-touch-inspect",
						label: "Tap shows item details",
						description: "On touch, a tap on an item or skill keeps its tooltip up."
					},
					// Port-only, not native (v1.696 interface, #5118): the later interface.
					{
						key: "v1696Interface",
						id: "experimental-v1696-interface",
						label: "v1.696 interface",
						description: "Later client's HUD and windows."
					},
					// Port-only, not native (#3917): the guild manager's
					// GP history row in the NPC talk menu.
					{
						key: "guildGpHistory",
						id: "experimental-guild-gp-history",
						label: "Guild GP history",
						description: "Guild manager menu: the guild's GP usage history."
					}
				]
			},
			{
				title: "Items and mall",
				rows: [
					{
						key: "sealUnderHeading",
						id: "experimental-seal-under-heading",
						label: "Seal line under item name",
						description: "Show a rare item's seal right under its name."
					},
					{
						key: "setBonusTooltip",
						id: "experimental-set-bonus-tooltip",
						label: "Set bonus on item tooltips",
						description: "List an armor piece's set tiers and worn pieces."
					},
					{
						key: "silkHistory",
						id: "experimental-silk-history",
						label: "Silk charge history",
						description: "The Item Mall's Buying list: silk spending by period."
					},
					{
						key: "mallCategories",
						id: "experimental-mall-categories",
						label: "Item Mall categories",
						description: "The later mall's categories, HOT shop and item search."
					}
				]
			},
			{
				title: "Chat",
				rows: [
					{
						key: "chatTimestamps",
						id: "experimental-chat-timestamps",
						label: "Chat timestamps",
						description: "Show message time on hover."
					},
					{
						key: "eventChatTab",
						id: "experimental-event-chat-tab",
						label: "Event chat tab",
						description: "Event notices get their own chat tab."
					},
					{
						key: "chatItemLinks",
						id: "experimental-chat-item-links",
						label: "Item links in chat",
						description: "Alt+click an item while typing to link it in chat."
					}
				]
			},
			{
				title: "Other",
				rows: [
					{
						key: "safeLoadingScreen",
						id: "experimental-safe-loading-screen",
						label: "Safe loading screen",
						description: "Hide inappropriate loading images."
					},
					{
						key: "developerDiagnostics",
						id: "experimental-developer-diagnostics",
						label: "Developer diagnostics",
						description: "Show a diagnostics icon beside FPS."
					}
				]
			}
		]
	},
	{
		title: "Game",
		sections: [
			{
				title: "Movement and camera",
				rows: [
					{
						key: "predictedRunUp",
						id: "experimental-predicted-run-up",
						label: "Predicted run-up",
						description: "Walk to a far target on press; stop at the cast."
					},
					{
						key: "smoothCamera",
						id: "experimental-smooth-camera",
						label: "Smooth camera",
						description: "Ease small camera jumps and the return from a wall."
					},
					{
						// Port-only, not native: the wheel zooms out past the rail.
						key: "unlimitedZoom",
						id: "experimental-unlimited-zoom",
						label: "Unlimited zoom out",
						description: "The mouse wheel zooms the camera out with no limit."
					}
				]
			},
			{
				title: "Players",
				rows: [
					{
						// Port-only, not native (#3924): off is the
						// native click, which only selects the player.
						key: "playerMenuOnClick",
						id: "experimental-player-menu-on-click",
						label: "Player menu on click",
						description: "Click a player: Whisper, Exchange, Party, Friend, Trace."
					}
				]
			},
			{
				title: "Combat",
				rows: [
					{
						key: "autoSelect",
						id: "experimental-auto-select",
						label: "Auto Select",
						description: "Actions window: select the nearest monster."
					},
					{
						key: "homingProjectiles",
						id: "experimental-homing-projectiles",
						label: "Homing projectiles",
						description: "Steer straight projectiles toward a moving target."
					},
					{
						// Port-only, not native (#4527): off is the
						// original's reload from the lowest bag slot.
						key: "smallestAmmoStack",
						id: "experimental-smallest-ammo-stack",
						label: "Reload bolts and arrows from the smallest stack",
						description: "When the quiver empties, refill from the smallest stack."
					},
					{
						// Port-only, not native (#4740): off is the
						// original's start on the server's cast answer.
						key: "predictedQueuedCast",
						id: "experimental-predicted-queued-cast",
						label: "Start queued skills early",
						description: "Start a queued skill as soon as the last one ends."
					},
					{
						key: "uniqueDamageRank",
						id: "experimental-unique-damage-rank",
						label: "Unique damage ranking",
						description: "When a unique you hit dies, show who did the most."
					},
					{
						key: "uniqueStatus",
						id: "experimental-unique-status",
						label: "Unique status window",
						description: "Each unique alive or dead; alerts for the ones you mark."
					},
					{
						// Port-only, not native (#4961): the Unique
						// History window over the shard's kill ledger;
						// the row only adds its Main Menu entry and
						// window.
						key: "uniqueHistory",
						id: "experimental-unique-history",
						label: "Unique history window",
						description: "Main Menu: who killed each unique, and when."
					},
					{
						// Port-only, not native (#4960): the Dynamic
						// Ranking window over the shard's roster and kill
						// ledger; the row only adds its Main Menu entry
						// and window.
						key: "dynamicRanking",
						id: "experimental-dynamic-ranking",
						label: "Dynamic ranking window",
						description: "Main Menu: the shard's top players by level and unique kills."
					},
					{
						// Port-only, not native (#3529): the market has no
						// native counterpart; the row only adds its System
						// menu entry, over the shard's SRO_CONSIGNMENT switch.
						key: "consignmentMarket",
						id: "experimental-consignment-market",
						label: "Consignment market",
						description: "System menu: trade items while the seller is offline."
					},
					{
						key: "vHidesCompanions",
						id: "experimental-v-hides-companions",
						label: "V hides pets and transports",
						description: "Holding V also hides other players' pets and transports."
					},
					{
						key: "sroMacro",
						id: "experimental-sro-macro",
						label: "SRO Macro",
						description: "Later client's auto-potion, skill and hunt windows."
					}
				]
			},
			{
				title: "Events",
				rows: [
					{
						// Port-only, not native (#3532): the calendar has no
						// native counterpart; the row only adds its System
						// menu entry and window over the schedule feed.
						key: "eventCalendar",
						id: "experimental-event-calendar",
						label: "Event calendar",
						description: "System menu: this week's events, in server time."
					},
					{
						// Port-only, not native (#4962): these entries have
						// no native counterpart; the row only adds the Main
						// Menu entries, over the shard's SRO_MAIN_MENU switch.
						key: "mainMenu",
						id: "experimental-main-menu",
						label: "Main menu",
						description: "Main menu: event schedule, achievements and changelog."
					},
					{
						// Port-only, not native (#3925): the title screens
						// gain one notice line while a maintenance runs.
						key: "maintenanceNotice",
						id: "experimental-maintenance-notice",
						label: "Maintenance notice",
						description: "Show planned maintenance on the login screens."
					},
					{
						// Port-only, not native (#3530): the Job Honor Rank
						// window over the honor feed; the row only adds its
						// System menu entry and window.
						key: "jobHonor",
						id: "experimental-job-honor",
						label: "Job honor ranking",
						description: "System menu: the job honor ranking and your standing."
					},
					{
						// Port-only, not native (#3255): the Attendance
						// Calendar window over the attendance feed; the row
						// only adds its System menu entry and window.
						key: "attendanceCalendar",
						id: "experimental-attendance-calendar",
						label: "Attendance calendar",
						description: "System menu: monthly check-in and its rewards."
					}
				]
			},
			{
				title: "Sound and connection",
				rows: [
					{
						key: "warpArrivalSound",
						id: "experimental-warp-arrival-sound",
						label: "Portal arrival sound",
						description: "Play the portal-out cue when you arrive."
					},
					{
						key: "christmasCarols",
						id: "experimental-christmas-carols",
						label: "Christmas carols",
						description: "Carols in the snow and in towns at Christmas."
					},
					{
						key: "webTransport",
						id: "experimental-web-transport",
						label: "WebTransport connection",
						description: "Connect over QUIC/UDP; falls back to WebSocket."
					}
				]
			},
			{
				title: "Downloads",
				rows: [
					{
						// Port-only, not native (#3926): the row is live, no reload -
						// on, the background install goes on past the essentials to
						// every delivered file, pausing for a data saver, a slow
						// connection, or too little storage room; off, it stops
						// after the file in flight. The installer's state follows
						// the description as it changes (installStatusText).
						key: "wholeGameInstall",
						id: "experimental-whole-game-install",
						label: "Download the whole game",
						description: "Every file local, in the background."
					}
				]
			}
		]
	},
	{
		title: "Map",
		sections: [
			{
				title: "World map (M)",
				rows: [
					{
						key: "monsterGuide",
						id: "experimental-monster-guide",
						label: "Monster hunting guide",
						description: "Monster portraits and approximate level ranges on M."
					},
					{
						// Port-only, not native: on by default (the owner's choice,
						// 2026-11-07); the M window only, never the minimap.
						key: "uniqueSpawnPoints",
						id: "experimental-unique-spawn-points",
						label: "Unique spawn points",
						description: "Adds a Unique spawns box to M: every unique's nests."
					}
				]
			},
			{
				title: "Map and minimap",
				rows: [
					{
						key: "questTrackerMarkers",
						id: "experimental-quest-tracker-markers",
						label: "Quest target markers",
						description: "Quest targets and tool spots on M and the minimap."
					},
					{
						// Port-only, not native (#3394): the later client only
						// tints the picked ground on the M map itself.
						key: "guideWaypoint",
						id: "experimental-guide-waypoint",
						label: "Hunting-ground waypoint",
						description: "A guide monster pick marks its ground on the minimap."
					}
				]
			},
			{
				title: "Ground",
				rows: [
					{
						key: "sunDropMarker",
						id: "experimental-sun-drop-marker",
						label: "Seal of Sun drop marker",
						description: "Mark your own degree-9+ Sun drops on the ground."
					}
				]
			}
		]
	},
	{
		title: "Notices",
		sections: [
			{
				title: "Shard notices",
				rows: [
					{
						key: "jobKillNotices",
						id: "experimental-job-kill-notices",
						label: "Job kill notices",
						description: "Show the shard's job kill announcements."
					},
					{
						key: "dropPlusNotices",
						id: "experimental-drop-plus-notices",
						label: "Drop & plus notices",
						description: "Show the shard's seal drop and +8-or-higher notices."
					},
					{
						key: "breakNotices",
						id: "experimental-break-notices",
						label: "Item break notices",
						description: "Show the shard's item break announcements."
					},
					{
						key: "highlightEventNotices",
						id: "experimental-highlight-event-notices",
						label: "Highlight event notices",
						description: "Show the shard's event announcements in red."
					},
					{
						key: "noticeLinks",
						id: "experimental-notice-links",
						label: "Links in notices",
						description: "Hover an item for details; click a name to whisper."
					},
					{
						key: "shortNotices",
						id: "experimental-short-notices",
						label: "Short notices",
						description: "Show notices for up to the original 7 seconds."
					}
				]
			}
		]
	},
	{
		title: "Pets",
		sections: [
			{
				title: "Companions",
				rows: [
					{
						key: "transportAutoPotion",
						id: "experimental-transport-auto-potion",
						label: "Companion auto-potion",
						description: "Pet and transport HP and cure settings in the T dialog."
					},
					{
						key: "petClickOpensWindow",
						id: "experimental-pet-click-opens-window",
						label: "Pet panel opens window",
						description: "Click a pet panel to open its window."
					}
				]
			},
			{
				title: "Pickup pet",
				rows: [
					{
						key: "petPickupFilter",
						id: "experimental-pet-pickup-filter",
						label: "Pickup pet item filter",
						description: "Choose what the pickup pet collects."
					},
					{
						key: "petFilterGold",
						id: "experimental-pet-filter-gold",
						label: "Gold",
						description: "Collect gold; only while the item filter is on.",
						parent: "petPickupFilter"
					},
					{
						key: "petFilterEquipment",
						id: "experimental-pet-filter-equipment",
						label: "Equipment",
						description: "Collect equipment; only while the filter is on.",
						parent: "petPickupFilter"
					},
					{
						key: "petFilterAlchemy",
						id: "experimental-pet-filter-alchemy",
						label: "Alchemy",
						description: "Elixirs, stones and tablets; only with the filter.",
						parent: "petPickupFilter"
					},
					{
						key: "petFilterPotions",
						id: "experimental-pet-filter-potions",
						label: "Potions",
						description: "Collect potions; only while the filter is on.",
						parent: "petPickupFilter"
					},
					{
						key: "petFilterOther",
						id: "experimental-pet-filter-other",
						label: "Other items",
						description: "Scrolls, arrows and the rest; only with the filter.",
						parent: "petPickupFilter"
					}
				]
			}
		]
	}
];

const EXPERIMENTAL_TAB_COUNT = EXPERIMENTAL_TABS.length;

/*
================
experimentalTabs

Port-only, not native. The shard's published reference is the capability;
a saved local preference cannot reveal an option the shard has disabled.
The same rule hides the HD row (#2800): it is listed only while the
published build carries the set's index (the main pack index certifies
it; hdAvailable). The v1.696 interface row is listed only when
v1696RowVisible is true; its default V1696_INTERFACE_ROW_VISIBLE is true
since the HUD is complete (#5118). A section left with no rows goes with it,
then a tab left with no sections.
================
*/
export function experimentalTabs(
	session: SessionState | null | undefined,
	hdAvailable: boolean,
	v1696RowVisible = V1696_INTERFACE_ROW_VISIBLE
): readonly ExperimentalTab[] {
	const guide = session?.phase === "world" && !!session.huntingGuide?.overlay;
	const listed = ( row: ExperimentalRow ) =>
		(guide || row.key !== "monsterGuide") && (hdAvailable || row.key !== "hdTextures") &&
		(v1696RowVisible || row.key !== "v1696Interface");
	return EXPERIMENTAL_TABS
		.map( tab => ({
			...tab,
			sections: tab.sections
				.map( section => ({ ...section, rows: section.rows.filter( listed ) }) )
				.filter( section => section.rows.length > 0 )
		}) )
		.filter( tab => tab.sections.length > 0 );
}

// Bytes in one gibibyte and one mebibyte, for the whole-game row's
// storage figures.
const INSTALL_GIB_BYTES = 1 << 30;
const INSTALL_MIB_BYTES = 1 << 20;

// Why the whole-game pass waits, as the row tells it (#3926).
const INSTALL_PAUSE_TEXT: Record<BackgroundInstallPauseReason, string> = {
	"data-saver": "Paused: data saver is on",
	"slow-network": "Paused: the connection is slow",
	"quota": "Paused: not enough storage room"
};

/*
================
installBytesText

A storage figure the way the row shows it: a decimal of GB once it is
that large, whole MB below.
================
*/
function installBytesText( bytes: number ): string {
	if ( bytes >= INSTALL_GIB_BYTES ) return (bytes / INSTALL_GIB_BYTES).toFixed( 1 ) + " GB";
	return Math.round( bytes / INSTALL_MIB_BYTES ) + " MB";
}

/*
================
installStatusText

The whole-game row's live tail (#3926), drawn after its description: how
far the install has got, why the rest is waiting when it is, and the
storage it lives in - used against the quota, and whether the browser
keeps it between visits. "" before the worker has reported, so the row
reads as its static description alone.
================
*/
export function installStatusText( status: BackgroundInstallStatus | null ): string {
	if ( !status || status.phase === "waiting" ) return "";
	const segments: string[] = [];
	if ( status.phase === "paused" && status.pauseReason ) {
		segments.push( INSTALL_PAUSE_TEXT[status.pauseReason] );
	} else if ( status.phase === "essential" ) {
		segments.push( `Essentials ${status.installed} of ${status.essentialsTotal}` );
	} else if ( status.phase === "rest" ) {
		segments.push( `${status.installed} of ${status.total} files` );
	} else if ( status.wholeGame && status.restTotal > 0 && status.installed + status.failed >= status.total ) {
		segments.push( "The whole game is on this device" );
	} else if ( status.installed > status.essentialsTotal ) {
		segments.push( `${status.installed} of ${status.total} files` );
	} else if ( status.restTotal > 0 ) {
		segments.push( "Essentials are in" );
	}
	if ( status.storage ) {
		segments.push(
			`${installBytesText( status.storage.usage )} of ${installBytesText( status.storage.quota )} stored`
		);
		segments.push( status.storage.persisted ? "Kept between visits" : "The browser may clear it" );
	}
	return segments.length ? " " + segments.join( " · " ) : "";
}

// A press that moved less than this (in pixels, as the platform's touch
// hold slop) and stepped no row is still a click on the row.
const EXPERIMENTAL_CLICK_SLOP = 8;

/*
================
createExperimentalHud
================
*/
export function createExperimentalHud() {
	// scroll is the list's row step. A drag carries its pixels until they
	// make whole rows, and remembers how far it travelled for the click test.
	let saved = experimentalOptions(), draft = saved, tab = 0, scroll = 0;
	let dragCarry = 0, dragTravel = 0, dragStepped = false;
	return {
		/*
		================
		restore
		================
		*/
		restore( value: ExperimentalOptions ) {
			saved = experimentalOptions( value );
			draft = saved;
		},
		/*
		================
		open
		================
		*/
		open() {
			draft = saved;
			tab = 0;
			scroll = 0;
		},
		/*
		================
		toggle
		================
		*/
		toggle( key: ExperimentalKey ) {
			draft = { ...draft, [key]: !draft[key] };
		},
		/*
		================
		selectRenderScale

		Port-only, not native. Invalid UI selections leave the draft intact.
		================
		*/
		selectRenderScale( value: number ) {
			const renderScale = renderScales().find( scale => scale === value );
			if ( renderScale === undefined ) return;
			draft = { ...draft, renderScale };
		},
		/*
		================
		selectOtherPlayerEffects

		Port-only, not native (#3921). A step outside the three leaves
		the draft intact.
		================
		*/
		selectOtherPlayerEffects( value: string ) {
			const step = OTHER_PLAYER_EFFECTS_STEPS.find( candidate => candidate === value );
			if ( step === undefined ) return;
			draft = { ...draft, otherPlayerEffects: step };
		},
		/*
		================
		setUiScale

		Port-only, not native. The slider's stop becomes the draft's UI size;
		a value off the slider leaves the draft intact.
		================
		*/
		setUiScale( value: number ) {
			const uiScale = uiScaleStop( value );
			if ( uiScale === undefined ) return;
			draft = { ...draft, uiScale };
		},
		/*
		================
		selectTab
		================
		*/
		selectTab( index: number ) {
			if ( !Number.isInteger( index ) || index < 0 || index >= EXPERIMENTAL_TAB_COUNT ) {
				throw Error( "Invalid experimental tab" );
			}
			tab = index;
			scroll = 0;
		},
		/*
		================
		scroll

		Moves the list by delta items, held inside [0, range].
		================
		*/
		scroll( delta: number, range: number ) {
			scroll = Math.max( 0, Math.min( Math.max( 0, range ), scroll + delta ) );
		},
		/*
		================
		drag

		A thumb or touch drag: pixels toward the list's end, stepPixels per
		row. The list moves a whole row once the carry passes half a row
		either way, so a pixel of jitter never moves it.
		================
		*/
		drag( pixels: number, stepPixels: number, range: number ) {
			dragCarry += pixels;
			dragTravel += Math.abs( pixels );
			const steps = Math.sign( dragCarry ) * Math.floor( Math.abs( dragCarry ) / stepPixels + 0.5 );
			if ( steps === 0 ) return;
			dragCarry -= steps * stepPixels;
			dragStepped = true;
			scroll = Math.max( 0, Math.min( Math.max( 0, range ), scroll + steps ) );
		},
		/*
		================
		endDrag

		Ends the drag; true when it was a click: it stayed inside the slop
		and stepped no row.
		================
		*/
		endDrag() {
			const click = !dragStepped && dragTravel < EXPERIMENTAL_CLICK_SLOP;
			dragCarry = 0;
			dragTravel = 0;
			dragStepped = false;
			return click;
		},
		/*
		================
		reset
		================
		*/
		reset() {
			draft = experimentalOptions();
		},
		/*
		================
		confirm
		================
		*/
		confirm() {
			saved = draft;
			return saved;
		},
		/*
		================
		state
		================
		*/
		state() {
			return { saved, draft, tab, scroll };
		}
	};
}
