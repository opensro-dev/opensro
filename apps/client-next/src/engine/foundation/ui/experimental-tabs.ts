/*
===========================================================================

experimental-tabs.ts - the Experimental window's tabs and rows (port-only)

Port-only, custom (no version of the game has this window). The catalogue the Experimental window lists:
tabs by subject, each a scrolling list (experimental-list.ts) of titled sections of
preference rows (experimental-hud.ts owns the window's draft state and
behaviour over them; ui.ts draws them). The rows' shape is
experimental-row.ts: a row names its preference key, its control id, its
label and one-line help; a row with a parent only acts while its parent
is on.

===========================================================================
*/
// The rows' shape, re-exported so every importer keeps one entry point.
export {
	type ExperimentalOrigin,
	type ExperimentalRow,
	experimentalRows,
	type ExperimentalSection,
	type ExperimentalTab
} from "./experimental-row";

/*
================
EXPERIMENTAL_TABS

Port-only, not native. Opening the window returns to the first tab.
================
*/

export const EXPERIMENTAL_TABS = [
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
						// Port-only: the browser's frame queue, which the
						// original does not have. Firefox is never held.
						key: "lowerInputDelay",
						id: "experimental-lower-input-delay",
						label: "Lower input delay",
						description: "Busy graphics card: fewer waiting frames. Not Firefox.",
						origin: "port-fix"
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
						description: "Turns bloom on. Off restores Video settings."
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
						description: "Smooths sunlight on armor and faces up close."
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
					},
					{
						// Port-only, custom; on by default.
						key: "enragedBerserkAura",
						id: "experimental-enraged-berserk-aura",
						label: "Enraged Berserk aura",
						description: "Enraged uniques wear the Berserk glow.",
						origin: "custom"
					},
					{
						// Port-only, custom; on by default.
						key: "fireworkShows",
						id: "experimental-firework-shows",
						label: "Firework shows",
						description: "Shows started with /fireworks, with their night sky.",
						origin: "custom"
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
						key: "flexibleGameWindows",
						id: "experimental-flexible-game-windows",
						label: "Flexible game windows",
						description: "Move and raise windows without blocking the world.",
						origin: "custom"
					},
					{
						key: "exchangeClickShortcuts",
						id: "experimental-exchange-click-shortcuts",
						label: "Exchange click shortcuts",
						description: "Offer items with Ctrl+click, right or double click.",
						help: "Ctrl+click, right-click or double-click a bag item to offer it."
					},
					{
						// Port-only, custom (owner, 2026-12-12): the tracker
						// has no title bar; on, a header folds it and drags it.
						key: "questTrackerFrame",
						id: "experimental-quest-tracker-frame",
						label: "Quest tracker header",
						description: "Fold the tracked quests, or drag them anywhere.",
						origin: "custom"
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
					{
						key: "clickBar",
						id: "experimental-click-bar",
						label: "Click bar",
						description: "Ten extra mouse shortcuts on desktop.",
						help: "Drag skills, items or actions onto the bar. Each character keeps its own shortcuts.",
						origin: "custom"
					},
					{
						key: "quickbarKeys",
						id: "experimental-quickbar-keys",
						label: "Custom skill bar keys",
						description: "Use your own keys for the skill bars.",
						help:
							"Use any key, alone or with Shift, Ctrl, Alt or Space, instead of F1-F4, 1-0 and Space+1-0.",
						origin: "custom"
					},
					{
						key: "quickbarKeyEditor",
						id: "experimental-quickbar-key-editor",
						label: "Choose the keys",
						description: "Saves this window, then point and press.",
						origin: "custom",
						parent: "quickbarKeys"
					},
					// Port-only, not native (#3917): the guild manager's
					// GP history row in the NPC talk menu.
					{
						key: "guildGpHistory",
						id: "experimental-guild-gp-history",
						label: "Guild GP history",
						description: "Guild manager menu: the guild's GP usage history."
					},
					// Port-only, not native (#5341): the fortress
					// manager's introduction row and window.
					{
						key: "fortressIntroduction",
						id: "experimental-fortress-introduction",
						label: "Fortress introduction",
						description: "Fortress manager menu: holding guild's introduction.",
						origin: "later-native:v1.188"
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
						// Port-only, custom (owner, 2026-12-12): the v1.696
						// mall names its page only in the rail; on, a title
						// band over the goods names the category and sub.
						key: "mallGoodsTitle",
						id: "experimental-mall-goods-title",
						label: "Item Mall page title",
						description: "A title over the goods names the category you browse.",
						origin: "custom"
					},
					{
						key: "quickMagicPang",
						id: "experimental-quick-magic-pang",
						label: "Quick Magic Pang",
						description: "The reels spin 0.8 seconds instead of 4.",
						origin: "custom"
					},
					{
						key: "tradeTaxCard",
						id: "experimental-trade-tax-card",
						label: "Trade tax card",
						description: "Shows the town tax while you buy or sell trade goods.",
						origin: "custom"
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
						description: "Loot and combat here. Sign-ups also in All."
					},
					{
						key: "chatAutoTranslate",
						id: "experimental-chat-auto-translate",
						label: "Auto-translate chat",
						description: "Tap the badge to see the original message.",
						origin: "custom"
					},
					{
						key: "chatTranslateLanguage",
						id: "experimental-chat-translate-language",
						label: "Translate to",
						description: "Target language for on-device chat translation.",
						parent: "chatAutoTranslate",
						origin: "custom"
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
						// Port-only, on unless turned off (owner, 2026-12-10): off
						// is the v1.150 scroll markers.
						key: "questMarkerColors",
						id: "experimental-quest-marker-colors",
						label: "Quest marker colours",
						description: "NPC ? and ! quest marks coloured by quest type.",
						origin: "later-native:v1.696"
					},
					{
						key: "safeLoadingScreen",
						id: "experimental-safe-loading-screen",
						label: "Safe loading screen",
						description: "Hide inappropriate loading images."
					},
					{
						key: "skipTitleScene",
						id: "experimental-skip-title-scene",
						label: "Skip 3D intro",
						description: "Go straight to sign-in next time you open the game.",
						origin: "custom"
					},
					{
						key: "developerDiagnostics",
						id: "experimental-developer-diagnostics",
						label: "Developer diagnostics",
						description: "Show a diagnostics icon beside FPS."
					},
					{
						// Port-only, custom (#6049): live, no reload. Record asks the
						// server for its replay snapshot (SRO_REPLAY_SNAPSHOT); Stop
						// downloads the file tools/perf/replay/player.mjs plays.
						key: "replayRecorder",
						id: "experimental-replay-recorder",
						label: "Replay recorder",
						description: "A Record button that saves a replay file (developers).",
						origin: "custom"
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
						key: "ferryBoats",
						id: "experimental-ferry-boats",
						label: "Ferry boats",
						origin: "custom",
						description: "Allow rentals outside China. China ferries always sell boats."
					},
					{
						// Port-only, not native (#3924): off is the
						// native click, which only selects the player.
						key: "playerMenuOnClick",
						id: "experimental-player-menu-on-click",
						label: "Player menu on click",
						description: "Click to whisper, trade, party, add or trace.",
						help: "Click a player: Whisper, Exchange, Party, Friend, Trace."
					}
				]
			},
			{
				title: "Combat",
				rows: [
					{
						key: "warlockDotIcons",
						id: "experimental-warlock-dot-icons",
						label: "Warlock DoT icons",
						origin: "custom",
						description: "Track damage over time by target and effect.",
						help: "Your Warlock DoTs in the buff bar, per target and effect."
					},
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
						label: "Reload smallest stack first",
						description: "Refill arrows or bolts from the smallest stack.",
						help: "When the quiver empties, refill from the smallest stack."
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
						description: "See damage ranks for announced Uniques you hit.",
						help: "See your rank on announced kills. Apis is excluded."
					},
					{
						key: "uniqueStatus",
						id: "experimental-unique-status",
						label: "Unique status window",
						description: "Track announced Uniques and set alerts.",
						help: "Mark announced Uniques for alerts. Apis is excluded."
					},
					{
						// Port-only, not native (#4961): the Unique
						// History window over the shard's kill ledger;
						// the row only adds its Features menu entry and
						// window.
						key: "uniqueHistory",
						id: "experimental-unique-history",
						label: "Unique history window",
						description: "See who killed announced Uniques and when."
					},
					{
						// Port-only, not native (#4960): the Dynamic
						// Ranking window over the shard's roster and kill
						// ledger; the row only adds its Features menu entry
						// and window.
						key: "dynamicRanking",
						id: "experimental-dynamic-ranking",
						label: "Dynamic ranking window",
						description: "Features menu: top players by level and unique kills."
					},
					{
						// Port-only, custom: the ranked duel queue; it
						// shows only on a shard that runs it.
						key: "pvpQueue",
						id: "experimental-pvp-queue",
						label: "PvP queue",
						description: "Ranked duels and PvP Kings.",
						help:
							"Open ranked duels and PvP Kings. Click a queue invitation in chat to review the match options before joining.",
						origin: "custom"
					},
					{
						key: "vHidesCompanions",
						id: "experimental-v-hides-companions",
						label: "V hides pets and transports",
						description: "Hold V to hide other players' pets and transports.",
						help: "Holding V also hides other players' pets and transports."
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
						description: "Select a monster to mark its area on the minimap.",
						help: "A guide monster pick marks its ground on the minimap."
					},
					{
						key: "movementSpeed",
						id: "experimental-movement-speed",
						label: "Movement speed",
						description: "Your speed on the minimap. A normal run is 50.",
						help: "Shows how fast you or your mount moves right now, with scrolls, skills and slows.",
						origin: "custom"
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
					},
					{
						key: "hideJunkDrops",
						id: "experimental-hide-junk-drops",
						label: "Hide junk drops",
						description: "Hide potions, pills, ammo, materials, return scrolls.",
						help:
							"Only on your screen. The pickup key and auto-hunt skip hidden drops. Your pickup pet still takes them.",
						origin: "custom"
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
						description: "Show the shard's seal drop and +9-or-higher notices."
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
						key: "petBagActions",
						id: "experimental-pet-bag-actions",
						label: "Pickup pet transfer & auto-sell",
						description: "Transfer All and Auto-Sell buttons for the pickup pet.",
						origin: "custom"
					},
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
						description: "Elixirs, powders, tablets and materials.",
						parent: "petPickupFilter"
					},
					{
						key: "petFilterStones",
						id: "experimental-pet-filter-stones",
						label: "Stones",
						description: "Magic and attribute stones, Luck and Immortal.",
						origin: "custom",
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
						key: "petFilterEvent",
						id: "experimental-pet-filter-event",
						label: "Event items",
						description: "Jewel Boxes and snowflakes; only with the filter.",
						origin: "custom",
						parent: "petPickupFilter"
					},
					{
						key: "petFilterOther",
						id: "experimental-pet-filter-other",
						label: "Other items",
						description: "Scrolls, arrows and the rest; only with the filter.",
						parent: "petPickupFilter"
					},
					{
						key: "petFilterPetGear",
						id: "experimental-pet-filter-pet-gear",
						label: "Pet gear",
						description: "Attack-pet collars, harnesses and charms.",
						origin: "custom",
						parent: "petPickupFilter"
					},
					{
						key: "petGearFilter",
						id: "experimental-pet-gear-filter",
						label: "Pet gear filter",
						description: "Degrees, slots, seals and blue-option rules.",
						origin: "custom",
						parent: "petPickupFilter"
					}
				]
			}
		]
	},
	{
		title: "Macro",
		sections: [ {
			title: "Auto Hunt, skills and potions",
			rows: [
				{
					key: "sroMacro",
					id: "experimental-sro-macro",
					label: "SRO Macro",
					description: "Set up hunting, skills and potions.",
					help:
						"Open Auto Hunt, Auto-Skills and Auto-Potion. Configure targets, skills and recovery thresholds before starting."
				},
				{
					key: "macroSkillEditor",
					id: "experimental-macro-skill-editor",
					label: "Auto-Skills: Skill info and drag sorting",
					description: "Drop to swap. Drop at an edge to insert.",
					help: "Hover for details; drop to swap, or on an edge to insert.",
					origin: "custom"
				},
				{
					key: "macroPetSkills",
					id: "experimental-macro-pet-skills",
					label: "Auto-Skills: Pet skills",
					description: "Your attack pet uses its learned skills in fights.",
					help: "Plume heals below 70% HP. Stormbrood stays manual.",
					origin: "custom"
				},
				{
					key: "macroStayInCenter",
					id: "experimental-macro-stay-in-center",
					label: "Auto Hunt: Stay in center",
					description: "Return to the center between fights.",
					help: "Return to the center instead of scouting between fights.",
					origin: "custom"
				},
				{
					key: "macroDotLimit",
					id: "experimental-macro-dot-limit",
					label: "Auto Hunt: Two damage effects",
					description: "Skip targets with two damage effects.",
					help: "Skip monsters already taking damage from two effects.",
					origin: "custom"
				},
				{
					key: "macroEmptyAttackSwing",
					id: "experimental-macro-empty-attack-swing",
					label: "Auto Hunt: Empty attack list",
					description: "Use basic hits when the attack list is empty.",
					help: "With an empty Attack list, fight with normal hits even while Auto-Skills is off.",
					origin: "custom"
				},
				{
					key: "macroHuntDropdowns",
					id: "experimental-macro-hunt-dropdowns",
					label: "Auto Hunt: Dropdown lists",
					description: "Pick existing settings from compact lists.",
					origin: "custom"
				},
				{
					key: "unifiedPotionRecovery",
					id: "experimental-unified-potion-recovery",
					label: "Auto potion recovery (T): Inventory slots",
					description: "Use potions and pet items from your bag.",
					origin: "custom"
				},
				{
					key: "macroPotionSliders",
					id: "experimental-macro-potion-sliders",
					label: "Auto-Potion: Sliders and Vigor",
					description: "Drag thresholds and set Vigor limits for HP and MP.",
					origin: "custom"
				},
				{
					key: "macroHuntPolicies",
					id: "experimental-macro-hunt-policies",
					label: "Auto Hunt: Targets and Berserk",
					description: "Prioritize targets and pick when to use Berserk.",
					help: "Monster priority; Berserk only on a matching monster.",
					origin: "custom"
				},
				{
					key: "macroPartyRevive",
					id: "experimental-macro-party-revive",
					label: "Auto Hunt: Party revive",
					description: "Accept normal revives from your party in Wait mode.",
					help: "Two auto-revives in 2 minutes. After that, confirm by hand. Mutation always asks.",
					origin: "custom"
				},
				{
					key: "macroMunitionReturn",
					id: "experimental-macro-munition-return",
					label: "Auto Hunt: Return below 10 ammo",
					description: "Return when fewer than 10 arrows or bolts remain.",
					help: "Use a return scroll below 10 matching arrows or bolts.",
					origin: "custom"
				}
			]
		} ]
	},
	{
		title: "Events",
		sections: [
			{
				title: "Events",
				rows: [
					{
						// Port-only, not native (#3532): the calendar has no
						// native counterpart; the row only adds its Features
						// menu entry and window over the schedule feed.
						key: "eventCalendar",
						id: "experimental-event-calendar",
						label: "Event calendar",
						description: "Features menu: this week's events, in server time."
					},
					{
						// Port-only, not native (#4962): these entries have
						// no native counterpart; the row only adds the
						// Features menu entries, over the shard's
						// SRO_MAIN_MENU switch.
						key: "mainMenu",
						id: "experimental-main-menu",
						label: "Achievements and changelog",
						description: "Features menu: schedule, achievements, changelog."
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
						// Features menu entry and window.
						key: "jobHonor",
						id: "experimental-job-honor",
						label: "Job honor ranking",
						description: "Features menu: job honor ranking and your standing."
					},
					{
						// Port-only (later-native v1.696, #5994): the Temple area
						// Point window over the Egypt temple feed; the row only
						// adds its Features menu entry and window.
						key: "templeReputation",
						id: "experimental-temple-reputation",
						label: "Temple area Point",
						description: "Features menu: Egypt temple area points.",
						origin: "later-native:v1.696"
					},
					{
						// Port-only, not native (#3255): the Attendance
						// Calendar window over the attendance feed; the row
						// only adds its Features menu entry and window.
						key: "attendanceCalendar",
						id: "experimental-attendance-calendar",
						label: "Attendance calendar",
						description: "Features menu: monthly check-in and its rewards."
					},
					{
						// Port-only, custom (wave 1 slice 9): a notice with
						// a Receive button while an attendance tier waits.
						key: "attendanceNotice",
						id: "experimental-attendance-notice",
						label: "Attendance reward notice",
						description: "Show a notice when a reward is ready to claim.",
						origin: "custom"
					},
					{
						// Port-only, not native: the v1.696 gauge's close
						// lasts until the next login; on, its snow icon
						// stays and opens it again.
						key: "serverEventReopen",
						id: "experimental-server-event-reopen",
						label: "Reopen the Server Mission",
						description: "A closed snow gauge leaves its icon to open it."
					},
					{
						// Port-only, custom (server SRO_SERVER_MISSIONS): the
						// gauge, restore icon and panel; the server decides
						// whether the engine runs.
						key: "serverMissions",
						id: "experimental-server-missions",
						label: "Server Missions",
						description: "Show the Server Mission gauge under the minimap.",
						origin: "custom"
					}
				]
			}
		]
	},
	{
		title: "System",
		sections: [
			{
				title: "Sound and connection",
				rows: [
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
						// after the file in flight. The live state takes the help
						// line when available (installStatusText).
						key: "wholeGameInstall",
						id: "experimental-whole-game-install",
						label: "Download the whole game",
						description: "Every file local, in the background."
					}
				]
			}
		]
	}
] as const;
