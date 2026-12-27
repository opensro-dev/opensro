/*
===========================================================================

ui.ts - retained UI state, input routing and scene publication

Owns focus, window state and the UI resource children. Gameplay arrives as a
read-only snapshot; actions leave through the session command port. Resource
children are stepped every frame, even while their screens are hidden.
Visibility gates new requests, never collection of outstanding work.

===========================================================================
*/

// CGInterface_ExecuteActionCommand 695420 case 1006: trade with the
// selected player.
const ACTION_EXCHANGE = 1006;
// CIFJobAlias_OpenSubmitConfirm (646470): changing an alias costs the
// character's level (player +0x820) times this much gold.
const JOB_ALIAS_MODIFY_GOLD_PER_LEVEL = 50000;
// The native trade table holds a u32 of gold (0x706D move 0x0D).
const NATIVE_TRADE_GOLD_MAX = 0xffffffffn;
// The native ceiling on the gold one item move carries (0x5f5e100): a
// ground drop past it lands at the ceiling whatever the draft says, and
// no raised-cap setting widens a drop the way it widens a deposit.
const NATIVE_GOLD_DROP_MAX = 100000000n;
// GDR_COS_INFO_NAME_BTN in ifcosinfo.txt: the pet's Name button.
const COS_INFO_NAME_BUTTON = 26;
// The Friends list (iffriend.txt id 30, 328 x 256): eleven 23-pixel
// gil_bar02 rows and a scrollbar between its 16-pixel arrows.
// The speech board's wrap width over a speaker.
const SPEECH_BOARD_WIDTH = 200;
// Port-only, not native (v1.696 interface, #5118): the community window's
// block tab draws inside the guild shell; the note tab draws the v1.696
// mailbox list over the v1.150 letter wire (its item mail, group letters and
// multi-select need wire 0x70de, BACKLOG).
const V1696_BLOCK_TAB = 4;
const V1696_NOTE_TAB = 5;
// v1.696's typed whisper command (UIIT_STT_CHAT_COMMAND_SECRET_TALK "/Whisper"), any case.
const V1696_WHISPER_COMMAND = /^\/whisper\s+/i;
// v1.696's academy matching title (UIIT_STT_TC_MACHING_TITLE "Guardian
// Matching"); its text data has no UIIT_PAG_TC_MACHING.
const ACADEMY_V1696_TITLE = "UIIT_STT_TC_MACHING_TITLE";
// Port-only, not native (v1.696 interface, #5118): the skin's Academy
// window's own placement frame (mainPopupStart).
const ACADEMY_V1696_PLACEMENT = "academy-v1696";
// The exchange's note lines (exchange-hud.ts owns the list;
// exchange-window.ts draws it under the later skin, #5118).
const EXCHANGE_START = "UIIT_MSG_EXCHANGE_START";
const EXCHANGE_DISTRUST = "UIIT_MSG_EXCHANGE_DECEPTION_COMPARE";
const EXCHANGE_REAFFIRM = "UIIT_MSG_EXCHANGE_DECEPTION_REAFFIRM";
const EXCHANGE_WAIT = "UIIT_MSG_EXCHANGE_AGREEMENT_WAIT";
// The Guild tab's member list (ifguild.txt GDR_GUILD_USERVIEW_SCROLLMGR,
// id 82, 328 x 139): six 23-pixel gil_bar02 rows (5E8850). Its vertical
// scroll is laid out by CIFControlList_SetInsets (6F3620) with zero header
// and insets (5EAEA2, 5EAEB1): the thumb travels 139 - 48 pixels, so the
// down arrow ends at the list's bottom.
const GUILD_MEMBER_VISIBLE_ROWS = 6;
const GUILD_MEMBER_SCROLL_TRACK = 91;
// 695420 case 9 opens the own stall's title prompt, case 0xD toggles the
// stall network window (CGInterface_ToggleStallNetworkWindow 69DB80).
const ACTION_STALL = 1009;
const ACTION_STALL_NETWORK = 1013;
// Key slot 25, UIIT_STT_WARENETWORK_TITLE (F by default, 679E60): the stall network.
const STALL_NETWORK_BINDING = 25;
// 5A2890: a title CStringCheck_IsTextAllowed refuses raises 0x0A/0x38.
const STALL_TITLE_REFUSED = "UIIT_MSG_FLEAMARKET_ERR_NOT_ALLOWED_FMARKETNAME";
const STALL_PROMPT_TEXT = "stall-prompt-text";
// The one "Close" caption the shipped textuisystem holds (the letter
// window's). The table has no generic UIIT_CTL_CLOSE row, so every
// port-drawn Close button reads this key (#5281).
const CLOSE_CAPTION = "UIIT_CTL_LETTER_WINDOWSCLOSE";
// pk.DeathTeam, the 0x37CE mode that labels the death box "standing" (52FF33).
const TEAM_DEATH_MODE = 2;
// A Berserk body that returns within this long of vanishing, with the minute not yet spent, is the same Berserk.
const BERSERK_RESUME_WINDOW_MS = 30000;
const BERSERK_RESUME_ELAPSED_MS = 59000;
// The overhead job mark sits 4 px past the name board, which reaches 1.5 px
// past the text (the beginner mark mirrors it at -21.5 = -20 - 1.5).
const JOB_MARK_GAP = 5.5;
const STALL_PROMPT_QUANTITY = "stall-prompt-quantity";
const STALL_PROMPT_PRICE = "stall-prompt-price";
const STALL_CHAT_TEXT = "stall-chat-text";
// CIFChatModule sets both text boxes' row pitch through 523C20(15).
const STALL_CHAT_ROW = 15;
// A single-line edit's caret: 2 px wide, one line tall. The native
// CIFEdit geometry is not yet located, so the width and the line box
// below are inference from the authored-layout model (#2615).
const EDIT_CARET_WIDTH = 2;
import { pageStorage, stampedClientRevision } from "./ui-page";
import {
	AVATAR_STORAGE_SLOTS,
	avatarSocket,
	BALLOON_SLOT,
	BALLOON_SOCKET,
	BALLOON_SOCKET_RECT,
	isAvatarItem,
	isBalloonItem,
	isDormantSpirit,
	SPIRIT_SLOT,
	SPIRIT_SOCKET
} from "@/engine/foundation/gameplay/avatar-socket";
import {
	SPIRIT_SKILL_SLOT_X,
	SPIRIT_SKILL_SLOT_Y,
	SPIRIT_SKILL_STRIP_RECT,
	SPIRIT_SOCKET_RECT
} from "@/engine/foundation/gameplay/spirit-skills";
import { ACTION_FORTRESS_RETURN } from "@/engine/foundation/gameplay/fortress-return";
import { FRIEND_NAME_LIMIT, friendAddPrefill } from "@/engine/foundation/gameplay/friends";
import {
	GROUP_LETTER_GUILD,
	GROUP_LETTER_UNION,
	LETTER_BODY_LIMIT,
	LETTER_MAILBOX_LIMIT,
	LETTER_RECEIVER_LIMIT,
	clampLetterText,
	groupLetterSend,
	letterSend,
	letterTime,
	letterTimeKey,
	type LetterRow
} from "@/engine/foundation/gameplay/letters";
import {
	companionItemTargetCommand,
	armsItemTargetCursor,
	isReverseReturnScroll,
	spiritExtensionWornNotice
} from "@/engine/foundation/gameplay/cos-item-use";
import { siegeManualKind, siegeManualPlan } from "@/engine/foundation/gameplay/siege-manual";
import { siegeGroundKind, siegeGroundPlan } from "@/engine/foundation/gameplay/siege-tablet";
import {
	createStoragePanel,
	firstFreeSlot,
	storageMovePages,
	storageQuickMove
} from "@/engine/foundation/ui/storage-panel";
import {
	storageGoldDepositLimit,
	storageGoldWithdrawLimit,
	STORAGE_GOLD_DEPOSIT,
	STORAGE_GOLD_WITHDRAW,
	STORAGE_MOVE_DEPOSIT,
	STORAGE_MOVE_ROOM,
	STORAGE_MOVE_WITHDRAW,
	STORAGE_PAGE_SLOTS,
	type StorageMove
} from "@/engine/foundation/gameplay/storage-room";
import { berserkEntryFlash } from "@/engine/foundation/ui/berserk-hud";
import { resolveTextOverlaps } from "@/engine/foundation/rendering/ui-glyphs";
import { portalMenu } from "@/engine/foundation/gameplay/portal";
import { restoreSlotEntry } from "@/engine/foundation/gameplay/commerce";
import { equipmentDropSlot } from "@/engine/foundation/gameplay/equipment-drop";
import {
	flagWarTimerDigitTexture,
	flagWarTimerReading,
	timerPlateOrigin
} from "@/engine/foundation/ui/flagwar-timer-plate";
import { returnScrollBar } from "@/engine/foundation/ui/return-scroll";
import { createPortCopy } from "@/engine/foundation/ui/port-copy";
import { CHAT_PANEL_CHANNELS, chatPanelLabels } from "@/engine/foundation/ui/chat-panel-copy";
import { nameColorRgba } from "@/engine/foundation/gameplay/name-color";
import { isStaffNameplate, staffNameplateAura, staffNameplateSparks } from "@/engine/foundation/ui/staff-nameplate";
import { containsPoint, topmostControlAt } from "@/engine/foundation/ui/hit-test";
import { minimapFloorQueries, minimapPoseKey } from "@/engine/foundation/ui/minimap-floor";
import { questMarkerTargets } from "@/engine/foundation/ui/minimap-markers";
import { createMinimapResources } from "./hud/minimap";
import { HUNTING_TOGGLE, JOB_WAR_MAP_ID, createWorldMapHud } from "./hud/world-map";
import { createTrainingHud } from "./hud/training-hud";
import { drawTrainingWindow, trainingOrigin, trainingTitle, trainingButtons } from "./hud/training-window";
import { masteryBudget } from "./hud/training-plan";
import { createSkillTrainingCache } from "./hud/skill-training";
import {
	createWithdrawalDialog,
	WITHDRAWAL_CONFIRM_SIZE,
	WITHDRAWAL_CONFIRM_BUTTON_Y,
	WITHDRAWAL_CONFIRM_FILL_HEIGHT,
	RESUSCITATION_CONFIRM_SIZE,
	RESUSCITATION_CONFIRM_BUTTON_Y,
	RESUSCITATION_CONFIRM_FILL_HEIGHT
} from "./hud/withdrawal";
import { isRestorationPotion } from "@/engine/foundation/gameplay/withdrawal";
import { MALL_NOTIFY_HEIGHT, MALL_NOTIFY_WIDTH, mallNotifyOrigin } from "@/engine/foundation/ui/mall-notify";
import {
	EVENT_INTERFACE_HEIGHT,
	EVENT_INTERFACE_WIDTH,
	eventInterfaceOrigin,
	eventInterfaceShown,
	type EventInterfaceLayout
} from "@/engine/foundation/ui/event-interface";
import { jobContributionSelf, jobRankPage, jobRankPages } from "@/engine/foundation/gameplay/job-rank";
import { drawJobStandings, type StandingsPaint } from "./hud/job-standings";
import { columnHeadKey } from "@/engine/foundation/ui/column-heads";
import { createMapTeleport } from "./hud/map-teleport";
import {
	REVERSE_MAP_FLOOR,
	REVERSE_MAP_POINT,
	reverseMapDestination
} from "@/engine/foundation/gameplay/reverse-return-map";
import { createGmHelper, GM_HELPER_HEIGHT, GM_HELPER_ROWS, GM_HELPER_ROW_HEIGHT } from "./hud/gm-helper";
import type { GmCatalog } from "@/engine/foundation/gameplay/gm-command";
import { gmLocalCommand } from "@/engine/foundation/gameplay/gm-local-commands";
import { drawSkillsWindow, scrollSkillsWindow, type SkillsPaint } from "./hud/skills-window";
import { ACADEMY_DETAIL_MAX_LENGTH, ACADEMY_OPEN_LEVEL } from "@/engine/foundation/gameplay/academy";
import { createGameWindows, markWindow, promptInput } from "./frame/frame";
import { createWindowPlacement } from "./hud/window-placement";
import { createItemMall } from "./hud/item-mall";
import {
	mallControl,
	compactMallBagLayout,
	mallBadgeMark,
	mallDescription,
	mallMenuControl,
	mallMenuArtwork,
	mallTabCaptionLater,
	mallTabControl,
	mallCategoryIcon,
	mallPageLayout,
	mallPageNumberPresentation,
	pageManagerLayout,
	mallCurrencyRows,
	mallPurchaseOutcomeText,
	mallQuestionLayout,
	mallSilkPeriodTexts,
	mallSilkHistoryDate,
	mallSilkPageNode,
	mallSilkPagePlace,
	MALL_ROWS_PER_PAGE,
	MALL_SILK_BACKDROP
} from "@/engine/foundation/ui/item-mall-layout";
import {
	RENEWAL_GOODS_PER_PAGE,
	RENEWAL_MALL_WIDTH,
	renewalMallOrigin,
	renewalNameLayout
} from "@/engine/foundation/ui/renewal-mall";
import { renewalMallPictures, renewalMallView } from "./hud/renewal-mall-view";
import { createMallDoll } from "./hud/mall-doll";
import { EARNED_SILK_CAPTION, silkWalletHelp } from "@/engine/foundation/ui/mall-wallet";
import { renewalMallHeight } from "@/engine/foundation/ui/renewal-mall-wallet";
import {
	mallCompactPrice,
	mallHonorBalanceText,
	mallPriceAmount,
	mallPriceUnitKey
} from "@/engine/foundation/ui/mall-honor";
import { inventoryItemCooldownQuads } from "@/engine/foundation/ui/quickslot-cooldown";
import { extendedQuickslotOptions, type ExtendedQuickslotOptions } from "@/engine/foundation/ui/extended-quickslot";
import { skillPressFeedbackActive } from "@/engine/foundation/ui/skill-press-feedback";
import { skillMetadataById } from "@/engine/foundation/gameplay/skill-catalog";
import {
	alchemyBoxSelection,
	alchemyBoxTabMode,
	alchemyDisjointAll,
	alchemySelection,
	type AlchemyBoxTab,
	WORN_SPIRIT_ALCHEMY_COPY,
	WORN_SPIRIT_ALCHEMY_KEY,
	wornAlchemyNotice
} from "@/engine/foundation/ui/alchemy-selection";
import {
	EVENT_EXCHANGE_FUNCTION,
	FORTRESS_SMITH_REPAIR_ROW,
	fortressShopTaxLine,
	npcTalkLayout,
	npcChoiceColor
} from "@/engine/foundation/ui/npc-talk";
import {
	merchantBinding,
	merchantRows,
	merchantSelection,
	merchantDropRefusal,
	MERCHANT_NOTICE_CATEGORY,
	merchantCommand,
	merchantQuote,
	merchantPriceRows,
	merchantPriceLabel,
	MERCHANT_PRICE_ROW_STEP,
	merchantSaleQuantity,
	merchantPage,
	merchantDialogPage,
	type MerchantSelection
} from "@/engine/foundation/ui/merchant";
import { constantNativeNotice } from "@/engine/foundation/gameplay/native-notice";
import { createNpcPanel } from "./hud/npc-panel";
import {
	createUniqueBanner,
	uniqueBannerPaths,
	createNoticeBanner,
	noticeTiming,
	notificationBannerPaths,
	centreBannerPaths,
	noticeBannerRow
} from "./hud/unique-banner";
import { createQuestBanner, questBannerPaths } from "./hud/quest-banner";
import { createQuestTimers } from "./hud/quest-timers";
import { createQuestList } from "./hud/quest-list";
import { drawQuestListWindow, drawQuestTracker } from "./hud/quest-list-window";
import { createResLayoutResources } from "./res-layout/res-layout-resources";
import { createInterfaceSkin } from "./hud/interface-skin";
import { createV1696Resources } from "./hud/v1696-resources";
import { createStallNetworkV1696Views, STALL_V1696_COMBO_LABELS } from "./hud/stall-network-v1696";
import type { ResLayout } from "@/engine/foundation/ui/res-layout";
import { createPartySummonV1696Views } from "./hud/party-summon-v1696";
import { createReversePartyV1696Views } from "./hud/reverse-party-v1696";
import { drawUnionPage } from "./hud/community-union-page";
import { drawWarPage } from "./hud/community-war-page";
import { drawOptionWindow, optionBeginnerDisabled } from "./hud/option-window";
import { optionListTrack, type OptionPaint } from "./hud/option-page";
import {
	optionResolutions,
	optionVideoRows,
	VIDEO_BRIGHTNESS_SLOT,
	VIDEO_FRAME_LIMIT_SLOT,
	VIDEO_VISIBLE_ROWS
} from "./hud/option-video-page";
import { createOptionWindowV1696, inputScrollMaxV1696, videoScrollMaxV1696 } from "./hud/option-window-v1696";
import { createCompanionPotions, companionRecovery } from "./hud/companion-potions";
import { createGameGuideHud, GUIDE_HEIGHT, GUIDE_WIDTH } from "./hud/game-guide-hud";
import { drawGameGuideWindow, type GameGuidePaint } from "./hud/game-guide-window";
import { createGuideEventsHud } from "./hud/guide-events-hud";
import { createAutoPotionHud } from "./hud/auto-potion-hud";
import type { AutoPotionPaint } from "./hud/auto-potion-rows";
import { drawAutoPotionWindow } from "./hud/auto-potion-window";
import { createAutoPotionInput } from "./hud/auto-potion-input";
import { createV1696Windows } from "./hud/v1696-windows";
import {
	drawV1696Guild,
	V1696_GRANT_VISIBLE_ROWS,
	V1696_GUILD_SCROLL_TRACK,
	V1696_GUILD_VISIBLE_ROWS
} from "./hud/v1696-guild-window";
import { v1696WarScroll } from "./hud/v1696-guild-relations";
import { COMMUNITY_COUNT_IDS, communityCount } from "./hud/community-count";
import { drawCompactGuildTab } from "./hud/community-compact-guild-tab";
import { drawCompactFriends } from "./hud/community-compact-friends";
import { drawGuildIntroduce } from "./hud/guild-introduce-window";
import { drawGuildNoticePanel } from "./hud/guild-notice-panel";
import { drawGuildGrantPanel } from "./hud/guild-grant-panel";
import { drawFriendPage, FRIEND_SCROLL_TRACK, FRIEND_VISIBLE_ROWS } from "./hud/community-friend-page";
import {
	BLOCK_LIST_ROWS,
	BLOCK_LIST_TRACK,
	BLOCK_NAME_ID,
	BLOCK_NAME_LENGTH,
	type BlockListPress,
	createBlockListHud
} from "./hud/block-list-hud";
import { drawBlockListWindow } from "./hud/block-list-window";
import {
	V1696_BLOCK_SCROLL_TRACK,
	V1696_BLOCK_VISIBLE_ROWS,
	V1696_FRIEND_SCROLL_TRACK,
	V1696_FRIEND_VISIBLE_ROWS,
	V1696_MAIL_VISIBLE_ROWS
} from "./hud/v1696-community-window";
import { createCosHud } from "./hud/cos-hud";
import { drawCosPanel } from "./hud/cos-panel";
import { createMallUseHud } from "./hud/mall-use-hud";
import { isMallUseConfirmItem } from "@/engine/foundation/gameplay/mall-use";
import { caravanHireLeadRequest, caravanHireOpenRequest, createCaravanHireHud } from "./hud/caravan-hire-hud";
import { createFellowLoadoutHud } from "./hud/fellow-loadout-hud";
import { drawFellowLoadout, drawFellowOpenButton } from "./hud/fellow-loadout-window";
import { type CaravanHirePaint, drawCaravanHire } from "./hud/caravan-hire-window";
import { createMagicCubeHud } from "./hud/magic-cube-hud";
import { createSocketPage, type SocketPagePress } from "./hud/socket-page";
import { SOCKET_TAB_ID } from "./hud/alchemy-parts";
import { type AlchemyPaint, drawAlchemyWindow } from "./hud/alchemy-window";
import { createSocketSkillHud } from "./hud/socket-skill-hud";
import { drawLentSkill, drawLentSkillPlate, type LentSkillView } from "./hud/lent-skill-slot";
import { castableSkill } from "@/engine/foundation/gameplay/lent-skills";
import {
	isMagicCube,
	MAGIC_CUBE_COPY,
	MAGIC_CUBE_USE_CONFIRM_KEY,
	magicCubeMatchesFilter
} from "@/engine/foundation/gameplay/magic-cube";
import {
	chatReservation,
	hudToolsPlace,
	createCompactHud,
	compactHudLayout,
	compactWindowDrag,
	compactCloseControl,
	DESKTOP_WIDTH,
	UNDERBAR_HEIGHT,
	UNDERBAR_WIDTH
} from "./hud/compact-hud";
import { fitUiGroup } from "@/engine/foundation/ui/layout";
import { INK } from "@/engine/foundation/ui/board-art";
import {
	createExperimentalHud,
	EXPERIMENTAL_KEY_EDITOR_ID,
	experimentalTabs,
	installStatusText
} from "./hud/experimental-hud";
import { drawExperimentalWindow, type ExperimentalPaint } from "./hud/experimental-window";
import { drawPetGearFilterWindow } from "./hud/pet-gear-filter-window";
import { activePickPet, cosBagActionCommand, createPetBagHud, drawPetTitleButtons } from "./hud/pet-bag-hud";
import { drawContainerSort, INVENTORY_SORT_ID, createStorageTakeAllHud } from "./hud/storage-take-all-hud";
import { experimentalRows } from "@/engine/foundation/ui/experimental-tabs";
import { createEventCalendarHud } from "./hud/event-calendar-hud";
// Port-only, not native (#4962): the Changelog window's catalogue state.
import { createChangelogHud } from "./hud/changelog-hud";
import { createWhatsNewHud } from "./hud/whats-new-hud";
import { createMaintenanceNoticeHud } from "./hud/maintenance-notice-hud";
import type { AttendanceReward } from "@/engine/contracts/attendance";
import { attendanceTooltip, dayChecked } from "@/engine/foundation/gameplay/attendance";
import { createAttendanceHud } from "./hud/attendance-hud";
import { ATTENDANCE_NOTICE_PREFIX, attendanceNotice } from "@/engine/foundation/ui/attendance-notice";
import { ATTENDANCE_HEIGHT, ATTENDANCE_WIDTH, attendanceView } from "./hud/attendance-view";
import { drawV1696Attendance } from "./hud/v1696-attendance-window";
import { drawTempleReputationPanel } from "./hud/temple-reputation-window";
import { createJobHonorHud } from "./hud/job-honor-hud";
import { drawJobHonor, JOB_HONOR_ROWS } from "./hud/job-honor-view";
import type { JobHonorPeriod, JobHonorTab } from "@/engine/foundation/ui/job-honor";
import { honorRows } from "@/engine/foundation/ui/job-honor";
import { createStyriaHud } from "./hud/styria-hud";
import { createBattleArenaHud } from "./hud/battle-arena-hud";
import { createCollectionBookHud } from "./hud/collection-book-hud";
import { COLLECTION_BOOK_CLOSE_ID, drawCollectionBook } from "./hud/collection-book-view";
import {
	battleArenaConfirmLine,
	battleArenaGauge,
	battleArenaHudOps,
	battleArenaView,
	battleArenaGuildMembers,
	battleArenaRosterLastTop,
	battleArenaRosterLists,
	battleArenaWindowOrigin,
	battleArenaWindowSize
} from "./hud/battle-arena-view";
import {
	ARENA_MANAGER_GREETING,
	arenaManagerPage,
	arenaManagerRow,
	BATTLE_ARENA_COPY,
	battleArenaCopy
} from "@/engine/foundation/gameplay/battle-arena";
import {
	STYRIA_HEIGHT,
	STYRIA_STRIP_HEIGHT,
	STYRIA_STRIP_WIDTH,
	STYRIA_WIDTH,
	styriaStripOps,
	styriaView
} from "./hud/styria-view";
import { styriaConversationChoices } from "@/engine/foundation/ui/styria";
import { EVENT_CALENDAR_HEIGHT, EVENT_CALENDAR_WIDTH, eventCalendarView } from "./hud/event-calendar-view";
import { createNoteList, drawChangelog } from "./hud/changelog-view";
import { experimentalListItems, experimentalListRange } from "@/engine/foundation/ui/experimental-list";
import { browserDisplayClass } from "@/engine/foundation/ui/experimental-options";
import {
	PET_GEAR_SLOTS,
	PET_TRAINING_OP,
	petRowCooldown,
	petStateAsk,
	type PetStateAsk,
	petCooldownQuads,
	petRows,
	petSkillHelp,
	petSkillDesign,
	petReference,
	petAbilities,
	petSkillTooltip
} from "@/engine/foundation/ui/pet-training";
import {
	PET_SKILL_ATLAS,
	petSkillIcon,
	petSkillIconUV,
	petSkillStack,
	petStackQuads,
	petRowHelp
} from "@/engine/foundation/ui/pet-skill-icons";
import { DOLL2_TEXTURE } from "@/engine/foundation/ui/ui";
import { rememberedWindows, type RememberedWindow } from "@/engine/foundation/ui/window-positions";
import { createRepairHud } from "./hud/repair-hud";
import { createSkinChangeHud } from "./hud/skin-change-hud";
import { createQuestDetailsHud, questQuestionKey } from "./hud/quest-details-hud";
import { drawQuestDetailsWindow, type QuestDetailsPaint } from "./hud/quest-details-window";
import { drawSkinChangeWindow } from "./hud/skin-change-window";
import { drawSystemWindow } from "./hud/system-window";
import { drawAcademyPage } from "./hud/academy-window";
import { drawCharacterPage } from "./hud/character-window";
import { drawActionsPage } from "./hud/actions-window";
import { drawStorageWindow } from "./hud/storage-window";
import { createGlobalChatHud } from "./hud/global-chat-hud";
import { chatLinkFromActivate, createChatLinkHud } from "./hud/chat-link-hud";
import { chatLinkSpans } from "@/engine/foundation/gameplay/chat-item-links";
import { createNameChangeHud } from "./hud/name-change-hud";
import { createReverseReturnHud } from "./hud/reverse-return-hud";
import { drawCargoReceipt, drawGoodsReceipt } from "./hud/trade-receipt-card";
import { createSpecialtyDealHud } from "./hud/specialty-deal-hud";
import { socialQuestion } from "@/engine/foundation/ui/social-question";
import {
	guildCreateNameCheck,
	guildCreateSendRefusal,
	guildGrantNameCheck,
	guildWarNameRefusal
} from "@/engine/foundation/gameplay/guild-names";
import {
	cargoBuyTotal,
	COS_TRADE_LEVEL,
	COS_TRADE_SELL_ALL,
	COS_TRADE_STAR_FIRST,
	COS_TRADE_STAR_LAST,
	COS_TRADE_TOTAL,
	cosCargoRows,
	sellAllEnabled,
	tradeProgressLine,
	tradeStarCount,
	tradeStarTint
} from "@/engine/foundation/gameplay/cos-trade-info";
import {
	isTradeGoods,
	NATIVE_LANGUAGE_ENGLISH,
	tradeGoldBasis,
	tradeScaleQuantity,
	tradeScaleRows,
	tradeTierQuantity
} from "@/engine/foundation/gameplay/specialty-deal";
import { GLOBAL_CHAT_MAX_LENGTH, isGlobalChatItem } from "@/engine/foundation/gameplay/global-chat";
import {
	isNameChangeScrollItem,
	isValidRenameName,
	NAME_CHANGE_MAX_LENGTH
} from "@/engine/foundation/gameplay/name-change";
import { crestDeleteKeys, crestDeleteKind, type CrestDeleteKind } from "@/engine/foundation/gameplay/crest-delete";
import { isCollectionBookTalisman } from "@/engine/foundation/gameplay/collection-book";
import {
	CREST_IMAGE_MAX_BYTES,
	crestRegisterKeys,
	crestRegisterKind,
	type CrestRegisterKind
} from "@/engine/foundation/gameplay/crest-register";
import { createJobHud } from "./hud/job-hud";
import {
	createFortressStaffHud,
	createFortressWarHud,
	createFortressScheduleHud,
	FORTRESS_SCHEDULE_ROWS
} from "./hud/fortress-war-hud";
import { createFortressTaxHud, FORTRESS_TAX_MAX, FORTRESS_TAX_MIN } from "./hud/fortress-tax-hud";
import { createFortressDungeonHud } from "./hud/fortress-dungeon-hud";
import { FORTRESS_DUNGEON_HEIGHT, FORTRESS_DUNGEON_WIDTH, fortressDungeonView } from "./hud/fortress-dungeon-view";
import { FORTRESS_INTRO_MAX_BYTES } from "@/engine/foundation/gameplay/fortress-services";
import { createFortressBlessingHud } from "./hud/fortress-blessing-hud";
import { fortressBlessingLabel } from "@/engine/foundation/ui/fortress-copy";
import { createFortressIntroHud } from "./hud/fortress-intro-hud";
import { FORTRESS_INTRO_HEIGHT, FORTRESS_INTRO_WIDTH, fortressIntroView } from "./hud/fortress-intro-view";
import { createFortressMapHud, fortressMapLayout } from "./hud/fortress-map-hud";
import { fortressAideHolder, fortressMarkerAt, fortressZoneTooltip } from "@/engine/foundation/ui/world-map-fortress";
import {
	FORTRESS_AIDE_CAPABILITY,
	FORTRESS_STRUCTURE_LIST,
	FORTRESS_STRUCTURE_REPAIR,
	FORTRESS_STRUCTURE_UPGRADE,
	fortressMapButtons,
	fortressMapPageFor,
	fortressMapStatus,
	fortressMarker,
	fortressNeedsTowerType,
	fortressTowerTypes
} from "@/engine/foundation/gameplay/fortress-map";
import { createFortressProductionHud, FORTRESS_PRODUCTION_ROWS } from "./hud/fortress-production-hud";
import {
	FORTRESS_PRODUCTION_CANCEL,
	FORTRESS_PRODUCTION_COLLECT,
	FORTRESS_PRODUCTION_QUERY,
	FORTRESS_PRODUCTION_START,
	FORTRESS_ROLE_COMMANDER,
	type FortressStaff,
	fortressForgeItems,
	fortressHireRows,
	fortressProductionAction,
	fortressGrantChoices,
	fortressGrantRole,
	fortressProductionFactor,
	fortressProductionMayOperate
} from "@/engine/foundation/gameplay/fortress-production";
import { ALCHEMY_DESTROYED, alchemyEffectCell, alchemyResultLines } from "@/engine/foundation/ui/alchemy-result";
import { createUnionHud } from "./hud/union-hud";
import { createGuildWarHud } from "./hud/guild-war-hud";
import { guildWarRequest, warScoreLimits, WAR_UNLIMITED } from "@/engine/foundation/gameplay/guild-war";
import { guildMemberTextColor, guildRankSymbol, guildSelf } from "@/engine/foundation/gameplay/social-roster";
import { targetPlayer } from "@/engine/foundation/gameplay/target-player";
import { createExchangeHud } from "./hud/exchange-hud";
import { drawExchangeWindow, type ExchangePaint } from "./hud/exchange-window";
import {
	createStallHud,
	stallNetworkOrder,
	stallListingLevel,
	stallNetworkCombos,
	stallPriceDigits,
	stallPriceLimit,
	stallPromptCommand,
	stallPromptLive,
	STALL_CELL_INSET,
	STALL_CELL_PITCH_X,
	STALL_CELL_PITCH_Y,
	STALL_COMBO_ROWS,
	STALL_CHAT_LIMIT,
	STALL_PROMPT_SIZE,
	STALL_TEXT_LIMIT,
	STALL_TITLE_LIMIT,
	STALL_SLOT_IMAGES,
	stallTradingPresentation,
	type StallNetworkSort,
	type StallPrompt
} from "./hud/stall-hud";
import { createStallNetworkCategories } from "./hud/stall-network-categories";
import {
	STALL_CHAT_CHANNEL,
	STALL_NETWORK_PAGE_ROWS,
	STALL_SLOTS,
	type StallListing,
	type StallOffer,
	type StallState
} from "@/engine/foundation/gameplay/stall";
import { textAllowed } from "@/engine/foundation/ui/character-create";
import { createGrantPowerHud, GRANT_RIGHTS, GRANT_VISIBLE_ROWS } from "./hud/grant-power-hud";
import { compositeItemCaption, compositeItemLayout, createCompositeItemHud } from "./hud/composite-item-hud";
import { createUniqueRankHud } from "./hud/unique-rank-hud";
import { drawUniqueRank } from "./hud/unique-rank-window";
import { drawWholeChatWindow } from "./hud/whole-chat-window";
import { drawFortressProduction, type FortressProductionPaint } from "./hud/fortress-production-window";
import { drawFortressSchedule } from "./hud/fortress-schedule-window";
import { drawFortressTax, FORTRESS_TAX_RATE } from "./hud/fortress-tax-window";
import { drawFortressWar } from "./hud/fortress-war-window";
import { drawSpecialtyDeal } from "./hud/specialty-deal-window";
import { createPartyMatchingHud } from "./hud/party-matching-hud";
import { drawPartyMatchingWindow } from "./hud/party-matching-window";
import { createAcademyFormHud } from "./hud/academy-form-hud";
import { drawAcademyForm } from "./hud/academy-form-window";
import { drawInsertMessage, type InsertMessageView } from "./hud/insert-message-window";
import { drawQuestionBox, type QuestionBoxView } from "./hud/question-box";
import { createJoinProgressHud, joinProgress } from "./hud/join-progress-hud";
import { drawJoinProgress } from "./hud/join-progress-window";
import { createPartyFormHud } from "./hud/party-form-hud";
import { drawPartyForm } from "./hud/party-form-window";
import { createUniqueStatusHud, notifyBrowserUnique } from "./hud/unique-status-hud";
import { UNIQUE_STATUS_HEIGHT, UNIQUE_STATUS_WIDTH, uniqueStatusView } from "./hud/unique-status-view";
import { createUniqueHistoryHud } from "./hud/unique-history-hud";
import { UNIQUE_HISTORY_HEIGHT, UNIQUE_HISTORY_WIDTH, uniqueHistoryView } from "./hud/unique-history-view";
import { createDynamicRankingHud } from "./hud/dynamic-ranking-hud";
import { DYNAMIC_RANKING_HEIGHT, DYNAMIC_RANKING_WIDTH, dynamicRankingView } from "./hud/dynamic-ranking-view";
import { createPvpDuelHud } from "./hud/pvp-duel-hud";
import { EVENT_CALL_ID, eventCallCommand } from "@/engine/foundation/gameplay/event-calls";
import { PVP_DUEL_ID_PREFIX, PVP_KINGS_PANEL, PVP_QUEUE_PANEL } from "@/engine/foundation/gameplay/pvp-duel";
import { pvpDuelOverlay, pvpDuelOverlayBottom } from "./hud/pvp-duel-overlay";
import {
	pvpPanelRect,
	PVP_KINGS_WIDTH,
	PVP_QUEUE_WIDTH,
	pvpDuelClockEnd,
	pvpDuelLiveMatch,
	pvpKingsView,
	pvpQueueView
} from "./hud/pvp-duel-view";
import { createTitleWindowHud } from "./hud/title-window-hud";
import {
	ACHIEVEMENT_PAGE,
	titleWindowPictures,
	titleWindowSize,
	titleWindowView,
	titleWindowWarmArt
} from "./hud/title-window-view";
import { createServerEventHud, serverEventLayout } from "./hud/server-event-hud";
import { createServerMissionHud } from "./hud/server-mission-hud";
import { drawRightColumnGauges } from "./hud/right-column-gauges";
import { serverMissionCopy } from "@/engine/foundation/ui/server-mission";
import { createSroMacroHud, MACRO_HUNT_PREFERENCE_ID, MACRO_ID, macroAcquiredSkills } from "./hud/sro-macro-hud";
import { beginRecovery, editMacro, inventoryRecovery } from "./hud/macro-editor";
import { drawUnifiedPotion } from "./hud/unified-potion-window";
import { drawSroMacro, type MacroDrag, type MacroPaint, macroPotionStock } from "./hud/sro-macro-window";
import { drawV1696Macro } from "./hud/v1696-macro-window";
import { createMarketHud, MARKET_BAG_FIRST_SLOT, MARKET_HOTKEY_VK } from "./hud/market-hud";
import { drawMarketWindow } from "./hud/market-window";
import { uniqueStatusAlertText } from "@/engine/foundation/gameplay/unique-status";
import type { UniqueStatusFlip, UniqueStatusTab } from "@/engine/foundation/gameplay/unique-status";
import {
	allianceButtons,
	allianceGuildCountText,
	allianceLeader,
	allianceMemberCountText,
	guildMemberCountText
} from "@/engine/foundation/ui/alliance-guild";
import { fortressOrderQuestion } from "@/engine/foundation/ui/fortress-order-question";
import {
	fortressWarFormat,
	fortressWarQuestionKey,
	fortressWarRequest,
	fortressWarSlots
} from "@/engine/foundation/ui/fortress-war-apply";
import { createGuildManagerHud, GUILD_FIELD_MAX_LENGTH } from "./hud/guild-manager-hud";
import { createGuildNoticeHud } from "./hud/guild-notice-hud";
import { createMagicOptionHud, MAGIC_OPTION_LIST_ROWS } from "./hud/magic-option-hud";
import { drawMagicOptionWindow } from "./hud/magic-option-window";
import {
	premiumCommand,
	REVERSE_RETURN_LAST_DEATH,
	REVERSE_RETURN_LAST_RECALL
} from "@/engine/foundation/gameplay/count-job";
import { partyChatCommand, partyChatOrder } from "@/engine/foundation/gameplay/party-chat-command";
import { tradeChatCommand, tradeChatOrder } from "@/engine/foundation/gameplay/trade-chat-command";
import { cosChatCommand, cosChatStance, type CosChatCommand } from "@/engine/foundation/gameplay/cos-chat-command";
import {
	AVATAR_MAGIC_OPTION_FUNCTION,
	avatarMagicOptionsForItem
} from "@/engine/foundation/gameplay/avatar-magic-option";
import {
	guildBanRefused,
	GUILD_CAPABILITY,
	guildLevelUpPrice,
	guildManagerRows,
	guildTransferRefusal,
	guildTransferTargetMissing,
	guildSoldierRows,
	guildSoldierPrompt,
	MASTER_RELEASE_VOTE
} from "@/engine/foundation/gameplay/guild-manager";
import { GUILD_INTRODUCE_MAX_CHARS, introduceCharCount } from "@/engine/foundation/gameplay/guild-introduce";
import { noticeText } from "@/engine/foundation/ui/notice-text";
import {
	ACADEMY_HONOR_PANEL,
	ACADEMY_JUDGE_OPTIONS,
	academyHonorHeadText,
	academyHonorPage,
	academyHonorPages,
	academyIsLeader,
	academySlotAction,
	createAcademyHud
} from "./hud/academy-hud";
import { drawAcademyHonorWindow } from "./hud/academy-honor-window";
import {
	JOB_ALIAS_CHECK,
	JOB_ALIAS_CREATE,
	JOB_ALIAS_MAX_LENGTH,
	jobAliasCheck,
	JOB_OUTCOME_COLLECT,
	JOB_OUTCOME_QUERY,
	JOB_RANK_ACTIVITY,
	JOB_RANK_CONTRIBUTION,
	jobGuildsOffered,
	jobMenuRows,
	jobWarLeaveQuestion,
	noJob
} from "@/engine/foundation/gameplay/job-guild";
import { isSkinChangeScroll } from "@/engine/foundation/gameplay/skin-change";
import { repairAllCost } from "@/engine/foundation/gameplay/repair";
import { createSlotEffectClock } from "./hud/slot-effects";
import {
	avatarAttachmentBlocked,
	equipmentSlotMirror,
	itemIsMallItem,
	itemIsRare,
	itemSlotBlockedOverlay
} from "@/engine/foundation/ui/item-slot-effects";
import {
	COS_CLASS_ATTACK,
	COS_CLASS_GUILD,
	COS_CLASS_PICKUP,
	COS_CLASS_TRANSPORT,
	COS_COMMAND_ATTACK,
	COS_COMMAND_CANCEL,
	COS_COMMAND_CLEAN,
	COS_COMMAND_FOLLOW,
	COS_COMMAND_INFO,
	COS_COMMAND_RIDE,
	COS_COMMAND_STANCE,
	cosAbilities,
	cosAttackText,
	cosClass,
	cosCommandEnabled,
	type CosCommandContext,
	cosHasInventory,
	cosHpText,
	cosInfoSections,
	cosExperienceText,
	cosRentText,
	cosSatietyText,
	cosStanceToggle,
	cosStatusRatios,
	HUD_TOOLS_HEIGHT
} from "@/engine/foundation/ui/cos-command";
import { cosSaleVerdict } from "@/engine/foundation/ui/cos-sale";
import {
	QUEST_REWARD_HONOR_KEY,
	questObjectivePresentation,
	offeredReward
} from "@/engine/foundation/ui/quest-presentation";
import { questHuntTarget } from "@/engine/foundation/ui/quest-list";
import { uniqueBannerQuads } from "@/engine/foundation/ui/unique-banner";
import { nearestGroundItem } from "@/engine/foundation/gameplay/ground-item";
import {
	mainPopupGeometry,
	mainPopupFrame,
	isMainPopupPage,
	type MainPopupPage
} from "@/engine/foundation/ui/main-popup";
import { closedPanel, isUiPanel, panelCloseId, releasesNpcWindow, type UiPanel } from "@/engine/foundation/ui/panels";
import { moneyPresentation } from "@/engine/foundation/ui/money-presentation";
import { groundItemName, groundItemNameVisible } from "@/engine/foundation/ui/ground-item-label";
import { EXPANSION_LEVEL_CAP, NATIVE_LEVEL_CAP } from "@/engine/foundation/gameplay/level-cap";
import { createSkillGauge, createGaugePresentation } from "./hud/progression-bars";
import { shieldGauge, shieldGaugeFill } from "@/engine/foundation/ui/shield-gauge";
import { createRegionBanner } from "./hud/region-banner";
import { buffTooltip } from "@/engine/foundation/ui/buff-tooltip";
import { masteryPractice, PRACTICE_MASTERY, PRACTICE_SKILL } from "@/engine/foundation/ui/practice-box";
import { masteryTooltip } from "@/engine/foundation/ui/mastery-tooltip";
import { petMiniInfo } from "@/engine/foundation/ui/pet-mini-info";
import { tooltipDescription } from "@/engine/foundation/ui/tooltip-description";
import { tooltipItems, actionTooltipKey, fortressPortalTooltipLine } from "@/engine/foundation/ui/tooltip-target";
import { AUTO_SELECT_ACTION_ID, offeredActions } from "@/engine/foundation/ui/action-layout";
import {
	merchantCheckout,
	purchaseWarning,
	purchaseCurrent,
	quickPurchase,
	warningBox,
	warningInput,
	warningMatches,
	type MerchantWarning
} from "@/engine/foundation/ui/disposal";
import { itemTooltip, weaponTypeSymbol } from "@/engine/foundation/ui/item-tooltip";
import { fortressItemViewer } from "@/engine/foundation/ui/item-tooltip-fortress";
import { wearerSex } from "@/engine/foundation/ui/item-equipment-overlay";
import { itemTooltipSet, tooltipSetViewer } from "@/engine/foundation/ui/item-tooltip-set";
import { holeClockSecond, HOLE_CLOCK_STILL } from "@/engine/foundation/ui/item-tooltip-hole";
import { isWeaponSwitchScroll, weaponRaceName } from "@/engine/foundation/gameplay/weapon-switch";
import { raceSwitchKindOf } from "@/engine/foundation/gameplay/race-switch";
import { commerceTooltip, mallTitle, mallTooltipRows } from "@/engine/foundation/ui/commerce-tooltip";
import { petScrollRows } from "@/engine/foundation/ui/item-tooltip-pet";
import { effectivePartyOptions } from "@/engine/foundation/ui/party-options";
import { monsterEmblemPath, monsterNameplateMark, monsterShownName } from "@/engine/foundation/ui/monster-nameplate";
import { skillTooltip } from "@/engine/foundation/ui/skill-tooltip";
import { tooltipColor, tooltipFormat, type TooltipRow } from "@/engine/foundation/ui/tooltip-rows";
import { retainUiQuads, uiPublication } from "@/engine/foundation/ui/ui-equality";
import { createRetainedLayout } from "@/engine/foundation/ui/retained-layout";
import { buffBoard } from "@/engine/foundation/ui/buff-board";
import { entityCrestFiles, guildCrestUrl } from "@/engine/foundation/ui/guild-crest";
import { barChrome, barParts } from "@/engine/foundation/ui/bar";
import { tickBoxArt } from "@/engine/foundation/ui/tick-box-art";
import { type BoardOp, type WindowOp, windowOpPictures } from "@/engine/foundation/ui/window-ops";
import { partyMembers, partyLocalPose, partyPortraitGid } from "@/engine/foundation/ui/party-overlay";
import type { SkillMetadata } from "@/engine/foundation/gameplay/skill-catalog";
import {
	boardSuppression,
	collectActiveBuffs,
	createBuffViewer,
	emptyBuffViewer,
	partyBuffViewer,
	petBuffViewer,
	skillLookup,
	targetBuffViewer,
	type BuffViewerIcon,
	type BuffViewerState,
	type SkillLookup
} from "@/engine/foundation/ui/buff-viewer";
import {
	brightnessStepKeys,
	defaultVideoOptions,
	DEFAULT_FRAME_LIMIT,
	frameLimits,
	videoOptions,
	videoRows,
	displaySizes,
	displaySizeIndex,
	changeVideo,
	resetVideoRecord,
	type VideoOptions
} from "@/engine/foundation/rendering/video-options";
import {
	defaultInputOptions,
	inputOptions,
	inputLabels,
	captureBinding,
	virtualKey,
	bindingName,
	type InputOptions
} from "@/engine/foundation/ui/input-options";
import { sightLineKey, sightMode, type SightMode } from "@/engine/foundation/rendering/camera-options";
import {
	GRAPHIC_OPTION_CHARACTERS,
	GRAPHIC_OPTION_GROUND,
	GRAPHIC_OPTION_LEVEL_OF_DETAIL,
	GRAPHIC_OPTION_MAP_OBJECTS,
	GRAPHIC_OPTION_SKY,
	GRAPHIC_OPTION_WIRE_FRAME
} from "@/engine/foundation/rendering/graphic-options";
import {
	initialAudioOptions,
	defaultAudioOptions,
	audioOptions,
	type AudioOptions
} from "@/engine/foundation/audio/options";
import {
	AUDIO_SLIDER_MAX,
	audioSliderLevel,
	audioSliderPosition,
	stepAudioLevel
} from "@/engine/foundation/audio/volume-control";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import { LIST_SCROLL_ARROW } from "@/engine/foundation/ui/list-scrollbar";
import {
	companionOwnerNameplate,
	TITLE_NAME_COLOR,
	nameLineSpans,
	duelNameSpans,
	nameMarkQuad,
	nameLineTitleFormat,
	characterOverheads,
	boardDisplayName,
	titledNameRow,
	TITLE_NAME_GAP
} from "@/engine/foundation/ui/overhead-layout";
import {
	beginnerMarkShown,
	boardText,
	jobMark,
	blindableCharacter,
	blindableCompanion,
	hiddenSilkCos,
	nameInRange,
	riderBoardPosition,
	overheadBoardVisible
} from "@/engine/foundation/ui/name-visibility";
import { mallNoticeClosed, rememberMallNoticeClosed } from "@/engine/foundation/ui/mall-notice-memory";
import {
	gameOptionRows,
	gameOptionScroll,
	gameOptionScrollSteps,
	defaultGameOptions,
	initialGameOptions,
	gameOptions,
	gameOption,
	type GameOptions
} from "@/engine/foundation/gameplay/game-options";
import { autoPotionEntry } from "@/engine/foundation/gameplay/auto-potion";
import { selectChatTab, composeChat, chatTabPrefix, chatFeedbackText } from "@/engine/foundation/ui/chat-presentation";
import { textBoardLines, textBoxLines, textLines } from "@/engine/foundation/ui/text-lines";
import { bagTabDropSlot } from "@/engine/foundation/ui/bag-tab-drop";
import { PET_NAME_MAX, petNameError } from "@/engine/foundation/gameplay/pet-name";
import { createSpeech } from "./hud/speech";
import { createDebugConsole } from "./hud/debug-console";
import { createMessageScroll } from "./hud/scroll";
import { createHudMessages } from "./hud/messages";
import { damageTextAssets } from "@/engine/foundation/ui/damage-text";
import { fortressTargetKind } from "@/engine/foundation/ui/target-status";
import {
	fortressActive,
	fortressDeleteAction,
	fortressGateOperator,
	FORTRESS_GATE_PULLEY_CAPABILITY
} from "@/engine/foundation/gameplay/fortress";
import {
	loadingPresentation,
	type LoadingPresentation,
	type LoadingRequest
} from "@/engine/foundation/ui/loading-presentation";
import { feedbackLevels } from "@/engine/foundation/gameplay/feedback-levels";
import type { systemMessageLayout } from "@/engine/foundation/ui/system-message-layout";
import { stretchRing, stretchRingParts } from "@/engine/foundation/ui/stretch-ring";
import type { chatLayout } from "@/engine/foundation/ui/chat-layout";
import { sunDropChatColor } from "@/engine/foundation/ui/chat-layout";
import { worldMapFrame, worldMapImagePaths, worldMapQuads } from "@/engine/foundation/ui/world-map";
import { chosenWorldMap } from "@/engine/foundation/ui/world-map-arena";
import { skillPointReadouts } from "@/engine/foundation/ui/hud-readouts";
import { hudTooltipKey, sideBubble, tooltipBubble } from "@/engine/foundation/ui/helper-bubble";
import { ACADEMY_SCROLL_TRAVEL_PX, academyLayout } from "@/engine/foundation/ui/academy-layout";
import { createGuideResources } from "./guide/resources";
import { createQuestInfo } from "./hud/quest-info";
import { drawQuestInfoWindow } from "./hud/quest-info-window";
import { QUEST_INFO_ICON_X_INSET, QUEST_INFO_ICON_Y } from "@/engine/foundation/ui/quest-info";
import {
	loadingArtDemand,
	missionLoadingQuads,
	loadingScreenQuads,
	regionLoadingBackground,
	travelLoadingBackground
} from "@/engine/foundation/ui/mission-loading";
import { catalogMessage } from "@/engine/foundation/ui/catalog-message";
import { GACHA_FUNCTION, GACHA_OPERATOR_FUNCTION, isGachaVoucher } from "@/engine/foundation/ui/gacha-window";
import { createGachaHud } from "./hud/gacha-hud";
import { drawGachaSelectWindow } from "./hud/gacha-select-window";
import { drawGachaWindow } from "./hud/gacha-window";
import { drawComboPopupList } from "./hud/combo-popup-list";
import { gachaLastPage, gachaPageRows, gachaSelectBoxes } from "@/engine/foundation/gameplay/gacha-pool";
import { gachaSelectLayout } from "@/engine/foundation/ui/gacha-select-layout";
import {
	quickSlotCommand,
	quickSlotItemSlot,
	quickSlotDrag,
	quickSlotDrop,
	HELPER_ACTION_ID,
	TRACE_ACTION_ID,
	PET_SKILL_SHORTCUT_BASE
} from "@/engine/foundation/gameplay/quickslots";
import { EQUIPMENT_SLOT_COUNT, itemActivation } from "@/engine/foundation/gameplay/item-activation";
import { createIconPaths } from "@/engine/foundation/ui/icon";
import {
	imageFace,
	nativeImage,
	nativeImageFile,
	nativeImagePrefix,
	nativeImageState
} from "@/engine/foundation/assets/native-image-path";
import { createLocalization } from "./localization/localization";
import { createTitleUi } from "./title/title";
import { serverListRefreshDue, titleStatusKey, titleStatusMessage } from "@/engine/foundation/ui/title-status";
import { buttonAccess, buttonTextColor } from "@/engine/foundation/ui/button-state";
import * as frameDraw from "./frame/frame";
import { drawOpsWindow } from "./frame/ops-window";
import { createHudView, ACTIVATION_NONE, ACTIVATION_CLEAN } from "./hud/hud-view";
import type { HudActivation } from "./hud/hud-view";
import { createHudDraw } from "./hud/hud-draw";
import { createQuickbarKeysHud } from "./hud/quickbar-keys-hud";
import { createExtendedQuickslotHud } from "./hud/extended-quickslot-hud";
import { createExtendedPlacement } from "./hud/extended-quickslot-placement";
import { createHotbarHud } from "./hud/hotbar-hud";
import { createUnderBarHud } from "./hud/under-bar-hud";
import { createBuffBoardHud } from "./hud/buff-board-hud";
import { createDurabilityWarningHud } from "./hud/durability-warning-hud";
import { createPlayerGaugeHud } from "./hud/player-gauge-hud";
import { createPartyBoardHud } from "./hud/party-board-hud";
import { createTargetWindowHud } from "./hud/target-window-hud";
import { createTargetMenuHud } from "./hud/target-menu-hud";
import { createPartyWindowV1696 } from "./hud/party-window-v1696";
import { createPartySettingsHud } from "./hud/party-settings-hud";
import { drawPartySettingsBox } from "./hud/party-settings-window";
import { drawPartyPage, drawPartyPortrait, type PartyPaint } from "./hud/party-window";
import { createPartyAppointHud, partyAppointUnderBar } from "./hud/party-appoint-hud";
import { createPartyMatchCardV1696 } from "./hud/v1696-party-match-card";
import { createMinimapHud } from "./hud/minimap-hud";
import { createChatHud } from "./hud/chat-hud";
import { createChatTranslateHud } from "./hud/chat-translate-hud";
import { createGuideIconsHud, PVP_DUEL_ICON_ID } from "./hud/guide-icons-hud";
import { guideBubbleAnchor } from "./hud/right-column-layout";
import { createMainPopupHud } from "./hud/main-popup-hud";
import { ITEM_SLOT_PREFIXES, type ItemSlotContext } from "./frame/frame";
import type { AuthoredFormPaint, CloseControlId, UiAuthoredFrame, WindowOpsPaint } from "./frame/frame-contract";
import { createUiText } from "./text/text";
import { createUiAssets } from "./resources/resources";
import { frameParts, frameRing } from "@/engine/foundation/ui/frame-ring";
import { normalTile } from "@/engine/foundation/ui/normal-tile";
import { createHudResources } from "./hud/resources";
import { createWindowWarm, skillWindowIcons, windowWarmArt } from "./warm/window-warm";
import {
	authoredRect,
	authoredClientRect,
	authoredPaintOrder,
	type AuthoredControl,
	type AuthoredLayout
} from "@/engine/foundation/ui/authored-layout";
import {
	partyProposalAssets,
	partyProposalLayout,
	guildProposalLayout,
	guildQuestionLayout,
	GUILD_MESSAGE_LINE,
	GUILD_MESSAGE_SECOND_TOP,
	reverseReturnLayout,
	proposalLayout,
	reverseReturnButton,
	MESSAGE_FRAME,
	MESSAGE_TILE,
	PARTY_OPTION
} from "@/engine/foundation/ui/party-proposal";
import {
	cameraWaypointSaveText,
	createCameraWaypointStore,
	loadCameraDataKeyframes,
	resetCameraWaypoints
} from "@/engine/foundation/ui/camera-waypoints";
import {
	commandFloat,
	commandInteger,
	DEBUG_COMMAND_CAMERA_SPEED,
	DEBUG_COMMAND_CLEAR,
	DEBUG_COMMAND_COLON,
	DEBUG_COMMAND_COLON_OFF,
	DEBUG_COMMAND_CURSOR,
	DEBUG_COMMAND_DAY,
	DEBUG_COMMAND_DEBUG,
	DEBUG_COMMAND_EQUIP,
	DEBUG_COMMAND_FAST,
	DEBUG_COMMAND_FRAME,
	DEBUG_COMMAND_FREE_CAMERA,
	DEBUG_COMMAND_GET_POSITION,
	DEBUG_COMMAND_HIDE_ME,
	DEBUG_COMMAND_ID,
	DEBUG_COMMAND_ITEM,
	DEBUG_COMMAND_MAKE_OBJECT,
	DEBUG_COMMAND_MESSAGE_CLEAR,
	DEBUG_COMMAND_NIGHT,
	DEBUG_COMMAND_NULL,
	DEBUG_COMMAND_PLAYER_COUNT,
	DEBUG_COMMAND_POSITION,
	DEBUG_COMMAND_POWER,
	DEBUG_COMMAND_RAIN,
	DEBUG_COMMAND_SHOW_ME,
	DEBUG_COMMAND_SNOW,
	DEBUG_COMMAND_SOUND,
	DEBUG_COMMAND_TIME_MINUS,
	DEBUG_COMMAND_TIME_OFF,
	DEBUG_COMMAND_TIME_ON,
	DEBUG_COMMAND_TIME_PLUS,
	DEBUG_COMMAND_TIME_SET,
	DEBUG_COMMAND_UI_OFF,
	DEBUG_COMMAND_UI_ON,
	DEBUG_COMMAND_WAYPOINT_CLEAR,
	DEBUG_COMMAND_WAYPOINT_GO,
	DEBUG_COMMAND_WAYPOINT_POP,
	DEBUG_COMMAND_WAYPOINT_SAVE,
	DEBUG_COMMAND_WAYPOINT_STOP,
	DEBUG_COMMAND_ZOOM,
	DEBUG_COMMAND_WIRE_FRAME,
	DEBUG_COMMAND_GROUND,
	DEBUG_COMMAND_SKY,
	DEBUG_COMMAND_MAP_OBJECTS,
	DEBUG_COMMAND_CHARACTERS,
	DEBUG_COMMAND_LEVEL_OF_DETAIL,
	DEBUG_COMMAND_SET_FIELD_OF_VIEW,
	DEBUG_COMMAND_SET_SPEED,
	debugCameraSpeedValue,
	debugCommand,
	debugFastSpeedValue,
	debugFieldOfView,
	debugPosition,
	debugSetSpeedValue,
	type DebugCommand
} from "@/engine/foundation/ui/debug-commands";
import {
	createDebugClock,
	DEBUG_CLOCK_STEP_MINUTES,
	debugClockHold,
	debugClockNoteSeed,
	debugClockResume,
	debugClockSeed,
	debugClockSetFraction,
	debugClockSetHours,
	debugClockStep,
	type DebugClock
} from "@/engine/foundation/gameplay/debug-clock";
import { messageBox } from "@/engine/foundation/ui/message-box";
import { resourceErrorLines } from "@/engine/foundation/ui/resource-error";
import { disconnectDialog } from "@/engine/foundation/ui/disconnect-dialog";
import { noticeDialog, noticeDialogLines, PRIVATE_PROMPT_COPY } from "@/engine/foundation/ui/notice-dialog";
import { rebirthDialog } from "@/engine/foundation/ui/rebirth-dialog";
import { fortressReviveLines, fortressReviveNotice } from "@/engine/foundation/ui/fortress-revive";
import {
	createResurrectionPrompt,
	resurrectionBoxLayout,
	resurrectionNoteColor,
	resurrectionQuestion
} from "@/engine/foundation/ui/resurrection-proposal";
import { createInstancePrompt, instanceQuestion } from "@/engine/foundation/ui/instance-proposal";
import {
	createPartySummonPrompt,
	partySummonBoxLayout,
	partySummonQuestion,
	partySummonWindowLayout,
	PARTY_SUMMON_POSSIBLE
} from "@/engine/foundation/ui/party-summon";
import { createPartySummonHud } from "./hud/party-summon-hud";
import { createPartyRecallHud } from "./hud/party-recall-hud";
import { RECALL_PROMPT_LINE_PITCH, recallPromptView } from "@/engine/foundation/ui/recall-prompt";
import {
	createPartyRecallViews,
	PARTY_RECALL_LAYOUT,
	PARTY_RECALL_ROW_ID,
	PARTY_RECALL_SLOT_COUNT,
	PARTY_RECALL_SUMMON_ID
} from "./hud/party-recall-view";
import { createLetterHud, LETTER_BODY_EDIT } from "./hud/letter-hud";
import {
	attendantTalkRows,
	godRecallStatusColor,
	godRecallStatusHelp,
	godRecallStatusLabel,
	godRecallWaitLabel
} from "@/engine/foundation/gameplay/party-recall";
import type { SocialState } from "@/engine/foundation/gameplay/social";
import { markupLines, messageBoxLines, textMessageBoxLayout } from "@/engine/foundation/ui/text-message-box";
import { ACHIEVEMENTS_OPEN_ID, featureMenuEntries } from "@/engine/foundation/ui/feature-menu";
import {
	bagTabRow,
	INVENTORY_BAG_TABS,
	inventoryLattice,
	inventorySlots
} from "@/engine/foundation/ui/inventory-layout";
import { fillMarkup, groupedNumber, guideTokens, hasSml2Markup } from "@/engine/foundation/ui/guide-content";
import {
	ACADEMY_JOIN_BOX_KEYS,
	ACADEMY_JOIN_NO,
	ACADEMY_JOIN_YES,
	academyJoinBoxLines
} from "@/engine/foundation/gameplay/academy-join";
import { carriedRow, createPrizePrompt } from "./hud/storage-carry";
import type { AssetOwner } from "@/engine/contracts/assets";
import type { SessionCommand, ServerRecord, CharacterRecord } from "@/engine/contracts/session";
import type {
	UiView,
	UiFrameProbe,
	UiEvent,
	UiRect,
	UiQuad,
	UiControl,
	UiSemantics,
	UiScene,
	UiExtensions
} from "@/engine/contracts/ui";
import type { EntityState } from "@/engine/contracts/world";
import type { UiTexture } from "@/engine/contracts/texture";

// CIFCosInfo_RefreshSatietyDependentStats (6A4600) font colour 0xFF999999.
const COS_LOW_SATIETY = [ 0x99 / 255, 0x99 / 255, 0x99 / 255, 1 ] as const;
// Port-only, not native (owner 2026-10-15, Experimental "Grey disabled
// tabs"): a disabled tab's dimmed look. Natively a disabled tab draws like an
// unselected one (SetStateTextures 5376A0 falls back to the off texture at
// 53784F). The dim borrows the original's own disabled-face alpha 0x80
// (CIFButton_SetEnabledWithFaceAlpha 541640) and grey label 0xFF999999.
// No video option combo is open (slot -1 is the screen-size combo;
// slot -2 is the later client's brightness spin, #3908).
const VIDEO_COMBO_CLOSED = -99;
const VIDEO_SCROLL_MAX = optionVideoRows().length - VIDEO_VISIBLE_ROWS;
// Port-only, not native (v1.696 interface, #5118): the later Input grid's row count.
const INPUT_LABEL_COUNT = inputLabels().length;
const ROOT = "Media/";
// The com_button file and its faces (the BUTTON_FOCUS family below).
const BUTTON_FILE = ROOT + "interface/ifcommon/com_button.ddj";
const BUTTON = nativeImage( BUTTON_FILE );
// 683B40 assigns the notice root this texture after creating it.
const MALL_NOTICE_FRAME = nativeImage( ROOT + "interface/mall/mall_communicate.ddj" );
// A disabled renewal mall button's picture: the later art has no disable
// face for every button, so the base face is drawn dimmed.
const RENEWAL_DISABLED = [ 0.5, 0.5, 0.5, 1 ] as const;
// The classic My information rows as [caption, black box, unit] control ids
// (ifitemmallmyinfo); earned silk rides the Point row's place. Captions and
// hover help are foundation/ui/mall-wallet.ts's.
const MALL_SILK_ROW = [ 20, 6, 13 ] as const;
const MALL_BONUS_SILK_ROW = [ 21, 16, 15 ] as const;
const MALL_EARNED_SILK_ROW = [ 22, 17, 19 ] as const;
// How far below its box a card name's second line may draw: the font's
// descenders (g, p, y) under a 13-pixel pitch. The price row starts 7
// pixels below the box.
const RENEWAL_NAME_DESCENT = 4;
const PARTS = frameParts();
// The message boxes' background tile URL (party-proposal owns the file).
const MESSAGE_TILE_URL = nativeImage( MESSAGE_TILE );
// A nativeFrame texture field carries a published part prefix, not a
// file: the msgbox frame's, cut from its first part's owner URL (the
// same derivation as the icon lane's root in runtime/ui/resources).
const MESSAGE_FRAME_TEXTURE = nativeImagePrefix( MESSAGE_FRAME );
// The Contributor login prompt's copy (port-only, not native; owner
// 2026-11-14): the client has no text rows for it, so hudCopy serves
// these keys. The account names stay off the wire, so the prompt names
// no account.
// The Styria Clash windows' copy (port-only, not native; #3648 slice
// 5): the client has no text rows for the arena, so hudCopy serves
// these keys. The wordings the later client's own tables evidence
// are carried as they stand ("Styria Clash", "Join Styria Clash",
// "Cancel Registration", "Registration completed.", "Styria Clash
// Results", "Styria Clash Rewards", "Skill exp : %d"); the rest is
// the port's English for the manager's rules.
const STYRIA_COPY: Readonly<Record<string, string>> = {
	UIIT_STT_ARENA_JOB_WAR: "Styria Clash",
	UIIT_PORT_STYRIA_APPLY: "Join Styria Clash",
	UIIT_PORT_STYRIA_CANCEL: "Cancel Registration",
	UIIT_PORT_STYRIA_PROMPT:
		"Hunters and Thieves fight over the treasure of Styria. The side holding more treasure when the clock ends wins.",
	UIIT_PORT_STYRIA_WAITING: "Waiting for the arena...",
	UIIT_PORT_STYRIA_DESC:
		"Earn points by opening treasure boxes and\ndefeating the opposing team. The side with\nmore points when the clock ends wins.",
	UIIT_PORT_STYRIA_OPENS_IN: "Registration opens in",
	UIIT_PORT_STYRIA_STARTS_IN: "Starts in",
	UIIT_PORT_STYRIA_APPLICANTS: "Applicants",
	UIIT_PORT_STYRIA_YOUR_SIDE: "Your side",
	UIIT_PORT_STYRIA_APPLIED: "Registration completed.",
	UIIT_PORT_STYRIA_SUIT_HINT: "Wear a job suit to fight for its side.",
	UIIT_PORT_STYRIA_TIME_LEFT: "Time left",
	UIIT_PORT_STYRIA_RESULT: "Styria Clash Results",
	UIIT_PORT_STYRIA_REWARDS: "Styria Clash Rewards",
	UIIT_PORT_STYRIA_SKILL_EXP: "Skill exp : %d",
	UIIT_PORT_STYRIA_JOB_EXP: "Job EXP : %d",
	UIIT_PORT_STYRIA_WIN: "Victory",
	UIIT_PORT_STYRIA_LOSE: "Defeat",
	UIIT_PORT_STYRIA_DRAW: "Draw",
	UIIT_PORT_STYRIA_CONFIRM: "Confirm"
};
// The About Guild and GP history copy (v1.696, #3917): the later
// client's own rows, which neither the v1.150 catalogue nor the
// skin's later table carries, so hudCopy serves them as they stand in
// the later Media text. The one port-written row (the history page's
// hint) is keyed UIIT_PORT_* like the other port copy.
const GUILD_HISTORY_COPY: Readonly<Record<string, string>> = {
	UIIT_PAG_GUILD_INTRODUCE: "About Guild",
	UIIT_STT_GUILD_INTRODUCE_TIP:
		"The content in About Guild will be displayed in the fortress tool tip in the world map upon occupying the fortress.",
	UIIT_STT_GUILD_INTRODUCE_LIMIT: "Max. number of characters (%d/%d)",
	UIIT_MSG_GUILD_INTRODUCE_CHANGE: "About Guild has been updated.",
	UIIT_MSG_GUILD_INTRODUCE_ERR: "Cannot edit About Guild",
	UIIT_STT_MAP_FORTRESS_GUILD_INTRODUCE: "About Guild: %s",
	UIIT_STT_GUILD_GP_HISTORY: "GP Usage History",
	UIIT_MSG_GUILD_GP_HISTORY: "[%s] has spent [%d] GP for [%s]. (%d/%d/%d %d:%d)",
	UIIT_STT_FORTRESS_GP_HISTORY_STRUCTURE: "Fortress Structures",
	UIIT_STT_FORTRESS_GP_HISTORY_NPC_EMPLOYMENT: "Fortress NPC Employment",
	UIIT_STT_FORTRESS_GP_HISTORY_GUARD_EMPLOYMENT: "Fortress Guard Employment",
	UIIT_STT_FORTRESS_GP_HISTORY_FORTRESS_ITEM_CREATE: "Fortress Items Production",
	UIIT_STT_FORTRESS_GP_HISTORY_GROWTH: "Guild Growth",
	UIIT_STT_FORTRESS_GP_HISTORY_DUNGEON: "Cave of Discipline (Fortress Instance Dungeon)",
	UIIT_STT_FORTRESS_GP_HISTORY_GUILD_ITEM_BUY: "Guild Item Purchases",
	UIIT_STT_FORTRESS_GP_HISTORY_ETC: "Misc.",
	UIIT_PORT_GUILD_GP_HISTORY_HINT: "No GP usage history has been read yet. Read it at a guild manager."
};
const FRAME = ROOT + "interface/frame/mframe_wnd_";
// The frame ring's part files, spelled by the native-image owner.
const framePart = ( prefix: string ) => ( p: string ) => nativeImage( prefix + p + ".ddj" );
// The bug reporter (issue #90): its chat command and its Option window row.
const BUG_COMMAND = /^\/bug(?:\s+|$)/i;
const BUG_REPORTS_DISABLED = "Bug reports are disabled on this server.";
const BUG_REPORTS_UNAVAILABLE = "Connecting to the bug reporter; the report window opens as soon as it answers.";
// Port-only (#3907): shown when the under-minimap CIFMacroSystemGuide click
// cannot open (Experimental row off, or the shard never replayed SRO_AUTO_MACRO).
const MACRO_UNAVAILABLE = "The SRO Macro is not available on this server.";
// The skin change scroll's window (CIFChangePlayerModel).
const SKIN_PANEL = "Skin change";
// CIFWholeChat, the Global Chatting item's window, and its line's edit box.
const GLOBAL_CHAT_PANEL = "Global chat";
const GLOBAL_CHAT_TEXT = "wholechat-text";
// The weapon switch box (port-only, weapon-switch.ts): its race and kind
// rows' control prefixes, the kind step's Back, and its English lines.
const WEAPON_SWITCH_RACE_PREFIX = "weapon-switch-race:";
const WEAPON_SWITCH_KIND_PREFIX = "weapon-switch:";
// The race switch confirmation's question (port-only, race-switch.ts).
const RACE_SWITCH_QUESTION = "Switch this item to the other race?";
const WEAPON_SWITCH_BACK = "Back";
const WEAPON_SWITCH_TITLE = "Weapon Switch";
const WEAPON_SWITCH_RACE_QUESTION = "Choose the race of the new weapon.";
const WEAPON_SWITCH_QUESTION = "Choose the new kind of weapon.";
// The name-change scroll's entry window (#1689, port-only): the
// CIFWholeChat frame under its own title and edit box.
const RENAME_PANEL = "Name change";
const RENAME_TEXT = "rename-text";
// CIFSpecialtyDeal, the trade goods window, and its quantity edit (control 30).
const SPECIALTY_DEAL_PANEL = "Specialty deal";
const SPECIALTY_DEAL_COUNT = "specialty-deal-count";
// CIFFortressWarApplyWnd, opened by the fortress official's answer.
const FORTRESS_WAR_PANEL = "Fortress war application";
const FORTRESS_SCHEDULE_PANEL = "Fortress war schedule";
// CIFTaxManagement, the fortress manager's first row (fortress-tax-hud.ts).
const FORTRESS_TAX_PANEL = "Fortress tax";
// The manager's cave window (port-only, #5880; fortress-dungeon-hud.ts).
const FORTRESS_DUNGEON_PANEL = "Cave of Discipline";
// The manager's introduction window (port-only, #5341;
// fortress-intro-hud.ts) and its edit box's control.
const FORTRESS_INTRO_PANEL = "Fortress Introduction";
const FORTRESS_INTRO_TEXT = "fortress-intro-text";
const FORTRESS_MAP_PANEL = "Fortress map";
// 65E660: the fortress map's page view, inset (3, 2) in its frame control.
const FORTRESS_MAP_VIEW = [ 3, 2, 0x260, 0x182 ] as const;
// GDR_FORTRESS_MAP_SPECIAL_STA_STR (0x3C), the structure's feature text.
const FORTRESS_MAP_FEATURE_ID = 0x3c;
// 65DC6A: the feature text's extra pixels between lines (CGFontTexture +0x30,
// which 7824F0 adds to the font height at every wrapped or "\n" line).
const FORTRESS_MAP_FEATURE_LINE_GAP = 8;
// 64F3B0: each type popup row past the second adds 0x1E pixels.
const FORTRESS_TYPE_ROW = 0x1e;
const FORTRESS_TAX_AMOUNT = "fortress-tax-amount";
// CIFFortressMakeItemWnd, the smith's and trainer's production window
// (fortress-production-hud.ts), and its count box's edit (MsgBoxMakeItem 116).
const FORTRESS_PRODUCTION_PANEL = "Fortress production";
const FORTRESS_PRODUCTION_COUNT = "fortress-production-count";
// 52C870 mode 0xA: the count edit takes two characters.
const FORTRESS_PRODUCTION_COUNT_LENGTH = 2;
// 52A960: the make-item box is CIFMessageBox's Create client (16,40,284,122)
// inside its frame.
const FORTRESS_PRODUCTION_BOX: readonly [number, number] = [ 316, 178 ];
// 52A7E0 caps the levy edit at 64 characters.
const FORTRESS_TAX_AMOUNT_LENGTH = 64;
// CIFJobRank and CIFJobContributionRank share one panel (job-hud.ts).
const JOB_RANK_PANEL = "Job ranking";
// The guild window's command button 102 and the notice the window's ban
// raises for the master or oneself (5E4C30 → 703DD0: 0x10/0x1F).
const GUILD_AUTHORITY_BUTTON = 102;

/*
================
authorityLabel

CIFGuildMember_RefreshButtons (5E1E80) relabels the authority button: the
master gives authority (UIIT_CTL_GUILD_UNION_CHAT_GRANT), a member checks
it (…_CONFIRM); the layout's UIIT_CTL_AUTHORITY_GRANT never shows.
================
*/
function authorityLabel( master: boolean ): string {
	return master ? "UIIT_CTL_GUILD_UNION_CHAT_GRANT" : "UIIT_CTL_GUILD_UNION_CHAT_CONFIRM";
}
// CIFNpcTalk_AppendFortressServiceRows (5D7AD0) and the employ question
// (5D3880) quote one fee for every fortress staff member: 0x7530 gold and
// 0xBB8 guild points.
const FORTRESS_STAFF_FEE_GOLD = 30000;
const FORTRESS_STAFF_FEE_GP = 3000;
// The hired-staff bits of the fortress staff flags the holder state
// carries (the values the employ question hires by): battle aide,
// smith, trainer. A staff row shows only while its bit stands (#5316).
const FORTRESS_STAFF_AIDE_BIT = 1;
const FORTRESS_STAFF_SMITH_BIT = 2;
const FORTRESS_STAFF_TRAINER_BIT = 4;
const JOB_ALIAS_PANEL = "Job alias";
// CIFJobAlias_OpenForMode (645E90): modify grows the window to 297 x 180
// and its background tile (id 5) to 265 x 124 for the AliasModify cost row
// (ids 40-43); create keeps the authored 297 x 165 and 265 x 109.
const JOB_ALIAS_MODIFY_HEIGHT = 180;
const JOB_ALIAS_MODIFY_BG_HEIGHT = 124;
const JOB_ALIAS_BG = 5;
const JOB_ALIAS_EDIT = 13;
const JOB_ALIAS_CHECK_BUTTON = 20;
const JOB_ALIAS_OK_BUTTON = 30;
const JOB_ALIAS_CANCEL_BUTTON = 31;
const JOB_ALIAS_COST = 43;
const JOB_ALIAS_MODIFY_ROW = [ 40, 41, 42, JOB_ALIAS_COST ];
// The smith's avatar magic option window (CIFGrantMagicAttributeWnd).
const GRANT_PANEL = "Magic option";
// The panels that show the bag in the main popup beside their own window, and
// every main popup page. One list each: the popup is drawn, takes its slots'
// input and moves by its title bar for exactly these panels (a hand-copied
// drag list once left the bag unmovable beside the warehouse).
const INVENTORY_POPUP_PANELS: readonly string[] = [
	"Inventory",
	"Shop",
	"Alchemy",
	GRANT_PANEL,
	"COS inventory",
	"Storage"
];
// Quests is not one: the quest list window (#4245) stands outside the main
// popup, so a stall opening the inventory tab leaves it open.
const MAIN_POPUP_PANELS: readonly string[] = [
	"Character",
	"Party",
	"Skills",
	"Actions",
	"Academy",
	...INVENTORY_POPUP_PANELS
];
// The windows in which a dragged bag item is carried as an icon under the
// pointer: every bag-popup panel, and CIFGhaCha, which embeds its own bag.
const ITEM_CARRY_PANELS: readonly string[] = [ ...INVENTORY_POPUP_PANELS, "Magic Pang" ];
// CIFStall_OnCreate (5A2D60): the "Sell goods" tab's rect in the window.
const STALL_TAB_X = 0x1c, STALL_TAB_Y = 0x56, STALL_TAB_W = 0x50, STALL_TAB_H = 0x18;
// The buyback strip's art (com_redeem_window) starts this far left of its
// first slot; a fitted "Repurchase" ends this far before the art.
const BUYBACK_STRIP_INSET = 4, BUYBACK_LABEL_GAP = 2;
// Port-only, not native (label fitting): the merchant's buyback
// label where no face fits "Repurchase" beside the strip (#3728).
const BUYBACK_SHORT_LABEL = "Buy back";
// A fitted Item Mall bag count starts this far right of its bag icon and
// ends inside mall_bar02's bevel, this many pixels from its right edge.
const MALL_SPACES_GAP = 2, MALL_BAR_BEVEL = 3;
// Item slot controls a carry can leave: inventory, avatar, storage, pet bag.
const BUTTON_FOCUS = nativeImageState( BUTTON_FILE, "_focus" ),
	BUTTON_PRESS = nativeImageState( BUTTON_FILE, "_press" ),
	BUTTON_DISABLE = nativeImageState( BUTTON_FILE, "_disable" );
const CLOSE_FILE = ROOT + "interface/ifcommon/com_windowclose.ddj";
const CLOSE = nativeImage( CLOSE_FILE ),
	CLOSE_PRESS = nativeImageState( CLOSE_FILE, "_press" ),
	CLOSE_FOCUS = nativeImageState( CLOSE_FILE, "_focus" );
// Sole owner of UI navigation, focus projection and pending UI intent. Gameplay is read-only.
/*
================
UiPorts

The one record createUi reads (#2516): the asset owner, the session
command sink, the scene and texture publication, the two base URLs, the
sound and persistence callbacks and the browser-only extensions. The
first six fields are required; the rest fall back per field through
defaultUiPorts.
================
*/
export interface UiPorts {
	assets: Pick<AssetOwner, "available" | "request" | "take" | "cancel" | "hdAvailable" | "installStatus">;
	commands: ( command: SessionCommand ) => void;
	publish: ( scene: UiScene | null ) => void;
	texture: ( id: string, image: UiTexture | null ) => void;
	base: string;
	apiBase: string;
	clickSound?: () => void;
	sound?: ( kind: "open" | "close" | "message" | "quest" ) => void;
	loadingVariant?: () => number;
	chooseTip?: ( count: number ) => number;
	saveOptions?: ( value: GameOptions ) => void;
	audioPreference?: ( value: AudioOptions, commit: boolean ) => void;
	saveSight?: ( value: SightMode ) => void;
	saveBindings?: ( value: InputOptions ) => void;
	saveVideo?: ( value: VideoOptions ) => void;
	saveBlocks?: ( value: readonly string[] ) => void;
	saveQuickslots?: ( value: ExtendedQuickslotOptions ) => void;
	// Port-only, not native (v1.696 interface, #5118): lazy browser quickslot storage.
	loadV1696Quickslots?: () => unknown;
	saveV1696Quickslots?: ( value: unknown ) => void;
	claimAltDigits?: ( on: boolean ) => void;
	extensions?: UiExtensions;
}

/*
================
defaultUiPorts

The defaults for every optional UiPorts field: silent sounds, the first
loading variant and tip, persistence sinks that drop their value and no
extensions. createUi falls back to these per field, exactly as its
defaulted parameters did before the record.
================
*/
export function defaultUiPorts(): Required<
	Omit<UiPorts, "assets" | "commands" | "publish" | "texture" | "base" | "apiBase">
> {
	return {
		clickSound: () => {},
		sound: () => {},
		loadingVariant: () => 1,
		chooseTip: () => 0,
		saveOptions: () => {},
		audioPreference: () => {},
		saveSight: () => {},
		saveBindings: () => {},
		saveVideo: () => {},
		saveBlocks: () => {},
		saveQuickslots: () => {},
		loadV1696Quickslots: () => null,
		saveV1696Quickslots: () => {},
		claimAltDigits: () => {},
		extensions: {}
	};
}

// The discs a CIFStaticWithPictureClip takes its alpha from (its +0x380,
// set by each window's OnCreate): pmi_face for the player (6B48B2) and
// the Item Mall (6BDB0B), pmi_pet_face for a pet (6B3828), qpt_face for a
// quick party slot (5BA64B), pt_face (popupArt.portrait) for the party
// windows (5B8E6B, CIFPartySlot_vf24).
const PICTURE_CLIP_PLAYER = nativeImage( ROOT + "interface/playerminiinfo/pmi_face.ddj" );
const PICTURE_CLIP_PET = nativeImage( ROOT + "interface/playerminiinfo/pmi_pet_face.ddj" );
const PICTURE_CLIP_QUICK_PARTY = nativeImage( ROOT + "interface/quickparty/qpt_face.ddj" );

/*
================
pictureClip

The mask of a CIFStaticWithPictureClip picture. Its draw (538600) samples
the picture on texture stage 0 and the face disc on stage 1, taking alpha
from the disc alone (stage 1 ALPHAOP SELECTARG1, ALPHAARG1 TEXTURE) over
the control's whole rect: a portrait or pet icon shows as a round face,
never as its square.
================
*/
function pictureClip( face: string, rect: UiRect ): NonNullable<UiQuad["mask"]> {
	return { texture: face, rect };
}

/*
================
WindowPaints

The frame primitives lent to the windows that draw from their own modules.
================
*/
type WindowPaints =
	& MacroPaint
	& StandingsPaint
	& AuthoredFormPaint
	& ExperimentalPaint
	& GameGuidePaint
	& PartyPaint
	& AutoPotionPaint
	& FortressProductionPaint
	& AlchemyPaint
	& QuestDetailsPaint
	& SkillsPaint
	& OptionPaint
	& WindowOpsPaint;

/*
================
authoredEditAlign

The editor alignment for an authored horizontal alignment (0 left, 1
centre, 2 right). The editor is transparent over the canvas drawing, so
its text layout must start where the drawing does (#4153).
================
*/
function authoredEditAlign( hAlign: number ): "left" | "center" | "right" {
	return hAlign === 2 ? "right" : hAlign === 1 ? "center" : "left";
}

/*
================
createUi
================
*/
export function createUi( ports: UiPorts ) {
	const portCopy = createPortCopy();
	const defaults = defaultUiPorts();
	const assets = ports.assets,
		commands = ports.commands,
		publish = ports.publish,
		texture = ports.texture,
		base = ports.base,
		apiBase = ports.apiBase,
		clickSound = ports.clickSound ?? defaults.clickSound,
		sound = ports.sound ?? defaults.sound,
		loadingVariant = ports.loadingVariant ?? defaults.loadingVariant,
		chooseTip = ports.chooseTip ?? defaults.chooseTip,
		saveOptions = ports.saveOptions ?? defaults.saveOptions,
		audioPreference = ports.audioPreference ?? defaults.audioPreference,
		saveSight = ports.saveSight ?? defaults.saveSight,
		saveBindings = ports.saveBindings ?? defaults.saveBindings,
		saveVideo = ports.saveVideo ?? defaults.saveVideo,
		saveBlocks = ports.saveBlocks ?? defaults.saveBlocks,
		saveQuickslots = ports.saveQuickslots ?? defaults.saveQuickslots,
		extensions = ports.extensions ?? defaults.extensions;
	const bugReport = extensions.bugReport;
	const experimental = createExperimentalHud();
	const gameWindows = createGameWindows( () => experimental.state().saved.flexibleGameWindows );
	// Port-only, not native (#3532): the Event Calendar's feed state.
	const eventCalendar = createEventCalendarHud();
	// Port-only, not native (#4962): the Changelog's catalogue state.
	const changelogHud = createChangelogHud();
	const noteList = createNoteList();
	const whatsNewHud = createWhatsNewHud();
	// Port-only (#3925): the title screens' maintenance notice feed.
	const maintenanceHud = createMaintenanceNoticeHud();
	// Port-only, not native (#3530): the Job Honor Rank window's state.
	const jobHonor = createJobHonorHud();
	// Port-only, not native (#3255): the Attendance Calendar window's state.
	const attendance = createAttendanceHud();
	// Port-only, not native (#3648): the Styria Clash windows' state,
	// and whether the manager's conversation stood open last frame
	// (the registration window opens on its edge).
	const styria = createStyriaHud();
	// Port-only, not native (#3910, the shard's SRO_BATTLE_ARENA): the
	// arena windows' state.
	const battleArena = createBattleArenaHud();
	// The v1.188 Collection Book (#4898, the shard's SRO_CAP110_TEMPLE):
	// the window's state, its selected theme and the story slot.
	const collectionBook = createCollectionBookHud();
	let styriaConversationWasOpen = false;
	/*
	================
	attendanceEntryState

	Port-only, not native (#3255): the calendar's entry in the feature
	menu beside the minimap is its only way in (no System menu row, owner
	2026-12-05). It stands on the Experimental attendance row while the
	world is up, and reads "due" until today is checked in. Before the
	shard's first snapshot nothing is known to be due.
	================
	*/
	function attendanceEntryState( world: boolean ): "due" | "done" | undefined {
		if ( !world || !experimental.state().saved.attendanceCalendar ) return undefined;
		const feed = attendance.state( Date.now() ).feed;
		return feed && !dayChecked( feed.checked, feed.today ) ? "due" : "done";
	}

	/*
	================
	attendanceNoticeState

	Port-only, custom (wave 1 slice 9): the reward notice, on its own
	Experimental row over the calendar's, while the world is up.
	================
	*/
	function attendanceNoticeState( world: boolean ) {
		const saved = experimental.state().saved;
		if ( !world || !saved.attendanceCalendar || !saved.attendanceNotice ) return undefined;
		return attendanceNotice( attendance.state( Date.now() ).feed, attendanceItemName );
	}

	const companionPotions = createCompanionPotions( pageStorage() );
	const autoPotion = createAutoPotionHud( {
		companion: companionPotions,
		saved: () => view?.gameplay?.autoPotion ?? null,
		send: sendGameplay
	} );
	let consolePhase: 0 | 1 | 2 | 3 = 0, consoleY = -112, consoleLast = 0, consoleText = "", gmObserved = 0;
	let consoleHistory: string[] = [], consoleHistoryIndex = 0;
	// The debug console window (hud/debug-console.ts, #2530): its lines,
	// debug bytes and camera-waypoint store.
	const debugConsole = createDebugConsole( {
		sendGameplay,
		useInventorySlot,
		extensions,
		worldClock: () => view?.gameplay?.worldClock,
		quickslotTime: () => quickslotTime
	} );
	const { appendConsoleLine, runDebugCommand } = debugConsole;
	let cameraWaypointsLoaded = false;
	let video = defaultVideoOptions(), videoDraft = video, videoScroll = 0, videoCombo = VIDEO_COMBO_CLOSED;
	let bindings = defaultInputOptions(), bindingDraft = bindings, bindingSelected = -1, bindingScroll = 0;
	let sight: SightMode = 0, sightDraft: SightMode = 0;
	let audioSaved = initialAudioOptions(), audioDraft = audioSaved;
	const blockList = createBlockListHud( {
		chat: () => view?.gameplay?.chat ?? null,
		nameRules: () => hud.data()?.nameRules,
		send: sendGameplay,
		save: names => saveBlocks( names ),
		notice: key => hudMessages.append( hud.data()?.strings[key] ?? "" ),
		warn: line => hudMessages.append( line )
	} );
	// The Friends tab (CIFFriend, community panel member +0x7DC): the selected
	// row's jid, the list scroll and the add/delete dialog.
	let friendSelected = 0, friendOffset = 0, friendInput = "";
	let friendDialog: "add" | "remove" | null = null;
	// 6A5990: the pet being named, and whether its name box or its
	// "can not change" confirm (6A59E0) is up.
	let petNameDialog: { readonly gid: number; readonly phase: "input" | "confirm"; } | null = null,
		petNameInput = "";
	let options = initialGameOptions(), optionDraft = options;
	let optionTab = 0;
	let optionScroll = [ 0, 0 ];
	let beginnerDraft = false;
	// The stall network's open list scroll range, as last drawn.
	let stallComboRange = 0;
	const commonWindowPaths = [
		BUTTON,
		BUTTON_FOCUS,
		BUTTON_PRESS,
		BUTTON_DISABLE,
		CLOSE,
		CLOSE_PRESS,
		CLOSE_FOCUS,
		...PARTS.map( p => nativeImage( FRAME + p + ".ddj" ) )
	];
	const frameChrome = {
		frame: FRAME,
		parts: PARTS,
		button: BUTTON,
		buttonFocus: BUTTON_FOCUS,
		buttonPress: BUTTON_PRESS,
		buttonDisable: BUTTON_DISABLE,
		close: CLOSE,
		closePress: CLOSE_PRESS,
		closeFocus: CLOSE_FOCUS
	};
	const frameCompactPolicy = { windowDrag: compactWindowDrag, closeControl: compactCloseControl };
	const combatGlyphPaths = damageTextAssets();
	let buffTick = -1;
	// Derived two-state presentation clock; body channel 4 remains authoritative.
	let berserkActor = 0, berserkStarted = 0, berserkLostAt = -1, berserkFrame = -1, berserkDisplayed = 0;
	let equipmentWarningPhase = 0, equipmentWarningDue = 0, equipmentWarningVisible = false;
	// Low HP/MP caution atlas (100 ms cells) animates on retained world frames too.
	let cautionVisible = false, cautionFrame = -1;
	// CIFBuffViewer owners keep their one-second diff state: the target window
	// (581330), each quick-party slot (5BA840), the attack pet mini window
	// (6B3920) and the local board's suppression refresh (6E12D0 timer 0xA ->
	// 6E64A0).
	const targetBuffs = createBuffViewer( targetBuffViewer() );
	let targetBuffState: BuffViewerState = emptyBuffViewer();
	const petBuffs = createBuffViewer( petBuffViewer() );
	let petBuffState: BuffViewerState = emptyBuffViewer();
	let skillIndex: { catalog: readonly SkillMetadata[] | undefined; lookup: SkillLookup; } = {
		catalog: undefined,
		lookup: skillLookup( undefined )
	};
	/*
	================
	skillsOf
	================
	*/
	const skillsOf = ( catalog: readonly SkillMetadata[] | undefined ) => {
		if ( skillIndex.catalog !== catalog ) skillIndex = { catalog, lookup: skillLookup( catalog ) };
		return skillIndex.lookup;
	};
	let partyBuffs = new Map<number, ReturnType<typeof createBuffViewer>>(),
		partyBuffStates = new Map<number, BuffViewerState>(),
		partyRoster = "";
	let boardSuppressed: ReadonlySet<number> = new Set(), boardSuppressionDue = 0;
	/*
	================
	stepBuffViewers
	================
	*/
	function stepBuffViewers( next: UiView, now: number ) {
		const game = next.session?.phase === "world" ? next.gameplay : undefined,
			skill = skillsOf( game?.skillCatalog ),
			effects = game?.attachedEffects ?? [];
		/*
		================
		mask
		================
		*/
		const mask = ( gid: number ) => gid ? game?.vitals.find( v => v.gid === gid )?.abnormal ?? 0 : 0;
		const target = game ? next.entities.find( e => e.gid === game.target ) : undefined;
		// 5814D0: only CICMonster, CICCos and CICUser targets show the viewer.
		const subject = target && [ "monster", "cos", "player", "local-player" ].includes( target.kind ) ?
			target.gid :
			0;
		let changed = false;
		const targetState = targetBuffs.step( subject, now, effects, mask( subject ), skill );
		if ( targetState !== targetBuffState ) {
			targetBuffState = targetState;
			changed = true;
		}
		// 6B3AD0 / 6B3920: CIFPetMiniInfo resolves the bound attack pet through
		// GidObjectRegistry_FindEntityByGid and clears GDR_PET_MINI_BUFF when absent.
		const petGid = petMiniInfo( game?.cosRecords, undefined )?.gid ?? 0,
			petSubject = petGid && next.entities.some( e => e.gid === petGid ) ? petGid : 0,
			nextPetState = petBuffs.step( petSubject, now, effects, mask( petSubject ), skill );
		if ( nextPetState !== petBuffState ) {
			petBuffState = nextPetState;
			changed = true;
		}
		// 5BCBB0 rebuilds every slot whenever the roster is rearranged.
		const members = game?.social?.leader ? partyMembers( game ) : [],
			roster = members.map( m => m.id + ":" + m.name ).join( "," );
		if ( roster !== partyRoster ) {
			partyRoster = roster;
			partyBuffs = new Map();
			partyBuffStates = new Map();
			changed = true;
		}
		for ( const member of members ) {
			const gid = next.entities.find( e => e.kind === "player" && e.name === member.name )?.gid ?? 0;
			let viewer = partyBuffs.get( member.id );
			if ( !viewer ) {
				viewer = createBuffViewer( partyBuffViewer() );
				partyBuffs.set( member.id, viewer );
			}
			const state = viewer.step( gid, now, effects, mask( gid ), skill );
			if ( state !== partyBuffStates.get( member.id ) ) {
				partyBuffStates.set( member.id, state );
				changed = true;
			}
		}
		if ( !game ) {
			if ( boardSuppressed.size ) {
				boardSuppressed = new Set();
				changed = true;
			}
		} else if ( now >= boardSuppressionDue ) {
			boardSuppressionDue += 1000;
			if ( boardSuppressionDue <= now ) boardSuppressionDue = now + 1000;
			const slots = (game.buffSlots ?? []).filter( slot => slot.effect.gid === game.localGid ).map( slot => ({
				kind: "buff",
				id: slot.effect.skill,
				serial: slot.serial,
				suppressed: boardSuppressed.has( slot.serial )
			}) );
			const flagged = new Set(
				boardSuppression( slots, collectActiveBuffs( effects, game.localGid, skill ), skill ).filter( slot =>
					slot.suppressed
				).map( slot => slot.serial )
			);
			if (
				flagged.size !== boardSuppressed.size || [ ...flagged ].some( serial => !boardSuppressed.has( serial ) )
			) {
				boardSuppressed = flagged;
				changed = true;
			}
		}
		return changed;
	}
	let recallConfirm: number | null = null;
	let buffDismiss: { skillId: number; instance: number; } | null = null;
	// The saved Academy buff's pass question (6E2840's simple-box type 9).
	let academyBuffPass = false;
	let loading: LoadingPresentation | null = null;
	let loadingGeneration = 0, loadingTravelRevision: number | undefined;
	// The europe variant the next plain load draws, chosen a load ahead so
	// only that background is kept decoded (mission-loading.ts loadingArtDemand).
	let nextLoadingVariant = loadingVariant();
	// A restart, exit or logout was asked for: character select or the title
	// follows after the server's countdown, so their loading art is warmed.
	let leaveRequested = false;
	/*
	================
	takeLoadingVariant

	The variant this load shows; the next one is drawn now, from the same
	distribution native draws at the load itself.
	================
	*/
	const takeLoadingVariant = () => {
		// Port-only, not native: the saved preference filters this load's artwork.
		const variant = experimental.state().saved.safeLoadingScreen ? 1 : nextLoadingVariant;
		nextLoadingVariant = loadingVariant();
		return variant;
	};
	const levels = feedbackLevels();
	const notificationBanner = createNoticeBanner( "notificationBanner" ),
		uniqueBanner = createUniqueBanner(),
		questBanner = createQuestBanner( createUniqueBanner() ),
		questTimers = createQuestTimers();
	const cosHud = createCosHud();
	const mallUse = createMallUseHud();
	const magicCubeHud = createMagicCubeHud();
	// Port-only (#3911): the Alchemy window's Socket page.
	const socketPage = createSocketPage();
	const socketSkillHud = createSocketSkillHud();
	const autoPotionInput = createAutoPotionInput();
	const repairHud = createRepairHud();
	const skinHud = createSkinChangeHud();
	const globalChatHud = createGlobalChatHud();
	// Port-only (SRO_CHAT_ITEM_LINKS): the links waiting in the chat editors.
	const chatLinkHud = createChatLinkHud();
	const renameHud = createNameChangeHud();
	const reverseScrollHud = createReverseReturnHud();
	const specialtyDealHud = createSpecialtyDealHud();
	let specialtyCombo = false;
	const jobHud = createJobHud();
	const fortressWarHud = createFortressWarHud();
	const fortressScheduleHud = createFortressScheduleHud();
	const fortressTaxHud = createFortressTaxHud();
	const fortressDungeonHud = createFortressDungeonHud();
	const fortressIntroHud = createFortressIntroHud();
	const fortressBlessingHud = createFortressBlessingHud();
	const fortressMapHud = createFortressMapHud();
	const fortressProductionHud = createFortressProductionHud();
	// The step clock the production window counts down on, and the second it
	// last drew (65A5E0 runs on a 1000 ms timer).
	let productionClock = 0, productionSecond = -1;
	// The last reinforcement outcome shown, the effect it started, and the
	// step clock the effect plays on (62B0B0, alchemy-result.ts).
	let alchemyOutcomeSeen = 0, alchemyClock = 0;
	let alchemyEffect: { readonly flags: number; readonly startedAt: number; } | null = null;
	/*
	================
	alchemyFusing

	Whether a reinforcement runs (native +0x378): from the press through the
	prepare effect and the answer (the worker's pending) until the result
	effect has played (62C350 timer 0xA clears it at 625260). 62AFA0 ignores
	the Fuse press and 62B6F0 refuses a slot drop meanwhile.
	================
	*/
	function alchemyFusing() {
		// The server's port-only quick rule (alchemy.ts quickFuse) waits for
		// the answer only, never for the result effect.
		const waitsForEffect = alchemyEffect !== null && view?.gameplay?.alchemy?.quick !== true;
		return !!view?.gameplay?.inventoryPending || waitsForEffect;
	}
	/*
	================
	socketPressed
	================
	*/
	function socketPressed( press: SocketPagePress | null ) {
		if ( press?.refusal ) hudMessages.append( hudCopy( press.refusal ) );
		if ( press?.command ) sendGameplay( press.command );
	}
	const fortressStaffHud = createFortressStaffHud();
	const unionHud = createUnionHud();
	const guildWarHud = createGuildWarHud();
	const exchangeHud = createExchangeHud();
	const gachaHud = createGachaHud();
	const stallHud = createStallHud();
	const grantPowerHud = createGrantPowerHud();
	const compositeItemHud = createCompositeItemHud();
	// Port-only, not native: a unique kill's damage ranking (SRO_UNIQUE_DAMAGE_RANK).
	const uniqueRankHud = createUniqueRankHud();
	const uniqueStatusHud = createUniqueStatusHud( () => extensions.uniqueNotifyBook?.() ?? {} );
	const uniqueHistoryHud = createUniqueHistoryHud();
	const dynamicRankingHud = createDynamicRankingHud();
	// Port-only, custom (SRO_PVP_QUEUE): the ranked duel's HUD state.
	const pvpDuelHud = createPvpDuelHud( { experimental, overlayBottom: pvpDuelOverlayBottom } );
	// The later client's Title window (#3502): its pick and scroll.
	const titleWindowHud = createTitleWindowHud();
	// The v1.696 client's Server Mission gauge (CNIFServerEvent, 0x34F2): native, no row.
	const serverEventHud = createServerEventHud();
	// Port-only, custom (SRO_SERVER_MISSIONS): the Server Mission gauge (server-mission-hud.ts).
	const serverMissionHud = createServerMissionHud( {
		book: () => extensions.serverMissionGaugeBook?.() ?? {},
		save: ( character, hidden ) => extensions.saveServerMissionGauge?.( character, hidden ),
		copy: hudCopy,
		paint: frameDraw,
		togglePanel: () => setPanel( "Server Mission", "toggle" ),
		closePanel: () => panel === "Server Mission" && setPanel( "" ),
		showOnMap: centre => {
			mapHud.showZone( centre );
			setPanel( "Map" );
		}
	} );
	// Port-only, not native (#3907): the v1.696 SRO Macro windows (SRO_AUTO_MACRO).
	const macroMenuHud = createSroMacroHud();
	const recoveryHud = createSroMacroHud( true );
	let sroMacroHud = macroMenuHud;
	let recoveryEnabled = false;
	// T can sit beside Inventory. Suspend any unsaved Hunt/Skill editor rather than committing it.
	function closeRecovery() {
		recoveryHud.reset();
		sroMacroHud = macroMenuHud;
		dirty = true;
	}
	// Port-only, not native (SRO_CONSIGNMENT, #3529): the consignment market.
	const marketHud = createMarketHud();
	const guildManagerHud = createGuildManagerHud();
	const guildNoticeHud = createGuildNoticeHud();
	const magicOptionHud = createMagicOptionHud();
	const slotEffects = createSlotEffectClock();
	const spGauge = createSkillGauge();
	const skillTraining = createSkillTrainingCache();
	const withdrawal = createWithdrawalDialog();
	const mapTeleport = createMapTeleport();
	const gmHelper = createGmHelper();
	// The worker repeats a GM's catalogue until this owner acknowledges the
	// exact object it consumed; a new entry builds a new object.
	let gmCatalogSeen: GmCatalog | null = null, gmCatalogAcked = false;
	const mapHud = createWorldMapHud( { assets, base, experimental, saveExperimental: extensions.saveExperimental } );
	const gauges = createGaugePresentation();
	const regionBanner = createRegionBanner();
	// The level-up quest notice (hud/quest-info.ts): icon, then window.
	const questInfo = createQuestInfo();
	// The quest list window owns its native-layout instances once its
	// layouts decode; null until then keeps the Quests panel empty
	// while the layout demand is in flight (#4245).
	let questList: ReturnType<typeof createQuestList> | null = null;
	const statusScroll = createMessageScroll( "status-scroll" );
	const hudMessages = createHudMessages( chooseTip, statusScroll.followTail );
	const speech = createSpeech();
	let academyWasVisible = false;
	// The last AcademyState.opened seen: an accepted opening (0xB2EC [1])
	// opens the Academy tab (76FBA0 -> CGInterface_OpenAcademyTab 69C810).
	let academyOpenedSeen = 0;
	const academyHud = createAcademyHud();
	const hud = createHudResources( assets, base ),
		guideResources = createGuideResources( assets, base ),
		resLayoutResources = createResLayoutResources( assets, base ),
		// Port-only, not native (v1.696 interface, #5118): optional resources.
		v1696Resources = createV1696Resources( assets, base, resLayoutResources ),
		minimapResources = createMinimapResources( assets, base ),
		stallCategories = createStallNetworkCategories( assets, base );
	// Port-only, not native (v1.696 interface, #5118): one skin owner.
	const skin = createInterfaceSkin( { experimental, resources: v1696Resources } ), interfaceSkin = skin;
	const stallNetworkV1696 = createStallNetworkV1696Views();
	// Port-only, not native (v1.696 interface, #5118): the later party summon
	// window's view owner; nothing is built while its layout is away.
	const partySummonV1696 = createPartySummonV1696Views();
	const partyRecallViews = createPartyRecallViews();
	// Port-only, not native (v1.696 interface, #5118): the later party move
	// window's view owner; nothing is built while its layout is away.
	const reversePartyV1696 = createReversePartyV1696Views();
	const optionWindowV1696 = createOptionWindowV1696( skin );
	const npcPanel = createNpcPanel(), windowPlacement = createWindowPlacement();
	// The warehouse window's page (storage-panel.ts).
	const storagePanel = createStoragePanel();
	const v1696Windows = createV1696Windows( { resLayouts: resLayoutResources, skin, images: v1696Resources.images } );
	const resurrectionPrompt = createResurrectionPrompt();
	const instancePrompt = createInstancePrompt();
	/*
	================
	instanceBoxFrame

	The quest instance prompt's frame: the simple message box around its
	question (7644E0 -> 6888C0), wrapped and measured as simpleMessageBox
	draws it, so the drag moves the box the draw shows.
	================
	*/
	const instanceQuestionText = () => hudCopy( instanceQuestion()[0]! );
	const instanceBoxFrame = ( width: number, height: number, position: readonly [number, number] | null ) =>
		textMessageBoxLayout(
			width,
			height,
			messageBoxLines( [ instanceQuestionText() ], value => text.run( value ).width ).map( value =>
				text.run( value ).width
			),
			position
		).frame;
	// The party summon window and its invitation box (#3918).
	const partySummonPrompt = createPartySummonPrompt();
	const partySummonHud = createPartySummonHud(), partyAppointHud = createPartyAppointHud();
	// The Forgotten World recall roster and its status labels (#4896).
	const partyRecallHud = createPartyRecallHud();
	const itemMall = createItemMall(), mallDoll = createMallDoll();
	// CIFMallNotifyWnd (mall-notify.ts): "pending" until the session's first
	// world entry decides it, as 683B40's +0x6FC latch; then shown or closed.
	// Deliberate deviation (owner, 2026-10-28): a close is remembered per
	// account until the next release (mall-notice-memory.ts).
	let mallNotice: "pending" | "open" | "closed" = "pending";
	// CIFEventInterface (547750) rides the same +0x6FC latch: on the
	// session's first world entry the gate window (type 0) is created
	// unconditionally and the PC-room one (type 1) when the player is
	// PC-room eligible (862A80); each closes with its own button.
	let eventGate: "pending" | "open" | "closed" = "pending";
	let eventPcRoom: "pending" | "open" | "closed" = "pending";
	const mallNoticeStorage = extensions.mallNoticeStorage === undefined ? pageStorage() : extensions.mallNoticeStorage;
	const mallNoticeRevision = extensions.clientRevision ?? stampedClientRevision();
	const windowWarm = createWindowWarm();
	/*
	================
	declareTitleWarmArt

	The Title window's later-client chrome joins the warm demand (#5467)
	once the later art's index is armed: by the v1.696 interface at world
	entry, or by the window's own first open on the default interface,
	which never requests later art before that (interface-skin-ui.test.mjs).
	Its art is named by its layout, not by a static list (title-window-view.ts
	titleWindowWarmArt). The layout lands after declare()'s one offer, so
	it joins through add(), once per world session (titleWarmAdded,
	cleared with the warm set).
	================
	*/
	let titleWarmAdded = false;
	function declareTitleWarmArt() {
		if ( titleWarmAdded ) return;
		const images = v1696Resources.images();
		if ( !images ) return;
		resLayoutResources.request( "res-ui-v1696", "title_main", images );
		const layout = resLayoutResources.take( "res-ui-v1696", "title_main" );
		if ( !layout ) return;
		windowWarm.add( titleWindowWarmArt( layout ) );
		titleWarmAdded = true;
	}

	const gameGuide = createGameGuideHud();
	const guideEvents = createGuideEventsHud( { send: sendGameplay, sound } );
	let academySelection = 0, academySort = "ID_BTN", academyAscending = true;
	let academyName = "", academyGrade = 5, academyKind = 2, academyCombo = 0;
	let academyFilter = { name: "", grade: 5, kind: 2 };
	const compactHud = createCompactHud();
	// Read once, as the renderer does for the phone display class: the primary
	// pointer's coarseness does not change while the interface lives. The
	// compact HUD is the touch layout; a fine pointer keeps the native HUD at
	// any window size (the underbar is scaled to fit instead).
	const displayClass = browserDisplayClass();
	const chatScroll = createMessageScroll( "chat-scroll" );
	const stallChatScroll = createMessageScroll( "stall-chat-scroll" ),
		stallMemberScroll = createMessageScroll( "stall-member-scroll", "head" );
	const chatLayoutCache = createRetainedLayout<ReturnType<typeof chatLayout>>(),
		statusLayoutCache = createRetainedLayout<ReturnType<typeof systemMessageLayout>>();
	// The chat wraps kept across rebuilds (#3176): the retained layout
	// above reuses a whole product; this keeps the per-line wraps for
	// the rebuilds a new line (or a blinking caret) still forces.
	const chatWrapCache = new Map<string, readonly string[]>();
	/*
	================
	wheelClaimedByWindow

	The wheel belongs to the topmost window at the pointer: a turn
	over any open window's drawn frame (its block) or over a control
	painted above the strips is that window's, never the chat's
	beneath it, whatever kind of window it is (#5165). The chat and
	status strips claim the wheel by their own bounds everywhere
	else, whatever page is open: any open panel used to starve the
	wheel over the chat outright, even where the panel nowhere
	covers it. The strips' own blocks and controls are the strips
	themselves, so a turn over their rows and scroll columns still
	scrolls.
	================
	*/
	function wheelClaimedByWindow( x: number, y: number ): boolean {
		if ( blocks.some( r => containsPoint( r, x, y ) && !chatHud.stripBlock( r ) ) ) return true;
		const top = topmostControlAt( controls, x, y );
		return !!top && !chatHud.stripControl( top );
	}
	/*
	================
	HudSection
	================
	*/
	type HudSection = { quads: UiQuad[]; controls: UiControl[]; blocks: UiRect[]; paths: string[]; };
	const playerLayoutCache = createRetainedLayout<HudSection>(), barLayoutCache = createRetainedLayout<HudSection>();
	const petLayoutCache = createRetainedLayout<HudSection>();
	const hudView = createHudView();
	const hudDraw = createHudDraw( frameDraw, gauges );
	let layoutResourcesRevision = 0;
	let chatTab = 0;
	let mapWorldLoading = false;
	const text = createUiText( assets, base );
	const title = createTitleUi( assets, base, () => skin.v1696(), text.font );
	let serverList = false,
		serverDraft = "",
		serverOffset = 0,
		hover: string | null = null,
		pressed: string | null = null;
	const resources = createUiAssets( assets, texture, base );
	// The Letter tab (hud/letter-hud.ts, #2513): its mailbox state and
	// windows; the coordinator keeps dispatch, gates and the frame.
	const letterHud = createLetterHud( {
		sendGameplay,
		text,
		hudCopy,
		root: ROOT,
		paint: frameDraw,
		focusEdit: ( id: string | null ) => {
			focus = id;
			focusRequest = { id, revision: ++focusRevision, caret: 0 };
		},
		resetSelection: () => {
			selection = [ 0, 0 ];
		}
	} );
	// Port-only, not native (v1.696 interface, #5118): later underbar.
	const underBarHud = createUnderBarHud( {
		resources,
		levels,
		spGauge,
		hudCopy,
		barLayoutCache,
		draw: hudDraw,
		skin,
		v1696: v1696Resources,
		route: id => activate( id ),
		runAction: id => executeAction( id ),
		collectionBook: () => collectionBook.on() && !!resLayoutResources.collection()
	} );
	const buffBoardHud = createBuffBoardHud( { resources, hudCopy, draw: hudDraw } );
	const durabilityWarningHud = createDurabilityWarningHud( { resources, hudCopy, draw: hudDraw } );
	let diagnosticError: string | null = null;
	// The world was on screen at the last step. A UI image still retrying
	// then draws nothing until it arrives: it is neither a loading failure
	// nor a client error (#2444). Before the world shows, entry waits on
	// the interface baseline, so a retry there still names itself.
	let worldShown = false;
	let minimapQueryKey = "";
	let deathIdentity = 0, deathDismissed = false, deathPosition: readonly [number, number] | null = null;
	let deathLifeAt = 0, deathStateAt: number | null = null, rebirthDue = false, deathRequested = false;
	let deathObserved: Pick<UiView, "session" | "gameplay" | "entities"> | null = null;
	// Self-rebirth prompt, native timing. LIFE=dead (0x3122) only arms CICharactor timer 0xE (5000 ms,
	// 777BFE). The death state begins when the fatal impact lands, or at zero HP with no fatal pending
	// (vitals deathState, 77A33A); entering it arms CICPlayer timer 0xF, the prompt 3000 ms later (864AE0).
	// Both edges come from snapshots, so camera-only frames advance the deadline without reading them.
	/*
	================
	stepRebirthPrompt
	================
	*/
	function stepRebirthPrompt( next: UiView, now: number ) {
		let changed = false;
		if (
			!deathObserved || deathObserved.session !== next.session || deathObserved.gameplay !== next.gameplay ||
			deathObserved.entities !== next.entities
		) {
			deathObserved = { session: next.session, gameplay: next.gameplay, entities: next.entities };
			const phase = next.session?.phase, local = next.gameplay?.localGid;
			const world = phase === "world" || (phase === "disconnected" || phase === "reconnecting") && !!local;
			const dead = world ?
				next.entities.find( e => e.gid === local && e.appearanceState?.[0] === 2 )?.gid ?? 0 :
				0;
			if ( dead !== deathIdentity ) {
				deathIdentity = dead;
				deathDismissed = false;
				deathRequested = false;
				deathPosition = null;
				focus = null;
				composing = false;
				deathLifeAt = now;
				changed = true;
			}
			if ( !(world && next.gameplay?.vitals?.find( v => v.gid === local )?.deathState) ) deathStateAt = null;
			else if ( deathStateAt === null ) {
				deathStateAt = now;
				// 864AD0 state 1: a death during the fortress war shows the revive count.
				const notice = fortressReviveNotice( next.gameplay?.fortress );
				if ( notice ) notificationBanner.show( notice );
			}
		}
		// Port-only: survival deaths and a ranked duel's fallen stand up without the rebirth prompt.
		const definition = (next.gameplay?.fortress?.worldId ?? 0) & 65535;
		const arena = next.gameplay?.pose?.regionId === 25580 && (definition === 30 || definition === 31);
		const due = !arena && !pvpDuelLiveMatch( next.gameplay?.pvpDuel, Date.now() ) && !!deathIdentity &&
			(deathRequested || now >= Math.min( deathStateAt ?? Infinity, deathLifeAt + 5000 ) + 3000);
		if ( due !== rebirthDue ) {
			rebirthDue = due;
			changed = true;
		}
		return changed;
	}
	/*
	================
	requestRebirthPrompt

	6B3E90 and corpse selection reach 6813E0: dead self-selection creates
	confirmation type 3 immediately, retaining it when already present.
	================
	*/
	function requestRebirthPrompt( gid: number ) {
		if (
			!gid || view?.session?.phase !== "world" || gid !== deathIdentity ||
			gid !== view.gameplay?.localGid || rebirthDue && !deathDismissed
		) return;
		deathRequested = true;
		deathDismissed = false;
		deathPosition = null;
		dirty = true;
	}
	let inviteIdentity = "",
		invitePosition: readonly [number, number] | null = null,
		disconnectPosition: readonly [number, number] | null = null;
	let noticeDialogSequence = 0,
		activeNoticeDialog: {
			readonly title: string;
			readonly lines: readonly string[];
			readonly answers?: import("@/engine/foundation/gameplay/system-notices").NoticeDialogAnswers;
			readonly arguments?: readonly string[];
			readonly localizedArguments?: readonly (string | null)[];
		} | undefined,
		noticeDialogPosition: readonly [number, number] | null = null,
		noticeDialogFrame: UiRect | null = null;
	let dollYaw = .100000001, avatarView = false;
	let tooltipMemo: {
		item: import("@/engine/contracts/gameplay").InventoryItem | undefined;
		skill: number;
		progression: import("@/engine/foundation/gameplay/progression").Progression | undefined;
		learned: readonly number[] | undefined;
		catalog: unknown;
		country: number | undefined;
		sex: number | undefined;
		sealUnderHeading: boolean;
		expansion: boolean;
		shipwreckFrom90: boolean;
		attackPets: boolean;
		setGroups: unknown;
		setEquipment: unknown;
		cooldownRows: unknown;
		cooldownSecond: number;
		fortressState: unknown;
		social: unknown;
		rows: readonly TooltipRow[];
		side: readonly TooltipRow[];
	} | null = null;
	// The item riding the cursor, by the slot control it left (slot:, avatar:,
	// storage-slot:, cos-slot:). A drag or a click-carry (the bridge's carry)
	// both move it; the release or the next press places it.
	let carriedItem: { source: string; slot: number; x: number; y: number; avatar?: boolean; } | null = null;
	// The structure target window's delete question (517750 -> 517CA0).
	let structureRemoval: { gid: number; action: number; fortress: number; name: string; kind: number; } | null = null;
	/*
	================
	followStorageMove

	Turns the warehouse or the bag to the page a quick move lands on
	(storageMovePages), so a port-only cross-page placement never looks like
	the item vanished.
	================
	*/
	function followStorageMove( move: StorageMove, game: NonNullable<UiView["gameplay"]> ) {
		const capacity = game.storage?.capacity ?? 0;
		const pages = storageMovePages( move, game, {
			storagePage: storagePanel.page( capacity ),
			bagPage: inventoryPage
		} );
		if ( pages.storagePage !== undefined ) storagePanel.show( pages.storagePage, capacity );
		if ( pages.bagPage !== undefined ) inventoryPage = pages.bagPage;
	}
	const localization = createLocalization( assets, base );
	// Port-only (#3255): an attendance reward's English name, the one its
	// reference row carries (the server resolves it, as for the bag); the
	// codename until the reference arrives.
	const attendanceItemName = ( reward: AttendanceReward ) => reward.name || reward.codename;
	let titleNotice: {
			status?: number;
			argument?: number;
			blockReason?: string;
			blockEnd?: string;
			until: number;
		} | null = null,
		uiNow = 0;
	let nextPoll = 0,
		lastSessionRevision = -1,
		serversRequested = false,
		serversRetryAt = 0,
		lastNativeTitleStatus: number | undefined,
		loginReplyPending = false;
	let view: UiView | null = null,
		revision = 0,
		dirty = true,
		disposed = false,
		focus: string | null = null,
		composing = false,
		selection = [ 0, 0 ];
	let lastProduct: {
		width: number;
		height: number;
		damageText: boolean;
		quads: readonly UiQuad[];
		semantics: import("@/engine/contracts/ui").UiSemantics;
	} | null = null;
	let demandCache: readonly string[] | null = null;
	let demandStamp: {
		phase: string | undefined;
		panel: string;
		hudData: ReturnType<typeof hud.data>;
		guideData: ReturnType<typeof guideResources.data>;
		warmSize: number;
		mapWarm: readonly string[] | null;
		mapIcons: unknown;
		mapLayout: unknown;
		inventory: unknown;
		avatarInventory: unknown;
		storageItems: unknown;
		cosRecords: unknown;
	} | null = null;
	/*
	================
	demandTail

	The texture demand finalize appends after the minimap tiles: the
	prewarm catalogues, the window warm-up set, the world map's art and
	every held item's icon. It is a function of a few identities and
	flags, and resources.step never re-reads an unchanged frozen demand,
	so the tail is built once and handed back frozen until an input
	moves; before, every assembly rebuilt the icon paths of every held
	item to learn nothing had changed. The inventories are gameplay
	records the presentation keeps identical while their contents stand
	(keepUnchanged), so identity is the content test. The stamp is the
	contract: an input read here without a stamp field would serve
	stale art, so each read above has its field below.
	================
	*/
	function demandTail(
		phase: string | undefined,
		panel: string,
		game: UiView["gameplay"]
	): readonly string[] {
		const hudData = hud.data(),
			guideData = guideResources.data(),
			demand = windowWarm.paths(),
			mapWarm = phase === "world" ? mapHud.warmPaths() : null,
			chosen = panel === "Map" ? chosenWorldMap( game, hudData ) : null,
			stamp = demandStamp;
		if (
			demandCache && stamp && stamp.phase === phase && stamp.panel === panel &&
			stamp.hudData === hudData && stamp.guideData === guideData &&
			stamp.warmSize === demand.size && stamp.mapWarm === mapWarm &&
			stamp.mapIcons === (chosen?.icons ?? null) &&
			stamp.mapLayout === (chosen?.layout ?? null) &&
			stamp.inventory === game?.inventory &&
			stamp.avatarInventory === game?.avatarInventory &&
			stamp.storageItems === game?.storage?.items &&
			stamp.cosRecords === game?.cosRecords
		) return demandCache;
		const tail: string[] = [];
		// Prewarm decoded authored artwork so hotkeys/sidebar changes stay
		// immediate. (Residency itself is derived from committed quads; this
		// catalogue is never the set of GPU-resident textures.)
		tail.push( ...hudData?.warmPaths ?? [], ...guideData?.warmPaths ?? [] );
		tail.push( ...demand );
		// The world map's warm art goes last: the minimap and everything else
		// the frame draws are requested first.
		if ( mapWarm ) tail.push( ...mapWarm );
		// An open map wants every tile a drag can reveal, even when it opened
		// before its warm build ran.
		if ( chosen ) tail.push( ...worldMapImagePaths( chosen.icons, chosen.layout ) );
		// Every item list the player already holds is warm, not only the bag:
		// a pet's bag, the avatar slots and an opened storage drew their icons
		// a few frames after their window (the icons were first demanded by the
		// window itself).
		for (
			const items of [
				game?.inventory,
				game?.avatarInventory,
				game?.storage?.items,
				...(game?.cosRecords ?? []).map( record => record.inventory )
			]
		) {
			for ( const item of items ?? [] ) {
				const path = iconPath( item.icon );
				if ( path ) tail.push( path );
			}
		}
		Object.freeze( tail );
		demandStamp = {
			phase,
			panel,
			hudData,
			guideData,
			warmSize: demand.size,
			mapWarm,
			mapIcons: chosen?.icons ?? null,
			mapLayout: chosen?.layout ?? null,
			inventory: game?.inventory,
			avatarInventory: game?.avatarInventory,
			storageItems: game?.storage?.items,
			cosRecords: game?.cosRecords
		};
		demandCache = tail;
		return tail;
	}
	let servers: readonly ServerRecord[] = [],
		roster: readonly CharacterRecord[] = [],
		selectedServer = "",
		selectedCharacter = "",
		account = "",
		password = "",
		endpoint = apiBase;
	const partySettings = createPartySettingsHud();
	let popupPosition: readonly [number, number] | null = null;
	/*
	================
	exchangeOpenNotes

	Port-only, not native (v1.696 interface, #5118): the later window's
	opening lines (0xa49310): START with the partner's name, then COMPARE in
	red when the partner is neither a friend nor in the own guild or union
	(0xa47c50). Inference: the port matches guild and union by name, as the
	target menu's ally test; the alias variant (NAME_WARNING) never applies.
	================
	*/
	function exchangeOpenNotes( next: UiView ) {
		const partnerGid = next.gameplay?.exchange?.partner, social = next.gameplay?.social;
		const partner = next.entities.find( e => e.gid === partnerGid ), guild = partner?.guildName;
		exchangeHud.note( EXCHANGE_START, partner?.name ?? "" );
		const trusted = !!partner && (!!next.gameplay?.friends?.rows.some( row => row.name === partner.name ) ||
			!!guild && (guild === social?.guild?.name || !!social?.alliances?.some( row => row.name === guild )));
		if ( !trusted ) exchangeHud.note( EXCHANGE_DISTRUST, "", true );
	}
	/*
	================
	mainPopupStart

	Port-only, not native (v1.696 interface, #5118): the later client opens
	Academy as its own window, not docked with the character pages, so under
	the skin Academy keeps its own placement frame, centred until dragged
	and never sharing the docked pages' remembered position. Inference: the
	v1.696 placement was not traced; centring is how its matching windows
	open. Every other page keeps the shared position or the native dock.
	================
	*/
	function mainPopupStart( page: string, width: number, height: number ): readonly number[] | null {
		if ( page !== "Academy" || !skin.v1696() ) return popupPosition;
		const size = mainPopupFrame( width, height, null );
		const r = windowPlacement.frame(
			ACADEMY_V1696_PLACEMENT,
			[ Math.max( 0, (width - size[2]) / 2 ), Math.max( 0, (height - size[3]) / 2 ), size[2], size[3] ],
			[ width, height ]
		);
		return [ r[0], r[1] ];
	}

	let socialName = "",
		socialSubject = "",
		socialContents = "",
		socialAmount = "",
		socialMember = 0,
		socialPage = 0,
		confirmSocial = "";
	// The Guild tab's member list scroll (ifguild.txt id 82): the first
	// visible row, one row per wheel tick or arrow click.
	// Whether the last frame drew the paged compact guild list instead of
	// the native window, so the wheel moves the list that is on screen.
	let guildMemberOffset = 0, compactGuildShown = false;
	// The GP history page's first row and the About editor (v1.696, #3917):
	// the editor's open stand and its draft; the standing text itself is
	// the social state's (0x3FD9).
	let gpHistoryOffset = 0, gpHistoryRange = 0, guildIntroduceOpen = false, guildIntroduceDraft = "";
	// The nickname box 0x17 asks about (5E35E0): the member and the nickname.
	let grantAsk: { readonly id: number; readonly member: string; readonly name: string; } | null = null;
	const prize = createPrizePrompt();
	// The crest delete's confirm box (52F460 types 0x16/0x19, #2282):
	// the bag row it asks about, revalidated when Yes answers.
	let crestDeleteAsk: { readonly slot: number; readonly refObjId: number; readonly kind: CrestDeleteKind; } | null =
		null;
	// The crest register's confirm box (52F460 types 0x15/0x18, #2282):
	// the bag row it asks about, revalidated when Yes answers.
	let crestRegisterAsk: {
		readonly slot: number;
		readonly refObjId: number;
		readonly kind: CrestRegisterKind;
	} | null = null;
	let goldAmount = "",
		confirmDrop = "",
		goldDialog: false | "drop" | "deposit" | "withdraw" | "exchange" = false;
	let groundDrop: { slot: number; refObjId: number; } | null = null;
	let splitStack: { slot: number; refObjId: number; quantity: number; } | null = null, splitAmount = "1";
	// Port-only, not native: the exchange count box, the divide box's twin
	// for how much of a stack goes on the table (stageExchangeItem).
	let exchangeCount: { slot: number; refObjId: number; quantity: number; } | null = null, exchangeAmount = "1";
	let shopOpenRequest: { gid: number; tab: number; revision: number; } | null = null;
	let shopWarning: MerchantWarning | null = null;
	const petBagHud = createPetBagHud();
	const storageTakeAllHud = createStorageTakeAllHud();
	// When the transport auto-potion last sent a use (worker clock).
	// 649C40: the buy-all progress box, up while a purchase past one stack deals.
	let allBuyProgress = false;
	let shopPage = 0, shopTab = 0, shopDialog = false, shopChoice: MerchantSelection | null = null, shopQuantity = "1";
	let shopPosition: readonly [number, number] | null = null;
	let cosTab = 1,
		cosDraft = 0,
		// The wolf whose training state this window last asked for (port-only).
		petTrainingAskedRef = 0,
		// The quickslot bar's own asks for that state (petStateAsk).
		petStateAsked: PetStateAsk = { ref: 0, asks: 0, atMs: 0 },
		cosBoundGid = 0,
		cosBoundMode: number | undefined,
		guildDialog = "",
		guildTab = 0,
		guildSort = 121,
		guildDescending = false,
		guildNameMode = 0;
	let alchemyMode: import("@/engine/contracts/item-process").AlchemyMode = "reinforce",
		alchemySlots: number[] = [],
		alchemyQuantity = "1",
		// The tabbed Alchemy box's tab and its dismantle confirmation
		// (v1.696, #3915); only read while the shard runs the box.
		alchemyTab: AlchemyBoxTab = "manufacture",
		alchemyConfirmDismantle = false,
		processPage = 0,
		gachaWasVisible = false;
	let selectedAction = 4000;
	const partyMatching = createPartyMatchingHud( {
		listings: () => view?.gameplay?.partyMatching,
		send: sendGameplay,
		whisper: beginWhisper
	} );
	const joinProgressHud = createJoinProgressHud();
	const academyForm = createAcademyFormHud( {
		open: () => panel === "Academy Matching" && partyForm.dialog() !== "request",
		own: () => view?.gameplay?.academy?.own,
		send: sendGameplay,
		blur: () => {
			focus = null;
		}
	} );
	const partyForm = createPartyFormHud( {
		game: () => view?.gameplay,
		strings: () => hud.data()?.strings ?? {},
		options: () => effectivePartyOptions( view?.gameplay?.social, partySettings.chosen() ),
		listed: () => partyMatching.listed(),
		send: sendGameplay,
		message: text => hudMessages.append( text ),
		blur: () => {
			focus = null;
		}
	} );
	const planner = createTrainingHud( sendGameplay );
	const questDetailsHud = createQuestDetailsHud( {
		questState: refId => view?.gameplay?.quests?.find( quest => quest.refId === refId )?.u10,
		reward: refId =>
			offeredReward(
				guideResources.data()?.questPresentation.records[refId]?.reward,
				view?.gameplay?.guide?.country
			),
		lineStep: () => text.height() + 5,
		refuse: key => hudMessages.append( hudCopy( key ), 0xffff7070 ),
		send: sendGameplay
	} );
	let skillTab = 0, selectedMastery = 0, skillScroll = 0;
	// The mastery last selected on each skill tab: a tab switch returns to
	// it, as the native window's per-tab mastery map does (5910F0 records
	// it, 591020 restores it or falls back to the tab's first mastery).
	const masteryByTab = new Map<number, number>();
	let selectedSkill = 0, skillPage = 0, trainingMode = false, clearHotbar = false;
	let carriedShortcut: { id: string; x: number; y: number; } | null = null;
	// Port-only (#3907): a bound SRO Macro potion icon lifted for drag-out clear.
	let carriedMacroSlot: MacroDrag | null = null;
	let quickslotTime = 0, quickslotTick = -1;
	// The extended bar's spot: the player's own or the right column's default.
	const extPlacement = createExtendedPlacement( {
		takeRemembered: ( width, height, extent ) =>
			windowPlacement.takeRemembered( "extendedQuickslot", width, height, extent )
	} );
	/*
	================
	askPetTrainingState
	================
	*/
	function askPetTrainingState( game: UiView["gameplay"] ) {
		// Different attack pets reuse the same band GID; refresh by reference identity.
		const attackPet = game?.cosRecords?.find( record => record.band === 3 && !record.dead && record.hp > 0 );
		if ( !attackPet ) petTrainingAskedRef = 0;
		fellowLoadoutHud.syncPet( attackPet, game, sendGameplay );
		const stateAsk = petStateAsk(
			petStateAsked,
			attackPet,
			game?.petTraining?.gid,
			Date.now()
		);
		petStateAsked = stateAsk.next;
		if ( stateAsk.ask && attackPet ) {
			petTrainingAskedRef = attackPet.refObjId;
			sendGameplay( {
				kind: "cos-training",
				gid: attackPet.gid,
				operation: PET_TRAINING_OP.state,
				arg: 2
			} );
		}
	}
	/*
	================
	persistQuickslots
	================
	*/
	function persistQuickslots() {
		saveQuickslots( {
			...extendedQuickslotHud.preferences(),
			position: extPlacement.position()
		} );
	}
	/*
	================
	persistWindowPositions

	Retire the placement session before UI teardown, including pagehide.
	leave() makes a later disposal after logout a no-op.
	================
	*/
	function persistWindowPositions( retire = true ) {
		if ( !view ) return;
		const root = hud.data()?.root;
		if ( !retire ) {
			// Native rejection saves before layout and before lazy children
			// exist. Asset admission must precede that authored-origin snapshot.
			if ( !root ) return;
			const own: Partial<
				Record<RememberedWindow, readonly [number, number]>
			> = {};
			for ( const window of rememberedWindows().slice( 0, 5 ) ) {
				const node = Object.values( root ).find( node => node.id === window.nativeId );
				if ( !node ) throw Error( "Missing eager window: " + window.key );
				own[window.key] = [ node.rect[0], node.rect[1] ];
			}
			const remembered = windowPlacement.snapshot( view.width, view.height, own );
			if ( remembered ) extensions.saveWindowPositions?.( remembered );
			return;
		}
		const popup = mainPopupFrame(
			view.width,
			view.height,
			popupPosition,
			underBarHud.popupLift(
				skin.v1696() && !!compactHudLayout( view.width, view.height, displayClass.coarsePointer )
			)
		);
		const own: Partial<
			Record<RememberedWindow, readonly [number, number]>
		> = {
			mainPopup: [ popup[0], popup[1] ],
			worldMap: mapHud.position(),
			...(gameGuide.position() ? { gameGuide: gameGuide.position()! } : {}),
			...(extPlacement.saveOrigin() ? { extendedQuickslot: extPlacement.saveOrigin()! } : {})
		};
		for (
			const [key, name, id] of [
				[ "store", "GDR_STORE", "Shop" ],
				[ "storageRoom", "GDR_STORAGEROOM", "Storage" ],
				[ "exchange", "GDR_EXCHANGE", "Exchange" ]
			] as const
		) {
			const frame = windowPlacement.read( "window-drag:" + id ), node = root?.[name];
			if ( frame && frame[2] > 0 ) own[key] = [ frame[0], frame[1] ];
			else if ( node ) {
				own[key] = [
					Math.trunc( view.width / 2 ) - Math.trunc( node.rect[2] / 2 ),
					Math.trunc( view.height / 2 ) - Math.trunc( node.rect[3] / 2 )
				];
			}
		}
		const remembered = windowPlacement.leave( view.width, view.height, own );
		if ( remembered ) extensions.saveWindowPositions?.( remembered );
	}
	let trackedQuest = 0;
	let chatText = "", chatTarget = "", chatChannel = 1, chatFeedbackObserved = 0;
	let caretDue = 0, caretVisible = true;
	let focusRevision = 0;
	let focusRequest: UiSemantics["focusRequest"];
	let windowMissing: string[] = [];
	// The minimap tiles at the player's pose, demanded behind the loading
	// screen; null while their catalogue loads. World entry waits on them.
	let minimapEntry: readonly string[] | null = [];
	const admittedWindows = new Map<string, HudSection & { key: string; }>();
	let panel: UiPanel | "" = "",
		// The production window stays open beside the main popup: it is a
		// window of its own (CIFFortressMakeItemWnd), the window keys toggle the
		// popup without looking at it (CGInterface_ToggleInventoryTab 69C8B0) and
		// a popup tab shows only the popup's panes (CIFMainPopup_ShowTab 589960).
		productionBeside = false,
		inventorySlot = -1,
		inventoryPage = 0,
		cosSlot = -1,
		cosPage = 0,
		cosPlayerPage = 0,
		cosGid = 0,
		serverPage = 0,
		pending = false,
		rosterRequested = false,
		lastPhase = "",
		message = "";
	// The UI resolves the same icons on every layout; its resolver remembers them.
	const iconPath = createIconPaths();
	const playerGaugeHud = createPlayerGaugeHud( {
		draw: hudDraw,
		skin,
		v1696: v1696Resources,
		gauges,
		playerLayoutCache,
		petLayoutCache,
		experimental,
		hudCopy,
		iconPath,
		skillsOf,
		pictureClip,
		ROOT,
		PICTURE_CLIP_PLAYER,
		PICTURE_CLIP_PET
	} );
	const partyBoardHud = createPartyBoardHud( {
		draw: hudDraw,
		hudCopy,
		iconPath,
		skillsOf,
		pictureClip,
		ROOT,
		PICTURE_CLIP_QUICK_PARTY,
		statusRows: () => chatHud.state().statusRows,
		sendGameplay,
		caravanHireLeadRequest
	} );
	const winDraw: WindowPaints = {
		beginWindow: frame => frameDraw.beginWindow( frame ),
		endWindow: ( frame, mark, owner?: string ) => frameDraw.endWindow( frame, mark, owner ),
		windowOrigin: ( frame, spec ) => frameDraw.windowOrigin( frame, spec ),
		windowBox: ( frame, spec ) => frameDraw.windowBox( frame, spec ),
		closeButton: ( frame, x, y, id ) => frameDraw.closeButton( frame, x, y, id ),
		button: ( frame, spec ) => frameDraw.button( frame, spec ),
		rect: ( frame, spec ) => frameDraw.rect( frame, spec ),
		image: ( frame, spec ) => frameDraw.image( frame, spec ),
		additiveImage: ( frame, spec ) => frameDraw.additiveImage( frame, spec.r, spec.path, spec.uv ),
		tickBox: ( frame, line ) => frameDraw.tickBox( frame, line ),
		gauge: ( frame, { slot, identity, node, ox, oy, fraction } ) =>
			hudDraw.authoredGauge( frame, slot, identity, node, ox, oy, fraction ),
		frameCaption: ( frame, caption, r ) => frameDraw.frameCaption( frame, caption, r ),
		nativeFrame: ( frame, spec ) => frameDraw.nativeFrame( frame, spec ),
		nativePage: ( frame, spec ) => frameDraw.nativePage( frame, spec ),
		authoredChrome: ( frame, spec ) => frameDraw.authoredChrome( frame, spec ),
		authoredText: ( frame, spec ) => frameDraw.authoredText( frame, spec ),
		authoredSkillPoints: ( frame, spec ) => frameDraw.authoredSkillPoints( frame, spec ),
		authoredImage: ( frame, spec ) => frameDraw.authoredImage( frame, spec ),
		authoredButton: ( frame, spec ) => frameDraw.authoredButton( frame, spec ),
		authoredLabeledButton: ( frame, spec ) => frameDraw.authoredLabeledButton( frame, spec ),
		comboBox: ( frame, spec ) => frameDraw.comboBox( frame, spec ),
		nativeSpin: ( frame, spec ) => frameDraw.nativeSpin( frame, spec ),
		nativeTab: ( frame, spec ) => frameDraw.nativeTab( frame, spec ),
		paintWindowOps: ( frame, ops ) => frameDraw.paintWindowOps( frame, ops )
	};
	const targetWindowHud = createTargetWindowHud( {
		draw: hudDraw,
		skin,
		v1696: v1696Resources,
		hudCopy,
		skillsOf,
		structureRemoveAction,
		sendGameplay,
		topReserve: view => pvpDuelHud.overlayBottom( view.next?.gameplay, Date.now() )
	} );
	const minimapHud = createMinimapHud( {
		draw: hudDraw,
		minimapResources,
		experimental,
		mapHud,
		ROOT,
		skin,
		v1696: v1696Resources
	} );
	const targetMenuHud = createTargetMenuHud( {
		draw: hudDraw,
		text,
		skin,
		// Port-only, not native (#3924): the default interface's menu reads
		// the Experimental Player menu row; the later interface never does.
		onClick: () => experimental.state().saved.playerMenuOnClick,
		layouts: resLayoutResources,
		images: () => v1696Resources.images(),
		route: id => activate( id ),
		runAction: id => executeAction( id ),
		sendGameplay,
		exchangeAction: ACTION_EXCHANGE,
		traceAction: TRACE_ACTION_ID
	} );
	const partyWindowV1696 = createPartyWindowV1696( {
		draw: hudDraw,
		skin,
		selectedMember: () => partyAppointHud.selected()
	} );
	const partyMatchCard = createPartyMatchCardV1696( { draw: hudDraw } );
	const hotbarHud = createHotbarHud( {
		localization,
		experimental,
		iconPath,
		cosCommandContext,
		hudCopy,
		resources,
		askPetTrainingState,
		draw: hudDraw,
		keyMark: ( frame, slot, r ) => quickbarKeysHud.mark( frame, slot, r )
	} );
	const extendedQuickslotHud = createExtendedQuickslotHud( {
		draw: hudDraw,
		hotbar: hotbarHud,
		hudCopy,
		extendedOrigin: ( w, h, header, compact, fullHeight ) =>
			extPlacement.origin( w, h, [ header.rect[2], header.rect[3] ], compact, fullHeight ),
		compactWindowDrag,
		persistQuickslots,
		// Port-only, not native (v1.696 interface, #5118): lazy per-character storage.
		skin,
		v1696: v1696Resources,
		loadV1696Quickslots: ports.loadV1696Quickslots ?? defaults.loadV1696Quickslots,
		saveV1696Quickslots: ports.saveV1696Quickslots ?? defaults.saveV1696Quickslots,
		claimAltDigits: ports.claimAltDigits ?? defaults.claimAltDigits,
		// Port-only, custom: the Click bar.
		clickBarEnabled: () => experimental.state().saved.clickBar,
		iconPath,
		loadClickBar: () => extensions.quickbar?.loadClickBar(),
		saveClickBar: ( look, scope, rows ) => extensions.quickbar?.saveClickBar( look, scope, rows )
	} );
	const quickbarKeysHud = createQuickbarKeysHud( {
		draw: hudDraw,
		hudCopy,
		options: () => experimental.state().saved,
		page: hotbarHud.page,
		extendedSlot: extendedQuickslotHud.keySlot,
		altSlot: extendedQuickslotHud.altSlot,
		bindings: () => bindings,
		load: () => extensions.quickbar?.loadQuickbarKeys(),
		save: record => extensions.quickbar?.saveQuickbarKeys( record ),
		claim: ( keys, capture ) => extensions.quickbar?.claimQuickbarKeys( keys, capture )
	} );
	/*
	================
	quickslotState
	================
	*/
	function quickslotState( game: NonNullable<UiView["gameplay"]> ) {
		// Port-only, not native (v1.696 interface, #5118): merge local rows only while the later bar is active.
		return extendedQuickslotHud.skinSlotCount() > 51 ?
			{ ...game, quickSlots: [ ...(game.quickSlots ?? []), ...extendedQuickslotHud.localRows() ] } :
			game;
	}
	/*
	================
	writeQuickslot
	================
	*/
	function writeQuickslot( binding: import("@/engine/foundation/gameplay/quickslots").QuickSlot ) {
		// Port-only, not native (v1.696 interface, #5118): local slots never go over the wire.
		if ( binding.slot >= 51 ) extendedQuickslotHud.setLocal( binding );
		else sendGameplay( { kind: "quickslot-set", binding } );
	}
	const chatTranslate = createChatTranslateHud( {
		onUpdate: () => {
			dirty = true;
		}
	} );
	const chatHud = createChatHud( {
		sendGameplay,
		draw: hudDraw,
		skin,
		v1696Resources,
		text,
		hudCopy,
		experimental,
		chatLinkHud,
		chatLinksOn,
		chatScroll,
		statusScroll,
		chatLayoutCache,
		statusLayoutCache,
		chatWrapCache,
		hudMessages,
		regionBanner,
		beginWhisper,
		chatTranslate,
		ROOT
	} );
	const guideIconsHud = createGuideIconsHud( {
		draw: hudDraw,
		skin,
		ROOT,
		sendGameplay,
		experimental,
		serverEventLayout,
		trackerHeight: () => questList?.columnHeight( hudCopy ) ?? 0,
		christmasGauge: () => serverEventHud.present( experimental.state().saved.serverEventReopen ),
		gaugeSlots: christmas => serverMissionHud.columnSlots( christmas, Date.now() )
	} );
	const mainPopupHud = createMainPopupHud( {
		draw: hudDraw,
		hudCopy,
		FRAME,
		PARTS,
		setPanel,
		// org_ss/char_menu.png and acadmy_menu.png: no side tabs in v1.696.
		tabs: () => !skin.v1696()
	} );
	let controls: UiControl[] = [], blocks: UiRect[] = [], paths: string[] = [];
	// The frame's item images (nativeItem): demanded like any path, but a
	// window does not wait on them. A storage that waited on a deposited
	// item's icon kept replaying its earlier contents, and the item stayed
	// invisible ("I put items yet I can't see them").
	let contentImages = new Set<string>();
	const white = [ 1, 1, 1, 1 ] as const, gold = [ .94, .85, .63, 1 ] as const;
	/*
	================
	experimentalRange

	Port-only, not native. How far the open Experimental tab's list can
	scroll, over the rows this session lists.
	================
	*/
	function experimentalTabsFor( session: UiView["session"] | undefined, gameplay: UiView["gameplay"] | undefined ) {
		return experimentalTabs( session, assets.hdAvailable?.() ?? false, undefined, !!gameplay?.attackPetExpansion );
	}
	function experimentalRange( session: UiView["session"] | undefined, gameplay?: UiView["gameplay"] ): number {
		const page = experimentalTabsFor( session, gameplay )[experimental.state().tab];
		return page ? experimentalListRange( experimentalListItems( page.sections ) ) : 0;
	}
	// Every panel entry uses this owner. Open/select is idempotent; only explicit
	// toggle callers may close an already selected panel. Validate before changing
	// drafts or dispatching commands. Initialization belongs here, never in links.
	/*
	================
	canLeavePanel
	================
	*/
	/*
	================
	gachaInput

	What the Magic Pang hud reads each frame: the worker's roll state, the simulation
	clock it stamped `started` with, and bag lookups.
	================
	*/
	function gachaInput() {
		const gameplay = view?.gameplay;
		return {
			gacha: gameplay?.gacha,
			now: view?.simulationTimeMs ?? uiNow,
			items: gameplay?.inventory ?? []
		};
	}
	/*
	================
	gachaSelectNow

	The v1.696 select window's boxes for the current choice, or null without a
	published pool. The country is the local character's (0xA75740 reads it).
	================
	*/
	function gachaSelectNow() {
		const gameplay = view?.gameplay, pool = gameplay?.gacha?.pool;
		if ( !pool ) return null;
		const country = view?.entities?.find( entity => entity.gid === gameplay.localGid )?.countryByte9c;
		// Advertised by this shard's optional Magic POP selector article.
		const countryChoice = gameplay.shardHelp?.includes( "prize-choice" );
		const target = countryChoice ? gachaHud.targetCountry( country ) : country;
		return {
			...gachaSelectBoxes( gachaHud.treeGroups( pool.tree ), target, gachaHud.selectState().choice ),
			target,
			countryChoice
		};
	}
	/*
	================
	gachaGrid

	The v1.696 grid's page: the filtered list's rows on the current page and the
	last page (0xA715FC), or null for the v1.150 window.
	================
	*/
	function gachaGrid() {
		const gacha = view?.gameplay?.gacha, pool = gacha?.pool;
		if ( !pool ) return null;
		const rows = gachaHud.filtered( gacha.prizes ?? [], pool.levelCap );
		const last = gachaLastPage( rows.length ), page = gachaHud.page( last );
		return { rows: gachaPageRows( rows, page ), page, last };
	}
	/*
	================
	canLeavePanel
	================
	*/
	function canLeavePanel() {
		return panel !== "Magic Pang" || ![ "rolling", "waiting" ].includes( view?.gameplay?.gacha?.phase ?? "" );
	}
	/*
	================
	productionShown

	Is the production window drawn: as the panel itself, or beside the
	main popup page the player opened over it (productionBeside)?
	================
	*/
	function productionShown() {
		return panel === FORTRESS_PRODUCTION_PANEL || productionBeside && isMainPopupPage( panel );
	}
	/*
	================
	togglePanel

	A window key or button's toggle. Over the production window a main
	popup page opens beside it, and toggling that page off again leaves
	the production window alone.
	================
	*/
	function togglePanel( next: UiPanel | "" ) {
		if ( productionBeside && next === panel ) {
			setPanel( FORTRESS_PRODUCTION_PANEL );
			return;
		}
		if ( panel === FORTRESS_PRODUCTION_PANEL && isMainPopupPage( next ) ) productionBeside = true;
		setPanel( next, "toggle" );
	}
	/*
	================
	closePanelByPlayer

	The player closes the drawn window, by its close control or by Escape.
	Closing the shop or the warehouse, or the inventory or transport bag
	beside either, ends the NPC interaction: CIFMainFrame_OnCloseButton
	(5B0D20) and the close every window shares (CGInterface_CloseWindowByClass,
	53D480, reached by Escape too) call CGInterface_SetNpcShopVisible( 0 ),
	which hides the talk menus and releases the NPC target. A switch to
	another window releases it too (setPanel, releasesNpcWindow).
	================
	*/
	function closePanelByPlayer() {
		if ( panel === "Shop" || panel === "Storage" ) sendGameplay( { kind: "npc-close" } );
		setPanel( "" );
	}
	/*
	================
	hudCopy

	Input notifications and rendered dialogs share the system-text catalogue.
	The display-name catalogue cannot resolve UI messages (native 68D430).
	================
	*/
	function hudCopy( key: string ) {
		// The translated "Position allocating" wraps outside the guild role button.
		if ( key === "UIIT_CTL_GUILD_POSITION_GRANT" ) return "Assign role";
		if ( key === WORN_SPIRIT_ALCHEMY_KEY ) return WORN_SPIRIT_ALCHEMY_COPY;
		// Port-only, custom (#6167): the reward window's Activity Honor row.
		if ( key === QUEST_REWARD_HONOR_KEY ) return "Activity Honor";
		// Server-owned Contributor and refund prompts.
		const promptCopy = PRIVATE_PROMPT_COPY[key];
		if ( promptCopy ) return promptCopy;
		// The Styria Clash windows and manager rows (port-only, #3648).
		const styriaCopy = STYRIA_COPY[key];
		if ( styriaCopy ) return styriaCopy;
		// The About Guild and GP history rows (v1.696, #3917).
		const guildHistoryCopy = GUILD_HISTORY_COPY[key];
		if ( guildHistoryCopy ) return guildHistoryCopy;
		// The Battle Arena's windows and notices (port-only, #3910): the
		// later client's own text, which the v1.150 catalogue lacks.
		const arenaCopy = battleArenaCopy( key );
		if ( arenaCopy ) return arenaCopy;
		// The port's own keys: its windows' words, shop tabs, notices (port-copy.ts).
		const portText = portCopy( key );
		if ( portText ) return portText;
		const missionCopy = serverMissionCopy( key );
		if ( missionCopy ) return missionCopy;
		// Shipped / rebuilt text tables win; fall back to Magic Cube copy (#3906)
		// when v1.150 textdataname.en.json lacks the later rows.
		return hud.data()?.strings[key] || MAGIC_CUBE_COPY[key] || "";
	}
	/*
	================
	v1696Copy

	Port-only, not native (v1.696 interface, #5118): the later windows'
	keyed captions resolve through the skin's later text table first (the
	v1.150 catalogue lacks every UIIT_STT_SRO_MACRO_* and
	UIIT_STT_ATTENDANCE_* row), with the shipped catalogue as the fallback
	the authored statics already use.
	================
	*/
	function v1696Copy( key: string ) {
		return skin.text( key, hudCopy( key ) );
	}
	/*
	================
	resurrectionLines

	The question's drawn lines, top to bottom. Type 4's three lines are one
	system text each; type 8's SML2 body is split at its breaks and wrapped
	as 52DB20 lays it out (markupLines), so its tags never show (#3002).
	================
	*/
	function resurrectionLines( mutation: boolean ): string[] {
		if ( !mutation ) return resurrectionQuestion( false ).map( hudCopy );
		return messageBoxLines(
			resurrectionQuestion( true ).flatMap( key => markupLines( hudCopy( key ) ) ),
			value => text.run( value ).width
		);
	}
	/*
	================
	resurrectionLayout

	Type 4 is confirm box kind 4 at its native geometry; type 8 (an rmut
	revival) is a simple message box sized by its measured lines.
	================
	*/
	function resurrectionLayout(
		width: number,
		height: number,
		position: readonly [number, number] | null,
		mutation = false
	) {
		if ( !mutation ) return resurrectionBoxLayout( width, height, position );
		return textMessageBoxLayout(
			width,
			height,
			resurrectionLines( true ).map( line => text.run( line ).width ),
			position
		);
	}
	/*
	================
	skillWindowWarmPaths

	Every icon the skill window can show for the player's masteries, with the
	focus variant its group rows swap to on hover (see the Skills draw).
	================
	*/
	function skillWindowWarmPaths(): string[] {
		const catalog = hud.data()?.skillUi, masteries = view?.gameplay?.progression?.masteries ?? [];
		if ( !catalog ) return [];
		const { icons, groups } = skillWindowIcons( catalog, masteries.map( m => m.id ) );
		const out: string[] = [];
		for ( const icon of icons ) {
			const path = iconPath( icon );
			if ( path ) out.push( path );
		}
		for ( const icon of groups ) {
			const path = iconPath( icon );
			if ( path ) out.push( path, imageFace( path, "_focus" ) );
		}
		return out;
	}
	/*
	================
	setPanel
	================
	*/
	/*
	================
	fortressWarView

	The application window's content for the official in conversation:
	his fortresses (matched by RefObjID, 662E80) and the guild's standing.
	================
	*/
	function fortressWarView() {
		const game = view?.gameplay, npc = fortressWarHud.npc();
		const official = view?.entities.find( e => e.gid === npc );
		if ( npc === null || !game?.fortress || !official ) return null;
		const application = game.fortressApplication ?? null,
			social = game.social,
			slots = fortressWarSlots(
				game.fortress,
				official.refObjId,
				application,
				social?.guild?.name ?? "",
				social?.alliances?.map( a => a.name ) ?? []
			);
		return { npc, application, slots };
	}

	/*
 ================
 fortressStaffView

 5D7AD0: only the occupying guild opens employment; the master may hire
 unused bits of the staff the fortress's forge group offers
 (fortressHireRows).
 ================
 */
	function fortressStaffView() {
		const game = view?.gameplay, state = game?.fortress, social = game?.social;
		const world = state?.worlds.find( row => row.id === (state.worldId & 0xffff) );
		const row = state?.fortresses.find( row => row.code === world?.code );
		const owner = state?.wars.find( war => war.id === row?.id )?.name;
		const member = guildSelf( social );
		return {
			fortress: row?.id,
			holder: !!owner && owner === social?.guild?.name,
			// GuildData_IsAllyGuildName: the holder is one of the local union's guilds.
			ally: !!owner && !!social?.alliances?.some( guild => guild.name === owner ),
			// 5D7AD0 / 5D8930 / 665470 test the fortress commander role
			// (GuildMember_IsFortressRole1), not the guild grade.
			commander: member?.role === FORTRESS_ROLE_COMMANDER,
			member,
			flags: state?.staffFlags ?? 0
		};
	}

	/*
	================
	fortressMapSelection

	The catalog, the selected zone and its roster record, for the fortress
	map's panel and buttons; null while the catalog is not loaded.
	================
	*/
	function fortressMapSelection() {
		const catalog = hud.data()?.fortressMap;
		if ( !catalog ) return null;
		const id = fortressMapHud.zone();
		return {
			catalog,
			zone: catalog.zones.find( row => row.id === id ),
			record: view?.gameplay?.fortress?.zones?.find( row => row.zone === id )
		};
	}

	/*
	================
	structureRemoveAction

	The 0x71E1 action the target's delete button sends, or 0 when 516BC0
	hides it (fortressDeleteAction).
	================
	*/
	function structureRemoveAction( target: EntityState ): number {
		const game = view?.gameplay, state = game?.fortress, social = game?.social, kind = fortressTargetKind( target );
		const staff = fortressStaffView();
		if ( !kind || !state || staff.fortress === undefined ) return 0;
		const member = guildSelf( social );
		return fortressDeleteAction( kind, {
			war: fortressActive( state ),
			holder: staff.holder,
			role: member?.role ?? 0,
			ownObject: !!social?.guild && target.guildId === social.guild.id
		} );
	}

	/*
	================
	fortressProductionItems

	The open window's catalog: SetStaff (65C370) puts every row of its staff
	member in the current fortress's forge group into the one tab, in file
	order.
	================
	*/
	function fortressProductionItems() {
		const forge = view?.gameplay?.fortressForge ?? [];
		return fortressForgeItems( forge, fortressStaffView().fortress, fortressProductionHud.staff() );
	}

	/*
	================
	sendFortressProduction

	One 0x71E1 production step for the open window's staff member.
	================
	*/
	function sendFortressProduction(
		smithAction: number,
		extra: { reference?: number; count?: number; stackLimit?: number; }
	) {
		const gid = fortressProductionHud.npc();
		if ( gid === null || view?.session?.phase !== "world" || view.gameplay?.target !== gid ) return;
		sendGameplay( {
			kind: "fortress-production",
			gid,
			fortress: fortressProductionHud.fortress(),
			action: fortressProductionAction( fortressProductionHud.staff(), smithAction ),
			...extra
		} );
	}

	/*
	================
	guideScreen
	================
	*/
	function guideScreen() {
		return [ view?.width ?? GUIDE_WIDTH, view?.height ?? GUIDE_HEIGHT ] as const;
	}
	/*
	================
	closeGuide
	================
	*/
	function closeGuide() {
		// 69CAB2 remembers the origin before 69CB0F destroys the guide section.
		if ( panel !== "Game Guide" ) return;
		const origin = gameGuide.position();
		if ( origin ) windowPlacement.remember( "gameGuide", origin );
		gameGuide.close();
	}
	/*
	================
	setPanel
	================
	*/
	function setPanel( next: UiPanel | "", intent: "open" | "toggle" | "select" | "warm" = "open" ) {
		// An unseen warm build (window-warm.ts) switches the drawn window only:
		// no enter/leave hooks, sounds or transient resets.
		if ( intent === "warm" ) {
			panel = next;
			return true;
		}
		if ( next === "Auto Potion" && view && inventoryRecovery( view, experimental.state().saved ) ) {
			if ( sroMacroHud === recoveryHud ) {
				if ( intent === "toggle" ) closeRecovery();
				return true;
			}
			companionPotions.begin( true );
			sroMacroHud = recoveryHud;
			recoveryEnabled = beginRecovery( recoveryHud, view, experimental.state().saved );
			dirty = true;
			return true;
		}
		if ( intent === "toggle" && panel === next ) next = "";
		if ( panel === next ) return false;
		if ( !canLeavePanel() ) return false;
		// Native 6A2350 resolves an owned COS before 69D920 creates its window.
		// Apply the same admission to hotkeys, menu links and contextual opens.
		if ( next === "COS inventory" && !view?.gameplay?.cosRecords?.some( r => !r.dead && r.hp > 0 ) ) {
			return false;
		}
		closeGuide();
		shopOpenRequest = null;
		if ( next === "Shop" && panel === "COS inventory" && experimental.state().saved.petBagActions ) {
			const pick = activePickPet( view?.gameplay );
			if ( pick ) petBagHud.openBesideShop( cosGid === pick.gid ? cosGid : pick.gid, true );
		} else if ( next !== "Shop" ) {
			petBagHud.closeBesideShop();
			repairHud.reset();
		}
		if ( next !== SKIN_PANEL ) skinHud.close();
		socketSkillHud.close();
		// Port-only: leaving the map cancels the reverse return map choice.
		if ( next !== "Map" && reverseScrollHud.mapping() ) reverseScrollHud.close();
		if ( next !== FORTRESS_WAR_PANEL ) fortressWarHud.close();
		if ( next !== FORTRESS_SCHEDULE_PANEL ) fortressScheduleHud.close();
		if ( next !== FORTRESS_TAX_PANEL ) fortressTaxHud.close();
		if ( next !== FORTRESS_DUNGEON_PANEL ) fortressDungeonHud.close();
		if ( next !== FORTRESS_INTRO_PANEL ) fortressIntroHud.close();
		if ( next !== FORTRESS_MAP_PANEL ) fortressMapHud.close();
		// Beside the popup the production window stays; only the popup changes.
		if ( next !== FORTRESS_PRODUCTION_PANEL && !(productionBeside && isMainPopupPage( next )) ) {
			fortressProductionHud.close();
		}
		if ( !isMainPopupPage( next ) ) productionBeside = false;
		if ( next !== JOB_RANK_PANEL ) jobHud.closeRank();
		if ( next !== ACADEMY_HONOR_PANEL ) academyHud.closeHonor();
		// Leave hooks run only after admission. Never restore drafts or close a
		// server workflow for a rejected switch or a repeated open/select action.
		blockList.close();
		friendDialog = null;
		letterHud.closeDrafts();
		petNameDialog = null;
		if ( shopDialog || shopWarning ) closeShopDialog();
		guildDialog = "";
		guildNoticeHud.close();
		planner.close();
		// 69CDF0 owns QuestInfo independently. 589660 hides main-popup pages,
		// including Quests, without closing that details window or its prompt.
		confirmDrop = "";
		confirmSocial = "";
		unionHud.reset();
		guildWarHud.reset();
		grantPowerHud.close();
		if ( next !== "Guild tools" ) socialMember = 0;
		socialPage = 0;
		guildMemberOffset = 0;
		inventorySlot = -1;
		goldDialog = false;
		splitStack = null;
		partySettings.close();
		carriedItem = null;
		if ( panel === "Option" ) audioPreference( audioSaved, false );
		if ( releasesNpcWindow( panel, next ) ) sendGameplay( { kind: "npc-close" } );
		if ( panel === "Alchemy" ) sendGameplay( { kind: "alchemy-close" } );
		if ( panel === "Magic Pang" ) sendGameplay( { kind: "gacha-close" } );
		if ( panel === GRANT_PANEL ) sendGameplay( { kind: "magic-option-close" } );
		if ( panel && !next ) sound( "close" );
		if ( !next ) {
			for ( const owner of admittedWindows.keys() ) {
				if (
					questDetailsHud.isOpen() &&
					(owner === "quest-details" || owner === "quest-abandon" || owner === "quest-reward-confirm")
				) continue;
				admittedWindows.delete( owner );
			}
		} else if ( !(isMainPopupPage( panel ) && isMainPopupPage( next )) ) {
			// The primary window's replay (endWindow) bridges a main popup page
			// to the next page of the same frame while its art loads. Any other
			// switch leaves that window: replaying it under the new panel showed
			// it beside what now draws in its place (the Chat window's input
			// beside the chat bar, a duplicate "chat-text", when an exchange
			// opened the inventory before its icons had loaded).
			admittedWindows.delete( "primary" );
		}
		const wasOpen = !!panel, previousPanel = panel;
		panel = next;
		windowPlacement.retire( "window-drag:" + previousPanel );
		if ( isMainPopupPage( next ) ) mainPopupHud.remember( next );
		// Enter hooks are shared by sidebar, menu, keyboard and contextual links.
		if ( next === "Experimental" ) experimental.open();
		else if ( previousPanel === "Experimental" ) experimental.closePetGearFilter();
		whatsNewHud.onPanelChange( previousPanel, next, changelogHud.state().release );
		if ( next === "Option" ) {
			videoDraft = videoOptions( video );
			videoScroll = 0;
			videoCombo = VIDEO_COMBO_CLOSED;
			bindingDraft = inputOptions( bindings );
			bindingSelected = -1;
			bindingScroll = 0;
			sightDraft = sight;
			audioDraft = { ...audioSaved };
			optionTab = 0;
			optionDraft = { ...options };
			optionScroll = [ 0, 0 ];
			beginnerDraft = !!((view?.entities.find( e => e.gid === view?.gameplay?.localGid )?.visualFlags ?? 0) & 1);
		}
		if ( next === "COS inventory" ) {
			petTrainingAskedRef = 0;
			petStateAsked = { ref: 0, asks: 0, atMs: 0 };
			cosSlot = -1;
			cosPage = 0;
			cosPlayerPage = 0;
			bindCosDraft( view?.gameplay?.cosRecords?.find( r => r.gid === cosGid ) );
		}
		if ( next === "Auto Potion" ) autoPotion.begin();
		if ( next === "Alchemy" ) {
			alchemySlots = [];
			socketPage.reset();
			processPage = 0;
			sendGameplay( { kind: "alchemy-open" } );
		}
		if ( next === "Party Matching" ) {
			partyMatching.open();
		}
		if ( next === "Academy Matching" ) {
			academySelection = 0;
			academyForm.close();
			if ( view?.gameplay?.academy && !view.gameplay.academy.request ) {
				sendGameplay( { kind: "academy-page", page: 1 } );
			}
		}
		if ( next === "Unique History" ) {
			// Port-only (#4961): opening the window asks the shard for
			// its latest kills (0x7FDA); the answer draws when it comes.
			sendGameplay( { kind: "unique-history" } );
		}
		if ( next === "Dynamic Ranking" ) {
			// Port-only (#4960): opening the window asks the shard for
			// the board on show (0x7FDC); the draw re-asks on a cadence
			// while the window stays open.
			sendGameplay( { kind: "dynamic-ranking", board: dynamicRankingHud.state().board } );
			dynamicRankingHud.noteAsked( performance.now() );
		}
		if ( next === "Temple area Point" && experimental.state().saved.templeReputation ) {
			// Port-only (#5994): opening the window asks 0x74DF {1}; the
			// shard's 0xB4DF answer draws in the window.
			sendGameplay( { kind: "temple-reputation-request" } );
		}
		if ( next === PVP_QUEUE_PANEL ) {
			// Port-only, custom (SRO_PVP_QUEUE): opening the queue window
			// asks for the player's standings and queue (0x7FE1); the
			// draw re-asks while it is open or the player is queued.
			sendGameplay( pvpDuelHud.statusOpened( Date.now() ) );
		}
		if ( next === PVP_KINGS_PANEL ) {
			// Port-only, custom (SRO_PVP_QUEUE): opening the board asks
			// for its page (0x7FE1); the draw re-asks while it is open.
			sendGameplay( pvpDuelHud.boardOpened( Date.now() ) );
		}
		if ( next === "Title" ) {
			// The Title window (#3502): opening it asks the shard for
			// the owned set (0x7FDB); the wearer's own echo keeps the
			// worn id current while it stays open.
			sendGameplay( { kind: "title-window" } );
			// On its Achievement page (#6176) it asks for that snapshot too.
			titleWindowHud.noteOpened();
			if ( titleWindowHud.takeAchievementAsk() ) sendGameplay( { kind: "achievement-window" } );
		}
		// 69C150 sounds the resulting visible window, including a hotkey retarget.
		// Sidebar selection calls 589960 directly and keeps its button-click cue.
		if ( panel && (!wasOpen || intent !== "select") ) sound( "open" );
		return true;
	}
	/*
	================
	panelNamed

	A panel named by a control id. An unregistered name is a defect in the
	control that carries it, so it is refused loudly instead of opening a
	window no sweep has checked.
	================
	*/
	function panelNamed( name: string ): UiPanel {
		if ( !isUiPanel( name ) ) throw Error( "Unregistered UI panel: " + name );
		return name;
	}
	// Session teardown clears presentation only; it must not send gameplay commands.
	/*
	================
	executeAction
	================
	*/
	function executeAction( id: number ) {
		const game = view?.gameplay;
		if ( !game ) return;
		const windows: Record<number, UiPanel> = { 1010: "Alchemy", 1012: "Auto Potion", 1014: "Academy Matching" };
		if ( windows[id] ) {
			setPanel( windows[id]! );
			dirty = true;
			return;
		}
		if ( id === 1007 ) {
			if ( game.target ) {
				sendGameplay( {
					kind: "party-invite",
					gid: game.target,
					options: effectivePartyOptions( game.social, partySettings.chosen() )
				} );
			}
			return;
		}
		if ( id === 1008 ) {
			// The worker picks the item; this frame's view may still hold the last.
			sendGameplay( { kind: "pickup-nearest" } );
			return;
		}
		if ( id === 1002 ) {
			if ( game.target ) sendGameplay( { kind: "attack", gid: game.target } );
			return;
		}
		if ( id === AUTO_SELECT_ACTION_ID ) {
			if ( experimental.state().saved.autoSelect ) sendGameplay( { kind: "select-nearest-monster" } );
			return;
		}
		if ( id === ACTION_STALL ) {
			sendGameplay( { kind: "stall-name", alchemy: panel === "Alchemy" } );
			return;
		}
		if ( id === ACTION_STALL_NETWORK ) {
			sendGameplay( { kind: "stall-network-open", open: !game.stall?.network.open } );
			return;
		}
		if ( id === HELPER_ACTION_ID ) {
			sendGameplay( { kind: "helper-mark" } );
			return;
		}
		if (
			id === 1000 || id === 1001 || id === TRACE_ACTION_ID || id === 5000 || id >= 4000 && id <= 4006 ||
			id === ACTION_FORTRESS_RETURN || id === ACTION_EXCHANGE
		) {
			sendGameplay( { kind: "action-command", id } );
		}
	}
	/*
	================
	resetPanel
	================
	*/
	function resetPanel() {
		compactHud.reset();
		closeGuide();
		withdrawal.close();
		blockList.close();
		friendDialog = null;
		friendSelected = 0;
		friendOffset = 0;
		friendInput = "";
		letterHud.reset();
		guideIconsHud.resetLetterAlarm();
		petNameDialog = null;
		petNameInput = "";
		panel = "";
		admittedWindows.clear();
		planner.close();
		questDetailsHud.close();
		skillTab = 0;
		selectedMastery = 0;
		skillScroll = 0;
		masteryByTab.clear();
		windowMissing = [];
	}
	/*
	================
	closeServer
	================
	*/
	function closeServer() {
		if ( serverList ) {
			serverList = false;
			sound( "close" );
			dirty = true;
		}
	}
	/*
	================
	requestServers
	================
	*/
	function requestServers() {
		pending = true;
		commands( { kind: "servers", apiBase: endpoint } );
	}
	/*
	================
	acceptServer

	Accepts from the rows on screen even while a refresh is in flight: the
	refresh replaces an unavailable selection, and login validates the server.
	================
	*/
	function acceptServer() {
		if ( serverList && servers.some( s => s.id === serverDraft && s.operating ) ) {
			selectedServer = serverDraft;
			closeServer();
		}
	}
	/*
	================
	moveAvatar

	An equip onto a class that is already worn is refused with the native
	notice, never swapped and never silent: CIFEquipment_
	DispatchItemDropAction @594980 checks the class slot control's occupied
	byte and posts UIIT_MSG_STRGERR_EQUIPITEM as a system message. An
	attachment (class 3) with no dress (class 2) worn is refused the same
	way one branch down (594BC7, UIIT_STT_AVATAR_MAIL_ONLY_WEAR).
	================
	*/
	function moveAvatar( equip: boolean, source: number, destination?: number ) {
		const game = view?.gameplay;
		if ( !game || game.inventoryPending ) return;
		const bag = game.inventory,
			avatars = game.avatarInventory ?? [],
			item = (equip ? bag : avatars).find( i => i.slot === source );
		if ( !item || !isAvatarItem( item.typeFlags, item.codename ) ) return;
		// Port-only (SRO_NASRUN, #4364): a Spirit arrives dormant and the
		// server wears only an awake one, so an equip gesture on a dormant
		// Spirit sends the use that wakes it (the v1.188 server's 3/1/14/1
		// use path); the next gesture wears it. Inference: the later
		// clients wake it the same way, by using it from the bag.
		if ( equip && isDormantSpirit( item.typeFlags, item.durability ) ) {
			useInventorySlot( item.slot );
			return;
		}
		const socket = avatarSocket( item.typeFlags );
		if ( equip ) {
			if ( avatars.some( i => avatarSocket( i.typeFlags ) === socket ) ) {
				hudMessages.append( hudCopy( "UIIT_MSG_STRGERR_EQUIPITEM" ), 0xffff7070 );
				return;
			}
			// 594BC7: an attachment (class 3) with no dress (class 2) worn
			// refuses with this line (ChatSystemMessage type 5, as the
			// class refusal above); no move is sent.
			if ( socket === 3 && !avatars.some( i => avatarSocket( i.typeFlags ) === 2 ) ) {
				hudMessages.append( hudCopy( "UIIT_STT_AVATAR_MAIL_ONLY_WEAR" ), 0xffff7070 );
				return;
			}
			// The Spirit has storage slot 4 to itself, the balloon slot 5
			// (avatar-socket.ts, port-only).
			destination = socket === BALLOON_SOCKET ?
				BALLOON_SLOT :
				socket === SPIRIT_SOCKET ?
				SPIRIT_SLOT :
				Array.from( { length: AVATAR_STORAGE_SLOTS }, ( _, i ) => i ).find( i =>
					!avatars.some( a => a.slot === i )
				);
		} else {destination ??= Array.from( { length: Math.max( 0, (game.inventorySlotCount ?? 13) - 13 ) }, ( _, i ) =>
				i + 13 ).find( i =>
					!bag.some( a =>
						a.slot === i
					)
				);}
		if (
			destination === undefined || !equip && (destination < 13 || destination >= (game.inventorySlotCount ?? 13))
		) return;
		sendGameplay( { kind: "avatar-move", equip, source, destination } );
		inventorySlot = -1;
	}
	/*
	================
	announceSight

	680840: the line for the view just set, to chat and the top banner.
	================
	*/
	function announceSight( mode: SightMode ) {
		sendGameplay( {
			kind: "local-notice",
			notice: { key: sightLineKey( mode ), value: 0, nativeType: 0, banner: true }
		} );
	}
	/*
	================
	sendGameplay
	================
	*/
	function sendGameplay( command: Extract<SessionCommand, { kind: "gameplay"; }>["command"] ) {
		if (
			command.kind === "storage-move" &&
			prize.begin( command.move, view, text => hudMessages.append( text, 0xffff7070 ) )
		) {
			dirty = true;
			return;
		}
		if ( command.kind === "inventory-move" ) {
			const inventory = view?.gameplay?.inventory ?? [];
			const { source: sourceSlot, destination: destinationSlot } = command;
			const source = inventory.find( row => row.slot === sourceSlot );
			const target = inventory.find( row => row.slot === destinationSlot );
			if ( source && target ) command = companionItemTargetCommand( source, target ) ?? command;
		}
		if ( command.kind === "item-use" ) {
			// The Collection Book's confirm (#4898) is modal: until it
			// answers, no other item use replaces the stored ask or goes
			// out. The box's block covers clicks only, so a hotbar key or
			// quickslot is stopped here.
			if ( collectionBook.state().ask && command.collectionBook === undefined ) return;
			const item = view?.gameplay?.inventory.find( row => row.slot === command.slot );
			const refuseFellow = ( key: string ) => hudMessages.append( hudCopy( key ), 0xffff7070 );
			if ( fellowLoadoutHud.holdEvolution( command, view?.gameplay, refuseFellow ) ) {
				dirty = true;
				return;
			}
			// 5608B0: a siege manual is judged where the fortress map catalog
			// lives; the worker stands the previews or shows the refusal.
			const siegeKind = siegeManualKind( item?.codename );
			if ( item && siegeKind && command.siegePlan === undefined ) {
				const game = view?.gameplay, catalog = hud.data()?.fortressMap;
				const pose = game && partyLocalPose( game, view?.entities ?? [] );
				if ( !game?.fortress || !catalog || !pose ) return;
				const guild = game.social?.guild;
				sendGameplay( {
					...command,
					siegePlan: siegeManualPlan( {
						kind: siegeKind,
						fortress: game.fortress,
						guild: guild ? { id: guild.id, name: guild.name } : undefined,
						zones: catalog.zones,
						structures: catalog.structures,
						pose,
						range: item.tooltip?.fields.actionRange23c ?? 0
					} )
				} );
				return;
			}
			// 560C66 / 560A72 / 5613D3: a fortress tablet, guard scroll or
			// flag is judged where the fortress state and guild live; the worker arms the
			// ground pick or shows the refusal. With no guild nothing
			// happens at all.
			const siegeGround = item && siegeGroundKind( item.typeFlags );
			if ( item && siegeGround && command.siegeArm === undefined ) {
				const game = view?.gameplay, guild = game?.social?.guild;
				if ( !game?.fortress || !guild ) return;
				sendGameplay( {
					...command,
					siegeArm: siegeGroundPlan( {
						kind: siegeGround,
						fortress: game.fortress,
						guild: { id: guild.id, name: guild.name },
						range: item.tooltip?.fields.actionRange23c ?? 0,
						role: guildSelf( game.social )?.role ?? 0,
						roleMask: item.tooltip?.fields.itemParam5_2ac ?? 0
					} )
				} );
				return;
			}
			// 572858 dispatches hotbar items through the same cursor arming as
			// an inventory activation. A confirmed use already has its target.
			// Port-only: the weapon and race switch scrolls arm the same
			// cursor; their box's pick carries the target, so it uses
			// straight through.
			if (
				item && (armsItemTargetCursor( item.typeFlags ) || isWeaponSwitchScroll( item.codename ) ||
					raceSwitchKindOf( item.codename ) !== null) &&
				command.summonerSlot === undefined && command.revivalSlot === undefined &&
				command.targetSlot === undefined
			) {
				if ( item.slot < 13 || view?.gameplay?.inventoryPending ) return;
				carriedItem = null;
				carriedShortcut = null;
				carriedMacroSlot = null;
				inventorySlot = -1;
				repairHud.disarm();
				cosHud.armItemTarget( item );
				dirty = true;
				return;
			}
			if ( item && isRestorationPotion( item ) ) {
				withdrawal.open( item.refObjId );
				dirty = true;
				return;
			}
			// 69D4F0 opens CIFWholeChat on the Global Chatting item's slot; its
			// Use button sends the line inside the item's use (6D1EE0).
			if ( item && isGlobalChatItem( item.typeFlags ) && command.message === undefined ) {
				globalChatHud.open( item.slot );
				focusAtEnd( GLOBAL_CHAT_TEXT, "" );
				dirty = true;
				return;
			}
			// #1689 (port-only): the name-change scroll asks for the new
			// name first; its window's Use runs the use with the name.
			if ( item && isNameChangeScrollItem( item.refObjId ) && command.renameName === undefined ) {
				renameHud.open( item.slot );
				focusAtEnd( RENAME_TEXT, "" );
				dirty = true;
				return;
			}
			// 562402/56247C (#2282): a crest delete item asks first (box
			// 0x16/0x19); the box's Yes judges the crest (crestDeleteYes).
			const crestKind = item ? crestDeleteKind( item.refObjId ) : undefined;
			if ( item && crestKind && command.crestDelete === undefined ) {
				crestDeleteAsk = { slot: command.slot, refObjId: item.refObjId, kind: crestKind };
				dirty = true;
				return;
			}
			// The v1.188 Collection Book (#4898, port choice 2): a talisman's
			// use asks first (UIIT_MSG_COLLECTION_WINDOW_RECORD_CONFIRM); the
			// box's Yes sends the ordinary use, which registers it. The
			// server finds the theme and slot from the codename.
			if (
				item && isCollectionBookTalisman( item.typeFlags ) && hud.data()?.collectionBook &&
				command.collectionBook === undefined
			) {
				collectionBook.askUse( command.slot, item.refObjId );
				dirty = true;
				return;
			}
			// 562402/56247C (#2282): a crest register item asks first
			// (box 0x15/0x18); the box's Yes picks the image and uploads.
			const registerKind = item ? crestRegisterKind( item.refObjId ) : undefined;
			if ( item && registerKind ) {
				crestRegisterAsk = { slot: command.slot, refObjId: item.refObjId, kind: registerKind };
				dirty = true;
				return;
			}
			// 6971B0 case 0x1E: the reverse return scroll asks for its point
			// first; the row's pick runs the use with that byte.
			if ( item && isReverseReturnScroll( item.typeFlags ) && command.reverseChoice === undefined ) {
				if ( !view?.gameplay?.localGid || view.gameplay.inventoryPending || view.travel ) return;
				reverseScrollHud.open( item, view.gameplay.localGid );
				dirty = true;
				return;
			}
			// The skin scroll opens CIFChangePlayerModel; its confirm uses it.
			if ( item && isSkinChangeScroll( item.typeFlags ) && !command.skin ) {
				const game = view?.gameplay, local = view?.entities.find( e => e.gid === game?.localGid );
				if ( !game?.playerModels?.length || !local || !setPanel( SKIN_PANEL ) ) return;
				skinHud.open( item.slot, game.playerModels, local.refObjId, local.bodyShape ?? 0xff );
				dirty = true;
				return;
			}
			// 52F460 kind 0x1F (the bag activation 561D50 opens it at
			// 562177): a gated item's plain use asks first; the box's Yes
			// runs the use, its No nothing. Only the bare use is asked -
			// a use already carrying its target, message or pick was
			// raised by its own flow and runs at once. The gate is the
			// native rule in foundation/gameplay/mall-use.ts.
			if (
				item && isMallUseConfirmItem( item ) && command.targetSlot === undefined &&
				command.revivalSlot === undefined && command.summonerSlot === undefined &&
				command.reverseChoice === undefined && command.reverseMapPoint === undefined &&
				command.message === undefined && command.renameName === undefined &&
				command.skin === undefined && command.companionGid === undefined
			) {
				mallUse.ask( item, view?.gameplay?.paramJobs );
				dirty = true;
				return;
			}
			// Port-only (#3906): Magic Cube use is client-local. Ask
			// UIIT_MSG_MAGIC_CUBE_USE, then open the linked-storage window
			// without sending an item-use (v1.150 admits none).
			if ( item && isMagicCube( item.typeFlags ) ) {
				magicCubeHud.ask( item );
				dirty = true;
				return;
			}
		}
		commands( { kind: "gameplay", command } );
	}
	/*
	================
	lastWhisperPartner

	The reply target CIFChat keeps at +0x494 (read by the R case of 680A30,
	written by 6AC230 through 6AD6E0): the newest whisper partner in either
	direction. An incoming whisper names its sender (752800, channel 2); a
	sent one names its recipient (6AEBD0, '$' mode 2), as an outgoing line's
	name does here. 6AC230 never stores this character's own name. The
	field starts empty each session, so the replayed transcript is skipped.
	Native stores a sent recipient on Enter; the port's outgoing line exists
	once the server accepts it, so a refused whisper is not a reply target.
	================
	*/
	function lastWhisperPartner( lines: readonly import("@/engine/contracts/gameplay").ChatLine[] ) {
		const self = view?.session?.character;
		for ( let i = lines.length - 1; i >= 0; i-- ) {
			const line = lines[i]!;
			if ( line.channel === 2 && !line.history && line.name && line.name !== self ) return line.name;
		}
		return "";
	}
	/*
	================
	reverseMapOffered

	Port-only: the reverse return box offers the map whenever the server
	published a table, which it does only with SRO_REVERSE_RETURN_MAP on. A
	shard-wide deviation switches by its server flag alone (owner ruling
	2026-10-11), so there is no browser opt-in.
	================
	*/
	function reverseMapOffered() {
		return (view?.gameplay?.reverseMapPoints?.length ?? 0) > 0;
	}
	/*
	================
	sendMarket
	================
	*/
	function sendMarket( requests: readonly import("@/engine/contracts/market").MarketRequest[] ) {
		for ( const request of requests ) sendGameplay( { kind: "market", request } );
	}
	/*
	================
	activateMarket

	One click on the consignment market window (port-only, #3529): its
	requests go to the worker, and a Whisper begins one.
	================
	*/
	function activateMarket( id: string ): boolean {
		// The HUD toggles the Market anywhere. Storage keepers can open it too.
		if ( id === "market-toggle" && marketHud.isOpen() ) id = "market-close";
		if ( id === "market-open" || id === "market-toggle" ) {
			if ( view?.session?.phase !== "world" || view.gameplay?.consignment !== true ) return true;
			// The market is a window of its own, not an NPC page: opening it
			// ends the NPC interaction as closing the shop does (npc-close).
			// Hiding the menu alone left the conversation open, so the
			// panel stayed hidden and the keeper's next click showed no rows.
			if ( view.gameplay.npcConversation ) sendGameplay( { kind: "npc-close" } );
			npcPanel.hide();
			sendMarket( marketHud.open() );
			dirty = true;
			return true;
		}
		const done = marketHud.activate( id, {
			flexibleGameWindows: gameWindows.movable(),
			market: view?.gameplay?.market,
			bag: view?.gameplay?.inventory,
			localName: view?.gameplay?.social?.localName ?? view?.session?.character ?? "",
			now: uiNow
		} );
		if ( !done ) return false;
		sendMarket( done.requests );
		if ( done.whisper ) beginWhisper( done.whisper );
		dirty = true;
		return true;
	}
	/*
	================
	pressAutoPotion
	================
	*/
	function pressAutoPotion( id: string ): boolean {
		const press = autoPotion.press( id );
		if ( press === "close" ) setPanel( "" );
		return press !== null;
	}
	/*
	================
	pressBlockList

	Gives the keyboard to the name field of the Block List's question, or
	takes it back when the question is gone. False when the click was not
	the window's.
	================
	*/
	function pressBlockList( press: BlockListPress ): boolean {
		if ( press?.focus === undefined ) return press !== null;
		focus = press.focus;
		selection = [ 0, 0 ];
		focusRequest = { id: focus, revision: ++focusRevision, caret: 0 };
		return true;
	}
	/*
	================
	beginWhisper

	6AC0F0 replaces the draft with "$name " and rejects the local name.
	6ACD90 and 6B8600 focus the same editor after selecting a recipient.
	================
	*/
	function beginWhisper( name: string ) {
		// Port-only, not native (v1.696 interface, #5118): the chat command list's
		// whisper row with no player selected writes the bare "$" prefix.
		if ( !name && skin.v1696() ) {
			chatText = "$";
			focusAtEnd( "chat-text", chatText );
			dirty = true;
			return;
		}
		if ( !name || name === view?.session?.character || /\s/.test( name ) ) return;
		chatTarget = name;
		chatChannel = 2;
		chatHud.state().whispersOpen = false;
		chatText = "$" + name + " ";
		focusAtEnd( "chat-text", chatText );
		dirty = true;
	}
	/*
	================
	executeSkill

	The learned skill board and both shortcut bars share one press path. The
	worker decides a cooling-down press (skill-queue.ts: send, hold or deny),
	so it is forwarded here like any other; the worker and server remain
	responsible for target and actor eligibility.
	================
	*/
	function executeSkill( id: number ) {
		const game = view?.gameplay;
		if ( !game || !castableSkill( game, id ) || hud.data()?.tooltipSkills.get( id )?.basicActivity === 0 ) return;
		sendGameplay( { kind: "skill", skillId: id, ...(game.target ? { gid: game.target } : {}) } );
	}
	/*
	================
	useInventorySlot
	================
	*/
	function useInventorySlot( slot: number ): boolean {
		const game = view?.gameplay;
		if ( !game ) return false;
		const command = itemActivation( slot, game.inventory, game.inventorySlotCount, game.inventoryPending );
		if ( !command ) return false;
		sendGameplay( command );
		inventorySlot = -1;
		return true;
	}
	/*
	================
	stageExchangeItem

	Port-only, not native: the one path every staging gesture takes, the
	native drop included, so the refusals the server and the worker apply
	to a drop (exchangeRequest, the server's offerable checks) apply to all
	of them. A single item goes on the table at once; a stack first asks
	how much, in the divide box's twin, and a partial offer moves the
	rest to the bag's first free slot before the put, the put naming only
	a slot (0x706D [4][slot]) as the native register does. Returns whether
	the gesture was consumed.
	================
	*/
	function stageExchangeItem( item: NonNullable<UiView["gameplay"]>["inventory"][number] ): boolean {
		const game = view?.gameplay;
		if ( !game?.exchange?.open || game.exchange.ownLocked || game.inventoryPending ) return false;
		if ( splitStack || exchangeCount ) return false;
		if ( item.quantity <= 1 ) {
			sendGameplay( { kind: "exchange-put", slot: item.slot } );
			return true;
		}
		exchangeCount = { slot: item.slot, refObjId: item.refObjId, quantity: item.quantity };
		exchangeAmount = String( item.quantity );
		focusAndSelect( "exchange-count", 0, exchangeAmount.length );
		dirty = true;
		return true;
	}
	/*
	================
	openShopSale
	================
	*/
	function openShopSale(
		item: NonNullable<UiView["gameplay"]>["inventory"][number],
		quick = false,
		acknowledged = false
	) {
		const game = view?.gameplay;
		if ( !game?.shop ) return;
		if ( game.inventoryPending || game.shop.error || game.target !== game.shop.npc ) return;
		// 5B2630: the store refuses a worn item, and a bag item while it
		// trades a transport's goods, with a line and no quote.
		const refusal = merchantDropRefusal( {
			fromInventory: game.inventory.includes( item ),
			slot: item.slot,
			transportTrade: !!game.shop.cosGid
		} );
		if ( refusal !== null ) {
			const notice = constantNativeNotice( MERCHANT_NOTICE_CATEGORY, refusal );
			if ( notice ) sendGameplay( { kind: "local-notice", notice } );
			return;
		}
		const choice = merchantSelection( "sell", item.slot, game.shop, merchantRows( game ) );
		if ( !choice || choice.binding !== merchantBinding( item ) ) return;
		// Magic Cube quantity is StoredItemCount; only an empty cube sells (bag stack 1).
		if ( isMagicCube( item.typeFlags ) && item.quantity > 0 ) {
			const notice = hudCopy( "UIIT_STT_MAGIC_CUBE_STORE_SELL_ERROR" ) ||
				MAGIC_CUBE_COPY.UIIT_STT_MAGIC_CUBE_STORE_SELL_ERROR ||
				"You cannot sell the Magic Cube with items still in it";
			hudMessages.append( notice, 0xffff7070 );
			dirty = true;
			return;
		}
		const saleCount = merchantSaleQuantity( item );
		if ( saleCount < 1 ) return;
		const sale = game.shop.saleQuotes?.find( q =>
			q.slot === item.slot && (q.cosGid ?? 0) === (game.shop?.cosGid ?? 0) && q.refObjId === item.refObjId &&
			q.quantity === saleCount
		);
		if ( item.binding && !sale?.disposal ) {
			sendGameplay( { kind: "shop-open", gid: game.shop.npc } );
			hudMessages.append(
				item.summon ?
					"Dismiss this pet, take it off and empty its inventory first." :
					"This item cannot be disposed of here. Reopen the shop and try again.",
				0xffffa972
			);
			dirty = true;
			return;
		}
		if ( !acknowledged && sale?.noBuyback && !sale.disposal ) {
			shopWarning = { selection: choice, name: item.name ?? "", quick };
			focus = null;
			focusRequest = { id: null, revision: ++focusRevision, caret: 0 };
			dirty = true;
			return;
		}
		if ( quick && !sale?.disposal ) {
			sendGameplay( merchantCommand( choice, saleCount ) );
			return;
		}
		if ( game.shop.cosGid && isTradeGoods( item.typeFlags ) ) {
			openSpecialtySale( choice, item );
			return;
		}
		beginShopDialog( choice, String( saleCount ) );
		if ( shopChoice ) sendGameplay( { kind: "shop-open", gid: shopChoice.npc } );
	}
	/*
	================
	openSpecialtyPurchase

	CIFSpecialtyDeal_OpenForPackageItem (64A0E0): a trade goods offer bought
	into the transport opens at one full stack (+0x1A8), priced at the
	package's buy price (+0x7D0).
	================
	*/
	function openSpecialtyPurchase( index: number ) {
		const game = view?.gameplay, shop = game?.shop, offer = shop?.offers[index];
		if ( !game || !shop?.cosGid || !offer || game.inventoryPending || shop.error || game.target !== shop.npc ) {
			return;
		}
		const choice = merchantSelection( "buy", index, shop, merchantRows( game ) );
		if ( !choice ) return;
		closeShopDialog();
		specialtyCombo = false;
		specialtyDealHud.open( {
			mode: "buy",
			selection: choice,
			name: offer.name,
			refObjId: offer.refObjId,
			cosGid: shop.cosGid,
			unitBuy: Number( offer.price ),
			stack: offer.maxStack,
			maxStack: offer.maxStack,
			count: offer.maxStack
		} );
		focusAndSelect( SPECIALTY_DEAL_COUNT, 0, String( offer.maxStack ).length );
	}
	/*
	================
	openSpecialtySale

	CIFSpecialtyDeal_OpenForSaleItem (6496E0): the transport's trade goods
	sold back open at the whole stack. The purchase sum uses the goods'
	reference price (RefItemData +0xB0); the sale sum is the server's quote.
	================
	*/
	function openSpecialtySale(
		choice: MerchantSelection,
		item: NonNullable<UiView["gameplay"]>["inventory"][number]
	) {
		const game = view?.gameplay;
		if ( !game?.shop?.cosGid ) return;
		closeShopDialog();
		specialtyCombo = false;
		specialtyDealHud.open( {
			mode: "sell",
			selection: choice,
			name: item.name ?? "",
			refObjId: item.refObjId,
			cosGid: game.shop.cosGid,
			unitBuy: item.tooltip?.fields.price ?? 0,
			stack: item.quantity,
			maxStack: item.tooltip?.fields.maxStack ?? item.quantity,
			count: item.quantity
		} );
		focusAndSelect( SPECIALTY_DEAL_COUNT, 0, String( item.quantity ).length );
		sendGameplay( { kind: "shop-open", gid: choice.npc } );
	}
	/*
	================
	specialtyStock

	The transport's stock of the deal's goods: what each request moved is the
	change in it.
	================
	*/
	function specialtyStock( game: UiView["gameplay"] | undefined ) {
		const deal = specialtyDealHud.state();
		if ( !deal ) return 0;
		return (game?.cosRecords?.find( r => r.gid === deal.cosGid )?.inventory ?? []).reduce(
			( n, row ) => row.refObjId === deal.refObjId ? n + row.quantity : n,
			0
		);
	}
	/*
	================
	specialtyLimit

	The quantity edit's numeric limit: a purchase can spend the whole purse
	(6492C0: CIFEdit_SetNumericLimit64( gold / unit buy )); a sale sells at
	most the transport's stack (6496E0).
	================
	*/
	function specialtyLimit( game: UiView["gameplay"] | undefined ) {
		const deal = specialtyDealHud.state();
		if ( !deal ) return 0;
		if ( deal.mode === "sell" ) return deal.stack;
		if ( deal.unitBuy <= 0 ) return 0;
		const most = BigInt( game?.progression?.gold ?? "0" ) / BigInt( deal.unitBuy );
		return Number( most > BigInt( Number.MAX_SAFE_INTEGER ) ? BigInt( Number.MAX_SAFE_INTEGER ) : most );
	}
	/*
	================
	pickSpecialtyScale

	CIFSpecialtyDeal_OnTradeScaleSelected (64A9E0): a TRADESCALE row sets the
	quantity that purchase scale holds.
	================
	*/
	function pickSpecialtyScale( row: number ) {
		const deal = specialtyDealHud.state(), game = view?.gameplay;
		specialtyCombo = false;
		if ( !deal || deal.mode !== "buy" || deal.dealing ) return;
		const inputs = specialtyInputs( game );
		// Port-only, not native: the shard's SRO_TRADE_TIERS gold scale.
		const quantity = (game?.tradeTiers === true ? tradeTierQuantity : tradeScaleQuantity)( {
			row,
			basis: inputs.basis,
			speed2: inputs.speed2,
			unitBuy: deal.unitBuy,
			maxStack: deal.stack,
			capacity: inputs.capacity
		} );
		specialtyDealHud.type( String( quantity ), specialtyLimit( game ) );
	}
	/*
	================
	sendSpecialtyChunk

	One CGInterface_RequestItemMove of the deal loop (64A660): the shop or
	transport move of this many goods, through the same merchant command the
	shop dialog sends.
	================
	*/
	function sendSpecialtyChunk( quantity: number ) {
		const deal = specialtyDealHud.state();
		if ( deal && quantity > 0 ) sendGameplay( merchantCommand( deal.selection, quantity ) );
	}
	/*
	================
	confirmSpecialtyDeal

	CIFSpecialtyDeal_OnConfirm (64A8F0): starts the loop from the transport's
	stock; a purchase past one stack raises the "currently purchasing" notice.
	================
	*/
	function confirmSpecialtyDeal( confirmed?: MerchantWarning ) {
		const deal = specialtyDealHud.state(), game = view?.gameplay;
		if ( !deal || deal.dealing || !game?.shop || game.inventoryPending || game.target !== deal.selection.npc ) {
			return;
		}
		if ( deal.mode === "buy" ) {
			const n = specialtyDealHud.count();
			if ( confirmed && (confirmed.selection !== deal.selection || !purchaseCurrent( confirmed, game, n )) ) {
				return;
			}
			if ( !confirmed && (shopWarning = purchaseWarning( deal.selection, n, game, true )) ) return;
		}
		const started = specialtyDealHud.confirm( specialtyStock( game ), uiNow );
		specialtyCombo = false;
		if ( !started ) return;
		// 64A8F0 -> 649C40: a purchase past one stack raises the progress box.
		allBuyProgress = started.progress;
		sendSpecialtyChunk( started.chunk );
	}
	/*
	================
	specialtyInputs

	The trade scale's inputs: the levelgold basis at the local level, the
	transport's reference run speed and bag capacity. The client ships the
	English text tables (type.txt Language = English), so the combo lists all
	five TRADESCALE rows unless the shard rule says otherwise.
	================
	*/
	function specialtyInputs( game: UiView["gameplay"] | undefined ) {
		const deal = specialtyDealHud.state(), data = hud.data();
		const record = deal ? game?.cosRecords?.find( r => r.gid === deal.cosGid ) : undefined;
		const level = game?.progression?.level ?? 0;
		return {
			basis: tradeGoldBasis( data?.tradeGoldBases[level] ?? 0 ),
			speed2: record ? data?.cosReferences.get( record.refObjId )?.speed2 ?? 0 : 0,
			capacity: record?.status ?? 0,
			rows: tradeScaleRows( NATIVE_LANGUAGE_ENGLISH, view?.session?.nativeServerName ),
			gold: BigInt( game?.progression?.gold ?? "0" )
		};
	}
	/*
	================
	updateAudioDraft
	================
	*/
	function updateAudioDraft( value: AudioOptions ) {
		audioDraft = value;
		audioPreference( audioDraft, false );
	}
	/*
	================
	focusAtEnd
	================
	*/
	function focusAtEnd( id: string, value: string ) {
		if ( id === "chat-text" ) compactHud.open( "chat" );
		focus = id;
		selection = [ value.length, value.length ];
		focusRequest = { id, revision: ++focusRevision, caret: value.length };
	}
	/*
	================
	focusAndSelect
	================
	*/
	function focusAndSelect( id: string, start: number, end: number ) {
		focus = id;
		selection = [ start, end ];
		focusRequest = { id, revision: ++focusRevision, caret: end, anchor: start };
	}
	/*
	================
	chatLinksOn

	Port-only (SRO_CHAT_ITEM_LINKS): the server publishes a link limit and
	the Experimental "Item links in chat" row is on. Off draws and behaves
	as the native client does.
	================
	*/
	function chatLinksOn() {
		return (view?.gameplay?.chatItemLinks ?? 0) > 0 && experimental.state().saved.chatItemLinks;
	}
	/*
	================
	insertChatLink

	Port-only, not native (SRO_CHAT_ITEM_LINKS): an Alt+click on control id
	while a chat editor has focus puts the item's link at the caret
	(chat-link-hud.ts). False when the server switch or the Experimental row
	is off, no chat editor has focus, or id names no held item, so the
	native Alt+click runs instead.
	================
	*/
	function insertChatLink( id: string ) {
		const game = view?.gameplay, limit = game?.chatItemLinks ?? 0;
		if ( !game || !chatLinksOn() ) return false;
		const wholeChat = globalChatHud.state();
		const editor = focus === "chat-text" ? focus : focus === GLOBAL_CHAT_TEXT && wholeChat ? focus : null;
		if ( !editor ) return false;
		const link = chatLinkFromActivate( id, {
			inventory: game.inventory,
			avatarInventory: game.avatarInventory,
			storage: game.storage?.items,
			pet: game.cosRecords?.find( record => record.gid === cosGid )?.inventory,
			petGid: cosGid || undefined
		} );
		if ( !link ) return false;
		const text = editor === "chat-text" ? chatText : wholeChat!.text;
		const caret = Math.max( 0, Math.min( text.length, selection[1] ?? text.length ) );
		const next = chatLinkHud.insert( editor, text, caret, link, limit );
		if ( editor === "chat-text" ) chatText = next.text;
		else globalChatHud.type( next.text );
		selection = [ next.caret, next.caret ];
		focusRequest = { id: editor, revision: ++focusRevision, caret: next.caret };
		return true;
	}
	/*
	================
	openStallPrompt

	CIFStall_OpenTextInput (5A1A40) builds the price box (528670 mode 10) and
	focuses the price edit (5A1D9B -> A01100), not the quantity, so a fresh
	offer's price is typed at once.
	================
	*/
	function openStallPrompt( prompt: StallPrompt ) {
		stallHud.open( prompt );
		if ( prompt.kind === "title" || prompt.kind === "greeting" ) {
			focusAndSelect( STALL_PROMPT_TEXT, 0, prompt.text.length );
		} else if ( prompt.kind === "price" ) focusAndSelect( STALL_PROMPT_PRICE, 0, prompt.price.length );
		dirty = true;
	}
	/*
	================
	sendGlobalChat

	CIFGlobalChatItem_OnSend (6D1EE0): with an item left, an empty line
	prints UIIT_STT_WHOLECHAT_INPUTMSG and a line the abuse filter refuses
	(CStringCheck_ContainsAbuse 790C70, the same two tests as 790B60)
	prints UIIT_MSG_WHOLECHATERR_NOTINUSEMSG; otherwise the item is used
	with the line. The line is cleared either way and the window stays.
	================
	*/
	function sendGlobalChat( slot: number, line: string ) {
		const item = view?.gameplay?.inventory.find( row => row.slot === slot );
		if ( item && isGlobalChatItem( item.typeFlags ) && item.quantity > 0 ) {
			const rules = hud.data()?.nameRules;
			if ( !line ) hudMessages.append( hudCopy( "UIIT_STT_WHOLECHAT_INPUTMSG" ) );
			else if ( rules && !textAllowed( line, rules ) ) {
				hudMessages.append( hudCopy( "UIIT_MSG_WHOLECHATERR_NOTINUSEMSG" ) );
			} else {
				const links = chatLinkHud.links( GLOBAL_CHAT_TEXT );
				sendGameplay( { kind: "item-use", slot, message: line, ...(links.length ? { links } : {}) } );
			}
		}
		globalChatHud.sent();
		chatLinkHud.clear( GLOBAL_CHAT_TEXT );
		focusAtEnd( GLOBAL_CHAT_TEXT, "" );
	}
	/*
	================
	sendRenameUse

	The name-change window's Use (#1689, port-only): an invalid name is
	refused here with its line and the window keeps the text; a valid one
	uses the scroll with the name and closes. The server judges the rest
	(taken, reserved, cooldown, state) and answers its own byte.
	================
	*/
	function sendRenameUse( slot: number, name: string ) {
		const item = view?.gameplay?.inventory.find( row => row.slot === slot );
		if ( !item || !isNameChangeScrollItem( item.refObjId ) || item.quantity === 0 ) {
			renameHud.close();
			focus = null;
			return;
		}
		if ( !isValidRenameName( name ) ) {
			hudMessages.append( "Names are 2 to 12 letters, digits or underscores." );
			return;
		}
		sendGameplay( { kind: "item-use", slot, renameName: name } );
		renameHud.close();
		focus = null;
	}
	/*
	================
	answerStallPrompt

	CIFStall_OnTitleDialogResult 5A2890: a title the abuse filter refuses
	(CStringCheck_IsTextAllowed 790B60) raises 0x0A/0x38 and gives up the
	stall being named.
	================
	*/
	function answerStallPrompt( accept: boolean ) {
		const prompt = stallHud.prompt(), stall = view?.gameplay?.stall;
		stallHud.close();
		focus = null;
		focusRequest = { id: null, revision: ++focusRevision, caret: 0 };
		dirty = true;
		if ( !prompt || !stall ) return;
		const rules = hud.data()?.nameRules;
		if ( accept && prompt.kind === "title" && rules && !textAllowed( prompt.text, rules ) ) {
			hudMessages.append( hudCopy( STALL_TITLE_REFUSED ) );
			if ( stall.phase === "naming" ) sendGameplay( { kind: "stall-name-cancel" } );
			return;
		}
		const greeting = hudCopy( "UIIT_STT_STALL_DEFAULT_OWNERMSG" ).replace( "%s", view?.session?.character ?? "" );
		const command = stallPromptCommand( prompt, stall, accept, greeting );
		if ( command ) sendGameplay( command );
	}
	/*
	================
	beginShopDialog
	================
	*/
	function beginShopDialog( choice: MerchantSelection | null, quantity: string ) {
		shopChoice = choice;
		shopQuantity = quantity;
		shopDialog = !!choice;
		shopPosition = null;
		composing = false;
		const game = view?.gameplay,
			quote = merchantQuote( choice, game?.shop, merchantRows( game ), quantity, game?.progression?.gold );
		if ( quote?.quantityMode === "editable" ) focusAndSelect( "shop-quantity", 0, quantity.length );
		else {
			focus = null;
			focusRequest = { id: null, revision: ++focusRevision, caret: 0 };
		}
	}
	/*
	================
	closeShopDialog
	================
	*/
	function closeShopDialog() {
		shopWarning = null;
		shopDialog = false;
		shopChoice = null;
		shopPosition = null;
		focus = null;
		composing = false;
		focusRequest = { id: null, revision: ++focusRevision, caret: 0 };
	}
	/*
	================
	cosCommandContext

	What the command bar reads about the selected companion (6A1BE0).
	================
	*/
	function cosCommandContext(): CosCommandContext {
		const game = view?.gameplay, record = game?.cosRecords?.find( r => r.gid === cosHud.selected() );
		const local = view?.entities.find( e => e.gid === game?.localGid );
		return {
			record,
			reference: record && hud.data()?.cosReferences.get( record.refObjId ),
			ownerDead: !!game?.vitals.find( v => v.gid === game.localGid )?.deathState,
			mounted: !!local?.mountedOn,
			fellowRiding: game?.fellowRiding === true
		};
	}
	/*
	================
	bindCosWindow

	CIFCOSManager_SelectCompanion (6F21F0) re-binds an open pet window to the
	newly selected companion (CIFCosInventory_BindCompanion 6A1920, tab 3:
	keep the current tab; the render drops a tab the companion lacks). The
	shop's cargo view is bound to its transport, not to the selection.
	================
	*/
	function bindCosWindow() {
		const gid = cosHud.selected(), record = view?.gameplay?.cosRecords?.find( r => r.gid === gid );
		if ( panel !== "COS inventory" || !record || gid === cosGid ) return;
		cosGid = gid;
		cosSlot = -1;
		cosPage = 0;
		bindCosDraft( record );
	}
	/*
	================
	bindCosDraft

	CIFCOSSetup::BindCompanion (6A95E0): records the bound companion GID
	(+0x36C, 6A962C) and its authoritative commandMode (+0x370, 6A96ED) as the
	working draft.
	================
	*/
	function bindCosDraft( record: { readonly gid: number; readonly commandMode?: number; } | undefined ) {
		cosDraft = record?.commandMode ?? 0;
		cosBoundGid = record?.gid ?? 0;
		cosBoundMode = record?.commandMode;
	}
	/*
	================
	selectNextCompanion

	CGInterface_CosSelectNextCompanion (6F2410): with more than one companion,
	the status tab after the active one (wrapping) becomes active through
	6F21F0. It opens no window and changes no target.
	================
	*/
	function selectNextCompanion() {
		const tabs = view?.gameplay?.cosStatusRecords ?? view?.gameplay?.cosRecords ?? [],
			index = tabs.findIndex( r => r.gid === cosHud.selected() );
		if ( tabs.length < 2 || index < 0 ) return;
		const gid = tabs[(index + 1) % tabs.length]!.gid;
		cosHud.select( gid );
		bindCosWindow();
		sendGameplay( { kind: "cos-select", gid } );
	}
	/*
	================
	executeCosCommand

	CICCos_ExecuteActionCommand (6A2350). Info opens even while the owner is
	dead; every other command needs the arm 6A1BE0 shows enabled.
	================
	*/
	function executeCosCommand( command: number ) {
		const context = cosCommandContext(), record = context.record;
		if ( !record || !cosCommandEnabled( command, context ) ) return;
		const cls = cosClass( record.band );
		switch ( command ) {
			case COS_COMMAND_INFO:
				if ( cls === COS_CLASS_GUILD ) return;
				if (
					panel === "Shop" && !view?.gameplay?.shop?.cosGid && record.band === 4 &&
					experimental.state().saved.petBagActions
				) {
					if ( petBagHud.toggleBesideShop( record.gid, true ) ) {
						cosGid = record.gid;
						cosTab = 1;
					}
					return;
				}
				if ( panel === "COS inventory" ) {
					setPanel( "" );
					return;
				}
				// CGInterface_SetCosInventoryVisible's third argument opens a
				// transport's or pickup pet's container page.
				cosGid = record.gid;
				if ( setPanel( "COS inventory" ) ) {
					cosTab = cosHasInventory( record ) ? 1 : 0;
				}
				return;
			case COS_COMMAND_RIDE:
				sendGameplay( { kind: "cos-ride", gid: record.gid, mounted: !context.mounted } );
				return;
			case COS_COMMAND_ATTACK:
				// The selected target is the pet's; the worker admits a monster, a
				// player or another pet (6A2350 case 2, player-attack.ts).
				if ( view?.gameplay?.target ) {
					sendGameplay( { kind: "cos-pet-attack", gid: view.gameplay.target, pet: record.gid } );
				}
				return;
			case COS_COMMAND_FOLLOW:
				sendGameplay( { kind: "cos-follow", gid: record.gid } );
				return;
			case COS_COMMAND_CANCEL:
				sendGameplay( { kind: "cos-cancel", gid: record.gid } );
				return;
			case COS_COMMAND_CLEAN:
				// A transport asks first (type 0xD box); its cargo is dropped.
				if ( cls === COS_CLASS_TRANSPORT ) cosHud.askClean( record.gid );
				else sendGameplay( { kind: "cos-clean", gid: record.gid } );
				dirty = true;
				return;
			case COS_COMMAND_STANCE:
				if ( cls === COS_CLASS_ATTACK ) {
					sendGameplay( {
						kind: "cos-behavior",
						gid: record.gid,
						mode: cosStanceToggle( record.commandMode )
					} );
				}
				return;
		}
	}
	/*
	================
	runCosChatCommand

	A pet chat command (6AD990) on the COS the command bar would use.
	The shared modes ride executeCosCommand; stance is explicit here
	(6A2350 case 6 sends only on a change), and charm is the quickslot
	action 5000 (695420), never a command-bar mode.
	================
	*/
	function runCosChatCommand( kind: CosChatCommand["kind"] ) {
		switch ( kind ) {
			case "attack":
				executeCosCommand( COS_COMMAND_ATTACK );
				return;
			case "return":
				executeCosCommand( COS_COMMAND_CANCEL );
				return;
			case "ride":
				executeCosCommand( COS_COMMAND_RIDE );
				return;
			case "clean":
				executeCosCommand( COS_COMMAND_CLEAN );
				return;
			case "follow":
				executeCosCommand( COS_COMMAND_FOLLOW );
				return;
			case "charm":
				sendGameplay( { kind: "action-command", id: 5000 } );
				return;
			case "aggressive":
			case "defensive": {
				const order = cosChatStance( kind, cosCommandContext() );
				if ( order ) sendGameplay( order );
				return;
			}
		}
	}
	/*
	================
	activate
	================
	*/
	let arenaPage = 0, arenaPageKey = "", arenaHiddenID = "";
	// The caravan hire window's filter, page and pending hire (port-only).
	const caravanHireHud = createCaravanHireHud( hudCopy );
	const fellowLoadoutHud = createFellowLoadoutHud();
	const arenaDiscard = { chestID: "" };
	/*
	================
	activateHud
	================
	*/
	function activateHud(
		id: string,
		currentPanel: UiPanel | "",
		game: UiView["gameplay"],
		currentControls: readonly UiControl[]
	): HudActivation {
		return underBarHud.activate( id ) || hotbarHud.activate( id ) || extendedQuickslotHud.activate( id ) ||
			playerGaugeHud.activate( id ) || buffBoardHud.activate( id ) ||
			partyBoardHud.activate( id, game ) ||
			targetWindowHud.activate( id ) || minimapHud.activate( id ) || targetMenuHud.activate( id ) ||
			chatHud.activate( id, currentControls ) ||
			guideIconsHud.activate( id ) ||
			(currentPanel === "Option" && skin.v1696() ? optionWindowV1696.activate( id ) : ACTIVATION_NONE) ||
			mainPopupHud.activate( id, currentPanel );
	}
	function activate( id: string ) {
		if ( sroMacroHud === recoveryHud && id === panelCloseId( "Auto Potion" ) ) {
			closeRecovery();
			return;
		}
		if ( fellowLoadoutHud.activate( id, view?.gameplay, sendGameplay ) ) {
			dirty = true;
			return;
		}
		let routed: HudActivation;
		if ( caravanHireHud.activate( id, view?.gameplay?.caravanHire, sendGameplay ) ) {
			dirty = true;
			return;
		}
		if ( id.startsWith( "market-" ) && activateMarket( id ) ) return;
		if ( id === "arena-prev" || id === "arena-next" ) {
			arenaPage = Math.max(
				0,
				Math.min(
					Math.ceil( (view?.gameplay?.arenaChest?.items.length ?? 0) / 32 ) - 1,
					arenaPage + (id === "arena-prev" ? -1 : 1)
				)
			);
			dirty = true;
			return;
		}
		if ( id === "arena-close" ) {
			arenaDiscard.chestID = "";
			sendGameplay( { kind: "arena-dismiss" } );
			return;
		}
		if ( id === "arena-inventory" ) {
			setPanel( "Inventory", "toggle" );
			return;
		}
		if ( id === "arena-discard" ) {
			const chest = view?.gameplay?.arenaChest;
			if ( chest?.phase !== "claimable" ) return;
			if ( arenaDiscard.chestID === chest.id ) {
				arenaDiscard.chestID = "";
				sendGameplay( { kind: "arena-decision", operation: 5, id: chest.id } );
			} else {
				arenaDiscard.chestID = chest.id;
			}
			dirty = true;
			return;
		}
		if ( (id === "arena-claim" || id === "arena-continue") && view?.gameplay?.arenaChest ) {
			arenaDiscard.chestID = "";
			if ( id === "arena-continue" ) {
				arenaHiddenID = view.gameplay.arenaChest.id;
				dirty = true;
			}
			sendGameplay( {
				kind: "arena-decision",
				operation: id === "arena-claim" ? 1 : 2,
				id: view.gameplay.arenaChest.id
			} );
			return;
		}
		if ( panel === "Map" && mapHud.shortcut( id ) ) {
			dirty = true;
			return;
		}
		const tabPrefix = id === "chat-send" || id === "submit" ? chatTabPrefix( chatTab, skin.v1696() ) : "";
		const commandText = id === "chat-send" ? chatText.slice( tabPrefix.length ) : null;
		const partyLine = commandText === null ? null : partyChatCommand( commandText, hudCopy );
		const cosLine = commandText === null ? null : cosChatCommand( commandText, hudCopy );
		const tradeLine = commandText === null ? null : tradeChatCommand( commandText, hudCopy );
		if ( id.startsWith( "gm-helper-row:" ) ) {
			gmHelper.select( Number( id.slice( "gm-helper-row:".length ) ) );
			// The row button took DOM focus; Enter must reach the prompt again
			// so it can run the row the GM just clicked.
			focus = "gm-input";
			focusRequest = { id: "gm-input", revision: ++focusRevision, caret: consoleText.length };
			dirty = true;
			return;
		}
		if ( id.startsWith( "gm-helper-tab:" ) ) {
			const tab = id.slice( "gm-helper-tab:".length );
			if ( tab === "items" || tab === "monsters" || tab === "uniques" ) {
				gmHelper.selectTab( tab );
				consoleText = "";
				selection = [ 0, 0 ];
				focus = "gm-input";
				focusRequest = { id: "gm-input", revision: ++focusRevision, caret: 0 };
			}
			dirty = true;
			return;
		}
		if ( panel === "Changelog" && noteList.activate( id ) ) {
			dirty = true;
			return;
		}
		const whatsNewAct = panel === "Changelog" || whatsNewHud.active() ?
			whatsNewHud.activate(
				id,
				panel,
				changelogHud.state().entries,
				experimentalTabsFor( view?.session, view?.gameplay )
			) :
			null;
		if ( whatsNewAct && whatsNewAct.kind !== "none" ) {
			if ( whatsNewAct.kind === "open-changelog" ) setPanel( "Changelog" );
			else if ( whatsNewAct.kind === "focus-experimental" && setPanel( "Experimental" ) ) {
				experimental.focus( whatsNewAct.tabIndex, whatsNewAct.scroll );
			}
			dirty = true;
			return;
		}
		if ( panel === "Experimental" ) {
			const tabs = experimentalTabsFor( view?.session, view?.gameplay );
			const outcome = experimental.activate( id, tabs, experimentalRange( view?.session, view?.gameplay ) );
			if ( outcome !== "none" ) {
				if ( outcome === "confirm" ) {
					extensions.saveExperimental?.( experimental.confirm() );
					if ( experimental.state().saved.chatAutoTranslate ) chatTranslate.warmDetector();
					extendedQuickslotHud.skinChanged();
					setPanel( "" );
					quickbarKeysHud.applied( id === EXPERIMENTAL_KEY_EDITOR_ID );
				} else if ( outcome === "cancel" ) setPanel( "" );
				dirty = true;
				return;
			}
		}
		if ( panel === "Event Calendar" && id.startsWith( "event-calendar-event:" ) ) {
			const [day, index] = id.slice( "event-calendar-event:".length ).split( ":" ).map( Number );
			const event = eventCalendar.state().week[day!]?.events[index!];
			if ( event ) eventCalendar.select( event );
			dirty = true;
			return;
		}
		if ( panel === "Battle Arena" && id.startsWith( "battle-arena-" ) ) {
			// Port-only (#3910): the arena panel's controls.
			if ( id.startsWith( "battle-arena-rule:" ) ) battleArena.selectRule( Number( id.slice( 18 ) ) );
			else if ( id.startsWith( "battle-arena-member:" ) ) battleArena.pickMember( Number( id.slice( 20 ) ) );
			else if ( id === "battle-arena-member-add" ) battleArena.movePick( true );
			else if ( id === "battle-arena-member-remove" ) battleArena.movePick( false );
			else if ( id.startsWith( "battle-arena-roster-up:" ) || id.startsWith( "battle-arena-roster-down:" ) ) {
				const side = Number( id.slice( id.indexOf( ":" ) + 1 ) );
				const lists = battleArenaRosterLists(
					battleArenaGuildMembers( view?.gameplay?.social?.guild ),
					battleArena.state().roster
				);
				const length = lists[side === 1 ? 1 : 0].length;
				battleArena.scrollRoster( side, id.includes( "-up:" ) ? -1 : 1, battleArenaRosterLastTop( length ) );
			} else if ( id === "battle-arena-close" ) {
				battleArena.close();
				setPanel( "" );
			} else if ( id === "battle-arena-roster-next" ) battleArena.proceedFromRoster();
			else if ( id === "battle-arena-apply" ) battleArena.askConfirm();
			else if ( id === "battle-arena-confirm-no" ) battleArena.declineConfirm();
			else if ( id === "battle-arena-confirm-yes" ) {
				const apply = battleArena.confirm();
				if ( apply ) {
					sendGameplay( { kind: "battle-arena-apply", apply } );
					setPanel( "" );
				}
			} else if ( id === "battle-arena-dismiss" ) {
				battleArena.dismissResult();
				setPanel( "" );
			}
			dirty = true;
			return;
		}
		if ( panel === "Styria Clash" && id === "styria-dismiss" ) {
			// Port-only (#3648): the result window's Confirm.
			styria.dismissResult();
			setPanel( "" );
			dirty = true;
			return;
		}
		if ( panel === "Styria Clash" && (id === "styria-apply" || id === "styria-cancel") ) {
			// Port-only (#3648): the window's Apply and Cancel send the
			// manager conversation's own choice (its talk list carries
			// that choice as npc-choice:<n> in the same frame, so the
			// button cannot borrow the id).
			const choices = styriaConversationChoices( view?.gameplay?.npcConversation );
			const choice = id === "styria-apply" ? choices.apply : choices.cancel;
			if ( choice !== undefined ) sendGameplay( { kind: "npc-choice", choice } );
			dirty = true;
			return;
		}
		if ( panel === "Job Honor Rank" && id.startsWith( "job-honor-" ) ) {
			const honorState = jobHonor.state( Date.now() );
			if ( id.startsWith( "job-honor-tab:" ) ) {
				jobHonor.selectTab( id.slice( "job-honor-tab:".length ) as JobHonorTab );
			} else if ( id.startsWith( "job-honor-period:" ) ) {
				jobHonor.selectPeriod( id.slice( "job-honor-period:".length ) as JobHonorPeriod );
			} else if ( id.startsWith( "job-honor-page:" ) ) {
				const rows = honorState.feed ? honorRows( honorState.feed, honorState.tab, honorState.period ) : [];
				jobHonor.turnPage(
					Number( id.slice( "job-honor-page:".length ) ),
					Math.max( 1, Math.ceil( rows.length / JOB_HONOR_ROWS ) )
				);
			}
			dirty = true;
			return;
		}
		if ( id.startsWith( ATTENDANCE_NOTICE_PREFIX ) ) {
			// Wave 1 slice 9: the notice's Receive is the calendar's claim.
			const saved = experimental.state().saved;
			const claim = id.slice( ATTENDANCE_NOTICE_PREFIX.length );
			const request = saved.attendanceCalendar && saved.attendanceNotice ? attendance.activate( claim ) : null;
			if ( request ) sendGameplay( request );
			dirty = true;
			return;
		}
		if ( panel === "Attendance Calendar" && id.startsWith( "attendance-" ) ) {
			// Port-only (#3255): with the row off nothing is sent.
			const request = experimental.state().saved.attendanceCalendar ? attendance.activate( id ) : null;
			if ( request ) sendGameplay( request );
			dirty = true;
			return;
		}
		// CIFCOSStatus maps no left-click message (6A9BC0: only 0x8074 and
		// 0xD7), so the portrait's own 0x27 does nothing natively; selection is
		// the right-button release (6A9E40), a touch hold on touch screens.
		if ( id.startsWith( "cos-status:" ) && !experimental.state().saved.petClickOpensWindow ) return;
		if ( id === "cos-command-toggle" ) {
			cosHud.toggle();
			dirty = true;
			return;
		}
		if ( id.startsWith( "cos-command:" ) ) {
			executeCosCommand( Number( id.slice( 12 ) ) );
			return;
		}
		// Port-only: the server's 0x3FB1 state admits training; no saved client setting.
		if ( id.startsWith( "pet-skill-up:" ) && view?.gameplay?.petTraining?.gid === cosGid ) {
			sendGameplay( {
				kind: "cos-training",
				gid: cosGid,
				operation: PET_TRAINING_OP.learn,
				arg: Number( id.slice( 13 ) )
			} );
			return;
		}
		if ( id.startsWith( "pet-skill:" ) && view?.gameplay?.petTraining?.gid === cosGid ) {
			const skill = view?.gameplay?.petTraining?.skills.find( entry => entry.id === Number( id.slice( 10 ) ) );
			if ( skill?.action && skill.effectiveLevel > 0 ) {
				sendGameplay( {
					kind: "cos-training",
					gid: cosGid,
					operation: PET_TRAINING_OP.use,
					arg: skill.id,
					target: view?.gameplay?.target ?? 0
				} );
			}
			return;
		}
		if ( id === "pet-skill-reset" && view?.gameplay?.petTraining?.gid === cosGid ) {
			sendGameplay( { kind: "cos-training", gid: cosGid, operation: PET_TRAINING_OP.refund, arg: 0 } );
			return;
		}
		if ( id.startsWith( "item-mall-" ) && itemMall.compactAction( id ) ) {
			dirty = true;
			return;
		}
		if ( id === "event-interface-close" ) {
			eventGate = "closed";
			dirty = true;
			return;
		}
		if ( id === "event-interface-pcroom-close" ) {
			eventPcRoom = "closed";
			dirty = true;
			return;
		}
		if ( id === "mall-notice-close" || id === "mall-notice-enter" ) {
			// Button 5 closes the notice; button 4 (UIIT_STT_SILKMALL_DIRECT_ENTER)
			// enters the mall. INFERENCE: the notice has done its job once the
			// mall opens, so entering closes it too.
			mallNotice = "closed";
			dirty = true;
			try {
				if ( mallNoticeStorage ) {
					rememberMallNoticeClosed( mallNoticeStorage, mallNoticeRevision, {
						account,
						character: view?.session?.character ?? ""
					} );
				}
			} catch {}
			if ( id === "mall-notice-close" ) return;
			id = "item-mall";
		}
		if ( id === "item-mall-error-close" ) {
			itemMall.dismissProblem();
			dirty = true;
			return;
		}
		if ( id === "item-mall" ) {
			if ( view?.gameplay && !view.gameplay.inventoryPending ) sendGameplay( { kind: "mall-open" } );
			itemMall.open();
			dirty = true;
			return;
		}
		// The frame's X and the window's own Close button (node 8) both close it.
		if ( id === "item-mall-close" || id === "item-mall-close-button" ) {
			itemMall.close();
			dirty = true;
			return;
		}
		if ( id === "item-mall-home" ) {
			itemMall.browse( -1 );
			dirty = true;
			return;
		}
		if ( id === "item-mall-silk-close" || id === "item-mall-silk-open" || id === "item-mall-silk-receive" ) {
			if ( id === "item-mall-silk-close" ) itemMall.closeSilk();
			else itemMall.openSilk( id === "item-mall-silk-open" ? "buy" : "receive" );
			dirty = true;
			return;
		}
		if ( id === "item-mall-basket-empty" ) {
			itemMall.emptyBasket();
			dirty = true;
			return;
		}
		if ( id === "item-mall-silk-combo" ) {
			itemMall.toggleSilkCombo();
			dirty = true;
			return;
		}
		if ( id.startsWith( "item-mall-silk-period:" ) ) {
			itemMall.selectSilkPeriod( Number( id.slice( "item-mall-silk-period:".length ) ) );
			dirty = true;
			return;
		}
		if ( id === "item-mall-silk-inquire" && view?.gameplay ) {
			const state = itemMall.read( view.gameplay.itemMall );
			if ( !view.gameplay.inventoryPending ) {
				sendGameplay( { kind: "mall-silk-inquire", period: state.silk.period, list: state.silk.list } );
			}
			dirty = true;
			return;
		}
		if ( id.startsWith( "item-mall-category:" ) ) {
			itemMall.browse( Number( id.slice( "item-mall-category:".length ) ) );
			dirty = true;
			return;
		}
		// The renewal window's rail opens and closes its categories
		// (v1.696 00B0AC30).
		if ( id.startsWith( "item-mall-rail:" ) ) {
			itemMall.toggleRailCategory( Number( id.slice( "item-mall-rail:".length ) ) );
			dirty = true;
			return;
		}
		// Port-only, not native: the renewal window's goods card popup.
		if ( id.startsWith( "item-mall-popup:" ) ) {
			itemMall.openPopup( Number( id.slice( "item-mall-popup:".length ) ) );
			dirty = true;
			return;
		}
		if ( id === "item-mall-search-find" ) {
			itemMall.applySearch();
			dirty = true;
			return;
		}
		if ( id === "item-mall-popup-close" ) {
			itemMall.closePopup();
			dirty = true;
			return;
		}

		if ( id.startsWith( "item-mall-tab:" ) && view?.gameplay ) {
			const state = itemMall.read( view.gameplay.itemMall );
			itemMall.browse( state.category, Number( id.slice( "item-mall-tab:".length ) ) );
			dirty = true;
			return;
		}
		// Port-only, not native: the renewal window's gender filter (#4480).
		if ( id.startsWith( "item-mall-gender:" ) ) {
			itemMall.setGender( id.slice( "item-mall-gender:".length ) );
			dirty = true;
			return;
		}
		if ( id.startsWith( "item-mall-buy:" ) && view?.gameplay?.itemMall ) {
			const state = itemMall.read( view.gameplay.itemMall );
			const offer = state.offers[Number( id.slice( "item-mall-buy:".length ) )];
			if ( offer && !view.gameplay.inventoryPending ) itemMall.choose( offer );
			dirty = true;
			return;
		}
		if ( id.startsWith( "item-mall-page:" ) && view?.gameplay ) {
			const state = itemMall.read( view.gameplay.itemMall );
			itemMall.paginate( Number( id.slice( "item-mall-page:".length ) ), state.count );
			dirty = true;
			return;
		}
		if ( id.startsWith( "item-mall-bag-page:" ) && view?.gameplay ) {
			const game = view.gameplay;
			const slots = inventorySlots( 0, 0, game.inventorySlotCount ?? 0, game.equipmentSlotCount ?? 13, 0 );
			itemMall.selectBagPage( Number( id.slice( "item-mall-bag-page:".length ) ), slots.pages );
			dirty = true;
			return;
		}
		if ( id.startsWith( "item-mall-reserve:" ) && view?.gameplay?.itemMall ) {
			const state = itemMall.read( view.gameplay.itemMall );
			const offer = state.offers[Number( id.slice( "item-mall-reserve:".length ) )];
			if ( offer && !view.gameplay.inventoryPending ) itemMall.askReserve( offer );
			dirty = true;
			return;
		}
		if ( id.startsWith( "item-mall-wear:" ) && view?.gameplay?.itemMall ) {
			const state = itemMall.read( view.gameplay.itemMall );
			const offer = state.offers[Number( id.slice( "item-mall-wear:".length ) )];
			if ( offer && itemMall.wearEnabled( offer, view.gameplay.itemMall ) ) {
				if ( itemMall.canWear( offer, view.gameplay.itemMall ) ) itemMall.wear( offer, view.gameplay.itemMall );
				else hudMessages.append( hudCopy( "UIIT_MSG_STRGERR_EQUIPITEM" ), 0xffff7070 );
			}
			dirty = true;
			return;
		}
		if ( (id === "item-mall-root:4" || id === "item-mall-buy-all") && view?.gameplay?.itemMall ) {
			itemMall.askBatch( id === "item-mall-root:4" ? "worn" : "basket", view.gameplay.itemMall );
			dirty = true;
			return;
		}
		if ( id === "item-mall-question-confirm" && view?.gameplay?.itemMall ) {
			if ( !view.gameplay.inventoryPending ) itemMall.confirmQuestion( view.gameplay.itemMall );
			dirty = true;
			return;
		}
		if ( id === "item-mall-question-cancel" ) {
			itemMall.cancelQuestion();
			dirty = true;
			return;
		}
		if ( id === "item-mall-root:5" ) {
			itemMall.takeOff();
			dirty = true;
			return;
		}

		if ( id === "item-mall-points" ) {
			itemMall.showPoints();
			dirty = true;
			return;
		}
		if ( id === "item-mall-points-close" ) {
			itemMall.closePoints();
			dirty = true;
			return;
		}
		if ( id === "item-mall-points-apply" && view?.gameplay?.itemMall ) {
			const state = itemMall.read( view.gameplay.itemMall );
			itemMall.edit( state.quantity, state.pointDraft, view.gameplay.itemMall );
			itemMall.closePoints();
			dirty = true;
			return;
		}

		if ( id === "item-mall-purchase" && view?.gameplay?.itemMall ) {
			const request = itemMall.purchase( view.gameplay.itemMall, true );
			if ( itemMall.problem() ) hudMessages.append( itemMall.problem().split( "\n" )[0]!, 0xffff7070 );
			if ( request && !view.gameplay.inventoryPending ) sendGameplay( { kind: "mall-buy", request } );
			dirty = true;
			return;
		}
		if ( id === "item-mall-cancel" ) {
			itemMall.cancel();
			dirty = true;
			return;
		}
		if ( (id === "item-mall-quantity-up" || id === "item-mall-quantity-down") && view?.gameplay?.itemMall ) {
			const state = itemMall.read( view.gameplay.itemMall );
			itemMall.edit( state.quantity + (id.endsWith( "-up" ) ? 1 : -1), state.points, view.gameplay.itemMall );
			dirty = true;
			return;
		}

		if ( id === "return-cancel" ) {
			sendGameplay( { kind: "return-cancel" } );
			return;
		}
		if ( id === "gathering-cancel" ) {
			sendGameplay( { kind: "gathering-cancel" } );
			return;
		}
		if ( !view ) return;
		if ( groundDrop ) {
			if ( id === "ground-drop-cancel" ) {
				groundDrop = null;
				dirty = true;
			} else if ( id === "ground-drop-confirm" && !view.gameplay?.inventoryPending ) {
				const expected = groundDrop, item = view.gameplay?.inventory.find( i => i.slot === expected.slot );
				groundDrop = null;
				if ( item?.refObjId === expected.refObjId ) sendGameplay( { kind: "item-drop", slot: item.slot } );
				dirty = true;
			}
			return;
		}
		if ( id.startsWith( "withdrawal-" ) ) {
			if ( id === "withdrawal-close" ) {
				if ( withdrawal.boundToNpc() ) sendGameplay( { kind: "npc-close" } );
				withdrawal.close();
			} else if ( id === "withdrawal-cancel" ) withdrawal.select( "" );
			else if ( id === "withdrawal-decrease" ) withdrawal.adjust( 1 );
			else if ( id === "withdrawal-recover" ) withdrawal.adjust( -1 );
			else if ( id.startsWith( "withdrawal-choice:" ) ) {
				withdrawal.select( id.slice( "withdrawal-choice:".length ) );
			} else if ( id === "withdrawal-confirm" && view.gameplay ) {
				const state = withdrawal.read(
					view.gameplay,
					hud.data()?.masteryCosts ?? {},
					hud.data()?.withdrawalGoldPrices
				);
				if ( state.command ) {
					sendGameplay( state.command );
					withdrawal.select( "" );
				}
			}
			dirty = true;
			return;
		}
		if ( !gameWindows.movable() ) {
			if ( withdrawal.confirming() ) return;

			const question = questDetailsHud.state().question;
			if ( question && !id.startsWith( `quest-${question}-` ) ) return;
		}
		const phase = view.session?.phase ?? "signed-out";
		if ( npcPanel.event( { kind: "activate", id } ) ) {
			dirty = true;
			return;
		}
		if ( id === "npc-recall-designate" ) {
			const g = view.gameplay, c = g?.npcConversation;
			if ( c?.phase === "menu" && c.gid === g?.target && ((g.targetCapabilities ?? 0) & 0x40) ) {
				recallConfirm = c.gid;
				focus = null;
				composing = false;
				dirty = true;
			}
			return;
		}
		if ( id.startsWith( "npc-guild-soldier:" ) && guildManagerHud.soldiers() ) {
			const conversation = view.gameplay?.npcConversation;
			if ( conversation?.phase === "menu" ) {
				sendGameplay( {
					kind: "guild-soldier-attribute",
					gid: conversation.gid,
					attribute: Number( id.slice( "npc-guild-soldier:".length ) )
				} );
			}
			return;
		}
		if ( id.startsWith( "npc-guild:" ) ) {
			// 5DA1B0 cases 0x12..0x1D: the guild manager's rows (guild-manager.ts).
			const conversation = view.gameplay?.npcConversation, social = view?.gameplay?.social;
			if ( !conversation || conversation.phase !== "menu" ) return;
			const npc = conversation.gid, row = id.slice( 10 );
			if ( row === "create" || row === "master-leave" ) {
				guildManagerHud.openField( row, npc );
				focusAtEnd( "guild-manager-text", "" );
			} else if ( row === "level-up" ) guildManagerHud.ask( "level-up", npc, social?.guild?.level ?? 0 );
			else if ( row === "dissolve" || row === "secede" || row === "release" ) guildManagerHud.ask( row, npc );
			else if ( row === "compensation" ) sendGameplay( { kind: "guild-compensation", gid: npc } );
			else if ( row === "vote" ) {
				// 5DA1B0 case 0x1A: a vote whose candidates the client holds opens
				// at once; otherwise the row asks for them (0x7332) and 0xB332
				// opens the window (75CBD0).
				const vote = social?.guild?.votes?.find( v => v.kind === MASTER_RELEASE_VOTE );
				if ( vote?.candidates ) guildManagerHud.showVote( vote.id, vote.remainingMs, npc );
				else if ( vote ) {
					guildManagerHud.awaitVote( vote.id, npc );
					sendGameplay( { kind: "guild-vote-join", vote: vote.id } );
				}
			} else if ( row === "gp-history" ) {
				// Port-only (v1.696, #3917): the read stands at this
				// manager, and the list opens on the guild window's GP
				// page (the later interface's own tab).
				sendGameplay( { kind: "guild-gp-history", gid: npc } );
				if ( skin.v1696() ) {
					if ( !canLeavePanel() ) return;
					npcPanel.hide();
					gpHistoryOffset = 0;
					guildTab = 7;
					setPanel( "Guild" );
				}
			} else if ( row === "warehouse" ) {
				if ( !canLeavePanel() ) return;
				npcPanel.hide();
				sendGameplay( { kind: "storage-open-guild", gid: npc } );
				storagePanel.reset();
				setPanel( "Storage" );
			}
			dirty = true;
			return;
		}
		if ( id === "npc-academy-open" ) {
			// 5DA1B0 case 0x2D: the fee question (5D3880 type 6).
			const conversation = view.gameplay?.npcConversation;
			if ( !conversation || conversation.phase !== "menu" ) return;
			jobHud.ask( "academy-open", conversation.gid, 0 );
			dirty = true;
			return;
		}
		if ( id === "npc-academy-honor" ) {
			// 5D9CF0 case 0x2E: sends 0x72D0 with the storage NPC's GID.
			const conversation = view.gameplay?.npcConversation;
			if ( !conversation || conversation.phase !== "menu" ) return;
			sendGameplay( { kind: "academy-honor-rank", gid: conversation.gid } );
			dirty = true;
			return;
		}
		if ( id.startsWith( "npc-job-" ) ) {
			// 5DA1B0 cases 0x1E, 0x1F and 0x20/0x21: the join and withdrawal
			// questions and the alias window, for the guild NPC in conversation.
			const conversation = view.gameplay?.npcConversation, job = Number( id.slice( id.indexOf( ":" ) + 1 ) );
			if ( !conversation || conversation.phase !== "menu" ) return;
			if ( id.startsWith( "npc-job-join:" ) ) jobHud.ask( "join", conversation.gid, job );
			else if ( id.startsWith( "npc-job-withdraw:" ) ) jobHud.ask( "withdraw", conversation.gid, job );
			else if ( id.startsWith( "npc-job-alias:" ) ) {
				jobHud.openAlias( conversation.gid, !!view.gameplay?.job?.alias );
				focusAtEnd( "job-alias-text", "" );
			} else if ( id.startsWith( "npc-job-rank:" ) || id.startsWith( "npc-job-contribution:" ) ) {
				// Cases 0x22 and 0x23: the cached list, or 0x737E for it.
				sendGameplay( {
					kind: "job-rank",
					gid: conversation.gid,
					job,
					rank: id.startsWith( "npc-job-rank:" ) ? JOB_RANK_ACTIVITY : JOB_RANK_CONTRIBUTION
				} );
			} else if ( id.startsWith( "npc-job-outcome:" ) || id.startsWith( "npc-job-collect:" ) ) {
				// Cases 0x24 and 0x25: tell, then collect, the week's outcome.
				sendGameplay( {
					kind: "job-outcome",
					gid: conversation.gid,
					mode: id.startsWith( "npc-job-outcome:" ) ? JOB_OUTCOME_QUERY : JOB_OUTCOME_COLLECT
				} );
			} else if ( id.startsWith( "npc-job-previous:" ) ) {
				sendGameplay( { kind: "job-previous", gid: conversation.gid } );
			}
			dirty = true;
			return;
		}
		// 5DA1B0 case 0x10: the return point row sends 0x7495 type 1.
		if ( id === "npc-return-point" ) {
			const conversation = view.gameplay?.npcConversation;
			if ( conversation && conversation.phase === "menu" ) {
				sendGameplay( { kind: "travel-gate", gid: conversation.gid, type: 1, target: 0 } );
			}
			return;
		}
		// 5DA1B0 case 0x2A: a quest exit gate's row sends 0x7495 type 3. The
		// rows carry no choice of their own (AppendTeleportRows leaves it 0).
		if ( id.startsWith( "npc-gate-row:" ) ) {
			const conversation = view.gameplay?.npcConversation;
			if ( conversation && conversation.phase === "menu" ) {
				sendGameplay( { kind: "travel-instance", gid: conversation.gid, target: 0 } );
			}
			return;
		}
		// The Forgotten World attendants (finding claim 4): the exit row sends
		// 0x751D, the recall row opens the roster with 0x7519. Both close the
		// talk window, as the native click does.
		if ( id === "npc-instance-exit" || id === "npc-party-recall" ) {
			const conversation = view.gameplay?.npcConversation;
			if ( conversation && conversation.phase === "menu" ) {
				if ( id === "npc-instance-exit" ) {
					sendGameplay( { kind: "temple-exit", gid: conversation.gid } );
				} else {
					partyRecallHud.request();
					// The window's layout loads while the roster is on its way.
					resLayoutResources.request( "res-ui", PARTY_RECALL_LAYOUT );
					sendGameplay( { kind: "party-recall-roster", gid: conversation.gid } );
				}
				sendGameplay( { kind: "npc-close" } );
			}
			return;
		}
		if ( id.startsWith( "npc-reverse-return:" ) ) {
			const conversation = view.gameplay?.npcConversation;
			if ( conversation && conversation.phase === "menu" ) {
				sendGameplay( {
					kind: "travel-gate",
					gid: conversation.gid,
					type: 5,
					target: Number( id.slice( 19 ) )
				} );
			}
			return;
		}
		if ( id.startsWith( "npc-portal:" ) ) {
			const conversation = view.gameplay?.npcConversation;
			if ( conversation && conversation.phase === "menu" ) {
				const target = Number( id.slice( 11 ) );
				// Port-only, not native (#4136, #3541): the clicked link's
				// own level band rides the command (never the wire) so a
				// level refusal can name it; unrestricted links and an
				// unloaded catalogue note nothing.
				const portals = hud.data()?.portals,
					npc = view?.entities.find( e => e.gid === conversation.gid ),
					source = portals?.destinations.find( d => d.ref === npc?.refObjId ),
					link = source ?
						portals?.links.find( l => l.source === source.id && l.target === target ) :
						undefined,
					minLevel = link?.minLevel ?? 0,
					maxLevel = link?.maxLevel ?? 0;
				sendGameplay( {
					kind: "travel-gate",
					gid: conversation.gid,
					type: 2,
					target,
					...(minLevel > 0 ? { minLevel } : {}),
					...(maxLevel > 0 ? { maxLevel } : {})
				} );
			}
			return;
		}
		if (
			id === "npc-talk" || id === "npc-withdraw" || id === "npc-event-exchange" || id === "npc-close" ||
			id === "npc-talkend" || id.startsWith( "npc-choice:" )
		) {
			sendGameplay(
				id === "npc-talk" ?
					{ kind: "npc-talk" } :
					id === "npc-withdraw" ?
					{ kind: "npc-withdraw" } :
					id === "npc-event-exchange" ?
					{ kind: "npc-event-exchange" } :
					id.startsWith( "npc-choice:" ) ?
					{ kind: "npc-choice", choice: Number( id.slice( 11 ) ) } :
					{ kind: "npc-close" }
			);
			dirty = true;
			return;
		}
		if ( id === "rebirth-point" || id === "rebirth-alternate" ) {
			if ( !rebirthDue || deathDismissed ) return;
			if ( id === "rebirth-alternate" && (view.gameplay?.progression?.level ?? Infinity) > 10 ) {
				deathDismissed = true;
				dirty = true;
				return;
			}
			sendGameplay( { kind: "rebirth", choice: id === "rebirth-point" ? 1 : 2 } );
			dirty = true;
			return;
		}
		const exclusive = !gameWindows.movable() || id === "submit";
		if ( stallHud.prompt() && (exclusive || id.startsWith( "stall-prompt-" )) ) {
			if ( id === "submit" ) id = "stall-prompt-ok";
			if ( id === "stall-prompt-ok" || id === "stall-prompt-cancel" ) {
				answerStallPrompt( id === "stall-prompt-ok" );
			}
			return;
		}
		if ( splitStack && (exclusive || id === "split-confirm" || id === "split-cancel") ) {
			if ( id === "submit" ) id = "split-confirm";
			if ( ![ "split-confirm", "split-cancel" ].includes( id ) ) return;
			if ( id === "split-confirm" ) {
				const game = view.gameplay,
					item = game?.inventory.find( i => i.slot === splitStack!.slot ),
					quantity = Math.max(
						1,
						Math.min( splitStack.quantity - 1, Math.trunc( Number( splitAmount ) || 1 ) )
					),
					destination = Array.from( {
						length: Math.max( 0, (game?.inventorySlotCount ?? 13) - (game?.equipmentSlotCount ?? 13) )
					}, ( _, i ) => i + (game?.equipmentSlotCount ?? 13) ).find( slot =>
						!game?.inventory.some( i => i.slot === slot )
					);
				if (
					game && !game.inventoryPending && item?.refObjId === splitStack.refObjId &&
					item.quantity === splitStack.quantity && destination !== undefined
				) sendGameplay( { kind: "inventory-move", source: item.slot, destination, quantity } );
			}
			splitStack = null;
			focus = null;
			dirty = true;
			return;
		}
		if ( exchangeCount && (exclusive || id === "exchange-count-confirm" || id === "exchange-count-cancel") ) {
			if ( id === "submit" ) id = "exchange-count-confirm";
			if ( ![ "exchange-count-confirm", "exchange-count-cancel" ].includes( id ) ) return;
			if ( id === "exchange-count-confirm" ) {
				const game = view.gameplay,
					item = game?.inventory.find( i => i.slot === exchangeCount!.slot ),
					quantity = Math.max(
						1,
						Math.min( exchangeCount.quantity, Math.trunc( Number( exchangeAmount ) || 1 ) )
					);
				if (
					game && !game.inventoryPending && item?.refObjId === exchangeCount.refObjId &&
					item.quantity === exchangeCount.quantity && game.exchange?.open && !game.exchange.ownLocked
				) {
					if ( quantity === item.quantity ) {
						sendGameplay( { kind: "exchange-put", slot: item.slot } );
					} else {
						// The put names only a slot, so the un-offered rest first
						// moves off the stack; no free slot moves nothing.
						const destination = firstFreeSlot(
							game.inventory,
							game.equipmentSlotCount ?? 13,
							game.inventorySlotCount ?? 13
						);
						if ( destination !== null ) {
							sendGameplay( {
								kind: "inventory-move",
								source: item.slot,
								destination,
								quantity: item.quantity - quantity
							} );
							sendGameplay( { kind: "exchange-put", slot: item.slot } );
						}
					}
				}
			}
			exchangeCount = null;
			focus = null;
			dirty = true;
			return;
		}
		if ( goldDialog && (exclusive || id === "drop-gold" || id === "gold-cancel") ) {
			if ( id === "submit" ) id = "drop-gold";
			if ( ![ "drop-gold", "gold-cancel" ].includes( id ) ) return;
		}
		if ( blockList.state().question && (exclusive || id === "blocking-ok" || id === "blocking-cancel") ) {
			if ( id === "submit" ) id = "blocking-ok";
			if ( ![ "blocking-ok", "blocking-cancel" ].includes( id ) ) return;
		}
		if ( friendDialog && (exclusive || id === "friend-ok" || id === "friend-cancel") ) {
			if ( id === "submit" ) id = "friend-ok";
			if ( ![ "friend-ok", "friend-cancel" ].includes( id ) ) return;
		}
		if ( letterHud.deleting() && (exclusive || id === "letter-delete-ok" || id === "letter-delete-cancel") ) {
			if ( id === "submit" ) id = "letter-delete-ok";
			if ( ![ "letter-delete-ok", "letter-delete-cancel" ].includes( id ) ) return;
		}
		// Enter in the write window's receiver field sends nothing: the original
		// sends only from its Send button (607B80).
		if ( id === "submit" && letterHud.drafting() && panel === "Guild" && guildTab === 5 ) return;
		if ( petNameDialog && (exclusive || id === "pet-name-ok" || id === "pet-name-cancel") ) {
			if ( id === "submit" ) id = "pet-name-ok";
			if ( ![ "pet-name-ok", "pet-name-cancel" ].includes( id ) ) return;
		}
		if ( id === "submit" && consolePhase !== 0 && view.gameplay?.eligibility?.gm ) {
			if ( consoleText && !composing ) {
				// Enter over an open catalogue runs the highlighted row with the
				// composer's default amount; otherwise the line is sent as typed.
				gmHelper.observe( consoleText, GM_HELPER_ROWS );
				const line = gmHelper.run( consoleText );
				appendConsoleLine( line );
				consoleHistory = [ ...consoleHistory.slice( -199 ), line ];
				consoleHistoryIndex = consoleHistory.length;
				// 50F260 tries a GM command, then the command.txt table. Their names
				// are disjoint (the table lookup is case-sensitive), so the table
				// match decides which owner takes the line.
				const command = debugCommand( hud.data()?.commandTable ?? new Map(), line );
				// The client-local GM family (gm-local-commands.ts): the arms
				// whose effects live on this side of the worker boundary -
				// chat text (the key resolves here, hudCopy), the window
				// option, and the gacha window's own play path. The worker
				// runs the rest (casts, waypoints).
				const localCommand = command ? null : gmLocalCommand( line );
				if ( command ) runDebugCommand( command );
				else if ( localCommand?.type === "textchat" ) {
					const text = hudCopy( localCommand.key );
					if ( text ) sendGameplay( { kind: "chat", channel: 1, text } );
				} else if ( localCommand?.type === "smsg" ) {
					sendGameplay( { kind: "chat", channel: 1, text: localCommand.text } );
				} else if ( localCommand?.type === "inputchat" ) {
					// No ChatString.txt asset ships with the port: the native
					// missing-file line (it formats the argument), and
					// nothing is sent.
					appendConsoleLine( `ChatString Error. -> ${localCommand.arg}` );
				} else if ( localCommand?.type === "window" ) {
					options = { ...options, windowMode: localCommand.windowed };
					optionDraft = { ...optionDraft, windowMode: localCommand.windowed };
					saveOptions( options );
					appendConsoleLine(
						localCommand.windowed ?
							"Window Mode(Please Game Restart)" :
							"FullScreen Mode(Please Game Restart)"
					);
				} else if ( localCommand?.type === "gachastart" ) {
					const roll = gachaHud.play( gachaInput() );
					if ( roll ) sendGameplay( { kind: "gacha-roll", ...roll } );
				} else sendGameplay( { kind: "gm-command", line } );
				consoleText = "";
				selection = [ 0, 0 ];
				focusRequest = { id: "gm-input", revision: ++focusRevision, caret: 0 };
				dirty = true;
			}
			return;
		}
		if ( id === "submit" && focus === STALL_CHAT_TEXT ) id = "stall-chat-send";
		if ( id === "submit" && shopDialog && panel === "Shop" ) {
			if ( composing ) return;
			id = "shop-trade";
		}
		if ( id === "submit" ) {
			if ( view.frontend?.dialog || view.frontend?.creation ) return;
			id = phase === "world" ? "chat-send" : phase === "character-select" ? "enter" : "login";
		}
		const control = controls.find( c => c.id === id );
		if ( control?.disabled ) return;
		// World map town icons are CIFWorldMap hit areas (57F43D button-up), not
		// CIFButtons; retail plays no click for them.
		if ( control?.kind === "button" && !id.startsWith( "server:" ) && !id.startsWith( "map-town:" ) ) clickSound();
		if (
			control &&
			(chatScroll.event( { kind: "activate", id } ) || statusScroll.event( { kind: "activate", id } ) ||
				stallChatScroll.event( { kind: "activate", id } ) ||
				stallMemberScroll.event( { kind: "activate", id } ))
		) {
			dirty = true;
			return;
		}
		// Another pick withdraws the delete question, which names nobody.
		if ( id.startsWith( "friend-row:" ) && friendDialog === "remove" ) friendDialog = null;
		if ( id.startsWith( "friend-row:" ) ) friendSelected = Number( id.slice( 11 ) );
		// 605230 re-sorts by name, always ascending (the list is drawn sorted).
		else if ( id === "friend-sort" ) friendOffset = 0;
		else if ( id === "friend-up" ) friendOffset = Math.max( 0, friendOffset - 1 );
		else if ( id === "friend-down" ) friendOffset++;
		else if ( id === "guild-member-up" ) guildMemberOffset = Math.max( 0, guildMemberOffset - 1 );
		else if ( id === "guild-member-down" ) guildMemberOffset++;
		else if ( id === "friend-whisper" ) {
			const row = view.gameplay?.friends?.rows.find( r => r.jid === friendSelected );
			if ( row ) beginWhisper( row.name );
		} else if ( id === "friend-add" || id === "friend-remove" ) {
			if ( id === "friend-remove" && !view.gameplay?.friends?.rows.some( r => r.jid === friendSelected ) ) return;
			friendDialog = id === "friend-add" ? "add" : "remove";
			// 602010: the add box opens with the selected player's name, or a
			// selected mounted pet's rider (friendAddPrefill).
			friendInput = friendDialog === "add" ?
				friendAddPrefill( view.gameplay?.target, view.entities ?? [], view.gameplay?.localGid ) :
				"";
			focus = friendDialog === "add" ? "friend-name" : null;
			selection = [ friendInput.length, friendInput.length ];
			focusRequest = { id: focus, revision: ++focusRevision, caret: friendInput.length };
		} else if ( id === "cos-name" ) {
			// 6A5990: the name box for the shown, still unnamed pet.
			const record = view.gameplay?.cosRecords?.find( r => r.gid === cosGid );
			if ( !record || record.name || (record.band !== 3 && record.band !== 4) ) return;
			petNameDialog = { gid: record.gid, phase: "input" };
			petNameInput = "";
			focus = "pet-name";
			selection = [ 0, 0 ];
			focusRequest = { id: focus, revision: ++focusRevision, caret: 0 };
		} else if ( id === "pet-name-cancel" ) {
			petNameDialog = null;
			focus = null;
			focusRequest = { id: null, revision: ++focusRevision, caret: 0 };
		} else if ( id === "pet-name-ok" && petNameDialog ) {
			if ( petNameDialog.phase === "input" ) {
				// 6A59E0: 2..12 characters under the name rules (12:14), then the
				// one-time confirm.
				const rules = hud.data()?.nameRules;
				if ( !rules ) return;
				const key = petNameError( petNameInput, rules );
				if ( key ) {
					hudMessages.append( hudCopy( key ) );
					dirty = true;
					return;
				}
				petNameDialog = { ...petNameDialog, phase: "confirm" };
				focus = null;
				focusRequest = { id: null, revision: ++focusRevision, caret: 0 };
			} else {
				// 6A5570: Yes sends 0x7571.
				sendGameplay( { kind: "cos-name", gid: petNameDialog.gid, name: petNameInput } );
				petNameDialog = null;
			}
		} else if ( id === "friend-cancel" || (id === "friend-ok" && friendDialog) ) {
			const name = friendInput.trim(), asked = id === "friend-ok" ? friendDialog : null;
			if ( asked === "add" && name ) sendGameplay( { kind: "friend-request", name } );
			if ( asked === "remove" && friendSelected ) sendGameplay( { kind: "friend-delete", jid: friendSelected } );
			friendDialog = null;
			focus = null;
			focusRequest = { id: null, revision: ++focusRevision, caret: 0 };
		} else if ( id === "friend-accept" || id === "friend-refuse" ) {
			sendGameplay( { kind: "friend-answer", accept: id === "friend-accept" } );
		} else if ( id === "friend-conclusion-confirm" ) {
			sendGameplay( { kind: "friend-conclusion-close" } );
		} else if ( id.startsWith( "letter-" ) ) {
			letterHud.activate( id );
		} else if ( pressBlockList( blockList.activate( id ) ) ) {}
		else if ( id === "stat-str" || id === "stat-int" ) {
			sendGameplay( { kind: "stat-increase", stat: id === "stat-str" ? "str" : "int" } );
		} else if ( id.startsWith( "option-tab:" ) ) {
			const index = Number( id.slice( 11 ) );
			if ( Number.isInteger( index ) && index >= 0 && index < 5 ) {
				optionTab = index;
				bindingSelected = -1;
				videoCombo = VIDEO_COMBO_CLOSED;
			}
		} else if ( id.startsWith( "option-toggle:" ) ) {
			const key = gameOption( id.slice( 14 ) );
			optionDraft = { ...optionDraft, [key]: !optionDraft[key] };
		} else if ( id.startsWith( "option-video-record:" ) ) {
			const active = Number( id.slice( 20 ) );
			if ( active === 0 || active === 1 ) {
				videoDraft = { ...videoDraft, active };
				videoCombo = VIDEO_COMBO_CLOSED;
			}
		} else if ( id.startsWith( "option-video-combo:" ) ) {
			const n = Number( id.slice( 19 ) );
			if (
				n === -1 || n === VIDEO_BRIGHTNESS_SLOT || n === VIDEO_FRAME_LIMIT_SLOT ||
				videoRows().some( r => r.slot === n )
			) {
				videoCombo = videoCombo === n ?
					VIDEO_COMBO_CLOSED :
					n;
			}
		} else if ( id.startsWith( "option-video-choice:" ) ) {
			const [, slot, value] = id.split( ":" );
			if ( Number( slot ) === VIDEO_FRAME_LIMIT_SLOT ) {
				const frameLimit = frameLimits()[Number( value )];
				if ( frameLimit !== undefined ) videoDraft = { ...videoDraft, frameLimit };
			} else if ( Number( slot ) === VIDEO_BRIGHTNESS_SLOT ) {
				const brightness = Number( value );
				if ( brightnessStepKeys()[brightness] ) videoDraft = { ...videoDraft, brightness };
			} else if ( Number( slot ) === -1 ) {
				const size = displaySizes()[Number( value )];
				if ( size ) {
					const { displaySize: _previous, ...rest } = videoDraft;
					videoDraft = size[0] ? { ...rest, displaySize: size } : rest;
				}
			} else videoDraft = changeVideo( videoDraft, Number( slot ), Number( value ) );
			videoCombo = VIDEO_COMBO_CLOSED;
		} else if ( id === "option-video-up" || id === "option-video-down" ) {
			const max = skin.v1696() && v1696Resources.resUiWindow( "optionwnd" ) ?
				videoScrollMaxV1696( VIDEO_SCROLL_MAX + VIDEO_VISIBLE_ROWS ) :
				VIDEO_SCROLL_MAX;
			videoScroll = Math.max( 0, Math.min( max, videoScroll + (id.endsWith( "up" ) ? -1 : 1) ) );
			videoCombo = VIDEO_COMBO_CLOSED;
		} else if ( id.startsWith( "option-bind:" ) ) {
			const n = Number( id.slice( 12 ) );
			if ( Number.isInteger( n ) && n >= 0 && n < 34 ) bindingSelected = n;
		} else if ( id.startsWith( "option-mouse:" ) ) {
			const n = Number( id.slice( 13 ) );
			if ( n === 0 || n === 1 ) bindingDraft = { ...bindingDraft, mouseMode: n };
		} else if ( id === "option-input-up" || id === "option-input-down" ) {
			const max = skin.v1696() && v1696Resources.resUiWindow( "optionwnd" ) ?
				inputScrollMaxV1696( INPUT_LABEL_COUNT ) :
				12;
			bindingScroll = Math.max( 0, Math.min( max, bindingScroll + (id.endsWith( "up" ) ? -1 : 1) ) );
		} else if ( id.startsWith( "option-sight:" ) ) sightDraft = sightMode( Number( id.slice( 13 ) ) );
		else if ( id === "option-beginner" ) beginnerDraft = !beginnerDraft;
		else if ( id.startsWith( "option-mute:" ) ) {
			const key = id.slice( 12 );
			if ( key === "muteBgm" || key === "muteEffects" || key === "muteEnvironment" ) {
				updateAudioDraft( { ...audioDraft, [key]: !audioDraft[key] } );
			}
		} else if ( id.startsWith( "option-audio-step:" ) ) {
			const [, key, delta] = id.split( ":" );
			if ( (key === "bgm" || key === "effects" || key === "environment") && (delta === "-1" || delta === "1") ) {
				updateAudioDraft( {
					...audioDraft,
					[key]: stepAudioLevel( audioDraft[key], Number( delta ) )
				} );
			}
		} else if ( id === "option-default" ) {
			if ( optionTab === 0 ) {
				videoDraft = resetVideoRecord( videoDraft );
				// The later window has no Camera tab: Default also resets the sight.
				if ( skin.v1696() && v1696Resources.resUiWindow( "optionwnd" ) ) {
					sightDraft = 0;
					sight = 0;
					saveSight( 0 );
					announceSight( 0 );
				}
				videoCombo = VIDEO_COMBO_CLOSED;
			} else if ( optionTab === 1 ) updateAudioDraft( defaultAudioOptions() );
			else if ( optionTab === 2 ) {
				sightDraft = 0;
				sight = 0;
				saveSight( 0 );
				announceSight( 0 );
			} else if ( optionTab === 3 ) {
				bindingDraft = defaultInputOptions();
				bindingSelected = -1;
			} else if ( optionTab === 4 ) {
				optionDraft = defaultGameOptions();
				beginnerDraft = (view.gameplay?.progression?.maxLevel ?? view.gameplay?.progression?.level ?? 1) <= 19;
			}
		} else if ( id === "option-cancel" ) setPanel( "" );
		else if ( id === "option-apply" || id === "option-ok" ) {
			// Apply commits every tab, as OK does; only OK also closes. Returning
			// after the video tab left game options and the beginner mark unsent.
			video = videoOptions( videoDraft );
			saveVideo( video );
			saveOptions( optionDraft );
			const local = view.entities.find( e => e.gid === view?.gameplay?.localGid );
			if ( local && !!((local.visualFlags ?? 0) & 1) !== beginnerDraft ) {
				sendGameplay( { kind: "beginner-mark", enabled: beginnerDraft } );
			}
			bindings = quickbarKeysHud.nativeBound( bindings, inputOptions( bindingDraft ) );
			saveBindings( bindings );
			if ( sightDraft !== sight ) announceSight( sightDraft );
			sight = sightDraft;
			saveSight( sight );
			audioSaved = { ...audioDraft };
			audioPreference( audioSaved, true );
			if ( id === "option-ok" ) setPanel( "" );
			else dirty = true;
		} else if ( id.startsWith( "option-scroll:" ) ) {
			const [group, delta] = id.slice( 14 ).split( ":" ).map( Number );
			if ( group === 0 || group === 1 ) {
				optionScroll[group] = gameOptionScroll( group, optionScroll[group]! + (delta ?? 0) );
			}
		} else if ( id === "recovery-enable" && sroMacroHud === recoveryHud ) {
			recoveryEnabled = !recoveryEnabled;
			dirty = true;
		} else if ( pressAutoPotion( id ) ) {}
		else if ( id === "gacha-exchange" && view.gameplay?.target ) {
			// 5DB662: 642270 looks for a voucher in the bag first; with none the talk window says so.
			const gid = view.gameplay.target;
			if ( view.gameplay.inventory.some( row => row.slot >= 13 && isGachaVoucher( row.typeFlags ) ) ) {
				gachaHud.clearNoVoucher();
				sendGameplay( { kind: "gacha-exchange", gid } );
			} else gachaHud.noVoucher( gid );
		} else if ( id === "gacha-open" && view.gameplay?.target ) {
			sendGameplay( { kind: "gacha-open", gid: view.gameplay.target } );
		} else if ( id.startsWith( "alchemy-mode:" ) ) {
			socketPage.choose( false );
			alchemyMode = id.slice( 13 ) as typeof alchemyMode;
			alchemySlots = [];
			alchemyQuantity = "1";
		} else if ( id === SOCKET_TAB_ID ) {
			socketPage.choose( true );
			alchemyConfirmDismantle = false;
		} else if ( id.startsWith( "alchemy-socket" ) && view.gameplay?.socketAlchemy ) {
			socketPressed( socketPage.press( id, view.gameplay.inventory, view.gameplay.socketAlchemy ) );
		} else if ( id.startsWith( "alchemy-tab:" ) ) {
			socketPage.choose( false );
			// The box's tabs (v1.696, #3915): the tab owns the operation,
			// so a switch clears the slots and any dismantle confirmation.
			alchemyTab = id.slice( 12 ) as AlchemyBoxTab;
			alchemyMode = alchemyBoxTabMode( alchemyTab );
			alchemySlots = [];
			alchemyQuantity = "1";
			alchemyConfirmDismantle = false;
		} else if ( id.startsWith( "alchemy-slot:" ) ) {
			const item = view.gameplay?.inventory.find( r => r.slot === Number( id.slice( 13 ) ) );
			const sockets = view.gameplay?.socketAlchemy;
			if ( item && socketPage.shown( sockets ) ) {
				socketPressed( socketPage.give( item, view.gameplay!.inventory, sockets ) );
			} else if ( item && !view.gameplay?.inventoryPending ) {
				const target = alchemySlots.length ?
					view.gameplay?.inventory.find( r => r.slot === alchemySlots[0] ) :
					undefined;
				const next = view.gameplay?.alchemyBox === true ?
					alchemyBoxSelection( alchemyTab, alchemyMode, alchemySlots, item, target ) :
					alchemySelection( alchemyMode, alchemySlots, item, target );
				if ( next?.refusal ) hudMessages.append( hudCopy( next.refusal ) );
				else if ( next ) {
					alchemyMode = next.mode;
					alchemySlots = next.slots;
					alchemyQuantity = "1";
					alchemyConfirmDismantle = false;
				}
			}
		} else if ( id === "alchemy-cancel" ) sendGameplay( { kind: "alchemy-cancel" } );
		else if ( id === "alchemy-disjoint-all" ) {
			// The Disjoint tab's all-slots press: every material stack in
			// the bag, then the run starts (the native button sends).
			const all = alchemyDisjointAll( view.gameplay?.inventory ?? [] );
			if ( "refusal" in all ) hudMessages.append( hudCopy( all.refusal ) );
			else {
				alchemyMode = "compound";
				alchemySlots = all.slots;
				alchemyQuantity = String( all.quantity );
				activate( "alchemy-start" );
			}
		} else if ( id === "alchemy-dismantle-ok" ) {
			// The alert's OK sends the dismantle the start press held.
			alchemyConfirmDismantle = false;
			if ( !alchemyFusing() ) {
				sendGameplay( {
					kind: "alchemy-start",
					mode: alchemyMode,
					slots: [ ...alchemySlots ],
					quantity: Number( alchemyQuantity )
				} );
			}
		} else if ( id === "alchemy-dismantle-cancel" ) alchemyConfirmDismantle = false;
		else if ( id === "alchemy-start" ) {
			if ( alchemyFusing() ) return;
			// The Dismantle tab asks first (the box's alert); a second
			// press with the alert up sends (as does its OK button).
			if ( view.gameplay?.alchemyBox === true && alchemyTab === "dismantle" && !alchemyConfirmDismantle ) {
				alchemyConfirmDismantle = true;
				return;
			}
			alchemyConfirmDismantle = false;
			sendGameplay( {
				kind: "alchemy-start",
				mode: alchemyMode,
				slots: [ ...alchemySlots ],
				...([ "compound", "advanced", "dissolve" ].includes( alchemyMode ) ?
					{ quantity: Number( alchemyQuantity ) } :
					{})
			} );
		} else if ( id.startsWith( "gacha-prize:" ) ) {
			// 642550: a prize slot click while no roll is in flight.
			gachaHud.select( Number( id.slice( 12 ) ), gachaHud.frame( gachaInput() ).busy );
		} else if ( id.startsWith( "gacha-bag-page:" ) ) gachaHud.setBag( Number( id.slice( 15 ) ) );
		else if ( id === "gacha-china" || id === "gacha-europe" ) {
			if ( gachaSelectNow()?.countryChoice ) gachaHud.chooseCountry( id === "gacha-china" ? 0 : 1 );
		} else if ( id.startsWith( "gacha-select-combo:" ) ) gachaHud.toggleCombo( Number( id.slice( 19 ) ) );
		else if ( id === "gacha-select-combo-scroll-up" || id === "gacha-select-combo-scroll-down" ) {
			gachaHud.scrollCombo( id.endsWith( "-up" ) ? -1 : 1 );
		} else if ( id.startsWith( "gacha-select-choice:" ) ) gachaHud.chooseCombo( Number( id.slice( 20 ) ) );
		else if ( id === "gacha-select-start" ) gachaHud.startSelect( gachaSelectNow()?.filter ?? null );
		else if ( id.startsWith( "gacha-page:" ) ) {
			const grid = gachaGrid();
			if ( grid ) gachaHud.setPage( Number( id.slice( 11 ) ), grid.last, gachaHud.frame( gachaInput() ).busy );
		} else if ( id === "gacha-play" ) {
			const roll = gachaHud.play( gachaInput() );
			if ( roll ) sendGameplay( { kind: "gacha-roll", ...roll } );
		} else if ( id === "process-next" ) processPage++;
		else if ( id === "process-prev" ) processPage = Math.max( 0, processPage - 1 );
		else if ( id === "invite-accept" || id === "invite-refuse" || id === "invite-close" ) {
			sendGameplay( { kind: "social-consent", accept: id === "invite-accept" } );
		} else if ( id === "resurrection-accept" || id === "resurrection-refuse" ) {
			sendGameplay( { kind: "resurrection-consent", accept: id === "resurrection-accept" } );
		} else if ( id === "instance-accept" || id === "instance-refuse" ) {
			sendGameplay( { kind: "instance-consent", accept: id === "instance-accept" } );
		} else if ( id === "party-summon-accept" || id === "party-summon-refuse" ) {
			sendGameplay( { kind: "party-summon-answer", accept: id === "party-summon-accept" } );
		} else if ( id === "party-summon-open" ) {
			partySummonHud.request();
			sendGameplay( { kind: "party-summon-roster" } );
		} else if ( id === "party-summon" ) {
			sendGameplay( { kind: "party-summon" } );
		} else if ( id === "party-summon-close" ) {
			partySummonHud.close();
		} else if ( id === "party-recall-accept" || id === "party-recall-refuse" ) {
			sendGameplay( { kind: "party-recall-answer", accept: id === "party-recall-accept" } );
		} else if ( id === "guild-recall-accept" || id === "guild-recall-refuse" ) {
			sendGameplay( { kind: "guild-recall-answer", accept: id === "guild-recall-accept" } );
		} else if ( id.startsWith( PARTY_RECALL_ROW_ID ) ) {
			partyRecallHud.select( Number( id.slice( PARTY_RECALL_ROW_ID.length ) ) );
		} else if ( id === PARTY_RECALL_SUMMON_ID ) {
			// 607C80: Summon sends the selected member, which then waits.
			const gid = partyRecallHud.summon( uiNow );
			if ( gid ) sendGameplay( { kind: "party-recall-pick", gid } );
		} else if ( id === "party-recall-close" ) {
			partyRecallHud.close();
		} else if ( id === "party-invite" && view.gameplay?.target ) {
			sendGameplay( {
				kind: "party-invite",
				gid: view.gameplay.target,
				options: effectivePartyOptions( view.gameplay.social, partySettings.chosen() )
			} );
		} else if ( partySettings.press( id ) ) {}
		else if ( id.startsWith( "social-member:" ) ) {
			socialMember = Number( id.slice( 14 ) );
			confirmSocial = "";
			// These two boxes name nobody either: they are about the last pick.
			if ( guildDialog === "role" || guildDialog === "title" ) guildDialog = "";
		} else if ( id === "social-next" ) socialPage++;
		else if ( id === "social-prev" ) socialPage = Math.max( 0, socialPage - 1 );
		else if ( id === "party-leave" || (id === "party-disband" && panel === "Party") ) {
			sendGameplay( { kind: "party-leave" } );
		} else if ( id.startsWith( "party-member-kick:" ) ) {
			sendGameplay( { kind: "party-kick", id: Number( id.slice( 18 ) ) } );
		} else if ( id.startsWith( "party-member-select:" ) || id === "party-appoint" ) {
			if ( !view.gameplay?.v1696Social ) return;
			socialMember = partyAppointHud.activate( id, view.gameplay.social );
			confirmSocial = socialMember ? "party-appoint" : "";
		} else if ( id === "guild-kick" ) {
			// 5E4C30 slot 2 → 703DD0 sends the ban on the click. With no member
			// selected nothing happens; the worker refuses the master or oneself
			// (guildBanRefused) with its 0x10 notice, before any question.
			// Port-only, not native (owner 2026-10-15; the default with no row
			// since 2026-11-21): Withdraw asks first.
			const social = view.gameplay?.social;
			const member = social?.guild?.members.find( m => m.id === socialMember );
			if ( !member ) return;
			if ( !guildBanRefused( social?.guild ?? null, social?.localName ?? "", member.name ) ) confirmSocial = id;
			else sendGameplay( { kind: "guild-kick", name: member.name } );
		} else if ( [ "party-kick", "guild-leave", "guild-dissolve" ].includes( id ) ) {
			// The question box below (socialQuestion) asks first.
			confirmSocial = id;
		} else if ( id === "social-confirm-yes" ) {
			const gid = view.gameplay?.target ?? 0,
				member = view.gameplay?.social?.guild?.members.find( m => m.id === socialMember );
			if ( confirmSocial === "party-appoint" ) {
				if (
					view.gameplay?.v1696Social &&
					socialQuestion( confirmSocial, null, socialMember, null, view.gameplay.social )
				) sendGameplay( { kind: confirmSocial, id: socialMember } );
			} else if ( confirmSocial === "party-kick" ) sendGameplay( { kind: confirmSocial, id: socialMember } );
			else if ( confirmSocial === "guild-kick" && member ) {
				sendGameplay( { kind: confirmSocial, name: member.name } );
			} else if ( confirmSocial === "guild-leave" || confirmSocial === "guild-dissolve" ) {
				sendGameplay( { kind: confirmSocial, gid } );
			} else if ( confirmSocial === "guild-title" && grantAsk ) {
				// 6971B0 case 0x14 sends 0x72BC with the asked member and nickname.
				sendGameplay( { kind: "guild-title", id: grantAsk.id, name: grantAsk.name } );
			}
			confirmSocial = "";
			grantAsk = null;
		} else if ( id === "social-confirm-no" ) {
			confirmSocial = "";
			grantAsk = null;
		} else if ( id === "crest-delete-yes" ) {
			// 6978A1's OK arm (#2282): with no crest it prints the error
			// line (67A600 type 0) and composes nothing; the crest the
			// box judges is the local state the display reads. The use
			// goes out only while one stands - the server judges again.
			const ask = crestDeleteAsk;
			crestDeleteAsk = null;
			const item = ask && view?.gameplay?.inventory.find( row => row.slot === ask.slot );
			if ( ask && item && item.refObjId === ask.refObjId && item.quantity > 0 ) {
				const social = view?.gameplay?.social,
					crest = ask.kind === "guild" ? social?.guild?.crest : social?.allianceCrests?.[1];
				if ( crest === undefined || crest === 0 || crest === 0xffffffff ) {
					hudMessages.append( hudCopy( crestDeleteKeys( ask.kind ).refused ) );
				} else sendGameplay( { kind: "item-use", slot: ask.slot, crestDelete: true } );
			}
		} else if ( id === "crest-delete-no" ) {
			crestDeleteAsk = null;
		} else if ( prize.handles( id ) ) {
			const move = prize.confirmTransfer( id, view );
			if ( move ) sendGameplay( { kind: "storage-move", move } );
		} else if ( id === "collection-book-yes" ) {
			// The book's confirm (#4898, port choice 2): the bag row is still
			// the asked one, so the ordinary use goes out; the server finds
			// the theme and slot from the talisman's codename.
			const ask = collectionBook.takeAsk();
			const item = ask && view?.gameplay?.inventory.find( row => row.slot === ask.slot );
			if ( ask && item && item.refObjId === ask.refObjId && item.quantity > 0 ) {
				sendGameplay( { kind: "item-use", slot: ask.slot, collectionBook: true } );
			}
		} else if ( id === "collection-book-no" ) {
			collectionBook.dropAsk();
		} else if ( id.startsWith( "collection-book-theme:" ) ) {
			collectionBook.selectTheme( Number( id.slice( "collection-book-theme:".length ) ) );
		} else if ( id.startsWith( "collection-book-slot:" ) ) {
			collectionBook.openStory( Number( id.slice( "collection-book-slot:".length ) ) );
		} else if ( id === "collection-book-story-close" ) {
			collectionBook.closeStory();
		} else if ( id === "crest-register-yes" ) {
			// 6971B0's OK arm (#2282): with a crest already standing it
			// prints the OVERLAP line and composes nothing; with none it
			// reads and validates the image. The port's image is the
			// browser pick (the owner's contract supplies the source
			// the native local bitmap read was): no picker or a failed
			// or empty read is the native FAIL, an image over the cap
			// the native ERROR. The server judges everything again.
			const ask = crestRegisterAsk;
			crestRegisterAsk = null;
			const item = ask && view?.gameplay?.inventory.find( row => row.slot === ask.slot );
			if ( ask && item && item.refObjId === ask.refObjId && item.quantity > 0 ) {
				const social = view?.gameplay?.social,
					crest = ask.kind === "guild" ? social?.guild?.crest : social?.allianceCrests?.[1];
				if ( crest !== undefined && crest !== 0 && crest !== 0xffffffff ) {
					hudMessages.append( hudCopy( crestRegisterKeys( ask.kind ).refused ) );
				} else if ( !extensions.pickCrestImage ) {
					hudMessages.append( hudCopy( crestRegisterKeys( ask.kind ).fail ) );
				} else {
					void extensions.pickCrestImage().then( image => {
						if ( !image ) return;
						if ( image.length === 0 ) {
							hudMessages.append( hudCopy( crestRegisterKeys( ask.kind ).fail ) );
						} else if ( image.length > CREST_IMAGE_MAX_BYTES ) {
							hudMessages.append( hudCopy( crestRegisterKeys( ask.kind ).error ) );
						} else {
							sendGameplay( {
								kind: "crest-register",
								slot: ask.slot,
								crestKind: ask.kind,
								image
							} );
						}
					}, () => {
						hudMessages.append( hudCopy( crestRegisterKeys( ask.kind ).fail ) );
					} );
				}
			}
		} else if ( id === "crest-register-no" ) {
			crestRegisterAsk = null;
		} else if ( id === "guild-create" ) {
			sendGameplay( { kind: id, gid: view.gameplay?.target ?? 0, name: socialName } );
		} else if ( id === "guild-invite" ) {
			// 700B50(0): the selected player, or the rider of a selected mounted pet;
			// nothing for oneself or anything else (target-player.ts).
			const player = targetPlayer( view.gameplay?.target, view.entities ?? [], view.gameplay?.localGid );
			if ( player ) sendGameplay( { kind: id, gid: player.gid } );
		} else if ( id === "guild-union-invite" ) {
			// 701190 sends the selected player (a mounted COS stands for its rider).
			const player = targetPlayer( view.gameplay?.target, view.entities ?? [], view.gameplay?.localGid );
			if ( player ) sendGameplay( { kind: id, gid: player.gid } );
		} else if ( id === "stall-chat-send" ) {
			const text = stallHud.chat();
			if ( text.trim() && !view.gameplay?.chat?.pending && view.gameplay?.stall?.phase !== "none" ) {
				sendGameplay( { kind: "chat", channel: STALL_CHAT_CHANNEL, text } );
				stallHud.typeChat( "" );
			}
		} else if ( id === "stall-close" || id === "stall-leave" ) {
			sendGameplay( { kind: id } );
		} else if ( id === "stall-trading" ) {
			const stall = view.gameplay?.stall;
			// 0x71A8 kind 5: an open stall closes for modification at once.
			if ( stall?.phase === "owner" && stall.open ) {
				sendGameplay( { kind: "stall-open", open: false, network: false } );
			} else if ( stall?.phase === "owner" ) openStallPrompt( { kind: "register" } );
		} else if ( id === "stall-change-title" ) {
			const stall = view.gameplay?.stall;
			if ( stall?.phase === "owner" && !stall.open ) openStallPrompt( { kind: "title", text: stall.title } );
		} else if ( id === "stall-change-greeting" ) {
			const stall = view.gameplay?.stall;
			if ( stall?.phase === "owner" ) openStallPrompt( { kind: "greeting", text: stall.greeting } );
		} else if ( id.startsWith( "stall-slot:" ) ) {
			const stall = view.gameplay?.stall, slot = Number( id.slice( 11 ) );
			if ( stall?.phase === "visitor" && stall.open && stall.offers.some( row => row.slot === slot ) ) {
				openStallPrompt( { kind: "buy", slot } );
			}
		} else if ( id.startsWith( "stall-modify:" ) ) {
			const stall = view.gameplay?.stall,
				slot = Number( id.slice( 13 ) ),
				offer = stall?.offers.find( row => row.slot === slot );
			if ( stall?.phase === "owner" && !stall.open && offer ) {
				const carried = view.gameplay?.inventory.find( item => item.slot === offer.bagSlot )?.quantity ??
					offer.quantity;
				openStallPrompt( {
					kind: "price",
					slot,
					bagSlot: offer.bagSlot,
					carried,
					quantity: String( offer.quantity ),
					price: String( offer.price ),
					modify: true
				} );
			}
		} else if ( id === "stall-net-close" ) {
			sendGameplay( { kind: "stall-network-open", open: false } );
		} else if ( id.startsWith( "stall-net-combo:" ) ) {
			stallHud.toggleCombo( Number( id.slice( 16 ) ) );
		} else if ( id === "stall-net-combo-scroll-up" || id === "stall-net-combo-scroll-down" ) {
			stallHud.scrollCombo( id.endsWith( "-up" ) ? -1 : 1, stallComboRange );
		} else if ( id.startsWith( "stall-net-choice:" ) ) {
			stallHud.choose( Number( id.slice( 17 ) ) );
		} else if ( id.startsWith( "stall-net-sort:" ) ) {
			stallHud.sortBy( id.slice( 15 ) as StallNetworkSort );
		} else if ( id.startsWith( "stall-net-row:" ) || id.startsWith( "stall-net-item:" ) ) {
			// A press on the row's item slot picks its row, as one on the row does.
			stallHud.selectRow( Number( id.slice( id.indexOf( ":" ) + 1 ) ) );
		} else if ( id === "stall-net-search" || id.startsWith( "stall-net-page:" ) ) {
			const draft = stallHud.network(),
				network = view.gameplay?.stall?.network,
				child = stallCategories.roots()?.[draft.large]?.children[draft.medium];
			if ( network && stallHud.searchReady( uiNow ) ) {
				// The pages walk the last search; a new search starts at its first.
				const page = id === "stall-net-search" ? 0 : Number( id.slice( 15 ) ),
					category = id === "stall-net-search" ? child?.id ?? 0 : network.category;
				if ( category && page >= 0 && (id === "stall-net-search" || page < network.pages) ) {
					stallHud.searched( uiNow );
					stallHud.selectRow( -1 );
					sendGameplay( { kind: "stall-network-search", category, page, degree: draft.degree } );
				}
			}
		} else if ( id === "stall-net-buy" ) {
			const row = stallHud.network().row;
			if ( row >= 0 && view.gameplay?.stall?.network.rows[row] ) openStallPrompt( { kind: "network-buy", row } );
		} else if ( id === "exchange-confirm" || id === "exchange-cancel" || id === "exchange-close" ) {
			const trade = view.gameplay?.exchange;
			// Port-only, not native (v1.696 interface, #5118): the later
			// confirm handler (0xa47db0) adds REAFFIRM when locking before the
			// partner, AGREEMENT_WAIT when approving once both locked.
			// Inference: its flags 0x779 / 0x77a are theirLocked / ownLocked.
			if ( id === "exchange-confirm" && trade && interfaceSkin.v1696() && !trade.approved ) {
				if ( !trade.ownLocked && !trade.theirLocked ) exchangeHud.note( EXCHANGE_REAFFIRM );
				else if ( trade.ownLocked && trade.theirLocked ) exchangeHud.note( EXCHANGE_WAIT );
			}
			sendGameplay( { kind: id === "exchange-close" ? "exchange-cancel" : id } );
		} else if ( id === "exchange-gold-set" ) {
			// 6B2070 -> 59A850: clicking CIFExchange's Gold button (id 15) while
			// unlocked opens the shared gold modal (context 8, initial "1").
			if ( view.gameplay?.exchange?.open && !view.gameplay.exchange.ownLocked ) {
				goldDialog = "exchange";
				goldAmount = "1";
				focusAndSelect( "gold-amount", 0, 1 );
			}
		} else if ( id.startsWith( "exchange-my:" ) ) {
			const slot = Number( id.slice( 12 ) );
			if ( view.gameplay?.exchange?.own.some( row => row.slot === slot ) ) {
				sendGameplay( { kind: "exchange-take", slot } );
			}
		} else if ( id.startsWith( "war-" ) ) {
			const state = guildWarHud.state(), social = view?.gameplay?.social;
			if (
				id === "war-scroll-up" || id === "war-scroll-down" || id === "war-members-up" ||
				id === "war-members-down" || id === "war-combo-up" || id === "war-combo-down"
			) {
				const target = id.startsWith( "war-combo" ) ?
					"combo" :
					id.startsWith( "war-members" ) ?
					"members" :
					"enemies";
				const count = target === "combo" ?
					[ 8, 32, 25, 7 ][state.combo - 23] ?? 0 :
					target === "members" ?
					social?.guild?.members.length ?? 0 :
					social?.wars?.length ?? 0;
				// Port-only, not native (v1.696 interface, #5118): the later lists' row counts.
				const later = skin.v1696() && target !== "combo" ? v1696WarScroll( target, guildTab ) : null;
				guildWarHud.scroll(
					target,
					id.endsWith( "up" ) ? -1 : 1,
					count,
					later?.visible ??
						(target === "combo" ?
							state.combo === 23 ? 8 : 7 :
							target === "members" ?
							3 :
							guildTab === 2 ?
							6 :
							9)
				);
			} else {
				if ( id === "war-confirm" && state.mode === "input" && social ) {
					// 619620 mode 1 refuses in the chat and the centre and keeps the
					// window open.
					const rules = hud.data()?.guildNameRules;
					if ( !rules ) return;
					const refusal = guildWarNameRefusal(
						state.terms.name,
						social.guild?.name ?? "",
						state.terms.stake,
						rules
					);
					if ( refusal ) {
						sendGameplay( { kind: "local-notice", notice: refusal } );
						return;
					}
					try {
						guildWarRequest( social, { kind: "guild-war-declare", terms: state.terms } );
					} catch {
						return;
					}
					if ( state.terms.period === 0 ) return;
				}
				const command = guildWarHud.command( id === "war-close" ? "war-cancel" : id, social );
				if ( command ) sendGameplay( command );
				if ( id === "war-declare" ) focusAndSelect( "war-name", 0, state.draft.name.length );
				if ( id === "war-money-open" ) focusAndSelect( "war-money", 0, String( state.draft.stake ).length );
			}
		} else if ( id === "union-sort:name" || id === "union-sort:level" ) {
			unionHud.sortBy( id === "union-sort:name" ? "name" : "level" );
		} else if ( id === "guild-union-exit" ) unionHud.ask( { kind: "exit", guild: 0, name: "" } );
		else if ( id === "guild-union-expel" ) {
			// 5F7670 asks only with a guild selected.
			const ally = view.gameplay?.social?.alliances?.find( row => row.id === socialMember );
			if ( ally ) unionHud.ask( { kind: "expel", guild: ally.id, name: ally.name } );
		} else if ( id === "union-ask-yes" || id === "union-ask-no" ) {
			const asked = unionHud.answer();
			if ( asked && id === "union-ask-yes" ) {
				sendGameplay(
					asked.kind === "exit" ?
						{ kind: "guild-union-leave" } :
						{ kind: "guild-union-kick", id: asked.guild }
				);
			}
		} else if ( id === "academy-notice-submit" ) {
			sendGameplay( { kind: "academy-notice", subject: socialSubject, contents: socialContents } );
			if ( socialSubject.split( "\0", 1 )[0] && socialContents.split( "\0", 1 )[0] ) guildDialog = "";
		} else if ( id === "guild-notice" ) {
			sendGameplay( { kind: id, subject: socialSubject, contents: socialContents } );
		} else if ( id === "guild-donate" ) {
			// CIFGuildPointUp_OnConfirm 5F49F0 sends the typed amount and closes
			// the window (5E3730 with 0): one press is one donation, and the
			// server's 0xB40F answer is the feedback. OK stays greyed for a
			// blank or zero box (native would send 0, refused silently).
			const amount = Number( socialAmount );
			if ( Number.isInteger( amount ) && amount > 0 ) sendGameplay( { kind: id, amount } );
			guildDialog = "";
		} else if ( id === "guild-title" ) {
			// 5E35E0: the nickname under the guild-name filter, then box 0x17's
			// question; the input box closes unless the name is too long.
			const rules = hud.data()?.guildNameRules;
			const member = view.gameplay?.social?.guild?.members.find( m => m.id === socialMember );
			if ( !rules || !member ) return;
			const check = guildGrantNameCheck( socialName, rules );
			if ( check.notice ) sendGameplay( { kind: "local-notice", notice: check.notice } );
			if ( !check.keepOpen ) guildDialog = "";
			if ( check.ask ) {
				grantAsk = { id: member.id, member: member.name, name: socialName };
				confirmSocial = "guild-title";
			}
		} else if ( id === "guild-role" ) sendGameplay( { kind: id, id: socialMember, role: Number( socialAmount ) } );
		else if ( mapHud.activate( id, view.gameplay?.pose ) ) {}
		else if ( partyMatching.activate( id ) ) {}
		else if ( partyForm.activate( id ) ) {}
		else if ( id === "party-auto-stop" ) sendGameplay( { kind: "party-match-auto-stop" } );
		else if ( id.startsWith( "action:" ) ) selectedAction = Number( id.slice( 7 ) );
		else if ( id === "skills-mode" ) {
			trainingMode = !trainingMode;
			skillPage = 0;
			selectedSkill = 0;
		} else if ( id === "hotbar-clear" ) clearHotbar = !clearHotbar;
		else if ( id.startsWith( "skill-tab:" ) ) {
			skillTab = Number( id.slice( 10 ) );
			selectedMastery = masteryByTab.get( skillTab ) ?? 0;
			skillScroll = 0;
		} else if ( id.startsWith( "skill-mastery:" ) ) {
			selectedMastery = Number( id.slice( 14 ) );
			masteryByTab.set( skillTab, selectedMastery );
			skillScroll = 0;
		} else if ( id === "skill-scroll-up" || id === "skill-scroll-down" ) {
			skillScroll = Math.max( 0, skillScroll + (id.endsWith( "up" ) ? -1 : 1) );
		} else if ( id.startsWith( "quest-list-track:" ) ) {
			questList?.handleControl( id );
		} else if ( id.startsWith( "quest-list-content:" ) ) {
			questDetailsHud.open( Number( id.slice( 19 ) ) );
		} else if ( id.startsWith( "quest-list-locate:" ) ) {
			const refId = Number( id.slice( 18 ) ),
				quest = view.gameplay?.quests?.find( q => q.refId === refId ),
				// A daily's open kill objective shows its monsters' hunting
				// ground (port-only, custom, #6167); every other quest its NPC.
				hunt = quest &&
					questHuntTarget( quest, guideResources.data()?.questPresentation?.records[refId]?.hunts ),
				target = quest?.targetIds[0] !== undefined ?
					minimapResources.positions()?.get( quest.targetIds[0] ) :
					undefined;
			if ( hunt ) {
				questList?.locateQuest( refId );
				mapHud.locateHunt( hunt );
				setPanel( "Map" );
			} else if ( quest && target ) {
				questList?.locateQuest( refId );
				mapHud.locate( target );
				setPanel( "Map" );
			}
		} else if ( id.startsWith( "quest-tracker-" ) ) {
			questList?.handleControl( id );
		} else if ( id === "quest-scroll-up" || id === "quest-scroll-down" ) {
			questList?.scrollBy( id.endsWith( "up" ) ? -1 : 1 );
		} else if ( id.startsWith( "skill-learn:" ) ) {
			planner.open( { mode: PRACTICE_SKILL, id: Number( id.slice( 12 ) ) }, view, hud.data() );
		} else if ( id.startsWith( "skill-confirm-" ) ) {
			planner.control( id, view, hud.data() );
		} else if ( id.startsWith( "quest-info-" ) ) {
			questInfo.press( id );
		} else if ( questDetailsHud.control( id ) ) {
			// Its own buttons, picks and questions.
		} else if ( id.startsWith( "mastery:" ) ) {
			// The board's level-up opens the practice box in its mastery face;
			// nothing is sent until the box is confirmed.
			planner.open( { mode: PRACTICE_MASTERY, id: Number( id.slice( 8 ) ) }, view, hud.data() );
		} else if ( id.startsWith( "skill:" ) ) selectedSkill = Number( id.slice( 6 ) );
		else if ( id === "skills-next" ) skillPage++;
		else if ( id === "skills-prev" ) skillPage = Math.max( 0, skillPage - 1 );
		else if ( id === "guide-indicator" || id === "guide-bubble" ) {
			gameGuide.show( guideEvents.take( id === "guide-bubble" ) );
			setPanel( "Game Guide" );
		} else if ( id === "academy-open" ) setPanel( "Academy", "toggle" );
		else if ( id.startsWith( "academy-row:" ) ) academySelection = Number( id.slice( 12 ) );
		else if ( id.startsWith( "academy-sort:" ) ) {
			const key = id.slice( 13 );
			academyAscending = key === academySort ? !academyAscending : true;
			academySort = key;
		} else if ( id === "academy-search" ) {
			academyFilter = { name: academyName, grade: academyGrade, kind: academyKind };
			academySelection = 0;
		} else if ( id === "academy-whisper" ) {
			const row = view.gameplay?.academy?.rows.find( r => r.id === academySelection );
			if ( row ) {
				beginWhisper( row.name );
			}
		} else if ( id.startsWith( "academy-combo:" ) ) {
			const n = Number( id.slice( 14 ) );
			academyCombo = academyCombo === n ? 0 : n;
		} else if ( id.startsWith( "academy-option:" ) ) {
			const [which, index] = id.slice( 15 ).split( ":" ).map( Number );
			if ( which === 1 && index !== undefined && index >= 0 && index <= 5 ) academyGrade = index;
			else if ( which === 2 && index !== undefined && index >= 0 && index <= 2 ) academyKind = index;
			academyCombo = 0;
		} else if ( id === "academy-join" ) sendGameplay( { kind: "academy-join", id: academySelection } );
		else if ( academyForm.activate( id ) ) {}
		else if ( id === "academy-delete" ) sendGameplay( { kind: "academy-delete" } );
		else if ( id === "academy-scroll-up" || id === "academy-scroll-down" ) {
			const a = view.gameplay?.academy;
			if ( a && !a.request ) {
				sendGameplay( {
					kind: "academy-page",
					page: id === "academy-scroll-up" ? Math.max( 1, a.page - 1 ) : a.page + 1
				} );
			}
		} else if ( id === "academy-refresh" || id === "academy-prev" || id === "academy-next" ) {
			const a = view.gameplay?.academy;
			if ( a ) {
				sendGameplay( {
					kind: "academy-page",
					page: id === "academy-prev" ?
						Math.max( 0, a.page - 1 ) :
						id === "academy-next" ?
						a.page + 1 :
						a.page
				} );
			}
		} else if ( gameGuide.press( id ) ) {}
		else if ( (routed = activateHud( id, panel, view.gameplay, controls )) !== ACTIVATION_NONE ) {
			if ( routed === ACTIVATION_CLEAN ) return;
		} else if ( id.startsWith( "compact-" ) ) {
			if ( id === "compact-map" && panel === "Map" ) closePanelByPlayer();
			else compactHud.toggle( id.slice( 8 ) );
			focus = null;
		} else if ( id.startsWith( "chat-tab:" ) ) {
			chatTab = Number( id.slice( 9 ) );
			chatText = selectChatTab( chatText, chatTab, skin.v1696() );
			chatScroll.reset();
			focusAtEnd( "chat-text", chatText );
		} else if ( id === "berserk" ) {
			if ( view?.berserkGauge?.displayed === 5 ) {
				sendGameplay( { kind: "berserk" } );
			}
		} else if ( id === "skill-cast" && view.gameplay?.skills?.includes( selectedSkill ) ) {
			sendGameplay( {
				kind: "skill",
				skillId: selectedSkill,
				...(view.gameplay.target ? { gid: view.gameplay.target } : {})
			} );
		} else if ( id.startsWith( "hotbar:" ) ) {
			const slot = Number( id.slice( 7 ) ), game = view.gameplay;
			if ( !Number.isInteger( slot ) || slot < 0 || slot >= extendedQuickslotHud.skinSlotCount() ) return;
			if ( clearHotbar ) {
				if ( extendedQuickslotHud.slotLocked( slot ) ) return;
				if ( slot >= 51 ) extendedQuickslotHud.setLocal( { slot, kind: 0, payload: 0 } );
				else sendGameplay( { kind: "quickslot-bind", slot, skillId: 0 } );
			} else {
				const binding = slot >= 51 && game ?
					extendedQuickslotHud.localBinding( slot, game ) :
					game?.quickSlots?.find( row => row.slot === slot );
				if ( binding?.kind === 0x4e ) {
					hotbarHud.setPage( binding.payload );
					dirty = true;
					return;
				}
				if ( binding?.kind === 0x49 ) {
					executeSkill( binding.payload );
					return;
				}
				if ( binding?.kind === 0x4a ) {
					if (
						binding.payload > PET_SKILL_SHORTCUT_BASE && binding.payload <= PET_SKILL_SHORTCUT_BASE + 255
					) {
						const command = quickSlotCommand( binding, game! );
						if ( command ) sendGameplay( command );
						return;
					}
					executeAction( binding.payload & 0xffffff );
					return;
				}
				// 0x25 dispatches the pet command bar's own command (6F2520 ->
				// CICCos_ExecuteActionCommand 6A2350).
				if ( binding?.kind === 0x25 ) {
					const mountedOn = view.entities.find( e => e.gid === game?.localGid )?.mountedOn;
					// Attack while riding the active COS strikes from the saddle
					// (0x769E command 2 for the ridden COS), as a world click does.
					if (
						binding.payload === COS_COMMAND_ATTACK && game?.activeCos && mountedOn === game.activeCos.gid &&
						!game.activeCos.dead && game.target
					) {
						sendGameplay( { kind: "cos-attack", gid: game.target } );
					} else executeCosCommand( binding.payload );
					return;
				}
				// 572770 uses a bag item only while nothing is held on the cursor.
				if ( binding?.kind === 0x46 && carriedItem ) return;
				const command = binding && game ?
					quickSlotCommand( binding, game, view.entities.find( e => e.gid === game.localGid )?.mountedOn ) :
					null;
				if ( command ) sendGameplay( command );
			}
		} else if ( id === "chat-send" && BUG_COMMAND.test( chatText.slice( tabPrefix.length ) ) ) {
			// /bug opens the bug reporter (issue #90); it is never sent as chat.
			const text = chatText.slice( tabPrefix.length ).trim().replace( BUG_COMMAND, "" );
			const opened = bugReport ? bugReport.open( text ) : "off";
			if ( opened === "off" ) hudMessages.append( BUG_REPORTS_DISABLED );
			else if ( opened === "unavailable" ) hudMessages.append( BUG_REPORTS_UNAVAILABLE );
			chatText = tabPrefix;
			selection = [ chatText.length, chatText.length ];
			focus = null;
			focusRequest = { id: null, revision: ++focusRevision, caret: 0 };
			dirty = true;
			return;
		} else if ( id === "sro-macro-icon" ) {
			if ( sroMacroHud === recoveryHud ) {
				closeRecovery();
				return;
			}
			// Port-only (#3907): CIFMacroSystemGuide (0xab9080 / MACRO_GUIDE_ID).
			if (
				!sroMacroHud.toggleMenu( view.gameplay?.sroMacro, experimental.state().saved.sroMacro )
			) {
				hudMessages.append( MACRO_UNAVAILABLE );
			}
			dirty = true;
		} else if ( id === "chat-send" && premiumCommand( chatText.slice( tabPrefix.length ), hudCopy ) ) {
			// 6AD990: /Return, /Reverse Return and /Resurrection spend a premium
			// package's limited use; they are never sent as chat.
			const command = premiumCommand( chatText.slice( tabPrefix.length ), hudCopy )!;
			sendGameplay( { kind: "premium-command", command } );
			chatText = tabPrefix;
			selection = [ chatText.length, chatText.length ];
			focus = null;
			focusRequest = { id: null, revision: ++focusRevision, caret: 0 };
			dirty = true;
			return;
		} else if ( partyLine ) {
			// 6AD990: the party commands act on the party; they are never sent as chat.
			const order = partyChatOrder( partyLine, view.gameplay?.social, partySettings.chosen() );
			if ( order ) sendGameplay( order );
			chatText = tabPrefix;
			selection = [ chatText.length, chatText.length ];
			focus = null;
			focusRequest = { id: null, revision: ++focusRevision, caret: 0 };
			dirty = true;
			return;
		} else if ( tradeLine ) {
			// 6AD990: /Exchange, /Stall, /Acquire and /Fight are never sent as chat.
			const order = tradeChatOrder( tradeLine );
			if ( order ) sendGameplay( order );
			chatText = tabPrefix;
			selection = [ chatText.length, chatText.length ];
			focus = null;
			focusRequest = { id: null, revision: ++focusRevision, caret: 0 };
			dirty = true;
			return;
		} else if ( cosLine ) {
			// 6AD990: the pet commands act on the active COS; they are
			// never sent as chat. Each route gates itself the way
			// 6F2520 does: no pet, no answer, no line.
			runCosChatCommand( cosLine.kind );
			chatText = tabPrefix;
			selection = [ chatText.length, chatText.length ];
			focus = null;
			focusRequest = { id: null, revision: ++focusRevision, caret: 0 };
			dirty = true;
			return;
		} else if ( id.startsWith( "premium-reverse:" ) ) {
			sendGameplay( { kind: "premium-command", command: "reverse-return", choice: Number( id.slice( 16 ) ) } );
		} else if ( id === "premium-reverse-cancel" ) sendGameplay( { kind: "premium-command-cancel" } );
		else if ( id.startsWith( "reverse-scroll:" ) ) {
			const command = reverseScrollHud.choose( Number( id.slice( "reverse-scroll:".length ) ), view );
			if ( command ) sendGameplay( command );
			dirty = true;
		} else if ( id === "reverse-scroll-cancel" ) {
			reverseScrollHud.close();
			dirty = true;
		} else if ( id === "reverse-scroll-map" ) {
			// Port-only: the box hands the scroll to the world map.
			if ( reverseMapOffered() && reverseScrollHud.openMap( view ) ) setPanel( "Map" );
			dirty = true;
		} else if ( id === "reverse-scroll-party" ) {
			// Later-native (#3903): the box hands the scroll to the party window.
			reverseScrollHud.openParty( view );
			dirty = true;
		} else if ( id === "reverse-scroll-user" ) {
			// Later-native (#3903): the box hands the scroll to the user window.
			reverseScrollHud.openUser( view );
			dirty = true;
		} else if ( id.startsWith( "reverse-party:" ) ) {
			const command = reverseScrollHud.chooseParty( Number( id.slice( "reverse-party:".length ) ), view );
			if ( command ) sendGameplay( command );
			dirty = true;
		} else if ( id === "reverse-user-enroll" ) {
			const command = reverseScrollHud.enroll( view );
			if ( command ) sendGameplay( command );
			dirty = true;
		} else if ( id === "reverse-user-move" ) {
			const command = reverseScrollHud.chooseUser( view );
			if ( command ) sendGameplay( command );
			dirty = true;
		} else if ( id === "reverse-window-close" ) {
			reverseScrollHud.back();
			dirty = true;
		} else if ( id.startsWith( JOB_WAR_MAP_ID ) ) {
			// Job war: the Behemoth's map sign asks to teleport onto it.
			const target = view.gameplay?.jobWar?.find( row =>
				row.gid === Number( id.slice( JOB_WAR_MAP_ID.length ) )
			);
			if ( target ) {
				mapTeleport.choose( {
					regionId: target.regionId,
					x: target.x,
					z: target.z,
					name: "Caravan",
					jobWar: true
				} );
			}
			dirty = true;
		} else if ( id.startsWith( REVERSE_MAP_POINT ) || id.startsWith( REVERSE_MAP_FLOOR ) ) {
			const floor = id.startsWith( REVERSE_MAP_FLOOR );
			const point = reverseScrollHud.mapping() ?
				view.gameplay?.reverseMapPoints?.find( row =>
					row.id === Number( id.slice( floor ? REVERSE_MAP_FLOOR.length : REVERSE_MAP_POINT.length ) )
				) :
				undefined;
			if ( point && !reverseMapDestination( point ) ) {
				// A dungeon group's flag: its floor menu (v1.188 0x6971c8).
				reverseScrollHud.openMenu( point.group! );
			} else if ( point && (floor ? point.floor === true : !point.floor) ) {
				reverseScrollHud.closeMenu();
				mapTeleport.choose( {
					regionId: point.regionId,
					x: point.x,
					z: point.z,
					name: point.name,
					reversePoint: point.id
				} );
			}
			dirty = true;
		} else if ( id === "academy-buff-saved" && view.gameplay ) {
			const boardRow = buffBoard(
				view.gameplay,
				view.simulationTimeMs ?? 0,
				undefined,
				undefined,
				undefined,
				hudCopy
			).find( row => row.id === id );
			// The saved buff is published as a normal button. Route its
			// existing 6E2840 pass question through the same activation path.
			if ( !boardRow?.passBuff ) return;
			academyBuffPass = true;
			dirty = true;
		} else if ( id.startsWith( "count-job:" ) ) {
			// 6E2840: a package slot (kind 5) opens its package window.
			compositeItemHud.open( Number( id.slice( "count-job:".length ) ) );
			dirty = true;
		} else if ( id.startsWith( "composite-item:" ) ) {
			// 6AFB40: the button runs its row, then the window closes.
			const packageRefObjId = compositeItemHud.packageId();
			compositeItemHud.close();
			dirty = true;
			if ( packageRefObjId !== null ) {
				sendGameplay( {
					kind: "count-job-use",
					packageRefObjId,
					itemRefObjId: Number( id.slice( "composite-item:".length ) )
				} );
			}
		} else if ( id === "composite-item-cancel" || id === "composite-item-close" ) {
			compositeItemHud.close();
			dirty = true;
		} else if ( id === "unique-rank-ok" || id === "unique-rank-close" ) {
			uniqueRankHud.close();
			dirty = true;
		} else if ( id.startsWith( "unique-status-" ) ) {
			// Port-only (#3531): the window's clicks; the page keeps the
			// two platform calls a Save can ask for.
			const action = uniqueStatusHud.click( id );
			if ( action ) {
				if ( action.save ) extensions.saveUniqueNotify?.( uniqueStatusHud.character(), action.save );
				if (
					action.askPermission && typeof Notification !== "undefined" &&
					Notification.permission === "default"
				) {
					void Notification.requestPermission();
				}
				dirty = true;
			}
		} else if ( id.startsWith( "unique-history-" ) ) {
			// Port-only (#4961): the window's list steps.
			if ( uniqueHistoryHud.click( id ) ) dirty = true;
		} else if ( id.startsWith( "dynamic-ranking-" ) ) {
			// Port-only (#4960): the window's tabs and list steps; a board
			// pick asks for that board at once.
			if ( dynamicRankingHud.click( id ) ) {
				if ( id.startsWith( "dynamic-ranking-board-" ) ) {
					sendGameplay( { kind: "dynamic-ranking", board: dynamicRankingHud.state().board } );
					dynamicRankingHud.noteAsked( performance.now() );
				}
				dirty = true;
			}
		} else if ( id.startsWith( "chat-pvp:" ) ) {
			if ( panel !== PVP_QUEUE_PANEL && view.gameplay?.pvpQueue ) togglePanel( PVP_QUEUE_PANEL );
		} else if ( id === PVP_DUEL_ICON_ID ) {
			togglePanel( PVP_QUEUE_PANEL );
		} else if ( id.startsWith( PVP_DUEL_ID_PREFIX ) || id.startsWith( EVENT_CALL_ID ) ) {
			const command = eventCallCommand( id ) ?? pvpDuelHud.click( id, Date.now() );
			if ( command ) sendGameplay( command );
			dirty = true;
		} else if ( id.startsWith( "title-window-" ) ) {
			// The Title window (#3502): its row picks and list steps; a
			// Wear or Untitle click sends the choice it armed (0x7FDD).
			if ( titleWindowHud.click( id ) ) {
				const choice = titleWindowHud.takeChoice();
				if ( choice !== null ) sendGameplay( { kind: "title-choose", id: choice } );
				// The Achievement tab asks for its snapshot (0x7FE0, #6176).
				if ( titleWindowHud.takeAchievementAsk() ) sendGameplay( { kind: "achievement-window" } );
				dirty = true;
			}
		} else if ( id === ACHIEVEMENTS_OPEN_ID ) {
			// The Features menu's Achievements entry (#6176): the Title window
			// on its Achievement page; again while it shows closes it.
			if ( panel === "Title" && titleWindowHud.state().page === ACHIEVEMENT_PAGE ) {
				setPanel( "" );
				return;
			}
			titleWindowHud.openOn( ACHIEVEMENT_PAGE );
			setPanel( "Title" );
			if ( titleWindowHud.takeAchievementAsk() ) sendGameplay( { kind: "achievement-window" } );
		} else if ( id === "server-event-close" ) {
			serverEventHud.close();
		} else if ( id === "server-event-open" ) {
			serverEventHud.reopen();
			serverEventHud.reconcile( view.gameplay?.serverEventGauge );
		} else if ( serverMissionHud.activate( id ) ) {
			dirty = true;
		} else if ( id.startsWith( MACRO_ID ) || id === "sro-macro-close" ) {
			if (
				(id === MACRO_ID + "options:0" || id === MACRO_ID + "tab:0") &&
				inventoryRecovery( view, experimental.state().saved )
			) {
				setPanel( "Auto Potion" );
				return;
			}
			if ( id.startsWith( MACRO_HUNT_PREFERENCE_ID ) ) {
				if ( sroMacroHud.toggleHuntPreference( id, experimental.state().saved ) ) dirty = true;
				return;
			}
			const arrow = /^sro-macro:(acquired|skill)-scroll:(-?1)$/.exec( id );
			if ( arrow ) {
				const zone = arrow[1] === "acquired" ? "acquired" : "use";
				const limit = controls.find( c => c.id === MACRO_ID + "wheel:" + zone && !c.disabled )?.wheelLimit;
				if ( limit !== undefined && sroMacroHud.scroll( zone, Number( arrow[2] ), limit ) ) dirty = true;
				return;
			}
			const game = view.gameplay;
			// Carried bag item on a potion row or Weapon / Shield slot: only
			// the admitted class binds. Other classes are refused — end the
			// carry (a kept refuse ghost stuck over the macro window).
			const carried = carriedItem && !carriedItem.avatar ?
				game?.inventory?.find( item => item.slot === carriedItem!.slot ) :
				undefined;
			if ( carried && sroMacroHud.isPotionItemSlot( id ) ) {
				sroMacroHud.bindItem( id, carried );
				carriedItem = null;
				dirty = true;
			} else if ( carried && sroMacroHud.isGearItemSlot( id ) ) {
				sroMacroHud.bindGear( id, carried );
				carriedItem = null;
				dirty = true;
			} else {
				const options = experimental.state().saved;
				// Undefined selects the regular Macro editor. False is an explicit request to disable recovery.
				const recoverySwitch = sroMacroHud === recoveryHud ? recoveryEnabled : undefined;
				const { commands, saved, confirmedRecovery } = editMacro(
					sroMacroHud,
					id,
					view,
					options,
					hud.data()?.skillUi.skills,
					recoverySwitch
				);
				if ( saved ) {
					experimental.restore( saved );
					extensions.saveExperimental?.( saved );
				}
				for ( const command of commands ) sendGameplay( command );
				// The transport threshold belongs to the local companion draft, not the server potion block.
				if ( confirmedRecovery ) companionPotions.save();
				if ( sroMacroHud === recoveryHud && recoveryHud.state().window === "none" ) closeRecovery();
				dirty = true;
			}
		} else if ( id === "chat-send" && !view.gameplay?.chat?.pending ) {
			// Port-only, not native (v1.696 interface, #5118): v1.696's /Whisper
			// command (UIIT_STT_CHAT_COMMAND_SECRET_TALK) is the "$" whisper prefix.
			const typed = chatText.slice( tabPrefix.length );
			if ( skin.v1696() && V1696_WHISPER_COMMAND.test( typed ) ) {
				chatText = "$" + typed.replace( V1696_WHISPER_COMMAND, "" );
			}
			const draft = composeChat(
				panel === "Chat" ?
					(chatChannel === 2 ?
						"$" + chatTarget + " " :
						({ 4: "#", 5: "@", 11: "%", 16: "&" } as Record<number, string>)[chatChannel] ?? "") +
					chatText :
					chatText,
				skin.v1696()
			);
			if ( draft ) {
				// Sent or refused, the line is given up and its links with it.
				const links = chatLinkHud.links( "chat-text" );
				chatLinkHud.clear( "chat-text" );
				// 6AEBD0: the membership refusals print before the abuse
				// filter is consulted - party (6AEFF4), then guild
				// (6AF03E), and only then 790C70 (6AF0B9).
				const key = draft.channel === 4 && !view.gameplay?.social?.members.length ?
					"UIIT_MSG_PARTYERR_CANT_FIND_PARTY" :
					draft.channel === 5 && !view.gameplay?.social?.guild ?
					"UIIT_MSG_GUILD_NON_EXISTING" :
					draft.channel === 16 && !view.gameplay?.academy?.member ?
					"UIIT_MSG_TC_ERROR_TRAININGCAMP_NOTHING" :
					null;
				// 545EF0: a composed line the chat column of the abuse
				// filter refuses (790C70) prints the filter line in red
				// and is never sent; the draft is given up either way.
				const chatRules = hud.data()?.chatRules;
				if ( key ) {
					hudMessages.append( hud.data()?.strings[key] ?? "" );
					chatText = "";
				} else if ( chatRules && !textAllowed( draft.text, chatRules ) ) {
					hudMessages.append( hud.data()?.strings["UIIT_MSG_CHATWND_MESSAGE_FILTER"] ?? "", 0xffff0000 );
					chatText = "";
				} else {
					sendGameplay( { kind: "chat", ...draft, ...(links.length ? { links } : {}) } );
					chatText = tabPrefix || (draft.channel === 2 ? "$" + draft.target + " " : "");
				}
			} else {
				focus = null;
				focusRequest = { id: null, revision: ++focusRevision, caret: 0 };
				dirty = true;
				return;
			}
			selection = [ chatText.length, chatText.length ];
			focusRequest = { id: "chat-text", revision: ++focusRevision, caret: chatText.length };
		} else if ( id.startsWith( "chat-channel:" ) ) {
			chatChannel = Number( id.slice( 13 ) );
			chatHud.state().chatPage = 0;
		} else if ( id === "native:servers" ) {
			if ( !serverList ) sound( "open" );
			serverList = true;
			serverDraft = selectedServer;
			serverOffset = Math.max( 0, servers.findIndex( s => s.id === serverDraft ) - 12 );
			// A second request would abort the in-flight one for the same reply.
			if ( !pending && view?.session?.phase !== "listing-servers" ) requestServers();
		} else if ( id === "native:server-accept" ) acceptServer();
		else if ( id === "native:server-cancel" ) closeServer();
		else if ( id === "native:server-prev" ) serverOffset = Math.max( 0, serverOffset - 1 );
		else if ( id === "native:server-next" ) {
			serverOffset = Math.min( Math.max( 0, servers.length - 13 ), serverOffset + 1 );
		} else if ( id === "login" && !pending ) {
			if ( !account || !password || !selectedServer ) return;
			pending = true;
			loginReplyPending = true;
			titleNotice = { until: uiNow + 15000 };
			sound( "message" );
			commands( { kind: "login", apiBase: endpoint, id: account, password, serverId: selectedServer } );
		} else if ( id === "servers" && !pending ) requestServers();
		else if ( id.startsWith( "server:" ) ) serverDraft = id.slice( 7 );
		else if ( id === "dock:back" ) selectedCharacter = "";
		else if ( id === "enter" && !pending && selectedCharacter ) {
			pending = true;
			commands( { kind: "enter-world", character: selectedCharacter } );
		} else if ( id === "logout" || id === "disconnect-confirm" ) {
			leaveRequested = true;
			commands( { kind: "logout" } );
			password = "";
			roster = [];
			rosterRequested = false;
			resetPanel();
		} else if ( id === "reconnect" && !pending ) {
			pending = true;
			commands( { kind: "reconnect" } );
		} else if ( id === "disconnect" ) commands( { kind: "disconnect" } );
		else if ( id === "system-restart" ) {
			setPanel( "" );
			leaveRequested = true;
			commands( { kind: "restart" } );
		} else if ( id === "system-exit" ) {
			setPanel( "" );
			leaveRequested = true;
			commands( { kind: "exit" } );
		} else if ( id.startsWith( INVENTORY_SORT_ID ) ) {
			// Port-only, not native (SRO_INVENTORY_SORT): the
			// button names its container; a companion's is the bound one.
			const container = id.slice( INVENTORY_SORT_ID.length );
			if (
				view.gameplay?.inventorySort && !view.gameplay.inventorySorting && !view.gameplay.storageTakingAll &&
				!view.gameplay.inventoryPending &&
				(container === "bag" || container === "storage" || container === "cos")
			) sendGameplay( { kind: "inventory-sort", container, gid: container === "cos" ? cosGid : undefined } );
		} else if ( storageTakeAllHud.click( id, view.gameplay, sendGameplay ) ) { /* already sent */ }
		else if (
			(id === "companion-close" || closedPanel( id ) !== undefined) && productionBeside &&
			isMainPopupPage( panel )
		) {
			// The popup's own close shuts only the popup; the production window stays.
			setPanel( FORTRESS_PRODUCTION_PANEL );
		} else if ( id === panelCloseId( "COS inventory" ) && panel === "Shop" && petBagHud.besideShop() ) {
			petBagHud.closeBesideShop();
		} else if (
			closedPanel( id ) !== undefined || id === "companion-close" || id === "potion-cancel" ||
			id === COLLECTION_BOOK_CLOSE_ID
		) {
			confirmDrop = "";
			questDetailsHud.withdraw();
			closePanelByPlayer();
			inventorySlot = -1;
		} else if ( id === "select-window:Character-stats" ) setPanel( "Character", "select" );
		// Window ids carry the panel name as text; only registered panels open.
		else if ( id.startsWith( "select-window:" ) ) setPanel( panelNamed( id.slice( 14 ) ), "select" );
		else if ( id.startsWith( "open-window:" ) ) setPanel( panelNamed( id.slice( 12 ) ) );
		else if ( id.startsWith( "toggle-window:" ) ) togglePanel( panelNamed( id.slice( 14 ) ) );
		else if ( id === "cos-bag" ) {
			const pick = panel === "Shop" && !view.gameplay?.shop?.cosGid && experimental.state().saved.petBagActions ?
				activePickPet( view.gameplay ) :
				null;
			if ( pick ) {
				if ( petBagHud.toggleBesideShop( pick.gid, true ) ) {
					cosGid = pick.gid;
					cosTab = 1;
				}
			} else setPanel( "COS inventory" );
		} else if (
			(id === "pet-mini-open" || id.startsWith( "cos-status:" )) &&
			experimental.state().saved.petClickOpensWindow
		) {
			const gid = id === "pet-mini-open" ?
					petMiniInfo( view.gameplay?.cosRecords, hud.data()?.cosReferences )?.gid :
					Number( id.slice( 11 ) ),
				record = gid ? view.gameplay?.cosRecords?.find( r => r.gid === gid ) : undefined;
			if ( record && !record.dead && record.hp > 0 && cosClass( record.band ) !== COS_CLASS_GUILD ) {
				cosHud.select( record.gid );
				sendGameplay( { kind: "cos-select", gid: record.gid } );
				if (
					panel === "Shop" && !view.gameplay?.shop?.cosGid && record.band === 4 &&
					experimental.state().saved.petBagActions
				) {
					if ( petBagHud.toggleBesideShop( record.gid, true ) ) {
						cosGid = record.gid;
						cosTab = 1;
					}
				} else if ( panel === "COS inventory" && cosGid === record.gid ) {
					setPanel( "" );
				} else {
					cosGid = record.gid;
					if ( panel === "COS inventory" || panel === "Shop" && petBagHud.besideShop() ) {
						cosSlot = -1;
						cosPage = 0;
						cosTab = cosHasInventory( record ) ? 1 : 0;
						bindCosDraft( record );
					} else if ( setPanel( "COS inventory" ) ) {
						cosTab = cosHasInventory( record ) ? 1 : 0;
					}
				}
			}
		} else if ( id === "cos-cycle" ) {
			const records = view.gameplay?.cosRecords?.filter( r => cosHasInventory( r ) && !r.dead && r.hp > 0 ) ?? [],
				next = records[(records.findIndex( r => r.gid === cosGid ) + 1) % records.length];
			cosGid = next?.gid ?? 0;
			cosSlot = -1;
			cosPage = 0;
			bindCosDraft( next );
		} else if ( id.startsWith( "cos-slot:" ) ) cosSlot = Number( id.slice( 9 ) );
		else if ( id.startsWith( "cos-player:" ) ) inventorySlot = Number( id.slice( 11 ) );
		else if (
			(id === "cos-drop" || id === "cos-pickup" || id === "to-cos" || id === "from-cos") && view.gameplay
		) {
			const action = cosBagActionCommand( id, view.gameplay, view.entities, cosGid, cosSlot, inventorySlot );
			if ( action ) {
				sendGameplay( action.command );
				if ( action.clearCosSlot ) cosSlot = -1;
				if ( action.clearInventorySlot ) inventorySlot = -1;
			}
		} else if ( id === "cos-next" ) {
			cosPage++;
			cosSlot = -1;
		} else if ( id === "cos-prev" ) {
			cosPage = Math.max( 0, cosPage - 1 );
			cosSlot = -1;
		} else if ( id === "cos-player-next" ) {
			cosPlayerPage++;
			inventorySlot = -1;
		} else if ( id === "cos-player-prev" ) {
			cosPlayerPage = Math.max( 0, cosPlayerPage - 1 );
			inventorySlot = -1;
		} else if ( id === "npc-fortress-staff" || id.startsWith( "npc-fortress-hire:" ) ) {
			const conversation = view?.gameplay?.npcConversation, staff = fortressStaffView();
			if ( conversation?.phase === "menu" && staff.holder && staff.fortress !== undefined ) {
				if ( id === "npc-fortress-staff" ) {
					fortressStaffHud.open( conversation.gid, staff.fortress );
					sendGameplay( { kind: "fortress-staff", gid: conversation.gid, fortress: staff.fortress } );
				} else {fortressStaffHud.ask(
						Number( id.slice( "npc-fortress-hire:".length ) ),
						staff.flags,
						staff.commander
					);}
			}
		} else if ( id === "npc-fortress-blessing" ) {
			// Later-native (#4980): the menu lists the fortress's blessings.
			const conversation = view?.gameplay?.npcConversation, { fortress } = fortressStaffView();
			if ( conversation?.phase === "menu" && fortress !== undefined ) {
				fortressBlessingHud.open( conversation.gid, fortress );
			}
		} else if ( id.startsWith( "npc-fortress-bless:" ) ) {
			const chosen = fortressBlessingHud.choose( Number( id.slice( "npc-fortress-bless:".length ) ) );
			if ( chosen ) sendGameplay( chosen );
		} else if ( id === "npc-fortress-schedule" ) {
			const game = view?.gameplay, conversation = game?.npcConversation, state = game?.fortress;
			const world = state?.worlds.find( row => row.id === (state.worldId & 0xffff) );
			const fortress = state?.fortresses.find( row => row.code === world?.code );
			if ( conversation?.phase === "menu" && fortress ) {
				fortressScheduleHud.request( conversation.gid, state?.serviceSequence ?? 0 );
				sendGameplay( { kind: "fortress-schedule", gid: conversation.gid, fortress: fortress.id } );
			}
		} else if ( id === FORTRESS_SMITH_REPAIR_ROW ) {
			// 5D8C6F: the fortress smith's repair row is the shop's Repair All:
			// the total cost asks first, or nothing needs repairing. It hides the
			// production window (5D8C86) and shows the bag first (5D8C91).
			productionBeside = false;
			setPanel( "Inventory" );
			const cost = repairAllCost( view?.gameplay?.inventory ?? [] );
			if ( cost ) repairHud.ask( cost );
			else hudMessages.append( hudCopy( "UIIT_MSG_STRGERR_THERE_IS_NO_ITEM_TO_REPAIR" ), 0xffffffff );
		} else if ( id.startsWith( "npc-fortress-production:" ) ) {
			// 5D8C86: the smith's row checks that the player's guild holds the
			// fortress (else notice 0x10/0x1E); the trainer's row does not. Each
			// sends its query, whose answer opens the window.
			const conversation = view?.gameplay?.npcConversation, staff = fortressStaffView();
			const who: FortressStaff = id.endsWith( ":trainer" ) ? "trainer" : "smith";
			if ( conversation?.phase === "menu" && staff.fortress !== undefined ) {
				if ( who === "smith" && !staff.holder ) {
					hudMessages.append( hudCopy( "UIIT_MSG_GUILDERR_PERMISSION_DENIED" ) );
				} else {
					const queryId = fortressProductionHud.request(
						conversation.gid,
						who,
						staff.fortress
					);
					sendGameplay( {
						kind: "fortress-production",
						queryId,
						gid: conversation.gid,
						fortress: staff.fortress,
						action: fortressProductionAction( who, FORTRESS_PRODUCTION_QUERY )
					} );
				}
			}
		} else if ( id === "fortress-production-up" || id === "fortress-production-down" ) {
			fortressProductionHud.scroll( id === "fortress-production-up" ? -1 : 1, fortressProductionItems().length );
		} else if ( id === "fortress-production-close" ) {
			// Beside the popup only the production window closes.
			if ( productionBeside && isMainPopupPage( panel ) ) {
				productionBeside = false;
				fortressProductionHud.close();
			} else setPanel( "" );
		} else if ( id.startsWith( "fortress-production-make:" ) ) {
			const item = fortressProductionItems().find( row =>
				row.refObjId === Number( id.slice( "fortress-production-make:".length ) )
			);
			if ( item ) {
				fortressProductionHud.askMake( item );
				// 52C870 mode 0xA moves the keyboard focus into the count edit.
				focusAtEnd( FORTRESS_PRODUCTION_COUNT, "" );
			}
		} else if ( id === "fortress-production-cancel" ) {
			fortressProductionHud.askCancel();
		} else if ( id === "fortress-production-complete" ) {
			// CIFFortressMakeItemWnd_SendCollect (656430): the request takes at
			// most one stack (fortressServiceRequest clamps it).
			const order = fortressProductionHud.order();
			const item = fortressProductionItems().find( row => row.refObjId === order?.refObjId );
			if ( order ) {
				sendFortressProduction( FORTRESS_PRODUCTION_COLLECT, {
					reference: order.refObjId,
					count: order.count,
					stackLimit: item?.maxStack ?? 1
				} );
			}
		} else if ( id === "npc-fortress-structure" ) {
			// 5D8930 action 0x32 row 2: 0x71E1 action 0x18; its answer opens the map.
			const conversation = view?.gameplay?.npcConversation, staff = fortressStaffView();
			if ( conversation?.phase === "menu" && staff.fortress !== undefined ) {
				fortressMapHud.request(
					conversation.gid,
					staff.fortress,
					view?.gameplay?.fortress?.serviceSequence ?? 0
				);
				sendGameplay( {
					kind: "fortress-structure",
					gid: conversation.gid,
					fortress: staff.fortress,
					action: FORTRESS_STRUCTURE_LIST
				} );
			}
		} else if ( id === "fortress-map-close" ) {
			setPanel( "" );
		} else if ( id.startsWith( "fortress-map-zone:" ) ) {
			fortressMapHud.select( Number( id.slice( "fortress-map-zone:".length ) ) );
		} else if (
			id === "fortress-map-construct" || id === "fortress-map-repair" || id === "fortress-map-upgrade"
		) {
			// 65D1C0 / 65D340 / 65D560, each behind its button's enable rule (65CF40).
			const selected = fortressMapSelection();
			if ( selected?.zone && selected.record ) {
				const buttons = fortressMapButtons(
					selected.catalog,
					selected.zone,
					selected.record,
					fortressStaffView().member?.role ?? 0
				);
				if ( id === "fortress-map-construct" && buttons.construct ) fortressMapHud.ask( "construct" );
				else if ( id === "fortress-map-repair" && buttons.repair ) fortressMapHud.ask( "repair" );
				else if ( id === "fortress-map-upgrade" && buttons.upgrade ) {
					if ( fortressNeedsTowerType( selected.catalog, selected.zone, selected.record ) ) {
						fortressMapHud.askType();
					} else fortressMapHud.ask( "upgrade" );
				}
			}
		} else if ( id.startsWith( "fortress-map-type:" ) ) {
			fortressMapHud.tick( Number( id.slice( "fortress-map-type:".length ) ) );
		} else if (
			id === "fortress-map-type-ok" || id === "fortress-map-type-close" || id === "fortress-map-type-cancel"
		) {
			// 0x8073 -> 65D7A0 with the ticked row; cancel closes the popup (69ED30).
			fortressMapHud.takeType( id === "fortress-map-type-ok" );
		} else if ( id === "npc-fortress-tax" ) {
			// 5D8930 action 0x33 row 1: 0x71E1 action 0; the window shows at once.
			const conversation = view?.gameplay?.npcConversation, staff = fortressStaffView();
			if ( conversation?.phase === "menu" && staff.fortress !== undefined ) {
				fortressTaxHud.request(
					conversation.gid,
					staff.fortress,
					view?.gameplay?.fortress?.serviceSequence ?? 0
				);
				sendGameplay( { kind: "fortress-tax", gid: conversation.gid, fortress: staff.fortress } );
			}
		} else if ( id === "npc-fortress-dungeon" ) {
			// Port-only (#5880): the manager's cave row sends the 0x71E1
			// query (0x1D); the window shows at once, like the tax row.
			const conversation = view?.gameplay?.npcConversation, staff = fortressStaffView();
			if ( conversation?.phase === "menu" && staff.fortress !== undefined ) {
				fortressDungeonHud.request(
					conversation.gid,
					staff.fortress,
					view?.gameplay?.fortress?.serviceSequence ?? 0
				);
				sendGameplay( { kind: "fortress-dungeon-query", gid: conversation.gid, fortress: staff.fortress } );
			}
		} else if ( id === "npc-fortress-intro" ) {
			// Port-only (#5341): the manager's introduction row sends the
			// 0x71E1 query (0x19); the window shows at once, like the tax row.
			const conversation = view?.gameplay?.npcConversation, staff = fortressStaffView();
			if ( conversation?.phase === "menu" && staff.fortress !== undefined ) {
				fortressIntroHud.request(
					conversation.gid,
					staff.fortress,
					view?.gameplay?.fortress?.serviceSequence ?? 0
				);
				sendGameplay( { kind: "fortress-intro-query", gid: conversation.gid, fortress: staff.fortress } );
			}
		} else if ( id === "fortress-intro-edit" ) {
			// The master's edit opens the insert-message prompt over the
			// window, holding the keyboard like the tax levy edit.
			fortressIntroHud.beginEdit();
			const draft = fortressIntroHud.draft();
			if ( draft !== null ) focusAtEnd( FORTRESS_INTRO_TEXT, draft );
		} else if ( id === "fortress-dungeon-create" || id === "fortress-dungeon-enter" ) {
			// The window's two doors (0x1E, 0x1F); the view only arms a
			// button the standing allows, and the server refuses the rest.
			const gid = fortressDungeonHud.npc();
			if ( gid !== null ) {
				sendGameplay( {
					kind: id === "fortress-dungeon-create" ? "fortress-dungeon-create" : "fortress-dungeon-enter",
					gid,
					fortress: fortressDungeonHud.fortress()
				} );
			}
		} else if ( id === "fortress-tax-close" ) {
			setPanel( "" );
		} else if ( id === "fortress-tax-prev" || id === "fortress-tax-next" ) {
			fortressTaxHud.slide( fortressTaxHud.draft() + (id === "fortress-tax-prev" ? -1 : 1) );
		} else if ( id === "fortress-tax-modify" || id === "fortress-tax-collect" ) {
			// 665470 enables both buttons for the fortress commander only (827DB0).
			if ( fortressStaffView().commander ) {
				if ( id === "fortress-tax-modify" ) fortressTaxHud.askRate();
				else {
					fortressTaxHud.askCollect();
					const asked = fortressTaxHud.question();
					// 52C870 mode 9 moves the keyboard focus into the levy edit.
					if ( asked?.kind === "collect" ) focusAtEnd( FORTRESS_TAX_AMOUNT, asked.amount );
				}
			}
		} else if ( id === "fortress-schedule-close" ) {
			setPanel( "" );
		} else if ( id === "job-rank-close" ) {
			setPanel( "" );
		} else if ( id === "academy-honor-close" || id === "academy-honor-confirm" ) {
			setPanel( "" );
		} else if ( id === "academy-honor-prev" || id === "academy-honor-next" ) {
			const rows = view.gameplay?.academy?.honorRanks?.rows ?? [];
			academyHud.turnHonorPage( id === "academy-honor-prev" ? -1 : 1, academyHonorPages( rows.length ) );
		} else if ( id === "job-rank-prev" || id === "job-rank-next" ) {
			const open = jobHud.rank(),
				list = open && view.gameplay?.jobRanks?.lists.find( l => l.job === open.job && l.kind === open.kind );
			jobHud.pageRank( id === "job-rank-prev" ? -1 : 1, jobRankPages( list?.rows.length ?? 0 ) );
		} else if ( id === "fortress-schedule-up" || id === "fortress-schedule-down" ) {
			fortressScheduleHud.scroll(
				id === "fortress-schedule-up" ? -1 : 1,
				view?.gameplay?.fortress?.service?.applicants?.length ?? 0
			);
		} else if ( id === "npc-fortress-war" ) {
			// 5D8930 action 0x34 row 1: 0x71E1 subtype 6 asks for the status.
			const conversation = view.gameplay?.npcConversation;
			if ( conversation && conversation.phase === "menu" ) {
				fortressWarHud.request( conversation.gid );
				sendGameplay( { kind: "fortress-war-status", gid: conversation.gid } );
			}
		} else if ( id.startsWith( "npc-gate-pulley:" ) ) {
			// 5D8E45 (action 0x35): roles 1, 2 and 4 send the row's state
			// as 0x71E1 action 0x15; anyone else's click sends nothing.
			const conversation = view?.gameplay?.npcConversation, staff = fortressStaffView();
			if (
				conversation?.phase === "menu" && staff.fortress !== undefined &&
				fortressGateOperator( staff.member?.role ?? 0 )
			) {
				sendGameplay( {
					kind: "fortress-gate",
					gid: conversation.gid,
					fortress: staff.fortress,
					state: Number( id.slice( "npc-gate-pulley:".length ) )
				} );
			}
		} else if ( id === "fortress-war-close" ) {
			setPanel( "" );
		} else if ( id.startsWith( "fortress-war-slot:" ) ) {
			const fortress = Number( id.slice( "fortress-war-slot:".length ) ),
				slot = fortressWarView()?.slots.find( r => r.fortress === fortress );
			if ( slot?.enabled ) fortressWarHud.ask( slot.question, fortress );
		} else if ( id === "skin-cancel" || id === "skin-close" ) {
			setPanel( "" );
		} else if ( id === "skin-confirm" ) {
			const open = skinHud.state(), choice = skinHud.choice();
			if ( open && choice && skinHud.changed() ) {
				sendGameplay( { kind: "item-use", slot: open.slot, skin: choice } );
				setPanel( "" );
			}
		} else if ( id === "skin:male" || id === "skin:female" ) {
			skinHud.set( "sex", id === "skin:male" ? 1 : 0 );
		} else if ( id.startsWith( "skin:" ) ) {
			const [, key, step] = id.split( ":" ), draft = skinHud.state()?.draft;
			if ( draft && (key === "figure" || key === "height" || key === "volume") ) {
				skinHud.set( key, draft[key] + (step === "next" ? 1 : -1) );
			}
		} else if ( id.startsWith( "skin-rotate:" ) ) {
			skinHud.rotate( id === "skin-rotate:left" ? -1 : id === "skin-rotate:right" ? 1 : 0 );
		} else if ( id.startsWith( "shop-repair:" ) ) {
			// 5B1C00 arms the repair cursor, or puts an armed one away; 5B2B10
			// totals the cost (789630) and asks before 0x746F mode 2, or says
			// nothing needs it.
			if ( id === "shop-repair:GDR_STORE_BTN_REPAIR" ) {
				if ( repairHud.armed() ) repairHud.disarm();
				else {
					carriedItem = null;
					carriedShortcut = null;
					inventorySlot = -1;
					repairHud.arm();
				}
			} else {
				const cost = repairAllCost( view.gameplay?.inventory ?? [] );
				if ( cost ) repairHud.ask( cost );
				else hudMessages.append( hudCopy( "UIIT_MSG_STRGERR_THERE_IS_NO_ITEM_TO_REPAIR" ), 0xffffffff );
			}
		} else if ( id.startsWith( "slot:" ) && repairHud.armed() ) {
			// 567290: the armed cursor judges each clicked item and stays armed,
			// so several items can be repaired in a row (gameplay owns the verdict).
			sendGameplay( { kind: "shop-repair", mode: 1, slot: Number( id.slice( 5 ) ) } );
		} else if ( id.startsWith( "slot:" ) ) {
			confirmDrop = "";
			const slot = Number( id.slice( 5 ) );
			if ( inventorySlot < 0 ) inventorySlot = slot;
			else if ( inventorySlot !== slot && !view.gameplay?.inventoryPending ) {
				const item = view.gameplay?.inventory.find( i => i.slot === inventorySlot );
				if ( item ) {
					sendGameplay( {
						kind: "inventory-move",
						source: inventorySlot,
						destination: slot,
						quantity: item.quantity
					} );
				}
				inventorySlot = -1;
			} else inventorySlot = -1;
		} else if ( id === "use" && inventorySlot >= 0 && view.gameplay ) useInventorySlot( inventorySlot );
		else if ( id === "drop-item" && view.gameplay ) {
			const item = view.gameplay.inventory.find( row => row.slot === inventorySlot );
			if ( item && item.slot >= 13 && !view.gameplay.inventoryPending ) {
				groundDrop = { slot: item.slot, refObjId: item.refObjId };
				inventorySlot = -1;
			}
		} else if ( id === "inventory-gold" ) {
			// 59AA20: CIFInventory's Gold button returns early when Exchange
			// (69AF00), Stall (67AF00) or Shop (69B060) is active; otherwise it
			// opens Storage deposit (59A430) when Storage is active (69B080) or
			// Drop gold (59A260) when no NPC interaction is active (59A27D).
			// The shop gate is the open panel: the byte the native checks is
			// the shop being open, and a retained catalog from a closed
			// merchant is not an open shop (#2552).
			const g = view.gameplay,
				stallOpen = g?.stall?.phase === "owner" || g?.stall?.phase === "visitor",
				shopOpen = panel === "Shop",
				storageOpen = panel === "Storage" || g?.storage?.phase === "open";
			// The conversation is always published, "closed" when none is
			// open: only an open one is an NPC interaction.
			const talking = !!g?.npcConversation && g.npcConversation.phase !== "closed";
			if ( g?.exchange?.open || stallOpen || shopOpen || (!storageOpen && talking) ) return;
			goldDialog = storageOpen ? "deposit" : "drop";
			goldAmount = "0";
			focusAndSelect( "gold-amount", 0, 1 );
		} else if ( id === "gold-cancel" ) {
			goldDialog = false;
			focus = null;
		} else if ( id === "drop-gold" && view.gameplay && goldDialog === "exchange" ) {
			// 59C510 context 8: confirming <= 0 closes the modal without sending;
			// > 0 sends 0x706D moveType 0x0D (exchange-gold) capped at carried gold.
			const amount = Number( goldAmount ), balance = view.gameplay.progression?.gold;
			if ( !/^\d+$/.test( goldAmount ) || amount === 0 ) {
				goldDialog = false;
				focus = null;
				goldAmount = "";
			} else if (
				!view.gameplay.inventoryPending && view.gameplay.exchange?.open &&
				!view.gameplay.exchange.ownLocked && Number.isSafeInteger( amount ) &&
				amount > 0 && (amount <= 0xffffffff || view.gameplay.wideTradeGold === true) &&
				balance !== undefined && BigInt( amount ) <= BigInt( balance )
			) {
				sendGameplay( { kind: "exchange-gold", amount } );
				goldDialog = false;
				focus = null;
				goldAmount = "";
			}
		} else if ( id === "drop-gold" && view.gameplay && (goldDialog === "deposit" || goldDialog === "withdraw") ) {
			// 59A430 caps warehouse deposits at min(carriedGold, 100_000_000);
			// SRO_RAISED_GOLD_CAPS raises the deposit cap, to 10,000,000,000
			// or the shard's published value.
			// 59C510 closes the modal without sending when amount <= 0, as the
			// exchange branch above does: an unsendable amount used to leave
			// the dialog sitting open with no answer (BR-261022-2026-ED06).
			const amount = Number( goldAmount ),
				balance = goldDialog === "withdraw" ? view.gameplay.storage?.gold : view.gameplay.progression?.gold,
				cap = Number(
					goldDialog === "deposit" ?
						storageGoldDepositLimit( view.gameplay.storageGoldDepositLimit ) :
						storageGoldWithdrawLimit( view.gameplay.storageGoldDepositLimit )
				);
			if ( !/^\d+$/.test( goldAmount ) || amount === 0 ) {
				goldDialog = false;
				focus = null;
				goldAmount = "";
			} else if (
				!view.gameplay.inventoryPending && Number.isSafeInteger( amount ) &&
				amount <= cap && balance !== undefined && BigInt( amount ) <= BigInt( balance )
			) {
				sendGameplay( {
					kind: "storage-move",
					move: {
						type: goldDialog === "withdraw" ? STORAGE_GOLD_WITHDRAW : STORAGE_GOLD_DEPOSIT,
						source: 0,
						destination: 0,
						quantity: 0,
						gold: amount
					}
				} );
				goldDialog = false;
				focus = null;
				goldAmount = "";
			}
		} else if ( id === "drop-gold" && view.gameplay ) {
			const amount = Number( goldAmount ), balance = view.gameplay.progression?.gold;
			if (
				!view.gameplay.inventoryPending && /^\d+$/.test( goldAmount ) && Number.isSafeInteger( amount ) &&
				amount > 0 && amount <= 0xffffffff && balance !== undefined && BigInt( amount ) <= BigInt( balance )
			) {
				sendGameplay( { kind: "gold-drop", amount } );
				goldDialog = false;
				focus = null;
				goldAmount = "";
			}
		} else if ( id === "npc-battle-arena-mode" ) {
			// Port-only (#3910): the manager's mode row (talk action 0x3A)
			// turns the talk to that mode's explanation page (VSRO 7037DC).
			const row = arenaManagerRow( view.gameplay?.targetArenaManager ?? 0 ),
				talk = view.gameplay?.npcConversation;
			if ( row?.kind === "join" && talk && talk.phase !== "closed" && view.gameplay?.battleArenaOn === true ) {
				battleArena.openTalkPage( talk.gid, row.mode, row.mask );
			}
		} else if ( id === "npc-battle-arena-join" ) {
			// Port-only (#3910): the explanation page's register row (action
			// 0x3B) opens the rule select, or the guild formation first
			// (VSRO 703A2B..703ADF).
			const row = arenaManagerRow( view.gameplay?.targetArenaManager ?? 0 );
			battleArena.closeTalkPage();
			if ( row?.kind === "join" && view.gameplay?.battleArenaOn === true ) {
				// 703A33 closes the talk window before it opens the arena
				// window, so the window never sits behind the talk.
				if ( view.gameplay?.npcConversation ) sendGameplay( { kind: "npc-close" } );
				npcPanel.hide();
				battleArena.openRegistration( row.mode, row.mask );
				setPanel( "Battle Arena" );
			}
		} else if ( id === "npc-battle-arena-cancel" ) {
			// Port-only (#3910): the manager's cancel row, 0x74D3 {2} (703859).
			if ( view.gameplay?.battleArenaOn === true ) sendGameplay( { kind: "battle-arena-cancel" } );
		} else if ( id === "npc-flagwar" ) {
			// 5D3630 action 0x38: the worker gates the level and sends 0x7753.
			sendGameplay( { kind: "flagwar-register", mode: view.gameplay?.targetFlagWarMode ?? 0 } );
		} else if ( id === "magic-option-open" && view.gameplay?.target ) {
			// 5DA1B0 case 0x2F; B338 lock 0x80000000 then shows the window.
			sendGameplay( { kind: "magic-option-open", gid: view.gameplay.target } );
		} else if ( id.startsWith( "magic-option-row:" ) ) magicOptionHud.choose( id.slice( 17 ) );
		else if ( id === "magic-option-up" || id === "magic-option-down" ) {
			const grant = view.gameplay?.magicOption,
				item = view.gameplay?.inventory.find( r => r.slot === grant?.item );
			magicOptionHud.scroll(
				id === "magic-option-up" ? -1 : 1,
				avatarMagicOptionsForItem( grant?.parts ?? [], item ).length
			);
		} else if ( id === "magic-option-confirm" ) {
			const codename = magicOptionHud.state().codename;
			if ( codename ) sendGameplay( { kind: "magic-option-grant", codename } );
		} else if ( id === "magic-option-cancel" || id === "magic-option-close" ) setPanel( "" );
		else if ( id === "storage-open" && view.gameplay?.target ) {
			if ( !canLeavePanel() ) return;
			npcPanel.hide();
			sendGameplay( { kind: "storage-open", gid: view.gameplay.target } );
			storagePanel.reset();
			setPanel( "Storage" );
		} else if ( (id === "storage-prev" || id === "storage-next") && view.gameplay?.storage ) {
			storagePanel.turn( id === "storage-next" ? 1 : -1, view.gameplay.storage.capacity );
		} else if ( id === "storage-gold" && view.gameplay?.storage?.phase === "open" ) {
			goldDialog = "withdraw";
			goldAmount = "0";
			focusAndSelect( "gold-amount", 0, 1 );
		} else if ( (id === "shop-open" || id.startsWith( "shop-group:" )) && view.gameplay?.target ) {
			if ( !canLeavePanel() ) return;
			const branches = view.entities.find( e => e.gid === view?.gameplay?.target )?.merchantBranches,
				branch = id === "shop-open" ? branches?.[0] : branches?.find( b => b.id === Number( id.slice( 11 ) ) );
			if ( id !== "shop-open" && !branch ) return;
			if ( panel === "Shop" && view.gameplay.shop?.npc === view.gameplay.target ) return;
			if ( shopOpenRequest || view.gameplay.inventoryPending ) return;
			sendGameplay( { kind: "shop-open", gid: view.gameplay.target } );
			shopOpenRequest = {
				gid: view.gameplay.target,
				tab: branch?.tabs[0] ?? 0,
				revision: view.gameplay.shopCompletionRevision ?? 0
			};
		} else if ( id === "shop-next" ) {
			shopPage++;
			shopChoice = null;
		} else if ( id === "shop-prev" ) {
			shopPage = Math.max( 0, shopPage - 1 );
			shopChoice = null;
		} else if ( id.startsWith( "shop-tab:" ) ) {
			// 5B28F0: only a different tab resets the page; the open tab's
			// button just refills the page already shown.
			const tab = Number( id.slice( 9 ) );
			if ( tab !== shopTab ) {
				shopTab = tab;
				shopPage = 0;
			}
			shopChoice = null;
			shopDialog = false;
		} else if ( id.startsWith( "shop-offer:" ) || id.startsWith( "shop-buyback:" ) ) {
			const offer = id.startsWith( "shop-offer:" ) ?
				view.gameplay?.shop?.offers[Number( id.slice( 11 ) )] :
				undefined;
			if ( offer && view.gameplay?.shop?.cosGid && isTradeGoods( offer.items?.[0]?.typeFlags ?? 0 ) ) {
				openSpecialtyPurchase( Number( id.slice( 11 ) ) );
			} else if ( view.gameplay?.shop ) {
				beginShopDialog(
					merchantSelection(
						id.startsWith( "shop-offer:" ) ? "buy" : "buyback",
						Number( id.slice( id.indexOf( ":" ) + 1 ) ),
						view.gameplay.shop,
						merchantRows( view.gameplay )
					),
					"1"
				);
			}
		} else if ( id === "shop-cancel" ) closeShopDialog();
		else if ( id === "shop-quantity-up" || id === "shop-quantity-down" ) {
			const q = merchantQuote(
				shopChoice,
				view.gameplay?.shop,
				merchantRows( view.gameplay ),
				shopQuantity,
				view.gameplay?.progression?.gold
			);
			if ( q ) {
				shopQuantity = String(
					Math.max( 1, Math.min( q.maximum, Number( shopQuantity ) + (id === "shop-quantity-up" ? 1 : -1) ) )
				);
			}
		} else if ( id === "cos-allsell" || id.startsWith( "pet-bag-" ) || id === "pet-shop-sell" ) {
			const { petBagActions, tradeTaxCard } = experimental.state().saved,
				res = petBagHud.activate( id, cosGid, view.gameplay, petBagActions, tradeTaxCard );
			if ( res.kind === "transfer" ) sendGameplay( { kind: "pet-bag-action", action: "transfer", gid: res.gid } );
			if ( res.kind === "prices" ) sendGameplay( { kind: "shop-open", gid: res.npc } );
		} else if ( id.startsWith( "cos-tab:" ) ) {
			const tab = Number( id.slice( 8 ) ),
				record = view.gameplay?.cosRecords?.find( r => r.gid === cosGid );
			const training = record?.band === 3 && view.gameplay?.petTraining?.gid === record.gid;
			if (
				tab === 0 || tab === 1 && (cosHasInventory( record ) || training) ||
				tab === 2 && (record?.band === 4 || training)
			) {
				petTrainingAskedRef = 0;
				cosTab = tab;
				bindCosDraft( record );
			}
		} else if ( id.startsWith( "cos-setting:" ) ) cosDraft ^= Number( id.slice( 12 ) );
		else if ( id.startsWith( "cos-radio:" ) ) {
			const [, mask, index] = id.split( ":" ),
				bit = Number( mask ),
				on = bit === 128 ? index === "0" : index === "1";
			cosDraft = on ? cosDraft | bit : cosDraft & ~bit;
		} else if ( id === "cos-save" ) {
			const record = view.gameplay?.cosRecords?.find( r => r.gid === cosGid );
			if ( record && record.commandMode !== cosDraft ) {
				sendGameplay( { kind: "cos-behavior", gid: cosGid, mode: cosDraft } );
			}
		} else if ( id === "cos-reset" ) {
			bindCosDraft( view.gameplay?.cosRecords?.find( r => r.gid === cosGid ) );
		} else if ( id.startsWith( "guild-tab:" ) ) {
			const tab = Number( id.slice( 10 ) );
			// Port-only, not native (v1.696 interface, #5118): the later block page
			// shares the guild shell, so its other tabs return to the Guild panel.
			if ( tab !== V1696_BLOCK_TAB && panel === "Blocking" && skin.v1696() ) setPanel( "Guild" );
			if ( tab === 4 ) setPanel( "Blocking" );
			else if ( tab !== guildTab ) {
				guildNoticeHud.close();
				guildTab = tab;
				socialMember = 0;
				socialPage = 0;
				guildMemberOffset = 0;
				if ( tab === 7 ) {
					gpHistoryOffset = 0;
					// The GP history read stands at a guild manager
					// (#3917): opening the page mid-conversation with
					// one asks it (0x7501); anywhere else the page
					// shows the standing list or its hint.
					const conversation = view.gameplay?.npcConversation;
					if (
						conversation?.phase === "menu" &&
						((view.gameplay?.targetCapabilities ?? 0) & GUILD_CAPABILITY)
					) {
						sendGameplay( { kind: "guild-gp-history", gid: conversation.gid } );
					}
				}
			}
		} // 5C50B0 / 81AFB0: only the local academy master opens mode 2.
		else if ( id === "academy-notice" ) {
			const camp = view.gameplay?.academy;
			if ( academyIsLeader( camp ) ) {
				guildDialog = "academy-notice";
				socialSubject = "";
				socialContents = "";
			}
		} else if ( id === "academy-invite" ) {
			// 5C4FD0: the leader invites the selected player (702C90: a
			// mounted pet stands for its rider, oneself sends nothing).
			if ( academyIsLeader( view.gameplay?.academy ) ) {
				const player = targetPlayer( view.gameplay?.target, view.entities ?? [], view.gameplay?.localGid );
				if ( player ) sendGameplay( { kind: "academy-invite", gid: player.gid } );
			}
		} else if ( id === "academy-dismiss" ) {
			// 5C51A0 -> 5C53C0 case 1: leader confirms dissolution before 0x77C5.
			if ( academyIsLeader( view.gameplay?.academy ) ) {
				academyHud.askDisband();
			}
		} else if ( id.startsWith( "academy-slot-action:" ) ) {
			const camp = view.gameplay?.academy;
			const memberId = Number( id.slice( 20 ) );
			const member = camp?.members?.find( m => m.id === memberId );
			const action = member ? academySlotAction( camp, member ) : null;
			if ( action ) academyHud.activateSlotAction( action );
		} else if ( id === "guild-notice-read" ) {
			if ( view.gameplay?.social?.guild?.contents ) {
				grantPowerHud.close();
				guildNoticeHud.open();
			}
		} else if ( id === "guild-notice-close" ) guildNoticeHud.close();
		else if ( id === "guild-introduce-edit" ) {
			// The About page's edit button (v1.696, #3917): the draft
			// starts from the standing text the 0x3FD9 lane brought.
			guildIntroduceDraft = view.gameplay?.social?.guild?.introduce ?? "";
			guildIntroduceOpen = true;
			focusAtEnd( "guild-introduce-text", guildIntroduceDraft );
		} else if ( id === "guild-introduce-confirm" ) {
			if ( introduceCharCount( guildIntroduceDraft ) <= GUILD_INTRODUCE_MAX_CHARS ) {
				sendGameplay( { kind: "guild-introduce", text: guildIntroduceDraft } );
				guildIntroduceOpen = false;
			}
		} else if ( id === "guild-introduce-close" ) guildIntroduceOpen = false;
		else if ( id === "guild-gp-history-scroll-up" || id === "guild-gp-history-scroll-down" ) {
			gpHistoryOffset = Math.max( 0, gpHistoryOffset + (id.endsWith( "-up" ) ? -1 : 1) );
		} else if ( id === "guild-notice-scroll-up" || id === "guild-notice-scroll-down" ) {
			guildNoticeHud.scroll( id.endsWith( "-up" ) ? -1 : 1 );
		} else if ( id === "guild-dialog:authority" ) {
			guildNoticeHud.close();
			const guild = view.gameplay?.social?.guild;
			if ( guild ) grantPowerHud.open( guild.members );
		} else if ( id.startsWith( "guild-grant:" ) ) {
			const [member, right] = id.slice( 12 ).split( ":" ).map( Number );
			grantPowerHud.toggle( member!, right! );
		} else if ( id === "guild-grant-prev" || id === "guild-grant-next" ) {
			grantPowerHud.scroll( id === "guild-grant-next" ? 1 : -1 );
		} else if ( id === "guild-grant-ok" ) {
			const grants = grantPowerHud.grants();
			if ( grants.length ) sendGameplay( { kind: "guild-permissions", grants } );
			grantPowerHud.close();
		} else if ( id === "guild-grant-cancel" ) grantPowerHud.close();
		else if ( id.startsWith( "guild-dialog:" ) ) {
			guildDialog = id.slice( 13 );
			socialSubject = view.gameplay?.social?.guild?.subject ?? "";
			socialContents = view.gameplay?.social?.guild?.contents ?? "";
			const member = view.gameplay?.social?.guild?.members.find( row => row.id === socialMember );
			if ( guildDialog === "title" ) socialName = member?.grant ?? "";
			if ( guildDialog === "role" ) socialAmount = String( member?.role ?? 0 );
			if ( guildDialog === "donate" ) socialAmount = "";
		} else if ( id === "guild-dialog-close" ) guildDialog = "";
		else if ( id.startsWith( "guild-role-choice:" ) ) {
			socialAmount = String( fortressGrantRole( Number( id.slice( 18 ) ) ) );
		} else if ( id === "guild-sort:126" ) guildNameMode = (guildNameMode + 1) % 3;
		else if ( id.startsWith( "guild-sort:" ) ) {
			const sort = Number( id.slice( 11 ) );
			guildDescending = guildSort === sort ? !guildDescending : false;
			guildSort = sort;
			socialPage = 0;
			guildMemberOffset = 0;
		} else if ( id.startsWith( "alchemy-count:" ) ) {
			alchemyQuantity = String( Math.max( 1, Number( alchemyQuantity ) + Number( id.slice( 14 ) ) ) );
		} else if ( id === "alchemy-all" ) {
			alchemyQuantity = String(
				alchemySlots.slice( 1 ).reduce(
					( n, slot ) => n + (view?.gameplay?.inventory.find( r => r.slot === slot )?.quantity ?? 0),
					0
				)
			);
			activate( "alchemy-start" );
		} else if ( id === "shop-trade" ) {
			if ( !shopDialog || !shopChoice || !view.gameplay ) return;
			const checkout = merchantCheckout( view.gameplay, shopChoice, shopQuantity );
			if ( !checkout ) return;
			closeShopDialog();
			if ( checkout.warning ) shopWarning = checkout.warning;
			if ( checkout.command ) sendGameplay( checkout.command );
		} else if ( id === "mount" && view.gameplay?.target ) {
			sendGameplay( { kind: "mount", gid: view.gameplay.target } );
		} else if ( id === "pickup" && view.gameplay?.target ) {
			sendGameplay( { kind: "pickup", gid: view.gameplay.target } );
		} else if ( id === "attack" && view.gameplay?.target ) {
			sendGameplay( { kind: "attack", gid: view.gameplay.target } );
		} else if ( id === "npc-caravan-hire" ) {
			// The NPC menu's hire row (npc-talk.ts) opens the hire window.
			sendGameplay( caravanHireOpenRequest() );
		} else if ( id === "self-target" && view.gameplay?.localGid ) {
			sendGameplay( { kind: "select", gid: view.gameplay.localGid } );
			requestRebirthPrompt( view.gameplay.localGid );
		} else if ( id === "target-structure-remove" ) {
			// 517750 asks before 517CA0 sends anything.
			const game = view.gameplay, target = view.entities.find( row => row.gid === game?.target );
			const action = target ? structureRemoveAction( target ) : 0, fortress = fortressStaffView().fortress;
			if ( target && action && fortress !== undefined ) {
				structureRemoval = {
					gid: target.gid,
					action,
					fortress,
					name: target.name,
					kind: fortressTargetKind( target )
				};
			}
		} else if ( id === "inventory-next" ) {
			// 59DF10 pages the bag alone: the 13 sockets hold no page.
			const bag = inventorySlots(
				0,
				0,
				view.gameplay?.inventorySlotCount ?? 0,
				view.gameplay?.equipmentSlotCount ?? 13,
				0
			);
			inventoryPage = Math.min( bag.pages - 1, inventoryPage + 1 );
		} else if ( id === "inventory-prev" ) inventoryPage = Math.max( 0, inventoryPage - 1 );
		else if ( id.startsWith( "inventory-page:" ) ) inventoryPage = Number( id.slice( 15 ) );
		else if ( id === "equipment-view" ) {
			avatarView = !avatarView;
			inventorySlot = -1;
			carriedItem = null;
		} else if ( id.startsWith( "avatar:" ) ) { if ( inventorySlot >= 13 ) moveAvatar( true, inventorySlot ); }
		else if ( id === "doll-left" ) dollYaw -= .1;
		else if ( id === "doll-right" ) dollYaw += .1;
		else if ( id === "doll-reset" ) dollYaw = .100000001;
		else if ( id === "server-next" ) serverPage++;
		else if ( id === "server-prev" ) serverPage = Math.max( 0, serverPage - 1 );
		dirty = true;
	}
	/*
	================
	optionOrigin
	================
	*/
	function optionOrigin(): UiRect {
		return windowPlacement.read( "window-drag:Option" ) ??
			[
				Math.max( 0, Math.floor( ((view?.width ?? 386) - 386) / 2 ) ),
				Math.max( 0, Math.floor( ((view?.height ?? 413) - 413) / 2 ) ),
				386,
				413
			];
	}
	return {
		/*
		================
		debugClockSeed

		The world-clock seed the sampler sees, with the console's time
		rows (690C40 ids 100-109) applied. Untouched while the clock runs
		live.
		================
		*/
		debugClockSeed(
			seed: import("@/engine/contracts/gameplay").WorldClockSeed | undefined,
			nowMs: number
		) {
			debugConsole.state.debugClock = debugClockNoteSeed( debugConsole.state.debugClock, seed, nowMs );
			return debugClockSeed( debugConsole.state.debugClock, seed, nowMs );
		},
		/*
		================
		mallPreview
		================
		*/
		mallPreview() {
			return itemMall.previewRequest();
		},
		/*
		================
		skinPreview

		The skin change window's body for the mannequin, or null.
		================
		*/
		skinPreview() {
			return panel === SKIN_PANEL ? skinHud.preview() : null;
		},
		/*
		================
		mallPreviewState
		================
		*/
		mallPreviewState( value: import("@/engine/contracts/item-mall").MallPreviewState ) {
			if ( itemMall.previewState( value ) ) dirty = true;
		},
		/*
		================
		runtimeError
		================
		*/
		runtimeError( message: string ) {
			hudMessages.append( "Client error: " + message, 0xffff7070 );
			dirty = true;
		},
		/*
		================
		resourceError
		================
		*/
		resourceError: () =>
			(worldShown ? null : resources.error()) ?? hud.error() ?? text.error() ?? guideResources.error() ??
				minimapResources.error() ?? null,
		/*
		================
		resourceFailure

		The facts behind resourceError for the incident report (#2559),
		in the same precedence. Demand images and the shared font keep
		path and attempt facts. An earlier HUD failure still owns its
		own message.
		================
		*/
		resourceFailure: () => (worldShown ? null : resources.failure()) ?? (hud.error() ? null : text.font.failure),
		/*
		================
		frontendArtReady

		The title has been rendered for this loading screen (its phase and
		generation) and every image the UI demands is resident: the screen
		behind the loading screen may show.
		================
		*/
		frontendArtReady( phase: string, generation: number ) {
			return title.rendered( phase, generation ) && resources.demandResident();
		},
		/*
		================
		entryReady

		Basic HUD and Help artwork must be decoded before releasing world entry.
		Visible-window demand remains independent of this stable baseline.
		================
		*/
		entryReady() {
			const main = hud.data(), guide = guideResources.data();
			return !!main && !!guide && resources.residentAll( main.warmPaths ) &&
				resources.residentAll( guide.warmPaths ) && !!minimapEntry && resources.residentAll( minimapEntry );
		},
		/*
		================
		stats
		================
		*/
		stats: () => ({
			...resources.stats(),
			layoutRetention: {
				chat: chatLayoutCache.stats(),
				status: statusLayoutCache.stats(),
				player: playerLayoutCache.stats(),
				bar: barLayoutCache.stats()
			},
			panel,
			windowMissing,
			windowReady: !([ "Academy Matching", "Game Guide", "Quests" ].includes( panel ) && !guideResources.data()),
			hudSettling: hud.settling(),
			error: diagnosticError
		}),
		/*
		================
		event
		================
		*/
		event( event: UiEvent ) {
			if ( disposed ) return;
			const flexible = gameWindows.movable();
			if ( gameWindows.input( event ) ) {
				dirty = true;
				return;
			}
			const accepts = ( prefix: string ) =>
				!flexible ||
				event.kind === "key" &&
					(event.code === "Escape" || event.code === "Enter" || event.code === "NumpadEnter") &&
					!gameWindows.covered( prefix ) ||
				"id" in event && typeof event.id === "string" && event.id.startsWith( prefix );
			// The Item Mall mannequin's drag and wheel (mall-doll.ts) only ever name
			// its region, which a dialog drawn over it hides from both.
			if ( mallDoll.event( event, controls ) ) {
				dirty = true;
				return;
			}
			if (
				event.kind === "scroll" && topmostControlAt( controls, event.x, event.y )?.id === "party-join-progress"
			) return;
			// An edit's normalized value (a clamped quantity, a filtered digit) can
			// equal the value already published, so value comparison would publish
			// nothing and the field would keep the raw keystrokes. Forget the last
			// product: the next step republishes and the bridge reconciles the field.
			if ( event.kind === "edit" ) {
				lastProduct = null;
				dirty = true;
			}
			// Ahead of every modal gate: an abandoned carry must always clear.
			if ( event.kind === "drag-cancel" ) {
				if ( carriedItem?.source === event.id ) carriedItem = null;
				if ( carriedShortcut?.id === event.id ) carriedShortcut = null;
				if ( carriedMacroSlot?.id === event.id ) carriedMacroSlot = null;
				// Port-only, not native: a cancelled Experimental drag (pointercancel,
				// blur) never reaches drag-end, so its travel would otherwise carry
				// into the next press and swallow that row's click.
				if ( panel === "Experimental" ) experimental.endDrag();
				dirty = true;
				return;
			}
			// Port-only, custom: while the player chooses skill bar keys, keys and slots are theirs.
			if ( quickbarKeysHud.event( event ) ) {
				dirty = true;
				return;
			}
			// The Collection Book's confirm (#4898) is modal: Escape cancels
			// the ask alone, never the window under it.
			if ( event.kind === "key" && event.code === "Escape" && prize.cancel() ) {
				dirty = true;
				return;
			}
			if ( collectionBook.state().ask && event.kind === "key" && event.code === "Escape" ) {
				collectionBook.dropAsk();
				dirty = true;
				return;
			}
			if ( itemMall.isOpen() ) {
				if (
					itemMall.problem() && event.kind === "key" && (event.code === "Escape" || event.code === "Enter")
				) {
					activate( "item-mall-error-close" );
					return;
				}
				if ( event.kind === "edit" && view?.gameplay?.itemMall ) {
					const state = itemMall.read( view.gameplay.itemMall );
					if ( event.id === "item-mall-search" ) {
						// The renewal field edits a draft its Search button applies;
						// the classic later rail searches as it is typed.
						if ( state.renewal ) itemMall.setSearchDraft( event.value );
						else itemMall.setSearch( event.value );
					}
					if ( event.id === "item-mall-point-value" && /^\d{0,10}$/.test( event.value ) ) {
						itemMall.editPointDraft( Number( event.value ), view.gameplay.itemMall );
					}
					if ( event.id === "item-mall-quantity" && /^\d{0,5}$/.test( event.value ) ) {
						itemMall.edit( Number( event.value ), state.points, view.gameplay.itemMall );
					}
					dirty = true;
					return;
				}

				// F10 shuts the mall it opened, as every window hotkey toggles; an
				// open question or point box is cancelled with the window.
				if ( event.kind === "key" && event.code === "F10" ) {
					activate( "item-mall-close" );
					return;
				}
				// Enter applies the renewal window's search draft, as its
				// Search button does.
				if ( event.kind === "key" && event.code === "Enter" && itemMall.read().renewal ) {
					activate( "item-mall-search-find" );
					return;
				}
				if ( event.kind === "key" && event.code === "Escape" ) {
					activate( itemMall.escapeAction() );
					return;
				}
				// Enter in the focused renewal search field reaches this gate as
				// the platform's submit, not as a key event (the key path above
				// only fires while the canvas holds the keys): it applies the
				// draft, as the Search button does (#4153).
				if (
					event.kind === "activate" && event.id === "submit" && focus === "item-mall-search" &&
					itemMall.read().renewal
				) {
					activate( "item-mall-search-find" );
					return;
				}
				if ( event.kind === "activate" && event.id.startsWith( "item-mall" ) ) {
					activate( event.id );
					return;
				}
				if (
					!flexible && (
						event.kind === "key" || event.kind === "activate" || event.kind === "double-activate" ||
						event.kind === "right-activate" || event.kind === "drag" || event.kind === "drag-end" ||
						event.kind === "world-select" || event.kind === "player-menu" || event.kind === "whisper-target"
					)
				) return;
			}
			if ( event.kind === "whisper-target" ) {
				const gid = event.gid;
				const entity = view?.entities.find( row => row.gid === gid && row.kind === "player" );
				if ( view?.session?.phase !== "world" || !entity ) return;
				event = { kind: "activate", id: "whisper-name:" + entity.name };
			}
			if ( event.kind === "world-select" ) {
				requestRebirthPrompt( event.gid );
				return;
			}
			if ( event.kind === "player-menu" ) {
				// Port-only, not native (v1.696 interface, #5118): select the clicked player and open its menu.
				// The default interface opens the same menu on its stationary
				// left click while the Experimental Player menu row is on (#3924).
				const gid = event.gid, entity = view?.entities.find( row => row.gid === gid && row.kind === "player" );
				if (
					(!skin.v1696() && !experimental.state().saved.playerMenuOnClick) || hudView.compact ||
					activeNoticeDialog || view?.session?.phase !== "world" ||
					!view.gameplay ||
					!entity || entity.gid === view.gameplay.localGid
				) return;
				sendGameplay( { kind: "select", gid: entity.gid } );
				targetMenuHud.open( entity.gid, event.x, event.y, view.gameplay.target ?? 0, uiNow );
				dirty = true;
				return;
			}
			// Both physical Enter keys are native VK_RETURN, including modal handlers.
			if ( event.kind === "key" && event.code === "NumpadEnter" ) event = { ...event, code: "Enter" };
			if ( activeNoticeDialog && view?.session?.phase === "world" ) {
				// An answered dialog (port-only) sends its button's chat command.
				const answers = activeNoticeDialog.answers;
				const answer = event.kind !== "activate" ?
					undefined :
					event.id === "notice-dialog-confirm" ?
					answers?.confirmChat ?? "" :
					event.id === "notice-dialog-cancel" && answers?.cancelLabel ?
					answers.cancelChat ?? "" :
					undefined;
				if ( answer !== undefined ) {
					if ( answer ) sendGameplay( { kind: "chat", channel: 1, text: answer } );
					activeNoticeDialog = undefined;
					noticeDialogPosition = null;
					dirty = true;
					return;
				}
				if ( event.kind === "drag" && event.id === "notice-dialog-drag" && noticeDialogFrame ) {
					noticeDialogPosition = [ noticeDialogFrame[0] + event.dx, noticeDialogFrame[1] + event.dy ];
					dirty = true;
					return;
				}
				// Kind 9 has no native Enter/Escape handler. Block underlying controls.
				if (
					!flexible && (
						event.kind === "key" || event.kind === "activate" || event.kind === "double-activate" ||
						event.kind === "right-activate" || event.kind === "scroll" || event.kind === "drag" ||
						event.kind === "drag-end" || event.kind === "edit"
					)
				) return;
			}
			if ( underBarHud.event( event ) ) {
				dirty = true;
				return;
			} // Port-only, not native (v1.696 interface, #5118): dismiss the later menu.
			if ( reverseScrollHud.reconcile( view ) ) dirty = true;
			// The reverse map's floor menu: Escape hides it before it leaves
			// the map, and pressing any other control (the map surface among
			// them) hides it, as the v1.188 map's button-up on any other spot
			// does. A press with no id is only a release or the pointer
			// leaving a control: moving onto the menu must not hide it.
			if ( reverseScrollHud.menu() !== null ) {
				if ( event.kind === "key" && event.code === "Escape" ) {
					// Only a menu on screen takes the key: one whose flag is panned
					// off the page closes quietly and Escape goes on to the map.
					const drawn = controls.some( control => control.id.startsWith( REVERSE_MAP_FLOOR ) );
					reverseScrollHud.closeMenu();
					dirty = true;
					if ( drawn ) return;
				}
				if (
					event.kind === "press" && event.id !== null && !event.id.startsWith( REVERSE_MAP_FLOOR ) &&
					!event.id.startsWith( REVERSE_MAP_POINT )
				) {
					reverseScrollHud.closeMenu();
					dirty = true;
				}
			}
			if (
				(!flexible || event.kind === "key" && event.code === "Escape") &&
				(reverseScrollHud.active() || reverseScrollHud.party() || reverseScrollHud.user()) &&
				controls.some( control => reverseScrollHud.ownsControl( control.id ) )
			) {
				const inBox = reverseScrollHud.active();
				const boxControl = reverseScrollHud.ownsControl;
				if ( event.kind === "key" && event.code === "Escape" ) {
					// Escape leaves a sub-window for the box, and the box for the world.
					if ( inBox ) reverseScrollHud.close();
					else reverseScrollHud.back();
					dirty = true;
				} else if ( event.kind === "activate" && boxControl( event.id ) ) {
					activate( event.id );
				} else if ( event.kind === "hover" || event.kind === "press" ) {
					// The pointer still reaches the box's own controls (their focus
					// art and the rows' hover color); nothing behind it lights up.
					const id = boxControl( event.id ) ? event.id : null;
					if ( event.kind === "hover" ) hover = id;
					else pressed = id;
					dirty = true;
				}
				// Message box 0x1E owns input until a destination or Cancel wins.
				return;
			}
			if ( (allBuyProgress && specialtyDealHud.state()?.dealing) && accepts( "specialty-allbuy-" ) ) {
				// 649150: Cancel on the progress box closes the deal window
				// (CIFWnd_CloseOwnedMessageBox), as a finished deal does.
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === "specialty-allbuy-cancel"
				) {
					allBuyProgress = false;
					specialtyDealHud.close();
					specialtyCombo = false;
					dirty = true;
					return;
				}
				if (
					event.kind === "key" || event.kind === "activate" || event.kind === "double-activate" ||
					event.kind === "right-activate" || event.kind === "scroll" || event.kind === "drag" ||
					event.kind === "drag-end" || event.kind === "edit"
				) return;
			}
			if ( storageTakeAllHud.modalInput( event, composing, view?.gameplay, sendGameplay ) ) {
				dirty = true;
				return;
			}
			const petModalPrefix = petBagHud.modalPrefix();
			if ( petModalPrefix && accepts( petModalPrefix ) ) {
				const petModal = petBagHud.handleModalInput( event, composing );
				if ( petModal.kind === "pet-sell" ) {
					sendGameplay( { kind: "pet-bag-action", action: "sell", gid: petModal.gid } );
					dirty = true;
					return;
				}
				if ( petModal.kind !== "pass" ) {
					if ( petModal.kind === "dirty" ) dirty = true;
					return;
				}
			}
			if (
				shopWarning &&
				(shopWarning.purchase || accepts( "shop-warning-" ) || shopWarning.retire && event.kind === "key")
			) {
				const pending = shopWarning, action = warningInput( pending, event, composing );
				if ( action === "pass" ) return;
				dirty = true;
				if ( action === "consume" ) return;
				shopWarning = null;
				if ( action === "cancel" ) return;
				if ( pending.purchase ) {
					if ( pending.purchase.cargo ) confirmSpecialtyDeal( pending );
					else if ( view?.gameplay && purchaseCurrent( pending, view.gameplay, pending.quantity! ) ) {
						sendGameplay( merchantCommand( pending.selection, pending.quantity! ) );
					}
					return;
				}
				const game = view?.gameplay,
					item = merchantRows( game ).find( i =>
						pending.selection.kind === "sell" && i.slot === pending.selection.slot
					);
				if (
					!game || !item || game.inventoryPending || game.target !== pending.selection.npc ||
					!warningMatches( pending, game.shop, item )
				) return;
				if ( pending.disposal ) {
					sendGameplay( merchantCommand( pending.selection, pending.quantity!, pending.disposal ) );
				} else openShopSale( item, pending.quick, true );
				return;
			}
			if ( (recallConfirm !== null) && accepts( "recall-" ) ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === "recall-cancel"
				) {
					recallConfirm = null;
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === "recall-confirm"
				) {
					const gid = recallConfirm;
					recallConfirm = null;
					dirty = true;
					const g = view?.gameplay;
					if (
						view?.session?.phase === "world" && g?.npcConversation?.phase === "menu" &&
						g.npcConversation.gid === gid && g.target === gid && ((g.targetCapabilities ?? 0) & 0x40)
					) sendGameplay( { kind: "recall-appoint", gid } );
					return;
				}
				if ( event.kind !== "hover" ) return;
			}
			if ( (fortressProductionHud.question() !== null) && accepts( "fortress-production-" ) ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === "fortress-production-no"
				) {
					fortressProductionHud.takeQuestion();
					dirty = true;
					return;
				}
				if ( event.kind === "edit" && event.id === FORTRESS_PRODUCTION_COUNT ) {
					fortressProductionHud.edit( event.value );
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === "fortress-production-yes"
				) {
					// The make box starts the order; the cancel box's confirm reaches
					// CIFFortressMakeItemWnd_OnCancelMsgBox (656480).
					const asked = fortressProductionHud.takeQuestion();
					dirty = true;
					if ( asked?.kind === "make" && Number( asked.count ) > 0 ) {
						sendFortressProduction( FORTRESS_PRODUCTION_START, {
							reference: asked.item.refObjId,
							count: Number( asked.count )
						} );
					} else if ( asked?.kind === "cancel" ) {
						sendFortressProduction( FORTRESS_PRODUCTION_CANCEL, { reference: asked.order.refObjId } );
					}
					return;
				}
				if ( event.kind === "activate" ) return;
			}
			if ( (fortressMapHud.question() !== null) && accepts( "fortress-map-" ) ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === "fortress-map-no"
				) {
					fortressMapHud.takeQuestion();
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === "fortress-map-yes"
				) {
					// CIFFortressMap_OnConfirmMsgBox (65CD80): kinds 0x27..0x29 send the
					// staged action (0x0B for construction and upgrade, 0x0C for repair).
					const asked = fortressMapHud.takeQuestion(), gid = fortressMapHud.npc();
					dirty = true;
					if ( !asked || gid === null || view?.session?.phase !== "world" ) return;
					if ( view.gameplay?.target !== gid ) return;
					sendGameplay( {
						kind: "fortress-structure",
						gid,
						fortress: fortressMapHud.fortress(),
						action: asked.kind === "repair" ? FORTRESS_STRUCTURE_REPAIR : FORTRESS_STRUCTURE_UPGRADE,
						zone: asked.zone,
						type: asked.kind === "repair" ? undefined : asked.type
					} );
					return;
				}
				if ( event.kind === "activate" ) return;
			}
			if ( fortressMapHud.popup() !== null && event.kind === "key" && event.code === "Escape" ) {
				fortressMapHud.takeType( false );
				dirty = true;
				return;
			}
			if ( (fortressTaxHud.question() !== null) && accepts( "fortress-tax-" ) ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === "fortress-tax-no"
				) {
					fortressTaxHud.takeQuestion();
					dirty = true;
					return;
				}
				if ( event.kind === "edit" && event.id === FORTRESS_TAX_AMOUNT ) {
					fortressTaxHud.edit( event.value );
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === "fortress-tax-yes"
				) {
					// CIFTaxManagement_OnMsgBoxResult (664CE0).
					const asked = fortressTaxHud.takeQuestion(),
						gid = fortressTaxHud.npc(),
						context = fortressTaxHud.context();
					dirty = true;
					if ( !asked || gid === null || !context || view?.session?.phase !== "world" ) return;
					if ( view.gameplay?.target !== gid ) return;
					if ( asked.kind === "rate" ) {
						// An unchanged ratio is refused here, never sent.
						if ( asked.from === asked.to ) {
							hudMessages.append( hudCopy( "UIIT_MSG_FORT_MANAGER_TAX_ERROR_03" ) );
						} else {sendGameplay( {
								kind: "fortress-tax-rate",
								gid,
								fortress: context.fortress,
								rate: asked.to
							} );}
					} else if ( asked.amount ) {
						sendGameplay( {
							kind: "fortress-tax-collect",
							gid,
							fortress: context.fortress,
							gold: asked.amount
						} );
					}
					return;
				}
				if ( event.kind === "activate" ) return;
			}
			// Port-only (#5341): the introduction edit prompt's answers.
			if ( (fortressIntroHud.draft() !== null) && accepts( "fortress-intro-" ) ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === "fortress-intro-no"
				) {
					fortressIntroHud.cancelEdit();
					dirty = true;
					return;
				}
				if ( event.kind === "edit" && event.id === FORTRESS_INTRO_TEXT ) {
					fortressIntroHud.edit( event.value );
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === "fortress-intro-yes"
				) {
					const text = fortressIntroHud.takeEdit(),
						gid = fortressIntroHud.npc();
					dirty = true;
					if ( text === null || gid === null || view?.session?.phase !== "world" ) return;
					if ( view.gameplay?.target !== gid ) return;
					sendGameplay( {
						kind: "fortress-intro-set",
						gid,
						fortress: fortressIntroHud.fortress(),
						text
					} );
					return;
				}
				if ( event.kind === "activate" ) return;
			}
			if ( (fortressStaffHud.question() !== null) && accepts( "fortress-staff-" ) ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === "fortress-staff-no"
				) {
					fortressStaffHud.takeQuestion();
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === "fortress-staff-yes"
				) {
					const asked = fortressStaffHud.takeQuestion(), staff = fortressStaffView();
					dirty = true;
					if (
						asked && staff.holder && staff.commander && !(staff.flags & asked.flag) &&
						view?.session?.phase === "world" && view.gameplay?.npcConversation?.phase === "menu" &&
						view.gameplay.npcConversation.gid === asked.gid && view.gameplay.target === asked.gid
					) sendGameplay( { kind: "fortress-staff", ...asked } );
					return;
				}
				if ( event.kind !== "hover" ) return;
			}
			if ( (fortressWarHud.question() !== null) && accepts( "fortress-war-" ) ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === "fortress-war-no"
				) {
					fortressWarHud.takeQuestion();
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === "fortress-war-yes"
				) {
					const asked = fortressWarHud.takeQuestion(), npc = fortressWarHud.npc();
					dirty = true;
					if ( asked && npc !== null && view?.session?.phase === "world" ) {
						sendGameplay( {
							kind: "fortress-war-apply",
							gid: npc,
							fortress: asked.fortress,
							...fortressWarRequest( asked.question )
						} );
					}
					return;
				}
				if ( event.kind !== "hover" ) return;
			}
			if (
				(guildManagerHud.question() || guildManagerHud.field() || guildManagerHud.vote()) &&
				(accepts( "guild-manager-" ) || accepts( "guild-election-" ) || event.kind === "scroll")
			) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === "guild-manager-no"
				) {
					// A declined claim box drops the quote (5D4050's No).
					if ( guildManagerHud.takeQuestion()?.kind === "compensation" ) {
						sendGameplay( { kind: "compensation-dismiss" } );
					}
					guildManagerHud.reset();
					dirty = true;
					return;
				}
				if ( guildManagerHud.field() && event.kind === "edit" && event.id === "guild-manager-text" ) {
					guildManagerHud.type( event.value );
					dirty = true;
					return;
				}
				const election = guildManagerHud.vote();
				if ( election ) {
					const candidates = view?.gameplay?.social?.guild?.votes?.find( v =>
						v.id === election.id
					)?.candidates ?? [];
					if ( event.kind === "activate" && event.id.startsWith( "guild-election-pick:" ) ) {
						guildManagerHud.pickCandidate( Number( event.id.slice( 20 ) ) );
						dirty = true;
						return;
					}
					if (
						event.kind === "scroll" ||
						event.kind === "activate" &&
							[ "guild-election-up", "guild-election-down" ].includes( event.id ) ||
						event.kind === "drag" && event.id === "guild-election-thumb"
					) {
						const delta = event.kind === "scroll" ?
							Math.sign( event.delta ) :
							event.kind === "drag" ?
							event.dy * Math.max( 0, candidates.length - 7 ) / 116 :
							event.id.endsWith( "-up" ) ?
							-1 :
							1;
						guildManagerHud.electionPosition( candidates.length, delta );
						dirty = true;
						return;
					}
				}
				if ( guildManagerHud.field()?.kind === "master-leave" && !guildManagerHud.field()?.confirmed ) {
					const members = view?.gameplay?.social?.guild?.members.filter( m => m.grade !== 0 ) ?? [];
					if ( event.kind === "activate" && event.id.startsWith( "guild-transfer-member:" ) ) {
						const member = members.find( m => m.id === Number( event.id.slice( 22 ) ) );
						if ( member ) guildManagerHud.selectTransfer( member.id, member.name );
						dirty = true;
						return;
					}
					if (
						event.kind === "scroll" ||
						event.kind === "activate" &&
							[ "guild-transfer-up", "guild-transfer-down" ].includes( event.id ) ||
						event.kind === "drag" && event.id === "guild-transfer-thumb"
					) {
						const delta = event.kind === "scroll" ?
							Math.sign( event.delta ) :
							event.kind === "drag" ?
							event.dy * Math.max( 0, members.length - 7 ) / 116 :
							event.id.endsWith( "-up" ) ?
							-1 :
							1;
						guildManagerHud.transferPosition( members.length, delta );
						dirty = true;
						return;
					}
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === "guild-manager-yes"
				) {
					dirty = true;
					const election = guildManagerHud.vote();
					if ( election ) {
						// 5EFF00 sends the ticked candidate's option as the 0x7330 ballot;
						// with none ticked the window stays open.
						if ( election.option === null || view?.session?.phase !== "world" ) return;
						sendGameplay( {
							kind: "guild-vote",
							gid: election.npc,
							vote: election.id,
							option: election.option
						} );
						guildManagerHud.reset();
						return;
					}
					if ( view?.session?.phase !== "world" ) return;
					const asked = guildManagerHud.takeQuestion();
					if ( asked ) {
						if ( asked.kind === "level-up" ) sendGameplay( { kind: "guild-level-up", gid: asked.npc } );
						else if ( asked.kind === "dissolve" ) {
							sendGameplay( { kind: "guild-dissolve", gid: asked.npc } );
						} else if ( asked.kind === "secede" ) sendGameplay( { kind: "guild-leave", gid: asked.npc } );
						else if ( asked.kind === "release" ) sendGameplay( { kind: "guild-release", gid: asked.npc } );
						else if ( asked.kind === "create-name" ) {
							// 6971B0 case 0xE: box 0x11's Yes raises box 0x12, the cost.
							guildManagerHud.ask( "create-cost", asked.npc, 0, asked.text );
						} else if ( asked.kind === "create-cost" ) {
							// Case 0xF: 700590 checks the character-name column, then 0x7663.
							const rules = hud.data()?.nameRules;
							const refusal = rules ? guildCreateSendRefusal( asked.text ?? "", rules ) : null;
							if ( refusal ) sendGameplay( { kind: "local-notice", notice: refusal } );
							else if ( rules ) {
								sendGameplay( { kind: "guild-create", gid: asked.npc, name: asked.text ?? "" } );
							}
						} else {
							sendGameplay( { kind: "guild-compensation-claim", gid: asked.npc } );
							sendGameplay( { kind: "compensation-dismiss" } );
						}
						return;
					}
					const entry = guildManagerHud.field();
					if ( entry?.kind === "create" ) {
						// 5D3D10: the name under the guild-name filter, then box 0x11's
						// question; the box stays open only for a bad length.
						const rules = hud.data()?.guildNameRules;
						if ( !rules ) return;
						const check = guildCreateNameCheck( entry.text, rules );
						if ( check.notice ) sendGameplay( { kind: "local-notice", notice: check.notice } );
						if ( !check.keepOpen ) guildManagerHud.takeField();
						if ( check.ask ) guildManagerHud.ask( "create-name", entry.npc, 0, entry.text );
					} else if ( entry?.member ) {
						// 5F1D60 opens 5D3EB0's named confirmation before sending.
						const guild = view.gameplay?.social?.guild;
						if ( guildTransferTargetMissing( guild ?? null, entry.member ) ) {
							// 5D3EB0: the named successor is not in the roster;
							// the line prints and nothing is sent.
							sendGameplay( {
								kind: "local-notice",
								notice: { key: "UIIT_MSG_MLEAVEERR_USERNOTEXIST", value: 0, nativeType: 0 }
							} );
							return;
						}
						const member = guild?.members.find( m => m.id === entry.member );
						const master = guildSelf( view.gameplay?.social )?.grade === 0;
						if ( member && member.grade !== 0 && master ) {
							if ( !entry.confirmed ) {
								const refusal = guildTransferRefusal( view.gameplay?.fortress, guild?.name ?? "" );
								if ( refusal ) {
									hudMessages.append( hudCopy( refusal ) );
									return;
								}
								guildManagerHud.confirmTransfer();
								return;
							}
							guildManagerHud.takeField();
							sendGameplay( { kind: "guild-master-leave", gid: entry.npc, id: member.id } );
						}
					}
					return;
				}
				if ( event.kind === "activate" ) return;
			}
			if ( (jobHud.confirm() !== null) && accepts( "job-confirm-" ) ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === "job-confirm-no"
				) {
					jobHud.takeConfirm();
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === "job-confirm-yes"
				) {
					const asked = jobHud.takeConfirm();
					dirty = true;
					if ( asked && view?.session?.phase === "world" ) {
						sendGameplay(
							asked.kind === "join" ?
								{ kind: "job-join", gid: asked.npc, job: asked.job } :
								asked.kind === "withdraw" ?
								{ kind: "job-withdraw", gid: asked.npc } :
								{ kind: "academy-open" }
						);
					}
					return;
				}
				if ( event.kind !== "hover" ) return;
			}
			if (
				(view?.gameplay?.academy?.joinRequest && academyHud.currentConfirm() === null) &&
				accepts( "academy-join-answer:" )
			) {
				// The master's join box is modal: Enter or Yes accepts, Escape
				// or No refuses (6971B0 case 0xB).
				const accept = event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === ACADEMY_JOIN_YES;
				const refuse = event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === ACADEMY_JOIN_NO;
				if ( accept || refuse ) {
					sendGameplay( { kind: "academy-join-answer", accept } );
					dirty = true;
					return;
				}
				if ( event.kind !== "hover" ) return;
			}
			if ( (academyHud.currentConfirm() !== null) && accepts( "academy-confirm-" ) ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === "academy-confirm-no"
				) {
					academyHud.cancelConfirm();
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === "academy-confirm-yes"
				) {
					const command = academyHud.takeConfirm();
					dirty = true;
					if ( command && view?.session?.phase === "world" ) sendGameplay( command );
					return;
				}
				if ( event.kind !== "hover" ) return;
			}
			if ( (academyHud.judge() !== null) && accepts( "academy-judge-" ) ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" &&
						(event.id === "academy-judge-cancel" || event.id === "academy-judge-close")
				) {
					academyHud.closeJudge();
					dirty = true;
					return;
				}
				if ( event.kind === "activate" && event.id.startsWith( "academy-judge-select:" ) ) {
					academyHud.selectJudge( Number( event.id.slice( 21 ) ) );
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === "academy-judge-confirm"
				) {
					const command = academyHud.takeJudge();
					dirty = true;
					if ( command && view?.session?.phase === "world" ) sendGameplay( command );
					return;
				}
				if ( event.kind !== "hover" ) return;
			}
			const specialtyDeal = specialtyDealHud.state();
			if ( (specialtyDeal !== null) && accepts( "specialty-deal-" ) ) {
				// CIFSpecialtyDeal: Esc or the frame's close leaves it unless a deal
				// is running; Enter in the count edit confirms like OK (control 40).
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === "specialty-deal-close"
				) {
					if ( !specialtyDeal.dealing ) specialtyDealHud.close();
					specialtyCombo = false;
					focus = null;
					dirty = true;
					return;
				}
				if ( event.kind === "edit" && event.id === SPECIALTY_DEAL_COUNT ) {
					specialtyDealHud.type( event.value, specialtyLimit( view?.gameplay ) );
					dirty = true;
					return;
				}
				if ( event.kind === "activate" && event.id === "specialty-deal-scale" ) {
					if ( specialtyDeal.mode === "buy" && !specialtyDeal.dealing ) specialtyCombo = !specialtyCombo;
					dirty = true;
					return;
				}
				if ( event.kind === "activate" && event.id.startsWith( "specialty-deal-row:" ) ) {
					pickSpecialtyScale( Number( event.id.slice( 19 ) ) );
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing && focus === SPECIALTY_DEAL_COUNT ||
					event.kind === "activate" && event.id === "specialty-deal-ok"
				) {
					confirmSpecialtyDeal();
					dirty = true;
					return;
				}
			}
			const wholeChat = globalChatHud.state();
			if ( (wholeChat !== null) && accepts( "wholechat-" ) ) {
				// CIFWholeChat_OnKey (6D2290): Enter sends, Esc closes.
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && (event.id === "wholechat-exit" || event.id === "wholechat-close")
				) {
					globalChatHud.close();
					focus = null;
					dirty = true;
					return;
				}
				if ( event.kind === "edit" && event.id === GLOBAL_CHAT_TEXT ) {
					globalChatHud.type( chatLinkHud.edited( GLOBAL_CHAT_TEXT, wholeChat.text, event.value ) );
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing && focus === GLOBAL_CHAT_TEXT ||
					event.kind === "activate" && event.id === "wholechat-use"
				) {
					sendGlobalChat( wholeChat.slot, wholeChat.text );
					dirty = true;
					return;
				}
			}
			const renameWindow = renameHud.state();
			if ( (renameWindow !== null) && accepts( "rename-" ) ) {
				// The name-change window (#1689): Enter uses, Esc closes.
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && (event.id === "rename-exit" || event.id === "rename-close")
				) {
					renameHud.close();
					focus = null;
					dirty = true;
					return;
				}
				if ( event.kind === "edit" && event.id === RENAME_TEXT ) {
					renameHud.type( event.value );
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing && focus === RENAME_TEXT ||
					event.kind === "activate" && event.id === "rename-use"
				) {
					sendRenameUse( renameWindow.slot, renameWindow.text );
					dirty = true;
					return;
				}
			}
			const aliasWindow = jobHud.alias();
			if ( (aliasWindow !== null && aliasWindow.confirming) && accepts( "job-alias-" ) ) {
				// 645BA0: Yes sends the checked name (mode 1) and closes the window;
				// either answer closes the box.
				const yes = event.kind === "activate" && event.id === "job-alias-yes";
				if (
					yes || event.kind === "activate" && event.id === "job-alias-no" ||
					event.kind === "key" && event.code === "Escape"
				) {
					const sent = jobHud.answerAliasConfirm( yes );
					if ( sent && view?.session?.phase === "world" ) {
						sendGameplay( { kind: "job-alias", gid: sent.npc, mode: JOB_ALIAS_CREATE, alias: sent.alias } );
					}
					dirty = true;
					return;
				}
				if ( event.kind === "activate" ) return;
			} else if ( (aliasWindow !== null) && accepts( "job-alias-" ) ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && (event.id === "job-alias-cancel" || event.id === "job-alias-close")
				) {
					jobHud.closeAlias();
					dirty = true;
					return;
				}
				if ( event.kind === "edit" && event.id === "job-alias-text" ) {
					jobHud.typeAlias( event.value );
					dirty = true;
					return;
				}
				if ( event.kind === "activate" && event.id === "job-alias-check" ) {
					// 6461C0 asks whether the name is free (mode 0).
					const rules = hud.data()?.nameRules;
					if ( !rules ) return;
					const check = jobAliasCheck( aliasWindow.text, aliasWindow.checked, rules );
					if ( check.notice ) hudMessages.append( hudCopy( check.notice.key ) );
					if ( check.send && view?.session?.phase === "world" ) {
						sendGameplay( {
							kind: "job-alias",
							gid: aliasWindow.npc,
							mode: JOB_ALIAS_CHECK,
							alias: aliasWindow.text
						} );
					}
					dirty = true;
					return;
				}
				if ( event.kind === "activate" && event.id === "job-alias-ok" ) {
					// 646810 -> 646470: the create or modify confirm, for a checked name.
					jobHud.openAliasConfirm();
					dirty = true;
					return;
				}
				// Inferred: the window opens from the NPC talk, which holds input until
				// the talk ends, so other controls wait as they did behind the old box.
				if ( event.kind === "activate" ) return;
			}
			if ( (repairHud.confirmCost() !== null) && accepts( "repair-all-" ) ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === "repair-all-cancel"
				) {
					repairHud.takeConfirm();
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === "repair-all-confirm"
				) {
					repairHud.takeConfirm();
					dirty = true;
					if ( view?.session?.phase === "world" ) sendGameplay( { kind: "shop-repair", mode: 2, slot: 0 } );
					return;
				}
				if ( event.kind !== "hover" ) return;
			}
			if ( (cosHud.targetUseBox() === "weapon-switch") && accepts( "weapon-switch-" ) ) {
				// Port-only: the weapon switch box asks the race, then the
				// kind; its refuse button is Cancel on the race step and Back
				// on the kind step. Escape ends the use; Enter picks nothing.
				if ( event.kind === "activate" && event.id === "weapon-switch-cancel" ) {
					if ( !cosHud.backWeaponRace() ) cosHud.takeTargetUse();
					dirty = true;
					return;
				}
				if ( event.kind === "key" && event.code === "Escape" ) {
					cosHud.takeTargetUse();
					dirty = true;
					return;
				}
				if ( event.kind === "activate" && event.id.startsWith( WEAPON_SWITCH_RACE_PREFIX ) ) {
					cosHud.chooseWeaponRace( Number( event.id.slice( WEAPON_SWITCH_RACE_PREFIX.length ) ) );
					dirty = true;
					return;
				}
				if ( event.kind === "activate" && event.id.startsWith( WEAPON_SWITCH_KIND_PREFIX ) ) {
					const command = cosHud.chooseWeaponKind(
						Number( event.id.slice( WEAPON_SWITCH_KIND_PREFIX.length ) )
					);
					if ( command && view?.session?.phase === "world" && !view.gameplay?.inventoryPending ) {
						sendGameplay( command );
					}
					dirty = true;
					return;
				}
				if ( event.kind !== "hover" ) return;
			}
			if ( (cosHud.targetUse() !== null) && accepts( cosHud.targetUseBox() + "-" ) ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === cosHud.targetUseBox() + "-cancel"
				) {
					cosHud.takeTargetUse();
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === cosHud.targetUseBox() + "-confirm"
				) {
					const command = cosHud.takeTargetUse();
					if ( command && view?.session?.phase === "world" && !view.gameplay?.inventoryPending ) {
						sendGameplay( command );
					}
					dirty = true;
					return;
				}
				if ( event.kind !== "hover" ) return;
			}
			if ( (mallUse.pending() !== null) && accepts( "mall-use-" ) ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === "mall-use-cancel"
				) {
					mallUse.dismiss();
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === "mall-use-confirm"
				) {
					const slot = mallUse.take();
					dirty = true;
					if ( slot !== null && view?.session?.phase === "world" && !view.gameplay?.inventoryPending ) {
						// The confirmed use is the plain shape sendGameplay asks
						// about, so it goes through the door underneath it.
						commands( { kind: "gameplay", command: { kind: "item-use", slot } } );
					}
					return;
				}
				if ( event.kind !== "hover" ) return;
			}
			if ( (magicCubeHud.pending() !== null) && accepts( "magic-cube-use-" ) ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === "magic-cube-use-cancel"
				) {
					magicCubeHud.dismiss();
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === "magic-cube-use-confirm"
				) {
					magicCubeHud.take( view?.gameplay?.inventory ?? [] );
					if ( panel !== "Inventory" ) setPanel( "Inventory" );
					dirty = true;
					return;
				}
				if ( event.kind !== "hover" ) return;
			}
			if (
				event.kind === "activate" && event.id === "magic-cube-close" ||
				event.kind === "key" && event.code === "Escape" && magicCubeHud.cubeSlot() !== null &&
					magicCubeHud.pending() === null
			) {
				magicCubeHud.close();
				dirty = true;
				return;
			}
			if ( accepts( "fellow-" ) && fellowLoadoutHud.input( event, controls, view?.gameplay, sendGameplay ) ) {
				dirty = true;
				return;
			}
			if ( cosHud.itemTargetCursor() !== null ) {
				if ( event.kind === "right-activate" || event.kind === "key" && event.code === "Escape" ) {
					cosHud.takeTargetUse();
					dirty = true;
					return;
				}
				if ( event.kind === "activate" && event.id.startsWith( "slot:" ) ) {
					if ( controls.some( c => c.id === event.id && !c.disabled ) ) {
						const direct = fellowLoadoutHud.skipsUseConfirm( cosHud.itemTargetSource() );
						cosHud.chooseItemTarget(
							view?.gameplay?.inventory.find( item => item.slot === Number( event.id.slice( 5 ) ) )
						);
						const command = direct ? cosHud.takeTargetUse() : null;
						if ( command ) sendGameplay( command );
						dirty = true;
					}
					return;
				}
				if ( event.kind === "activate" && event.id.startsWith( "avatar:" ) ) {
					// The armed cursor aimed at the avatar window: the
					// bag-target path never sees it. The extension gear on
					// the worn Spirit is refused here and the cursor comes
					// down, as a serviced target use does; any other armed
					// click on an avatar keeps the fall-through below.
					const source = cosHud.itemTargetSource(),
						worn = view?.gameplay?.avatarInventory?.find( row =>
							avatarSocket( row.typeFlags ) === Number( event.id.slice( 7 ) )
						);
					if ( source && worn && spiritExtensionWornNotice( source.typeFlags, worn.typeFlags ) !== null ) {
						hudMessages.append(
							hudCopy( "UIIT_MSG_NASRUN_WEAR_EXTENSION_ITEM_NOT_USE" ),
							0xffff7070
						);
						cosHud.takeTargetUse();
						dirty = true;
						return;
					}
				}
				if (
					event.kind === "drag" || event.kind === "drag-end" || event.kind === "double-activate"
				) return;
			}
			if ( repairHud.armed() ) {
				// 564046 checks the cursor mode before right-button item use.
				if ( event.kind === "right-activate" || event.kind === "key" && event.code === "Escape" ) {
					repairHud.disarm();
					dirty = true;
					return;
				}
				// 5672D1..5672DD branches on cursor mode before CTRL/SHIFT/ALT or pickup.
				if ( event.kind === "activate" && event.id.startsWith( "slot:" ) ) {
					if ( controls.some( c => c.id === event.id && !c.disabled ) ) activate( event.id );
					return;
				}
				if (
					(event.kind === "drag" || event.kind === "drag-end" || event.kind === "double-activate") &&
					ITEM_SLOT_PREFIXES.some( prefix => event.id.startsWith( prefix ) )
				) return;
			}
			if ( structureRemoval && accepts( "structure-remove-" ) ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === "structure-remove-cancel"
				) {
					structureRemoval = null;
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === "structure-remove-confirm"
				) {
					// 517CA0 on OK: {target, 0x16 or 0x17, fortress}.
					const { gid, action, fortress } = structureRemoval;
					structureRemoval = null;
					dirty = true;
					if ( view?.session?.phase === "world" ) {
						sendGameplay( { kind: "fortress-dismantle", gid, action, fortress } );
					}
					return;
				}
				if ( event.kind !== "hover" ) return;
			}
			if ( (cosHud.saleAsk() !== null) && accepts( "cos-sale-" ) ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === "cos-sale-cancel"
				) {
					cosHud.takeSale();
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === "cos-sale-trade"
				) {
					// 6A9F30 result 1 -> 6A9E30: the sale request names the store NPC.
					const ask = cosHud.takeSale();
					dirty = true;
					if ( ask && view?.session?.phase === "world" ) sendGameplay( { kind: "cos-sell", npc: ask.npc } );
					return;
				}
				if ( event.kind !== "hover" ) return;
			}
			if ( (cosHud.cleanConfirm() !== null) && accepts( "cos-clean-" ) ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === "cos-clean-cancel"
				) {
					cosHud.takeClean();
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === "cos-clean-confirm"
				) {
					// CGInterface_OnMsgBoxResult case 0xA sends 0x7618 on OK.
					const gid = cosHud.takeClean();
					dirty = true;
					if ( gid !== null && view?.session?.phase === "world" ) sendGameplay( { kind: "cos-clean", gid } );
					return;
				}
				if ( event.kind !== "hover" ) return;
			}
			// Map teleport: confirmation modal, then the GM warp.
			const teleportTarget = mapTeleport.pending();
			if ( teleportTarget && accepts( "map-teleport-" ) ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === "map-teleport-cancel"
				) {
					mapTeleport.clear();
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === "map-teleport-confirm"
				) {
					if ( teleportTarget.reversePoint !== undefined ) {
						// A busy bag holds the reverse answer: the confirmation
						// stays until the use is sent or the choice is really gone.
						const command = reverseScrollHud.choosePoint( teleportTarget.reversePoint, view );
						if ( command ) {
							mapTeleport.clear();
							dirty = true;
							sendGameplay( command );
							setPanel( "" );
						} else if ( !reverseScrollHud.mapping() ) {
							mapTeleport.clear();
							dirty = true;
						}
						return;
					}
					if ( teleportTarget.jobWar ) {
						// Job war: the server checks the job suit.
						mapTeleport.clear();
						dirty = true;
						if ( view?.session?.phase === "world" ) sendGameplay( { kind: "jobwar-teleport" } );
						setPanel( "" );
						return;
					}
					mapTeleport.clear();
					dirty = true;
					if ( view?.session?.phase === "world" && view.gameplay?.eligibility?.gm ) {
						sendGameplay( { kind: "gm-command", line: mapTeleport.command( teleportTarget ) } );
					}
					return;
				}
				if ( event.kind !== "hover" ) return;
			}
			if (
				event.kind === "region-double" &&
				mapHud.surface( event.id ) &&
				view?.session?.phase === "world" && view.gameplay?.eligibility?.gm
			) {
				if ( mapTeleport.pick( event.x, event.y ) ) dirty = true;
				return;
			}
			if ( buffDismiss && accepts( "buff-dismiss-" ) ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === "buff-dismiss-cancel"
				) {
					buffDismiss = null;
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === "buff-dismiss-confirm"
				) {
					const pending = buffDismiss;
					buffDismiss = null;
					dirty = true;
					if (
						view?.session?.phase === "world" &&
						view.gameplay?.buffSlots?.some( s =>
							s.state !== "departing" && !s.secondary && s.effect.gid === view!.gameplay!.localGid &&
							s.effect.skill === pending.skillId && s.effect.token === pending.instance
						)
					) sendGameplay( { kind: "effect-cancel", skillId: pending.skillId, token: 0 } );
					return;
				}
				if (
					event.kind === "key" || event.kind === "activate" || event.kind === "double-activate" ||
					event.kind === "right-activate" || event.kind === "scroll" || event.kind === "drag" ||
					event.kind === "drag-end" || event.kind === "edit"
				) return;
			}
			if ( academyBuffPass && accepts( "academy-buff-pass-" ) ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === "academy-buff-pass-cancel"
				) {
					academyBuffPass = false;
					dirty = true;
					return;
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === "academy-buff-pass-confirm"
				) {
					academyBuffPass = false;
					dirty = true;
					if ( view?.session?.phase === "world" && view.gameplay?.academy?.savedBuff ) {
						sendGameplay( { kind: "academy-pass-buff" } );
					}
					return;
				}
				if (
					event.kind === "key" || event.kind === "activate" || event.kind === "double-activate" ||
					event.kind === "right-activate" || event.kind === "scroll" || event.kind === "drag" ||
					event.kind === "drag-end" || event.kind === "edit"
				) return;
			}

			if ( groundDrop && accepts( "ground-drop-" ) ) {
				if ( event.kind === "key" ) {
					if ( event.code === "Escape" ) activate( "ground-drop-cancel" );
					else if ( event.code === "Enter" && !composing ) activate( "ground-drop-confirm" );
					return;
				}
				if (
					event.kind === "scroll" || event.kind === "drag" || event.kind === "drag-end" ||
					event.kind === "double-activate" || event.kind === "edit"
				) return;
				if ( "id" in event && event.id !== null && !event.id.startsWith( "ground-drop-" ) ) return;
			}
			if ( event.kind === "drag" && !controls.some( c => c.id === event.id && c.draggable && !c.disabled ) ) {
				return;
			}
			if ( event.kind === "chat-blocks" ) {
				blockList.load( event.value );
				dirty = true;
				return;
			}
			const inFront = ( prefix: string ) => gameWindows.inFront( controls, prefix );
			if (
				(accepts( "party-form-" ) || accepts( "party-answer:" )) &&
				partyForm.modalInput( event, composing, inFront )
			) {
				dirty = true;
				return;
			}
			if ( accepts( "academy-form-" ) && academyForm.modalInput( event, composing, inFront ) ) {
				dirty = true;
				return;
			}
			if ( (shopDialog && panel === "Shop") && accepts( "shop-" ) ) {
				if (
					event.kind === "edit" && event.id === "shop-quantity" &&
					merchantQuote(
							shopChoice,
							view?.gameplay?.shop,
							merchantRows( view?.gameplay ),
							shopQuantity,
							view?.gameplay?.progression?.gold
						)?.quantityMode !== "editable"
				) return;
				if ( (event.kind === "edit" || event.kind === "focus") && event.id === "shop-quantity" ) {
					caretVisible = true;
					caretDue = 0;
				}
				if ( event.kind === "drag" && event.id === "shop-dialog-drag" && view ) {
					const confirm = shopChoice?.kind !== "buy",
						box = messageBox( view.width, view.height, 327, confirm ? 175 : 177, shopPosition );
					shopPosition = [ box.frame[0] + event.dx, box.frame[1] + event.dy ];
					dirty = true;
					return;
				}
				if ( event.kind === "key" ) {
					if ( event.code === "Escape" ) activate( "shop-cancel" );
					else if ( event.code === "Enter" && !composing ) activate( "shop-trade" );
					return;
				}
				if (
					event.kind === "drag" || event.kind === "drag-end" || event.kind === "double-activate" ||
					event.kind === "scroll"
				) return;
				if (
					"id" in event && event.id !== null &&
					![
						"shop-cancel",
						"shop-trade",
						"shop-quantity",
						"shop-quantity-up",
						"shop-quantity-down",
						"submit"
					].includes( event.id )
				) return;
			}
			if ( guildDialog && accepts( "guild-" ) ) {
				if ( event.kind === "key" && event.code === "Escape" ) {
					guildDialog = "";
					dirty = true;
					return;
				}
				if (
					event.kind === "drag" || event.kind === "drag-end" || event.kind === "double-activate" ||
					event.kind === "scroll"
				) return;
				if ( "id" in event && event.id !== null && !controls.some( c => c.id === event.id ) ) return;
			}
			// Use the fitted hit regions of the displayed lists, before any
			// primary-panel handler that otherwise takes every wheel event.
			if ( event.kind === "scroll" && sroMacroHud.state().window === "options" ) {
				const top = topmostControlAt( controls, event.x, event.y );
				const wheel = top?.id.startsWith( MACRO_ID ) ?
					controls.find( c =>
						c.id.startsWith( MACRO_ID + "wheel:" ) && c.wheelLimit !== undefined && !c.disabled &&
						containsPoint( c.rect, event.x, event.y )
					) :
					undefined;
				if ( wheel?.wheelLimit !== undefined ) {
					const zone = wheel.id.startsWith( MACRO_ID + "wheel:acquired" ) ? "acquired" : "use";
					if ( sroMacroHud.scroll( zone, event.delta, wheel.wheelLimit ) ) dirty = true;
					return;
				}
			}
			if ( event.kind === "scroll" && controls.some( c => c.id === "war-combo-thumb" ) ) {
				const state = guildWarHud.state();
				guildWarHud.scroll(
					"combo",
					Math.sign( event.delta ),
					[ 8, 32, 25, 7 ][state.combo - 23] ?? 0,
					state.combo === 23 ? 8 : 7
				);
				dirty = true;
				return;
			}
			if ( event.kind === "scroll" && panel === "Guild" ) {
				if ( guildNoticeHud.isOpen() ) guildNoticeHud.scroll( Math.sign( event.delta ) );
				else if ( grantPowerHud.isOpen() ) grantPowerHud.scroll( Math.sign( event.delta ) );
				else if ( guildTab === 7 ) gpHistoryOffset = Math.max( 0, gpHistoryOffset + Math.sign( event.delta ) );
				else if ( guildTab === 2 || guildTab === 1 && guildWarHud.state().relation === 1 ) {
					const state = guildWarHud.state(), social = view?.gameplay?.social;
					const memberControl = controls.find( c => c.id === "war-members-up" );
					const members = !!memberControl && event.y >= memberControl.rect[1] - 16;
					// Port-only, not native (v1.696 interface, #5118): the later lists' row counts.
					const later = skin.v1696() ? v1696WarScroll( members ? "members" : "enemies", guildTab ) : null;
					guildWarHud.scroll(
						members ? "members" : "enemies",
						Math.sign( event.delta ),
						members ? social?.guild?.members.length ?? 0 : social?.wars?.length ?? 0,
						later?.visible ?? (members ? 3 : guildTab === 2 ? 6 : 9)
					);
				} else if ( compactGuildShown ) socialPage = Math.max( 0, socialPage + Math.sign( event.delta ) );
				else guildMemberOffset = Math.max( 0, guildMemberOffset + Math.sign( event.delta ) );
				dirty = true;
				return;
			}
			if ( event.kind === "scroll" && panel === "Shop" && view && !view.gameplay?.inventoryPending ) {
				const frame = windowPlacement.read( "window-drag:Shop" ),
					zone = controls.find( c => c.id === "shop-scroll-area" );
				const inside = zone ?
					containsPoint( zone.rect, event.x, event.y ) :
					!!frame && containsPoint( [ frame[0] + 18, frame[1] + 60, 227, 219 ], event.x, event.y );
				if ( inside ) {
					const page = merchantPage(
						view.gameplay?.shop,
						shopTab,
						shopPage + Math.sign( event.delta ),
						view.entities.find( e => e.gid === view?.gameplay?.target )?.merchantBranches?.find( b =>
							b.tabs.includes( shopTab )
						)?.tabs
					);
					shopPage = page.page;
					dirty = true;
					return;
				}
			}
			if ( questInfo.pointer( event, controls ) ) {
				dirty = true;
				return;
			}
			if ( event.kind === "scroll" && productionShown() ) {
				// The wheel scrolls the list it is over (CIFScrollManager 6F35A0);
				// over a popup beside the window it is that popup's.
				const area = controls.find( c => c.id === "fortress-production-list" );
				if ( area && containsPoint( area.rect, event.x, event.y ) ) {
					fortressProductionHud.scroll( Math.sign( event.delta ), fortressProductionItems().length );
					dirty = true;
					return;
				}
			}
			if ( event.kind === "scroll" && panel === FORTRESS_SCHEDULE_PANEL && fortressScheduleHud.isOpen() ) {
				const area = controls.find( c => c.id === "fortress-schedule-list" );
				if ( area && containsPoint( area.rect, event.x, event.y ) ) {
					fortressScheduleHud.scroll(
						Math.sign( event.delta ),
						view?.gameplay?.fortress?.service?.applicants?.length ?? 0
					);
					dirty = true;
					return;
				}
			}
			if ( (event.kind === "drag" || event.kind === "drag-end") && event.id === "fortress-schedule-thumb" ) {
				const up = controls.find( c => c.id === "fortress-schedule-up" ),
					down = controls.find( c => c.id === "fortress-schedule-down" );
				if ( event.kind === "drag-end" ) fortressScheduleHud.endDrag();
				else if ( up && down ) {
					fortressScheduleHud.drag(
						event.dy,
						down.rect[1] - up.rect[1] - 2 * LIST_SCROLL_ARROW,
						view?.gameplay?.fortress?.service?.applicants?.length ?? 0
					);
				}
				dirty = true;
				return;
			}
			if (
				(event.kind === "drag" || event.kind === "drag-end") && event.id === "fortress-production-thumb" &&
				productionShown()
			) {
				// The thumb moves the list like the arrows (CIFVerticalScroll).
				const up = controls.find( c => c.id === "fortress-production-up" ),
					down = controls.find( c => c.id === "fortress-production-down" );
				if ( event.kind === "drag-end" ) fortressProductionHud.endDrag();
				else if ( up && down ) {
					fortressProductionHud.drag(
						event.dy,
						down.rect[1] - up.rect[1] - 2 * LIST_SCROLL_ARROW,
						fortressProductionItems().length
					);
				}
				dirty = true;
				return;
			}

			if (
				panel === "Changelog" &&
				(event.kind === "scroll" || event.kind === "drag" && noteList.drag( event.id, event.dy ))
			) {
				if ( event.kind === "scroll" ) noteList.wheel( event.delta );
				dirty = true;
				return;
			}
			if ( event.kind === "scroll" && panel === "Experimental" ) {
				experimental.scroll( Math.sign( event.delta ), experimentalRange( view?.session, view?.gameplay ) );
				dirty = true;
				return;
			}
			if ( event.kind === "scroll" && panel === "Map" && mapHud.scroll( event ) ) {
				dirty = true;
				return;
			}
			if ( event.kind === "drag" && event.id === "party-match-scroll-thumb" && panel === "Party Matching" ) {
				partyMatching.drag( event.dy );
				dirty = true;
				return;
			}
			// The member card closes on the next click, key or scroll anywhere,
			// as a tooltip does (inferred); a right-click on a row replaces it.
			if (
				view?.gameplay?.partyMatching?.card &&
				(event.kind === "activate" || event.kind === "key" || event.kind === "scroll" ||
					event.kind === "right-activate" && !event.id.startsWith( "party-match-row:" ))
			) {
				sendGameplay( { kind: "party-match-card-close" } );
			}
			if ( event.kind === "scroll" && panel === "Party Matching" ) {
				partyMatching.scroll( Math.sign( event.delta ) );
				dirty = true;
				return;
			}
			if ( (stallHud.prompt()) && accepts( "stall-prompt-" ) ) {
				if ( event.kind === "key" ) {
					if ( event.code === "Escape" ) activate( "stall-prompt-cancel" );
					else if ( event.code === "Enter" && !composing ) activate( "stall-prompt-ok" );
					return;
				}
				if (
					event.kind === "scroll" || event.kind === "drag" || event.kind === "drag-end" ||
					event.kind === "double-activate"
				) return;
				if (
					"id" in event && event.id !== null && !event.id.startsWith( "stall-prompt-" ) &&
					event.id !== "submit"
				) {
					return;
				}
			}
			if (
				promptInput( event, {
					flexible,
					activate,
					composing,
					split: !!splitStack,
					count: !!exchangeCount,
					gold: !!goldDialog,
					block: !!blockList.state().question,
					pet: !!petNameDialog,
					friend: !!friendDialog,
					letter: letterHud.deleting()
				} )
			) return;
			if ( event.kind === "drag" && event.id === "letter-thumb" && panel === "Guild" ) {
				letterHud.dragList( event.dy );
				dirty = true;
				return;
			}
			if ( event.kind === "drag" && event.id === "letter-picker-thumb" && panel === "Guild" ) {
				letterHud.dragPicker( event.dy );
				dirty = true;
				return;
			}
			if ( event.kind === "scroll" && panel === "Guild" && guildTab === 5 ) {
				if ( letterHud.scrollAt( controls, event.x, event.y, event.delta ) ) {
					dirty = true;
					return;
				}
			}
			if ( event.kind === "drag" && event.id === "guild-member-thumb" && panel === "Guild" ) {
				// Port-only, not native (v1.696 interface, #5118): the later list's rows and track.
				const later = skin.v1696(),
					members = view?.gameplay?.social?.guild?.members.length ?? 0,
					extra = Math.max( 0, members - (later ? V1696_GUILD_VISIBLE_ROWS : GUILD_MEMBER_VISIBLE_ROWS) );
				guildMemberOffset = Math.max(
					0,
					Math.min(
						extra,
						guildMemberOffset +
							event.dy * extra / (later ? V1696_GUILD_SCROLL_TRACK : GUILD_MEMBER_SCROLL_TRACK)
					)
				);
				dirty = true;
				return;
			}
			if ( event.kind === "drag" && event.id === "friend-thumb" && panel === "Guild" ) {
				// Port-only, not native (v1.696 interface, #5118): the later list's rows and track.
				const later = skin.v1696(),
					extra = Math.max(
						0,
						(view?.gameplay?.friends?.rows.length ?? 0) -
							(later ? V1696_FRIEND_VISIBLE_ROWS : FRIEND_VISIBLE_ROWS)
					),
					track = later ? V1696_FRIEND_SCROLL_TRACK : FRIEND_SCROLL_TRACK;
				friendOffset = Math.max( 0, Math.min( extra, friendOffset + event.dy * extra / track ) );
				dirty = true;
				return;
			}
			if ( event.kind === "scroll" && panel === "Guild" && guildTab === 3 ) {
				const area = controls.find( c => c.id === "friend-list" );
				if ( area && containsPoint( area.rect, event.x, event.y ) ) {
					friendOffset = Math.max( 0, friendOffset + Math.sign( event.delta ) );
					dirty = true;
					return;
				}
			}
			if ( event.kind === "drag" && event.id === "blocking-thumb" && panel === "Blocking" ) {
				// Port-only, not native (v1.696 interface, #5118): the later list's rows and track.
				blockList.drag(
					event.dy,
					skin.v1696() ?
						{ rows: V1696_BLOCK_VISIBLE_ROWS, track: V1696_BLOCK_SCROLL_TRACK } :
						{ rows: BLOCK_LIST_ROWS, track: BLOCK_LIST_TRACK }
				);
				dirty = true;
				return;
			}
			if ( event.kind === "drag" && event.id === "academy-scroll-thumb" && panel === "Academy Matching" ) {
				const a = view?.gameplay?.academy;
				if ( a && !a.request && a.pages > 1 ) {
					const target = Math.max(
						1,
						Math.min(
							a.pages,
							Math.round( a.page + event.dy * (a.pages - 1) / ACADEMY_SCROLL_TRAVEL_PX )
						)
					);
					if ( target !== a.page ) sendGameplay( { kind: "academy-page", page: target } );
				}
				dirty = true;
				return;
			}
			if ( event.kind === "scroll" && consolePhase !== 0 && gmHelper.active() ) {
				if ( event.x >= 0 && event.x <= 600 && event.y >= consoleY && event.y <= consoleY + GM_HELPER_HEIGHT ) {
					gmHelper.move( Math.sign( event.delta ) * 3 );
					dirty = true;
				}
				return;
			}
			if (
				panel === GRANT_PANEL && (event.kind === "scroll" || event.kind === "drag" || event.kind === "drag-end")
			) {
				// CIFGrantMagicAttributeWnd's list is a CIFScrollManager (6EB3E0).
				// Its wheel slot (6F35A0) steps the scrollbar one row per wheel
				// message, up for a positive delta. Inference: a browser deltaY > 0
				// is a negative Win32 wheel delta, so it moves the list down. The
				// thumb moves it like the arrows, as its CIFVerticalScroll does.
				const grant = view?.gameplay?.magicOption,
					item = view?.gameplay?.inventory.find( r => r.slot === grant?.item ),
					count = avatarMagicOptionsForItem( grant?.parts ?? [], item ).length;
				if ( event.kind === "scroll" ) {
					const area = controls.find( c => c.id === "magic-option-list" );
					if ( area && containsPoint( area.rect, event.x, event.y ) ) {
						magicOptionHud.scroll( Math.sign( event.delta ), count );
						dirty = true;
						return;
					}
				} else if ( event.id === "magic-option-thumb" ) {
					if ( event.kind === "drag-end" ) magicOptionHud.endDrag();
					else {
						const up = controls.find( c => c.id === "magic-option-up" ),
							down = controls.find( c => c.id === "magic-option-down" );
						if ( up && down ) magicOptionHud.drag( event.dy, down.rect[1] - up.rect[1] - 32, count );
					}
					dirty = true;
					return;
				}
			}
			if (
				(event.kind === "scroll" || event.kind === "drag" || event.kind === "drag-end") &&
				panel === "Unique Status"
			) {
				// Port-only (#3531): the list's wheel and thumb live in the hud.
				if ( uniqueStatusHud.pointer( event ) ) {
					dirty = true;
					return;
				}
			}
			if (
				(event.kind === "scroll" || event.kind === "drag" || event.kind === "drag-end") &&
				(panel === "Unique History" || panel === "Server Mission")
			) {
				// Port-only (#4961, Server Missions): the lists' wheel and thumb live in their huds.
				if ( (panel === "Unique History" ? uniqueHistoryHud : serverMissionHud).pointer( event ) ) {
					dirty = true;
					return;
				}
			}
			if (
				(event.kind === "scroll" || event.kind === "drag" || event.kind === "drag-end") &&
				panel === "Dynamic Ranking"
			) {
				// Port-only (#4960): the list's wheel and thumb live in the hud.
				if ( dynamicRankingHud.pointer( event ) ) {
					dirty = true;
					return;
				}
			}
			if (
				(event.kind === "scroll" || event.kind === "drag" || event.kind === "drag-end") &&
				panel === "Title"
			) {
				// The Title window (#3502): the list's wheel and thumb
				// live in the hud.
				if ( titleWindowHud.pointer( event ) ) {
					dirty = true;
					return;
				}
			}
			if ( event.kind === "scroll" && panel === "Blocking" ) {
				const area = controls.find( c => c.id === "blocking-list" );
				if ( area && containsPoint( area.rect, event.x, event.y ) ) {
					blockList.scroll( Math.sign( event.delta ) );
					dirty = true;
				}
				return;
			}

			// Port-only, not native: F3 toggles the catalogue only while the
			// GM prompt owns focus. Gameplay and binding capture keep F3.
			if (
				event.kind === "key" && event.code === "F3" && view?.session?.phase === "world" &&
				view.gameplay?.eligibility?.gm && consolePhase !== 0 && focus === "gm-input"
			) {
				gmHelper.observe( consoleText, GM_HELPER_ROWS );
				if ( gmHelper.active() || gmHelper.browsing() ) {
					// Typed suggestions and F3 browse mode both close without
					// discarding the command the GM is still editing.
					gmHelper.dismiss( consoleText );
				} else {
					consoleText = "";
					selection = [ 0, 0 ];
					gmHelper.open( "items" );
					focusRequest = { id: "gm-input", revision: ++focusRevision, caret: 0 };
				}
				dirty = true;
				return;
			}
			// The catalogue list takes the arrow, page and Tab keys while it is
			// open; history still owns them when no list is showing.
			if (
				event.kind === "key" && focus === "gm-input" && consolePhase !== 0 && view?.gameplay?.eligibility?.gm
			) {
				gmHelper.observe( consoleText, GM_HELPER_ROWS );
				if ( gmHelper.active() ) {
					if ( event.code === "ArrowLeft" || event.code === "ArrowRight" ) {
						gmHelper.cycle( event.code === "ArrowLeft" ? -1 : 1 );
						dirty = true;
						return;
					}
					if ( event.code === "ArrowUp" || event.code === "ArrowDown" ) {
						gmHelper.move( event.code === "ArrowUp" ? -1 : 1 );
						dirty = true;
						return;
					}
					if ( event.code === "PageUp" || event.code === "PageDown" ) {
						gmHelper.page( event.code === "PageUp" ? -1 : 1 );
						dirty = true;
						return;
					}
					if ( event.code === "Tab" ) {
						const completed = gmHelper.complete( consoleText );
						if ( completed !== consoleText ) {
							consoleText = completed;
							selection = [ completed.length, completed.length ];
							focusRequest = { id: "gm-input", revision: ++focusRevision, caret: completed.length };
						}
						dirty = true;
						return;
					}
				}
			}
			if (
				event.kind === "key" && event.code === "Escape" && consolePhase !== 0 && gmHelper.active()
			) {
				// Escape closes the list first; the console stays open and keeps
				// the prompt focused for the amount the GM still has to type.
				gmHelper.dismiss( consoleText );
				focus = "gm-input";
				focusRequest = { id: "gm-input", revision: ++focusRevision, caret: consoleText.length };
				dirty = true;
				return;
			}
			// 50EBC0 owns history independently of console output. At either list
			// sentinel native leaves the editor unchanged; Down does not restore a draft.
			if (
				event.kind === "key" && focus === "gm-input" && consolePhase !== 0 && view?.gameplay?.eligibility?.gm &&
				(event.code === "ArrowUp" || event.code === "ArrowDown")
			) {
				if ( event.code === "ArrowUp" && consoleHistoryIndex >= 0 ) consoleHistoryIndex--;
				else if ( event.code === "ArrowDown" && consoleHistoryIndex < consoleHistory.length ) {
					consoleHistoryIndex++;
				}
				const line = consoleHistory[consoleHistoryIndex];
				if ( line !== undefined ) {
					consoleText = line;
					selection = [ line.length, line.length ];
					focusRequest = { id: "gm-input", revision: ++focusRevision, caret: line.length };
					dirty = true;
				}
				return;
			}
			if (
				event.kind === "key" && view?.session?.phase === "world" && view.gameplay?.eligibility?.gm &&
				((event.code === "Backquote" && event.shift) || (event.code === "Escape" && consolePhase !== 0))
			) {
				consolePhase = consolePhase === 0 || consolePhase === 2 ? 1 : 2;
				if ( consolePhase === 2 ) gmHelper.reset();
				focus = consolePhase === 1 ? "gm-input" : null;
				focusRequest = { id: focus, revision: ++focusRevision, caret: consoleText.length };
				dirty = true;
				return;
			}
			if ( event.kind === "video-preferences" ) {
				video = videoOptions( event.value );
				if ( panel !== "Option" ) videoDraft = videoOptions( video );
				dirty = true;
				return;
			}
			if ( event.kind === "window-positions" ) {
				windowPlacement.load( event.value );
				return;
			}
			if ( event.kind === "quickslot-preferences" ) {
				extendedQuickslotHud.restore( extendedQuickslotOptions( event.value ) );
				dirty = true;
				return;
			}
			if ( event.kind === "input-preferences" ) {
				bindings = inputOptions( event.value );
				if ( panel !== "Option" ) bindingDraft = inputOptions( bindings );
				dirty = true;
				return;
			}
			if (
				event.kind === "key" &&
				view?.gameplay?.arenaChest?.phase === "checkpoint"
			) {
				if ( virtualKey( event.code ) === bindings.keys[1] ) activate( "arena-inventory" );
				return;
			}
			if (
				event.kind === "key" && event.code === "Escape" &&
				(view?.gameplay?.arenaChest?.phase === "claimable" ||
					view?.gameplay?.arenaChest?.phase === "recoverable")
			) {
				activate( "arena-close" );
				return;
			}
			if (
				event.kind === "key" && withdrawal.active() &&
				(withdrawal.confirming() && accepts( "" ) && accepts( "" ) || event.code === "Escape")
			) {
				if ( event.code === "Escape" ) {
					if ( withdrawal.confirming() ) withdrawal.select( "" );
					else activate( "withdrawal-close" );
					dirty = true;
				} else if ( event.code === "Enter" ) {
					activate( "withdrawal-confirm" );
				}
				return;
			}
			if (
				event.kind === "key" && accepts( "" ) && planner.read() && focus !== "chat-text" &&
				(event.code === "Escape" || event.code === "Enter")
			) {
				if ( event.code === "Escape" ) planner.close();
				else if ( planner.read()?.target === 1 ) activate( "skill-confirm-ok" );
				else return;
				dirty = true;
				return;
			}
			const questQuestion = questDetailsHud.state().question;
			if ( event.kind === "key" && accepts( "" ) && questQuestion ) {
				if ( event.code === "Escape" ) questDetailsHud.withdraw();
				else if ( event.code === "Enter" ) activate( `quest-${questQuestion}-yes` );
				dirty = true;
				return;
			}
			if ( event.kind === "key" && questDetailsHud.isOpen() && event.code === "Escape" ) {
				questDetailsHud.close();
				dirty = true;
				return;
			}
			if ( event.kind === "key" && event.code === "Escape" && partyRecallHud.visible() ) {
				// 607780: Escape (0x1B) hides the recall roster.
				partyRecallHud.close();
				dirty = true;
				return;
			}
			if ( event.kind === "key" && event.code === "Escape" && compositeItemHud.packageId() !== null ) {
				// 69F450: Escape closes the package window.
				compositeItemHud.close();
				dirty = true;
				return;
			}
			if ( event.kind === "key" && event.code === "Escape" && uniqueRankHud.state() ) {
				uniqueRankHud.close();
				dirty = true;
				return;
			}
			if ( event.kind === "key" && event.code === "Escape" && sroMacroHud.state().window !== "none" ) {
				carriedMacroSlot = null;
				if ( sroMacroHud === recoveryHud ) closeRecovery();
				else sroMacroHud.close();
				dirty = true;
				return;
			}
			// Port-only (#3529): Escape closes the market's box, then the market.
			if ( event.kind === "key" && event.code === "Escape" && marketHud.isOpen() ) {
				activateMarket( marketHud.state().dialog ? "market-dialog-cancel" : "market-close" );
				return;
			}
			if ( event.kind === "drag" && event.id === "quest-list-drag" && view ) {
				// The window's own placement frame keeps the dragged
				// origin (hud/window-placement), as the other window
				// drags do; the tracker stays where its rule places it.
				windowPlacement.drag( "quest-list", event.dx, event.dy );
				dirty = true;
				return;
			}
			if ( event.kind === "scroll" ) {
				// Wheel lines over the quest list scroll its rows
				// (the layout's scrollbar region claims the wheel like
				// the old page's scrollbar did).
				const hit = () => {
					const rect = windowPlacement.read( "quest-list" );
					return panel === "Quests" && rect &&
						event.x >= rect[0] && event.x < rect[0] + rect[2] &&
						event.y >= rect[1] && event.y < rect[1] + rect[3];
				};
				if ( hit() ) {
					questList?.scrollBy( Math.sign( event.delta ) );
					dirty = true;
					return;
				}
			}
			if ( view && questDetailsHud.pointer( event, controls, view ) ) {
				dirty = true;
				return;
			}
			if ( event.kind === "key" && panel === "Option" && optionTab === 3 && bindingSelected >= 0 ) {
				if ( event.code === "Escape" ) {
					bindingSelected = -1;
					dirty = true;
					return;
				}
				bindingDraft = captureBinding( bindingDraft, bindingSelected, virtualKey( event.code ) );
				dirty = true;
				return;
			}
			if ( event.kind === "focus" && bindingSelected >= 0 && event.id !== "option-bind:" + bindingSelected ) {
				bindingSelected = -1;
			}
			if ( event.kind === "camera-preferences" ) {
				sight = sightMode( event.value );
				if ( panel !== "Option" ) sightDraft = sight;
				dirty = true;
				return;
			}
			if ( event.kind === "audio-preferences" ) {
				audioSaved = audioOptions( event.value );
				if ( panel !== "Option" ) audioDraft = { ...audioSaved };
				dirty = true;
				return;
			}
			if ( event.kind === "experimental-preferences" ) {
				experimental.restore( event.value );
				extendedQuickslotHud.skinChanged(); // Port-only, not native (v1.696 interface, #5118): release Alt keys immediately.
				dirty = true;
				return;
			}
			if ( event.kind === "preferences" ) {
				const previous = options;
				options = gameOptions( event.value );
				if ( panel === "Option" ) {
					// Rebase untouched checkboxes on acknowledged preferences. A delayed
					// platform update must not turn an unrelated OK into a stale overwrite.
					const draft = { ...optionDraft };
					for ( const [key] of gameOptionRows() ) {
						if (
							draft[key] === previous[key] || (key === "windowMode" && previous[key] !== options[key])
						) draft[key] = options[key];
					}
					optionDraft = draft;
				} else optionDraft = options;
				dirty = true;
				return;
			}
			if ( extendedQuickslotHud.event( event ) || questList?.trackerEvent( event ) ) {
				dirty = true;
				return;
			} // Port-only, not native (v1.696 interface, #5118): second-bar dragging.
			if (
				event.kind === "drag" && event.id === "ext-drag" && view &&
				!extendedQuickslotHud.state().extPositionLock
			) {
				const extended = hud.data()
						?.extended[
							Number( extendedQuickslotHud.state().extVertical ) * 2 +
							Number( extendedQuickslotHud.state().extDouble )
						],
					header = extended ? Object.values( extended ).find( node => node.id === 10 ) : undefined,
					compactLayout = compactHudLayout( view.width, view.height, displayClass.coarsePointer );
				// The drag handle is the header's own control: no header, no drag.
				if ( !header ) return;
				extPlacement.drag( {
					width: view.width,
					height: view.height,
					extent: [ header.rect[2], header.rect[3] ],
					...(compactLayout ? { compactBandTop: compactLayout.top } : {}),
					dx: event.dx,
					dy: event.dy
				} );
				dirty = true;
				return;
			}
			if (
				event.kind === "drag" &&
				(event.id.startsWith( "skill:" ) || event.id.startsWith( "pet-skill:" ) ||
					event.id.startsWith( "hotbar:" ) ||
					event.id.startsWith( "action:" ))
			) {
				// A carried shortcut keeps following the pointer after its own slot
				// leaves the screen: F1-F4 switch the bar mid-drag, and the drop
				// below moves it onto the other bar.
				const source = controls.find( c => c.id === event.id && c.draggable && !c.disabled );
				const prior = carriedShortcut?.id === event.id ?
					carriedShortcut :
					source ?
					{ id: event.id, x: source.rect[0] + source.rect[2] / 2, y: source.rect[1] + source.rect[3] / 2 } :
					null;
				if ( prior ) {
					carriedShortcut = { ...prior, x: prior.x + event.dx, y: prior.y + event.dy };
					dirty = true;
				}
				return;
			}
			// Port-only (#3907): carry the Macro icon through a reorder or gear/potion drop.
			if (
				event.kind === "drag" &&
				(event.id.startsWith( MACRO_ID + "skill-remove:" ) || sroMacroHud.isPotionItemSlot( event.id ) ||
					sroMacroHud.isGearItemSlot( event.id ))
			) {
				const source = controls.find( c => c.id === event.id && c.draggable && !c.disabled );
				if ( source && (event.dx !== 0 || event.dy !== 0 || carriedMacroSlot?.id === event.id) ) {
					const prior = carriedMacroSlot?.id === event.id ?
						carriedMacroSlot :
						{
							id: event.id,
							fallback: controls.some( c => c.id === "window-drag:SroMacroOptions" ),
							icon: (() => {
								if ( !view?.gameplay ) return undefined;
								const skill = sroMacroHud.skillId( event.id );
								if ( skill ) {
									return iconPath( skillMetadataById( view.gameplay, skill )?.icon ) ?? undefined;
								}
								if ( sroMacroHud.isGearItemSlot( event.id ) ) {
									const item = sroMacroHud.gearItem( event.id, view.gameplay.inventory ?? [] );
									return item ? iconPath( item.icon ) ?? undefined : undefined;
								}
								const ref = sroMacroHud.potionItemRef( event.id );
								if ( !ref ) return undefined;
								return macroPotionStock( view.gameplay.inventory ?? [], iconPath ).get( ref )?.icon;
							})(),
							x: source.rect[0] + source.rect[2] / 2,
							y: source.rect[1] + source.rect[3] / 2
						};
					carriedMacroSlot = {
						...prior,
						x: event.x ?? prior.x + event.dx,
						y: event.y ?? prior.y + event.dy
					};
					dirty = true;
				}
				return;
			}
			// The shortcut this drag carried, whether or not its slot is still drawn.
			const carried = event.kind === "drag-end" && carriedShortcut?.id === event.id;
			const carriedMacro = event.kind === "drag-end" && carriedMacroSlot?.id === event.id;
			if ( event.kind === "drag-end" && event.id.startsWith( MACRO_ID + "skill-remove:" ) ) {
				carriedMacroSlot = null;
				dirty = true;
				if ( experimental.state().saved.macroSkillEditor ) {
					const target = topmostControlAt( controls, event.x, event.y );
					sroMacroHud.dropSkill( event.id, target, event.x );
				}
				return;
			}
			if ( event.kind === "drag-end" ) {
				carriedShortcut = null;
				carriedMacroSlot = null;
			}
			if ( event.kind === "drag-end" && event.id === "ext-drag" ) {
				persistQuickslots();
				return;
			}
			// 57F430 button-up opens the town when released over the pressed icon, even
			// after the pointer moved. The bridge reports a moved press as drag-end and
			// suppresses its click, so a jittery click must be honoured here.
			if ( event.kind === "drag-end" && event.id.startsWith( "map-town:" ) ) {
				if ( panel === "Map" && topmostControlAt( controls, event.x, event.y )?.id === event.id ) {
					activate( event.id );
				}
				dirty = true;
				return;
			}
			if ( event.kind === "drag-end" && panel === "Experimental" ) {
				const ended = experimental.handleDragEnd(
					event.id,
					experimentalTabsFor( view?.session, view?.gameplay )
				);
				if ( ended !== "none" ) {
					if ( ended === "activate" ) activate( event.id );
					dirty = true;
					return;
				}
			}
			if ( event.kind === "drag-end" && view?.gameplay ) {
				const target = topmostControlAt( controls, event.x, event.y );
				// 5B6CA0 message 0x27: the active COS's portrait released over
				// the open store. Elsewhere the release does nothing.
				if ( event.id.startsWith( "cos-status:" ) ) {
					const game = view.gameplay, shop = game.shop;
					if ( panel === "Shop" && shop && game.target === shop.npc && target?.id.startsWith( "shop-" ) ) {
						const active = game.activeCos,
							record = active ? (game.cosRecords ?? []).find( r => r.gid === active.gid ) : undefined;
						const verdict = cosSaleVerdict( {
							capabilities: game.targetCapabilities ?? 0,
							riding: !!view.entities.find( e => e.gid === game.localGid )?.mountedOn,
							record,
							reference: record ? hud.data()?.cosReferences.get( record.refObjId ) : undefined
						} );
						if ( verdict.kind === "confirm" ) cosHud.askSale( { ...verdict, npc: shop.npc } );
						else {
							const notice = constantNativeNotice( verdict.category, verdict.code );
							if ( notice ) sendGameplay( { kind: "local-notice", notice } );
						}
					}
					dirty = true;
					return;
				}
				// Port-only (#3907): releasing a bound potion or Weapon /
				// Shield away from its cell clears it (CIFSlot drag-out).
				// Dropping a potion back on the same cell keeps it; on
				// another potion row moves.
				if (
					carriedMacro || sroMacroHud.isPotionItemSlot( event.id ) ||
					sroMacroHud.isGearItemSlot( event.id )
				) {
					if ( sroMacroHud.isGearItemSlot( event.id ) ) {
						if ( !target || target.id !== event.id ) sroMacroHud.clearGear( event.id );
						dirty = true;
						return;
					}
					if ( target && sroMacroHud.isPotionItemSlot( target.id ) && target.id !== event.id ) {
						const ref = sroMacroHud.potionItemRef( event.id );
						const stock = ref ?
							view.gameplay.inventory?.find( row => row.refObjId === ref && row.slot >= 13 ) :
							undefined;
						// Re-admit with the bag stack's typeFlags (0xdafff0). A
						// refused move keeps the source; no bag stack transfers
						// the already-bound RefItem without a TypeId re-check.
						if ( stock ) {
							if ( sroMacroHud.bindItem( target.id, stock ) ) sroMacroHud.clearItem( event.id );
						} else if ( ref ) sroMacroHud.transferItem( event.id, target.id );
					} else if ( !target || target.id !== event.id ) {
						sroMacroHud.clearItem( event.id );
					}
					dirty = true;
					return;
				}
				// Port-only (#3907): a hotbar item dropped on an SRO Macro
				// potion row or Weapon / Shield slot binds when admitted.
				if (
					target &&
					(sroMacroHud.isPotionItemSlot( target.id ) || sroMacroHud.isGearItemSlot( target.id )) &&
					event.id.startsWith( "hotbar:" ) && (carried || controls.some( c => c.id === event.id ))
				) {
					const binding = quickslotState( view.gameplay ).quickSlots?.find( row =>
						row.slot === Number( event.id.slice( 7 ) ) && row.kind !== 0
					);
					const bagSlot = binding ?
						quickSlotItemSlot( binding.slot >= 51 ? { ...binding, slot: 0 } : binding ) :
						null;
					const item = bagSlot !== null ?
						view.gameplay.inventory?.find( row => row.slot === bagSlot ) :
						undefined;
					if ( item ) {
						if ( sroMacroHud.isPotionItemSlot( target.id ) ) sroMacroHud.bindItem( target.id, item );
						else sroMacroHud.bindGear( target.id, item );
					}
					dirty = true;
					return;
				}
				if ( target?.id.startsWith( "hotbar:" ) ) {
					const slot = Number( target.id.slice( 7 ) ),
						source = controls.find( c => c.id === event.id && c.draggable && !c.disabled );
					if (
						(source || carried) &&
						!extendedQuickslotHud.slotLocked( slot ) &&
						!(event.id.startsWith( "hotbar:" ) &&
							extendedQuickslotHud.slotLocked( Number( event.id.slice( 7 ) ) ))
					) {
						for (
							const binding of quickSlotDrop(
								event.id,
								slot,
								quickslotState( view.gameplay ),
								extendedQuickslotHud.skinSlotCount()
							)
						) {
							writeQuickslot( binding );
						}
					}
					carriedItem = null;
					dirty = true;
					return;
				}
				// 573100 -> 567E20 / 572E00: releasing a shortcut into the world
				// clears its binding. Slot-to-slot drops above own their swap; blocked
				// controls and locked extended slots must not become world drops.
				if (
					!target && !blocks.some( r => containsPoint( r, event.x, event.y ) ) && event.x >= 0 &&
					event.y >= 0 && event.x < view.width && event.y < view.height && event.id.startsWith( "hotbar:" )
				) {
					const slot = Number( event.id.slice( 7 ) ),
						source = controls.find( c => c.id === event.id && c.draggable && !c.disabled );
					if (
						(source || carried) && !extendedQuickslotHud.slotLocked( slot ) &&
						quickslotState( view.gameplay ).quickSlots?.some( row => row.slot === slot && row.kind !== 0 )
					) writeQuickslot( { slot, kind: 0, payload: 0 } );
					dirty = true;
					return;
				}
			}
			if ( event.kind === "drag-end" ) {
				if (
					carriedItem?.source === event.id && !event.id.startsWith( "slot:" ) &&
					!event.id.startsWith( "avatar:" )
				) {
					carriedItem = null;
					dirty = true;
				}
				// CIFInventory_OnSlotTransfer (client 59B1D0, 59B331 window 0xF): a
				// store slot released on a bag slot opens the purchase box a click
				// opens (59A1B0); the packet names no bag slot. With a transport
				// trade open (lock 0x800) a trade good is refused instead (59B36C).
				if ( event.id.startsWith( "shop-offer:" ) && panel === "Shop" ) {
					const game = view?.gameplay, shop = game?.shop;
					const target = topmostControlAt( controls, event.x, event.y );
					const index = Number( event.id.slice( 11 ) ), offer = shop?.offers[index];
					if (
						!game || !shop || !offer || game.inventoryPending || !target?.id.startsWith( "slot:" ) ||
						target.disabled
					) return;
					if ( shop.cosGid && isTradeGoods( offer.items?.[0]?.typeFlags ?? 0 ) ) {
						sendGameplay( {
							kind: "local-notice",
							notice: { key: "UIIT_MSG_COS_CANNOT_BUY_SPECIALTY_TO_INVENTORY", value: 0 }
						} );
						return;
					}
					beginShopDialog( merchantSelection( "buy", index, shop, merchantRows( game ) ), "1" );
					dirty = true;
					return;
				}
				if ( event.id.startsWith( "arena-chest-item:" ) ) {
					arenaDiscard.chestID = "";
					const game = view?.gameplay, chest = game?.arenaChest;
					const target = topmostControlAt( controls, event.x, event.y );
					const source = Number( event.id.slice( 17 ) );
					const destination = target?.id.startsWith( "slot:" ) ? Number( target.id.slice( 5 ) ) : -1;
					if (
						chest?.phase === "claimable" && !game?.inventoryPending && target && !target.disabled &&
						destination >= (game?.equipmentSlotCount ?? 13) && chest.items.some( item =>
							item.slot === source
						)
					) {
						sendGameplay( { kind: "arena-decision", operation: 4, id: chest.id, source, destination } );
					}
					return;
				}
				// Port-only: a worn wolf gear piece dragged onto a bag slot comes off.
				if ( event.id.startsWith( "pet-gear:" ) && view?.gameplay && !view.gameplay.inventoryPending ) {
					const target = topmostControlAt( controls, event.x, event.y );
					if (
						target?.id.startsWith( "slot:" ) &&
						Number( target.id.slice( 5 ) ) >= (view.gameplay.equipmentSlotCount ?? 13)
					) {
						sendGameplay( {
							kind: "cos-training",
							gid: cosGid,
							operation: PET_TRAINING_OP.unequip,
							arg: Number( event.id.slice( 9 ) )
						} );
					}
					dirty = true;
					return;
				}
				// 645180: a bag item released on the card slot registers it, whether it came from this
				// window's bag or the main one (the source only has to be a bag slot); the slot's own item
				// released anywhere else over the window empties it. Both ignore the release while a roll is in flight.
				if ( panel === "Magic Pang" ) {
					const target = topmostControlAt( controls, event.x, event.y ),
						fromBag = event.id.startsWith( "gacha-bag:" ) || event.id.startsWith( "slot:" );
					if ( fromBag && target?.id.startsWith( "gacha-" ) && !target.id.startsWith( "gacha-bag:" ) ) {
						const input = gachaInput(),
							current = gachaHud.frame( input ),
							slot = Number( event.id.slice( event.id.indexOf( ":" ) + 1 ) );
						gachaHud.drop(
							slot,
							input.items.find( row => row.slot === slot ),
							current.busy,
							current.state === 2
						);
						carriedItem = null;
						dirty = true;
						return;
					}
					if ( event.id === "gacha-card" || event.id.startsWith( "gacha-bag:" ) ) {
						if (
							event.id === "gacha-card" && target && target.id !== "gacha-card" &&
							(target.id.startsWith( "gacha-" ) || target.id.startsWith( "slot:" ))
						) {
							gachaHud.clearCard( gachaHud.frame( gachaInput() ).busy );
						}
						dirty = true;
						return;
					}
				}
				// CIFStall: an offer dragged back onto the bag leaves the stall.
				if ( event.id.startsWith( "stall-slot:" ) && view?.gameplay?.stall?.phase === "owner" ) {
					const target = topmostControlAt( controls, event.x, event.y ),
						slot = Number( event.id.slice( 11 ) ),
						stall = view.gameplay.stall;
					if (
						target?.id.startsWith( "slot:" ) && !stall.open && stall.offers.some( row => row.slot === slot )
					) sendGameplay( { kind: "stall-remove", slot } );
					dirty = true;
					return;
				}
				if (
					panel === "Storage" && event.id.startsWith( "storage-slot:" ) && view?.gameplay?.storage &&
					!view.gameplay.inventoryPending
				) {
					const target = topmostControlAt( controls, event.x, event.y ),
						source = Number( event.id.slice( 13 ) ),
						item = view.gameplay.storage.items.find( r => r.slot === source );
					if ( item && target && !target.disabled ) {
						if ( target.id.startsWith( "slot:" ) ) {
							sendGameplay( {
								kind: "storage-move",
								move: {
									type: STORAGE_MOVE_WITHDRAW,
									source,
									destination: Number( target.id.slice( 5 ) ),
									quantity: 0,
									gold: 0
								}
							} );
						} else if ( target.id.startsWith( "storage-slot:" ) && target.id !== event.id ) {
							sendGameplay( {
								kind: "storage-move",
								move: {
									type: STORAGE_MOVE_ROOM,
									source,
									destination: Number( target.id.slice( 13 ) ),
									quantity: item.quantity,
									gold: 0
								}
							} );
						}
					}
					dirty = true;
					return;
				}
				if (
					(panel === "COS inventory" ||
						panel === "Shop" && (view?.gameplay?.shop?.cosGid === cosGid || petBagHud.besideShop())) &&
					event.id.startsWith( "cos-slot:" ) && view?.gameplay &&
					!view.gameplay.inventoryPending
				) {
					const target = topmostControlAt( controls, event.x, event.y );
					const source = Number( event.id.slice( 9 ) ),
						record = view.gameplay.cosRecords?.find( r => r.gid === cosGid ),
						item = record?.inventory?.find( r => r.slot === source );
					if ( record && item && target && !target.disabled ) {
						if ( panel === "Shop" && target.id.startsWith( "shop-" ) ) openShopSale( item );
						else if ( target.id.startsWith( "slot:" ) ) {
							sendGameplay( {
								kind: "cos-transfer",
								gid: cosGid,
								toCos: false,
								source,
								destination: Number( target.id.slice( 5 ) )
							} );
						} else if ( target.id.startsWith( "cos-slot:" ) && target.id !== event.id ) {
							sendGameplay( {
								kind: "cos-inventory-move",
								gid: cosGid,
								source,
								destination: Number( target.id.slice( 9 ) ),
								quantity: item.quantity
							} );
						}
					}
					dirty = true;
					return;
				}
				// Port-only (#3906): release a Magic Cube elixir onto a bag slot
				// (withdraw) or onto the open Alchemy window (slot the cube itself).
				if (
					event.id.startsWith( "magic-cube-slot:" ) && view?.gameplay &&
					!view.gameplay.inventoryPending && magicCubeHud.cubeSlot() !== null
				) {
					const target = topmostControlAt( controls, event.x, event.y ),
						linkedSlot = Number( event.id.slice( 16 ) ),
						cubeSlot = magicCubeHud.cubeSlot()!,
						cube = view.gameplay.inventory.find( row => row.slot === cubeSlot ),
						item = cube?.linkedStorage?.rows.find( row => row.slot === linkedSlot );
					if (
						item && target && !target.disabled && panel === "Alchemy" && target.id.startsWith( "alchemy-" )
					) {
						activate( "alchemy-slot:" + cubeSlot );
					} else if ( item && target && !target.disabled && target.id.startsWith( "slot:" ) ) {
						const destination = Number( target.id.slice( 5 ) ),
							equipmentEnd = view.gameplay.equipmentSlotCount ?? 13;
						if ( destination >= equipmentEnd ) {
							sendGameplay( {
								kind: "magic-cube-pop",
								cubeSlot,
								destination,
								refObjId: item.refObjId,
								quantity: item.quantity
							} );
						}
					}
					dirty = true;
					return;
				}
				const carried = carriedItem;
				carriedItem = null;
				dirty = true;
				if (
					carried &&
					(carried.avatar ? event.id.startsWith( "avatar:" ) : event.id === "slot:" + carried.slot) &&
					INVENTORY_POPUP_PANELS.includes( panel ) &&
					view?.session?.phase === "world" && !view.gameplay?.inventoryPending && controls.some( c =>
						c.id === event.id && c.draggable && !c.disabled
					)
				) {
					const target = topmostControlAt( controls, event.x, event.y );
					const item = (carried.avatar ? view?.gameplay?.avatarInventory : view?.gameplay?.inventory)?.find(
						i => i.slot === carried.slot
					);
					if ( carried.avatar ) {
						if ( target?.id.startsWith( "slot:" ) ) {
							moveAvatar( false, carried.slot, Number( target.id.slice( 5 ) ) );
						}
						// Port-only: the worn Spirit on the alchemy window says
						// to take it off (wornAlchemyNotice).
						const notice = item && panel === "Alchemy" && target?.id.startsWith( "alchemy-" ) ?
							wornAlchemyNotice( item.typeFlags ) :
							null;
						if ( notice ) hudMessages.append( hudCopy( notice ), 0xffff7070 );
						return;
					}
					// Port-only (#3907): a bag item on an SRO Macro potion row
					// or Weapon / Shield slot binds only when admitted. A
					// refused drop ends the carry like any other miss —
					// restoring it left a stuck ghost over the macro window.
					if ( item && target && sroMacroHud.isPotionItemSlot( target.id ) ) {
						sroMacroHud.bindItem( target.id, item );
						return;
					}
					if ( item && target && sroMacroHud.isGearItemSlot( target.id ) ) {
						sroMacroHud.bindGear( target.id, item );
						return;
					}
					// CIFExchange: a bag item dropped on the own side goes on the table.
					if ( item && target && !target.disabled && target.id.startsWith( "exchange-my:" ) ) {
						stageExchangeItem( item );
						return;
					}
					// CIFStall_OnInventorySlotDrop 5A11C0: a bag item dropped on an
					// empty cell of the own stall asks its count and price (5A1A40).
					const stall = view?.gameplay?.stall;
					if ( item && target && !target.disabled && target.id.startsWith( "stall-slot:" ) ) {
						const slot = Number( target.id.slice( 11 ) );
						if (
							stall?.phase === "owner" && !stall.open && !stall.offers.some( row => row.slot === slot )
						) {
							openStallPrompt( {
								kind: "price",
								slot,
								bagSlot: item.slot,
								carried: item.quantity,
								quantity: String( item.quantity ),
								price: "",
								modify: false
							} );
						}
						return;
					}
					// Port-only (SRO_CONSIGNMENT): a bag item dropped on the market's
					// List an item slot is the one to sell.
					if (
						item && target && !target.disabled && item.slot >= MARKET_BAG_FIRST_SLOT &&
						(target.id === "market-sell-pick" || target.id === "market-sell-clear")
					) {
						activateMarket( "market-sell-slot:" + item.slot );
						return;
					}
					if (
						item && target && !target.disabled && panel === "Alchemy" && target.id.startsWith( "alchemy-" )
					) {
						activate( "alchemy-slot:" + item.slot );
						return;
					}
					// Port-only: a bag item dropped on a wolf gear slot is worn; the
					// server refuses anything a wolf cannot wear.
					if ( item && target && !target.disabled && target.id.startsWith( "pet-gear:" ) ) {
						sendGameplay( {
							kind: "cos-training",
							gid: cosGid,
							operation: PET_TRAINING_OP.equip,
							arg: item.slot
						} );
						return;
					}
					// 6EB570: an inventory item dropped on the grant window's slot.
					if ( item && target?.id === "magic-option-slot" && !target.disabled && panel === GRANT_PANEL ) {
						sendGameplay( { kind: "magic-option-take", slot: item.slot } );
						return;
					}
					const room = view?.gameplay?.storage;
					if (
						item && target && !target.disabled && panel === "Storage" && room?.phase === "open" &&
						target.id.startsWith( "storage-slot:" )
					) {
						// 5B0BF0: an occupied target lands on the page's first free slot.
						const slot = Number( target.id.slice( 13 ) ),
							start = slot - slot % STORAGE_PAGE_SLOTS,
							destination = room.items.some( r => r.slot === slot ) ?
								firstFreeSlot(
									room.items,
									start,
									Math.min( room.capacity, start + STORAGE_PAGE_SLOTS )
								) :
								slot;
						if ( destination !== null ) {
							sendGameplay( {
								kind: "storage-move",
								move: {
									type: STORAGE_MOVE_DEPOSIT,
									source: item.slot,
									destination,
									quantity: 0,
									gold: 0
								}
							} );
						}
						return;
					}
					if (
						item && target && !target.disabled &&
						(panel === "COS inventory" || panel === "Shop" && petBagHud.besideShop()) &&
						target.id.startsWith( "cos-slot:" )
					) {
						sendGameplay( {
							kind: "cos-transfer",
							gid: cosGid,
							toCos: true,
							source: item.slot,
							destination: Number( target.id.slice( 9 ) )
						} );
						return;
					}
					// Port-only (#3906): drop a matching elixir onto the open Magic Cube.
					if (
						item && target && !target.disabled && magicCubeHud.cubeSlot() !== null &&
						(target.id.startsWith( "magic-cube-slot:" ) || target.id === "magic-cube-body")
					) {
						const cubeSlot = magicCubeHud.cubeSlot()!,
							cube = view?.gameplay?.inventory.find( row => row.slot === cubeSlot );
						if ( cube && magicCubeMatchesFilter( cube, item ) ) {
							sendGameplay( {
								kind: "magic-cube-push",
								source: item.slot,
								cubeSlot,
								quantity: item.quantity
							} );
						}
						return;
					}
					if ( item && target && panel === "Shop" && target.id.startsWith( "shop-" ) ) {
						openShopSale( item );
						return;
					}
					if ( target?.id.startsWith( "avatar:" ) ) {
						// The extension gear dropped on the avatar window
						// while a Spirit is worn is refused with its line;
						// the drop equips nothing and sends nothing.
						if (
							item && view?.gameplay?.avatarInventory?.some( row =>
								spiritExtensionWornNotice( item.typeFlags, row.typeFlags ) !== null
							)
						) {
							hudMessages.append(
								hudCopy( "UIIT_MSG_NASRUN_WEAR_EXTENSION_ITEM_NOT_USE" ),
								0xffff7070
							);
							return;
						}
						moveAvatar( true, carried.slot );
						return;
					}
					const game = view.gameplay!, equipmentEnd = game.equipmentSlotCount ?? 13;
					if (
						item && item.slot >= equipmentEnd && target && !target.disabled &&
						(target.id === "equipment-drop-zone" ||
							target.id.startsWith( "slot:" ) && Number( target.id.slice( 5 ) ) < equipmentEnd)
					) {
						const destination = equipmentDropSlot(
							item.typeFlags,
							game.inventory,
							target.id.startsWith( "slot:" ) ? Number( target.id.slice( 5 ) ) : undefined
						);
						if ( destination !== undefined ) {
							sendGameplay( {
								kind: "inventory-move",
								source: item.slot,
								destination,
								quantity: item.quantity
							} );
						}
						dirty = true;
						return;
					}
					if (
						item && !target && !blocks.some( r => containsPoint( r, event.x, event.y ) ) && event.x >= 0 &&
						event.y >= 0 && event.x < view.width && event.y < view.height
					) {
						if ( item.slot >= equipmentEnd ) {
							groundDrop = { slot: item.slot, refObjId: item.refObjId };
							for ( const key of [ "UIIT_MSG_DROP_WARNING_1", "UIIT_MSG_DROP_WARNING_2" ] ) {
								hudMessages.append( hudCopy( key ) );
							}
						} else {hudMessages.append(
								hudCopy( "UIIT_MSG_STRGERR_CANT_DROP_EQUIPED_ITEM_DIRECTLY" )
							);}
						dirty = true;
						return;
					}
					// Port-only, not native (owner 2026-11-21: the default, no row): a
					// drop on the other page's tab sends the item to that page's first
					// free slot; the original's tabs answer a press only.
					if ( item && target?.id.startsWith( "inventory-page:" ) && !target.disabled ) {
						const page = Number( target.id.slice( 15 ) ),
							destination = bagTabDropSlot(
								game.inventory,
								game.inventorySlotCount ?? 0,
								equipmentEnd,
								page,
								carried.slot
							);
						if ( destination !== null ) {
							inventoryPage = page;
							sendGameplay( {
								kind: "inventory-move",
								source: carried.slot,
								destination,
								quantity: item.quantity
							} );
						}
						dirty = true;
						return;
					}
					if (
						item && target?.id.startsWith( "slot:" ) && !target.disabled &&
						Number( target.id.slice( 5 ) ) !== carried.slot
					) {
						sendGameplay( {
							kind: "inventory-move",
							source: carried.slot,
							destination: Number( target.id.slice( 5 ) ),
							quantity: item.quantity
						} );
					}
				}
				return;
			}
			if ( event.kind === "double-activate" && (event.ctrl || event.shift || event.alt) ) return;
			if ( event.kind === "double-activate" && view?.gameplay && !view.gameplay.inventoryPending ) {
				// Port-only, not native (owner decision 2026-10-24): double-click
				// stages a bag item into the open exchange, as a drop does.
				if (
					experimental.state().saved.exchangeClickShortcuts && view.gameplay.exchange?.open &&
					event.id.startsWith( "slot:" )
				) {
					const item = view.gameplay.inventory.find( i => i.slot === Number( event.id.slice( 5 ) ) );
					if (
						item && item.slot >= (view.gameplay.equipmentSlotCount ?? 13) && stageExchangeItem( item )
					) {
						dirty = true;
						return;
					}
				}
				if ( panel === "Shop" && event.id.startsWith( view.gameplay.shop?.cosGid ? "cos-slot:" : "slot:" ) ) {
					const item = merchantRows( view.gameplay ).find( r =>
						r.slot === Number( event.id.slice( event.id.indexOf( ":" ) + 1 ) )
					);
					if ( item ) {
						openShopSale( item );
						dirty = true;
					}
					return;
				}
				if ( panel === "Alchemy" && event.id.startsWith( "slot:" ) ) {
					activate( "alchemy-slot:" + event.id.slice( 5 ) );
					dirty = true;
					return;
				}
				if ( panel === GRANT_PANEL && event.id.startsWith( "slot:" ) ) {
					sendGameplay( { kind: "magic-option-take", slot: Number( event.id.slice( 5 ) ) } );
					dirty = true;
					return;
				}
				if (
					panel === "COS inventory" &&
						(event.id.startsWith( "slot:" ) || event.id.startsWith( "cos-slot:" )) ||
					panel === "Shop" && petBagHud.besideShop() && event.id.startsWith( "cos-slot:" )
				) {
					const to = event.id.startsWith( "slot:" );
					if ( to ) {
						inventorySlot = Number( event.id.slice( 5 ) );
						cosSlot = -1;
					} else {
						cosSlot = Number( event.id.slice( 9 ) );
						inventorySlot = -1;
					}
					activate( to ? "to-cos" : "from-cos" );
					return;
				}
			}
			if ( event.kind === "drag" && event.id === "guild-notice-scroll-thumb" && guildNoticeHud.isOpen() ) {
				const track = controls.find( c => c.id === "guild-notice-scroll-down" );
				const up = controls.find( c => c.id === "guild-notice-scroll-up" );
				if ( track && up ) guildNoticeHud.drag( event.dy, track.rect[1] - up.rect[1] - 32 );
				dirty = true;
				return;
			}
			if (
				event.kind === "drag" && event.id === "guild-gp-history-scroll-thumb" && panel === "Guild" &&
				guildTab === 7
			) {
				const track = controls.find( c => c.id === "guild-gp-history-scroll-down" );
				const up = controls.find( c => c.id === "guild-gp-history-scroll-up" );
				const travel = track && up ? track.rect[1] - up.rect[1] - 32 : 0;
				if ( travel > 0 && gpHistoryRange > 0 ) {
					gpHistoryOffset = Math.max(
						0,
						Math.min( gpHistoryRange, gpHistoryOffset + event.dy * gpHistoryRange / travel )
					);
				}
				dirty = true;
				return;
			}
			if (
				event.kind === "drag" &&
				[ "war-scroll-thumb", "war-members-thumb", "war-combo-thumb" ].includes( event.id ) &&
				controls.some( c => c.id === event.id )
			) {
				const state = guildWarHud.state(), social = view?.gameplay?.social;
				const target = event.id === "war-combo-thumb" ?
					"combo" :
					event.id === "war-members-thumb" ?
					"members" :
					"enemies";
				const count = target === "combo" ?
					[ 8, 32, 25, 7 ][state.combo - 23] ?? 0 :
					target === "members" ?
					social?.guild?.members.length ?? 0 :
					social?.wars?.length ?? 0;
				// Port-only, not native (v1.696 interface, #5118): the later lists' rows and tracks.
				const later = skin.v1696() && target !== "combo" ? v1696WarScroll( target, guildTab ) : null;
				const visible = later?.visible ?? (target === "combo" ?
					(state.combo === 23 ? 8 : 7) :
					target === "members" ?
					3 :
					guildTab === 2 ?
					6 :
					9);
				const travel = later?.track ?? (target === "combo" ?
					visible * 18 - 48 :
					target === "members" ?
					24 :
					guildTab === 2 ?
					93 :
					159);
				guildWarHud.scroll( target, event.dy * Math.max( 0, count - visible ) / travel, count, visible );
				dirty = true;
				return;
			}

			if ( event.kind === "drag" && panel === "Auto Potion" && autoPotion.drag( event.id, event.dy, controls ) ) {
				dirty = true;
				return;
			}
			if (
				event.kind === "drag" && panel === "Experimental" && experimental.handleDrag(
					event.id,
					event.dy,
					experimentalRange( view?.session, view?.gameplay ),
					experimentalTabsFor( view?.session, view?.gameplay )[experimental.state().tab],
					controls
				)
			) {
				dirty = true;
				return;
			}
			if ( event.kind === "drag" && event.id === "option-video-thumb" && panel === "Option" && optionTab === 0 ) {
				const max = skin.v1696() && v1696Resources.resUiWindow( "optionwnd" ) ?
					videoScrollMaxV1696( VIDEO_SCROLL_MAX + VIDEO_VISIBLE_ROWS ) :
					VIDEO_SCROLL_MAX;
				videoScroll = Math.max( 0, Math.min( max, videoScroll + event.dy * max / 129 ) );
				videoCombo = VIDEO_COMBO_CLOSED;
				dirty = true;
				return;
			}
			if ( event.kind === "drag" && event.id === "option-input-thumb" && panel === "Option" && optionTab === 3 ) {
				const max = skin.v1696() && v1696Resources.resUiWindow( "optionwnd" ) ?
					inputScrollMaxV1696( INPUT_LABEL_COUNT ) :
					12;
				bindingScroll = Math.max( 0, Math.min( max, bindingScroll + event.dy * max / 101 ) );
				dirty = true;
				return;
			}
			if (
				event.kind === "drag" && event.id.startsWith( "option-scroll:" ) && event.id.endsWith( "-thumb" ) &&
				panel === "Option" && optionTab === 4
			) {
				const group = Number( event.id.slice( 14 ).split( "-" )[0] );
				if ( group === 0 || group === 1 ) {
					const manager = hud.data()?.windows.ifoption_game?.["GDR_GAME_OPTION_SCROLLMANAGER_" + (group + 1)];
					if ( manager ) {
						const range = gameOptionScrollSteps( group );
						optionScroll[group] = gameOptionScroll(
							group,
							optionScroll[group]! +
								event.dy * range / Math.max( 1, optionListTrack( manager.rect, 5, 6 )[3] )
						);
						dirty = true;
					}
				}
				return;
			}
			if (
				event.kind === "drag" && (ITEM_SLOT_PREFIXES.some( prefix => event.id.startsWith( prefix ) ) &&
						(ITEM_CARRY_PANELS.includes( panel ) || event.id.startsWith( "arena-chest-item:" ) ||
							event.id.startsWith( "magic-cube-slot:" ) && magicCubeHud.cubeSlot() !== null) ||
					// A store offer lifts by drag only: a click still opens the purchase box.
					panel === "Shop" && event.id.startsWith( "shop-offer:" ))
			) {
				const node = controls.find( c => c.id === event.id && !c.disabled && c.draggable );
				if ( !node ) return;
				const avatar = event.id.startsWith( "avatar:" ),
					slot = event.id === "gacha-card" ?
						gachaHud.frame( gachaInput() ).cardSlot :
						event.id.startsWith( "stall-slot:" ) ?
						// The offer's icon is its bag item's: carriedRow reads the bag slot.
						view?.gameplay?.stall?.offers.find( row => row.slot === Number( event.id.slice( 11 ) ) )
							?.bagSlot :
						avatar ?
						view?.gameplay?.avatarInventory?.find( i =>
							avatarSocket( i.typeFlags ) === Number( event.id.slice( 7 ) )
						)?.slot :
						Number( event.id.slice( event.id.indexOf( ":" ) + 1 ) );
				if ( slot === undefined ) return;
				// Pointer carry replaces click selection; cancel/drop must not leave a second source armed.
				inventorySlot = -1;
				confirmDrop = "";
				const prior = carriedItem?.source === event.id ?
					carriedItem :
					{ source: event.id, slot, avatar, x: node.rect[0] + 16, y: node.rect[1] + 16 };
				carriedItem = { ...prior, x: prior.x + event.dx, y: prior.y + event.dy };
				dirty = true;
				return;
			}

			// Retired controls must not keep a captured drag alive behind a modal.
			if (
				event.kind === "drag" && (event.id === "npc-drag" || event.id.startsWith( "window-drag:" )) &&
				windowPlacement.takesDrag( event.id ) &&
				windowPlacement.drag( event.id, event.dx, event.dy )
			) {
				dirty = true;
				return;
			}
			// Only the published NPC window receives input; modal guards run first.
			if ( controls.some( c => c.id === "npc-close" ) ) {
				if ( (event.kind === "drag" || event.kind === "scroll") && npcPanel.event( event ) ) {
					dirty = true;
					return;
				}
				if ( event.kind === "key" && event.code === "Escape" ) {
					activate( "npc-close" );
					return;
				}
			}
			if ( event.kind === "drag" && event.id === "resurrection-drag" && view ) {
				const mutation = !!view.gameplay?.social?.resurrection?.mutation,
					layout = resurrectionLayout( view.width, view.height, resurrectionPrompt.position(), mutation ),
					next = resurrectionLayout( view.width, view.height, [
						layout.frame[0] + event.dx,
						layout.frame[1] + event.dy
					], mutation );
				resurrectionPrompt.place( [ next.frame[0], next.frame[1] ] );
				dirty = true;
				return;
			}
			if ( event.kind === "drag" && event.id === "instance-drag" && view ) {
				const frame = instanceBoxFrame( view.width, view.height, instancePrompt.position() ),
					next = instanceBoxFrame( view.width, view.height, [ frame[0] + event.dx, frame[1] + event.dy ] );
				instancePrompt.place( [ next[0], next[1] ] );
				dirty = true;
				return;
			}
			if ( event.kind === "drag" && event.id === "party-summon-drag" && view ) {
				const layout = partySummonBoxLayout( view.width, view.height, partySummonPrompt.position() ),
					next = partySummonBoxLayout( view.width, view.height, [
						layout.frame[0] + event.dx,
						layout.frame[1] + event.dy
					] );
				partySummonPrompt.place( [ next.frame[0], next.frame[1] ] );
				dirty = true;
				return;
			}
			if ( event.kind === "drag" && event.id === "party-summon-window-drag" && view ) {
				const rows = view.gameplay?.social?.summon?.rows.length ?? 0,
					layout = partySummonWindowLayout( view.width, view.height, rows, partySummonHud.position() ),
					next = partySummonWindowLayout( view.width, view.height, rows, [
						layout.frame[0] + event.dx,
						layout.frame[1] + event.dy
					] );
				partySummonHud.place( [ next.frame[0], next.frame[1] ] );
				dirty = true;
				return;
			}
			if ( event.kind === "drag" && event.id === "invite-drag" && view ) {
				const type = view.gameplay?.social?.invitation?.type,
					layout = proposalLayout( type, view.width, view.height, undefined, invitePosition ),
					position: readonly [number, number] = [ layout.frame[0] + event.dx, layout.frame[1] + event.dy ],
					next = proposalLayout( type, view.width, view.height, undefined, position );
				invitePosition = [ next.frame[0], next.frame[1] ];
				dirty = true;
				return;
			}
			if ( event.kind === "drag" && event.id === "disconnect-drag" && view ) {
				const layout = disconnectDialog( view.width, view.height, disconnectPosition ),
					next = disconnectDialog( view.width, view.height, [
						layout.frame[0] + event.dx,
						layout.frame[1] + event.dy
					] );
				disconnectPosition = [ next.frame[0], next.frame[1] ];
				dirty = true;
				return;
			}
			if (
				event.kind === "drag" && event.id === "rebirth-drag" && rebirthDue && !deathDismissed &&
				view?.session?.phase === "world"
			) {
				const war = !!fortressReviveLines( view.gameplay?.fortress, view.gameplay?.social?.guild ),
					layout = rebirthDialog( view.width, view.height, deathPosition, war ),
					next = rebirthDialog( view.width, view.height, [
						layout.frame[0] + event.dx,
						layout.frame[1] + event.dy
					], war );
				deathPosition = [ next.frame[0], next.frame[1] ];
				dirty = true;
				return;
			}
			if (
				event.kind === "drag" && event.id === "main-popup-drag" && MAIN_POPUP_PANELS.includes( panel ) &&
				view
			) {
				if ( panel === "Academy" && skin.v1696() ) {
					windowPlacement.drag( ACADEMY_V1696_PLACEMENT, event.dx, event.dy );
					dirty = true;
					return;
				}
				const x = popupPosition?.[0] ?? Math.max( 42, view.width - 388 ),
					y = popupPosition?.[1] ??
						Math.max(
							0,
							view.height - 478 -
								underBarHud.popupLift(
									skin.v1696() &&
										!!compactHudLayout( view.width, view.height, displayClass.coarsePointer )
								)
						);
				const [px, py] = mainPopupFrame(
					view.width,
					view.height,
					[ x + event.dx, y + event.dy ],
					underBarHud.popupLift(
						skin.v1696() && !!compactHudLayout( view.width, view.height, displayClass.coarsePointer )
					)
				);
				popupPosition = [ px, py ];
				dirty = true;
				return;
			}
			if ( view?.session?.phase === "disconnected" ) {
				if ( event.kind === "activate" && event.id === "disconnect-confirm" ) activate( event.id );
				else if ( event.kind === "key" && event.code === "Enter" ) activate( "disconnect-confirm" );
				else if ( event.kind === "hover" ) {
					hover = event.id === "disconnect-confirm" ? event.id : null;
					dirty = true;
				} else if ( event.kind === "press" ) {
					pressed = event.id === "disconnect-confirm" ? event.id : null;
					dirty = true;
				} else if ( event.kind === "focus" ) {
					focus = event.id === "disconnect-confirm" ? event.id : null;
					dirty = true;
				}
				return;
			}
			// A proposal box (an invitation or the resurrection question) is modal.
			const proposalOpen = !flexible &&
				controls.some( c =>
					c.id === "invite-drag" || c.id === "resurrection-drag" || c.id === "instance-drag"
				);
			if ( (event.kind === "drag" || event.kind === "scroll") && proposalOpen ) {
				return;
			}
			if (
				view?.session?.phase === "world" && (event.kind === "drag" || event.kind === "scroll") &&
				controls.some( c => c.id === STALL_CHAT_TEXT ) &&
				(stallChatScroll.event( event ) || stallMemberScroll.event( event ))
			) {
				dirty = true;
				return;
			}
			if (
				view?.session?.phase === "world" &&
				(event.kind === "drag" || event.kind === "scroll" && !wheelClaimedByWindow( event.x, event.y )) &&
				((controls.some( c => c.id === "chat-text" ) && chatScroll.event( event )) ||
					(controls.some( c => c.id === "status-panel" ) && statusScroll.event( event )))
			) {
				dirty = true;
				return;
			}
			if ( (panel === "Skills" || withdrawal.active()) && !withdrawal.confirming() ) {
				const next = scrollSkillsWindow( event, controls, hud.data()?.skillUi, selectedMastery, skillScroll );
				if ( next !== null ) {
					skillScroll = next;
					dirty = true;
					return;
				}
			}
			if ( event.kind === "drag" && event.id === "quest-scroll-thumb" && panel === "Quests" ) {
				const up = controls.find( c => c.id === "quest-scroll-up" ),
					down = controls.find( c => c.id === "quest-scroll-down" );
				if ( up && down ) {
					const travel = Math.max( 1, down.rect[1] - up.rect[1] - up.rect[3] - down.rect[3] );
					questList?.dragScroll( event.dy * questList.maxScroll() / travel );
				}
				dirty = true;
				return;
			}
			if ( event.kind === "drag" && event.id === "fortress-map-pan" && panel === FORTRESS_MAP_PANEL ) {
				fortressMapHud.drag( event.dx, event.dy );
				dirty = true;
				return;
			}
			if ( event.kind === "drag" ) {
				if ( panel === "Map" ) {
					mapHud.drag( event, displayClass.coarsePointer ? view?.gameplay?.pose : undefined );
					dirty = true;
					return;
				}
				if ( panel !== "Game Guide" ) return;
				if ( gameGuide.drag( event.id, [ event.dx, event.dy ], guideScreen() ) ) dirty = true;
				return;
			}
			if ( event.kind === "scroll" && panel === "Option" && (optionTab === 0 || optionTab === 3) ) {
				const page = hud.data()?.windows[optionTab === 0 ? "ifoption_video" : "ifoption_input"],
					node = page && Object.values( page ).find( n => n.type === "CIFScrollManager" );
				if ( node ) {
					const x = optionOrigin()[0] + 11 + node.rect[0], y = optionOrigin()[1] + 62 + node.rect[1];
					if ( event.x >= x && event.x < x + node.rect[2] && event.y >= y && event.y < y + node.rect[3] ) {
						if ( optionTab === 0 ) {
							const max = skin.v1696() && v1696Resources.resUiWindow( "optionwnd" ) ?
								videoScrollMaxV1696( VIDEO_SCROLL_MAX + VIDEO_VISIBLE_ROWS ) :
								VIDEO_SCROLL_MAX;
							videoScroll = Math.max( 0, Math.min( max, videoScroll + Math.sign( event.delta ) ) );
							videoCombo = VIDEO_COMBO_CLOSED;
						} else {
							const max = skin.v1696() && v1696Resources.resUiWindow( "optionwnd" ) ?
								inputScrollMaxV1696( INPUT_LABEL_COUNT ) :
								12;
							bindingScroll = Math.max( 0, Math.min( max, bindingScroll + Math.sign( event.delta ) ) );
						}
						dirty = true;
					}
				}
				return;
			}
			if ( event.kind === "scroll" ) {
				if ( panel === "Auto Potion" && autoPotion.state().combo ) {
					if ( autoPotion.wheel( event.x, event.y, event.delta, controls ) ) dirty = true;
					return;
				}
				if ( panel === "Option" && optionTab === 4 ) {
					const px = optionOrigin()[0] + 11, py = optionOrigin()[1] + 62;
					for ( const group of [ 0, 1 ] ) {
						const node = hud.data()?.windows.ifoption_game
							?.["GDR_GAME_OPTION_SCROLLMANAGER_" + (group + 1)];
						if (
							node && event.x >= px + node.rect[0] && event.x < px + node.rect[0] + node.rect[2] &&
							event.y >= py + node.rect[1] && event.y < py + node.rect[1] + node.rect[3]
						) {
							optionScroll[group] = gameOptionScroll(
								group,
								optionScroll[group]! + Math.sign( event.delta )
							);
							dirty = true;
						}
					}
					return;
				}
				if ( panel === "Game Guide" && gameGuide.wheel( [ event.x, event.y ], event.delta, guideScreen() ) ) {
					dirty = true;
				}
				return;
			}
			if ( proposalOpen ) {
				if ( event.kind === "key" || event.kind === "edit" || event.kind === "double-activate" ) return;
				if ( event.id !== null && !controls.some( c => c.id === event.id ) ) return;
			}
			if ( event.kind === "activate" ) {
				// 570120 / 567290: CTRL shop transaction takes priority over SHIFT/ALT.
				// A CTRL buy asks for one package when it holds several items, else
				// for the item's MaxStack (ItemData +0x1A8, the first ItemData column),
				// so equipment buys one. The quantity editor's purchaseLimit (6C0540)
				// is not a CTRL input.
				if (
					event.ctrl && panel === "Shop" && view?.gameplay?.shop &&
					(event.id.startsWith( "shop-offer:" ) ||
						event.id.startsWith( view.gameplay.shop.cosGid ? "cos-slot:" : "slot:" ))
				) {
					const game = view.gameplay, shop = game.shop!;
					if ( game.inventoryPending || shop.error || game.target !== shop.npc ) return;
					if ( event.id.startsWith( "shop-offer:" ) ) {
						const buy = quickPurchase( game, Number( event.id.slice( 11 ) ) );
						if ( buy?.warning ) shopWarning = buy.warning;
						if ( buy?.command ) sendGameplay( buy.command );
					} else {
						const item = merchantRows( game ).find( row =>
							row.slot === Number( event.id.slice( event.id.indexOf( ":" ) + 1 ) )
						);
						if ( item ) {
							// 567290: mall (ItemTid_IsMallItem) and rare (CSOItemData_IsRare)
							// items refuse a quick sell.
							if (
								itemIsMallItem( item ) || itemIsRare( item, game.levelCap === EXPANSION_LEVEL_CAP ) ||
								item.summon?.state === 2
							) {
								message = hud.data()?.strings["UIIT_MSG_STRGERR_CANT_QUICKSELL_CASHITEM"] ?? "";
								dirty = true;
								return;
							}
							openShopSale( item, true );
						}
					}
					carriedItem = null;
					inventorySlot = -1;
					dirty = true;
					return;
				}
				// Ctrl+click stages a bag item into the open exchange, as a drop
				// on the table does: port-only, not native (owner decision
				// 2026-10-24); the original stages by drag and drop only.
				if (
					event.ctrl && experimental.state().saved.exchangeClickShortcuts && view?.gameplay &&
					view.gameplay.exchange?.open && event.id.startsWith( "slot:" )
				) {
					const item = view.gameplay.inventory.find( i => i.slot === Number( event.id.slice( 5 ) ) );
					if (
						item && item.slot >= (view.gameplay.equipmentSlotCount ?? 13) && stageExchangeItem( item )
					) {
						carriedItem = null;
						inventorySlot = -1;
						dirty = true;
						return;
					}
				}
				// Ctrl+click moves an item across the open warehouse as right-click
				// does: port-only, not native (owner decision 2026-10-10).
				if (
					event.ctrl && panel === "Storage" && view?.gameplay &&
					(event.id.startsWith( "slot:" ) || event.id.startsWith( "storage-slot:" ))
				) {
					const move = storageQuickMove(
						event.id,
						view.gameplay,
						{
							page: storagePanel.page( view.gameplay.storage?.capacity ?? 0 ),
							autoStack: view.gameplay.storageAutoStack === true
						}
					);
					if ( move ) {
						sendGameplay( { kind: "storage-move", move } );
						followStorageMove( move, view.gameplay );
					}
					carriedItem = null;
					inventorySlot = -1;
					dirty = true;
					return;
				}
				// Ctrl+click moves an item across the open pet bag as To Pet / From
				// Pet do with no slot chosen, so the worker picks the destination
				// (cosQuickDestination); the bag side is the inventory window's
				// slot: rows, as the Alt+click sibling reads them. Port-only, not
				// native: the warehouse rule extended to the pet (owner decision
				// 2026-10-10).
				if (
					event.ctrl && panel === "COS inventory" && view?.gameplay &&
					(event.id.startsWith( "cos-slot:" ) ||
						event.id.startsWith( "slot:" ) &&
							Number( event.id.slice( 5 ) ) >= (view.gameplay.equipmentSlotCount ?? 13))
				) {
					const toCos = event.id.startsWith( "slot:" ),
						slot = Number( event.id.slice( event.id.indexOf( ":" ) + 1 ) );
					inventorySlot = toCos ? slot : -1;
					cosSlot = toCos ? -1 : slot;
					activate( toCos ? "to-cos" : "from-cos" );
					carriedItem = null;
					inventorySlot = -1;
					cosSlot = -1;
					dirty = true;
					return;
				}
				// Ctrl+click puts a bag item into the open alchemy window as
				// double-click does: port-only, not native (owner decision 2026-10-10).
				if ( event.ctrl && panel === "Alchemy" && event.id.startsWith( "slot:" ) ) {
					activate( "alchemy-slot:" + event.id.slice( 5 ) );
					carriedItem = null;
					inventorySlot = -1;
					dirty = true;
					return;
				}
				// Ctrl+click puts a bag item into the open market's List an item
				// (port-only, not native: SRO_CONSIGNMENT).
				if (
					event.ctrl && marketHud.isOpen() && event.id.startsWith( "slot:" ) &&
					Number( event.id.slice( 5 ) ) >= MARKET_BAG_FIRST_SLOT
				) {
					activateMarket( "market-sell-slot:" + event.id.slice( 5 ) );
					carriedItem = null;
					inventorySlot = -1;
					return;
				}
				if (
					event.shift && event.id.startsWith( "slot:" ) &&
					[ "Inventory", "Shop", "COS inventory", "Storage" ].includes( panel )
				) {
					const game = view?.gameplay,
						item = game?.inventory.find( i => i.slot === Number( event.id.slice( 5 ) ) );
					// 567A83 -> 59C050: Shift-click etc stacks; never split timed services.
					if (
						item && !game?.inventoryPending && !exchangeCount &&
						item.slot >= (game?.equipmentSlotCount ?? 13) &&
						(item.typeFlags & 0x7e) === 0x6c && item.quantity > 1 &&
						!((item.typeFlags & 0xfffe) === 0x7eec && ((item.tooltip?.fields.itemParam6_2b0 ?? 0) & 2))
					) {
						splitStack = { slot: item.slot, refObjId: item.refObjId, quantity: item.quantity };
						splitAmount = "1";
						carriedItem = null;
						inventorySlot = -1;
						focusAndSelect( "split-amount", 0, 1 );
						dirty = true;
					}
					return;
				}
				// Port-only, not native (SRO_CHAT_ITEM_LINKS): with a chat editor
				// focused, Alt+click links the item into the line instead of the
				// native pet transfer below.
				if ( event.alt && insertChatLink( event.id ) ) {
					dirty = true;
					return;
				}
				if ( event.alt && (event.id.startsWith( "slot:" ) || event.id.startsWith( "cos-slot:" )) ) {
					if ( panel === "COS inventory" || panel === "Shop" && petBagHud.besideShop() ) {
						if ( event.id.startsWith( "slot:" ) ) {
							inventorySlot = Number( event.id.slice( 5 ) );
							cosSlot = -1;
							activate( "to-cos" );
						} else {
							cosSlot = Number( event.id.slice( 9 ) );
							inventorySlot = -1;
							activate( "from-cos" );
						}
						dirty = true;
					}
					return;
				}
				if ( !composing ) activate( event.id );
			} else if ( event.kind === "right-activate" ) {
				if (
					view?.session?.phase !== "world" || !view.gameplay ||
					!controls.some( c => c.id === event.id && c.rightActivate && !c.disabled )
				) return;
				// 564030 cancels an active carry before dispatching the pressed icon.
				if ( carriedItem || carriedShortcut || carriedMacroSlot || clearHotbar ) {
					carriedItem = null;
					carriedShortcut = null;
					carriedMacroSlot = null;
					clearHotbar = false;
					dirty = true;
					return;
				}
				// Port-only (SRO_V1696_SOCIAL): the v1.696 listing member card.
				if ( partyMatching.showCard( event.id ) ) {
					dirty = true;
					return;
				}
				// Port-only pet gear: right-click takes a worn piece off (pet-training.ts).
				if ( event.id.startsWith( "pet-gear:" ) ) {
					sendGameplay( {
						kind: "cos-training",
						gid: cosGid,
						operation: PET_TRAINING_OP.unequip,
						arg: Number( event.id.slice( 9 ) )
					} );
					dirty = true;
					return;
				}
				// CIFCOSStatus_OnRightButtonRelease (6A9E40) selects the companion
				// and makes it the player's target.
				if ( event.id.startsWith( "cos-status:" ) ) {
					const gid = Number( event.id.slice( 11 ) );
					cosHud.select( gid );
					bindCosWindow();
					sendGameplay( { kind: "cos-select", gid } );
					sendGameplay( { kind: "select", gid } );
					dirty = true;
					return;
				}
				// 564030 case 1 (control message 0x25, set at 6A3B75) -> 6F2520 -> 6A2350:
				// CIFSlotWithHelp_OnRightReleaseUse (5650A0) dispatches the COS command row.
				if ( event.id.startsWith( "cos-command:" ) ) {
					executeCosCommand( Number( event.id.slice( 12 ) ) );
					return;
				}
				if ( event.id.startsWith( "action:" ) ) {
					executeAction( Number( event.id.slice( 7 ) ) );
					return;
				}
				if ( event.id.startsWith( "skill:" ) ) {
					executeSkill( Number( event.id.slice( 6 ) ) );
					return;
				}
				if ( event.id.startsWith( "hotbar:" ) ) {
					activate( event.id );
					return;
				}
				if (
					panel === "Storage" && (event.id.startsWith( "slot:" ) || event.id.startsWith( "storage-slot:" ))
				) {
					const move = storageQuickMove(
						event.id,
						view.gameplay,
						{
							page: storagePanel.page( view.gameplay.storage?.capacity ?? 0 ),
							autoStack: view.gameplay.storageAutoStack === true
						}
					);
					if ( move ) {
						sendGameplay( { kind: "storage-move", move } );
						followStorageMove( move, view.gameplay );
					}
					return;
				}
				if ( event.id.startsWith( "slot:" ) ) {
					const item = view.gameplay.inventory.find( row => row.slot === Number( event.id.slice( 5 ) ) );
					// Port-only, not native (owner decision 2026-10-24): right-click
					// stages a bag item into the open exchange, as a drop does.
					if (
						item && experimental.state().saved.exchangeClickShortcuts &&
						view.gameplay.exchange?.open && item.slot >= (view.gameplay.equipmentSlotCount ?? 13) &&
						stageExchangeItem( item )
					) {
						dirty = true;
						return;
					}
					if ( item && isAvatarItem( item.typeFlags, item.codename ) ) moveAvatar( true, item.slot );
					else if ( item && (socketSkillHud.press( item ) || useInventorySlot( item.slot )) ) dirty = true;
					return;
				}
				if ( event.id.startsWith( "avatar:" ) ) {
					const item = view.gameplay.avatarInventory?.find( row =>
						avatarSocket( row.typeFlags ) === Number( event.id.slice( 7 ) )
					);
					if ( item ) moveAvatar( false, item.slot );
					return;
				}
				const cancel = buffBoard(
					view.gameplay,
					view.simulationTimeMs ?? 0,
					undefined,
					undefined,
					undefined,
					hudCopy
				)
					.find( row => row.id === event.id )
					?.cancel;
				if ( !cancel ) return;
				if ( cancel.mode === "confirm" ) {
					buffDismiss = { skillId: cancel.skillId, instance: cancel.instance };
					dirty = true;
				} else sendGameplay( { kind: "effect-cancel", skillId: cancel.skillId, token: cancel.token } );
			} else if ( event.kind === "double-activate" ) {
				if ( event.shift ) return;
				if ( event.id.startsWith( "avatar:" ) ) {
					const item = view?.gameplay?.avatarInventory?.find( i =>
						avatarSocket( i.typeFlags ) === Number( event.id.slice( 7 ) )
					);
					if ( item ) moveAvatar( false, item.slot );
					return;
				}
				if ( event.id.startsWith( "action:" ) ) {
					executeAction( Number( event.id.slice( 7 ) ) );
					return;
				}
				if ( event.id.startsWith( "slot:" ) && view?.gameplay ) {
					const avatar = view.gameplay.inventory.find( i =>
						i.slot === Number( event.id.slice( 5 ) ) && isAvatarItem( i.typeFlags, i.codename )
					);
					if ( avatar ) {
						moveAvatar( true, avatar.slot );
						return;
					}
					if ( useInventorySlot( Number( event.id.slice( 5 ) ) ) ) dirty = true;
					return;
				}
				if ( !composing && serverList && event.id.startsWith( "server:" ) ) {
					activate( event.id );
					if ( !pending && servers.some( row => row.id === serverDraft && row.operating ) ) clickSound();
					acceptServer();
				}
			} else if ( event.kind === "hover" ) {
				hover = event.id;
				sroMacroHud.skillHover( experimental.state().saved.macroSkillEditor ? hover : null );
				dirty = true;
			} else if ( event.kind === "press" ) {
				pressed = event.id;
				dirty = true;
			} else if ( event.kind === "focus" ) {
				focus = event.id;
				if ( !focus ) composing = false;
				dirty = true;
			} else if ( event.kind === "edit" ) {
				if ( partyMatching.edit( event.id, event.value ) ) {}
				else if ( partyForm.edit( event.id, event.value ) ) {}
				else if ( academyForm.edit( event.id, event.value ) ) {}
				else if ( event.id === "experimental-ui-scale" && panel === "Experimental" ) {
					// Port-only, not native: the range control reports the slider's
					// stop; the draft helper snaps or rejects it.
					experimental.setUiScale( Number( event.value ) );
				} else if ( event.id.startsWith( "option-audio:" ) && panel === "Option" ) {
					const key = event.id.slice( 13 ), n = Number( event.value );
					if (
						(key === "bgm" || key === "effects" || key === "environment") && Number.isInteger( n ) &&
						n >= 0 && n <= AUDIO_SLIDER_MAX
					) updateAudioDraft( { ...audioDraft, [key]: audioSliderLevel( n ) } );
				} else if ( event.id.startsWith( MACRO_ID + "slider:" ) ) {
					sroMacroHud.slidePotion( event.id, Number( event.value ) );
				} else if ( autoPotion.edit( event.id, event.value ) ) {
					// A slider of the Auto Potion window.
				} else if ( event.id.startsWith( "market-" ) && marketHud.edit( event.id, event.value ) ) {
					// Port-only (#3529): the market's search, price and offer fields.
				} else if ( event.id === BLOCK_NAME_ID ) {
					blockList.edit( event.value );
				} else if ( event.id === "pet-name" && petNameDialog?.phase === "input" ) {
					petNameInput = event.value.slice( 0, PET_NAME_MAX );
				} else if ( event.id === "friend-name" && friendDialog === "add" ) {
					friendInput = event.value.slice( 0, FRIEND_NAME_LIMIT );
				} else if ( event.id === "letter-receiver" && letterHud.drafting() ) {
					letterHud.editDraft( event.id, event.value );
				} else if ( event.id === LETTER_BODY_EDIT && letterHud.drafting() ) {
					letterHud.editDraft( event.id, event.value );
				} else if ( event.id === "academy-name" ) academyName = event.value;
				else if ( event.id === "alchemy-quantity" ) alchemyQuantity = event.value;
				else if ( event.id === FORTRESS_TAX_RATE && panel === FORTRESS_TAX_PANEL ) {
					// The slider's position is the ratio plus 20 (664C00).
					fortressTaxHud.slide( Number( event.value ) + FORTRESS_TAX_MIN );
				} else if ( event.id === "shop-quantity" ) {
					const game = view?.gameplay;
					const quote = merchantQuote(
						shopChoice,
						game?.shop,
						merchantRows( game ),
						event.value,
						game?.progression?.gold
					);
					// 6C0540 installs the offer limit; 521A85..521AD1 replaces an
					// oversized numeric draft with that limit before notifying the
					// dialog. Keep the displayed amount and the submitted quote equal.
					const digits = event.value.replace( /[^0-9]/g, "" );
					if ( quote ) shopQuantity = digits ? String( Math.min( quote.maximum, Number( digits ) ) ) : "";
				} else if ( event.id === "split-amount" && splitStack ) {
					const raw = event.value.replace( /[^0-9]/g, "" ).slice( 0, 5 );
					splitAmount = raw ? String( Math.min( splitStack.quantity - 1, Number( raw ) ) ) : "";
				} else if ( event.id === "exchange-count" && exchangeCount ) {
					const raw = event.value.replace( /[^0-9]/g, "" ).slice( 0, 5 );
					exchangeAmount = raw ? String( Math.min( exchangeCount.quantity, Number( raw ) ) ) : "";
				} else if ( event.id === "gold-amount" ) {
					// A withdrawal draws on the warehouse, so its draft clamps to the
					// room's gold; the drop, exchange and deposit spend the bag's
					// (BR-261010-1655-2B68: an empty bag zeroed every withdrawal),
					// and 59A430 caps a warehouse deposit at 100,000,000
					// (0x5f5e100). SRO_RAISED_GOLD_CAPS raises that cap. The trade
					// table holds a u32 unless SRO_WIDE_TRADE_GOLD is on (#4264).
					// A withdrawal clamps to one move's width: the native u32, or
					// the shard's wider deposit cap (#6112). A draft no confirm
					// could send left the button dead on a room past the range
					// (BR-261129-1959-9E49). A ground drop clamps to the item
					// move's native ceiling over the bag's gold: an oversized
					// draft confirmed fine and the drop silently landed at the
					// ceiling instead of the typed amount (#4901).
					const raw = event.value.replace( /[^0-9]/g, "" ).slice( 0, 20 ),
						carried = BigInt( view?.gameplay?.progression?.gold ?? 0 ),
						depositCap = storageGoldDepositLimit( view?.gameplay?.storageGoldDepositLimit ),
						room = BigInt( view?.gameplay?.storage?.gold ?? 0 ),
						withdrawCap = storageGoldWithdrawLimit( view?.gameplay?.storageGoldDepositLimit ),
						limit = goldDialog === "withdraw" ?
							(room > withdrawCap ? withdrawCap : room) :
							goldDialog === "deposit" && carried > depositCap ?
							depositCap :
							goldDialog === "drop" && carried > NATIVE_GOLD_DROP_MAX ?
							NATIVE_GOLD_DROP_MAX :
							goldDialog === "exchange" && view?.gameplay?.wideTradeGold !== true &&
								carried > NATIVE_TRADE_GOLD_MAX ?
							NATIVE_TRADE_GOLD_MAX :
							carried;
					goldAmount = raw ? String( BigInt( raw ) > limit ? limit : BigInt( raw ) ) : "";
					confirmDrop = "";
				} else if ( event.id === "social-name" ) socialName = event.value;
				else if ( event.id === "social-subject" ) socialSubject = event.value;
				else if ( event.id === "social-contents" ) socialContents = event.value;
				else if ( event.id === "guild-introduce-text" ) guildIntroduceDraft = event.value;
				else if ( event.id === "social-amount" ) socialAmount = event.value;
				else if ( event.id === STALL_CHAT_TEXT ) stallHud.typeChat( event.value );
				else if ( event.id === STALL_PROMPT_TEXT ) stallHud.type( "text", event.value );
				else if ( event.id === "war-name" || event.id === "war-money" ) {
					guildWarHud.type( event.id, event.value, Number( view?.gameplay?.progression?.gold ?? 0 ) );
				} else if ( event.id === STALL_PROMPT_QUANTITY ) stallHud.type( "quantity", event.value );
				else if ( event.id === STALL_PROMPT_PRICE ) stallHud.type( "price", event.value );
				else if ( event.id === "exchange-gold" ) {
					exchangeHud.type( event.value, Number( view?.gameplay?.progression?.gold ?? 0 ) );
				} else if ( event.id === "gm-input" ) consoleText = event.value;
				else if ( event.id === "chat-text" ) {
					chatText = chatLinkHud.edited( "chat-text", chatText, event.value.slice( 0, 100 ) );
				} else if ( event.id === "chat-target" ) chatTarget = event.value;
				else if ( event.id === "account" ) account = event.value;
				else if ( event.id === "password" ) password = event.value;
				else if ( event.id === "endpoint" ) {
					endpoint = event.value;
					servers = [];
					selectedServer = "";
					serversRequested = false;
				}
				// Keep the normalized range in slots 0/1; slot 2 retains the browser's active endpoint.
				selection = [ event.start, event.end, event.direction === "backward" ? event.start : event.end ];
				composing = event.composing;
				dirty = true;
			} else if ( event.kind === "key" ) {
				if ( event.code === "Escape" ) {
					if ( goldDialog ) {
						goldDialog = false;
						focus = null;
						dirty = true;
						return;
					}
					// The stall network window is game state, not a panel, so
					// the panel tail below never saw it and Escape opened the
					// System menu over it (#3150). Close it the way its own
					// close control does; a stall prompt above it has already
					// taken Escape by here, and the drawn body stays the
					// shared close every window gets (53D480).
					if ( view?.gameplay?.stall?.network.open ) {
						sendGameplay( { kind: "stall-network-open", open: false } );
						dirty = true;
						return;
					}
					// The stall window (CIFStall) is game state too: Escape
					// did nothing but open the System menu, so a player could
					// not leave a stall from the keyboard. A panel drawn beside
					// it (Inventory, or a separate window the stall leaves open) is
					// the window Escape closes first, as the topmost one; then
					// the stall's shared close sends what its close control
					// sends: leave for a visitor, close for the owner.
					const stallPhase = view?.gameplay?.stall?.phase;
					if ( !panel && (stallPhase === "owner" || stallPhase === "visitor") ) {
						activate( stallPhase === "owner" ? "stall-close" : "stall-leave" );
						dirty = true;
						return;
					}
					confirmDrop = "";
					closeServer();
					questDetailsHud.withdraw();
					if ( panel ) closePanelByPlayer();
					else if ( view?.session?.phase === "world" ) setPanel( "System" );
					inventorySlot = -1;
					dirty = true;
				} else if (
					view?.session?.phase === "world" && (!focus || !controls.some( c =>
						c.id === focus &&
						(c.kind === "text" || c.kind === "password" || c.kind === "range" || c.captureKeys)
					)) && !composing
				) {
					// 68111A: F1-F4, 1-0, Space+1-0, or the player's own keys (quickbar-keys-hud.ts).
					const shortcut = quickbarKeysHud.press( event );
					if ( shortcut !== null ) return activate( shortcut );
					const vk = virtualKey( event.code ), binding = vk ? bindings.keys.indexOf( vk ) : -1;
					if ( binding < 0 && event.code === "F9" ) {
						sight = sightMode( (sight + 1) % 3 );
						saveSight( sight );
						announceSight( sight );
						dirty = true;
						return;
					}
					// The underbar button's own tooltip, UIIT_STT_SILKMALL_SHORT_KEY,
					// reads "Item Mall(F10)". The native dispatch of that system key was
					// not located (it is not in Game_OnKeyDown or the binding table), so
					// F10 opens the mall exactly as the button does (ItemMallEvent_OpenItemMall).
					if ( binding < 0 && event.code === "F10" ) {
						activate( "item-mall" );
						return;
					}
					// Port-only, not native (SRO_CONSIGNMENT): K toggles the market
					// while no binding claims the key.
					if ( binding < 0 && vk === MARKET_HOTKEY_VK && view.gameplay?.consignment === true ) {
						activateMarket( "market-toggle" );
						return;
					}
					if ( binding < 0 && event.code === "Enter" ) {
						focusAtEnd( "chat-text", chatText );
						dirty = true;
						return;
					}
					if ( binding === 8 ) {
						activate( "berserk" );
						return;
					}
					// UIIT_CTL_REPLY_TT (key slot 20, R by default; 67A760 maps it to
					// command 0x52): 680A30 reads the reply target and, only when it
					// is set, prefills it as the whisper list does (6AC0F0).
					if ( binding === 20 ) {
						const partner = lastWhisperPartner( view.gameplay?.chat?.lines ?? [] );
						if ( partner ) beginWhisper( partner );
						dirty = true;
						return;
					}
					if ( binding === 12 ) {
						sendGameplay( { kind: "action-command", id: 1000 } );
						return;
					}
					if ( binding === 16 || binding === 17 ) {
						// 6F2520 dispatches every pet key on the active companion, not
						// on whichever one the pet window last showed.
						const record = view.gameplay?.cosRecords?.find( r =>
							r.gid === cosHud.selected() && (binding === 16 || !r.dead && r.hp > 0) &&
							(r.band === 3 || r.band === 4)
						) ?? view.gameplay?.cosRecords?.find( r =>
							(binding === 16 || !r.dead && r.hp > 0) && (r.band === 3 || r.band === 4)
						);
						if ( record ) {
							sendGameplay( { kind: binding === 16 ? "cos-cancel" : "cos-follow", gid: record.gid } );
						}
						return;
					}
					if ( binding === 15 ) {
						const game = view.gameplay;
						const local = view.entities.find( entity => entity.gid === game?.localGid );
						const record = game?.cosRecords?.find( r =>
							(r.band === 1 || r.band === 2) && !r.dead && r.hp > 0
						);
						if ( record && local ) {
							sendGameplay( {
								kind: "cos-ride",
								gid: record.gid,
								mounted: local.mountedOn !== record.gid
							} );
						}
						return;
					}
					const names: Record<number, UiPanel> = {
						0: "Character",
						1: "Inventory",
						2: "Skills",
						3: "Actions",
						4: "Party",
						5: "Quests",
						6: "Guild",
						7: "Map",
						9: "Game Guide",
						21: "Auto Potion",
						23: "Party Matching",
						24: "Alchemy"
					};
					if ( binding === 11 ) activate( "hotbar:0" );
					else if ( binding === 31 ) activate( "academy-open" );
					// Game_OnKeyDown: the pet window key (Insert, 680CE9) runs the active
					// companion's Info command through 6F2520 -> 6A2350, as the command
					// bar's button does; W (case 0x57, 680EB5) selects the next one.
					else if ( binding === 14 ) {
						executeCosCommand( COS_COMMAND_INFO );
						dirty = true;
					} else if ( binding === 22 ) {
						selectNextCompanion();
						dirty = true;
					} else if ( binding === STALL_NETWORK_BINDING && view.gameplay ) {
						// The stall network window is game state, not a panel: it draws
						// only once the worker holds it open. Setting the bare panel
						// played the open sound over a window that never drew; the key
						// toggles it as the Actions window's button does.
						sendGameplay( { kind: "stall-network-open", open: !view.gameplay.stall?.network.open } );
						dirty = true;
					} else if ( binding >= 0 && names[binding] ) {
						togglePanel( names[binding]! );
						dirty = true;
					} else if ( binding === 13 && view.gameplay ) {
						const pose = view.gameplay.pose, gid = pose ? nearestGroundItem( view.entities, pose ) : 0;
						if ( gid ) sendGameplay( { kind: "pickup", gid } );
					}
				}
			}
		},
		/*
		================
		blocks
		================
		*/
		blocks( x: number, y: number ) {
			return blocks.some( r => containsPoint( r, x, y ) );
		},
		/*
		================
		cursor

		A UI cursor mode that replaces the hover cursor everywhere, as
		CGInterface_SetCursorMode does: the armed repair hammer (0x96).
		================
		*/
		cursor(): import("@/engine/foundation/ui/world-cursor").WorldCursor | null {
			return cosHud.itemTargetCursor() ?? repairHud.cursor();
		},
		/*
		================
		step
		================
		*/
		step( next: UiView, now = 0, probe?: UiFrameProbe ): UiSemantics | null {
			probe?.uiMark?.();
			if ( guildManagerHud.observeVote( next.gameplay?.social?.guild?.votes ?? [] ) ) dirty = true;
			if ( reverseScrollHud.reconcile( next ) ) dirty = true;
			// The crest delete box dies with its bag row or the world.
			const crestAsk = crestDeleteAsk;
			if (
				crestAsk &&
				(next.session?.phase !== "world" || next.travel ||
					!next.gameplay?.inventory.some(
						row => row.slot === crestAsk.slot && row.refObjId === crestAsk.refObjId
					))
			) {
				crestDeleteAsk = null;
				dirty = true;
			}
			// The crest register box dies the same way.
			const registerAsk = crestRegisterAsk;
			if (
				registerAsk &&
				(next.session?.phase !== "world" || next.travel ||
					!next.gameplay?.inventory.some(
						row => row.slot === registerAsk.slot && row.refObjId === registerAsk.refObjId
					))
			) {
				crestRegisterAsk = null;
				dirty = true;
			}
			// The Collection Book's use box dies with its bag row or the world.
			if ( prize.refresh( next ) ) dirty = true;
			const bookAsk = collectionBook.state().ask;
			if (
				bookAsk &&
				(next.session?.phase !== "world" || next.travel ||
					!next.gameplay?.inventory.some(
						row => row.slot === bookAsk.slot && row.refObjId === bookAsk.refObjId
					))
			) {
				collectionBook.dropAsk();
				dirty = true;
			}
			quickslotTime = next.simulationTimeMs ?? now;
			if (
				cosHud.reconcileItemTarget(
					next.gameplay?.inventory ?? [],
					next.session?.phase === "world" && !next.travel
				)
			) dirty = true;
			if (
				mallUse.reconcile(
					next.gameplay?.inventory ?? [],
					next.session?.phase === "world" && !next.travel
				)
			) dirty = true;
			if (
				magicCubeHud.reconcile(
					next.gameplay?.inventory ?? [],
					next.session?.phase === "world" && !next.travel
				)
			) dirty = true;
			// 5D8C6F: the fortress smith's talk row asks its Repair All with no
			// shop open; that confirmation lives as long as the talk does.
			const talkRepair = !repairHud.armed() && !next.gameplay?.shop &&
				next.gameplay?.npcConversation?.phase === "menu" &&
				next.gameplay.npcConversation.gid === next.gameplay.target;
			if (
				(repairHud.armed() || repairHud.confirmCost() !== null) &&
				(next.session?.phase !== "world" || next.travel ||
					(!talkRepair && (!next.gameplay?.shop || next.gameplay.shop.npc !== next.gameplay.target ||
						next.gameplay.shop.error)) ||
					!((next.gameplay?.targetCapabilities ?? 0) & 8))
			) {
				repairHud.reset();
				dirty = true;
			}
			if ( disposed ) return null;
			// 683B40 creates the notice on the session's first world entry only.
			const sessionPhase = next.session?.phase;
			if ( sessionPhase !== "world" && sessionPhase !== "disconnected" && sessionPhase !== "reconnecting" ) {
				mallNotice = "pending";
				eventGate = "pending";
				eventPcRoom = "pending";
				// A restarted server may now provide pet stats after earlier requests were refused.
				petStateAsked = { ref: 0, asks: 0, atMs: 0 };
				petTrainingAskedRef = 0;
			} else if ( sessionPhase === "world" && !next.travel && mallNotice === "pending" && hud.data() ) {
				let remembered = false;
				try {
					remembered = !!mallNoticeStorage && mallNoticeClosed( mallNoticeStorage, mallNoticeRevision, {
						account,
						character: next.session?.character ?? ""
					} );
				} catch {}
				mallNotice = hud.data()!.mallNotify.open && !remembered ? "open" : "closed";
				dirty = true;
			}
			// 683B40 also creates both event windows under the same latch;
			// 546B50's Open verdict and 862a80's eligibility bit decide.
			if (
				sessionPhase === "world" && !next.travel &&
				(eventGate === "pending" || eventPcRoom === "pending") && hud.data()
			) {
				const events = hud.data()!.eventInterface;
				if ( eventGate === "pending" ) {
					eventGate = eventInterfaceShown( events.gate ) ? "open" : "closed";
					dirty = true;
				}
				if ( eventPcRoom === "pending" ) {
					eventPcRoom = next.gameplay?.eligibility?.pcRoomEvent &&
							eventInterfaceShown( events.pcroom ) ?
						"open" :
						"closed";
					dirty = true;
				}
			}
			// 0x366A reset -> CGInterface_CloseTransientWindowsOnReset (685400) destroys
			// the ItemMall section. A world transfer starting is that reset here.
			if ( next.travel && !view?.travel && itemMall.isOpen() ) {
				itemMall.close();
				dirty = true;
			}
			if ( panel === "COS inventory" && !next.gameplay?.cosRecords?.some( r => !r.dead && r.hp > 0 ) ) {
				setPanel( "" );
				dirty = true;
			}
			// The worker closed the room (NPC released, travel, world leave).
			if ( panel === "Storage" && !next.gameplay?.storage ) {
				setPanel( "" );
				dirty = true;
			}
			// The official's answer opens or refreshes the application window.
			fortressScheduleHud.observe( next.gameplay?.fortress, next.gameplay?.target ?? undefined );
			fortressTaxHud.observe(
				next.gameplay?.fortress,
				next.gameplay?.target ?? undefined,
				next.session?.phase === "world" && next.gameplay?.npcConversation?.phase === "menu"
			);
			if ( fortressTaxHud.npc() !== null && panel !== FORTRESS_TAX_PANEL && canLeavePanel() ) {
				setPanel( FORTRESS_TAX_PANEL );
				dirty = true;
			}
			if ( panel === FORTRESS_TAX_PANEL && fortressTaxHud.npc() === null ) {
				setPanel( "" );
				dirty = true;
			}
			fortressDungeonHud.observe(
				next.gameplay?.fortress,
				next.gameplay?.target ?? undefined,
				next.session?.phase === "world" && next.gameplay?.npcConversation?.phase === "menu"
			);
			if ( fortressDungeonHud.npc() !== null && panel !== FORTRESS_DUNGEON_PANEL && canLeavePanel() ) {
				setPanel( FORTRESS_DUNGEON_PANEL );
				dirty = true;
			}
			if ( panel === FORTRESS_DUNGEON_PANEL && fortressDungeonHud.npc() === null ) {
				setPanel( "" );
				dirty = true;
			}
			// Port-only (#5341): the introduction window beside the cave's.
			fortressIntroHud.observe(
				next.gameplay?.fortress,
				next.gameplay?.target ?? undefined,
				next.session?.phase === "world" && next.gameplay?.npcConversation?.phase === "menu"
			);
			if ( fortressIntroHud.npc() !== null && panel !== FORTRESS_INTRO_PANEL && canLeavePanel() ) {
				setPanel( FORTRESS_INTRO_PANEL );
				dirty = true;
			}
			if ( panel === FORTRESS_INTRO_PANEL && fortressIntroHud.npc() === null ) {
				setPanel( "" );
				dirty = true;
			}
			fortressMapHud.observe(
				next.gameplay?.fortress,
				next.gameplay?.target ?? undefined,
				next.session?.phase === "world" && next.gameplay?.npcConversation?.phase === "menu"
			);
			if ( fortressMapHud.npc() !== null && panel !== FORTRESS_MAP_PANEL && canLeavePanel() ) {
				setPanel( FORTRESS_MAP_PANEL );
				dirty = true;
			}
			if ( panel === FORTRESS_MAP_PANEL && fortressMapHud.npc() === null ) {
				setPanel( "" );
				dirty = true;
			}
			productionClock = next.simulationTimeMs ?? now;
			fortressProductionHud.observe(
				next.gameplay?.fortress,
				next.gameplay?.target ?? undefined,
				next.session?.phase === "world" && next.gameplay?.npcConversation?.phase === "menu"
			);
			if ( fortressProductionHud.npc() !== null && !productionShown() && canLeavePanel() ) {
				setPanel( FORTRESS_PRODUCTION_PANEL );
				dirty = true;
			}
			if ( productionBeside && fortressProductionHud.npc() === null ) productionBeside = false;
			if ( panel === FORTRESS_PRODUCTION_PANEL && fortressProductionHud.npc() === null ) {
				setPanel( "" );
				dirty = true;
			}
			// 65A5E0 redraws the countdown once a second.
			if ( productionShown() && Math.floor( now / 1000 ) !== productionSecond ) {
				productionSecond = Math.floor( now / 1000 );
				dirty = true;
			}
			// 62B0B0: a finished reinforcement writes its outcome to the chat and
			// plays the success or failure effect once in the open window.
			alchemyClock = now;
			const outcome = next.gameplay?.alchemy?.outcome;
			if ( outcome && outcome.sequence > alchemyOutcomeSeen ) {
				alchemyOutcomeSeen = outcome.sequence;
				if ( next.gameplay?.alchemy?.visible ) {
					for ( const line of alchemyResultLines( outcome, hudCopy ) ) hudMessages.append( line );
					alchemyEffect = { flags: outcome.flags, startedAt: now };
				}
				// A destroyed target leaves the window holding its slot, and
				// every later click reads as a reagent onto that ghost target
				// (BR-261020-1019-8648), so free the selection: the next item
				// clicked binds as the new target.
				if ( outcome.flags & ALCHEMY_DESTROYED ) alchemySlots = [];
				else if ( alchemySlots.length > 1 && next.gameplay?.inventory ) {
					// A Magic Cube stays in the bag after spending its last elixir;
					// clear its reagent slot once empty so it cannot sit stale.
					alchemySlots = alchemySlots.filter( ( slot, idx ) => {
						if ( idx === 0 ) return true;
						const row = next.gameplay!.inventory.find( r => r.slot === slot );
						return !row || !isMagicCube( row.typeFlags ) || row.quantity > 0;
					} );
				}
				dirty = true;
			}
			if ( alchemyEffect ) {
				if ( !alchemyEffectCell( now - alchemyEffect.startedAt ) ) alchemyEffect = null;
				dirty = true;
			}
			if ( next.gameplay?.alchemy?.preparing !== undefined || next.gameplay?.socketAlchemy?.pending ) {
				dirty = true;
			}
			const socketLine = socketPage.finishedLine( next.gameplay?.socketAlchemy, hudCopy );
			if ( socketLine ) hudMessages.append( socketLine );
			const managerMenu = next.session?.phase === "world" && next.gameplay?.npcConversation?.phase === "menu" &&
					next.gameplay.target === next.gameplay.npcConversation.gid ?
				next.gameplay.npcConversation.gid :
				undefined;
			fortressStaffHud.observe( managerMenu );
			fortressBlessingHud.observe( managerMenu );
			const academyOpened = next.gameplay?.academy?.opened ?? 0;
			if ( academyOpened !== academyOpenedSeen ) {
				academyOpenedSeen = academyOpened;
				if ( academyOpened > 0 && setPanel( "Academy", "open" ) ) dirty = true;
			}
			academyHud.syncCamp( next.gameplay?.academy );
			academyHud.observeHonor( next.gameplay?.academy?.honorRanks );
			if ( academyHud.honor() && panel !== ACADEMY_HONOR_PANEL && canLeavePanel() ) {
				setPanel( ACADEMY_HONOR_PANEL );
				dirty = true;
			}
			// A collected outcome closes the talk (75D5C0); a rank answer opens its window.
			jobHud.observeChecked( next.gameplay?.jobAliasChecked );
			if ( jobHud.observe( next.gameplay?.jobRanks?.opened, next.gameplay?.jobOutcome ) ) {
				sendGameplay( { kind: "npc-close" } );
				dirty = true;
			}
			if ( jobHud.rank() && panel !== JOB_RANK_PANEL && canLeavePanel() ) {
				setPanel( JOB_RANK_PANEL );
				dirty = true;
			}
			if ( fortressScheduleHud.isOpen() && panel !== FORTRESS_SCHEDULE_PANEL && canLeavePanel() ) {
				setPanel( FORTRESS_SCHEDULE_PANEL );
				dirty = true;
			}
			if (
				panel === FORTRESS_SCHEDULE_PANEL &&
				(!fortressScheduleHud.isOpen() || next.gameplay?.npcConversation?.phase !== "menu")
			) {
				setPanel( "" );
				dirty = true;
			}
			fortressWarHud.observe( next.gameplay?.fortressApplication?.sequence );
			if ( fortressWarHud.npc() !== null && panel !== FORTRESS_WAR_PANEL && canLeavePanel() ) {
				setPanel( FORTRESS_WAR_PANEL );
				dirty = true;
			}
			if ( panel === FORTRESS_WAR_PANEL && next.gameplay?.npcConversation?.phase !== "menu" ) {
				setPanel( "" );
				dirty = true;
			}
			// A warehouse ticket opens the room without the talk menu's click.
			if ( panel !== "Storage" && next.gameplay?.storage && !view?.gameplay?.storage && canLeavePanel() ) {
				storagePanel.reset();
				setPanel( "Storage" );
				dirty = true;
			}
			companionPotions.sync(
				next.session?.phase === "world" ?
					apiBase + "|" + (next.session.nativeServerName ?? "") + "|" + next.session.character :
					""
			);
			// Recovery runs from saved settings even when both editors are closed.
			const recoveryOptions = experimental.state().saved;
			const recovery = inventoryRecovery( next, recoveryOptions );
			if (
				(recovery || recoveryOptions.transportAutoPotion) && next.session?.phase === "world" &&
				next.worldReady && (!next.frontend || next.frontend.phase === "world") && next.gameplay
			) {
				// Wait for the drag to finish before consuming an inventory stack.
				const carrying = !!(carriedItem || carriedShortcut || carriedMacroSlot);
				const use = companionRecovery(
					next,
					hud.data()?.cosReferences,
					companionPotions.state(),
					itemMall.isOpen() || carrying,
					recovery
				);
				if ( use ) {
					sendGameplay( { kind: "item-use", ...use } );
					companionPotions.sent( next.simulationTimeMs ?? 0 );
				}
			}
			const transportStep = petBagHud.stepTransportSellAll( next.gameplay, now );
			if ( transportStep.kind === "send" ) {
				sendGameplay( {
					kind: "cos-shop-sell",
					gid: transportStep.gid,
					slot: transportStep.slot,
					quantity: transportStep.quantity
				} );
			} else if ( transportStep.kind !== "idle" ) dirty = true;
			if ( shopOpenRequest ) {
				const request = shopOpenRequest, game = next.gameplay;
				if ( next.session?.phase !== "world" || game?.target !== request.gid ) shopOpenRequest = null;
				else if ( (game.shopCompletionRevision ?? 0) !== request.revision ) {
					shopOpenRequest = null;
					if ( game.shop?.npc === request.gid && !game.shop.error ) {
						setPanel( "Shop" );
						shopPage = 0;
						shopTab = request.tab;
						shopChoice = null;
						shopDialog = false;
					}
					dirty = true;
				}
			}
			// Every frame, unlike chat() below, which runs only when the HUD is
			// assembled: a running bug recording's timer and cap.
			bugReport?.recordingFrame();
			if ( minimapHud.advance( now ) ) dirty = true;
			const consoleDelta = consoleLast ? Math.max( 0, (now - consoleLast) / 1000 ) : 0;
			consoleLast = now;
			if ( consolePhase === 1 || consolePhase === 2 ) dirty = true;
			// Gameplay durations use the worker's fixed clock, not the main thread's
			// performance origin. Advance retained gauges even with no new packets.
			const nextBuffTick = next.session?.phase === "world" &&
					next.gameplay?.buffSlots?.some( s =>
						s.state === "departing" || s.effect.remainingMs !== undefined
					) ?
				Math.floor( (next.simulationTimeMs ?? 0) / 100 ) :
				-1;
			const slotTick = (next.gameplay?.skillCooldowns?.length || next.gameplay?.itemCooldowns?.length ||
					next.gameplay?.petTraining?.rows.some( row =>
						row.timerMs > 0 && quickslotTime < next.gameplay!.petTraining!.receivedAtMs + row.timerMs + 500
					) ||
					next.gameplay?.arenaChest?.phase !== undefined && next.gameplay.arenaChest.phase !== "closed" ||
					next.gameplay?.returnScroll || next.gameplay?.questGathering ||
					skillPressFeedbackActive( next.gameplay, quickslotTime )) ?
				Math.floor( quickslotTime / 16 ) :
				-1;
			if ( slotTick !== quickslotTick ) {
				quickslotTick = slotTick;
				dirty = true;
			}
			if ( slotEffects.due( next.simulationTimeMs ?? 0 ) ) dirty = true;
			if ( now >= equipmentWarningDue ) {
				equipmentWarningDue = now + 80;
				equipmentWarningPhase = (equipmentWarningPhase + 1) % 17;
				if ( equipmentWarningVisible ) dirty = true;
			}
			const caution = cautionVisible ? Math.floor( now / 100 ) % 8 : -1;
			if ( caution !== cautionFrame ) {
				cautionFrame = caution;
				dirty = true;
			}
			if ( nextBuffTick !== buffTick ) {
				buffTick = nextBuffTick;
				dirty = true;
			}
			if ( stepBuffViewers( next, now ) ) dirty = true;
			if ( view?.width !== next.width || view?.height !== next.height ) {
				windowPlacement.forget( "window-drag:Training" );
			}
			if ( planner.read() && planner.step( next, now, panel === "Skills", hud.data() ) ) dirty = true;
			if (
				view?.hoveredEntity !== next.hoveredEntity || view?.dropNamesHeld !== next.dropNamesHeld ||
				view?.blindHeld !== next.blindHeld
			) dirty = true;
			if (
				focus === "chat-text" || focus === "gm-input" || focus === "gold-amount" || focus === "shop-quantity" ||
				focus === "item-mall-search"
			) {
				if ( !caretDue ) {
					caretDue = now + 200;
					caretVisible = true;
				} else if ( now >= caretDue ) {
					caretDue = now + 200;
					caretVisible = !caretVisible;
					dirty = true;
				}
			} else {
				caretDue = 0;
				caretVisible = true;
			}
			// Hidden screens still collect their admitted work. Only new requests
			// depend on visibility; otherwise completions retain the shared slots.
			if ( title.step() ) dirty = true;
			if ( text.step() ) {
				dirty = true;
				layoutResourcesRevision++;
			}
			const guideNeeded = next.session?.phase === "world";
			if ( !guideNeeded ) quickbarKeysHud.endEdit();
			if ( !guideNeeded ) extendedQuickslotHud.dismiss(); // Port-only, not native (v1.696 interface, #5118): release Alt keys outside the world.
			if ( next.gameplay && partyMatching.useCap( next.gameplay.levelCap ?? NATIVE_LEVEL_CAP ) ) dirty = true;
			if ( guideResources.step( guideNeeded, next.gameplay?.levelCap ) ) dirty = true;
			// Port-only, not native (v1.696 interface, #5118): admit the preview resources.
			// The skin under its own name: the skin window's state shadows
			// `skin` inside the step's frame scope.
			const interfaceSkin = skin;
			const v1696Ui = interfaceSkin.v1696();
			// The Title window draws the later client's own layout on either
			// interface (#5856): its panel borrows the later art's index.
			if ( v1696Resources.step( v1696Ui, panel === "Title" ) ) dirty = true;
			// The native quest list window's layouts (issue #4245):
			// demand while the world is up (the tracker can show at any
			// time), build the owner once they decode, feed it the view.
			if ( next.session?.phase === "world" ) {
				if ( resLayoutResources.step( true, collectionBook.on() ) ) dirty = true;
				if ( !questList && resLayoutResources.data() ) {
					const layouts = resLayoutResources.data()!;
					questList = createQuestList( layouts.questList, layouts.questMiniList, experimental );
				}
				if ( questList ) {
					questList.observe( {
						quests: next.gameplay?.quests ?? [],
						presentation: guideResources.data()?.questPresentation,
						playerLevel: next.gameplay?.progression?.level ?? 0,
						timers: questTimers
					} );
					const lut = questList.tracked();
					if ( lut.length === 0 ) trackedQuest = 0;
					else if ( !lut.includes( trackedQuest ) ) trackedQuest = lut[0]!;
					// The owner's answers the callers must service:
					// the helper-full refusal posts the helper copy as
					// a system message; content/locate are serviced at
					// the control click itself.
					for ( const action of questList.actions() ) {
						if ( action.kind === "helper-full" ) {
							hudMessages.append( hudCopy( "UIIT_CTL_QUEST_HELPER_FULL" ), 0xffff7070 );
						}
					}
				}
			}
			guildManagerHud.observeSoldiers(
				next.session?.phase === "world" && next.gameplay?.npcConversation?.phase === "menu" ?
					next.gameplay.npcConversation.gid :
					undefined,
				next.gameplay?.social?.soldierAttributeSequence ?? 0
			);
			if (
				npcPanel.observe(
					next.session?.phase === "world" ? next.gameplay?.npcConversation : undefined,
					next.gameplay?.npcWindow
				)
			) {
				dirty = true;
			}
			if ( withdrawal.observe( next.session?.phase === "world" ? next.gameplay?.restorationRevision ?? 0 : 0 ) ) {
				dirty = true;
			}
			if ( trackedQuest && !next.gameplay?.quests?.some( q => q.refId === trackedQuest ) ) {
				trackedQuest = 0;
				dirty = true;
			}
			// Port-only: the quest tracker row needs the NPC catalogue whenever
			// any quest is active, not only while one quest is tracked (#840).
			const allQuestMarkers = experimental.state().saved.questTrackerMarkers;
			if (
				minimapResources.step(
					trackedQuest !== 0 || (allQuestMarkers && (next.gameplay?.quests?.length ?? 0) > 0),
					next.session?.phase === "world"
				)
			) dirty = true;
			if ( mapHud.step( next, panel ) ) dirty = true;
			const questPositions = questMarkerTargets( next.gameplay?.quests, trackedQuest, allQuestMarkers )
				.flatMap( id => {
					const p = minimapResources.positions()?.get( id );
					return p ? [ p ] : [];
				} );
			const minimapQueries = minimapFloorQueries( next.gameplay ?? null, questPositions, next.entities ),
				queryKey = minimapQueries.map( minimapPoseKey ).join( "|" );
			if ( next.session?.phase === "world" && queryKey !== minimapQueryKey ) {
				minimapQueryKey = queryKey;
				sendGameplay( { kind: "minimap-floors", poses: minimapQueries } );
			}
			if ( hud.step( next.session?.phase === "world" || next.frontend?.phase === "dock" ) ) {
				dirty = true;
				layoutResourcesRevision++;
			}
			// The waypoint store's keyframes ride the HUD's cameradata
			// asset: load them once, when the catalogue first settles
			// (#1716). A /cwclear afterwards is permanent, as the native
			// reset is: nothing reloads the track.
			if ( !cameraWaypointsLoaded ) {
				const cameraRows = hud.data()?.cameraDataRows;
				if ( cameraRows ) {
					cameraWaypointsLoaded = true;
					loadCameraDataKeyframes( debugConsole.state.cameraWaypoints, cameraRows );
					extensions.setCameraWaypoints?.( debugConsole.state.cameraWaypoints.keyframes );
				}
			}
			// The stall prompts follow the stall: naming opens the title entry
			// with the default title (5A1DF0 mode 1); a stall that moved on
			// closes its prompt.
			stallHud.setRaisedGoldCaps( next.gameplay?.raisedGoldCaps === true );
			const stallState = next.gameplay?.stall, stallPrompt = stallHud.prompt();
			// CIFStall::ShowWindow 5A0DC0 -> CGInterface 69C7C0 shows the main popup
			// and selects the inventory tab (589960 tab 0x46) whenever the stall
			// window appears. 69C7C0 touches only the main popup, so a separate
			// window outside it (Guild, Option, the map...) is not closed by the
			// native client. Port inference: one exclusive panel slot cannot draw
			// the main popup beside such a window, so the window is kept as it
			// stands. Edge-triggered so the player may still switch tabs.
			if (
				stallHud.windowOpened( stallState?.phase ) && panel !== "Inventory" &&
				(panel === "" || MAIN_POPUP_PANELS.includes( panel ))
			) {
				setPanel( "Inventory" );
				dirty = true;
			}
			const stallChat = stallHud.observeChat( stallState, next.gameplay?.chat?.lines ?? [] );
			if ( stallChat.cleared || stallChat.appended ) {
				stallChatScroll.reset();
				if ( stallChat.cleared ) stallMemberScroll.reset();
				dirty = true;
			}
			// 5A2890 -> 5A0F90 destroys the answered entry before the server replies.
			// The request identity survives a coalesced naming -> none -> naming cycle.
			if (
				stallState?.phase === "naming" && (view?.gameplay?.stall?.phase !== "naming" ||
					stallState.namingSequence !== view.gameplay.stall.namingSequence)
			) {
				openStallPrompt( {
					kind: "title",
					text: hudCopy( "UIIT_STT_STALL_DEFAULT_TITLE" ).replace( "%s", next.session?.character ?? "" )
				} );
			} else if ( stallPrompt && !stallPromptLive( stallPrompt, stallState ) ) {
				stallHud.close();
				dirty = true;
			}
			if ( !stallState?.network.open ) stallHud.resetNetwork();
			// 69FBB0: the exchange opens beside the inventory tab.
			const exchangeOpened = exchangeHud.opened( !!next.gameplay?.exchange?.open );
			if ( exchangeOpened && interfaceSkin.v1696() ) exchangeOpenNotes( next );
			if ( exchangeOpened && panel !== "Inventory" ) {
				setPanel( "Inventory" );
				dirty = true;
			}
			if ( exchangeCount && !next.gameplay?.exchange?.open ) {
				exchangeCount = null;
				dirty = true;
			}
			if ( stallCategories.step( !!stallState?.network.open ) ) dirty = true;
			if ( localization.step( now, next.session?.phase === "world" ) ) {
				dirty = true;
				tooltipMemo = null;
			}
			if ( resources.step( paths, now, windowMissing ) ) {
				dirty = true;
				layoutResourcesRevision++;
			}
			if ( joinProgressHud.advance( next.gameplay, next.simulationTimeMs ?? now ) ) dirty = true;
			if (
				next.gameplay?.localGid !== view?.gameplay?.localGid ||
				next.session?.phase !== "world" && next.session?.phase !== "disconnected" &&
					next.session?.phase !== "reconnecting"
			) gauges.reset();
			if ( gauges.advance() ) dirty = true;
			if (
				spGauge.step(
					next.session?.phase === "world" ? next.gameplay?.progression?.skillExperience : undefined
				)
			) dirty = true;
			if ( next.session?.phase === "world" ) {
				if (
					notificationBanner.step(
						next.gameplay?.notices ?? [],
						now,
						notificationBannerPaths.every( p => !!resources.size( p ) ) && !!hud.data(),
						hudCopy,
						noticeTiming( experimental.state().saved.shortNotices, next.gameplay?.uiTuning )
					)
				) dirty = true;
				if (
					uniqueBanner.step(
						next.gameplay?.notices ?? [],
						now,
						uniqueBannerPaths.every( p => !!resources.size( p ) ) && !!hud.data(),
						hudCopy
					)
				) dirty = true;
				const timer = questTimers.step(
					next.gameplay?.quests ?? [],
					now,
					next.gameplay?.fortress?.worldId ?? 0x10001,
					guideResources.data()?.questPresentation.records
				);
				if ( timer.changed ) dirty = true;
				if (
					questBanner.step(
						next.gameplay?.questProgress ?? [],
						now,
						guideResources.data()?.questPresentation.text,
						questBannerPaths.every( p => !!resources.size( p ) ),
						next.gameplay?.notices ?? [],
						timer.notices,
						hudCopy
					)
				) dirty = true;
				// The level-up quest notice (#2310): the 0x30D2 handler's
				// Guide(1) call, fed from the same progression view.
				if (
					questInfo.observe(
						next.gameplay?.progression?.level,
						next.entities?.find( e => e.gid === next.gameplay?.localGid )?.countryByte9c,
						(next.gameplay?.quests ?? []).map( q => q.refId ),
						guideResources.data()?.questPresentation.records,
						now
					)
				) dirty = true;
			}
			const regionArt = hud.data()?.root.GDR_REGION_INFO_VIEW;
			const regionReady = !!regionArt?.texture && resources.has( regionArt.texture ) &&
				text.extentHeight( 4 ) > 0;
			if (
				regionBanner.step(
					next.session?.phase === "world" && next.worldReady && !next.travel && regionReady ?
						next.gameplay?.pose?.regionId :
						undefined,
					hud.data()?.regionCodes,
					hud.data()?.zones,
					now
				)
			) dirty = true;
			if ( stepRebirthPrompt( next, now ) ) dirty = true;
			// World frontend camera snapshots change every frame but do not change HUD
			// geometry. Keep time-dependent damage/loading outside this retained path.
			const displayedBerserk = next.session?.phase === "world" ? next.berserkGauge?.displayed ?? 0 : 0;
			if ( displayedBerserk !== berserkDisplayed ) {
				berserkDisplayed = displayedBerserk;
				if ( displayedBerserk === 5 ) sendGameplay( { kind: "guide-event", event: 9 } );
			}
			const berserkGid = next.session?.phase === "world" ?
				next.entities.find( e => e.gid === next.gameplay?.localGid && e.appearanceState?.[2] === 1 )?.gid ?? 0 :
				0;
			if ( berserkGid !== berserkActor ) {
				// A region change drops the local entity for a moment while the server's
				// Berserk runs on: when it returns before the minute could have ended, the
				// gauge resumes where it was instead of restarting full (port presentation).
				const resumed = berserkGid && berserkLostAt >= 0 && now - berserkLostAt < BERSERK_RESUME_WINDOW_MS &&
					berserkLostAt - berserkStarted < BERSERK_RESUME_ELAPSED_MS;
				if ( !berserkGid ) berserkLostAt = now;
				else if ( !resumed ) berserkStarted = now;
				berserkActor = berserkGid;
				dirty = true;
			}
			const nextBerserkFrame = berserkActor ? Math.floor( Math.min( 63000, now - berserkStarted ) / 50 ) : -1;
			if ( nextBerserkFrame !== berserkFrame ) {
				berserkFrame = nextBerserkFrame;
				dirty = true;
			}
			// The full-screen entry flash (8CEF20) fades continuously; redrawing it
			// only on the 50 ms atlas frame stepped its brightness into a flicker.
			if ( berserkActor && berserkEntryFlash( now - berserkStarted ) > 0 ) dirty = true;
			const stableWorld = next.session?.phase === "world" && next.frontend?.phase === "world" &&
				view?.frontend?.phase === "world" &&
				!loading && !next.travel && next.worldTransitionRegion === undefined && next.worldReady &&
				now < hudMessages.deadline() &&
				now < speech.deadline() &&
				view.resourceError === next.resourceError && view.worldError === next.worldError &&
				view.worldRetrying === next.worldRetrying &&
				view.worldReady === next.worldReady && view.travel === next.travel &&
				view.worldTransitionRegion === next.worldTransitionRegion &&
				view.frontend.error === next.frontend.error && view.frontend.status === next.frontend.status &&
				view.frontend.creation?.status === next.frontend.creation?.status &&
				view.frontend.selectedCharacter === next.frontend.selectedCharacter &&
				view.session === next.session && view.gameplay === next.gameplay &&
				view.hoveredEntity === next.hoveredEntity &&
				view.berserkGauge?.displayed === next.berserkGauge?.displayed && view.width === next.width &&
				view.height === next.height;
			if ( sroMacroHud.tickSkillHover( now ) || pvpDuelHud.countPulse( next.gameplay, now ) ) dirty = true;
			if ( serverMissionHud.tick( Date.now() ) || changelogHud.needsPaint() ) dirty = true;
			probe?.uiChanges?.( dirty, view, next );
			if ( stableWorld && view && !dirty ) {
				if ( view.entities === next.entities ) return null;
				if ( !panel && lastProduct?.damageText ) {
					const quads = minimapHud.motion.patch( view, next, lastProduct.quads );
					if ( quads ) {
						view = next;
						letterHud.setView( next );
						probe?.uiMark?.( "hud-motion" );
						if ( quads !== lastProduct.quads ) {
							lastProduct = { ...lastProduct, quads };
							publish( {
								revision: ++revision,
								width: next.width,
								height: next.height,
								quads,
								damageText: true
							} );
						}
						return null;
					}
				}
			}
			if (
				!loading && !next.frontend && !dirty && now < nextPoll && view?.resourceError === next.resourceError &&
				view?.worldError === next.worldError && view?.worldRetrying === next.worldRetrying &&
				view?.worldReady === next.worldReady &&
				view?.travel === next.travel && view?.worldTransitionRegion === next.worldTransitionRegion &&
				view?.session === next.session &&
				view?.berserkGauge?.displayed === next.berserkGauge?.displayed && view?.gameplay === next.gameplay &&
				view?.entities === next.entities && view?.width === next.width && view?.height === next.height
			) return null;
			const resizedWorld = !!view && (view.width !== next.width || view.height !== next.height) &&
				(view.session?.phase === "world" ||
					((view.session?.phase === "disconnected" || view.session?.phase === "reconnecting") &&
						!!view.gameplay?.localGid));
			nextPoll = now + 100;
			view = next;
			letterHud.setView( next );
			const gmCatalog = next.gameplay?.gmCatalog;
			if ( gmCatalog && gmCatalog !== gmCatalogSeen ) {
				gmCatalogSeen = gmCatalog;
				gmCatalogAcked = false;
				gmHelper.setCatalog( gmCatalog );
			}
			if ( gmCatalog && !gmCatalogAcked ) {
				gmCatalogAcked = true;
				sendGameplay( { kind: "gm-catalog-ack" } );
			}
			probe?.uiMark?.( "hud-reconcile" );
			minimapHud.motion.reset();
			probe?.detailBegin( "ui-assembly" );
			uiNow = now;
			const specialty = specialtyDealHud.state();
			if ( specialty ) {
				const shop = next.gameplay?.shop;
				if ( !shop || shop.npc !== specialty.selection.npc || (shop.cosGid ?? 0) !== specialty.cosGid ) {
					// The shop or its transport went away: nothing more can move.
					specialtyDealHud.close();
					specialtyCombo = false;
				} else if ( specialty.dealing ) {
					const chunk = specialtyDealHud.observe(
						!!next.gameplay?.inventoryPending,
						specialtyStock( next.gameplay ),
						now
					);
					if ( chunk ) sendSpecialtyChunk( chunk );
				}
				// The loop and its 5000 ms timer advance on frames, not only on news.
				dirty = true;
			}
			const phase = next.session?.phase ?? "signed-out";
			if ( next.gameplay?.npcConversation?.phase !== "menu" ) gachaHud.clearNoVoucher();
			if ( phase === "world" ) {
				for ( const notice of next.gameplay?.notices ?? [] ) {
					if ( notice.sequence !== undefined && notice.sequence > noticeDialogSequence ) {
						noticeDialogSequence = notice.sequence;
						if ( notice.dialog ) {
							dirty = true;
							activeNoticeDialog = {
								...notice.dialog,
								arguments: notice.arguments,
								localizedArguments: notice.localizedArguments
							};
							noticeDialogPosition = null;
							focus = null;
							composing = false;
						}
					}
				}
			} else {
				activeNoticeDialog = undefined;
				noticeDialogPosition = null;
				noticeDialogFrame = null;
				if ( !next.gameplay?.localGid ) noticeDialogSequence = 0;
			}
			if (
				recallConfirm !== null &&
				(phase !== "world" || next.gameplay?.npcConversation?.phase !== "menu" ||
					next.gameplay.npcConversation.gid !== recallConfirm || next.gameplay.target !== recallConfirm ||
					!((next.gameplay.targetCapabilities ?? 0) & 0x40))
			) {
				recallConfirm = null;
				dirty = true;
			}
			if ( phase !== lastPhase && phase === "authenticating" ) titleNotice = { until: now + 15000 };
			if (
				phase === "world" || phase === "signed-out" || phase === "disconnected" ||
				titleNotice && now >= titleNotice.until
			) titleNotice = null;
			const titleProcess = !!next.frontend &&
				[ "loading-title", "intro", "login-reveal", "login", "login-accepted" ].includes( next.frontend.phase );
			if ( !titleProcess ) {
				titleNotice = null;
				if ( next.frontend ) password = "";
			}
			if ( phase !== "world" || !next.gameplay?.eligibility?.gm ) {
				consolePhase = 0;
				consoleY = -112;
				consoleText = "";
				debugConsole.state.consoleRows = [];
				consoleHistory = [];
				consoleHistoryIndex = 0;
				gmCatalogSeen = null;
				gmCatalogAcked = false;
				gmHelper.setCatalog( null );
				gmHelper.reset();
				// Leaving the world rebaselines (-1) rather than rewinds: retained
				// replies must not be shown again on re-entry or after a teleport.
				if ( phase !== "world" ) gmObserved = -1;
			}
			if ( consolePhase === 1 ) {
				consoleY = Math.min( 0, consoleY + Math.trunc( consoleDelta * 400 ) );
				if ( consoleY === 0 ) consolePhase = 3;
				dirty = true;
			}
			if ( consolePhase === 2 ) {
				consoleY = Math.max( -112, consoleY - Math.trunc( consoleDelta * 400 ) );
				if ( consoleY === -112 ) consolePhase = 0;
				dirty = true;
			}
			const retainedWorld = (phase === "disconnected" || phase === "reconnecting") && !!next.gameplay?.localGid;
			if ( phase !== "world" ) {
				splitStack = null;
				exchangeCount = null;
				groundDrop = null;
			}
			if (
				phase !== "world" || next.gameplay?.inventoryPending ||
				!gameWindows.movable() && (next.gameplay?.social?.invitation ||
						next.gameplay?.social?.resurrection || next.gameplay?.social?.instance)
			) {
				carriedItem = null;
			}
			const invitation = phase === "world" || retainedWorld ? next.gameplay?.social?.invitation : null,
				identity = invitation ? invitation.type + ":" + invitation.gid : "";
			if ( identity !== inviteIdentity ) {
				inviteIdentity = identity;
				invitePosition = null;
			}
			// 7644E0 (types 4 and 8) clears the pending death-box timer 0xF and
			// retires the death box (kind 3) when a question opens; selecting
			// oneself while dead brings it back (6813E0, portrait or corpse).
			const proposer = phase === "world" || retainedWorld ? next.gameplay?.social?.resurrection?.gid ?? 0 : 0;
			if ( proposer && resurrectionPrompt.opens( proposer ) ) {
				deathDismissed = true;
				deathRequested = false;
			}
			resurrectionPrompt.sync( proposer );
			const instanceLeader = phase === "world" || retainedWorld ? next.gameplay?.social?.instance?.gid ?? 0 : 0;
			instancePrompt.sync( instanceLeader );
			const summonLeader = phase === "world" || retainedWorld ? next.gameplay?.social?.summonPrompt?.gid ?? 0 : 0;
			partySummonPrompt.sync( summonLeader );
			if ( partySummonHud.sync( phase === "world" || retainedWorld ? next.gameplay?.social : null ) ) {
				dirty = true;
			}
			if ( partyRecallHud.sync( phase === "world" || retainedWorld ? next.gameplay?.social : null ) ) {
				dirty = true;
			}
			if ( partyRecallHud.tick( uiNow ) ) dirty = true;
			if ( phase !== "disconnected" ) disconnectPosition = null;
			const gachaVisible = phase === "world" && !!next.gameplay?.gacha?.visible;
			if ( gachaVisible && !gachaWasVisible ) {
				gachaHud.reset();
				setPanel( "Magic Pang" );
			}
			gachaWasVisible = gachaVisible;
			// B338 lock 0x80000000 (75AE50) shows the grant window with the inventory.
			const magicGrant = next.gameplay?.magicOption,
				magicItem = magicGrant ? next.gameplay?.inventory.find( r => r.slot === magicGrant.item ) : undefined;
			if (
				magicOptionHud.sync(
					phase === "world" && !!magicGrant?.visible,
					magicGrant?.item ?? null,
					magicGrant && magicItem ? avatarMagicOptionsForItem( magicGrant.parts, magicItem ) : undefined
				)
			) setPanel( GRANT_PANEL );
			if ( next.session && next.session.revision !== lastSessionRevision ) {
				if (
					(loginReplyPending || next.session.nativeTitleStatus !== lastNativeTitleStatus) && titleProcess &&
					titleStatusKey( next.session.nativeTitleStatus, next.session.nativeTitleArgument )
				) {
					titleNotice = {
						status: next.session.nativeTitleStatus,
						argument: next.session.nativeTitleArgument,
						blockReason: next.session.nativeTitleBlockReason,
						blockEnd: next.session.nativeTitleBlockEnd,
						until: now + 15000
					};
					sound( "message" );
				}
				if ( next.session.phase !== "authenticating" ) loginReplyPending = false;
				lastNativeTitleStatus = next.session.nativeTitleStatus;
				lastSessionRevision = next.session.revision;
				pending = false;
			}
			// Native CPSTitle only ever writes the password edit from the control itself,
			// so a rejected attempt stays typed for correction. Authentication can finish
			// before CPSTitle retires; its visible edit survives the accepted-login fade.
			// A restored session can enter world without ever receiving a server list.
			// Returning from logout starts a new discovery; a list reply completes it.
			if ( phase === "signed-out" && lastPhase !== phase && lastPhase !== "listing-servers" ) {
				serversRequested = false;
			}
			if (
				phase !== "world" ||
				buffDismiss &&
					!next.gameplay?.buffSlots?.some( s =>
						s.state !== "departing" && s.effect.gid === next.gameplay!.localGid &&
						s.effect.skill === buffDismiss!.skillId && s.effect.token === buffDismiss!.instance
					)
			) {
				if ( buffDismiss ) {
					buffDismiss = null;
					dirty = true;
				}
			}
			if ( (phase !== "world" || !next.gameplay?.academy?.savedBuff) && academyBuffPass ) {
				academyBuffPass = false;
				dirty = true;
			}
			if ( phase !== "world" ) autoPotionInput.reset();
			else {
				// 572770 reads the selected/dragged control; 561D50 checks the
				// Item Mall child (69B2E0), not arbitrary nonmodal windows.
				const blocked = !!(carriedItem || carriedShortcut || carriedMacroSlot),
					itemMallOpen = itemMall.isOpen();
				if ( autoPotionInput.sync( blocked, itemMallOpen ) ) {
					sendGameplay( { kind: "auto-potion-input", blocked, itemMallOpen } );
				}
			}
			const compositePackage = compositeItemHud.packageId();
			if (
				compositePackage !== null &&
				!(phase === "world" && next.gameplay?.countJobs?.some( r => r.packageRefObjId === compositePackage ))
			) compositeItemHud.close();
			if (
				phase === "world" &&
				uniqueRankHud.reconcile( next.gameplay, experimental.state().saved.uniqueDamageRank )
			) dirty = true;
			if ( phase === "world" ) {
				// Port-only (#3531): the Unique Status alerts. The notify
				// list belongs to the character in the world; a marked
				// unique's spawn (and death, when allowed) raises the
				// in-game line and, once the player allowed it on Save,
				// the browser's notification. (The panel itself follows
				// the menu's gating, like the Event Calendar's.)
				uniqueStatusHud.attach( next.session?.character ?? "" );
				const alertFlips = uniqueStatusHud.reconcile(
					next.gameplay?.uniqueStatus,
					experimental.state().saved.uniqueStatus
				);
				for ( const flip of alertFlips ) {
					sendGameplay( {
						kind: "local-notice",
						notice: { key: "", value: 0, text: uniqueStatusAlertText( flip ) }
					} );
					notifyBrowserUnique( flip, uniqueStatusHud.savedSettings().browser );
					dirty = true;
				}
			}
			// Port-only (#3532): the calendar fetches only while its panel is open.
			eventCalendar.frame( apiBase, Date.now(), panel === "Event Calendar" );
			// Port-only (#4962): only the Features menu reads the release pointer when closed.
			const news = experimental.state().saved.mainMenu && next.gameplay?.mainMenu === true;
			changelogHud.frame( Date.now(), panel === "Changelog", news && phase === "world" );
			// Port-only (#3530): the honor window reads the worker's feed
			// while the row is on; off, the feed is dropped.
			jobHonor.reconcile(
				phase === "world" ? next.gameplay?.jobHonor : null,
				experimental.state().saved.jobHonor,
				Date.now()
			);
			// The v1.188 Collection Book (#4898): the shard's snapshot and the
			// published catalogue. With either missing the window is not
			// offered and what it held is dropped.
			if (
				collectionBook.reconcile(
					phase === "world" ? next.gameplay?.collectionBook : null,
					hud.data()?.collectionBook ?? null
				)
			) dirty = true;
			// Port-only (#3255): the attendance window reads the worker's
			// feed while the row is on; off, the feed is dropped.
			attendance.reconcile(
				phase === "world" ? next.gameplay?.attendance : null,
				experimental.state().saved.attendanceCalendar,
				Date.now()
			);
			// Port-only (#3648): the Styria windows read the worker's
			// feed; a fresh result opens its window once, and the
			// manager's conversation opening raises the registration.
			styria.reconcile(
				phase === "world" ? next.gameplay?.styria : null,
				phase === "world" ? next.gameplay?.styriaResult : null,
				Date.now()
			);
			if ( styria.resultPending() ) {
				styria.markResultShown();
				if ( panel !== "Styria Clash" ) setPanel( "Styria Clash" );
			}
			const styriaChoicesNow = styriaConversationChoices(
				phase === "world" ? next.gameplay?.npcConversation : undefined
			);
			const styriaConversationOpen = styriaChoicesNow.apply !== undefined ||
				styriaChoicesNow.cancel !== undefined;
			if ( styriaConversationOpen && !styriaConversationWasOpen && panel !== "Styria Clash" ) {
				setPanel( "Styria Clash" );
			}
			styriaConversationWasOpen = styriaConversationOpen;
			// Port-only (#3910): the arena windows read the worker's feed
			// while the Experimental row is on. A page the feed opens (the
			// armed match's rank, a fresh result) raises the panel; a panel
			// the player closed closes its page.
			{
				const pageBefore = battleArena.state().page;
				battleArena.reconcile(
					phase === "world" && next.gameplay?.battleArenaOn === true ? next.gameplay.battleArena : null
				);
				const pageNow = battleArena.state().page;
				if ( pageNow !== null && pageNow !== pageBefore ) {
					if ( panel !== "Battle Arena" ) setPanel( "Battle Arena" );
				} else if ( pageNow !== null && panel !== "Battle Arena" ) battleArena.close();
			}
			if ( phase === "signed-out" || phase === "character-select" ) {
				serverEventHud.reset();
				serverMissionHud.reset();
			}
			if ( phase === "world" ) {
				const before = serverEventHud.shown();
				serverEventHud.reconcile( next.gameplay?.serverEventGauge );
				if ( serverEventHud.shown() !== before ) dirty = true;
				serverMissionHud.reconcile(
					next.gameplay?.serverMission,
					experimental.state().saved.serverMissions,
					next.session?.character ?? "",
					Date.now()
				);
			}
			// Port-only, not native (v1.696 interface, #5118): a skin switch closes the
			// windows the skin redraws; they reopen in the other skin when opened again.
			if ( v1696Windows.skinChanged() ) {
				const skinPanel = panel === "Auto Potion" || panel === "Attendance Calendar" || panel === "Guild" ||
					panel === "Blocking" || panel === "Temple area Point";
				if ( skinPanel && setPanel( "" ) ) dirty = true;
				// The About editor and its pages live in the later
				// interface (#3917): a skin switch closes the editor
				// and returns the guild window to its first tab, so
				// the v1.150 window never inherits a later tab.
				if ( !skin.v1696() && guildTab > 5 ) guildTab = 0;
				guildIntroduceOpen = false;
				if ( sroMacroHud.state().window !== "none" ) {
					sroMacroHud.close();
					dirty = true;
				}
			}
			if (
				sroMacroHud === recoveryHud && (!recovery || phase !== "world" || recoveryHud.state().window === "none")
			) closeRecovery();
			// Port-only (#3907): the macro windows close with the row or the world.
			if ( sroMacroHud.state().window !== "none" ) {
				// The Macro HUD preference must not close T when the standalone HUD is disabled.
				macroMenuHud.reconcile(
					phase === "world" ? next.gameplay?.sroMacro : undefined,
					experimental.state().saved.sroMacro
				);
				if ( sroMacroHud.state().window === "none" ) dirty = true;
			}
			// Port-only (#3529): the market closes with the world, or when the
			// shard does not run it; a write's answer refreshes what it changed.
			if ( marketHud.isOpen() && (phase !== "world" || next.gameplay?.consignment !== true) ) {
				marketHud.close();
				dirty = true;
			} else if ( phase === "world" ) {
				const before = marketHud.state();
				sendMarket( marketHud.observe( next.gameplay?.market, uiNow ) );
				if ( marketHud.state() !== before ) dirty = true;
			}
			if ( phase !== "world" ) cosHud.reset();
			else if (
				cosHud.reconcile(
					next.gameplay?.cosStatusRecords ?? next.gameplay?.cosRecords ?? [],
					next.gameplay?.selectedCosGid
				)
			) {
				bindCosWindow();
				dirty = true;
			}
			if ( phase !== lastPhase ) {
				if ( retainedWorld ) {
					hover = null;
					pressed = null;
					focus = null;
					composing = false;
					focusRequest = undefined;
				} else {
					hudMessages.reset();
					notificationBanner.reset();
					uniqueBanner.reset();
					questBanner.reset();
					questTimers.reset();
					questInfo.reset();
				}
				pending = false;
				message = "";
				dirty = true;
				lastPhase = phase;
				if (
					!next.frontend && ![ "signed-out", "listing-servers", "authenticating", "failed" ].includes( phase )
				) password = "";
				if ( phase === "signed-out" ) {
					rosterRequested = false;
					roster = [];
				}
				if ( phase === "world" ) {
					// 6A06B0: the interface opens its windows where the last session
					// left them at this screen size.
					const remembered = windowPlacement.enter( next.width, next.height );
					if ( remembered ) {
						popupPosition = remembered.mainPopup ?? null;
						mapHud.restorePosition( remembered.worldMap, next );
						gameGuide.close();
						extPlacement.reset();
					}
				}
				if ( phase !== "world" && !retainedWorld ) {
					// 6A01B0: logout writes them back before the session's windows go.
					persistWindowPositions();
					guildWarHud.reset( true );
					uniqueRankHud.reset();
					uniqueStatusHud.reset();
					uniqueHistoryHud.reset();
					dynamicRankingHud.reset();
					pvpDuelHud.reset();
					titleWindowHud.reset();
					eventCalendar.reset();
					changelogHud.reset();
					whatsNewHud.stop();
					jobHonor.reset();
					attendance.reset();
					styria.reset();
					battleArena.reset();
					collectionBook.reset();
					styriaConversationWasOpen = false;
					macroMenuHud.reset();
					closeRecovery();
					windowPlacement.reset();
					itemMall.reset();
					carriedShortcut = null;
					carriedMacroSlot = null;
					if ( panel === "Option" ) audioPreference( audioSaved, false );
					chatFeedbackObserved = -1;
					focusRequest = undefined;
					speech.reset();
					academyWasVisible = false;
					academyHud.reset();
					mainPopupHud.remember( "Character" );
					chatScroll.reset();
					statusScroll.reset();
					chatHud.reset();
					minimapHud.reset();
					playerGaugeHud.resetAbilityDetails();
					chatTab = 0;
					mapHud.reset();
					guideEvents.reset();
					gameGuide.reset();
					admittedWindows.clear();
					goldAmount = "";
					confirmDrop = "";
					inventorySlot = -1;
					selectedAction = 4000;
					partyForm.close();
					partyMatching.reset();
					resetPanel();
					socialName = "";
					socialSubject = "";
					socialContents = "";
					socialAmount = "";
					socialMember = 0;
					socialPage = 0;
					guildMemberOffset = 0;
					confirmSocial = "";
					selectedSkill = 0;
					skillPage = 0;
					hotbarHud.setPage( 0 );
					trainingMode = false;
					clearHotbar = false;
					trackedQuest = 0;
					minimapQueryKey = "";
					chatHud.state().chatPage = 0;
					chatText = "";
					chatTarget = "";
					inventoryPage = 0;
					cosSlot = -1;
					cosPage = 0;
					cosPlayerPage = 0;
					cosGid = 0;
					bindCosDraft( undefined );
				}
			}
			if ( resizedWorld && (phase === "world" || retainedWorld) ) {
				// GraphicApply relays layout to live children; a closed guide is absent.
				if ( panel === "Game Guide" ) gameGuide.relay( [ next.width, next.height ] );
				const extended = hud.data()
					?.extended[
						Number( extendedQuickslotHud.state().extVertical ) * 2 +
						Number( extendedQuickslotHud.state().extDouble )
					];
				if ( extended ) {
					// 548490 sizes the widget root from header ID10, not the protruding slots.
					const header = Object.values( extended ).find( node => node.id === 10 )!;
					extPlacement.fit( next.width, next.height, [ header.rect[2], header.rect[3] ] );
				}
			}
			if ( phase === "world" && windowPlacement.needsInitialSave() ) persistWindowPositions( false );
			if ( next.session?.servers ) {
				servers = next.session.servers;
				if ( !servers.some( s => s.id === selectedServer && s.operating ) ) {
					selectedServer = servers.find( s => s.operating )?.id ?? "";
				}
			}
			if ( !serversRequested && phase === "signed-out" ) {
				serversRequested = true;
				requestServers();
			}
			// Every shard "Check" (maintenance): keep asking until one runs.
			const serversRetry = serverListRefreshDue(
				servers,
				serverList && phase === "signed-out",
				pending,
				now,
				serversRetryAt
			);
			if ( serversRetry !== null ) {
				serversRetryAt = serversRetry;
				requestServers();
			}
			if ( next.session?.characters ) roster = next.session.characters;
			if ( next.frontend ) selectedCharacter = next.frontend.selectedCharacter ?? "";
			if ( phase === "character-select" && !next.session?.characters && !rosterRequested ) {
				rosterRequested = true;
				commands( { kind: "roster" } );
			}
			if ( !roster.some( c => c.name === selectedCharacter ) ) {
				selectedCharacter = next.frontend ?
					"" :
					roster.find( c => !c.deletePending )?.name ?? "";
			}
			// Rebuild after an owned input/resource change or an active timed effect.
			const game = next.gameplay,
				pose = game?.pose,
				local = game?.vitals.find( v => v.gid === game.localGid ),
				target = next.entities.find( e => e.gid === game?.target );
			const training = skillTraining.read( game?.skillCatalog, game?.skills );
			itemMall.observe( game?.itemMall );
			if ( game?.itemMall && !game.inventoryPending ) {
				const request = itemMall.takeNextPurchase( game.itemMall );
				if ( request ) sendGameplay( { kind: "mall-buy", request } );
			}
			dirty = false;
			windowMissing = [];
			gauges.begin();
			let hudCorner: UiRect | undefined;
			let quads: UiQuad[] = [];
			controls = [];
			blocks = [];
			paths = [ ...commonWindowPaths ];
			contentImages = new Set();
			const fontPath = text.path();
			if ( fontPath ) paths.push( fontPath );
			const w = next.width, h = next.height, full: UiRect = [ 0, 0, w, h ];
			const compact = compactHud.layout( w, h, displayClass.coarsePointer );
			const hudToolsHidden = !!compact && (!!panel || itemMall.isOpen() || !!compact.overlay);
			const layers = gameWindows.begin( phase === "world", panel, compact?.bounds ), flexible = !!layers;
			const drawFrame: UiAuthoredFrame = {
				gameWindows: layers,
				quads,
				controls,
				blocks,
				paths,
				w,
				h,
				full,
				hud: hud.data(),
				text,
				resources,
				windowPlacement,
				compact,
				chrome: frameChrome,
				compactPolicy: frameCompactPolicy,
				white,
				commonWindowPaths,
				admittedWindows,
				windowMissing,
				contentImages,
				phase,
				fontPath,
				pressed,
				hover,
				focus,
				copy: hudCopy,
				buttonFamily: hud.buttonFamily
			};
			/*
================
prompt

Only the original modal policy retires controls outside the question.
================
			*/
			function prompt( keep?: ( id: string | null ) => boolean ) {
				const mark = markWindow( drawFrame );
				if ( !flexible ) {
					controls = drawFrame.controls = keep ? controls.filter( c => keep( c.id ) ) : [];
					blocks = drawFrame.blocks = [ full ];
				}
				return mark;
			}
			const itemSlots: ItemSlotContext = {
				gameplay: next.gameplay,
				sex: wearerSex(
					next.gameplay?.localSex,
					next.session?.characters?.find( row => row.name === next.session?.character )?.gender
				),
				simulationTimeMs: next.simulationTimeMs ?? 0,
				warningPhase: equipmentWarningPhase,
				iconPath,
				carryFree: () => !repairHud.armed() && cosHud.itemTargetCursor() === null,
				touchInspect: () => experimental.state().saved.touchInspect,
				markEffect: () => slotEffects.mark(),
				warningShown: () => {
					equipmentWarningVisible = true;
				}
			};
			let targetBottom = 0, compactTelemetryTop = 4;
			const underbarScale = !compact && w < UNDERBAR_WIDTH ? w / UNDERBAR_WIDTH : 1,
				underbarHeight = compact ? compact.bottom : underBarHud.height( false ) * underbarScale;
			const besideParty = partyBoardHud.sharesWithChat( game, h ),
				room = chatReservation( compact, h - underbarHeight, chatHud.state().chatRows, besideParty );
			Object.assign( hudView, room );
			if ( berserkActor ) {
				const alpha = berserkEntryFlash( now - berserkStarted );
				if ( alpha > 0 ) {
					quads.push( {
						rect: full,
						uv: [ 0, 0, 1, 1 ],
						clip: full,
						texture: "",
						color: [ 1, 1, 1, alpha ]
					} );
				}
			}
			/*
			================
			windowOrigin
			================
			*/
			function windowOrigin(
				name: string,
				initial: UiRect,
				id = "window-drag:" + name,
				options: { drag?: UiRect; nativeExtent?: readonly [number, number]; } = {}
			) {
				return frameDraw.windowOrigin( drawFrame, { name, initial, id, options } );
			}
			/*
			================
			rect
			================
			*/
			function rect(
				r: UiRect,
				color: readonly [number, number, number, number],
				textureId = "",
				uv: UiRect = [ 0, 0, 1, 1 ],
				clip: UiRect = full
			) {
				return frameDraw.rect( drawFrame, { r, color, textureId, uv, clip } );
			}
			// CIFStateSlot children render after the icon: the admittance overlay
			// (6E8410), then the gauge at {0, cell, cell, 4} (6E7FA0).
			/*
			================
			buffViewer
			================
			*/
			function buffViewer( prefix: string, icons: readonly BuffViewerIcon[], ox: number, oy: number ) {
				return frameDraw.buffViewer( drawFrame, { prefix, icons, ox, oy } );
			}
			/*
			================
			image
			================
			*/
			function image(
				r: UiRect,
				path: string,
				color: UiQuad["color"] = white,
				uv: UiRect = [ 0, 0, 1, 1 ],
				clip: UiRect = full
			) {
				return frameDraw.image( drawFrame, { r, path, color, uv, clip } );
			}
			/*
			================
			paintWindowOps

			The shared shapes of the later-client and board windows
			(frame/window-ops.ts).
			================
			*/
			function paintWindowOps( ops: readonly WindowOp[] ) {
				return frameDraw.paintWindowOps( drawFrame, ops );
			}
			/*
			================
			paintBoardOps

			A board window in the HUD's own chrome. Returns its scrollbar
			thumb's travel, when it drew one.
			================
			*/
			function paintBoardOps( panel: UiPanel, ops: readonly BoardOp[] ): number | undefined {
				let travel: number | undefined;
				paths.push( ...windowOpPictures( ops ) );
				for ( const op of ops ) {
					const [x, y, width] = op.rect;
					if ( op.kind === "box" ) {
						windowBox( op.title, ...op.rect, frameDraw.portWindowTile() );
						closeButton( x + width - 26, y + 10, panelCloseId( panel ) );
					} else if ( op.kind === "action" ) {
						button( op.id, op.label, x, y, width, op.disabled, op.selected );
					} else if ( op.kind === "scrollbar" ) {
						travel = frameDraw.paintScrollbarOp( drawFrame, op );
					} else {
						frameDraw.paintWindowOp( drawFrame, op );
					}
				}
				return travel;
			}
			/*
			================
			label
			================
			*/
			function label(
				value: string,
				x: number,
				y: number,
				color: readonly [number, number, number, number] = white,
				clip: UiRect = full
			) {
				return frameDraw.label( drawFrame, { value, x, y, color, clip } );
			}
			// A window is one resource admission. Keep demand while withholding BOTH
			// pixels and hit areas, so a cold open cannot expose an empty clickable shell.
			/*
			================
			beginWindow
			================
			*/
			function beginWindow() {
				return frameDraw.beginWindow( drawFrame );
			}
			/*
			================
			endWindow
			================
			*/
			function endWindow(
				mark: readonly [number, number, number, number],
				owner = "primary",
				// The window's own rect, when its quads paint past it through a
				// clip (the world map's page tiles): the fit measures this
				// instead of every quad's raw extent.
				source?: UiRect
			) {
				return frameDraw.endWindow( drawFrame, mark, owner, source );
			}
			/*
			================
			windowBox
			================
			*/
			function windowBox( title: string, x: number, y: number, width: number, height: number, tile?: string ) {
				return frameDraw.windowBox( drawFrame, { title, x, y, width, height, tile } );
			}
			/*
			================
			button
			================
			*/
			function button(
				id: string,
				value: string,
				x: number,
				y: number,
				width = 120,
				disabled = false,
				selected = false,
				clientTop?: number
			) {
				return frameDraw.button( drawFrame, { id, value, x, y, width, disabled, selected, clientTop } );
			}
			/*
			================
			closeButton
			================
			*/
			function closeButton( x: number, y: number, id: CloseControlId ) {
				return frameDraw.closeButton( drawFrame, x, y, id );
			}
			/*
			================
			retainedHud
			================
			*/
			function retainedHud(
				cache: ReturnType<typeof createRetainedLayout<HudSection>>,
				key: readonly unknown[],
				build: () => void
			) {
				return hudDraw.retainedHud( drawFrame, cache, key, build );
			}
			/*
			================
			authoredGauge
			================
			*/
			function authoredGauge(
				slot: string,
				identity: number,
				node: import("@/engine/foundation/ui/authored-layout").AuthoredControl,
				ox: number,
				oy: number,
				fraction: number
			) {
				return hudDraw.authoredGauge( drawFrame, slot, identity, node, ox, oy, fraction );
			}
			/*
			================
			authoredImage
			================
			*/
			function authoredImage(
				node: AuthoredControl,
				ox: number,
				oy: number,
				path = node.texture,
				fraction = 1,
				tint: UiQuad["color"] = white
			) {
				return frameDraw.authoredImage( drawFrame, { node, ox, oy, path, fraction, tint } );
			}

			if ( gmObserved < 0 ) gmObserved = Math.max( 0, ...(game?.gmReplies ?? []).map( reply => reply.sequence ) );
			for ( const reply of game?.gmReplies ?? [] ) {
				if ( reply.sequence > gmObserved ) {
					gmObserved = reply.sequence;
					const value = reply.text ?? (reply.key ? hudCopy( reply.key ) : "");
					if ( reply.console ) appendConsoleLine( value );
					else hudMessages.append( value );
				}
			}
			/*
			================
			authoredText

			A static's text in its client rect. clipToControl keeps it inside
			that rect: true ends a long line with an ellipsis, "clip" cuts it
			at the edge.
			================
			*/
			function authoredText(
				node: AuthoredControl,
				ox: number,
				oy: number,
				value: string,
				clipToControl: boolean | "clip" = false,
				fontStyle = 0
			) {
				return frameDraw.authoredText( drawFrame, { node, ox, oy, value, clipToControl, fontStyle } );
			}
			/*
			================
			drawTransientBanners

			Desktop retains the native draw order and fixed origins. Compact mode
			wraps native-size text below the occupied combat header, warning first.
			================
			*/
			function drawTransientBanners( top?: number, panelTop = h ) {
				const occupied = pvpDuelHud.overlayBottom( hudView.next?.gameplay, Date.now() );
				if ( occupied ) top = Math.max( top ?? 0, occupied + 12 );
				// Port-only (#1976): only a seal drop's notice takes its
				// tier's weight (noticeBannerRow); every other notice on
				// this row keeps the native plate untouched. A reinforcement
				// success wears the later client's violet plate (#3260)
				// while its art is published, on the same notice row as
				// every other line (NOTICE_ROW_Y).
				const noticeRow = noticeBannerRow(
					notificationBanner,
					centreBannerPaths.every( p => !!resources.size( p ) )
				);
				const rows = [
					{
						value: uniqueBanner.value( hudCopy ),
						alpha: uniqueBanner.alpha(),
						paths: uniqueBannerPaths,
						y: 130,
						color: [ 0, 52, 92 ] as const,
						textRgb: undefined as readonly [number, number, number] | undefined,
						frame: {}
					},
					{
						value: notificationBanner.value( hudCopy ),
						alpha: notificationBanner.alpha(),
						paths: noticeRow.paths,
						y: noticeRow.y,
						color: noticeRow.color,
						textRgb: noticeRow.textRgb,
						frame: noticeRow.frame
					},
					{
						value: questBanner.value(),
						alpha: questBanner.alpha(),
						paths: questBannerPaths,
						y: 160,
						color: [ 0, 91, 66 ] as const,
						textRgb: undefined as readonly [number, number, number] | undefined,
						frame: {}
					}
				];
				if ( top !== undefined ) rows.sort( ( a, b ) => a.y - b.y );
				let bottom = top ?? 0;
				// The centre plate's art loads ahead of the first success
				// line, the way the notice art does through its own row.
				paths.push( ...centreBannerPaths );
				for ( const row of rows ) {
					paths.push( ...row.paths );
					if ( row.alpha <= 0 ) continue;
					const lines = top === undefined ?
						[ row.value ] :
						textLines( row.value, Math.max( 1, w - 80 ), value => text.run( value, 2 ).width );
					const lineHeight = text.extentHeight( 0, 2 ),
						width = Math.ceil( Math.max( 0, ...lines.map( value => text.run( value, 2 ).width ) ) ),
						height = lineHeight * lines.length,
						y = top === undefined ? row.y : bottom,
						x = (w >> 1) - (width >> 1);
					// Never paint part of a plate across chat or the touch bar.
					if ( compact && y + height + 4 > Math.min( panelTop, compact.top - room.chatStrip ) ) continue;
					quads.push(
						...uniqueBannerQuads(
							row.value,
							row.alpha,
							w,
							h,
							width,
							height,
							row.paths,
							resources.size,
							y,
							row.color,
							row.frame
						)
					);
					const textRgb = row.textRgb ?? ([ 1, 1, 1 ] as const);
					lines.forEach( ( value, index ) =>
						quads.push(
							...text.quads( value, [ x, y + index * lineHeight, width, lineHeight ], full, [
								textRgb[0],
								textRgb[1],
								textRgb[2],
								row.alpha
							], { fontIndex: 0, fontStyle: 2, hAlign: 1, vAlign: 0 } )
						)
					);
					bottom = y + height + 12;
				}
				return bottom;
			}
			/*
			================
			comboBox
			================
			*/
			function comboBox( r: UiRect, id: string, label: string, value: string, disabled = false ) {
				return frameDraw.comboBox( drawFrame, { r, id, label, value, disabled } );
			}
			/*
			================
			authoredButton
			================
			*/
			function authoredButton(
				node: AuthoredControl,
				ox: number,
				oy: number,
				id: string,
				label: string,
				disabled = false
			) {
				return frameDraw.authoredButton( drawFrame, { node, ox, oy, id, label, disabled } );
			}
			/*
			================
			authoredLabeledButton
			================
			*/
			function authoredLabeledButton(
				node: AuthoredControl,
				ox: number,
				oy: number,
				id: string,
				caption: string,
				disabled = false
			) {
				return frameDraw.authoredLabeledButton( drawFrame, { node, ox, oy, id, caption, disabled } );
			}
			/*
			================
			authoredCaption
			================
			*/
			function authoredCaption( node: AuthoredControl, ox: number, oy: number, caption: string ) {
				return frameDraw.authoredCaption( drawFrame, { node, ox, oy, caption } );
			}
			// Resource sections are reverse-insertion lists (9BD240), so native child
			// paint order is the reverse of controlsByName, not numeric control ID.
			/*
			================
			authoredChrome
			================
			*/
			function authoredChrome( node: AuthoredControl, ox: number, oy: number ) {
				return frameDraw.authoredChrome( drawFrame, { node, ox, oy } );
			}
			/*
			================
			partyEdit
			================
			*/
			function partyEdit(
				node: AuthoredControl,
				ox: number,
				oy: number,
				id: string,
				value: string,
				maxLength: number,
				native = false
			) {
				const multiline = id === "social-contents" || id === LETTER_BODY_EDIT;
				if ( multiline ) {
					// The guild notice editor (#710): a left-aligned multiline board.
					const r = authoredRect( node, ox, oy );
					controls.push( {
						id,
						label: node.name,
						kind: "text",
						value,
						rect: r,
						maxLength,
						multiline: true,
						textAlign: "left"
					} );
					const LINE_HEIGHT = 16;
					const measure = ( line: string ) => text.run( line ).width,
						lines = textBoardLines( value, r[2], measure ),
						start = Math.min( value.length, selection[0] ?? 0 ),
						end = Math.min( value.length, selection[1] ?? start ),
						caretLines = textBoardLines( value.slice( 0, end ), r[2], measure ),
						capacity = Math.max( 1, Math.floor( r[3] / LINE_HEIGHT ) ),
						first = focus === id ? Math.max( 0, caretLines.length - capacity ) : 0;
					let offset = 0;
					for ( const [index, line] of lines.entries() ) {
						const y = r[1] + (index - first) * LINE_HEIGHT;
						if ( index >= first && index < first + capacity ) {
							if ( focus === id && end > offset && start < offset + line.length ) {
								const left = measure( line.slice( 0, Math.max( 0, start - offset ) ) ),
									right = measure( line.slice( 0, Math.min( line.length, end - offset ) ) );
								rect( [ r[0] + left, y, right - left, LINE_HEIGHT ], [ .2, .4, .7, .6 ], "", [
									0,
									0,
									1,
									1
								], r );
							}
							quads.push(
								...text.quads( line, [ r[0], y, r[2], LINE_HEIGHT ], r, white, {
									vAlign: 0,
									overflow: "clip"
								} )
							);
						}
						offset += line.length;
						if ( value[offset] === "\n" ) offset++;
					}
					if ( focus === id && caretVisible ) {
						rect(
							[
								r[0] + measure( caretLines.at( -1 ) ?? "" ),
								r[1] + (caretLines.length - 1 - first) * LINE_HEIGHT,
								1,
								LINE_HEIGHT
							],
							white,
							"",
							[ 0, 0, 1, 1 ],
							r
						);
					}
					return;
				}
				// Port-only item links: the Global Chatting box draws a marker as its
				// label and keeps its focus on Alt presses (chat-link-hud.ts).
				const shown = ( part: string ) => chatLinkHud.display( id, part ),
					linkable = id === GLOBAL_CHAT_TEXT && chatLinksOn();
				const r = authoredRect( node, ox, oy ),
					ink = native ? authoredClientRect( node, ox, oy ) : r,
					hAlign = native ? node.hAlign : 0,
					vAlign = node.vAlign,
					width = text.run( shown( value ) ).width,
					offset = Math.max( 0, ink[2] - width ) *
						(hAlign === 2 ? 1 : hAlign === 1 ? .5 : 0);
				controls.push( {
					id,
					label: node.name,
					kind: "text",
					value,
					rect: r,
					maxLength,
					...(linkable ? { keepFocusOnAltPress: true } : {}),
					...(native ?
						{
							textInsets: node.client,
							textAlign: authoredEditAlign( hAlign )
						} :
						{})
				} );
				const start = Math.min( value.length, selection[0] ?? 0 ),
					end = Math.min( value.length, selection[1] ?? start ),
					before = text.run( shown( value.slice( 0, start ) ) ).width,
					through = text.run( shown( value.slice( 0, end ) ) ).width,
					caret = selection[2] === selection[0] ? before : through;
				// Match chatLayout's caret-following viewport; fitting text keeps its authored alignment.
				const scroll = focus === id && width > ink[2] ? Math.max( 0, caret - ink[2] + EDIT_CARET_WIDTH ) : 0,
					box: UiRect = [ ink[0] - scroll, ink[1], Math.max( ink[2], width ), ink[3] ];
				// The one line sits in the client rect by authored VAlign
				// and the caret covers that line box alone, never the
				// whole control height (inference, see EDIT_CARET_WIDTH).
				const lineHeight = Math.min( text.boardHeight() || ink[3], ink[3] ),
					lineTop = Math.round( ink[1] ) +
						(vAlign === 1 ?
							Math.floor( (ink[3] - lineHeight) / 2 ) :
							vAlign === 2 ?
							Math.floor( ink[3] - lineHeight ) :
							0);
				if ( focus === id && end > start ) {
					rect(
						[ ink[0] + offset + before - scroll, ink[1], through - before, ink[3] ],
						[ .2, .4, .7, .6 ],
						"",
						[
							0,
							0,
							1,
							1
						],
						ink
					);
				}
				quads.push( ...text.quads( shown( value ), box, ink, white, { overflow: "clip", hAlign, vAlign } ) );
				if ( focus === id && caretVisible ) {
					// A right-aligned empty edit puts the caret on the clip's right
					// edge, which the clip excludes; keep the native-looking caret
					// one pixel inside so 5A1A40's focused price edit stays visible.
					const caretX = Math.min(
						ink[0] + ink[2] - EDIT_CARET_WIDTH,
						Math.max( ink[0], ink[0] + offset + caret - scroll )
					);
					rect( [ caretX, lineTop, EDIT_CARET_WIDTH, lineHeight ], white, "", [
						0,
						0,
						1,
						1
					], ink );
				}
			}
			/*
			================
			simpleMessageBox

			The box every caller of CGInterface_ShowSimpleMessageBox (6888C0)
			opens: the tiled CIFMessageBox client under its frame ring, the
			caption, the body lines left at (30,65) and the centred Yes/No pair
			(52E720), sized by its lines (textMessageBoxLayout). Its sisters draw
			through this one owner so they share one look. The caller owns the
			blocks and controls around it.
			================
			*/
			function simpleMessageBox( box: frameDraw.MessageBox ) {
				return frameDraw.simpleMessageBox( drawFrame, box );
			}
			/*
			================
			nativePage
			================
			*/
			function nativePage( layout: AuthoredLayout, px: number, py: number, exclude: readonly number[] = [] ) {
				return frameDraw.nativePage( drawFrame, { layout, px, py, exclude } );
			}
			/*
			================
			pageManager

			A CIFPageManager (ifpagemanager) in its authored rect (window
			relative, at ox, oy): "[" page numbers "]" with the arrows outside,
			the current page in the manager's highlight colour and styled face.
			Each number and arrow is a control `prefix + page`.
			================
			*/
			function pageManager( rect: UiRect, ox: number, oy: number, page: number, pages: number, prefix: string ) {
				const authored = hud.data()?.windows.ifpagemanager,
					manager = pageManagerLayout( rect, page, pages );
				if ( !authored || manager.count <= 0 ) return;
				const node = ( id: number ) => Object.values( authored ).find( entry => entry.id === id )!;
				const template = { ...node( 10 ), client: [ 0, 0, 0, 0 ] as UiRect, hAlign: 1, vAlign: 1 };
				authoredText( { ...template, rect: [ manager.x - 4, manager.y, 4, manager.height ] }, ox, oy, "[" );
				authoredText(
					{ ...template, rect: [ manager.x + manager.count * manager.width, manager.y, 4, manager.height ] },
					ox,
					oy,
					"]"
				);
				for ( let index = 0; index < manager.count; index++ ) {
					const number = manager.first + index;
					const control = {
						...template,
						rect: [ manager.x + index * manager.width, manager.y, manager.width, manager.height ] as UiRect
					};
					const presentation = mallPageNumberPresentation( number, page );
					authoredText(
						presentation.color ? { ...control, color: presentation.color } : control,
						ox,
						oy,
						String( number + 1 ),
						false,
						presentation.fontStyle
					);
					controls.push( {
						id: prefix + number,
						label: String( number + 1 ),
						rect: authoredRect( control, ox, oy ),
						kind: "button"
					} );
				}
				if ( manager.previous >= 0 ) {
					const arrow = node( 1 );
					authoredButton(
						{ ...arrow, rect: [ manager.left - arrow.size[0], manager.y, 0, 0 ] },
						ox,
						oy,
						prefix + manager.previous,
						""
					);
				}
				if ( manager.next < manager.pages ) {
					authoredButton(
						{ ...node( 2 ), rect: [ manager.right, manager.y, 0, 0 ] },
						ox,
						oy,
						prefix + manager.next,
						""
					);
				}
			}
			/*
			================
			insertMessage
			================
			*/
			function insertMessage( box: Omit<InsertMessageView, "chrome" | "edit"> ) {
				drawInsertMessage( drawFrame, winDraw, {
					...box,
					chrome: ( at, caption ) => frameDraw.messageChrome( drawFrame, at, caption ),
					edit: ( { node, ox, oy, id, value, maxLength } ) =>
						partyEdit( node, ox, oy, id, value, maxLength, true )
				} );
			}
			/*
			================
			questionBox

			A Yes and No question over the world, in front of what is drawn.
			================
			*/
			function questionBox( box: Omit<QuestionBoxView, "chrome"> ) {
				const mark = prompt();
				drawQuestionBox( drawFrame, winDraw, {
					...box,
					chrome: ( at, caption ) => frameDraw.messageChrome( drawFrame, at, caption )
				} );
				drawFrame.gameWindows?.capture( drawFrame, mark );
			}
			/*
			================
			guildNoticePanel

			5F3D70 / 5F417A: six lines, 18-pixel pitch, scrollbar range lines - 6.
			The compact adaptation retains the same controls within the available area.
			================
			*/
			function guildNoticePanel( px: number, py: number, width = 440, height = 177 ) {
				const page = hud.data()?.windows.ifguildnotifycontents;
				if ( !page ) return;
				drawGuildNoticePanel(
					{
						frame: drawFrame,
						authoredChrome,
						authoredLabeledButton,
						measure: value => text.run( value ).width
					},
					{
						page,
						x: px,
						y: py,
						width,
						height,
						contents: game?.social?.guild?.contents ?? "",
						position: ( lines, visible ) => guildNoticeHud.position( lines, visible ),
						copy: hudCopy
					}
				);
			}
			/*
			================
			nativeFrame
			================
			*/
			function nativeFrame(
				node: AuthoredControl,
				px: number,
				py: number,
				caption: string,
				closeId: CloseControlId
			) {
				frameDraw.nativeFrame( drawFrame, { node, px, py, caption, closeId } );
			}
			/*
			================
			nativeTab
			================
			*/
			function nativeTab(
				id: string,
				caption: string,
				r: UiRect,
				selected: boolean,
				style: { family: string; disabled?: boolean; busy?: boolean; client?: UiRect; }
			) {
				frameDraw.nativeTab( drawFrame, { id, caption, r, selected, style } );
			}
			equipmentWarningVisible = false;
			cautionVisible = false;
			probe?.uiMark?.( "hud-setup" );
			slotEffects.beginPaint();
			/*
			================
			equipmentOverlay
			================
			*/
			function equipmentOverlay(
				item: import("@/engine/contracts/gameplay").InventoryItem | undefined,
				r: UiRect
			) {
				frameDraw.equipmentOverlay( drawFrame, itemSlots, { item, r } );
			}
			/*
			================
			itemEffects
			================
			*/
			function itemEffects( id: string, owned: import("@/engine/contracts/gameplay").InventoryItem, r: UiRect ) {
				frameDraw.itemEffects( drawFrame, itemSlots, { id, owned, r } );
			}
			/*
			================
			nativeItem
			================
			*/
			function nativeItem(
				id: string,
				item: { readonly icon?: string; readonly name?: string; readonly quantity?: number; } | undefined,
				r: UiRect,
				disabled = false,
				selected = false
			) {
				frameDraw.nativeItem( drawFrame, itemSlots, { id, item, r, disabled, selected } );
			}
			/*
			================
			itemCount
			================
			*/
			function itemCount(
				item:
					| { readonly quantity?: number; readonly typeFlags?: number; readonly refObjId?: number; }
					| undefined,
				r: UiRect
			) {
				frameDraw.itemCount( drawFrame, itemSlots, { item, r } );
			}
			/*
			================
			nativeSpin
			================
			*/
			function nativeSpin(
				node: AuthoredControl,
				px: number,
				py: number,
				previous: string,
				next: string,
				page: number,
				pages: number
			) {
				frameDraw.nativeSpin( drawFrame, { node, px, py, previous, next, page, pages } );
			}
			/*
			================
			inventorySortButton

			Port-only, not native (SRO_INVENTORY_SORT): the sort
			button of a container's window, left of its close button at
			(closeX, closeY). It shows pressed while that container is sorted
			and is disabled while any is. The control is placed whether or not
			the art has loaded, so it never drops from under the cursor.
			================
			*/
			function inventorySortButton(
				closeX: number,
				closeY: number,
				container: import("@/engine/contracts/gameplay").InventorySortContainer
			) {
				drawContainerSort( drawFrame, view?.gameplay, container, closeX, closeY, image );
			}
			/*
			================
			popupGeometry
			================
			*/
			function popupGeometry( page: MainPopupPage ) {
				return mainPopupGeometry(
					page,
					hud.data()!.windows.ifmainpopup!,
					w,
					h,
					mainPopupStart( page, w, h ),
					underBarHud.popupLift( !!compact )
				);
			}
			/*
			================
			mainPopup
			================
			*/
			function mainPopup( page: MainPopupPage, popup: ReturnType<typeof mainPopupGeometry> ) {
				hudView.panel = panel;
				hudView.hudData = hud.data();
				hudView.inventorySortButton = inventorySortButton;
				mainPopupHud.draw( drawFrame, hudView, page, popup );
			}
			const x = Math.max( 0, Math.round( (w - 380) / 2 ) ), y = Math.max( 0, Math.round( (h - 520) / 2 ) );
			const operationStatus = next.frontend?.creation?.status ?? next.frontend?.status;
			diagnosticError = next.worldError ?? next.resourceError ?? next.session?.error ?? game?.error ??
				game?.chat?.error ?? next.frontend?.error ?? guideResources.error() ?? resLayoutResources.error() ??
				minimapResources.error() ??
				hud.error() ?? text.error() ?? resources.error() ?? null;
			// CPSTitle 73E7B0 replaces timer 1000 with a 15000 ms deadline. A camera
			// phase never renews it; 7425E0 retires the title process after its fade.
			const error = (operationStatus ?
				catalogMessage( operationStatus, title.catalog( operationStatus.key ) ) :
				undefined) ??
				(next.frontend && titleNotice ?
					(titleNotice.status === undefined ?
						"UIO_MSG_ERROR_CITATION" :
						titleStatusMessage(
							titleNotice.status,
							titleNotice.argument,
							title.catalog,
							{ reason: titleNotice.blockReason, end: titleNotice.blockEnd }
						)) :
					message) ??
				"";
			const titlePending = pending || next.frontend?.entryPending === true || phase === "listing-servers" ||
				phase === "authenticating";
			// CPSMission 7292E0 creates the artwork and gauge as one screen;
			// 728E10 retires them only at load completion. Session diagnostics do
			// not end this lifetime. Resume can precede the frontend snapshot.
			const missionFrontend = !next.frontend ||
				[ "world", "loading-world" ].includes( next.frontend.phase );
			const awaitingWorldResources = missionFrontend && !retainedWorld &&
				([ "connecting", "entering-world", "reconnecting" ].includes( phase ) ||
					phase === "world" && !next.worldReady);
			const missionLoading = (awaitingWorldResources || next.frontend?.phase === "loading-world" ||
				next.worldTransitionRegion !== undefined || !!next.travel) && phase !== "disconnected";
			// World load end (683B40) calls 575D10(worldMap, 1): every completed load,
			// teleports included, re-arms AUTO MOVE.
			if ( missionLoading ) mapWorldLoading = true;
			else if ( mapWorldLoading && phase === "world" && next.worldReady ) {
				mapWorldLoading = false;
				mapHud.follow();
			}
			const frontendLoading = next.frontend &&
				[ "loading-title", "loading-create", "loading-race", "loading-dock" ].includes( next.frontend.phase );
			let request: LoadingRequest | null = null;
			if ( frontendLoading ) {
				const f = next.frontend!;
				request = {
					key: f.phase + ":" + f.generation,
					background: nativeImage(
						ROOT + "interface/loading/loading_charactercustom" +
							(f.phase === "loading-create" && f.race === 1 ? "" : "_europe") + ".ddj"
					),
					progress: f.loadingProgress ?? 0,
					complete: false,
					startup: f.phase === "loading-title",
					status: f.loadingStatus ?? "Loading scene assets"
				};
			} else if ( missionLoading ) {
				const revision = next.travel?.revision;
				if (
					!loading?.key.startsWith( "mission:" ) ||
					revision !== undefined && loadingTravelRevision !== undefined && revision !== loadingTravelRevision
				) {
					loadingGeneration++;
					loadingTravelRevision = revision;
				} else if ( revision !== undefined ) loadingTravelRevision = revision;
				const key = "mission:" + loadingGeneration;
				const background = loading?.key === key ?
					loading.background :
					next.travel ?
					travelLoadingBackground( next.travel, takeLoadingVariant() ) :
					(next.frontend?.phase === "loading-world" || next.worldTransitionRegion === undefined) ?
					missionLoadingQuads( w, h, takeLoadingVariant(), 0 )[1]!.texture :
					regionLoadingBackground( next.worldTransitionRegion! );
				request = {
					key,
					background,
					progress: next.loadingProgress ?? 0,
					complete: phase === "world" && next.worldReady && next.worldTransitionRegion === undefined,
					startup: false,
					status: "Loading world assets"
				};
			}
			// Browser inference: the frontend owns dock/title controls. A missing
			// snapshot waits on native transition art; transport state alone must
			// not construct a second roster/login interface.
			if ( !request && !next.frontend && !retainedWorld && phase !== "world" && phase !== "disconnected" ) {
				const dock = phase === "character-select" || phase === "loading-roster";
				request = {
					key: dock ? "awaiting-dock" : "awaiting-title",
					background: nativeImage( ROOT + "interface/loading/loading_charactercustom_europe.ddj" ),
					progress: 0,
					complete: false,
					startup: !dock,
					status: "Loading scene assets"
				};
			}

			loading = loadingPresentation(
				loading,
				request,
				now,
				phase === "disconnected" || next.frontend?.phase === "failed"
			);
			const worldVisible = (phase === "world" || retainedWorld) && !loading && next.worldReady &&
				(!next.frontend || next.frontend.phase === "world");
			worldShown = worldVisible;
			// Named again below when the bar draws in the right column.
			hudView.guideColumn = undefined;
			// Port-only (#3925): the maintenance notice reads the schedule
			// only while the title screens are up and its row is on.
			const noticeOn = experimental.state().saved.maintenanceNotice;
			maintenanceHud.frame( apiBase, now, noticeOn && !worldVisible );
			const maintenanceLine = noticeOn ? maintenanceHud.notice() ?? undefined : undefined;
			if ( !(phase === "world" || retainedWorld) ) {
				windowWarm.reset();
				titleWarmAdded = false;
			}
			// One unseen window build per idle frame; see window-warm.ts.
			const warming = windowWarm.begin(
				worldVisible && !!hud.data() && !!game?.progression && panel === "" && !carriedItem && !shopOpenRequest
			);
			// The unseen build sets the panel directly: no enter/leave hooks, no
			// transient resets (setPanel would cancel a pending shop open).
			if ( warming !== null ) {
				setPanel( warming, "warm" );
				if ( warming === "Skills" ) windowWarm.add( skillWindowWarmPaths() );
			}
			if ( worldVisible && hud.data() ) {
				// Every window's declared chrome joins the session demand at
				// world entry (#5467): no first open decodes its own art.
				if ( !windowWarm.declared() ) windowWarm.declare( windowWarmArt( hud.data()!.actions ) );
				declareTitleWarmArt();
				if ( chatFeedbackObserved < 0 ) {
					chatFeedbackObserved = Math.max(
						0,
						...(game?.chat?.feedback ?? []).map( notice => notice.sequence )
					);
				}
				for ( const notice of game?.chat?.feedback ?? [] ) {
					if ( notice.sequence > chatFeedbackObserved ) {
						chatFeedbackObserved = notice.sequence;
						hudMessages.append( chatFeedbackText( notice, hudCopy ) );
					}
				}
			}
			if ( loading ) {
				blocks.push( full );
				// Every frontend loading screen renders the screen behind it for
				// its art alone: the dock's bars and buttons are resident before
				// the dock shows (frontendArtReady holds the screen until then).
				if ( (loading.startup || frontendLoading) && next.frontend ) {
					const output = title.render( next.frontend, {
						w,
						h,
						account,
						password,
						servers,
						selected: selectedServer,
						pending: titlePending,
						serverList,
						input: {
							hover,
							pressed,
							focus,
							selection,
							draft: serverDraft,
							offset: serverOffset,
							now,
							message: error,
							credentialsLocked: loginReplyPending || phase === "authenticating",
							notice: maintenanceLine
						},
						roster,
						selectedCharacter
					} );
					paths.push( ...output.paths );
				}
				if ( !loading.startup ) {
					const output = loadingScreenQuads( w, h, loading.background ?? "", loading.progress );
					quads.push( ...output );
					paths.push( ...output.map( q => q.texture ).filter( Boolean ) );
				}
			} else if ( next.frontend && ![ "world", "loading-world", "failed" ].includes( next.frontend.phase ) ) {
				const output = title.render( next.frontend, {
					w,
					h,
					account,
					password,
					servers,
					selected: selectedServer,
					pending: titlePending,
					serverList,
					input: {
						hover,
						pressed,
						focus,
						selection,
						draft: serverDraft,
						offset: serverOffset,
						now,
						message: error,
						credentialsLocked: loginReplyPending || phase === "authenticating",
						notice: maintenanceLine
					},
					roster,
					selectedCharacter
				} );
				quads.push( ...output.quads );
				controls.push( ...output.controls );
				paths = drawFrame.paths = output.paths;
				if ( (next.frontend.phase === "dock" || next.frontend.phase === "create") && !next.frontend.dialog ) {
					blocks.push( ...output.controls.map( control => control.rect ) );
				} else blocks.push( full );
				for ( const row of output.labels ) label( row.value, row.x, row.y, [ 1, 1, 1, row.alpha ] );
			} else if ( !worldVisible && !retainedWorld ) {
				blocks.push( full );
				rect( full, [ 0, 0, 0, 1 ] );
			} else {
				const character = roster.find( c => c.name === next.session?.character ), hudData = hud.data();
				guideIconsHud.beginFrame( w );
				hudView.hudData = hudData;
				hudView.game = game;
				hudView.compact = compact;
				hudView.character = character;
				hudView.next = next;
				hudView.local = local;
				hudView.options = options;
				hudView.now = now;
				hudView.layoutResourcesRevision = layoutResourcesRevision;
				hudView.berserkActor = berserkActor;
				hudView.berserkFrame = berserkFrame;
				hudView.berserkStarted = berserkStarted;
				hudView.petBuffState = petBuffState;
				// Carry the upper HUD bottom and pet presence into the later target layout.
				hudView.targetBottom = targetBottom;
				hudView.cautionVisible = cautionVisible;
				probe?.uiMark?.( "hud-loading" );
				targetBottom = playerGaugeHud.draw( drawFrame, hudView );
				cautionVisible = hudView.cautionVisible;
				hudView.boardSuppressed = boardSuppressed;
				hudView.simulationTimeMs = next.simulationTimeMs ?? 0;
				buffBoardHud.draw( drawFrame, hudView, experimental.state().saved.warlockDotIcons );
				// The plate's owner: the flag war's mission timer, or (port-only,
				// #3910, the Experimental row) the Battle Arena's match clock,
				// which the later client arms on the same CIFTimerWnd (VSRO
				// 89FE64 on the begin, 89D1C4 on every match state).
				// Port-only, custom: a duel's phase clock arms it too, its
				// wall-clock end read onto the simulation clock.
				const duelEndsAt = pvpDuelClockEnd( game?.pvpDuel, quickslotTime, Date.now() );
				const timerEndsAt = game?.flagWar?.timerEndsAt || game?.battleArena?.match?.timerEndsAt || duelEndsAt;
				if ( hudData && timerEndsAt ) {
					const plate = hudData.windows.iftimerwnd;
					if ( plate ) {
						// CIFTimerWnd (ginterface GDR_TIMER_WND, iftimerwnd statics):
						// the timer's digits. The native red tint under a minute
						// is mode-2 only (0x5184DD); neither the flag war nor the
						// arena (VSRO 89FEA4 arms it without the mode setter)
						// sets it, so the digits stay plain at every remainder.
						// The viewport layout moves the plate beside the minimap
						// (6A0BC0); the statics keep their offsets inside it.
						const origin = timerPlateOrigin( w, authoredRect( hudData.root.GDR_TIMER_WND!, 0, 0 )[2] ),
							reading = flagWarTimerReading( timerEndsAt - quickslotTime );
						authoredImage(
							plate.GDR_TIMER_MIN_0_STA!,
							origin[0],
							origin[1],
							flagWarTimerDigitTexture( reading.minTens ),
							1,
							white
						);
						authoredImage(
							plate.GDR_TIMER_MIN_1_STA!,
							origin[0],
							origin[1],
							flagWarTimerDigitTexture( reading.minOnes ),
							1,
							white
						);
						authoredImage( plate.GDR_TIMER_CENTER_STA!, origin[0], origin[1], undefined, 1, white );
						authoredImage(
							plate.GDR_TIMER_SEC_0_STA!,
							origin[0],
							origin[1],
							flagWarTimerDigitTexture( reading.secTens ),
							1,
							white
						);
						authoredImage(
							plate.GDR_TIMER_SEC_1_STA!,
							origin[0],
							origin[1],
							flagWarTimerDigitTexture( reading.secOnes ),
							1,
							white
						);
					}
				}
				hudView.partyBuffStates = partyBuffStates;
				hudView.targetBottom = targetBottom;
				targetBottom = partyBoardHud.draw( drawFrame, hudView );
				hudView.panel = panel;
				probe?.uiMark?.( "hud-boards" );
				hudView.chatText = chatText;
				hudView.chatTab = chatTab;
				hudView.caretVisible = caretVisible;
				hudView.composing = composing;
				hudView.selection = selection;
				hudView.underbarScale = underbarScale;
				hudView.underbarHeight = underbarHeight;
				hudView.regionReady = regionReady;
				hudView.transientBanners = drawTransientBanners;
				hudView.target = target;
				chatHud.draw( drawFrame, hudView );
				probe?.uiMark?.( "hud-chat" );
				hudView.targetBuffState = targetBuffState;
				hudView.targetBottom = targetBottom;
				hudView.compactTelemetryTop = compactTelemetryTop;
				targetBottom = targetWindowHud.draw( drawFrame, hudView );
				compactTelemetryTop = hudView.compactTelemetryTop;
				if ( compact && hudData ) {
					// Banners own a separate strip below player, pet, target buffs and telemetry.
					compactTelemetryTop = Math.max( targetBottom, compactTelemetryTop );
					if ( !panel && !itemMall.isOpen() ) {
						targetBottom = drawTransientBanners(
							compactTelemetryTop + (hudToolsHidden ? 0 : HUD_TOOLS_HEIGHT + 12)
						);
					}
				}
				const barX = compact ? 0 : Math.trunc( (w - UNDERBAR_WIDTH) / 2 ),
					barY = compact ? compact.top : h - underBarHud.height( false );
				hudView.barX = barX;
				hudView.barY = barY;
				// Port-only, not native: a fine pointer on a window narrower than the
				// underbar keeps the native bottom HUD; the whole strip
				// (bar, slots, pets, whisper list, system filter, queue chip) scales
				// to the window together instead of being swapped for bigger
				// controls. The fit below anchors the group to the bottom center.
				const barStrip = compact || w >= UNDERBAR_WIDTH ?
					null :
					[ quads.length, controls.length, blocks.length ] as const;
				hudView.hudData = hudData;
				hudView.game = game;
				hudView.compact = compact;
				hudView.layoutResourcesRevision = layoutResourcesRevision;
				hudView.hotbarPage = hotbarHud.page();
				underBarHud.draw( drawFrame, hudView );
				hudView.guildTab = guildTab;
				guideIconsHud.drawLetterAlarm( drawFrame, hudView );
				if (
					hudData && game?.cosRecords?.length &&
					(!compact || compact.overlay === "pets" && compact.top > targetBottom)
				) {
					const shown = (game.cosStatusRecords ?? game.cosRecords).map( record =>
						game.cosRecords?.find( current => current.gid === record.gid ) ?? record
					);
					const mark = beginWindow();
					drawCosPanel( drawFrame, winDraw, {
						records: shown,
						references: hudData.cosReferences,
						training: game.petTraining,
						entities: next.entities,
						now: next.simulationTimeMs ?? 0,
						selected: cosHud.selected(),
						open: cosHud.open(),
						context: cosCommandContext(),
						bar: [ barX, barY ],
						touchTop: compact ? targetBottom : null,
						iconPath
					} );
					if ( compact ) {
						fitUiGroup(
							quads,
							controls,
							mark[0],
							mark[1],
							[ 0, targetBottom, w, compact.top - targetBottom ],
							full,
							{
								blocks,
								firstBlock: mark[2],
								disableDrag: compactWindowDrag
							}
						);
					}
				}
				chatHud.drawPopups( drawFrame, hudView );
				probe?.uiMark?.( "hud-underbar" );
				hudView.quickslotTime = quickslotTime;
				hudView.itemSlots = itemSlots;
				hudView.training = training;
				// Port-only, not native (v1.696 interface, #5118): lend later bar geometry without a setter.
				hudView.underMenuBar = underBarHud.active( !!compact ) ?
					{ layout: underBarHud.layout( false )!, origin: [ barX, barY ] } :
					null;
				hotbarHud.draw( drawFrame, hudView );
				if ( barStrip ) {
					// The bounds are the strip's own extent at the width's scale, so
					// fitUiGroup lands the group bottom-center anchored exactly where
					// the transform means it: same call, same text-run scaling, no
					// separate transform to keep in step with the windows'.
					const strip = quads.slice( barStrip[0] );
					if ( strip.length ) {
						const left = Math.min( ...strip.map( q => q.rect[0] ) ),
							top = Math.min( ...strip.map( q => q.rect[1] ) ),
							right = Math.max( ...strip.map( q => q.rect[0] + q.rect[2] ) ),
							scale = Math.min( 1, w / Math.max( 1, right - left ) ),
							width = Math.max( 1, (right - left) * scale ),
							height = Math.max( 1, (h - top) * scale );
						fitUiGroup(
							quads,
							controls,
							barStrip[0],
							barStrip[1],
							[
								Math.floor( (w - width) / 2 ),
								h - height,
								width,
								height
							],
							full,
							{ blocks, firstBlock: barStrip[2] }
						);
					}
				}
				// The right column under the minimap (right-column-layout.ts): gauge
				// slot, icon row, quest tracker, then the bar's default spot.
				hudView.worldVisible = worldVisible;
				const columnMinimap = compact ? undefined : minimapHud.deskCorner( hudView, w );
				extPlacement.setColumn( guideIconsHud.columnAbove( drawFrame, hudView, columnMinimap ) );
				extendedQuickslotHud.draw( drawFrame, hudView );
				quickbarKeysHud.draw( drawFrame, hudView );
				const columnBar = extendedQuickslotHud.bounds();
				hudView.guideColumn = guideIconsHud.guideColumn( drawFrame, hudView, columnMinimap, columnBar );
				if ( clearHotbar ) {
					button(
						"hotbar-clear",
						clearHotbar ? "Done" : "Clear slot",
						compact || w < UNDERBAR_WIDTH ? w - 84 : barX + 652,
						barY - 40,
						80,
						false,
						clearHotbar
					);
				}
				hover = drawFrame.hover = mapHud.present( {
					next,
					game,
					pose,
					panel,
					w,
					h,
					full,
					bounds: compact && compact.top >= 200 ? compact.bounds : undefined,
					hover,
					hudData,
					trackedQuest,
					locatedQuest: questList?.lastLocated() ?? undefined,
					fortressHolder: fortressStaffView().holder,
					minimapResources,
					caveMaps: minimapResources.caveMaps(),
					mapTeleport,
					reverseScrollHud,
					// Port-only, not native (v1.696 interface, #5118): the
					// renewal world map chrome (worldmapguide_renewal.2dt),
					// with its quest row's own note.
					later: interfaceSkin.v1696() ?
						{ questNote: interfaceSkin.text( "UIIT_STT_WORLDMAP_LEVEL_QUEST_LIST", "" ) } :
						null,
					text,
					resources,
					paths,
					quads,
					controls,
					hudCopy,
					beginWindow,
					endWindow,
					windowBox,
					authoredButton,
					closeButton,
					image
				} );
				probe?.uiMark?.( "hud-hotbar" );
				hudView.pose = pose;
				hudView.trackedQuest = trackedQuest;
				hudView.targetBottom = targetBottom;
				hudCorner = compact && panel === "Map" ? undefined : minimapHud.draw( drawFrame, hudView );
				probe?.uiMark?.( "hud-minimap" );
				if ( panel === "System" && hudData ) {
					drawSystemWindow( drawFrame, winDraw, {
						page: hudData.windows.ifsystemwnd!,
						closeId: panelCloseId( "System" )
					} );
				}
				if ( panel === "Event Calendar" && hudData ) {
					// Port-only, not native (#3532).
					const tile = hudData.windows.ifoption!.GDR_OPTION_BGTILE!.texture;
					drawOpsWindow( drawFrame, winDraw, {
						name: "Event Calendar",
						title: "Event Calendar",
						size: [ EVENT_CALENDAR_WIDTH, EVENT_CALENDAR_HEIGHT ],
						closeId: panelCloseId( "Event Calendar" ),
						view: origin =>
							eventCalendarView( {
								origin,
								tile,
								state: eventCalendar.state(),
								serverNowMs: eventCalendar.serverNowMs( Date.now() ),
								measure: value => text.run( value ).width
							} )
					} );
				}
				if ( panel === "Changelog" && hudData ) {
					drawChangelog( drawFrame, frameDraw, {
						tile: hudData.windows.ifoption!.GDR_OPTION_BGTILE!.texture,
						state: changelogHud.state(),
						list: noteList,
						measure: value => text.run( value ).width,
						hover,
						tabs: experimentalTabsFor( next.session, next.gameplay )
					} );
				}
				if ( panel === "Job Honor Rank" && hudData ) {
					// Port-only, not native (#3530): the ops and their renderer live
					// together in hud/job-honor-view.ts.
					drawJobHonor( drawFrame, {
						paint: frameDraw,
						tile: hudData.windows.ifoption!.GDR_OPTION_BGTILE!.texture,
						state: jobHonor.state( Date.now() )
					}, hudCopy );
				}
				if ( panel === "Temple area Point" ) {
					drawTempleReputationPanel( drawFrame, {
						windows: v1696Windows,
						copy: v1696Copy,
						feed: view?.gameplay?.templeReputation ?? null,
						paint: frameDraw
					} );
				}
				if ( panel === "Attendance Calendar" && hudData ) {
					/*
					================
					drawV1696AttendancePanel

					Port-only, not native (v1.696 interface, #5118): the attendance
					window under the later skin, over the v1.150 state and click ids.
					False keeps the v1.150 window for this frame (the skin is off, the
					layout is still loading, or no feed has arrived).
					================
					*/
					function drawV1696AttendancePanel(): boolean {
						if ( !v1696Windows.enabled() || !hudData ) return false;
						const admission = beginWindow();
						const drawn = drawV1696Attendance( drawFrame, {
							windows: v1696Windows,
							copy: v1696Copy,
							state: attendance.state( Date.now() ),
							itemName: attendanceItemName
						} );
						if ( !drawn ) {
							// Nothing drew: drop the admitted common paths before v1.150 admits its own.
							drawFrame.paths.length = admission[3];
							return false;
						}
						endWindow( admission );
						return true;
					}
					if ( !drawV1696AttendancePanel() ) {
						// Port-only, not native (#3255).
						const tile = hudData.windows.ifoption!.GDR_OPTION_BGTILE!.texture;
						drawOpsWindow( drawFrame, winDraw, {
							name: "Attendance Calendar",
							title: "Attendance Calendar",
							size: [ ATTENDANCE_WIDTH, ATTENDANCE_HEIGHT ],
							closeId: panelCloseId( "Attendance Calendar" ),
							view: origin =>
								attendanceView( {
									origin,
									tile,
									state: attendance.state( Date.now() ),
									itemName: attendanceItemName
								} )
						} );
					}
				}
				if ( panel === "Styria Clash" && hudData ) {
					// Port-only, not native (#3648 slice 5), in the msgbox2 frame of
					// the Battle Arena windows (#3910, #5819).
					drawOpsWindow( drawFrame, winDraw, {
						name: "Styria Clash",
						size: [ STYRIA_WIDTH, STYRIA_HEIGHT ],
						closeId: panelCloseId( "Styria Clash" ),
						view: origin =>
							styriaView( {
								origin,
								state: styria.state( Date.now() ),
								copy: hudCopy,
								choices: styriaConversationChoices( next.gameplay?.npcConversation )
							} )
					} );
				}
				if ( panel === FORTRESS_DUNGEON_PANEL && hudData ) {
					// Port-only, not native (#5880), in the same msgbox2 frame.
					const staff = fortressStaffView();
					const canCreate = staff.holder && fortressGateOperator( staff.member?.role ?? 0 );
					drawOpsWindow( drawFrame, winDraw, {
						name: FORTRESS_DUNGEON_PANEL,
						size: [ FORTRESS_DUNGEON_WIDTH, FORTRESS_DUNGEON_HEIGHT ],
						closeId: panelCloseId( FORTRESS_DUNGEON_PANEL ),
						view: origin =>
							fortressDungeonView( {
								origin,
								...fortressDungeonHud.viewState( canCreate ),
								copy: hudCopy
							} )
					} );
				}
				if ( panel === FORTRESS_INTRO_PANEL && hudData ) {
					// Port-only, not native (#5341).
					drawOpsWindow( drawFrame, winDraw, {
						name: FORTRESS_INTRO_PANEL,
						size: [ FORTRESS_INTRO_WIDTH, FORTRESS_INTRO_HEIGHT ],
						closeId: panelCloseId( FORTRESS_INTRO_PANEL ),
						view: origin =>
							fortressIntroView( {
								origin,
								text: fortressIntroHud.text(),
								canEdit: fortressStaffView().holder &&
									guildSelf( view?.gameplay?.social )?.grade === 0,
								copy: hudCopy
							} )
					} );
				}
				const pvpQueueOn = experimental.state().saved.pvpQueue && next.gameplay?.pvpQueue === true;
				const pvpDuel = pvpQueueOn ? next.gameplay?.pvpDuel ?? null : null;
				if ( panel === PVP_QUEUE_PANEL && hudData && pvpQueueOn ) {
					// Port-only, custom (SRO_PVP_QUEUE): the queue window's
					// drawing is hud/pvp-duel-view.ts's ops.
					const admission = beginWindow();
					const [px, py] = windowOrigin( PVP_QUEUE_PANEL, pvpPanelRect( "queue", w, h ) );
					const social = next.gameplay?.social;
					const ranks = pvpDuelHud.rankAsk( pvpDuel, Date.now() );
					if ( ranks ) sendGameplay( ranks );
					paintWindowOps( pvpQueueView( {
						rankPages: pvpDuelHud.rankPages,
						origin: [ px, py ],
						feed: pvpDuel,
						party: {
							size: social?.leader && next.gameplay ? partyMembers( next.gameplay ).length + 1 : 1,
							leader: !!social?.leader && social.leader === social.self
						},
						now: Date.now()
					}, hudCopy ) );
					closeButton( px + PVP_QUEUE_WIDTH - 26, py + 10, panelCloseId( PVP_QUEUE_PANEL ) );
					endWindow( admission );
				}
				if ( panel === PVP_KINGS_PANEL && hudData && pvpQueueOn ) {
					// Port-only, custom: the PvP Kings board, re-asked while open.
					const ask = pvpDuelHud.boardAskDue( Date.now() );
					if ( ask ) sendGameplay( ask );
					const admission = beginWindow();
					const [px, py] = windowOrigin( PVP_KINGS_PANEL, pvpPanelRect( "kings", w, h ) );
					const boardState = pvpDuelHud.state();
					paintWindowOps( pvpKingsView( {
						origin: [ px, py ],
						board: pvpDuel?.boards?.[boardState.boardMode] ?? pvpDuel?.board ?? null,
						mode: boardState.boardMode,
						page: boardState.boardPage
					}, hudCopy ) );
					closeButton( px + PVP_KINGS_WIDTH - 26, py + 10, panelCloseId( PVP_KINGS_PANEL ) );
					endWindow( admission );
				}
				if ( panel === "Battle Arena" && hudData ) {
					const admission = beginWindow();
					// Port-only, not native (#3910): the later client's arena
					// windows (hud/battle-arena-view.ts) where the later client
					// opens them, in their own msgbox2 frame; the rule select's
					// confirm is a confirm box over it (5840A8).
					const state = battleArena.state();
					const [ww, wh] = battleArenaWindowSize( state.page );
					const [ax, ay] = battleArenaWindowOrigin( state.page, w, h );
					const [px, py] = windowOrigin( "Battle Arena:" + (state.page ?? "rule"), [ ax, ay, ww, wh ] );
					paintWindowOps( battleArenaView( {
						origin: [ px, py ],
						state,
						copy: hudCopy,
						completionWidth: text.run( hudCopy( "UIIT_CTL_ARENA_JOIN_WINDOW_COMPLETION" ), 0 ).width,
						measure: value => text.run( value, 0 ).width,
						members: battleArenaGuildMembers( next.gameplay?.social?.guild )
					} ) );
					closeButton( px + ww - 26, py + 10, panelCloseId( "Battle Arena" ) );
					endWindow( admission );
					const question = battleArenaConfirmLine( { state, copy: hudCopy } );
					if ( question ) {
						const mark = beginWindow();
						if ( !flexible ) controls = drawFrame.controls = [];
						if ( !flexible ) blocks.push( full );
						simpleMessageBox( {
							title: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
							lines: [ question ],
							yes: "battle-arena-confirm-yes",
							no: "battle-arena-confirm-no"
						} );
						endWindow( flexible ? mark : [ mark[0], 0, mark[2], mark[3] ], "modal:" + panel );
						if ( !flexible ) blocks.push( full );
					}
				}
				// Port-only (#3910): the score window, and the rank window
				// unless the rule is Flag, while an arena match stands.
				if ( hudData && phase === "world" ) {
					// Port-only, not native (v1.696 interface, #5118): the later rank includes one empty strip.
					paintWindowOps( battleArenaHudOps( {
						screenWidth: w,
						state: battleArena.state(),
						v1696: v1696Ui
					} ) );
				}
				if ( hudData && phase === "world" && pvpQueueOn ) {
					// Port-only, custom (SRO_PVP_QUEUE): the status re-ask while the queue window is
					// open or the player queued (hud/pvp-duel-hud.ts), then the top-center overlay.
					const ask = pvpDuelHud.statusAsk( pvpDuel, panel === PVP_QUEUE_PANEL, Date.now() );
					if ( ask ) sendGameplay( ask );
					pvpDuelHud.noteFeed( pvpDuel, Date.now() );
					if ( pvpDuel ) {
						paintWindowOps( pvpDuelOverlay( {
							pose: next.gameplay?.pose ?? null,
							screenWidth: w,
							feed: pvpDuel,
							now: Date.now(),
							resultUntil: pvpDuelHud.state().resultUntil
						}, hudCopy ) );
					}
				}
				if ( panel === "Collection Book" && hudData ) {
					drawCollectionBook( drawFrame, winDraw, {
						layouts: resLayoutResources.collection(),
						state: collectionBook.state(),
						copy: hudCopy,
						measure: value => text.run( value, 0 ).width
					} );
				}
				// Port-only (#3648 slice 5): the score strip over the
				// world while a Styria match runs.
				if ( hudData && phase === "world" ) {
					paintWindowOps( styriaStripOps( {
						origin: [ (w - STYRIA_STRIP_WIDTH) / 2, 10 ],
						state: styria.state( Date.now() )
					} ) );
				}
				if ( panel === "Auto Potion" && hudData ) {
					drawAutoPotionWindow( drawFrame, winDraw, {
						hud: autoPotion,
						expanded: experimental.state().saved.transportAutoPotion,
						later: v1696Windows.enabled() ? { windows: v1696Windows, copy: v1696Copy } : null,
						placement: windowPlacement
					} );
				}
				if ( panel === "Experimental" && hudData ) {
					drawExperimentalWindow( drawFrame, winDraw, {
						hud: experimental,
						tabs: experimentalTabsFor( next.session, next.gameplay ),
						installStatus: installStatusText( assets.installStatus?.() ?? null ).trim(),
						translateStatus: chatTranslate.statusText()
					} );
					controls = drawPetGearFilterWindow( drawFrame, frameDraw, {
						hover,
						filter: experimental.petGearFilterDraft()
					}, hudCopy );
				}
				// Port-only, not native (v1.696 interface, #5118): the later option
				// window, admitted with the later HUD; without it v1.150 draws.
				const beginnerDisabled = optionBeginnerDisabled(
					game?.progression?.maxLevel ?? game?.progression?.level ?? character?.level
				);
				const optionLater = panel === "Option" && hudData && interfaceSkin.v1696() ?
					v1696Resources.resUiWindow( "optionwnd" ) :
					null;
				if ( optionLater ) {
					if ( optionTab === 2 ) optionTab = 0;
					const admission = beginWindow();
					const [px, py] = windowOrigin( "Option", [
						Math.max( 0, Math.floor( (w - 700) / 2 ) ),
						Math.max( 0, Math.floor( (h - 500) / 2 ) ),
						700,
						500
					] );
					optionWindowV1696.draw( drawFrame, {
						layout: optionLater,
						x: px,
						y: py,
						tab: optionTab,
						video: videoDraft,
						videoCombo,
						videoScroll,
						videoRows: optionVideoRows(),
						resolutionEntries: optionResolutions(),
						resolutionIndex: displaySizeIndex( videoDraft.displaySize ),
						brightnessEntries: brightnessStepKeys(),
						frameIndex: frameLimits().indexOf( videoDraft.frameLimit ?? DEFAULT_FRAME_LIMIT ),
						input: bindingDraft,
						bindingLabels: inputLabels(),
						bindingNames: bindingDraft.keys.map( bindingName ),
						bindingSelected,
						bindingScroll,
						audio: audioDraft,
						audioPositions: [
							audioSliderPosition( audioDraft.bgm ),
							audioSliderPosition( audioDraft.effects ),
							audioSliderPosition( audioDraft.environment )
						],
						audioMax: AUDIO_SLIDER_MAX,
						sight: sightDraft,
						game: optionDraft,
						gameRows: gameOptionRows(),
						beginner: beginnerDraft,
						beginnerDisabled,
						copy: ( key: string ) =>
							key.startsWith( "UI" ) ? interfaceSkin.text( key, hudCopy( key ) ) : key
					} );
					closeButton( px + 700 - 26, py + 10, panelCloseId( "Option" ) );
					endWindow( admission );
				}
				if ( panel === "Option" && hudData && !optionLater ) {
					drawOptionWindow( drawFrame, winDraw, {
						origin: optionOrigin(),
						tab: optionTab,
						video: videoDraft,
						videoCombo,
						videoScroll,
						input: bindingDraft,
						bindingSelected,
						bindingScroll,
						audio: audioDraft,
						sight: sightDraft,
						game: optionDraft,
						gameScroll: optionScroll,
						beginner: beginnerDraft,
						beginnerDisabled
					} );
				}
				if ( panel === "Character" && hudData ) {
					const admission = beginWindow(), popup = popupGeometry( "Character" );
					const level = game?.progression?.level ?? character?.level;
					mainPopup( "Character", popup );
					drawCharacterPage( drawFrame, winDraw, {
						page: hudData.windows.ifplayerinfo_trijob2!,
						pane: popup.pane,
						name: next.session?.character ?? "",
						game,
						vitals: local,
						level,
						nextExperience: level === undefined ? "" : levels.get( level )?.[0] ?? "",
						country: next.entities.find( e => e.gid === game?.localGid )?.countryByte9c
					} );
					endWindow( admission );
				}
				if ( panel === "Academy" && hudData ) {
					const admission = beginWindow(), popup = popupGeometry( "Academy" );
					mainPopup( "Academy", popup );
					drawAcademyPage( drawFrame, winDraw, {
						page: hudData.windows.ifapprenticeship!,
						slot: hudData.windows.ifapprenticeshipslot!,
						pane: popup.pane,
						camp: game?.academy
					} );
					endWindow( admission );
				}
				if ( panel === "Party" && hudData ) {
					// Port-only, not native (v1.696 interface, #5118): load the party layout only while open.
					// With the index's shared stems (#5148): a layout requested before them
					// resolves shared art to the v1.696 root, which does not publish it.
					const partyImages = v1696Resources.images();
					if ( !compact && interfaceSkin.v1696() && partyImages ) {
						resLayoutResources.request( "res-ui-v1696", "union", partyImages );
					}
					const laterParty = !compact && interfaceSkin.v1696() ?
						resLayoutResources.take( "res-ui-v1696", "union" ) :
						null;
					const admission = beginWindow(),
						popup = popupGeometry( "Party" ),
						social = game?.social;
					const face = hudData.popupArt.portrait,
						localLevel = game?.progression?.level ?? character?.level,
						displayOptions = effectivePartyOptions( social, partySettings.chosen() ),
						partyAppointMember = partyAppointHud.sync(
							game?.v1696Social ? social : undefined,
							laterParty ? undefined : game?.target ?? 0
						);
					const partyFrame = laterParty ?
						partyWindowV1696.draw( drawFrame, {
							layout: laterParty,
							social,
							local,
							localName: next.session?.character ?? social?.localName ?? "",
							localLevel,
							localCountry: game?.guide?.country,
							options: displayOptions,
							ownListing: !!game?.partyMatching?.own,
							appointments: game?.v1696Social === true,
							memberPortrait: ( id, rect ) =>
								drawPartyPortrait( drawFrame, {
									gid: id === 0 || id === social?.self ? game?.localGid : partyPortraitGid( id ),
									rect,
									face
								} ),
							hudCopy
						} ) :
						popup.frame;
					if ( !laterParty ) {
						mainPopup( "Party", popup );
						drawPartyPage( drawFrame, winDraw, {
							page: hudData.windows.ifparty!,
							slot: hudData.windows.ifpartyslot!,
							pane: popup.pane,
							social,
							local,
							level: localLevel,
							options: displayOptions,
							ownListing: !!game?.partyMatching?.own,
							face,
							localGid: game?.localGid
						} );
					}
					const draft = partySettings.draft();
					if ( draft !== null ) {
						drawPartySettingsBox( drawFrame, winDraw, { layout: hudData.windows.ifsetpartymode!, draft } );
					}
					endWindow( admission );
					if ( draft !== null ) {
						if ( !flexible ) {
							controls = drawFrame.controls = controls.filter( c => c.id.startsWith( "party-setting" ) );
						}
						if ( !flexible ) blocks.push( full );
					}
					if ( draft === null ) {
						partyAppointUnderBar(
							social,
							!laterParty && game?.v1696Social ? partyAppointMember : undefined,
							partyFrame,
							hudCopy,
							button
						);
					}
				}
				if (
					INVENTORY_POPUP_PANELS.includes( panel ) &&
					!(panel === "Shop" && game?.shop?.cosGid) && hudData
				) {
					const admission = beginWindow();
					const popup = popupGeometry( "Inventory" ),
						[px, py] = popup.frame,
						main = hudData.windows.ifmainpopup!,
						bag = hudData.windows.ifinventory!,
						equipment = hudData.windows.ifequipment!,
						[bx, by] = popup.pane,
						[ex, ey] = authoredRect( main.GDR_EQUIPMENT!, px, py );
					mainPopup( "Inventory", popup );
					const frame = bag.GDR_INVENTORY_FRAME!;
					paths.push( ...PARTS.map( p => nativeImageFile( frame.texture + p ) ) );
					quads.push(
						...frameRing(
							authoredRect( frame, bx, by ),
							frameParts().map( p => nativeImageFile( frame.texture + p ) ),
							PARTS.map( p => resources.size( nativeImageFile( frame.texture + p ) ) ),
							full
						)
					);
					const lattice = bag.GDR_INVENTORY_LATTICE!;
					for ( const cell of inventoryLattice( bx + lattice.rect[0], by + lattice.rect[1] ) ) {
						const path = nativeImageFile( lattice.texture + cell.part );
						paths.push( path );
						if ( resources.has( path ) ) rect( cell.rect, white, path );
					}
					const outline = bag.GDR_INVENTORY_LATTICE_OUTLINE!,
						ring = stretchRing(
							authoredRect( outline, bx, by ),
							stretchRingParts().map( part => nativeImageFile( outline.texture + part ) ),
							resources.size,
							full
						);
					paths.push( ...ring.paths );
					quads.push( ...ring.quads );
					const slots = inventorySlots(
						bx,
						by,
						game?.inventorySlotCount ?? 0,
						game?.equipmentSlotCount ?? 13,
						inventoryPage
					);
					inventoryPage = slots.page;
					for ( const tab of bagTabRow( bx, by, INVENTORY_BAG_TABS, slots.pages, inventoryPage ) ) {
						// Port-only, not native: owner-approved deviation 2026-10-15,
						// always on. The tabs read their page number ("1", "2", ...);
						// the native UIIT_CTL_BELOINGING / UIIT_STT_INVENTORY_EXTENSION_TEB
						// labels run past the 60-pixel tab.
						nativeTab(
							"inventory-page:" + tab.page,
							String( tab.page + 1 ),
							tab.rect,
							tab.page === inventoryPage,
							{ family: "com_tab" }
						);
					}
					/*
					================
					itemSlot
					================
					*/
					function itemSlot( slot: number, r: UiRect, enabled: boolean, empty?: string, hitRect?: UiRect ) {
						const item = game?.inventory.find( i => i.slot === slot );
						// 596190: while slot 6's weapon grips two-handed and slot 7 is
						// empty, slot 7 mirrors the weapon's icon under int_effect and
						// takes no input. No item binds to it, so no effects or count.
						const mirrored = slot === 7 ?
							equipmentSlotMirror( game?.inventory.find( i => i.slot === 6 ), item ) :
							undefined;
						const path = enabled ?
							(item ? iconPath( item.icon ) : mirrored ? iconPath( mirrored.icon ) : empty) :
							hudData!.popupArt.blocked;
						if ( path ) {
							image( r, path );
							equipmentOverlay( item, r );
							if ( enabled && item ) itemEffects( "slot:" + slot, item, r );
							if ( mirrored ) {
								const overlay = itemSlotBlockedOverlay( r );
								image( overlay.rect, overlay.path, white, overlay.uv );
							}
						}
						controls.push( {
							id: "slot:" + slot,
							label: item?.name ??
								(slot < 13 ? "Equipment slot " + slot : "Empty bag slot " + (slot - 13)),
							rect: r,
							hitRect,
							kind: "button",
							// 699359: a move while one is pending is dropped (highlights reset);
							// native slots stay enabled, so hover and tooltips keep working.
							// The 596190 mirror is the exception: its control is disabled.
							disabled: !enabled || !!mirrored,
							selected: inventorySlot === slot,
							rightActivate: !!item || repairHud.armed(),
							draggable: !!item && !repairHud.armed() && cosHud.itemTargetCursor() === null,
							carry: !repairHud.armed() && cosHud.itemTargetCursor() === null && !!item,
							inspect: !!item && experimental.state().saved.touchInspect
						} );
						if ( enabled && item ) {
							for (
								const q of inventoryItemCooldownQuads(
									game?.itemCooldowns ?? [],
									item,
									quickslotTime,
									r,
									full
								)
							) {
								paths.push( q.texture );
								if ( resources.has( q.texture ) ) quads.push( q );
							}
						}
						itemCount( item, r );
					}
					// Port-only (BUG-092): a cell also takes its half of the gap to its
					// neighbours, so a drop between two cells lands in the nearer one.
					for ( const s of slots.slots ) itemSlot( s.slot, s.rect, s.enabled, undefined, s.hitRect );
					// 5952F9/59530D explicitly draw hidden equipment children 4 then 5.
					const ef = Object.values( equipment ).find( n => n.id === 4 )!,
						eb = Object.values( equipment ).find( n => n.id === 5 )!;
					paths.push( eb.texture, ...PARTS.map( p => nativeImageFile( ef.texture + p ) ) );
					quads.push(
						...frameRing(
							authoredRect( ef, ex, ey ),
							frameParts().map( p => nativeImageFile( ef.texture + p ) ),
							PARTS.map( p => resources.size( nativeImageFile( ef.texture + p ) ) ),
							full
						)
					);
					quads.push(
						...normalTile( authoredRect( eb, ex, ey ), eb.texture, resources.size( eb.texture ), full )
					);
					if ( game?.localGid ) {
						quads.push( {
							doll: { gid: game.localGid, yaw: dollYaw },
							texture: "__doll",
							rect: [ ex + 2, ey + 15, 176, 318 ],
							uv: [ 0, 0, 1, 1 ],
							color: white,
							clip: full
						} );
					}
					controls.push( {
						id: "equipment-drop-zone",
						label: "Equip item",
						kind: "button",
						rect: [ ex + 2, ey + 15, 176, 318 ],
						// 699359 drops moves while one is pending; the drop zone stays enabled.
						disabled: false
					} );
					for (
						const node of Object.values( equipment ).filter( n =>
							n.id >= 100 && n.id <= 112 && (!avatarView || n.id === 108)
						)
					) {
						const slot = node.id - 100,
							r = authoredRect( node, ex, ey ),
							large = slot === 6 || slot === 7,
							path = hudData.popupArt.sockets[slot]!;
						paths.push( path );
						if ( resources.has( path ) ) {
							rect(
								[ r[0] - (large ? 12 : 4), r[1] - (large ? 12 : 4), large ? 56 : 40, large ? 56 : 40 ],
								white,
								path
							);
						}
						itemSlot( slot, r, true );
					}
					const lentSkills: LentSkillView = {
						cooldowns: game?.skillCooldowns,
						nowMs: quickslotTime,
						inspect: experimental.state().saved.touchInspect,
						skill: id => training.skill( id ),
						used: id => (hudData.tooltipSkills.get( id )?.basicActivity ?? 0) !== 0,
						name: skill => localization.text( skill.nameSymbol, skill.name ),
						iconPath
					};
					// 592C50: avatar mode retains the special-dress socket, replaces the
					// other twelve equipment controls, and swaps buttons 13/14 in place.
					if ( avatarView ) {
						const sockets = Object.values( equipment ).filter( n => n.id >= 113 && n.id <= 116 )
							.sort( ( a, b ) => a.id - b.id )
							.map( node => ({ type: node.id - 112, r: authoredRect( node, ex, ey ) }) );
						// Port-only, not native (SRO_NASRUN, #3456, #4384): the
						// later clients lay out the fifth socket under the dress
						// (GDR_AVATAR_SLOT_05, spirit-skills.ts) whenever the
						// avatar tab shows, so a shard with the switch on draws
						// it empty or filled (#5933); the bootstrap names the
						// switch (spiritSocket), never the bag. The v1.150 layout
						// has no node for it, so a native shard draws four.
						const spiritShown = sockets.length === 4 && game?.spiritSocket === true;
						if ( spiritShown ) {
							sockets.push( {
								type: SPIRIT_SOCKET,
								r: [
									ex + SPIRIT_SOCKET_RECT[0],
									ey + SPIRIT_SOCKET_RECT[1],
									SPIRIT_SOCKET_RECT[2],
									SPIRIT_SOCKET_RECT[3]
								]
							} );
						}
						// Port-only, not native (#4668): a mall balloon, worn or
						// carried, gets its own socket right of the Spirit's, so
						// a player holding one sees where it goes.
						const balloonShown = sockets.length >= 4 && (
							game?.avatarInventory?.some( i => isBalloonItem( i.typeFlags, i.codename ) ) ||
							game?.inventory.some( i => isBalloonItem( i.typeFlags, i.codename ) )
						);
						if ( balloonShown ) {
							sockets.push( {
								type: BALLOON_SOCKET,
								r: [
									ex + BALLOON_SOCKET_RECT[0],
									ey + BALLOON_SOCKET_RECT[1],
									BALLOON_SOCKET_RECT[2],
									BALLOON_SOCKET_RECT[3]
								]
							} );
						}
						// Port-only (SRO_NASRUN, #4384): the worn Spirit's lent skills in
						// the later clients' strip under its socket (GDR_AVATAR_SKILL_WND,
						// CIFEquipSkillSlotWnd). A slot casts its skill on a right-click
						// and drags to the hotbar, as the skill window's do; the strip
						// is empty while no awake Spirit is worn.
						// The strip's slot backgrounds show with the Spirit's socket,
						// empty or filled, as the avatar sockets do: one per lent
						// skill and at least one (the owner's reference screenshots).
						const lent = game?.spiritSkills ?? [],
							stripY = ey + SPIRIT_SKILL_STRIP_RECT[1] + SPIRIT_SKILL_SLOT_Y;
						const stripX = SPIRIT_SKILL_SLOT_X.map( x => ex + SPIRIT_SKILL_STRIP_RECT[0] + x );
						for ( const x of spiritShown ? stripX.slice( 0, Math.max( 1, lent.length ) ) : [] ) {
							drawLentSkillPlate( drawFrame, x, stripY );
						}
						lent.forEach( ( id, i ) => drawLentSkill( drawFrame, lentSkills, id, stripX[i]!, stripY ) );
						for ( const { type, r } of sockets ) {
							const item = game?.avatarInventory?.find( i => avatarSocket( i.typeFlags ) === type ),
								path = nativeImage(
									ROOT + "interface/equipment/equip_slot_" +
										// The two port-only sockets (Spirit, balloon) share
										// the generic plate; the v1.150 art has none of theirs.
										[ "helm", "cloth", "pandernt", "plag", "extraneous", "extraneous" ][type - 1] +
										".ddj"
								);
							paths.push( path );
							if ( resources.has( path ) ) {
								rect( [ r[0] - 4, r[1] - 4, 40, 40 ], white, path );
							}
							const icon = item && iconPath( item.icon );
							if ( icon ) {
								paths.push( icon );
								if ( resources.has( icon ) ) rect( r, white, icon );
								equipmentOverlay( item, r );
								if ( item ) itemEffects( "avatar:" + type, item, r );
							}
							// 5965E0: a one-piece dress (data byte +0x51d == 0) disables
							// the empty attachment slot under the int_effect overlay.
							const attachmentBlocked = type === 3 && avatarAttachmentBlocked(
								game?.avatarInventory?.find( i => avatarSocket( i.typeFlags ) === 2 ),
								item
							);
							if ( attachmentBlocked ) {
								const overlay = itemSlotBlockedOverlay( r );
								image( overlay.rect, overlay.path, white, overlay.uv );
							}
							controls.push( {
								id: "avatar:" + type,
								label: item?.name ?? "Avatar slot " + type,
								rect: r,
								kind: "button",
								// 699359 drops moves while one is pending; avatar slots stay enabled.
								disabled: attachmentBlocked,
								rightActivate: !!item || repairHud.armed(),
								draggable: !!item && !repairHud.armed() && cosHud.itemTargetCursor() === null,
								carry: !repairHud.armed() && cosHud.itemTargetCursor() === null && !!item,
								inspect: !!item && experimental.state().saved.touchInspect
							} );
						}
					}
					authoredButton(
						Object.values( equipment ).find( n => n.id === (avatarView ? 14 : 13) )!,
						ex,
						ey,
						"equipment-view",
						avatarView ? "Equipment" : "Avatar"
					);
					for (
						const [id, action] of [ [ 10, "doll-left" ], [ 11, "doll-right" ], [
							12,
							"doll-reset"
						] ] as const
					) {
						const node = Object.values( equipment ).find( n => n.id === id )!;
						authoredButton(
							node,
							ex,
							ey,
							action,
							action === "doll-left" ?
								"Rotate left" :
								action === "doll-right" ?
								"Rotate right" :
								"Reset rotation"
						);
					}
					authoredImage( bag.GDR_INVENTORY_STA_MONEY!, bx, by );
					authoredButton(
						bag.GDR_INVENTORY_BTN_MONEY!,
						bx,
						by,
						"inventory-gold",
						hudCopy( "UIIT_STT_GOLD" )
					);
					authoredText( bag.GDR_INVENTORY_STA_GOLD!, bx, by, hudCopy( "UIIT_STT_GOLD" ) );
					if ( game?.progression?.gold !== undefined ) {
						const money = moneyPresentation( game.progression.gold );
						authoredText( { ...bag.GDR_INVENTORY_STA_MONEY!, color: money.color }, bx, by, money.text );
					}
					// Last, over the rest of the window.
					socketSkillHud.draw( drawFrame, game?.inventory ?? [], lentSkills );
					// Beside a service window the inventory is a companion with its own close
					// identity. It retains only its own admission: replaying the standalone
					// window would publish its own panel close beside the service window's.
					endWindow( admission, panel === "Inventory" ? "primary" : "companion:Inventory" );
				}
				if ( panel === "Actions" && hudData ) {
					const admission = beginWindow(), popup = popupGeometry( "Actions" );
					mainPopup( "Actions", popup );
					drawActionsPage( drawFrame, winDraw, {
						page: hudData.windows.ifaction!,
						pane: popup.pane,
						actions: offeredActions( hudData.actions, experimental.state().saved.autoSelect ),
						selected: selectedAction,
						movementMode: next.entities.find( e => e.gid === game?.localGid )?.movementMode,
						iconPath
					} );
					endWindow( admission );
				}
				if ( (panel === "Skills" || withdrawal.active()) && hudData ) {
					const restoring = withdrawal.active();
					const pick = drawSkillsWindow( drawFrame, winDraw, {
						pick: { tab: skillTab, mastery: selectedMastery, scroll: skillScroll },
						selected: selectedSkill,
						game,
						training,
						restoring,
						quote: restoring && game ?
							withdrawal.read( game, hudData.masteryCosts, hudData.withdrawalGoldPrices ) :
							null,
						cap: masteryBudget( next, hudData.countries ),
						time: quickslotTime,
						inspect: experimental.state().saved.touchInspect,
						iconPath,
						name: localization.text,
						popup() {
							const popup = popupGeometry( "Skills" );
							mainPopup( "Skills", popup );
							return popup.pane;
						}
					} );
					skillTab = pick.tab;
					selectedMastery = pick.mastery;
					skillScroll = pick.scroll;
				}
				if ( panel === "Quests" && questList ) {
					drawQuestListWindow( drawFrame, winDraw, { list: questList, timers: questTimers } );
				}
				if ( questDetailsHud.isOpen() && hudData ) {
					const { refId } = questDetailsHud.state(),
						quest = game?.quests?.find( row => row.refId === refId ),
						meta = guideResources.data()?.questPresentation.records[refId];
					drawQuestDetailsWindow( drawFrame, winDraw, {
						layout: hudData.windows.ifquestreward!,
						details: questDetailsHud,
						title: meta?.rewardTitle ?? "",
						body: meta?.rewardBody ?? "",
						held: !!quest,
						ready: quest?.u10 === 2,
						activityHonor: game?.activityHonor === true,
						iconPath
					} );
				}
				if ( hudData && questInfo.windowOpen() ) {
					drawQuestInfoWindow( drawFrame, winDraw, { hud: hudData, info: questInfo } );
				}
				if ( questList?.trackedCount() ) {
					const bar = extPlacement.columnBar( extendedQuickslotHud.bounds() );
					drawQuestTracker( drawFrame, questList, guideIconsHud.occupied( bar ) );
				}
				const offer = planner.read();
				if ( offer && panel === "Skills" && hudData ) {
					const practice = offer.request,
						target = offer.quote.steps[offer.target - 1],
						picker = offer.quote.steps.length > 1 || !!offer.error;
					const mastery = practice.mode === PRACTICE_MASTERY,
						row = mastery ? undefined : training.skill( practice.id ),
						page = hudData.windows.ifskillpracticebox!,
						prefix = ROOT + "interface/messagebox/msgbox2_window_";
					const admission = beginWindow();
					const [px, py] = trainingOrigin(
						frameDraw,
						drawFrame,
						flexible,
						mainPopupFrame( w, h, popupPosition )
					);
					blocks.push( [ px, py, 320, 334 ] );
					paths.push( ...PARTS.map( p => nativeImage( prefix + p + ".ddj" ) ) );
					quads.push(
						...frameRing(
							[ px, py, 320, 334 ],
							frameParts().map( framePart( prefix ) ),
							PARTS.map( p => resources.size( nativeImage( prefix + p + ".ddj" ) ) ),
							full
						)
					);
					// CIFSkillPracticeBox_SetMode (5DDF00) toggles the six controls
					// CIFSkillPracticeBox_OnCreate (5DE4E0) stores: ids 11-13 and 15 (slot
					// frame, slot, skill name, level number) for the skill face, ids 16-17
					// (mastery band and name) for the mastery face. The "Lv" caption (14)
					// is never stored, so it stays in both faces. 5DE5F8 initializes
					// control 8's opaque fill; authored Color is only editor data.
					const hidden = mastery ?
						[
							page.GDR_SKLPB_SLOTDECO,
							page.GDR_SKLPB_SLOT,
							page.GDR_SKLPB_SKILLNAME,
							page.GDR_SKLPB_SKILLLEV
						] :
						[ page.GDR_SKLPB_MASTERYNAME, page.GDR_SKLPB_MNDECO ];
					for ( const node of authoredPaintOrder( page ) ) {
						if ( hidden.includes( node ) || node.type === "CIFButton" ) continue;
						if ( node === page.GDR_SKLPB_FILL_COLOR ) {
							rect( authoredRect( node, px, py ), [ 15 / 255, 15 / 255, 15 / 255, 1 ] );
						} else authoredChrome( node, px, py );
					}
					trainingTitle(
						drawFrame,
						px,
						py,
						hudCopy(
							mastery ?
								"UIIT_STT_CIRCULATION_PRACTICE_MASTERY_WND" :
								"UIIT_STT_CIRCULATION_PRACTICE_SKILL_WND"
						)
					);
					const record = mastery ? hudData.tooltipMasteries.get( practice.id ) : undefined;
					if ( !picker ) {
						const presentation = row ? hudData.skillUi.skills.find( s => s.id === row.id ) : undefined;
						const description = record ?
							hudCopy( record.description ) :
							localization.text( presentation?.study, "" );
						const node = page.GDR_SKLPB_DESCRIPTION!, dr = authoredRect( node, px, py );
						// 5DE657 reserves 20 pixels of CIFEdit width.
						quads.push(
							...text.box( description, [ dr[0], dr[1], dr[2] - 20, dr[3] ], dr, node.color, {
								fontIndex: node.fontIndex,
								hAlign: node.hAlign
							} )
						);
					}
					if ( row ) {
						if ( !picker ) {
							authoredText(
								page.GDR_SKLPB_NEXTSTATEMSG!,
								px,
								py,
								hudCopy( row.level === 1 ? "UIIT_STT_SKILL_LEARN" : "UIIT_STT_SKILL_REINFORCEMENT_MSG" )
									.replace( "%s", localization.text( row.nameSymbol, row.name ) ).replace(
										"%d",
										String( target?.level ?? row.level )
									)
							);
						}
						authoredText(
							page.GDR_SKLPB_SKILLNAME!,
							px,
							py,
							localization.text( row.nameSymbol, row.name )
						);
						authoredText( page.GDR_SKLPB_SKILLLEV!, px, py, String( target?.level ?? row.level ) );
						authoredText( page.GDR_SKLPB_NEEDSP_AMOUNT!, px, py, String( target?.total ?? row.spCost ) );
						const icon = iconPath( row.icon );
						if ( icon ) {
							paths.push( icon );
							if ( resources.has( icon ) ) {
								rect( authoredRect( page.GDR_SKLPB_SLOT!, px, py ), white, icon );
							}
						}
					}
					// 5DE040 mastery face: name, description, the next-level message and
					// the current level's SP cost.
					const level = game?.progression?.masteries.find( m => m.id === record?.id )?.level;
					const next = level === undefined ? null : masteryPractice( level, hudData.masteryCosts );
					if ( record && next ) {
						const name = hudCopy( record.name );
						authoredText( page.GDR_SKLPB_MASTERYNAME!, px, py, name );
						if ( !picker ) {
							authoredText(
								page.GDR_SKLPB_NEXTSTATEMSG!,
								px,
								py,
								hudCopy( "UIIT_STT_SKILL_LEARN" ).replace( "%s", name ).replace(
									"%d",
									String( target?.level ?? next.nextLevel )
								)
							);
						}
						authoredText( page.GDR_SKLPB_NEEDSP_AMOUNT!, px, py, String( target?.total ?? next.cost ) );
					}
					if ( picker ) {
						drawTrainingWindow(
							frameDraw,
							drawFrame,
							offer,
							px,
							py,
							game?.progression?.skillPoints ?? 0,
							page
						);
					}
					trainingButtons( frameDraw, drawFrame, offer, px, py, page, hudCopy );
					endWindow( admission, "skill-confirm" );
				}
				const { question: questQuestion, refId: questAsked } = questDetailsHud.state();
				if ( questQuestion ) {
					if ( !flexible ) controls = drawFrame.controls = [];
					const admission = beginWindow(),
						warn = !!guideResources.data()?.questPresentation.records[questAsked]?.warn;
					if ( !flexible ) blocks.push( full );
					// 5C2290 asks through a 6888C0 simple message box, type 1. Its
					// line is plain text under the 600-pixel wrap (52DB20), so one line.
					simpleMessageBox( {
						title: hudCopy( "UIIT_STT_AGREEMENT_BOX" ),
						lines: [ hudCopy( questQuestionKey( questQuestion, warn ) ) ],
						yes: `quest-${questQuestion}-yes`,
						no: `quest-${questQuestion}-no`
					} );
					endWindow( admission, questQuestion === "abandon" ? "quest-abandon" : "quest-reward-confirm" );
				}
				const compositePackage = compositeItemHud.packageId(),
					compositeRoot = hudData?.root.GDR_COMPOSITE_ITEM,
					compositeNodes = hudData?.windows.ifcompositeitemwnd;
				if ( compositePackage !== null && game && compositeRoot && compositeNodes ) {
					// CIFCompositeItemWnd (6AF780): centred (69F0F0), one sys_button
					// per limited item and a cancel button, grown to their count.
					const rows = (game.countJobs ?? []).filter( r => r.packageRefObjId === compositePackage ),
						box = compositeItemLayout( rows.length ),
						width = compositeRoot.rect[2],
						px = Math.max( 0, Math.floor( (w - width) / 2 ) ),
						py = Math.max( 0, Math.floor( (h - box.height) / 2 ) ),
						tile = compositeNodes.GDR_COMPOSITE_BGTILE!,
						frame = compositeNodes.GDR_COMPOSITE_FRAME!,
						admission = beginWindow();
					windowBox( hudCopy( compositeRoot.text ), px, py, width, box.height );
					closeButton( px + width - 26, py + 10, "composite-item-close" );
					authoredChrome(
						{ ...tile, rect: [ tile.rect[0], tile.rect[1], tile.rect[2], box.tileHeight ] },
						px,
						py
					);
					authoredChrome(
						{ ...frame, rect: [ frame.rect[0], frame.rect[1], frame.rect[2], box.frameHeight ] },
						px,
						py
					);
					const buttonNode = ( r: UiRect ): AuthoredControl => ({
						...frame,
						type: "CIFButton",
						texture: nativeImage( ROOT + "interface/system/sys_button.ddj" ),
						rect: r,
						client: [ 0, 0, 0, 0 ],
						text: "",
						color: white,
						hAlign: 1,
						vAlign: 1
					});
					rows.forEach( ( row, i ) => {
						authoredLabeledButton(
							buttonNode( box.buttons[i]! ),
							px,
							py,
							"composite-item:" + row.itemRefObjId,
							compositeItemCaption( row.itemName ?? "", row.uses ),
							row.uses === 0
						);
					} );
					authoredLabeledButton(
						buttonNode( box.buttons[rows.length]! ),
						px,
						py,
						"composite-item-cancel",
						hudCopy( "UIIT_CTL_CANCEL" )
					);
					endWindow( admission, "composite-item" );
				}
				if ( marketHud.isOpen() && game ) {
					drawMarketWindow( drawFrame, winDraw, {
						item: spec => frameDraw.nativeItem( drawFrame, itemSlots, spec ),
						hud: marketHud.state(),
						market: game.market,
						bag: game.inventory,
						gold: Number( game.progression?.gold ?? 0 ),
						localName: game.social?.localName ?? next.session?.character ?? "",
						// A listing's end is the server's wall clock.
						now: Date.now(),
						focus,
						caretVisible
					}, hudCopy );
				}
				const macroHud = sroMacroHud.state();
				if ( macroHud.window !== "none" && game?.sroMacro ) {
					const macroView = {
						hud: macroHud,
						live: game.sroMacro,
						huntPreferences: experimental.state().saved,
						skillEditor: experimental.state().saved.macroSkillEditor,
						acquired: macroAcquiredSkills(
							game.skills ?? [],
							game.skillIndex,
							hud.data()?.skillUi.skills
						).map( skill => ({
							...skill,
							// skillUi / NameSymbol → "Castle shield"; Codename is a fallback.
							name: hudCopy( skill.nameSymbol ?? skill.name ) || skill.name
						}) ),
						skillIndex: game.skillIndex,
						potionStock: macroPotionStock( game.inventory ?? [], iconPath ),
						inventory: game.inventory ?? [],
						iconPath
					};
					if ( sroMacroHud === recoveryHud ) {
						const transport = autoPotionEntry( companionPotions.state().draft.transport );
						drawUnifiedPotion( drawFrame, winDraw, hudCopy, {
							...macroView,
							enabled: recoveryEnabled,
							transportEnabled: transport.enabled,
							transportPercent: transport.percent
						} );
					} else if (
						// Keep the fallback grid stationary during a drag while the later skin loads.
						carriedMacroSlot?.fallback || !v1696Windows.enabled() ||
						!drawV1696Macro( drawFrame, winDraw, {
							...macroView,
							windows: v1696Windows,
							copy: v1696Copy
						} )
					) {
						drawSroMacro( drawFrame, winDraw, macroView, hudCopy );
					}
				}
				const uniqueRank = uniqueRankHud.state();
				if ( uniqueRank && game ) {
					const selfName = game.social?.localName ?? next.session?.character ?? "";
					drawUniqueRank( drawFrame, winDraw, uniqueRank, selfName );
				}
				const uniqueStatusState = uniqueStatusHud.state();
				if ( panel === "Unique Status" && game ) {
					// Port-only, not native (#3531): the window is drawn from the
					// operations unique-status-view.ts shapes.
					const feed = next.gameplay?.uniqueStatus ?? null;
					const admission = beginWindow();
					const statusView = uniqueStatusView( {
						origin: windowOrigin( "UniqueStatus", [
							(w - UNIQUE_STATUS_WIDTH) / 2,
							Math.max( 0, (h - UNIQUE_STATUS_HEIGHT) / 3 ),
							UNIQUE_STATUS_WIDTH,
							UNIQUE_STATUS_HEIGHT
						] ),
						feed,
						tab: uniqueStatusState.tab,
						firstRow: uniqueStatusState.firstRow,
						draft: uniqueStatusHud.draft(),
						dirty: uniqueStatusHud.dirty(),
						hover,
						serverNowMs: uniqueStatusHud.serverNowMs( feed, next.simulationTimeMs ?? 0 )
					}, hudCopy );
					uniqueStatusHud.noteDrawn( statusView.list, paintBoardOps( "Unique Status", statusView.ops ) );
					endWindow( admission, "unique-status" );
				}
				const uniqueHistoryState = uniqueHistoryHud.state();
				if ( panel === "Unique History" && game ) {
					// Port-only, not native (#4961): the window is drawn
					// from the operations unique-history-view.ts shapes. The ask went out when the panel
					// opened (setPanel); until the answer comes the
					// window only waits.
					const feed = next.gameplay?.uniqueHistory ?? null;
					const admission = beginWindow();
					const historyView = uniqueHistoryView( {
						origin: windowOrigin( "UniqueHistory", [
							(w - UNIQUE_HISTORY_WIDTH) / 2,
							Math.max( 0, (h - UNIQUE_HISTORY_HEIGHT) / 3 ),
							UNIQUE_HISTORY_WIDTH,
							UNIQUE_HISTORY_HEIGHT
						] ),
						feed,
						firstRow: uniqueHistoryState.firstRow,
						serverNowMs: uniqueHistoryHud.serverNowMs( feed, next.simulationTimeMs ?? 0 )
					}, hudCopy );
					uniqueHistoryHud.noteDrawn( historyView.list, paintBoardOps( "Unique History", historyView.ops ) );
					endWindow( admission, "unique-history" );
				}
				// Port-only, custom (SRO_SERVER_MISSIONS): the gauge's globe opens it.
				if ( panel === "Server Mission" && game ) serverMissionHud.drawPanel( drawFrame, Date.now() );
				const dynamicRankingState = dynamicRankingHud.state();
				if ( panel === "Dynamic Ranking" && game ) {
					// Port-only, not native (#4960): the window is drawn
					// from the operations dynamic-ranking-view.ts shapes. The ask went out when the panel opened
					// (setPanel); while the window stays open it re-asks
					// on the hud's cadence, so the board stays live.
					const feed = next.gameplay?.dynamicRanking ?? null;
					if ( dynamicRankingHud.askDue( performance.now() ) ) {
						sendGameplay( { kind: "dynamic-ranking", board: dynamicRankingState.board } );
						dynamicRankingHud.noteAsked( performance.now() );
					}
					const admission = beginWindow();
					const rankingView = dynamicRankingView( {
						origin: windowOrigin( "DynamicRanking", [
							(w - DYNAMIC_RANKING_WIDTH) / 2,
							Math.max( 0, (h - DYNAMIC_RANKING_HEIGHT) / 3 ),
							DYNAMIC_RANKING_WIDTH,
							DYNAMIC_RANKING_HEIGHT
						] ),
						board: dynamicRankingState.board,
						feed,
						firstRow: dynamicRankingState.firstRow
					}, hudCopy );
					dynamicRankingHud.noteDrawn(
						rankingView.list,
						paintBoardOps( "Dynamic Ranking", rankingView.ops )
					);
					endWindow( admission, "dynamic-ranking" );
				}
				const titleWindowState = titleWindowHud.state();
				if ( panel === "Title" && game ) {
					// The Title window (#3502) in the later client's own layout,
					// title_main.2dt (#5856, hud/title-window-view.ts), inside the
					// HUD's window chrome; this loop only paints its shapes. The ask
					// went out when the panel opened (setPanel); the wearer's own
					// echo keeps the feed's worn id current.
					const admission = beginWindow();
					const titleImages = v1696Resources.images();
					if ( titleImages ) resLayoutResources.request( "res-ui-v1696", "title_main", titleImages );
					const titleLayout = titleImages ? resLayoutResources.take( "res-ui-v1696", "title_main" ) : null;
					const [tw, th] = titleWindowSize( titleLayout );
					const [tx, ty] = windowOrigin( "TitleWindow", [
						(w - tw) / 2,
						Math.max( 0, (h - th) / 3 ),
						tw,
						th
					] );
					windowBox( hudCopy( "UIIT_STT_TITLE_TITLE" ) || "Title", tx, ty, tw, th );
					closeButton( tx + tw - 26, ty + 10, panelCloseId( "Title" ) );
					const titleState = titleWindowHud.state();
					const titleView = titleWindowView( {
						origin: [ tx, ty ],
						page: titleState.page,
						achievement: {
							...titleState.achievement,
							feed: next.gameplay?.achievementWindow ?? null
						},
						feed: next.gameplay?.titleWindow ?? null,
						selectedId: titleState.selectedId,
						category: titleState.category,
						firstRow: titleState.firstRow,
						layout: titleLayout,
						copy: hudCopy,
						measure: ( value, font ) => text.run( value, 0, font ).width
					} );
					titleWindowHud.noteDrawn( titleView.list, titleView.ids );
					paths.push( ...titleWindowPictures( titleView.ops ) );
					for ( const op of titleView.ops ) {
						if ( op.kind !== "scrollbar" ) {
							frameDraw.paintWindowOp( drawFrame, op );
							continue;
						}
						titleWindowHud.noteDrawn(
							titleView.list,
							titleView.ids,
							frameDraw.paintScrollbarOp( drawFrame, op )
						);
					}
					endWindow( admission, "title-window" );
				}
				// The bag scroll's box (561D50 opens type 0x21 at 562251) and
				// 6AD990's type 0x24 box are one box: 52F460 runs 53259C for both,
				// the reverse return's two points and Cancel.
				const reverseBox = game?.reverseReturnChoice ?
					{ prefix: "premium-reverse:", cancel: "premium-reverse-cancel" } :
					reverseScrollHud.active() ?
					{ prefix: "reverse-scroll:", cancel: "reverse-scroll-cancel" } :
					null;
				if ( reverseBox ) {
					if ( !flexible ) controls = drawFrame.controls = [];
					// Port-only: the scroll's box grows a map row when it is offered.
					const mapRow = reverseScrollHud.active() && reverseMapOffered();
					// Later-native (#3903): the scroll's box grows the user row,
					// and the party row only while another member exists
					// (#4391: the v1.696 party window's show is state-gated,
					// sub_E11F40, so an empty member window is never offered;
					// the premium box keeps its two).
					const userRow = reverseScrollHud.active(),
						partyRow = userRow && reverseScrollHud.partyOffered( game );
					const laterRows = (userRow ? 1 : 0) + (partyRow ? 1 : 0);
					const admission = beginWindow(),
						box = reverseReturnLayout( w, h, 2 + (mapRow ? 1 : 0) + laterRows );
					if ( !flexible ) blocks.push( full );
					// 53259C titles the box UIIT_STT_CONFIRM_BOX; 532611 puts the
					// question in id 1.
					frameDraw.messageChrome( drawFrame, box, hudCopy( "UIIT_STT_CONFIRM_BOX" ) );
					quads.push(
						...text.quads(
							hudCopy( "UIIT_MSG_QUESTION_SILKMALL_ITEM_USE_REVERSE_PORTAL" ),
							box.question,
							full,
							white,
							{ hAlign: 1, vAlign: 0 }
						)
					);
					let pointRow = 0;
					authoredLabeledButton(
						reverseReturnButton( box.points[pointRow++]! ),
						0,
						0,
						reverseBox.prefix + REVERSE_RETURN_LAST_RECALL,
						hudCopy( "UIIT_MSG_ITEM_USE_REVERSE_PORTAL_RETRUN_TO_LAST_RETURN" )
					);
					authoredLabeledButton(
						reverseReturnButton( box.points[pointRow++]! ),
						0,
						0,
						reverseBox.prefix + REVERSE_RETURN_LAST_DEATH,
						hudCopy( "UIIT_MSG_ITEM_USE_REVERSE_PORTAL_RETRUN_TO_LAST_DEATH" )
					);
					if ( mapRow ) {
						authoredLabeledButton(
							reverseReturnButton( box.points[pointRow++]! ),
							0,
							0,
							"reverse-scroll-map",
							hudCopy( "UIIT_CLT_REVERSE_RETRUN_SCROLL_TO_APPOINT_CHANGE" )
						);
					}
					if ( partyRow ) {
						authoredLabeledButton(
							reverseReturnButton( box.points[pointRow++]! ),
							0,
							0,
							"reverse-scroll-party",
							hudCopy( "UIIT_CLT_REVERSE_RETRUN_SCROLL_PARTY_MOVE" )
						);
					}
					if ( userRow ) {
						authoredLabeledButton(
							reverseReturnButton( box.points[pointRow++]! ),
							0,
							0,
							"reverse-scroll-user",
							hudCopy( "UIIT_CLT_REVERSE_RETRUN_SCROLL_USER_APPOINT" )
						);
					}
					// 5327AE captions id 201 UIO_COMMON_CTL_CANCEL; the port's text
					// tables carry its English twin, UIIT_CTL_CANCEL ("Cancel").
					authoredLabeledButton(
						reverseReturnButton( box.refuse ),
						0,
						0,
						reverseBox.cancel,
						hudCopy( "UIIT_CTL_CANCEL" )
					);
					endWindow( admission, "premium-reverse-return" );
				}
				// Later-native (#3903): the party window the box's party row
				// opens (v1.696 CNIFReversePortalParty, 0x2ca): one button
				// per member but the player; the member is the answer.
				if ( reverseScrollHud.party() ) {
					if ( !flexible ) controls = drawFrame.controls = [];
					const members = (game?.social?.members ?? []).filter( member => member.id !== game?.localGid );
					// Port-only, not native (v1.696 interface, #5118): the
					// later party move window, ui_return.2dt (loaded by
					// 0x809760, string ref 0x809787), centred and modal as
					// the v1.150 posture is.
					const later = interfaceSkin.v1696() ? v1696Resources.resUiWindow( "ui_return" ) : null;
					if ( later ) {
						const admission = beginWindow(), [, , width, height] = later.root.rect;
						const x = Math.max( 0, Math.floor( (w - width) / 2 ) ),
							y = Math.max( 0, Math.floor( (h - height) / 2 ) );
						if ( !flexible ) blocks.push( full );
						reversePartyV1696.view( later ).draw( drawFrame, {
							x,
							y,
							copy: ( key: string ) => interfaceSkin.text( key, hudCopy( key ) ),
							rows: members.map( member => ({
								gid: member.id,
								name: member.name,
								// The zone name the party matching window derives:
								// the regioncode's zone text by sector key.
								region: hudData?.zones[(hudData?.regionCodes[String( member.region )] ?? "") + "_01"] ??
									"",
								leader: member.id === game?.social?.leader
							}) )
						} );
						endWindow( admission, "reverse-party" );
					} else {
						const admission = beginWindow(),
							box = reverseReturnLayout( w, h, Math.max( 1, members.length ) );
						if ( !flexible ) blocks.push( full );
						frameDraw.messageChrome(
							drawFrame,
							box,
							hudCopy( "UIIT_PAG_REVERSE_RETRUN_SCROLL_PARTY_MOVE" )
						);
						members.forEach( ( member, index ) => {
							authoredLabeledButton(
								reverseReturnButton( box.points[index]! ),
								0,
								0,
								"reverse-party:" + member.id,
								member.name
							);
						} );
						authoredLabeledButton(
							reverseReturnButton( box.refuse ),
							0,
							0,
							"reverse-window-close",
							hudCopy( "UIIT_CTL_CANCEL" )
						);
						endWindow( admission, "reverse-party" );
					}
				}
				// Later-native (#3903): the user settings window the box's
				// user row opens (v1.696 CNIFReversePortalUserSave, 0x2cb).
				// The later client splits enroll and move into their own
				// windows; this one panel carries both buttons, the
				// overwrite question and the no-location line.
				if ( reverseScrollHud.user() ) {
					if ( !flexible ) controls = drawFrame.controls = [];
					const saved = game?.reverseUserPoint;
					const admission = beginWindow(), box = reverseReturnLayout( w, h, 2 );
					if ( !flexible ) blocks.push( full );
					frameDraw.messageChrome(
						drawFrame,
						box,
						hudCopy( "UIIT_PAG_REVERSE_RETRUN_SCROLL_USER_APPOINT_SELECTION" )
					);
					if ( reverseScrollHud.confirmEnroll() ) {
						quads.push(
							...text.quads(
								hudCopy( "UIIT_MSG_REVERSE_RETRUN_SCROLL_USER_APPOINT_SELECTION_RE_CHECK" ),
								box.question,
								full,
								white,
								{ hAlign: 1, vAlign: 0 }
							)
						);
					} else {
						const intro = hudCopy(
							"UIIT_MSG_REVERSE_RETRUN_SCROLL_USER_APPOINT_SELECTION_INTRODUCTION"
						).split( "\n" );
						intro.forEach( ( line, index ) => {
							quads.push(
								...text.quads(
									line,
									[ box.question[0], box.question[1] - 6 + index * 16, box.question[2], 16 ],
									full,
									white,
									{ hAlign: 1, vAlign: 0 }
								)
							);
						} );
					}
					authoredLabeledButton(
						reverseReturnButton( box.points[0]! ),
						0,
						0,
						"reverse-user-enroll",
						hudCopy( "UIIT_CLT_REVERSE_RETRUN_SCROLL_USER_APPOINT_BUTTON" )
					);
					if ( saved ) {
						authoredLabeledButton(
							reverseReturnButton( box.points[1]! ),
							0,
							0,
							"reverse-user-move",
							hudCopy( "UIIT_CLT_REVERSE_RETRUN_SCROLL_USER_MOVE" )
						);
					} else {
						quads.push(
							...text.quads(
								hudCopy( "UIIT_MSG_REVERSE_RETRUN_SCROLL_USER_MOVE_INTRODUCTION_1" ),
								box.points[1]!,
								full,
								white,
								{ hAlign: 1, vAlign: 0 }
							)
						);
					}
					authoredLabeledButton(
						reverseReturnButton( box.refuse ),
						0,
						0,
						"reverse-window-close",
						hudCopy( "UIIT_CTL_CANCEL" )
					);
					endWindow( admission, "reverse-user" );
				}
				if ( fellowLoadoutHud.modal( game ) ) {
					controls = drawFellowLoadout( drawFrame, frameDraw, { hud: fellowLoadoutHud, game } );
				}
				if ( panel === "Blocking" && hudData && !drawV1696GuildPanel( "Blocking" ) ) {
					drawBlockListWindow( drawFrame, winDraw, { hud: blockList, refusal: game?.chat?.blockError } );
				}
				if ( panel === "Blocking" && hudData ) {
					const { question: blockDialog, input: blockInput, asked: blockAsked } = blockList.state();
					if ( blockDialog === "remove" ) {
						// 61B6C0 / 61E340 ask through a 6888C0 simple message box, type 1:
						// white text and Yes/No, unlike the entry window below.
						const mark = beginWindow();
						if ( !flexible ) controls = drawFrame.controls = [];
						if ( !flexible ) blocks.push( full );
						simpleMessageBox( {
							title: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
							lines: [ hudCopy( "UIIT_STT_BLOCKMAN_DELETE_WND" ).replace( "%s", () => blockAsked ) ],
							yes: "blocking-ok",
							no: "blocking-cancel"
						} );
						endWindow( flexible ? mark : [ mark[0], 0, mark[2], mark[3] ], "modal:" + panel );
						if ( !flexible ) blocks.push( full );
					} else if ( blockDialog ) {
						const mark = beginWindow();
						if ( !flexible ) controls = drawFrame.controls = [];
						if ( !flexible ) blocks.push( full );
						insertMessage( {
							mode: 7,
							prompt: hudCopy( "UIIT_STT_BLOCKMAN_ENTRY_WND" ),
							id: BLOCK_NAME_ID,
							value: blockInput,
							limit: BLOCK_NAME_LENGTH,
							buttons: [ "blocking-ok", "blocking-cancel" ]
						} );
						endWindow( flexible ? mark : [ mark[0], 0, mark[2], mark[3] ], "modal:" + panel );
						if ( !flexible ) blocks.push( full );
					}
				}
				if ( panel === "Party Matching" && hudData ) {
					// Port-only (v1.696 interface, SRO_V1696_SOCIAL): a right-click
					// opens the listing's member card while both are on.
					const cardOn = interfaceSkin.v1696() && game?.v1696Social === true,
						cardImages = v1696Resources.images();
					if ( cardOn && cardImages ) {
						resLayoutResources.request( "res-ui-v1696", "party_tooltip_ptinfo", cardImages );
					}
					const memberCard = ( anchor: UiRect ) => {
						const layout = resLayoutResources.take( "res-ui-v1696", "party_tooltip_ptinfo" ),
							members = game?.partyMatching?.card?.members;
						if ( !layout || !members ) return;
						partyMatchCard.draw( drawFrame, {
							layout,
							members,
							anchor,
							levelPrefix: v1696Copy( "UIIT_STT_LEVEL_LV" ) || "Lv",
							masteryIcon: id => iconPath( hudData.skillUi.masteries.find( m => m.id === id )?.icon )
						} );
					};
					drawPartyMatchingWindow( drawFrame, winDraw, {
						game,
						character: next.session?.character ?? "",
						hud: partyMatching,
						names: v1696Copy,
						memberCard: cardOn ? memberCard : null,
						edit: ( { node, ox, oy, id, value, maxLength } ) =>
							partyEdit( node, ox, oy, id, value, maxLength )
					} );
				}

				if (
					game?.npcConversation && game.npcConversation.phase !== "closed" && hudData &&
					guideResources.data() && !npcPanel.hidden() &&
					!(panel === "Shop" && game.shop?.npc === game.npcConversation.gid)
				) {
					const mark = beginWindow(),
						root = hudData.root.GDR_NPCWINDOW!,
						child = hudData.windows.if_npcwindow!.GDR_NW_NPCTALK!,
						layout = hudData.windows.if_npctalk!;
					const [px, py] = windowOrigin( "NPC conversation", root.rect, "npc-drag" );
					nativeFrame( root, px, py, target?.name ?? "", "npc-close" );
					const origin = [ px + child.rect[0], py + child.rect[1] ] as const;
					// CIF_NPCTalk inherits CIFFrame (5D4A10 -> 6F64E0); its own
					// decorative ring is separate from the parent and its tiled child.
					authoredChrome( child, px, py );
					nativePage( layout, origin[0], origin[1], [ 6, 10, 11, 12 ] );
					/*
					================
					copy
					================
					*/
					const copy = ( symbol: string ) =>
						guideResources.data()!.questPresentation.text[symbol] ?? hudCopy( symbol );
					// 75D030 clears the talk capabilities on a firing
					// exchange answer: while its greeting stands, the
					// menu reads as if the capability word were zero.
					const capabilities = game.npcEventGreeting ? 0 : (game.targetCapabilities ?? 0);
					// Port-only (#3910): the arena manager's pages. The menu shows
					// the npcchat greeting over the mode row (the official guide's
					// first page); a chosen mode shows its explanation page.
					const arenaOn = game.battleArenaOn === true &&
							game.targetArenaManager !== undefined && game.npcConversation.phase === "menu",
						arenaTalk = arenaOn ?
							battleArena.talkPage( game.npcConversation.gid, game.targetArenaManager ?? 0 ) :
							null,
						arenaGreeting = arenaOn && !arenaTalk && !!arenaManagerRow( game.targetArenaManager ?? 0 );
					// 5D7870's outcome page replaces the menu of the NPC that told it.
					const outcomePage = game.npcConversation.phase === "menu" &&
							jobHud.outcome() === game.npcConversation.gid,
						outcomeReward = game.jobOutcome?.reward ?? 0;
					const output = npcTalkLayout( {
						state: game.npcConversation,
						layout,
						origin,
						copy,
						measure: value => text.run( value, 0 ).width,
						draw: ( value, r, c, color ) =>
							text.quads( value, r, c, color, { fontIndex: 0, hAlign: 0, vAlign: 0 } ),
						size: resources.size,
						hover,
						pressed,
						top: npcPanel.top(),
						// NPC capability bits: 1 shop, 2 talk, 4 storage, 0x40 recall, 0x80 teleport,
						// 0x200 skill withdrawal, 0x20000000 reverse return.
						canShop: !!(capabilities & 0x801),
						branches: target?.merchantBranches,
						choiceColor: symbol =>
							npcChoiceColor(
								symbol,
								game.progression?.level ?? 0,
								code => guideResources.data()!.quests.records.find( row => row.symbol === code )?.level
							),
						canPortal: !!(capabilities & 0x80),
						portalRows: npcPanel.destinations() ?
							portalMenu(
								hudData.portals,
								target?.refObjId ?? 0,
								key => hudData.zones[key] ?? copy( key ),
								{ taxRate: game.targetTaxRate ?? 0, group: npcPanel.destinationGroup() }
							) :
							null,
						canTalk: !!(capabilities & 2),
						...(game.caravanHireNpc && game.caravanHireNpc.gid === game.npcConversation.gid ?
							{ caravanHireRow: game.caravanHireNpc.label } :
							{}),
						prompt: arenaTalk ?
							copy( arenaManagerPage( arenaTalk.mode ).prompt ) :
							arenaGreeting ?
							copy( ARENA_MANAGER_GREETING ) :
							game.npcEventGreeting ?
							copy( game.npcEventGreeting ) :
							// 5D9409: EVENT_EXCHANGE_FUNCTION replaces the
							// greeting with the event's own line.
							(capabilities & EVENT_EXCHANGE_FUNCTION) ?
							copy( "UIIT_MSG_XMAS_EVENT_SO-OK" ) :
							gachaHud.noVoucherFor() === game.npcConversation.gid ?
							copy( "SN_TALK_CH_GACHA_OPERATOR_3" ) :
							outcomePage ?
							copy( "UIIT_STT_OUTCOME_WINDOW" ).replace( "%s", game.social?.localName ?? "" ).replace(
								"%s",
								outcomeReward.toLocaleString( "en-US" )
							) :
							guildManagerHud.soldiers() ?
							guildSoldierPrompt( game.social?.guild?.flags ?? 0, copy ) :
							fortressStaffHud.target() ?
							copy( "UIIT_STT_FORT_MANAGER_HIRE" ) :
							fortressBlessingHud.target() ?
							copy( "UIIT_MSG_FORTRESS_BUFF_SELECT" ) :
							target?.kind === "teleport" ?
							target.name :
							"",
						canRecall: !!(capabilities & 0x40),
						canReturnPoint: !!(capabilities & 0x100),
						// 5D959D..5D95C2: capability 0x20000000 adds action 0x2B only on a CICNPC
						// (0xcf000c), never on a CITeleportGate.
						canReverseReturn: !!(capabilities & 0x20000000) && target?.kind === "npc",
						gateRows: capabilities & 0x8000000 ? game.targetGateRows : undefined,
						canStorage: !!(capabilities & 4),
						// Port-only (#3529): the storage keeper also opens the market
						// while the shard runs it (server SRO_CONSIGNMENT).
						canMarket: !!(capabilities & 4) && game.consignment === true,
						// 5D9100: the TC manager's +0x20 (set by any camp record)
						// is clear and the player is level 60 or more.
						canAcademyOpen: !!(capabilities & 4) && !game.academy?.member &&
							(game.progression?.level ?? 0) >= ACADEMY_OPEN_LEVEL,
						canFortressOfficial: !!(capabilities & 0x800000),
						canFortressAide: !!(capabilities & FORTRESS_AIDE_CAPABILITY) &&
							fortressStaffView().holder && !!(fortressStaffView().flags & FORTRESS_STAFF_AIDE_BIT),
						canFortressManager: !!(capabilities & 0x400000) &&
							(fortressStaffView().holder || fortressStaffView().ally),
						// Port-only (#5341): the introduction row shows
						// only with its Experimental row on.
						fortressIntroduction: experimental.state().saved.fortressIntroduction,
						fortressBlessing:
							fortressBlessingHud.offers( fortressStaffView().fortress, game.skillCatalog ).length > 0,
						fortressBlessingRows: fortressBlessingHud.target() &&
							fortressBlessingHud.offers( fortressStaffView().fortress, game.skillCatalog ).map( row => ({
								id: "npc-fortress-bless:" + row.id,
								label: fortressBlessingLabel( localization.text( row.nameSymbol, row.skill ), row )
							}) ),
						canFortressHire: !!(capabilities & 0x400000) && fortressStaffView().holder,
						canFortressSmith: !!(capabilities & 0x2000000) &&
							fortressStaffView().holder && !!(fortressStaffView().flags & FORTRESS_STAFF_SMITH_BIT),
						canFortressTrainer: !!(capabilities & 0x4000000) &&
							fortressStaffView().holder && !!(fortressStaffView().flags & FORTRESS_STAFF_TRAINER_BIT),
						// 5D92B1: a talk context bound to a fortress prints its ratio.
						taxLine: game.targetTaxFortress ?
							fortressShopTaxLine(
								copy( "SN_FORTRESS_SHOP_TAX" ),
								copy(
									game.fortress?.fortresses.find( row => row.id === game.targetTaxFortress )
										?.nameStrId ?? ""
								),
								game.targetTaxRate ?? 0
							) :
							"",
						// 5D7AD0 case 0x35: the pulley row belongs to the
						// holding guild; its latch rides the select grant.
						gatePulley: (capabilities & FORTRESS_GATE_PULLEY_CAPABILITY) &&
								fortressStaffView().holder ?
							{
								state: game.targetGateState ?? 0,
								allowed: fortressGateOperator( fortressStaffView().member?.role ?? 0 )
							} :
							undefined,
						// 5D7870: the outcome page offers only the collect row (0x25),
						// and only for a reward above zero.
						guildSoldierRows: outcomePage ?
							(outcomeReward > 0 ?
								[ {
									id: "npc-job-collect:" + (game.job?.type ?? 0),
									label: copy( "UIIT_STT_NPC_CHATTING_HUNTERMENU_OUTCOME" )
								} ] :
								[]) :
							guildManagerHud.soldiers() ?
							guildSoldierRows().map( row => ({ id: row.id, label: copy( row.symbol ) }) ) :
							null,
						fortressStaffRows: fortressStaffHud.target() ?
							fortressHireRows(
								view?.gameplay?.fortressForge ?? [],
								fortressStaffView().fortress
							).map( ( [flag, name] ) => ({
								id: "npc-fortress-hire:" + flag,
								// 5D7AD0 fills the fee line with swprintf before it joins the row.
								label: copy( "SN_FORTRESS_MANAGER_EMPLOY_" + name ) + " " +
									fortressWarFormat( copy( "SN_FORTRESS_MANAGER_EMPLOY_FEE" ), [
										FORTRESS_STAFF_FEE_GOLD,
										FORTRESS_STAFF_FEE_GP
									] ),
								disabled: !fortressStaffView().commander ||
									!!(fortressStaffView().flags & Number( flag ))
							}) ) :
							null,
						flagWarMode: game.targetFlagWarMode ?? 0,
						// Port-only (#3910): the arena manager's row, while the
						// shard runs the arena and the grant carried the word.
						battleArenaRow: (() => {
							if ( game.battleArenaOn !== true || game.targetArenaManager === undefined ) {
								return null;
							}
							const row = arenaManagerRow( game.targetArenaManager );
							if ( !row ) return null;
							return row.kind === "cancel" ?
								{ id: "npc-battle-arena-cancel", label: copy( row.label ) } :
								{ id: "npc-battle-arena-mode", label: copy( row.label ) };
						})(),
						battleArenaPageRows: arenaTalk ?
							arenaManagerPage( arenaTalk.mode ).rows.map( row => ({
								id: row.id,
								label: copy( row.label )
							}) ) :
							null,
						// The two Forgotten World attendant codenames add their
						// later-client rows (finding claim 4); every other NPC
						// gets none.
						attendantRows: attendantTalkRows( target?.codename, copy ),
						canMagicOption: !!(capabilities & AVATAR_MAGIC_OPTION_FUNCTION),
						canGacha: !!(capabilities & GACHA_FUNCTION),
						canGachaOperator: !!(capabilities & GACHA_OPERATOR_FUNCTION),
						canEventExchange: !!(capabilities & EVENT_EXCHANGE_FUNCTION),
						canWithdrawSkill: !!(capabilities & 0x200),
						// 5D9100 lists the guild set ahead of the job menu.
						jobRows: [
							...guildManagerRows(
								capabilities,
								game.social?.guild,
								game.social?.localName ?? "",
								experimental.state().saved.guildGpHistory
							).map(
								row => ({
									id: "npc-guild:" + row.row,
									label: copy( row.symbol )
								})
							),
							...jobMenuRows( jobGuildsOffered( capabilities ), game.job ?? noJob() ).map( row => ({
								id: row.id,
								label: copy( row.symbol )
							}) )
						]
					} );
					npcPanel.geometry( output );
					quads.push( ...output.quads );
					controls.push( ...output.controls );
					paths.push( ...output.paths );
					// Independent window admission: a cold NPC must not reuse another popup's
					// retained image or expose hit regions before its chrome/font is ready.
					const missing = frameDraw.unloadedImages( resources, paths, mark[3] );
					windowMissing.push( ...missing );
					if ( !fontPath || !resources.has( fontPath ) || missing.length ) {
						quads.length = mark[0];
						controls.length = mark[1];
						blocks.length = mark[2];
					}
					drawFrame.gameWindows?.capture( drawFrame, mark, "npc" );
				}
				if ( panel === "Shop" && hudData ) {
					const admission = beginWindow(),
						root = hudData.root.GDR_STORE!,
						page = hudData.windows.ifstore!,
						[px, py] = windowOrigin( "Shop", [
							Math.max( 0, w - 388 - 254 - 16 ),
							Math.max( 0, h - 478 ),
							root.rect[2],
							root.rect[3]
						] );
					const shop = game?.shop,
						valid = !!shop && shop.npc === game?.target && !shop.error,
						busy = !!game?.inventoryPending;
					nativeFrame( root, px, py, shop?.name ?? "", panelCloseId( "Shop" ) );
					// GDR_STORE_CHARGY_STATIC (60) right-aligns "Repurchase" (68
					// pixels) in a 43-pixel box at x = 7, so it ran past the window's
					// left edge. Port-only, not native (Experimental "Fit window
					// labels"): it is laid in the room between the item frame's left
					// edge and the buyback strip's art, centred on the strip; no
					// face fits the word there, so it reads "Buy" over "back".
					// The lines go after the page: its opaque background tile
					// would cover them.
					const repurchase = page.GDR_STORE_CHARGY_STATIC!,
						strip = page.GDR_STORE_ICON_SLOT_01!,
						repurchaseLeft = px + page.GDR_STORE_FRAME!.rect[0],
						repurchaseFit = frameDraw.labelFit( drawFrame, {
							node: repurchase,
							room: [
								repurchaseLeft,
								py + strip.rect[1],
								px + strip.rect[0] - BUYBACK_STRIP_INSET - BUYBACK_LABEL_GAP - repurchaseLeft,
								strip.rect[3]
							],
							values: [ hudCopy( repurchase.text ), BUYBACK_SHORT_LABEL ]
						} );
					nativePage( page, px, py, repurchaseFit ? [ repurchase.id ] : [] );
					if ( repurchaseFit ) frameDraw.drawLabelFit( drawFrame, repurchaseFit );
					if ( compact ) {
						controls.push( {
							id: "shop-scroll-area",
							kind: "region",
							label: "Shop items",
							rect: [ px + 18, py + 60, 227, 219 ]
						} );
					}
					const projection = merchantPage(
							shop,
							shopTab,
							shopPage,
							target?.merchantBranches?.find( b => b.tabs.includes( shopTab ) )?.tabs
						),
						{ tabs, pages } = projection;
					shopTab = projection.tab;
					shopPage = projection.page;
					for ( let i = 0; i < Math.min( 4, tabs.length ); i++ ) {
						nativeTab(
							"shop-tab:" + tabs[i],
							localization.text(
								shop?.tabs?.find( t => t.index === tabs[i] )?.labelSymbol,
								hudCopy( shop?.tabs?.find( t => t.index === tabs[i] )?.labelSymbol ?? "" )
							),
							[ px + 16 + i * 56, py + 38, 56, 24 ],
							tabs[i] === shopTab,
							// 5B22B3: shop content insets are 4, 4, 7, 4. A pending buy or
							// sell only locks the tabs until the answer: busy, not greyed.
							{ family: "com_short_tab", busy, client: [ 4, 4, 7, 4 ] }
						);
					}
					for ( let i = 0; i < 30; i++ ) {
						const e = projection.slots[i], node = page["GDR_STORE_SLOT_" + (100 + i)]!;
						nativeItem(
							e ? "shop-offer:" + e.index : "shop-empty:" + i,
							e?.item,
							authoredRect( node, px, py ),
							!valid || busy || !e
						);
						const offered = e?.item.items?.find( item => item.refObjId === e.item.refObjId );
						if ( e && offered ) {
							itemEffects( "shop-offer:" + e.index, offered, authoredRect( node, px, py ) );
						}
					}
					for ( let i = 0; i < 5; i++ ) {
						const entry = restoreSlotEntry( shop?.buyback ?? [], i ),
							index = shop?.buyback?.indexOf( entry! ) ?? -1,
							node = page["GDR_STORE_ICON_SLOT_0" + (i + 1)]!;
						nativeItem(
							entry ? "shop-buyback:" + index : "shop-buyback-empty:" + i,
							entry,
							authoredRect( node, px, py ),
							!valid || busy || !entry
						);
						if ( entry?.item ) {
							itemEffects( "shop-buyback:" + index, entry.item, authoredRect( node, px, py ) );
						}
					}
					nativeSpin( page.GDR_STORE_SPIN_PAGE!, px, py, "shop-prev", "shop-next", shopPage, pages );
					// 764FFC..76502A -> 5B4750: only a store whose NPC offers repair
					// (talkFlags & 8) shows GDR_STORE_BTN_REPAIR (11) and GDR_STORE_BTN_REPAIRALL (12).
					if ( (game?.targetCapabilities ?? 0) & 8 ) {
						// Repair remains a typed gameplay operation; never route its button to buy/sell.
						for ( const node of [ page.GDR_STORE_BTN_REPAIR!, page.GDR_STORE_BTN_REPAIRALL! ] ) {
							authoredLabeledButton(
								node,
								px,
								py,
								// The control name, not its numeric resource id, names the button.
								"shop-repair:" + node.name,
								hudCopy( node.text ),
								!valid || busy
							);
						}
					}
					const shopPickPet = experimental.state().saved.petBagActions ? activePickPet( game ) : null;
					if ( shopPickPet ) {
						drawPetTitleButtons( drawFrame, {
							closeX: px + root.rect[2] - 26,
							closeY: py + 10,
							record: shopPickPet,
							game,
							hover,
							pressed,
							shopOnly: true
						} );
					}
					endWindow( admission, "service:Shop" );
				}
				if ( panel === "Alchemy" && hudData ) {
					drawAlchemyWindow( drawFrame, winDraw, {
						mode: alchemyMode,
						tab: alchemyTab,
						slots: alchemySlots,
						game,
						fusing: alchemyFusing(),
						effect: alchemyEffect,
						clock: alchemyClock,
						now: view?.simulationTimeMs ?? alchemyClock,
						confirmDismantle: alchemyConfirmDismantle,
						socketPage,
						iconPath,
						itemSlot: spec => frameDraw.nativeItem( drawFrame, itemSlots, spec ),
						quantityEdit: ( node, ox, oy, maxLength ) =>
							partyEdit( node, ox, oy, "alchemy-quantity", alchemyQuantity, maxLength )
					} );
				}
				if ( panel === "Storage" && hudData && hudData.windows.ifstorageroom ) {
					drawStorageWindow( drawFrame, winDraw, {
						root: hudData.root.GDR_STORAGEROOM!,
						layout: hudData.windows.ifstorageroom,
						closeId: panelCloseId( "Storage" ),
						game,
						page: storagePanel.page( game?.storage?.capacity ?? 0 ),
						itemSlot: spec => frameDraw.nativeItem( drawFrame, itemSlots, spec )
					} );
				}
				if ( panel === FORTRESS_SCHEDULE_PANEL && fortressScheduleHud.isOpen() ) {
					const reply = game?.fortress?.service;
					drawFortressSchedule( drawFrame, winDraw, {
						panel,
						schedules: reply?.schedules ?? [],
						applicants: reply?.applicants ?? [],
						visible: FORTRESS_SCHEDULE_ROWS,
						top: fortressScheduleHud.offset()
					} );
				}
				if ( productionShown() && fortressProductionHud.npc() !== null ) {
					const staff = fortressProductionHud.staff();
					drawFortressProduction( drawFrame, winDraw, {
						panel: FORTRESS_PRODUCTION_PANEL,
						staff,
						items: fortressProductionItems(),
						visible: FORTRESS_PRODUCTION_ROWS,
						top: fortressProductionHud.top(),
						order: fortressProductionHud.order(),
						done: fortressProductionHud.done( productionClock ),
						may: fortressProductionMayOperate( fortressStaffView().member, staff ),
						asking: fortressProductionHud.question() !== null,
						clock: productionClock,
						factor: fortressProductionFactor( view?.gameplay?.social?.guild?.members ?? [], staff ),
						iconPath
					} );
				}
				if ( panel === FORTRESS_TAX_PANEL && fortressTaxHud.npc() !== null ) {
					const context = fortressTaxHud.context();
					drawFortressTax( drawFrame, winDraw, {
						panel,
						context,
						fortress: view?.gameplay?.fortress?.fortresses.find( r => r.id === context?.fortress ),
						rate: fortressTaxHud.draft(),
						min: FORTRESS_TAX_MIN,
						max: FORTRESS_TAX_MAX,
						commander: fortressStaffView().commander
					} );
				}
				if (
					panel === FORTRESS_MAP_PANEL && fortressMapHud.npc() !== null && hudData?.windows.iffortressmap &&
					hudData.root.GDR_FORTRESS_MAP
				) {
					// CIFFortressMap: OnCreate 65E330 lays it out, 65D970 fills the panel.
					const admission = beginWindow(), root = hudData.root.GDR_FORTRESS_MAP;
					const layout = hudData.windows.iffortressmap, catalog = hudData.fortressMap;
					const node = ( id: number ) => Object.values( layout ).find( row => row.id === id );
					const [px, py] = windowOrigin( FORTRESS_MAP_PANEL, [
						Math.max( 0, (w - root.rect[2]) / 2 ),
						Math.max( 0, (h - root.rect[3]) / 2 ),
						root.rect[2],
						root.rect[3]
					] );
					nativeFrame( root, px, py, hudCopy( root.text ), "fortress-map-close" );
					const records = view?.gameplay?.fortress?.zones ?? [];
					const frameNode = node( 100 ), pose = view?.gameplay?.pose;
					const page = catalog ? fortressMapPageFor( catalog, records ) : undefined;
					if ( frameNode && catalog && page && pose ) {
						// CIFFortressMapFrame is a CIFWorldMap on the fortress page.
						const r = authoredRect( frameNode, px, py );
						const clip: UiRect = [
							r[0] + FORTRESS_MAP_VIEW[0],
							r[1] + FORTRESS_MAP_VIEW[1],
							FORTRESS_MAP_VIEW[2],
							FORTRESS_MAP_VIEW[3]
						];
						// The page and its markers stream in like item icons (content, not
						// chrome): a missing one never withholds the window.
						const drawnMap = paths.length;
						const mapLayout = fortressMapLayout( page ), center = fortressMapHud.anchor( pose );
						const frame = worldMapFrame( page.id, clip, fortressMapHud.pan(), center, mapLayout );
						fortressMapHud.clampPan( [ frame.px - frame.cx, frame.py - frame.cy ] );
						for (
							const quad of worldMapQuads( pose, page.id, clip, fortressMapHud.pan(), center, mapLayout )
						) {
							if ( quad.texture ) paths.push( quad.texture );
							quads.push( quad );
						}
						controls.push( {
							id: "fortress-map-pan",
							label: hudCopy( root.text ),
							kind: "region",
							draggable: true,
							rect: clip
						} );
						// 57BE10 then 57C6D0: the markers, then the selected one again.
						const selected = fortressMapHud.zone();
						// CIFWorldMap_OnMouseMessage (client 57FDDB): a hovered marker's tooltip,
						// with both flags under the battle aide's guild match (client 65ED4F).
						const holder = fortressAideHolder(
							catalog,
							view?.gameplay?.fortress,
							page.id,
							view?.gameplay?.social?.guild?.name ?? ""
						);
						const viewer = {
							holder,
							upgrade: holder,
							guild: view?.gameplay?.social?.guild?.name ?? "",
							feature: ( skill: number ) => {
								const row = hudData.tooltipSkills.get( skill );
								return row && { name: row.nameSymbol, text: row.tooltipDescriptionSymbol };
							}
						};
						let highlight: { image: string; rect: UiRect; } | null = null;
						for ( const zone of catalog.zones ) {
							if ( zone.world !== page.world ) continue;
							const marker = fortressMarker( catalog, zone, records.find( row => row.zone === zone.id ) );
							if ( !marker ) continue;
							const [mx, my] = fortressMarkerAt( zone, frame ), half = marker.size / 2;
							const box: UiRect = [
								Math.trunc( mx - half ),
								Math.trunc( my - half ),
								marker.size,
								marker.size
							];
							image( box, marker.image, white, [ 0, 0, 1, 1 ], clip );
							if ( zone.id === selected ) highlight = { image: marker.image, rect: box };
							const x0 = Math.max( box[0], clip[0] ), y0 = Math.max( box[1], clip[1] );
							const x1 = Math.min( box[0] + box[2], clip[0] + clip[2] ),
								y1 = Math.min( box[1] + box[3], clip[1] + clip[3] );
							if ( x1 > x0 && y1 > y0 ) {
								const record = records.find( row => row.zone === zone.id );
								const lines = fortressZoneTooltip( catalog, zone, record, viewer, hudCopy );
								controls.push( {
									id: "fortress-map-zone:" + zone.id,
									label: zone.codeName,
									kind: "button",
									rect: [ x0, y0, x1 - x0, y1 - y0 ],
									...lines && { helpText: lines.join( "\n" ) }
								} );
							}
						}
						if ( highlight ) image( highlight.rect, highlight.image, white, [ 0, 0, 1, 1 ], clip );
						for ( const content of paths.slice( drawnMap ) ) contentImages.add( content );
						paths.push( ...PARTS.map( part => nativeImageFile( frameNode.texture + part ) ) );
						quads.push(
							...frameRing(
								r,
								frameParts().map( part => nativeImageFile( frameNode.texture + part ) ),
								PARTS.map( part => resources.size( nativeImageFile( frameNode.texture + part ) ) ),
								full
							)
						);
					}
					// The panel's values, buttons and feature row are drawn below.
					nativePage( layout, px, py, [ 50, 52, 54, 56, 58, 59, 60, 61, 62, 63, 100 ] );
					const selection = fortressMapSelection();
					const status = selection ? fortressMapStatus( selection.catalog, selection.record ) : null;
					const skill = status?.feature ? hudData.tooltipSkills.get( status.feature ) : undefined;
					const feature = skill ? hudCopy( skill.nameSymbol ) : "";
					for (
						const [id, value] of [
							[
								50,
								status ?
									hudCopy( status.name ) +
									(status.topRank ? hudCopy( "UIIT_STT_FORT_BATTLEAIDE_UPGRADE_MAX" ) : "") :
									""
							],
							[ 52, status?.state ? hudCopy( status.state ) : "" ],
							[ 54, status ? fortressWarFormat( hudCopy( "UIIT_STT_RANK" ), [ status.rank ] ) : "" ],
							[ 56, status ? String( status.defence ) : "" ],
							[ 58, status ? status.hp + "/" + status.maxHp : "" ]
						] as const
					) {
						const line = node( id );
						if ( line ) authoredText( line, px, py, value );
					}
					// 65DC50 wraps the feature static at its own bounds width
					// (CGFontTexture_SetWrapWidth), its lines down from its top,
					// each a font height plus the line gap 65DC6A sets.
					const featureNode = node( FORTRESS_MAP_FEATURE_ID );
					if ( featureNode && feature ) {
						const box = authoredClientRect( featureNode, px, py ),
							pitch = text.extentHeight( featureNode.fontIndex ?? 0 ) + FORTRESS_MAP_FEATURE_LINE_GAP;
						textLines( feature, box[2], value => text.run( value, 0, featureNode.fontIndex ).width )
							.forEach(
								( line, index ) =>
									quads.push(
										...text.quads(
											line,
											[ box[0], box[1] + index * pitch, box[2], pitch ],
											full,
											featureNode.color,
											{
												fontIndex: featureNode.fontIndex,
												hAlign: featureNode.hAlign,
												vAlign: 0
											}
										)
									)
							);
					}
					// 65D970 hides the feature row when the structure has none.
					const caption = node( 59 );
					if ( caption && (!status || feature) ) authoredText( caption, px, py, hudCopy( caption.text ) );
					const buttons = selection ?
						fortressMapButtons(
							selection.catalog,
							selection.zone,
							selection.record,
							fortressStaffView().member?.role ?? 0
						) :
						{ construct: false, repair: false, upgrade: false };
					const asking = fortressMapHud.question() !== null || fortressMapHud.popup() !== null;
					for (
						const [id, control, enabled] of [
							[ 61, "fortress-map-construct", buttons.construct ],
							[ 62, "fortress-map-repair", buttons.repair ],
							[ 63, "fortress-map-upgrade", buttons.upgrade ]
						] as const
					) {
						const button = node( id );
						if ( button ) {
							authoredLabeledButton(
								button,
								px,
								py,
								control,
								hudCopy( button.text ),
								!enabled || asking
							);
						}
					}
					endWindow( admission, "service:" + FORTRESS_MAP_PANEL );
				}
				const fortressWar = panel === FORTRESS_WAR_PANEL ? fortressWarView() : null;
				if ( fortressWar ) {
					drawFortressWar( drawFrame, winDraw, {
						panel: FORTRESS_WAR_PANEL,
						slots: fortressWar.slots,
						warStart: fortressWar.application?.warStart,
						asking: !!fortressWarHud.question()
					} );
				}
				const jobRank = panel === JOB_RANK_PANEL ? jobHud.rank() : null;
				if ( jobRank && hudData && game?.jobRanks ) {
					const list = game.jobRanks.lists.find( l => l.job === jobRank.job && l.kind === jobRank.kind );
					if ( list ) {
						const page = jobRankPage( list, jobRank.page, hudData.jobExpThresholds, hudCopy );
						const own = jobContributionSelf( game.job ?? noJob(), jobRank.job, hudCopy );
						drawJobStandings( drawFrame, JOB_RANK_PANEL, winDraw, jobRank, page, own, hudCopy );
					}
				}
				const academyHonor = panel === ACADEMY_HONOR_PANEL ? academyHud.honor() : null;
				if ( academyHonor && hudData ) {
					// Port-only (SRO_ACTIVITY_HONOR, 0x3FD5): the count and name columns
					// head "Honor Points" and "Name" while the rows carry weekly honor.
					const rows = game?.academy?.honorRanks?.rows ?? [],
						pointsColumn = game?.academy?.honorPointsColumn === true;
					drawAcademyHonorWindow( drawFrame, winDraw, {
						panel: ACADEMY_HONOR_PANEL,
						rows: academyHonorPage( rows, academyHonor.page, hudData.strings ),
						page: academyHonor.page,
						pages: academyHonorPages( rows.length ),
						headText: ( id, nativeText ) => academyHonorHeadText( id, nativeText, pointsColumn )
					} );
				}
				const grant = game?.magicOption;
				if ( panel === GRANT_PANEL && grant ) {
					drawMagicOptionWindow( drawFrame, winDraw, {
						panel: GRANT_PANEL,
						grant,
						item: game?.inventory.find( row => row.slot === grant.item ),
						choice: magicOptionHud.state(),
						rows: MAGIC_OPTION_LIST_ROWS,
						pending: !!game?.inventoryPending,
						itemSlot: spec => frameDraw.nativeItem( drawFrame, itemSlots, spec )
					} );
				}
				const skin = skinHud.state();
				if ( panel === SKIN_PANEL && skin ) {
					drawSkinChangeWindow( drawFrame, winDraw, {
						panel: SKIN_PANEL,
						skin,
						canConfirm: skinHud.changed() && !game?.inventoryPending,
						doll: itemMall.previewGid()
					} );
				}
				const heldIn = ( slot: number ) => game?.inventory.find( row => row.slot === slot )?.quantity ?? 0;
				const wholeChat = globalChatHud.state();
				if ( wholeChat ) {
					drawWholeChatWindow( drawFrame, winDraw, {
						panel: GLOBAL_CHAT_PANEL,
						prefix: "wholechat",
						title: hudCopy( "UIIT_STT_WHOLECHAT" ),
						count: heldIn( wholeChat.slot ),
						canUse: !game?.inventoryPending,
						edit: ( node, px, py ) =>
							partyEdit( node, px, py, GLOBAL_CHAT_TEXT, wholeChat.text, GLOBAL_CHAT_MAX_LENGTH )
					} );
				}
				const renameWindow = renameHud.state();
				if ( renameWindow ) {
					drawWholeChatWindow( drawFrame, winDraw, {
						panel: RENAME_PANEL,
						prefix: "rename",
						title: "Name Change",
						count: heldIn( renameWindow.slot ),
						canUse: !game?.inventoryPending && isValidRenameName( renameWindow.text ),
						edit: ( node, px, py ) =>
							partyEdit( node, px, py, RENAME_TEXT, renameWindow.text, NAME_CHANGE_MAX_LENGTH )
					} );
				}
				const besideShop = panel === "Shop" ?
					petBagHud.activeBesideShopGid( game, experimental.state().saved.petBagActions ) :
					0;
				if (
					(panel === "COS inventory" || panel === "Shop" && game?.shop?.cosGid || besideShop > 0) && hudData
				) {
					const admission = beginWindow(),
						root = hudData.root.GDR_COS_WND!,
						[px, py] = windowOrigin( "COS inventory", [
							besideShop > 0 ?
								Math.max( 0, w - 388 - 254 - 16 - 371 - 8 ) :
								panel === "Shop" ?
								Math.max( 0, w - 371 ) :
								Math.max( 0, w - 388 - 371 ),
							Math.max( 0, h - 478 ),
							root.rect[2],
							root.rect[3]
						] ),
						records = game?.cosRecords?.filter( r => !r.dead && r.hp > 0 ) ?? [];
					if ( panel === "Shop" ) {
						cosGid = besideShop > 0 ? besideShop : game?.shop?.cosGid ?? 0;
						if ( !besideShop ) cosTab = 1;
					}
					if ( panel !== "Shop" && !records.some( r => r.gid === cosGid ) ) {
						cosGid = records[0]?.gid ?? 0;
						cosSlot = -1;
						cosPage = 0;
						bindCosDraft( records[0] );
					}
					const record = records.find( r => r.gid === cosGid ),
						training = record?.band === 3 && game?.petTraining?.gid === record.gid,
						hasInventory = cosHasInventory( record ) || training,
						busy = !!game?.inventoryPending;
					// 7785D9..77864C: 0xB05B selector 2 re-binds CIFCOSSetup (6A95E0) when
					// the bound companion's commandMode changes while its window is open.
					if (
						panel !== "Shop" && (cosBoundGid !== (record?.gid ?? 0) || cosBoundMode !== record?.commandMode)
					) {
						bindCosDraft( record );
					}
					if ( cosTab === 1 && !hasInventory || cosTab === 2 && record?.band !== 4 && !training ) cosTab = 0;
					// Beside a shop (trade goods loading into a transport) the bag keeps
					// its own close identity; closing it ends the trade, as the shop's does.
					nativeFrame( root, px, py, record?.name ?? "", panelCloseId( "COS inventory" ) );
					if (
						(panel === "COS inventory" || besideShop > 0) && cosTab === 1 && cosHasInventory( record ) &&
						record?.inventory
					) {
						const closeX = px + root.rect[2] - 26, closeY = py + 10;
						inventorySortButton( closeX, closeY, "cos" );
						if ( record.band === 4 && experimental.state().saved.petBagActions ) {
							drawPetTitleButtons( drawFrame, { closeX, closeY, record, game, hover, pressed } );
						}
					}
					nativePage( hudData.windows.ifcos!, px, py );
					[
						"UIIT_STT_COSNEWUI_TABMENU_BASICINFO",
						"UIIT_STT_COS_INVENTORY",
						"UIIT_STT_COSNEWUI_TABMENU_TECHNOLOGY"
					].forEach( ( key, i ) =>
						nativeTab(
							"cos-tab:" + i,
							training && i === 2 ? "Skills" : hudCopy( key ),
							[ px + 18 + i * 78, py + 44, 72, 24 ],
							cosTab === i,
							// 6A1404: companion tabs have an asymmetric left inset.
							{
								family: "com_long_tab",
								client: [ 3, 6, 6, 0 ],
								// Unavailable, not busy: an open shop window, or a tab the
								// record's class lacks (6A1920), holds the lock.
								disabled: (panel === "Shop" && !besideShop) ||
									(i === 1 ? !hasInventory : i === 2 ? record?.band !== 4 && !training : false)
							}
						)
					);
					const ox = px + 12,
						oy = py + 66,
						// Port-only, not native (v1.696 interface, #5118): restyle the info tab alone.
						page = (cosTab === 0 ? v1696Resources.window( "ifcosinfo" ) : null) ??
							hudData.windows[
								cosTab === 1 && !training ? "ifcosinventory" : cosTab !== 0 ? "ifcossetup" : "ifcosinfo"
							]!;
					// CIFCOSInfo_SetCompanion (6A69F0) shows each block by record
					// class; the gauges (35..37) fill from the record below.
					const sections = cosInfoSections( cosClass( record?.band ?? 0 ) ?? -1 );
					const hiddenInfo = [
						// GDR_COS_INFO_NAME_BTN: drawn below, only for an unnamed pet (6A5990).
						COS_INFO_NAME_BUTTON,
						35,
						36,
						37,
						...(sections.hp ? [] : [ 30, 40, 41 ]),
						...(sections.rentTime ? [] : [ 50, 51, 52 ]),
						...(sections.growth ?
							[ 100 ] :
							[ 31, 32, 42, 43, 44, 45, 60, 61, 62, 63, 65, 66, 67, 68, 71, 72, 73, 76, 77, 78 ])
					];
					// The training page keeps only the setup page's backdrop (the inner
					// box 3 and background tile 7) under its own controls.
					const setupControls = [
						9,
						10,
						11,
						12,
						13,
						14,
						15,
						16,
						17,
						18,
						20,
						22,
						25,
						26,
						27,
						30,
						31,
						32,
						40,
						41
					];
					// 6A9420 creates TradeInfo for a transport only; its stars and the
					// sell-all button are drawn below with their state.
					const transport = cosClass( record?.band ?? 0 ) === COS_CLASS_TRANSPORT,
						tradeInfo = Object.values( page ).filter( n => n.creationSection === 1 ).map( n => n.id );
					nativePage(
						page,
						ox,
						oy,
						cosTab === 0 ? hiddenInfo : training ?
							setupControls :
							cosTab === 1 ?
							(transport ?
								[ COS_TRADE_STAR_FIRST, 27, 28, 29, COS_TRADE_STAR_LAST, COS_TRADE_SELL_ALL ] :
								tradeInfo) :
							[]
					);
					if ( cosTab === 1 && !training ) {
						const capacity = record?.status ?? 0,
							pages = Math.max( 1, Math.ceil( capacity / 28 ) );
						cosPage = Math.min( cosPage, pages - 1 );
						for ( let i = 0; i < 28; i++ ) {
							const slot = cosPage * 28 + i,
								item = record?.inventory?.find( r => r.slot === slot ),
								r: UiRect = [ ox + 41 + (i % 7) * 36, oy + 59 + Math.floor( i / 7 ) * 36, 32, 32 ];
							// INFERENCE: a cell past the bag's capacity (a 99-slot
							// transport's last page) shows the pet folder's
							// pt_block, as the player bag's cells past its size do;
							// it stays a disabled control so a drop there is refused.
							if ( slot >= capacity ) {
								image( r, hudData.popupArt.blocked );
								nativeItem( "cos-slot:" + slot, undefined, r, true );
								continue;
							}
							nativeItem( "cos-slot:" + slot, item, r, busy, slot === cosSlot );
						}
						authoredText(
							page.GDR_COS_INVENTORY_NAME ?? Object.values( page ).find( n => n.id === 6 )!,
							ox,
							oy,
							record?.name ?? ""
						);
						nativeSpin(
							Object.values( page ).find( n => n.id === 17 )!,
							ox,
							oy,
							"cos-prev",
							"cos-next",
							cosPage,
							pages
						);
						if ( transport && record ) {
							const node = ( id: number ) => Object.values( page ).find( n => n.id === id );
							const rows = cosCargoRows( record.inventory ?? [] ), total = node( COS_TRADE_TOTAL );
							// 6A8240: the cargo's cost at its buy prices.
							if ( total ) authoredText( total, ox, oy, cargoBuyTotal( rows ) );
							// 6A7DD0: the server's trade level, every star tinted by the count.
							const stars = tradeStarCount( game?.tradeStars ?? 0 ), tint = tradeStarTint( stars );
							for ( let i = 0; i < stars; i++ ) {
								const star = node( COS_TRADE_STAR_FIRST + i );
								if ( star ) authoredImage( star, ox, oy, star.texture, 1, tint );
							}
							// Port-only (#3163): the distance to the next star,
							// one line under the trade level, in stacks of the
							// goods in front of the player - the selected
							// cargo row, else the first stocked one. Nothing
							// without the server's published answer.
							const level = node( COS_TRADE_LEVEL ),
								front = rows.find( r => r.slot === cosSlot && r.quantity > 0 ) ??
									rows.find( r => r.quantity > 0 ),
								progressLine = tradeProgressLine(
									game?.tradeProgress,
									front ? front.price * front.maxStack : 0
								);
							if ( level && progressLine ) {
								authoredText(
									{ ...level, rect: [ level.rect[0], level.rect[1] + 14, 240, 12 ] },
									ox,
									oy,
									progressLine
								);
							}
							const sell = node( COS_TRADE_SELL_ALL );
							if ( sell ) {
								authoredLabeledButton(
									sell,
									ox,
									oy,
									"cos-allsell",
									hudCopy( sell.text ),
									petBagHud.transportBusy() ||
										!sellAllEnabled( {
											busy,
											specialTradeOpen: game?.shop?.cosGid === record.gid,
											rows
										} )
								);
							}
						}
					} else if ( cosTab === 0 && record ) {
						// Every number is the server's (#1548); only this pet's
						// published state may override its native reference.
						const publishedTraining = game?.petTraining?.gid === record.gid ? game.petTraining : undefined;
						const trainingState = publishedTraining;
						const reference = petReference(
							hudData.cosReferences.get( record.refObjId ),
							publishedTraining,
							next.entities.find( e => e.gid === record.gid )?.petResolve,
							next.simulationTimeMs ?? 0,
							record.level
						);
						const node = ( id: number ) => Object.values( page ).find( n => n.id === id );
						const texts: [number, string][] = [
							// CIFCosInfo_RefreshName (6A5320): an unnamed companion reads "No name".
							[ 27, record.name || hudCopy( "UIIT_STT_COSNEWUI_TITLE" ) ]
						];
						// CIFCOSInfo +0x38C: the Name button shows while a pet has no name.
						const nameButton = node( COS_INFO_NAME_BUTTON );
						if ( nameButton && !record.name && (record.band === 3 || record.band === 4) ) {
							authoredLabeledButton( nameButton, ox, oy, "cos-name", hudCopy( nameButton.text ), busy );
						}
						if ( sections.hp ) {
							const ratio = cosStatusRatios( record, reference ).hp ?? 1,
								protection = shieldGauge(
									next.entities.find( e => e.gid === record.gid ),
									ratio,
									next.simulationTimeMs ?? 0
								);
							texts.push( [
								41,
								cosHpText( record, reference ) +
								(protection.amount ? " (+" + protection.amount + ")" : "")
							] );
							const gauge = node( 35 );
							if ( gauge ) {
								authoredGauge( "cos-info-hp", record.gid, gauge, ox, oy, protection.health );
								if ( protection.shield > 0 ) {
									const r = authoredRect( gauge, ox, oy );
									quads.push(
										...shieldGaugeFill( [
											r[0] + r[2] * protection.start,
											r[1],
											r[2] * protection.shield,
											r[3]
										], full )
									);
								}
							}
						}
						if ( sections.rentTime ) {
							// 6A4FD0 -> 59DAA0 finds the summoner item by companion GID
							// (CSOItem auxParam2), falling back to the initial inventorySlot.
							const summoner = game?.inventory?.find( item => item.summon?.gid === record.gid ) ??
								game?.inventory?.find( item => item.slot === record.inventorySlot );
							const remaining = (summoner?.summon?.remainingSeconds ?? 0) * 1000;
							texts.push( [
								52,
								cosRentText(
									remaining,
									hudCopy( "PARAM_DAY" ),
									hudCopy( "PARAM_HOUR" ),
									hudCopy( "PARAM_MINUTE" )
								)
							] );
						}
						if ( sections.growth ) {
							const satiety = record.satiety ?? 0;
							texts.push( [ 43, cosSatietyText( satiety ) ] );
							const hgp = node( 36 );
							if ( hgp ) {
								authoredGauge(
									"cos-info-hgp",
									record.gid,
									hgp,
									ox,
									oy,
									cosStatusRatios( record, reference ).hgp ?? 1
								);
							}
							const required = record.level === undefined ? undefined : levels.get( record.level )?.[0];
							if ( record.experience && required ) {
								const [low, high] = record.experience;
								const current = BigInt( high ) << 32n | BigInt( low );
								const exp = cosExperienceText( current, BigInt( required ) );
								texts.push( [ 45, exp.text ] );
								const gauge = node( 37 );
								if ( gauge ) {
									authoredGauge(
										"cos-info-exp",
										record.gid,
										gauge,
										ox,
										oy,
										Math.min( 1, exp.ratio )
									);
								}
							}
							if ( record.level !== undefined ) texts.push( [ 65, String( record.level ) ] );
							if ( reference ) {
								// 6A4600 greys the ability values at low satiety (0xFF999999).
								const ability = petAbilities(
									cosAbilities(
										record,
										reference,
										reference.skills.map( skill => {
											const attack = hudData.tooltipSkills.get( skill )?.attack;
											return attack?.present ? attack : undefined;
										} )
									),
									publishedTraining
								);
								const values: [number, string][] = [
									[ 66, String( ability.hit ) ],
									[ 67, cosAttackText( ability.physical ) ],
									[ 68, String( ability.physicalDefence ) ],
									[ 76, String( ability.parry ) ],
									[ 77, cosAttackText( ability.magical ) ],
									[ 78, String( ability.magicalDefence ) ]
								];
								for ( const [id, value] of values ) {
									const at = node( id );
									if ( at ) {
										if ( trainingState && (id === 67 || id === 77) ) {
											const label = id === 67 ? "Physical attack" : "Magical attack";
											controls.push( {
												id: "pet-stat:" + id,
												kind: "region",
												label,
												helpText: label + ": " + value,
												rect: authoredClientRect( at, ox, oy )
											} );
										}
										authoredText(
											ability.low ? { ...at, color: COS_LOW_SATIETY } : at,
											ox,
											oy,
											value
										);
									}
								}
							}
						}
						for ( const [id, value] of texts ) {
							const at = node( id );
							if ( at ) authoredText( at, ox, oy, value );
						}
					} else if ( training && cosTab !== 0 ) {
						// Port-only wolf skill tree and gear (pet-training.ts). Every rule is
						// the server's 0x3FB1 state; this page draws it and sends F0 commands.
						const state = game?.petTraining?.gid === cosGid ? game.petTraining : undefined,
							petLevel = record?.level ?? 0;
						if ( record && petTrainingAskedRef !== record.refObjId ) {
							petTrainingAskedRef = record.refObjId;
							sendGameplay( {
								kind: "cos-training",
								gid: cosGid,
								operation: PET_TRAINING_OP.state,
								arg: 2
							} );
						}
						if ( cosTab === 1 ) {
							// The character inventory's equipment side: the model between its
							// sockets (the wolf framed from its own bounds).
							quads.push( {
								doll: { gid: cosGid, yaw: 0, fit: true },
								texture: DOLL2_TEXTURE,
								rect: [ ox + 74, oy + 18, 182, 200 ],
								uv: [ 0, 0, 1, 1 ],
								color: white,
								clip: full
							} );
							const at: readonly (readonly [number, number])[] = [
								[ ox + 32, oy + 46 ],
								[ ox + 32, oy + 120 ],
								[ ox + 266, oy + 46 ]
							];
							PET_GEAR_SLOTS.forEach( ( gear, i ) => {
								const r: UiRect = [ at[i]![0], at[i]![1], 32, 32 ],
									socket = hudData.popupArt.sockets[gear.socket]!,
									item = state?.gear[i] ?? undefined,
									icon = iconPath( item?.icon );
								paths.push( socket );
								if ( resources.has( socket ) ) rect( [ r[0] - 4, r[1] - 4, 40, 40 ], white, socket );
								if ( icon && item ) {
									image( r, icon );
									equipmentOverlay( item, r );
									itemEffects( "pet-gear:" + i, item, r );
								}
								quads.push(
									...text.quads( gear.name, [ r[0] - 12, r[1] + 38, 56, 12 ], full, white, {
										hAlign: 1
									} )
								);
								controls.push( {
									id: "pet-gear:" + i,
									label: item?.name ?? gear.name,
									...(item ? {} : { helpText: gear.name + ": drag pet gear here from the bag." }),
									rect: r,
									kind: "button",
									disabled: busy,
									rightActivate: !!item,
									draggable: !!item && !busy,
									inspect: !!item && experimental.state().saved.touchInspect
								} );
							} );
							[
								`Pet level ${petLevel}    Equipment ${
									state?.gear.filter( item => item !== null ).length ?? 0
								}/3`,
								`Skill cooldown reduction: ${state?.stats?.cooldownPercent ?? 0}%`
							].forEach( ( value, i ) =>
								quads.push(
									...text.quads(
										value,
										[ ox + 20, oy + 232 + i * 20, 290, 16 ],
										full,
										i === 0 ? gold : [ .45, .75, 1, 1 ],
										{
											hAlign: 1
										}
									)
								)
							);
						} else {
							// The character skill window's rows (native mastery bar, icons in
							// its cells, level badge, add/up/max buttons): two action rows that
							// share a cooldown each, then three passive rows of which one
							// skill is slotted.
							quads.push(
								...text.quads(
									`Skill points ${state?.points ?? 0}`,
									[ ox + 16, oy + 12, 220, 14 ],
									full,
									white
								)
							);
							button( "pet-skill-reset", "Reset", ox + 250, oy + 8, 66, busy );
							const levelUp = hudData.windows.ifskill_slot!.GDR_STMS_BTN_LEVELUP!,
								bar = nativeImage( ROOT + "interface/skill/skl_mastery_bar.ddj" ),
								badge = nativeImage( ROOT + "interface/skill/skl_level_tab.ddj" ),
								rows = state ? petRows( state ) : [];
							paths.push( bar, badge );
							rows.forEach( ( row, i ) => {
								const gx = ox + 1, gy = oy + 30 + i * 55, action = i < 2;
								if ( resources.has( bar ) ) rect( [ gx, gy, 328, 60 ], white, bar );
								const info: UiRect = [ gx + 7, gy + 8, 20, 20 ];
								const family = row[0]?.design;
								if ( family ) {
									paths.push( PET_SKILL_ATLAS );
									if ( resources.has( PET_SKILL_ATLAS ) ) {
										rect( info, white, PET_SKILL_ATLAS, petSkillIconUV( family ) );
									}
								}
								controls.push( {
									id: "pet-row-info:" + i,
									label: (row[0]?.design.family ?? "Pet skills") + " information",
									helpText: petRowHelp( state!, i, quickslotTime ),
									rect: info,
									kind: "button"
								} );
								for ( let col = row.length; col < 8; col++ ) {
									image(
										[ gx + 37 + 36 * col, gy + 3, 32, 32 ],
										nativeImage( ROOT + "interface/skill/skl_mastery_nothing.ddj" )
									);
								}
								row.forEach( ( { design, skill }, col ) => {
									const revealed = skill.live && (skill.level > 0 || petLevel >= design.unlockLevel),
										icon = revealed ?
											petSkillIcon( design ) :
											nativeImage( ROOT + "interface/skill/skl_mastery_disable.ddj" ),
										r: UiRect = [ gx + 37 + 36 * col, gy + 3, 32, 32 ],
										alpha = !revealed ?
											1 :
											skill.effectiveLevel === 0 ?
											0x80 / 0xff :
											!action && !skill.slotted ?
											0.65 :
											1;
									if ( icon ) {
										paths.push( icon );
										if ( resources.has( icon ) ) {
											rect(
												r,
												alpha < 1 ? [ 1, 1, 1, alpha ] : white,
												icon,
												revealed ? petSkillIconUV( design ) : undefined
											);
										}
									}
									if ( Math.max( skill.level, skill.effectiveLevel ) >= design.maxLevel ) {
										authoredImage(
											{
												...levelUp,
												texture: nativeImage( ROOT + "interface/skill/skl_level_max.ddj" )
											},
											r[0],
											r[1]
										);
									} else if ( skill.learnable ) {
										authoredButton(
											{
												...levelUp,
												texture: nativeImage(
													ROOT + "interface/skill/" +
														(skill.level ? "skl_button_up" : "skl_button_add") + ".ddj"
												)
											},
											r[0],
											r[1],
											"pet-skill-up:" + design.id,
											design.name,
											busy
										);
									}
									const prerequisiteMet = design.option === 1 ||
										(state!.skills.find( entry => entry.id === skill.id - 1 )?.effectiveLevel ??
												0) >=
											(petSkillDesign( design.id - 1 )?.maxLevel ?? design.maxLevel);
									controls.push( {
										id: "pet-skill:" + design.id,
										label: design.name,
										helpText: petSkillHelp(
											design,
											skill,
											petLevel,
											state!.points,
											prerequisiteMet
										),
										rect: r,
										kind: "button",
										disabled: busy || !action || !skill.live || skill.effectiveLevel === 0 ||
											(action && !!petRowCooldown( state!, i, quickslotTime )),
										selected: skill.slotted,
										draggable: skill.action && skill.live && skill.effectiveLevel > 0
									} );
									if ( skill.effectiveLevel > 0 && (action || skill.slotted) ) {
										const timer = petCooldownQuads( state!, i, quickslotTime, r, full );
										for ( const q of timer ) if ( q.texture ) paths.push( q.texture );
										quads.push( ...timer.filter( q => !q.texture || resources.has( q.texture ) ) );
									}
									const shown = skill.effectiveLevel;
									if ( shown > 0 ) {
										if ( resources.has( badge ) ) {
											rect( [ r[0] + 19, r[1] + 17, 16, 16 ], white, badge );
										}
										for ( const [n, d] of String( shown ).split( "" ).entries() ) {
											const digit = nativeImage(
												ROOT + "interface/skill/skl_lv_number_" + d + ".ddj"
											);
											paths.push( digit );
											if ( resources.has( digit ) ) {
												rect(
													[ r[0] + (shown < 10 ? 26 : 24 + n * 5), r[1] + 24, 8, 8 ],
													white,
													digit
												);
											}
										}
									}
									const stacks = petStackQuads( petSkillStack( state!, design, skill ), r, full );
									for ( const q of stacks ) if ( q.texture ) paths.push( q.texture );
									quads.push( ...stacks.filter( q => !q.texture || resources.has( q.texture ) ) );
								} );
							} );
						}
					} else if ( cosTab !== 0 ) {
						for ( const node of Object.values( page ).filter( n => n.type === "CIFCheckBox" ) ) {
							const bit = 1 << (node.id - 25),
								path = node.texture.replace( "_off", "_" + (cosDraft & bit ? "on" : "off") );
							authoredImage( node, ox, oy, path );
							controls.push( {
								id: "cos-setting:" + bit,
								label: node.name,
								rect: authoredRect( node, ox, oy ),
								kind: "button",
								selected: !!(cosDraft & bit),
								disabled: busy
							} );
						}
						for ( const [id, bit] of [ [ 20, 128 ], [ 22, 64 ] ] as const ) {
							const node = Object.values( page ).find( n => n.id === id )!,
								r = authoredRect( node, ox, oy );
							for ( let i = 0; i < 2; i++ ) {
								const selected = bit === 128 ?
										!!(cosDraft & bit) === (i === 0) :
										!!(cosDraft & bit) === (i === 1),
									path = tickBoxArt( "radio", selected );
								paths.push( path );
								if ( resources.has( path ) ) rect( [ r[0] + i * 130, r[1], 16, 16 ], white, path );
								controls.push( {
									id: "cos-radio:" + bit + ":" + i,
									label: node.name,
									rect: [ r[0] + i * 130, r[1], 130, 16 ],
									kind: "button",
									selected,
									disabled: busy
								} );
								const key = bit === 128 ?
									"UIIT_STT_COSNEWUI_PICKUP_SWITCH_" + (i ? "OFF" : "ON") :
									"UIIT_STT_COSNEWUI_PICKUPITEM_ASSORTMENT_" + (i ? "ALL" : "SELF");
								quads.push(
									...text.quads(
										hudCopy( key ),
										[ r[0] + i * 130 + 20, r[1] + 2, 110, 14 ],
										full,
										white
									)
								);
							}
						}
						for ( const node of Object.values( page ).filter( n => n.type === "CIFButton" ) ) {
							const id = node.id === 40 ? "cos-save" : "cos-reset";
							// 6A96E5..6A96FA / 6A97C3..6A97FE / 6A98CD..6A9906: button 0x28
							// (cos-save) is enabled only while draftMode != record.commandMode.
							authoredLabeledButton(
								node,
								ox,
								oy,
								id,
								hudCopy( node.text ),
								busy || (node.id === 40 && cosDraft === (record?.commandMode ?? 0))
							);
						}
					}
					if ( panel === "COS inventory" || panel === "Shop" && petBagHud.besideShop() ) {
						drawFellowOpenButton( drawFrame, frameDraw, {
							game,
							record,
							right: px + root.rect[2],
							top: py
						} );
					}
					endWindow( admission, "service:COS inventory" );
					if ( petNameDialog ) petNameDialogBox( petNameDialog );
					/*
					================
					petNameDialogBox

					6A57E0's name box (mode 0x3E8, input mode 6, UIIT_STT_COSPET_MAKENAME),
					then 6A59E0's confirm (mode 0x3E9): the name can not change later.
					================
					*/
					function petNameDialogBox( dialog: { readonly phase: "input" | "confirm"; } ) {
						const mark = beginWindow();
						if ( !flexible ) controls = drawFrame.controls = [];
						if ( !flexible ) blocks.push( full );
						if ( dialog.phase === "confirm" ) {
							simpleMessageBox( {
								title: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
								lines: [
									petNameInput,
									hudCopy( "UIIT_MSG_COSPET_NOTREVISION_NAME" ),
									hudCopy( "UIIT_MSG_COSPET_CHOOSE_NAME" )
								],
								yes: "pet-name-ok",
								no: "pet-name-cancel"
							} );
							endWindow( flexible ? mark : [ mark[0], 0, mark[2], mark[3] ], "modal:pet-name" );
							if ( !flexible ) blocks.push( full );
							return;
						}
						insertMessage( {
							mode: 6,
							prompt: hudCopy( "UIIT_STT_COSPET_MAKENAME" ),
							id: "pet-name",
							value: petNameInput,
							limit: PET_NAME_MAX,
							buttons: [ "pet-name-ok", "pet-name-cancel" ]
						} );
						endWindow( flexible ? mark : [ mark[0], 0, mark[2], mark[3] ], "modal:pet-name" );
						if ( !flexible ) blocks.push( full );
					}
				}
				const specialtyDeal = specialtyDealHud.state();
				if ( specialtyDeal ) {
					const count = specialtyDealHud.count();
					drawSpecialtyDeal( drawFrame, winDraw, {
						panel: SPECIALTY_DEAL_PANEL,
						deal: specialtyDeal,
						count,
						game,
						taxCard: window =>
							experimental.state().saved.tradeTaxCard &&
							drawGoodsReceipt( drawFrame, game, { ...specialtyDeal, count }, window ),
						scale: { ...specialtyInputs( game ), tiers: game?.tradeTiers === true },
						listOpen: specialtyCombo,
						pending: !!game?.inventoryPending,
						edit: ( node, px, py, value ) => partyEdit( node, px, py, SPECIALTY_DEAL_COUNT, value, 12 )
					} );
				}
				/*
				================
				gachaSelectWindow
				================
				*/
				function gachaSelectWindow() {
					const boxes = gachaSelectNow();
					if ( !boxes || !game ) return;
					const range = drawGachaSelectWindow( drawFrame, winDraw, {
						// Port-only, not native (v1.696 interface, #5118): use the later select layout when available.
						layout: v1696Resources.window( "ifghachaselectwnd" ) ?? gachaSelectLayout(),
						closeId: panelCloseId( "Magic Pang" ),
						boxes,
						select: gachaHud.selectState(),
						lineHeight: text.height()
					} );
					if ( range !== null ) gachaHud.setComboRange( range );
				}
				/*
				================
				gachaWindow
				================
				*/
				function gachaWindow() {
					const root = hudData?.root.GDR_GHACHA, layout = hudData?.windows.ifghacha;
					if ( !root || !layout || !game ) return;
					drawGachaWindow( drawFrame, winDraw, {
						root,
						layout,
						spin: hudData!.windows.ifspincontrol,
						blocked: hudData!.popupArt.blocked,
						closeId: panelCloseId( "Magic Pang" ),
						game,
						machine: gachaHud.frame( gachaInput() ),
						grid: gachaGrid(),
						now: view?.simulationTimeMs ?? uiNow,
						bagPage: gachaHud.bag,
						prizeName: symbol => localization.text( symbol, symbol ?? "" ),
						iconPath,
						item: nativeItem,
						itemCount
					} );
				}
				const exchangeLater = game?.exchange?.open && interfaceSkin.v1696() ?
					v1696Resources.window( "ifexchange" ) :
					null;
				const exchangePaint: ExchangePaint = {
					endWindow: ( frame, mark, owner ) => frameDraw.endWindow( frame, mark, owner ),
					windowOrigin: ( frame, spec ) => frameDraw.windowOrigin( frame, spec ),
					nativePage: ( frame, spec ) => frameDraw.nativePage( frame, spec )
				};
				drawExchangeWindow( drawFrame, exchangePaint, {
					draw: hudDraw,
					state: game?.exchange,
					entities: next.entities,
					localGid: game?.localGid,
					later: exchangeLater,
					laterRoot: exchangeLater ? v1696Resources.hud()?.layouts.ginterface?.GDR_EXCHANGE : undefined,
					root: hudData?.root.GDR_EXCHANGE,
					classicPage: hudData?.windows.ifexchange,
					goldOpen: goldDialog === "exchange",
					dismissGoldDialog: () => {
						goldDialog = false;
						focus = drawFrame.focus = null;
					},
					notes: exchangeHud.notes(),
					resetNotes: () => exchangeHud.reset(),
					hudCopy,
					v1696Copy,
					iconPath,
					itemSlots
				} );
				/*
				================
				stallWindow

				CIFStall (ginterface GDR_STALL, resinfo\ifstall.txt): the title and
				greeting with their change buttons (5, 6), the trading-state button
				(4) and line (14), and ten ifstallslot cells over the display (12).
				The owner drops bag items on empty cells and drags offers back to the
				bag while the stall is being modified; a visitor buys from an open
				stall.
				================
				*/
				function stallWindow() {
					const state = game?.stall,
						root = hudData?.root.GDR_STALL,
						page = hudData?.windows.ifstall,
						chat = hudData?.windows.ifchatmodule,
						cell = hudData?.windows.ifstallslot;
					if (
						!state || (state.phase !== "owner" && state.phase !== "visitor") || !root || !page || !chat ||
						!cell
					) {
						return;
					}
					const admission = beginWindow(),
						[px, py] = windowOrigin( "Stall", [
							Math.max( 0, (w - root.rect[2]) / 2 ),
							Math.max( 0, (h - root.rect[3]) / 2 ),
							root.rect[2],
							root.rect[3]
						] ),
						at = ( id: number ) => Object.values( page ).find( n => n.id === id )!,
						part = ( id: number ) => Object.values( cell ).find( n => n.id === id )!,
						owner = state.phase === "owner",
						keeper = next.entities.find( e => e.gid === state.owner ),
						title = owner ? state.title : keeper?.titleText ?? "",
						presentation = stallTradingPresentation( owner, state.open );
					nativeFrame( root, px, py, hudCopy( root.text ), owner ? "stall-close" : "stall-leave" );
					// 0x5A2277/0x5A23F7 replace the invalid authored icon; never request it.
					nativePage( page, px, py, [ 3, 4, 5, 6, 14, 15 ] );
					// CIFStall_OnCreate (5A2D60) adds one runtime tab, id 0x32: "Sell goods",
					// selected, com_long_tab, its rect and content insets literal there.
					// The loop stops before the "Buy goods" branch, so v1.150 shows only this.
					nativeTab(
						"stall-tab-sell",
						hudCopy( "UIIT_STT_SELL_GOODS" ),
						[ px + STALL_TAB_X, py + STALL_TAB_Y, STALL_TAB_W, STALL_TAB_H ],
						true,
						{ family: "com_long_tab", client: [ 0, 10, 0, 5 ] }
					);
					authoredImage( at( 15 ), px, py, presentation.icon );
					authoredImage( at( 14 ), px, py );
					// The chat module (3) owns separate message and input controls in the left pane.
					const box = authoredRect( at( 3 ), px, py ),
						messages = authoredRect( chat.GDR_CHAT_CHATMESSAGE!, box[0], box[1] ),
						rows = Math.max( 0, Math.floor( messages[3] / STALL_CHAT_ROW ) ),
						// Players print "name:text" in white; the stall's own state,
						// sale and network lines print in the system message gold.
						said = stallHud.messages().flatMap( entry =>
							textBoxLines(
								entry.kind === "chat" ?
									entry.line.name + ":" + entry.line.text :
									noticeText( hudCopy, {
										key: entry.line.key,
										value: 0,
										arguments: entry.line.args
									} ),
								messages[2],
								value => text.run( value ).width
							).map( value => ({ value, color: entry.kind === "chat" ? white : gold }) )
						),
						end = Math.max( 0, said.length - stallChatScroll.offset() ),
						first = Math.max( 0, end - rows ),
						padding = Math.max( 0, rows - said.length ) * STALL_CHAT_ROW;
					// CIFChatModule's constructor (545BE0) attaches resinfo\ifchatmodule.txt.
					nativePage( chat, box[0], box[1] );
					for ( const [i, line] of said.slice( first, end ).entries() ) {
						const row: UiRect = [
							messages[0],
							messages[1] + padding + i * STALL_CHAT_ROW,
							messages[2],
							STALL_CHAT_ROW
						];
						quads.push(
							...text.quads( line.value, row, messages, line.color, { overflow: "clip" } )
						);
					}
					const messageScroll = chatScrollbar(
						"stall-chat-scroll",
						authoredRect( chat.GDR_CHAT_VSCROLL!, box[0], box[1] ),
						said.length,
						rows,
						stallChatScroll.offset(),
						resources.size,
						full,
						hover,
						pressed
					);
					paths.push( ...messageScroll.paths );
					quads.push( ...messageScroll.quads );
					controls.push( ...messageScroll.controls );
					stallChatScroll.geometry( { ...messageScroll, bounds: messages } );
					partyEdit(
						chat.GDR_CHAT_INPUTBOX!,
						box[0],
						box[1],
						STALL_CHAT_TEXT,
						stallHud.chat(),
						STALL_CHAT_LIMIT
					);
					// 5A24D0 adds the owner; 751720 then adds packet visitors and the local visitor.
					const members = authoredRect( chat.GDR_CHAT_OTHERUSER!, box[0], box[1] ),
						memberIds = new Set( [ state.owner, ...state.visitors, ...(owner ? [] : [ game.localGid ]) ] ),
						memberNames = Array.from(
							memberIds,
							gid =>
								next.entities.find( entity => entity.gid === gid && entity.kind === "player" )?.name ||
								(gid === game.localGid ? next.session?.character ?? "" : "")
						).filter( name => name ),
						memberRows = Math.floor( members[3] / STALL_CHAT_ROW ),
						memberBar = authoredRect( chat.GDR_CHAT_USERVSCROLL!, box[0], box[1] ),
						memberRange = Math.max( 0, memberNames.length - memberRows );
					// 545570 appends names without the message box's explicit tail selection.
					stallMemberScroll.geometry( { range: memberRange, travel: memberBar[3], bounds: members } );
					const memberFirst = memberRange - stallMemberScroll.offset();
					for ( const [i, name] of memberNames.slice( memberFirst, memberFirst + memberRows ).entries() ) {
						const row: UiRect = [
							members[0],
							members[1] + i * STALL_CHAT_ROW,
							members[2],
							STALL_CHAT_ROW
						];
						quads.push( ...text.quads( name, row, members, white, { overflow: "clip" } ) );
					}
					const memberScroll = chatScrollbar(
						"stall-member-scroll",
						memberBar,
						memberNames.length,
						memberRows,
						stallMemberScroll.offset(),
						resources.size,
						full,
						hover,
						pressed
					);
					paths.push( ...memberScroll.paths );
					quads.push( ...memberScroll.quads );
					controls.push( ...memberScroll.controls );
					authoredText( at( 10 ), px, py, title );
					authoredText( at( 11 ), px, py, state.greeting );
					authoredText(
						at( 14 ),
						px,
						py,
						hudCopy( presentation.status )
					);
					if ( owner ) {
						authoredLabeledButton(
							at( 4 ),
							px,
							py,
							"stall-trading",
							hudCopy( presentation.toggle )
						);
						authoredButton(
							at( 5 ),
							px,
							py,
							"stall-change-title",
							hudCopy( "UIIT_STT_INSERT_STALL_NAME" ),
							state.open
						);
						authoredButton( at( 6 ), px, py, "stall-change-greeting", hudCopy( "UIIT_STT_STALL" ) );
					}
					const display = at( 12 ).rect;
					for ( let slot = 0; slot < STALL_SLOTS; slot++ ) {
						const ox = px + display[0] + STALL_CELL_INSET + (slot % 2) * STALL_CELL_PITCH_X,
							oy = py + display[1] + STALL_CELL_INSET + Math.floor( slot / 2 ) * STALL_CELL_PITCH_Y,
							offer = state.offers.find( row => row.slot === slot ),
							r = authoredRect( part( 1 ), ox, oy );
						const background = offer ? STALL_SLOT_IMAGES.occupied : STALL_SLOT_IMAGES.empty;
						paths.push( background );
						const backgroundSize = resources.size( background );
						if ( backgroundSize ) image( [ ox, oy, backgroundSize[0], backgroundSize[1] ], background );
						// CIFStallSlot (5A2FED..5A3052) is the whole cell: 0x5A14C0
						// accepts a drop anywhere on its ifstallslot.txt window and
						// 5A11C0 reads the index from it, not only the 32x32 icon.
						const cellRect: UiRect = backgroundSize ? [ ox, oy, backgroundSize[0], backgroundSize[1] ] : r;
						nativePage( cell, ox, oy, [ 2, 3, 4, 5 ] );
						const icon = offer ? iconPath( offer.item.icon ) : null;
						if ( offer && icon ) {
							image( r, icon, [ 1, 1, 1, presentation.slotAlpha ] );
							itemEffects( "stall-slot:" + slot, offer.item, r );
							itemCount( offer.item, r );
						}
						if ( offer ) {
							authoredText( part( 2 ), ox, oy, offer.item.name ?? "" );
							authoredText( part( 3 ), ox, oy, `${offer.quantity} ${hudCopy( "UIIT_STT_UNIT" )}` );
							const price = moneyPresentation( String( offer.price ) );
							authoredText(
								{ ...part( 4 ), color: price.color },
								ox,
								oy,
								`${price.text} ${hudCopy( "UIIT_STT_GOLD" )}`
							);
						}
						controls.push( {
							id: "stall-slot:" + slot,
							label: offer?.item.name ?? "Stall slot " + slot,
							rect: cellRect,
							kind: "button",
							disabled: !offer && !(owner && !state.open),
							draggable: owner && !state.open && !!offer,
							// Item slots move by click-carry: the offer lifts the way a
							// bag item does, and the bag's release removes it.
							carry: owner && !state.open && !!offer
						} );
						// GDR_STALLSLOT_MODIFY is added after the slot, so it stays
						// topmost over the cell's top-right corner.
						if ( offer ) {
							authoredButton(
								part( 5 ),
								ox,
								oy,
								"stall-modify:" + slot,
								hudCopy( "UIIT_STT_TOGGLE_STORE_PRICE_CHANGE" ),
								!presentation.canModify
							);
						}
					}
					endWindow( admission, "service:Stall" );
				}
				stallWindow();
				/*
				================
				stallNetworkV1696Window

				Port-only, not native (v1.696 interface, #5118): draw the later network layout.
				================
				*/
				function stallNetworkV1696Window( state: StallState, later: ResLayout ) {
					const network = state.network, draft = stallHud.network(), roots = stallCategories.roots();
					const large = roots?.[draft.large], medium = large?.children[draft.medium];
					const order = stallNetworkOrder( network.rows, draft, network.rows.map( stallListingLevel ) );
					const rows = order.slice( 0, STALL_NETWORK_PAGE_ROWS ).map( index => {
						const row = network.rows[index]!, price = moneyPresentation( String( row.price ) );
						return {
							index,
							number: String( network.page * STALL_NETWORK_PAGE_ROWS + index + 1 ),
							level: String( stallListingLevel( row ) || "" ),
							name: row.item.name ?? "",
							quantity: String( row.quantity ),
							price: price.text,
							color: price.color,
							selected: draft.row === index
						};
					} );
					// The window's size is its CNIFMainFrame root (stallnetwork.2dt 150, 662x561).
					const admission = beginWindow(), [, , width, height] = later.root.rect;
					const [px, py] = windowOrigin( "Stall network", [
						Math.max( 0, (w - width) / 2 ),
						Math.max( 0, (h - height) / 2 ),
						width,
						height
					] );
					blocks.push( [ px, py, width, height ] );
					const places = stallNetworkV1696.view( later ).draw( drawFrame, {
						x: px,
						y: py,
						copy: hudCopy,
						rows,
						pages: network.pages,
						gold: moneyPresentation( String( game?.progression?.gold ?? 0 ) ).text,
						searchDisabled: !medium || !stallHud.searchReady( uiNow ),
						buyDisabled: draft.row < 0 || network.buying !== null
					} );
					closeButton( px + width - 19, py + 2, "stall-net-close" );
					const combos = stallNetworkCombos( draft, roots, hudCopy );
					combos.forEach( ( combo, i ) => {
						comboBox(
							places.combos[i]!,
							"stall-net-combo:" + combo.id,
							hudCopy( STALL_V1696_COMBO_LABELS[i]! ),
							combo.value,
							combo.disabled
						);
					} );
					rows.forEach( ( row, i ) => {
						const item = network.rows[row.index]!.item, r = places.icons[i]!, icon = iconPath( item.icon );
						if ( icon ) {
							image( r, icon );
							itemEffects( "stall-net-item:" + row.index, item, r );
							itemCount( item, r );
						}
						controls.push( {
							id: "stall-net-item:" + row.index,
							label: item.name ?? "",
							rect: r,
							kind: "button"
						} );
					} );
					if ( network.pages > 0 ) {
						pageManager( places.page, 0, 0, network.page, network.pages, "stall-net-page:" );
					}
					const open = combos.findIndex( combo => combo.id === draft.combo && !combo.disabled );
					if ( open >= 0 ) {
						stallComboRange = drawComboPopupList( drawFrame, {
							anchor: places.combos[open]!,
							entries: combos[open]!.entries,
							rows: STALL_COMBO_ROWS,
							first: draft.comboFirst,
							prefix: "stall-net",
							lineHeight: text.height()
						} );
					}
					endWindow( admission, "service:Stall network" );
				}
				/*
				================
				stallNetworkWindow

				CIFStallNetwork (ginterface GDR_STALL_NETWORK, resinfo\ifstallnetwork
				.txt): the category combos (41..43) and search button (51), fifteen
				ifstallnetworkslot result rows (100..114) under the sort buttons
				(60..64), the page manager (80), the carried gold (55) and the
				purchase button (50).
				================
				*/
				function stallNetworkWindow() {
					const state = game?.stall,
						root = hudData?.root.GDR_STALL_NETWORK,
						page = hudData?.windows.ifstallnetwork,
						cell = hudData?.windows.ifstallnetworkslot;
					if ( !state?.network.open || !root || !page || !cell ) return;
					// Port-only, not native (v1.696 interface, #5118): draw the later stall network when loaded.
					const later = v1696Resources.resUiWindow( "stallnetwork" );
					if ( later ) {
						stallNetworkV1696Window( state, later );
						return;
					}
					const network = state.network,
						draft = stallHud.network(),
						roots = stallCategories.roots(),
						large = roots?.[draft.large],
						medium = large?.children[draft.medium],
						admission = beginWindow(),
						[px, py] = windowOrigin( "Stall network", [
							Math.max( 0, (w - root.rect[2]) / 2 ),
							Math.max( 0, (h - root.rect[3]) / 2 ),
							root.rect[2],
							root.rect[3]
						] ),
						at = ( id: number ) => Object.values( page ).find( n => n.id === id )!,
						part = ( id: number ) => Object.values( cell ).find( n => n.id === id )!;
					nativeFrame( root, px, py, hudCopy( root.text ), "stall-net-close" );
					const rowIds = Array.from( { length: STALL_NETWORK_PAGE_ROWS }, ( _, i ) => 100 + i );
					nativePage( page, px, py, [
						41,
						42,
						43,
						44,
						45,
						46,
						47,
						50,
						51,
						52,
						53,
						55,
						60,
						61,
						62,
						63,
						64,
						65,
						80,
						...rowIds
					] );
					for ( const id of [ 44, 45, 46, 47, 52, 53 ] ) {
						authoredText( at( id ), px, py, hudCopy( at( id ).text ) );
					}
					const combos = stallNetworkCombos( draft, roots, hudCopy );
					for ( const combo of combos ) {
						comboBox(
							authoredRect( at( combo.id ), px, py ),
							"stall-net-combo:" + combo.id,
							hudCopy( at( combo.id - 41 + 44 ).text ),
							combo.value,
							combo.disabled
						);
					}
					authoredLabeledButton(
						at( 51 ),
						px,
						py,
						"stall-net-search",
						hudCopy( at( 51 ).text ),
						!medium || !stallHud.searchReady( uiNow )
					);
					const sorts: readonly [number, StallNetworkSort][] = [
						[ 60, "number" ],
						[ 61, "name" ],
						[ 62, "quantity" ],
						[ 63, "level" ],
						[ 64, "price" ]
					];
					for ( const [id, sort] of sorts ) {
						authoredLabeledButton( at( id ), px, py, "stall-net-sort:" + sort, hudCopy( at( id ).text ) );
					}
					// The Item column head (65) is a CIFStatic with header art
					// (gil_subj_button05) created with the sort buttons in the
					// StallSearchResult section, after the Create section's result
					// tile (BG_01), so it paints over that tile like the buttons.
					nativePage( { [at( 65 ).name]: at( 65 ) }, px, py );
					const order = stallNetworkOrder( network.rows, draft, network.rows.map( stallListingLevel ) );
					for ( let i = 0; i < rowIds.length; i++ ) {
						const index = order[i], row = index === undefined ? undefined : network.rows[index];
						const [ox, oy] = authoredRect( at( rowIds[i]! ), px, py );
						nativePage( cell, ox, oy, [ 11, 12, 13, 14, 15, 16 ] );
						if ( !row || index === undefined ) continue;
						const r = authoredRect( part( 12 ), ox, oy ), icon = iconPath( row.item.icon );
						if ( icon ) {
							image( r, icon );
							itemEffects( "stall-net-item:" + index, row.item, r );
							itemCount( row.item, r );
						}
						authoredText(
							part( 11 ),
							ox,
							oy,
							String( network.page * STALL_NETWORK_PAGE_ROWS + index + 1 )
						);
						authoredText( part( 13 ), ox, oy, row.item.name ?? "" );
						authoredText( part( 14 ), ox, oy, String( row.quantity ) );
						authoredText( part( 15 ), ox, oy, String( stallListingLevel( row ) || "" ) );
						// 5AF9B0: the price grouped by thousands in UI_GetMoneyAmountColor's tier.
						const price = moneyPresentation( String( row.price ) );
						authoredText( { ...part( 16 ), color: price.color }, ox, oy, price.text );
						controls.push( {
							id: "stall-net-row:" + index,
							label: row.item.name ?? "Stall network row " + index,
							rect: authoredRect( at( rowIds[i]! ), px, py ),
							kind: "button",
							selected: draft.row === index
						} );
						// The slot over the row, so hovering the icon shows its help.
						controls.push( {
							id: "stall-net-item:" + index,
							label: row.item.name ?? "",
							rect: r,
							kind: "button"
						} );
					}
					// The page manager (80), hidden until the first result arrives
					// (5ABE6E hides it; the 0xB6F9 answer shows it at its page).
					if ( network.pages > 0 ) {
						pageManager( at( 80 ).rect, px, py, network.page, network.pages, "stall-net-page:" );
					}
					// 5A64D0: "%s %s", the carried gold grouped by thousands, then UIIT_STT_GOLD.
					authoredText(
						at( 55 ),
						px,
						py,
						`${moneyPresentation( String( game?.progression?.gold ?? 0 ) ).text} ${
							hudCopy( "UIIT_STT_GOLD" )
						}`
					);
					authoredLabeledButton(
						at( 50 ),
						px,
						py,
						"stall-net-buy",
						hudCopy( at( 50 ).text ),
						draft.row < 0 || network.buying !== null
					);
					const open = combos.find( combo => combo.id === draft.combo && !combo.disabled );
					if ( open ) {
						// The twelve visible rows CIFStallNetwork_OnCreate sets on each combo.
						stallComboRange = drawComboPopupList( drawFrame, {
							anchor: authoredRect( at( open.id ), px, py ),
							entries: open.entries,
							rows: STALL_COMBO_ROWS,
							first: draft.comboFirst,
							prefix: "stall-net",
							lineHeight: text.height()
						} );
					}
					endWindow( admission, "service:Stall network" );
				}
				stallNetworkWindow();
				/*
				================
				grantPanel

				CIFGuildGrantPower (resinfo\ifguildgrantpower.txt) at its GrantPower
				section: the column titles, five member rows with their rights
				checkboxes (ifguildgrantpowerslot), confirm and cancel. Only the
				master may change a right.
				================
				*/
				function grantPanel(
					page: AuthoredLayout,
					slot: AuthoredLayout,
					ox: number,
					oy: number,
					editable: boolean
				) {
					drawGuildGrantPanel(
						{
							frame: drawFrame,
							authoredText,
							authoredImage,
							authoredLabeledButton,
							nativePage,
							image
						},
						{
							page,
							slot,
							x: ox,
							y: oy,
							editable,
							rows: grantPowerHud.visible(),
							rowCount: GRANT_VISIBLE_ROWS,
							rights: GRANT_RIGHTS,
							copy: hudCopy
						}
					);
				}
				/*
				================
				unionPage

				CIFAllianceGuild (resinfo\ifallianceguild.txt): the leading guild and
				the union's size, the selected guild's details, the union's guilds
				(ifallianceguildslot rows of 23 px, 5FB6F0) and the three commands
				CIFAllianceGuild_RefreshButtons (5F6880) arms.
				================
				*/
				/*
				================
				friendPage

				CIFFriend (iffriend.txt, OnCreate 6054D0) and its CIFFriendSlot rows
				(iffriendslot.txt): the roster with its online mark (605880 binds
				gil_contact_on for state 0), race mark and name, the ": n / 20" count
				(600F80), and Whisper / Add / Delete. Unused rows keep the
				gil_bar02_deselect filler (604830).
				================
				*/
				function friendPage( page: AuthoredLayout, slot: AuthoredLayout, gx: number, gy: number ) {
					const result = drawFriendPage(
						{ frame: drawFrame, authoredText, authoredImage, authoredLabeledButton, nativePage, rect },
						{
							page,
							slot,
							x: gx,
							y: gy,
							rows: game?.friends?.rows ?? [],
							selected: friendSelected,
							offset: friendOffset,
							countries: hudData!.countries,
							copy: hudCopy
						}
					);
					friendSelected = result.selected;
					friendOffset = result.offset;
				}
				/*
				================
				friendDialogBox

				The add box (UIIT_MSG_FRIEND_IDINPUT, a CIFMessageBox input, 52C870)
				and the delete question (UIIT_MSG_FRIEND_IDDELET, Yes/No).
				================
				*/
				function friendDialogBox() {
					const mark = beginWindow();
					if ( !flexible ) controls = drawFrame.controls = [];
					if ( !flexible ) blocks.push( full );
					if ( friendDialog === "remove" ) {
						simpleMessageBox( {
							title: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
							lines: [ hudCopy( "UIIT_MSG_FRIEND_IDDELET" ) ],
							yes: "friend-ok",
							no: "friend-cancel"
						} );
						endWindow( flexible ? mark : [ mark[0], 0, mark[2], mark[3] ], "modal:friend" );
						if ( !flexible ) blocks.push( full );
						return;
					}
					insertMessage( {
						mode: 4,
						prompt: hudCopy( "UIIT_MSG_FRIEND_IDINPUT" ),
						id: "friend-name",
						value: friendInput,
						limit: FRIEND_NAME_LIMIT,
						buttons: [ "friend-ok", "friend-cancel" ]
					} );
					endWindow( flexible ? mark : [ mark[0], 0, mark[2], mark[3] ], "modal:friend" );
					if ( !flexible ) blocks.push( full );
				}
				/*
				================
				drawV1696GuildPanel

				Port-only, not native (v1.696 interface, #5118): the guild and
				community pages under the later skin, over the v1.150 state and
				click ids. False keeps the v1.150 window for this frame (the skin
				is off or the layouts are still loading). The note tab draws the
				later mailbox list over the v1.150 letter wire.
				================
				*/
				function drawV1696GuildPanel( name: "Guild" | "Blocking" ): boolean {
					const tab = name === "Blocking" ? V1696_BLOCK_TAB : guildTab;
					if ( !v1696Windows.enabled() || !hudData ) return false;
					const letterRows = letterHud.v1696Rows( game, tab );
					const social = game?.social, admission = beginWindow();
					guildWarHud.reconcile( social );
					const result = drawV1696Guild( drawFrame, {
						windows: v1696Windows,
						tab,
						social,
						socialMember,
						guildMemberOffset,
						guildSort,
						guildDescending,
						guildNameMode,
						countries: hudData.countries,
						grantOpen: grantPowerHud.isOpen(),
						grantRows: grantPowerHud.visible( V1696_GRANT_VISIBLE_ROWS, V1696_GRANT_VISIBLE_ROWS ),
						grantFirst: grantPowerHud.span().first,
						grantTotal: grantPowerHud.span().total,
						grantRights: GRANT_RIGHTS,
						grantEditable: guildSelf( social )?.grade === 0,
						grantCanPrevious: grantPowerHud.canScroll( -1 ),
						grantCanNext: grantPowerHud.canScroll( 1 ),
						noticeOpen: guildNoticeHud.isOpen(),
						gpHistory: social?.gpHistory,
						gpHistoryOffset,
						unionRows: unionHud.order( social?.alliances ?? [] ),
						warRows: guildWarHud.order( social?.wars ?? [] ),
						warMembers: guildWarHud.members( social?.guild?.members ?? [] ),
						warState: guildWarHud.state(),
						friends: game?.friends,
						friendOffset,
						friendSelected,
						blockTab: blockList.state().tab,
						blockOffset: blockList.state().offset,
						blockSelected: blockList.state().selected,
						blockedWhisper: game?.chat?.blocked ?? [],
						blockedAll: blockList.state().own,
						blockPending: !!game?.chat?.blockPending,
						blockError: game?.chat?.blockError ?? null,
						letterRows,
						letterSelected: letterHud.selected(),
						letterOffset: letterHud.offset(),
						letterLimit: LETTER_MAILBOX_LIMIT,
						copy: v1696Copy
					} );
					if ( !result.drawn || !result.rect ) {
						// Nothing drew: drop the admitted common paths before v1.150 admits its own.
						drawFrame.paths.length = admission[3];
						return false;
					}
					guildMemberOffset = result.guildMemberOffset;
					gpHistoryOffset = result.gpHistoryOffset;
					gpHistoryRange = result.gpHistoryRange;
					friendOffset = result.friendOffset;
					friendSelected = result.friendSelected;
					blockList.sync( result );
					if ( tab === V1696_NOTE_TAB ) letterHud.syncOffset( result.letterOffset );
					const r = result.rect;
					closeButton( r[0] + r[2] - 19, r[1] + 2, panelCloseId( name ) );
					// The read and write windows stay v1.150's popups over the later list.
					if ( tab === V1696_NOTE_TAB ) letterHud.childWindow( drawFrame, { partyEdit }, hudData );
					endWindow( admission );
					if ( name === "Guild" && friendDialog ) friendDialogBox();
					if ( tab === V1696_NOTE_TAB && letterHud.deleting() ) {
						letterHud.dialogBox( drawFrame );
						controls = drawFrame.controls;
					}
					if ( name === "Guild" ) guildIntroduceWindow();
					return true;
				}
				/*
				================
				guildIntroduceWindow

				The About Guild editor (v1.696, #3917): the later client's
				guild_intro window over the guild panel. Its edit (1215)
				is a CNIFEdit the layout renderer only frames, so the
				draft, its wrapped lines and the caret draw here, on the
				same text-control contract as the notice board
				(partyEdit). Confirm sends the port's edit (0x7FD8); the
				standing text returns on 0x3FD9, the answer on 0x3FD8.
				================
				*/
				function guildIntroduceWindow() {
					guildIntroduceOpen = drawGuildIntroduce(
						{ frame: drawFrame, closeButton, rect, copy: hudCopy },
						{
							windows: v1696Windows,
							open: guildIntroduceOpen,
							hasGuild: !!game?.social?.guild,
							draft: guildIntroduceDraft,
							selection,
							focused: focus === "guild-introduce-text",
							caretVisible
						}
					);
				}
				/*
				================
				unionPage
				================
				*/
				function unionPage( page: AuthoredLayout, slot: AuthoredLayout, gx: number, gy: number ) {
					const social = game?.social;
					drawUnionPage(
						{
							frame: drawFrame,
							authoredText,
							authoredImage,
							authoredLabeledButton,
							nativePage
						},
						{
							page,
							slot,
							x: gx,
							y: gy,
							social,
							socialMember,
							countries: hudData!.countries,
							rows: unionHud.order( social?.alliances ?? [] ),
							copy: hudCopy
						}
					);
				}
				/*
				================
				guildWarPage

				600120's hostile guild list and the authored war-score page share
				selection. Unknown enemy details remain native unknown labels.
				================
				*/
				function guildWarPage( scores: boolean, gx: number, gy: number ) {
					const page = hudData?.windows[scores ? "ifguildwar" : "ifhostileguild"];
					if ( !page ) return;
					guildWarHud.reconcile( game?.social );
					const state = guildWarHud.state(), social = game?.social;
					drawWarPage(
						{
							frame: drawFrame,
							authoredText,
							authoredImage,
							authoredLabeledButton,
							nativePage,
							authoredClientRect
						},
						{
							scores,
							x: gx,
							y: gy,
							page,
							slot: scores ? undefined : hudData?.windows.ifhostileguildslot,
							selected: state.selected,
							offset: state.offset,
							contributionOffset: state.contributionOffset,
							rows: guildWarHud.order( social?.wars ?? [] ),
							// The hostile list shows no ranking: the score page's own
							// work is skipped there (it was behind the old early return).
							members: scores ? guildWarHud.members( social?.guild?.members ?? [] ) : [],
							master: guildSelf( social )?.grade === 0,
							scoreLimits: scores ? warScoreLimits() : [],
							unlimited: WAR_UNLIMITED,
							copy: hudCopy
						}
					);
				}
				if ( (panel === "Guild" || panel === "Guild tools") && hudData ) {
					/*
					================
					appendCompactGuild

					The compact community page reflows controls before text layout. Glyph
					metrics stay native; the desktop resource layouts below are untouched.
					Existing action IDs retain the social, grant and war state owners.
					================
					*/
					function appendCompactGuild() {
						if ( !hudData ) return;
						const NATIVE_WIDTH = 477, ROW_HEIGHT = 23, LINE_HEIGHT = 18, TAB_HEIGHT = 24;
						const width = Math.min( w, NATIVE_WIDTH ),
							columns = width < NATIVE_WIDTH ? 3 : 6,
							height = Math.min( h, columns === 3 ? 443 : 375 ),
							x = Math.floor( (w - width) / 2 ),
							y = Math.floor( (h - height) / 2 ),
							left = x + 12,
							inner = width - 24,
							top = y + 39 + (6 / columns) * TAB_HEIGHT + 4,
							bottom = y + height - 10,
							root = hudData.root.GDR_COMMUNITY!,
							page = hudData.windows.ifguild!,
							social = game?.social,
							guild = social?.guild,
							self = guildSelf( social );
						image( [ x + 6, y + 28, width - 12, height - 34 ], at( page, 1 ).texture );
						nativeFrame(
							{ ...root, rect: [ 0, 0, width, height ] },
							x,
							y,
							hudCopy( root.text ),
							panelCloseId( "Guild" )
						);
						/*
						================
						put

						Clip/ellipsize within the new cell before glyph quads are generated.
						================
						*/
						function put(
							value: string,
							r: UiRect,
							color: readonly [number, number, number, number] = white
						) {
							const cell: UiRect = [
								Math.floor( r[0] ),
								Math.floor( r[1] ),
								Math.floor( r[2] ),
								Math.floor( r[3] )
							];
							quads.push(
								...text.quads( value, cell, cell, color, { overflow: "ellipsis", vAlign: 1 } )
							);
						}
						/*
						================
						at
						================
						*/
						function at( layout: AuthoredLayout, id: number ) {
							return Object.values( layout ).find( node => node.id === id )!;
						}
						/*
						================
						command
						================
						*/
						function command( node: AuthoredControl, r: UiRect, action: string, disabled = false ) {
							const caption = action === "guild-sort:123" ? "Rank" : hudCopy( node.text );
							authoredButton( { ...node, rect: r }, 0, 0, action, caption, disabled );
							put( caption, [ r[0] + 4, r[1], r[2] - 8, r[3] ] );
						}
						/*
						================
						field
						================
						*/
						function field( layout: AuthoredLayout, id: number, value: string, r: UiRect ) {
							put( hudCopy( at( layout, id ).text ) + " " + value, r );
						}
						/*
						================
						memberRow
						================
						*/
						function memberRow( id: string, label: string, r: UiRect, selected: boolean ) {
							image( r, nativeImage( ROOT + "interface/guild/gil_bar02_deselect.ddj" ) );
							if ( selected ) rect( r, [ .25, .3, .35, .6 ] );
							controls.push( { id, label, rect: r, kind: "button", selected } );
						}
						[
							"UIIT_STT_GUILD_INFO",
							"UIIT_CTL_GUILD_RESPECT",
							"UIIT_CTL_WARSIT_WARSITUATION",
							"UIIT_CTL_FRIEND",
							"UIIT_STT_BLOCKMAN_BLOCK",
							"UIIT_STT_LETTER"
						].forEach( ( key, i ) =>
							nativeTab(
								"guild-tab:" + i,
								hudCopy( key ),
								[
									left + (i % columns) * (inner / columns),
									y + 39 + Math.floor( i / columns ) * TAB_HEIGHT,
									inner / columns - 2,
									TAB_HEIGHT
								],
								guildTab === i,
								{
									family: "com_long_tab",
									client: [ 6, 5, 6, 0 ],
									disabled: ![ 0, 1, 2, 3, 4, 5 ].includes( i )
								}
							)
						);
						if ( guildTab === 0 ) {
							socialPage = drawCompactGuildTab(
								{
									put,
									field,
									command,
									memberRow,
									button,
									image,
									authoredImage,
									at,
									noticePanel: guildNoticePanel,
									controls
								},
								{
									columns,
									left,
									top,
									inner,
									bottom,
									lineHeight: LINE_HEIGHT,
									rowHeight: ROW_HEIGHT,
									page,
									grantPage: hudData.windows.ifguildgrantpower,
									grantSlot: hudData.windows.ifguildgrantpowerslot,
									memberSlot: hudData.windows.ifguildmemberslot,
									countries: hudData.countries,
									guild,
									self,
									socialMember,
									sort: guildSort,
									descending: guildDescending,
									nameMode: guildNameMode,
									socialPage,
									noticeOpen: guildNoticeHud.isOpen(),
									grantOpen: grantPowerHud.isOpen(),
									grantRights: GRANT_RIGHTS,
									grantRows: capacity => grantPowerHud.visible( capacity ),
									grantCanScroll: delta => grantPowerHud.canScroll( delta ),
									authorityButton: GUILD_AUTHORITY_BUTTON,
									authorityLabel,
									copy: hudCopy
								}
							);
							return;
						}
						if ( guildTab === 3 ) {
							// The Friends page reflowed: the same rows, in the same order
							// (friendNameOrder), marks and actions.
							const result = drawCompactFriends(
								{
									put,
									memberRow,
									button,
									image,
									region: ( id, label, rect ) => controls.push( { id, label, rect, kind: "button" } )
								},
								{
									left,
									top,
									inner,
									bottom,
									rows: game?.friends?.rows ?? [],
									selected: friendSelected,
									offset: friendOffset,
									lineHeight: LINE_HEIGHT,
									rowHeight: ROW_HEIGHT,
									copy: hudCopy
								}
							);
							friendSelected = result.selected;
							friendOffset = result.offset;
							return;
						}
						if ( guildTab === 5 ) {
							letterHud.compactGuild( drawFrame, { partyEdit }, hudData, {
								put,
								memberRow,
								button,
								image,
								left,
								top,
								inner,
								bottom,
								LINE_HEIGHT,
								ROW_HEIGHT
							} );
							return;
						}
						const contentTop = top + 30;
						if ( guildTab === 1 ) {
							[ "UIIT_STT_GUILD_RESPECT_ALLY", "UIIT_STT_GUILD_RESPECT_WAR" ].forEach( ( key, i ) =>
								button(
									"war-relation:" + i,
									hudCopy( key ),
									left + i * (inner / 2),
									top,
									inner / 2 - 2,
									false,
									guildWarHud.state().relation === i
								)
							);
						}
						if ( guildTab === 1 && guildWarHud.state().relation === 0 ) {
							const alliance = hudData.windows.ifallianceguild;
							if ( !alliance ) return;
							const leader = allianceLeader( social ),
								selected = social?.alliances?.find( row => row.id === socialMember ),
								armed = allianceButtons( social ),
								rows = unionHud.order( social?.alliances ?? [] ),
								half = Math.floor( inner / 2 ),
								listX = left + half,
								count = Math.max( 1, Math.floor( (bottom - contentTop - 54) / ROW_HEIGHT ) );
							[
								[ 22, leader?.name ?? "" ],
								[ 23, leader?.master ?? "" ],
								[ 24, allianceGuildCountText( rows.length ) ],
								[ 43, selected?.name ?? "" ],
								[ 64, selected ? String( selected.level ) : "" ],
								[ 44, selected?.master ?? "" ],
								[ 45, selected ? allianceMemberCountText( selected.flags, selected.level ) : "" ]
							].forEach( ( [id, value], i ) =>
								field( alliance, Number( id ), String( value ), [
									left,
									contentTop + i * 28,
									half - 6,
									24
								] )
							);
							command( at( alliance, 63 ), [ listX, contentTop, half * .7 - 2, 24 ], "union-sort:name" );
							command(
								at( alliance, 64 ),
								[ listX + half * .7, contentTop, half * .3 - 2, 24 ],
								"union-sort:level"
							);
							rows.slice( 0, count ).forEach( ( row, i ) => {
								const ry = contentTop + 26 + i * ROW_HEIGHT;
								memberRow(
									"social-member:" + row.id,
									row.name,
									[ listX, ry, half, ROW_HEIGHT ],
									row.id === socialMember
								);
								put( row.name, [ listX + 3, ry, half * .7 - 6, ROW_HEIGHT ] );
								put( String( row.level ), [ listX + half * .7, ry, half * .3, ROW_HEIGHT ] );
							} );
							[ [ 81, "guild-union-invite", armed.invite ], [ 82, "guild-union-exit", armed.exit ], [
								83,
								"guild-union-expel",
								armed.expel
							] ].forEach( ( [id, action, allowed], i ) =>
								command(
									at( alliance, Number( id ) ),
									[ left + i * (inner / 3), bottom - 24, inner / 3 - 2, 24 ],
									String( action ),
									!allowed
								)
							);
							return;
						}
						const scores = guildTab === 2, war = hudData.windows[scores ? "ifguildwar" : "ifhostileguild"];
						if ( !war ) return;
						guildWarHud.reconcile( social );
						const state = guildWarHud.state(),
							rows = guildWarHud.order( social?.wars ?? [] ),
							selected = rows.find( row => row.id === state.selected ),
							count = scores ? 6 : 9,
							first = Math.min( state.offset, Math.max( 0, rows.length - count ) ),
							half = Math.floor( inner / 2 ),
							listWidth = half - 20,
							listY = scores ? top + 26 : contentTop + 26,
							pitch = Math.min( ROW_HEIGHT, Math.floor( (bottom - listY - (scores ? 98 : 28)) / count ) );
						command(
							at( war, scores ? 30 : 33 ),
							[ left, listY - 26, listWidth, 24 ],
							scores ? "war-sort" : "war-sort:33"
						);
						if ( !scores ) command( at( war, 34 ), [ left + half, listY - 26, half, 24 ], "war-sort:34" );
						rows.slice( first, first + count ).forEach( ( row, i ) => {
							const r: UiRect = [ left, listY + i * pitch, listWidth, pitch ];
							memberRow( "war-select:" + row.id, row.name, r, row.id === state.selected );
							put( row.name, [ r[0] + 3, r[1], r[2] - 6, r[3] ] );
						} );
						// Thumb travel is shared with the existing event owner (93 / 159 / 24).
						const scroll = chatScrollbar(
							"war-scroll",
							[ left + listWidth, listY + 16, 16, scores ? 93 : 159 ],
							rows.length,
							count,
							Math.max( 0, rows.length - count - first ),
							resources.size,
							full,
							hover,
							pressed
						);
						paths.push( ...scroll.paths );
						quads.push( ...scroll.quads );
						controls.push( ...scroll.controls );
						if ( !scores ) {
							put( selected?.name ?? hudCopy( at( war, 22 ).text ), [ left + half, listY, half, 24 ] );
							if ( selected ) {
								for ( const [i, id] of [ 20, 21 ].entries() ) {
									put( hudCopy( "UIIT_CTL_GUILD_DONOTKNOW" ), [
										left + half,
										listY + 26 + i * 24,
										half,
										24
									] );
								}
							}
							command(
								at( war, 51 ),
								[ left, bottom - 24, half - 2, 24 ],
								"war-declare",
								self?.grade !== 0
							);
							command(
								at( war, 52 ),
								[ left + half, bottom - 24, half - 2, 24 ],
								"war-surrender",
								self?.grade !== 0 || !selected || !!selected.ending
							);
							return;
						}
						const values = selected ?
							[
								selected.name,
								String( selected.localScore ),
								String( selected.enemyScore ),
								selected.type === 0 ?
									hudCopy( "UIIT_CTL_GUILDWAR_UNLIMITED" ) :
									String( warScoreLimits()[selected.type] ?? 0 ),
								selected.word38.toLocaleString( "en-US" ) + " " + hudCopy( "UIIT_STT_GOLD" ),
								selected.word3c === WAR_UNLIMITED ?
									hudCopy( "UIIT_CTL_GUILDWAR_UNLIMITED" ) :
									[
										Math.trunc( (selected.word3c | 0) / 3600 ),
										Math.trunc( ((selected.word3c | 0) % 3600) / 60 ),
										(selected.word3c | 0) % 60
									].map( n => String( n ).padStart( 2, "0" ) ).join( " : " )
							] :
							[];
						[ 91, 92, 93, 100, 101, 102 ].forEach( ( id, i ) =>
							field( war, id, values[i] ?? "", [ left + half, top + i * 24, half, 24 ] )
						);
						const memberY = bottom - 3 * ROW_HEIGHT,
							memberWidths = [ inner * .45, inner * .2, inner * .35 ],
							memberLeft = [ 0, inner * .45, inner * .65 ],
							members = guildWarHud.members( guild?.members ?? [] );
						[ 60, 61, 62 ].forEach( ( id, i ) =>
							command( at( war, id ), [
								left + memberLeft[i]!,
								memberY - 24,
								memberWidths[i]! - (i === 2 ? 18 : 2),
								24
							], "war-contribution-sort:" + id )
						);
						members.slice( state.contributionOffset, state.contributionOffset + 3 ).forEach( ( row, i ) =>
							[ row.name, String( row.rank ), String( row.warScore ?? 0 ) ].forEach( ( value, column ) =>
								put( value, [
									left + memberLeft[column]!,
									memberY + i * ROW_HEIGHT,
									memberWidths[column]! - (column === 2 ? 18 : 2),
									ROW_HEIGHT
								] )
							)
						);
						const memberScroll = chatScrollbar(
							"war-members",
							[ left + inner - 16, memberY + 16, 16, 24 ],
							members.length,
							3,
							Math.max( 0, members.length - 3 - state.contributionOffset ),
							resources.size,
							full,
							hover,
							pressed
						);
						paths.push( ...memberScroll.paths );
						quads.push( ...memberScroll.quads );
						controls.push( ...memberScroll.controls );
					}
					compactGuildShown = !!compact && (w < 477 || h < 393);
					if ( compactGuildShown ) {
						const admission = beginWindow();
						appendCompactGuild();
						endWindow( admission, "compact-guild" );
						if ( friendDialog ) friendDialogBox();
						if ( letterHud.deleting() ) {
							letterHud.dialogBox( drawFrame );
							controls = drawFrame.controls;
						}
					} else if ( !drawV1696GuildPanel( "Guild" ) ) {
						const admission = beginWindow(),
							root = hudData.root.GDR_COMMUNITY!,
							[px, py] = windowOrigin( "Guild", [
								Math.max( 0, (w - 477) / 2 ),
								Math.max( 0, (h - 393) / 2 ),
								root.rect[2],
								root.rect[3]
							] ),
							page = hudData.windows.ifguild!,
							gx = px + 13,
							gy = py + 61,
							guild = game?.social?.guild;
						nativeFrame( root, px, py, hudCopy( root.text ), panelCloseId( "Guild" ) );
						[
							"UIIT_STT_GUILD_INFO",
							"UIIT_CTL_GUILD_RESPECT",
							"UIIT_CTL_WARSIT_WARSITUATION",
							"UIIT_CTL_FRIEND",
							"UIIT_STT_BLOCKMAN_BLOCK",
							"UIIT_STT_LETTER"
						].forEach( ( key, i ) =>
							nativeTab(
								"guild-tab:" + i,
								hudCopy( key ),
								[ px + 15 + i * 75, py + 39, 72, 24 ],
								guildTab === i,
								// 5DFCF0: community tab content starts five pixels down.
								{
									family: "com_long_tab",
									client: [ 6, 5, 6, 0 ],
									disabled: ![ 0, 1, 2, 3, 4, 5 ].includes( i )
								}
							)
						);
						authoredChrome(
							{ ...hudData.windows.ifcommunity!.GDR_COMMUNITY_GUILD!, type: "CIFFrame" },
							px,
							py
						);
						if (
							guildTab === 1 && hudData.windows.ifallianceguild && hudData.windows.ifallianceguildslot
						) {
							const relations = hudData.windows.ifguildrelations!;
							nativePage( relations, gx, gy, [ 9, 10 ] );
							for (
								const [i, symbol] of [ "UIIT_STT_GUILD_RESPECT_ALLY", "UIIT_STT_GUILD_RESPECT_WAR" ]
									.entries()
							) {
								const selected = guildWarHud.state().relation === i;
								const r: UiRect = [ gx + 12 + i * 76, gy + 5, 76, 28 ];
								image(
									r,
									nativeImageState(
										ROOT + "interface/guild/gil_subj_tab.ddj",
										selected ? "_on" : "_off"
									)
								);
								quads.push(
									...text.quads( hudCopy( symbol ), [ r[0], r[1] + 8, r[2], 14 ], full, white, {
										hAlign: 1
									} )
								);
								controls.push( {
									id: "war-relation:" + i,
									label: hudCopy( symbol ),
									rect: r,
									kind: "button",
									selected
								} );
							}
							if ( guildWarHud.state().relation === 0 ) {
								unionPage(
									hudData.windows.ifallianceguild,
									hudData.windows.ifallianceguildslot,
									gx + 6,
									gy + 29
								);
							} else guildWarPage( false, gx + 6, gy + 29 );
						} else if ( guildTab === 2 ) {
							nativePage( hudData.windows.ifwarstate!, gx, gy );
							guildWarPage( true, gx + 6, gy + 29 );
						} else if ( guildTab === 3 && hudData.windows.iffriend && hudData.windows.iffriendslot ) {
							friendPage( hudData.windows.iffriend, hudData.windows.iffriendslot, gx, gy );
						} else if ( guildTab === 5 && hudData.windows.ifletter && hudData.windows.ifletterslot ) {
							letterHud.page(
								drawFrame,
								{ partyEdit },
								hudData,
								hudData.windows.ifletter,
								hudData.windows.ifletterslot,
								gx,
								gy
							);
						} else {
							// 5EA9D0 creates Create before the subsequent resource sections. Their
							// insertion lists reverse within a section, not across constructor calls.
							for ( const id of [ 1, 2, 3 ] ) {
								authoredChrome( Object.values( page ).find( n => n.id === id )!, gx, gy );
							}
							nativePage( page, gx, gy, [
								1,
								2,
								3,
								34,
								104,
								...(guildNoticeHud.isOpen() ?
									[ 80, 81, 82, 101, 102, 103, 105, 106, 120, 121, 122, 123, 124, 125, 126 ] :
									[])
							] );
							/*
						================
						at
						================
						*/
							const at = ( id: number ) => Object.values( page ).find( n => n.id === id )!;
							// Inference: the localized leader caption must stop before its race icon.
							const leaderLabel = at( 34 ), leaderIcon = at( 40 );
							authoredText(
								{
									...leaderLabel,
									rect: [
										leaderLabel.rect[0],
										leaderLabel.rect[1],
										leaderIcon.rect[0] - leaderLabel.rect[0] - 2,
										leaderLabel.rect[3]
									]
								},
								gx,
								gy,
								hudCopy( leaderLabel.text ),
								true
							);
							const notice = at( 61 ),
								noticePath = nativeImage( ROOT + "interface/guild/gil_windo02_off.ddj" );
							authoredImage( notice, gx, gy, noticePath );
							authoredText( at( 63 ), gx, gy, hudCopy( at( 63 ).text ) );
							for (
								const id of grantPowerHud.isOpen() || guildNoticeHud.isOpen() ?
									[] :
									[ 121, 122, 123, 124, 126 ]
							) {
								const node = at( id ),
									caption = hudCopy(
										id === 121 ?
											[
												"UIIT_STT_GUILDSMAN",
												"UIIT_STT_TITLE",
												"UIIT_STT_GUILD_POSITION"
											][guildNameMode]! :
											columnHeadKey( node.text )
									);
								authoredLabeledButton( node, gx, gy, "guild-sort:" + id, caption );
							}
							// 5E8850 creates empty 312x24 rows until six exist. Those native row
							// textures are the backing; a bare scroll-manager rectangle is transparent.
							for ( let i = 0; !grantPowerHud.isOpen() && !guildNoticeHud.isOpen() && i < 6; i++ ) {
								const path = nativeImage( ROOT + "interface/guild/gil_bar02_deselect.ddj" );
								paths.push( path );
								if ( resources.has( path ) ) {
									rect( [ gx + 17, gy + 163 + i * 23, 312, 24 ], white, path );
								}
							}
							if ( !guild ) authoredText( at( 38 ), gx, gy, hudCopy( "UIIT_STT_NO_GUILD" ) );
							if ( guild ) {
								controls.push( {
									id: "guild-notice-read",
									label: guild.subject,
									rect: [
										gx + notice.rect[0],
										gy + notice.rect[1],
										notice.rect[2] - 28,
										notice.rect[3]
									],
									kind: "button",
									disabled: !guild.contents
								} );
								const leader = guild.members.find( m => m.grade === 0 ),
									self = guildSelf( game?.social );
								for (
									const [id, value] of [
										[ 38, guild.name ],
										[ 39, String( guild.level ) ],
										[ 41, leader?.name ?? "" ],
										[ 42, guildMemberCountText( guild.members.length, guild.level ) ],
										[ 44, String( guild.gp ) ]
									] as const
								) authoredText( { ...at( id ), ...(id === 39 ? { color: gold } : {}) }, gx, gy, value );
								authoredText(
									{ ...notice, client: [ 70, 7, 0, 0 ] },
									gx,
									gy,
									guild.subject || hudCopy( "UIIT_MSG_GUILD_COMMON_NOTEXIST" )
								);
								const rows = [ ...guild.members ].sort( ( a, b ) =>
										(guildSort === 122 ?
											a.level - b.level :
											guildSort === 123 ?
											a.grade - b.grade :
											guildSort === 124 ?
											a.donated - b.donated :
											a.name.localeCompare( b.name )) * (guildDescending ? -1 : 1)
									),
									s = at( 82 ),
									slot = hudData.windows.ifguildmemberslot!;
								guildMemberOffset = Math.max(
									0,
									Math.min(
										Math.max( 0, rows.length - GUILD_MEMBER_VISIBLE_ROWS ),
										guildMemberOffset
									)
								);
								const first = Math.round( guildMemberOffset );
								// Register the empty region first so member/authority controls win hits.
								controls.push( {
									id: "guild-list",
									label: hudCopy( "UIIT_STT_GUILD_INFO" ),
									rect: authoredRect( s, gx, gy ),
									kind: "region"
								} );
								if ( guildNoticeHud.isOpen() ) guildNoticePanel( gx + 6, gy + 138 );
								else if (
									grantPowerHud.isOpen() && hudData.windows.ifguildgrantpower &&
									hudData.windows.ifguildgrantpowerslot
								) {
									grantPanel(
										hudData.windows.ifguildgrantpower,
										hudData.windows.ifguildgrantpowerslot,
										// ifguild/GrantPower control 150 is a separately created
										// child, deliberately absent from the base page decoder.
										gx + 14,
										gy + 138,
										self?.grade === 0
									);
								} else {
									// The scroll manager's vertical scroll sits at its right edge,
									// between 16-pixel arrows, as the Friends list's (iffriend id 30).
									const scroll = chatScrollbar(
										"guild-member",
										[
											gx + s.rect[0] + s.rect[2] - 16,
											gy + s.rect[1] + 16,
											16,
											GUILD_MEMBER_SCROLL_TRACK
										],
										Math.max( GUILD_MEMBER_VISIBLE_ROWS, rows.length ),
										GUILD_MEMBER_VISIBLE_ROWS,
										Math.max( 0, rows.length - GUILD_MEMBER_VISIBLE_ROWS ) - guildMemberOffset,
										resources.size,
										full,
										hover,
										pressed
									);
									paths.push( ...scroll.paths );
									quads.push( ...scroll.quads );
									controls.push( ...scroll.controls );
									rows.slice( first, first + GUILD_MEMBER_VISIBLE_ROWS ).forEach( ( row, i ) => {
										const ox = gx + s.rect[0], oy = gy + s.rect[1] + i * 23;
										if ( row.id === socialMember ) {
											image(
												[ ox, oy, 312, 24 ],
												nativeImage( ROOT + "interface/guild/gil_bar02_select.ddj" )
											);
										}
										nativePage( slot, ox, oy, [ 9, 10 ] );
										const roleSymbol = ({
											1: "COMMANDER",
											2: "SUBCOMMANDER",
											4: "BATTLEMANAGER",
											8: "PRODUCTMANAGER",
											16: "TRAINERMANAGER",
											32: "ENGINEER"
										} as Record<number, string>)[row.role];
										const memberCaption = guildNameMode === 0 ?
											row.name :
											guildNameMode === 1 ?
											row.grant :
											roleSymbol ?
											hudCopy( "UIIT_STT_FORT_GUILD_" + roleSymbol ) :
											"";
										// Control 13 is the grade column: the rank of the grade
										// byte, never the grant name (0x5F2ED0). All four texts
										// take the row's native colour for its grade/state.
										const rankSymbol = guildRankSymbol( row.grade ),
											rowColor = guildMemberTextColor( row.grade, row.offline );
										for (
											const [id, value] of [ [ 11, memberCaption ], [ 12, String( row.level ) ], [
												13,
												rankSymbol ? hudCopy( rankSymbol ) : ""
											], [ 14, String( row.donated ) ] ] as const
										) {
											authoredText(
												{ ...Object.values( slot ).find( n => n.id === id )!, color: rowColor },
												ox,
												oy,
												value
											);
										}
										const online = Object.values( slot ).find( n => n.id === 9 )!;
										authoredImage(
											online,
											ox,
											oy,
											online.texture.replace( "_off", row.offline ? "_off" : "_on" )
										);
										const race = Object.values( slot ).find( n => n.id === 10 )!;
										authoredImage(
											race,
											ox,
											oy,
											race.texture.replace(
												"china",
												hudData.countries[row.model] === 1 ? "europe" : "china"
											)
										);
										controls.push( {
											id: "social-member:" + row.id,
											label: row.name,
											rect: [ ox, oy, 312, 23 ],
											kind: "button",
											selected: row.id === socialMember
										} );
									} );
								}
								// 5E3090 mode 3 hides the command section beneath the panel.
								if ( !grantPowerHud.isOpen() ) {
									for (
										const [id, action] of [
											[ 101, "guild-invite" ],
											[ 102, "guild-dialog:authority" ],
											[ 103, "guild-kick" ],
											[ 105, "guild-dialog:title" ],
											[ 106, "guild-dialog:role" ],
											[ 45, "guild-dialog:donate" ],
											[ 62, "guild-dialog:notice" ]
										] as const
									) {
										if ( guildNoticeHud.isOpen() && id !== 45 && id !== 62 ) continue;
										const node = id === 105 ?
											{ ...at( id ), rect: [ 353, 223, 0, 0 ] as UiRect } :
											id === GUILD_AUTHORITY_BUTTON ?
											{ ...at( id ), text: authorityLabel( self?.grade === 0 ) } :
											at( id );
										const allowed = id === 45 ?
											!!self :
											id === 101 ?
											!!(self?.permissions! & 1) :
											id === 103 ?
											!!(self?.permissions! & 2) :
											id === 62 ?
											!!(self?.permissions! & 16) :
											id === 102 ?
											true :
											self?.grade === 0 && (id !== 105 || guild.level >= 4);
										authoredLabeledButton( node, gx, gy, action, hudCopy( node.text ), !allowed );
									}
								}
							}
						}
						endWindow( admission );
						if ( friendDialog ) friendDialogBox();
						if ( letterHud.deleting() ) {
							letterHud.dialogBox( drawFrame );
							controls = drawFrame.controls;
						}
					}
				}
				if ( panel === "Magic Pang" ) {
					// The v1.696 machine opens on its select window (0xA73200) and
					// shows the grid only after Start.
					if ( game?.gacha?.pool && gachaHud.selectState().open ) gachaSelectWindow();
					else gachaWindow();
				}
				if ( panel === "Chat" ) {
					const admission = beginWindow();
					const px = Math.max( 12, (w - 380) / 2 ), py = Math.max( 150, (h - 440) / 2 );
					windowBox( panel, px, py, 380, 420, frameDraw.portWindowTile() );
					closeButton( px + 354, py + 10, panelCloseId( "Chat" ) );
					if ( panel === "Chat" ) {
						const labels = chatPanelLabels( hudCopy );
						CHAT_PANEL_CHANNELS.forEach( ( [id, name], i ) =>
							button(
								"chat-channel:" + id,
								hudCopy( name ),
								px + 20 + i * 68,
								py + 42,
								64,
								false,
								chatChannel === id
							)
						);
						const history = game?.chat?.lines.filter( line =>
							line.channel === chatChannel ||
							(chatChannel === 1 && (line.channel === 3 || line.channel === 6))
						) ?? [];
						const page = chatHud.state().chatPage;
						chatHud.state().chatPage = Math.min( page, Math.max( 0, Math.ceil( history.length / 7 ) - 1 ) );
						const end = history.length - chatHud.state().chatPage * 7,
							visible = history.slice( Math.max( 0, end - 7 ), end );
						visible.forEach( ( line, i ) => {
							const sender = line.name || next.entities.find( e => e.gid === line.gid )?.name ||
								hudCopy( "UIIT_PORT_CHAT_PANEL_UNKNOWN_SPEAKER" );
							const speaker = line.outgoing && line.channel === 2 ?
								tooltipFormat( hudCopy( "UIIT_PORT_CHAT_PANEL_TO" ), sender ) + ": " :
								sender + ": ";
							label(
								speaker + chatLinkSpans( line.text, line.links, chatLinksOn() ).text,
								px + 22,
								py + 78 + i * 22,
								white,
								[ px + 20, py + 76, 340, 205 ]
							);
						} );
						if ( history.length > 7 ) {
							button( "chat-older", labels.older, px + 22, py + 244, 160, end <= 7 );
							button( "chat-newer", labels.newer, px + 195, py + 244, 160, page === 0 );
						}
						/*
						================
						editBox
						================
						*/
						function editBox( id: string, name: string, value: string, yy: number, maxLength: number ) {
							const r: UiRect = [ px + 22, yy, 336, 26 ];
							// The value is drawn 6 px into the box (the text quad below).
							controls.push( {
								id,
								label: name,
								kind: "text",
								value,
								rect: r,
								maxLength,
								textInsets: [ 6, 0, 0, 0 ]
							} );
							rect( r, [ .02, .03, .02, 1 ] );
							quads.push(
								...text.quads(
									value || name,
									[ r[0] + 6, r[1] + 2, r[2] - 6, 22 ],
									r,
									value ? white : gold,
									{ vAlign: 0, overflow: "clip" }
								)
							);
							if ( focus === id ) {
								const prefix = text.run( value.slice( 0, selection[0] ) ),
									selected = text.run( value.slice( selection[0], selection[1] ) );
								if ( selection[1]! > selection[0]! ) {
									rect(
										[ r[0] + 6 + prefix.width, r[1] + 2, selected.width, 20 ],
										[ .3, .5, .8, .35 ],
										"",
										[ 0, 0, 1, 1 ],
										r
									);
								}
								rect( [ r[0] + 6 + prefix.width, r[1] + 3, 1, 19 ], gold, "", [ 0, 0, 1, 1 ], r );
								if ( composing ) {
									rect(
										[ r[0] + 6, r[1] + 23, text.run( value ).width, 1 ],
										gold,
										"",
										[ 0, 0, 1, 1 ],
										r
									);
								}
							}
						}
						if ( chatChannel === 2 ) {
							editBox( "chat-target", labels.recipient, chatTarget, py + 280, 127 );
						}
						editBox( "chat-text", labels.message, chatText, py + 310, 140 );
						button(
							"chat-send",
							labels.send,
							px + 250,
							py + 345,
							108,
							!chatText.trim() || !!game?.chat?.pending || (chatChannel === 2 && !chatTarget.trim())
						);
					}
					endWindow( admission );
				}
			}
			if ( worldVisible ) {
				probe?.uiMark?.( "hud-panels" );
				const worldLabelStart = quads.length;
				paths.push( ...combatGlyphPaths );
				const path = nativeImage( ROOT + "icon/etc/icon_rudiment.ddj" );
				const local = next.entities.find( e => e.gid === game?.localGid );
				const overheads = characterOverheads(
					next.entities,
					local,
					game,
					options,
					hudCopy,
					debugConsole.state.debugShowIds
				);
				// Characters whose guild line, fortress mark or quick status bars show;
				// overheadBoardVisible shows their names with them.
				const overlaid = new Set<number>();
				// Mounts carrying a rider: their ride link hides their name board.
				const ridden = new Set<number>();
				for ( const entity of next.entities ) if ( entity.mountedOn ) ridden.add( entity.mountedOn );
				const rides = new Map( next.entities.filter( e => ridden.has( e.gid ) ).map( e => [ e.gid, e ] ) );
				const boardAt = ( entity: EntityState ) =>
					riderBoardPosition( entity, entity.mountedOn ? rides.get( entity.mountedOn ) : undefined );
				if ( game && hud.data() ) {
					for ( const entity of next.entities ) {
						if (
							entity.debugHidden ||
							hiddenSilkCos( entity, options.hideSilkCos ) ||
							next.blindHeld && (blindableCharacter( entity, game?.localGid ) ||
									experimental.state().saved.vHidesCompanions &&
										blindableCompanion( entity, game?.localGid ))
						) continue;
						const overlay = overheads.get( entity.gid );
						if (
							!overlay ||
							entity.gid !== next.hoveredEntity && !nameInRange( boardAt( entity ), local, game.pose )
						) continue;
						if (
							overlay.duelMark || overlay.fortressMark || overlay.caravanMark || overlay.guildText ||
							overlay.tierText ||
							overlay.status || overlay.stallText
						) {
							overlaid.add( entity.gid );
						}
						if ( overlay.stallText ) {
							const value = overlay.stallText,
								width = text.run( value ).width,
								height = text.boardHeight(),
								left = -(width >> 1),
								top = overlay.stallY - (height >> 1);
							quads.push( {
								characterAnchor: entity.gid,
								rect: [ left - 1, top - 1, width + 2, height + 2 ],
								clip: full,
								uv: [ 0, 0, 1, 1 ],
								texture: "",
								color: [ 0, 0, 0, 96 / 255 ]
							} );
							quads.push(
								...text.quads( value, [ left, top, width, height ], full, [
									0xfe / 255,
									0xb5 / 255,
									1,
									1
								], {
									vAlign: 0
								} ).map( q => ({ ...q, characterAnchor: entity.gid }) )
							);
						}
						if ( overlay.fortressMark ) {
							const mark = overlay.fortressMark;
							paths.push( mark.path );
							if ( resources.has( mark.path ) ) {
								quads.push( {
									characterAnchor: entity.gid,
									rect: [ -(mark.size ?? 32) / 2, mark.y, mark.size ?? 32, mark.size ?? 32 ],
									clip: full,
									uv: [ 0, 0, 1, 1 ],
									texture: mark.path,
									color: white,
									alphaCutoff: 128 / 255
								} );
							}
						}
						if ( overlay.caravanMark ) {
							// Port-only (#2958): the 5-star caravan's stars over
							// its transport, the bag window's art and tint.
							const mark = overlay.caravanMark;
							paths.push( mark.path );
							if ( resources.has( mark.path ) ) {
								for ( let i = 0; i < 5; i++ ) {
									quads.push( {
										characterAnchor: entity.gid,
										rect: [ -34 + i * 14, mark.y, 12, 12 ],
										clip: full,
										uv: [ 0, 0, 1, 1 ],
										texture: mark.path,
										color: mark.tint,
										alphaCutoff: 128 / 255
									} );
								}
							}
						}
						if ( overlay.guildText ) {
							const value = overlay.guildText,
								width = text.run( value ).width,
								height = text.boardHeight(),
								left = -(width >> 1),
								top = overlay.guildY - (height >> 1);
							quads.push( {
								characterAnchor: entity.gid,
								rect: [ left - 1, top - 1, width + 2, height + 2 ],
								clip: full,
								uv: [ 0, 0, 1, 1 ],
								texture: "",
								color: [ 0, 0, 0, 64 / 255 ]
							} );
							quads.push(
								...text.quads( value, [ left, top, width, height ], full, overlay.guildColor, {
									vAlign: 0
								} ).map( q => ({ ...q, characterAnchor: entity.gid }) )
							);
							// 86B350: the fortress emblem follows the rendered guild label by five pixels.
							if ( overlay.fortressCrest ) {
								const path = overlay.fortressCrest;
								paths.push( path );
								if ( resources.has( path ) ) {
									quads.push( {
										characterAnchor: entity.gid,
										rect: [ left + width + 5, top, 16, 16 ],
										clip: full,
										uv: [ 0, 0, 1, 1 ],
										texture: path,
										color: white,
										alphaCutoff: 128 / 255
									} );
								}
							}
							if ( next.session?.crestPrefix !== undefined && next.session.marksBase ) {
								for ( const crest of entityCrestFiles( entity, game, next.session.crestPrefix ) ) {
									const path = guildCrestUrl( next.session.marksBase, crest.file );
									paths.push( path );
									if ( resources.has( path ) ) {
										quads.push( {
											characterAnchor: entity.gid,
											rect: [ left + crest.left, top, 16, 16 ],
											clip: full,
											uv: [ 0, 0, 1, 1 ],
											texture: path,
											color: white,
											alphaCutoff: 128 / 255
										} );
									}
								}
							}
						}
						const status = overlay.status;
						if ( !status ) continue;
						const half = status.mp === undefined,
							layout = hud.data()!.windows[half ? "ifquickstatehalfwnd" : "ifquickstatewnd"]!,
							prefix = half ? "GDR_QUICK_STATE_HARF_WND_" : "GDR_QUICK_STATE_WND_",
							offset = quads.length;
						authoredImage( layout[prefix + "BACKGROUND"]!, -37, overlay.statusY );
						for ( const [kind, fraction] of [ [ "HP", status.hp ], [ "MP", status.mp ] ] as const ) {
							if ( fraction !== undefined ) {
								authoredImage(
									layout[prefix + kind]!,
									-37,
									overlay.statusY,
									nativeImage( ROOT + "interface/ifcommon/quick_" + kind.toLowerCase() + ".ddj" ),
									fraction
								);
							}
						}
						for ( let i = offset; i < quads.length; i++ ) {
							quads[i] = { ...quads[i]!, characterAnchor: entity.gid };
						}
					}
				}

				for ( const entity of next.entities ) {
					if ( entity.groundItem ) {
						if (
							!groundItemNameVisible(
								entity,
								game?.pose ?? local,
								entity.gid === next.hoveredEntity,
								!!next.dropNamesHeld
							)
						) continue;
						const name = groundItemName( entity, hudCopy( "UIIT_STT_GOLD" ) ),
							width = text.run( name ).width,
							height = text.boardHeight();
						// 86E8FD -> 7827A0 sets backing ARGB 40000000 after construction.
						// 7832C0 draws a one-pixel margin; 86E8EB sets tint 1.
						// Port-only (#1640): an admitted Seal of Sun drop's plate
						// is gold (the Sun notice colour), over the native tint.
						const petGearPlate = experimental.petGearPlate(
							entity.refObjId,
							entity.groundItem.tint,
							!!game?.attackPetExpansion
						);
						const color: UiQuad["color"] = entity.groundItem.sunMarker ?
							sunDropChatColor() :
							petGearPlate ?? (entity.groundItem.tint === 1 ? [ 114 / 255, 191 / 255, 1, 1 ] : white);
						if ( name && height ) {
							quads.push( {
								characterAnchor: entity.gid,
								occlusion: "none" as const,
								rect: [ -(width >> 1) - 1, -(height >> 1) - 1, width + 2, height + 2 ],
								clip: full,
								uv: [ 0, 0, 1, 1 ],
								texture: "",
								color: [ 0, 0, 0, 64 / 255 ]
							} );
						}
						quads.push(
							...text.quads( name, [ -(width >> 1), -(height >> 1), width, height ], full, color, {
								vAlign: 0
							} ).map( q => ({ ...q, characterAnchor: entity.gid, occlusion: "none" as const }) )
						);
						continue;
					}
					if (
						![ "local-player", "player", "monster", "npc", "cos" ].includes( entity.kind ) ||
						next.blindHeld && (blindableCharacter( entity, game?.localGid ) ||
								experimental.state().saved.vHidesCompanions &&
									blindableCompanion( entity, game?.localGid ))
					) continue;
					// 86AB90: the dress bar under the head, 4.8 px a second, shrinking
					// 0.48 px every 100 ms, in ARGB FFFFEE1F, whether or not the name shows.
					// Port-only (#3910): an arena flag take arms the same gauge.
					const progress = battleArenaGauge(
							entity.actionProgress,
							game?.battleArena,
							entity.gid === game?.localGid
						),
						clock = next.simulationTimeMs ?? now;
					if ( progress && clock - progress.startedAtMs < progress.seconds * 1000 ) {
						const tenths = Math.floor( Math.max( 0, clock - progress.startedAtMs ) / 100 );
						quads.push( {
							characterAnchor: entity.gid,
							occlusion: "none" as const,
							rect: [ -24, 10, progress.seconds * 4.8 - tenths * 0.48, 2 ],
							clip: full,
							uv: [ 0, 0, 1, 1 ],
							texture: "",
							color: [ 1, 0xee / 255, 0x1f / 255, 1 ]
						} );
						dirty = true;
					}
					const hovered = entity.gid === next.hoveredEntity, selected = entity.gid === game?.target;
					// One decision for the name and every overhead icon: an icon never
					// shows without its name (name-visibility.ts header). 85F5DC
					// skips the name board and the icon pass while the /id byte
					// (0xCCB5D8) is clear; the dress bar above is CICUser_Draw's
					// (86AB90) and stays.
					const named = debugConsole.state.debugShowIds && !entity.debugHidden &&
						!hiddenSilkCos( entity, options.hideSilkCos ) &&
						overheadBoardVisible(
							boardAt( entity ),
							local,
							hovered,
							options,
							game?.pose,
							overlaid.has( entity.gid ),
							ridden.has( entity.gid )
						);
					// Port-only, custom: a name emblem replaces the full name only once drawn.
					const emblemPath = monsterEmblemPath( entity ),
						shownName = monsterShownName( entity, !!emblemPath && resources.has( emblemPath ) ),
						markWidth = named ? text.run( shownName ?? "", selected ? 2 : 0 ).width : 0;
					const partyMark = named ? monsterNameplateMark( entity, [ markWidth, text.boardHeight() ] ) : null;
					if ( partyMark ) {
						paths.push( partyMark.path );
						if ( resources.has( partyMark.path ) ) {
							quads.push( {
								characterAnchor: entity.gid,
								rect: partyMark.rect,
								clip: full,
								uv: [ 0, 0, 1, 1 ],
								texture: partyMark.path,
								color: white,
								alphaCutoff: 128 / 255
							} );
						}
					}
					// Port-only (#3530): the tier's coloured title rides the
					// same board, ahead of the name; one combined lead keeps
					// the whole line centred. A title on the name line itself
					// (worn, or a rostered player's Contributor title) prints
					// through the name's format below, never as a segment here.
					const tierTitle = overheads.get( entity.gid )?.tierText ?? "",
						tierTitleWidth = tierTitle ? text.run( tierTitle, 2 ).width : 0;
					// The Hwan title (native in the later client, #3919) rides
					// the same board closest to the name, after the tier title.
					// Every title's width is in the one lead, so the centred
					// board stands behind the whole line and no two titles
					// ever share a slot.
					const hwanTitle = overheads.get( entity.gid )?.hwanText ?? "",
						hwanTitleWidth = hwanTitle ? text.run( hwanTitle, 2 ).width : 0,
						titleWidths = [ tierTitleWidth, hwanTitleWidth ].filter( w => w > 0 ),
						leadWidth = titleWidths.reduce( ( sum, w ) => sum + w, 0 ) +
							TITLE_NAME_GAP * Math.max( 0, titleWidths.length - 1 );
					const duelMark = named ? overheads.get( entity.gid )?.duelMark : null;
					const emblemWidth = duelMark ? duelMark.size + TITLE_NAME_GAP : 0;
					if ( !named ) continue;
					const lineFormat = nameLineTitleFormat( entity, game?.contributorTitles, game?.localGid, options );
					const plainName = boardText(
						entity,
						entity.boardName ?? shownName ??
							(entity.gid === game?.localGid ? next.session?.character : "") ?? ""
					);
					const name = boardDisplayName( entity, plainName, lineFormat, game?.staffRoster ),
						width = text.run( name, selected ? 2 : 0 ).width + emblemWidth,
						height = text.boardHeight();
					if ( beginnerMarkShown( entity, options ) ) {
						paths.push( path );
						if ( resources.has( path ) && height ) {
							quads.push(
								nameMarkQuad(
									entity.gid,
									path,
									full,
									titledNameRow( leadWidth, width ).left - 21.5,
									16,
									-(height >> 1) - 1.5
								)
							);
						}
					}
					const row = titledNameRow( name ? leadWidth : 0, width ),
						left = row.nameLeft,
						top = -(height >> 1);
					// Port-only, not native (owner 2026-11-28): a staff member's
					// board wears the animated layers (staff-nameplate.ts).
					const staffFx = !!name && !!height && experimental.state().saved.staffNameplateFx &&
						isStaffNameplate(
							{
								kind: entity.kind,
								name: entity.name ||
									(entity.gid === game?.localGid ? next.session?.character : undefined),
								boardName: entity.boardName
							},
							game?.staffRoster
						);
					const board: UiQuad["rect"] = [ row.left - 1, top - 1, row.total + 2, height + 2 ];
					if ( staffFx ) quads.push( staffNameplateAura( board, full, entity.gid ) );
					if ( name && height ) {
						quads.push( {
							characterAnchor: entity.gid,
							rect: board,
							clip: full,
							uv: [ 0, 0, 1, 1 ],
							texture: "",
							color: [ 0, 0, 0, 64 / 255 ]
						} );
					}
					// 86B350 draws the job mark 4 px right of the name board, level
					// with the beginner mark on its left.
					const job = jobMark( entity, options );
					if ( job && height ) {
						const jobPath = nativeImage( ROOT + "interface/ifcommon/" + job + ".ddj" );
						paths.push( jobPath );
						if ( resources.has( jobPath ) ) {
							quads.push( {
								characterAnchor: entity.gid,
								alphaCutoff: 128 / 255,
								rect: [ left + width + JOB_MARK_GAP, top - 1.5, 16, 16 ],
								clip: full,
								uv: [ 0, 0, 1, 1 ],
								texture: jobPath,
								color: white
							} );
						}
					}
					// The board's segment titles stand left of the name in
					// board order: tier, then the Hwan title closest to the
					// name (its lead is in the row, like the rest).
					const tierLeft = row.left,
						hwanLeft = tierLeft + (tierTitle ? tierTitleWidth + TITLE_NAME_GAP : 0);
					// Port-only (#3530): the tier title, bold in its tier's colour.
					if ( tierTitle && name && height ) {
						quads.push(
							...text.quads(
								tierTitle,
								[ tierLeft, top, tierTitleWidth, height ],
								full,
								overheads.get( entity.gid )?.tierColor ?? [ 1, 1, 1, 1 ],
								{
									vAlign: 0,
									fontStyle: 2
								}
							).map( q => ({ ...q, characterAnchor: entity.gid }) )
						);
					}
					// The Hwan title (native in the later client, #3919):
					// bold, in its gold, just before the name, for every
					// player the server's level roster named.
					if ( hwanTitle && name && height ) {
						quads.push(
							...text.quads(
								hwanTitle,
								[ hwanLeft, top, hwanTitleWidth, height ],
								full,
								overheads.get( entity.gid )?.hwanColor ?? [ 1, 1, 1, 1 ],
								{
									vAlign: 0,
									fontStyle: 2
								}
							).map( q => ({ ...q, characterAnchor: entity.gid }) )
						);
					}
					// CICUser 858810 gives the actual [GM] name prefix priority over player
					// relation colors. This is presentation, never a privilege check.
					const nameColor: UiQuad["color"] = nameColorRgba( entity.nameColor ?? 0xffffffff );
					// Port-only (#3358): every title keeps its yellow on the
					// name line (overhead-layout.ts nameLineSpans).
					let spanLeft = left;
					const spans = duelMark ?
						duelNameSpans( name, lineFormat ) :
						nameLineSpans( name, lineFormat );
					for ( const span of spans ) {
						if ( duelMark && "emblem" in span && span.emblem ) {
							paths.push( duelMark.path );
							if ( resources.has( duelMark.path ) ) {
								quads.push( nameMarkQuad( entity.gid, duelMark.path, full, spanLeft, duelMark.size ) );
							}
							spanLeft += emblemWidth;
						}
						const spanWidth = text.run( span.text, selected ? 2 : 0 ).width;
						const spanColor = span.title ? TITLE_NAME_COLOR : nameColor;
						quads.push(
							...text.quads( span.text, [ spanLeft, top, spanWidth, height ], full, spanColor, {
								vAlign: 0,
								fontStyle: selected ? 2 : 0
							} ).map( q => ({ ...q, characterAnchor: entity.gid }) )
						);
						spanLeft += spanWidth;
					}
					if ( staffFx ) quads.push( ...staffNameplateSparks( board, full, entity.gid ) );
					// Only a companion's owner plate reads its owner; a scan of
					// every row per player board was the HUD's largest cost.
					const ownerEntity = entity.kind === "cos" ?
						next.entities.find( owner => owner.gid === entity.ownerGid ) :
						undefined;
					// 854BB8: with no guild record the soldier's row keeps the
					// owner's name colour, so the label colour is passed only
					// when the owner actually has a guild (another player by
					// its guild name, the local player through social.guild);
					// overheadLayout's row colour alone is unconditional and
					// would hand a guildless owner the default blue.
					const ownerGuildName = ownerEntity?.gid === game?.localGid ?
						game?.social?.guild?.name :
						ownerEntity?.guildName;
					const ownerPlate = entity.kind === "cos" ?
						companionOwnerNameplate(
							entity,
							ownerEntity,
							options,
							ownerGuildName && ownerEntity ? overheads.get( ownerEntity.gid )?.guildColor : undefined
						) :
						null;
					if ( ownerPlate && height ) {
						const ownerWidth = text.run( ownerPlate.text ).width,
							ownerLeft = -(ownerWidth >> 1),
							ownerTop = ownerPlate.y - (height >> 1);
						quads.push( {
							characterAnchor: entity.gid,
							rect: [ ownerLeft - 1, ownerTop - 1, ownerWidth + 2, height + 2 ],
							clip: full,
							uv: [ 0, 0, 1, 1 ],
							texture: "",
							color: [ 0, 0, 0, 64 / 255 ]
						} );
						quads.push(
							...text.quads(
								ownerPlate.text,
								[ ownerLeft, ownerTop, ownerWidth, height ],
								full,
								ownerPlate.color,
								{ vAlign: 0 }
							).map( q => ({ ...q, characterAnchor: entity.gid }) )
						);
					}
					if ( hovered && width ) {
						quads.push( {
							characterAnchor: entity.gid,
							rect: [ left, top + height - 1, width, 1 ],
							clip: full,
							uv: [ 0, 0, 1, 1 ],
							texture: "",
							color: nameColor
						} );
					}
				}
				probe?.uiMark?.( "hud-nameplates" );
				const speakers = next.entities.filter( e => e.kind === "local-player" || e.kind === "player" );
				bugReport?.chat( game?.chat?.lines ?? [] );
				for ( const [gid, row] of speech.step( game?.chat?.lines ?? [], speakers, now, chatLinksOn() ) ) {
					// Port-only, not native (owner 2026-11-21: the default, no row): the
					// board breaks between words. Retail breaks at
					// whichever glyph passes the width (CGFontTexture_UpdateExtent
					// 7824F0), splitting words ("human r" / "eview").
					const measure = ( value: string ) => text.run( value ).width,
						lines = textLines( row.text, SPEECH_BOARD_WIDTH, measure ),
						lineHeight = text.boardHeight(),
						height = lines.length * lineHeight,
						width = Math.max( 0, ...lines.map( value => text.run( value ).width ) ),
						left = -(width >> 1),
						top = (overheads.get( gid )?.speechY ?? 0) - height - 10;
					const color: UiQuad["color"] = row.channel === 3 ?
						[ 1, 174 / 255, 195 / 255, 1 ] :
						row.channel === 6 ?
						[ 1, 1, 0, 1 ] :
						row.channel === 13 ?
						[ 219 / 255, 173 / 255, 248 / 255, 1 ] :
						white;
					if ( text.height() ) {
						quads.push( {
							characterAnchor: gid,
							rect: [ left - 1, top - 1, width + 2, height + 2 ],
							clip: full,
							uv: [ 0, 0, 1, 1 ],
							texture: "",
							color: [ 0, 0, 0, 64 / 255 ]
						} );
					}
					lines.forEach( ( value, i ) =>
						quads.push(
							...text.quads( value, [ left, top + i * lineHeight, width, lineHeight ], full, color, {
								vAlign: 0
							} ).map( q => ({ ...q, characterAnchor: gid }) )
						)
					);
				}
				// Damage text follows the nametags and speech: world UI does not
				// depth-write, so later quads cover earlier ones. The renderer draws
				// it each frame (UiScene.damageText); this only demands its glyphs.
				// World annotations precede CIF windows; they must not bleed through menus.
				drawFrame.gameWindows?.prepend( quads.length - worldLabelStart );
				quads.unshift( ...quads.splice( worldLabelStart ) );
			}
			probe?.uiMark?.( "hud-windows" );
			const guideData = guideResources.data();
			const academyVisible = !!(worldVisible && game?.academy && !game.academy.member &&
				(game.progression?.level ?? roster.find( c => c.name === next.session?.character )?.level ?? 40) <
					40);
			// CIFEventGuide::UpdateAcademy (6660F0): sound only on hidden -> shown.
			if ( academyVisible && !academyWasVisible ) sound( "quest" );
			academyWasVisible = academyVisible;
			// The gauges under the minimap (right-column-gauges.ts): the v1.696
			// Christmas gauge, then the port-only Server Mission gauge or its restore icon.
			drawRightColumnGauges( drawFrame, {
				draw: hudDraw,
				minimap: hudCorner,
				bar: extendedQuickslotHud.bounds(),
				christmas: worldVisible ? serverEventHud.shown() : null,
				christmasIcon: worldVisible && serverEventHud.closedIcon() &&
					experimental.state().saved.serverEventReopen,
				mission: worldVisible ? serverMissionHud.gauge( Date.now() ) : null,
				restore: worldVisible && serverMissionHud.restoreIcon( Date.now() ),
				guide: ( name, initial ) => guideIconsHud.columnGuide( name, initial, hudView ),
				copy: hudCopy
			} );
			if ( worldVisible && game?.academy ) {
				const academy = game.academy,
					level = game.progression?.level ?? roster.find( c => c.name === next.session?.character )?.level;
				if ( level !== undefined && level < 40 && !academy.member ) {
					const path = nativeImage( ROOT + "icon/etc/wintereventguide_1.ddj" ),
						r: UiRect = guideIconsHud.columnGuide(
							"academy",
							[ Math.max( 0, w - 46 ), 249, 40, 40 ],
							hudView
						);
					image( r, path );
					controls.push( {
						id: "academy-open",
						label: "Academy matching",
						kind: "button",
						rect: r,
						disabled: !!academy.request
					} );
					blocks.push( r );
				}
				if ( panel === "Academy Matching" && guideData ) {
					const admission = beginWindow();
					const [ax, ay] = windowOrigin( "Academy Matching", [
							Math.max( 0, (w - 786) / 2 ),
							Math.max( 0, (h - 482) / 2 ),
							786,
							482
						] ),
						r: UiRect = [ ax, ay, 786, 482 ];
					blocks.push( r );
					quads.push(
						...frameRing(
							r,
							frameParts().map( framePart( FRAME ) ),
							PARTS.map( p => resources.size( nativeImage( FRAME + p + ".ddj" ) ) ),
							full
						)
					);
					// The later client titles the window with its own key.
					const academyTitle = skin.v1696() ?
						skin.text( ACADEMY_V1696_TITLE, "Guardian Matching" ) :
						guideData.strings.UIIT_PAG_TC_MACHING ?? "Academy Matching";
					frameDraw.frameCaption( drawFrame, academyTitle, r );
					closeButton( ax + 760, ay + 10, panelCloseId( "Academy Matching" ) );
					const field: Record<string, keyof import("@/engine/foundation/gameplay/academy").AcademyListing> = {
						ID_BTN: "id",
						LEVEL_BTN: "level",
						RACE_BTN: "model",
						NAME_BTN: "name",
						GRADUATE_BTN: "graduates",
						NUM_BTN: "students",
						GRADE_BTN: "grade"
					};
					const order = field[academySort] ?? "id",
						rows = academy.rows.filter( r =>
							(!academyFilter.name ||
								r.name.toLowerCase().includes( academyFilter.name.toLowerCase() )) &&
							(academyFilter.grade === 5 || r.grade === academyFilter.grade + 1) &&
							(academyFilter.kind === 2 || r.kind === academyFilter.kind)
						).sort( ( a, b ) => {
							const av = a[order], bv = b[order];
							return (typeof av === "number" && typeof bv === "number" ?
								av - bv :
								String( av ).localeCompare( String( bv ) )) * (academyAscending ? 1 : -1);
						} );
					const projected = academyLayout( {
						data: guideData,
						state: { ...academy, rows },
						selected: academySelection,
						x: ax,
						y: ay,
						clip: full,
						size: resources.size,
						text: ( s, r, c, color, style ) => text.quads( s, r, c, color, style ),
						measure: ( value, fontIndex ) => text.run( value, 0, fontIndex ).width,
						hover,
						pressed,
						filter: { name: academyName, grade: academyGrade, kind: academyKind, open: academyCombo },
						level
					} );
					quads.push( ...projected.quads );
					paths.push( ...projected.paths );
					controls.push( ...projected.controls );
					endWindow( admission );
				}
			}
			if ( worldVisible && guideData && game?.guide ) {
				const shown = guideEvents.observe( game.guide.event, panel === "Game Guide" );
				if ( shown ) {
					gameGuide.show( shown );
					setPanel( "Game Guide" );
					drawFrame.focus = focus;
					dirty = true;
				}
				guideEvents.follow( drawFrame, {
					guide: game.guide,
					bubble: game.bubbleGuide,
					articles: guideData.articles,
					pose: pose ?? null,
					monster: next.entities.some( e => e.kind === "monster" ),
					hp: local?.hp,
					maxHp: game.progression?.stats?.maxHp ??
						roster.find( c => c.name === next.session?.character )?.maxHp ?? 0
				} );
			}
			hudView.worldVisible = worldVisible;
			const waitingGuide = guideEvents.waiting();
			hudView.guidePending = waitingGuide.event;
			hudView.guideBubble = waitingGuide.bubble;
			hudView.options = options;
			hudView.panel = panel;
			guideIconsHud.drawEventGuide( drawFrame, hudView );
			// Port-only beginner bubble (#5735): the pending article's title
			// in a speech bubble beside its icon. Clicking it opens the
			// article and acks the bubble's own seen bit, so each article's
			// bubble shows once across relogs.
			const guideBubble = hudView.guideBubble, guideIconRect = hudView.guideIconRect;
			if ( guideBubble && guideIconRect && guideBubble.title ) {
				const guideNeighbors = controls.filter( control =>
					control.id === "sro-macro-icon" || control.id === "academy-open" || control.id === PVP_DUEL_ICON_ID
				).map( control => control.rect );
				const bubble = tooltipBubble(
					[ { value: guideBubble.title, color: 0xffffffff, strong: true } ],
					guideBubbleAnchor( guideIconRect, guideNeighbors ),
					full,
					( s, strong ) => text.run( s, strong ? 2 : 0 ).width
				);
				paths.push( ...bubble.paths );
				if ( bubble.paths.every( resources.has ) ) {
					quads.push( ...bubble.quads );
					for ( const row of bubble.lines ) {
						quads.push(
							...text.quads( row.value, row.rect, full, tooltipColor( row.color ), {
								fontStyle: row.strong ? 2 : 0
							} )
						);
					}
					const fill = bubble.quads[0]!.rect;
					controls.push( { id: "guide-bubble", label: "Open Event Guide", kind: "button", rect: fill } );
					blocks.push( fill );
				}
			}
			if ( worldVisible && panel === "Game Guide" ) {
				drawGameGuideWindow( drawFrame, winDraw, {
					hud: gameGuide,
					guide: guideResources,
					game,
					level: game?.progression?.level ??
						next.session?.characters?.find( c => c.name === next.session?.character )?.level,
					placement: windowPlacement
				} );
			}
			/*
			================
			eventInterfaceWindow

			CIFEventInterface_OnCreate (547750): the ifeventgate window with
			its layout file's texts (or the string codes they resolve
			through), fonts, colors, positions, background and close-button
			pictures. The body wraps to the body static's authored width;
			its line pitch is the font's extent plus the file's TextMargin
			(the field the native line-spacing setter receives).
			================
			*/
			function eventInterfaceWindow(
				layout: EventInterfaceLayout,
				closeId: string,
				tag: string
			): void {
				const page = hud.data()?.windows.ifeventgate;
				if ( !page ) return;
				const node = ( id: number ) => Object.values( page ).find( n => n.id === id ),
					pic = node( 11 ),
					button = node( 12 ),
					body = node( 13 ),
					title = node( 14 );
				const admission = beginWindow();
				const [ex, ey] = eventInterfaceOrigin( w, h );
				blocks.push( [ ex, ey, EVENT_INTERFACE_WIDTH, EVENT_INTERFACE_HEIGHT ] );
				if ( pic ) {
					image( authoredRect( pic, ex, ey ), layout.picBg ?? pic.texture );
				}
				if ( title ) {
					const lines = textBoxLines(
							layout.title || hudCopy( layout.titleCode ),
							title.rect[2],
							value => text.run( value, 0, layout.titleFont ).width
						),
						pitch = text.extentHeight( layout.titleFont );
					lines.forEach( ( line, index ) =>
						quads.push(
							...text.quads(
								line,
								[
									ex + layout.titlePosition[0],
									ey + layout.titlePosition[1] + index * pitch,
									title.rect[2],
									pitch
								],
								full,
								layout.titleColor,
								{ fontIndex: layout.titleFont, vAlign: 0, overflow: "clip" }
							)
						)
					);
				}
				if ( body ) {
					const lines = textBoxLines(
							layout.text || hudCopy( layout.textCode ),
							body.rect[2],
							value => text.run( value, 0, layout.textFont ).width
						),
						pitch = text.extentHeight( layout.textFont ) + layout.textMargin,
						clip: UiRect = [
							ex + body.rect[0],
							ey + body.rect[1],
							body.rect[2],
							body.rect[3]
						];
					lines.forEach( ( line, index ) =>
						quads.push(
							...text.quads(
								line,
								[
									ex + layout.textPosition[0],
									ey + layout.textPosition[1] + index * pitch,
									body.rect[2],
									pitch
								],
								clip,
								layout.textColor,
								{ fontIndex: layout.textFont, vAlign: 0, overflow: "clip" }
							)
						)
					);
				}
				if ( button ) {
					const moved = layout.buttonRect ? { ...button, rect: layout.buttonRect } : button,
						shown = layout.picButton ? { ...moved, texture: layout.picButton } : moved;
					authoredButton( shown, ex, ey, closeId, "" );
				}
				endWindow( admission, tag );
			}
			const eventData = hud.data();
			if ( worldVisible && eventData?.windows.ifeventgate ) {
				if ( eventGate === "open" && eventData.eventInterface.gate ) {
					eventInterfaceWindow( eventData.eventInterface.gate, "event-interface-close", "event-interface" );
				}
				if ( eventPcRoom === "open" && eventData.eventInterface.pcroom ) {
					eventInterfaceWindow(
						eventData.eventInterface.pcroom,
						"event-interface-pcroom-close",
						"event-interface-pcroom"
					);
				}
			}
			const noticeData = hud.data(), noticeLayout = noticeData?.windows.ifmallnotifywnd;
			if ( worldVisible && !compact && mallNotice === "open" && noticeData && noticeLayout ) {
				// CIFMallNotifyWnd (6CCC20): the mall_communicate frame, its two titles,
				// the notice text with TextMargin between lines, and buttons 4 and 5.
				// One window admission: text and buttons wait for the frame, so a
				// cold open after a teleport never shows them over the world.
				const admission = beginWindow();
				const [nx, ny] = mallNotifyOrigin( w, h ),
					notice = noticeData.mallNotify,
					nodes = Object.values( noticeLayout ),
					node = ( id: number ) => nodes.find( n => n.id === id );
				blocks.push( [ nx, ny, MALL_NOTIFY_WIDTH, MALL_NOTIFY_HEIGHT ] );
				image( [ nx, ny, MALL_NOTIFY_WIDTH, MALL_NOTIFY_HEIGHT ], MALL_NOTICE_FRAME );
				nativePage( noticeLayout, nx, ny, [ 3, 4, 5 ] );
				const contents = node( 3 );
				if ( contents ) {
					// CIFMallNotifyWnd_LoadText (6CC490) writes the text into static 3,
					// which keeps its authored FontColor (61,34,0) unless the file names
					// a TextColor; v1.150's mall_notify.txt names none.
					const [cx, cy, cw] = authoredRect( contents, nx, ny ),
						pitch = contents.rect[3] + notice.lineSpacing;
					for ( const [i, line] of notice.text.split( "\n" ).entries() ) {
						quads.push(
							...text.quads( line, [ cx, cy + i * pitch, cw, contents.rect[3] ], full, contents.color )
						);
					}
				}
				const enter = node( 4 ), exit = node( 5 );
				if ( enter ) {
					authoredLabeledButton(
						enter,
						nx,
						ny,
						"mall-notice-enter",
						hudCopy( "UIIT_STT_SILKMALL_DIRECT_ENTER" )
					);
				}
				if ( exit ) {
					authoredLabeledButton(
						exit,
						nx,
						ny,
						"mall-notice-close",
						hudCopy( "UIIT_CTL_LETTER_WINDOWSCLOSE" )
					);
				}
				endWindow( admission, "mall-notice" );
			}
			if (
				game?.social?.invitation && game.social.invitation.type !== 10 && worldVisible &&
				(game.social.invitation.type !== 5 && game.social.invitation.type !== 6 ||
					next.entities.some( e => e.gid === game.social!.invitation!.gid && e.guildName ))
			) {
				const promptMark = prompt();
				if ( !flexible && focus !== "invite-accept" && focus !== "invite-refuse" ) {
					focus = drawFrame.focus = null;
					composing = false;
				}
				paths.push( ...partyProposalAssets() );
				const invite = game.social.invitation,
					union = invite.type === 6,
					guild = invite.type === 5 || union,
					exchange = invite.type === 1,
					inviter = next.entities.find( e => e.gid === invite.gid ),
					layout = proposalLayout(
						invite.type,
						w,
						h,
						resources.size( nativeImage( PARTY_OPTION ) ),
						invitePosition
					),
					// 52F460 case 0x1C titles the union box and asks with the
					// inviter's guild name on its single line.
					heading = union ?
						"UIIT_STT_GUILD_RESPECT_ALLY_JOIN" :
						guild ?
						"UIIT_STT_AGREEMENT_BOX" :
						"UIIT_STT_CONFIRM_BOX";
				controls.push( {
					id: "invite-drag",
					label: hudCopy( heading ),
					kind: "region",
					draggable: true,
					rect: layout.drag
				} );
				/*
				================
				copy
				================
				*/
				const copy = ( key: string, fallback: string ) => hudCopy( key ) || title.catalog( key ) || fallback;
				frameDraw.messageChrome( drawFrame, layout, copy( heading, "Confirmation window" ) );
				/*
				================
				line
				================
				*/
				const line = ( value: string, r: UiRect ) =>
					quads.push( ...text.quads( value, r, full, white, { hAlign: 1, vAlign: 0 } ) );
				line(
					union ?
						copy( "UIIT_MSG_QUESTION_GUILD_RESPECT_ALLY_JOIN", "[%s]" ).replace(
							"%s",
							() => inviter?.guildName ?? ""
						) :
						copy( guild ? "UIIT_MSG_GUILD_JOIN_REQUEST" : "UIIT_STT_PARTY_SOMEUSER", "[%s] has" ).replace(
							"%s",
							() => inviter?.name ?? ""
						),
					layout.name
				);
				if ( !union ) {
					line(
						guild ?
							copy( "UIIT_MSG_GUILD_QUESTION_JOIN", "" ).replace( "%s", () => inviter?.guildName ?? "" ) :
							copy( exchange ? "UIIT_MSG_DEAL_ASK" : "UIIT_STT_PARTY_PROPOSAL_ASK", "" ),
						layout.question
					);
				}
				if ( !exchange ) {
					layout.options.forEach( ( option, i ) => {
						rect( option.image, white, nativeImage( PARTY_OPTION ) );
						line(
							copy(
								i === 0 ?
									((invite.options ?? 0) & 1 ?
										"UIIT_STT_PARTY_EXP_SHARE" :
										"UIIT_STT_PARTY_EXP_SELF") :
									((invite.options ?? 0) & 2 ?
										"UIIT_STT_PARTY_ITEM_SHARE" :
										"UIIT_STT_PARTY_ITEM_SELF"),
								""
							),
							option.text
						);
					} );
				}
				button(
					"invite-accept",
					copy( guild ? "UIIT_CTL_YES" : "UIIT_STT_ACCEPT", "Accept" ),
					layout.accept[0],
					layout.accept[1],
					76,
					false,
					false,
					6
				);
				button(
					"invite-refuse",
					copy( guild ? "UIIT_CTL_NO" : "UIIT_STT_REFUSE", "Refuse" ),
					layout.refuse[0],
					layout.refuse[1],
					76,
					false,
					false,
					6
				);
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			const friendPrompt = game?.friends?.prompt;
			if ( friendPrompt && worldVisible && !game?.social?.invitation ) {
				// 760C90 opens confirm box 0x23 (52F460): "'name' proposed to make
				// friends with you." over "Will you accept it?", answered Yes / No.
				const promptMark = prompt();
				if ( focus !== "friend-accept" && focus !== "friend-refuse" ) {
					focus = drawFrame.focus = null;
					composing = false;
				}
				paths.push( ...partyProposalAssets() );
				const layout = proposalLayout( 5, w, h, undefined, null );
				frameDraw.messageChrome( drawFrame, layout, hudCopy( "UIIT_STT_CONFIRM_BOX" ) );
				/*
				================
				line
				================
				*/
				const line = ( value: string, r: UiRect ) =>
					quads.push( ...text.quads( value, r, full, white, { hAlign: 1, vAlign: 0 } ) );
				line( "'" + friendPrompt.name + "' " + hudCopy( "UIIT_MSG_FRIEND_REQUEST_01" ), layout.name );
				line( hudCopy( "UIIT_MSG_FRIEND_REQUEST_02" ), layout.question );
				button(
					"friend-accept",
					hudCopy( "UIIT_CTL_YES" ) || "Yes",
					layout.accept[0],
					layout.accept[1],
					76,
					false,
					false,
					6
				);
				button(
					"friend-refuse",
					hudCopy( "UIIT_CTL_NO" ) || "No",
					layout.refuse[0],
					layout.refuse[1],
					76,
					false,
					false,
					6
				);
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			const friendConclusion = game?.friends?.conclusion;
			if ( friendConclusion && worldVisible && !game?.social?.invitation ) {
				// 760FB0 case 2 opens confirm box 0x22 (52F460): "[friend] and
				// [local]'s" over the acceptance line, with one Confirm.
				const promptMark = prompt();
				simpleMessageBox( {
					title: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
					lines: [
						hudCopy( "UIIT_MSG_YOUNME" )
							.replace( "%s", friendConclusion )
							.replace( "%s", game?.social?.localName ?? "" ),
						hudCopy( "UIIT_MSG_FRIEND_CONCLUSION" )
					],
					yes: "friend-conclusion-confirm",
					no: "",
					single: "confirm"
				} );
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			const joining = joinProgress( game, next.simulationTimeMs ?? now );
			if ( worldVisible && joining && hud.data() && !game?.partyMatching?.request ) {
				const mark = beginWindow();
				endWindow(
					mark,
					"party-join-progress",
					drawJoinProgress( drawFrame, winDraw, {
						progress: joining,
						character: next.session?.character ?? ""
					} )
				);
			}
			if ( worldVisible && hud.data() && partyForm.dialog() ) {
				const mark = beginWindow();
				if ( !flexible ) controls = drawFrame.controls = [];
				if ( !flexible ) blocks.push( full );
				drawPartyForm( drawFrame, winDraw, {
					hud: partyForm,
					request: game?.partyMatching?.request,
					options: effectivePartyOptions( game?.social, partySettings.chosen() ),
					iconPath,
					edit: ( { node, ox, oy, id, value, maxLength } ) => partyEdit( node, ox, oy, id, value, maxLength ),
					ask: simpleMessageBox
				} );
				endWindow( flexible ? mark : [ mark[0], 0, mark[2], mark[3] ], "modal:" + panel );
				if ( !flexible ) blocks.push( full );
			}
			if ( worldVisible && academyForm.shown() && hud.data()?.windows.ifmessagebox ) {
				const mark = beginWindow();
				if ( !flexible ) controls = drawFrame.controls = [];
				if ( !flexible ) blocks.push( full );
				drawAcademyForm( drawFrame, winDraw, {
					hud: academyForm,
					chrome: ( box, caption ) => frameDraw.messageChrome( drawFrame, box, caption ),
					edit: ( { node, ox, oy, id, value } ) =>
						partyEdit( node, ox, oy, id, value, ACADEMY_DETAIL_MAX_LENGTH )
				} );
				endWindow( flexible ? mark : [ mark[0], 0, mark[2], mark[3] ], "modal:academy-form" );
			}
			if ( worldVisible && shopDialog && panel === "Shop" && game?.shop && hud.data() ) {
				const admission = beginWindow(),
					confirm = shopChoice?.kind !== "buy",
					shop = game.shop,
					quote = merchantQuote(
						shopChoice,
						shop,
						merchantRows( game ),
						shopQuantity,
						game.progression?.gold
					),
					item = quote?.item,
					// A package priced in several currencies (gold and honor)
					// stacks one 22px row per price; the box grows to fit them. Under
					// Activity Honor only; off is the native single gold row.
					priceRows = confirm ? [] : merchantPriceRows(
						item,
						quote?.quantity ?? 0,
						quote?.total ?? null,
						game.activityHonor === true
					),
					extraRows = Math.max( 0, priceRows.length - 1 ) * MERCHANT_PRICE_ROW_STEP,
					layout = messageBox( w, h, 327, confirm ? 175 : 177 + extraRows, shopPosition ),
					[mx, my] = layout.frame;
				const page = confirm ?
						merchantDialogPage( hud.data()!.windows.ifmessagebox!, true ) :
						hud.data()!.windows.ifitemmallconfirmbuy!,
					locked = !!game.inventoryPending,
					quantityMode = quote?.quantityMode ?? "readonly";
				prompt();
				paths.push( ...partyProposalAssets() );
				quads.push(
					...normalTile(
						confirm ? layout.background : [ mx + 16, my + 40, 295, 128 + extraRows ],
						MESSAGE_TILE_URL,
						resources.size( MESSAGE_TILE_URL ),
						full
					),
					...frameRing(
						layout.frame,
						frameParts().map( framePart( MESSAGE_FRAME ) ),
						PARTS.map( p => resources.size( nativeImage( MESSAGE_FRAME + p + ".ddj" ) ) ),
						full
					)
				);
				controls.push( {
					id: "shop-dialog-drag",
					label: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
					rect: layout.drag,
					kind: "region",
					draggable: true
				} );
				quads.push(
					...text.quads(
						hudCopy( "UIIT_STT_CONFIRM_BOX" ),
						confirm ? layout.title : authoredRect( page.GDR_ITEMMALL_CONFIRM_BUY_TITLE!, mx, my ),
						full,
						white,
						{ hAlign: 1, vAlign: 0 }
					)
				);
				// Active NPC package purchases: 59A100 -> 6C0540 -> 6BF320.
				// Gold adds a 22px currency row; sale/buyback retain MsgBoxStoreConfirm.
				nativePage(
					page,
					mx,
					my,
					confirm ? [ 78, 79, 80, 81, 82, 83, 84, 85, 86, 87 ] : [ 4, 5, 11, 21, 40, 42, 50, 51, 61, 62 ]
				);
				const name = page[confirm ? "GDR_MBS_CONFIRM_EDIT_ITEM_NAME" : "GDR_ITEMMALL_CONFIRM_EDIT_ITEM_NAME"]!,
					amount = page[confirm ? "GDR_MBS_CONFIRM_EDIT_COUNT" : "GDR_ITEMMALL_CONFIRM_EDIT_COUNT"]!,
					iconNode = page[confirm ? "GDR_MBS_CONFIRM_BUY_ITEM_ICON" : "GDR_ITEMMALL_CONFIRM_BUY_ITEM_ICON"]!;
				authoredText( name, mx, my, item?.name ?? "" );
				if ( confirm ) {
					authoredText(
						page.GDR_MBS_CONFIRM_EDIT_PRICE!,
						mx,
						my,
						quote?.total == null ? "" : moneyPresentation( quote.total.toString() ).text
					);
					for (
						const key of [
							"GDR_MBS_CONFIRM_STA_PRICE",
							"GDR_MBS_CONFIRM_STA_GOLD",
							"GDR_MBS_CONFIRM_STA_COUNT"
						]
					) {
						const node = page[key]!;
						authoredText( node, mx, my, hudCopy( node.text ) );
					}
				} else {
					// Port-only, not native (v1.696 interface, #5118): use the later price row.
					const row = v1696Resources.window( "ifitemmallconfirmslot" ) ??
						hud.data()!.windows.ifitemmallconfirmslot!;
					// 6BD2FD supplies L"%d" to the currency-row editor. Inventory's grouped,
					// threshold-colored money control is a different native presentation.
					// One row per price (merchantPriceRows): "Price" heads the first.
					const rows = priceRows.length ? priceRows : [ { currency: 0, amount: null } ];
					for ( const [index, price] of rows.entries() ) {
						const ry = my + 100 + index * MERCHANT_PRICE_ROW_STEP;
						nativePage( row, mx, ry, [ 3, 4, 5, 10 ] );
						authoredText( row.GDR_ITEMMALL_CONFIRM_EDIT!, mx, ry, price.amount?.toString() ?? "" );
						if ( index === 0 ) {
							authoredText(
								row.GDR_ITEMMALL_CONFIRM_STA_1!,
								mx,
								ry,
								hudCopy( "UIIT_CTL_WARENETWORK_RESULT_PRICE" )
							);
						}
						authoredText(
							row.GDR_ITEMMALL_CONFIRM_STA_2!,
							mx,
							ry,
							merchantPriceLabel( price.currency, hudCopy( "UIIT_STT_GOLD" ) )
						);
					}
					authoredText( page.GDR_ITEMMALL_CONFIRM_STA_COUNT!, mx, my, hudCopy( "UIIT_STT_AMOUNT" ) );
				}
				const icon = iconPath( item?.icon );
				if ( icon ) authoredImage( { ...iconNode, texture: icon }, mx, my );
				if ( quantityMode !== "hidden" ) {
					const r = authoredClientRect( amount, mx, my ),
						quantity = shopChoice?.kind === "buyback" ? String( quote?.quantity ?? "" ) : shopQuantity;
					const editing = quantityMode === "editable" && !locked && focus === "shop-quantity";
					const textWidth = text.run( quantity ).width,
						left = r[0] +
							(amount.hAlign === 2 ?
								r[2] - textWidth :
								amount.hAlign === 1 ?
								Math.trunc( (r[2] - textWidth) / 2 ) :
								0),
						start = Math.min( ...selection, quantity.length ),
						end = Math.min( Math.max( ...selection ), quantity.length ),
						before = text.run( quantity.slice( 0, start ) ).width,
						through = text.run( quantity.slice( 0, end ) ).width;
					if ( editing && end > start ) {
						rect(
							[ left + before, r[1], through - before, r[3] ],
							[ 59 / 255, 69 / 255, 122 / 255, 1 ],
							"",
							[ 0, 0, 1, 1 ],
							r
						);
					}
					quads.push(
						...text.quads( quantity, r, r, amount.color, {
							fontIndex: amount.fontIndex,
							hAlign: amount.hAlign,
							vAlign: amount.vAlign,
							overflow: "clip"
						} )
					);
					if ( editing && caretVisible ) {
						rect( [ Math.min( r[0] + r[2] - 2, left + through ), r[1], 2, r[3] ], amount.color, "", [
							0,
							0,
							1,
							1
						], r );
					}
					if ( quantityMode === "editable" ) {
						controls.push( {
							id: "shop-quantity",
							label: hudCopy( "UIIT_STT_AMOUNT" ),
							rect: authoredRect( amount, mx, my ),
							kind: "text",
							value: shopQuantity,
							maxLength: 5,
							disabled: locked,
							textAlign: authoredEditAlign( amount.hAlign ),
							textInsets: amount.client
						} );
					}
				}
				if ( quantityMode === "editable" ) {
					for (
						const [suffix, id, delta] of [ [ "UP", "shop-quantity-up", 1 ], [
							"DOWN",
							"shop-quantity-down",
							-1
						] ] as const
					) {
						const node =
							page[(confirm ? "GDR_MBS_CONFIRM_SPINBTN_" : "GDR_ITEMMALL_CONFIRM_SPINBTN_") + suffix]!;
						authoredButton(
							node,
							mx,
							my,
							id,
							"",
							locked || !quote || Number( shopQuantity ) + delta < 1 ||
								Number( shopQuantity ) + delta > quote.maximum
						);
					}
				}
				const ok = confirm ?
						page.GDR_MBS_CONFIRM_BTN_SELL! :
						{ ...page.GDR_ITEMMALL_CONFIRM_BTN_BUY!, rect: [ 82, 137 + extraRows, 0, 0 ] as UiRect },
					cancel = confirm ?
						page.GDR_MBS_CONFIRM_BTN_CANCEL! :
						{ ...page.GDR_ITEMMALL_CONFIRM_BTN_CANCEL!, rect: [ 170, 137 + extraRows, 0, 0 ] as UiRect },
					caption = quote?.disposal ? "Destroy" : hudCopy(
						shopChoice?.kind === "sell" ?
							"UIIT_STT_SELL" :
							shopChoice?.kind === "buyback" ?
							"UIIT_STT_RE_BUY_OBJECT" :
							"UIIT_STT_BUY"
					);
				authoredLabeledButton(
					ok,
					mx,
					my,
					"shop-trade",
					caption,
					locked || !quote?.valid || game.target !== shop.npc
				);
				authoredLabeledButton( cancel, mx, my, "shop-cancel", hudCopy( "UIIT_CTL_CANCEL" ), locked );
				endWindow( flexible ? admission : [ admission[0], 0, 0, admission[3] ], "modal:" + panel );
			}
			const saleAsk = worldVisible && hud.data() ? cosHud.saleAsk() : null;
			if ( saleAsk && game ) {
				// CIFCOSStatus_OpenUseItemQuantityDialog (6A9F50): store mode 9,
				// quantity mode 2 (a fixed count), centred on the screen, with the
				// row's name, its price dword and its icon.
				const admission = beginWindow(),
					layout = messageBox( w, h, 327, 175, null ),
					[mx, my] = layout.frame,
					page = merchantDialogPage( hud.data()!.windows.ifmessagebox!, true ),
					reference = hud.data()!.cosReferences.get( saleAsk.refObjId ),
					name = view?.entities.find( e => e.gid === saleAsk.gid )?.name ??
						game.cosRecords?.find( r => r.gid === saleAsk.gid )?.name ?? "";
				prompt();
				frameDraw.messageChrome( drawFrame, layout, hudCopy( "UIIT_STT_CONFIRM_BOX" ) );
				nativePage( page, mx, my, [ 78, 79, 80, 81, 82, 83, 84, 85, 86, 87 ] );
				authoredText( page.GDR_MBS_CONFIRM_EDIT_ITEM_NAME!, mx, my, name );
				authoredText(
					page.GDR_MBS_CONFIRM_EDIT_PRICE!,
					mx,
					my,
					moneyPresentation( String( saleAsk.price ) ).text
				);
				authoredText( page.GDR_MBS_CONFIRM_EDIT_COUNT!, mx, my, "1" );
				for (
					const key of [
						"GDR_MBS_CONFIRM_STA_PRICE",
						"GDR_MBS_CONFIRM_STA_GOLD",
						"GDR_MBS_CONFIRM_STA_COUNT"
					]
				) {
					const node = page[key]!;
					authoredText( node, mx, my, hudCopy( node.text ) );
				}
				const icon = iconPath( reference?.icon );
				if ( icon ) authoredImage( { ...page.GDR_MBS_CONFIRM_BUY_ITEM_ICON!, texture: icon }, mx, my );
				authoredLabeledButton(
					page.GDR_MBS_CONFIRM_BTN_SELL!,
					mx,
					my,
					"cos-sale-trade",
					hudCopy( "UIIT_STT_SELL" ),
					!!game.inventoryPending
				);
				authoredLabeledButton(
					page.GDR_MBS_CONFIRM_BTN_CANCEL!,
					mx,
					my,
					"cos-sale-cancel",
					hudCopy( "UIIT_CTL_CANCEL" )
				);
				endWindow( flexible ? admission : [ admission[0], 0, 0, admission[3] ], "modal:cos-sale" );
			}
			if (
				worldVisible && guildDialog && hud.data() && game &&
				(guildDialog === "academy-notice" ? game.academy?.member : game.social?.guild)
			) {
				const admission = beginWindow(),
					donate = guildDialog === "donate",
					academyNotice = guildDialog === "academy-notice",
					notice = guildDialog === "notice" || academyNotice,
					layoutName = notice ?
						"ifguildnotifywrite" :
						donate ?
						"ifguildpointup" :
						guildDialog === "role" ?
						"ifguildpositiongrant" :
						null;
				const width = notice ? 440 : donate ? 360 : guildDialog === "role" ? 286 : 308,
					height = notice ? 310 : donate ? 240 : guildDialog === "role" ? 310 : 148,
					mx = Math.max( 0, (w - width) / 2 ),
					my = Math.max( 0, (h - height) / 2 );
				prompt();
				paths.push( ...partyProposalAssets() );
				quads.push(
					...normalTile(
						[ mx + 16, my + 40, width - 32, height - 56 ],
						MESSAGE_TILE_URL,
						resources.size( MESSAGE_TILE_URL ),
						full
					),
					...frameRing(
						[ mx, my, width, height ],
						frameParts().map( framePart( MESSAGE_FRAME ) ),
						PARTS.map( p => resources.size( nativeImage( MESSAGE_FRAME + p + ".ddj" ) ) ),
						full
					)
				);
				if ( layoutName ) {
					const page = hud.data()!.windows[layoutName]!;
					nativePage(
						academyNotice ?
							Object.fromEntries(
								Object.entries( page ).map( (
									[key, node]
								) => [ key, node.id === 53 ? { ...node, text: "UIIT_CTL_TC_COMMON" } : node ] )
							) :
							page,
						mx,
						my,
						notice ? [ 2 ] : donate ? [ 610, 612, 613, 614, 615 ] : []
					);
					if ( notice ) {
						const reminder = Object.values( page ).find( node => node.id === 2 )!;
						authoredText(
							reminder,
							mx,
							my,
							noticeText( hudCopy, {
								key: reminder.text,
								value: 0,
								arguments: [ String( socialContents.length ), "1023" ]
							} ),
							true
						);
					}
					const grantGuild = game?.social?.guild,
						grantChoices = fortressGrantChoices(
							grantGuild?.members.map( member => member.role ?? 0 ) ?? [],
							!!grantGuild && !!game?.fortress?.wars.some( row => row.name === grantGuild.name )
						);
					if ( guildDialog === "role" ) {
						const roles = [
							"SUBCOMMANDER",
							"BATTLEMANAGER",
							"PRODUCTMANAGER",
							"TRAINERMANAGER",
							"ENGINEER",
							"POSITION_NOT"
						];
						quads.push(
							...text.quads(
								hudCopy( "UIIT_STT_GUILD_POSITION" ),
								[ mx + 10, my + 12, width - 20, 14 ],
								full,
								white,
								{ hAlign: 1 }
							)
						);
						roles.forEach( ( role, index ) => {
							const label = Object.values( page ).find( node => node.id === 712 + index )!,
								title = hudCopy( "UIIT_STT_FORT_GUILD_" + role ),
								choice = grantChoices[index];
							// Client 5F5524 reddens a title whose radio it disables.
							authoredText(
								choice?.enabled === false ? { ...label, color: tooltipColor( 0xffff4a4a ) } : label,
								mx,
								my,
								choice ? title + " (" + choice.remaining + ")" : title,
								true
							);
						} );
					}
					if ( donate ) {
						for ( const id of [ 610, 612, 613, 614, 615 ] ) {
							const node = Object.values( page ).find( node => node.id === id )!;
							authoredText(
								node,
								mx,
								my,
								id === 610 ?
									noticeText( hudCopy, {
										key: node.text,
										value: 0,
										arguments: [ String( Number( socialAmount ) || 0 ) ]
									} ) :
									hudCopy( node.text ),
								true
							);
						}
					}
					for ( const node of Object.values( page ) ) {
						if ( node.type === "CIFEdit" ) {
							partyEdit(
								node,
								mx,
								my,
								notice ? (node.id === 10 ? "social-subject" : "social-contents") : "social-amount",
								notice ? (node.id === 10 ? socialSubject : socialContents) : socialAmount,
								notice ? (node.id === 10 ? 127 : 1023) : 10
							);
						}
						if ( node.type === "CIFButton" ) {
							const cancel = node.name.includes( "CANCEL" ),
								id = cancel ?
									"guild-dialog-close" :
									notice ?
									(academyNotice ? "academy-notice-submit" : "guild-notice") :
									donate ?
									"guild-donate" :
									"guild-role";
							authoredLabeledButton(
								node,
								mx,
								my,
								id,
								hudCopy( node.text ),
								// No SP comparison: native 5F4B00/5F49F0 have none, and an
								// OK greyed by it gave no reason (#4413); the server's
								// 0xB40F refusal names the SP shortage.
								!cancel && (donate ?
									!/^\d+$/.test( socialAmount ) || Number( socialAmount ) < 1 :
									notice ?
									false :
									!socialMember)
							);
						}
						if ( donate && node.id === 611 ) authoredText( node, mx, my, game.social!.guild!.name );
						if ( donate && node.id === 608 ) {
							authoredText( node, mx, my, String( game.progression?.skillPoints ?? 0 ) );
						}
						if ( node.type === "CIFCheckBox" ) {
							const index = Object.values( page ).filter( n => n.type === "CIFCheckBox" ).sort( (
									a,
									b
								) => a.id - b.id
								).indexOf( node ),
								chosen = Number( socialAmount ) === fortressGrantRole( index );
							authoredImage( node, mx, my, node.texture.replace( "_off", chosen ? "_on" : "_off" ) );
							controls.push( {
								id: "guild-role-choice:" + index,
								helpText: hudCopy(
									[
										"UIIT_MSG_TP_FORT_GUILD_SUBCOMMANDER",
										"UIIT_MSG_TP_FORT_GUILD_BATTLEMANAGER",
										"UIIT_MSG_TP_FORT_GUILD_PRODUCTMANAGER",
										"UIIT_MSG_TP_FORT_GUILD_TRAINERMANAGER",
										"UIIT_MSG_TP_FORT_GUILD_ENGINEER"
									][index] ?? ""
								),
								label: node.name,
								rect: authoredRect( node, mx, my ),
								kind: "button",
								selected: chosen,
								disabled: grantChoices[index]?.enabled === false
							} );
						}
					}
				} else {
					const r: UiRect = [ mx + 28, my + 65, 252, 20 ];
					// Inference: the native name-grant input uses shared message chrome;
					// retain its title and an opaque edit field rather than an invisible hit box.
					quads.push(
						...text.quads(
							hudCopy( "UIIT_CTL_GUILD_NAME_GRANT" ),
							[ mx + 10, my + 12, width - 20, 14 ],
							full,
							white,
							{ hAlign: 1 }
						)
					);
					image( r, nativeImage( ROOT + "interface/messagebox/msgbox_blackbox.ddj" ) );
					controls.push( {
						id: "social-name",
						label: hudCopy( "UIIT_CTL_GUILD_NAME_GRANT" ),
						rect: r,
						kind: "text",
						value: socialName,
						maxLength: 12
					} );
					quads.push( ...text.quads( socialName, r, r, white, { overflow: "clip" } ) );
					button(
						"guild-title",
						hudCopy( "UIIT_CTL_CONFIRM" ),
						mx + 75,
						my + 108,
						76,
						!socialName || !socialMember
					);
					button( "guild-dialog-close", hudCopy( "UIIT_CTL_CANCEL" ), mx + 155, my + 108, 76 );
				}
				endWindow( flexible ? admission : [ admission[0], 0, 0, admission[3] ], "modal:" + panel );
			}
			guildWarHud.reconcile( game?.social );
			const warDialog = guildWarHud.state(), warInvite = game?.social?.invitation?.war;
			if ( worldVisible && hud.data() && !warInvite && warDialog.mode === "surrender" ) {
				questionBox( {
					caption: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
					question: {
						lines: [
							hudCopy( "UIIT_MSG_GUILDWAR_SANCTION_ENDWAR_01" ).replace( "%s", () => warDialog.enemy ),
							hudCopy( "UIIT_MSG_GUILDWAR_SANCTION_ENDWAR_02" )
						]
					},
					yes: "war-confirm",
					no: "war-cancel"
				} );
			} else if ( worldVisible && hud.data() && (warDialog.mode !== "closed" || warInvite) ) {
				const input = !warInvite && warDialog.mode === "input";
				const terms = warInvite ?? warDialog.terms,
					width = 350,
					height = input ? 257 : 222;
				const x = Math.floor( (w - width) / 2 ), y = Math.floor( (h - height) / 2 );
				const layout = hud.data()!
					.windows[warInvite ? "ifguildwaragree" : input ? "ifguildwarrequest" : "ifguildwarconfirm"]!;
				const at = ( id: number ) => Object.values( layout ).find( n => n.id === id )!;
				const put = ( id: number, value: string ) => {
					if ( at( id ) ) authoredText( at( id ), x, y, value );
				};
				const unlimited = hudCopy( "UIIT_CTL_GUILDWAR_UNLIMITED" );
				const choice = ( id: number, value: number ) =>
					id === 23 ?
						value === 0 ? unlimited : String( warScoreLimits()[value] ) :
						value === [ 31, 24, 6 ][id - 24] ?
						unlimited :
						String( id === 26 ? value * 10 : value ) + " " +
						hudCopy( id === 24 ? "PARAM_DAY" : id === 25 ? "UIIT_STT_HOUR" : "UIIT_STT_MINUTE" );
				const promptMark = prompt();
				const root = hud.data()!.root.GDR_REQUEST_GUILDWAR!;
				nativeFrame(
					{
						...root,
						texture: MESSAGE_FRAME_TEXTURE,
						rect: [ 0, 0, width, height ]
					},
					x,
					y,
					hudCopy(
						warInvite ? "UIIT_STT_AGREEMENT_BOX" : input ? "UIIT_STT_INPUT_BOX" : "UIIT_STT_CONFIRM_BOX"
					),
					warInvite ? "invite-close" : "war-close"
				);
				nativePage( layout, x, y, [ 5, 6, 10, 11, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 40, 55, 56 ] );
				if ( input ) {
					for ( const id of [ 10, 29, 30, 31, 32, 56 ] ) {
						if ( at( id ) ) put( id, hudCopy( at( id ).text ) );
					}
					put( 40, String( terms.stake ) );
					partyEdit( at( 55 ), x, y, "war-name", warDialog.draft.name, 12 );
					authoredButton( at( 28 ), x, y, "war-money-open", hudCopy( "UIIT_STT_AMOUNT_MONEY" ) );
					const values = [
						warDialog.draft.scoreIndex,
						warDialog.draft.days,
						warDialog.draft.hours,
						warDialog.draft.minutes
					];
					for ( const [i, value] of values.entries() ) {
						comboBox(
							authoredRect( at( 23 + i ), x, y ),
							"war-combo:" + (23 + i),
							choice( 23 + i, value ),
							choice( 23 + i, value )
						);
					}
				} else {
					for ( const id of [ 11, 27, 28, 29, 30 ] ) put( id, hudCopy( at( id ).text ) );
					put( 10, hudCopy( at( 10 ).text ).replace( "%s", () => terms.name ) );
					for ( const id of [ 23, 24, 25, 26 ] ) authoredChrome( at( id ), x, y );
					put( 31, choice( 23, terms.scoreIndex ) );
					put( 40, String( terms.stake ) );
					put(
						32,
						terms.period >= WAR_UNLIMITED ?
							unlimited :
							[
								choice( 24, terms.period >>> 10 & 31 ),
								choice( 25, terms.period >>> 15 & 31 ),
								choice( 26, (terms.period >>> 20 & 63) / 10 )
							].join( " " )
					);
				}
				authoredLabeledButton(
					at( 5 ),
					x,
					y,
					warInvite ? "invite-accept" : "war-confirm",
					hudCopy( at( 5 ).text ),
					// 619620 refuses a bad name or stake with its own notices
					// (guildWarNameRefusal), so only an empty period disables OK.
					warInvite ? Number( game?.progression?.gold ?? 0 ) < terms.stake : input && terms.period === 0
				);
				authoredLabeledButton(
					at( 6 ),
					x,
					y,
					warInvite ? "invite-refuse" : "war-cancel",
					hudCopy( at( 6 ).text )
				);
				if ( input && warDialog.combo ) {
					const id = warDialog.combo,
						count = [ 8, 32, 25, 7 ][id - 23]!,
						visible = id === 23 ? 8 : 7,
						first = Math.min( warDialog.comboOffset, count - visible );
					const r = authoredRect( at( id ), x, y ),
						list: UiRect = [ r[0], r[1] + 20, r[2], visible * 18 ];
					rect( list, [ 0, 0, 0, 1 ] );
					blocks.push( list );
					for ( let i = 0; i < visible; i++ ) {
						const value = first + i,
							cell: UiRect = [ list[0], list[1] + i * 18, list[2] - (count > visible ? 16 : 0), 18 ];
						quads.push( ...text.quads( choice( id, value ), cell, cell, white ) );
						controls.push( {
							id: "war-choice:" + value,
							label: choice( id, value ),
							rect: cell,
							kind: "button"
						} );
					}
					if ( count > visible ) {
						const scroll = chatScrollbar(
							"war-combo",
							[ list[0] + list[2] - 16, list[1] + 16, 16, list[3] - 48 ],
							count,
							visible,
							count - visible - first,
							resources.size,
							full,
							hover,
							pressed
						);
						paths.push( ...scroll.paths );
						quads.push( ...scroll.quads );
						controls.push( ...scroll.controls );
					}
				}
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			if ( worldVisible && warDialog.result ) {
				const result = warDialog.result,
					value = noticeText( hudCopy, { key: result.key, value: 0, arguments: result.names } ) +
						(result.additionalKey ? "\n" + hudCopy( result.additionalKey ) : "");
				const box = noticeDialog( w, h, value, value => text.run( value ).width );
				const promptMark = prompt();
				frameDraw.messageChrome( drawFrame, box, hudCopy( "UIIT_STT_EVENTGUIDE" ) );
				for ( const [i, line] of box.lines.entries() ) {
					quads.push(
						...text.quads( line, [ box.body[0], box.body[1] + i * 23, box.body[2], 23 ], full, white, {
							hAlign: 1
						} )
					);
				}
				button(
					"war-result-close",
					hudCopy( "UIIT_CTL_CONFIRM" ),
					...box.confirm.slice( 0, 3 ) as [number, number, number]
				);
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			const unionAsk = unionHud.question();
			if ( worldVisible && unionAsk ) {
				// 5F7670 asks through a 6888C0 simple message box (both calls,
				// 5F778A and 5F7817), not the MsgBoxINIF proposal geometry.
				const title = unionAsk.kind === "exit" ?
						"UIIT_STT_GUILD_RESPECT_ALLY_EXIT" :
						"UIIT_STT_GUILD_RESPECT_ALLY_EXPULSION",
					question = unionAsk.kind === "exit" ?
						hudCopy( "UIIT_MSG_GUILD_QUESTION_ALLY_EXIT" ) :
						hudCopy( "UIIT_MSG_QUESTION_GUILD_RESPECT_ALLY_EXPEL" ).replace( "%s", () => unionAsk.name );
				const promptMark = prompt();
				simpleMessageBox( {
					title: hudCopy( title ),
					lines: [ question ],
					yes: "union-ask-yes",
					no: "union-ask-no"
				} );
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			const socialAsk = socialQuestion(
				confirmSocial,
				game?.social?.guild,
				socialMember,
				grantAsk,
				game?.social
			);
			if ( confirmSocial === "party-appoint" && !socialAsk ) confirmSocial = "";
			if ( worldVisible && socialAsk ) {
				const promptMark = prompt();
				simpleMessageBox( {
					title: hudCopy( socialAsk.title ),
					lines: socialAsk.lines.map( line => {
						let index = 0;
						return hudCopy( line.key ).replace( /%s/g, () => line.args?.[index++] ?? "" );
					} ),
					yes: "social-confirm-yes",
					no: "social-confirm-no"
				} );
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			if ( worldVisible && crestDeleteAsk ) {
				// 52F460 types 0x16/0x19 (#2282): the confirm box title and
				// the one-line question whether to delete the emblem.
				const promptMark = prompt();
				simpleMessageBox( {
					title: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
					lines: [ hudCopy( crestDeleteKeys( crestDeleteAsk.kind ).confirm ) ],
					yes: "crest-delete-yes",
					no: "crest-delete-no"
				} );
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			const transfer = worldVisible && prize.question();
			if ( transfer ) {
				const promptMark = prompt();
				simpleMessageBox( transfer );
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			if ( worldVisible && collectionBook.state().ask ) {
				// The v1.188 Collection Book (#4898, port choice 2): the native
				// confirm box's title and its one-line question before the
				// talisman's ordinary use registers it.
				const promptMark = prompt();
				simpleMessageBox( {
					title: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
					lines: [ hudCopy( "UIIT_MSG_COLLECTION_WINDOW_RECORD_CONFIRM" ) ],
					yes: "collection-book-yes",
					no: "collection-book-no"
				} );
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			if ( worldVisible && crestRegisterAsk ) {
				// 52F460 types 0x15/0x18 (#2282): the register box's own
				// title and its USER_CREST/FILE/FOLDER instruction lines.
				const promptMark = prompt();
				const registerKeys = crestRegisterKeys( crestRegisterAsk.kind );
				simpleMessageBox( {
					title: hudCopy( registerKeys.title ),
					lines: registerKeys.lines.map( key => hudCopy( key ) ),
					yes: "crest-register-yes",
					no: "crest-register-no"
				} );
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			if ( worldVisible && recallConfirm !== null ) {
				// 5C82D0 / 52F460 type 5 retain the 308x148 MsgBoxINIF geometry.
				const region = String( game?.pose?.regionId ?? 0 ),
					town = hud.data()?.zones[region] ?? hudCopy( region );
				questionBox( {
					caption: hudCopy( "UIIT_STT_AGREEMENT_BOX" ),
					question: {
						lines: [
							hudCopy( "UIIT_MSG_MSGBOX_SETREBIRTH_CURPOS" ).replace( "%s", town ),
							hudCopy( "UIIT_MSG_MSGBOX_SETREBIRTH_ASKCERTIFY" )
						]
					},
					yes: "recall-confirm",
					no: "recall-cancel"
				} );
			}
			if ( !game?.npcConversation || game.npcConversation.phase !== "menu" ) jobHud.reset();
			// A closed or answered talk forgets the arena manager's page.
			if ( !game?.npcConversation || game.npcConversation.phase !== "menu" ) battleArena.closeTalkPage();
			const productionAsk = fortressProductionHud.question(), productionBox = hud.data()?.windows.ifmessagebox;
			if ( worldVisible && productionAsk && productionBox ) {
				// 656CA0 / 65C6D0 open CIFMessageBox kind 0xC (MsgBoxMakeItem) or 0xD
				// (MsgBoxMakeItemCancel); 52C870 modes 0xA and 0xB fill them.
				const making = productionAsk.kind === "make", base = making ? 110 : 120;
				const layout = messageBox( w, h, FORTRESS_PRODUCTION_BOX[0], FORTRESS_PRODUCTION_BOX[1] ),
					[fx, fy] = layout.frame;
				const section = Object.fromEntries(
					Object.entries( productionBox ).filter( ( [, row] ) => row.id >= base && row.id <= base + 6 )
				);
				const at = ( id: number ) => Object.values( section ).find( row => row.id === id );
				const item = making ?
					productionAsk.item :
					fortressProductionItems().find( row => row.refObjId === productionAsk.order.refObjId );
				const promptMark = prompt();
				frameDraw.messageChrome( drawFrame, layout, hudCopy( "UIIT_STT_CONFIRM_BOX" ) );
				nativePage( section, fx, fy, [ base, base + 1, base + 4, base + 6 ] );
				const main = at( base + 4 );
				if ( main ) {
					authoredText(
						main,
						fx,
						fy,
						hudCopy(
							making ? "UIIT_MSG_FORT_SMITH_PRODUCT_WINDOW" : "UIIT_MSG_FORT_SMITH_PRODUCT_CANCEL_WINDOW"
						).replace( "%s", item?.name ?? "" )
					);
				}
				const edit = at( base + 6 );
				if ( edit && productionAsk.kind === "make" ) {
					partyEdit(
						edit,
						fx,
						fy,
						FORTRESS_PRODUCTION_COUNT,
						productionAsk.count,
						FORTRESS_PRODUCTION_COUNT_LENGTH
					);
				} else if ( edit && productionAsk.kind === "cancel" ) {
					// 52DC80 disables the edit and prints the order's count in it.
					authoredText( edit, fx, fy, String( productionAsk.order.count ) );
				}
				for (
					const [id, control] of [
						[ base + 1, "fortress-production-yes" ],
						[ base, "fortress-production-no" ]
					] as const
				) {
					const node = at( id );
					if ( node ) {
						authoredLabeledButton(
							{ ...node, rect: [ node.rect[0], node.rect[1], 76, 24 ] },
							fx,
							fy,
							control,
							hudCopy( node.text ),
							control === "fortress-production-yes" && productionAsk.kind === "make" &&
								!Number( productionAsk.count )
						);
					}
				}
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			const taxAsk = fortressTaxHud.question(), taxBox = hud.data()?.windows.ifmessagebox;
			if ( worldVisible && taxAsk && taxBox ) {
				// 665BA0 opens CIFMessageBox kind 0xA (MsgBoxTaxModify, 292x178) or
				// 0xB (MsgBoxTaxLevy, 286x151); 52C870 modes 8 and 9 fill it.
				const modify = taxAsk.kind === "rate", prefix = modify ? "GDR_MB_TAX_MODIFY_" : "GDR_MB_TAX_LEVY_";
				const layout = messageBox( w, h, modify ? 292 : 286, modify ? 178 : 151 ), [fx, fy] = layout.frame;
				const section = Object.fromEntries(
					Object.entries( taxBox ).filter( ( [name] ) => name.startsWith( prefix ) )
				);
				const at = ( id: number ) => Object.values( section ).find( row => row.id === id );
				const promptMark = prompt();
				frameDraw.messageChrome( drawFrame, layout, hudCopy( "UIIT_STT_CONFIRM_BOX" ) );
				nativePage( section, fx, fy, modify ? [ 100, 101 ] : [ 94, 95, 96 ] );
				if ( taxAsk.kind === "rate" ) {
					const context = fortressTaxHud.context();
					const row = view?.gameplay?.fortress?.fortresses.find( r => r.id === context?.fortress );
					for (
						const [id, key, value] of [
							[
								104,
								"UIIT_MSG_FORT_MANAGER_TAXCHANGE_WINDOW1",
								row?.nameStrId ? hudCopy( row.nameStrId ) : ""
							],
							[ 105, "UIIT_MSG_FORT_MANAGER_TAXCHANGE_WINDOW2", String( taxAsk.from ) ],
							[ 106, "UIIT_MSG_FORT_MANAGER_TAXCHANGE_WINDOW3", String( taxAsk.to ) ]
						] as const
					) {
						const line = at( id );
						if ( line ) {
							authoredText(
								line,
								fx,
								fy,
								noticeText( hudCopy, { key, value: 0, arguments: [ value ] } )
							);
						}
					}
				} else {
					const edit = at( 94 );
					if ( edit ) {
						partyEdit( edit, fx, fy, FORTRESS_TAX_AMOUNT, taxAsk.amount, FORTRESS_TAX_AMOUNT_LENGTH );
					}
				}
				for (
					const [id, control] of modify ?
						[ [ 101, "fortress-tax-yes" ], [ 100, "fortress-tax-no" ] ] as const :
						[ [ 96, "fortress-tax-yes" ], [ 95, "fortress-tax-no" ] ] as const
				) {
					const node = at( id );
					if ( node ) {
						authoredLabeledButton(
							{ ...node, rect: [ node.rect[0], node.rect[1], 76, 24 ] },
							fx,
							fy,
							control,
							hudCopy( node.text ),
							control === "fortress-tax-yes" && taxAsk.kind === "collect" && !taxAsk.amount
						);
					}
				}
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			// Port-only (#5341): the introduction edit prompt, the guild-create
			// input box (52E4F0 kind 4, mode 2) over the introduction window.
			const introDraft = fortressIntroHud.draft(), introInsertPage = hud.data()?.stallTextPage;
			if ( worldVisible && introDraft !== null && introInsertPage ) {
				const promptMark = prompt();
				insertMessage( {
					mode: 2,
					prompt: hudCopy( "UIIT_PORT_FORTRESS_INTRO_PROMPT" ),
					id: FORTRESS_INTRO_TEXT,
					value: introDraft,
					limit: FORTRESS_INTRO_MAX_BYTES,
					buttons: [ "fortress-intro-yes", "fortress-intro-no" ]
				} );
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			const fortressAsk = fortressWarHud.question(), staffAsk = fortressStaffHud.question();
			if ( worldVisible && (fortressAsk || staffAsk) ) {
				// CIFFortressWarApplyWndSlot_OpenConfirmMsgBox (664210) and
				// CIFNpcTalk_ShowJobGuildMsgBox (5D3880) show these as plain text in
				// CGInterface_ShowSimpleMessageBox, so 52BCF0 grows the box to its
				// widest line ("[%s] Do you want to cancel the application for
				// occupation?" is about 390 px); 6649C0 takes the answer.
				const row = view?.gameplay?.fortress?.fortresses.find( r => r.id === fortressAsk?.fortress ),
					name = row?.nameStrId ? hudCopy( row.nameStrId ) : "";
				const message = fortressWarFormat(
					hudCopy(
						staffAsk ?
							"UIIT_MSG_FORT_MANAGER_EMPLOY_WINDOW" :
							fortressWarQuestionKey( fortressAsk!.question )
					),
					staffAsk ?
						[
							hudCopy(
								"SN_FORTRESS_MANAGER_NPC_NAME_" +
									(staffAsk.flag === 1 ?
										"BATTLEAID" :
										staffAsk.flag === 2 ?
										"SMITH" :
										"TRAINER")
							),
							FORTRESS_STAFF_FEE_GOLD,
							FORTRESS_STAFF_FEE_GP
						] :
						[ name, row?.requestFee ?? 0 ]
				);
				const promptMark = prompt();
				simpleMessageBox( {
					title: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
					lines: message.split( "\n" ),
					yes: staffAsk ? "fortress-staff-yes" : "fortress-war-yes",
					no: staffAsk ? "fortress-staff-no" : "fortress-war-no"
				} );
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			const jobAsk = jobHud.confirm(), aliasWindow = jobHud.alias(), aliasData = hud.data();
			if ( worldVisible && aliasWindow && aliasData?.windows.ifjobalias && aliasData.root.GDR_JOB_ALIAS ) {
				// CIFJobAlias (ginterface GDR_JOB_ALIAS, resinfo ifjobalias.txt) as
				// CIFJobAlias_OpenForMode (645E90) dresses it: the create or modify
				// title and size, the AliasModify cost row (level x 50,000 gold) only
				// to modify, Check until the name is checked and OK only after
				// (646110 / 646340).
				const admission = beginWindow(),
					root = aliasData.root.GDR_JOB_ALIAS,
					height = aliasWindow.modify ? JOB_ALIAS_MODIFY_HEIGHT : root.rect[3],
					page: AuthoredLayout = Object.fromEntries(
						Object.entries( aliasData.windows.ifjobalias ).filter( ( [, node] ) =>
							aliasWindow.modify || !JOB_ALIAS_MODIFY_ROW.includes( node.id )
						).map( ( [key, node] ) => [
							key,
							{
								...node,
								// 645E90 creates the AliasModify section after the window's
								// own, so its frame, tile and label paint over the grown
								// background tile; the hud copy carries no section order.
								creationSection: JOB_ALIAS_MODIFY_ROW.includes( node.id ) ? 1 : 0,
								...(node.id === JOB_ALIAS_BG && aliasWindow.modify ?
									{
										rect: [
											node.rect[0],
											node.rect[1],
											node.rect[2],
											JOB_ALIAS_MODIFY_BG_HEIGHT
										] as UiRect
									} :
									{})
							}
						] )
					),
					nodes = Object.values( page ),
					byId = ( id: number ) => nodes.find( n => n.id === id ),
					[px, py] = windowOrigin( JOB_ALIAS_PANEL, [
						Math.max( 0, (w - root.rect[2]) / 2 ),
						Math.max( 0, (h - height) / 2 ),
						root.rect[2],
						height
					] );
				nativeFrame(
					{ ...root, rect: [ root.rect[0], root.rect[1], root.rect[2], height ] as UiRect },
					px,
					py,
					hudCopy( aliasWindow.modify ? "UIIT_PAG_ALIAS_MODIFY" : "UIIT_PAG_ALIAS_CREATE" ),
					"job-alias-close"
				);
				nativePage( page, px, py, [
					JOB_ALIAS_EDIT,
					JOB_ALIAS_CHECK_BUTTON,
					JOB_ALIAS_OK_BUTTON,
					JOB_ALIAS_CANCEL_BUTTON,
					JOB_ALIAS_COST
				] );
				const edit = byId( JOB_ALIAS_EDIT ), cost = byId( JOB_ALIAS_COST );
				if ( edit ) partyEdit( edit, px, py, "job-alias-text", aliasWindow.text, JOB_ALIAS_MAX_LENGTH );
				if ( cost ) {
					authoredText(
						cost,
						px,
						py,
						groupedNumber( (view?.gameplay?.progression?.level ?? 0) * JOB_ALIAS_MODIFY_GOLD_PER_LEVEL )
					);
				}
				for (
					const [id, control, disabled] of [
						[ JOB_ALIAS_CHECK_BUTTON, "job-alias-check", !!aliasWindow.checked ],
						[ JOB_ALIAS_OK_BUTTON, "job-alias-ok", !aliasWindow.checked ],
						[ JOB_ALIAS_CANCEL_BUTTON, "job-alias-cancel", false ]
					] as const
				) {
					const node = byId( id );
					if ( !node ) continue;
					authoredLabeledButton( node, px, py, control, hudCopy( node.text ), disabled );
				}
				// Inferred: the talk holds input while the window is open (see the
				// event handler), so the world behind it takes no click.
				if ( !flexible ) blocks.push( full );
				endWindow( admission, "service:" + JOB_ALIAS_PANEL );
			}
			const judgeSatisfaction = academyHud.judge();
			if (
				worldVisible && judgeSatisfaction !== null && aliasData?.windows.ifapprenticeshipjudge &&
				aliasData.root.GDR_APPRENTICESHIP_JUDGE
			) {
				// CIFApprenticeShipJudge (6E97A0): five horizontal radio buttons at
				// 70 px spacing (param1 "5,70", wire 4..0), Confirm (30) and Cancel (31).
				const admission = beginWindow(),
					root = aliasData.root.GDR_APPRENTICESHIP_JUDGE,
					page = aliasData.windows.ifapprenticeshipjudge,
					nodes = Object.values( page ),
					byId = ( id: number ) => nodes.find( n => n.id === id ),
					jx = Math.max( 0, (w - root.rect[2]) / 2 ),
					jy = Math.max( 0, (h - root.rect[3]) / 2 );
				prompt();
				nativeFrame( root, jx, jy, hudCopy( root.text ), "academy-judge-close" );
				nativePage( page, jx, jy, [ 20, 30, 31 ] );
				const radio = byId( 20 );
				if ( radio ) {
					for ( const option of ACADEMY_JUDGE_OPTIONS ) {
						const r: UiRect = [
								jx + radio.rect[0] + option.index * 70,
								jy + radio.rect[1],
								16,
								16
							],
							selected = judgeSatisfaction === option.satisfaction,
							path = tickBoxArt( "radio", selected ),
							label = hudCopy( option.labelKey );
						image( r, path );
						quads.push( ...text.quads( label, [ r[0] + 20, r[1] + 2, 50, 12 ], full, white ) );
						controls.push( {
							id: "academy-judge-select:" + option.satisfaction,
							label,
							rect: [ r[0], r[1], 68, 16 ],
							kind: "button",
							selected
						} );
					}
				}
				const confirmBtn = byId( 30 ), cancelBtn = byId( 31 );
				if ( confirmBtn ) {
					authoredLabeledButton(
						confirmBtn,
						jx,
						jy,
						"academy-judge-confirm",
						hudCopy( confirmBtn.text )
					);
				}
				if ( cancelBtn ) {
					authoredLabeledButton(
						cancelBtn,
						jx,
						jy,
						"academy-judge-cancel",
						hudCopy( cancelBtn.text )
					);
				}
				endWindow( flexible ? admission : [ admission[0], 0, 0, admission[3] ], "modal:academy-judge" );
			}
			const academyAsk = academyHud.currentConfirm(),
				academyJoinAsk = game?.academy?.joinRequest;
			if ( worldVisible && academyJoinAsk && !academyAsk ) {
				// 769E30 -> message box kind 0xE: a student asks to join this
				// master's camp (academy-join.ts, #6205).
				const promptMark = prompt();
				simpleMessageBox( {
					title: hudCopy( "UIIT_PAG_PARTYMATCH_JOINREQUEST" ),
					lines: academyJoinBoxLines(
						academyJoinAsk,
						Object.fromEntries( ACADEMY_JOIN_BOX_KEYS.map( key => [ key, hudCopy( key ) ] ) ) as Record<
							(typeof ACADEMY_JOIN_BOX_KEYS)[number],
							string
						>
					),
					yes: ACADEMY_JOIN_YES,
					no: ACADEMY_JOIN_NO
				} );
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			if ( worldVisible && (jobAsk || aliasWindow?.confirming || academyAsk) ) {
				// 5D26F0's question boxes (types 4, 5 and 6), the alias window's
				// confirm (646470) and the academy camp confirms (5C51A0 / 5C7550).
				// CIFSimpleMessageBox_SetTextAndResize (52DB20): SML2 text renders as
				// markup (centred lines, breaks), never as raw tags.
				const message = jobWarLeaveQuestion( jobAsk?.kind, game ) ?? hudCopy(
						academyAsk ?
							academyAsk.key :
							jobAsk ?
							(jobAsk.kind === "join" ?
								"UIIT_STT_JOBGUILD_JOIN_WINDOW" :
								jobAsk.kind === "withdraw" ?
								"UIIT_STT_JOBGUILD_WITHD_WINDOW" :
								"UIIT_MSG_TC_TRAININGCAMP_OPEN") :
							aliasWindow?.modify ?
							"UIIT_STT_ALIAS_MODIFY_WINDOW" :
							"UIIT_STT_ALIAS_CREATE_WINDOW"
					),
					args = academyAsk ?
						academyAsk.args :
						jobAsk || !aliasWindow ?
						[] :
						aliasWindow.modify ?
						[
							view?.gameplay?.job?.alias ?? "",
							aliasWindow.checked,
							groupedNumber( (view?.gameplay?.progression?.level ?? 0) * JOB_ALIAS_MODIFY_GOLD_PER_LEVEL )
						] :
						[ view?.session?.character ?? "", aliasWindow.checked ];
				const filled = fillMarkup( message, args );
				const [yes, no] = academyAsk ?
					[ "academy-confirm-yes", "academy-confirm-no" ] :
					jobAsk ?
					[ "job-confirm-yes", "job-confirm-no" ] :
					[ "job-alias-yes", "job-alias-no" ];
				if ( academyAsk || jobAsk ) {
					// 5D26F0 types 4-6 and the camp confirms are CIFSimpleMessageBox
					// type 1: 52DB20 sizes the box to its widest line (600 px wrap), each
					// <br> starting a line, with Yes and No centred under them (#3550).
					const promptMark = prompt();
					simpleMessageBox( {
						title: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
						lines: markupLines( filled ),
						yes,
						no
					} );
					drawFrame.gameWindows?.capture( drawFrame, promptMark );
				} else {
					// Markup the guide layout cannot read falls back to plain text.
					let markup: ReturnType<typeof guideTokens> | null = null;
					if ( hasSml2Markup( filled ) ) {
						try {
							markup = guideTokens( filled );
						} catch {
							markup = null;
						}
					}
					const layout = guildQuestionLayout(
						w,
						h,
						markup ?
							text.guide( markup, [ 0, 0, 300, 1000 ], [ 0, 0, 300, 1000 ], white, resources.size )
								.height :
							12,
						false
					);
					const promptMark = prompt();
					frameDraw.messageChrome( drawFrame, layout, hudCopy( "UIIT_STT_CONFIRM_BOX" ) );
					if ( markup ) {
						const out = text.guide( markup, layout.name, full, white, resources.size );
						quads.push( ...out.quads );
						paths.push( ...out.paths );
					} else quads.push( ...text.quads( filled, layout.name, full, white, { hAlign: 1, vAlign: 0 } ) );
					button(
						yes,
						hudCopy( "UIIT_CTL_YES" ),
						...layout.accept.slice( 0, 3 ) as [number, number, number]
					);
					button( no, hudCopy( "UIIT_CTL_NO" ), ...layout.refuse.slice( 0, 3 ) as [number, number, number] );
					drawFrame.gameWindows?.capture( drawFrame, promptMark );
				}
			}
			if ( !game?.npcConversation || game.npcConversation.phase !== "menu" ) guildManagerHud.reset();
			else if ( game.social?.compensation !== undefined && !guildManagerHud.question() ) {
				guildManagerHud.ask( "compensation", game.npcConversation.gid, game.social.compensation );
			}
			const guildAsk = guildManagerHud.question(),
				guildField = guildManagerHud.field(),
				guildVote = guildManagerHud.vote(),
				insertPage = hud.data()?.stallTextPage;
			if ( worldVisible && (guildAsk || guildField || guildVote) ) {
				const levelPage = hud.data()?.windows.ifguildlevelup;
				const levelRoot = hud.data()?.root.GDR_GUILD_LEVEL_UP;
				const transferPage = hud.data()?.windows.ifguildmasterleave,
					transferSlot = hud.data()?.windows.ifguildmasterleaveslot;
				const transferRoot = hud.data()?.root.GDR_GUILDMASTER_LEAVE;
				const electionPage = hud.data()?.windows.ifguildmasterelection,
					electionSlot = hud.data()?.windows.ifguildmasterelectionslot,
					electionRoot = hud.data()?.root.GDR_GUILDMASTER_ELECTION;
				if ( guildVote && electionPage && electionSlot && electionRoot ) {
					// 5F0940: Create then ListWnd with seven rows; 5F0F30 fills one
					// slot per candidate 0xB332 brought (name, ballots), and Confirm
					// waits for a ticked candidate (5EFF00).
					const candidates = game?.social?.guild?.votes?.find( v => v.id === guildVote.id )?.candidates ?? [];
					const members = game?.social?.guild?.members ?? [];
					const x = Math.max( 0, (w - electionRoot.rect[2]) / 2 ),
						y = Math.max( 0, (h - electionRoot.rect[3]) / 2 );
					const at = ( id: number ) => Object.values( electionPage ).find( n => n.id === id )!;
					const promptMark = prompt();
					authoredChrome(
						{
							...electionRoot,
							type: "CIFFrame",
							rect: [ 0, 0, electionRoot.rect[2], electionRoot.rect[3] ]
						},
						x,
						y
					);
					nativePage( electionPage, x, y, [ 11, 12, 14, 22, 23, 24 ] );
					for ( const id of [ 22, 23, 24 ] ) {
						const node = at( id );
						authoredImage( node, x, y );
						authoredText( node, x, y, hudCopy( node.text ), true );
					}
					quads.push(
						...text.quads(
							hudCopy( "UIIT_CTL_MRELEASE_PROGRESSWINDOW" ),
							[ x + 10, y + 12, electionRoot.rect[2] - 21, 12 ],
							full,
							white,
							{ hAlign: 1, vAlign: 0 }
						)
					);
					// 5F0130 formats integer milliseconds / 60000 with "%d%s".
					const remaining = Math.floor( Math.max( 0, guildVote.remainingMs ) / 60000 ) +
						hudCopy( "PARAM_MINUTE" );
					authoredText( at( 14 ), x, y, remaining, true );
					controls.push( {
						id: "guild-election-remaining",
						label: remaining,
						rect: authoredRect( at( 14 ), x, y ),
						kind: "region"
					} );
					const offset = guildManagerHud.electionPosition( candidates.length );
					const slotNode = ( id: number ) => Object.values( electionSlot ).find( n => n.id === id )!;
					candidates.slice( offset, offset + 7 ).forEach( ( candidate, i ) => {
						const option = offset + i, row = at( 31 + i ), rx = x + row.rect[0], ry = y + row.rect[1];
						const name = members.find( m => m.id === candidate.id )?.name ?? "";
						nativePage( electionSlot, rx, ry );
						authoredImage( slotNode( 10 ), rx, ry );
						if ( option === guildVote.option ) {
							image( [ rx + 14, ry + 7, 16, 16 ], tickBoxArt( "check", true ) );
						}
						authoredText( slotNode( 11 ), rx, ry, name, true );
						authoredText( slotNode( 12 ), rx, ry, String( candidate.ballots ), true );
						controls.push( {
							id: "guild-election-pick:" + option,
							label: name,
							rect: [ rx, ry, 221, 23 ],
							kind: "button",
							selected: option === guildVote.option
						} );
					} );
					const scroll = chatScrollbar(
						"guild-election",
						[ x + 239, y + 80, 16, 116 ],
						candidates.length,
						7,
						Math.max( 0, candidates.length - 7 - offset ),
						resources.size,
						full,
						hover,
						pressed
					);
					paths.push( ...scroll.paths );
					quads.push( ...scroll.quads );
					controls.push( ...scroll.controls.map( c => ({ ...c, disabled: candidates.length <= 7 }) ) );
					authoredLabeledButton(
						at( 11 ),
						x,
						y,
						"guild-manager-yes",
						hudCopy( at( 11 ).text ),
						guildVote.option === null
					);
					authoredLabeledButton( at( 12 ), x, y, "guild-manager-no", hudCopy( at( 12 ).text ) );
					drawFrame.gameWindows?.capture( drawFrame, promptMark );
				} else if (
					guildField?.kind === "master-leave" && !guildField.confirmed && transferPage && transferSlot &&
					transferRoot
				) {
					// 5F25F0 creates Create then ListWnd; 5F2390 omits the current master.
					const x = Math.max( 0, (w - transferRoot.rect[2]) / 2 ),
						y = Math.max( 0, (h - transferRoot.rect[3]) / 2 );
					const at = ( id: number ) => Object.values( transferPage ).find( n => n.id === id )!;
					const members = game?.social?.guild?.members.filter( m =>
						m.grade !== 0
					).sort( ( a, b ) => a.id - b.id ) ?? [];
					const offset = guildManagerHud.transferPosition( members.length );
					const promptMark = prompt();
					authoredChrome(
						{
							...transferRoot,
							type: "CIFFrame",
							rect: [ 0, 0, transferRoot.rect[2], transferRoot.rect[3] ]
						},
						x,
						y
					);
					nativePage( transferPage, x, y, [ 11, 12 ] );
					quads.push(
						...text.quads(
							hudCopy( "UIIT_STT_MLEAVE_WINDOWS" ),
							[ x + 10, y + 12, transferRoot.rect[2] - 21, 14 ],
							full,
							white,
							{ hAlign: 1, vAlign: 0 }
						)
					);
					members.slice( offset, offset + 7 ).forEach( ( member, i ) => {
						const row = at( 31 + i ), rx = x + row.rect[0], ry = y + row.rect[1];
						nativePage( transferSlot, rx, ry );
						authoredImage( Object.values( transferSlot ).find( n => n.id === 10 )!, rx, ry );
						const name = Object.values( transferSlot ).find( n => n.id === 11 )!;
						authoredText( name, rx, ry, member.name, true );
						if ( member.id === guildField.member ) {
							image( [ rx + 15, ry + 7, 16, 16 ], tickBoxArt( "check", true ) );
						}
						controls.push( {
							id: "guild-transfer-member:" + member.id,
							label: member.name,
							rect: [ rx, ry, 196, 23 ],
							kind: "button",
							selected: member.id === guildField.member
						} );
					} );
					const scroll = chatScrollbar(
						"guild-transfer",
						[ x + 214, y + 80, 16, 116 ],
						members.length,
						7,
						Math.max( 0, members.length - 7 - offset ),
						resources.size,
						full,
						hover,
						pressed
					);
					paths.push( ...scroll.paths );
					quads.push( ...scroll.quads );
					controls.push( ...scroll.controls.map( c => ({ ...c, disabled: members.length <= 7 }) ) );
					authoredLabeledButton(
						at( 11 ),
						x,
						y,
						"guild-manager-yes",
						hudCopy( at( 11 ).text ),
						!members.some( m => m.id === guildField.member )
					);
					authoredLabeledButton( at( 12 ), x, y, "guild-manager-no", hudCopy( at( 12 ).text ) );
					drawFrame.gameWindows?.capture( drawFrame, promptMark );
				} else if ( guildAsk?.kind === "level-up" && levelPage && levelRoot ) {
					// CIFGuildLevelUp::OnCreate 5EF9A0; NPC case 5DAEF0 opens root 49.
					const x = Math.max( 0, (w - levelRoot.rect[2]) / 2 ),
						y = Math.max( 0, (h - levelRoot.rect[3]) / 2 );
					const at = ( id: number ) => Object.values( levelPage ).find( n => n.id === id )!;
					const guild = game?.social?.guild, name = guild?.name ?? "", level = guildAsk.value;
					const price = guildLevelUpPrice( level );
					const say = ( key: string, ...args: string[] ) =>
						noticeText( hudCopy, { key, value: 0, arguments: args } );
					const promptMark = prompt();
					authoredChrome(
						{ ...levelRoot, type: "CIFFrame", rect: [ 0, 0, levelRoot.rect[2], levelRoot.rect[3] ] },
						x,
						y
					);
					nativePage( levelPage, x, y, [ 2, 3, 4, 5, 6, 7, 8, 9, 10, 49 ] );
					const nameWidth = Math.min( 180, text.run( name ).width ), center = levelRoot.rect[2] / 2;
					image(
						[ x + center - nameWidth / 2 - 18, y + 43, 16, 16 ],
						nativeImage( ROOT + "interface/guild/gil_mark01.ddj" )
					);
					authoredText( at( 5 ), x, y, name, true );
					authoredText(
						{ ...at( 6 ), rect: [ center + nameWidth / 2 + 20, 45, 63, 15 ] },
						x,
						y,
						say( "UIIT_STT_LV_LEVEL", String( level ) ),
						true
					);
					for (
						const [id, value] of [
							[ 7, say( "UIIT_MSG_GUILD_LEVEL_UP_CONDITION", String( Math.min( 5, level + 1 ) ) ) ],
							[
								8,
								price ?
									hudCopy( "UIIT_STT_NEED_GP" ) + " :  " + price.gp + " GP" :
									hudCopy( "UIIT_MSG_ERROR_GUILD_LEVEL_UP_FULL" )
							],
							[
								9,
								price ?
									hudCopy( "UIIT_STT_CIRCULATION_NEEDMONEY" ) + " :  " + price.gold + " " +
									hudCopy( "UIIT_STT_GOLD" ) :
									""
							],
							[ 10, say( "UIIT_MSG_QUESTION_GUILD_LEVEL_UP", name, String( Math.min( 5, level + 1 ) ) ) ]
						] as const
					) {
						// Preserve authored origins. Inference: allow longer translations
						// up to the inner frame edge instead of overflowing that frame.
						const node = at( id );
						authoredText(
							{
								...node,
								rect: [
									node.rect[0],
									node.rect[1],
									id === 7 ? node.rect[2] : 342 - node.rect[0],
									node.rect[3]
								]
							},
							x,
							y,
							value,
							true
						);
					}
					authoredLabeledButton( at( 2 ), x, y, "guild-manager-yes", hudCopy( at( 2 ).text ) );
					authoredLabeledButton( at( 3 ), x, y, "guild-manager-no", hudCopy( at( 3 ).text ) );
					drawFrame.gameWindows?.capture( drawFrame, promptMark );
				} else if ( guildField?.kind === "create" && !guildAsk && insertPage ) {
					// CIFNPCTalk_ShowGuildCreateInput 5D2540: a 280x144 MsgBoxInsertMsg
					// (52E4F0 kind 4) in input mode 2. 52C870 captions it
					// UIIT_STT_INPUT_BOX and nothing after it renames the box.
					const promptMark = prompt();
					insertMessage( {
						mode: 2,
						prompt: hudCopy( "UIIT_MSG_GUILD_NAME_INPUT" ),
						id: "guild-manager-text",
						value: guildField.text,
						limit: GUILD_FIELD_MAX_LENGTH,
						buttons: [ "guild-manager-yes", "guild-manager-no" ]
					} );
					drawFrame.gameWindows?.capture( drawFrame, promptMark );
				} else if ( guildField?.kind === "master-leave" && guildField.confirmed && !guildAsk ) {
					// CIFNpcTalk_AskMasterTransfer 5D3EB0: ShowJobGuildMsgBox(1)
					// (5D3880) opens the text-sized MsgBoxSimple captioned
					// UIIT_STT_CONFIRM_BOX, then appends "[name]" in 0xFFEFDAA4 and
					// UIIT_MSG_MLEAVE_CONFIRM in white.
					const promptMark = prompt();
					simpleMessageBox( {
						title: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
						lines: [ "[" + guildField.text + "]", hudCopy( "UIIT_MSG_MLEAVE_CONFIRM" ) ],
						colors: [ gold ],
						yes: "guild-manager-yes",
						no: "guild-manager-no"
					} );
					drawFrame.gameWindows?.capture( drawFrame, promptMark );
				} else {
					// The guild manager's boxes (guild-manager-hud.ts) in the job box's frame.
					let layout = guildProposalLayout( w, h );
					const say = ( key: string, ...args: string[] ) =>
						noticeText( hudCopy, { key, value: 0, arguments: args } );
					const price = guildAsk?.kind === "level-up" ? guildLevelUpPrice( guildAsk.value ) : undefined;
					const title = guildField ?
						"UIIT_STT_MLEAVE_WINDOWS" :
						guildVote ?
						"UIIT_STT_MRELEASE_VOTESTATE" :
						"UIIT_STT_CONFIRM_BOX";
					const lines: Record<string, readonly [string, string]> = {
						"level-up": [
							say( "UIIT_MSG_GUILD_LEVEL_UP_CONDITION", String( (guildAsk?.value ?? 0) + 1 ) ),
							price ?
								hudCopy( "UIIT_STT_NEED_GP" ) + " : " + price.gp + "   " +
								hudCopy( "UIIT_STT_CIRCULATION_NEEDMONEY" ) + " : " + price.gold :
								hudCopy( "UIIT_MSG_ERROR_GUILD_LEVEL_UP_FULL" )
						],
						"dissolve": [
							hudCopy( "UIIT_MSG_GUILD_BREAK_CONFIRM" ),
							hudCopy( "UIIT_MSG_GUILD_BREAK_ANOTHER_EXPLAIN" )
						],
						"secede": [ hudCopy( "UIIT_MSG_GUILD_SECESSION_CONFIRM" ), "" ],
						"release": [ hudCopy( "UIIT_MSG_MRELEASE_CONFIRM" ), "" ],
						"compensation": [
							say( "UIIT_CTL_GUILDWAR_COMPENSATION_01", String( guildAsk?.value ?? 0 ) ),
							hudCopy( "UIIT_CTL_GUILDWAR_COMPENSATION_02" )
						],
						// Reached only without the transfer pages (asset fallback).
						"master-leave": [ "[" + (guildField?.text ?? "") + "]", hudCopy( "UIIT_MSG_MLEAVE_CONFIRM" ) ],
						// 52F460 cases 0x10 and 0x11 (box types 0x11 and 0x12).
						"create-name": [ say( "UIIT_MSG_GUILD_QUESTION_NAME_CONFIRM", guildAsk?.text ?? "" ), "" ],
						"create-cost": [
							say( "UIIT_MSG_GUILD_QUESTION_CREATE", guildAsk?.text ?? "" ),
							hudCopy( "UIIT_MSG_GUILD_QUESTION_CREATE_CONFIRM" )
						],
						"vote": [
							Math.ceil( (guildVote?.remainingMs ?? 0) / 60000 ) + " " + hudCopy( "PARAM_MINUTE" ),
							""
						]
					};
					const [first, second] = lines[guildAsk?.kind ?? guildField?.kind ?? "vote"]!;
					// The first line wraps inside the frame too (UIIT_MSG_MRELEASE_CONFIRM
					// is one 85-character line); when it does, the box grows as
					// CIFSimpleMessageBox_ResizeToText (52BCF0) grows it and the second
					// line and the buttons move down under it.
					const firstLines = textLines(
						first,
						// The width of the line's own rect, so a line that fits stays one.
						layout.name[2],
						value => text.run( value ).width
					);
					if ( firstLines.length > 1 ) {
						const below = (firstLines.length - 1) * GUILD_MESSAGE_LINE;
						layout = guildQuestionLayout(
							w,
							h,
							second ?
								GUILD_MESSAGE_SECOND_TOP + below + 2 * GUILD_MESSAGE_LINE :
								below + GUILD_MESSAGE_LINE,
							false
						);
					}
					const promptMark = prompt();
					frameDraw.messageChrome( drawFrame, layout, hudCopy( title ) );
					quads.push(
						...firstLines.flatMap( ( line, index ) =>
							text.quads(
								line,
								[ layout.name[0], layout.name[1] + index * GUILD_MESSAGE_LINE, layout.name[2], 12 ],
								full,
								white,
								{ hAlign: 1, vAlign: 0 }
							)
						)
					);
					// Inference: wrap manager explanations inside their message frame.
					// The generic proposal's single text line let long English strings
					// escape both sides of the dialog and cover the NPC menu behind it.
					const body: UiRect = [
						layout.frame[0] + 12,
						layout.name[1] + GUILD_MESSAGE_SECOND_TOP + (firstLines.length - 1) * GUILD_MESSAGE_LINE,
						layout.frame[2] - 24,
						2 * GUILD_MESSAGE_LINE
					];
					textLines( second, body[2], value => text.run( value ).width ).slice( 0, 2 ).forEach(
						( line, index ) =>
							quads.push(
								...text.quads( line, [ body[0], body[1] + index * 14, body[2], 14 ], body, white, {
									hAlign: 1,
									vAlign: 0
								} )
							)
					);
					button(
						"guild-manager-yes",
						// Without an ask this is an asset fallback (the vote state or the
						// unconfirmed transfer). The text tables have no UIIT_CTL_OK;
						// inference: the button confirms, as the single box's does.
						hudCopy( guildAsk ? "UIIT_CTL_YES" : "UIIT_CTL_CONFIRM" ),
						...layout.accept.slice( 0, 3 ) as [number, number, number]
					);
					if ( !guildVote ) {
						button(
							"guild-manager-no",
							hudCopy( guildAsk ? "UIIT_CTL_NO" : "UIIT_CTL_CANCEL" ),
							...layout.refuse.slice( 0, 3 ) as [number, number, number]
						);
					}
					drawFrame.gameWindows?.capture( drawFrame, promptMark );
				}
			}
			// 5D8C6F: the fortress smith's talk row asks with no shop window.
			const talkRepairAsk = !repairHud.armed() && !view?.gameplay?.shop &&
				view?.gameplay?.npcConversation?.phase === "menu";
			if ( panel !== "Shop" && !talkRepairAsk ) repairHud.reset();
			const repairCost = repairHud.confirmCost();
			if ( worldVisible && repairCost !== null ) {
				// 5B2B10 raises box 0x0C: Repair All's question and its total.
				// 530D51: that box (52F460) titles itself UIIT_STT_AGREEMENT_BOX,
				// not the generic confirm title, and heads itself Repair All.
				questionBox( {
					caption: hudCopy( "UIIT_STT_AGREEMENT_BOX" ),
					question: {
						heading: hudCopy( "UIIT_CTL_REPAIR_ALL" ),
						ask: hudCopy( "UIIT_MSG_MSGBOX_REPAIR_ITEM" ),
						price: repairCost
					},
					yes: "repair-all-confirm",
					no: "repair-all-cancel"
				} );
			}
			if ( structureRemoval && view?.gameplay?.target !== structureRemoval.gid ) structureRemoval = null;
			const mapPopup = fortressMapHud.popup(),
				typeRoot = hud.data()?.root.GDR_CHECK_CONFIRM_WND,
				typePage = hud.data()?.windows.ifcheckconfirmwnd;
			if ( worldVisible && mapPopup && typeRoot && typePage ) {
				// CheckConfirmWnd (69ED30, filled by 64F3B0): one radio row per tower
				// type; each row past the second grows the window by 0x1E.
				const types = fortressTowerTypes(), grow = (types.length - 2) * FORTRESS_TYPE_ROW;
				const at = ( id: number ) => Object.values( typePage ).find( row => row.id === id );
				const height = typeRoot.rect[3] + grow;
				const px = Math.max( 0, (w - typeRoot.rect[2]) / 2 ), py = Math.max( 0, (h - height) / 2 );
				const promptMark = prompt();
				nativeFrame(
					{ ...typeRoot, rect: [ typeRoot.rect[0], typeRoot.rect[1], typeRoot.rect[2], height ] },
					px,
					py,
					hudCopy( "UIIT_PAG_FORT_BATTLEAIDE_UPGRADETYPE" ),
					"fortress-map-type-close"
				);
				for ( const id of [ 701, 702, 703 ] ) {
					const part = at( id );
					if ( part ) {
						authoredChrome(
							{ ...part, rect: [ part.rect[0], part.rect[1], part.rect[2], part.rect[3] + grow ] },
							px,
							py
						);
					}
				}
				const box = at( 720 ), label = at( 711 );
				types.forEach( ( key, i ) => {
					if ( !box || !label ) return;
					const dy = i * FORTRESS_TYPE_ROW;
					const radio = { ...box, rect: [ box.rect[0], box.rect[1] + dy, 16, 16 ] as const };
					authoredImage(
						radio,
						px,
						py,
						box.texture.replace( "_off", i === mapPopup.choice ? "_on" : "_off" )
					);
					const row = authoredRect( radio, px, py );
					controls.push( {
						id: "fortress-map-type:" + i,
						label: hudCopy( key ),
						kind: "button",
						rect: [ row[0], row[1], 140, 16 ]
					} );
					authoredText(
						{ ...label, rect: [ label.rect[0], label.rect[1] + dy, label.rect[2], label.rect[3] ] },
						px,
						py,
						hudCopy( key )
					);
				} );
				for (
					const [id, control] of [ [ 704, "fortress-map-type-ok" ], [
						705,
						"fortress-map-type-cancel"
					] ] as const
				) {
					const node = at( id );
					if ( node ) {
						authoredLabeledButton(
							{ ...node, rect: [ node.rect[0], node.rect[1] + grow, 76, 24 ] },
							px,
							py,
							control,
							hudCopy( node.text )
						);
					}
				}
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			const mapAsk = fortressMapHud.question(), mapCatalog = hud.data()?.fortressMap;
			if ( worldVisible && mapAsk && mapCatalog ) {
				const record = view?.gameplay?.fortress?.zones?.find( row => row.zone === mapAsk.zone );
				questionBox( {
					caption: hudCopy( "UIIT_STT_AGREEMENT_BOX" ),
					question: fortressOrderQuestion( hudCopy, {
						kind: mapAsk.kind,
						structure: record && mapCatalog.structures.get( record.ref ),
						hp: record?.hp ?? 0
					} ),
					yes: "fortress-map-yes",
					no: "fortress-map-no"
				} );
			}
			if ( worldVisible && structureRemoval ) {
				// 517750 raises UIIT_MSG_FORT_STRUCTURE_DELETE_WINDOW naming the target.
				// It picks the question by the window kind (+0x384): kinds 1/2
				// delete a structure, kind 3 dismisses the summoned monster
				// (517360's 0x64..0x66 boxes).
				const question = hudCopy(
					structureRemoval.kind === 3 ?
						"UIIT_MSG_FORT_SUMMONMON_DISMISS_WINDOW" :
						"UIIT_MSG_FORT_STRUCTURE_DELETE_WINDOW"
				);
				questionBox( {
					caption: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
					question: { lines: [ question.replace( "%s", structureRemoval.name ) ] },
					yes: "structure-remove-confirm",
					no: "structure-remove-cancel"
				} );
			}
			const switchRaces = cosHud.weaponSwitchRaces(), switchKinds = cosHud.weaponSwitchKinds();
			const switchRows = switchRaces.length > 0 ? switchRaces : switchKinds;
			if ( worldVisible && switchRows.length > 0 ) {
				// Port-only: the weapon switch box, the reverse return box's
				// geometry with a row per offered race (first step) or kind
				// (second step), and Cancel or Back under them.
				const raceStep = switchRaces.length > 0;
				const box = reverseReturnLayout( w, h, switchRows.length );
				const promptMark = prompt();
				frameDraw.messageChrome( drawFrame, box, WEAPON_SWITCH_TITLE );
				quads.push(
					...text.quads(
						raceStep ? WEAPON_SWITCH_RACE_QUESTION : WEAPON_SWITCH_QUESTION,
						box.question,
						full,
						white,
						{ hAlign: 1, vAlign: 0 }
					)
				);
				switchRows.forEach( ( value, index ) => {
					const row = box.points[index]!;
					if ( raceStep ) {
						button( WEAPON_SWITCH_RACE_PREFIX + value, weaponRaceName( value ), row[0], row[1], row[2] );
						return;
					}
					const symbol = weaponTypeSymbol( value );
					button(
						WEAPON_SWITCH_KIND_PREFIX + value,
						symbol ? hudCopy( symbol ) : String( value ),
						row[0],
						row[1],
						row[2]
					);
				} );
				button(
					"weapon-switch-cancel",
					raceStep ? hudCopy( "UIIT_CTL_CANCEL" ) : WEAPON_SWITCH_BACK,
					box.refuse[0],
					box.refuse[1],
					box.refuse[2]
				);
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			} else if ( worldVisible && (cosHud.cleanConfirm() !== null || cosHud.targetUse() !== null) ) {
				// 6A2350 case 5 raises the type 0xD box with the two
				// UIIT_MSG_COS_CLEAN_CONFIRM lines before a transport is destroyed.
				// The item-target pick (cursor A6 at 567372, kind 0x1F pushed at
				// 5673A9) asks UIIT_MSG_QUESTION_SILKMALL_ITEM_USE (53252D) -
				// the CANCLE pair is kind 0x20, the buff-cancel confirm below.
				const targeted = cosHud.targetUse() !== null,
					id = targeted ? cosHud.targetUseBox() : "cos-clean",
					use = id === "race-switch" ?
						RACE_SWITCH_QUESTION :
						hudCopy( "UIIT_MSG_QUESTION_SILKMALL_ITEM_USE" ),
					clean = hudCopy( "UIIT_MSG_COS_CLEAN_CONFIRM1" ) + "<br>" +
						hudCopy( "UIIT_MSG_COS_CLEAN_CONFIRM2" );
				questionBox( {
					caption: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
					question: { wrapped: targeted ? use : clean },
					yes: id + "-confirm",
					no: id + "-cancel"
				} );
			}
			const mallAsk = worldVisible ? mallUse.pending() : null;
			if ( mallAsk !== null ) {
				// CIFMessageBox kind 0x1F (52F460): the same fixed 308x148 box
				// (5C82D0) as the kind-0x1F confirm above, one question line -
				// the gate's question (mall-use.ts mallUseQuestion).
				const layout = guildProposalLayout( w, h ),
					message = text.guide(
						guideTokens( "<center>" + (mallAsk.text ?? hudCopy( mallAsk.question )) + "</center>" ),
						[ layout.frame[0] + 4, layout.frame[1] + 48, 300, 49 ],
						full,
						white,
						resources.size
					);
				const promptMark = prompt();
				paths.push( ...partyProposalAssets(), ...message.paths );
				frameDraw.messageChrome( drawFrame, layout, hudCopy( "UIIT_STT_CONFIRM_BOX" ) );
				quads.push(
					...message.quads
				);
				button(
					"mall-use-confirm",
					hudCopy( "UIIT_CTL_YES" ),
					...layout.accept.slice( 0, 3 ) as [number, number, number]
				);
				button(
					"mall-use-cancel",
					hudCopy( "UIIT_CTL_NO" ),
					...layout.refuse.slice( 0, 3 ) as [number, number, number]
				);
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			if ( worldVisible && magicCubeHud.pending() !== null ) {
				// Port-only (#3906): the question is UIIT_MSG_MAGIC_CUBE_USE
				// from the v1.696 text table.
				questionBox( {
					caption: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
					question: { wrapped: hudCopy( MAGIC_CUBE_USE_CONFIRM_KEY ) },
					yes: "magic-cube-use-confirm",
					no: "magic-cube-use-cancel"
				} );
			}
			const teleportShown = mapTeleport.pending();
			if ( worldVisible && teleportShown ) {
				const region = String( teleportShown.regionId ),
					place = teleportShown.name ?? hud.data()?.zones[region] ?? "Region " + region,
					reverse = teleportShown.reversePoint !== undefined;
				questionBox( {
					caption: reverse ? hudCopy( "UIIT_CTL_WNETWORK_REVERSE_PORTAL" ) : "Teleport",
					question: { lines: [ place, reverse ? "Move here?" : "Teleport here?" ] },
					yes: "map-teleport-confirm",
					no: "map-teleport-cancel"
				} );
			}
			if ( worldVisible && buffDismiss ) {
				// Kind 0x20, opened at 6E2C45 when the skill record demands a
				// confirm before its cancel. The second CANCLE line wraps to two, so
				// the box grows to its three lines as CIFSimpleMessageBox_ResizeToText
				// (52BCF0) grows it, and the buttons move down under them.
				const question = hudCopy( "UIIT_MSG_QUESTION_SILKMALL_ITEM_USE_CANCLE_1" ) + "<br>" +
					hudCopy( "UIIT_MSG_QUESTION_SILKMALL_ITEM_USE_CANCLE_2" );
				questionBox( {
					caption: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
					question: { wrapped: question, grows: true },
					yes: "buff-dismiss-confirm",
					no: "buff-dismiss-cancel"
				} );
			}
			if ( worldVisible && academyBuffPass ) {
				// 6E2840: the pass question is a plain simple message box
				// (type 9): the confirm title and UIIT_CTL_TC_PASS_BUFF.
				const promptMark = prompt();
				simpleMessageBox( {
					title: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
					lines: [ hudCopy( "UIIT_CTL_TC_PASS_BUFF" ) ],
					yes: "academy-buff-pass-confirm",
					no: "academy-buff-pass-cancel"
				} );
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			if ( allBuyProgress && !specialtyDealHud.state()?.dealing ) allBuyProgress = false;
			if ( worldVisible && allBuyProgress ) {
				const promptMark = prompt();
				simpleMessageBox( {
					title: hudCopy( "UIIT_STT_EVENTGUIDE" ),
					lines: [ hudCopy( "UIIT_MSG_SPECIALTY_ALLBUY_PROGRESS_WINDOW" ) ],
					yes: "specialty-allbuy-yes",
					no: "specialty-allbuy-cancel",
					single: "cancel"
				} );
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			const cosSellPrompt = worldVisible ?
				petBagHud.modalPrompt( view?.gameplay, experimental.state().saved.petBagActions ) ??
					storageTakeAllHud.modalPrompt( view?.gameplay ) :
				null;
			if ( cosSellPrompt ) {
				const promptMark = prompt();
				const { frame: asked } = simpleMessageBox( {
					...cosSellPrompt,
					title: cosSellPrompt.titleKey ? hudCopy( cosSellPrompt.titleKey ) : (cosSellPrompt.title ?? ""),
					lines: cosSellPrompt.lineKeys ? cosSellPrompt.lineKeys.map( hudCopy ) : (cosSellPrompt.lines ?? [])
				} );
				if ( experimental.state().saved.tradeTaxCard ) {
					drawCargoReceipt( drawFrame, game, petBagHud.askedCargo(), asked );
				}
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			if ( worldVisible && shopWarning ) {
				const promptMark = prompt();
				simpleMessageBox(
					warningBox(
						shopWarning,
						!!game?.inventoryPending,
						hudCopy( "UIIT_STT_CONFIRM_BOX" ),
						hudCopy( "UIIT_MSG_CANNOT_BUYBACK_ITEM_SELL" )
					)
				);
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			if ( worldVisible && groundDrop ) {
				const promptMark = prompt();
				simpleMessageBox( {
					title: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
					lines: [ "UIIT_MSG_DROP_WARNING_1", "UIIT_MSG_DROP_WARNING_2" ].map( key => hudCopy( key ) ),
					yes: "ground-drop-confirm",
					no: "ground-drop-cancel",
					yesDisabled: !!game?.inventoryPending
				} );
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			const gathering = game?.questGathering;
			const delayRows = [
				...(game?.returnScroll ?
					[ {
						cast: game.returnScroll,
						name: game.returnScroll.name,
						id: "return-cancel",
						collection: false
					} ] :
					[]),
				...(gathering &&
						(gathering.durationMs === 0 || quickslotTime < gathering.startedAtMs + gathering.durationMs) ?
					[ {
						cast: gathering,
						name: guideResources.data()?.questPresentation.records[gathering.refId]?.title ?? "",
						id: "gathering-cancel",
						collection: true
					} ] :
					[])
			];
			for ( const [row, delay] of (worldVisible ? delayRows : []).entries() ) {
				const bar = returnScrollBar(
					delay.cast,
					w,
					h,
					{
						now: quickslotTime,
						row,
						collection: delay.collection,
						pressed: pressed === delay.id,
						focused: hover === delay.id
					}
				);
				blocks.push( bar.frame );
				controls.push( {
					id: delay.id,
					label: hudCopy( "UIIT_CTL_CANCEL" ),
					kind: "button",
					rect: bar.cancel
				} );
				for ( const q of bar.quads ) {
					paths.push( q.texture );
					if ( resources.has( q.texture ) ) quads.push( q );
				}
				quads.push( ...text.quads( delay.name, bar.name, full, white, { hAlign: 1, vAlign: 0 } ) );
			}
			if (
				worldVisible && (splitStack || exchangeCount) &&
				[ "Inventory", "Shop", "COS inventory", "Storage" ].includes( panel )
			) {
				// Native 529E90, MsgBoxDivideCount authored 300x183; edit stays 42x24.
				// The exchange count box (stageExchangeItem) is the same box with
				// its own ids and the full quantity as the cap.
				const promptStack = splitStack ?? exchangeCount!,
					promptAmount = splitStack ? splitAmount : exchangeAmount,
					promptEdit = splitStack ? "split-amount" : "exchange-count",
					promptConfirm = splitStack ? "split-confirm" : "exchange-count-confirm",
					promptCancel = splitStack ? "split-cancel" : "exchange-count-cancel",
					layout = messageBox( w, h, 300, 183 ),
					[x, y] = layout.frame,
					item = game?.inventory.find( i => i.slot === promptStack.slot );
				const promptMark = prompt();
				frameDraw.messageChrome( drawFrame, layout, hudCopy( "UIIT_STT_INPUT_BOX" ) );
				for (
					const [file, r] of [ [ "interface/messagebox/msgbox_itemwindow.png", [ x + 18, y + 44, 48, 48 ] ], [
						"interface/messagebox/msgbox_iteminfo_3.png",
						[ x + 73, y + 44, 212, 48 ]
					], [ "interface/messagebox/msgbox_quantity.png", [ x + 223, y + 102, 42, 24 ] ] ] as const
				) {
					const path = nativeImage( ROOT + file );
					image( r, path );
				}
				const icon = iconPath( item?.icon );
				if ( icon ) {
					paths.push( icon );
					if ( resources.has( icon ) ) rect( [ x + 25, y + 51, 32, 32 ], white, icon );
				}
				// Retain authored geometry; shared single-line fitting contains long
				// localized captions before the neighboring quantity controls.
				for (
					const [value, r, color, vAlign] of [
						[ item?.name ?? "", [ x + 77, y + 47, 202, 19 ], [ 238 / 255, 218 / 255, 164 / 255, 1 ], 1 ],
						[ hudCopy( "UIIT_MSG_MSGBOX_DIVIDE_CURRENT_ITEM" ), [ x + 77, y + 68, 202, 19 ], white, 1 ],
						[ hudCopy( "UIIT_MSG_MSGBOX_CURRENT_COUNT" ), [ x + 34, y + 106, 64, 19 ], white, 0 ],
						[ hudCopy( "UIIT_MSG_MSGBOX_DIVIDE_COUNT" ), [ x + 153, y + 106, 64, 19 ], [
							239 / 255,
							218 / 255,
							164 / 255,
							1
						], 0 ]
					] as const
				) quads.push( ...text.quads( value, r, full, color, { hAlign: 1, vAlign } ) );
				quads.push(
					...text.quads(
						String( promptStack.quantity ),
						[ x + 105, y + 106, 41, 19 ],
						[ x + 105, y + 106, 41, 19 ],
						white,
						{ hAlign: 0, vAlign: 0 }
					)
				);
				const edit: UiRect = [ x + 230, y + 107, 28, 14 ];
				controls.push( {
					id: promptEdit,
					label: hudCopy( "UIIT_MSG_MSGBOX_DIVIDE_COUNT" ),
					kind: "text",
					value: promptAmount,
					rect: edit,
					maxLength: 5,
					// The count is drawn centred in its box (hAlign 1 below).
					textAlign: "center"
				} );
				quads.push(
					...text.quads( promptAmount, edit, edit, white, { hAlign: 1, vAlign: 1, overflow: "clip" } )
				);
				if ( focus === promptEdit ) {
					const left = edit[0] + (edit[2] - text.run( promptAmount ).width) / 2,
						start = Math.min( ...selection, promptAmount.length ),
						end = Math.min( Math.max( ...selection ), promptAmount.length ),
						before = text.run( promptAmount.slice( 0, start ) ).width,
						through = text.run( promptAmount.slice( 0, end ) ).width;
					if ( end > start ) {
						rect(
							[ left + before, edit[1], through - before, 14 ],
							[ .2, .4, .7, .5 ],
							"",
							[ 0, 0, 1, 1 ],
							edit
						);
					}
					if ( caretVisible ) rect( [ left + through, edit[1], 2, 14 ], white, "", [ 0, 0, 1, 1 ], edit );
				}
				button(
					promptConfirm,
					hudCopy( "UIIT_CTL_CONFIRM" ),
					x + 71,
					y + 143,
					76,
					!!game?.inventoryPending,
					false,
					6
				);
				button( promptCancel, hudCopy( "UIIT_CTL_CANCEL" ), x + 151, y + 143, 76, false, false, 6 );
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			if (
				worldVisible &&
				(warDialog.money !== null ||
					goldDialog && (
							panel === "Inventory" || panel === "Storage" ||
							goldDialog === "exchange" && !!game?.exchange?.open && !game.exchange.ownLocked
						))
			) {
				const amount = warDialog.money ?? goldAmount,
					inputId = warDialog.money !== null ? "war-money" : "gold-amount";
				const layout = messageBox( w, h, 308, 148 ), [x, y] = layout.frame;
				const promptMark = prompt();
				frameDraw.messageChrome( drawFrame, layout, hudCopy( "UIIT_STT_CONFIRM_BOX" ) );
				for (
					const [file, r] of [ [ "interface/messagebox/msgbox_itemwindow.png", [ x + 18, y + 44, 48, 48 ] ], [
						"icon/mini_gold_icon.png",
						[ x + 25, y + 51, 32, 32 ]
					], [ "interface/messagebox/msgbox_iteminfo.png", [ x + 73, y + 44, 212, 48 ] ] ] as const
				) {
					const path = nativeImage( ROOT + file );
					image( r, path );
				}
				quads.push(
					...text.quads( hudCopy( "UIIT_STT_AMOUNT_MONEY" ), [ x + 73, y + 51, 212, 12 ], full, white, {
						hAlign: 1,
						vAlign: 0
					} ),
					...text.quads( hudCopy( "UIIT_STT_GOLD" ), [ x + 255, y + 72, 23, 12 ], full, white )
				);
				const edit: UiRect = [ x + 128, y + 71, 107, 14 ];
				controls.push( {
					id: inputId,
					label: hudCopy( "UIIT_STT_AMOUNT_MONEY" ),
					kind: "text",
					value: amount,
					rect: edit,
					maxLength: 20,
					// The amount is drawn right-aligned in its box (hAlign 2 below).
					textAlign: "right"
				} );
				quads.push(
					...text.quads( amount, [ edit[0], edit[1], edit[2] - 2, edit[3] ], edit, white, {
						hAlign: 2,
						vAlign: 0,
						overflow: "clip"
					} )
				);
				if ( focus === inputId ) {
					const width = text.run( amount ).width,
						start = Math.min( selection[0] ?? 0, selection[1] ?? 0, amount.length ),
						end = Math.min( Math.max( selection[0] ?? 0, selection[1] ?? 0 ), amount.length ),
						left = edit[0] + edit[2] - 2 - width,
						before = text.run( amount.slice( 0, start ) ).width,
						through = text.run( amount.slice( 0, end ) ).width;
					if ( end > start ) {
						rect(
							[ left + before, edit[1], through - before, 14 ],
							[ .2, .4, .7, .5 ],
							"",
							[ 0, 0, 1, 1 ],
							edit
						);
					}
					if ( caretVisible ) rect( [ left + through, edit[1], 2, 14 ], white, "", [ 0, 0, 1, 1 ], edit );
				}
				button(
					warDialog.money !== null ? "war-money-ok" : "drop-gold",
					hudCopy( "UIIT_CTL_CONFIRM" ),
					x + 123,
					y + 101,
					76,
					!!game?.inventoryPending
				);
				button(
					warDialog.money !== null ? "war-money-cancel" : "gold-cancel",
					hudCopy( "UIIT_CTL_CANCEL" ),
					x + 203,
					y + 101,
					76
				);
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			/*
			================
			stallNetworkBuyV1696Box

			Port-only, not native (v1.696 interface, #5118): draw the later purchase box.
			================
			*/
			function stallNetworkBuyV1696Box(
				later: ResLayout,
				offer: StallOffer | StallListing | undefined,
				buyDisabled: boolean
			) {
				// Centred at its root's size (nifstallnetworkmsgbox.2dt 300, 454x192).
				const [, , width, height] = later.root.rect;
				const x = Math.floor( (w - width) / 2 ), y = Math.floor( (h - height) / 2 );
				const price = moneyPresentation( String( offer?.price ?? 0 ) );
				const r = stallNetworkV1696.buy( later ).draw( drawFrame, {
					x,
					y,
					copy: hudCopy,
					buyDisabled,
					name: offer?.item.name ?? "",
					quantity: String( offer?.quantity ?? 0 ),
					price: price.text,
					priceColor: price.color
				} );
				const icon = offer && iconPath( offer.item.icon );
				if ( !icon || !offer ) return;
				image( r, icon );
				itemEffects( "stall-prompt-item", offer.item, r );
				itemCount( offer.item, r );
			}
			const stallBox = stallHud.prompt(), stallPages = hud.data();
			if (
				worldVisible && game?.stall &&
				(stallBox?.kind === "buy" || stallBox?.kind === "network-buy" || stallBox?.kind === "register")
			) {
				const stall = game.stall,
					offer = stallBox.kind === "buy" ?
						stall.offers.find( row => row.slot === stallBox.slot ) :
						stallBox.kind === "network-buy" ?
						stall.network.rows[stallBox.row] :
						undefined;
				const promptMark = prompt();
				// Port-only, not native (v1.696 interface, #5118): use the later network purchase box.
				const laterBuy = stallBox.kind === "network-buy" ?
					v1696Resources.resUiWindow( "nifstallnetworkmsgbox" ) :
					null;
				if ( laterBuy ) {
					stallNetworkBuyV1696Box( laterBuy, offer, stall.network.buying !== null );
				} else {
					// 5A2795 / 5ADA0F use 6888C0's text-sized MsgBoxSimple. The personal
					// purchase question uses that same native construction by inference.
					simpleMessageBox( {
						title: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
						lines: stallBox.kind === "register" ?
							[ "01", "02", "03" ].map( key => hudCopy( "UIIT_MSG_WARENETWORK_REGIST_" + key ) ) :
							[
								hudCopy( "UIIT_MSG_WARENETWORK_BUY_CONFIRM" ).replace( "%s", offer?.item.name ?? "" )
									.replace(
										"%d",
										String( offer?.quantity ?? 0 )
									),
								String( offer?.price ?? "" )
							],
						yes: "stall-prompt-ok",
						no: "stall-prompt-cancel",
						yesDisabled: stallBox.kind === "network-buy" && stall.network.buying !== null
					} );
				}
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			} else if (
				worldVisible && game?.stall && stallPages &&
				(stallBox?.kind === "title" || stallBox?.kind === "greeting" || stallBox?.kind === "price")
			) {
				// CIFStall's message boxes (5A1DF0, 5A1A40): one modal box at a time.
				const [boxWidth, boxHeight] = STALL_PROMPT_SIZE[stallBox.kind],
					layout = messageBox( w, h, boxWidth, boxHeight ),
					[x, y] = layout.frame;
				const promptMark = prompt();
				const stall = game.stall;
				if ( stallBox.kind === "title" || stallBox.kind === "greeting" ) {
					// 52C870 submodes 0/1 resize MsgBoxInsertMsg for the two fields.
					const title = stallBox.kind === "title";
					insertMessage( {
						mode: title ? 0 : 1,
						prompt: hudCopy( title ? "UIIT_STT_INSERT_STALL_NAME" : "UIIT_STT_INSERT_OWNER_MESSAGE" ),
						id: STALL_PROMPT_TEXT,
						value: stallBox.text,
						limit: title ? STALL_TITLE_LIMIT : STALL_TEXT_LIMIT,
						buttons: [ "stall-prompt-ok", "stall-prompt-cancel" ]
					} );
				} else if ( stallBox.kind === "price" ) {
					frameDraw.messageChrome( drawFrame, layout, hudCopy( "UIIT_STT_INPUT_BOX" ) );
					// 5A1A40 creates kind 3 (528670), the authored MsgBoxStoreMoney.
					const page = stallPages.stallPricePage,
						at = ( id: number ) => Object.values( page ).find( node => node.id === id )!,
						item = stallBox.modify ?
							stall.offers.find( row => row.slot === stallBox.slot )?.item :
							game.inventory.find( row => row.slot === stallBox.bagSlot ),
						icon = iconPath( item?.icon );
					nativePage( page, x, y, [ 1, 2, 3, 7, 8, 9, 11, 12, 215, 216 ] );
					// 528920 mode 10 shows NAME1 and the price edit, hiding NAME2/static price.
					authoredImage( at( 1 ), x, y );
					// Inferred modal-boundary repair: 5381D0 does not clip plain CIFStatic
					// text to its field. Keep NAME1's native alignment and complete name.
					const name = at( 1 );
					quads.push(
						...text.quads( item?.name ?? "", authoredClientRect( name, x, y ), layout.frame, name.color, {
							fontIndex: name.fontIndex,
							hAlign: name.hAlign,
							vAlign: name.vAlign
						} )
					);
					// Native child order puts both price labels above NAME1's opaque background.
					authoredChrome( at( 7 ), x, y );
					authoredChrome( at( 8 ), x, y );
					authoredImage( at( 3 ), x, y );
					if ( icon ) image( authoredRect( at( 12 ), x, y ), icon );
					partyEdit( at( 3 ), x, y, STALL_PROMPT_QUANTITY, stallBox.quantity, 5, true );
					partyEdit(
						at( 11 ),
						x,
						y,
						STALL_PROMPT_PRICE,
						stallBox.price,
						stallPriceDigits( stallPriceLimit( game.raisedGoldCaps === true ) ),
						true
					);
					// 528920 captions the primary button per mode: the
					// register modal (mode 0xA, entry 52915C) falls into
					// the tail at 52918F, which sets UIIT_CTL_STALL_REGISTER
					// on the +0x800 button; the modify modal (mode 0xB,
					// entry 529212) pushes UIIT_STT_BUY at 529240 and joins
					// the same tail, so an existing offer's price edit
					// confirms with Buy, a new registration with Register.
					authoredLabeledButton(
						at( 215 ),
						x,
						y,
						"stall-prompt-ok",
						hudCopy( stallBox.modify ? "UIIT_STT_BUY" : "UIIT_CTL_STALL_REGISTER" )
					);
					authoredLabeledButton( at( 216 ), x, y, "stall-prompt-cancel", hudCopy( "UIIT_CTL_CANCEL" ) );
				}
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			probe?.uiMark?.( "hud-activities" );
			if ( worldVisible && rebirthDue && !deathDismissed ) {
				const startWindow = markWindow( drawFrame );
				const reviveLines = fortressReviveLines( game?.fortress, game?.social?.guild ),
					layout = rebirthDialog( w, h, deathPosition, !!reviveLines ),
					art = nativeImage( ROOT + "interface/messagebox/msgbox_rebirth.ddj" ),
					baseFile = ROOT + "interface/messagebox/msgbox_rebirth_button.ddj",
					base = nativeImage( baseFile );
				blocks.push( layout.frame );
				controls.push( {
					id: "rebirth-body",
					label: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
					kind: "region",
					rect: layout.frame
				}, {
					id: "rebirth-drag",
					label: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
					kind: "region",
					draggable: true,
					rect: layout.drag
				} );
				paths.push(
					...partyProposalAssets(),
					art,
					base,
					nativeImageState( baseFile, "_focus" ),
					nativeImageState( baseFile, "_press" )
				);
				frameDraw.messageChrome( drawFrame, layout, hudCopy( "UIIT_STT_CONFIRM_BOX" ) );
				const lines = reviveLines ?? [ "UIIT_MSG_MSGBOX_ASK_SELF_REBIRTH_2" ];
				for (
					const [key, r] of [
						...lines.flatMap( ( key, i ) => {
							const r = layout.lines[i];
							return r ? [ [ key, r ] as const ] : [];
						} )
					]
				) quads.push( ...text.quads( hudCopy( key ), r, full, white, { hAlign: 1, vAlign: 0 } ) );
				const tokens = guideTokens( hudCopy( "UIIT_MSG_MSGBOX_ASK_SELF_REBIRTH_1" ) ),
					width = tokens.reduce( ( n, t ) => n + (t.kind === "text" ? text.run( t.value ).width : 0), 0 );
				let tx = layout.first[0] + Math.floor( (layout.first[2] - width) / 2 );
				for ( const token of tokens ) {
					if ( token.kind === "text" ) {
						const width = text.run( token.value ).width;
						quads.push(
							...text.quads(
								token.value,
								[ tx, layout.first[1], width, layout.first[3] ],
								layout.first,
								token.color ?? white,
								{ vAlign: 0 }
							)
						);
						tx += width;
					}
				}
				if ( resources.has( art ) ) rect( layout.art, white, art );
				const low = game?.progression?.level !== undefined && game.progression.level <= 10;
				// 52FF33: a team death (mode 2, the 0x37CE notice) revives where it
				// fell, so the first button reads "standing"; the server's
				// rebirth (50FEE0) revives it there whatever the choice.
				const team = game?.rebirthMode === TEAM_DEATH_MODE;
				for (
					const [id, key, r] of [ [
						"rebirth-point",
						team ? "UIIT_MSG_MSGBOX_REBIRTH_STANDING_BUTTON" : "UIIT_MSG_MSGBOX_REBIRTH_POINT_BUTTON",
						layout.point
					], [
						"rebirth-alternate",
						low ? "UIIT_MSG_MSGBOX_REBIRTH_STANDING_BUTTON" : "UIIT_MSG_MSGBOX_REBIRTH_HELP_BUTTON",
						layout.alternate
					] ] as const
				) {
					const down = pressed === id && hover === id,
						path = down ?
							nativeImageState( baseFile, "_press" ) :
							(hover === id || focus === id) ?
							nativeImageState( baseFile, "_focus" ) :
							base;
					controls.push( { id, label: hudCopy( key ), kind: "button", rect: r } );
					if ( resources.has( path ) ) rect( r, white, path );
					quads.push(
						...text.quads(
							hudCopy( key ),
							[ r[0] + (down ? 1 : 0), r[1] + 6 + (down ? 1 : 0), r[2], 18 ],
							r,
							[ 1, 230 / 255, 176 / 255, 1 ],
							{ hAlign: 1, vAlign: 0 }
						)
					);
				}
				drawFrame.gameWindows?.capture( drawFrame, startWindow, "rebirth" );
			}
			probe?.uiMark?.( "hud-rebirth" );
			// The resurrection question comes while the player is dead. Opening it
			// retired the death box (7644E0, see the proposal sync); a death box
			// the player reopens by selecting themselves (6813E0) and a pending
			// invitation box keep their controls. Every other open dialog loses
			// its controls until the question is answered; the question is not
			// dismissed by a revive or the server's 30 s expiry.
			if ( game?.social?.resurrection && worldVisible ) {
				/*
				================
				kept

				Controls that survive the question: the death box, a pending
				invitation box and the question itself.
				================
				*/
				const kept = ( id: string | null ) =>
					!!id &&
					(id.startsWith( "rebirth-" ) || id.startsWith( "invite-" ) || id.startsWith( "resurrection-" ));
				const promptMark = prompt( kept );
				if ( !flexible && !kept( focus ) ) {
					focus = drawFrame.focus = null;
					composing = false;
				}
				paths.push( ...partyProposalAssets() );
				const mutation = !!game.social.resurrection.mutation,
					layout = resurrectionLayout( w, h, resurrectionPrompt.position(), mutation );
				controls.push( {
					id: "resurrection-body",
					label: hudCopy( "UIIT_STT_AGREEMENT_BOX" ),
					kind: "region",
					rect: layout.frame
				}, {
					id: "resurrection-drag",
					label: hudCopy( "UIIT_STT_AGREEMENT_BOX" ),
					kind: "region",
					draggable: true,
					rect: layout.drag
				} );
				// Both boxes carry the agreement caption (52F460 case 3, 7644E0 case 7).
				frameDraw.messageChrome( drawFrame, layout, hudCopy( "UIIT_STT_AGREEMENT_BOX" ) );
				// Kind 4's third line is the note in 0xFFFFF1D3 (52F460 case 3).
				resurrectionLines( mutation ).forEach( ( line, i ) =>
					quads.push(
						...text.quads(
							line,
							layout.lines[i]!,
							full,
							!mutation && i === 2 ?
								resurrectionNoteColor() :
								white,
							{ vAlign: 0 }
						)
					)
				);
				button( "resurrection-accept", hudCopy( "UIIT_CTL_YES" ), layout.accept[0], layout.accept[1], 76 );
				button( "resurrection-refuse", hudCopy( "UIIT_CTL_NO" ), layout.refuse[0], layout.refuse[1], 76 );
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			// The quest instance invitation (0x3393 type 7) is the same kind of
			// modal question: it keeps the death box, a pending invitation box,
			// the resurrection question and itself, and every other open dialog
			// loses its controls until it is answered. Unlike the resurrection
			// question it can be up while the player is alive or dead; a dead
			// confirm is refused in the gameplay lane (0x52EDD0), not here.
			if ( game?.social?.instance && worldVisible ) {
				const kept = ( id: string | null ) =>
					!!id &&
					(id.startsWith( "rebirth-" ) || id.startsWith( "invite-" ) || id.startsWith( "resurrection-" ) ||
						id.startsWith( "instance-" ));
				const promptMark = prompt( kept );
				if ( !flexible && !kept( focus ) ) {
					focus = drawFrame.focus = null;
					composing = false;
				}
				// The simple message box's look (frame.ts simpleMessageBox);
				// only the body and the drag region are this box's own.
				const layout = simpleMessageBox( {
					title: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
					lines: [ instanceQuestionText() ],
					yes: "instance-accept",
					no: "instance-refuse",
					position: instancePrompt.position()
				} );
				controls.push( {
					id: "instance-body",
					label: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
					kind: "region",
					rect: layout.frame
				}, {
					id: "instance-drag",
					label: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
					kind: "region",
					draggable: true,
					rect: layout.drag
				} );
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			// The party summon invitation (0xB4C6 kind 2, #3918): the
			// shared confirm box with the leader's question line. The
			// server never offers two prompts at once (one-transaction
			// rule), so this simply draws after the instance box.
			if ( game?.social?.summonPrompt && worldVisible ) {
				const kept = ( id: string | null ) =>
					!!id &&
					(id.startsWith( "rebirth-" ) || id.startsWith( "invite-" ) || id.startsWith( "resurrection-" ) ||
						id.startsWith( "instance-" ) || id.startsWith( "party-summon-" ));
				const promptMark = prompt( kept );
				if ( !flexible && !kept( focus ) ) {
					focus = drawFrame.focus = null;
					composing = false;
				}
				paths.push( ...partyProposalAssets() );
				const layout = partySummonBoxLayout( w, h, partySummonPrompt.position() ),
					question = partySummonQuestion( game.social.summonPrompt.name );
				controls.push( {
					id: "party-summon-body",
					label: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
					kind: "region",
					rect: layout.frame
				}, {
					id: "party-summon-drag",
					label: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
					kind: "region",
					draggable: true,
					rect: layout.drag
				} );
				frameDraw.messageChrome( drawFrame, layout, hudCopy( "UIIT_STT_CONFIRM_BOX" ) );
				quads.push(
					...text.quads(
						hudCopy( question.key ).replace( "%s", question.arg ),
						layout.question,
						full,
						white,
						{ vAlign: 0 }
					)
				);
				button( "party-summon-accept", hudCopy( "UIIT_CTL_YES" ), layout.accept[0], layout.accept[1], 76 );
				button( "party-summon-refuse", hudCopy( "UIIT_CTL_NO" ), layout.refuse[0], layout.refuse[1], 76 );
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			// The party summon window (0xB4C6 kind 1, #3918; the later
			// client's interface 214, drawn programmatically as no
			// authored layout for it ships here): title, the native
			// header lines, member rows with their eligibility, and
			// the Summon button. Non-modal: the party window and the
			// world stay usable beside it.
			if ( partySummonHud.visible() && game?.social?.summon && worldVisible ) {
				const startWindow = markWindow( drawFrame );
				// Port-only, not native (v1.696 interface, #5118): select the later summon layout on demand.
				const later = skin.v1696() ? v1696Resources.resUiWindow( "nifsummonpartyuserwnd" ) : null;
				if ( later ) {
					const social = game.social,
						summon = social.summon!,
						origin = partySummonWindowLayout( w, h, summon.rows.length, partySummonHud.position() ).frame,
						[px, py] = origin,
						width = later.root.rect[2],
						height = later.root.rect[3],
						limit = summon.limitSeconds ?
							Math.floor( summon.limitSeconds / 60 ) + ":" +
							String( summon.limitSeconds % 60 ).padStart( 2, "0" ) :
							"-",
						copy = ( key: string ) => skin.text( key, hudCopy( key ) ),
						rows = summon.rows.slice( 0, 8 ).map( row => {
							const member = social.members.find( m => m.id === row.gid ),
								possible = row.eligibility === PARTY_SUMMON_POSSIBLE;
							return {
								name: member?.name ?? String( row.gid ),
								state: copy(
									possible ? "UIIT_CTL_PARTY_SUMMON_POSSILBE" : "UIIT_CTL_PARTY_SUMMON_IMPOSSILBE"
								),
								stateColor: row.entered ?
									[ 0x99 / 255, 0x99 / 255, 0x99 / 255, 1 ] as const :
									possible ?
									[ 0x02 / 255, 0xda / 255, 0x11 / 255, 1 ] as const :
									white,
								level: member ? String( member.level ) : "",
								limit
							};
						} );
					const rect: UiRect = [ px, py, width, height ];
					controls.push( {
						id: "party-summon-window-body",
						label: copy( "UIIT_PAG_PARTY_SUMMON" ),
						kind: "region",
						rect
					}, {
						id: "party-summon-window-drag",
						label: copy( "UIIT_PAG_PARTY_SUMMON" ),
						kind: "region",
						draggable: true,
						rect: [ px, py, width, 30 ]
					} );
					blocks.push( rect );
					// The four legacy header lines have no place in the later layout.
					partySummonV1696.view( later ).draw( drawFrame, { x: px, y: py, copy, rows } );
					closeButton( px + width - 19, py + 2, "party-summon-close" );
				} else {
					const summon = game.social.summon,
						layout = partySummonWindowLayout( w, h, summon.rows.length, partySummonHud.position() ),
						remaining = summon.rows[0]?.remaining ?? Math.max( 0, summon.allowed - summon.summoned ),
						minutes = Math.floor( summon.limitSeconds / 60 ),
						seconds = String( summon.limitSeconds % 60 ).padStart( 2, "0" ),
						headers = [
							hudCopy( "UIIT_STT_PARTY_SUMMON" ).replace( "%d", String( summon.allowed ) ),
							hudCopy( "UIIT_STT_PARTY_SUMMON_PERSONNEL" ).replace( "%d", String( summon.summoned ) ),
							hudCopy( "UIIT_STT_PARTY_SUMMON_LIMIT_TIME" ) + ": " +
							(summon.limitSeconds ? minutes + ":" + seconds : "-"),
							hudCopy( "UIIT_STT_PARTY_SUMMON_LIMIT_COUNT" ) + ": " + remaining
						];
					paths.push( ...partyProposalAssets() );
					controls.push( {
						id: "party-summon-window-body",
						label: hudCopy( "UIIT_PAG_PARTY_SUMMON" ),
						kind: "region",
						rect: layout.frame
					}, {
						id: "party-summon-window-drag",
						label: hudCopy( "UIIT_PAG_PARTY_SUMMON" ),
						kind: "region",
						draggable: true,
						rect: layout.drag
					} );
					frameDraw.messageChrome(
						drawFrame,
						{ ...layout, background: layout.frame },
						hudCopy( "UIIT_PAG_PARTY_SUMMON" )
					);
					for ( let i = 0; i < headers.length; i++ ) {
						quads.push( ...text.quads( headers[i]!, layout.headers[i]!, full, white, { vAlign: 0 } ) );
					}
					quads.push(
						...text.quads( hudCopy( "UIIT_STT_PARTY_SUMMON_MEMBER_NAME" ), layout.columns[0], full, white, {
							vAlign: 0
						} ),
						...text.quads( hudCopy( "UIIT_STT_PARTY_SUMMON_ENTRANCE" ), layout.columns[1], full, white, {
							vAlign: 0
						} )
					);
					for ( let i = 0; i < summon.rows.length; i++ ) {
						const row = summon.rows[i]!,
							name = game.social.members.find( m => m.id === row.gid )?.name ?? String( row.gid ),
							possible = row.eligibility === PARTY_SUMMON_POSSIBLE,
							color: readonly [number, number, number, number] = row.entered ?
								[ 0x99 / 255, 0x99 / 255, 0x99 / 255, 1 ] :
								possible ?
								[ 0x02 / 255, 0xda / 255, 0x11 / 255, 1 ] :
								white;
						quads.push(
							...text.quads( name, layout.rows[i]!.name, full, white, { vAlign: 0 } ),
							...text.quads(
								hudCopy(
									possible ? "UIIT_CTL_PARTY_SUMMON_POSSILBE" : "UIIT_CTL_PARTY_SUMMON_IMPOSSILBE"
								),
								layout.rows[i]!.state,
								full,
								color,
								{ vAlign: 0 }
							)
						);
					}
					button(
						"party-summon",
						hudCopy( "UIIT_CTL_PARTY_SUMMON" ),
						layout.summon[0],
						layout.summon[1],
						96
					);
					button( "party-summon-close", hudCopy( CLOSE_CAPTION ), layout.close[0], layout.close[1], 76 );
				}
				drawFrame.gameWindows?.capture( drawFrame, startWindow, "party-summon" );
			}
			// The member's recall asks (recall-prompt.ts): the Forgotten World
			// recall (S->C 0x751A, #4896, the 20 s box with the leader's name,
			// finding claim 3.4) or the Guild Recall Scroll's Agreement window
			// (S->C 0x77C0, 5495A0), in the shared proposal geometry.
			const recallPrompt = recallPromptView( game?.social, hudCopy );
			if ( recallPrompt && worldVisible ) {
				const kept = ( id: string | null ) =>
					!!id &&
					(id.startsWith( "rebirth-" ) || id.startsWith( "invite-" ) || id.startsWith( "resurrection-" ) ||
						id.startsWith( "instance-" ) || id.startsWith( "party-summon-" ) ||
						id.startsWith( "party-recall-" ) || id.startsWith( "guild-recall-" ));
				const promptMark = prompt( kept );
				if ( !flexible && !kept( focus ) ) {
					focus = drawFrame.focus = null;
					composing = false;
				}
				paths.push( ...partyProposalAssets() );
				const layout = partySummonBoxLayout( w, h, null );
				controls.push( {
					id: recallPrompt.id + "-body",
					label: recallPrompt.title,
					kind: "region",
					rect: layout.frame
				} );
				frameDraw.messageChrome( drawFrame, layout, recallPrompt.title );
				quads.push(
					...recallPrompt.question.flatMap( ( line, row ) => {
						const [x, y, width, height] = layout.question;
						const rect: UiRect = [ x, y + row * RECALL_PROMPT_LINE_PITCH, width, height ];
						return text.quads( line, rect, full, white, { vAlign: 0 } );
					} )
				);
				button(
					recallPrompt.id + "-accept",
					hudCopy( "UIIT_CTL_YES" ),
					layout.accept[0],
					layout.accept[1],
					76
				);
				button( recallPrompt.id + "-refuse", hudCopy( "UIIT_CTL_NO" ), layout.refuse[0], layout.refuse[1], 76 );
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			/*
			================
			drawPartyRecall

			The Forgotten World recall roster (0xB519, #4896): the v1.188
			CNIFSummonPartyUserWnd over its own layout (party-recall-view.ts),
			centred, with the title bar's close. The owner holds the selection
			and whether Summon is enabled.
			================
			*/
			function drawPartyRecall( social: SocialState, layout: ResLayout ) {
				const view = partyRecallViews.view( layout ),
					[width, height] = view.size(),
					px = Math.round( (w - width) / 2 ),
					py = Math.round( (h - height) / 2 ),
					rect: UiRect = [ px, py, width, height ],
					rows = (social.partyRecall?.rows ?? []).slice( 0, PARTY_RECALL_SLOT_COUNT ).map( row => ({
						gid: row.gid,
						name: social.members.find( m => m.id === row.gid )?.name ?? String( row.gid ),
						state: godRecallStatusLabel( row.status, hudCopy ),
						stateColor: godRecallStatusColor( row.status ),
						stateHelp: godRecallStatusHelp( row.status, hudCopy ),
						level: String( row.level ),
						limit: godRecallWaitLabel( row.cooldownMinutes, hudCopy )
					}) );
				controls.push( {
					id: "party-recall-window-body",
					label: hudCopy( "UIIT_PAG_PARTY_SUMMON" ),
					kind: "region",
					rect
				} );
				blocks.push( rect );
				view.draw( drawFrame, {
					x: px,
					y: py,
					copy: hudCopy,
					rows,
					selected: partyRecallHud.selected(),
					summonEnabled: partyRecallHud.canSummon( uiNow )
				} );
				closeButton( px + width - 19, py + 2, "party-recall-close" );
			}
			// The window draws once its layout is decoded; a build whose VSRO
			// import never ran has none and opens no window.
			if ( partyRecallHud.visible() && game?.social?.partyRecall && worldVisible ) {
				const startWindow = markWindow( drawFrame );
				resLayoutResources.request( "res-ui", PARTY_RECALL_LAYOUT );
				const layout = resLayoutResources.take( "res-ui", PARTY_RECALL_LAYOUT );
				if ( layout ) drawPartyRecall( game.social, layout );
				drawFrame.gameWindows?.capture( drawFrame, startWindow, "party-recall" );
			}
			const fatalAssetFailure = next.frontend?.error ?? next.resourceError ?? hud.error() ?? text.error() ??
				guideResources.error() ??
				minimapResources.error();
			const assetFailure = next.worldError ?? fatalAssetFailure ?? (worldVisible ? null : resources.error());
			let nativeLoadError = false;
			if ( assetFailure && phase !== "disconnected" ) {
				const dw = Math.min( 600, w - 20 ),
					details = resourceErrorLines( assetFailure, dw - 48, value => text.run( value ).width ),
					layout = messageBox( w, h, dw, 122 + details.length * 14 ),
					[ex, ey] = layout.frame,
					art = partyProposalAssets();
				paths.push( ...art );
				nativeLoadError = art.every( path => resources.has( path ) ) && !!text.path() &&
					resources.has( text.path()! ) && !text.error();
				controls = drawFrame.controls = [];
				blocks = drawFrame.blocks = [ full ];
				if ( nativeLoadError ) {
					frameDraw.messageChrome(
						drawFrame,
						layout,
						next.worldRetrying ? "Connection interrupted" : "Unable to finish loading"
					);
					quads.push(
						...text.quads(
							next.worldRetrying ? "Connection lost. Retrying automatically..." : next.worldError ?
								"World resources could not be loaded." :
								fatalAssetFailure ?
								"Unable to load resources. Reload to try again." :
								"Interface resources unavailable. Retrying...",
							[ ex + 16, ey + 48, dw - 32, 18 ],
							full,
							white,
							{ hAlign: 1, vAlign: 0 }
						)
					);
					for ( const [i, line] of details.entries() ) {
						quads.push(
							...text.quads( line, [ ex + 24, ey + 74 + i * 14, dw - 48, 14 ], full, white, {
								vAlign: 0
							} )
						);
					}
					if ( next.worldError ) {
						button(
							"world-load-retry",
							"Retry",
							ex + (dw - 76) / 2,
							ey + layout.frame[3] - 38,
							76,
							false,
							false,
							6
						);
					}
				}
			}
			if ( worldVisible && activeNoticeDialog ) {
				const layout = noticeDialog(
					w,
					h,
					noticeDialogLines( hudCopy, activeNoticeDialog ),
					value => text.run( value ).width,
					noticeDialogPosition,
					!!activeNoticeDialog.answers?.cancelLabel
				);
				noticeDialogFrame = layout.frame;
				const promptMark = prompt();
				paths.push( ...partyProposalAssets() );
				controls.push( {
					id: "notice-dialog-drag",
					label: hudCopy( activeNoticeDialog.title ),
					kind: "region",
					draggable: true,
					rect: layout.drag
				} );
				frameDraw.messageChrome( drawFrame, layout, hudCopy( activeNoticeDialog.title ) );
				for ( const [i, line] of layout.lines.entries() ) {
					quads.push(
						...text.quads(
							line,
							[ layout.body[0], layout.body[1] + i * 23, layout.body[2], 23 ],
							full,
							white,
							{ hAlign: 1, vAlign: 0 }
						)
					);
				}
				button(
					"notice-dialog-confirm",
					hudCopy( activeNoticeDialog.answers?.confirmLabel ?? "UIIT_CTL_CONFIRM" ),
					layout.confirm[0],
					layout.confirm[1],
					layout.confirm[2],
					false,
					false,
					6
				);
				const cancelLabel = activeNoticeDialog.answers?.cancelLabel;
				if ( cancelLabel ) {
					button(
						"notice-dialog-cancel",
						hudCopy( cancelLabel ),
						layout.cancel[0],
						layout.cancel[1],
						layout.cancel[2],
						false,
						false,
						6
					);
				}
				drawFrame.gameWindows?.capture( drawFrame, promptMark );
			}
			if ( phase === "disconnected" ) {
				/*
				================
				copy
				================
				*/
				const layout = disconnectDialog( w, h, disconnectPosition ),
					copy = ( key: string, fallback: string ) => hudCopy( key ) || title.catalog( key ) || fallback;
				controls = drawFrame.controls = [];
				blocks = drawFrame.blocks = [ full ];
				if ( focus !== "disconnect-confirm" ) {
					focus = drawFrame.focus = null;
					composing = false;
				}
				controls.push( {
					id: "disconnect-drag",
					label: copy( "UIIT_STT_CONFIRM_BOX", "Confirmation window" ),
					kind: "region",
					draggable: true,
					rect: layout.drag
				} );
				frameDraw.messageChrome( drawFrame, layout, copy( "UIIT_STT_CONFIRM_BOX", "Confirmation window" ) );
				quads.push(
					...text.box(
						(next.session?.disconnectMessage ||
							copy( "UIIT_MSG_MSGBOX_NETOFF", "Disconnected from the server." )) +
							(next.session?.incidentID ? `\nRef: ${next.session.incidentID}` : ""),
						[ layout.message[0] + 8, layout.message[1] - 14, layout.message[2] - 16, 54 ],
						full,
						white,
						{ hAlign: 1, vAlign: 0 }
					)
				);
				button(
					"disconnect-confirm",
					copy( "UIIT_CTL_CONFIRM", "Confirm" ),
					layout.confirm[0],
					layout.confirm[1],
					76,
					false,
					false,
					6
				);
			}
			if ( worldVisible && game && itemMall.isOpen() && hud.data() ) {
				const data = hud.data()!;
				// The later rail is the mall's standing rail (#3916): the
				// browse state names it directly, no option feeds it.
				// The later client's renewal window is the desktop Item Mall
				// whenever the later import published it (renewal-mall-view.ts;
				// owner 2026-11-20, agreed with rptlee: default, not
				// Experimental). A build without the import keeps the classic
				// window, and the phone reflow keeps its own layout.
				const renewalMall = !compact ? data.renewalMall : null;
				itemMall.setRenewal( renewalMall !== null );
				itemMall.setNames( data.strings );
				let state = itemMall.read( game.itemMall );
				const root = data.windows.ifitemmall!;
				const frame = data.root.GDR_ITEM_MALL!;
				const ox = Math.floor( (w - frame.rect[2]) / 2 );
				const oy = Math.floor( (h - frame.rect[3]) / 2 );
				/*
				================
				drawMallSilkPage

				The silk list page (the wire is port-only, #2269): CIFSilkBuyList's
				OnCreate (0x6CED10) builds these sections of the classic
				shop layout but never fills a row; the rows are the
				worker's recorded-history publication for the selected
				list and period - recorded uses on the Buying list,
				recorded credits on the Obtained list (#3916), whose
				title the later client's own key names. Both mall
				windows draw it - the classic at its shop origin, the
				renewal centred on its own window - because the page
				state is the mall owner's, not either window's.
				(sx, sy) is the shop layout's origin.
				================
				*/
				function drawMallSilkPage( sx: number, sy: number ) {
					const shop = data.windows.ifitemmallshop!;
					for ( const node of authoredPaintOrder( shop ) ) {
						if ( mallSilkPageNode( node ) ) authoredChrome( node, sx, sy );
					}
					const title = authoredRect( mallControl( shop, 40 ), sx, sy );
					const history = game?.itemMallSilkHistory;
					const shown = history?.period === state.silk.period && history?.list === state.silk.list ?
						history :
						undefined;
					authoredChrome(
						{
							...mallControl( shop, 40 ),
							text: state.silk.list === "receive" ?
								"UIIT_STT_SILKMALL_RECEIVE_LIST" :
								"UIIT_STT_SILK_INQUIRY_MONTH_SILK"
						},
						sx,
						sy
					);
					closeButton( title[0] + title[2] - 12, title[1] + 4, "item-mall-silk-close" );
					authoredText( mallControl( shop, 30 ), sx, sy, hudCopy( "UIIT_STT_SILK_INQUIRY_NUMBER" ) );
					authoredText(
						mallControl( shop, 31 ),
						sx,
						sy,
						hudCopy( "UIIT_STT_SILK_INQUIRY_CHARGE_SILK" )
					);
					authoredText( mallControl( shop, 32 ), sx, sy, hudCopy( "UIIT_STT_SILK_INQUIRY_DATE" ) );
					authoredText(
						mallControl( shop, 36 ),
						sx,
						sy,
						shown?.pending ?
							hudCopy( "UIIT_MSG_SILK_INQUIRY_WAIT" ) :
							shown && shown.rows.length === 0 ?
							hudCopy( "UIIT_MSG_SILK_INQUIRY_NOT_INQUIRY" ) :
							""
					);
					authoredText(
						mallControl( shop, 26 ),
						sx,
						sy,
						shown ? `${shown.total}${hudCopy( "UIIT_STT_ROLL_OF_CLOTH" )}` : ""
					);
					if ( shown ) {
						// The layout authors fourteen row bars (80..93 at y=189,
						// step 23); the newest recorded uses fill them in order.
						for ( let index = 0; index < Math.min( shown.rows.length, 14 ); index++ ) {
							const row = shown.rows[index]!, y = sy + 189 + index * 23;
							quads.push(
								...text.quads( String( index + 1 ), [ sx + 24, y, 50, 24 ], full, white, {
									hAlign: 1,
									vAlign: 1
								} ),
								...text.quads( String( row.charged ), [ sx + 74, y, 146, 24 ], full, white, {
									hAlign: 1,
									vAlign: 1
								} ),
								...text.quads(
									mallSilkHistoryDate( row.at ),
									[ sx + 220, y, 154, 24 ],
									full,
									white,
									{ hAlign: 1, vAlign: 1 }
								)
							);
						}
					}
					authoredLabeledButton(
						mallControl( shop, 28 ),
						sx,
						sy,
						"item-mall-silk-inquire",
						hudCopy( "UIIT_CTL_SILK_INQUIRY" ),
						!!shown?.pending || !!game?.inventoryPending
					);
					const combo = authoredRect( mallControl( shop, 70 ), sx, sy );
					comboBox(
						combo,
						"item-mall-silk-combo",
						hudCopy( "UIIT_STT_SILK_INQUIRY_PERIOD" ),
						hudCopy( mallSilkPeriodTexts[state.silk.period]! )
					);
					if ( state.silk.comboOpen ) {
						const list: UiRect = [
							combo[0],
							combo[1] + combo[3],
							combo[2],
							mallSilkPeriodTexts.length * 18
						];
						rect( list, [ 0, 0, 0, 1 ] );
						blocks.push( list );
						for ( let index = 0; index < mallSilkPeriodTexts.length; index++ ) {
							const cell: UiRect = [ list[0], list[1] + index * 18, list[2], 18 ];
							if ( index === state.silk.period ) rect( cell, [ .2, .25, .3, 1 ] );
							quads.push(
								...text.quads(
									hudCopy( mallSilkPeriodTexts[index]! ),
									[ cell[0] + 4, cell[1], cell[2] - 8, cell[3] ],
									cell,
									white
								)
							);
							controls.push( {
								id: "item-mall-silk-period:" + index,
								label: hudCopy( mallSilkPeriodTexts[index]! ),
								rect: cell,
								kind: "button",
								selected: index === state.silk.period
							} );
						}
					}
				}
				// Underlying windows retain state while the mall is open; CGWndBase
				// input dispatch (9FEC50 -> CGInterface_OnWorldMessage 67CCA0) still
				// forwards world pointer events outside CIFItemMall's bounds.
				if ( !flexible ) controls = drawFrame.controls = [];
				const mallAdmission = beginWindow();
				paths.push( ...mallMenuArtwork() );
				if ( compact ) {
					if ( !flexible ) blocks = drawFrame.blocks = [ full ];
					// Port-only, owner-approved reflow. Never scale the Mall's text or
					// combine its background with a purchase dialog's fitting bounds.
					const margin = 8, touch = 40, gap = 4, cardHeight = 112, tabPitch = 28;
					const contentWidth = w - margin * 2;
					const columns = Math.max( 1, Math.min( 2, Math.floor( contentWidth / 240 ) ) );
					const tabColumns = Math.max( 1, Math.floor( contentWidth / 140 ) );
					const tabRows = Math.ceil( state.tabs.length / tabColumns );
					// Port-only (#3257): the later rail's search row takes
					// 36 pixels above the tabs while browsing a category.
					const searchTop = state.compactView === "shop" && state.category >= 0 && state.categoriesLater;
					const browsingTop = 124 + (searchTop ? 36 : 0);
					const productTop = browsingTop + tabRows * tabPitch;
					const visibleRows = Math.max( 1, Math.floor( (h - touch - margin - productTop) / cardHeight ) );
					itemMall.setPageSize( Math.min( 6, columns * visibleRows ) );
					state = itemMall.read( game.itemMall );
					const busy = !!game.inventoryPending || state.batchPending;
					/*
					================
					mallText
					================
					*/
					function mallText( value: string, r: UiRect ) {
						quads.push( ...text.box( value, r, r, white, { fontIndex: 0, hAlign: 0, vAlign: 0 } ) );
					}
					/*
					================
					mallButton
					================
					*/
					function mallButton( id: string, caption: string, r: UiRect, disabled = false ) {
						button( id, caption, r[0], r[1] + (r[3] - 24) / 2, r[2], disabled );
						controls[controls.length - 1] = { ...controls[controls.length - 1]!, rect: r };
					}
					/*
					================
					mallEdit
					================
					*/
					function mallEdit( id: string, value: number, r: UiRect, maxLength: number ) {
						rect( r, [ .02, .025, .03, 1 ] );
						mallText( String( value ), [ r[0] + 4, r[1] + 12, r[2] - 8, 16 ] );
						controls.push( {
							id,
							label: id === "item-mall-quantity" ? "Quantity" : "Points",
							kind: "text",
							rect: r,
							value: String( value ),
							maxLength,
							disabled: busy,
							// The value is drawn 4 px into the box (mallText above).
							textInsets: [ 4, 0, 0, 0 ]
						} );
					}
					authoredChrome( { ...mallControl( root, 21 ), rect: [ 12, 40, w - 24, h - 52 ], text: "" }, 0, 0 );
					authoredChrome( { ...frame, type: "CIFFrame", rect: full, text: "" }, 0, 0 );
					mallText( hudCopy( frame.text ), [ margin, 12, contentWidth - 72, 22 ] );
					mallText(
						`Silk ${game.itemMall?.silk ?? 0}   Earned ${game.itemMall?.earnedSilk ?? 0}   Gift ${
							game.itemMall?.giftSilk ?? 0
						}   Points ${game.itemMall?.points ?? 0}${mallHonorBalanceText( game.itemMall )}`,
						[ margin, 52, Math.max( 1, contentWidth - 64 ), 28 ]
					);
					if ( state.pointDialog || state.selected || state.question ) {
						paths.push( ...partyProposalAssets() );
						quads.push(
							...normalTile(
								[ margin, 80, contentWidth, h - 80 - margin ],
								MESSAGE_TILE_URL,
								resources.size( MESSAGE_TILE_URL ),
								full
							)
						);
						quads.push(
							...frameRing(
								[ margin, 80, contentWidth, h - 80 - margin ],
								frameParts().map( framePart( MESSAGE_FRAME ) ),
								PARTS.map( part => resources.size( nativeImage( MESSAGE_FRAME + part + ".ddj" ) ) ),
								full
							)
						);
						const dx = margin, dy = 88, dw = contentWidth;
						if ( state.pointDialog ) {
							mallText( hudCopy( "UIIT_STT_SILKMALL_USE_POINT" ), [ dx, dy, dw, 32 ] );
							mallText( `Available ${game.itemMall?.points ?? 0} / Maximum ${state.pointLimit}`, [
								dx,
								dy + 36,
								dw,
								32
							] );
							mallEdit( "item-mall-point-value", state.pointDraft, [ dx, dy + 76, dw, touch ], 10 );
							mallButton( "item-mall-points-apply", hudCopy( "UIIT_CTL_CONFIRM" ), [
								dx,
								dy + 124,
								(dw - gap) / 2,
								touch
							], busy );
							mallButton( "item-mall-points-close", hudCopy( "UIIT_CTL_CANCEL" ), [
								dx + (dw + gap) / 2,
								dy + 124,
								(dw - gap) / 2,
								touch
							] );
						} else if ( state.selected && game.itemMall ) {
							const offer = state.selected;
							mallText( mallTitle( hudCopy( offer.name ), offer ), [ dx, dy, dw, 32 ] );
							const price = mallCurrencyRows( offer, state.quantity, state.points ).rows.map( row =>
								`${hudCopy( row.label )}: ${row.amount}`
							).join( "   " );
							mallText( price, [ dx, dy + 36, dw, 40 ] );
							mallButton(
								"item-mall-quantity-down",
								"−",
								[ dx, dy + 80, touch, touch ],
								busy || state.quantity <= 1
							);
							mallEdit( "item-mall-quantity", state.quantity, [
								dx + touch + gap,
								dy + 80,
								dw - 2 * (touch + gap),
								touch
							], 5 );
							mallButton(
								"item-mall-quantity-up",
								"+",
								[ dx + dw - touch, dy + 80, touch, touch ],
								busy || state.quantity >= offer.purchaseLimit
							);
							if ( offer.allowsPoints ) {
								mallButton(
									"item-mall-points",
									`${hudCopy( "UIIT_STT_SILKMALL_USE_POINT" )}: ${state.points}`,
									[ dx, dy + 124, dw, touch ],
									busy
								);
							}
							// Port-only (#4133): the confirm states the outcome
							// before the player buys.
							mallText(
								itemMall.outcome( game.itemMall ),
								[ dx, h - touch - margin - 40, dw, 32 ]
							);
							mallButton( "item-mall-purchase", hudCopy( "UIIT_STT_BUY" ), [
								dx,
								h - touch - margin,
								(dw - gap) / 2,
								touch
							], busy || game.itemMall.pending );
							mallButton( "item-mall-cancel", hudCopy( "UIIT_CTL_CANCEL" ), [
								dx + (dw + gap) / 2,
								h - touch - margin,
								(dw - gap) / 2,
								touch
							], busy );
						} else if ( state.question ) {
							const question = state.question;
							const quote = mallQuestionLayout( question.kind, question.offers.length );
							mallText( hudCopy( quote.caption ), [ dx, dy, dw, 32 ] );
							mallText(
								question.offers.length === 1 ?
									mallTitle( hudCopy( question.offers[0]!.name ), question.offers[0]! ) :
									`${question.offers.length} items`,
								[ dx, dy + 36, dw, 32 ]
							);
							if ( question.kind === "basket" || question.kind === "worn" ) {
								const silk = question.offers.reduce( ( sum, offer ) => sum + offer.silk, 0 ) -
									state.points;
								const gift = question.offers.reduce( ( sum, offer ) => sum + offer.giftSilk, 0 );
								mallText( `Silk ${silk}   Gift ${gift}`, [ dx, dy + 72, dw, 32 ] );
								if ( state.pointLimit > 0 ) {
									mallButton(
										"item-mall-points",
										`${hudCopy( "UIIT_STT_SILKMALL_USE_POINT" )}: ${state.points}`,
										[ dx, dy + 108, dw, touch ],
										busy
									);
								}
							}
							if ( (question.kind === "basket" || question.kind === "worn") && game.itemMall ) {
								// Port-only (#4133): as the single purchase above.
								mallText(
									mallPurchaseOutcomeText( game.itemMall, question.offers, 1, state.points, true ),
									[ dx, h - touch - margin - 40, dw, 32 ]
								);
							}
							mallButton( "item-mall-question-confirm", hudCopy( quote.confirm ), [
								dx,
								h - touch - margin,
								(dw - gap) / 2,
								touch
							], busy || !!game.itemMall?.pending || state.batchPending );
							mallButton( "item-mall-question-cancel", hudCopy( "UIIT_CTL_CANCEL" ), [
								dx + (dw + gap) / 2,
								h - touch - margin,
								(dw - gap) / 2,
								touch
							] );
						}
					} else {
						const actionWidth = (contentWidth - gap * 2) / 3;
						mallButton( "item-mall-home", "Categories", [ margin, 80, actionWidth, touch ] );
						mallButton( "item-mall-view:bag", "Bag", [
							margin + actionWidth + gap,
							80,
							actionWidth,
							touch
						] );
						mallButton( "item-mall-view:preview", "Preview", [
							margin + 2 * (actionWidth + gap),
							80,
							actionWidth,
							touch
						] );
						if ( state.compactView === "shop" && state.category === -1 ) {
							const menuWidth = contentWidth;
							const categoryColumns = Math.max( 2, Math.floor( menuWidth / 174 ) );
							const categoryWidth = (menuWidth - gap * (categoryColumns - 1)) / categoryColumns;
							state.categories.forEach( ( category, index ) => {
								const disabled = category.key !== "basket" &&
									!game.itemMall?.tabs.some( tab => tab.category === category.key );
								const node = mallMenuControl(
									mallControl( root, 8 ),
									index,
									false,
									disabled,
									state.categories
								);
								const r: UiRect = [
									margin + index % categoryColumns * (categoryWidth + gap),
									124 + Math.floor( index / categoryColumns ) * (touch + gap),
									categoryWidth,
									touch
								];
								image( r, node.texture );
								const icon = mallCategoryIcon( node, index, disabled, state.categories );
								image( [ r[0] + 6, r[1] + 10, 20, 20 ], icon.texture );
								mallText( hudCopy( node.text ), [ r[0] + 40, r[1] + 12, r[2] - 48, 20 ] );
								controls.push( {
									id: node.name,
									label: hudCopy( node.text ),
									kind: "button",
									rect: r,
									disabled
								} );
							} );
						} else if ( state.compactView === "bag" ) {
							const bag = compactMallBagLayout( {
								width: w,
								height: h,
								total: game.inventorySlotCount ?? 0,
								equipment: game.equipmentSlotCount ?? 13,
								requestedPage: state.compactBagPage
							} );
							const lattice: UiRect = [ bag.left, bag.top, bag.columns * 36, bag.rows * 36 ];
							authoredChrome(
								{
									...mallControl( data.windows.ifitemmallinventory!, 2 ),
									rect: [ lattice[0] - 3, lattice[1] - 3, lattice[2] + 6, lattice[3] + 6 ],
									text: ""
								},
								0,
								0
							);
							authoredChrome(
								{ ...mallControl( data.windows.ifitemmallinventory!, 1 ), rect: lattice, text: "" },
								0,
								0
							);
							for ( const cell of bag.slots ) {
								const item = game.inventory.find( item => item.slot === cell.slot );
								const path = cell.enabled ? item && iconPath( item.icon ) : data.popupArt.blocked;
								if ( path ) image( cell.rect, path );
								if ( cell.enabled && item ) {
									equipmentOverlay( item, cell.rect );
									itemEffects( "item-mall-slot:" + cell.slot, item, cell.rect );
									itemCount( item, cell.rect );
									controls.push( {
										id: "item-mall-slot:" + cell.slot,
										label: item.name ?? "",
										kind: "button",
										rect: cell.rect
									} );
								}
							}
							mallButton( "item-mall-bag-slice:" + (bag.page - 1), "< Bag", [
								margin,
								h - touch - margin,
								90,
								touch
							], bag.page <= 0 );
							mallButton( "item-mall-bag-slice:" + (bag.page + 1), "Bag >", [
								w - margin - 90,
								h - touch - margin,
								90,
								touch
							], bag.page + 1 >= bag.pages );
						} else if ( state.compactView === "preview" ) {
							const previewRect: UiRect = [
								margin + 8,
								128,
								contentWidth - 16,
								Math.max( 1, h - 128 - touch - margin - gap )
							];
							authoredChrome(
								{
									...mallControl( root, 2 ),
									rect: [ margin, 124, contentWidth, h - 124 - touch - margin ],
									text: ""
								},
								0,
								0
							);
							if ( game.localGid && previewRect[2] > 0 && previewRect[3] > 0 ) {
								quads.push( mallDoll.quad( previewRect, state.previewGid ?? game.localGid, full ) );
								controls.push( mallDoll.control( previewRect ) );
							}
							mallButton( "item-mall-root:4", "Buy worn", [
								margin,
								h - touch - margin,
								(contentWidth - gap) / 2,
								touch
							], !state.worn.length || busy );
							mallButton( "item-mall-root:5", "Take off", [
								margin + (contentWidth + gap) / 2,
								h - touch - margin,
								(contentWidth - gap) / 2,
								touch
							], !state.worn.length || busy );
						} else {
							if ( searchTop ) {
								rect( [ margin, 124, contentWidth, 32 ], [ .02, .025, .03, 1 ] );
								if ( !state.search ) mallText( "Search", [ margin + 4, 132, contentWidth - 8, 16 ] );
								// Never locked: its edits are local state, and a locked
								// editor silently eats its editing keys (#4153).
								controls.push( {
									id: "item-mall-search",
									label: "Search",
									kind: "text",
									rect: [ margin, 124, contentWidth, 32 ],
									value: state.search,
									maxLength: 32,
									// The prompt is drawn 4 px into the box (mallText above).
									textInsets: [ 4, 0, 0, 0 ]
								} );
							}
							const tabWidth = (contentWidth - gap * (tabColumns - 1)) / tabColumns;
							state.tabs.forEach( ( tab, index ) => {
								const node = mallTabControl( mallControl( root, 8 ), index, index === state.tab );
								const r: UiRect = [
									margin + index % tabColumns * (tabWidth + gap),
									browsingTop + Math.floor( index / tabColumns ) * tabPitch,
									tabWidth,
									tabPitch
								];
								const caption = state.categoriesLater ?
									(mallTabCaptionLater( tab, index ) ?? hudCopy( tab.label )) :
									hudCopy( tab.label );
								image( r, node.texture );
								mallText( caption, [ r[0] + 4, r[1] + 6, r[2] - 8, 18 ] );
								controls.push( {
									id: node.name,
									label: caption,
									kind: "button",
									rect: r,
									selected: index === state.tab
								} );
							} );
							const cardWidth = (contentWidth - gap * (columns - 1)) / columns;
							state.offers.forEach( ( offer, index ) => {
								const x = margin + index % columns * (cardWidth + gap),
									y = productTop + Math.floor( index / columns ) * cardHeight;
								const rowArt = data.windows.ifitemmallshopslot!;
								image( [ x, y, cardWidth, cardHeight - gap ], mallControl( rowArt, 50 ).texture );
								image( [ x + 40, y + 4, cardWidth - 44, 36 ], mallControl( rowArt, 2 ).texture );
								const icon = iconPath( offer.icon );
								if ( icon ) image( [ x + 4, y + 4, 32, 32 ], icon );
								const mark = state.categoriesLater ? mallBadgeMark( offer.badge ) : undefined;
								if ( mark ) {
									rect( [ x + 24, y + 2, 12, 12 ], mark.color );
									quads.push( ...text.quads( mark.letter, [ x + 24, y + 3, 12, 10 ], full, white, {
										hAlign: 1,
										vAlign: 1
									} ) );
								}
								controls.push( {
									id: "item-mall-offer:" + offer.packageId,
									label: mallTitle( hudCopy( offer.name ), offer ),
									kind: "button",
									rect: [ x + 4, y + 4, 32, 32 ]
								} );
								mallText( mallTitle( hudCopy( offer.name ), offer ), [
									x + 40,
									y + 4,
									cardWidth - 44,
									36
								] );
								mallText( mallCompactPrice( offer, hudCopy ), [
									x + 4,
									y + 40,
									cardWidth - 8,
									24
								] );
								const bw = (cardWidth - 16) / 3;
								mallButton( "item-mall-buy:" + index, hudCopy( "UIIT_STT_BUY" ), [
									x + 4,
									y + 64,
									bw,
									touch
								], busy );
								mallButton(
									"item-mall-wear:" + index,
									"Wear",
									[ x + 8 + bw, y + 64, bw, touch ],
									busy || !game.itemMall || !itemMall.wearEnabled( offer, game.itemMall )
								);
								mallButton(
									"item-mall-reserve:" + index,
									state.categories[state.category]?.key === "basket" ? "Remove" : "Basket",
									[
										x + 12 + bw * 2,
										y + 64,
										bw,
										touch
									],
									busy
								);
							} );
							const pages = Math.ceil( state.count / state.pageSize ), footerY = h - touch - margin;
							mallButton(
								"item-mall-page:" + (state.page - 1),
								"<",
								[ margin, footerY, touch, touch ],
								state.page <= 0
							);
							mallButton( "item-mall-page:" + (state.page + 1), ">", [
								w - margin - touch,
								footerY,
								touch,
								touch
							], state.page + 1 >= pages );
							if ( state.categories[state.category]?.key === "basket" ) {
								// Buy All and Empty side by side (the native
								// zzim pair, #3916): Empty takes 90 px at the
								// row's right, Buy basket the rest.
								const rowWidth = contentWidth - 2 * (touch + gap);
								mallButton( "item-mall-buy-all", "Buy basket", [
									margin + touch + gap,
									footerY,
									rowWidth - 90 - gap,
									touch
								], !state.count || busy );
								mallButton( "item-mall-basket-empty", "Empty", [
									margin + touch + gap + rowWidth - 90,
									footerY,
									90,
									touch
								], !state.count || busy );
							} else {mallText( `${state.page + 1} / ${Math.max( 1, pages )}`, [
									margin + touch + gap,
									footerY + 12,
									contentWidth - 2 * (touch + gap),
									20
								] );}
						}
					}
					const missing = frameDraw.unloadedImages( resources, paths, mallAdmission[3] );
					windowMissing.push( ...missing );
					if ( !fontPath || !resources.has( fontPath ) || missing.length ) {
						quads.length = mallAdmission[0];
						if ( flexible ) controls.length = mallAdmission[1];
						else controls = drawFrame.controls = [];
					} else {
						const painted = resolveTextOverlaps( quads.slice( mallAdmission[0] ) );
						quads.length = mallAdmission[0];
						quads.push( ...painted );
					}
					mallButton( "item-mall-close", "Close", [ w - margin - 64, margin, 64, touch ] );
				} else {
					itemMall.setPageSize( renewalMall ? RENEWAL_GOODS_PER_PAGE : MALL_ROWS_PER_PAGE );
					state = itemMall.read( game.itemMall );
					if ( renewalMall ) {
						const height = renewalMallHeight( game.itemMall );
						const origin = renewalMallOrigin( w, h, height );
						const windowRect: UiRect = [ origin[0], origin[1], RENEWAL_MALL_WIDTH, height ];
						blocks.push( windowRect );
						const ops = renewalMallView( {
							data: renewalMall,
							browse: state,
							balance: game.itemMall,
							character: { name: next.session?.character ?? "", level: game.progression?.level },
							origin,
							strings: data.strings,
							busy: !!game.inventoryPending,
							wearable: state.offers.map( offer =>
								!!game.itemMall && itemMall.canWear( offer, game.itemMall )
							),
							searchFocused: focus === "item-mall-search",
							textWidth: ( value, bold ) => text.run( value, bold ? 2 : 0 ).width,
							goodsTitle: experimental.state().saved.mallGoodsTitle
						} );
						paths.push( ...renewalMallPictures( ops, PARTS ) );
						for ( const op of ops ) {
							if ( op.kind === "frame" ) {
								const sizes = PARTS.map( part =>
									resources.size( nativeImageFile( op.prefix + part ) )
								);
								quads.push(
									...frameRing(
										op.rect,
										frameParts().map( p => nativeImageFile( op.prefix + p ) ),
										sizes,
										full
									)
								);
							} else if ( op.kind === "image" ) {
								image( op.rect, op.path, white, op.uv );
							} else if ( op.kind === "tile" ) {
								quads.push( ...normalTile( op.rect, op.path, resources.size( op.path ), full ) );
							} else if ( op.kind === "icon" ) {
								const icon = iconPath( op.icon );
								if ( icon ) image( op.rect, icon );
							} else if ( op.kind === "text" && op.wrap ) {
								// A card's name: broken by the drawn runs' own widths into
								// the box's two lines (renewalNameLayout), the second cut
								// with "..." when more remain. Never wider than the box; the
								// clip lets the second line's descenders finish below it.
								const name = renewalNameLayout(
									textLines( op.value, op.rect[2], value => text.run( value ).width ),
									op.rect[3]
								);
								const nameClip: UiRect = [
									op.rect[0],
									op.rect[1],
									op.rect[2],
									op.rect[3] + RENEWAL_NAME_DESCENT
								];
								name.lines.forEach( ( line, index ) => {
									const lineRect: UiRect = [
										op.rect[0],
										op.rect[1] + index * name.pitch,
										op.rect[2],
										name.pitch
									];
									quads.push( ...text.quads( line, lineRect, nameClip, op.color, {
										fontIndex: 0,
										hAlign: op.hAlign,
										vAlign: 0,
										overflow: "ellipsis"
									} ) );
								} );
							} else if ( op.kind === "text" ) {
								// A caption: one line, centred as asked, cut with "...".
								quads.push( ...text.quads( op.value, op.rect, op.rect, op.color, {
									fontIndex: 0,
									fontStyle: op.bold ? 2 : 0,
									hAlign: op.hAlign,
									vAlign: op.vAlign,
									overflow: "ellipsis"
								} ) );
							} else if ( op.kind === "button" ) {
								if ( op.texture ) image( op.rect, op.texture, op.disabled ? RENEWAL_DISABLED : white );
								controls.push( {
									id: op.id,
									label: op.label,
									rect: op.rect,
									kind: "button",
									disabled: op.disabled
								} );
							} else if ( op.kind === "help" ) {
								// A wallet row's hover help (foundation/ui/mall-wallet.ts).
								controls.push( {
									id: op.id,
									kind: "region",
									label: op.text,
									helpText: op.text,
									rect: op.rect
								} );
							} else if ( op.kind === "edit" ) {
								controls.push( {
									id: op.id,
									label: op.label,
									rect: op.rect,
									kind: "text",
									value: op.value,
									maxLength: op.maxLength,
									// The value is drawn at the op's textRect, inside
									// its hit rect: the editor's text starts there.
									textInsets: [
										op.textRect[0] - op.rect[0],
										op.textRect[1] - op.rect[1],
										0,
										0
									]
								} );
								// The focused field's blinking caret, after its text and
								// centred on its line, as every single-line edit draws it.
								if ( focus === op.id && caretVisible ) {
									const box = op.textRect, lineHeight = text.extentHeight( 0 );
									const caretX = Math.min(
										box[0] + box[2] - EDIT_CARET_WIDTH,
										box[0] + text.run( op.value ).width
									);
									const caretY = box[1] + Math.floor( (box[3] - lineHeight) / 2 );
									rect(
										[ caretX, caretY, EDIT_CARET_WIDTH, lineHeight ],
										white,
										"",
										[ 0, 0, 1, 1 ],
										box
									);
								}
							} else if ( op.kind === "doll" && game.localGid ) {
								quads.push( mallDoll.quad( op.rect, state.previewGid ?? game.localGid, full ) );
								controls.push( mallDoll.control( op.rect ) );
							}
						}
						closeButton( origin[0] + RENEWAL_MALL_WIDTH - 26, origin[1] + 10, "item-mall-close" );
						if ( state.silk.open ) {
							const place = mallSilkPagePlace( data.windows.ifitemmallshop!, origin, height );
							if ( place.block ) {
								blocks.push( place.block );
								rect( place.block, MALL_SILK_BACKDROP );
							}
							drawMallSilkPage( place.sx, place.sy );
						}
					} else {
						nativeFrame( frame, ox, oy, hudCopy( frame.text ), "item-mall-close" );
						nativePage( root, ox, oy );
						// 6BC17E..6BC197 explicitly disable Buying List and Obtained List
						// through CIFButton_SetEnabled(false) in the v1.150 retail
						// client. Both lists are the later client's live pages
						// (#3916), so here 6 opens the Buying list and 7 the
						// Obtained list, neither behind an option (#2269's gate
						// is retired with it).
						for ( const node of Object.values( root ) ) {
							if ( node.type !== "CIFButton" ) continue;
							// Control ids are unique: the frame X already owns "item-mall-close".
							const id = node.id === 8 ? "item-mall-close-button" : node.id === 3 ?
								"item-mall-home" :
								node.id === 6 ?
								"item-mall-silk-open" :
								node.id === 7 ?
								"item-mall-silk-receive" :
								"item-mall-root:" + node.id;
							authoredLabeledButton(
								node,
								ox,
								oy,
								id,
								hudCopy( node.text ),
								node.id === 4 || node.id === 5 ?
									state.worn.length === 0 || state.batchPending || !!game.inventoryPending :
									node.id !== 8 && node.id !== 3 && node.id !== 6 && node.id !== 7
							);
						}
						for ( let index = 0; index < state.categories.length; index++ ) {
							const category = state.categories[index]!;
							const disabled = category.key !== "basket" &&
								!game.itemMall?.tabs.some( row => row.category === category.key );
							const node = mallMenuControl(
								mallControl( root, 8 ),
								index,
								state.category === index,
								disabled,
								state.categories
							);
							authoredLabeledButton( node, ox, oy, node.name, hudCopy( node.text ), disabled );
							authoredImage( mallCategoryIcon( node, index, disabled, state.categories ), ox, oy );
						}
						const infoOrigin = mallControl( root, 90 ).rect;
						const info = data.windows.ifitemmallmyinfo!;
						// CIFItemMallMyInfo_OnCreate (6BDA60) always hides the money sign
						// (5); on an English client (GameConfig +0x138 language 4, the
						// type.txt Language this port ships) it also hides the Point row
						// (17 box, 18 value, 19 "P", 22 caption). Port-only (#4133): the
						// earned Silk row takes the Point row's place, so its box (17)
						// draws natively and only the "P" unit (19) and caption (22) are
						// redrawn below. The Bonus Silk caption (21) is redrawn too: its
						// authored 56-pixel rect wraps "Bonus Silk" onto two lines.
						nativePage( info, ox + infoOrigin[0], oy + infoOrigin[1], [
							5,
							10,
							11,
							12,
							14,
							18,
							19,
							21,
							22
						] );
						// 6BDA60 disables Buy silk (7) and Coupon (9) only when their link
						// strings are shorter than 5; v1.150's open retail web pages.
						// Deliberate deviation, port-only, not native: there is no shop to
						// link to, so both stay disabled.
						for ( const id of [ 7, 9 ] ) {
							const node = mallControl( info, id );
							authoredLabeledButton(
								node,
								ox + infoOrigin[0],
								oy + infoOrigin[1],
								"item-mall-funding:" + id,
								hudCopy( node.text ),
								true
							);
						}
						if ( game.localGid ) {
							const picture = authoredRect(
								mallControl( info, 4 ),
								ox + infoOrigin[0],
								oy + infoOrigin[1]
							);
							paths.push( PICTURE_CLIP_PLAYER );
							const [dx, dy, dw, dh] = authoredRect( mallControl( root, 9 ), ox, oy );
							// 6BB5BA applies the native viewport insets before its 30-degree camera.
							const dollRect: UiRect = [ dx + 2, dy + 15, dw - 2, dh - 37 ];
							quads.push( {
								portraitGid: game.localGid,
								texture: "__portrait",
								rect: picture,
								uv: [ 0, 0, 1, 1 ],
								color: white,
								clip: full,
								mask: pictureClip( PICTURE_CLIP_PLAYER, picture )
							}, mallDoll.quad( dollRect, state.previewGid ?? game.localGid, full ) );
							controls.push( mallDoll.control( dollRect ) );
						}
						for (
							const [id, value] of [
								[ 10, next.session?.character ],
								[ 11, game.progression?.level ],
								[ 12, game.itemMall?.silk ],
								[ 14, game.itemMall?.giftSilk ]
							] as const
						) {
							authoredText(
								mallControl( info, id ),
								ox + infoOrigin[0],
								oy + infoOrigin[1],
								String( value ?? "" )
							);
						}
						// Port-only, not native (#4133): the earned Silk balance rides
						// the Point row's place (17 box, 18 value, 19 unit, 22
						// caption), which the English client never draws (6BDA60 above). It
						// reads exactly like the Silk and Bonus Silk rows above it: a
						// right-aligned caption, the black box, the value and the
						// "Silk" unit. No native string names earned silk, so the
						// caption and the hover help are the port's own.
						const pointCaption = mallControl( info, 22 );
						const giftCaption = mallControl( info, 21 );
						// One line, right edge kept: the Point caption's width.
						authoredText(
							{
								...giftCaption,
								rect: [
									pointCaption.rect[0],
									giftCaption.rect[1],
									pointCaption.rect[2],
									giftCaption.rect[3]
								]
							},
							ox + infoOrigin[0],
							oy + infoOrigin[1],
							hudCopy( giftCaption.text )
						);
						if ( game.itemMall ) {
							authoredText( pointCaption, ox + infoOrigin[0], oy + infoOrigin[1], EARNED_SILK_CAPTION );
							authoredText(
								mallControl( info, 18 ),
								ox + infoOrigin[0],
								oy + infoOrigin[1],
								String( game.itemMall.earnedSilk )
							);
							authoredText(
								mallControl( info, 19 ),
								ox + infoOrigin[0],
								oy + infoOrigin[1],
								hudCopy( "UIIT_STT_ROLL_OF_CLOTH" )
							);
							// Port-only, not native: hovering a wallet row, caption to
							// unit, says what that balance is, so a player can tell the
							// three Silk kinds apart.
							const walletRowHelp = (
								id: string,
								row: readonly [number, number, number],
								help: string
							) => {
								const [captionId, boxId, unitId] = row;
								const at = ( control: number ) =>
									authoredRect(
										mallControl( info, control ),
										ox + infoOrigin[0],
										oy + infoOrigin[1]
									);
								const [cx] = at( captionId ), [bx, by, bw, bh] = at( boxId ), [ux, , uw] = at( unitId );
								controls.push( {
									id,
									kind: "region",
									label: help,
									helpText: help,
									rect: [ cx, by, Math.max( bx + bw, ux + uw ) - cx, bh ]
								} );
							};
							const tradable = game.itemMall.earnedTradable;
							walletRowHelp( "item-mall-silk", MALL_SILK_ROW, silkWalletHelp( "silk", tradable ) );
							walletRowHelp(
								"item-mall-bonus-silk",
								MALL_BONUS_SILK_ROW,
								silkWalletHelp( "bonus", tradable )
							);
							walletRowHelp(
								"item-mall-earned-silk",
								MALL_EARNED_SILK_ROW,
								silkWalletHelp( "earned", tradable )
							);
						}
						const trunkOrigin = mallControl( root, 102 ).rect;
						const tx = ox + trunkOrigin[0], ty = oy + trunkOrigin[1];
						nativePage( data.windows.ifitemmalltrunk!, tx, ty );
						nativePage( data.windows.ifitemmallinventory!, tx, ty );
						// 6CD535 creates 32x32 cells at (17,19), using the inventory's
						// ordinary 32-slot pages and 36-pixel pitch. Share slot admission.
						const mallBag = inventorySlots(
							tx - 1,
							ty + 6,
							game.inventorySlotCount ?? 0,
							game.equipmentSlotCount ?? 13,
							state.bagPage
						);
						for ( const cell of mallBag.slots ) {
							const item = game.inventory.find( row => row.slot === cell.slot );
							const path = cell.enabled ? item && iconPath( item.icon ) : data.popupArt.blocked;
							if ( path ) image( cell.rect, path );
							if ( cell.enabled && item ) {
								equipmentOverlay( item, cell.rect );
								itemEffects( "item-mall-slot:" + cell.slot, item, cell.rect );
								itemCount( item, cell.rect );
								controls.push( {
									id: "item-mall-slot:" + cell.slot,
									label: item.name ?? "",
									rect: cell.rect,
									kind: "button"
								} );
							}
						}
						const selector = mallControl( data.windows.ifitemmallinventory!, 12 );
						const expansion = data.windows.ifitemmalltrunkexpbar!;
						for ( let index = 0; index < 3; index++ ) {
							const position = mallControl( data.windows.ifitemmallinventory!, 51 + index ).rect;
							const count = Math.max(
								0,
								Math.min(
									32,
									(game.inventorySlotCount ?? 0) -
										(game.equipmentSlotCount ?? 13) - 32 * index
								)
							);
							const ex = tx + position[0], ey = ty + position[1];
							nativePage( expansion, ex, ey );
							authoredImage(
								{
									...mallControl( expansion, 2 ),
									texture: nativeImageState(
										ROOT + "interface/mall/mall_inven_icon.ddj",
										count > 0 ? "" : "_disable"
									)
								},
								ex,
								ey
							);
							const spaces = mallControl( expansion, 3 ),
								icon = mallControl( expansion, 2 ),
								spacesText = count > 0 ?
									hudCopy( "UIIT_STT_SILKMALL_REMAIN_INVENTORY" ).replace( "%d", String( count ) ) :
									hudCopy( "UIIT_STT_NONE" ),
								bar = mallControl( expansion, 1 ),
								spacesLeft = ex + icon.rect[0] + icon.rect[2] + MALL_SPACES_GAP,
								spacesRight = ex + bar.rect[0] + bar.rect[2] - MALL_BAR_BEVEL;
							// GDR_ITEM_MALL_TRUNK_EXP_NUM right-aligns "32 spaces" (58
							// pixels) in 31, over the bag icon on its left. Port-only, not
							// native (former Experimental "Fit window labels"): the count is laid
							// between the icon and the bar art's bevel, on the icon's
							// height ("32" over "spaces" in the narrow face).
							if (
								!frameDraw.fittedLabel( drawFrame, {
									node: spaces,
									room: [ spacesLeft, ey + icon.rect[1], spacesRight - spacesLeft, icon.rect[3] ],
									values: [ spacesText ]
								} )
							) authoredText( spaces, ex, ey, spacesText );
						}
						const spin = data.windows.ifspincontrol!;
						const spinX = tx + selector.rect[0], spinY = ty + selector.rect[1];
						authoredText( mallControl( spin, 0 ), spinX, spinY, String( mallBag.page + 1 ) );
						for ( const [id, delta] of [ [ 1, -1 ], [ 2, 1 ] ] as const ) {
							const page = mallBag.page + delta;
							authoredButton(
								mallControl( spin, id ),
								spinX,
								spinY,
								"item-mall-bag-page:" + page,
								"",
								page < 0 || page >= mallBag.pages
							);
						}
						const shopOrigin = mallControl( root, 50 ).rect;
						const shop = data.windows.ifitemmallshop!;
						if ( !state.silk.open ) {
							for ( const node of authoredPaintOrder( shop ) ) {
								if (
									node.creationSection === 0 || state.category === -1 && node.creationSection === 2
								) authoredChrome( node, ox + shopOrigin[0], oy + shopOrigin[1] );
							}
						}

						const sx = ox + shopOrigin[0], sy = oy + shopOrigin[1];
						if ( state.silk.open ) {
							drawMallSilkPage( sx, sy );
						} else {
							const currentTab = state.tabs[state.tab];
							// Port-only (#3257): the later rail's search field
							// stands where the subtitle stands while browsing.
							const searching = state.categoriesLater && state.category >= 0 &&
								state.categories[state.category]?.key !== "basket";
							const description = state.category === -1 ?
								"UIIT_STT_SILKMALL_MAIN_INTRO" :
								state.categories[state.category]?.key === "basket" ?
								"UIIT_STT_SILKMALL_MAIN_ZZIM_SUB_TITLE_ZZIM" :
								currentTab ?
								mallDescription( currentTab.category, currentTab.tab ) :
								"";
							if ( searching ) {
								rect( [ sx + 26, sy + 39, 363, 32 ], [ .02, .025, .03, 1 ] );
								if ( !state.search ) {
									quads.push( ...text.quads( "Search", [ sx + 30, sy + 47, 355, 16 ], full, white, {
										hAlign: 0,
										vAlign: 0
									} ) );
								}
								// Never locked: its edits are local state, and a locked
								// editor silently eats its editing keys (#4153).
								controls.push( {
									id: "item-mall-search",
									label: "Search",
									kind: "text",
									rect: [ sx + 26, sy + 39, 363, 32 ],
									value: state.search,
									maxLength: 32,
									// The prompt is drawn 4 px into the box (the text
									// quad above, at sx + 30).
									textInsets: [ 4, 0, 0, 0 ]
								} );
							} else {
								authoredChrome( { ...mallControl( shop, 41 ), text: description }, sx, sy );
							}
							if ( state.category === -1 ) {
								authoredChrome(
									{ ...mallControl( shop, 53 ), text: "UIIT_STT_SILKMALL_MAIN_EXPLAIN" },
									sx,
									sy
								);
							}
							if ( state.categories[state.category]?.key === "basket" ) {
								const tab = mallTabControl( mallControl( root, 8 ), 0, true );
								authoredLabeledButton( tab, sx, sy, tab.name, hudCopy( "UIIT_STT_SILKMALL_ZZIM" ) );
								const buyAll = mallControl( shop, 42 );
								authoredLabeledButton(
									buyAll,
									sx,
									sy,
									"item-mall-buy-all",
									hudCopy( buyAll.text ),
									state.count === 0 || state.batchPending || !!game.inventoryPending
								);
								// Empty (UIIT_CTL_SILKMALL_DELETE_BASKET_ALL, #3916):
								// the later zzim window pairs it with Lump Buy;
								// this layout authors only Lump Buy (42), so the
								// port stands Empty one button to its left on the
								// same art. 100 px holds the caption; 4 px is
								// the pair's gap, the tab row's own spacing.
								const emptyRect: UiRect = [
									buyAll.rect[0] - 104,
									buyAll.rect[1],
									100,
									buyAll.rect[3]
								];
								authoredLabeledButton(
									{ ...buyAll, rect: emptyRect },
									sx,
									sy,
									"item-mall-basket-empty",
									hudCopy( "UIIT_CTL_SILKMALL_DELETE_BASKET_ALL" ),
									state.count === 0 || state.batchPending || !!game.inventoryPending
								);
							}
							if ( state.category >= 0 ) {
								for ( let index = 0; index < state.tabs.length; index++ ) {
									const tab = state.tabs[index]!;
									const control = mallTabControl(
										mallControl( root, 8 ),
										index,
										index === state.tab
									);
									const caption = state.categoriesLater ?
										(mallTabCaptionLater( tab, index ) ?? hudCopy( tab.label )) :
										hudCopy( tab.label );
									authoredLabeledButton( control, sx, sy, control.name, caption );
								}
								pageManager(
									mallControl( shop, 74 ).rect,
									sx,
									sy,
									state.page,
									mallPageLayout( mallControl( shop, 74 ).rect, state.page, state.count ).pages,
									"item-mall-page:"
								);

								const row = data.windows.ifitemmallshopslot!;
								for ( let index = 0; index < MALL_ROWS_PER_PAGE; index++ ) {
									const offer = state.offers[index];
									const origin = mallControl( shop, 61 + index ).rect;
									const rx = sx + origin[0], ry = sy + origin[1];
									if ( !offer ) {
										// CIFItemMallShopSlot_ApplyVisibilityAndButtonStates (6C9420):
										// an empty slot hides its bar, name, price, silk mark, icon and
										// buttons, but the slot and its background (50) stay.
										authoredChrome( mallControl( row, 50 ), rx, ry );
										continue;
									}
									nativePage( row, rx, ry, [ 8, 10, 11 ] );
									authoredText(
										mallControl( row, 11 ),
										rx,
										ry,
										mallTitle( hudCopy( offer.name ), offer )
									);
									authoredText( mallControl( row, 10 ), rx, ry, String( mallPriceAmount( offer ) ) );
									authoredText( mallControl( row, 8 ), rx, ry, hudCopy( mallPriceUnitKey( offer ) ) );
									const icon = iconPath( offer.icon );
									if ( icon ) authoredImage( { ...mallControl( row, 1 ), texture: icon }, rx, ry );
									const mark = state.categoriesLater ? mallBadgeMark( offer.badge ) : undefined;
									if ( mark ) {
										const iconRect = authoredRect( mallControl( row, 1 ), rx, ry );
										const chip: UiRect = [ iconRect[0] + iconRect[2] - 12, iconRect[1], 12, 12 ];
										rect( chip, mark.color );
										quads.push( ...text.quads(
											mark.letter,
											[
												chip[0],
												chip[1] + 1,
												chip[2],
												chip[3] - 2
											],
											full,
											white,
											{ hAlign: 1, vAlign: 1 }
										) );
									}
									controls.push( {
										id: "item-mall-offer:" + offer.packageId,
										label: mallTitle( hudCopy( offer.name ), offer ),
										rect: authoredRect( mallControl( row, 1 ), rx, ry ),
										kind: "button"
									} );
									for ( const node of Object.values( row ) ) {
										if ( node.type !== "CIFButton" ) continue;
										const action = node.id === 3 ? "item-mall-wear:" + index : node.id === 4 ?
											"item-mall-buy:" + index :
											node.id === 6 ?
											"item-mall-reserve:" + index :
											"item-mall-row:" + index + ":" + node.id;
										authoredLabeledButton(
											node,
											rx,
											ry,
											action,
											hudCopy(
												node.id === 6 && state.categories[state.category]?.key === "basket" ?
													"UIIT_STT_SILKMALL_DEL" :
													node.text
											),
											(node.id === 3 ?
												!game.itemMall || !itemMall.wearEnabled( offer, game.itemMall ) :
												node.id !== 4 && node.id !== 6) ||
												!!game.inventoryPending || state.batchPending
										);
									}
								}
							}
						}
					}
					if ( state.selected && game.itemMall ) {
						const page = data.windows.ifitemmallconfirmbuy!;
						// Port-only, not native (v1.696 interface, #5118): use the later price row.
						const row = v1696Resources.window( "ifitemmallconfirmslot" ) ??
							data.windows.ifitemmallconfirmslot!;
						const currencyLayout = mallCurrencyRows( state.selected, state.quantity, state.points );
						const currencies = currencyLayout.rows;
						const dialogWidth = 327, height = currencyLayout.height;
						const mx = Math.floor( (w - dialogWidth) / 2 ), my = Math.floor( (h - height) / 2 );
						if ( !flexible ) controls = drawFrame.controls = [];
						else drawFrame.gameWindows?.child( drawFrame, "mall-buy" );
						blocks.push( [ mx, my, dialogWidth, height ] );
						const prefix = ROOT + "interface/messagebox/msgbox2_window_";
						paths.push( ...PARTS.map( part => nativeImage( prefix + part + ".ddj" ) ) );
						quads.push(
							...frameRing(
								[ mx, my, dialogWidth, height ],
								frameParts().map( framePart( prefix ) ),
								PARTS.map( part => resources.size( nativeImage( prefix + part + ".ddj" ) ) ),
								full
							)
						);
						const background = mallControl( page, 4 );
						authoredChrome(
							{
								...background,
								rect: [
									background.rect[0],
									background.rect[1],
									background.rect[2],
									background.rect[3] + currencyLayout.growth
								]
							},
							mx,
							my
						);
						// The fill belongs behind the authored controls.
						for ( const node of authoredPaintOrder( page ) ) {
							if ( [ 4, 11, 40, 42, 50, 51, 61, 62 ].includes( node.id ) ) continue;
							authoredChrome( node, mx, my );
							if ( node.text ) authoredText( node, mx, my, hudCopy( node.text ) );
						}
						authoredText(
							mallControl( page, 40 ),
							mx,
							my,
							mallTitle( hudCopy( state.selected.name ), state.selected )
						);
						authoredText( mallControl( page, 42 ), mx, my, String( state.quantity ) );
						const icon = iconPath( state.selected.icon );
						if ( icon ) authoredImage( { ...mallControl( page, 11 ), texture: icon }, mx, my );
						for ( let index = 0; index < currencies.length; index++ ) {
							const currency = currencies[index]!, cy = my + currency.y;
							nativePage( row, mx, cy, [ 3, 4, 5, 10 ] );
							authoredText( mallControl( row, 3 ), mx, cy, String( currency.amount ) );
							authoredText( mallControl( row, 4 ), mx, cy, hudCopy( currency.label ) );
						}
						// Port-only (#4133): the confirm states the outcome
						// before the player buys; no native string names it.
						// It takes the notice row the layout grew for it
						// (#4424), under the currency rows.
						authoredText(
							{ ...mallControl( page, 40 ), rect: [ 20, currencyLayout.noticeY, dialogWidth - 40, 14 ] },
							mx,
							my,
							itemMall.outcome( game.itemMall )
						);
						controls.push( {
							id: "item-mall-quantity",
							label: hudCopy( "UIIT_STT_AMOUNT" ),
							rect: authoredRect( mallControl( page, 42 ), mx, my ),
							kind: "text",
							value: String( state.quantity ),
							maxLength: 5,
							disabled: game.inventoryPending,
							// GDR_ITEMMALL_CONFIRM_EDIT_COUNT draws by its authored
							// alignment (right, authoredText above).
							textAlign: authoredEditAlign( mallControl( page, 42 ).hAlign )
						} );
						if ( state.selected.allowsPoints ) {
							authoredLabeledButton(
								mallControl( row, 10 ),
								mx,
								my + currencies.find( row => row.points )!.y,
								"item-mall-points",
								hudCopy( "UIIT_STT_SILKMALL_USE_POINT" ),
								game.inventoryPending
							);
						}

						for (
							const [id, name, delta] of [ [ 50, "item-mall-quantity-up", 1 ], [
								51,
								"item-mall-quantity-down",
								-1
							] ] as const
						) {
							authoredButton(
								mallControl( page, id ),
								mx,
								my,
								name,
								"",
								game.inventoryPending || state.quantity + delta < 1 ||
									state.quantity + delta > state.selected.purchaseLimit
							);
						}
						authoredLabeledButton(
							{ ...mallControl( page, 61 ), rect: [ 82, height - 40, 0, 0 ] },
							mx,
							my,
							"item-mall-purchase",
							hudCopy( "UIIT_STT_BUY" ),
							game.inventoryPending || game.itemMall.pending
						);
						authoredLabeledButton(
							{ ...mallControl( page, 62 ), rect: [ 170, height - 40, 0, 0 ] },
							mx,
							my,
							"item-mall-cancel",
							hudCopy( "UIIT_CTL_CANCEL" ),
							game.inventoryPending
						);
					}
					if ( state.question && game.itemMall ) {
						const question = state.question;
						const layout = mallQuestionLayout( question.kind, question.offers.length );
						const mx = Math.floor( (w - layout.width) / 2 ), my = Math.floor( (h - layout.height) / 2 );
						const page = data.windows.ifmessagebox!;
						const store = Object.fromEntries(
							Object.entries( page ).filter( ( [, node] ) => node.creationSection === 1 )
						);
						const template = mallControl( data.windows.ifitemmallconfirmbuy!, 5 );
						if ( !flexible ) controls = drawFrame.controls = [];
						else drawFrame.gameWindows?.child( drawFrame, "mall-question" );
						blocks.push( [ mx, my, layout.width, layout.height ] );
						paths.push( ...partyProposalAssets() );
						quads.push(
							...normalTile(
								[ mx + 16, my + 40, layout.width - 32, layout.height - 56 ],
								MESSAGE_TILE_URL,
								resources.size( MESSAGE_TILE_URL ),
								full
							),
							...frameRing(
								[ mx, my, layout.width, layout.height ],
								frameParts().map( framePart( MESSAGE_FRAME ) ),
								PARTS.map( part => resources.size( nativeImage( MESSAGE_FRAME + part + ".ddj" ) ) ),
								full
							)
						);
						authoredText(
							{ ...template, rect: [ 16, 12, layout.width - 32, 14 ] },
							mx,
							my,
							hudCopy( layout.caption )
						);
						authoredChrome(
							{ ...template, type: "CIFPML", rect: [ ...layout.messageRect ], text: layout.message },
							mx,
							my
						);
						if ( question.kind === "reserve" || question.kind === "remove" ) {
							const offer = question.offers[0]!;
							authoredImage( mallControl( store, 10 ), mx, my );
							authoredImage( mallControl( store, 1 ), mx, my );
							authoredText( mallControl( store, 1 ), mx, my, mallTitle( hudCopy( offer.name ), offer ) );
							const icon = iconPath( offer.icon );
							if ( icon ) authoredImage( { ...mallControl( store, 12 ), texture: icon }, mx, my );
						} else {
							const total = question.offers.reduce( ( sum, offer ) => sum + offer.silk, 0 ) -
								state.points;
							if ( question.kind === "worn" ) {
								for ( let index = 0; index < question.offers.length; index++ ) {
									const offer = question.offers[index]!,
										y = layout.rowStart + layout.rowPitch * index;
									authoredText(
										{ ...template, rect: [ 70, y, 100, 16 ], hAlign: 2 },
										mx,
										my,
										mallTitle( hudCopy( offer.name ), offer )
									);
									authoredText(
										{ ...template, rect: [ 165, y, 40, 16 ], hAlign: 2 },
										mx,
										my,
										`${offer.silk} ${hudCopy( "UIIT_STT_ROLL_OF_CLOTH" )}`
									);
								}
							}
							authoredText(
								{
									...mallControl( store, 8 ),
									rect: [ question.kind === "basket" ? 91 : 121, layout.totalY, 50, 14 ],
									hAlign: 2
								},
								mx,
								my,
								hudCopy( layout.totalCaption! )
							);
							authoredText(
								{
									...mallControl( store, 2 ),
									color: tooltipColor( 0xffffcc26 ),
									rect: [
										question.kind === "basket" ? 143 : 166,
										layout.totalY,
										question.kind === "basket" ? 40 : 28,
										14
									],
									hAlign: 2
								},
								mx,
								my,
								String( total )
							);
							authoredText(
								{
									...mallControl( store, 7 ),
									rect: [ question.kind === "basket" ? 183 : 188, layout.totalY, 26, 14 ]
								},
								mx,
								my,
								hudCopy( "UIIT_STT_SILKMALL_SILK" )
							);
							if ( state.pointLimit > 0 ) {
								for ( const id of [ 50, 51 ] ) {
									const node = mallControl( store, id );
									authoredText(
										{ ...node, rect: [ node.rect[0], layout.pointY, node.rect[2], node.rect[3] ] },
										mx,
										my,
										id === 51 ? String( state.points ) : hudCopy( node.text )
									);
								}
								const button = mallControl( store, 52 );
								authoredLabeledButton(
									{
										...button,
										rect: [ button.rect[0], layout.pointY, button.rect[2], button.rect[3] ]
									},
									mx,
									my,
									"item-mall-points",
									hudCopy( button.text ),
									!!game.inventoryPending
								);
							}
						}
						if ( question.kind === "basket" || question.kind === "worn" ) {
							// Port-only (#4133): as the single purchase above,
							// on the notice row the layout grew for it (#4424).
							authoredText(
								{ ...template, rect: [ 16, layout.noticeY, layout.width - 32, 14 ] },
								mx,
								my,
								mallPurchaseOutcomeText( game.itemMall, question.offers, 1, state.points, true )
							);
						}
						authoredLabeledButton(
							{ ...mallControl( store, 215 ), rect: [ layout.buttonX, layout.buttonY, 76, 22 ] },
							mx,
							my,
							"item-mall-question-confirm",
							hudCopy( layout.confirm ),
							!!game.inventoryPending || game.itemMall.pending || state.batchPending
						);
						authoredLabeledButton(
							{ ...mallControl( store, 216 ), rect: [ layout.buttonX + 80, layout.buttonY, 76, 22 ] },
							mx,
							my,
							"item-mall-question-cancel",
							hudCopy( "UIIT_CTL_CANCEL" )
						);
					}
					if ( state.pointDialog && game.itemMall ) {
						const prefix = ROOT + "interface/messagebox/msgbox2_window_";
						// Port-only, not native (v1.696 interface, #5118): use the later point dialog.
						const pointPage = v1696Resources.window( "ifitemmallusepoint" ) ??
							data.windows.ifitemmallusepoint!;
						const pointWidth = 233, pointHeight = 177;
						const px = Math.floor( (w - pointWidth) / 2 ), py = Math.floor( (h - pointHeight) / 2 );
						if ( !flexible ) controls = drawFrame.controls = [];
						else drawFrame.gameWindows?.child( drawFrame, "mall-points" );
						blocks.push( [ px, py, pointWidth, pointHeight ] );
						quads.push(
							...frameRing(
								[ px, py, pointWidth, pointHeight ],
								frameParts().map( framePart( prefix ) ),
								PARTS.map( part => resources.size( nativeImage( prefix + part + ".ddj" ) ) ),
								full
							)
						);
						nativePage( pointPage, px, py, [ 40, 41 ] );
						authoredText( mallControl( pointPage, 40 ), px, py, String( game.itemMall.points ) );
						authoredText( mallControl( pointPage, 41 ), px, py, String( state.pointDraft ) );
						controls.push( {
							id: "item-mall-point-value",
							label: hudCopy( "UIIT_STT_SILKMALL_P_POINT" ),
							rect: authoredRect( mallControl( pointPage, 41 ), px, py ),
							kind: "text",
							value: String( state.pointDraft ),
							maxLength: 10,
							disabled: game.inventoryPending,
							// GDR_ITEMMALL_USE_POINT_EDIT_USE_POINT draws by its
							// authored alignment (right, authoredText above).
							textAlign: authoredEditAlign( mallControl( pointPage, 41 ).hAlign )
						} );
						authoredLabeledButton(
							mallControl( pointPage, 50 ),
							px,
							py,
							"item-mall-points-apply",
							hudCopy( mallControl( pointPage, 50 ).text ),
							game.inventoryPending
						);
					}
					endWindow( mallAdmission, "item-mall" );
				}
				if ( itemMall.problem() ) {
					const modal = beginWindow();
					controls = drawFrame.controls = [];
					blocks.push( full );
					simpleMessageBox( itemMall.errorBox() );
					endWindow( [ modal[0], 0, modal[2], modal[3] ], "modal:mall-error" );
				}
			}
			// Port-only (#3906): Magic Cube linked-storage window. Client-local
			// after the use confirm; contents from linkedStorage on the bag row.
			if ( worldVisible && game && magicCubeHud.cubeSlot() !== null ) {
				const cubeSlot = magicCubeHud.cubeSlot()!,
					cube = game.inventory.find( row => row.slot === cubeSlot ),
					capacity = cube?.linkedStorage?.capacity ?? cube?.nativeFields?.itemParam9_2bc ?? 0,
					cols = 5,
					rows = Math.max( 1, Math.ceil( capacity / cols ) ),
					width = 36 + cols * 36 + 20,
					height = 70 + rows * 36 + 48,
					busy = !!game.inventoryPending;
				if ( cube && isMagicCube( cube.typeFlags ) && capacity > 0 ) {
					const admission = beginWindow();
					const [px, py] = windowOrigin( "Magic Cube", [
						Math.max( 0, Math.floor( (w - width) / 2 ) - 120 ),
						Math.floor( (h - height) / 2 ),
						width,
						height
					] );
					controls.push( {
						id: "magic-cube-body",
						label: cube.name ?? "Magic Cube",
						kind: "region",
						rect: [ px, py + 34, width, height - 34 ]
					} );
					windowBox( cube.name ?? "Magic Cube", px, py, width, height );
					paths.push( MESSAGE_TILE_URL, ...PARTS.map( part => nativeImage( FRAME + part + ".ddj" ) ) );
					quads.push(
						...normalTile(
							[ px + 12, py + 40, width - 24, height - 56 ],
							MESSAGE_TILE_URL,
							resources.size( MESSAGE_TILE_URL ),
							full
						)
					);
					quads.push(
						...text.quads(
							`${cube.quantity} / ${capacity}`,
							[ px + 16, py + 44, width - 32, 18 ],
							full,
							white,
							{ hAlign: 1 }
						)
					);
					for ( let slot = 0; slot < capacity; slot++ ) {
						const x = px + 18 + (slot % cols) * 36,
							y = py + 68 + Math.floor( slot / cols ) * 36;
						rect( [ x - 1, y - 1, 34, 34 ], [ 0.38, 0.34, 0.25, 1 ] );
						rect( [ x, y, 32, 32 ], [ 0.035, 0.04, 0.035, 1 ] );
						const item = cube.linkedStorage?.rows.find( row => row.slot === slot );
						nativeItem( `magic-cube-slot:${slot}`, item, [ x, y, 32, 32 ], busy );
					}
					button( "magic-cube-close", hudCopy( CLOSE_CAPTION ), px + width - 74, py + 5, 62 );
					endWindow( admission, "magic-cube" );
				}
			}
			if ( game?.arenaChest?.phase === "closed" || game?.arenaChest?.error ) arenaHiddenID = "";
			if ( game?.arenaChest?.phase !== "claimable" ) arenaDiscard.chestID = "";
			if (
				worldVisible && game?.arenaChest && game.arenaChest.phase !== "closed" &&
				game.arenaChest.phase !== "countdown" && game.arenaChest.id !== arenaHiddenID
			) {
				const chest = game.arenaChest, width = 460, height = 432;
				const pageKey = chest.id + ":" + chest.stage;
				if ( arenaPageKey !== pageKey ) {
					arenaPage = 0;
					arenaPageKey = pageKey;
				}
				const pages = Math.max( 1, Math.ceil( chest.items.length / 32 ) );
				arenaPage = Math.min( arenaPage, pages - 1 );
				const admission = beginWindow();
				const [px, py] = windowOrigin( "Survival Arena", [
					Math.max( 0, Math.floor( (w - width - 380) / 2 ) ),
					Math.floor( (h - height) / 2 ),
					width,
					height
				] );
				controls.push( {
					id: "arena-chest-body",
					label: "Survival rewards",
					kind: "region",
					rect: [ px, py + 34, width, height - 34 ]
				} );
				if ( chest.phase === "checkpoint" ) { if ( !flexible ) blocks.push( full ); }
				windowBox( "Survival Arena", px, py, width, height );
				paths.push( MESSAGE_TILE_URL, ...PARTS.map( part => nativeImage( FRAME + part + ".ddj" ) ) );
				quads.push(
					...normalTile(
						[ px + 16, py + 40, width - 32, height - 56 ],
						MESSAGE_TILE_URL,
						resources.size( MESSAGE_TILE_URL ),
						full
					)
				);
				const gold: UiQuad["color"] = [ 1, 0.84, 0.5, 1 ];
				quads.push(
					...text.quads( `Stage ${chest.stage} complete`, [ px + 24, py + 46, width - 48, 20 ], full, gold, {
						hAlign: 1
					} )
				);
				label( `Monsters defeated: ${chest.kills}`, px + 30, py + 76 );
				quads.push(
					...text.quads( `${chest.items.length} rewards`, [ px + 260, py + 76, 170, 16 ], full, white, {
						hAlign: 2
					} )
				);
				button( "arena-inventory", "Inventory", px + width - 107, py + 44, 83 );
				rect( [ px + 30, py + 100, width - 60, 1 ], [ 0.46, 0.4, 0.28, 0.8 ] );
				for ( let slot = 0; slot < 32; slot++ ) {
					const x = px + 86 + (slot % 8) * 36, y = py + 120 + Math.floor( slot / 8 ) * 36;
					rect( [ x - 1, y - 1, 34, 34 ], [ 0.38, 0.34, 0.25, 1 ] );
					rect( [ x, y, 32, 32 ], [ 0.035, 0.04, 0.035, 1 ] );
				}
				for ( const [local, item] of chest.items.slice( arenaPage * 32, (arenaPage + 1) * 32 ).entries() ) {
					nativeItem( `arena-chest-item:${item.slot}`, item, [
						px + 86 + (local % 8) * 36,
						py + 120 + Math.floor( local / 8 ) * 36,
						32,
						32
					] );
					if ( chest.phase !== "claimable" || game.inventoryPending ) {
						controls[controls.length - 1] = {
							...controls[controls.length - 1]!,
							draggable: false,
							carry: false
						};
					}
				}
				button( "arena-prev", "Previous", px + 50, py + 274, 100, arenaPage === 0 );
				button( "arena-next", "Next page", px + 310, py + 274, 100, arenaPage >= pages - 1 );
				quads.push(
					...text.quads( `Page ${arenaPage + 1} / ${pages}`, [ px + 160, py + 279, 140, 20 ], full, white, {
						hAlign: 1
					} )
				);
				const seconds = Math.max(
					0,
					Math.ceil( (chest.decisionEndsAt - (next.simulationTimeMs ?? 0)) / 1000 )
				);
				const saved = chest.phase === "claimable" || chest.phase === "recoverable";
				quads.push(
					...text.quads(
						chest.phase === "claimable" ?
							"Drag rewards into your inventory or take all." :
							saved ?
							"Speak to Event So-ok to collect or resume." :
							`Automatic collection in ${Math.floor( seconds / 60 )}:${
								String( seconds % 60 ).padStart( 2, "0" )
							}`,
						[ px + 24, py + 312, width - 48, 20 ],
						full,
						white,
						{ hAlign: 1 }
					)
				);
				quads.push(
					...text.quads(
						`Gold: ${BigInt( chest.gold ).toLocaleString( "en-US" )}`,
						[ px + 24, py + 334, width - 48, 20 ],
						full,
						gold,
						{ hAlign: 1 }
					)
				);
				const discarding = chest.phase === "claimable" && arenaDiscard.chestID === chest.id;
				const notice = discarding ? "Discard the remaining items? You keep your gold." : chest.error ??
					(chest.phase === "claimable" ?
						"Close to save any remaining items for later." :
						chest.stage === 5 ?
						"All five stages cleared. Collect your rewards!" :
						"Next clear replaces this chest. Death loses it.");
				quads.push(
					...text.quads(
						notice,
						[ px + 24, py + 357, width - 48, 24 ],
						full,
						chest.error ? [ 1, 0.45, 0.4, 1 ] : [ 0.82, 0.77, 0.66, 1 ],
						{ hAlign: 1 }
					)
				);
				if ( chest.phase === "claimable" ) {
					button( "arena-claim", "Take all", px + 24, py + 394, 130 );
					button( "arena-discard", discarding ? "Confirm discard" : "Discard rest", px + 165, py + 394, 130 );
					button( "arena-close", "Close", px + 306, py + 394, 130 );
				} else {
					const hasNextStage = chest.stage < 5;
					button( "arena-claim", "Take all & end run", px + (hasNextStage ? 42 : 150), py + 394, 160 );
					if ( hasNextStage ) button( "arena-continue", "Next stage", px + 258, py + 394, 160 );
				}
				if ( chest.phase === "recoverable" ) button( "arena-close", "Close", px + width - 74, py + 5, 62 );

				endWindow( admission, "arena-chest" );
			}
			if ( worldVisible && game?.caravanHire ) {
				// Port-only and modal (caravan-hire-window.ts): the hire window
				// takes every control and the whole screen while it is open.
				if ( !flexible ) controls = drawFrame.controls = [];
				if ( !flexible ) blocks.push( full );
				const caravanHirePaint: CaravanHirePaint = {
					beginWindow: frame => frameDraw.beginWindow( frame ),
					endWindow: ( frame, mark, owner ) => frameDraw.endWindow( frame, mark, owner ),
					windowBox: ( frame, spec ) => frameDraw.windowBox( frame, spec ),
					closeButton: ( frame, x, y, id ) => frameDraw.closeButton( frame, x, y, id ),
					button: ( frame, spec ) => frameDraw.button( frame, spec ),
					rect: ( frame, spec ) => frameDraw.rect( frame, spec ),
					tickBox: ( frame, line ) => frameDraw.tickBox( frame, line ),
					label: ( frame, spec ) => frameDraw.label( frame, spec )
				};
				drawCaravanHire( drawFrame, caravanHirePaint, { hire: game.caravanHire, hud: caravanHireHud } );
			}
			if ( worldVisible && game && withdrawal.confirming() && hud.data() ) {
				const state = withdrawal.read( game, hud.data()?.masteryCosts ?? {}, hud.data()?.withdrawalGoldPrices );
				const page = hud.data()!.windows.ifskillremovalbox!, row = state.choice;
				const [width, height] = state.resuscitation ? RESUSCITATION_CONFIRM_SIZE : WITHDRAWAL_CONFIRM_SIZE;
				const fillHeight = state.resuscitation ?
					RESUSCITATION_CONFIRM_FILL_HEIGHT :
					WITHDRAWAL_CONFIRM_FILL_HEIGHT;
				const buttonY = state.resuscitation ? RESUSCITATION_CONFIRM_BUTTON_Y : WITHDRAWAL_CONFIRM_BUTTON_Y;
				const px = Math.floor( (w - width) / 2 ), py = Math.floor( (h - height) / 2 );
				const prefix = ROOT + "interface/messagebox/msgbox2_window_";
				if ( !flexible ) controls = drawFrame.controls = [];
				const admission = beginWindow();
				if ( !flexible ) blocks.push( full );
				quads.push( {
					rect: [ px + 8, py + 8, width - 16, height - 16 ],
					clip: full,
					uv: [ 0, 0, 1, 1 ],
					texture: "",
					color: [ 0.04, 0.035, 0.025, 0.96 ]
				} );
				paths.push( ...PARTS.map( part => nativeImage( prefix + part + ".ddj" ) ) );
				quads.push(
					...frameRing(
						[ px, py, width, height ],
						frameParts().map( framePart( prefix ) ),
						PARTS.map( part => resources.size( nativeImage( prefix + part + ".ddj" ) ) ),
						full
					)
				);
				for ( const node of authoredPaintOrder( page ) ) {
					// Mode 3 hides native controls 12/13 and 32..35: gold has no role.
					if (
						node.type === "CIFButton" ||
						!state.resuscitation && (node.id === 12 || node.id === 13 || node.id >= 32 && node.id <= 35)
					) continue;
					if ( node.id === 5 ) {
						authoredChrome(
							{
								...node,
								rect: [ node.rect[0], node.rect[1], node.rect[2], fillHeight ]
							},
							px,
							py
						);
					} else authoredChrome( node, px, py );
					if ( node.text ) authoredText( node, px, py, hudCopy( node.text ) );
				}
				if ( row ) {
					const mastery = row.kind === "mastery-withdraw" ?
						hud.data()!.skillUi.masteries.find( m => m.id === row.id ) :
						undefined;
					const skill = skillMetadataById( game, row.id );
					const caption = row.kind === "mastery-withdraw" ?
						"UIIT_STT_CIRCULATION_WITHDRAW_MASTERY_WND" :
						"UIIT_STT_CIRCULATION_WITHDRAW_SKILL_WND";
					quads.push(
						...text.quads(
							hudCopy( caption ),
							messageBox( w, h, width, height, [ px, py ] ).title,
							full,
							white,
							{ hAlign: 1, vAlign: 0 }
						)
					);
					authoredText(
						page.GDR_SKLRB_SKILLNAME!,
						px,
						py,
						mastery ? hudCopy( mastery.name ) : localization.text( row.nameSymbol, row.name )
					);
					authoredText( page.GDR_SKLRB_CURRENTLEVEL!, px, py, `Lv ${row.level}` );
					authoredText( page.GDR_SKLRB_TARGETLEVEL!, px, py, `Lv ${row.rank}` );
					authoredText( page.GDR_SKLRB_WITHDRAWED_LEVEL!, px, py, String( state.amount ) );
					authoredText( page.GDR_SKLRB_TOTALPOINT!, px, py, String( row.refund ) );
					if ( state.resuscitation ) {
						authoredText(
							page.GDR_SKLRB_CURRENTMONEY!,
							px,
							py,
							BigInt( game.progression?.gold ?? "0" ).toLocaleString( "en-US" )
						);
						authoredText( page.GDR_SKLRB_NEEDMONEY!, px, py, state.gold.toLocaleString( "en-US" ) );
					}
					authoredText(
						page.GDR_SKLRB_WITHDRAW_POTION!,
						px,
						py,
						`${state.potion?.name ?? ""} ${state.quantity} ${hudCopy( "UIIT_STT_UNIT" )}`
					);
					const icon = iconPath( mastery?.icon ?? skill?.icon ), potionIcon = iconPath( state.potion?.icon );
					if ( icon ) image( authoredRect( page.GDR_SKLRB_SKILLICON!, px, py ), icon );
					if ( potionIcon ) image( authoredRect( page.GDR_SKLRB_WITHDRAWICON!, px, py ), potionIcon );
				}
				authoredButton(
					page.GDR_SKLRB_BTN_DOWNGRADE!,
					px,
					py,
					"withdrawal-decrease",
					hudCopy( "UIIT_STT_CIRCULATION_WITHDRAW_LEV" ),
					state.amount >= state.maximum
				);
				authoredButton(
					page.GDR_SKLRB_BTN_RECOVER!,
					px,
					py,
					"withdrawal-recover",
					hudCopy( "UIIT_STT_CIRCULATION_CANCEL_WITHDRAW" ),
					state.amount === 0
				);
				for (
					const [node, id] of [ [ page.GDR_SKLRB_BTN_OK!, "withdrawal-confirm" ], [
						page.GDR_SKLRB_BTN_CANCEL!,
						"withdrawal-cancel"
					] ] as const
				) {
					authoredLabeledButton(
						{ ...node, rect: [ node.rect[0], buttonY, node.rect[2], node.rect[3] ] },
						px,
						py,
						id,
						hudCopy( node.text ),
						id === "withdrawal-confirm" && !state.command
					);
				}
				endWindow( admission, "withdrawal-confirm" );
			}
			// A fitted touch window can cover the entire screen. Use its final close
			// control as the limit so fragments of notices never flank the window.
			if ( compact && panel && worldVisible && !itemMall.isOpen() && hud.data() ) {
				const closeId = panelCloseId( panel );
				const close = controls.find( c => c.id === closeId );
				if ( close ) drawTransientBanners( compactTelemetryTop, close.rect[1] );
			}
			if ( flexible && worldVisible && !assetFailure && !windowWarm.active() ) gameWindows.publish( drawFrame );
			if (
				worldVisible && carriedItem &&
				(ITEM_CARRY_PANELS.includes( panel ) || carriedItem.source.startsWith( "magic-cube-slot:" ) ||
					carriedItem.source.startsWith( "arena-chest-item:" ))
			) {
				const item = carriedRow( carriedItem, game, cosGid, magicCubeHud.cubeSlot() ),
					path = iconPath( item?.icon );
				if ( path ) {
					paths.push( path );
					if ( resources.has( path ) ) {
						rect( [ carriedItem.x - 16, carriedItem.y - 16, 32, 32 ], white, path );
					}
				}
			}
			if ( worldVisible && carriedMacroSlot?.icon ) {
				paths.push( carriedMacroSlot.icon );
				if ( resources.has( carriedMacroSlot.icon ) ) {
					rect(
						[ carriedMacroSlot.x - 16, carriedMacroSlot.y - 16, 32, 32 ],
						white,
						carriedMacroSlot.icon
					);
				}
			}
			if ( worldVisible && carriedShortcut && game ) {
				const binding = quickSlotDrag(
						carriedShortcut.id,
						0,
						quickslotState( game ),
						extendedQuickslotHud.skinSlotCount()
					),
					skill = binding?.kind === 0x49 ?
						skillMetadataById( game, binding.payload ) :
						undefined,
					action = binding?.kind === 0x4a ?
						offeredActions( hud.data()?.actions ?? [], experimental.state().saved.autoSelect ).find( r =>
							r.id === (binding.payload & 0xffffff)
						) :
						undefined,
					item = binding ? game.inventory.find( r => r.slot === quickSlotItemSlot( binding ) ) : undefined,
					petDesign = binding?.kind === 0x4a ?
						petSkillDesign( binding.payload - PET_SKILL_SHORTCUT_BASE ) :
						undefined,
					icon = petDesign ?
						petSkillIcon( petDesign ) :
						iconPath( skill?.icon ?? action?.icon ?? item?.icon );
				if ( icon ) {
					paths.push( icon );
					if ( resources.has( icon ) ) {
						rect(
							[ carriedShortcut.x - 16, carriedShortcut.y - 16, 32, 32 ],
							white,
							icon,
							petDesign ? petSkillIconUV( petDesign ) : undefined
						);
					}
				}
			}
			probe?.uiMark?.( "hud-guides" );
			hudView.hudCorner = hudCorner;
			hudView.game = game;
			if ( worldVisible ) durabilityWarningHud.draw( drawFrame, hudView, guideIconsHud.columnGuide );
			guideIconsHud.drawMacroGuide( drawFrame, hudView );
			if ( worldVisible ) {
				paths.push(
					nativeImage( ROOT + "interface/ifcommon/com_tooltip_corner.ddj" ),
					nativeImage( ROOT + "interface/ifcommon/com_tooltip_edge.ddj" )
				);
				const control = whatsNewHud.active()?.controlId === hover ?
						undefined :
						controls.find( c => c.id === hover ),
					key = control && hudTooltipKey( control.id, avatarView, blockList.state().tab ),
					value = control?.helpText ??
						(control &&
								(control.id.startsWith( "buff:" ) || control.id.startsWith( "abnormal:" ) ||
									control.id.startsWith( "party-buff:" ) || control.id.startsWith( "target-buff:" ) ||
									control.id.startsWith( "pet-buff:" )) ?
							control.label :
							key && hudCopy( key ));
				const hudData = hud.data();
				let tooltip: readonly TooltipRow[] = value ? [ { value, color: 0xffffffff } ] : [];
				// Port-only set panel: the rows of the second box beside an item's own (Experimental set tooltip).
				let sideTooltip: readonly TooltipRow[] = [];
				const petBinding = control?.id.startsWith( "hotbar:" ) && game ?
					quickslotState( game ).quickSlots?.find( entry =>
						entry.slot === Number( control.id.slice( 7 ) ) && entry.kind === 0x4a &&
						entry.payload > PET_SKILL_SHORTCUT_BASE
					) :
					undefined;
				if ( (control?.id.startsWith( "pet-skill:" ) || petBinding) && game?.petTraining ) {
					const skillId = petBinding ?
							petBinding.payload - PET_SKILL_SHORTCUT_BASE :
							Number( control!.id.slice( 10 ) ),
						skill = game.petTraining.skills.find( entry => entry.id === skillId ),
						design = petSkillDesign( skillId ),
						level = game.cosRecords?.find( record => record.gid === game.petTraining!.gid )?.level ?? 0;
					if ( skill && design ) {
						tooltip = petSkillTooltip(
							design,
							skill,
							level,
							game.petTraining.points,
							design.option === 1 ||
								(game.petTraining.skills.find( entry => entry.id === skill.id - 1 )?.level ?? 0) >=
									(petSkillDesign( design.id - 1 )?.maxLevel ?? design.maxLevel)
						);
					}
				}
				// A press on the hovered control itself (a click, a Ctrl+click quick
				// sell) keeps its tooltip, so it does not blink on every click
				// (BUG-072). Native tooltips follow hover alone: A115C0 hit-tests the
				// cursor each frame and A012C0 sends 0x4009 (show) / 0x400A (hide),
				// with no button check. Hiding while a press that began on another
				// control is held is older port behaviour, not native. A drag hides
				// it through the carry.
				const pressHides = pressed !== null && pressed !== hover;
				const macroHover = control && game && !pressed && !carriedMacroSlot &&
					experimental.state().saved.macroSkillEditor && sroMacroHud.skillHoverReady( control.id );
				const macroSkill = macroHover ? sroMacroHud.skillId( control.id ) : 0;
				const macroGear = macroHover ? sroMacroHud.gearItem( control.id, game.inventory ) : undefined;
				if ( control && (macroSkill || macroGear) ) {
					const name = hudCopy( control.label ) || control.label;
					const level = macroSkill ? game?.skillIndex?.get( macroSkill )?.level : undefined;
					tooltip = [ { value: level ? `${name} Lv ${level}` : name, color: 0xffffffff } ];
				}
				if (
					control && game && hudData && phase === "world" && !carriedShortcut && !carriedItem &&
					!pressHides
				) {
					/*
					================
					lookup
					================
					*/
					const id = control.id,
						lookup = ( symbol: string ) =>
							!symbol || symbol === "xxx" ?
								"" :
								portCopy( symbol ) || localization.text( symbol, "" ) || hudData.strings[symbol] ||
								MAGIC_CUBE_COPY[symbol] || "";
					const items = macroGear ? [ macroGear ] : tooltipItems(
							id,
							game,
							cosGid,
							id === "gacha-card" ?
								game.inventory.find( row => row.slot === gachaHud.frame( gachaInput() ).cardSlot ) :
								undefined
						),
						item = items[0];
					if ( id.startsWith( "item-mall-offer:" ) || id.startsWith( "item-mall-popup:" ) ) {
						// The classic row's icon names its package; a renewal card its place on the page
						// (renewal-mall-view.ts). No card tooltip covers an open card menu (owner, 2026-12-11).
						const mall = game.itemMall && itemMall.read( game.itemMall );
						const offer = id.startsWith( "item-mall-offer:" ) ?
							game.itemMall?.offers.find( row =>
								row.packageId === Number( id.slice( "item-mall-offer:".length ) )
							) :
							mall && mall.popup < 0 && mall.offers[Number( id.slice( "item-mall-popup:".length ) )];
						if ( offer ) {
							tooltip = [
								{ value: mallTitle( lookup( offer.name ), offer ), color: 0xffffffff, heading: true },
								...tooltipDescription( lookup( offer.description ) ),
								...petScrollRows( game.attackPetExpansion ? offer.petScroll : undefined ),
								...mallTooltipRows( offer, lookup )
							];
						}
					}
					// Port-only (#3255): a hovered attendance reward names its
					// item whole (the row may cut it), with the count the tier pays.
					const attendanceLines = attendanceTooltip(
						attendance.state( Date.now() ).feed,
						id,
						attendanceItemName
					);
					if ( attendanceLines ) {
						tooltip = attendanceLines.map( ( value, line ) => ({
							value,
							color: 0xffffffff,
							heading: line === 0
						}) );
					}
					if ( control.helpSource ) {
						tooltip = buffTooltip(
							control.helpSource,
							game,
							next.simulationTimeMs ?? 0,
							hudData.tooltipSkills,
							lookup
						);
					}
					if ( id.startsWith( "mastery-info:" ) && game.progression ) {
						const mastery = hudData.tooltipMasteries.get( Number( id.slice( 13 ) ) );
						if ( mastery ) {
							tooltip = masteryTooltip( mastery, game.progression, hudData.masteryCosts, lookup );
						}
					}
					const action = actionTooltipKey(
						id,
						game,
						offeredActions( hudData.actions, experimental.state().saved.autoSelect ),
						next.entities.find( e => e.gid === game.localGid )?.movementMode
					);
					if ( action ) tooltip = [ { value: lookup( action ), color: 0xffffffff } ];
					const portal = action && fortressPortalTooltipLine( id, game, next.simulationTimeMs ?? 0, lookup );
					if ( portal ) tooltip = [ ...tooltip, { value: portal, color: 0xffffffff } ];
					let skill = macroSkill && hudData.tooltipSkills.has( macroSkill ) ?
						macroSkill :
						id.startsWith( "skill:" ) ?
						Number( id.slice( 6 ) ) :
						0;
					if ( id.startsWith( "hotbar:" ) ) {
						const binding = quickslotState( game ).quickSlots?.find( row =>
							row.slot === Number( id.slice( 7 ) )
						);
						if ( binding?.kind === 0x49 ) skill = binding.payload;
					}
					if ( item || skill ) {
						const country = game.guide?.country,
							gender = next.session?.characters?.find( row => row.name === next.session?.character )
								?.gender,
							sex = wearerSex( game.localSex, gender ),
							sealUnderHeading = experimental.state().saved.sealUnderHeading,
							expansion = game.levelCap === EXPANSION_LEVEL_CAP,
							// Port-only set block: the published groups with the bag they are counted in.
							sets = tooltipSetViewer(
								experimental.state().saved.setBonusTooltip,
								game.equipmentSets,
								game.inventory
							),
							setGroups = sets?.groups,
							setEquipment = sets?.equipment,
							// The Hole block's reuse line: the session's cooldown
							// rows on the quickslot's simulation clock.
							cooldowns = { rows: game.itemCooldowns ?? [], nowMs: quickslotTime },
							// Port-only SRO_SHIPWRECK_FROM_90: the shard admits level
							// 90 to the 91-100 Shipwreck Holes; the band prints it.
							shipwreckFrom90 = game.shipwreckFrom90 === true,
							// Its live whole second rides the memo key below, so a
							// running clock ticks under a held hover.
							cooldownSecond = item ? holeClockSecond( item, cooldowns ) : HOLE_CLOCK_STILL,
							// The fortress items' use restriction rows colour by these.
							fortress = fortressItemViewer( game.fortress, game.social ),
							// Port-only SRO_ATTACK_PET_EXPANSION: scrolls name their pet's skills.
							attackPets = game.attackPetExpansion === true,
							itemViewer = {
								country,
								sex,
								sealUnderHeading,
								expansion,
								sets,
								cooldowns,
								shipwreckFrom90,
								fortress,
								attackPets,
								worn: id.startsWith( "slot:" ) && !!item && item.slot < EQUIPMENT_SLOT_COUNT
							};
						if (
							tooltipMemo && tooltipMemo.item === item && tooltipMemo.skill === skill &&
							tooltipMemo.progression === game.progression && tooltipMemo.learned === game.skills &&
							tooltipMemo.catalog === hudData.tooltipSkills && tooltipMemo.country === country &&
							tooltipMemo.sex === sex && tooltipMemo.sealUnderHeading === sealUnderHeading &&
							tooltipMemo.expansion === expansion &&
							tooltipMemo.shipwreckFrom90 === shipwreckFrom90 && tooltipMemo.attackPets === attackPets &&
							tooltipMemo.setGroups === setGroups && tooltipMemo.setEquipment === setEquipment &&
							tooltipMemo.cooldownRows === game.itemCooldowns &&
							tooltipMemo.cooldownSecond === cooldownSecond &&
							tooltipMemo.fortressState === game.fortress && tooltipMemo.social === game.social
						) {
							tooltip = tooltipMemo.rows;
							sideTooltip = tooltipMemo.side;
						} else {
							tooltip = item ?
								itemTooltip(
									item,
									game.progression ?? { masteries: [] },
									lookup,
									itemViewer
								) :
								skillTooltip(
									{
										id: skill,
										catalog: hudData.tooltipSkills,
										learned: game.skills ?? [],
										progression: game.progression ?? { masteries: [] }
									},
									lookup,
									id => lookup( hudData.skillUi.masteries.find( m => m.id === id )?.name ?? "" )
								);
							sideTooltip = item && sets ?
								itemTooltipSet( item, sets.groups, sets.equipment, lookup ) :
								[];
							tooltipMemo = {
								item,
								skill,
								progression: game.progression,
								learned: game.skills,
								catalog: hudData.tooltipSkills,
								country,
								sex,
								sealUnderHeading,
								expansion,
								shipwreckFrom90,
								attackPets,
								setGroups,
								setEquipment,
								cooldownRows: game.itemCooldowns,
								cooldownSecond,
								fortressState: game.fortress,
								social: game.social,
								rows: tooltip,
								side: sideTooltip
							};
						}
						if ( items.length > 1 ) {
							sideTooltip = [];
							tooltip = items.flatMap( item =>
								itemTooltip(
									item,
									game.progression ?? { masteries: [] },
									lookup,
									itemViewer
								)
							);
						}
						// Price belongs to the current offer, outside the item-property memo.
						// A package gets one total even when several item details precede it.
						if ( item ) {
							tooltip = [
								...tooltip,
								...commerceTooltip( id, game, {
									price: lookup( "UIIT_STT_PRICE" ),
									gold: lookup( "UIIT_STT_GOLD" ),
									honor: lookup( "UIIT_STT_TC_HONOR_POINT" ),
									point: lookup( "UIIT_STT_SILKMALL_P_POINT" ),
									guildPoint: lookup( "UIIT_STT_GUILD_POINT" ),
									guildPointUnit: lookup( "UIIT_STT_GUILD_POINT_GP" ),
									// Port-only (#3910): the arena coin row's word.
									arenaCoin: BATTLE_ARENA_COPY.UIIT_MSG_ARENA_HONORMEDAL,
									arenaCoinUnit: lookup( "UIIT_STT_UNIT" ),
									// Port-only (SRO_ACTIVITY_HONOR): the honor balance's word.
									held: "You hold"
								} )
							];
						}
					}
				}
				if (
					control && tooltip.length && phase === "world" && !carriedShortcut && !carriedItem && !pressHides
				) {
					const fittedMacro = !!(macroSkill || macroGear);
					// Keep the full set block in the same viewport-fitted Macro popup.
					const rows = fittedMacro && sideTooltip.length ? [ ...tooltip, ...sideTooltip ] : tooltip;
					const bubble = tooltipBubble(
						rows,
						control.rect,
						full,
						( s, strong ) => text.run( s, strong ? 2 : 0 ).width,
						fittedMacro || control.id === HUNTING_TOGGLE ? "above" : undefined
					);
					paths.push( ...bubble.paths );
					if ( bubble.paths.every( resources.has ) ) {
						const first = quads.length;
						if ( control.id.startsWith( "experimental-" ) && bubble.quads[0] ) {
							rect( bubble.quads[0].rect, INK );
						}
						quads.push( ...bubble.quads );
						for ( const row of bubble.lines ) {
							quads.push(
								...text.quads( row.value, row.rect, full, tooltipColor( row.color ), {
									fontStyle: row.strong ? 2 : 0
								} )
							);
						}
						if ( fittedMacro ) fitUiGroup( quads, controls, first, controls.length, full, full );
					}
					// The set panel stands beside the item's own box, as in the later client.
					if ( !fittedMacro && sideTooltip.length ) {
						const side = sideBubble(
							sideTooltip,
							bubble.quads[0]!.rect,
							full,
							( s, strong ) => text.run( s, strong ? 2 : 0 ).width
						);
						paths.push( ...side.paths );
						if ( side.paths.every( resources.has ) ) {
							quads.push( ...side.quads );
							for ( const row of side.lines ) {
								quads.push(
									...text.quads( row.value, row.rect, full, tooltipColor( row.color ), {
										fontStyle: row.strong ? 2 : 0
									} )
								);
							}
						}
					}
				}
			}
			const hudData = hud.data();
			// The level-up quest notice's pulsing icon (#2310), topmost as 69CCA0 brings its
			// window to the front (69C150); its native spot is the extended bar's, so it joins
			// the right column's guides (owner, 2026-12-11). Its images are demanded before
			// the size gate: an image nothing asks for never loads (#2333).
			if ( hudData && questInfo.iconVisible() ) {
				const iconPath = questInfo.iconPath();
				questInfo.demandIcons( paths );
				const iconSize = resources.size( iconPath );
				if ( iconSize ) {
					const iconRect: UiRect = guideIconsHud.columnGuide( "quest", [
						w - QUEST_INFO_ICON_X_INSET,
						QUEST_INFO_ICON_Y,
						iconSize[0],
						iconSize[1]
					], hudView );
					for ( const [path, a] of questInfo.iconLayers() ) {
						if ( resources.size( path ) ) rect( iconRect, [ 1, 1, 1, a ], path );
					}
					controls.push( {
						id: "quest-info-icon",
						label: "New quests",
						kind: "button",
						rect: iconRect
					} );
				}
			}
			const guideIconsChanged = guideIconsHud.endFrame();
			mapHud.details( { worldVisible, panel, pressed, hover, full, paths, quads, text, resources, rect } );
			targetMenuHud.draw( drawFrame, hudView );
			if ( worldVisible && panel === "Experimental" && whatsNewHud.active() ) {
				const overlayTexts = whatsNewHud.drawSpotlight( drawFrame, {
					measure: value => text.run( value ).width,
					nowMs: Date.now(),
					viewportW: w,
					viewportH: h,
					hover,
					pressed
				} );
				for ( const t of overlayTexts ) {
					quads.push( ...text.quads( t.value, t.rect, t.clip, t.color, t ) );
				}
			}
			const preConsoleQuads = quads.length,
				preConsoleControls = controls.length,
				preConsoleBlocks = blocks.length;
			if ( worldVisible && consolePhase !== 0 && game?.eligibility?.gm ) {
				// The catalogue list grows the native 600x112 panel downward.
				// It is port-only, so it uses a solid panel behind its two
				// columns instead of the native fade that would leave the name
				// column hard to read.
				const catalog = gmHelper.observe( consoleText, GM_HELPER_ROWS ),
					panelHeight = catalog.active ? GM_HELPER_HEIGHT : 112,
					r: UiRect = [ 0, consoleY, 600, panelHeight ];
				blocks.push( r );
				if ( catalog.active ) {
					quads.push( {
						rect: r,
						uv: [ 0, 0, 1, 1 ],
						color: [ 0, 0, 0, 215 / 255 ],
						rightColor: [ 0, 0, 0, 215 / 255 ],
						texture: "",
						clip: full
					} );
					const counts = gmHelper.counts(),
						activeTab = gmHelper.tab(),
						tabs = [
							[ "items", "Items", counts.items ],
							[ "monsters", "Monsters", counts.monsters ],
							[ "uniques", "Uniques", counts.uniques ]
						] as const;
					let tabX = 6;
					for ( const [id, name, count] of tabs ) {
						const value = name + " " + count, chosen = id === activeTab;
						label(
							value,
							tabX,
							consoleY + 2,
							chosen ? [ 1, 128 / 255, 1, 1 ] : [ 160 / 255, 160 / 255, 160 / 255, 1 ],
							r
						);
						const width = text.run( value ).width + 8;
						controls.push( {
							id: "gm-helper-tab:" + id,
							label: name,
							kind: "button",
							rect: [ tabX - 2, consoleY + 2, width, 14 ]
						} );
						tabX += width + 8;
					}
					const listTop = consoleY + 20,
						listHeight = panelHeight - 44,
						visibleRows = Math.max( 1, Math.floor( listHeight / GM_HELPER_ROW_HEIGHT ) );
					if ( !catalog.rows.length ) {
						label( "No matching codename", 5, listTop, [ 200 / 255, 200 / 255, 200 / 255, 1 ], r );
					}
					catalog.rows.forEach( ( row, i ) => {
						const index = catalog.first + i,
							y = listTop + i * GM_HELPER_ROW_HEIGHT,
							chosen = index === catalog.selected,
							color = chosen ?
								[ 1, 1, 1, 1 ] as const :
								[ 200 / 255, 200 / 255, 200 / 255, 1 ] as const;
						if ( chosen ) {
							rect( [ 0, y, 600, GM_HELPER_ROW_HEIGHT ], [ .2, .4, .7, .6 ], "", [ 0, 0, 1, 1 ], r );
						}
						label( row.codename, 5, y, color, [ 0, y, 295, 22 ] );
						label( row.name, 300, y, color, [ 300, y, 300, 22 ] );
						controls.push( {
							id: "gm-helper-row:" + index,
							label: row.codename + " " + row.name,
							kind: "button",
							rect: [ 0, y, 600, GM_HELPER_ROW_HEIGHT ]
						} );
					} );
					if ( catalog.total > visibleRows ) {
						const track: UiRect = [ 596, listTop, 4, listHeight ],
							thumbHeight = Math.max( 12, Math.round( listHeight * visibleRows / catalog.total ) ),
							maxFirst = Math.max( 1, catalog.total - visibleRows ),
							thumbY = listTop +
								Math.round( (listHeight - thumbHeight) * catalog.first / maxFirst );
						rect( track, [ 0, 0, 0, 120 / 255 ], "", [ 0, 0, 1, 1 ], r );
						rect(
							[ 596, thumbY, 4, thumbHeight ],
							[ 160 / 255, 160 / 255, 160 / 255, 220 / 255 ],
							"",
							[ 0, 0, 1, 1 ],
							r
						);
					}
				} else {
					// 720090: fixed 600x112. 5086E0: black alpha C8 at left, 0 at right.
					quads.push( {
						rect: r,
						uv: [ 0, 0, 1, 1 ],
						color: [ 0, 0, 0, 200 / 255 ],
						rightColor: [ 0, 0, 0, 0 ],
						texture: "",
						clip: full
					} );
					for ( const [i, row] of debugConsole.state.consoleRows.slice( -7 ).entries() ) {
						label( row, 5, consoleY + 2 + i * 13, [ 200 / 255, 200 / 255, 200 / 255, 1 ], r );
					}
				}
				const inputY = consoleY + panelHeight - 16,
					pink = [ 1, 128 / 255, 1, 1 ] as const,
					px = 5 + text.run( "C:>" ).width + 2;
				label( "C:>", 5, inputY, pink, r );
				const edit: UiRect = [ px, inputY, 600 - px, 16 ],
					start = Math.max( 0, Math.min( consoleText.length, selection[0] ?? 0 ) ),
					end = Math.max( start, Math.min( consoleText.length, selection[1] ?? start ) );
				const before = text.run( consoleText.slice( 0, start ) ).width,
					through = text.run( consoleText.slice( 0, end ) ).width,
					scroll = focus === "gm-input" ? Math.max( 0, through - edit[2] + 3 ) : 0;
				if ( focus === "gm-input" && end > start ) {
					rect( [ px + before - scroll, edit[1], through - before, 16 ], [ .2, .4, .7, .6 ], "", [
						0,
						0,
						1,
						1
					], edit );
				}
				quads.push(
					...text.quads(
						consoleText,
						[ px - scroll, edit[1], Math.max( edit[2], text.run( consoleText ).width ), 16 ],
						edit,
						pink
					)
				);
				if ( focus === "gm-input" && caretVisible ) {
					rect( [ px + through - scroll, edit[1], 2, text.height() + 2 ], pink, "", [ 0, 0, 1, 1 ], edit );
				}
				controls.push( {
					id: "gm-input",
					label: "GM command",
					kind: "text",
					value: consoleText,
					rect: [ px, inputY, 600 - px, 16 ],
					maxLength: 255
				} );
			}
			if ( !debugConsole.state.debugUiVisible ) {
				// /uioff (690C40 case 115): the frame keeps only what the
				// console block above contributed; everything built
				// before it is the hidden window tree's.
				quads.splice( 0, preConsoleQuads );
				controls.splice( 0, preConsoleControls );
				blocks.splice( 0, preConsoleBlocks );
			}
			probe?.uiMark?.( "hud-overlays" );
			probe?.detailEnd( "ui-assembly" );
			probe?.detailBegin( "ui-finalize" );
			const semantics = {
				loadingVisible: !!loading && !assetFailure,
				titleCredit: next.frontend?.phase === "login" && !loading,
				attendanceNotice: attendanceNoticeState( next.session?.phase === "world" && !loading ),
				featureMenu: featureMenuEntries( {
					world: next.session?.phase === "world" && !loading,
					panel,
					achievementPage: titleWindowHud.state().page === ACHIEVEMENT_PAGE,
					attendance: attendanceEntryState( next.session?.phase === "world" && !loading ),
					consignment: next.gameplay?.consignment === true,
					marketOpen: marketHud.isOpen(),
					eventCalendar: experimental.state().saved.eventCalendar,
					uniqueStatus: experimental.state().saved.uniqueStatus,
					// The rows alone list these (#4961, #4960): the shard's flag
					// gates whether an ask is ever answered, not the listing.
					uniqueHistory: experimental.state().saved.uniqueHistory,
					dynamicRanking: experimental.state().saved.dynamicRanking,
					// Port-only, custom: the row and the shard's SRO_PVP_QUEUE,
					// named at world entry.
					pvpKings: experimental.state().saved.pvpQueue && next.gameplay?.pvpQueue === true,
					jobHonor: experimental.state().saved.jobHonor,
					templeReputation: experimental.state().saved.templeReputation,
					// #4962: the player's row and the shard's SRO_MAIN_MENU.
					news,
					changelogDue: whatsNewHud.hasUnread( changelogHud.latestRelease() ),
					// The shard's own switch: the book's snapshot arrived, its
					// catalogue is published and both windows' layouts decoded
					// (#4898), so the entry never opens an empty frame.
					collectionBook: collectionBook.on() && !!resLayoutResources.collection(),
					laterBar: underBarHud.active( !!compact )
				} ),
				...hudToolsPlace( compact, w, hudCorner, compactTelemetryTop, targetBottom ),
				hudToolsHidden: hudToolsHidden || undefined,
				focusRequest: worldVisible && phase === "world" ? focusRequest : undefined,
				loadingProgress: loading?.progress,
				loadingStatus: loading?.status,
				loadingError: assetFailure ?? next.frontend?.error ?? undefined,
				loading: !!assetFailure ?
					!nativeLoadError :
					loading?.startup === true || next.frontend?.phase === "failed",
				title: phase === "world" ? "Silkroad game interface" : "Silkroad " + phase,
				message: assetFailure ?
					(next.worldRetrying ? "Connection lost. Retrying automatically. " : "Unable to finish loading. ") +
					(next.worldError ?
						"Retry world loading." :
						fatalAssetFailure ?
						"Reload the client to try again." :
						"Interface resources unavailable; retrying.") :
					phase === "disconnected" ?
					((next.session?.disconnectMessage || title.catalog( "UIIT_MSG_MSGBOX_NETOFF" ) ||
						"Disconnected from the server.") +
						(next.session?.incidentID ?
							` Incident ${next.session.incidentID}. Report ${
								next.session.incidentDelivery ?? "not sent"
							}.` :
							"")) :
					title.message( error ) ||
					(phase === "world" ?
						`Health ${local?.hp ?? "unknown"}; mana ${local?.mp ?? "unknown"}; target ${
							target?.name ?? "none"
						}. ${next.entities.length} nearby entities.` :
						// A failed session names its reason (Session HTTP request
						// rejected, ...): the bare phase told a screen reader only
						// "failed" while the cause reached the diagnostics alone.
						phase === "failed" && next.session?.error ?
						title.message( next.session.error ) :
						phase),
				controls
			};
			// A completion here must rebuild texture-dependent quads on the next step.
			if ( phase !== "world" ) leaveRequested = false;
			paths.push( ...loadingArtDemand( {
				inWorld: phase === "world",
				dead: !!game?.vitals.find( v => v.gid === game.localGid )?.deathState,
				leaving: leaveRequested,
				nextVariant: experimental.state().saved.safeLoadingScreen ? 1 : nextLoadingVariant
			} ) );
			// The minimap shows with the world (native draws the region's minimap on
			// entry): its tiles are loading-screen demand, ahead of every warm list.
			minimapEntry = phase === "world" && game?.pose ?
				minimapResources.entryTiles( game.pose, game.navigationFloor ) :
				[];
			if ( minimapEntry ) paths.push( ...minimapEntry );
			// The warm catalogues and held items' icons are a function of a few
			// identities; demandTail builds them once until one moves.
			paths.push( ...demandTail( phase, panel, game ) );
			// Publication: the demand is final for this layout. Frozen, it lets
			// resources.step skip re-reading it on the frames until the next layout.
			Object.freeze( paths );
			// The art open windows wait on goes first (#5595).
			dirty = resources.step( paths, now, windowMissing );
			if ( dirty ) layoutResourcesRevision++;
			if ( guideIconsChanged ) dirty = true;
			if ( windowWarm.active() ) {
				// Keep the demand, publish nothing, and close the unseen window.
				windowWarm.end( paths );
				setPanel( "", "warm" );
				admittedWindows.clear();
				gauges.end();
				dirty = true;
				return null;
			}
			gauges.end();
			// Text runs travel to the renderer whole: the GPU packer writes one record
			// per glyph straight into its buffer (text-run.ts, device/ui.ts).
			quads = drawFrame.quads = resolveTextOverlaps( quads );
			probe?.detailEnd( "ui-finalize" );
			probe?.detailBegin( "ui-compare" );
			// Semantics are returned only when they change (uiPublication): a
			// walker's minimap dot republishes quads alone.
			// Unchanged commands keep last publication's objects (retainUiQuads):
			// the comparison below and renderer admission then meet them by identity.
			minimapHud.motion.seal( quads );
			retainUiQuads( lastProduct?.quads, quads );
			const product = { width: w, height: h, damageText: worldVisible, quads, semantics };
			const publication = uiPublication( lastProduct, product );
			probe?.detailEnd( "ui-compare" );
			if ( publication === "unchanged" ) return null;
			probe?.detailBegin( "ui-publish" );
			// Keep the semantics last returned: the next comparison is against what was presented.
			lastProduct = publication === "present" || !lastProduct ?
				product :
				{ ...product, semantics: lastProduct.semantics };
			publish( { revision: ++revision, width: w, height: h, quads, damageText: worldVisible } );
			probe?.detailEnd( "ui-publish" );
			return publication === "present" ? semantics : null;
		},
		/*
		================
		dispose

		Release owned children and pending work before discarding local state.
		================
		*/
		dispose() {
			extendedQuickslotHud.dismiss(); // Port-only, not native (v1.696 interface, #5118): release claimed keys.
			if ( !disposed ) persistWindowPositions();
			itemMall.reset();
			skillTraining.reset();
			gauges.reset();
			tooltipMemo = null;
			chatLayoutCache.reset();
			statusLayoutCache.reset();
			playerLayoutCache.reset();
			petLayoutCache.reset();
			barLayoutCache.reset();
			admittedWindows.clear();
			lastProduct = null;
			if ( disposed ) return;

			disposed = true;
			password = "";
			account = "";
			chatText = "";
			chatTarget = "";
			controls = [];
			blocks = [];
			paths = [];
			const errors: unknown[] = [];
			for (
				const owner of [
					resources,
					hud,
					guideResources,
					v1696Resources,
					minimapResources,
					mapHud,
					stallCategories,
					localization,
					title,
					text
				]
			) {
				try {
					owner.dispose();
				} catch ( error ) {
					errors.push( error );
				}
			}
			try {
				publish( null );
			} catch ( error ) {
				errors.push( error );
			}
			if ( errors.length ) throw new AggregateError( errors, "UI cleanup failed" );
		}
	};
}
