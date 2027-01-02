/*
===========================================================================

experimental-options.ts - explicitly opted-in browser additions

These settings are deliberately separate from the native SROptionSet.
Missing or invalid preferences never enable an experimental feature, so
the defaults are the native client: no presentation pass, no anisotropy,
linear fog and full-resolution rendering. Water reflection and equipment
shine are native Video options (Water reflection, Metal detail), not
experimental ones.

This file owns the preference record and its parser. Beside it:
experimental-display.ts (render scale, phone cap, UI size),
experimental-storage.ts (the storage keys and their migrations) and
experimental-slices.ts (the renderer's and the worker's slices).

===========================================================================
*/

import { OTHER_PLAYER_EFFECTS_DEFAULT, type OtherPlayerEffects } from "@/engine/foundation/animation/effect-owner";
import {
	HUNT_BERSERK_MODES,
	HUNT_MONSTER_PRIORITIES,
	type HuntBerserkMode,
	type HuntMonsterPriority
} from "@/engine/foundation/gameplay/sro-macro-hunt";
import { type MacroVigorBook, vigorPreferences } from "@/engine/foundation/gameplay/sro-macro-vigor";
import { type PetGearFilter, petGearFilter } from "@/engine/foundation/gameplay/pet-gear-filter";
import {
	CHAT_TRANSLATE_LANGUAGE_DEFAULT,
	type ChatTranslateLanguage,
	parseChatTranslateLanguage
} from "./chat-translate";
import { storedExperimentalRecord } from "./experimental-storage";
import { texturePreferences, videoPreferences } from "./experimental-render";
import { type RenderScale, UI_SCALE_DEFAULT, uiScaleStop } from "./experimental-display";

// The display, storage and slice rules live beside this file; their names
// are re-exported so every importer keeps one entry point.
export {
	browserDisplayClass,
	DEFAULT_RENDER_SCALE,
	type DisplayClass,
	PHONE_SCENE_PIXEL_BUDGET,
	PHONE_SHORT_SIDE_MAX,
	phoneDisplay,
	type RenderScale,
	renderScales,
	sceneRenderScale,
	UI_SCALE_DEFAULT,
	UI_SCALE_MAX,
	UI_SCALE_MIN,
	UI_SCALE_STEP,
	uiScaleFactor,
	uiScaleStop
} from "./experimental-display";
export {
	type ExperimentalGameplay,
	experimentalGameplay,
	type ExperimentalVideo,
	experimentalVideo
} from "./experimental-slices";
export {
	EXPERIMENTAL_STORAGE_KEY,
	FIRST_EXPERIMENTAL_STORAGE_KEY,
	FOURTH_EXPERIMENTAL_STORAGE_KEY,
	PREVIOUS_EXPERIMENTAL_STORAGE_KEY,
	SECOND_EXPERIMENTAL_STORAGE_KEY
} from "./experimental-storage";

// Port-only, not native (v1.696 interface, #5118): the row is listed now the HUD
// is complete (owner decision D5); it stays off by default. The ?v1696ui=1
// preview still switches it from the address bar outside beta builds.
export const V1696_INTERFACE_ROW_VISIBLE = true;

/*
================
ExperimentalOptions
================
*/
export interface ExperimentalOptions {
	// Port-only, not native. Reduced scene resolution requires explicit opt-in.
	readonly renderScale: RenderScale;
	// Port-only, not native: "Phone resolution" (#1806). On a phone, while
	// Render scale is 100%, the scene is drawn at the largest render scale
	// whose backing store fits PHONE_SCENE_PIXEL_BUDGET; the HUD keeps its
	// full resolution. A render scale the player picks below 100 wins. On
	// unless turned off (the owner's choice, 2026-10-27); off, or any
	// display that is not a phone, is full resolution.
	readonly phoneRenderCap: boolean;
	// Port-only, not native: the interface drawn larger or smaller than the
	// native 1:1 size (the platform's display scale). 100 is the native
	// size; a missing or invalid stored value restores it.
	readonly uiScale: number;
	readonly chatTimestamps: boolean;
	// Port-only, custom: auto-translate incoming player chat on-device using
	// the browser's built-in Translator + LanguageDetector Web APIs.
	readonly chatAutoTranslate: boolean;
	readonly chatTranslateLanguage: ChatTranslateLanguage;
	// Port-only, not native (#1976): a fifth chat tab, Event, holding the
	// shard's channel-7 event notices (seal drops, plus results, item
	// breaks, job kills) that otherwise land in All. On unless turned off
	// (the owner's choice, 2026-10-28); off is the native four tabs with
	// notices in All.
	readonly eventChatTab: boolean;
	// Port-only, not native: use only the male warrior loading artwork.
	// Off by default so both original loading backgrounds remain available.
	readonly safeLoadingScreen: boolean;
	// Port-only, custom. Skip only the title scenery on future launches.
	readonly skipTitleScene: boolean;
	// Port-only, not native: beginner atlas on M, explicitly enabled.
	readonly monsterGuide: boolean;
	readonly developerDiagnostics: boolean;
	// Port-only, custom (#6049): the developer replay recorder's Record
	// control (runtime/replay). Off by default; off, nothing of it exists.
	readonly replayRecorder: boolean;
	// Video: renderer stages that deviate from the 2005 D3D9 look.
	readonly postProcessing: boolean;
	readonly anisotropicFiltering: boolean;
	readonly heightFog: boolean;
	readonly dynamicSun: boolean;
	readonly floatBloom: boolean;
	readonly hdrToneMap: boolean;
	readonly sunShadow: boolean;
	readonly perPixelLighting: boolean;
	// Port-only, not native (#2094): screen-space ambient occlusion. A
	// half-resolution depth pass totals how much of each surface's
	// surroundings the previous frame's depth hides, and the next
	// frame's surfaces scale their ambient term by it; the diffuse
	// keeps its direction and the unlit path is untouched. Off by
	// default; off owns nothing and the frame is the native one.
	readonly ambientOcclusion: boolean;
	// Port-only, not native: drifting procedural clouds, the sun's
	// atmospheric glow and a rim light against the sky (pipelines.ts's
	// stages.w). Off by default; off is the native gradient and disc.
	readonly skyDetail: boolean;
	// Port-only, not native: "Hide weather". The world is drawn clear
	// whatever the server's 0x3BDE weather or a character's own rain says
	// (shown-weather.ts): no rain or snow, no storm sky, no thunder. The
	// server keeps its cycle; only this screen changes. Off by default;
	// off is the native weather.
	readonly hideWeather: boolean;
	// Port-only, not native: the scene renders through a 4x multisampled
	// colour and depth buffer and resolves into the frame (the original
	// presents single-sampled). Off by default; off is byte-identical to
	// the native pass order.
	readonly msaa: boolean;
	// Port-only, not native: FXAA 3.11 on the scene alone, before the
	// world labels and the HUD draw, so text is never resampled. The
	// scene renders into its own full-size colour and resolves into the
	// frame through the FXAA pass. Off by default; off is the native frame.
	readonly sceneFxaa: boolean;
	// Port-only, not native: "Lower input delay". While the GPU is behind, a
	// display refresh stays undrawn instead of adding another frame to the
	// browser's queue (device/frame-queue.ts). Off by default; off counts no
	// frames and draws every refresh as before.
	readonly lowerInputDelay: boolean;
	// Gameplay: a skill press's run-up walks before the server's answer.
	readonly predictedRunUp: boolean;
	// Camera: ease the follow target's height and the collision release
	// (camera-smoothing.ts); native 68F830 snaps both. On by default (owner
	// 2026-10-15); an explicit false is the native snap.
	readonly smoothCamera: boolean;
	// Port-only, not native: "Unlimited zoom out". The wheel pulls the
	// camera past the 150-unit rail, as the native client does while its
	// zoom byte is clear (camera-wheel.ts zoomCamera, 67CC3C; the GM /zoom
	// command). Off by default; off is the native rail.
	readonly unlimitedZoom: boolean;
	// Port-only, not native: "Enhanced item glow". The later client's glow
	// tiers (+6/8/10 beside +3/5/7/9) and its per-item enchant sparks
	// (equipmentGlowCatalog, equipmentEnchantSparks), and an ITEM_EVENT_ copy
	// glowing like its regular item (EquipmentRecord.glowFrom; owner
	// 2026-12-17). On by default (owner 2026-10-17, 2026-10-24); an explicit
	// false restores the native v1.150 look.
	readonly enchantSparks: boolean;
	// Port-only, not native: the Actions window gains Auto Select (action 1005,
	// select-nearest.ts). Native holds the code but no row or key reaches it.
	readonly autoSelect: boolean;
	// Port-only, custom: show the caster's outgoing Warlock DoTs in the buff board.
	readonly warlockDotIcons: boolean;
	// Port-only, not native: a device without BC is served re-encoded
	// textures (texture-variants.ts) instead of decoding them to RGBA.
	// Read when the asset worker starts, so it applies from the next load.
	// On unless turned off (the owner's choice, 2026-10-14): only devices
	// without BC are affected, where RGBA ends the tab; off is the native
	// texture content.
	readonly compressedTextures: boolean;
	// Port-only, not native (#2061): the HD texture set, the asset build's
	// x2 AI-upscaled world object textures served from their own /hd
	// subtree behind a separate pack index. Off unless turned on (the
	// owner's choice, 2026-11-07): off, the asset worker fetches none of
	// the set, not even its index; on, the index is fetched and the set
	// downloads with progress, and the retail texture stays the fallback
	// for every path the set does not hold.
	readonly hdTextures: boolean;
	// Port-only, not native (#3926): "Download the whole game". Off, the
	// background install makes the interface, combat and world sounds
	// local, exactly as it always has; on, it goes on to every other
	// delivered file in the background while the device and connection
	// allow (worker/install.ts). Off unless turned on, so each player
	// opts in to the download and the storage it takes.
	readonly wholeGameInstall: boolean;
	// Port-only, not native (#2060): the BC7 variant set, the asset build's
	// re-encoding of the BC2 textures at the same bits a texel, served to
	// a device that samples BC (texture-variants.ts). Off unless turned on:
	// off, no BC7 path is ever asked for. Read when the asset worker
	// starts, so it applies from the next load.
	readonly bc7Textures: boolean;
	// Port-only, not native (#3921): how much of other players' skill
	// effects draws in a crowd - all of it, only hit and buff marks, or
	// none (effect-owner.ts). The player's own and monsters' effects
	// always draw. "all" unless a step was explicitly saved, so the
	// default is the native frame.
	readonly otherPlayerEffects: OtherPlayerEffects;
	// Port-only, not native: the shard's job-kill announcements (their own
	// 0x3667 channel, server wire.JobKillNoticeChannel). On unless turned off
	// (the owner's choice, 2026-10-15); off hides them from the banner and
	// the chat log.
	readonly jobKillNotices: boolean;
	// Port-only, not native: the shard's seal-drop and +9-and-above
	// announcements (their own 0x3667 channel, server
	// wire.DropPlusNoticeChannel). On unless turned off (the owner's
	// choice, 2026-10-15); off hides them from the banner and the chat log.
	readonly dropPlusNotices: boolean;
	// Port-only, not native: the shard's item-break announcements for
	// characters who opted in on the account page (their own 0x3667
	// channel, server wire.BreakNoticeChannel; SRO_ALCHEMY_BREAK_NOTICE,
	// #1738). On unless turned off; off hides them from the banner and
	// the chat log.
	readonly breakNotices: boolean;
	// Port-only, not native (#2727): shard event announcements (the
	// shardEvent notices) print in red in the bottom-right message log.
	// The native box colours only category 6 light blue and every other
	// category the default beige (0x67A600), so the highlight is the
	// client's own. On unless turned off (the owner's ask, 2026-11-06);
	// off is the native beige line.
	readonly highlightEventNotices: boolean;
	// Port-only, not native: when a unique the player damaged dies, the
	// shard's damage ranking (0x3FBC, server SRO_UNIQUE_DAMAGE_RANK) opens
	// in a window (unique-rank-hud.ts). Off unless turned on, so each
	// player opts in.
	readonly uniqueDamageRank: boolean;
	// Port-only, not native: the Unique Status window (unique-status-hud.ts)
	// lists every unique's alive/dead state and last kill from the shard's
	// feed (0x3FC4/0x3FC5, server SRO_UNIQUE_STATUS), and alerts - in game,
	// and in the browser once allowed - when a marked unique spawns or
	// dies. On by default (owner, 2026-12-06, #5856): its Features menu
	// entry; off by the player's choice.
	readonly uniqueStatus: boolean;
	// Port-only, not native: the Unique History window (unique-history-hud.ts)
	// lists the shard's latest unique kills from its answer (0x3FDA, server
	// SRO_UNIQUE_HISTORY), asked for when the window opens (0x7FDA). The row
	// adds its Features menu entry; with the shard's flag off no answer comes
	// and the window only waits. On by default (owner, 2026-12-06, #5856).
	readonly uniqueHistory: boolean;
	// Port-only, not native: the Dynamic Ranking window (dynamic-ranking-hud.ts)
	// lists the shard's top players by level and unique kills from its
	// answer (0x3FDC, server SRO_DYNAMIC_RANKING), asked for when the
	// window opens, a board is picked, and while it stays open (0x7FDC).
	// The row adds its Features menu entry; with the shard's flag off no
	// answer comes and the window only waits. On by default (owner,
	// 2026-12-06, #5856).
	readonly dynamicRanking: boolean;
	// Port-only, custom: the ranked 1v1/2v2 duel queue (pvp-duel-hud.ts) -
	// the crossed-swords icon in the right column, the queue window, the
	// match's top-center countdown, score and leash warning, and the PvP
	// Kings board in the Features menu. Nothing shows until the shard
	// answers the status ask (server SRO_PVP_QUEUE, off by default), so
	// the row reads on.
	readonly pvpQueue: boolean;
	// Port-only, not native: holding V (UIIT_STT_USER_MOSTER_BLIND) also
	// hides other players' pets and transports. The original hides only
	// monsters and players (8602C0, 85E550): a COS draws through its owner
	// (CICCos_ResolveDrawOwner 854680), which ignores the key. Off unless
	// turned on (the balance advisor's ask, owner-approved 2026-10-15).
	readonly vHidesCompanions: boolean;
	// Port-only, not native: Ctrl+click, right-click or double-click a bag
	// item stages it into the open exchange, as a drop on the table does;
	// the original stages by drag and drop only. On unless turned off (the
	// owner's choice, 2026-10-24); off is the original, drag-only staging.
	readonly exchangeClickShortcuts: boolean;
	// Port-only, not native: in the chat log, a drop or plus notice's player
	// name links to a whisper and its item name shows the item's tooltip
	// (foundation/gameplay/notice-links.ts). On unless turned off (the
	// owner's choice, 2026-10-15); off is plain text.
	readonly noticeLinks: boolean;
	// Port-only, not native: Alt+click on an item while typing a chat line
	// links it, and a linked item's name in the chat log shows its tooltip
	// (foundation/gameplay/chat-item-links.ts; the server's
	// SRO_CHAT_ITEM_LINKS must be on too). On unless turned off (the
	// owner's choice, 2026-11-07); off is plain text and no gesture.
	readonly chatItemLinks: boolean;
	// Port-only, not native: the notice banner shows for 5000 ms with a
	// 1000 ms fade instead of the native 7000 ms and 2000 ms (6B3180, 6B30F0;
	// runtime/ui/hud/unique-banner.ts). On unless turned off (the balance
	// advisor's ask, owner-approved 2026-10-15); off is the original timing.
	readonly shortNotices: boolean;
	// Port-only, not native: straight AT_MOV_1TAR projectiles re-aim at the
	// target's live socket each frame (stepHomingProjectile). The original
	// interpolates between the launch-captured start (+0x58) and end (+0x64)
	// vectors without re-reading the target (CProjectileTrace_Process 8D8580,
	// CProjectile_Bezier_Process 879650). Off unless turned on.
	readonly homingProjectiles: boolean;
	// Port-only, later-native (v1.696) with custom colours: NPC quest
	// markers draw the v1.696 coloured "?" and "!" by state and by the
	// daily table's period (foundation/gameplay/quest-marker-art.ts). The
	// v1.150 client draws its scrolls (856500). On unless turned off
	// (the owner's ask, 2026-12-10); off is the original scrolls.
	readonly questMarkerColors: boolean;
	// Port-only, custom: an Enraged unique wears the Berserk body aura and
	// tint (foundation/animation/enraged-berserk.ts). Visual only. On
	// unless turned off: it replaces the ground rings the missions shipped.
	readonly enragedBerserkAura: boolean;
	// Port-only, custom (SRO_FIREWORKS): a firework show near the player is
	// drawn and heard, under its night sky. On unless turned off; off is as
	// if no show burned.
	readonly fireworkShows: boolean;
	// Port-only, not native (#4527): the auto-reload that empties the
	// quiver takes the smallest matching bag stack of bolts or arrows
	// instead of the native lowest bag slot (ties still go to the lower
	// slot). The choice rides a one-byte control frame to the server
	// (ammunitionpreference.go) and is read per shot; off is the
	// original's lowest-slot reload.
	readonly smallestAmmoStack: boolean;
	// Port-only, not native (#4740): a skill the server queued behind the
	// running cast (0xB2CD arm count 2) starts its wind-up when the client
	// estimates the server ended that cast, one delivery before the 0xB245
	// that natively starts it. Off by default until the owner decides
	// (2026-11-28); off is the native start on 0xB245.
	readonly predictedQueuedCast: boolean;
	// Port-only, not native (owner 2026-10-24, extended #2741): companion
	// and vigor auto-potions (transport-auto-potion.ts, companion-potions.ts).
	// The original watches only the player (70C550). On unless turned off
	// (the owner's choice, 2026-11-07, #2741: an explicit exception to the
	// off-by-default rule); off is the native player-only recovery.
	readonly transportAutoPotion: boolean;
	// Port-only, not native (#1448): connect over WebTransport (QUIC/UDP)
	// first and fall back to the WebSocket when the path fails. On unless
	// turned off (#1451 step 3): WebTransport is the
	// default connect and the one bounded attempt remembers a failed QUIC
	// path for the session, so off stays one setting away for anyone whose
	// path cannot carry it. Applies from the next connect.
	readonly webTransport: boolean;
	// Port-only, not native: left-clicking the attack pet's mini panel
	// (CIFPetMiniInfo 6B3460 / 6B3760) or a companion's status portrait
	// (CIFCOSStatus 6A9BC0) selects the companion and toggles its window
	// (CIFCos 69D920). Natively CIFPetMiniInfo::vftable (BFBDAC) inherits
	// CIFWnd_GetMessageMap (53CC30 -> BD2CB8, initialized by BB20D0) and leaves
	// vtable slot 29 at CIFWnd_DefaultLeftButtonDown (4B0740, no-op), and
	// CIFCOSStatus maps no left-click message (6A9BC0). On unless turned off
	// (the owner's choice, 2026-10-18, BUG-086); off is native.
	readonly petClickOpensWindow: boolean;
	// Port-only, not native (#3924): a stationary left click on another
	// living player opens a small menu (Whisper, Exchange, Party invite,
	// Add friend, Trace) in the default interface, each entry only when it
	// can land (foundation/ui/player-action-menu.ts). The later client
	// opens its own menu (CNIFTargetMenu) only on a right click under its
	// interface (#5118). Off unless turned on; off, a click only selects,
	// as native.
	readonly playerMenuOnClick: boolean;
	readonly ferryBoats: boolean;
	// Port-only, not native (#841): an item filter for the pickup pet. Off
	// unless turned on; off, the pet proposes exactly the native categories
	// and the kind switches below are never read. The filter only ever
	// narrows the client's own proposals above the server-owned category
	// byte, so the pet window, its saved setting and other clients see
	// native behaviour; manual pickup commands are never filtered.
	readonly petPickupFilter: boolean;
	// The filter's kinds (ground-item's pickupItemKind): each is collected
	// unless explicitly turned off, and only while petPickupFilter is on.
	readonly petFilterGold: boolean;
	readonly petFilterEquipment: boolean;
	readonly petFilterAlchemy: boolean;
	// A profile saved before this row follows petFilterAlchemy.
	readonly petFilterStones: boolean;
	readonly petFilterPotions: boolean;
	readonly petFilterOther: boolean;
	// A profile saved before this row follows petFilterOther.
	readonly petFilterEvent: boolean;
	// Port-only (SRO_ATTACK_PET_EXPANSION): collect attack-pet gear (collars,
	// harnesses, charms) while petPickupFilter is on, further narrowed by
	// petGearFilter (degrees, slots, seals, blue rarity & affix categories).
	readonly petFilterPetGear: boolean;
	readonly petGearFilter: PetGearFilter;
	// Port-only, custom: pickup pet Transfer All (T), Auto-Sell ($) on the pet
	// bag and NPC shop title bars, and keeping the pick-pet inventory open
	// beside an NPC shop. Off by default; off, title bars and shop/pet-window
	// exclusivity are native.
	readonly petBagActions: boolean;
	// Port-only, not native: a touch tap on an item or skill slot also keeps
	// its tooltip up until the next touch elsewhere or a scroll (#1243); the
	// tap's own action is unchanged. Touch only. On by default (the owner's
	// choice, 2026-10-22); off is the brief hover a tap gives today.
	readonly touchInspect: boolean;
	// Port-only, not native (#840): every active quest's NPC target shows on
	// the world map and the minimap, not only the one quest the journal
	// tracks. Off unless turned on; off is the native tracked quest only.
	readonly questTrackerMarkers: boolean;
	// Port-only, not native (#3394): a monster picked in the M map guide's
	// Monster tab also marks its hunting ground on the minimap (the edge
	// arrow while the point is off the ring) until another row is picked.
	// The later client only tints the ground on the M map. Off unless
	// turned on; off, the minimap is unchanged.
	readonly guideWaypoint: boolean;
	// Port-only, not native: the minimap also shows the speed the character
	// or its mount moves at. Off unless turned on; off, the minimap is native.
	readonly movementSpeed: boolean;
	// Port-only, not native: the world map (M, never the minimap) offers a
	// "Unique spawns" box at its foot, off until ticked; with both on it
	// draws one unique sign on every nest a unique may spawn from, all
	// candidates of a unique together (foundation/ui/unique-nests.ts). A
	// place only: no hover, no alive or dead state, no timer. The row is on
	// by default (the owner's choice, 2026-11-07), the box off (2026-11-13);
	// row off is the native map.
	readonly uniqueSpawnPoints: boolean;
	// Port-only, not native (#1640): the player's own degree-9-or-higher
	// Seal of Sun drops get a gold name plate and a soft ground ring, so
	// the top seal reads differently the moment it lands. Other players'
	// drops are never marked. Off unless turned on.
	readonly sunDropMarker: boolean;
	// Port-only, custom: potions, pills, arrows, bolts, alchemy materials and
	// plain return scrolls on the ground are not shown to this player
	// (ground-item's junkDrop). Off unless turned on; off is native.
	readonly hideJunkDrops: boolean;
	// Port-only, custom: the Magic Pang reels spin 0.8 s, as long as alchemy
	// prepares, instead of the native 4 s (642170, timer 2). On unless
	// turned off (the owner's choice, 2026-12-25); off is native.
	readonly quickMagicPang: boolean;
	// Port-only, custom: a card beside the trade windows says what a town's
	// fortress tax takes. The original names the tax only in the line over a
	// merchant's menu (5D9337). On unless turned off (the owner's choice,
	// 2026-12-27); off is native.
	readonly tradeTaxCard: boolean;
	// Port-only, not native: the four Christmas carols (event_carol_01..04,
	// music mode 1) while the Christmas event group (1) is on. The native
	// carol branch (8F7A43) is reached only through the music manager's
	// SetMusicMode (8FC550, vtable slot 0x58), which no v1.150 code calls,
	// so the native event plays the region music. Off unless turned on.
	readonly christmasCarols: boolean;
	// Port-only, not native (owner 2026-11-28): a rostered staff member's
	// name board (a name that only starts with [GM] does not count) wears
	// a pulsing gold halo and rising sparks; the name itself is unchanged
	// (staff-nameplate.ts). On unless turned off; off is the native board.
	readonly staffNameplateFx: boolean;
	// Port-only, not native: a closed Server Mission gauge leaves its snow
	// icon, which opens it again. The v1.696 client keeps a closed gauge
	// hidden until the next login (server-event-hud.ts). On unless turned
	// off (owner, 2026-12-06); off is that native close.
	readonly serverEventReopen: boolean;
	// Port-only, not native: a header over the quest tracker folds it and
	// drags it (quest-tracker-frame.ts); the v1.150 and v1.696 trackers have
	// none. On unless turned off (owner, 2026-12-12); off is the native
	// tracker.
	readonly questTrackerFrame: boolean;
	// Port-only, not native: a title band over the renewal mall's goods
	// names the category and sub (renewal-mall-title.ts); the v1.696
	// window names them only in its rail. On unless turned off (owner,
	// 2026-12-12); off is the native window.
	readonly mallGoodsTitle: boolean;
	// Port-only, custom (server SRO_SERVER_MISSIONS): the Server Mission
	// gauge, its restore icon and its panel. The shard's switch decides
	// whether the engine runs; off, this tab only hides its UI (owner F46:
	// on by default; the server's notices and the player's part in the
	// mission do not depend on it).
	readonly serverMissions: boolean;
	// Port-only, not native (#2496): a rare item's seal line sits under the
	// item name. 558FF0 appends it after the requirement rows (the 56B099
	// call in FormatWeapon, after 568500). Off unless turned on; off is the
	// native place.
	readonly sealUnderHeading: boolean;
	// Port-only, not native: an equipment tooltip lists its set's tiers and how many pieces are worn,
	// on a shard that applies set bonuses (SRO_CAP110_SET_BONUSES). Off unless turned on; the
	// native client has no set rows.
	readonly setBonusTooltip: boolean;
	// Port-only, not native (#3907): the v1.696 SRO Macro (CNIFMacroMenuWnd
	// and its option windows), which v1.150 does not have. The server sides
	// it with SRO_AUTO_MACRO; a client with the row off never opens the
	// windows and never sends 0x7554. On unless turned off (owner,
	// 2026-11-21: the macro ships on in the next release).
	readonly sroMacro: boolean;
	// Port-only, custom: inspect and reorder the Macro skill grids.
	readonly macroSkillEditor: boolean;
	readonly flexibleGameWindows: boolean;
	readonly macroHuntDropdowns: boolean;
	readonly unifiedPotionRecovery: boolean;
	readonly macroPotionSliders: boolean;
	readonly macroVigor?: MacroVigorBook;
	// Port-only, custom Auto Hunt choices; both off by default.
	readonly macroStayInCenter: boolean;
	readonly macroDotLimit: boolean;
	// Port-only, custom (#6351): an empty Attack list swings normal hits
	// with Auto-Skills off. Off is native: skill-off means no attacks.
	readonly macroEmptyAttackSwing: boolean;
	// Port-only, custom. Leave the native Hunt block untouched when off.
	readonly macroHuntPolicies: boolean;
	readonly macroBerserkMode: HuntBerserkMode;
	readonly macroMonsterPriority: HuntMonsterPriority;
	readonly macroMunitionReturn: boolean;
	readonly macroPartyRevive: boolean;
	// Port-only, custom: Auto-Skills also uses the attack pet's skills.
	readonly macroPetSkills: boolean;
	// Port-only, not native (#3532): the Event Calendar window over the
	// public schedule feed (#3520). On by default (owner, 2026-12-06,
	// #5856); off, the Features menu has no calendar entry of its own.
	readonly eventCalendar: boolean;
	// Port-only, not native (#4962): the Features menu's Achievements and
	// Changelog entries (and its Event Calendar entry). On by default
	// (owner, 2026-12-06, #5856); off, the menu offers none of them. The
	// server sides it with SRO_MAIN_MENU; with that off the entries stay
	// absent whatever this row says.
	readonly mainMenu: boolean;
	// Port-only, not native (#3530): the Job Honor Rank window over the
	// honor feed. On by default (owner, 2026-12-06, #5856); off, the Features menu has no
	// honor entry and the window never opens. The server sides it with
	// SRO_JOB_HONOR; with that off nothing is ever sent.
	readonly jobHonor: boolean;
	// Port-only, not native to v1.150 (later-native v1.696, #5994): the
	// Temple area Point window over the Egypt temple area-point feed. Off
	// unless turned on; off, the Features menu has no temple entry, the
	// window never opens and no 0x74DF is sent. The server sides it with
	// SRO_PHARAOH_TEMPLE; with that off nothing is ever answered.
	readonly templeReputation: boolean;
	// Port-only, not native (#3255): the Attendance Calendar window over
	// the attendance feed. On by default (owner, 2026-12-05); off by the
	// player's choice, the Features menu has
	// no attendance entry, the window never opens and no 0x7FD2 is ever
	// sent. The server sides it with SRO_ATTENDANCE; with that off no
	// 0x3FD2 arrives and the window only waits.
	readonly attendanceCalendar: boolean;
	// Port-only, custom (wave 1 slice 9): while a tier of the month is
	// earned and not received, a notice under the Features button names
	// it with a Receive button. Off by default; off, no notice shows. It
	// stands on attendanceCalendar.
	readonly attendanceNotice: boolean;
	// Port-only, not native (#3925): the login and server-list screens
	// show the running maintenance from the public schedule feed (#3520)
	// as one notice line. Off by default; off, the title never reads the
	// feed and shows the native screens exactly.
	readonly maintenanceNotice: boolean;
	// Port-only, not native (v1.696 interface, #5118): the later client's
	// interface (CNIFUnderMenuBar, CNIFMinimap, the v1.696 resinfo windows)
	// in place of v1.150's. Off unless turned on; off, every window is v1.150's.
	readonly v1696Interface: boolean;
	// Port-only, custom: the Click bar, ten browser-kept shortcuts for the
	// mouse (click-bar.ts). On by default on desktop (owner, 2026-12-27).
	readonly clickBar: boolean;
	// Port-only, custom: the player's own skill bar keys (quickbar-keys.ts).
	// Off unless turned on; off, F1-F4, 1-0 and Space+1-0 are v1.150's.
	readonly quickbarKeys: boolean;
	// Port-only, not native (#3917): the guild manager's GP history row
	// in the NPC talk menu (the later client's read). Off unless turned
	// on; off, the manager's menu is the native 5D9100 list.
	readonly guildGpHistory: boolean;
	// Port-only, not native (#5341): the fortress manager's introduction
	// row and window (the later server's read/write). Off unless turned
	// on; off, the manager's menu is the native list and no introduction
	// request is ever composed. The server sides it with
	// SRO_FORT_INTRODUCTION; with that off the read is refused.
	readonly fortressIntroduction: boolean;
}

/*
================
ExperimentalKey

Only boolean preferences may be passed to the window's toggle action.
================
*/
export type ExperimentalKey = {
	[Key in keyof ExperimentalOptions]-?: ExperimentalOptions[Key] extends boolean ? Key : never;
}[keyof ExperimentalOptions];

/*
================
experimentalOptions

Only an explicit true enables a toggle, except smoothCamera, enchantSparks,
compressedTextures, jobKillNotices, dropPlusNotices,
breakNotices, highlightEventNotices, exchangeClickShortcuts, noticeLinks, chatItemLinks, shortNotices,
petClickOpensWindow, touchInspect, uniqueSpawnPoints, phoneRenderCap, webTransport, eventChatTab, transportAutoPotion,
christmasCarols, staffNameplateFx and sroMacro (owners, 2026-11-15, 2026-11-28 and 2026-11-21: on by default, off by the player's choice), serverEventReopen (owner, 2026-12-06), questTrackerFrame and mallGoodsTitle (owner, 2026-12-12), serverMissions (owner F46, 2026-12-12), quickMagicPang (owner, 2026-12-25), attendanceCalendar (owner, 2026-12-05, #3255), and the Features menu's rows
eventCalendar, uniqueStatus, uniqueHistory, dynamicRanking, jobHonor and mainMenu
(owner, 2026-12-06, #5856), which only an explicit false turns off.
The pickup filter's kinds (petFilterGold and its siblings) also only turn off
explicitly, and are read only while petPickupFilter is on.
Missing or invalid render scales restore full resolution, missing or
invalid UI sizes the native 100, and a missing or invalid
other-player-effects step (#3921) restores all; legacy Video
settings cannot enable scaling. Keys of retired rows (terrainRelief and texturedHorizon, removed at the owner's
request on 2026-10-11; plusSevenNotices, retired with the +7 notices in #3681;
consignmentMarket and grantName, whose System and Main Menu entries the Features
menu replaced, #5856)
are never read, so a saved preference holding them loads cleanly and every
other row keeps its saved choice.
================
*/
export function experimentalOptions( value: unknown = null ): ExperimentalOptions {
	const record = typeof value === "object" && value !== null && !Array.isArray( value ) ?
		value as Record<string, unknown> :
		{};
	const enabled = ( key: ExperimentalKey ) => record[key] === true;
	const petFilterOther = record.petFilterOther !== false, petFilterAlchemy = record.petFilterAlchemy !== false;
	return {
		...videoPreferences( record ),
		...texturePreferences( record ),
		uiScale: uiScaleStop( record.uiScale ) ?? UI_SCALE_DEFAULT,
		chatTimestamps: enabled( "chatTimestamps" ),
		chatAutoTranslate: enabled( "chatAutoTranslate" ),
		chatTranslateLanguage: parseChatTranslateLanguage(
			record.chatTranslateLanguage ?? CHAT_TRANSLATE_LANGUAGE_DEFAULT
		),
		eventChatTab: record.eventChatTab !== false,
		safeLoadingScreen: enabled( "safeLoadingScreen" ),
		skipTitleScene: enabled( "skipTitleScene" ),
		monsterGuide: enabled( "monsterGuide" ),
		developerDiagnostics: enabled( "developerDiagnostics" ),
		replayRecorder: enabled( "replayRecorder" ),
		predictedRunUp: record.predictedRunUp !== false,
		unlimitedZoom: enabled( "unlimitedZoom" ),
		otherPlayerEffects: record.otherPlayerEffects === "simplified" || record.otherPlayerEffects === "none" ?
			record.otherPlayerEffects :
			OTHER_PLAYER_EFFECTS_DEFAULT,
		jobKillNotices: record.jobKillNotices !== false,
		dropPlusNotices: record.dropPlusNotices !== false,
		breakNotices: record.breakNotices !== false,
		highlightEventNotices: record.highlightEventNotices !== false,
		uniqueDamageRank: enabled( "uniqueDamageRank" ),
		uniqueStatus: record.uniqueStatus !== false,
		uniqueHistory: record.uniqueHistory !== false,
		dynamicRanking: record.dynamicRanking !== false,
		pvpQueue: record.pvpQueue !== false,
		exchangeClickShortcuts: record.exchangeClickShortcuts !== false,
		noticeLinks: record.noticeLinks !== false,
		chatItemLinks: record.chatItemLinks !== false,
		shortNotices: record.shortNotices !== false,
		autoSelect: enabled( "autoSelect" ),
		warlockDotIcons: enabled( "warlockDotIcons" ),
		homingProjectiles: enabled( "homingProjectiles" ),
		questMarkerColors: record.questMarkerColors !== false,
		enragedBerserkAura: record.enragedBerserkAura !== false,
		fireworkShows: record.fireworkShows !== false,
		smallestAmmoStack: enabled( "smallestAmmoStack" ),
		predictedQueuedCast: enabled( "predictedQueuedCast" ),
		transportAutoPotion: record.transportAutoPotion !== false,
		webTransport: record.webTransport !== false,
		petClickOpensWindow: record.petClickOpensWindow !== false,
		playerMenuOnClick: enabled( "playerMenuOnClick" ),
		ferryBoats: enabled( "ferryBoats" ),
		petPickupFilter: enabled( "petPickupFilter" ),
		petFilterGold: record.petFilterGold !== false,
		petFilterEquipment: record.petFilterEquipment !== false,
		petFilterAlchemy,
		petFilterStones: record.petFilterStones === undefined ? petFilterAlchemy : record.petFilterStones !== false,
		petFilterPotions: record.petFilterPotions !== false,
		petFilterOther,
		petFilterEvent: record.petFilterEvent === undefined ? petFilterOther : record.petFilterEvent !== false,
		petFilterPetGear: record.petFilterPetGear === undefined ? petFilterOther : record.petFilterPetGear !== false,
		petGearFilter: petGearFilter( record.petGearFilter ),
		petBagActions: enabled( "petBagActions" ),
		touchInspect: record.touchInspect !== false,
		questTrackerMarkers: enabled( "questTrackerMarkers" ),
		guideWaypoint: enabled( "guideWaypoint" ),
		movementSpeed: enabled( "movementSpeed" ),
		uniqueSpawnPoints: record.uniqueSpawnPoints !== false,
		sunDropMarker: enabled( "sunDropMarker" ),
		hideJunkDrops: enabled( "hideJunkDrops" ),
		quickMagicPang: record.quickMagicPang !== false,
		tradeTaxCard: record.tradeTaxCard !== false,
		christmasCarols: record.christmasCarols !== false,
		staffNameplateFx: record.staffNameplateFx !== false,
		serverEventReopen: record.serverEventReopen !== false,
		questTrackerFrame: record.questTrackerFrame !== false,
		mallGoodsTitle: record.mallGoodsTitle !== false,
		serverMissions: record.serverMissions !== false,
		sealUnderHeading: enabled( "sealUnderHeading" ),
		setBonusTooltip: enabled( "setBonusTooltip" ),
		sroMacro: record.sroMacro !== false,
		macroSkillEditor: enabled( "macroSkillEditor" ),
		flexibleGameWindows: enabled( "flexibleGameWindows" ),
		macroHuntDropdowns: enabled( "macroHuntDropdowns" ),
		unifiedPotionRecovery: enabled( "unifiedPotionRecovery" ),
		macroPotionSliders: enabled( "macroPotionSliders" ),
		...vigorPreferences( record.macroVigor ),
		macroStayInCenter: enabled( "macroStayInCenter" ),
		macroDotLimit: enabled( "macroDotLimit" ),
		macroEmptyAttackSwing: enabled( "macroEmptyAttackSwing" ),
		macroHuntPolicies: enabled( "macroHuntPolicies" ),
		macroBerserkMode: HUNT_BERSERK_MODES.find( mode => mode === record.macroBerserkMode ) ?? "none",
		macroMonsterPriority: HUNT_MONSTER_PRIORITIES.find( priority => priority === record.macroMonsterPriority ) ??
			"none",
		macroMunitionReturn: enabled( "macroMunitionReturn" ),
		macroPartyRevive: enabled( "macroPartyRevive" ),
		macroPetSkills: enabled( "macroPetSkills" ),
		eventCalendar: record.eventCalendar !== false,
		mainMenu: record.mainMenu !== false,
		jobHonor: record.jobHonor !== false,
		templeReputation: enabled( "templeReputation" ),
		attendanceCalendar: record.attendanceCalendar !== false,
		attendanceNotice: enabled( "attendanceNotice" ),
		maintenanceNotice: enabled( "maintenanceNotice" ),
		v1696Interface: enabled( "v1696Interface" ),
		clickBar: record.clickBar !== false,
		quickbarKeys: enabled( "quickbarKeys" ),
		guildGpHistory: enabled( "guildGpHistory" ),
		fortressIntroduction: enabled( "fortressIntroduction" )
	};
}

/*
================
previewInterfaceOption

Parses the developer preview switch while the Experimental row is hidden (#5118).
================
*/
export function previewInterfaceOption( search: string ): boolean | null {
	const value = new URLSearchParams( search ).get( "v1696ui" );
	return value === "1" ? true : value === "0" ? false : null;
}

/*
================
storedExperimentalOptions
================
*/
export function storedExperimentalOptions( storage: Pick<Storage, "getItem"> | undefined ): {
	readonly options: ExperimentalOptions;
	readonly raw: unknown;
} {
	const raw = storedExperimentalRecord( storage );
	return { options: experimentalOptions( raw ), raw };
}
