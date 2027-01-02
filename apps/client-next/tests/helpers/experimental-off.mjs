/*
===========================================================================

experimental-off.mjs - the all-default Experimental options fixture

The one frozen record every Experimental test compares against: each
option at the value a fresh profile computes (defaults on where the
owner chose them, everything else off). Shared by the options-semantics
tests and the window tests, which both deep-compare against it.

===========================================================================
*/
export const OFF = Object.freeze( {
	renderScale: 100,
	// On by default (owner 2026-10-27, #1806): a phone caps the scene's pixels;
	// every other display draws at full resolution.
	phoneRenderCap: true,
	// Native 1:1 interface size.
	uiScale: 100,
	chatTimestamps: false,
	// On by default (owner 2026-10-28, #1976): event notices get their
	// own chat tab; an explicit false restores the native four tabs.
	eventChatTab: true,
	safeLoadingScreen: false,
	skipTitleScene: false,
	monsterGuide: false,
	developerDiagnostics: false,
	replayRecorder: false,
	postProcessing: false,
	anisotropicFiltering: false,
	heightFog: false,
	dynamicSun: false,
	floatBloom: false,
	hdrToneMap: false,
	sunShadow: false,
	perPixelLighting: false,
	// Off by default: the multisampled scene is a port-only deviation.
	msaa: false,
	// Off by default: scene FXAA is a port-only deviation.
	sceneFxaa: false,
	// Off by default: the frame queue limit is port-only.
	lowerInputDelay: false,
	// Off by default: ambient occlusion is a port-only stage (#2094).
	ambientOcclusion: false,
	// Off by default: sky detail is a port-only deviation.
	skyDetail: false,
	// Off by default: hiding the weather is a port-only deviation.
	hideWeather: false,
	// On by default (owner 2026-10-25): a press walks at once and stops
	// where the server casts.
	predictedRunUp: true,
	// On by default (owner 2026-10-15): the camera eases its height and release.
	smoothCamera: true,
	// Off by default: zooming out past the rail is a port-only deviation.
	unlimitedZoom: false,
	// On by default (owner 2026-10-17): +8 and higher weapons and shields wear enchant sparks.
	enchantSparks: true,
	// On by default (owner 2026-10-14); it changes only devices without BC.
	compressedTextures: true,
	// Off by default (owner 2026-11-07, #2061): off fetches none of the
	// HD set, not even its index.
	hdTextures: false,
	// Off by default (#3926): off, the background install stops after the
	// essentials; on, it downloads the whole game.
	wholeGameInstall: false,
	// Off by default (#2060): the BC7 set is served only on request.
	bc7Textures: false,
	// The native step (#3921): every player's effects draw unless a
	// crowd step was explicitly saved.
	otherPlayerEffects: "all",
	// On by default (owner 2026-10-15): the shard's job-kill notices show.
	jobKillNotices: true,
	// On by default (owner 2026-10-15): the shard's drop and plus notices show.
	dropPlusNotices: true,
	// On by default: the shard's item break notices show (#1738).
	breakNotices: true,
	// On by default (owner ask 2026-11-06, #2727): shard event notices print red in the message log.
	highlightEventNotices: true,
	// Off by default: each player opts in to the unique damage ranking.
	uniqueDamageRank: false,
	// On by default (owner 2026-12-06, #5856): listed in the Features menu.
	uniqueStatus: true,
	// On by default (owner 2026-12-06, #5856): listed in the Features menu.
	uniqueHistory: true,
	// On by default (owner 2026-12-06, #5856): listed in the Features menu.
	dynamicRanking: true,
	// On by default (port-only, custom): nothing of the duel queue shows
	// until the shard answers its status (SRO_PVP_QUEUE, off by default).
	pvpQueue: true,
	// Off by default: V hides only monsters and players, as the original does.
	vHidesCompanions: false,
	// On by default (owner 2026-10-24): click shortcuts stage into an exchange.
	exchangeClickShortcuts: true,
	// On by default (owner 2026-10-15): a notice's player and item are links.
	noticeLinks: true,
	// On by default (owner 2026-11-07): Alt+click links an item into chat.
	chatItemLinks: true,
	// On by default (owner 2026-10-15): the notice banner shows for 5 s.
	shortNotices: true,
	autoSelect: false,
	warlockDotIcons: false,
	// Off by default: straight projectiles keep their launch-captured endpoint (8D8580).
	homingProjectiles: false,
	questMarkerColors: true,
	// On by default: the Enraged uniques' Berserk aura (custom).
	enragedBerserkAura: true,
	// On by default: a firework show nearby is drawn and heard (custom).
	fireworkShows: true,
	// Off by default (#4527): the quiver reloads from the native lowest
	// bag slot; on, the server takes the smallest matching stack.
	smallestAmmoStack: false,
	predictedQueuedCast: false,
	// On by default (owner 2026-11-07, #2741): companion and vigor auto-potions;
	// off, the automatic potion watches only the player (70C550).
	transportAutoPotion: true,
	// On by default (owner 2026-10-18, BUG-086): clicking CIFPetMiniInfo opens CIFCos;
	// off restores the native no-op click (6B3760).
	petClickOpensWindow: true,
	// Off by default (#3924): the player action menu opens on a click only
	// while the row is on; off, a click only selects, as native.
	playerMenuOnClick: false,
	ferryBoats: false,
	// Off by default (#841): the pickup pet proposes the native categories
	// until the item filter is turned on.
	petPickupFilter: false,
	// The filter's kinds include everything unless one is explicitly off;
	// they are read only while the filter itself is on.
	petFilterGold: true,
	petFilterEquipment: true,
	petFilterAlchemy: true,
	petFilterStones: true,
	petFilterPotions: true,
	petFilterEvent: true,
	petFilterOther: true,
	petFilterPetGear: true,
	petGearFilter: Object.freeze( {
		degrees: 0x3ff,
		slots: 0x07,
		seals: 0x0f,
		rarities: 0x0f,
		affixCategories: 0,
		affixMatchMode: "any",
		alwaysPickSealed: false
	} ),
	// Off by default (port-only, custom): Transfer All (T), Auto-Sell ($)
	// and keeping the pick-pet inventory open beside an NPC shop.
	petBagActions: false,
	// On by default (owner 2026-10-22, #1243): a touch tap keeps an item or skill tooltip up.
	touchInspect: true,
	// On by default (#1451 step 3): WebTransport is the
	// default connect and the WebSocket the fallback; off is one setting.
	webTransport: true,
	// Off by default: the M window shows only the five native towns and 28 x 8 overview.
	// Off by default (#840): the maps mark the tracked quest's targets only.
	questTrackerMarkers: false,
	// Off by default (#3394): the guide shows its ground on the M map only,
	// as the later client does (sub_e75d50).
	guideWaypoint: false,
	// Off by default: the minimap shows no movement speed.
	movementSpeed: false,
	// On by default (owner 2026-11-07): the world map's unique nest signs.
	uniqueSpawnPoints: true,
	// Off by default (#1640): only the native plate and no ground ring.
	sunDropMarker: false,
	// Off by default: every drop on the ground is shown.
	hideJunkDrops: false,
	// On by default (owner 2026-12-25): the native roll spins 4 s.
	quickMagicPang: true,
	tradeTaxCard: true,
	// On by default (owner 2026-11-15): port-only carols during the
	// Christmas event's snowfalls; no v1.150 code sets the native carol mode.
	christmasCarols: true,
	// On by default (owner 2026-11-28): staff name boards wear the animated layers.
	staffNameplateFx: true,
	// On by default (owner 2026-12-06): a closed Server Mission gauge keeps
	// its snow icon to reopen it.
	serverEventReopen: true,
	// On by default (owner 2026-12-12): the quest tracker's header folds and
	// drags it.
	questTrackerFrame: true,
	// On by default (owner 2026-12-12): a title band names the mall's page.
	mallGoodsTitle: true,
	// On by default (owner F46, 2026-12-12): the Server Mission gauge; the
	// shard's SRO_SERVER_MISSIONS decides whether the engine runs.
	serverMissions: true,
	// Off by default (#2496): the seal line under the item name instead of
	// after the requirement rows (558FF0 at 56B099).
	sealUnderHeading: false,
	// Off by default: the set tiers on an item tooltip are port-only.
	setBonusTooltip: false,
	// The Item Mall's lists and later rail are native v1.696 (#3916):
	// no Experimental rows remain for them.
	// On by default (owner 2026-11-21, #3907): the v1.696 SRO Macro
	// windows are port-only and ship on in the next release.
	sroMacro: true,
	macroSkillEditor: false,
	macroStayInCenter: false,
	macroDotLimit: false,
	macroEmptyAttackSwing: false,
	flexibleGameWindows: false,
	macroHuntDropdowns: false,
	unifiedPotionRecovery: false,
	macroPotionSliders: false,
	macroHuntPolicies: false,
	macroBerserkMode: "none",
	macroMonsterPriority: "none",
	macroMunitionReturn: false,
	macroPartyRevive: false,
	macroPetSkills: false,
	// On by default (owner 2026-12-06, #5856): listed in the Features menu.
	eventCalendar: true,
	// On by default (owner 2026-12-06, #5856): listed in the Features menu.
	mainMenu: true,
	// On by default (owner 2026-12-06, #5856): listed in the Features menu.
	jobHonor: true,
	// Off by default (#5994): the Temple area Point window is port-only.
	templeReputation: false,
	// Off by default (#3255): the Attendance Calendar is port-only; off,
	// the System menu has no attendance entry.
	// On by default (owner 2026-12-05, #3255): the Attendance Calendar;
	// an explicit false hides its window, menu entry and minimap button.
	attendanceCalendar: true,
	attendanceNotice: false,
	// Off by default (#3925): the login maintenance notice is port-only;
	// off, the title never reads the schedule feed.
	maintenanceNotice: false,
	// Off by default (#5118): the v1.696 interface is port-only; off, every window is v1.150's.
	v1696Interface: false,
	// The desktop Click bar starts on. Custom key bindings remain opt-in.
	clickBar: true,
	quickbarKeys: false,
	// Off by default (#3917): the guild manager's GP history row is port-only; off,
	// the manager's menu is the native list.
	guildGpHistory: false,
	// Off by default (#5341): the fortress manager's introduction row is port-only; off,
	// the manager's menu and wire are the stock ones.
	fortressIntroduction: false,
	chatAutoTranslate: false,
	chatTranslateLanguage: "en"
} );
