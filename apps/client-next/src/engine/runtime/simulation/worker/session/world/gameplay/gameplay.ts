/*
===========================================================================

gameplay.ts - worker gameplay command and packet ownership

Movement, combat, inventory and social lanes commit wire state here before
publishing it to presentation. UI controls and quickslots submit the same
commands and cannot bypass actor eligibility.

===========================================================================
*/
// CGInterface_ExecuteActionCommand 695420: 1000 + 6 asks the selected
// player to trade.
const ACTION_EXCHANGE = 1006;
// The guild level the guild warehouse opens at: the server's rule
// (domain.GuildStorageMinLevel) and the menu row's "(level 2 or above)".
const GUILD_STORAGE_MIN_LEVEL = 2;
import {
	innClip,
	roomAt,
	passagePath,
	passageRoute,
	roomPick,
	innLocal,
	pierAt,
	pierRoute,
	dockingCourse,
	pierPick,
	berthIndex,
	landingAt,
	parked
} from "@/engine/foundation/gameplay/tavern-walk";
import { dishes, nearestSeat, guestSeats, tableRoute } from "@/engine/foundation/gameplay/tavern-dining";
import {
	createFleet,
	plankReport,
	deckReport,
	FLEET_OPCODE,
	PASSENGER_OPCODE
} from "@/engine/foundation/gameplay/fleet";
import { createDeck } from "@/engine/foundation/gameplay/ship-deck";
import { displaceRegionXZ } from "@/engine/foundation/world/world-space";
import { boatDestination } from "@/engine/foundation/gameplay/boat";
import { createBulkRequestPace } from "@/engine/foundation/gameplay/bulk-request-pace";
import { JOB_THIEF } from "@/engine/foundation/ui/job-honor";
import { defaultUiTuning, type UiTuning, uiTuningFrom } from "@/engine/foundation/ui/ui-tuning";
import { EVENT_EXCHANGE_FUNCTION } from "@/engine/foundation/ui/npc-talk";
import { guildBanRefused, guildSoldierRefusal } from "@/engine/foundation/gameplay/guild-manager";
import { advanceGuildWarClock } from "@/engine/foundation/gameplay/guild-war";
import { isNameColorGuard } from "@/engine/foundation/gameplay/name-color";
import { exchangeAskingNotice, exchangeOpenWarning } from "@/engine/foundation/gameplay/exchange";
import type { Pose } from "@/engine/contracts/gameplay";
import {
	normalizeRegionXZ,
	planarDistance,
	regionRelativeXZ,
	sameCoordinateSpace
} from "@/engine/foundation/world/world-space";
import { createSpeedJournal, type SpeedFrameRow } from "@/engine/foundation/gameplay/speed-journal";
import * as cosJournalRows from "@/engine/foundation/gameplay/cos-journal";
import {
	ACTION_FORTRESS_RETURN,
	FORTRESS_PORTAL_NOTICE_CATEGORY,
	fortressPortalCooldown,
	fortressReturnRefusal,
	fortressReturnRequest
} from "@/engine/foundation/gameplay/fortress-return";
import {
	autoPotionTarget,
	autoPotionTargetNotice,
	createCosSelection,
	isRideStateRefusedItem,
	isSummonFlower,
	type CosItemUseContext
} from "@/engine/foundation/gameplay/cos-item-use";
import {
	createSiegePlacement,
	SIEGE_REFUSAL_OUT_OF_RANGE,
	siegePreviewGid,
	type SiegeManualPlan,
	type SiegeSite
} from "@/engine/foundation/gameplay/siege-manual";
import {
	createSiegeGroundPlacement,
	siegeGroundClickRefusal,
	siegeGroundKind,
	SIEGE_GROUND_REFUSAL_NO_GROUND,
	type SiegeGroundPlan
} from "@/engine/foundation/gameplay/siege-tablet";
import { ARENA_CHEST_OPCODE, ARENA_DECISION_OPCODE } from "@/engine/foundation/gameplay/arena-chest";
import { createParamJobs } from "@/engine/foundation/gameplay/param-job";
import {
	COUNT_JOB_NONE,
	type CountJobFacts,
	type CountJobRow,
	countJobUseRequest,
	createCountJobs
} from "@/engine/foundation/gameplay/count-job";
import {
	createStorageRoom,
	isWarehouseTicket,
	publishedStorageGoldDepositLimit as acceptedStorageGoldDepositLimit,
	STORAGE_MOVE_DEPOSIT,
	STORAGE_MOVE_ROOM,
	STORAGE_MOVE_WITHDRAW
} from "@/engine/foundation/gameplay/storage-room";
import type { PlayerModel } from "@/engine/foundation/gameplay/skin-change";
import {
	jobAliasRequest,
	jobDressSeconds,
	jobExpUpdate,
	jobGuildAnswer,
	jobJoinRequest,
	jobOutcomeAnswer,
	jobOutcomeRequest,
	jobPrevInfoAnswer,
	jobPrevInfoRequest,
	type JobOutcome,
	jobRankAnswer,
	jobRankRequest,
	type JobRanks,
	jobWithdrawRequest,
	noJob,
	NO_JOB_CLASS,
	type LocalJob
} from "@/engine/foundation/gameplay/job-guild";
import { recallAppointmentRequest, recallAppointmentNotice } from "@/engine/foundation/gameplay/recall-appointment";
import { createPickup } from "./pickup";
import { createRepeatPress } from "./repeat-press";
import { createActionSession } from "./action-session";
import { createCosPickup } from "./cos-pickup";
import { createInventorySortRun } from "./inventory-sort-run";
import { createPetBagRun } from "./pet-bag-run";
import { createStorageTakeAllRun } from "./storage-take-all-run";
import { PICK_PET_BAND } from "@/engine/foundation/gameplay/pet-bag-actions";
import type { InventorySortBag } from "@/engine/foundation/gameplay/inventory-sort";
import { storageQuickDestination } from "@/engine/foundation/gameplay/storage-transfer";
import {
	withdrawalRequest,
	withdrawalSkillBindings,
	SKILL_WITHDRAWAL_RESPONSE,
	MASTERY_WITHDRAWAL_RESPONSE
} from "@/engine/foundation/gameplay/withdrawal";
import { positionSkillRequest } from "@/engine/foundation/gameplay/position-skill";
import {
	REPAIR_ALL_SLOTS,
	REPAIR_ONE_SLOT,
	REPAIR_REFUSED_BY_OPTIONS,
	REPAIR_RESPONSE_OPCODE,
	repairClick,
	repairNotice
} from "@/engine/foundation/gameplay/repair";
import { portalNotice } from "@/engine/foundation/gameplay/portal";
import {
	interactionApproach,
	interactionApproachTransition,
	keepsStall,
	type InteractionApproachState
} from "@/engine/foundation/gameplay/interaction-approach";
import { PICKUP_EXECUTE_RANGE } from "@/engine/foundation/gameplay/approach-goal";
import { targetNotice } from "@/engine/foundation/gameplay/target-notices";
import { questRefusal, stallNotice } from "@/engine/foundation/gameplay/action-refusals";
import { constantNativeNotice, resolveNativeNotice } from "@/engine/foundation/gameplay/native-notice";
import {
	STALL_ALCHEMY_CATEGORY,
	STALL_ALCHEMY_CODE,
	STALL_VISIT_ALCHEMY_CODE,
	TRADE_ALCHEMY_CODE,
	STALL_JOB_SUIT_CODE,
	STALL_NOTICE_CATEGORY,
	type StallCommand
} from "@/engine/foundation/gameplay/stall";
import {
	AVATAR_MAGIC_OPTION_ANSWER,
	AVATAR_MAGIC_OPTION_FUNCTION,
	AVATAR_MAGIC_OPTION_NOTICE_CATEGORY
} from "@/engine/foundation/gameplay/avatar-magic-option";
import { skillNotice } from "@/engine/foundation/gameplay/skill-notices";
import { returnScrollCast, type ReturnScrollCast } from "@/engine/foundation/gameplay/return-scroll";
import { isStallChangeItem } from "@/engine/foundation/gameplay/travel";
import { fortressActive } from "@/engine/foundation/gameplay/fortress";
import { itemCooldown } from "@/engine/foundation/gameplay/item-cooldowns";
import { skillCooldown } from "@/engine/foundation/gameplay/skill-cooldowns";
import { isSpecialtySellEnd, uniqueNotice, uniqueReferences } from "@/engine/foundation/gameplay/unique-notices";
import { godTriggerNotice } from "@/engine/foundation/gameplay/god-trigger-notices";
import { inventoryNotice } from "@/engine/foundation/gameplay/inventory-notices";
import { nameChangeFailureText } from "@/engine/foundation/gameplay/name-change";
import { crestDeleteKeys, crestDeleteKind } from "@/engine/foundation/gameplay/crest-delete";
import {
	guildRecallAnswerRequest,
	guildRecallRequestedNotice,
	isGuildRecallScroll
} from "@/engine/foundation/gameplay/guild-recall";
import {
	crestRegisterKeys,
	crestRegisterKind,
	crestRegisterRefusalLine,
	crestRegisterResult,
	crestRegisterUploadPayload
} from "@/engine/foundation/gameplay/crest-register";
import { AMMO_RELOAD_CONTROL, CREST_UPLOAD_CONTROL } from "@/engine/foundation/gameplay/commerce-controls";
import { weaponSwitchFailureText } from "@/engine/foundation/gameplay/weapon-switch";
import { raceSwitchFailureText, raceSwitchKindOf, type RaceSwitchKind } from "@/engine/foundation/gameplay/race-switch";
import {
	COLLECTION_BOOK_ALREADY_REGISTERED_CODE,
	isCollectionBookTalisman
} from "@/engine/foundation/gameplay/collection-book";
import { alchemyNotice } from "@/engine/foundation/gameplay/alchemy-notices";
import { publishedCraftRecipes } from "@/engine/foundation/gameplay/craft-recipes";
import { socketAlchemyNotice } from "@/engine/foundation/gameplay/socket-alchemy";
import { awakenNotice } from "@/engine/foundation/gameplay/awaken-stones";
import {
	emptyPartyMatching,
	partyMatchAckNotice,
	partyMatchAutoNotice,
	partyMatchAutoStartNotice,
	partyMatchCardPacket,
	partyMatchCardRequest,
	partyMatchCompletionNotice,
	partyMatchDeleteNotice,
	partyMatchNoResultNotice,
	partyMatchOvertaken,
	partyMatchPacket,
	partyMatchRegisterNotice,
	partyMatchRequest,
	partyMatchRows,
	partyActiveJob,
	partyIsFull,
	partyPurposeAllowed
} from "@/engine/foundation/gameplay/party-matching";
import { partyInviteAllowed } from "@/engine/foundation/ui/party-options";
import { NATIVE_LEVEL_CAP, publishedLevelCap } from "@/engine/foundation/gameplay/level-cap";
import { publishedSocketStones } from "@/engine/foundation/gameplay/socket-stones";
import { type EquipmentSet, publishedEquipmentSets } from "@/engine/foundation/gameplay/equipment-sets";
import {
	gmCatalog as decodeGmCatalog,
	gmRequest,
	gmReply,
	gmItemReferences,
	type GmCatalog,
	type GmReply
} from "@/engine/foundation/gameplay/gm-command";
import {
	gmLocalCommand,
	gmWaypointAdd,
	gmWaypointDelete,
	gmWaypointShow,
	gmWaypointWarpFrame,
	type GmWaypoint
} from "@/engine/foundation/gameplay/gm-local-commands";
import { decodeReverseMapPoints } from "@/engine/foundation/gameplay/reverse-return-map";
import {
	fortressBootstrap,
	advanceFortressCountdowns,
	fortressCountdownNotices,
	fortressPacket,
	localFortress,
	fortressMusicActive,
	fortressMusicMode,
	fortressInteraction,
	fortressManagerReply,
	fortressRegistrationNotice,
	fortressTaxRateRefresh,
	fortressBattleRankNotice,
	fortressCaptureNotice,
	fortressStructureState,
	FORTRESS_NOTICE_CATEGORY,
	FORTRESS_DEMOLISH,
	FORTRESS_DISMISS,
	FORTRESS_GATE_PULLEY_CAPABILITY,
	FORTRESS_WAR_APPLY,
	FORTRESS_WAR_STATUS,
	FORTRESS_WAR_WITHDRAW,
	fortressDismissNotice,
	fortressStructureNotice,
	type FortressApplication,
	type FortressStructureNoticeReference
} from "@/engine/foundation/gameplay/fortress";
import { fortressBlessingNotice } from "@/engine/foundation/gameplay/fortress-blessing";
import { fortressDungeonNotice } from "@/engine/foundation/gameplay/fortress-dungeon-notice";
import { fortressTaxNotice, fortressTaxRefusal } from "@/engine/foundation/gameplay/fortress-tax-notice";
import {
	FORTRESS_BLESSING,
	FORTRESS_DUNGEON_CREATE,
	FORTRESS_DUNGEON_ENTER,
	FORTRESS_DUNGEON_QUERY,
	FORTRESS_INTRO_QUERY,
	FORTRESS_INTRO_SET,
	fortressServiceRequest
} from "@/engine/foundation/gameplay/fortress-services";
import {
	FORTRESS_AIDE_CAPABILITY,
	FORTRESS_STRUCTURE_LIST,
	FORTRESS_STRUCTURE_REPAIR,
	FORTRESS_STRUCTURE_UPGRADE
} from "@/engine/foundation/gameplay/fortress-map";
import {
	type FortressForgeItem,
	FORTRESS_PRODUCTION_QUERY,
	fortressProductionAction,
	fortressProductionQuery,
	fortressProductionStaff
} from "@/engine/foundation/gameplay/fortress-production";
import {
	cosTimerPacket,
	cosTimerReference,
	type CosItemWindowReference,
	type CosItemWindow
} from "@/engine/foundation/gameplay/cos-timer";
import { vitalWarning } from "@/engine/foundation/ui/vital-warning";
import { gameOptions, initialGameOptions, type GameOptions } from "@/engine/foundation/gameplay/game-options";
import {
	autoPotionBootstrap,
	autoPotionSettings,
	autoPotionSave,
	autoPotionEntry,
	emptyAutoPotionTimer,
	checkAutoPotionTimer,
	autoPotionChannelChanged,
	type AutoPotionTimer,
	autoPotionItemSlot,
	type AutoPotionFacts
} from "@/engine/foundation/gameplay/auto-potion";
import { playerStats } from "@/engine/foundation/gameplay/player-stats";
import { petNameRefusal, petNameRequest, petNameUpdate } from "@/engine/foundation/gameplay/pet-name";
import {
	EVENT_NOTICE_COLOR_ARGB,
	fortressNotice,
	isServerNoticeChannel,
	serverNotification,
	restrictionNotice,
	type SystemNotice
} from "@/engine/foundation/gameplay/system-notices";
import {
	decodeFlagWarEvent,
	flagWarNotice,
	FLAG_WAR_LEVEL_MIN,
	FLAG_WAR_MATCH_MS
} from "@/engine/foundation/gameplay/flagwar";
import {
	ACADEMY_OPEN_FEE,
	academyBootstrap,
	continuedAcademy,
	academyCompulsoryGraduateRequest,
	academyDisbandRequest,
	academyGraduateRequest,
	academyHonorRankRequest,
	academyInviteRequest,
	academyKickRequest,
	academyLeaveRequest,
	academyRequest,
	academyPacket,
	academyNoticeRequest,
	academyOpenRequest,
	academyPassBuffRequest
} from "@/engine/foundation/gameplay/academy";
import { academyJoinAnswer, academyJoinRequestPacket } from "@/engine/foundation/gameplay/academy-join";
import {
	academyAcknowledgment,
	academyBuffNotices,
	academyStatusNotice
} from "@/engine/foundation/gameplay/academy-notices";
import { pkStatusBootstrap, pkStatusPacket } from "@/engine/foundation/gameplay/pk-status";
import {
	guideBootstrap,
	revealGuide,
	bubbleGuideBootstrap,
	dismissBubbleGuide,
	queueGuide,
	guideLevelEvents,
	guideInventoryEvents,
	guideAbnormalEvent
} from "@/engine/foundation/gameplay/guide";
import {
	parseAbnormalSnapshot,
	abnormalSnapshotNotices,
	type AbnormalRecord
} from "@/engine/foundation/gameplay/abnormal-snapshot";
import {
	debugWeather,
	releaseDebugWeather,
	entryEnvironment,
	environmentPacket,
	eventMusicMode,
	transferEnvironment
} from "@/engine/foundation/gameplay/event-environment";
import {
	cosContainerRequest,
	cosContainerResult,
	cosGrantResult,
	cosGroundRequest,
	cosGroundResult,
	cosRemovalResult
} from "@/engine/foundation/gameplay/cos-container";
import {
	advancedPetAssistCountdowns,
	castPetAssistCountdowns,
	haltedPetAssistCountdowns,
	ownCastTarget,
	petAssistOrders,
	retainedPetAssists
} from "@/engine/foundation/gameplay/pet-assist";
import { siegeEngineBand, vehicleBand } from "@/engine/foundation/gameplay/cos-bands";
import { cosBehaviorResult, applyCosBehavior, cosBehaviorRequest } from "@/engine/foundation/gameplay/cos-behavior";
import { createFeedback } from "./feedback/feedback";
import {
	saleResult,
	soldInventory,
	commerceJson,
	commerceInteger,
	liveShopTransport
} from "@/engine/foundation/gameplay/commerce";
import { jobWarCaravan } from "@/engine/foundation/gameplay/jobwar";
import { actionEmote, quickSlotItemSlot, quickSlot, TRACE_ACTION_ID } from "@/engine/foundation/gameplay/quickslots";
import { reconcileQuickslotInventory } from "@/engine/foundation/gameplay/quickslot-inventory";
import { createTraining } from "./training/training";
import {
	emptySocial,
	socialPacket,
	socialRequest,
	withoutGuildRecallPrompt,
	withoutInstance,
	withoutPartyRecallPrompt,
	withoutResurrection,
	withoutSummonPrompt,
	type SocialCommand
} from "@/engine/foundation/gameplay/social";
import { guildSelf } from "@/engine/foundation/gameplay/social-roster";
import { partySummonRefusalKey } from "@/engine/foundation/gameplay/party-summon";
import {
	attendantExitRequest,
	godRecallRefusalKey,
	recallAnswerRequest,
	recallPickRequest,
	recallRosterRequest
} from "@/engine/foundation/gameplay/party-recall";
import { partyLootNotice } from "@/engine/foundation/gameplay/party-loot";
import { COS_DISTANCE_ERROR, cosDistanceNotice } from "@/engine/foundation/gameplay/cos-distance-notice";
import { pickupNotice } from "@/engine/foundation/gameplay/pickup-notice";
import {
	effectReplacement,
	skillAdmitsPredictedTarget,
	skillCatalog,
	skillMpCost,
	skillTrainingReason,
	trainingRequest,
	type SkillMetadata
} from "@/engine/foundation/gameplay/skill-catalog";
import { createCastMotionLock } from "@/engine/foundation/gameplay/cast-motion-lock";
import { createCastMotionEnds } from "@/engine/foundation/gameplay/cast-motion-end";
import { createSkillPressQueue, decidePress } from "@/engine/foundation/gameplay/skill-queue";
import { combatAdmissionRadius, combatStopPoint, refBodyRadius } from "@/engine/foundation/gameplay/combat-spacing";
import {
	BODY_BERSERK,
	decideReplacement,
	equippedWeaponKind,
	NO_AMMUNITION,
	pressAdmission
} from "@/engine/foundation/gameplay/press-admission";
import { movementHeading } from "@/engine/foundation/gameplay/native-movement";
import {
	bootstrapProgression,
	progressionPacket,
	skillPointNotice,
	type Progression
} from "@/engine/foundation/gameplay/progression";
import { skillBindings, quickSlotPacket } from "@/engine/foundation/gameplay/quickslots";
import { decodeCosRecord } from "@/engine/foundation/gameplay/cos-record";
import { decodeSpiritSkills, SPIRIT_SKILLS_OPCODE, spiritSkillList } from "@/engine/foundation/gameplay/spirit-skills";
import { spiritLapsed } from "@/engine/foundation/gameplay/spirit-effects";
import { decodeWorldClock } from "@/engine/foundation/gameplay/world-clock";
import { vitalsUpdate } from "@/engine/foundation/gameplay/vitals";
import {
	cosCapeGenderPasses,
	cosCapeWarnsGrowthPet,
	cosSatietyDroppedLow,
	cosShopTradeRefused,
	cosSpecialtyMoveRefused
} from "@/engine/foundation/ui/cos-command";
import { cosSaleRequest, cosSaleResult } from "@/engine/foundation/ui/cos-sale";
import { isPvpCapeItem } from "@/engine/foundation/gameplay/player-attack";
import { isTradeGoods } from "@/engine/foundation/gameplay/specialty-deal";
import { dissolveNeededSlots, isAlchemyEquipment } from "@/engine/foundation/ui/alchemy-selection";
import { createQuests } from "./quests/quests";
import { createNpcConversation } from "./npc/npc";
import { createChat } from "./chat/chat";
import { CHAT_LINK_SOURCE, type ChatLinkRef, resolveChatLinks } from "@/engine/foundation/gameplay/chat-item-links";
import { createFriends } from "./friends/friends";
import { createLetters } from "./letters/letters";
import { createMovement } from "./movement/movement";
import { createArrowKeys, type ArrowGate, type ArrowKeyMover } from "./arrow-keys/arrow-keys";
import {
	logoutCancelRequest,
	targetActionCancel,
	worldPointAction
} from "@/engine/foundation/gameplay/direction-movement";
import { createInventory } from "./inventory/inventory";
import { createCombat } from "./combat/combat";
import { createTargeting } from "./targeting/targeting";
import { createMoveReservation, type GroundCommand } from "./reservation/reservation";
import { createBetaPlayerMap, OP_JOB_WAR_MAP, OP_JOB_WAR_TELEPORT } from "./beta-map/beta-map";
import { createCaravanStars } from "./caravan-stars/caravan-stars";
import { createContributorTitles } from "./contributor-titles/contributor-titles";
import { createSroMacro } from "./sro-macro/sro-macro";
import {
	isWarlockMacroDot,
	MACRO_DOT_FAMILY_LIMIT,
	macroDotAreaRadius,
	macroDotAtLimit,
	macroDotFamilies,
	macroDotFamily
} from "@/engine/foundation/gameplay/sro-macro-dot";
import {
	BAG_FIRST_SLOT,
	combatPetRecoveryMs,
	emptyMacroPotionQueue,
	MACRO_ROW_BUFF_ITEM,
	MACRO_ROW_PET_CURE,
	MACRO_ROW_PET_HP,
	MACRO_ROW_PET_HUNGER,
	MACRO_ROW_PET_RESURRECT,
	MACRO_ROW_PET_SUMMON,
	macroCombatPetRecoveryBlocks,
	macroPetFacts,
	macroPetLiving,
	macroPotionBagSlot,
	macroPotionBuffSkillId,
	macroPotionBattleOver,
	macroPotionFired,
	macroPotionWants,
	rearmMacroPotion
} from "@/engine/foundation/gameplay/sro-macro-potion";
import {
	emptyMacroSkillLoop,
	MACRO_SKILL_QUEUE_HOLD_MS,
	MACRO_SKILL_REARM_MS,
	MACRO_SKILL_SWAP_MS,
	macroBuffAlreadyOn,
	macroBuffLostOnRestore,
	macroBuffSwapCandidates,
	macroInventoryAfterEquipmentMove,
	macroInventoryAfterSwap,
	macroSkillCast,
	macroSkillFitsPage,
	macroSkillLoadout,
	macroSkillSwapCandidates,
	macroSkillSwapHelps,
	pickMacroSkill
} from "@/engine/foundation/gameplay/sro-macro-skill";
import {
	brokenHuntGear,
	hammerMends,
	HUNT_BYTE_PICKUP,
	HUNT_BYTE_PILLAR,
	HUNT_BYTE_RANGE,
	HUNT_RANGE_IN_PLACE,
	huntBerserkMatches,
	huntContains,
	huntItemKind,
	huntKeepsClicked,
	energyOfLifeSlot,
	huntReturnSlot,
	huntMunitionCount,
	huntPreferredMonster,
	huntRangeReach,
	huntSearchPoints,
	isDimensionPillarTarget,
	isMacroHuntNeverTarget,
	macroUsageTimeEnded,
	pickMacroHuntAction,
	type HuntBerserkMode,
	type HuntMonsterPriority
} from "@/engine/foundation/gameplay/sro-macro-hunt";
import { macroPetSkills } from "@/engine/foundation/gameplay/macro-pet-skill";
import { partyReviveGuard, REVIVE_PAUSED } from "@/engine/foundation/gameplay/macro-party-revive";
import {
	MACRO_NOTICE_TELEPORT_OFF,
	MACRO_NOTICE_TOWN_OFF,
	macroHuntNoticeText,
	macroPotionHasRegisteredItem,
	macroSwitchRefuseNotice,
	macroTownDisableKinds
} from "@/engine/foundation/gameplay/sro-macro-notices";
import { macroRegionIsTown } from "@/engine/foundation/gameplay/region-combat";
import {
	currentMacroSkills,
	MACRO_HUNT,
	MACRO_ROW_HP,
	MACRO_ROW_MP,
	MACRO_SKILL,
	MACRO_POTION,
	macroAvailable,
	OP_MACRO_CONFIG,
	potionSlot
} from "@/engine/foundation/gameplay/sro-macro";
import { createTradeProgress } from "./trade-progress/trade-progress";
import {
	encodeAttendanceCheckIn,
	encodeAttendanceClaimAccumulation,
	encodeAttendanceClaimContinuity,
	OP_ATTENDANCE_REQUEST
} from "@/engine/foundation/gameplay/attendance";
import { createCaravanHire } from "@/engine/foundation/gameplay/caravan-hire";
import { createServerEvent } from "./server-event/server-event";
import { createServerMission } from "./server-mission/server-mission";
import { createUniqueDamageRank } from "./unique-rank/unique-rank";
import { createAttendance } from "./attendance/attendance";
// The v1.188 Collection Book's snapshot lane (#4898).
import { createCollectionBook } from "./collection-book/collection-book";
import { createJobHonor } from "./job-honor/job-honor";
import { createJobHonorTiers } from "./job-honor/job-honor-tiers";
import { createStyria } from "./styria/styria";
import { createBattleArena } from "./battle-arena/battle-arena";
import { arenaApplyRequest, arenaCancelRequest } from "@/engine/foundation/gameplay/battle-arena";
import { createUniqueStatus } from "./unique-status/unique-status";
import { createUniqueHistory, OP_UNIQUE_HISTORY_REQUEST } from "./unique-history/unique-history";
import {
	createTempleReputation,
	encodeTempleReputationAsk,
	OP_TEMPLE_REPUTATION_REQUEST
} from "./temple-reputation/temple-reputation";
import {
	createDynamicRanking,
	dynamicRankingBoardByte,
	OP_DYNAMIC_RANKING_REQUEST
} from "./dynamic-ranking/dynamic-ranking";
import { createPvpDuel, readyDuelRequest } from "./pvp-duel/pvp-duel";
import { createCrafting } from "./crafting/crafting";
import { eventJoinRequest } from "@/engine/foundation/gameplay/event-calls";
import { createTitleWindow, OP_TITLE_CHOOSE, OP_TITLE_WINDOW_REQUEST } from "./title-window/title-window";
import { createAchievementWindow, OP_ACHIEVEMENT_WINDOW_REQUEST } from "./achievement-window/achievement-window";
import { createHwanLevel } from "./hwan-level/hwan-level";
import { createBerserkLooks } from "./berserk-look/berserk-look";
import { createFireworks } from "./fireworks/fireworks";
import { createReverseUserPoint } from "./reverse-user-point/reverse-user-point";
import {
	REVERSE_RETURN_ENROLL,
	REVERSE_RETURN_PARTY,
	reverseReturnFailureKey
} from "@/engine/foundation/gameplay/reverse-user-point";
import {
	decodeStaffNameplates,
	decodeStaffRoster,
	decodeStaffState,
	OP_STAFF_NAMEPLATES,
	OP_STAFF_ROSTER,
	OP_STAFF_STATE,
	type StaffRosterEntry,
	withNameplates
} from "@/engine/foundation/gameplay/staff-roster";
import { createMostWanted } from "./most-wanted/most-wanted";
import {
	decodeFellowLoadout,
	fellowLoadoutCommand,
	OP_FELLOW_LOADOUT,
	type FellowLoadout
} from "@/engine/foundation/gameplay/fellow-loadout";
import { createPetTraining } from "./pet-training/pet-training";
import type {
	GameplayCommand,
	GameplayState,
	InventoryItem,
	InventorySortContainer
} from "@/engine/contracts/gameplay";
import type { EntityState } from "@/engine/contracts/world";
import { nearestMonster } from "@/engine/foundation/gameplay/select-nearest";
import { KNOCKBACK_IMPACT, KNOCKDOWN_IMPACT, knockdownHoldMs } from "@/engine/foundation/gameplay/cast-knockback";
import { nearestPickable } from "@/engine/foundation/gameplay/pickup-nearest";
import { npcRefusesWalk } from "@/engine/foundation/gameplay/npc-click-refusal";
import {
	INVENTORY_JOURNAL_ENTRY,
	INVENTORY_JOURNAL_LOCAL,
	inventoryChanged,
	inventoryJournaled,
	inventorySignatures,
	journalInventoryFrame
} from "@/engine/foundation/gameplay/inventory-journal";
import { isDamagedFrame } from "@/engine/foundation/gameplay/json-envelope";
import type { Degradation, WireFrame } from "@/engine/contracts/network";
import {
	ABNORMAL_SNAPSHOT_OPCODE,
	ACTION_EMOTE_OPCODE,
	ACTION_STATE_OPCODE,
	BASE_STATS_OPCODE,
	BERSERK_REQUEST_OPCODE,
	BERSERK_RESPONSE_OPCODE,
	CHAT_BROADCAST_OPCODE,
	COS_BEHAVIOR_RESULT_OPCODE,
	COS_CANCEL_REQUEST_OPCODE,
	COS_CANCEL_RESPONSE_OPCODE,
	COS_COMMAND_REQUEST_OPCODE,
	COS_COMMAND_RESULT_OPCODE,
	COS_INFO_UPDATE_OPCODE,
	COS_RECORD_CREATE_OPCODE,
	COS_RIDE_REQUEST_OPCODE,
	COS_RIDE_STATE_OPCODE,
	COS_SELL_REQUEST_OPCODE,
	COS_SELL_RESPONSE_OPCODE,
	COS_TERMINATE_REQUEST_OPCODE,
	COS_TERMINATE_RESPONSE_OPCODE,
	ENDED_EFFECT_INSTANCES_OPCODE,
	FLAG_WAR_EVENT_OPCODE,
	FLAG_WAR_REGISTER_REQUEST_OPCODE,
	FORTRESS_WAR_STATE_OPCODE,
	EXCHANGE_RESULT_OPCODE,
	GACHA_WIN_ANNOUNCE_OPCODE,
	GAME_TIME_OPCODE,
	GM_COMMAND_ACK_OPCODE,
	INTERACTION_RESPONSE_OPCODE,
	ITEM_MOVE_RESPONSE_OPCODE,
	ITEM_USE_RESPONSE_OPCODE,
	LEVEL_UP_EFFECT_OPCODE,
	LOCAL_REBIRTH_REQUEST_OPCODE,
	MASTERY_LEVEL_UP_RESPONSE_OPCODE,
	MENTOR_JOIN_ACK_OPCODE,
	MENTOR_JOIN_REQUEST_OPCODE,
	MENTOR_LISTING_PAGE_OPCODE,
	MERCENARY_DISMISS_OPCODE,
	MOTION_STATE_REQUEST_OPCODE,
	MOVEMENT_ACK_OPCODE,
	NPC_INTERACTION_ACK_OPCODE,
	OBJECT_DESPAWN_OPCODE,
	OBJECT_SELECT_RESULT_OPCODE,
	OBJECT_SOURCE_CORRECTION_OPCODE,
	OBJECT_SOURCE_MOVE_OPCODE,
	OBJECT_STATE_REFRESH_OPCODE,
	PARTY_DELETE_ACK_OPCODE,
	PARTY_JOIN_ACK_OPCODE,
	PARTY_LOOT_NOTICE_OPCODE,
	PICKUP_ANIM_OPCODE,
	POINTS_UPDATE_OPCODE,
	PORTAL_RESULT_OPCODE,
	QUEST_ABORT_RESPONSE_OPCODE,
	QUEST_ACCEPT_RESPONSE_OPCODE,
	QUEST_GATHER_CANCEL_REPLY_OPCODE,
	QUEST_NOTIFICATION_OPCODE,
	REBIRTH_POINT_APPOINT_RESULT_OPCODE,
	RETURN_CANCEL_REQUEST_OPCODE,
	RETURN_CANCEL_RESULT_OPCODE,
	SERVER_CLOCK_GID_LATCH_OPCODE,
	SKILL_CAST_RESULT_OPCODE,
	SKILL_LEARN_RESPONSE_OPCODE,
	SKIN_CHANGE_OPCODE,
	STALL_CLOSED_OPCODE,
	STALL_EDIT_RESULT_OPCODE,
	TARGET_INTERACT_OPCODE,
	TC_HONOR_RANK_ANSWER_OPCODE,
	TC_OPEN_ANSWER_OPCODE,
	VISUAL_FLAGS_REQUEST_OPCODE,
	VITALS_UPDATE_OPCODE
} from "@/engine/contracts/opcodes";
import { viewOf } from "@/engine/foundation/binary/byte-view";
/*
================
unlimitedItemIds

The bootstrap's optional unlimitedItems list: positive integer RefObjIDs.
A malformed list is a server defect, not something to guess around.
================
*/
function unlimitedItemIds( value: unknown ): readonly number[] {
	const list = (value as { unlimitedItems?: unknown; }).unlimitedItems;
	if ( list === undefined ) return [];
	if ( !Array.isArray( list ) || list.some( id => !Number.isInteger( id ) || id < 1 || id > 0xffffffff ) ) {
		throw new Error( "Invalid bootstrap unlimited item list" );
	}
	return list as number[];
}

/*
================
WorldReferences

The world lookups gameplay reads but does not own (entities owns the
catalog and the entity table): a character reference's country, a country's
player models, an item reference and the NPCs a ground click must clear.
================
*/
interface WorldReferences {
	readonly country: ( refObjId: number ) => number | undefined;
	readonly playerModels: ( country: number ) => readonly PlayerModel[];
	readonly item: ( refObjId: number ) => { readonly typeFlags: number; readonly name: string; } | undefined;
	readonly structure?: ( refObjId: number ) => FortressStructureNoticeReference | undefined;
	readonly monster: (
		codename: string
	) => import("@/engine/foundation/gameplay/gm-command").GmMonsterReference | undefined;
	// Catalog CodeName for a living monster's RefObjID (68c3d0 pillar skip).
	readonly monsterCodename?: ( refObjId: number ) => string | undefined;
	readonly npcs: () => readonly EntityState[];
	// A siege manual's preview structures (siege-manual.ts), client objects
	// the entity owner stands and removes.
	readonly placePreview?: ( gid: number, refObjId: number, at: SiegeSite ) => boolean;
	readonly removePreview?: ( gid: number ) => void;
}

// A dress answer may trail its bar by a server tick and the round trip.
const JOB_DRESS_ANSWER_GRACE_MS = 5000;
// How long one reference frame vouches for answers queued behind it: the
// flat answer deadline, so the wait restarts at each frame (#2148).
const REFERENCE_ANSWER_HOLD_MS = 10000;
// How far references can carry one answer in all, from the first frame that
// held it: the movement receipt's backstop, so an endless stream cannot keep
// a lost answer open forever.
const REFERENCE_ANSWER_LIMIT_MS = 90000;

// PICKUP_EXECUTE_RANGE lives in approach-goal.ts, its one owner.
// The payload of a journal row no frame carried (a world entry, the tick).
const NO_PAYLOAD = new Uint8Array( 0 );
// The social lane's pending degraded steps; the world reports each code
// once per session, so a longer queue adds nothing.
const MAX_SOCIAL_DEGRADATIONS = 16;
// The damaged-frame lane's pending drops (receiveMovementReceipt); the
// world reports each code once per session, so a longer queue adds nothing.
const MAX_FRAME_DEGRADATIONS = 16;
// How long past two round trips a sent skill press's cooldown stand-in waits
// for its answer.
const SKILL_ANSWER_SLACK_MS = 500;
// The fallback aim's margin: while the snapshot carries no body radius for
// the caster or the target, a run-up is predicted only this far beyond the
// authored range, because the server's reach adds both bodies to it and a
// target nearer than that may be in its reach already. With both radii the
// stop is combat spacing's exact boundary and needs no margin.
const SKILL_RUN_UP_MARGIN = 20;
// The inventory socket the equipped weapon sits in. Its row's published
// native field for action range carries the same reach the server fights
// with (the item tooltip renders it as metres; the fight reads it raw).
const WEAPON_SOCKET = 6;
// The equipment socket a shield or an ammunition stack sits in.
const SHIELD_SOCKET = 7;
// The equipment socket a free-battle cape sits in (594980's drop target).
const CAPE_SOCKET = 8;
// Bare-handed, the server's reach is 6.
const UNARMED_REACH = 6;
// Movement mode 4 is seated (motion 4, which 58E0BF refuses ao/pw from).
const MOVEMENT_SEATED = 4;
// The abnormal bits whose move the server drops while navigation stays open:
// sleep 0x40, root 0x80, petrify 0x1000 and stun 0x4000 (movementDropped).
const MOVEMENT_DROPPED_ABNORMAL = 0x40 | 0x80 | 0x1000 | 0x4000;
// B2CD kind 1 admits a command (75BAA0); count 2 queues it behind an open one.
const ACTION_STATE_ARM = 1;
const ACTION_STATE_RELEASE = 2;
const ACTION_STATE_NOTICE = 3;
const QUEUED_COMMANDS = 2;
// B245 opens a cast with its token at +10. B505 mode 2 closes that token (+2).
const MACRO_CAST_PHASE_OPCODE = 0xb505;
const MACRO_CAST_CLOSE = 2;
const MACRO_CAST_REFUSED = 2;
const MACRO_CAST_CLOSE_BYTES = 6;
const MACRO_CAST_OPEN_TOKEN_OFFSET = 10;
const MACRO_EFFECT_ATTACH_OPCODE = 0xb419;
const MACRO_CAST_CLOSE_TOKEN_OFFSET = 2;
const ITEM_NOTICE_CATEGORY = 1;
const ITEM_INTERACTION_REFUSAL = 0x35;
// 6CB5C0 prints {1, 0x34} (UIIT_MSG_STRGERR_STORAGE_OPERATION_BLOCKED)
// when an Item Mall purchase is confirmed while the interface is busy.
const MALL_PURCHASE_BLOCKED = 0x34;
// 6FCD50's skill-use notices: category 4, code 0x11 refuses a targetless press
// of a target-required skill, code 0x21 refuses a rider.
const SKILL_NOTICE_CATEGORY = 4;
const SKILL_NO_TARGET_REFUSAL = 0x11;
const SKILL_RIDING_REFUSAL = 0x21;
// The guild notices' category; 0x1F refuses a ban of the master or oneself.
const GUILD_NOTICE_CATEGORY = 0x10;
const GUILD_BAN_REFUSED = 0x1f;
// Server 0x3011 (529D6D), the victim's death kind; CPSMission 74FE50 here.
const DEATH_NOTICE = 0x37ce;
// 777E84: the 0x3122 channel that tells the local player's battle state.
const BATTLE_STATE_CHANNEL = 8;
// 75B8D0: the transport bag's trade level [u8].
const OP_TRADE_STAR_COUNT = 0x352d;
// 6FD0AA / 6FD6CE -> 877230 sets *(pDeadreckon + 0x48) = 0x1F4 (500 ms) right
// after sending a ground-targeted 0x72CD; 878410 ticks it down and 8782D0 /
// 877D80 / 877540 / 8777B0 refuse to send any movement packet until it expires.
const GROUND_SKILL_MOVE_SUPPRESS_MS = 500;
// Port-only, not native: after a Magic POP summon flower consumes a ground
// click and sends 0x75BD, drop any follow-up ground-move within this window so
// a rapid double-click does not walk onto the flower before the player sees it.
const SUMMON_FLOWER_DOUBLE_CLICK_MS = 500;
// Port-only, not native: the player's own inventory, warehouse and
// companion bag commands, each of which ends a sort in progress
// (inventory-sort-run.ts).
const INVENTORY_SORT_CANCELLERS: readonly GameplayCommand["kind"][] = [
	"inventory-move",
	"avatar-move",
	"job-gear-move",
	"magic-cube-push",
	"magic-cube-pop",
	"item-use",
	"item-drop",
	"gold-drop",
	"shop-open",
	"shop-buy",
	"shop-sell",
	"shop-buyback",
	"storage-move",
	"storage-take-all",
	"cos-inventory-move",
	"cos-transfer",
	"cos-drop",
	"cos-shop-buy",
	"cos-shop-sell"
];

/*
================
ordersRide

692CB0's rider arm: every attack at a monster or a pet, from the world, a
quickslot or the Action window, is the ridden companion's order. The server
refuses a rider's own swing without a word. Port-only: a siege engine takes
its orders against structures too.
================
*/
function ordersRide( target: EntityState, local: EntityState | undefined, engine: boolean ): boolean {
	return !!local?.mountedOn &&
		(target.kind === "monster" || target.kind === "cos" || (engine && target.kind === "structure"));
}
/*
================
skillPressAnswer

What a frame says about the local player's newest skill press. B2CD is the
local interface's command count: kind 1 (arm) admits the press, count 2
queues it. B245 refuses it ([2, code]) or opens a cast; only a cast of the
local caster (+6) answers a press. Monster and peer casts nearby, and the
B2CD releases of earlier commands, answer nothing: timing the round trip
by them made it short.
================
*/
function skillPressAnswer( frame: WireFrame, localGid: number ): "answered" | "queued" | null {
	const p = frame.payload;
	if ( frame.opcode === ACTION_STATE_OPCODE ) {
		if ( p[0] !== ACTION_STATE_ARM ) return null;
		return p[1] === QUEUED_COMMANDS ? "queued" : "answered";
	}
	if ( frame.opcode !== SKILL_CAST_RESULT_OPCODE || !localGid ) return null;
	if ( p[0] !== 1 ) return "answered";
	if ( p.length < 10 ) return null;
	return ((p[6]! | p[7]! << 8 | p[8]! << 16 | p[9]! << 24) >>> 0) === localGid ? "answered" : null;
}

// Port-only (#3907): the Auto-Hunt tick resends an unanswered request at
// most once a second.
const MACRO_HUNT_RETRY_MS = 1000;
type MacroEnergyUse =
	| { readonly kind: "charge"; readonly row: CountJobRow; }
	| { readonly kind: "scroll"; readonly slot: number; };
// Radius Auto Hunt has no authoritative aggro-end event. Age confirmed hits
// out so a visible monster that leashed cannot keep its attacker priority.
const MACRO_HUNT_THREAT_MS = 15_000;
// Position requests truncate to whole units on each axis.
const MACRO_HUNT_CENTER_TOLERANCE = 2;
// TID4 of the six v1.150 ranged basic-attack weapons (weaponrange_test.go).
const MACRO_HUNT_RANGED_WEAPON_KINDS = new Set( [ 6, 12, 14, 15, 11, 10 ] );
// Round-to-nearest X/Z can move the wire point outward by sqrt(2)/2 units.
const MACRO_HUNT_STANDOFF_INSET = 1;
// The Myopia bit is public, but its source-specific 0xB7 reach cut is not.
const MYOPIA_ABNORMAL = 0x0400;

// 006de280 (v1.696): the hunt combat step re-arms its basic-attack
// fallback 0xbb8 ms after firing, not on the port's 1 s retry.
const MACRO_HUNT_BASIC_ATTACK_REARM_MS = 0xbb8;

/*
================
createGameplay

Compose gameplay owners at the worker boundary. Commands and packets commit
synchronously before take publishes one coherent frame snapshot.
================
*/
export function createGameplay(
	send: ( frame: WireFrame ) => void,
	play: ( handle: import("@/engine/foundation/ui/sound-catalog").UiSoundHandle, at: number ) => void = () => {},
	publishFeedback: (
		event:
			| import("@/engine/contracts/orb").VisualFeedback
			| import("@/engine/contracts/effective-hp").CombatPresentationEvent
			| import("@/engine/contracts/movement-diagnostic").MovementDiagnostic
	) => void = () => {},
	readEntity: ( gid: number ) => import("@/engine/contracts/world").EntityState | undefined = () => undefined,
	playItem: ( cue: import("@/engine/contracts/audio").ItemSoundRequest, at: number ) => void = () => {},
	// Port-only (#3907): Auto-Hunt's nearest-monster / pickup scanners.
	listMonsters: () => readonly import("@/engine/contracts/world").EntityState[] = () => [],
	listGroundItems: () => readonly import("@/engine/contracts/world").EntityState[] = () => []
) {
	let entryVitals: Partial<
		Pick<import("@/engine/contracts/gameplay").VitalState, "hp" | "mp" | "maxHp" | "maxMp" | "abnormal">
	> = {};
	let partyMatching = emptyPartyMatching();
	// The native window's two facts the foundation state does not
	// carry. The auto-match chain still living is a session fact
	// (75EBD0's caller decides its prints by it). The filled-party
	// latch is not: the native byte (data_cea6e0) is a process global
	// the roster watcher sets (634DC9) and only the delete answer
	// clears, so it survives world entry and exit until that answer
	// spends it.
	let partyMatchAutoSession = false;
	let partyMatchFullLatch = false;
	// Whether the listing stood over a full party at the watcher's
	// last look: the delete fires on the fill, once (634D30); while
	// the fill stands no second delete is composed.
	let partyMatchFullStanding = false;
	// The shard's configured level cap, published at world entry (#1749);
	// the native cap until a bootstrap says otherwise.
	let levelCap = NATIVE_LEVEL_CAP;
	let equipmentSets: readonly EquipmentSet[] = [];
	let gmItems = gmItemReferences( {} );
	// Port-only: the compact catalogues a GM's console helper filters. Built
	// only for a GM entry; ordinary characters never pay for the list. The
	// snapshot repeats them until the UI acknowledges receipt.
	let gmCatalog: GmCatalog | null = null, gmCatalogPending = false;
	// The server's port-only storage auto-stack rule (storageAutoStack).
	let storageAutoStack = false;
	// The server's port-only item-link limit (SRO_CHAT_ITEM_LINKS); 0 is off.
	let chatItemLinks = 0;
	const fleet = createFleet();
	let waitress: GameplayState["waitress"], paidTurn = -1;
	let hall: GameplayState["darts"];
	let passenger = false, reportAt = 0, reported = "";
	let crossing: number | undefined, crossDue = 0;
	let innPath: Pose[] = [], innDue = 0;
	let berth: number | undefined, dockSerial = 0, pendingDock = 0;
	function requestDock( serial: number ) {
		const frame = plankReport( localGid, serial );
		frame.payload[4] = 0xe2;
		send( frame );
	}
	function cancelDock() {
		if ( (pendingDock || berth) && localGid ) requestDock( 0 );
		pendingDock = 0;
		berth = undefined;
	}

	let sitAt: Pose | undefined;
	let boatOwned = false;
	let boat: 1 | 2 | undefined; // Entry owns the rental and its local deck.
	let deck: ReturnType<typeof createDeck> | undefined;
	let lastSteer = -Infinity;
	// The shard's client tuning from the world-entry bootstrap (ui-tuning.ts).
	let uiTuning: UiTuning = defaultUiTuning();
	// The server's port-only Bandit Den countdown rule (fastDenReturn).
	let fastDenReturn = false;
	// The server's port-only trade-scale rule (tradeTiers).
	let tradeTiers = false;
	// The server's port-only consignment market (consignment).
	let consignment = false;
	// The server's port-only Main Menu entries (SRO_MAIN_MENU, #4962).
	let mainMenu = false;
	// Port-only, custom: the shard runs the ranked duel queue
	// (SRO_PVP_QUEUE), named in the world-entry blob.
	let pvpQueue = false;
	// The server's port-only job-suit armour rule (jobSuitHidesArmor).
	let jobSuitHidesArmor = false;
	// The server's port-only Moonlit Ash thief suit rule (moonlitThiefSuit).
	let moonlitThiefSuit = false;
	// The server's later-native (v1.696) Fellow riding rule
	// (SRO_FELLOW_RIDING, #4796): a band-3 Fellow may be ridden.
	let fellowRiding = false;
	// The server's later-native (v1.696) Fellow loadout rule
	// (SRO_FELLOW_LOADOUT, #4797): the loadout is asked for and offered.
	let fellowLoadoutRule = false;
	// The server's port-only attack-pet expansion switch (SRO_ATTACK_PET_EXPANSION).
	let attackPetExpansion = false;
	// The server's later-native (v1.696) Alchemy box rule
	// (SRO_ALCHEMY_BOX, #3915): the tabbed window and its catalyst slot.
	let alchemyBox = false;
	// The shard runs the port-only Alexandria area (SRO_ALEXANDRIA): the M
	// window may use the published wider overview and town pages.
	let alexandria = false;
	let raisedGoldCaps = false; // Port-only SRO_RAISED_GOLD_CAPS: the raised stall and warehouse caps.
	let wideTradeGold = false; // Port-only SRO_WIDE_TRADE_GOLD: trade gold past the u32 range (#4264).
	// Port-only SRO_RAISED_GOLD_CAPS: the shard's chosen warehouse deposit cap, when published.
	let publishedStorageGoldDepositLimit: number | undefined;
	let inventorySortRule = false; // Port-only SRO_INVENTORY_SORT: the containers' sort button.
	let storageTakeAllRule = false; // Port-only SRO_STORAGE_TAKE_ALL: the warehouse Withdraw/Deposit All buttons.
	let shipwreckFrom90Rule = false; // Port-only SRO_SHIPWRECK_FROM_90: the 91-100 Shipwreck Hole band prints from 90.
	let activityHonorRule = false; // Port-only SRO_ACTIVITY_HONOR: the buy confirm lists each currency.
	let shardHelp: readonly string[] = [];
	let jobWarGuideRule = false; // Port-only SRO_JOB_WAR: the H guide lists the Job War articles.
	let v1696SocialRule = false; // Port-only SRO_V1696_SOCIAL: the v1.696 social actions answer.
	// Optional Reverse Return destinations advertised at character login.
	let reverseDestinations: Pick<GameplayState, "reverseMapPoints" | "reverseReturnParty"> = {};
	let warnings = [ false, false ];
	let options = initialGameOptions();
	let eligibility = { gm: false, pcRoomEvent: false };
	// Port-only (staff-roster.ts): the staff roster, and this character's
	// capability bits; 0x3FCC flips eligibility.gm live.
	let staffRoster: readonly StaffRosterEntry[] = [], staffCapabilities = 0;
	// The 0x3FCD roster as sent and the 0x3FD3 names with the glow off;
	// staffRoster is the two merged (staff-roster.ts withNameplates).
	let staffRosterSent: readonly StaffRosterEntry[] = [], staffNameplatesOff: readonly string[] = [];
	let autoPotionInputBlocked = false;
	let autoPotion = autoPotionBootstrap( {} );
	let potionFacts: AutoPotionFacts = { alive: false, hp: 0, mp: 0, maxHp: 0, maxMp: 0, abnormal: 0 };
	// When a vital last carried the server's MP figure to this client: a
	// cast received after it has spent MP that figure predates (#4745 —
	// predictQueuedCast charges such a spend as still in flight).
	let mpObservedAtMs = -Infinity;
	const potionTimers: [AutoPotionTimer, AutoPotionTimer, AutoPotionTimer] = [
		emptyAutoPotionTimer(),
		emptyAutoPotionTimer(),
		emptyAutoPotionTimer()
	];
	const guideSummons = new Map<number, number>();
	let guide: GameplayState["guide"];
	let bubbleGuide: GameplayState["bubbleGuide"];
	let academy: GameplayState["academy"];
	let pkStatus: GameplayState["pkStatus"];
	let selectionDecal: GameplayState["selectionDecal"] = null;
	// The bootstrap's unlimited-item ids (beta starter kit); empty without one.
	let unlimitedItems: readonly number[] = [];
	// Port-only diagnostics: the bag slots each inventory answer changed.
	let inventoryJournal: readonly number[] = [];
	// The bag the journal last saw: its rows (inventory.bag(), a new array
	// after every change) and their signatures; null rows before an entry.
	let journalRows: readonly import("@/engine/contracts/gameplay").InventoryItem[] | null = null,
		journalBag: ReadonlyMap<number, string> = new Map(),
		journalClock = 0;
	let soundClock = 0;
	// 877230: *(pDeadreckon + 0x48) deadline suppressing ground/angle movement
	// packets for 500 ms after a ground-targeted skill press sends 0x72CD.
	let groundSkillMoveSuppressUntil = 0;
	// When the server walks a knocked-down local player again.
	let downUntil = 0;
	// groundWalkRefusal() was null at the last step (published, #1440).
	let walkPredictable = false;
	// The last step's refusal was a holding gate (cast, suppress): a click
	// now is held and walks at release, not refused (published, #1570, so
	// the mover can record the click's aim for adoption).
	let walkHeld = false;
	// pickupPredictableNow() held at the last step (published, #1567).
	let pickupPredictable = false;
	const feedback = createFeedback();
	// Port-only diagnostics (#3508): the speed frames, effects and mount the
	// client applied, for a bug report (speed-journal.ts).
	const speedJournal = createSpeedJournal(), cosJournal = cosJournalRows.createCosJournal();
	const pickup = createPickup();
	const repeatPress = createRepeatPress();
	const actionSession = createActionSession();
	const cosPickup = createCosPickup();
	// Port-only, not native (SRO_INVENTORY_SORT): the container sort a
	// window's sort button starts.
	const inventorySort = createInventorySortRun();
	// Port-only, custom (SRO_STORAGE_TAKE_ALL): the warehouse direction a
	// Withdraw All / Deposit All button starts.
	const storageTakeAll = createStorageTakeAllRun();
	const petBagRun = createPetBagRun();
	// One pace for every bulk action: they share the server's budget.
	const bulkPace = createBulkRequestPace();
	const training = createTraining( send );
	// The held skill press, the newest denial and the round-trip estimate
	// (skill-queue.ts).
	const skillPress = createSkillPressQueue<GameplayCommand & { kind: "skill"; }>();
	const movement = createMovement( send, publishFeedback ),
		inventory = createInventory( send, handle => play( handle, soundClock ), cue => playItem( cue, soundClock ) ),
		combat = createCombat(
			readEntity,
			publishFeedback,
			() => skillPress.oneWayMs(),
			row => speedJournal.effect( row )
		),
		targeting = createTargeting( send, readEntity ),
		moveReservation = createMoveReservation(),
		betaMap = createBetaPlayerMap(),
		// Job war (port-only, not native): the Behemoth's map marker.
		jobWarMap = createBetaPlayerMap( OP_JOB_WAR_MAP ),
		caravanStars = createCaravanStars(),
		contributorTitles = createContributorTitles(),
		sroMacro = createSroMacro(),
		tradeProgress = createTradeProgress(),
		caravanHire = createCaravanHire(),
		serverEvent = createServerEvent(),
		serverMission = createServerMission(),
		uniqueRank = createUniqueDamageRank(),
		jobHonor = createJobHonor(),
		attendance = createAttendance(),
		jobHonorTiers = createJobHonorTiers(),
		styria = createStyria(),
		battleArena = createBattleArena(),
		collectionBook = createCollectionBook(),
		uniqueStatus = createUniqueStatus(),
		uniqueHistory = createUniqueHistory(),
		templeReputation = createTempleReputation(),
		dynamicRanking = createDynamicRanking(),
		crafting = createCrafting(),
		pvpDuel = createPvpDuel(),
		titleWindow = createTitleWindow( () => localGid || undefined ),
		achievementWindow = createAchievementWindow(),
		mostWanted = createMostWanted(),
		hwanLevel = createHwanLevel(),
		berserkLooks = createBerserkLooks(),
		fireworks = createFireworks(),
		reverseUserPoint = createReverseUserPoint(),
		// The wolf tree's worn gear resolves through the bag's references.
		petTraining = createPetTraining( ( ref, slot, magic ) => inventory.petGearItem( ref, slot, magic ) );
	let fellowLoadout: FellowLoadout | undefined;
	/*
================
sendFrame
================
	*/
	// The arrow keys' walk and turn (#1574).
	// Port-only (#3255): the attendance rewards' names and icons come from
	// the bag's reference tables (the server publishes every reward's
	// reference while SRO_ATTENDANCE is on).
	const attendanceReferences = {
		byCodename: ( codename: string ) => inventory.referenceByCodename( codename ),
		version: () => inventory.referenceVersion()
	};
	const arrowKeys = createArrowKeys( frame => sendFrame( frame ) );
	/*
	================
	arrowGate

	The arrow keys' gate (arrow-keys.ts ArrowGate): the ground click's own,
	where a cast's hold ([player+0x644] bit 2, action state 2) is told
	apart: its press cancels the cast and waits held (0x693190, #1589).
	================
	*/
	function arrowGate( now: number, local: EntityState | undefined ): ArrowGate {
		const refusal = groundWalkRefusal( now, local );
		if ( refusal === null ) return "open";
		return refusal === "cast" ? "cast" : "closed";
	}
	/*
	================
	arrowMover

	What the arrow keys move: the movement owner, or for a rider the ridden
	vehicle's commands (0x85E000).
	================
	*/
	function arrowMover( local: EntityState | undefined ): ArrowKeyMover {
		const vehicle = local?.mountedOn || undefined;
		return {
			pose: () => movement.state().pose ?? null,
			walkingDirection: () => {
				const state = movement.state();
				return state.moving && state.directionWalk !== undefined;
			},
			direct: ( heading, now ) => movement.direct( heading, now, vehicle ),
			steer: ( heading, now ) => movement.steer( heading, now ),
			stop: now => movement.stopDirection( now ),
			// 0x693190: 0x67D140 holds the request back with two or more
			// commands queued.
			cancelCast: () => {
				if ( actionSession.queued() >= 2 ) return false;
				sendFrame( targetActionCancel() );
				actionSession.sentCancellation();
				return true;
			},
			vehicle: () => vehicle
		};
	}
	function sendFrame( frame: WireFrame ): WireFrame {
		send( frame );
		pickup.sent( frame );
		if ( frame.opcode === TARGET_INTERACT_OPCODE && frame.payload[0] === 1 ) {
			moveReservation.clear();
			// sendSkillPress names the skill right after.
			skillPress.commandSent();
		}
		return frame;
	}
	// Off from a bootstrap until the world is ready (0x3012): the loading
	// screen, where native runs no game loop. The server discards requests
	// sent then (hubHandler), so a request a received packet triggers on its
	// own waits here and leaves on the first tick after loading.
	let live = false;
	let deferredSends: { frame: WireFrame; tracked: boolean; }[] = [];
	/*
================
sendWhenLive

A request no command asked for: sent now in the world, held while loading.
tracked routes it through sendFrame's pickup and press bookkeeping.
================
	*/
	function sendWhenLive( frame: WireFrame, tracked = false ) {
		if ( !live ) {
			deferredSends.push( { frame, tracked } );
			return;
		}
		if ( tracked ) sendFrame( frame );
		else send( frame );
	}
	/*
================
sendAmmoReloadPreference

Declares the Experimental smallest-stack reload row (#4527, port-only)
to the server: one byte on the control lane, 1 for the smallest
matching bag stack, 0 for the native lowest bag slot. The server
answers nothing and reads the choice per shot, so a toggle under a
live world takes effect on the next reload. Held until the world is
ready like every request of its kind.
================
	*/
	function sendAmmoReloadPreference() {
		sendWhenLive( {
			opcode: AMMO_RELOAD_CONTROL,
			payload: Uint8Array.of( ammoReloadSmallest ? 1 : 0 )
		} );
	}
	/*
================
sendSkillPress

A skill press leaves: its answer times the round trip. When the server will
start the cast as the press arrives (prediction "cast": the server admits the press,
pressAdmitted, with no target or one within the skill's reach), its cooldown
stands in from then until that answer. A press
the server first walks the caster for starts nothing on arrival: a stand-in
there showed a cooldown that vanished when it lapsed mid-run and came back
when the cast finally started.
================
	*/
	function sendSkillPress(
		frame: WireFrame,
		skillId: number,
		now: number,
		prediction: "cast" | "approach" | null,
		target = 0
	): WireFrame {
		const oneWay = skillPress.oneWayMs();
		sendFrame( frame );
		repeatPress.clear();
		skillPress.sent( now, skillId, target || undefined );
		if ( prediction === "cast" ) {
			combat.pressed( skillId, now + oneWay, now + 4 * oneWay + SKILL_ANSWER_SLACK_MS, now );
		} // The HUD shows it as next while the server runs the caster there.
		else if ( prediction === "approach" ) skillPress.approach( skillId, target, now );
		return frame;
	}
	/*
================
pressAdmitted

Whether the server will admit the local caster's press (press-admission.ts).
The native press animates only on the server's answer (6FCD50), so a press
it refuses or may refuse predicts neither its cast nor its cooldown: either
would play and snap back (BUG-066 stun, a wrong weapon). The press is still
sent. A cost whose vital inputs are unknown waits for the server's answer.
================
	*/
	function pressAdmitted(
		metadata: SkillMetadata | undefined,
		local: EntityState | undefined,
		press: "ordinary" | "instant" | { readonly queuedMp: number; } = "ordinary"
	): boolean {
		if ( !metadata || !local ) return false;
		// TargetActionSkill refuses every mounted press and consumes a seated
		// press by standing up. Neither starts a skill or a run toward a target.
		if ( local.mountedOn || local.movementMode === MOVEMENT_SEATED ) return false;
		if ( !potionFacts.maxMp && metadata.mpPercent ) return false;
		const admission = pressAdmission( {
			// Instant coatings take the server's separate activity lane; the
			// server, not the ordinary press predictor, owns their replacement.
			admit: press === "instant" && metadata.admit ? { ...metadata.admit, replace: undefined } : metadata.admit,
			needsFooting: metadata.needsFooting,
			mpCost: skillMpCost( metadata, potionFacts.maxMp )
		}, {
			abnormal: combat.state().vitals.find( v => v.gid === localGid )?.abnormal ?? 0,
			hp: potionFacts.hp,
			maxHp: potionFacts.maxHp,
			// MP the server has spent but no vital has shown yet counts as
			// spent (#4745): the queued cast starts after the blocking one.
			mp: potionFacts.mp - (typeof press === "object" ? press.queuedMp : 0),
			maxMp: potionFacts.maxMp,
			body: local.appearanceState?.[2] ?? 0,
			mounted: !!local.mountedOn,
			seated: local.movementMode === MOVEMENT_SEATED,
			equipped: inventory.state().inventory,
			fortressRole: guildSelf( social )?.role,
			// 59D870 reads the effects on the caster and its running cast.
			effects: combat.state().attachedEffects.filter( effect => effect.gid === localGid ).map( effect =>
				effectReplacement( catalog.find( row => row.id === effect.skill ) )
			),
			// Only a confirmed queue has checked the closing casts below.
			casting: typeof press !== "object" &&
				combat.state().casts.some( cast => cast.caster === localGid && cast.cancelledAtMs === undefined )
		} );
		return admission.kind === "admit";
	}
	/*
================
withinReach

Whether target stands within the skill's authored range of the caster's
pose. The server's reach adds both bodies, so within it the server never
walks the caster first. A skill whose reach is the weapon's has no authored
range: unknown, so not within.
================
	*/
	function withinReach( metadata: SkillMetadata | undefined, target: EntityState ): boolean {
		const pose = movement.state().pose;
		if ( !pose || !metadata?.range ) return false;
		if ( !sameCoordinateSpace( target.regionId, pose.regionId ) ) return false;
		return planarDistance( pose, target ) <= metadata.range;
	}
	/*
================
skillRunUpGoal

Port-only, not native; on by default (owner 2026-10-25), and the
Experimental window's Predicted run-up row turns it off. Where an admitted
press on a target beyond reach walks the caster before its cast. The
native press (6FCD50) reads no range: it sends the command and the
server's movement acknowledgement walks the caster into reach (58D8F0),
one round trip after the press, which never jumps. The prediction starts
the walk at the press instead and stops it where the server casts: combat
spacing's admission radius (combat-spacing.ts), both bodies plus the
reach, so the cast's settle finds the caster already standing there and
nothing pulls back. While the snapshot carries no body radius for the
caster or the target, the goal keeps the authored-range aim and its
margin. A row that asks for a caster range parameter returns no goal at
all (its reach can outgrow every aim computed here). The server's own
walk is adopted when it arrives. Only from rest, on foot, alive, with no
cast in flight, and within one region.
================
	*/
	function skillRunUpGoal(
		metadata: SkillMetadata | undefined,
		target: EntityState,
		local: EntityState | undefined,
		now: number
	): import("@/engine/contracts/gameplay").Pose | null {
		const walking = movement.state(), pose = walking.pose;
		if (
			!predictedRunUp || !metadata?.range || !pose || walking.moving || !local || local.mountedOn ||
			local.appearanceState?.[0] === 2 || localCastHolds( now ) || target.regionId !== pose.regionId ||
			target.kind === "monster" && target.appearanceState?.[0] === 2
		) return null;
		// A row that asks for a caster range parameter starts no prediction:
		// the server adds the caster's value to the reach, so its boundary
		// can sit beyond every aim the client can compute from the authored
		// range - the spacing stop and the margin aim alike - and any walk
		// aimed short of it is overrun exactly as before. The press stays
		// server-led, as natively. (A reach cut only shortens the server's
		// boundary, so it cannot cause an overrun and needs no gate.)
		if ( metadata.rangeBonus ) return null;
		const dx = target.x - pose.x, dz = target.z - pose.z, distance = Math.hypot( dx, dz );
		const casterRadius = refBodyRadius( local.kind, bodyRadii.get( local.refObjId ), 0 );
		const targetRadius = refBodyRadius( target.kind, bodyRadii.get( target.refObjId ), target.rarity ?? 0 );
		const admission = casterRadius === undefined || targetRadius === undefined ?
			undefined :
			combatAdmissionRadius( casterRadius, targetRadius, metadata.range );
		if ( admission !== undefined ) {
			if ( distance <= admission ) return null;
			const stop = combatStopPoint( pose.x, pose.z, target.x, target.z, admission );
			return { regionId: pose.regionId, x: stop.x, y: target.y, z: stop.z, angle: pose.angle };
		}
		if ( distance <= metadata.range + SKILL_RUN_UP_MARGIN ) return null;
		const walk = (distance - metadata.range) / distance;
		return {
			regionId: pose.regionId,
			x: pose.x + dx * walk,
			y: target.y,
			z: pose.z + dz * walk,
			angle: pose.angle
		};
	}
	/*
================
basicAttackRow

The basic-attack row the server resolves this click to: the first learned
row marked a pinned base attack whose weapon kinds admit the equipped
weapon, the same scan resolveBasicAttack makes over the character's
skills. Undefined while no learned row matches - the server then refuses
or transforms the attack, and the click stays server-led.
================
	*/
	function basicAttackRow(): SkillMetadata | undefined {
		const kind = equippedWeaponKind( inventory.state().inventory );
		const names = ( row: SkillMetadata | undefined ): boolean => {
			if ( !row?.basicAttack || !row.admit ) return false;
			const [first, second] = row.admit.weaponKinds;
			return first === 0xff && second === 0xff || first === kind || second === kind;
		};
		for ( const id of bindings.skills ) {
			const row = catalog.find( candidate => candidate.id === id );
			if ( names( row ) ) return row;
		}
		// Port-only, custom: a character can hold no skills at all (every one
		// removed), and then no binding names the weapon's basic attack. The
		// catalogue still carries that row, so admit the swing by the equipped
		// weapon's kind instead of withholding every ranged attack.
		if ( !kind ) return undefined;
		const authored = catalog.find( row =>
			row.basicAttack && row.admit &&
			(row.admit.weaponKinds[0] === kind || row.admit.weaponKinds[1] === kind)
		);
		if ( authored ) return authored;
		return catalog.find( row =>
			row.basicAttack && row.admit && row.admit.weaponKinds[0] === 0xff &&
			row.admit.weaponKinds[1] === 0xff
		);
	}
	/*
================
rangeUpActive

Whether a range-up effect stands on the local player: its buff feeds the
attack-range keeper, which then replaces the weapon's range for every
basic attack (skillActionReach) by an amount the client cannot compute.
The chase proves its reach only while none stands.
================
	*/
	function rangeUpActive(): boolean {
		return combat.state().attachedEffects.some( effect =>
			effect.gid === localGid && catalog.find( row => row.id === effect.skill )?.rangeUp
		);
	}
	/*
================
equippedReach

The reach the server allows the local player's basic attack: the equipped
weapon's published action range, or the bare-hand reach with no weapon
equipped. A weapon row that carries no range resolves nothing - the server
may be fighting with data the client does not hold, and the click stays
server-led.
================
	*/
	function equippedReach(): number | undefined {
		const row = inventory.state().inventory.find( item => item.slot === WEAPON_SOCKET );
		if ( !row ) return UNARMED_REACH;
		const reach = row.tooltip?.fields.actionRange23c;
		return typeof reach === "number" && Number.isFinite( reach ) && reach >= 0 ? reach : undefined;
	}
	/*
================
chaseAttack

Port-only, not native; the Predicted run-up row (predictedRunUp, on by
default) is its switch. Where an attack click's chase begins, and whether
the click is prediction-owned (true) or settles as it does today (false).
The native click sends the command and the server walks the player to the
target, one round trip after the click; the prediction starts that walk at
the click instead, aimed at combat spacing's admission boundary, and the
server's own walk is adopted when it arrives. Only where the spacing fully
resolves (both bodies and the weapon's reach); anything else stays
server-led exactly as today. A click while a chase is already predicted
re-aims the leg at the new target, as the server's follow switches; a
click on a target already inside the spacing settles the leg here, where
the server attacks in place.

The reach is claimed only where the client can prove it equals the
server's (skillActionReach): the resolved basic row's authored range when
it carries one, else the weapon's published range. A basic row that asks
for a caster range parameter, one carrying range-up of its own, or any
range-up effect standing on the caster lets the server cast from beyond
every aim computed here, so those clicks start no chase - the same
discipline as the run-up's rangeBonus gate. (A reach cut, Myopia, only
shortens the server's boundary: the adoption glides forward, never back.)
================
	*/
	function chaseAttack(
		target: EntityState,
		local: EntityState | undefined,
		now: number
	): boolean {
		const pose = movement.state().pose;
		if (
			!predictedRunUp || !pose || !local || local.mountedOn ||
			local.appearanceState?.[0] === 2 || target.regionId !== pose.regionId ||
			target.kind === "monster" && target.appearanceState?.[0] === 2
		) return false;
		const open = movement.approachPredictedSince() !== undefined;
		if ( !open && (movement.state().moving || localCastHolds( now )) ) return false;
		const basic = basicAttackRow();
		if ( !basic || basic.rangeBonus || basic.rangeUp || rangeUpActive() ) return false;
		const reach = basic.range ?? equippedReach();
		if ( reach === undefined ) return false;
		const casterRadius = refBodyRadius( local.kind, bodyRadii.get( local.refObjId ), 0 );
		const targetRadius = refBodyRadius( target.kind, bodyRadii.get( target.refObjId ), target.rarity ?? 0 );
		const admission = casterRadius === undefined || targetRadius === undefined ?
			undefined :
			combatAdmissionRadius( casterRadius, targetRadius, reach );
		if ( admission === undefined ) return false;
		if ( planarDistance( pose, target ) <= admission ) {
			if ( !open ) return false;
			movement.settlePrediction( now );
			chase = undefined;
			return true;
		}
		const stop = combatStopPoint( pose.x, pose.z, target.x, target.z, admission );
		const goal: import("@/engine/contracts/gameplay").Pose = {
			regionId: pose.regionId,
			x: stop.x,
			y: target.y,
			z: stop.z,
			angle: pose.angle
		};
		if ( open ? !movement.retargetPrediction( goal, now ) : !movement.predictApproach( goal, now, true ) ) {
			return false;
		}
		chase = { gid: target.gid, admission, stopX: stop.x, stopZ: stop.z };
		return true;
	}
	/*
================
predictCast

Start the press's cast animation now when the server will all but surely
start the cast at once (cast-prediction.ts): an action skill, a living
caster standing on foot (a walk the server leads goes on until the server's
stop: an action there would slide) with no cast in flight, and no target or
a living one within the skill's authored range (the server's reach adds
both bodies to it). The caster turns to the target at once, as the cast
would turn it.
================
	*/
	function predictCast(
		metadata: SkillMetadata | undefined,
		target: EntityState | undefined,
		local: EntityState | undefined,
		now: number
	) {
		const walking = movement.state(), pose = walking.pose;
		if (
			!metadata?.actionMs || !pressAdmitted( metadata, local ) || !pose || walking.moving || !local ||
			local.mountedOn ||
			local.appearanceState?.[0] === 2 || localCastHolds( now ) || combat.predicting() ||
			combat.guidedActive( localGid, now )
		) return;
		// The native press animates only on the server's answer (6FCD50), so
		// a target the row may not admit (an NPC, a player in town, the caster
		// for an enemy skill) predicts nothing: it would animate and snap back.
		if ( target && !skillAdmitsPredictedTarget( metadata, target, localGid ) ) return;
		if ( target && target.gid !== localGid ) {
			if ( target.kind === "monster" && target.appearanceState?.[0] === 2 || !withinReach( metadata, target ) ) {
				return;
			}
			movement.heading( movementHeading( pose, { ...target, angle: target.heading } ) );
		}
		const oneWay = skillPress.oneWayMs();
		combat.predict( metadata.id, target?.gid ?? 0, now, now + 4 * oneWay + SKILL_ANSWER_SLACK_MS );
	}
	/*
================
predictQueuedCast

When a press is confirmed queued on the server (B2CD arm count 2) behind
a timed local cast, begin its windup one one-way latency before the
server's B245 arrives so adoption hands off seamlessly at steady high ping.
Admission charges a blocking cast's MP cost the client has not yet seen
spent (#4745): the server deducts it at the blocking cast's start, and
the queued cast's own check runs against what remains.
================
	*/
	function predictQueuedCast( now: number, local: EntityState | undefined ) {
		if ( !predictedQueuedCast ) return;
		const oneWay = skillPress.oneWayMs();
		if ( oneWay <= 0 ) return;
		const queued = skillPress.serverQueued();
		if ( !queued || queued.predicted ) return;
		if ( combat.predicting() || skillPress.queued() || combat.guidedActive( localGid, now ) ) return;
		const walking = movement.state(), pose = walking.pose;
		if (
			!pose || walking.moving || !local || local.mountedOn ||
			local.movementMode === MOVEMENT_SEATED || local.appearanceState?.[0] === 2
		) return;
		const rate = local.animationRate && local.animationRate < 1 ? local.animationRate : 1;
		const metadata = catalog.find( row => row.id === queued.skill );
		if ( !metadata?.actionMs || metadata.groundTarget ) return;
		const replace = metadata.admit?.replace;
		let hasBlocking = false, unseenMp = 0;
		for ( const c of combat.state().casts ) {
			if ( c.caster !== localGid || c.cancelledAtMs !== undefined ) continue;
			const row = catalog.find( entry => entry.id === c.skill );
			if (
				!row?.actionMs || c.receivedAtMs === undefined || row.holdsCaster ||
				(row.chain && c.cancellationRequestedAtMs === undefined)
			) return;
			const effectiveActionMs = row.actionMs / rate;
			if ( c.receivedAtMs + effectiveActionMs <= queued.sinceMs ) continue;
			if ( now < c.receivedAtMs - oneWay + effectiveActionMs ) return;
			// A closing cast can still add an effect before the queued press.
			// Check it independently of effects already present. Unknown or
			// conflicting states still wait for the server (#4745).
			if ( replace && decideReplacement( replace, [ row.admit?.replace ] ).kind !== "admit" ) return;
			hasBlocking = true;
			// The blocking cast's MP left the server's pool at its start; a
			// vital carrying MP since then already shows the spend (#4745).
			if ( c.receivedAtMs > mpObservedAtMs ) unseenMp += skillMpCost( row, potionFacts.maxMp );
		}
		if ( !hasBlocking ) return;
		if ( !pressAdmitted( metadata, local, { queuedMp: unseenMp } ) ) return;
		if ( skillCooldown( combat.state().skillCooldowns, metadata, now ) ) return;
		if ( metadata.targetRequired && queued.target === undefined ) return;
		const target = queued.target !== undefined ? readEntity( queued.target ) : undefined;
		if ( queued.target !== undefined ) {
			if ( !target || !skillAdmitsPredictedTarget( metadata, target, localGid ) ) return;
			if (
				target.gid !== localGid &&
				((target.kind === "monster" && target.appearanceState?.[0] === 2) || !withinReach( metadata, target ))
			) return;
		}
		skillPress.markServerQueuedPredicted();
		if ( target && target.gid !== localGid ) {
			movement.heading( movementHeading( pose, { ...target, angle: target.heading } ) );
		}
		combat.predict( metadata.id, target?.gid ?? 0, now, now + 4 * oneWay + SKILL_ANSWER_SLACK_MS, oneWay );
		dirty = true;
	}
	/*
================
interactionBlocked

CGInterface_IsInteractionBlocked (67D090). Its last test is CIFDelayInfo
+0x36C, which StartDelay (6B14E0) raises only for delay kinds 1, 3 and 4.
Of the rows ported, the repair kit's kind-4 row raises it; the return
scroll's kind-0 row does not.
================
	*/
	function interactionBlocked() {
		return npcConversation.interactionLocked() || inventory.interactionWindowOpen() ||
			returnScroll?.skillId !== undefined;
	}
	/*
================
endNpcInteraction

Closes whatever NPC service is open and releases the NPC, which ends the
interaction lock on both sides.
================
	*/
	function endNpcInteraction( now: number ): WireFrame | null {
		const frame = targeting.releaseService( now ) ?? targeting.release( now );
		npcConversation.clear();
		storageTakeAll.cancel();
		storage.close();
		return frame;
	}
	/*
	================
	frozen

	85C590 freeze leaves action state 9, which disables navigation. Sleep and
	stun do not. The mask is the same word 0x36C7 and 0x33A6 write.
	================
	*/
	function frozen(): boolean {
		return ((combat.state().vitals.find( v => v.gid === localGid )?.abnormal ?? 0) & 1) !== 0;
	}
	/*
	================
	movementDropped

	Port-only, not native: sleep, root, petrify and stun leave navigation
	open on the native client (only freeze's action state 9 closes it), so
	it sends the click, and the server's move handler drops it (action
	PlayerMovementBlocked). The native client walks only on the server's
	answer and shows nothing. This client predicts walks and its server
	answers every command, refusals included: a predicted walk snapped
	back, and a refused one still started the walking gait. A ground or
	arrow walk is therefore not sent at all, as while frozen (the outcome
	is the server's), and any other walk (an NPC approach, a run-up) is
	sent unpredicted (movement.holdPrediction). A knocked-down player is
	held the same way: the server keeps its pickup or attack command and
	walks once it stands (holdApproach).
	================
	*/
	function movementDropped( now: number ): boolean {
		if ( now < downUntil ) return true;
		return ((combat.state().vitals.find( v => v.gid === localGid )?.abnormal ?? 0) & MOVEMENT_DROPPED_ABNORMAL) !==
			0;
	}
	/*
	================
	trackKnockdown

	A knockdown starts the local player's hold on the ground, timed as the
	server times it; a knockback ends one, as the server's replaces it.
	================
	*/
	function trackKnockdown( command: import("@/engine/contracts/gameplay").CastDisplacement, now: number ): void {
		if ( command.kind === KNOCKBACK_IMPACT ) downUntil = 0;
		if ( command.kind !== KNOCKDOWN_IMPACT ) return;
		const skill = combat.state().casts.find( cast => cast.token === command.token )?.skill;
		downUntil = now + knockdownHoldMs( skill === undefined ? 0 : motionWindows.get( skill )?.actionMs );
	}
	/*
	================
	castLocked

	The local player's cast holds a world click until its action window ends
	(the click is reserved, not walked).
	================
	*/
	function castLocked( now: number ): boolean {
		return castMotion.locked(
			combat.state().casts,
			localGid,
			now,
			!actionSession.released(),
			castMotionEnds.running
		);
	}
	/*
	================
	groundWalkRefusal

	Why a ground click now would not start a walk at once, or null when it
	would. command() asks these same predicates for a ground click, in its own
	order around its side effects; the published walkPredictable is this
	answer, so the main-thread mover (#1440) predicts only a click the worker
	walks. A rider's click walks the mount (CCharactor_GetActiveMoverEntity
	0x85E000) only while the ridden COS is the live active one, as command()
	requires (#1566).
	================
	*/
	function groundWalkRefusal( now: number, local: EntityState | undefined ): string | null {
		if ( protocol !== 1 ) return "protocol";
		if ( !local ) return "absent";
		if ( local.appearanceState?.[0] === 2 ) return "dead";
		if ( combat.guidedActive( localGid, now ) ) return "guided";
		// Seated outranks the suppress window: the native handler stands
		// before any goal is stored, so a seated click is never the held
		// kind the mover records (#1570).
		if ( local.movementMode === MOVEMENT_SEATED ) return "seated";
		if ( now < groundSkillMoveSuppressUntil ) return "suppressed";
		if ( teleportMode === 1 ) return "teleport";
		if ( interactionBlocked() || inventory.tradePinned() ) return "blocked";
		if ( frozen() ) return "frozen";
		if ( movementDropped( now ) ) return "dropped";
		if ( castLocked( now ) ) return "cast";
		if ( local.mountedOn && (!activeCos || activeCos.gid !== local.mountedOn || activeCos.dead) ) return "mounted";
		return null;
	}
	/*
	================
	removeSiegePreviews

	Disarms the siege manual and takes its previews down.
	================
	*/
	function removeSiegePreviews(): void {
		for ( const gid of siegePlacement.disarm() ) worldReferences.removePreview?.( gid );
	}
	/*
	================
	armSiegeManual

5608B0 for a siege manual: the local judgement's refusal is shown as its
self-dispatched 0xB5BD answer would be (item notice category 1); otherwise
the previews stand and the bag row arms. Nothing is sent until a preview
is clicked (siegePick).
	================
	*/
	function armSiegeManual( slot: number, plan: SiegeManualPlan ): null {
		removeSiegePreviews();
		dirty = true;
		const row = inventory.state().inventory.find( item => item.slot === slot );
		const placed = "refusal" in plan || !row ?
			[] :
			plan.sites.filter( site =>
				worldReferences.placePreview?.( siegePreviewGid( site.zone ), site.refObjId, site )
			);
		if ( "refusal" in plan || !placed.length ) {
			// INFERENCE: a site whose structure this session does not know
			// stands no preview, as if out of range.
			const code = "refusal" in plan ? plan.refusal : SIEGE_REFUSAL_OUT_OF_RANGE;
			const notice = constantNativeNotice( ITEM_NOTICE_CATEGORY, code );
			if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
			return null;
		}
		siegePlacement.arm( slot, row!.refObjId, plan.fortress, placed );
		return null;
	}
	/*
	================
	siegePick

A click on a standing preview: 696F8A sends the armed manual's use with
its {fortress, zone} and the previews go. Undefined when gid is no preview.
	================
	*/
	function siegePick( gid: number, now: number ): WireFrame | null | undefined {
		const pick = siegePlacement.pick( gid ), armed = siegePlacement.armed();
		if ( !pick || !armed ) return undefined;
		// An inventory transaction in flight is not an error: the previews
		// wait and the next click sends.
		if ( inventory.state().inventoryPending ) return null;
		removeSiegePreviews();
		dirty = true;
		const row = inventory.state().inventory.find( item => item.slot === armed.slot );
		if ( row?.refObjId !== armed.refObjId ) return null;
		return inventory.use( pick.slot, now, { records: [ ...cosRecords.values() ], siegeTarget: pick } );
	}
	/*
================
showSiegeGroundRefusal

A fortress ground item's local refusal, shown as its self-dispatched
0xB5BD answer would be (item notice category 1).
================
	*/
	function showSiegeGroundRefusal( code: number ): void {
		const notice = constantNativeNotice( ITEM_NOTICE_CATEGORY, code );
		if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
	}
	/*
================
armSiegeGround

560C66 / 560A72 for a fortress tablet or guard scroll: the local
judgement's refusal is shown as its self-dispatched 0xB5BD answer would
be (item notice category 1); otherwise the bag row arms and the next
ground click places it. Nothing is sent. Arming takes the previews and
any other ground placement down, as any other item use does.
================
	*/
	function armSiegeGround( slot: number, plan: SiegeGroundPlan ): null {
		removeSiegePreviews();
		siegeGroundPlacement.disarm();
		summonFlowerPlacement = null;
		dirty = true;
		if ( "refusal" in plan ) {
			showSiegeGroundRefusal( plan.refusal );
			return null;
		}
		const row = inventory.state().inventory.find( item => item.slot === slot );
		if ( !row ) return null;
		siegeGroundPlacement.arm( { slot, refObjId: row.refObjId, fortress: plan.fortress, range: plan.range } );
		return null;
	}
	/*
================
siegeGroundArmPublished

The armed ground item's bag row, as the main thread needs it to route
the next world click to the placement.
================
	*/
	function siegeGroundArmPublished(): GameplayState["siegeGroundPlacement"] {
		const arm = siegeGroundPlacement.armed();
		return arm ? { slot: arm.slot, refObjId: arm.refObjId } : null;
	}
	/*
================
reconcileSiegeGround

The worker's arm is valid only while its exact row (slot, reference and
ground-item type word) still stands in the bag and the player lives.
Reports whether the arm was dropped, so the caller can mark the
published state dirty.
================
	*/
	function reconcileSiegeGround(): boolean {
		const arm = siegeGroundPlacement.armed();
		if ( !arm ) return false;
		// Death drops the arm: a dead player's next click is the corpse
		// dialog, never a placement.
		const local = localGid ? readEntity( localGid ) : undefined;
		if ( local && local.appearanceState?.[0] === 2 ) {
			siegeGroundPlacement.disarm();
			return true;
		}
		const row = inventory.state().inventory.find( item => item.slot === arm.slot );
		if ( row && row.refObjId === arm.refObjId && siegeGroundKind( row.typeFlags ) ) return false;
		siegeGroundPlacement.disarm();
		return true;
	}
	/*
	================
	reconcileSummonFlower

	The worker's arm is valid only while its exact row (slot, reference and
	flower type word) still stands in the bag. Reports whether the arm was
	dropped, so the caller can mark the published state dirty.
	================
	*/
	function reconcileSummonFlower(): boolean {
		if ( !summonFlowerPlacement ) return false;
		// Death drops the arm: a dead player's next click is the corpse
		// dialog, never a placement.
		const local = localGid ? readEntity( localGid ) : undefined;
		if ( local && local.appearanceState?.[0] === 2 ) {
			summonFlowerPlacement = null;
			return true;
		}
		const row = inventory.state().inventory.find( item => item.slot === summonFlowerPlacement!.slot );
		if (
			row && row.refObjId === summonFlowerPlacement.refObjId && isSummonFlower( row.typeFlags )
		) return false;
		summonFlowerPlacement = null;
		return true;
	}
	/*
	================
	holdGroundClick

Resolves a ground click at click time and holds it in the move
reservation until every gate that held it clears (step's release): its
ray belongs to the camera at click time, and the destination marker
appears when the player clicks. A direction pick holds the raw command,
re-resolved at release from wherever the player then stands.
	================
	*/
	function holdGroundClick( command: GameplayCommand ): void {
		if ( command.kind !== "move" && command.kind !== "ground-move" ) return;
		let held: GroundCommand = command;
		let decalPose = command.kind === "move" ? { ...command.destination } : null;
		if ( command.kind === "ground-move" ) {
			const state = movement.state();
			if ( !state.pose ) return;
			const action = worldPointAction( state.pose, movement.pick( command.query ), command.query, false );
			if ( action.kind === "none" ) return;
			if ( action.kind === "walk-to" ) {
				held = { kind: "move", destination: action.destination };
				decalPose = { ...action.destination };
			}
		}
		// The release replays the click through StartGroundMove's NPC test
		// (878600); one it refuses now holds nothing and draws no marker.
		if ( held.kind === "move" && npcRefusesWalk( held.destination, worldReferences.npcs() ) ) return;
		moveReservation.hold( held );
		selectionDecal = decalPose ? { kind: "ground", pose: decalPose } : null;
		dirty = true;
	}
	/*
================
linkedChatItem

Port-only (SRO_CHAT_ITEM_LINKS): the item a chat link names, read where the
server reads it (action chatitemlinks.go) - the bag and worn gear, the
costume slots, the open warehouse, the pet bag. Undefined when it is not
there, so the line goes out without that link.
================
	*/
	function linkedChatItem( ref: ChatLinkRef ) {
		const state = inventory.state();
		switch ( ref.source ) {
			case CHAT_LINK_SOURCE.inventory:
				return state.inventory.find( item => item.slot === ref.slot );
			case CHAT_LINK_SOURCE.avatar:
				return state.avatarInventory?.find( item => item.slot === ref.slot );
			case CHAT_LINK_SOURCE.storage:
				return presentedStorage()?.items.find( item => item.slot === ref.slot );
			case CHAT_LINK_SOURCE.pet:
				// The link names its pet (ref.pet): read that COS
				// record's bag, the server's CompanionByGID read. A
				// pet ref naming no pet reads nothing, as there.
				return ref.pet === undefined ?
					undefined :
					cosRecords.get( ref.pet )?.inventory?.find( item => item.slot === ref.slot );
		}
		return undefined;
	}
	/*
================
presentedStorage

The open storage room with its rows named and drawn like the bag's.
================
	*/
	function presentedStorage() {
		const room = storage.state();
		return room && { ...room, items: inventory.presented( room.items ) };
	}
	/*
================
presentedForge

The forge rows with their names, icons and stack limits, rebuilt only when
the bootstrap or the references change.
================
	*/
	function presentedForge() {
		const rows = fortress.forge ?? [];
		if ( rows !== forgeSource ) {
			forgeSource = rows;
			forgePresented = rows.map( row => ({
				...row,
				...inventory.reference( row.refObjId ),
				maxStack: cosItemCaps.get( row.refObjId ),
				item: inventory.referenceItem( row.refObjId, 1 )
			}) );
		}
		return forgePresented;
	}
	/*
================
cancelActionForMovement

Cancel continuation before waiting on presentation. Otherwise a new basic
attack can arrive in the same batch as the previous close and starve the walk.
================
	*/
	function cancelActionForMovement( clearQueue = false ) {
		// A ground click also drops a skill press held for its cooldown, and
		// the run-up to a pressed skill's target.
		repeatPress.clear();
		if ( skillPress.cancel() ) dirty = true;
		if ( skillPress.approachEnded() ) dirty = true;
		const cancel = actionSession.cancelForMovement( clearQueue );
		if ( !cancel ) return;
		sendFrame( cancel );
		actionSession.sentCancellation();
	}
	const cosItemRefs = new Map<number, number>(), cosItemCaps = new Map<number, number>();
	const cosRefs = new Map<number, number>(),
		cosRecords = new Map<number, import("@/engine/contracts/gameplay").CosRecord>();
	// Each ref row's body radius (the bootstrap's bodyRadius): the spacing a
	// predicted run-up stops at (combat-spacing.ts).
	const bodyRadii = new Map<number, number>();
	// Each owned attack pet's assist target (+0xAB2C, pet-assist.ts).
	let petAssists: ReadonlyMap<number, number> = new Map();
	// Each halted pet's assist countdown deadline (+0xAB30, pet-assist.ts);
	// no entry while no countdown runs.
	let petAssistCountdowns: ReadonlyMap<number, number> = new Map();
	let uniqueRefs = uniqueReferences( {} );
	let gmReplies: readonly (GmReply & { sequence: number; })[] = [];
	let gmSequence = 0;
	// The client-local GM waypoints (gm-local-commands.ts): the native
	// list lives on the client for its whole run, so no reset clears it.
	let gmWaypoints: readonly GmWaypoint[] = [];
	// CICPlayer +0x4F6: the transport bag's trade level, set only by 0x352D
	// (75B8D0, cos-trade-info.ts).
	let tradeStars = 0;
	let noticeSequence = 0;
	let notices: readonly SystemNotice[] = [];
	// The flag-war event state (flagwar.ts owns the wire): the mission
	// timer's end on the world clock, the flag carrier, and whether the
	// last 0x7753 toggle was a sign-up (the join answer's text reads it).
	let flagWarTimerEndsAt = 0, flagWarCarrierGid = 0, flagWarRequest = 0;
	// Port-only (#1689): a name-change scroll use stays in flight until
	// its 0xB5BD answer arrives; that answer's refusal bytes then read as
	// the scroll's own lines. The native error mapper keeps no text at
	// those codes and must stay exact for every other use, so the
	// translation lives here, keyed on the flight, not in the mapper.
	let renameUseInFlight = false;
	// Later-native (#3903): a reverse return party/user/enroll use in
	// flight, by its choice (reverse-user-point.ts). Its 0xB5BD answer's
	// refusal bytes read as the later client's own lines, and an enroll's
	// success as "Location has been set."; keyed on the flight like the
	// rename's, for the same reason.
	let reverseFlight = 0;
	// Port-only, not native (#4136, #3541): the level band of the gate
	// link whose 0x7495 request is still unanswered, noted by the world
	// core as the request goes out (noteGateTravel). The 0xB495 answer
	// reads it (the level refusal names it) and retires it, whatever it
	// says, so a later walk-in refusal never inherits a stale band.
	let gateTravelMinLevel = 0, gateTravelMaxLevel = 0;
	// A crest register upload (#2282) stays in flight until the upload
	// lane answers; a second confirmed register is held while one is
	// outstanding. The success box is the 0xB5BD answer's business, not
	// this flight's, exactly as a delete's box is.
	let crestUploadInFlight = false;
	// Port-only: a weapon switch scroll's use is in flight (weapon-switch.ts).
	let weaponSwitchUseInFlight = false;
	// Port-only: a race switch scroll's use is in flight, by kind (race-switch.ts).
	let raceSwitchUseInFlight: RaceSwitchKind | null = null;
	// The v1.188 Collection Book (#4898): the slot of a confirmed talisman
	// use, until its 0xB5BD answer arrives. The answer's success prints the
	// book's RECORD_FINISH line and the already-registered refusal (the low
	// byte of the native 0x1818, finding section 2) prints RECORD_ERR; the
	// v1.150 notice table is silent at both, so the text lives here keyed on
	// the flight, as the rename scroll's does.
	let collectionBookUseInFlight: number | null = null;
	// Port-only, not native: the bag row of a Magic POP summon flower
	// waiting for its ground click (summon-flower placement mode). This is
	// the one owner of the arm; it is published in the gameplay state so
	// the main thread can draw the cursor and route the click. A background
	// command (navigation, a tick) never cancels it; only the placement, the
	// explicit cancel, another item use, or the row leaving or changing does.
	let summonFlowerPlacement: GameplayState["summonFlowerPlacement"] = null;
	// Port-only, not native: timestamp of the last summon-flower 0x75BD send so
	// rapid follow-up ground-moves within SUMMON_FLOWER_DOUBLE_CLICK_MS drop
	// instead of walking.
	let summonFlowerSentAtMs: number | null = null;
	// A siege manual's armed bag row and its standing previews (siege-manual.ts).
	const siegePlacement = createSiegePlacement();
	// A fortress tablet's or guard scroll's armed bag row, waiting for its
	// ground click (siege-tablet.ts).
	const siegeGroundPlacement = createSiegeGroundPlacement();
	let flagWarTeam: number | null = null;
	let progression: Progression = { masteries: [] };
	const skillGroups = new Map<number, { group: number; level: number; }>();
	let fortress = fortressBootstrap( {} ), musicMode = 0;
	// presentedForge's cache: the bootstrap rows it last named.
	let forgeSource: readonly FortressForgeItem[] | undefined, forgePresented: readonly FortressForgeItem[] = [];
	let fortressApplication: (FortressApplication & { readonly sequence: number; }) | null = null;
	// The fortress the last tax query answered for: 665730 names it in the
	// rate change message.
	let taxFortress: number | null = null;
	// CIFActionTabPanel +0x390: when the fortress portal may be used again.
	let fortressPortalUntilMs = 0;
	let social = emptySocial();
	// The social lane's skipped cosmetic steps until the world drains them
	// (takeDegradations); bounded so an undrained owner cannot grow it.
	const socialDegradations: Degradation[] = [];
	// Damaged frames dropped by the appliers until the world drains them
	// (takeDegradations); bounded so an undrained owner cannot grow it.
	const frameDegradations: Degradation[] = [];
	// The world catalog's lookups, bound by the composition root (core).
	let worldReferences: WorldReferences = {
		country: () => undefined,
		playerModels: () => [],
		item: () => undefined,
		monster: () => undefined,
		npcs: () => []
	};
	// The session's catalog is fixed; one list per country keeps the
	// published state's identity stable.
	let playerModels: { readonly country: number; readonly models: readonly PlayerModel[]; } | null = null;
	// The local player's job guild membership (job-guild.ts).
	let job: LocalJob = noJob();
	// The job rank lists 0xB37E answered this session (job-guild.ts).
	let jobRanks: JobRanks = { lists: [], opened: null };
	// The week's outcome the guild NPC told this session (job-guild.ts).
	let jobOutcome: JobOutcome | null = null;
	// The last alias the server called free (job-guild.ts aliasChecked). Its
	// count never resets, so the UI's high-water mark survives a relog.
	let jobAliasChecked: { readonly alias: string; readonly sequence: number; } | null = null, jobAliasChecks = 0;
	/*
	================
	localPlayerModels
	================
	*/
	function localPlayerModels(): readonly PlayerModel[] {
		if ( localCountry === undefined ) return [];
		if ( playerModels?.country !== localCountry || !playerModels.models.length ) {
			playerModels = { country: localCountry, models: worldReferences.playerModels( localCountry ) };
		}
		return playerModels.models;
	}
	/*
	================
	localPlayerSex

	The local player's sex selector (+0x1AC of its model reference): the
	wearer value 789C60's gender leg compares an item's ReqGender
	against. Unknown until the local actor and its model are known.
	================
	*/
	function localPlayerSex(): number | undefined {
		const local = readEntity( localGid );
		if ( !local ) return undefined;
		return localPlayerModels().find( model => model.refObjId === local.refObjId )?.sex;
	}
	let bindings = skillBindings( {} );
	// Port-only (SRO_NASRUN, #4384): the worn Spirit's lent skills, cast
	// as if learned (spirit-skills.ts).
	let spiritSkills: number[] = [];
	// Port-only (SRO_NASRUN, #5933): the shard runs the Spirit feature
	// (the bootstrap named spiritSkills, even empty), so the avatar tab
	// lays out the fifth socket whether or not a Spirit is worn.
	let spiritSocket = false;
	const castableSkill = ( id: number ) =>
		bindings.skills.includes( id ) || spiritSkills.includes( id ) || inventory.lendsSkill( id );
	let catalog: readonly SkillMetadata[] = [];
	// The local cast's action-state-2 window (CIDecoSkill 8E0A23 / 877240).
	const castMotion = createCastMotionLock();
	// Each cast's motion end, reported by the character presentation (cast-motion-end.ts).
	const castMotionEnds = createCastMotionEnds();
	let motionWindows = new Map<number, SkillMetadata>();
	const bindingRepairs = new Map<number, import("@/engine/foundation/gameplay/quickslots").QuickSlot>();
	/*
================
flushBindingRepairs

Inventory has already committed. Retain repaired references if transport
fails; retry persistence without restoring stale slot occupancy.
================
	*/
	function flushBindingRepairs() {
		for ( const [slot, row] of bindingRepairs ) {
			try {
				send( quickSlotPacket( row ) );
			} catch {
				return;
			}
			bindingRepairs.delete( slot );
		}
	}
	/*
================
refreshMacroSkills

Port-only (#3907): moves the Auto-Skills lists off a rank the character
no longer knows onto its learned successor (currentMacroSkills) and
saves the change, as the hotbar's upgrade swap saves its slots. Runs
after an upgrade and when the server sends the settings, so a list
saved before an upgrade repairs itself. A skill save already in flight
(the player's own edit) is left alone: the repair would replace its
pending copy, and the next settings replay repairs what it commits.
================
	*/
	function refreshMacroSkills() {
		const live = sroMacro.view();
		if ( !live || sroMacro.saving( MACRO_SKILL ) ) return;
		const next = currentMacroSkills( live, bindings.skills, skillGroups );
		if ( next === live ) return;
		const frame = sroMacro.saveFrame( MACRO_SKILL, next );
		if ( frame ) sendWhenLive( frame );
	}
	let worldClock: GameplayState["worldClock"];
	// CGInterface+0x640: the death kind the 0x37CE notice carries (74FE50 ->
	// 67B2E0). The death box labels its first button from it; every death
	// sends a fresh one, so a revival leaves it alone, as natively.
	let rebirthMode = 0;
	let environment = entryEnvironment( {} ).state;
	let cosError: string | null = null;
	// The skill a predicted run-up was pressed for (skillRunUpGoal), and
	// whether the Experimental row predicts run-ups at all.
	let runUpSkill = 0, predictedRunUp = false;
	// The target a predicted attack chase (chaseAttack) was clicked for, the
	// admission radius it walks to, and the stop it last aimed at; undefined
	// while no chase prediction is open. The step re-aims it as the target
	// moves and clears it when the prediction closes.
	let chase: { gid: number; admission: number; stopX: number; stopZ: number; } | undefined;
	// The Experimental "Job kill notices" row: on unless the window turns it
	// off (experimentalGameplay).
	let jobKillNotices = true;
	// The Experimental "Drop & plus notices" row, on the same terms.
	let dropPlusNotices = true;
	// The Experimental "Item break notices" row, on the same terms.
	let breakNotices = true;
	// Port-only (Experimental "Christmas carols"): carols while the
	// Christmas event group is on (eventMusicMode).
	let christmasCarols = false;
	// The Experimental "Highlight event notices" row (#2727): while on, a
	// shard event notice queues with the event colour; off is the native
	// beige line.
	let highlightEventNotices = true;
	// The Experimental "Homing projectiles" row: off by default so projectiles
	// fly to their launch-captured endpoint as natively.
	let homingProjectiles = false;
	// The Experimental "Quest marker colours" row (on by default); false
	// until the window's slice arrives, which keeps the native scrolls.
	let questMarkerColors = false;
	// The Experimental pickup-pet item filter's kind mask (#841,
	// experimentalGameplay); undefined while the row is off, which leaves
	// the native pickup loop untouched.
	let petPickupKinds: number | undefined;
	let petGearFilterRule: import("@/engine/foundation/gameplay/pet-gear-filter").PetGearFilter | undefined;
	// The Experimental smallest-stack reload row (#4527, port-only): off
	// is the native lowest-bag-slot reload; the server holds the choice
	// (sendAmmoReloadPreference), declared at every worldReady while on
	// and whenever the row changes under a live world.
	let ammoReloadSmallest = false;
	// The Experimental "Start queued skills early" row (#4740, port-only):
	// off is the native start of a queued skill on its 0xB245.
	let predictedQueuedCast = false;
	// Port-only (#3907): the Experimental "SRO Macro" row, and the macro
	// auto-potion's row order (checkMacroPotion), auto-skill cursors
	// (checkMacroSkill), and auto-hunt start clock (checkMacroHunt).
	let sroMacroEnabled = false, unifiedPotionRecovery = false;
	let enableAfterPotionSave = false;
	let macroVigor: import("@/engine/foundation/gameplay/sro-macro-vigor").MacroVigorBook | undefined;
	let macroPotionQueue = emptyMacroPotionQueue( true );
	let inBattle = false;
	let combatPetRecoveryUntilMs = 0;
	let macroSkillLoop = emptyMacroSkillLoop();
	// Port-only, custom. Serialize Warlock DoT presses through the server's
	// cast close, after every recipient attachment has been published.
	let macroDotLimit = false;
	let macroDotFlight: { skill: number; gid: number; token?: number; armed?: boolean; } | undefined;
	// GameWorld has one back slot. A newer object action would replace it.
	let macroQueuedAttack: { skill: number; gid: number; atMs: number; armed: boolean; } | undefined;
	// The Auto-Skills attacks the server refused since the last cast opened.
	const macroRefusedAttacks = new Set<number>();
	// Inventory owns the outstanding move. Attribute its response to the
	// macro entry that sent it (0 is the return to the attack loadout).
	let macroSwapPending: number | undefined;
	const macroSwapRetries = new Map<number, number>();
	// Port-only (#4697): per skill, the worn loadout (the refObjIds on the
	// weapon and shield sockets) at the moment the Auto-Skills swap went
	// out for it. A swap the server refuses never changes the bag, and the
	// pick's rewind would send it again every 2000 ms forever: the buff
	// pass never finishes, the attack step never runs, and the hunt stands
	// idle at its monster. While the loadout still reads the same, that
	// same swap (the same bag slot) is not sent again; a landed swap, a
	// manual re-equip, or the entry's own cast clears the wait. A rebound
	// Weapon/Shield bind names another bag slot, so its swap still goes out.
	let macroSwapWaits = new Map<
		number,
		{
			readonly weapon: number | undefined;
			readonly shield: number | undefined;
			readonly source: number;
			readonly ref: number | undefined;
		}
	>();
	let macroHuntStartedAtMs = 0;
	let macroStayInCenter = false;
	let macroEmptyAttackSwing = false;
	let partyRevive = partyReviveGuard();
	const petSkills = macroPetSkills();
	// Undefined Berserk mode leaves the later-native byte 2 in charge.
	const macroHuntPolicy = {
		partyRevive: false,
		petSkills: false,
		berserk: undefined as HuntBerserkMode | undefined,
		priority: undefined as HuntMonsterPriority | undefined,
		munition: false
	};
	// Port-only, custom (owner 2026-12-12): the Macro always casts its
	// configured imbue at the start of an attack; it is the Macro's standard
	// behaviour, not a switch. Manual selection and attacks never take it.
	// Keep missing replies bounded without counting admission as attachment.
	const MACRO_COATING_OPEN_MS = 600;
	const macroCoating = {
		target: 0,
		tried: new Set<number>(),
		parked: new Set<number>(),
		pending: undefined as { skill: number; target: number; until: number; opened: boolean; } | undefined
	};
	// B341 refuses; success spends the gauge in 30B3. Until one arrives,
	// custom Auto Hunt will not repeat a Berserk request. Manual presses
	// and the native Hunt mode keep their existing command admission.
	let berserkPending = false;
	const macroHuntArea = {
		center: undefined as Pose | undefined,
		engagedGid: undefined as number | undefined,
		attackers: new Map<number, number>(),
		returning: false,
		searchIndex: 0,
		retryWalkAt: 0,
		retryEnergyAt: 0,
		returnGoal: undefined as Pose | undefined
	};
	// The last Auto-Hunt request and when it went out: one request per
	// MACRO_HUNT_RETRY_MS, so a step the server has not answered yet
	// (rebirth, berserk, pickup, select, hunt OFF) is not resent each tick.
	let macroHuntLastAction = "";
	let macroHuntLastActionAtMs = 0;
	let approach: InteractionApproachState = { phase: "idle" };
	let returnScroll: ReturnScrollCast | undefined, teleportMode = 0;
	const cosSelection = createCosSelection();
	let activeCos: GameplayState["activeCos"], cosResult: GameplayState["cosResult"];
	// The last presented shop with its live transport (liveShopTransport),
	// kept so an unchanged shop keeps its identity between frames.
	type PresentedShop = NonNullable<ReturnType<typeof inventory.state>["shop"]>;
	let liveShopCache: { source: PresentedShop; gid: number | undefined; shop: PresentedShop; } | undefined;
	/*
	================
	liveShop

	The shop as the view shows it: a specialty page follows the transport
	that is out now (band 2, COS_CLASS_TRANSPORT), not the one the shop
	answer named.
	================
	*/
	function liveShop( source: PresentedShop ): PresentedShop {
		const record = activeCos ? cosRecords.get( activeCos.gid ) : undefined;
		const gid = record && record.band === 2 && !activeCos!.dead ? record.gid : undefined;
		if ( liveShopCache?.source !== source || liveShopCache.gid !== gid ) {
			liveShopCache = { source, gid, shop: liveShopTransport( source, gid ) };
		}
		return liveShopCache.shop;
	}
	// 6E6150 keys a kind-3 row by its item id, so distinct items stack.
	let cosWindows: readonly CosItemWindow[] = [];
	const cosItemRefs2 = new Map<number, CosItemWindowReference>();
	// Kind-4 board rows of the EXP/SP scroll jobs (param-job.ts).
	const paramJobs = createParamJobs();
	const countJobs = createCountJobs();
	let abnormalRecords: readonly AbnormalRecord[] = [];
	let abnormalMask = 0;
	const chat = createChat( send, body => inventory.noticeItem( body ), ref => linkedChatItem( ref ) ),
		quests = createQuests( send ),
		friends = createFriends( send ),
		letters = createLetters( send );
	const npcConversation = createNpcConversation( send );
	// The NPC warehouse (storage-room.ts).
	const storage = createStorageRoom( send );
	let previousLockedQuestNotice = "";
	/*
================
checkAutomaticPotion

All automatic attempts enter the same inventory transaction and category
reuse gate as manual activation. Recovery completion is server-owned.
================
	*/
	function checkAutomaticPotion( kind: 0 | 1 | 2, now: number, event: "vitals" | "timer" ) {
		// An item use opens an inventory transaction with a deadline: none
		// starts on the loading screen. The server pushes vitals at game-ready,
		// which re-evaluates every channel once the world is live.
		const macro = sroMacro.view();
		if ( !live || (unifiedPotionRecovery && macro && macroAvailable( macro, MACRO_POTION )) ) return;
		const result = checkAutoPotionTimer( potionTimers[kind], {
			kind,
			settings: autoPotion,
			facts: potionFacts,
			now,
			event
		} );
		potionTimers[kind] = result.timer;
		if ( !result.use || autoPotionInputBlocked ) return;
		const entry = autoPotionEntry( [ autoPotion.hp, autoPotion.mp, autoPotion.cure ][kind]! );
		const binding = bindings.quickSlots.find( row => row.slot === entry.slot );
		const slot = binding ? autoPotionItemSlot( binding, inventory.state().inventory ) : null;
		// 561D50 checks the NPC interaction latch (69F870 includes storage),
		// visible stall/exchange windows and the open Item Mall; 6961B0 skips
		// CIFDelayInfo +0x36C for consumable bands 1 and 2 (696282..69628C).
		// The retry timer itself stays armed.
		if ( slot === null ) return;
		useAutomaticItem( slot, now );
	}
	/*
================
useAutomaticItem

The use gates every automatic item attempt shares (the v1.150 auto-potion
and the port-only SRO Macro): interaction refusals, the category cooldown,
the use target and one open inventory transaction. True when the use
request went out. Neither native loop latches on a return-scroll or Bandit
Den scroll cast: in v1.150 (70C300 -> 572770 -> 561D50 -> 6961B0),
561E44..561FE7 refuses [2, 0x35] only for stall, exchange, active NPC
interaction and Item Mall (561DF0/561E26 only cancels +0x7D4 delay actions
3/4 before continuing), 696282..69628C skips CIFDelayInfo +0x36C for
consumable bands 1 and 2, and kind-0 return delays never raise +0x36C
(75632B -> 6B14E0); in v1.696 (6910D0 -> 6931B0 -> 692E00 -> 803DC0), the
macro executor likewise tests no cast state (#5176).

Port-only, not native: an open Item Mall does not stop automatic use. The
original's refusal left a player who read the mall in the field without
potions. A purchase does not wait for the use either (inventory mallBusy).
================
	*/
	function useAutomaticItem(
		slot: number,
		now: number,
		quiet = false,
		override?: CosItemUseContext
	): boolean {
		// 561E57..561E6B tests the visible stall control, including the owner
		// editing a closed stall and a visitor. Naming and network are separate windows.
		const stallVisible = inventory.stallPhase() === "owner" || inventory.stallPhase() === "visitor";
		// 69B040 reads the active interaction latch, not retained shop data.
		// The catalog survives close/release/despawn so the same merchant can reopen.
		const conversation = npcConversation.state();
		const shopActive = conversation.phase !== "closed" &&
			conversation.gid === targeting.state().target && inventory.state().shop?.npc === conversation.gid;
		if ( stallVisible || shopActive || storage.state() ) {
			const notice = constantNativeNotice( ITEM_NOTICE_CATEGORY, ITEM_INTERACTION_REFUSAL );
			if ( notice && !quiet ) api.notice( notice );
			return false;
		}
		const item = inventory.state().inventory.find( row => row.slot === slot )!;
		if ( itemCooldown( inventory.state().itemCooldowns, item.typeFlags, now ) ) return false;
		const context = override ?? autoPotionTarget(
			item.typeFlags,
			[ ...cosRecords.values() ],
			cosSelection.selected(),
			targeting.state().target ?? 0
		);
		if ( !context ) {
			const notice = autoPotionTargetNotice(
				item.typeFlags,
				[ ...cosRecords.values() ],
				cosSelection.selected()
			);
			if ( notice && !quiet ) api.notice( notice );
			return false;
		}
		if ( inventory.state().inventoryPending ) return false;
		const refusal = inventory.useNotice( slot, context );
		if ( refusal ) {
			if ( !quiet ) api.notice( refusal );
			return false;
		}
		inventory.use( slot, now, context );
		dirty = true;
		return true;
	}
	/*
================
stepInventorySort

Port-only, not native (SRO_INVENTORY_SORT): one tick of a
container sort. Returns true when the sort ended, so the view republishes.
================
	*/
	function stepInventorySort( now: number ): boolean {
		const container = inventorySort.container();
		if ( !container || !bulkPace.due( now ) ) return false;
		const state = inventory.state(), target = inventorySortTarget( container, state );
		const { move, ended } = inventorySort.step( {
			items: target?.items ?? [],
			bag: target?.bag ?? { first: 0, end: 0 },
			pending: state.inventoryPending,
			error: state.error,
			locked: !target || !live || inventory.interactionWindowOpen() || inventory.tradePinned()
		} );
		if ( !move ) return ended;
		bulkPace.sent( now );
		try {
			if ( container === "bag" ) inventory.move( move.source, move.destination, move.quantity, now );
			else if ( container === "storage" ) {
				inventory.storageMove(
					storage.state()!,
					{ type: STORAGE_MOVE_ROOM, ...move, gold: 0 },
					now,
					cosItemCaps
				);
			} else {
				const record = cosRecords.get( inventorySort.gid() )!;
				const item = record.inventory?.find( row => row.slot === move.source );
				// A specialty good stays where it is inside a non-transport
				// companion (the cos-inventory-move command's own refusal);
				// the sort cannot place it.
				if ( item && cosSpecialtyMoveRefused( item.typeFlags, record.band ) ) throw Error( "Specialty good" );
				inventory.cosMove( cosContainerRequest( record, move.source, move.destination, move.quantity ), now );
			}
		} catch {
			// The container refused to compose the request (a slot it no
			// longer holds): nothing was sent, so the sort ends here.
			inventorySort.cancel();
			petBagRun.cancel();
			return true;
		}
		return false;
	}
	/*
================
stepStorageTakeAll

Port-only, custom (SRO_STORAGE_TAKE_ALL): one tick of a warehouse
Withdraw All or Deposit All run. Returns true when the run ended, so
the view republishes.
================
	*/
	function stepStorageTakeAll( now: number ): boolean {
		const direction = storageTakeAll.direction();
		if ( !direction || !bulkPace.due( now ) ) return false;
		const room = presentedStorage(), state = inventory.state();
		const bagFirst = state.equipmentSlotCount ?? 13, bagEnd = state.inventorySlotCount ?? 0;
		const authorized = !!room && room.phase === "open";
		const bagItems = state.inventory.filter( item => item.slot >= bagFirst && item.slot < bagEnd );
		const sourceItems = !authorized ? [] : direction === "withdraw" ? room!.items : bagItems;
		const { move, ended, skipped } = storageTakeAll.step( {
			items: sourceItems,
			pending: state.inventoryPending,
			error: state.error,
			locked: !authorized || !storageTakeAll.matches( room!.npc, !!room!.guild ) || !live ||
				inventory.interactionWindowOpen() || inventory.tradePinned()
		} );
		if ( skipped ) {
			api.notice( {
				key: "",
				text: "Storage: " + skipped + " stack(s) skipped. Check space and item restrictions.",
				nativeType: 5,
				value: 0
			} );
		}
		if ( !move ) return ended;
		bulkPace.sent( now );
		try {
			const item = sourceItems.find( row => row.slot === move.source );
			if ( !item ) throw Error( "Storage take-all slot vanished" );
			const destItems = direction === "withdraw" ? bagItems : room!.items;
			const destStart = direction === "withdraw" ? bagFirst : 0;
			const destEnd = direction === "withdraw" ? bagEnd : room!.capacity;
			const destination = storageQuickDestination( item, destItems, destStart, destEnd, cosItemCaps );
			if ( destination === null ) {
				storageTakeAll.skipSource();
				return true;
			}
			inventory.storageMove(
				storage.state()!,
				{
					type: direction === "withdraw" ? STORAGE_MOVE_WITHDRAW : STORAGE_MOVE_DEPOSIT,
					source: move.source,
					destination,
					quantity: 0,
					gold: 0
				},
				now,
				cosItemCaps
			);
		} catch {
			// The warehouse refused to compose the request (a slot it no
			// longer holds): nothing was sent, so the run ends here.
			storageTakeAll.cancel();
			return true;
		}
		return false;
	}
	/*
================
inventorySortTarget

The rows and slot range a sort of this container reads, or null when the
container is gone: the warehouse closed, or the companion dead, dismissed
or no longer the player's (the cos-inventory-move authority).
================
	*/
	function inventorySortTarget(
		container: InventorySortContainer,
		state: ReturnType<typeof inventory.state>
	): { readonly items: readonly InventoryItem[]; readonly bag: InventorySortBag; } | null {
		if ( container === "bag" ) {
			return {
				items: state.inventory,
				bag: { first: state.equipmentSlotCount ?? 13, end: state.inventorySlotCount ?? 0 }
			};
		}
		if ( container === "storage" ) {
			const room = presentedStorage();
			return room?.phase === "open" ? { items: room.items, bag: { first: 0, end: room.capacity } } : null;
		}
		const record = cosRecords.get( inventorySort.gid() ), entity = record && readEntity( record.gid );
		if (
			!record?.inventory || record.dead || record.hp === 0 || entity?.kind !== "cos" ||
			entity.ownerGid !== localGid || entity.refObjId !== record.refObjId
		) return null;
		return { items: record.inventory.map( inventory.present ), bag: { first: 0, end: record.status } };
	}
	/*
================
stepPetBagRun

Port-only, not native: one tick of a pick-pet bulk transfer or auto-sell
run. Returns true when the run ended, so the view republishes.
================
	*/
	function stepPetBagRun( now: number ): boolean {
		const action = petBagRun.action();
		if ( !action || !bulkPace.due( now ) ) return false;
		const state = inventory.state(), record = cosRecords.get( petBagRun.gid() ) ?? null;
		const entity = record && readEntity( record.gid );
		const validPet = !!record && record.band === PICK_PET_BAND && !!record.inventory && !record.dead &&
			record.hp > 0 && entity?.kind === "cos" && entity.ownerGid === localGid &&
			entity.refObjId === record.refObjId;
		const shopOpen = !!state.shop && !state.shop.error && state.shop.npc === targeting.state().target;
		const locked = !validPet || !live ||
			(action === "sell" ? !shopOpen : inventory.interactionWindowOpen() || inventory.tradePinned());
		const { move, sell, ended } = petBagRun.step( {
			record: validPet ? record : null,
			petItems: validPet ? record.inventory!.map( inventory.present ) : [],
			playerItems: state.inventory,
			slots: { capacity: state.inventorySlotCount ?? 0, equipment: state.equipmentSlotCount ?? 13 },
			caps: cosItemCaps,
			pending: state.inventoryPending,
			error: state.error,
			locked
		} );
		if ( !move && !sell ) return ended;
		bulkPace.sent( now );
		try {
			if ( move ) inventory.transferCos( record!, false, move.source, move.destination, now, cosItemCaps );
			else if ( sell ) inventory.cosTrade( record!, false, sell.slot, sell.quantity, 0, now );
		} catch {
			petBagRun.cancel();
			return true;
		}
		return false;
	}
	/*
================
checkMacroPotion

Port-only, not native (#3907): one tick of the SRO Macro's character and
pet auto-potion (sro-macro-potion.ts) when either SRO Macro or unified T
is enabled and the server accepts Auto-Potion ON. A row uses the first bag
stack of its RefItem ID. Pet revive (row 7) uses Grass with the summoner
slot (006921a0 / 0x803dc0); summon (row 8) uses the summoner alone.
The attempts are quiet: the loop retries every tick, so a standing
refusal would otherwise repeat its notice.
================
	*/
	function checkMacroPotion( now: number ) {
		const settings = sroMacro.view();
		if ( !live || !(sroMacroEnabled || unifiedPotionRecovery) || !settings?.potionOn || autoPotionInputBlocked ) {
			macroPotionQueue = emptyMacroPotionQueue( true );
			return;
		}
		const bag = inventory.state().inventory;
		// 006930a0 asks 00809330 → 00abd630 whether the item's buff is live.
		const activeBuffSkills = combat.state().attachedEffects
			.filter( effect => {
				if ( effect.gid !== localGid ) return false;
				if ( effect.remainingMs === undefined ) return true;
				const elapsed = Math.max( 0, now - (effect.receivedAtMs ?? now) );
				return effect.remainingMs - elapsed > 0;
			} )
			.map( effect => effect.skill );
		const facts = { ...potionFacts, activeBuffSkills };
		const buffSkillId = macroPotionBuffSkillId( settings.potion, bag );
		// COS vitals never carry max HP (0x33A6); the spawn catalog and the
		// pet-training combat profile do (native pet object +0x2c / vtable).
		const training = petTraining.state();
		const petInput = {
			records: [ ...cosRecords.values() ].map( record => {
				const trained = training?.gid === record.gid ? training.stats?.maxHp : undefined;
				const spawned = readEntity( record.gid )?.maxHp;
				return {
					...record,
					maxHp: trained || spawned || 0
				};
			} ),
			selectedGid: cosSelection.selected(),
			vitals: combat.state().vitals,
			bag,
			summonRef: potionSlot( settings.potion, MACRO_ROW_PET_SUMMON ).item
		};
		const pet = macroPetFacts( petInput );
		const petGid = macroPetLiving( petInput.records, petInput.selectedGid );
		// Unified T leaves bands 1 and 2 to transport recovery. Only HP and cure
		// change targets: food, revival and summon still see the original selection.
		const recoveryGid = unifiedPotionRecovery ? macroPetLiving( petInput.records, petGid, true ) : petGid;
		const recoveryPet = recoveryGid && recoveryGid !== petGid ?
			macroPetFacts( { ...petInput, selectedGid: recoveryGid } ) :
			pet;
		const recoverySummonerSlot = now < combatPetRecoveryUntilMs ?
			macroPotionBagSlot( settings.potion, MACRO_ROW_PET_SUMMON, bag ) :
			undefined;
		const recoverySummoner = recoverySummonerSlot === undefined ?
			undefined :
			bag.find( item => item.slot === recoverySummonerSlot );
		const vigor = macroVigor?.[social.localName];
		macroPotionQueue = rearmMacroPotion( macroPotionQueue, now );
		for ( const row of macroPotionQueue.ready ) {
			if ( recoverySummoner && macroCombatPetRecoveryBlocks( row, recoverySummoner.typeFlags ) ) continue;
			const skillId = row === MACRO_ROW_BUFF_ITEM ? buffSkillId : 0;
			const recovery = row === MACRO_ROW_PET_HP || row === MACRO_ROW_PET_CURE;
			if ( recovery && !recoveryGid ) continue;
			if (
				!macroPotionWants(
					settings.potion,
					row,
					facts,
					skillId,
					recovery ? recoveryPet : pet,
					vigor,
					unifiedPotionRecovery
				)
			) {
				continue;
			}
			const slot = macroPotionBagSlot( settings.potion, row, bag, vigor );
			if ( slot === undefined ) continue;
			let used = false;
			if ( row === MACRO_ROW_PET_RESURRECT ) {
				const summonSlot = macroPotionBagSlot( settings.potion, MACRO_ROW_PET_SUMMON, bag );
				if ( summonSlot === undefined ) continue;
				used = useAutomaticItem( slot, now, true, {
					records: [ ...cosRecords.values() ],
					selectedGid: cosSelection.selected(),
					revivalSlot: summonSlot
				} );
			} else if ( recovery || row === MACRO_ROW_PET_HUNGER ) {
				const targetGid = recovery ? recoveryGid : petGid;
				if ( !targetGid ) continue;
				// Aim the pet item at the living pet through its use context,
				// as resurrect does: the pet window's selection is the
				// player's choice, and the macro never moves it.
				const flags = inventory.state().inventory.find( item => item.slot === slot )?.typeFlags;
				const aimed = flags === undefined ?
					null :
					autoPotionTarget( flags, [ ...cosRecords.values() ], targetGid );
				if ( !aimed ) continue;
				used = useAutomaticItem( slot, now, true, aimed );
			} else {
				used = useAutomaticItem( slot, now, true );
			}
			if ( !used ) continue;
			macroPotionQueue = macroPotionFired( macroPotionQueue, row, now, inBattle );
			return;
		}
	}

	let localGid = 0, revision = 0, dirty = false, protocol = 0, localCountry: number | undefined;
	// When the open inventory transaction was first seen pending (step clock).
	let inventorySince: number | undefined;
	/*
================
localCastHolds

The local player's own cast is live (not cancelled) and its action still
runs: the server's attack lock (4AAB40) drops ground commands until it
releases. A persistent cast (a wall, an aura) stays in the cast table for
the object's whole life, but its action ends with the authored action
time (actionMs); counted for its whole life it blocked the predicted cast
and the pickup run-up for minutes. A cast whose action time is unknown
holds until it ends, as before.
================
	*/
	function localCastHolds( now: number ): boolean {
		return combat.state().casts.some( c => {
			if ( c.caster !== localGid || c.cancelledAtMs !== undefined || c.resultOnly ) return false;
			const row = motionWindows.get( c.skill );
			// A wall's cast holds until the wall retires; any other until its
			// last motion stage ends (cast-motion-end.ts), a chain's with the
			// root clip that carries every linked stage.
			if ( row?.holdsCaster ) return true;
			return castMotionEnds.running( c, now, row );
		} );
	}
	/*
================
finishEndedMotions

Retire every cast whose last motion stage ended (8E60C0 -> ExitCastState
-> RequestCancellation): the server sends no close at a normal end.
================
	*/
	function finishEndedMotions( now: number ) {
		const casts = combat.state().casts;
		for ( const due of castMotionEnds.due( casts, now, skill => motionWindows.get( skill ) ) ) {
			combat.finishMotion( due.token, due.atMs );
		}
		castMotionEnds.prune( combat.state().casts );
	}
	/*
================
withMemberCountries

Stamp each party member with its model's country once per party packet,
so the race marks never depend on the member being in view.
================
	*/
	function withMemberCountries<
		T extends { readonly members: readonly import("@/engine/foundation/gameplay/social").PartyMember[]; }
	>( value: T ): T {
		if ( !value.members.some( member => member.country === undefined ) ) return value;
		return {
			...value,
			members: value.members.map( member => {
				const country = member.country ?? worldReferences.country( member.model );
				return country === undefined ? member : { ...member, country };
			} )
		};
	}
	/*
================
pickupPredictableNow

The state half of predictPickupRunUp's gate, shared with the snapshot's
pickupPredictable: a pickup click now would reach the run-up and start
it. The dispatch gates that intercept a pickup first (teleport mode,
seated) and the run-up's own holds (a live cast incl. a held wall or
chain root, any mount, death, a dropped walk) all close it; it differs from the ground
click's gate (groundWalkRefusal) exactly there, so the main-thread
mover predicts a pickup leg only when the worker walks one (#1567).
The item's space and range are per-click and stay with the callers.
================
	*/
	function pickupPredictableNow( now: number, local: EntityState | undefined ): boolean {
		return protocol === 1 && teleportMode !== 1 &&
			local?.movementMode !== MOVEMENT_SEATED && !local?.mountedOn &&
			local?.appearanceState?.[0] !== 2 && !movementDropped( now ) && !localCastHolds( now );
	}
	/*
================
predictPickupRunUp

A pickup beyond reach is a walk the server drives: it answers 0x72CD with
a movement acknowledgement toward the item (grounditem.PlanApproach). Start
that walk now so the click answers at once; the acknowledgement adopts it
and a refusal walks it back (movement.predictApproach).
================
	*/
	function predictPickupRunUp( entity: EntityState, local: EntityState | undefined, now: number ) {
		const pose = movement.state().pose;
		if ( !pose || !pickupPredictableNow( now, local ) ) return;
		if ( !sameCoordinateSpace( entity.regionId, pose.regionId ) ) return;
		if ( planarDistance( pose, entity ) <= PICKUP_EXECUTE_RANGE ) return;
		movement.predictApproach(
			{ regionId: entity.regionId, x: entity.x, y: entity.y, z: entity.z, angle: pose.angle },
			now
		);
	}
	/*
================
selectEntity

Request selection in reach or after approach. A coalesced click has no reply
coming, so retain its menu, dialogue and lock until a new request.
692BC8 skips the same NPC only while its window (+0x6D) is visible; after a
storage action hid it, the click selects again and shows the menu.
================
	*/
	function selectEntity( entity: EntityState, now: number ) {
		const frame = targeting.select( entity.gid, now, entity.kind, {
			fortress: !!entity.teleport?.fortressId,
			reopen: npcConversation.state().phase === "closed" || npcConversation.window().hidden
		} );
		if ( frame ) npcConversation.clear();
		markTarget( entity );
		return frame;
	}
	/*
================
markTarget

The one selection decal (CIODecal) rides entity. A ground click moves it to
the clicked point; an attack or skill at a target brings it back, so the
ring stays under what the player fights and the spent move marker goes.
================
	*/
	function markTarget( entity: EntityState ) {
		selectionDecal = {
			kind: "target",
			gid: entity.gid,
			slot: entity.kind === "monster" || entity.kind === "cos" ?
				3 :
				entity.kind === "player" || entity.kind === "local-player" ?
				2 :
				1
		};
	}
	/*
================
visitStall

0x761F for the stall a player keeps, unless the reader already keeps or
stands at one (the server would refuse it).
================
	*/
	function visitStall( entity: EntityState ) {
		if ( inventory.stallPhase() !== "none" ) return;
		inventory.stallCommand( { kind: "stall-visit", gid: entity.gid } );
		dirty = true;
	}
	/*
================
journalBagChange

The diagnostics journal's one entry point (inventory-journal.ts): the bag
against the last bag it saw, after a frame, a world entry, the tick or a
publication. Every bag writer clears inventory.bag(), so an unchanged array
is an unchanged bag and costs nothing. The 0xB06D, 0xB5BD and 0x3645
answers are journaled even unchanged (a refusal); a world entry before any
bag keeps one marker row, not the whole bag.
================
	*/
	function journalBagChange( atMs: number, opcode: number, payload: Uint8Array ) {
		const rows = inventory.bag(), answer = inventoryJournaled( opcode );
		if ( rows === journalRows && !answer ) return;
		const after = rows === journalRows ? journalBag : inventorySignatures( rows ),
			before = journalRows === null ? after : journalBag;
		journalRows = rows;
		if ( !answer && opcode !== INVENTORY_JOURNAL_ENTRY && !inventoryChanged( before, after ) ) return;
		inventoryJournal = journalInventoryFrame( inventoryJournal, { atMs, opcode, payload }, before, after );
		journalBag = after;
		dirty = true;
	}
	/*
================
clearState

Retire session facts together so a later character cannot inherit bindings,
selected entities, cooldowns or world-entry state. keepChat keeps the
conversation for a re-entry (#3435); the chat owner's bootstrap still
clears it when another character enters.
================
	*/
	function clearState( keepChat = false ) {
		actionSession.clear();
		inventorySort.cancel();
		petBagRun.cancel();
		// The next character's report must not carry this one's bag rows.
		inventoryJournal = [];
		journalRows = null;
		journalBag = new Map();
		groundSkillMoveSuppressUntil = 0;
		downUntil = 0;
		summonFlowerPlacement = null;
		summonFlowerSentAtMs = null;
		walkPredictable = false;
		walkHeld = false;
		moveReservation.clear();
		betaMap.clear();
		jobWarMap.clear();
		caravanStars.clear();
		contributorTitles.clear();
		sroMacro.clear();
		partyRevive = partyReviveGuard();
		petSkills.reset();
		macroPotionQueue = emptyMacroPotionQueue( true );
		inBattle = false;
		combatPetRecoveryUntilMs = 0;
		macroSkillLoop = emptyMacroSkillLoop();
		macroDotFlight = undefined;
		macroSwapWaits.clear();
		macroQueuedAttack = undefined;
		macroRefusedAttacks.clear();
		macroSwapPending = undefined;
		macroSwapRetries.clear();
		macroHuntStartedAtMs = 0;
		berserkPending = false;
		macroCoating.pending = undefined;
		macroCoating.target = 0;
		macroCoating.tried.clear();
		macroCoating.parked.clear();
		clearMacroHuntArea();
		macroHuntLastAction = "";
		macroHuntLastActionAtMs = 0;
		uniqueRank.clear();
		jobHonor.clear();
		attendance.clear();
		jobHonorTiers.clear();
		styria.clear();
		battleArena.clear();
		// The book is the character's: another character never inherits it,
		// and a use still in flight belongs to the character who left - its
		// answer must never print the book's line against the next one.
		collectionBook.clear();
		collectionBookUseInFlight = null;
		uniqueStatus.clear();
		uniqueHistory.clear();
		templeReputation.clear();
		dynamicRanking.clear();
		crafting.clear();
		pvpDuel.clear();
		titleWindow.clear();
		achievementWindow.clear();
		mostWanted.clear();
		hwanLevel.clear();
		berserkLooks.clear();
		fireworks.clear();
		reverseUserPoint.clear();
		reverseFlight = 0;
		petTraining.clear();
		fellowLoadout = undefined;
		partyMatching = emptyPartyMatching();
		partyMatchAutoSession = false;
		levelCap = NATIVE_LEVEL_CAP;
		equipmentSets = [];
		entryVitals = {};
		warnings = [ false, false ];
		eligibility = { gm: false, pcRoomEvent: false };
		staffRoster = [];
		staffRosterSent = [];
		staffNameplatesOff = [];
		staffCapabilities = 0;
		autoPotion = autoPotionBootstrap( {} );
		potionFacts = { alive: false, hp: 0, mp: 0, maxHp: 0, maxMp: 0, abnormal: 0 };
		potionTimers.fill( emptyAutoPotionTimer() );
		autoPotionInputBlocked = false;
		selectionDecal = null;
		uniqueRefs = uniqueReferences( {} );
		gmItems.clear();
		gmCatalog = null;
		gmCatalogPending = false;
		gmReplies = [];
		tradeStars = 0;
		tradeProgress.clear();
		caravanHire.reset();
		serverEvent.clear();
		serverMission.clear();
		notices = [];
		crestUploadInFlight = false;
		guide = undefined;
		bubbleGuide = undefined;
		guideSummons.clear();
		academy = undefined;
		pkStatus = undefined;
		friends.reset();
		letters.reset();
		feedback.reset();
		training.reset();
		social = emptySocial();
		fortress = fortressBootstrap( {} );
		fortressApplication = null;
		taxFortress = null;
		fortressPortalUntilMs = 0;
		musicMode = 0;
		bindings = skillBindings( {} );
		spiritSkills = [];
		spiritSocket = false;
		catalog = [];
		castMotion.clear();
		castMotionEnds.clear();
		motionWindows = new Map();
		progression = { masteries: [] };
		skillGroups.clear();
		deck = undefined;
		boat = undefined;
		fleet.clear();
		hall = undefined;
		waitress = undefined;
		paidTurn = -1;
		passenger = false;
		movement.sail( false );
		movement.clear();
		if ( keepChat ) chat.suspend();
		else chat.clear();
		pickup.clear();
		repeatPress.clear();
		cosPickup.clear();
		quests.clear();
		npcConversation.clear();
		previousLockedQuestNotice = "";
		approach = interactionApproachTransition( approach, { kind: "cancel" } );
		returnScroll = undefined;
		teleportMode = 0;
		inventory.clear();
		bindingRepairs.clear();
		inventory.takeBindingMoves();
		targeting.clear();
		combat.clear();
		skillPress.clear();
		localGid = 0;
		localCountry = undefined;
		job = noJob();
		jobRanks = { lists: [], opened: null };
		jobOutcome = null;
		jobAliasChecked = null;
		cosRecords.clear();
		petAssists = new Map();
		petAssistCountdowns = new Map();
		cosSelection.reset();
		cosRefs.clear();
		bodyRadii.clear();
		cosItemRefs.clear();
		cosItemCaps.clear();
		cosItemRefs2.clear();
		cosWindows = [];
		paramJobs.reset();
		storageTakeAll.cancel();
		storage.reset();
		abnormalRecords = [];
		abnormalMask = 0;
		worldClock = undefined;
		environment = entryEnvironment( {} ).state;
		activeCos = undefined;
		cosResult = undefined;
		cosError = null;
	}
	/*
================
oldestOutstanding

The oldest request still waiting for its answer, and the lane it
belongs to. Every lane whose lost answer resumes the session (world.ts
lostAnswer): moves, the inventory transaction (mall purchases
included, inventory busy()), and a pending target select or release
(#1472).
================
	*/
	function oldestOutstanding(): { at: number; lane: string; } | undefined {
		const lanes: [number | undefined, string][] = [
			[ movement.oldestPendingSentAt(), "movement" ],
			[ inventorySince, "inventory" ],
			[ targeting.waitingSince(), "targeting" ]
		];
		let oldest: { at: number; lane: string; } | undefined;
		for ( const [at, lane] of lanes ) {
			if ( at !== undefined && (!oldest || at < oldest.at) ) oldest = { at, lane };
		}
		return oldest;
	}
	/*
================
receiveMovementReceipt

One movement receipt (0x000A) for the movement owner: true when it
applied. A damaged receipt (json-envelope.ts: its bytes are not the JSON
the server sent) is dropped and reported degraded instead of ending the
session: the receipt is one click's acknowledgement, its pending entry
retires with the next receipt, and the receipt watchdog already owns a
truly lost one. A well-formed receipt the owner refuses - unsolicited,
wrong world - still throws, as every other packet failure does.
================
	*/
	/*
	================
	exchangeAsk

	6FE8F0: ask a player in view to trade, from the action menu (695420
	case 1006, the selected player) or "/Exchange name" (6ADBEA). Refused
	before it is built while the alchemy box shows (6FE914); otherwise the
	"Applying for a trade to [name]" line (6FE9F1), then 0x7237.
	================
	*/
	function exchangeAsk( gid: number ): WireFrame | null {
		const target = readEntity( gid );
		if ( !localGid || !target || target.kind !== "player" || target.gid === localGid ) return null;
		if ( inventory.alchemyVisible() ) {
			const notice = constantNativeNotice( STALL_ALCHEMY_CATEGORY, TRADE_ALCHEMY_CODE );
			if ( notice ) api.notice( notice );
			return null;
		}
		const frame = inventory.exchangeCommand( { kind: "exchange-request", gid: target.gid } );
		api.notice( exchangeAskingNotice( target.name ?? "" ) );
		return frame;
	}

	/*
	================
	guildRecallAnswer

	549140 / 549190: the member's answer to the Guild Recall window. An
	Accept the window refuses to send leaves it open; otherwise it closes.
	================
	*/
	function guildRecallAnswer( accept: boolean ): WireFrame | null {
		const prompt = social.guildRecallPrompt;
		if ( !prompt ) return null;
		const request = guildRecallAnswerRequest( prompt, accept );
		if ( !request ) return null;
		social = withoutGuildRecallPrompt( social );
		dirty = true;
		return sendFrame( request );
	}

	function receiveMovementReceipt( frame: WireFrame, now: number, gid: number ): boolean {
		try {
			movement.receive( frame.payload, now, gid );
		} catch ( error ) {
			if ( !isDamagedFrame( error ) ) throw error;
			if ( frameDegradations.length < MAX_FRAME_DEGRADATIONS ) {
				frameDegradations.push( { code: "movement-receipt-damaged", message: String( error ), frame } );
			}
			return false;
		}
		return true;
	}
	const api = {
		/*
================
enterMusic
================
		*/
		enterMusic() {
			musicMode = fortressMusicActive( fortress ) ? 3 : 0;
			dirty = true;
		},
		/*
================
invalidate

The entity journal compacted its queue into a resync: the next take
republishes the whole state behind it, catalogue included.
================
		*/
		invalidate() {
			dirty = true;
		},
		/*
================
notice
================
		*/
		notice( value: SystemNotice ) {
			notices = [ ...notices.slice( -99 ), { ...value, sequence: ++noticeSequence } ];
			dirty = true;
		},
		/*
================
chatBlocks
================
		*/
		chatBlocks( value: readonly string[] ) {
			chat.chatBlocks( value );
			dirty = true;
		},
		/*
================
chatHistory

The lines the browser kept for the character about to enter
(chat-history.ts; port-only, not native - default by owner decision
2026-11-26). The chat owner spends them at its bootstrap.
================
		*/
		chatHistory(
			name: string,
			lines: readonly import("@/engine/foundation/gameplay/chat-history").StoredChatLine[]
		) {
			chat.restore( name, lines );
		},
		/*
================
options
================
		*/
		options( value: GameOptions ) {
			options = gameOptions( value );
			chat.options( options.whispers );
			dirty = true;
		},
		/*
================
experimental

The Experimental window's gameplay rows (experimentalGameplay).
================
		*/
		experimental( value: import("@/engine/foundation/ui/experimental-options").ExperimentalGameplay ) {
			predictedRunUp = value.predictedRunUp === true;
			jobKillNotices = value.jobKillNotices !== false;
			dropPlusNotices = value.dropPlusNotices !== false;
			breakNotices = value.breakNotices !== false;
			christmasCarols = value.christmasCarols === true;
			highlightEventNotices = value.highlightEventNotices !== false;
			homingProjectiles = value.homingProjectiles === true;
			// The plane carries the row: a change alone republishes it, or
			// the markers keep their old look until something else moves.
			const markerColors = value.questMarkerColors === true;
			if ( markerColors !== questMarkerColors ) dirty = true;
			questMarkerColors = markerColors;
			petPickupKinds = value.petPickupKinds;
			petGearFilterRule = value.petGearFilter;
			const smallestAmmoStack = value.smallestAmmoStack === true;
			if ( smallestAmmoStack !== ammoReloadSmallest ) {
				ammoReloadSmallest = smallestAmmoStack;
				if ( live ) sendAmmoReloadPreference();
			}
			sroMacroEnabled = value.sroMacro === true;
			// T now shares the macro queue. Drop armed belt retries without changing the saved belt.
			unifiedPotionRecovery = value.unifiedPotionRecovery === true;
			if ( !unifiedPotionRecovery ) enableAfterPotionSave = false;
			const macro = sroMacro.view();
			if ( unifiedPotionRecovery && macro && macroAvailable( macro, MACRO_POTION ) ) {
				potionTimers.fill( emptyAutoPotionTimer() );
			}
			macroVigor = value.macroVigor;
			macroStayInCenter = value.macroStayInCenter === true;
			macroEmptyAttackSwing = value.macroEmptyAttackSwing === true;
			macroHuntPolicy.berserk = value.macroBerserkMode;
			macroHuntPolicy.priority = value.macroMonsterPriority;
			macroHuntPolicy.munition = value.macroMunitionReturn === true;
			macroHuntPolicy.partyRevive = value.macroPartyRevive === true;
			macroHuntPolicy.petSkills = value.macroPetSkills === true;
			combat.takeLocalStrikeTargets();
			macroDotLimit = value.macroDotLimit === true;
			if ( !sroMacroEnabled || !macroDotLimit ) macroDotFlight = undefined;
			predictedQueuedCast = value.predictedQueuedCast === true;
			inventory.quickGachaRoll( value.quickMagicPang === true );
		},
		/*
================
bootstrap

Validate authoritative entry data before exposing character facts. Live
packets own subsequent mutations; bootstrap owns only initial state.

continued marks an entry that continues the same character's session: the
one after a 0x3369 world transfer, or a resumed transport's repeated
EnterWorld. Party, guild and academy state survive it. Native keeps them in
g_CharacterDependentData and its teleport reset retains the roster (the
clear, 828960, runs from the party handlers, mission creation 829EE0 and
teardown), and the server keeps the membership across both entries and
resends nothing. Wiping them here made the next 0x3E58 type-6 row throw
"Unknown party delta member" after every teleport or reconnect, and the
next 0x3AC5 status-5 row throw "Unknown academy member status" (#2876).
================
		*/
		bootstrap( value: unknown, continued = false, receivedAtMs = 0 ) {
			live = false;
			deferredSends = [];
			// A new login builds a new CGInterface, whose +0x640 starts at zero.
			if ( !continued ) rebirthMode = 0;
			pickup.clear();
			repeatPress.clear();
			cosPickup.clear();
			approach = interactionApproachTransition( approach, { kind: "cancel" } );
			returnScroll = undefined;
			teleportMode = 0;
			// Leaving the arena session closes its result window.
			battleArena.leave();
			partyMatching = emptyPartyMatching();
			partyMatchAutoSession = false;
			levelCap = publishedLevelCap( (value as { levelCap?: unknown; } | null)?.levelCap );
			equipmentSets = publishedEquipmentSets( (value as { equipmentSets?: unknown; } | null)?.equipmentSets );
			bindingRepairs.clear();
			inventory.takeBindingMoves();
			gmItems = gmItemReferences( value );
			storageAutoStack = (value as { storageAutoStack?: unknown; } | null)?.storageAutoStack === true;
			const entry = value as { boat?: unknown; boatOwned?: boolean; } | null;
			const rental = entry?.boat;
			boatOwned = entry?.boatOwned === true;
			fleet.clear();
			berth = undefined;
			pendingDock = 0;
			hall = undefined;
			waitress = undefined;
			paidTurn = -1;
			passenger = rental === 3;
			reportAt = 0;
			reported = "";
			boat = passenger ? 2 : rental === 1 || rental === 2 ? rental : undefined;
			innPath = [];
			crossing = undefined;
			movement.sail( boat === 2, !!boat );
			deck = undefined;
			lastSteer = -Infinity;
			const linkLimit = (value as { chatItemLinks?: unknown; } | null)?.chatItemLinks;
			chatItemLinks = typeof linkLimit === "number" && Number.isInteger( linkLimit ) && linkLimit > 0 ?
				linkLimit :
				0;
			uiTuning = uiTuningFrom( value );
			fastDenReturn = (value as { fastDenReturn?: unknown; } | null)?.fastDenReturn === true;
			tradeTiers = (value as { tradeTiers?: unknown; } | null)?.tradeTiers === true;
			consignment = (value as { consignment?: unknown; } | null)?.consignment === true;
			mainMenu = (value as { mainMenu?: unknown; } | null)?.mainMenu === true;
			pvpQueue = (value as { pvpQueue?: unknown; } | null)?.pvpQueue === true;
			jobSuitHidesArmor = (value as { jobSuitHidesArmor?: unknown; } | null)?.jobSuitHidesArmor === true;
			moonlitThiefSuit = (value as { moonlitThiefSuit?: unknown; } | null)?.moonlitThiefSuit === true;
			fellowRiding = (value as { fellowRiding?: unknown; } | null)?.fellowRiding === true;
			fellowLoadoutRule = (value as { fellowLoadoutRule?: unknown; } | null)?.fellowLoadoutRule === true;
			attackPetExpansion = (value as { attackPetExpansion?: unknown; } | null)?.attackPetExpansion === true;
			alchemyBox = (value as { alchemyBox?: unknown; } | null)?.alchemyBox === true;
			alexandria = (value as { alexandria?: unknown; } | null)?.alexandria === true;
			// Port-only (#3910): the shard's SRO_BATTLE_ARENA switch alone
			// decides the arena. The lane reads 0x34D2, and the coin store's
			// offers and emptied coin stacks ride the shop frames, only on
			// a shard that runs it.
			const arenaOn = (value as { battleArena?: unknown; } | null)?.battleArena === true;
			battleArena.setEnabled( arenaOn );
			inventory.setArenaStore( arenaOn );
			inventory.setSocketStones(
				publishedSocketStones( (value as { socketStones?: unknown; } | null)?.socketStones )
			);
			inventory.setAwakenStones( (value as { awakenStones?: unknown; } | null)?.awakenStones === true );
			crafting.setRecipes( publishedCraftRecipes( (value as { craftRecipes?: unknown; } | null)?.craftRecipes ) );
			raisedGoldCaps = (value as { raisedGoldCaps?: unknown; } | null)?.raisedGoldCaps === true;
			wideTradeGold = (value as { wideTradeGold?: unknown; } | null)?.wideTradeGold === true;
			publishedStorageGoldDepositLimit = acceptedStorageGoldDepositLimit(
				(value as { storageGoldDepositLimit?: unknown; } | null)?.storageGoldDepositLimit
			);
			inventorySortRule = (value as { inventorySort?: unknown; } | null)?.inventorySort === true;
			storageTakeAllRule = (value as { storageTakeAll?: unknown; } | null)?.storageTakeAll === true;
			shipwreckFrom90Rule = (value as { shipwreckFrom90?: unknown; } | null)?.shipwreckFrom90 === true;
			activityHonorRule = (value as { activityHonor?: unknown; } | null)?.activityHonor === true;
			const topics = (value as { shardHelp?: unknown; } | null)?.shardHelp;
			shardHelp = Array.isArray( topics ) ? topics.filter( topic => typeof topic === "string" ) : [];
			jobWarGuideRule = (value as { jobWarGuide?: unknown; } | null)?.jobWarGuide === true;
			v1696SocialRule = (value as { v1696Social?: unknown; } | null)?.v1696Social === true;
			const scroll = value as { reverseMapPoints?: unknown; reverseReturnParty?: unknown; } | null;
			const reverseMapPoints = decodeReverseMapPoints( scroll?.reverseMapPoints );
			reverseDestinations = {
				...(reverseMapPoints.length ? { reverseMapPoints } : {}),
				...(scroll?.reverseReturnParty === true ? { reverseReturnParty: true } : {})
			};
			unlimitedItems = unlimitedItemIds( value );
			const entryEvents = entryEnvironment( value );
			warnings = [ false, false ];
			autoPotion = autoPotionBootstrap( value );
			const identity = (value as { character?: { gmPrivilege?: unknown; pcRoomEvent?: unknown; }; }).character;
			for ( const flag of [ identity?.gmPrivilege, identity?.pcRoomEvent ] ) {
				if ( flag !== undefined && typeof flag !== "boolean" ) throw Error( "Invalid entry eligibility" );
			}
			eligibility = { gm: identity?.gmPrivilege === true, pcRoomEvent: identity?.pcRoomEvent === true };
			gmCatalog = eligibility.gm ? decodeGmCatalog( value ) : null;
			gmCatalogPending = gmCatalog !== null;
			potionTimers.fill( emptyAutoPotionTimer() );
			autoPotionInputBlocked = false;
			const pc =
				(value as { character?: { hp?: number; mp?: number; maxHp?: number; maxMp?: number; }; }).character;
			entryVitals = { hp: pc?.hp, mp: pc?.mp, maxHp: pc?.maxHp, maxMp: pc?.maxMp };
			for ( const value of Object.values( entryVitals ) ) {
				if ( value !== undefined && (!Number.isInteger( value ) || value < 0 || value > 0xffffffff) ) {
					throw Error( "Invalid entry vitals" );
				}
			}
			potionFacts = {
				alive: false,
				hp: pc?.hp ?? 0,
				mp: pc?.mp ?? 0,
				maxHp: pc?.maxHp ?? 0,
				maxMp: pc?.maxMp ?? 0,
				abnormal: 0
			};
			gmReplies = [];
			tradeStars = 0;
			tradeProgress.clear();
			caravanHire.reset();
			// The server sends the gauge's rows at login only; a teleport's
			// continued bootstrap keeps them, as the native window stays up.
			if ( !continued ) {
				serverEvent.clear();
				serverMission.clear();
			}
			notices = entryEvents.notices.map( key => ({ key, value: 0, sequence: ++noticeSequence }) );
			feedback.bootstrap( value );
			const b = value as {
				character?: {
					gold?: number;
					skillPoints?: number;
					statPoints?: number;
					masteries?: { id: number; level: number; }[];
				};
				refSkillSnapshot?: {
					id: number;
					group: number;
					level: number;
					status: boolean;
					effectRider: boolean;
				}[];
			};
			uniqueRefs = uniqueReferences( value );
			const nextProgression = bootstrapProgression( value ),
				nextCatalog = skillCatalog( value ),
				nextGuide = guideBootstrap( value );
			guide = nextGuide;
			bubbleGuide = bubbleGuideBootstrap( value );
			guideSummons.clear();
			for (
				const row
					of (value as { refItemSnapshot?: { refObjId: number; summonedCharacterTypeFlags?: number; }[]; })
						.refItemSnapshot ?? []
			) {
				if ( row.summonedCharacterTypeFlags !== undefined ) {
					if (
						!Number.isInteger( row.summonedCharacterTypeFlags ) || row.summonedCharacterTypeFlags < 0 ||
						row.summonedCharacterTypeFlags > 65535
					) throw Error( "Invalid guide summon reference" );
					guideSummons.set( row.refObjId, row.summonedCharacterTypeFlags );
				}
			}
			const nextAcademy = academyBootstrap( value );
			// A continued entry keeps the camp roster, as social keeps its
			// roster below: the entry snapshot carries only the membership
			// flag and the server seeds the roster once (OnWorldBound), so
			// it resends nothing on a transfer or a resumed transport.
			// Wiping it here made the next 0x3AC5 status-5 member update
			// throw "Unknown academy member status" (#2876). The snapshot's
			// flag stays authoritative, and the old scene's in-flight
			// request and result die with it.
			academy = continued && academy && nextAcademy?.member ?
				continuedAcademy( academy ) :
				nextAcademy;
			pkStatus = pkStatusBootstrap( value );
			const nextGroups = new Map<number, { group: number; level: number; }>();
			for ( const row of b.refSkillSnapshot ?? [] ) {
				if (
					!Number.isInteger( row.id ) || row.id <= 0 || row.id > 0xffffffff ||
					!Number.isInteger( row.group ) || row.group < 0 || row.group > 0xffffffff ||
					!Number.isInteger( row.level ) || row.level < 0 || row.level > 255 || nextGroups.has( row.id )
				) throw new Error( "Invalid skill group reference" );
				nextGroups.set( row.id, { group: row.group, level: row.level } );
			}
			progression = nextProgression;
			skillGroups.clear();
			for ( const [id, ref] of nextGroups ) skillGroups.set( id, ref );
			training.reset();
			training.bootstrap( value );
			fortress = fortressBootstrap( value );
			musicMode = 0;
			const entryName = (value as { character?: { name?: string; }; }).character?.name ?? "";
			// The entry's prompts died with the old scene (resetWorld closes a
			// transfer's; a resume's 0x3369 follows it); the roster stays.
			social = continued && social.localName === entryName ?
				withoutResurrection( { ...social, invitation: null } ) :
				emptySocial( entryName );
			bindings = skillBindings( value );
			spiritSkills = spiritSkillList( (value as { spiritSkills?: unknown; }).spiritSkills );
			spiritSocket = Array.isArray( (value as { spiritSkills?: unknown; }).spiritSkills );
			catalog = nextCatalog;
			castMotion.catalog( nextCatalog );
			motionWindows = new Map( nextCatalog.map( row => [ row.id, row ] ) );
			worldClock = undefined;
			environment = entryEvents.state;
			chat.bootstrap( value );
			chat.options( options.whispers );
			quests.bootstrap( value );
			npcConversation.clear();
			activeCos = undefined;
			cosResult = undefined;
			cosError = null;
			cosRecords.clear();
			cosJournal.note( receivedAtMs, cosJournalRows.COS_JOURNAL_CLEARED );
			petAssists = new Map();
			petAssistCountdowns = new Map();
			cosSelection.reset();
			cosItemRefs.clear();
			cosItemCaps.clear();
			for (
				const row
					of (value as { refItemSnapshot?: { refObjId: number; typeFlags: number; }[]; }).refItemSnapshot ??
						[]
			) cosItemRefs.set( row.refObjId, row.typeFlags );
			// A digest-held answer (#4421) carries no refObjSnapshot: the
			// installed object table stands, so the maps derived from it
			// keep their rows. Rebuilding them from the absent snapshot
			// emptied cosRefs, decodeCosRecord then dropped every re-sent
			// COS record, and the pet lost its controls and its pickup
			// until a full reload (#5173).
			const refObjRows = (value as {
				refObjSnapshot?: { refObjId: number; kind: string; tidWord: number; bodyRadius?: number; }[] | null;
			}).refObjSnapshot;
			if ( Array.isArray( refObjRows ) ) {
				cosRefs.clear();
				bodyRadii.clear();
				for ( const row of refObjRows ) if ( row.kind === "cos" ) cosRefs.set( row.refObjId, row.tidWord );
				for ( const row of refObjRows ) {
					if ( row.bodyRadius !== undefined ) bodyRadii.set( row.refObjId, row.bodyRadius );
				}
			}
			for (
				const row
					of (value as { refItemSnapshot?: { refObjId: number; nativeFields?: { maxStack?: number; }; }[]; })
						.refItemSnapshot ?? []
			) {
				const cap = row.nativeFields?.maxStack;
				if ( cap !== undefined ) cosItemCaps.set( row.refObjId, cap );
			}
			cosItemRefs2.clear();
			cosWindows = [];
			paramJobs.reset();
			countJobs.reset();
			storageTakeAll.cancel();
			storage.reset();
			for (
				const row of (value as {
					refItemSnapshot?: ({ refObjId: number; } & Parameters<typeof cosTimerReference>[0])[];
				}).refItemSnapshot ?? []
			) {
				const reference = cosTimerReference( row );
				if ( reference ) cosItemRefs2.set( row.refObjId, reference );
				paramJobs.reference( row );
				countJobs.reference( row );
			}
			protocol = (value as {
				simulationProtocolVersion?: number;
			}).simulationProtocolVersion ?? 0;
			movement.clear();
			arrowKeys.clear();
			movement.mode(
				(value as {
					character?: {
						world?: {
							movementMode?: number;
						};
					};
				}).character?.world?.movementMode ?? 3
			);
			targeting.clear();
			combat.clear();
			combat.restoreCooldowns( value, nextCatalog, receivedAtMs );
			combat.references( b.refSkillSnapshot ?? [] );
			inventory.bootstrap( value, receivedAtMs, continued );
			journalBagChange( receivedAtMs, INVENTORY_JOURNAL_ENTRY, NO_PAYLOAD );
			guide = queueGuide( guide, [
				...guideInventoryEvents(
					inventory.state().inventory,
					inventory.state().equipmentSlotCount ?? 0,
					guideSummons
				),
				1
			] );
			localGid = 0;
			localCountry = undefined;
			dirty = true;
		},
		/*
================
speeds
================
		*/
		speeds( entity: EntityState, now: number ) {
			if ( entity.walkSpeed !== undefined && entity.runSpeed !== undefined ) {
				movement.speeds( entity.walkSpeed, entity.runSpeed, now );
				dirty = true;
			}
		},
		/*
================
noteSpeedFrame

Port-only diagnostics (#3508): one 0x376F about the local player or its
mount, as the world routed it (speed-journal.ts).
================
		*/
		noteSpeedFrame( row: SpeedFrameRow ) {
			speedJournal.speed( row );
			dirty = true;
		},
		/*
================
noteMount

Port-only diagnostics (#3508): the local player's mountedOn (0 on foot),
journaled when it changes.
================
		*/
		noteMount( mountedOn: number, now: number ) {
			if ( speedJournal.mount( now, mountedOn ) ) dirty = true;
		},
		/*
================
seed

Bind the admitted local actor and initialize its authoritative movement.
================
		*/
		seed( entity: EntityState ) {
			localCountry = entity.countryByte9c;
			potionFacts = { ...potionFacts, alive: ((entity.appearanceState?.[0] ?? 1) & 1) !== 0 };
			job = entity.localJob ?? noJob();
			if ( localGid !== entity.gid ) {
				localGid = entity.gid;
				publishFeedback( { kind: "orb-gauge", value: feedback.gauge() } );
				publishFeedback( { kind: "orb-clear" } );
				combat.seed( localGid, entryVitals );
				combat.cooldownReferences( localGid, catalog );
			}
			movement.seed( { ...entity, angle: entity.heading } );
			deck = boat === 2 ? createDeck( entity.heading, passenger ) : undefined;
			if ( entity.appearanceState?.[0] === 2 ) movement.life( 2, 0 );
			if ( entity.walkSpeed !== undefined && entity.runSpeed !== undefined ) {
				movement.speeds( entity.walkSpeed, entity.runSpeed, 0 );
			}
			dirty = true;
		},
		/*
================
correct
================
		*/
		correct( entity: EntityState, now?: number ) {
			if ( entity.gid !== localGid ) throw Error( "Correction references non-local entity" );
			movement.correct( { ...entity, angle: entity.heading }, now );
			dirty = true;
		},
		/*
================
nameInputs
================
		*/
		nameInputs( now = soundClock ) {
			// localLevel: the level the experience stream maintains (CICUser
			// +0x820). The local entity keeps its spawn row's level until it
			// respawns, so a level-up would otherwise stay invisible to the PK
			// gates (BR-261006-1818).
			return {
				social,
				fortress,
				attackedName: combat.nameAttack( now ),
				localItem: inventory.nameItem(),
				localLevel: progression.level,
				staffRoster
			};
		},
		/*
================
localIdentity
================
		*/
		localIdentity() {
			return localGid;
		},
		/*
================
localPose

The local player's live pose (its own mover's), or null before entry.
================
		*/
		localPose() {
			return movement.state().pose ?? null;
		},
		/*
================
pickupNearest

The pickup shortcut's item among candidates (pickup-nearest.ts): from the
live pose, and the party whose drops the server may share.
================
		*/
		pickupNearest( candidates: readonly EntityState[] ): number | undefined {
			const pose = movement.state().pose;
			if ( !pose || !localGid ) return undefined;
			const party = new Set( social.members.map( member => member.id ) );
			return nearestPickable(
				candidates,
				{ gid: localGid, regionId: pose.regionId, x: pose.x, z: pose.z },
				party
			)
				?.gid;
		},
		/*
================
selectNearestMonster

Auto Select's monster (select-nearest.ts). 695420 case 1005 waits out a
selection already in flight (CGInterface_GetCombatInteractionMode).
================
		*/
		selectNearestMonster( candidates: readonly EntityState[] ): number | undefined {
			const pose = movement.state().pose;
			if ( !pose || !localGid || targeting.state().targetPending ) return undefined;
			return nearestMonster( candidates, pose )?.gid;
		},
		/*
================
entityLifecycle

Entity removal retires targeting and combat references in the same frame.
================
		*/
		entityLifecycle(
			event: Extract<import("@/engine/contracts/world").WorldEvent, { kind: "spawn" | "despawn"; }>
		) {
			cosPickup.track( event );
			if ( event.kind === "spawn" ) {
				combat.seedEffects( event.entity.gid, event.entity.spawnSkills ?? [], soundClock );
				// 4FA0B0: a structure's spawn row sets its hit points
				// (CICharactor_SetCurrentHP) beside its record's maximum.
				const { structureHp, maxHp } = event.entity;
				if ( event.entity.kind === "structure" && structureHp !== undefined ) {
					combat.seed( event.entity.gid, { hp: structureHp, ...(maxHp === undefined ? {} : { maxHp }) } );
				}
			} else {
				approach = interactionApproachTransition( approach, { kind: "despawn", gid: event.gid } );
				if ( macroDotFlight?.gid === event.gid && !macroDotFlight.token ) macroDotFlight = undefined;
				combat.remove( event.gid, soundClock );
				pickup.remove( event.gid );
				repeatPress.remove( event.gid );
				targeting.remove( event.gid );
				if ( skillPress.queued()?.command.gid === event.gid && skillPress.cancel() ) dirty = true;
				if ( skillPress.targetGone( event.gid ) ) dirty = true;
				const conversation = npcConversation.state();
				if ( conversation.phase !== "closed" && conversation.gid === event.gid ) npcConversation.clear();
			}
			dirty = true;
		},
		/*
================
itemUseCooldown
================
		*/
		itemUseCooldown( slot: number ) {
			return inventory.useCooldown( slot );
		},
		/*
================
itemUseType
================
		*/
		itemUseType( slot: number ) {
			return inventory.useType( slot );
		},
		/*
		================
		offensiveSkill
		================
		*/
		offensiveSkill( skill: number ) {
			return combat.offensiveSkill( skill );
		},
		/*
================
skillTarget

The object a skill press aims at, or undefined for none: the newest
selection intent (see targeting.selectionIntent). This owner is always
newer than the target the UI snapshot carried, which trails a click by one
grant round trip and a deselection by one publish.
================
		*/
		skillTarget() {
			return targeting.selectionIntent() || undefined;
		},
		/*
================
selectedTarget

The granted selection (CGInterface_GetSelectedTargetGid), or 0 for none.
================
		*/
		selectedTarget() {
			return targeting.state().target ?? 0;
		},
		/*
================
command

UI and quickslots share this dispatcher. Validate current actor and target
state here before a command can claim a native wire conversation.
================
		*/
		command(
			command: GameplayCommand,
			now: number,
			entity: EntityState | undefined,
			local?: EntityState
		): WireFrame | null {
			if ( command.kind === "table-voice" ) {
				if ( boat === 1 && localGid && command.audio.length === 1024 ) {
					const frame = plankReport( localGid, 0 );
					const payload = new Uint8Array( 1030 );
					payload.set( frame.payload.subarray( 0, 4 ) );
					payload[4] = 0xe1;
					payload[5] = command.seat;
					payload.set( command.audio, 6 );
					send( { ...frame, payload } );
				}
				return null;
			}
			if ( command.kind === "inn-service" ) {
				if (
					boat === 1 && localGid && Number.isInteger( command.data ) && command.data >= 0 && command.data <= 5
				) {
					const frame = plankReport( localGid, command.data );
					frame.payload[4] = 0xe5;
					send( frame );
				}
				return null;
			}
			if ( command.kind === "inn-seat" ) {
				if ( (guestSeats as readonly number[]).includes( command.seat ) ) return null;
				const p = movement.state().pose;
				if (
					!p || boat !== 1 || !local || local.mountedOn || local.appearanceState?.[0] === 2 ||
					local.movementMode === MOVEMENT_SEATED || castLocked( now )
				) return null;
				crossing = undefined;
				innPath = tableRoute( p, command.seat );
				sitAt = innPath.at( -1 );
				innDue = now;
				return null;
			}
			if ( command.kind === "action-command" || command.kind === "select" || command.kind === "attack" ) {
				if ( sitAt ) innPath = [];
				sitAt = undefined;
			}
			if ( command.kind === "dock" ) {
				const p = movement.state().pose;
				if ( !p || local?.mountedOn || local?.appearanceState?.[0] === 2 ) return null;
				if ( boat === 2 && deck ) {
					if ( !parked( p ) ) {
						if ( !passenger && deck.snapshot().mode === "helm" ) {
							pendingDock = ++dockSerial;
							requestDock( pendingDock );
						}
						return null;
					}
					if ( deck.snapshot().mode !== "walk" ) deck.toggle();
					deck.walkTo( 51, 0 );
					crossing = 0;
					crossDue = now;
					dirty = true;
				} else if ( boat === 1 && command.target && pierAt( p ) ) {
					crossing = command.target;
					crossDue = now;
					const ship = fleet.snapshot().find( s => s.gid === crossing );
					if ( !ship || !parked( ship.pose ) ) {
						crossing = undefined;
						return null;
					}
					innPath = pierRoute( p, true, berthIndex( ship.pose ) );
					innDue = now;
				}
				return null;
			}
			if ( command.kind === "darts" ) {
				if (
					boat === 1 && localGid &&
					(command.op === 0xe3 || command.op === 0xe4 || command.op >= 0xe6 && command.op <= 0xeb)
				) {
					const frame = plankReport( localGid, command.data >>> 0 );
					frame.payload[4] = command.op;
					send( frame );
				}
				return null;
			}
			if ( command.kind === "inn-walk" ) {
				crossing = undefined;
				const p = movement.state().pose;
				if ( boat === 1 && p && !local?.mountedOn && local?.appearanceState?.[0] !== 2 ) {
					innPath = passagePath( p, command.passage );
					innDue = now;
				}
				return null;
			}
			if ( command.kind === "ground-move" || command.kind === "move" || command.kind === "arrow-key" ) {
				crossing = undefined;
				cancelDock();
				innPath = [];
			}
			if ( command.kind === "boat-helm" ) {
				cancelDock();
				innPath = [];
				crossing = undefined;
				if ( deck && local?.appearanceState?.[0] !== 2 ) {
					deck.toggle();
					dirty = true;
				}
				return null;
			}
			if ( deck && command.kind === "move" && deck.snapshot().mode !== "helm" ) return null;
			if ( deck && command.kind === "arrow-key" ) {
				if ( !command.down || local?.appearanceState?.[0] === 2 || arrowGate( now, local ) !== "open" ) {
					return null;
				}
				const view = deck.snapshot();
				const turn = command.key === "left" ? -1 : command.key === "right" ? 1 : 0;
				if ( view.mode !== "helm" ) {
					deck.walkTo( view.x + turn * 34, view.z + (turn ? 0 : 48) );
					dirty = true;
					return null;
				}
				const p = movement.state().pose;
				if ( !p || now - lastSteer < 180 ) return null;
				lastSteer = now;
				const yaw = view.yaw + turn * Math.PI / 6;
				return movement.request( {
					...p,
					...displaceRegionXZ( p, Math.sin( yaw ) * 420, Math.cos( yaw ) * 420 )
				}, now );
			}
			if ( deck && command.kind === "ground-move" && deck.snapshot().mode !== "helm" ) {
				const p = movement.state().pose;
				if ( p && local?.appearanceState?.[0] !== 2 ) {
					const landing = landingAt( p );
					if ( landing && pierPick( landing, command.query ) ) {
						deck.walkTo( 51, 0 );
						crossing = 0;
						crossDue = now;
					} else deck.click( p, command.query );
					dirty = true;
				}
				return null;
			}
			if ( command.kind === "gm-catalog-ack" ) {
				gmCatalogPending = false;
				return null;
			}
			// A siege manual (siege-manual.ts): its use stands previews or
			// refuses; a click on a preview sends it; a ground click or
			// another item use takes the previews down.
			if ( command.kind === "item-use" && command.siegePlan ) {
				return armSiegeManual( command.slot, command.siegePlan );
			}
			// A fortress tablet or guard scroll (siege-tablet.ts): its use
			// arms a ground pick or shows the local refusal; the ground
			// click below sends it.
			if ( command.kind === "item-use" && command.siegeArm ) {
				return armSiegeGround( command.slot, command.siegeArm );
			}
			if ( command.kind === "select" || command.kind === "attack" ) {
				const picked = siegePick( command.gid, now );
				if ( picked !== undefined ) return picked;
			}
			// 698A05: a world click on any entity but a preview clears the
			// previews and the targeting mode before its own select; a select
			// from a window or a macro leaves them standing.
			const worldPick = (command.kind === "select" || command.kind === "pickup") && command.world === true;
			if (
				siegePlacement.armed() && (command.kind === "item-use" || command.kind === "ground-move" || worldPick)
			) {
				removeSiegePreviews();
				dirty = true;
			}
			// The port holds one target request in flight (targeting.ts); 698740
			// has no such wait, so the main thread forwards a world select during
			// one for the disarm above alone, and the select itself waits.
			if ( command.kind === "select" && command.world === true && targeting.state().targetPending ) return null;
			if ( siegeGroundPlacement.armed() && command.kind === "item-use" ) {
				siegeGroundPlacement.disarm();
				dirty = true;
			}
			// Port-only, not native (summon-flower placement): the flower's
			// right click only arms its bag row. The next ground click places
			// it; the explicit cancel, another item use, or the row leaving
			// or changing drops the arm. Every command reconciles against the
			// bag first, so a moved, emptied or replaced row never places.
			if ( reconcileSummonFlower() ) dirty = true;
			if ( reconcileSiegeGround() ) dirty = true;
			if ( command.kind === "summon-flower-cancel" ) {
				if ( summonFlowerPlacement ) {
					summonFlowerPlacement = null;
					dirty = true;
				}
				if ( siegeGroundPlacement.armed() ) {
					siegeGroundPlacement.disarm();
					dirty = true;
				}
				summonFlowerSentAtMs = null;
				return null;
			}
			if ( command.kind === "item-use" ) {
				const usedSlot = command.slot;
				const used = inventory.state().inventory.find( row => row.slot === usedSlot );
				const flower = Boolean( used && isSummonFlower( used.typeFlags ) );
				const local = localGid ? readEntity( localGid ) : undefined;
				const alive = local?.appearanceState?.[0] !== 2;
				const next = flower && alive ?
					{ slot: used!.slot, refObjId: used!.refObjId } :
					null;
				if (
					next?.slot !== summonFlowerPlacement?.slot ||
					next?.refObjId !== summonFlowerPlacement?.refObjId
				) dirty = true;
				summonFlowerPlacement = next;
				if ( flower ) return null;
			}
			if ( command.kind === "ground-move" && siegeGroundPlacement.armed() ) {
				const arm = siegeGroundPlacement.armed()!;
				const state = movement.state();
				const pose = state.pose;
				const picked = pose ? movement.pick( command.query ) : null;
				if ( !pose || !picked ) {
					// No ground under the cursor (51A150 / 51A5DA): the
					// click refuses and the arm stands for another.
					showSiegeGroundRefusal( SIEGE_GROUND_REFUSAL_NO_GROUND );
					dirty = true;
					return null;
				}
				// An inventory transaction in flight is not an error: the
				// arm waits (without recording a send) and the next click
				// places it, as the summon flower's does.
				if ( inventory.state().inventoryPending ) {
					dirty = true;
					return null;
				}
				const refusal = siegeGroundClickRefusal( pose, picked, arm.range );
				if ( refusal ) {
					showSiegeGroundRefusal( refusal );
					dirty = true;
					return null;
				}
				// The arm was made under a fortress record; leaving that
				// fortress ends it without a word.
				if ( localFortress( fortress )?.id !== arm.fortress ) {
					siegeGroundPlacement.disarm();
					dirty = true;
					return null;
				}
				siegeGroundPlacement.disarm();
				dirty = true;
				return inventory.use( arm.slot, now, {
					records: [ ...cosRecords.values() ],
					siegePoint: {
						fortress: arm.fortress,
						region: picked.regionId,
						x: picked.x,
						y: picked.y,
						z: picked.z
					}
				} );
			}
			if ( command.kind === "ground-move" && summonFlowerPlacement ) {
				const state = movement.state();
				const picked = state.pose ? movement.pick( command.query ) : null;
				if ( !picked ) {
					summonFlowerPlacement = null;
					dirty = true;
					return null;
				}
				// An inventory transaction in flight is not an error: the
				// arm waits (without recording a send) and the next click places it.
				if ( inventory.state().inventoryPending ) {
					dirty = true;
					return null;
				}
				const armed = summonFlowerPlacement;
				summonFlowerPlacement = null;
				dirty = true;
				const frame = inventory.use( armed.slot, now, {
					records: [ ...cosRecords.values() ],
					summonFlowerPoint: { region: picked.regionId, x: picked.x, y: picked.y, z: picked.z }
				} );
				if ( frame ) summonFlowerSentAtMs = now;
				return frame;
			}
			if (
				command.kind === "ground-move" &&
				summonFlowerSentAtMs !== null &&
				now >= summonFlowerSentAtMs &&
				now - summonFlowerSentAtMs < SUMMON_FLOWER_DOUBLE_CLICK_MS
			) return null;
			dirty = true;
			soundClock = now;
			movement.holdPrediction( movementDropped( now ) );
			if ( command.kind === "arena-decision" ) {
				if ( command.operation === 0 && !inventory.requestArenaState() ) return null;
				if ( !localGid || ![ 0, 1, 2, 4, 5 ].includes( command.operation ) || command.id.length > 128 ) {
					throw Error( "Invalid arena decision" );
				}
				const id = new TextEncoder().encode( command.id );
				if ( id.length > 128 ) throw Error( "Invalid arena identity" );
				const slots = command.operation === 4 ? [ command.source, command.destination ] : [];
				if ( slots.some( slot => !Number.isInteger( slot ) || slot < 0 || slot > 255 ) ) {
					throw Error( "Invalid arena reward slot" );
				}
				return sendFrame( {
					opcode: ARENA_DECISION_OPCODE,
					payload: Uint8Array.of( command.operation, ...slots, ...id )
				} );
			}
			if ( command.kind === "arena-dismiss" ) {
				inventory.dismissArena();
				return null;
			}
			if ( command.kind === "caravan-hire" ) {
				if (
					!localGid ||
					(command.operation !== 0 && command.operation !== 1 && command.operation !== 2 &&
						command.operation !== 3)
				) {
					throw Error( "Invalid caravan hire" );
				}
				return sendFrame( caravanHire.request( command.operation, command.stars, command.name ) );
			}
			if ( command.kind === "attendance" ) {
				// Port-only (#3255): 0x7FD2, the calendar's check-in and claims.
				if ( !localGid ) throw Error( "Invalid attendance request" );
				return sendFrame( {
					opcode: OP_ATTENDANCE_REQUEST,
					payload: command.operation === 0 ?
						encodeAttendanceCheckIn() :
						command.operation === 1 ?
						encodeAttendanceClaimContinuity( command.tier ) :
						encodeAttendanceClaimAccumulation( command.tier )
				} );
			}
			if ( command.kind === "unique-history" ) {
				// Port-only (#4961): 0x7FDA, the history window's ask.
				// Not entered yet sends nothing.
				if ( !localGid ) return null;
				return sendFrame( { opcode: OP_UNIQUE_HISTORY_REQUEST, payload: new Uint8Array( 0 ) } );
			}
			if ( command.kind === "temple-reputation-request" ) {
				// Port-only (#5994): 0x74DF {1}, the Temple area Point ask.
				// Not entered yet sends nothing.
				if ( !localGid ) return null;
				return sendFrame( { opcode: OP_TEMPLE_REPUTATION_REQUEST, payload: encodeTempleReputationAsk() } );
			}
			if ( command.kind === "craft-learn" || command.kind === "craft-start" || command.kind === "craft-stop" ) {
				// Port-only (#4575): crafting.ts judges and encodes it.
				const frame = localGid ? crafting.request( command, now ) : null;
				if ( !frame ) return null;
				dirty = true;
				return sendFrame( frame );
			}
			if ( command.kind === "dynamic-ranking" ) {
				// Port-only (#4960): 0x7FDC, the ranking window's ask
				// for one board. Not entered yet sends nothing.
				if ( !localGid ) return null;
				dynamicRanking.noteAsked( command.board );
				return sendFrame( {
					opcode: OP_DYNAMIC_RANKING_REQUEST,
					payload: new Uint8Array( [ dynamicRankingBoardByte( command.board ) ] )
				} );
			}
			if (
				command.kind === "pvp-duel-join" || command.kind === "pvp-duel-leave" ||
				command.kind === "pvp-duel-status" ||
				command.kind === "pvp-duel-board" || command.kind === "pvp-duel-matches" ||
				command.kind === "pvp-duel-watch" || command.kind === "pvp-duel-unwatch" ||
				command.kind === "pvp-duel-surrender" || command.kind === "pvp-duel-ready"
			) {
				if ( !localGid ) return null;
				const frame = readyDuelRequest( command, live, deferredSends );
				return frame ? sendFrame( frame ) : null;
			}
			if ( command.kind === "event-join" ) {
				// Port-only (SRO_EVENT_CALLS): an event call's link. Not
				// entered yet sends nothing.
				if ( !localGid ) return null;
				return sendFrame( eventJoinRequest( command ) );
			}
			if ( command.kind === "title-window" ) {
				// The Title window's ask (#3502): 0x7FDB, empty body.
				// Not entered yet sends nothing.
				if ( !localGid ) return null;
				return sendFrame( { opcode: OP_TITLE_WINDOW_REQUEST, payload: new Uint8Array( 0 ) } );
			}
			if ( command.kind === "achievement-window" ) {
				// The Achievement page's ask (#6176): 0x7FE0, empty body.
				if ( !localGid ) return null;
				return sendFrame( { opcode: OP_ACHIEVEMENT_WINDOW_REQUEST, payload: new Uint8Array( 0 ) } );
			}
			if ( command.kind === "title-choose" ) {
				// The Title window's choice (#3502): 0x7FDD, one u32 id
				// (0 untitles). The wearer's own 0x3FC3 echo answers;
				// the watch in title-window.ts confirms it from there.
				if ( !localGid ) return null;
				const payload = new Uint8Array( 4 );
				new DataView( payload.buffer ).setUint32( 0, command.id, true );
				titleWindow.noteChoose( command.id );
				return sendFrame( { opcode: OP_TITLE_CHOOSE, payload } );
			}
			if ( command.kind === "caravan-hire-close" ) {
				caravanHire.clear();
				return null;
			}
			if ( command.kind === "local-notice" ) {
				// A refusal the UI found before sending (guild-names.ts) joins the
				// notices the server's refusals use, so both show alike.
				notices = [ ...notices.slice( -99 ), { ...command.notice, sequence: ++noticeSequence } ];
				return null;
			}
			if ( command.kind === "berserk" ) {
				if ( !localGid || feedback.gauge() !== 5 ) return null;
				const request = sendFrame( { opcode: BERSERK_REQUEST_OPCODE, payload: Uint8Array.of( 1 ) } );
				berserkPending = true;
				return request;
			}
			if ( command.kind === "cast-motion" ) {
				castMotionEnds.report( command.reports );
				return null;
			}
			if ( command.kind === "effect-cancel" ) {
				const { skillId, token } = command;
				if (
					!Number.isInteger( skillId ) || skillId <= 0 || skillId > 0xffffffff ||
					!Number.isInteger( token ) || token < 0 || token > 0xffffffff
				) throw Error( "Invalid effect cancellation identity" );
				// Expiry/teardown can win the worker queue race after a UI click.
				if (
					!combat.state().attachedEffects.some( e =>
						e.gid === localGid && e.skill === skillId && (!token || e.token === token)
					)
				) return null;
				// 6FD710: skill identity, optional nonzero instance, zero tail.
				const payload = new Uint8Array( token ? 11 : 7 ), v = new DataView( payload.buffer );
				payload[0] = 1;
				payload[1] = 5;
				v.setUint32( 2, skillId, true );
				if ( token ) v.setUint32( 6, token, true );
				return sendFrame( { opcode: TARGET_INTERACT_OPCODE, payload } );
			}
			if ( command.kind === "minimap-floors" ) {
				movement.minimapFloors( command.poses );
				return null;
			}
			if ( command.kind === "return-cancel" ) {
				if ( localGid && returnScroll?.skillId ) {
					// 6FFFE9 passes zero for the optional instance; the delay cancel
					// button addresses the repair skill, unlike a buff-icon click.
					const payload = new Uint8Array( 7 );
					payload[0] = 1;
					payload[1] = 5;
					const view = new DataView( payload.buffer );
					view.setUint32( 2, returnScroll.skillId, true );
					return sendFrame( { opcode: TARGET_INTERACT_OPCODE, payload } );
				}
				return localGid && returnScroll ?
					sendFrame( { opcode: RETURN_CANCEL_REQUEST_OPCODE, payload: new Uint8Array( 0 ) } ) :
					null;
			}
			if ( command.kind === "gathering-cancel" ) {
				quests.cancelGathering();
				return null;
			}
			if (
				combat.guidedActive( localGid, now ) &&
				[ "move", "ground-move", "attack", "skill", "pickup" ].includes( command.kind )
			) return null;
			if (
				now < groundSkillMoveSuppressUntil &&
				(command.kind === "move" || command.kind === "ground-move") &&
				local?.movementMode !== MOVEMENT_SEATED
			) {
				// The 500 ms send cooldown (+0x48) holds the click's goal,
				// as the native controller holds it: the click walks at
				// the window's end instead of dying here. A seated click
				// falls through: the native handler stands before any goal
				// is stored (0x6933bd), window or not.
				holdGroundClick( command );
				return null;
			}
			if (
				teleportMode === 1 && [ "move", "ground-move", "attack", "skill", "pickup" ].includes( command.kind )
			) return null;
			if (
				[ "move", "ground-move", "select", "npc-close", "attack", "skill", "pickup" ].includes( command.kind )
			) approach = interactionApproachTransition( approach, { kind: "cancel" } );
			if ( command.kind === "recall-appoint" ) {
				const target = targeting.state(), conversation = npcConversation.state();
				if (
					!localGid || local?.appearanceState?.[0] === 2 || target.targetPending ||
					conversation.phase !== "menu" || conversation.gid !== command.gid ||
					target.target !== command.gid || !((target.targetCapabilities ?? 0) & 0x40)
				) return null;
				return sendFrame( recallAppointmentRequest( command.gid ) );
			}
			if ( command.kind === "npc-close" ) return endNpcInteraction( now );
			// The Forgotten World attendants (party-recall.ts). The exit and
			// roster rows carry the conversation's NPC gid; the pick a roster
			// gid; the answer the prompt's serial and the local player's gid.
			if ( command.kind === "temple-exit" ) return sendFrame( attendantExitRequest( command.gid ) );
			if ( command.kind === "party-recall-roster" ) return sendFrame( recallRosterRequest( command.gid ) );
			if ( command.kind === "party-recall-pick" ) return sendFrame( recallPickRequest( command.gid ) );
			if ( command.kind === "guild-recall-answer" ) return guildRecallAnswer( command.accept );
			if ( command.kind === "party-recall-answer" ) {
				if ( !social.partyRecallPrompt || !localGid ) return null;
				const request = recallAnswerRequest(
					social.partyRecallPrompt.serial,
					localGid,
					command.accept
				);
				social = withoutPartyRecallPrompt( social );
				dirty = true;
				return sendFrame( request );
			}
			if ( command.kind === "job-join" || command.kind === "job-withdraw" || command.kind === "job-alias" ) {
				// The job menu exists only on the selected guild NPC (5D79E0).
				if ( !localGid || targeting.state().target !== command.gid ) throw Error( "Select a job guild NPC" );
				return sendFrame(
					command.kind === "job-join" ?
						jobJoinRequest( command.gid, command.job ) :
						command.kind === "job-withdraw" ?
						jobWithdrawRequest( command.gid ) :
						jobAliasRequest( command.gid, command.mode, command.alias )
				);
			}
			if ( command.kind === "job-outcome" || command.kind === "job-previous" ) {
				// 5DA1B0 cases 0x24/0x25 and 0x26, on the selected guild NPC.
				if ( !localGid || targeting.state().target !== command.gid ) throw Error( "Select a job guild NPC" );
				return sendFrame(
					command.kind === "job-outcome" ?
						jobOutcomeRequest( command.gid, command.mode ) :
						jobPrevInfoRequest( command.gid )
				);
			}
			if ( command.kind === "job-rank" ) {
				// 5DA1B0 cases 0x22/0x23: a cached list opens its window at once;
				// otherwise 0x737E asks for it and the answer opens it.
				if ( !localGid || targeting.state().target !== command.gid ) throw Error( "Select a job guild NPC" );
				const rankJob = command.job, rankKind = command.rank;
				if ( jobRanks.lists.some( l => l.job === rankJob && l.kind === rankKind ) ) {
					jobRanks = {
						...jobRanks,
						opened: { job: rankJob, kind: rankKind, sequence: (jobRanks.opened?.sequence ?? 0) + 1 }
					};
					dirty = true;
					return null;
				}
				return sendFrame( jobRankRequest( command.gid, rankJob, rankKind ) );
			}
			if ( command.kind === "fortress-schedule" || command.kind === "fortress-staff" ) {
				const target = targeting.state();
				if ( !localGid || target.target !== command.gid || !((target.targetCapabilities ?? 0) & 0x400000) ) {
					throw Error( "Select a fortress manager" );
				}
				return sendFrame(
					fortressInteraction(
						command.gid,
						command.kind === "fortress-schedule" ? 5 : command.flag === undefined ? 3 : 4,
						command.fortress,
						command.kind === "fortress-staff" ? command.flag : undefined
					)
				);
			}
			if (
				command.kind === "fortress-tax" || command.kind === "fortress-tax-rate" ||
				command.kind === "fortress-tax-collect"
			) {
				// 5D8930 action 0x33 row 1 and CIFTaxManagement_OnMsgBoxResult (664CE0).
				const target = targeting.state();
				if ( !localGid || target.target !== command.gid || !((target.targetCapabilities ?? 0) & 0x400000) ) {
					throw Error( "Select a fortress manager" );
				}
				return sendFrame(
					fortressServiceRequest( {
						target: command.gid,
						action: command.kind === "fortress-tax" ? 0 : command.kind === "fortress-tax-rate" ? 1 : 2,
						fortress: command.fortress,
						word: command.kind === "fortress-tax-rate" ? command.rate : undefined,
						gold: command.kind === "fortress-tax-collect" ? command.gold : undefined
					} )
				);
			}
			if ( command.kind === "fortress-intro-query" || command.kind === "fortress-intro-set" ) {
				// The manager's introduction doors (#5341): the same
				// manager grant as the tax window, the family's own
				// actions; the server refuses everyone but the holder.
				const target = targeting.state();
				if ( !localGid || target.target !== command.gid || !((target.targetCapabilities ?? 0) & 0x400000) ) {
					throw Error( "Select a fortress manager" );
				}
				return sendFrame(
					fortressServiceRequest( {
						target: command.gid,
						action: command.kind === "fortress-intro-query" ? FORTRESS_INTRO_QUERY : FORTRESS_INTRO_SET,
						fortress: command.fortress,
						text: command.kind === "fortress-intro-set" ? command.text : undefined
					} )
				);
			}
			if ( command.kind === "fortress-blessing" ) {
				// Later-native (#4980): the same manager grant as the tax window.
				const target = targeting.state();
				if ( !localGid || target.target !== command.gid || !((target.targetCapabilities ?? 0) & 0x400000) ) {
					throw Error( "Select a fortress manager" );
				}
				return sendFrame(
					fortressServiceRequest( {
						target: command.gid,
						action: FORTRESS_BLESSING,
						fortress: command.fortress,
						reference: command.blessing
					} )
				);
			}
			if (
				command.kind === "fortress-dungeon-query" || command.kind === "fortress-dungeon-create" ||
				command.kind === "fortress-dungeon-enter"
			) {
				// The manager's cave doors (#5880): the same manager
				// grant as the tax window, the family's own actions.
				const target = targeting.state();
				if ( !localGid || target.target !== command.gid || !((target.targetCapabilities ?? 0) & 0x400000) ) {
					throw Error( "Select a fortress manager" );
				}
				return sendFrame(
					fortressServiceRequest( {
						target: command.gid,
						action: command.kind === "fortress-dungeon-query" ?
							FORTRESS_DUNGEON_QUERY :
							command.kind === "fortress-dungeon-create" ?
							FORTRESS_DUNGEON_CREATE :
							FORTRESS_DUNGEON_ENTER,
						fortress: command.fortress
					} )
				);
			}
			if ( command.kind === "fortress-structure" ) {
				// 5D8930 action 0x32 row 2 (the list) and CIFFortressMap_OnConfirmMsgBox
				// (65CD80): the selected battle aide (function 0x1000000) stages the
				// fortress, the zone and the tower type.
				const target = targeting.state();
				if (
					!localGid || target.target !== command.gid ||
					!((target.targetCapabilities ?? 0) & FORTRESS_AIDE_CAPABILITY) ||
					![ FORTRESS_STRUCTURE_LIST, FORTRESS_STRUCTURE_UPGRADE, FORTRESS_STRUCTURE_REPAIR ].includes(
						command.action
					)
				) throw Error( "Select the fortress battle aide" );
				return sendFrame(
					fortressServiceRequest( {
						target: command.gid,
						action: command.action,
						fortress: command.fortress,
						reference: command.action === FORTRESS_STRUCTURE_LIST ? undefined : command.zone,
						flag: command.action === FORTRESS_STRUCTURE_UPGRADE ? command.type : undefined
					} )
				);
			}
			if ( command.kind === "fortress-dismantle" ) {
				// CIFTargetWindowFortressStructure_OnMsgBoxResult (517CA0) sends
				// {target, 0x16 or 0x17, fortress} for the selected object.
				if (
					!localGid || targeting.state().target !== command.gid ||
					(command.action !== FORTRESS_DISMISS && command.action !== FORTRESS_DEMOLISH)
				) throw Error( "Select the structure to remove" );
				return sendFrame(
					fortressServiceRequest( {
						target: command.gid,
						action: command.action,
						fortress: command.fortress
					} )
				);
			}
			if ( command.kind === "fortress-production" ) {
				// 5D8C86 action 0x36 row 1 (smith) / 0x37 row 1 (trainer) and the
				// production window's start, cancel and collect: the NPC must offer
				// the staff member's function (0x1A smith, 0x1B trainer).
				const staff = fortressProductionStaff( command.action );
				const target = targeting.state(), bit = staff === "trainer" ? 0x4000000 : 0x2000000;
				if (
					!staff || !localGid || target.target !== command.gid || !((target.targetCapabilities ?? 0) & bit)
				) {
					throw Error( "Select a fortress smith or trainer" );
				}
				const production = command.action === fortressProductionAction( staff, FORTRESS_PRODUCTION_QUERY ) ?
					fortressProductionQuery( fortress.production, staff, command.queryId, command.fortress ) :
					fortress.production;
				const frame = sendFrame( fortressServiceRequest( {
					target: command.gid,
					action: command.action,
					fortress: command.fortress,
					reference: command.reference,
					word: command.count,
					stackLimit: command.stackLimit
				} ) );
				fortress = { ...fortress, production };
				return frame;
			}
			if ( command.kind === "fortress-war-status" || command.kind === "fortress-war-apply" ) {
				// The official's row exists only on the selected official (0x800000).
				const target = targeting.state();
				if ( !localGid || target.target !== command.gid || !((target.targetCapabilities ?? 0) & 0x800000) ) {
					throw Error( "Select a fortress official" );
				}
				return sendFrame(
					command.kind === "fortress-war-status" ?
						fortressInteraction( command.gid, FORTRESS_WAR_STATUS ) :
						fortressInteraction(
							command.gid,
							command.withdraw ? FORTRESS_WAR_WITHDRAW : FORTRESS_WAR_APPLY,
							command.fortress,
							command.request
						)
				);
			}
			if ( command.kind === "fortress-gate" ) {
				// 5D8E45: the pulley row exists only on the selected gate
				// pulley (capability 0x40000000); the window's role test
				// stays in the HUD. The click latches the requested state.
				const target = targeting.state();
				if (
					!localGid || target.target !== command.gid ||
					!((target.targetCapabilities ?? 0) & FORTRESS_GATE_PULLEY_CAPABILITY)
				) throw Error( "Select a fortress gate pulley" );
				const frame = sendFrame(
					fortressServiceRequest( {
						target: command.gid,
						action: 0x15,
						fortress: command.fortress,
						word: command.state
					} )
				);
				targeting.noteGateRequest( command.state );
				return frame;
			}
			if ( command.kind === "storage-open" ) {
				const target = targeting.state();
				// The storage row exists only on a selected warehouse NPC (0x4).
				if ( !localGid || target.target !== command.gid || !((target.targetCapabilities ?? 0) & 4) ) {
					// The HUD hid the window on the click; a refusal owes it a
					// newer receipt marked shown, or that hide is never lifted.
					npcConversation.showWindow();
					throw Error( "Select a warehouse NPC" );
				}
				npcConversation.hideWindow();
				dirty = true;
				targeting.serviceRequested( command.gid, true );
				storage.open( command.gid );
				return null;
			}
			if ( command.kind === "storage-open-guild" ) {
				const target = targeting.state();
				// The warehouse row exists only on a selected guild manager (0x4000).
				if ( !localGid || target.target !== command.gid || !((target.targetCapabilities ?? 0) & 0x4000) ) {
					// The HUD hid the window on the click; a refusal owes it a
					// newer receipt marked shown, or that hide is never lifted.
					npcConversation.showWindow();
					throw Error( "Select a guild manager" );
				}
				// 5DA1B0 @5da261: with the 0x4000 capability proven by the
				// row above, a guild under the level prints the limit on the
				// guide and the centre banner (67a600 @5db134, 67d030
				// @5da2ae) and sends nothing. Native bug, fixed: the v1.150
				// client compares with 3 ("must be 3 or higher") while its own
				// menu row says level 2 (UIIT_CTL_GUILD_WAREHOUSE) and the
				// server admits level 2 (domain.GuildStorageMinLevel, a 30-slot
				// warehouse), so a level 2 guild was offered storage and then
				// refused. The gate follows the server, with the client's own
				// level 2 line (BR-261127-1322-3980).
				if ( social.guild && social.guild.level < GUILD_STORAGE_MIN_LEVEL ) {
					npcConversation.showWindow();
					notices = [
						...notices.slice( -99 ),
						{
							key: "UIIT_MSG_GUILD_WAREHOUSE_LIMIT",
							value: 0,
							nativeType: 0,
							notificationBanner: true,
							sequence: ++noticeSequence
						}
					];
					return null;
				}
				npcConversation.hideWindow();
				dirty = true;
				targeting.serviceRequested( command.gid, true );
				storage.openGuild( command.gid );
				return null;
			}
			if ( command.kind === "compensation-dismiss" ) {
				social = { ...social, compensation: undefined };
				dirty = true;
				return null;
			}
			if ( command.kind === "storage-close" ) {
				storageTakeAll.cancel();
				storage.close();
				dirty = true;
				return null;
			}
			if ( command.kind === "storage-move" ) {
				const room = storage.state();
				if ( !room ) throw Error( "Storage room is not open" );
				return inventory.storageMove( room, command.move, now, cosItemCaps );
			}
			if ( command.kind === "storage-take-all" ) {
				const room = presentedStorage(), plan = command.plan;
				if ( !plan ) {
					dirty = storageTakeAll.cancel() || dirty;
					return null;
				}
				if (
					!storageTakeAllRule || room?.phase !== "open" || room.npc !== plan.npc ||
					!!room.guild !== plan.guild || storageTakeAll.active() || inventory.state().inventoryPending
				) return null;
				inventorySort.cancel();
				petBagRun.cancel();
				storageTakeAll.start( command.direction, plan );
				dirty = true;
				return null;
			}
			if ( command.kind === "npc-talk" || command.kind === "npc-withdraw" || command.kind === "npc-choice" ) {
				const target = targeting.state(), conversation = npcConversation.state();
				try {
					// The withdrawal row asks for its own capability (0x200,
					// row 0x16); talk and choice ride the talk bit (2).
					const capability = command.kind === "npc-withdraw" ? 0x200 : 2;
					if (
						!localGid || target.targetPending || conversation.phase === "closed" ||
						conversation.gid !== target.target || !((target.targetCapabilities ?? 0) & capability)
					) throw Error( "Select an available talking NPC" );
					if ( command.kind === "npc-talk" ) npcConversation.talk( now );
					else if ( command.kind === "npc-withdraw" ) npcConversation.withdraw( now );
					else npcConversation.choose( command.choice, now );
				} catch ( error ) {
					// A click that fails before sending leaves no frame
					// behind: name it in the log (the session's error
					// publish still runs on the rethrow) rather than
					// letting it vanish (#2293).
					console.warn( `[SRO npc] ${command.kind} refused before sending: ${String( error )}` );
					throw error;
				}
				return null;
			}

			if ( command.kind === "npc-event-exchange" ) {
				const target = targeting.state(), conversation = npcConversation.state();
				// Row 0x15's click: 7026B0 sends whether or not the
				// bag holds the red socks - its scan (702728) is never
				// tested, the empty bag, a match and the exhausted
				// scan all reach the send block gated only by the
				// opcode's sendability; whether socks are held is the
				// server's business, answered 2/3 (ERROR_SOCKS). So
				// the port's only terms are the row's own existence:
				// the capability, the conversation standing on the
				// target, and the phase test - while an exchange is
				// waiting (or its answer window lapsed into uncertain)
				// the row click stays silent, since the native send
				// has no waiting state to re-enter and exchange()
				// would throw. Every failed term just does nothing.
				if (
					!localGid || target.targetPending ||
					(conversation.phase !== "menu" && conversation.phase !== "ready") ||
					conversation.gid !== target.target ||
					!((target.targetCapabilities ?? 0) & EVENT_EXCHANGE_FUNCTION)
				) return null;
				npcConversation.exchange( now );
				return null;
			}

			if ( command.kind === "jobwar-teleport" ) {
				return localGid ?
					sendFrame( { opcode: OP_JOB_WAR_TELEPORT, payload: new Uint8Array( 0 ) } ) :
					null;
			}

			if ( command.kind === "gm-command" ) {
				if ( !eligibility.gm || !localGid ) return null;
				const frame = gmRequest(
					command.line,
					gmItems,
					local?.heading ?? 0,
					{ monster: worldReferences.monster, targetGid: targeting.selectionIntent() }
				);
				if ( frame ) return sendFrame( frame );
				// The client-local family (gm-local-commands.ts): commands
				// 509CF0 executes without a 0x75B6 frame. The chat text,
				// window and gacha arms are the UI's; here run the casts
				// and the waypoints, whose state this worker owns.
				const localCommand = gmLocalCommand( command.line );
				if ( !localCommand ) return null;
				/*
				================
				gmPrint

				A console line the client itself answers (waypoint prints):
				the same gmReplies lane the 0xB5B6 consumer feeds.
				================
				*/
				const gmPrint = ( text: string ) => {
					gmReplies = [ ...gmReplies.slice( -99 ), { console: true, text, sequence: ++gmSequence } ];
					dirty = true;
				};
				switch ( localCommand.type ) {
					case "useskill":
					case "gmskill": {
						// 6FCD50: cast through the ordinary press door at the
						// current selection, with no learned-binding check -
						// the console names the skill, the server admits it.
						const skillId = localCommand.type === "useskill" ?
							localCommand.skillId :
							catalog.find( row => row.name === "SKILL_OP_HARMONY_A_01" )?.id ?? 0;
						if ( !skillId ) return null;
						const metadata = catalog.find( row => row.id === skillId );
						const targetGid = targeting.selectionIntent();
						const castFrame = targetGid ? combat.skill( skillId, targetGid ) : combat.skill( skillId );
						if ( metadata?.haltsWalk && pressAdmitted( metadata, local ) ) movement.holdForCast( now );
						predictCast( metadata, undefined, local, now );
						return sendSkillPress(
							castFrame,
							skillId,
							now,
							pressAdmitted( metadata, local ) ? "cast" : null
						);
					}
					case "addwp": {
						if ( !local ) return null;
						const added = gmWaypointAdd( gmWaypoints, {
							name: localCommand.name,
							regionId: local.regionId,
							x: local.x,
							y: local.y,
							z: local.z,
							heading: local.heading
						} );
						gmWaypoints = added.waypoints;
						for ( const print of added.prints ) gmPrint( print );
						return null;
					}
					case "delwp": {
						const deleted = gmWaypointDelete( gmWaypoints, localCommand.name );
						gmWaypoints = deleted.waypoints;
						for ( const print of deleted.prints ) gmPrint( print );
						return null;
					}
					case "showwp": {
						for ( const print of gmWaypointShow( gmWaypoints ) ) gmPrint( print );
						return null;
					}
					case "warpwp": {
						const warp = gmWaypointWarpFrame( gmWaypoints, localCommand.name );
						for ( const print of warp.prints ) gmPrint( print );
						return warp.frame ? sendFrame( warp.frame ) : null;
					}
					default:
						return null;
				}
			}
			if ( command.kind === "debug-weather" ) {
				// The console's weather rows drive the console weather
				// slot (event-environment.ts), behind the same GM gate
				// as the gm-command family.
				if ( !eligibility.gm ) return null;
				environment = debugWeather( environment, command.mode, command.amount );
				dirty = true;
				return null;
			}
			if ( command.kind === "rebirth" ) {
				if ( local?.gid !== localGid || local?.appearanceState?.[0] !== 2 ) return null;
				if ( command.choice !== 1 && command.choice !== 2 ) throw Error( "Invalid rebirth choice" );
				if ( command.choice === 2 && (progression.level === undefined || progression.level > 10) ) return null;
				// Native 697215 sends 32DC without an opcode-group lock: CC9054 only
				// registers 7338/B338. Silent refusals must leave later clicks usable.
				// The server serializes revival and rejects already-living actors.
				const frame = { opcode: LOCAL_REBIRTH_REQUEST_OPCODE, payload: Uint8Array.of( command.choice ) };
				send( frame );
				// CTF reports the camp wait only after the server queues it.
				return frame;
			}
			if (
				local?.appearanceState?.[0] === 2 &&
				[ "move", "ground-move", "attack", "skill", "pickup", "cos-attack" ].includes( command.kind )
			) return null;
			// 698740 opens with CGInterface_IsInteractionBlocked (67D090): while an NPC
			// talk, shop or storage holds the interaction lock (+0x4F4), an alchemy,
			// stall, gacha or stall-network window is open, or a delay row that locks
			// input runs, a world click neither walks, attacks nor picks up.
			if (
				interactionBlocked() &&
				[ "move", "ground-move", "attack", "pickup", "cos-attack" ].includes( command.kind )
			) return null;
			// That lock refuses a world click's select too. A portrait (6813E0) and
			// the target window's X (582020) change only the shown target there,
			// apart from the NPC the window trades with; here both are the target,
			// so the NPC stays selected.
			if (
				npcConversation.interactionLocked() && (command.kind === "release-target" ||
					command.kind === "select" && command.gid !== targeting.state().target)
			) return null;
			// INFERENCE (#3433): a stall or an open exchange pins the player as
			// the server does (action PlayerInteractionLocked): no walk, attack
			// or skill, so a teleport cannot carry it out. Nothing is sent, so
			// nothing is predicted and snapped back.
			if (
				inventory.tradePinned() &&
				[ "move", "ground-move", "attack", "skill", "pickup", "cos-attack" ].includes( command.kind )
			) return null;
			// 6932D7..69338D: a ground click cancels a running action and a
			// logout countdown before the seated and navigation checks.
			if ( command.kind === "ground-move" || command.kind === "move" ) {
				cancelActionForMovement();
				if ( command.kind === "ground-move" && command.departing ) sendFrame( logoutCancelRequest() );
			}
			if ( (frozen() || movementDropped( now )) && [ "move", "ground-move" ].includes( command.kind ) ) {
				return null;
			}
			// 693392..6933bd ground click / 692d07..692d1e entity click:
			// seated interaction requests stand and RETURNS before any
			// goal is stored, so the click is dropped, not walked later;
			// it must not also predict travel.
			if (
				local?.movementMode === MOVEMENT_SEATED &&
				[ "move", "ground-move", "select", "attack", "pickup" ].includes( command.kind )
			) {
				return sendFrame( { opcode: MOTION_STATE_REQUEST_OPCODE, payload: Uint8Array.of( 4 ) } );
			}

			// A committed search (637CF0 @637FC3) answers once: the
			// same filter the render path runs, asked over the rows;
			// an empty collection prints PSEARCH_NORESULT. Nothing is
			// stored - the active search is already the window's.
			if ( command.kind === "party-match-search" ) {
				const leaderName = social.leader ?
					social.members.find( member => member.id === social.leader )?.name ?? "" :
					"";
				if ( !partyMatchRows( partyMatching.rows, command.filter, "id", false, leaderName ).length ) {
					const notice = partyMatchNoResultNotice();
					notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					dirty = true;
				}
				return null;
			}

			// Port-only (SRO_V1696_SOCIAL): the v1.696 member card. Only a shard
			// that publishes the switch answers, so nothing is sent without it.
			if ( command.kind === "party-match-card" || command.kind === "party-match-card-close" ) {
				if ( command.kind === "party-match-card" && !v1696SocialRule ) return null;
				if ( partyMatchOvertaken( partyMatching, command ) ) return null;
				const next = partyMatchCardRequest( partyMatching, command );
				if ( next.frame ) send( next.frame );
				partyMatching = next.state;
				dirty = true;
				return next.frame;
			}
			if (
				command.kind === "party-match-page" || command.kind === "party-match-join" ||
				command.kind === "party-match-register" || command.kind === "party-match-modify" ||
				command.kind === "party-match-delete" || command.kind === "party-match-answer" ||
				command.kind === "party-match-auto" || command.kind === "party-match-auto-stop"
			) {
				if (
					(command.kind === "party-match-register" || command.kind === "party-match-modify") &&
					!partyPurposeAllowed( partyActiveJob( inventory.state().inventory ), command.registration.purpose )
				) return null;
				if ( partyMatchOvertaken( partyMatching, command ) ) return null;
				// The register validator (6356A0): first match prints
				// a type-4 line and nothing is sent. Modify skips it -
				// a listing exists by construction there.
				if ( command.kind === "party-match-register" ) {
					const refusal = partyMatchRegisterNotice( {
						listed: !!partyMatching.own,
						inParty: social.members.length > 0,
						master: !!social.leader && social.leader === social.self,
						partyFull: partyIsFull( social.members.length, social.options ),
						level: progression.level ?? 1
					} );
					if ( refusal ) {
						notices = [ ...notices.slice( -99 ), { ...refusal, sequence: ++noticeSequence } ];
						dirty = true;
						return null;
					}
				}
				const next = partyMatchRequest( partyMatching, command, now, levelCap );
				if ( command.kind === "party-match-auto" ) {
					if ( next.frame ) {
						// A sent round announces itself at once
						// (63B383); the answer path reports the
						// chain from the first answer on.
						const notice = partyMatchAutoStartNotice();
						notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
						dirty = true;
						partyMatchAutoSession = true;
					} else if ( next.state.result === 2 ) {
						// An auto round with nobody to ask (63B130
						// @63B327) prints once and sends nothing.
						const notice = partyMatchNoResultNotice();
						notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
						dirty = true;
					}
				}
				if ( command.kind === "party-match-auto-stop" ) partyMatchAutoSession = false;
				if ( next.frame ) send( next.frame );
				partyMatching = next.state;
				return next.frame;
			}
			if ( command.kind === "academy-notice" ) {
				if ( !academy || !localGid ) throw Error( "Academy session is not initialized" );
				const frame = academyNoticeRequest( command.subject, command.contents );
				if ( frame ) return sendFrame( frame );
				const notice = constantNativeNotice( 0x1d, 0x17 );
				if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
				dirty = true;
				return null;
			}
			if ( command.kind === "academy-open" ) {
				if ( !academy || !localGid ) throw Error( "Academy session is not initialized" );
				// 5D26F0 case 6: the confirm's Yes prints OPEN_GOLD and sends
				// nothing while the balance is under the fee.
				if ( BigInt( progression.gold ?? "0" ) < BigInt( ACADEMY_OPEN_FEE ) ) {
					notices = [ ...notices.slice( -99 ), {
						key: "UIIT_MSG_TC_ERROR_OPEN_GOLD",
						value: 0,
						sequence: ++noticeSequence
					} ];
					dirty = true;
					return null;
				}
				return sendFrame( academyOpenRequest() );
			}
			if (
				command.kind === "academy-page" || command.kind === "academy-join" ||
				command.kind === "academy-register" || command.kind === "academy-modify" ||
				command.kind === "academy-delete"
			) {
				if ( !academy || !localGid ) throw Error( "Academy session is not initialized" );
				const next = academyRequest( academy, command, progression.level );
				send( next.frame );
				academy = command.kind === "academy-join" ? { ...next.state, joinStarted: now } : next.state;
				return next.frame;
			}
			if ( command.kind === "academy-join-answer" ) {
				// The master's box (academy-join.ts); a request already
				// answered by its timer sends nothing.
				if ( !academy?.joinRequest ) return null;
				const frame = academyJoinAnswer( academy.joinRequest, command.accept );
				academy = { ...academy, joinRequest: null };
				dirty = true;
				return sendFrame( frame );
			}
			if ( command.kind === "academy-honor-rank" ) {
				// 5D9CF0 row 0x2E sends 0x72D0 with the selected storage NPC's GID.
				if ( !academy || !localGid || targeting.state().target !== command.gid ) {
					throw Error( "Select a storage NPC" );
				}
				return sendFrame( academyHonorRankRequest( command.gid ) );
			}
			if ( command.kind === "academy-invite" ) {
				// 5C4FD0 -> 702C90: another player, never the sender.
				if ( !academy || !localGid ) throw Error( "Academy session is not initialized" );
				if ( !command.gid || command.gid === localGid ) return null;
				return sendFrame( academyInviteRequest( command.gid ) );
			}
			if ( command.kind === "academy-disband" ) {
				if ( !academy || !localGid ) throw Error( "Academy session is not initialized" );
				return sendFrame( academyDisbandRequest() );
			}
			if ( command.kind === "academy-leave" ) {
				if ( !academy || !localGid ) throw Error( "Academy session is not initialized" );
				return sendFrame( academyLeaveRequest() );
			}
			if ( command.kind === "academy-graduate" ) {
				if ( !academy || !localGid ) throw Error( "Academy session is not initialized" );
				return sendFrame( academyGraduateRequest( command.satisfaction ) );
			}
			if ( command.kind === "academy-kick" ) {
				if ( !academy || !localGid ) throw Error( "Academy session is not initialized" );
				return sendFrame( academyKickRequest( command.name ) );
			}
			if ( command.kind === "academy-compulsory-graduate" ) {
				if ( !academy || !localGid ) throw Error( "Academy session is not initialized" );
				return sendFrame( academyCompulsoryGraduateRequest( command.name ) );
			}
			if ( command.kind === "academy-pass-buff" ) {
				if ( !academy || !localGid ) throw Error( "Academy session is not initialized" );
				return sendFrame( academyPassBuffRequest() );
			}
			// 6A5570: an unnamed pet's one name (pet-name.ts); the client's own
			// checks ran in the name box.
			if ( command.kind === "cos-name" ) {
				const record = cosRecords.get( command.gid );
				if ( !record || record.dead || (record.band !== 3 && record.band !== 4) || record.name ) return null;
				return sendFrame( petNameRequest( command.gid, command.name ) );
			}
			if ( command.kind === "stat-increase" ) {
				if ( command.stat !== "str" && command.stat !== "int" ) throw Error( "Invalid stat allocation" );
				if ( !localGid || !local || (progression.statPoints ?? 0) < 1 ) return null;
				return sendFrame( { opcode: command.stat === "str" ? 0x727a : 0x7552, payload: new Uint8Array( 0 ) } );
			}
			if ( command.kind === "beginner-mark" ) {
				if ( !local || !localGid || typeof command.enabled !== "boolean" ) {
					throw Error( "Missing beginner mark authority" );
				}
				if ( (progression.maxLevel ?? progression.level ?? 255) > 19 && command.enabled ) return null;
				return sendFrame( {
					opcode: VISUAL_FLAGS_REQUEST_OPCODE,
					payload: Uint8Array.of( ((local.visualFlags ?? 0) & 2) | (command.enabled ? 1 : 0) )
				} );
			}
			if ( command.kind === "helper-mark" ) {
				// CGInterface_ExecuteActionCommand (695420) action 1011: toggle the
				// helper bit of the local +0x779 flags and send the whole byte.
				if ( !local || !localGid ) throw Error( "Missing helper mark authority" );
				return sendFrame( {
					opcode: VISUAL_FLAGS_REQUEST_OPCODE,
					payload: Uint8Array.of( ((local.visualFlags ?? 0) & 3) ^ 2 )
				} );
			}
			if ( command.kind === "auto-potion-save" ) {
				const next = autoPotionSettings( command.settings );
				const changed = ([ 0, 1, 2 ] as const).map( kind =>
					autoPotionChannelChanged( autoPotion, next, kind )
				);
				if ( !changed.some( Boolean ) && next.timing === autoPotion.timing ) return null;
				const frame = autoPotionSave( next );
				send( frame );
				autoPotion = next;
				for ( const kind of [ 0, 1, 2 ] as const ) {
					if ( changed[kind] ) potionTimers[kind] = { ...potionTimers[kind], active: false };
				}
				return frame;
			}
			if ( command.kind === "macro-switch" ) {
				// Confirm may bind the first potion and enable it in the same frame.
				// Run the normal admission checks only against acknowledged bindings.
				if ( unifiedPotionRecovery && command.macro === MACRO_POTION && sroMacro.saving( MACRO_POTION ) ) {
					enableAfterPotionSave = command.on;
					if ( command.on ) return null;
				}
				const macroLive = sroMacro.view();
				// 00dade90: town / empty-potion ON refuses before 0x7554.
				const inTown = macroRegionIsTown( movement.state().pose?.regionId ?? -1 );
				const refuse = macroLive ?
					macroSwitchRefuseNotice( command.macro, command.on, {
						inTown,
						potionHasItem: macroPotionHasRegisteredItem( macroLive.potion ) ||
							!!macroVigor?.[social.localName]?.item
					} ) :
					undefined;
				if ( refuse ) {
					api.notice( { key: refuse, value: 0, nativeType: 5 } );
					return null;
				}
				const frame = sroMacro.switchFrame( command.macro, command.on );
				if ( frame ) send( frame );
				return frame;
			}
			if ( command.kind === "macro-save" ) {
				const frame = sroMacro.saveFrame( command.macro, command.settings );
				if ( frame ) send( frame );
				return frame;
			}
			if ( command.kind === "guide-event" ) {
				if ( !guide || !localGid ) throw Error( "Guide session is not initialized" );
				const next = revealGuide( guide, command.event );
				if ( !next ) return null;
				send( next.frame );
				guide = next.state;
				return next.frame;
			}
			// Port-only beginner bubble (#5735): the dismissal acks the
			// bubble mask only; the popup lane's bits never move here.
			if ( command.kind === "bubble-guide-dismiss" ) {
				if ( !bubbleGuide || !localGid ) throw Error( "Bubble guide session is not initialized" );
				const next = dismissBubbleGuide( bubbleGuide, command.event );
				if ( !next ) return null;
				send( next.frame );
				bubbleGuide = next.state;
				return next.frame;
			}
			if (
				command.kind.startsWith( "alchemy-" ) || command.kind.startsWith( "gacha-" ) ||
				command.kind.startsWith( "magic-option-" )
			) {
				if ( !localGid ) throw Error( "Local player is not initialized" );
				if (
					command.kind === "gacha-exchange" &&
					(!entity || entity.kind !== "npc" || entity.refObjId !== 9252 ||
						targeting.state().target !== command.gid || targeting.state().targetPending)
				) throw Error( "Select the exchange operator" );
				if (
					command.kind === "gacha-open" &&
					(!entity || entity.kind !== "npc" || entity.refObjId !== 9251 ||
						targeting.state().target !== command.gid || targeting.state().targetPending)
				) throw Error( "Select the Magic Pang NPC" );
				// Row 0x2F exists only on a selected smith (0x80000000).
				if (
					command.kind === "magic-option-open" &&
					(targeting.state().target !== command.gid || targeting.state().targetPending ||
						!((targeting.state().targetCapabilities ?? 0) & AVATAR_MAGIC_OPTION_FUNCTION))
				) throw Error( "Select a smith" );
				if ( command.kind === "magic-option-take" || command.kind === "magic-option-grant" ) {
					const key = inventory.magicOptionItem( command );
					if ( key ) {
						notices = [ ...notices.slice( -99 ), { key, value: 0, sequence: ++noticeSequence } ];
						dirty = true;
					}
					return null;
				}
				const processCommand = command as import("@/engine/contracts/item-process").ItemProcessCommand;
				if ( processCommand.kind === "alchemy-start" ) {
					// 6220A0: a Material processing staging holding only
					// its slot-0 rondo or tablet, whichever page it is
					// (6220BB..6220EE), prints the no-dissolvable line and sends
					// nothing; 621D00 refuses a dissolve whose products
					// would not fit the bag. Both judge the staged window
					// before anything is sent, so they stand here, beside
					// the other client-side refusals.
					const state = inventory.state(), alchemyState = state.alchemy;
					if ( alchemyState.visible && !alchemyState.pending && !alchemyState.locked ) {
						if (
							[ "compound", "advanced", "dissolve" ].includes( processCommand.mode ) &&
							processCommand.slots.length === 1
						) {
							notices = [ ...notices.slice( -99 ), {
								key: "UIIT_MSG_ENCHANTERR_HAVE_NO_DISSOLVABLE_ITEM",
								value: 0,
								sequence: ++noticeSequence
							} ];
							dirty = true;
							return null;
						}
						if ( processCommand.mode === "dissolve" && processCommand.slots.length === 2 ) {
							const equipment = processCommand.slots
									.map( slot => state.inventory.find( row => row.slot === slot ) )
									.find( row => row !== undefined && isAlchemyEquipment( row.typeFlags ) ),
								needed = equipment ?
									dissolveNeededSlots(
										equipment.tooltip?.fields.price,
										equipment.tooltip?.fields.itemClass,
										equipment.magic.length
									) :
									null;
							if (
								needed !== null && state.inventorySlotCount !== undefined &&
								state.equipmentSlotCount !== undefined
							) {
								const bagRows = state.inventory.filter( row =>
									row.slot >= state.equipmentSlotCount! && row.slot < state.inventorySlotCount!
								).length;
								if ( state.inventorySlotCount - state.equipmentSlotCount - bagRows < needed ) {
									notices = [ ...notices.slice( -99 ), {
										key: "UIIT_MSG_ALCHEMY_NOT_ENOUGH_SLOT",
										value: needed,
										sequence: ++noticeSequence
									} ];
									dirty = true;
									return null;
								}
							}
						}
					}
				}
				if ( processCommand.kind === "alchemy-close" || processCommand.kind === "alchemy-cancel" ) {
					// 624060 prints the cancelled line when the compound
					// tab (mode 1) is cancelled busy, and 625550 when the
					// window closes on a reinforce operation in flight;
					// the other modes cancel silently.
					const before = inventory.state().alchemy,
						frame = inventory.process( processCommand, now );
					if (
						before.pending &&
						(before.mode === "compound" ||
							(processCommand.kind === "alchemy-close" &&
								(before.mode === "reinforce" || before.mode === "attribute" ||
									before.mode === "magic")))
					) {
						notices = [ ...notices.slice( -99 ), {
							key: "UIIT_MSG_ALCHEMY_CANCELED_COMPOUND",
							value: 0,
							sequence: ++noticeSequence
						} ];
						dirty = true;
					}
					return frame;
				}
				const processed = inventory.process( processCommand, now );
				if ( processCommand.kind === "magic-option-open" ) targeting.serviceRequested( processCommand.gid );
				// The talk menu ends the grant window's interaction; with no
				// menu left, the window's own close has to.
				if ( processCommand.kind === "magic-option-close" ) {
					const menu = npcConversation.state();
					const menuOpen = menu.phase !== "closed" && menu.gid === targeting.state().target;
					if ( !menuOpen && targeting.releaseService( now ) ) dirty = true;
				}
				return processed;
			}
			if ( command.kind === "inventory-sort" ) {
				if (
					!inventorySortRule ||
					![ "bag", "storage", "cos" ].includes( command.container ) ||
					command.container === "cos" && !cosRecords.has( command.gid ?? 0 )
				) throw Error( "Invalid inventory sort" );
				petBagRun.cancel();
				storageTakeAll.cancel();
				inventorySort.start( command.container, command.gid );
				return null;
			}
			if ( command.kind === "pet-bag-action" ) {
				const record = cosRecords.get( command.gid );
				if (
					!record || record.band !== PICK_PET_BAND || !record.inventory || record.dead || record.hp === 0 ||
					entity?.gid !== record.gid || entity.kind !== "cos" || entity.ownerGid !== localGid ||
					entity.refObjId !== record.refObjId ||
					(command.action !== "transfer" && command.action !== "sell")
				) throw Error( "Invalid pick pet bag action" );
				if ( command.action === "sell" && inventory.state().shop?.npc !== targeting.state().target ) {
					throw Error( "Merchant selection changed" );
				}
				inventorySort.cancel();
				storageTakeAll.cancel();
				petBagRun.start( command.action, command.gid );
				dirty = true;
				return null;
			}
			// A player's own inventory command ends a sort or pet bag run: the
			// container is theirs again, and runs never plan around a drag in flight.
			if ( INVENTORY_SORT_CANCELLERS.includes( command.kind ) ) {
				inventorySort.cancel();
				petBagRun.cancel();
				storageTakeAll.cancel();
			}
			if (
				[
					"inventory-move",
					"item-use",
					"skill-withdraw",
					"mastery-withdraw",
					"item-drop",
					"gold-drop",
					"shop-open",
					"shop-buy",
					"shop-sell",
					"shop-buyback"
				].includes( command.kind ) && inventory.state().inventoryPending
			) throw Error( "Inventory is busy" );
			if ( command.kind === "navigation" ) {
				movement.navigation( command.regionId, command.bundle, command.requestId );
				dirty = true; // Publish stationary grounding when navigation arrives.
				return null;
			}
			if ( !localGid ) {
				throw new Error( "Local player is not initialized" );
			}
			if ( command.kind === "flagwar-register" ) {
				const mode = targeting.state().targetFlagWarMode;
				if ( flagWarRequest || command.mode !== mode || (mode !== 1 && mode !== 2) ) return null;
				if ( mode === 1 && (progression.level ?? 0) < FLAG_WAR_LEVEL_MIN ) {
					const line = flagWarNotice( { type: "levelError" }, true, null );
					if ( line ) notices = [ ...notices.slice( -99 ), { ...line, sequence: ++noticeSequence } ];
					dirty = true;
					return null;
				}
				const sent = sendFrame( { opcode: FLAG_WAR_REGISTER_REQUEST_OPCODE, payload: new Uint8Array( 0 ) } );
				flagWarRequest = mode;
				return sent;
			}
			if ( command.kind === "battle-arena-apply" || command.kind === "battle-arena-cancel" ) {
				// Port-only (#3910): 0x74D3, only while the Experimental row
				// is on; the server answers on 0x34D2 (its 669350).
				if ( !battleArena.enabled() ) throw new Error( "Battle Arena is off" );
				return sendFrame(
					command.kind === "battle-arena-apply" ? arenaApplyRequest( command.apply ) : arenaCancelRequest()
				);
			}
			if ( command.kind === "cos-shop-buy" || command.kind === "cos-shop-sell" ) {
				const record = cosRecords.get( command.gid );
				if (
					!record || entity?.gid !== record.gid || entity.kind !== "cos" || entity.ownerGid !== localGid ||
					entity.refObjId !== record.refObjId
				) throw Error( "No owned COS shop authority" );
				if ( inventory.state().shop?.npc !== targeting.state().target ) {
					throw Error( "Merchant selection changed" );
				}
				// 570120: a specialty good bought into a non-transport COS
				// prints the line and sends nothing; the package slot is
				// judged by its first item, as there.
				if ( command.kind === "cos-shop-buy" ) {
					const tab = command.tab, slot = command.slot;
					const offer = inventory.state().shop?.offers.find(
						row => row.tab === tab && row.slot === slot
					);
					const bought = offer?.items?.[0] ?? offer?.previews?.[0];
					if ( bought && cosSpecialtyMoveRefused( bought.typeFlags, record.band ) ) {
						notices = [ ...notices.slice( -99 ), {
							key: "UIIT_MSG_COS_CANNOT_BUY_SPECIALTY_TO_INVENTORY",
							value: 0,
							sequence: ++noticeSequence,
							nativeType: 0
						} ];
						dirty = true;
						return null;
					}
				}
				// 5B2630/5B6CA0: a COS bag that is not the transport's cannot
				// trade at a shop at all and sends nothing; a trade good
				// bought into one keeps the specialty line above.
				if ( cosShopTradeRefused( record.band ) ) {
					notices = [ ...notices.slice( -99 ), {
						key: "UIIT_MSG_COSPETERR_CANT_TRADE_SHOP",
						value: 0,
						sequence: ++noticeSequence,
						nativeType: 0,
						notificationBanner: true
					} ];
					dirty = true;
					return null;
				}
				return inventory.cosTrade(
					record,
					command.kind === "cos-shop-buy",
					command.slot,
					command.quantity,
					command.kind === "cos-shop-buy" ? command.tab : 0,
					now
				);
			}
			if ( command.kind === "cos-transfer" ) {
				const record = cosRecords.get( command.gid );
				if (
					!record || entity?.gid !== record.gid || entity.kind !== "cos" || entity.ownerGid !== localGid ||
					entity.refObjId !== record.refObjId
				) throw Error( "No owned COS container authority" );
				// 567290/59B1D0: a specialty good moved into a non-transport
				// COS prints the line and sends nothing.
				if ( command.toCos ) {
					const source = command.source;
					const item = inventory.state().inventory.find( row => row.slot === source );
					if ( item && cosSpecialtyMoveRefused( item.typeFlags, record.band ) ) {
						notices = [ ...notices.slice( -99 ), {
							key: "UIIT_MSG_COS_CANNOT_BUY_SPECIALTY_TO_INVENTORY",
							value: 0,
							sequence: ++noticeSequence,
							nativeType: 0
						} ];
						dirty = true;
						return null;
					}
				}
				return inventory.transferCos(
					record,
					command.toCos,
					command.source,
					command.destination,
					now,
					cosItemCaps
				);
			}
			if ( command.kind === "cos-pickup" || command.kind === "cos-drop" ) {
				const record = cosRecords.get( command.gid );
				if (
					!record || entity?.gid !== record.gid || entity.kind !== "cos" || entity.ownerGid !== localGid ||
					entity.refObjId !== record.refObjId
				) throw Error( "No owned COS ground authority" );
				return inventory.cosGround(
					cosGroundRequest(
						record,
						command.kind === "cos-drop" ? "drop" : "pickup",
						command.kind === "cos-drop" ? command.slot : command.target
					),
					now
				);
			}
			if ( command.kind === "cos-inventory-move" ) {
				const record = cosRecords.get( command.gid );
				if (
					!record || entity?.gid !== record.gid || entity.kind !== "cos" || entity.ownerGid !== localGid ||
					entity.refObjId !== record.refObjId
				) throw Error( "No owned COS container authority" );
				// 6A8740: rearranging a specialty good inside a non-transport
				// COS prints the line and sends nothing.
				const source = command.source;
				const item = record.inventory?.find( row => row.slot === source );
				if ( item && cosSpecialtyMoveRefused( item.typeFlags, record.band ) ) {
					notices = [ ...notices.slice( -99 ), {
						key: "UIIT_MSG_COS_CANNOT_BUY_SPECIALTY_TO_INVENTORY",
						value: 0,
						sequence: ++noticeSequence,
						nativeType: 0
					} ];
					dirty = true;
					return null;
				}
				const frame = cosContainerRequest( record, command.source, command.destination, command.quantity );
				return inventory.cosMove( frame, now );
			}
			if ( command.kind === "cos-ride" ) {
				const record = cosRecords.get( command.gid );
				// Bands 1 and 2 ride natively; a band-3 COS rides only as a
				// Fellow while the shard runs SRO_FELLOW_RIDING (#4796) —
				// the server refuses every other band-3 kind, so the band
				// alone is the client's whole test here.
				const rideableBand = record !== undefined &&
					(vehicleBand( record.band ) || (fellowRiding && record.band === 3));
				if (
					!record || record.dead || record.hp === 0 || !rideableBand ||
					entity?.gid !== record.gid || entity.kind !== "cos" ||
					(record.band !== 1 && entity.ownerGid !== localGid) ||
					entity.refObjId !== record.refObjId || command.mounted === (local?.mountedOn === record.gid)
				) throw Error( "Invalid owned COS ride transition" );
				const payload = new Uint8Array( 5 );
				payload[0] = Number( command.mounted );
				new DataView( payload.buffer ).setUint32( 1, record.gid, true );
				return sendFrame( { opcode: COS_RIDE_REQUEST_OPCODE, payload } );
			}
			if ( command.kind === "fellow-loadout" ) {
				const record = cosRecords.get( command.gid );
				if ( !record || record.band !== 3 || record.dead || record.hp === 0 ) return null;
				return sendFrame( {
					opcode: COS_COMMAND_REQUEST_OPCODE,
					payload: fellowLoadoutCommand( command.gid, command.operation, command.position, command.slot )
				} );
			}
			if ( command.kind === "cos-training" ) {
				// Port-only, not native: the seven-byte F0 command (op, arg). The
				// server owns points, levels, ownership, gear and combat admission.
				const record = cosRecords.get( command.gid );
				if (
					!record || record.band !== 3 || record.dead || record.hp === 0 ||
					!Number.isInteger( command.operation ) || command.operation < 0 || command.operation > 6 ||
					!Number.isInteger( command.arg ) || command.arg < 0 || command.arg > 255
				) {
					throw Error( "No living attack pet or invalid training operation" );
				}
				const payload = new Uint8Array( command.operation === 2 ? 11 : 7 );
				new DataView( payload.buffer ).setUint32( 0, record.gid, true );
				payload[4] = 0xf0;
				payload[5] = command.operation;
				payload[6] = command.arg;
				if ( command.operation === 2 ) new DataView( payload.buffer ).setUint32( 7, command.target ?? 0, true );
				return sendFrame( { opcode: COS_COMMAND_REQUEST_OPCODE, payload } );
			}
			if ( command.kind === "cos-follow" || command.kind === "cos-cancel" ) {
				const record = cosRecords.get( command.gid );
				if (
					!record || (command.kind === "cos-follow" && (record.dead || record.hp === 0)) ||
					![ 3, 4 ].includes( record.band ) ||
					entity?.gid !== record.gid || entity.kind !== "cos" || entity.ownerGid !== localGid ||
					entity.refObjId !== record.refObjId || local?.mountedOn === record.gid
				) throw Error( "No eligible owned companion" );
				if ( command.kind === "cos-cancel" ) {
					// 6FF8C0 sends only the owned GID. Acknowledgement does not
					// remove the actor: the ordinary despawn owns that transition.
					const payload = new Uint8Array( 4 );
					new DataView( payload.buffer ).setUint32( 0, record.gid, true );
					return sendFrame( { opcode: COS_CANCEL_REQUEST_OPCODE, payload } );
				}
				// CosEntryPanel_SyncActiveState 6A2777 sends no target after tag 9.
				const payload = new Uint8Array( 5 );
				new DataView( payload.buffer ).setUint32( 0, record.gid, true );
				payload[4] = 9;
				// 6A2350 tag 9 clears the assist target (+0xAB2C).
				if ( petAssists.has( record.gid ) ) {
					const next = new Map( petAssists );
					next.delete( record.gid );
					petAssists = next;
				}
				return sendFrame( { opcode: COS_COMMAND_REQUEST_OPCODE, payload } );
			}
			if ( command.kind === "cos-pet-attack" ) {
				// 6A2350 case 2: an attack pet (class 3) attacks the player's target
				// with 0x769E [u32 pet][u8 2][u32 target] and remembers it at
				// +0xAB2C. A monster is always a target; a player or a pet arrives
				// only admitted by the core (player-attack.ts petPlayerAttack /
				// petCosAttack).
				// command.gid names the target; the record set holds only owned pets.
				const record = cosRecords.get( command.pet );
				if (
					!record || record.band !== 3 || record.dead || record.hp === 0 ||
					(entity?.kind !== "monster" && entity?.kind !== "player" && entity?.kind !== "cos")
				) {
					throw Error( "No attack pet or attackable target" );
				}
				const payload = new Uint8Array( 9 ), v = new DataView( payload.buffer );
				v.setUint32( 0, record.gid, true );
				payload[4] = 2;
				v.setUint32( 5, entity.gid, true );
				petAssists = new Map( petAssists ).set( record.gid, entity.gid );
				return sendFrame( { opcode: COS_COMMAND_REQUEST_OPCODE, payload } );
			}
			if ( command.kind === "cos-sell" ) {
				// 6A9E30 -> 6FF980: the interaction target's gid and kind 3. The
				// UI ran 5B6CA0's refusals before it opened the box.
				return sendFrame( { opcode: COS_SELL_REQUEST_OPCODE, payload: cosSaleRequest( command.npc ) } );
			}
			if ( command.kind === "cos-clean" ) {
				// CICCos_ExecuteActionCommand (6A2350) case 5: a riding mount or a
				// transport (class 0/1; quest band 6 also defaults to class 0) uses 0x7618
				// [u32 gid] (6FF800); a guild soldier (class 4, band 5) with an
				// empty 0x7458 (6FE850). Pets leave through cancellation instead.
				const cleanedGid = command.gid, record = cosRecords.get( cleanedGid );
				// 6FE850 dismisses the owned group even when its representative
				// actor has died or left the visible entity set.
				if (
					cosSelection.statusRecords( cosRecords ).some( row => row.gid === cleanedGid && row.band === 5 )
				) {
					return sendFrame( { opcode: MERCENARY_DISMISS_OPCODE, payload: new Uint8Array( 0 ) } );
				}
				// A surviving transport can be outside view after town revival.
				// Only its owner record permits remote Clean. Check any visible actor.
				const remote = record?.band === 2 && !entity;
				const visible = record && entity?.gid === record.gid && entity.kind === "cos" &&
					(record.band === 1 || entity.ownerGid === localGid) && entity.refObjId === record.refObjId;
				if (
					!record || !(vehicleBand( record.band ) || [ 5, 6 ].includes( record.band )) ||
					(!remote && !visible)
				) {
					throw Error( "No owned COS to clean" );
				}
				const payload = new Uint8Array( 4 );
				new DataView( payload.buffer ).setUint32( 0, record.gid, true );
				return sendFrame( { opcode: COS_TERMINATE_REQUEST_OPCODE, payload } );
			}
			if ( command.kind === "cos-behavior" ) {
				// 6A9910 / 6A1B10 / 6A2350 case 6 look up only CCosDataManager_FindCharData
				// (830140, cosRecords), never the visible actor registry.
				const record = cosRecords.get( command.gid );
				if ( !record ) throw Error( "No owned COS behavior authority" );
				return sendFrame( cosBehaviorRequest( record, command.mode ) );
			}
			if (
				command.kind.startsWith( "party-" ) || command.kind.startsWith( "guild-" ) ||
				command.kind === "social-consent" || command.kind === "resurrection-consent" ||
				command.kind === "instance-consent"
			) {
				// CIFCommunityNotice_SubmitText 5F46F0 checks subject first,
				// then contents, before composing the guild notice request.
				if ( command.kind === "guild-notice" && (!command.subject || !command.contents) ) {
					const notice = constantNativeNotice( 0x10, !command.subject ? 0x22 : 0x23 );
					if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					dirty = true;
					return null;
				}
				if (
					command.kind === "guild-kick" && guildBanRefused( social.guild, social.localName, command.name )
				) {
					const notice = constantNativeNotice( GUILD_NOTICE_CATEGORY, GUILD_BAN_REFUSED );
					if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					dirty = true;
					return null;
				}
				if ( command.kind === "party-invite" && !partyInviteAllowed( social ) ) return null;
				if ( command.kind === "party-appoint" && !v1696SocialRule ) return null;
				if ( command.kind === "social-consent" && !social.invitation ) return null;
				if ( command.kind === "resurrection-consent" && !social.resurrection ) return null;
				if ( command.kind === "instance-consent" && !social.instance ) return null;
				if ( command.kind === "party-summon-answer" && !social.summonPrompt ) return null;
				if (
					(command.kind === "party-summon-roster" || command.kind === "party-summon") &&
					(!social.leader || social.self !== social.leader)
				) return null;
				// 0x52EDD0: confirming the instance box (simple_msgbox_type 4)
				// while dead prints UIIT_MSG_QUEST_INS_DEATH on the centre
				// banner only and swallows the submit - the box stays open
				// and nothing is sent. ASM (capstone on the pinned client):
				// the body 52EDD0-52EF01 calls 67D030 once at 52EE9A and
				// 67A600 never, so there is no guide-line leg.
				if (
					command.kind === "instance-consent" && command.accept &&
					local?.appearanceState?.[0] === 2
				) {
					notices = [ ...notices.slice( -99 ), {
						key: "UIIT_MSG_QUEST_INS_DEATH",
						value: 0,
						banner: true,
						bannerOnly: true,
						sequence: ++noticeSequence
					} ];
					dirty = true;
					return null;
				}
				if ( command.kind === "guild-soldier-attribute" ) {
					const key = guildSoldierRefusal( social.guild?.flags ?? 0, command.attribute );
					if ( key ) {
						notices = [ ...notices.slice( -99 ), {
							key,
							value: 0,
							nativeType: 0,
							banner: true,
							sequence: ++noticeSequence
						} ];
						dirty = true;
						return null;
					}
				}
				const request = socialRequest( social, command as SocialCommand );
				send( request );
				if ( command.kind === "guild-war-declare" ) social = { ...social, warPending: 1 };
				if ( command.kind === "social-consent" ) social = { ...social, invitation: null };
				if ( command.kind === "resurrection-consent" ) social = withoutResurrection( social );
				if ( command.kind === "instance-consent" ) social = withoutInstance( social );
				if ( command.kind === "party-summon-answer" ) social = withoutSummonPrompt( social );
				return request;
			}
			if ( command.kind === "skill-withdraw" || command.kind === "mastery-withdraw" ) {
				const { id, rank } = command;
				let receiptID = command.id;
				if ( command.kind === "skill-withdraw" && command.rank > 0 ) {
					const current = catalog.find( row => row.id === id );
					const lower = catalog.find( row =>
						row.group === current?.group && row.level === rank && row.trainable
					);
					if ( !lower ) throw Error( "Restoration rank is unavailable" );
					receiptID = lower.id;
				}
				return training.request( withdrawalRequest( command ), receiptID, now );
			}
			if ( command.kind === "skill-train" || command.kind === "mastery-train" ) {
				const id = command.id;
				if ( command.kind === "skill-train" ) {
					const row = catalog.find( r => r.id === id );
					if ( !row ) throw Error( "Skill metadata is unavailable" );
					const reason = skillTrainingReason( row, bindings.skills, catalog, progression );
					if ( reason ) throw Error( reason );
				} else if ( !progression.masteries.some( r => r.id === id ) ) throw Error( "Mastery is not available" );
				return training.request( trainingRequest( command.kind, command.id ), id, now );
			}
			if ( command.kind === "quickslot-bind" || command.kind === "quickslot-set" ) {
				const row = command.kind === "quickslot-set" ?
					quickSlot( command.binding ) :
					{ slot: command.slot, kind: command.skillId === 0 ? 0 : 0x49, payload: command.skillId };
				const frame = quickSlotPacket( row );
				if ( row.kind === 0x49 && !castableSkill( row.payload ) ) {
					throw Error( "Skill is not learned" );
				}
				const itemSlot = quickSlotItemSlot( row );
				if ( itemSlot !== null && !inventory.state().inventory.some( item => item.slot === itemSlot ) ) {
					throw Error( "Bound item is absent" );
				}

				send( frame );
				bindingRepairs.delete( row.slot );
				bindings = {
					...bindings,
					quickSlots: [
						...bindings.quickSlots.filter( old => old.slot !== row.slot ),
						...(row.kind ? [ row ] : [])
					].sort( ( a, b ) => a.slot - b.slot )
				};
				return frame;
			}
			if ( command.kind === "quest-abandon" || command.kind === "quest-reward" ) {
				quests.request(
					command.refId,
					command.kind === "quest-reward",
					command.kind === "quest-reward" ? command.picks : undefined
				);
				return null;
			}
			if ( command.kind === "whisper-block" ) {
				chat.block( command.name, command.blocked, now );
				return null;
			}
			if ( command.kind === "friend-request" ) {
				friends.request( command.name, social.localName );
				dirty = true;
				return null;
			}
			if ( command.kind === "friend-answer" ) {
				friends.answer( command.accept );
				dirty = true;
				return null;
			}
			if ( command.kind === "friend-delete" ) {
				friends.remove( command.jid );
				return null;
			}
			if ( command.kind === "friend-conclusion-close" ) {
				friends.closeConclusion();
				dirty = true;
				return null;
			}
			if ( command.kind === "letter-send" ) {
				for ( const notice of letters.send( command.receiver, command.body ) ) {
					notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					dirty = true;
				}
				return null;
			}
			if ( command.kind === "letter-send-group" ) {
				for ( const notice of letters.sendGroup( command.mode, command.names, command.body ) ) {
					notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					dirty = true;
				}
				return null;
			}
			if ( command.kind === "letter-read" ) {
				letters.read( command.id );
				dirty = true;
				return null;
			}
			if ( command.kind === "letter-close" ) {
				letters.close();
				dirty = true;
				return null;
			}
			if ( command.kind === "letter-delete" ) {
				letters.remove( command.id );
				return null;
			}
			if ( command.kind === "letter-view" ) {
				letters.view();
				dirty = true;
				return null;
			}
			if ( command.kind === "chat" ) {
				chat.request(
					command.channel === 1 && eligibility.gm ? 3 : command.channel,
					command.text,
					command.target ?? "",
					now,
					command.links
				);
				return null;
			}
			if ( command.kind === "stall-name" ) {
				// 695420 case 9: a job suit (active class +4F5 other than 4)
				// refuses first, then an open alchemy window; else the title
				// prompt opens.
				// 695420 case 9: only a character outside job mode opens a stall; any
				// other class refuses 0x0A/0x3B, an open alchemy window 0x12/0x16.
				const refusal = partyActiveJob( inventory.state().inventory ) !== NO_JOB_CLASS ?
					{ category: STALL_NOTICE_CATEGORY, code: STALL_JOB_SUIT_CODE } :
					command.alchemy ?
					{ category: STALL_ALCHEMY_CATEGORY, code: STALL_ALCHEMY_CODE } :
					null;
				if ( refusal ) {
					const notice = constantNativeNotice( refusal.category, refusal.code );
					if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					dirty = true;
					return null;
				}
				if ( inventory.stallPhase() !== "none" ) return null;
				inventory.stallCommand( { kind: "stall-name" } );
				dirty = true;
				return null;
			}
			if ( command.kind.startsWith( "stall-" ) ) {
				if ( !localGid ) throw Error( "Local player is not initialized" );
				const frame = inventory.stallCommand( command as StallCommand );
				dirty = true;
				return frame;
			}
			if ( command.kind.startsWith( "exchange-" ) ) {
				if ( !localGid ) throw Error( "Local player is not initialized" );
				if ( command.kind === "exchange-request" ) return exchangeAsk( command.gid );
				const frame = inventory.exchangeCommand(
					command as import("@/engine/foundation/gameplay/exchange").ExchangeCommand
				);
				// The first Confirm's reaffirm line (exchangeConfirmWarning).
				const warning = inventory.takeExchangeNotice();
				if ( warning ) api.notice( warning );
				return frame;
			}
			if ( command.kind === "action-command" ) {
				// 695420 case 1006: the selected player is asked to trade (0x7237).
				if ( command.id === ACTION_EXCHANGE ) return exchangeAsk( targeting.state().target ?? 0 );
				if ( command.id === ACTION_FORTRESS_RETURN ) {
					const request = fortressReturnRequest( fortress, social.guild?.name, fortressPortalUntilMs - now );
					if ( "frame" in request ) return sendFrame( request.frame );
					const notice = constantNativeNotice( FORTRESS_PORTAL_NOTICE_CATEGORY, request.code );
					if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					dirty = true;
					return null;
				}
				if ( command.id === TRACE_ACTION_ID ) {
					const selection = targeting.state();
					const target = readEntity( selection.target ?? 0 );
					if (
						// 695420 action 1003 does not test the mount: a rider may Trace.
						!localGid || !local || local.appearanceState?.[0] === 2 ||
						teleportMode === 1 ||
						combat.guidedActive( localGid, now ) || selection.targetPending || !target ||
						(target.kind !== "player" && !jobWarCaravan( target )) ||
						target.gid === localGid || target.appearanceState?.[0] === 2 ||
						combat.state().casts.some( c => c.caster === localGid && c.cancelledAtMs === undefined )
					) return null;
					const payload = Uint8Array.of( 1, 3, 1, 0, 0, 0, 0 );
					new DataView( payload.buffer ).setUint32( 3, target.gid, true );
					const frame = sendFrame( { opcode: TARGET_INTERACT_OPCODE, payload } );
					approach = interactionApproachTransition( approach, { kind: "cancel" } );
					return frame;
				}
				if ( command.id === 1001 ) {
					return sendFrame( {
						opcode: MOTION_STATE_REQUEST_OPCODE,
						payload: Uint8Array.of( local?.movementMode === 2 ? 3 : 2 )
					} );
				}
				if ( command.id === 5000 ) {
					const pet = [ ...cosRecords.values() ].find( c => c.band === 4 && !c.dead && c.hp > 0 );
					if ( !pet ) return null;
					const payload = new Uint8Array( 5 );
					new DataView( payload.buffer ).setUint32( 0, pet.gid, true );
					payload[4] = 11;
					return sendFrame( { opcode: COS_COMMAND_REQUEST_OPCODE, payload } );
				}
				if ( command.id === 1000 ) {
					if (
						local?.mountedOn || local?.appearanceState?.[0] === 2 ||
						combat.state().casts.some( c => c.caster === localGid && c.cancelledAtMs === undefined )
					) return null;
					return sendFrame( { opcode: MOTION_STATE_REQUEST_OPCODE, payload: Uint8Array.of( 4 ) } );
				}
				const emote = actionEmote( command.id );
				if ( emote === null ) throw Error( "Action is unavailable" );
				return sendFrame( { opcode: ACTION_EMOTE_OPCODE, payload: Uint8Array.of( emote ) } );
			}
			if ( command.kind === "arrow-key" ) {
				// 0x680A30: a press walks only where a click would (the same
				// gates); a release always ends what its press started.
				const frame = arrowKeys.key(
					command.key,
					command.down,
					now,
					arrowMover( local ),
					arrowGate( now, local )
				);
				if ( frame ) {
					pickup.clear();
					selectionDecal = null;
				}
				dirty = true;
				return frame;
			}
			if ( command.kind === "ground-move" || command.kind === "move" ) {
				if ( protocol !== 1 ) {
					throw new Error( "Server does not support simulation protocol 1" );
				}
				if ( castLocked( now ) ) {
					holdGroundClick( command );
					return null;
				}
				if ( local?.mountedOn && (!activeCos || activeCos.gid !== local.mountedOn || activeCos.dead) ) {
					throw Error( "Mounted COS authority is unavailable" );
				}
				const cosGid = local?.mountedOn || undefined;
				let destination = command.kind === "move" ? command.destination : undefined;
				if ( command.kind === "ground-move" ) {
					// CGInterface_MoveToWorldPoint: a miss walks the ray's direction.
					const state = movement.state();
					if ( !state.pose ) return null;
					if ( boat === 2 ) {
						const goal = boatDestination( state.pose, command.query );
						if ( !goal ) return null;
						moveReservation.clear();
						pickup.clear();
						selectionDecal = null;
						return movement.request( goal, now );
					}
					if ( boat === 1 && !cosGid ) {
						const path = passageRoute( state.pose, command.query );
						if ( path?.length ) {
							moveReservation.clear();
							pickup.clear();
							selectionDecal = null;
							sitAt = undefined;
							innPath = path;
							innDue = now;
							return null;
						}
					}
					if ( boat === 1 && pierAt( state.pose ) ) {
						const goal = pierPick( state.pose, command.query );
						if ( goal ) return movement.request( goal, now );
					}
					if ( boat === 1 && roomAt( state.pose ) ) {
						const goal = roomPick( state.pose, command.query );
						if ( !goal ) return null;
						moveReservation.clear();
						pickup.clear();
						selectionDecal = null;
						return movement.request( goal, now );
					}
					const walking = state.moving && state.directionWalk !== undefined;
					const action = worldPointAction(
						state.pose,
						movement.pick( command.query ),
						command.query,
						walking
					);
					if ( action.kind === "none" ) return null;
					if ( action.kind === "walk-direction" ) {
						const frame = movement.direct( action.heading, now, cosGid );
						// A walk that starts now supersedes any held click.
						moveReservation.clear();
						pickup.clear();
						selectionDecal = null;
						return frame;
					}
					destination = action.destination;
				}
				if ( !destination ) return null;
				// 878600: a point within 20 units of an NPC or guard starts no walk.
				const here = movement.state().pose;
				if ( boat === 1 && here ) destination = innClip( here, destination ) ?? destination;
				if ( npcRefusesWalk( destination, worldReferences.npcs() ) ) return null;
				moveReservation.clear();
				const frame = movement.request( destination, now, cosGid );
				pickup.clear();
				selectionDecal = { kind: "ground", pose: { ...destination } };
				return frame;
			}
			if ( command.kind === "avatar-move" ) {
				return inventory.avatarMove( command.equip, command.source, command.destination, now );
			}
			if ( command.kind === "job-gear-move" ) return inventory.jobGearMove( command, now );
			if ( command.kind === "magic-cube-push" ) {
				return inventory.magicCubePush( command.source, command.cubeSlot, command.quantity, now );
			}
			if ( command.kind === "magic-cube-pop" ) {
				return inventory.magicCubePop(
					command.cubeSlot,
					command.destination,
					command.refObjId,
					command.quantity,
					now
				);
			}
			if ( command.kind === "inventory-move" ) {
				// 594980 is the equipment drop action: the key is pushed
				// nowhere else in the client (594AA9) and the handler is
				// reached only through the equipment window's vtable, so
				// the warning belongs to the drop. A double-click
				// activation (567290) composes the same equip move with
				// destination kind 0x46 at 5678B0 without passing the
				// gate and prints nothing. When the gate passes, wearing
				// the cape prints on the guide lane (67A600 type 5 at
				// 594AE5) and the centre banner (67D030 at 594B00); the
				// equip itself proceeds and the summoned growth pet's
				// unsummon is the server's part of the committed equip
				// (the inference recorded in itemmove.go). 594980 also
				// requires the target socket's record empty (+0x28
				// clear), so a swap onto a worn cape stays silent, and
				// its 789C60 gender leg (mask 0x40) stays silent for a
				// cape cut for the other sex.
				const source = command.source;
				const item = inventory.state().inventory.find( row => row.slot === source );
				if (
					!command.activation &&
					item && command.destination === CAPE_SOCKET && isPvpCapeItem( item.typeFlags ) &&
					cosCapeGenderPasses( item.tooltip?.fields.reqGender, localPlayerSex() ) &&
					!inventory.state().inventory.some( row => row.slot === CAPE_SOCKET ) &&
					cosCapeWarnsGrowthPet( [ ...cosRecords.values() ] )
				) {
					notices = [ ...notices.slice( -99 ), {
						key: "UIIT_MSG_COSPETERR_UNSUMMON_FREEBATTLE",
						value: 0,
						sequence: ++noticeSequence,
						nativeType: 5,
						notificationBanner: true
					} ];
					dirty = true;
				}
				return inventory.move( command.source, command.destination, command.quantity, now );
			}
			if ( command.kind === "mall-open" ) return inventory.openMall( now );
			if ( command.kind === "mall-buy" ) {
				// CIFItemMall_OnPurchaseDialogResult (6CB5C0): the purchase
				// box's OK (context 15) tests CGInterface_IsInteractionBlocked
				// (67D090) first; while it holds, 6CB60F prints {1, 0x34},
				// rebuilds the box and never reaches SubmitCartPurchase.
				if ( interactionBlocked() ) {
					const notice = constantNativeNotice( ITEM_NOTICE_CATEGORY, MALL_PURCHASE_BLOCKED );
					if ( notice ) api.notice( notice );
					return null;
				}
				return inventory.purchaseMall( command.request, now );
			}
			if ( command.kind === "mall-silk-inquire" ) {
				return inventory.inquireMallSilkHistory( command.period, command.list, now );
			}
			if ( command.kind === "market" ) return inventory.requestMarket( command.request, now );
			if ( command.kind === "shop-open" ) {
				if (
					entity?.kind !== "npc" || targeting.state().target !== command.gid ||
					!((targeting.state().targetCapabilities ?? 0) & 0x801)
				) throw Error( "Select a merchant first" );
				targeting.serviceRequested( command.gid );
				return inventory.openShop( command.gid, now, targeting.state().targetCapabilities ?? 0 );
			}
			if ( command.kind === "shop-repair" ) {
				// 5D8C6F: the fortress smith's talk row repairs everything with
				// no shop open, at the NPC it talks to.
				const shopNpc = inventory.state().shop?.npc,
					talkRepair = !shopNpc && command.mode === REPAIR_ALL_SLOTS;
				if ( !talkRepair && shopNpc !== targeting.state().target ) {
					throw Error( "Merchant selection changed" );
				}
				if ( !((targeting.state().targetCapabilities ?? 0) & 8) ) return null;
				if ( command.mode === REPAIR_ONE_SLOT ) {
					// 567290 judges the clicked item before anything is sent.
					const slot = command.slot,
						verdict = repairClick( inventory.state().inventory.find( i => i.slot === slot ) );
					if ( verdict === "refuse" ) {
						const notice = repairNotice(
							REPAIR_RESPONSE_OPCODE,
							Uint8Array.of( 2, REPAIR_REFUSED_BY_OPTIONS )
						);
						if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
						dirty = true;
					}
					if ( verdict !== "send" ) return null;
				}
				return inventory.repair(
					command.mode,
					command.slot,
					now,
					talkRepair ? targeting.state().target : shopNpc
				);
			}
			if ( command.kind === "shop-buyback" ) {
				if ( inventory.state().shop?.npc !== targeting.state().target ) {
					throw Error( "Merchant selection changed" );
				}
				return inventory.buyback( command.id, now );
			}
			if ( command.kind === "shop-buy" || command.kind === "shop-sell" ) {
				if ( inventory.state().shop?.npc !== targeting.state().target ) {
					throw Error( "Merchant selection changed" );
				}
				// 567824/567830: a trade good bought with no transport out
				// prints the line and sends nothing; with one out the buy is
				// the COS buy (liveShopTransport), never one into the bag.
				if ( command.kind === "shop-buy" ) {
					const tab = command.tab, slot = command.slot;
					const offer = inventory.state().shop?.offers.find(
						row => row.tab === tab && row.slot === slot
					);
					const bought = offer?.items?.[0] ?? offer?.previews?.[0];
					if ( bought && isTradeGoods( bought.typeFlags ) ) {
						notices = [ ...notices.slice( -99 ), {
							key: "UIIT_MSG_COS_CANNOT_BUY_SPECIALTY_TO_INVENTORY",
							value: 0,
							sequence: ++noticeSequence,
							nativeType: 0
						} ];
						dirty = true;
						return null;
					}
				}
				return inventory.trade(
					command.kind === "shop-buy",
					command.slot,
					command.quantity,
					command.kind === "shop-buy" ? command.tab : 0,
					now,
					command.kind === "shop-sell" ? command.disposal : undefined
				);
			}
			if ( command.kind === "item-drop" ) return inventory.drop( command.slot, now );
			if ( command.kind === "gold-drop" ) {
				if (
					progression.gold === undefined || !Number.isSafeInteger( command.amount ) || command.amount < 1 ||
					BigInt( command.amount ) > BigInt( progression.gold )
				) throw Error( "Insufficient gold" );
				return inventory.dropGold( command.amount, now );
			}
			if ( command.kind === "auto-potion-input" ) {
				autoPotionInputBlocked = command.blocked;
				return null;
			}
			if ( command.kind === "cos-select" ) {
				cosSelection.select( command.gid, cosRecords );
				dirty = true;
				return null;
			}
			if ( command.kind === "item-use" ) {
				if ( command.reverseChoice === REVERSE_RETURN_PARTY && !reverseDestinations.reverseReturnParty ) {
					return null;
				}
				const context = {
					records: [ ...cosRecords.values() ],
					selectedGid: command.companionGid ?? (cosSelection.selected() || undefined),
					targetGid: targeting.state().target ?? 0,
					revivalSlot: command.revivalSlot,
					summonerSlot: command.summonerSlot,
					fellowEvolutionChoice: command.fellowEvolutionChoice,
					skin: command.skin,
					targetSlot: command.targetSlot,
					reverseChoice: command.reverseChoice,
					reverseMapPoint: command.reverseMapPoint,
					reversePartyGid: command.reversePartyGid,
					renameName: command.renameName,
					weaponKind: command.weaponKind
				};
				const usedSlot = command.slot;
				const usedItem = inventory.state().inventory.find( row => row.slot === usedSlot );
				// 567290 (kind-0xF arm): activating a trade good never
				// uses it. 550300 tests the item and 830410 compares
				// the active record's class byte against 1: with a
				// transport active the activation composes the COS-bag
				// move (kind 0x7A, move type 0xF), otherwise the line
				// prints (67A600 type 0 at 56762F) and nothing is sent.
				// The selection is this port's active record: it follows
				// the last summoned or window-selected companion.
				if ( usedItem && isTradeGoods( usedItem.typeFlags ) ) {
					const record = context.selectedGid ? cosRecords.get( context.selectedGid ) : undefined;
					if ( record && !cosSpecialtyMoveRefused( usedItem.typeFlags, record.band ) ) {
						return inventory.transferCos( record, true, usedSlot, undefined, now, cosItemCaps );
					}
					api.notice( {
						key: "UIIT_MSG_COS_CANNOT_BUY_SPECIALTY_TO_INVENTORY",
						value: 0,
						nativeType: 0
					} );
					return null;
				}
				// 5608B0: the ride-state refusal prints instead of using.
				if ( local?.mountedOn && usedItem && isRideStateRefusedItem( usedItem.typeFlags ) ) {
					api.notice( { key: "UIIT_MSG_SKILL_USE_FAIL_CANT_USEITEM_IN_RIDESTATE", value: 0 } );
					return null;
				}
				const refusal = inventory.useNotice( command.slot, context );
				if ( refusal ) {
					api.notice( refusal );
					return null;
				}
				// Port-only (SRO_CHAT_ITEM_LINKS): the Global Chatting line links
				// only what this client can read, as the chat line does.
				const line = command.message === undefined ?
					undefined :
					resolveChatLinks( command.message, command.links ?? [], chatItemLinks, linkedChatItem );
				const sent = inventory.use( command.slot, now, context, line?.text, line?.refs );
				// Port-only (#1689): the scroll's use went out; its answer
				// is the one 0xB5BD the refusal chain reads as its lines.
				if ( sent && command.renameName !== undefined ) renameUseInFlight = true;
				// Later-native (#3903): the party/user/enroll use's answer
				// reads the same way (reverse-user-point.ts).
				if (
					sent && command.reverseChoice !== undefined &&
					command.reverseChoice >= REVERSE_RETURN_PARTY
				) reverseFlight = command.reverseChoice;
				// Port-only: the weapon switch scroll's refusal bytes likewise.
				if ( sent && command.weaponKind !== undefined ) weaponSwitchUseInFlight = true;
				// Port-only: the race switch scrolls' refusal bytes likewise.
				if ( sent && usedItem ) raceSwitchUseInFlight = raceSwitchKindOf( usedItem.codename );
				// The v1.188 Collection Book (#4898): the confirm box already
				// asked; this use registers the talisman, so its answer prints
				// the book's own line.
				if ( sent && command.collectionBook && usedItem && isCollectionBookTalisman( usedItem.typeFlags ) ) {
					collectionBookUseInFlight = usedSlot;
				}
				return sent;
			}
			if ( command.kind === "crest-register" ) {
				// #2282 (register half): the confirm box already asked and
				// the picker already chose; the upload rides the crest
				// lane to the server, which re-judges the row server-side
				// anyway. One upload outstanding at a time.
				if ( crestUploadInFlight ) return null;
				const uploadSlot = command.slot;
				const row = inventory.state().inventory.find( r => r.slot === uploadSlot );
				if ( !row || crestRegisterKind( row.refObjId ) !== command.crestKind ) return null;
				crestUploadInFlight = true;
				return sendFrame( {
					opcode: CREST_UPLOAD_CONTROL,
					payload: crestRegisterUploadPayload( command.crestKind, command.slot, command.image )
				} );
			}
			if ( command.kind === "premium-command" || command.kind === "count-job-use" ) {
				// The chat command (6AD990) finds its row by item type; the
				// package window's button (6AFB40) names its own row. Either way
				// the client's own checks raise their notice, and a reverse
				// return then waits for its point (the type 0x24 confirm box).
				const chosen = countJobs.choosing();
				if (
					command.kind === "premium-command" && command.command === "reverse-return" &&
					command.choice !== undefined && chosen
				) {
					countJobs.choose( null );
					return sendFrame( countJobUseRequest( chosen, command.choice ) );
				}
				const facts = countJobFacts( local );
				const admission = command.kind === "premium-command" ?
					{ ...countJobs.admit( command.command, facts ), command: command.command } :
					countJobs.admitRow( command.packageRefObjId, command.itemRefObjId, facts );
				if ( !admission ) return null;
				if ( "code" in admission ) {
					const notice = constantNativeNotice( 1, admission.code );
					if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					return null;
				}
				if ( admission.command === "reverse-return" ) {
					countJobs.choose( admission.row );
					return null;
				}
				return sendFrame( countJobUseRequest( admission.row ) );
			}
			if ( command.kind === "premium-command-cancel" ) {
				countJobs.choose( null );
				return null;
			}
			if ( command.kind === "release-target" ) {
				// The target window's X (582020) sends no release (0x74B3 goes
				// out only when an NPC window closes, 693790): the server keeps
				// the selection, so an open warehouse stays usable.
				if ( skillPress.cancel() ) dirty = true;
				targeting.dismiss();
				npcConversation.clear();
				dirty = true;
				return null;
			}
			if ( command.kind === "skill" ) {
				const skillId = command.skillId;
				if ( !castableSkill( command.skillId ) ) throw Error( "Skill is not learned" );
				const metadata = catalog.find( row => row.id === skillId );
				// skill-queue.ts: never send a press the server would refuse for
				// its cooldown; hold one that is nearly ready, deny the rest.
				const decision = decidePress(
					skillCooldown( combat.state().skillCooldowns, metadata ?? { id: skillId }, now )
						?.remainingMs,
					skillPress.oneWayMs(),
					now
				);
				if ( decision.kind === "queue" ) {
					skillPress.queue( { skill: skillId, command, fireAtMs: decision.fireAtMs }, now );
					dirty = true;
					return null;
				}
				if ( decision.kind === "deny" ) {
					skillPress.deny( { skill: skillId, atMs: now, remainingMs: decision.remainingMs } );
					dirty = true;
					return null;
				}
				// 6FCD50: after the cooldown, a rider (+0x434 == 1, on a horse or
				// a transport) is refused at the press with notice 4/0x21
				// (UIIT_MSG_SKILL_USE_FAIL_CANT_USESKILL_IN_RIDESTATE); nothing
				// is sent. Dismount first.
				if ( local?.mountedOn ) {
					const notice = constantNativeNotice( SKILL_NOTICE_CATEGORY, SKILL_RIDING_REFUSAL );
					if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					dirty = true;
					return null;
				}
				// A press sent now supersedes any held one.
				if ( skillPress.cancel() ) dirty = true;
				if ( metadata?.groundTarget ) {
					const from = movement.state().pose;
					if ( !from || !command.query ) throw Error( "Point into the world to cast this skill" );
					const to = movement.groundSkillGoal( command.query, now );
					if ( !to ) return null;
					const frame = positionSkillRequest( skillId, to );
					// 6FD0AA / 6FD6CE -> 877230 sets *(pDeadreckon + 0x48) = 500 ms so
					// 8782D0 / 877D80 send no ground or angle move during the RTT or dash.
					groundSkillMoveSuppressUntil = now + GROUND_SKILL_MOVE_SUPPRESS_MS;
					// 6FD536 -> 8786E0 -> 878100 sends the ground skill request
					// without stopping the current walk. Travel begins on B245;
					// the ordinary cast's press hold would freeze this entire RTT.
					return sendSkillPress( frame, skillId, now, pressAdmitted( metadata, local ) ? "cast" : null );
				}
				if ( metadata && !metadata.targetRequired ) command = { kind: "skill", skillId: command.skillId };
				else if ( metadata?.targetRequired && !command.gid ) {
					// A row that admits its caster (targetSelf) aims at the caster when
					// nothing is selected, as the server resolves the same row; 6FCFF2..6FD025
					// refuses any other target-required press with notice 4/0x11
					// (UIIT_SKILL_USE_FAIL_NONESELECTETARGET).
					if ( !metadata.targetSelf || !localGid ) {
						const notice = constantNativeNotice( SKILL_NOTICE_CATEGORY, SKILL_NO_TARGET_REFUSAL );
						if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
						dirty = true;
						return null;
					}
					const frame = combat.skill( skillId, localGid );
					if ( pressAdmitted( metadata, local ) ) movement.holdForCast( now );
					predictCast( metadata, undefined, local, now );
					return sendSkillPress(
						frame,
						skillId,
						now,
						pressAdmitted( metadata, local ) ? "cast" : null,
						localGid
					);
				}
			}
			if ( command.kind === "skill" && command.gid === undefined ) {
				// An ordinary cast stops the server's walk where the command finds
				// it (InitiateSkillCast 59B5F6): end the local walk at the press,
				// as a targeted command does (movement.holdForCast).
				const frame = combat.skill( command.skillId );
				const skillId = command.skillId, metadata = catalog.find( row => row.id === skillId );
				if ( metadata?.haltsWalk && pressAdmitted( metadata, local ) ) movement.holdForCast( now );
				predictCast( metadata, undefined, local, now );
				return sendSkillPress( frame, skillId, now, pressAdmitted( metadata, local ) ? "cast" : null );
			}
			// 6B3E90 selects the portrait locally through 6813E0.
			if ( entity && entity.gid === localGid && command.kind === "select" ) return selectEntity( entity, now );
			if ( !entity || (entity.gid === localGid && command.kind !== "skill") ) {
				throw new Error( "Target is absent or local player" );
			}
			if ( command.kind === "mount" ) {
				if (
					entity.kind !== "cos" || entity.ownerGid !== localGid || activeCos?.gid !== entity.gid ||
					activeCos.refObjId !== entity.refObjId || activeCos.dead || combat.state().vitals.find( v =>
							v.gid === entity.gid
						)?.hp === 0
				) throw new Error( "No living owned active COS" );
				const payload = new Uint8Array( 5 );
				new DataView( payload.buffer ).setUint32( 0, entity.gid, true );
				payload[4] = 0x0b;
				return sendFrame( { opcode: COS_COMMAND_REQUEST_OPCODE, payload } );
			}
			// A siege engine is the one ride that attacks a structure (port-only);
			// the server answers which.
			const engine = siegeEngineBand( cosRecords.get( local?.mountedOn ?? 0 )?.band ?? 0 );
			if ( command.kind === "cos-attack" || (command.kind === "attack" && ordersRide( entity, local, engine )) ) {
				// 692CB0: a ride attacks a monster or another player's pet alike.
				if (
					!activeCos || activeCos.dead ||
					(entity.kind !== "monster" && entity.kind !== "cos" && !(engine && entity.kind === "structure")) ||
					local?.mountedOn !== activeCos.gid
				) {
					throw Error( "No living active COS or attackable target" );
				}
				const payload = new Uint8Array( 9 ), v = new DataView( payload.buffer );
				v.setUint32( 0, activeCos.gid, true );
				payload[4] = 2;
				v.setUint32( 5, entity.gid, true );
				return sendFrame( { opcode: COS_COMMAND_REQUEST_OPCODE, payload } );
			}
			if ( command.kind === "pickup" ) {
				if ( entity.kind !== "ground-item" ) throw new Error( "Target is not a ground item" );
				// Port-only: the junk row hid the drop after the press chose it.
				if ( entity.groundItem?.hidden ) return null;
				if ( repeatPress.held( "pickup", entity.gid, now ) ) return null;
				const frame = pickup.request( entity.gid );
				if ( !frame ) return null;
				repeatPress.sent( "pickup", entity.gid, now );
				predictPickupRunUp( entity, local, now );
				return sendFrame( frame );
			}
			if ( command.kind === "select" ) {
				const duel = pvpDuel.current();
				if ( duel?.watching ) {
					if ( entity.kind !== "player" || !duel.match?.fighters.some( f => f.name === entity.name ) ) {
						return null;
					}
					markTarget( entity );
					return targeting.select( entity.gid, now, entity.kind, { inspect: true } );
				}
				const pose = movement.state().pose;
				// 698740: a player keeping a stall is selected at once, then
				// visited in reach or after the walk (693AD0 type 2).
				if ( keepsStall( entity ) && entity.gid !== localGid ) {
					const frame = selectEntity( entity, now );
					// 698C2E: with the alchemy box showing, the click stops
					// after the select: {0x12, 0x17}, no walk and no visit.
					if ( inventory.alchemyVisible() ) {
						const notice = constantNativeNotice( STALL_ALCHEMY_CATEGORY, STALL_VISIT_ALCHEMY_CODE );
						if ( notice ) api.notice( notice );
						return frame;
					}
					const destination = pose ? interactionApproach( pose, entity ) : null;
					if ( destination ) {
						movement.request( destination, now, local?.mountedOn || undefined );
						pickup.clear();
						approach = interactionApproachTransition( approach, {
							kind: "begin",
							target: entity,
							visit: true
						} );
						npcConversation.clear();
					} else visitStall( entity );
					return frame;
				}
				// 698740: an NPC or gate out of reach is walked to first; the
				// select follows when the walk ends (the arrival block below).
				if ( pose ) {
					const destination = interactionApproach( pose, entity );
					if ( destination ) {
						const frame = movement.request( destination, now, local?.mountedOn || undefined );
						pickup.clear();
						approach = interactionApproachTransition( approach, { kind: "begin", target: entity } );
						npcConversation.clear();
						return frame;
					}
				}
				return selectEntity( entity, now );
			}
			// A player arrives here only through player-attack.ts's admission,
			// a fortress structure or guard only through siegeTargetAttack's.
			// 692CB0 sends the same 0x72CD attack at a monster, a player, a pet,
			// a structure (693E50 6941D8) or a guard (694391).
			if (
				command.kind === "attack" && entity.kind !== "monster" && entity.kind !== "player" &&
				entity.kind !== "cos" && entity.kind !== "structure" && !isNameColorGuard( entity )
			) {
				throw new Error( "Target is not attackable" );
			}
			// A targeted command settles the server's walk where it finds it: stop the
			// local walk at the same point (movement.holdForCast).
			if ( command.kind === "attack" ) {
				if ( repeatPress.held( "attack", entity.gid, now ) ) return null;
				repeatPress.sent( "attack", entity.gid, now );
				const frame = combat.attack( entity.gid );
				// The chase the server is about to walk is predicted from the
				// click (chaseAttack); where it cannot be, the click settles
				// the local walk as it always has.
				if ( !chaseAttack( entity, local, now ) ) movement.holdForCast( now );
				markTarget( entity );
				return sendFrame( frame );
			}
			if ( command.kind !== "skill" ) throw Error( "Unsupported gameplay command" );
			const frame = combat.skill( command.skillId, entity.gid );
			if ( entity.gid !== localGid ) markTarget( entity );
			const pressedSkill = command.skillId;
			const pressedMetadata = catalog.find( row => row.id === pressedSkill );
			const admitted = !!pressedMetadata && skillAdmitsPredictedTarget( pressedMetadata, entity, localGid );
			// Admission precedes the server's movement-to-cast handoff. A refused
			// or unknown press must not stop a walk while its answer is in flight.
			if ( admitted && pressAdmitted( pressedMetadata, local ) ) {
				// A repeated press during a predicted run-up keeps it walking:
				// holding a client-led run-up would park it until the server's
				// walk arrived, the very lag the prediction removes.
				const runUp = entity.gid !== localGid ? skillRunUpGoal( pressedMetadata, entity, local, now ) : null;
				if ( movement.approachPredictedSince() !== undefined ) {
					// The repeated press now owns the run-up's cast.
					runUpSkill = pressedSkill;
				} else if ( runUp && movement.predictApproach( runUp, now, true ) ) runUpSkill = pressedSkill;
				else movement.holdForCast( now );
			}
			predictCast( pressedMetadata, entity, local, now );
			// Only a target the row admits stands a cooldown in: any other is the
			// server's to refuse, and its stand-in showed a cooldown that vanished.
			if ( !admitted ) {
				sendFrame( frame );
				skillPress.sent( now, command.skillId, entity.gid );
				return frame;
			}
			return sendSkillPress(
				frame,
				command.skillId,
				now,
				pressAdmitted( pressedMetadata, local ) ?
					(entity.gid === localGid || withinReach( pressedMetadata, entity ) ? "cast" : "approach") :
					null,
				entity.gid
			);
		},
		/*
================
referenceProgress

The scene's reference frames (opcode 14) fill the ordered stream after
game-ready: over 2 MB, more than 10 s on a slow link. Every answer sent
after them waits behind them. Core handles these frames apart from the
gameplay receive path, so they must say here that the link is delivering,
or a slow link reads as a lost answer and resumes, and the resume sends
the references again (#2148).
================
		*/
		referenceProgress( now: number ) {
			movement.noteInboundProgress( now );
			inventory.holdForReferences( now, now + REFERENCE_ANSWER_HOLD_MS, now + REFERENCE_ANSWER_LIMIT_MS );
		},
		/*
================
references
================
		*/
		references( rows: readonly import("@/engine/foundation/gameplay/commerce").CommerceItemReference[] ) {
			inventory.references( rows );
			forgeSource = undefined;
			for ( const row of rows ) {
				cosItemRefs.set( row.refObjId, row.typeFlags );
				if ( row.maxStack !== undefined ) cosItemCaps.set( row.refObjId, row.maxStack );
				paramJobs.reference(
					row as typeof row & { readonly nativeFields?: { readonly itemParam1_29c?: number; }; }
				);
				countJobs.reference(
					row as typeof row & { readonly nativeFields?: { readonly itemParam1_29c?: number; }; }
				);
			}
		},
		/*
================
skillRecall

Port-only: a skill reset scroll's result (control 21). The server
already cleared and saved the forgotten skills' quick slots; the
bindings mirror it, and the masteries take the reset levels.
================
		*/
		skillRecall( recall: import("@/engine/foundation/gameplay/skill-recall").SkillRecall ) {
			const kept = new Set( recall.skills );
			bindings = {
				skills: [ ...recall.skills ],
				quickSlots: bindings.quickSlots.filter( row => row.kind !== 0x49 || kept.has( row.payload ) )
			};
			progression = { ...progression, masteries: recall.masteries.map( row => ({ ...row }) ) };
			dirty = true;
		},
		surface: movement.surface,
		entityBlock: movement.entityBlock,
		clipMovement: movement.clipMovement,
		/*
================
heading
================
		*/
		heading( angle: number ) {
			movement.heading( angle );
			dirty = true;
		},
		/*
================
receive

Route each native reply to its owner before scheduling presentation.
Packet handling must not depend on which HUD panel is currently open.
================
		*/
		receive( frame: WireFrame, now: number, chatSender?: EntityState, stallReceipt?: { title?: string; } ) {
			const inventoryBefore = inventory.state().inventory;
			// Every skill press is answered at once by B245 or B2CD.
			const coatingAnswer = observeMacroCoating( frame, now );
			if ( !coatingAnswer ) observeMacroAttack( frame, now );
			const answer = coatingAnswer ? null : skillPressAnswer( frame, localGid );
			if ( answer ) skillPress.answered( now );
			// A local cast opened or a press was refused: no run-up waits.
			if ( (answer || coatingAnswer) && frame.opcode === SKILL_CAST_RESULT_OPCODE ) skillPress.started();
			if ( answer && frame.opcode === SKILL_CAST_RESULT_OPCODE && skillPress.approachEnded() ) dirty = true;
			if ( frame.opcode === ACTION_STATE_OPCODE && frame.payload.length >= 2 ) {
				if ( skillPress.commandCount( frame.payload[0]!, frame.payload[1]!, now ) ) dirty = true;
			}
			if ( answer === "queued" ) {
				// Its cast, and with it its cooldown, starts only when the open
				// command ends.
				if ( combat.pressQueued( now ) ) dirty = true;
				// The server queued the command instead of acting on it: it never
				// stopped its walk, so a walk held at the press follows it again
				// (held, the player fell behind by the whole queue time and the
				// next correction pulled it 40 to 70 units forward).
				movement.castRefused( now );
			}
			try {
				// The pet's scoop ends a manual pet pickup the party handed to
				// another member (cosPickupShown); entities still animate it.
				if ( frame.opcode === PICKUP_ANIM_OPCODE && frame.payload.length >= 4 ) {
					inventory.cosPickupShown(
						new DataView( frame.payload.buffer, frame.payload.byteOffset, 4 ).getUint32( 0, true )
					);
				}
				if ( frame.opcode === 0x3fed ) {
					if ( boat ) {
						const snapshot = JSON.parse( new TextDecoder().decode( frame.payload ) );
						waitress = snapshot ?
							{ ...snapshot, received: performance.timeOrigin + performance.now() } :
							undefined;
						dirty = true;
					}
					return true;
				}
				if ( frame.opcode === 0x3fee ) {
					if ( boat ) {
						hall = JSON.parse( new TextDecoder().decode( frame.payload ) ) ?? undefined;
						dirty = true;
					}
					return true;
				}
				if ( frame.opcode === PASSENGER_OPCODE ) {
					if ( boat ) {
						// The server confirms a same-world transfer. Retire shore movement
						// without rebuilding the scene, entity set or fleet.
						const { captain, pose, spot } = JSON.parse( new TextDecoder().decode( frame.payload ) ) as {
							captain: number;
							pose: Pose;
							spot?: { x: number; z: number; };
						};
						fleet.transfer( localGid, captain, pose, spot );
						passenger = captain !== 0;
						boat = passenger ? 2 : 1;
						movement.sail( passenger, true );
						movement.seed( pose );
						movement.carry( pose, now );
						deck = passenger ? createDeck( pose.angle, true, false, spot ) : undefined;
						innPath = [];
						crossing = undefined;
						sitAt = undefined;
						reported = "";
						reportAt = 0;
						dirty = true;
					}
					return true;
				}
				if ( frame.opcode === 0x3feb ) {
					if (
						frame.payload.length === 5 && pendingDock &&
						new DataView( frame.payload.buffer, frame.payload.byteOffset, 5 ).getUint32( 0, true ) ===
							pendingDock
					) {
						pendingDock = 0;
						const p = movement.state().pose;
						if ( boat === 2 && deck?.snapshot().mode === "helm" && p && !passenger ) {
							berth = frame.payload[4]!;
							innPath = berth ? dockingCourse( p, berth - 1 ) : [];
							innDue = now;
							dirty = true;
						}
					}
					return true;
				}
				if ( frame.opcode === FLEET_OPCODE ) {
					if ( boat ) {
						fleet.receive( frame.payload );
						dirty = true;
					}
					return true;
				}
				if ( betaMap.receive( frame ) || jobWarMap.receive( frame ) ) {
					dirty = true;
					return true;
				}
				if ( caravanStars.receive( frame ) ) {
					dirty = true;
					return true;
				}
				if ( sroMacro.receive( frame ) ) {
					const failure = sroMacro.takeNotice();
					if ( frame.opcode === OP_MACRO_CONFIG ) {
						enableAfterPotionSave = false;
						const macro = sroMacro.view();
						if ( unifiedPotionRecovery && macro && macroAvailable( macro, MACRO_POTION ) ) {
							potionTimers.fill( emptyAutoPotionTimer() );
						}
					} else if ( enableAfterPotionSave && !sroMacro.saving( MACRO_POTION ) ) {
						enableAfterPotionSave = false;
						if ( !failure ) {
							api.command( { kind: "macro-switch", macro: MACRO_POTION, on: true }, now, undefined );
						}
					}
					if ( failure ) notices = [ ...notices.slice( -99 ), { ...failure, sequence: ++noticeSequence } ];
					// Only the settings push, never a save answer: a refused
					// repair must not resend itself on its own answer.
					if ( frame.opcode === OP_MACRO_CONFIG ) refreshMacroSkills();
					dirty = true;
					return true;
				}
				if ( contributorTitles.receive( frame ) ) {
					// The login prompt raises its notice dialog (port-only 0x3FC2).
					const prompt = contributorTitles.takePrompt();
					if ( prompt ) notices = [ ...notices.slice( -99 ), { ...prompt, sequence: ++noticeSequence } ];
					dirty = true;
					return true;
				}
				if ( tradeProgress.receive( frame ) ) {
					dirty = true;
					return true;
				}
				if ( frame.opcode === OP_FELLOW_LOADOUT ) {
					fellowLoadout = decodeFellowLoadout( frame.payload );
					dirty = true;
					return true;
				}
				if ( caravanHire.receive( frame ) ) {
					dirty = true;
					return true;
				}
				if ( serverEvent.receive( frame ) ) {
					dirty = true;
					return true;
				}
				if ( serverMission.receive( frame, now ) ) {
					dirty = true;
					return true;
				}
				if ( uniqueRank.receive( frame, uniqueRefs ) ) {
					dirty = true;
					return true;
				}
				if ( uniqueStatus.receive( frame ) ) {
					dirty = true;
					return true;
				}
				// Port-only (#4961): the Unique History answer
				// (unique-history.ts), under SRO_UNIQUE_HISTORY.
				if ( uniqueHistory.receive( frame ) ) {
					dirty = true;
					return true;
				}
				// Port-only (#5994): the Temple area Point answer
				// (temple-reputation.ts), under SRO_PHARAOH_TEMPLE.
				if ( templeReputation.receive( frame ) ) {
					dirty = true;
					return true;
				}
				// Port-only (#4575): crafting's answers (crafting.ts), under
				// SRO_CRAFTING.
				if ( crafting.receive( frame, now ) ) {
					const line = crafting.takeNotice();
					if ( line ) notices = [ ...notices.slice( -99 ), { ...line, sequence: ++noticeSequence } ];
					dirty = true;
					return true;
				}
				// Port-only (#4960): the Dynamic Ranking answer
				// (dynamic-ranking.ts), under SRO_DYNAMIC_RANKING.
				if ( dynamicRanking.receive( frame ) ) {
					dirty = true;
					return true;
				}
				// Port-only, custom: the ranked duel's events
				// (pvp-duel.ts), under SRO_PVP_QUEUE.
				if ( pvpDuel.receive( frame ) ) {
					if ( pvpDuel.takeSkillReset() ) combat.restoreCooldowns( { skillCooldowns: [] }, catalog, now );
					for ( const notice of pvpDuel.takeNotices() ) {
						notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					}
					dirty = true;
					return true;
				}
				// The Title window's answer (title-window.ts, #3502).
				// The same call watches the local player's peer-title
				// echo without consuming it; a confirmed choice posts
				// its label to this client's own chat.
				if ( titleWindow.receive( frame ) ) {
					dirty = true;
					return true;
				}
				// The Achievement page's snapshot (achievement-window.ts, #6176).
				if ( achievementWindow.receive( frame ) ) {
					dirty = true;
					return true;
				}
				const titleNotice = titleWindow.takeNotice();
				if ( titleNotice ) {
					chat.localLine( titleNotice );
					dirty = true;
				}
				if ( jobHonor.receive( frame ) ) {
					dirty = true;
					return true;
				}
				// Port-only (#3255): the attendance month (attendance.ts),
				// under SRO_ATTENDANCE.
				if ( attendance.receive( frame ) ) {
					dirty = true;
					return true;
				}
				if ( frame.opcode === SPIRIT_SKILLS_OPCODE ) {
					const lent = spiritSkills;
					spiritSkills = decodeSpiritSkills( frame.payload );
					// Port-only (SRO_NASRUN): the strip emptying under a worn
					// Spirit is its clock running out (spirit-effects.ts).
					const worn = inventory.wornSpirit();
					if ( worn && localGid !== 0 && spiritLapsed( lent, spiritSkills, true ) ) {
						publishFeedback( {
							kind: "spirit-effect",
							gid: localGid,
							item: worn.refObjId,
							typeFlags: worn.typeFlags,
							transition: "expire"
						} );
					}
					dirty = true;
					return true;
				}
				// Port-only (#3648): the Styria Clash standing
				// (styria.ts), under SRO_STYRIA_CLASH.
				if ( styria.receive( frame ) ) {
					dirty = true;
					return true;
				}
				// Port-only (#3910): the Battle Arena's native notices
				// (battle-arena.ts), under SRO_BATTLE_ARENA; off, the
				// frame stays unknown as in the v1.150 client.
				const arenaNotices = battleArena.receive( frame, now );
				if ( arenaNotices ) {
					for ( const notice of arenaNotices ) {
						notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					}
					dirty = true;
					return true;
				}
				// The v1.188 Collection Book (#4898, port-only 0x3FD4): the
				// character's registered slots, sent at enter-world and after
				// every registration; nothing arrives when SRO_CAP110_TEMPLE
				// is off. Its presence is how the client knows the shard runs
				// the book.
				if ( collectionBook.receive( frame ) ) {
					dirty = true;
					return true;
				}
				// Port-only (#3530): the tier titles' roster. Contained:
				// a malformed roster costs the roster, never the session.
				if ( jobHonorTiers.receiveContained( frame ) ) {
					dirty = true;
					return true;
				}
				if ( petTraining.receive( frame, now, localGid ) ) {
					dirty = true;
					return true;
				}
				if ( mostWanted.receive( frame, now ) ) {
					dirty = true;
					return true;
				}
				if ( fireworks.receive( frame, now ) ) {
					const lit = fireworks.notice( movement.state().pose, now );
					if ( lit ) notices = [ ...notices.slice( -99 ), { ...lit, sequence: ++noticeSequence } ];
					dirty = true;
					return true;
				}
				if ( hwanLevel.receive( frame ) || berserkLooks.receive( frame ) ) {
					dirty = true;
					return true;
				}
				if ( reverseUserPoint.receive( frame ) ) {
					dirty = true;
					return true;
				}
				if ( frame.opcode === OP_STAFF_STATE ) {
					const state = decodeStaffState( frame.payload );
					eligibility = { ...eligibility, gm: state.gm };
					staffCapabilities = state.capabilities;
					dirty = true;
					return true;
				}
				if ( frame.opcode === OP_STAFF_ROSTER ) {
					staffRosterSent = decodeStaffRoster( frame.payload );
					staffRoster = withNameplates( staffRosterSent, staffNameplatesOff );
					dirty = true;
					return true;
				}
				if ( frame.opcode === OP_STAFF_NAMEPLATES ) {
					staffNameplatesOff = decodeStaffNameplates( frame.payload );
					staffRoster = withNameplates( staffRosterSent, staffNameplatesOff );
					dirty = true;
					return true;
				}
				if ( frame.opcode === DEATH_NOTICE ) {
					if ( frame.payload.length !== 1 ) throw Error( "Invalid death notice" );
					rebirthMode = frame.payload[0]!;
					dirty = true;
					return true;
				}
				if ( actionSession.receive( frame ) ) {
					if ( actionSession.released() ) clearCastLockedMacroSwaps();
					if ( macroDotFlight ) observeMacroDotFlight( frame );
					pickup.receive( frame );
					// B2CD releases the action queue, not a movement prediction. The
					// movement acknowledgement owns acceptance/refusal of the walk.
					// 75BAA0: kind 3 is the generic action notice; pickup's
					// inventory refusals still arrive separately on B06D.
					const notice = frame.payload[0] === 3 ? constantNativeNotice( 0x19, frame.payload[2]! ) : null;
					if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					// A refused command leaves the server's walk running.
					if ( frame.payload[0] === 3 ) movement.castRefused( now );
					dirty = true;
					return true;
				}
				const friendReceipt = friends.receive( frame, social.localName );
				const socialReceipt = friendReceipt.handled ? friendReceipt : letters.receive( frame );
				if ( socialReceipt.handled ) {
					for ( const notice of socialReceipt.notices ) {
						notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					}
					dirty = true;
					return true;
				}
				const academyAck = academyAcknowledgment( frame );
				if ( academyAck ) {
					if ( academyAck.notice ) {
						notices = [ ...notices.slice( -99 ), { ...academyAck.notice, sequence: ++noticeSequence } ];
						dirty = true;
					}
					return true;
				}
				if ( frame.opcode === COS_DISTANCE_ERROR ) {
					// The server stopped this player at its COS's tether.
					const notice = cosDistanceNotice( frame.payload );
					if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					dirty = true;
					return true;
				}
				if ( frame.opcode === PARTY_LOOT_NOTICE_OPCODE ) {
					const notice = partyLootNotice( frame.payload, {
						item: worldReferences.item,
						memberName: gid => social.members.find( member => member.id === gid )?.name,
						localGid
					} );
					notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					dirty = true;
					return true;
				}
				const guildRoomAsked = storage.state()?.guild === true;
				const storageFrame = storage.receive(
					frame,
					cosItemRefs,
					inventory.objectRefs(),
					inventory.rentRefs()
				);
				// 7682F0: a refused guild warehouse (B515) releases the NPC. Its
				// B338 already raised the interaction lock, so without the release
				// every walk stayed refused, wherever the player went next.
				if ( guildRoomAsked && !storage.state() && frame.opcode !== NPC_INTERACTION_ACK_OPCODE ) {
					endNpcInteraction( now );
					dirty = true;
				}
				if ( storageFrame && frame.opcode !== NPC_INTERACTION_ACK_OPCODE ) {
					dirty = true;
					return true;
				}
				if ( frame.opcode === NPC_INTERACTION_ACK_OPCODE ) {
					npcConversation.interaction( frame.payload, targeting.state().targetCapabilities ?? 0 );
					// 75AE50 kind 2 -> 689420 category 13: a refused NPC function shows
					// its reason (code 4, UIIT_MSG_INTERACTION_FAIL_TOO_FAR).
					const refusal = frame.payload[0] === 2 ? constantNativeNotice( 13, frame.payload[1]! ) : null;
					if ( refusal ) notices = [ ...notices.slice( -99 ), { ...refusal, sequence: ++noticeSequence } ];
					dirty = true;
				}
				if ( frame.opcode === AVATAR_MAGIC_OPTION_ANSWER ) {
					// 770140: success prints UIIT_MSG_AVATAR_MAGICOPTION_ADD; [2][code]
					// is a category 0x20 notice. The item itself is inventory's.
					const notice = frame.payload[0] === 1 ?
						{ key: "UIIT_MSG_AVATAR_MAGICOPTION_ADD", value: 0 } :
						constantNativeNotice( AVATAR_MAGIC_OPTION_NOTICE_CATEGORY, frame.payload[1] ?? 0 );
					if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					dirty = true;
				}
				if ( frame.opcode === OP_TRADE_STAR_COUNT ) {
					if ( frame.payload.length !== 1 ) throw Error( "Invalid trade level" );
					tradeStars = frame.payload[0]!;
					dirty = true;
					return true;
				}
				if ( frame.opcode === GM_COMMAND_ACK_OPCODE ) {
					const reply = gmReply( frame.payload );
					if ( reply ) {
						gmReplies = [ ...gmReplies.slice( -99 ), { ...reply, sequence: ++gmSequence } ];
						// An accepted /WEATHER replaces a console hold (event-environment.ts).
						if ( reply.weatherSet ) environment = releaseDebugWeather( environment );
						dirty = true;
					}
					return true;
				}
				soundClock = now;
				if ( frame.opcode === BASE_STATS_OPCODE ) {
					const stats = playerStats( frame.payload );
					potionFacts = { ...potionFacts, maxHp: stats.maxHp, maxMp: stats.maxMp };
					if ( localGid ) combat.seed( localGid, { maxHp: stats.maxHp, maxMp: stats.maxMp } );
				}
				if (
					frame.opcode === OBJECT_STATE_REFRESH_OPCODE && frame.payload.length === 6 &&
					frame.payload[4] === 0 &&
					frame.payload[5] === 1 &&
					new DataView( frame.payload.buffer, frame.payload.byteOffset, 6 ).getUint32( 0, true ) === localGid
				) {
					dirty = true;
				}
				const card = partyMatchCardPacket( partyMatching, frame );
				if ( card ) {
					// The card's race marks read the members' model countries, as the roster's do.
					const shown = card.card?.members;
					partyMatching = shown ?
						{ ...card, card: withMemberCountries( { listing: card.card!.listing, members: shown } ) } :
						card;
					dirty = true;
					return true;
				}
				// A suited master's listing carries its job alias (reference server).
				const matched = partyMatchPacket( partyMatching, frame, chat.displayName() || social.localName, now, {
					race: localCountry ?? 0,
					members: Math.max( 1, social.members.length )
				} );
				if ( matched ) {
					const flag = frame.payload[0],
						detail = frame.payload[1];
					if ( flag === 2 ) {
						const notice = constantNativeNotice( 2, detail! );
						if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					} else {
						const answer = partyMatchAckNotice( frame.opcode, detail );
						if ( answer ) notices = [ ...notices.slice( -99 ), { ...answer, sequence: ++noticeSequence } ];
						// Success closes the window step: register and
						// modify raise a centre banner alone (75E46B,
						// 75E57C); the delete banner's wording reads
						// the latch the roster watcher set (75B32B).
						if ( flag === 1 ) {
							const completion = partyMatchCompletionNotice( frame.opcode );
							if ( completion ) {
								notices = [ ...notices.slice( -99 ), { ...completion, sequence: ++noticeSequence } ];
							}
							if ( frame.opcode === PARTY_DELETE_ACK_OPCODE ) {
								const closed = partyMatchDeleteNotice( partyMatchFullLatch );
								partyMatchFullLatch = false;
								notices = [ ...notices.slice( -99 ), { ...closed, sequence: ++noticeSequence } ];
							}
						}
					}
					// While its session lives, the auto chain reports
					// every non-acceptance join answer after the mapped
					// line (75ED27 then the AUTO line); the exhausted
					// chain closes the session (634E00).
					if ( frame.opcode === PARTY_JOIN_ACK_OPCODE ) {
						const accepted = flag === 1 && detail === 1;
						const autoLine = partyMatchAutoNotice( {
							sessionOpen: partyMatchAutoSession,
							accepted,
							candidatesRemain: matched.auto.length > 0
						} );
						if ( autoLine ) {
							notices = [ ...notices.slice( -99 ), { ...autoLine, sequence: ++noticeSequence } ];
							if ( !matched.auto.length ) partyMatchAutoSession = false;
						} else if ( accepted ) partyMatchAutoSession = false;
					}
					if ( frame.opcode === PARTY_JOIN_ACK_OPCODE && !matched.pending && matched.auto.length ) {
						const [id, ...auto] = matched.auto;
						const continuation = partyMatchRequest(
							{ ...matched, auto },
							{
								kind: "party-match-join",
								id: id!
							},
							now,
							levelCap
						);
						if ( continuation.frame ) sendWhenLive( continuation.frame );
						partyMatching = continuation.state;
					} else partyMatching = matched;
					dirty = true;
					return true;
				}
				if ( pkStatus ) {
					const next = pkStatusPacket( pkStatus, frame );
					if ( next ) {
						pkStatus = next;
						dirty = true;
						return true;
					}
				}
				if ( academy && frame.opcode === MENTOR_JOIN_REQUEST_OPCODE ) {
					// 769E30: a student asks to join this master's camp (#6205).
					const request = academyJoinRequestPacket( frame, now )!;
					academy = {
						...academy,
						joinRequest: { ...request, country: worldReferences.country( request.model ) }
					};
					dirty = true;
					return true;
				}
				if ( academy ) {
					const next = academyPacket( academy, frame, now, social.localName );
					if ( next ) {
						const statusNotice = academyStatusNotice( academy, next, frame );
						if ( statusNotice ) {
							notices = [ ...notices.slice( -99 ), { ...statusNotice, sequence: ++noticeSequence } ];
						}
						for ( const buffNotice of academyBuffNotices( academy, frame ) ) {
							notices = [ ...notices.slice( -99 ), { ...buffNotice, sequence: ++noticeSequence } ];
						}
						// 769C6B / 769DA3 / 771750: matching and honor-ranking failures use academy category 1D.
						if (
							(frame.opcode === MENTOR_LISTING_PAGE_OPCODE || frame.opcode === MENTOR_JOIN_ACK_OPCODE ||
								frame.opcode === TC_HONOR_RANK_ANSWER_OPCODE) &&
							frame.payload[0] === 2
						) {
							const notice = constantNativeNotice( 0x1d, frame.payload[1]! );
							if ( notice ) {
								notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
							}
						}
						// 76FBA0: an opening prints OPEN_SUCCESS to chat; a refusal
						// goes through the category-0x1D dispatcher.
						if ( frame.opcode === TC_OPEN_ANSWER_OPCODE ) {
							const notice = frame.payload[0] === 1 ?
								{ key: "UIIT_MSG_TC_OPEN_SUCCESS", value: 0 } :
								constantNativeNotice( 0x1d, frame.payload[1]! );
							if ( notice ) {
								notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
							}
						}
						academy = next;
						dirty = true;
						return true;
					}
				}
				if ( frame.opcode === ABNORMAL_SNAPSHOT_OPCODE ) {
					const nextRecords = parseAbnormalSnapshot( frame.payload, now );
					for ( const notice of abnormalSnapshotNotices( abnormalMask, nextRecords ) ) {
						notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					}
					abnormalRecords = nextRecords;
					abnormalMask = nextRecords.reduce( ( bits, record ) => bits | (2 ** record.bit), 0 ) >>> 0;
					guide = queueGuide( guide, guideAbnormalEvent( frame.payload ) );
					potionFacts = { ...potionFacts, abnormal: abnormalMask };
					entryVitals = { ...entryVitals, abnormal: abnormalMask };
					if ( localGid ) combat.seed( localGid, { abnormal: abnormalMask } );
					dirty = true;
					return false;
				}
				if ( paramJobs.receive( frame, now ) ) {
					dirty = true;
					return true;
				}
				const countUpdate = countJobs.receive( frame, now );
				if ( countUpdate ) {
					// 770820: a refused limited use is a category-1 notice.
					const notice = countUpdate.kind === "refused" ? constantNativeNotice( 1, countUpdate.code ) : null;
					// A spent use starts its item's authored cooldown (the Energy of Life charge's 20 minutes).
					if ( countUpdate.kind === "spent" ) {
						inventory.startAuthoredCooldown( countUpdate.itemRefObjId, now );
					}
					if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					dirty = true;
					return true;
				}
				const windowUpdate = cosTimerPacket( frame, now );
				if ( windowUpdate ) {
					const id = windowUpdate.kind === "remove" ?
						windowUpdate.itemRefObjId :
						windowUpdate.timer.itemRefObjId;
					const kept = cosWindows.filter( row => row.itemRefObjId !== id );
					if ( windowUpdate.kind === "remove" ) cosWindows = kept;
					else if ( cosItemRefs2.has( id ) ) {
						if ( kept.length >= 8 ) throw Error( "COS window capacity" );
						cosWindows = [ ...kept, windowUpdate.timer ];
					}
					dirty = true;
					return true;
				}
				const recoveryMs = combatPetRecoveryMs( frame );
				if ( recoveryMs !== null ) {
					combatPetRecoveryUntilMs = now + recoveryMs;
					return true;
				}
				const portalSeconds = fortressPortalCooldown( frame );
				if ( portalSeconds !== null ) {
					fortressPortalUntilMs = now + portalSeconds * 1000;
					dirty = true;
					return true;
				}
				const portalRefusal = fortressReturnRefusal( frame );
				if ( portalRefusal !== null ) {
					const notice = constantNativeNotice( FORTRESS_PORTAL_NOTICE_CATEGORY, portalRefusal );
					if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					dirty = true;
					return true;
				}
				const official = fortressManagerReply( frame, fortressApplication );
				if ( official ) {
					if ( official.ok ) {
						fortressApplication = {
							...official.application!,
							sequence: (fortressApplication?.sequence ?? 0) + 1
						};
					} else {
						const notice = constantNativeNotice( FORTRESS_NOTICE_CATEGORY, official.code );
						if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					}
					dirty = true;
					return true;
				}
				const fortressNext = fortressPacket( fortress, frame, now );
				if ( fortressNext ) {
					if ( fortressNext.service?.result === 2 && frame.opcode === INTERACTION_RESPONSE_OPCODE ) {
						const notice = fortressDungeonNotice( fortressNext.service ) ??
							fortressBlessingNotice( fortressNext.service ) ??
							fortressTaxRefusal( fortressNext.service ) ?? constantNativeNotice(
								FORTRESS_NOTICE_CATEGORY,
								fortressNext.service.error ?? 0
							);
						if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					} else if ( frame.opcode === INTERACTION_RESPONSE_OPCODE ) {
						const taxed = fortressTaxNotice( fortressNext, taxFortress );
						taxFortress = taxed.fortress;
						const structure = fortressNext.zones?.find( row =>
							row.zone === fortressNext.service?.reference
						);
						const done = taxed.notice ?? fortressDismissNotice( fortressNext ) ??
							fortressBlessingNotice( fortressNext.service ) ??
							fortressStructureNotice(
								fortressNext,
								structure?.ref ? worldReferences.structure?.( structure.ref ) : undefined
							);
						if ( done ) notices = [ ...notices.slice( -99 ), { ...done, sequence: ++noticeSequence } ];
					}
					if ( frame.opcode === FORTRESS_WAR_STATE_OPCODE ) {
						musicMode = fortressMusicMode( musicMode, fortress, fortressNext, frame.payload[0]! );
						const taxRefresh = fortressTaxRateRefresh( frame );
						if ( taxRefresh ) targeting.refreshTax( taxRefresh.fortress, taxRefresh.rate );
					}
					fortress = fortressNext;
					if ( social.guild && frame.opcode === FORTRESS_WAR_STATE_OPCODE && frame.payload[0] === 0 ) {
						for ( const notice of fortressCountdownNotices( fortress ) ) {
							notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
						}
					}
					dirty = true;
				}
				if ( frame.opcode === GACHA_WIN_ANNOUNCE_OPCODE ) {
					// 768530: the Magic Pang win banner. It reads {u32 prize
					// reference, u16 quantity}, names the prize through the
					// catalogue and banners UIIT_MSG_GACHA_ANNOUNCE (67D030)
					// for every client that receives the frame - the %s is the
					// prize's name, never a player's.
					if ( frame.payload.length !== 6 ) throw Error( "Invalid gacha announcement" );
					const reader = new DataView( frame.payload.buffer, frame.payload.byteOffset, 6 );
					notices = [ ...notices.slice( -99 ), {
						key: "UIIT_MSG_GACHA_ANNOUNCE",
						value: reader.getUint16( 4, true ),
						arguments: [ inventory.reference( reader.getUint32( 0, true ) ).name ?? "" ],
						formatKinds: [ "s", "d" ],
						notificationBanner: true,
						bannerOnly: true,
						sequence: ++noticeSequence
					} ];
					dirty = true;
					return false;
				}
				// 751114..751150: the specialty sell-end closes an open
				// specialty-goods shop before its banner (751155) prints
				// below; any other shop page stays open.
				if ( isSpecialtySellEnd( frame.opcode, frame.payload ) && inventory.closeSpecialtyShop() ) {
					dirty = true;
				}
				const notice = restrictionNotice( frame.opcode, frame.payload ) ??
					uniqueNotice( frame.opcode, frame.payload, uniqueRefs ) ??
					godTriggerNotice( frame.opcode, frame.payload ) ??
					fortressNotice( frame.opcode, frame.payload ) ?? fortressRegistrationNotice( fortress, frame ) ??
					fortressBattleRankNotice( frame, social.localName ) ??
					fortressCaptureNotice(
						fortress,
						frame,
						readEntity( fortressStructureState( frame )?.gid ?? 0 )?.name
					) ??
					serverNotification( frame.opcode, frame.payload );
				if ( notice?.jobKill && !jobKillNotices ) return false;
				if ( notice?.dropPlus && !dropPlusNotices ) return false;
				if ( notice?.itemBreak && !breakNotices ) return false;
				if ( notice ) {
					// Port-only, not native (#2727): while the "Highlight
					// event notices" row is on, a shard event notice carries
					// the event colour into the message log; the banner and
					// the chat line keep their own presentation.
					notices = [ ...notices.slice( -99 ), {
						...notice,
						sequence: ++noticeSequence,
						...(notice.shardEvent && highlightEventNotices ?
							{ colorArgb: EVENT_NOTICE_COLOR_ARGB } :
							{})
					} ];
					if ( frame.opcode === CHAT_BROADCAST_OPCODE && isServerNoticeChannel( frame.payload[0] ) ) {
						chat.receive( frame, localGid );
					}
					dirty = true;
					return false;
				}
				if ( fortressNext ) return true;
				if ( frame.opcode === COS_INFO_UPDATE_OPCODE && frame.payload[4] === 7 ) {
					// 77A570 case 7: a growing pet becomes its next form (server
					// 4EFD10). The owner's record takes the reference and the full
					// satiety; the entity lane then swaps every viewer's model.
					const p = frame.payload;
					if ( p.length !== 9 ) throw Error( "Invalid COS reference change" );
					const v = viewOf( p );
					const gid = v.getUint32( 0, true ), refObjId = v.getUint32( 5, true );
					if ( !gid || !refObjId ) throw Error( "Invalid COS reference" );
					const record = cosRecords.get( gid );
					if ( record ) {
						const next = {
							...record,
							refObjId,
							...(record.band === 3 ? { satiety: 10000 } : {})
						};
						cosRecords.set( gid, next );
						// 77A570 case 7 @0x77AC91: 59DAA0 finds the summoner item by GID
						// and updates its companion reference (CSOItem_SetAuxParam1).
						inventory.bindCompanion( next );
						dirty = true;
					}
					return false;
				}
				// 0xB571: the server refused a pet name (a notice); 0x3508 case 5:
				// the pet's new name, also for the entities lane's nameplate.
				const nameRefusal = petNameRefusal( frame );
				if ( nameRefusal ) {
					notices = [ ...notices.slice( -99 ), { key: nameRefusal, value: 0, sequence: ++noticeSequence } ];
					dirty = true;
					return true;
				}
				const named = petNameUpdate( frame );
				if ( named ) {
					const record = cosRecords.get( named.gid );
					if ( record ) {
						const next = { ...record, name: named.name };
						cosRecords.set( named.gid, next );
						// 77A570 case 5 @0x77AADB: 59DAA0 finds the summoner item by GID
						// and updates its companion name (CSOItem_SetCompanionName).
						inventory.bindCompanion( next );
						dirty = true;
					}
					return false;
				}
				if ( frame.opcode === COS_INFO_UPDATE_OPCODE && frame.payload[4] === 4 ) {
					const p = frame.payload;
					if ( p.length !== 7 ) throw Error( "Invalid COS satiety update" );
					const v = viewOf( p );
					const gid = v.getUint32( 0, true ), satiety = v.getUint16( 5, true );
					if ( !gid || satiety > 10000 ) throw Error( "Invalid COS satiety value" );
					const record = cosRecords.get( gid );
					if ( record?.band === 3 ) {
						// The fall below 30% prints the HGP line once per
						// crossing (8304F0's drain in the original; here
						// the value lands by packet, so it is watched here).
						if ( cosSatietyDroppedLow( record.satiety, satiety ) ) {
							notices = [ ...notices.slice( -99 ), {
								key: "UIIT_MSG_COSPETERR_HGP_30LOW",
								value: 0,
								sequence: ++noticeSequence
							} ];
						}
						cosRecords.set( gid, { ...record, satiety } );
						dirty = true;
					}
					return true;
				}
				const feedbackResult = feedback.receive(
					frame.opcode,
					frame.payload,
					localGid,
					frame.opcode === COS_INFO_UPDATE_OPCODE && frame.payload.length >= 4 ?
						cosRecords.get(
							viewOf( frame.payload )
								.getUint32( 0, true )
						) :
						undefined
				);
				if ( feedbackResult ) {
					if ( feedback.gauge() < 5 ) berserkPending = false;
					if ( feedbackResult.messages?.length ) {
						notices = [
							...notices,
							...feedbackResult.messages.map( row => ({ ...row, sequence: ++noticeSequence }) )
						].slice( -100 );
					}
					if ( feedbackResult.level !== undefined ) {
						guide = queueGuide( guide, guideLevelEvents( progression.level, feedbackResult.level ) );
					}
					if ( feedbackResult.level !== undefined ) {
						progression = {
							...progression,
							level: feedbackResult.level,
							maxLevel: Math.max( progression.maxLevel ?? progression.level ?? 1, feedbackResult.level ),
							experience: feedbackResult.experience,
							skillExperience: feedbackResult.skillExperience,
							...(feedbackResult.statPoints !== undefined ?
								{ statPoints: feedbackResult.statPoints } :
								{})
						};
					}
					if ( feedbackResult.cos ) {
						const previous = cosRecords.get( feedbackResult.cos.gid );
						if ( previous ) cosRecords.set( previous.gid, { ...previous, ...feedbackResult.cos } );
					}
					for ( const event of feedbackResult.events ) publishFeedback( event );
					dirty = true;
					return frame.opcode === POINTS_UPDATE_OPCODE;
				}
				if ( frame.opcode === QUEST_GATHER_CANCEL_REPLY_OPCODE ) {
					const gathering = quests.state().questGathering;
					quests.receive( frame, now );
					// 766950 reports failure only when the cancelled identity owns the row.
					const key = frame.payload[0] === 2 ?
						"UIIT_STT_ERR_COMMON_NOT_ACCEPT" :
						gathering && !quests.state().questGathering ?
						"UIIT_MSG_QUEST_GET_ITEM_FAILURE" :
						undefined;
					if ( key ) {
						notices = [ ...notices.slice( -99 ), { key, value: 0, sequence: ++noticeSequence } ];
					}
					dirty = true;
					return true;
				}
				if ( frame.opcode === QUEST_ACCEPT_RESPONSE_OPCODE || frame.opcode === QUEST_ABORT_RESPONSE_OPCODE ) {
					const previous = quests.state().questRefusal;
					quests.receive( frame );
					const p = frame.payload, aborting = frame.opcode === QUEST_ABORT_RESPONSE_OPCODE;
					if ( !aborting && p[0] === 1 ) play( "SND_QUEST", now );
					if ( p[0] === 2 ) {
						const notice = questRefusal( aborting, p[1]!, previous !== quests.state().questRefusal );
						notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					}
					dirty = true;
					return true;
				}
				// Audio is consumed here; retain the packet for notice/VFX consumers.
				if ( frame.opcode === QUEST_NOTIFICATION_OPCODE ) {
					const p = frame.payload;
					if ( p.length < 2 ) throw Error( "Invalid talk notice" );
					const length = viewOf( p ).getUint16( 0, true );
					if ( p.length !== length + 2 ) throw Error( "Invalid talk notice length" );
					const key = new TextDecoder( "utf-8", { fatal: true } ).decode( p.subarray( 2 ) );
					if ( npcConversation.interactionLocked() ) {
						if ( key === previousLockedQuestNotice ) return true;
						previousLockedQuestNotice = key;
					}
					if ( key === "SN_TALK_COMMON_END" ) play( "SND_QUEST_END", now );
					notices = [ ...notices.slice( -99 ), {
						key,
						value: 0,
						sequence: ++noticeSequence,
						questBanner: true,
						bannerOnly: true
					} ];
					dirty = true;
					return true;
				}
				if ( frame.opcode === LEVEL_UP_EFFECT_OPCODE ) {
					const p = frame.payload;
					if ( p.length !== 4 ) throw Error( "Invalid level-up effect" );
					const gid = new DataView( p.buffer, p.byteOffset, 4 ).getUint32( 0, true );
					if ( gid !== 0 ) {
						publishFeedback( { kind: "level-up", gid } );
						if ( gid === localGid || cosRecords.has( gid ) ) play( "SND_LEVUP", now );
					}
					return true;
				}
				// The stall window (inventory owner) folds its frames; the stall
				// title frames also reach the entities (751430, 751520, 74F8F0).
				const stallOutcome = inventory.stallReceive( frame, localGid ?? 0 );
				if ( stallOutcome ) {
					// Title edit kind 7 acknowledges the title already stored by
					// the request. Only its successful owner receipt updates the actor.
					const titleEdit = 7;
					if (
						stallReceipt && frame.opcode === STALL_EDIT_RESULT_OPCODE && frame.payload[0] === 1 &&
						frame.payload[1] === titleEdit && stallOutcome.state.phase === "owner"
					) stallReceipt.title = stallOutcome.state.title;
					dirty = true;
					if ( stallOutcome.notice ) {
						const notice = stallNotice( stallOutcome.notice.category, stallOutcome.notice.code );
						if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					}
					// The stall's state, sale, registration and commission lines
					// (751A60, 755960) ride in the stall state's log and print in
					// the stall window's chat module, not the HUD system messages.
					if ( frame.opcode !== STALL_CLOSED_OPCODE ) return true;
				}
				// The exchange window (inventory owner) folds its frames first; its
				// confirm, approve and cancel refusals stay the social lane's notices.
				const exchangeWasOpen = inventory.exchangeState().open;
				const exchangeNotice = inventory.exchangeReceive( frame, localGid ?? 0 );
				if ( exchangeNotice !== null ) {
					dirty = true;
					const opened = inventory.exchangeState();
					if ( !exchangeWasOpen && opened.open ) {
						const partner = readEntity( opened.partner );
						const warning = exchangeOpenWarning( {
							partnerName: partner?.name ?? "",
							partnerGuild: partner?.guildName ?? "",
							friends: friends.state().rows.map( row => row.name ),
							guildMembers: social.guild?.members.map( member => member.name ) ?? [],
							unionGuilds: social.alliances?.map( guild => guild.name ) ?? []
						} );
						if ( warning ) {
							notices = [ ...notices.slice( -99 ), { ...warning, sequence: ++noticeSequence } ];
						}
					}
					if ( exchangeNotice ) {
						const notice = inventoryNotice( 0xb06d, Uint8Array.of( 2, exchangeNotice ), localCountry );
						if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					}
					// A 0x3272 success raises its own text line (765260); the
					// frame returns below, so drain the pending line here.
					const exchangedLine = inventory.takeExchangeNotice();
					if ( exchangedLine ) {
						notices = [ ...notices.slice( -99 ), { ...exchangedLine, sequence: ++noticeSequence } ];
					}
					if ( ![ 0xb095, 0xb34a, 0xb2db ].includes( frame.opcode ) ) return true;
				}
				const nextSocial = socialPacket( social, frame, {
					country: localCountry,
					now,
					localJob: partyActiveJob( inventory.state().inventory )
				} );
				if ( nextSocial ) {
					if ( nextSocial.members.length && !social.members.length ) guide = queueGuide( guide, [ 10 ] );
					if ( nextSocial.notice ) {
						notices = [ ...notices.slice( -99 ), { ...nextSocial.notice, sequence: ++noticeSequence } ];
					}
					for ( const flip of nextSocial.notices ?? [] ) {
						notices = [ ...notices.slice( -99 ), { ...flip, sequence: ++noticeSequence } ];
					}
					// A party summon refusal (0xB4C6 kind 0) prints through
					// the item-use error router's line for its code; a
					// leader-side notice (kind 3) carries its UIIT key.
					if ( nextSocial.summonNotice ) {
						const key = nextSocial.summonNotice.key ??
							partySummonRefusalKey( nextSocial.summonNotice.code ?? -1 );
						if ( key ) {
							notices = [ ...notices.slice( -99 ), {
								key,
								value: 0,
								sequence: ++noticeSequence
							} ];
						}
					}
					// The attendants' refusals print through the GOD router
					// (party-recall.ts): the 0x1Cxx lines the later client maps.
					if ( nextSocial.partyRecallNotice ) {
						const key = godRecallRefusalKey( nextSocial.partyRecallNotice.code );
						if ( key ) {
							notices = [ ...notices.slice( -99 ), {
								key,
								value: 0,
								sequence: ++noticeSequence
							} ];
						}
					}
					if ( nextSocial.degradation && socialDegradations.length < MAX_SOCIAL_DEGRADATIONS ) {
						socialDegradations.push( { ...nextSocial.degradation, frame } );
					}
					const previousOffer = social.resurrection;
					social = withMemberCountries(
						nextSocial.notice || nextSocial.notices || nextSocial.degradation ||
							nextSocial.summonNotice || nextSocial.partyRecallNotice ?
							{
								...nextSocial,
								notice: undefined,
								notices: undefined,
								degradation: undefined,
								summonNotice: undefined,
								partyRecallNotice: undefined
							} :
							nextSocial
					);
					if ( social.resurrection && previousOffer !== social.resurrection ) autoPartyRevive( now );
					// 634D30: a party that fills while the player's
					// listing stands arms the delete banner's
					// COMPLETE2 form (the delete answer consumes it),
					// and the watcher itself withdraws the listing:
					// NetClient_Send7535 (6FE130) carries the own
					// record's id, once per fill.
					const fullStanding = !!(
						partyMatching.own && partyIsFull( social.members.length, social.options )
					);
					if ( fullStanding ) {
						partyMatchFullLatch = true;
						if ( !partyMatchFullStanding && !partyMatching.pending ) {
							const deletion = partyMatchRequest(
								partyMatching,
								{ kind: "party-match-delete" },
								now,
								levelCap
							);
							if ( deletion.frame ) sendWhenLive( deletion.frame );
							partyMatching = deletion.state;
						}
					}
					partyMatchFullStanding = fullStanding;
					if (
						social.invitation &&
						((social.invitation.type === 1 && !options.exchangeRequests) ||
							([ 2, 3 ].includes( social.invitation.type ) && !options.partyInvites))
					) {
						sendWhenLive(
							socialRequest( social, { kind: "social-consent", accept: false, automatic: true } )
						);
						social = { ...social, invitation: null };
					}
					dirty = true;
					return true;
				}
				if ( frame.opcode === SKILL_WITHDRAWAL_RESPONSE || frame.opcode === MASTERY_WITHDRAWAL_RESPONSE ) {
					if ( !training.accepts( frame.opcode ) ) return true;
					const payload = frame.payload;
					if ( payload[0] === 2 && payload.length === 2 ) {
						training.receipt( frame.opcode );
						const notice = constantNativeNotice( 8, payload[1]! );
						if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					} else {
						const mastery = frame.opcode === MASTERY_WITHDRAWAL_RESPONSE;
						if ( payload[0] !== 1 || payload.length !== (mastery ? 6 : 5) ) {
							throw Error( "Invalid restoration receipt" );
						}
						const id = viewOf( payload ).getUint32(
							1,
							true
						);
						if ( !training.accepts( frame.opcode, id ) ) throw Error( "Mismatched restoration receipt" );
						if ( mastery ) {
							if ( !progression.masteries.some( row => row.id === id && row.level > payload[5]! ) ) {
								throw Error( "Invalid restored mastery" );
							}
							progression = {
								...progression,
								masteries: progression.masteries.map( row =>
									row.id === id ? { ...row, level: payload[5]! } : row
								)
							};
						} else {
							const nextBindings = withdrawalSkillBindings( bindings, catalog, id );
							for ( const slot of nextBindings.quickSlots ) {
								const previous = bindings.quickSlots.find( row => row.slot === slot.slot );
								if ( previous?.kind !== slot.kind || previous.payload !== slot.payload ) {
									sendWhenLive( quickSlotPacket( slot ) );
								}
							}
							bindings = nextBindings;
						}
						training.receipt( frame.opcode );
					}
					dirty = true;
					return true;
				}
				const nextProgression = progressionPacket( progression, frame.opcode, frame.payload );
				// 30B3 type 1 with its notify byte set prints the gain before it
				// stores the balance (CPSMission_OnPointUpdate30B3 case 0).
				if (
					nextProgression && frame.opcode === POINTS_UPDATE_OPCODE && frame.payload[0] === 1 &&
					frame.payload[9] !== 0 &&
					progression.gold !== undefined && nextProgression.gold !== undefined
				) {
					const gain = BigInt( nextProgression.gold ) - BigInt( progression.gold );
					if ( gain > 0n ) {
						notices = [ ...notices.slice( -99 ), {
							key: "UIIT_MSG_STATE_GAIN_GOLD",
							value: Number( gain > 0x7fffffffn ? 0x7fffffffn : gain ),
							nativeType: 1,
							sequence: ++noticeSequence
						} ];
					}
				}
				if ( nextProgression && frame.opcode === POINTS_UPDATE_OPCODE ) {
					const lost = skillPointNotice( progression.skillPoints, frame.payload );
					if ( lost ) notices = [ ...notices.slice( -99 ), { ...lost, sequence: ++noticeSequence } ];
				}
				if ( nextProgression ) {
					if ( frame.opcode === MASTERY_LEVEL_UP_RESPONSE_OPCODE && frame.payload[0] === 2 ) {
						const notice = constantNativeNotice( 7, frame.payload[1]! );
						if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					}
					if ( frame.opcode === MASTERY_LEVEL_UP_RESPONSE_OPCODE ) {
						training.receipt(
							frame.opcode,
							frame.payload[0] === 1 ?
								viewOf( frame.payload )
									.getUint32( 1, true ) :
								undefined
						);
					}
					progression = nextProgression;
					dirty = true;
					return true;
				}
				if ( frame.opcode === SKILL_LEARN_RESPONSE_OPCODE ) {
					const p = frame.payload;
					if ( p[0] === 2 && p.length === 2 ) {
						training.receipt( frame.opcode );
						const notice = constantNativeNotice( 5, p[1]! );
						if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
						progression = { ...progression, error: undefined };
						dirty = true;
						return true;
					}
					if ( p[0] !== 1 || p.length !== 5 ) throw new Error( "Invalid skill learn response" );
					const id = viewOf( p ).getUint32( 1, true ),
						group = skillGroups.get( id );
					if ( group === undefined ) throw new Error( "Missing learned skill reference authority" );
					const replaced = new Set( bindings.skills.filter( old => {
						const ref = skillGroups.get( old );
						return ref !== undefined && ref.group === group.group && ref.level + 1 === group.level;
					} ) );
					// 75BB20 -> 67AD00 -> 5731F0 -> 572E00: upgrades save every
					// affected slot, including the extended bar, through 7541.
					for ( const row of bindings.quickSlots ) {
						if ( row.kind === 0x49 && replaced.has( row.payload ) ) {
							sendWhenLive( quickSlotPacket( { ...row, payload: id } ) );
						}
					}
					bindings = {
						skills: [ ...bindings.skills.filter( old => old !== id && !replaced.has( old ) ), id ],
						quickSlots: bindings.quickSlots.map( row =>
							row.kind === 0x49 && replaced.has( row.payload ) ? { ...row, payload: id } : row
						)
					};
					refreshMacroSkills();
					training.receipt( frame.opcode, id );
					progression = { ...progression, error: undefined };
					dirty = true;
					return true;
				}
				const env = environmentPacket( environment, frame.opcode, frame.payload );
				if ( env ) {
					environment = env.state;
					if ( env.notice ) {
						notices = [ ...notices.slice( -99 ), {
							key: env.notice,
							value: 0,
							sequence: ++noticeSequence
						} ];
					}
					dirty = true;
					return true;
				}
				if ( frame.opcode === GAME_TIME_OPCODE || frame.opcode === SERVER_CLOCK_GID_LATCH_OPCODE ) {
					worldClock = decodeWorldClock(
						frame.payload,
						frame.opcode === SERVER_CLOCK_GID_LATCH_OPCODE ? 4 : 0,
						now
					);
					dirty = true;
					if ( frame.opcode === GAME_TIME_OPCODE ) return true;
				}
				if (
					npcConversation.receive( frame ) || quests.receive( frame, now ) ||
					chat.receive( frame, localGid, chatSender?.name )
				) {
					dirty = true;
					return true;
				}
				if ( frame.opcode === COS_RECORD_CREATE_OPCODE ) {
					const record = decodeCosRecord( frame.payload, cosRefs, cosItemRefs, inventory.rentRefs() );
					if ( !record ) {
						cosJournal.note(
							now,
							cosJournalRows.COS_JOURNAL_DROPPED,
							...cosJournalRows.cosRecordIdentity( frame.payload )
						);
						dirty = true;
						return false;
					}
					cosJournal.note(
						now,
						cosJournalRows.COS_JOURNAL_CREATED,
						record.gid,
						record.refObjId,
						record.band
					);
					if ( !cosRecords.has( record.gid ) && cosRecords.size >= 64 ) {
						throw new Error( "COS record capacity exceeded" );
					}
					inventory.bindCompanion( record );
					cosRecords.set( record.gid, record );
					cosSelection.add( record, cosRecords );
					if ( vehicleBand( record.band ) ) activeCos = record;
					dirty = true;
					return true;
				}
				if ( frame.opcode === COS_RIDE_STATE_OPCODE ) {
					const payload = frame.payload;
					if ( payload[0] === 1 ) {
						if ( payload.length !== 10 || payload[5]! > 1 ) throw Error( "Invalid COS ride result" );
						return false;
					}
					if ( payload[0] !== 2 || payload.length !== 2 ) throw Error( "Invalid COS ride result" );
					const notice = constantNativeNotice( 14, payload[1]! );
					if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					dirty = true;
					return true;
				}
				if ( frame.opcode === COS_CANCEL_RESPONSE_OPCODE ) {
					const payload = frame.payload;
					if (
						(payload[0] !== 1 && payload[0] !== 2) ||
						payload.length !== (payload[0] === 2 ? 2 : 1)
					) throw Error( "Invalid COS cancellation result" );
					if ( payload[0] === 2 ) {
						const notice = constantNativeNotice( 12, payload[1]! );
						if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					}
					dirty = true;
					return true;
				}
				if ( frame.opcode === COS_SELL_RESPONSE_OPCODE ) {
					// 7782E0: a sale needs nothing here (the despawn and the gold
					// update follow); a refusal is one category-12 notice.
					const result = cosSaleResult( frame.payload );
					if ( !result.sold ) {
						const notice = constantNativeNotice( 12, result.code );
						if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					}
					dirty = true;
					return true;
				}
				if ( frame.opcode === COS_TERMINATE_RESPONSE_OPCODE ) {
					// CPSMission_OnCosCleanupResponseB618 (7782A0): 1 is success, and
					// the despawn retires the actor; otherwise one notice byte in
					// category 12.
					const payload = frame.payload;
					if (
						(payload[0] !== 1 && payload[0] !== 2) ||
						payload.length !== (payload[0] === 2 ? 2 : 1)
					) throw Error( "Invalid COS cleanup result" );
					if ( payload[0] === 2 ) {
						const notice = constantNativeNotice( 12, payload[1]! );
						if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					}
					dirty = true;
					return true;
				}
				if ( frame.opcode === COS_BEHAVIOR_RESULT_OPCODE ) {
					const result = cosBehaviorResult( frame.payload );
					if ( result.kind === "rejected" ) {
						const notice = constantNativeNotice( 12, result.code );
						if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
						cosError = null;
						dirty = true;
						return true;
					}
					const record = cosRecords.get( result.gid );
					if ( record ) {
						const next = applyCosBehavior( record, result );
						cosRecords.set( result.gid, next );
						cosPickup.spaceChanged( result.gid );
						cosError = null;
						dirty = true;
					}
					return true;
				}
				if ( frame.opcode === COS_COMMAND_RESULT_OPCODE ) {
					const p = frame.payload;
					if ( p.length < 2 ) throw new Error( "Truncated COS result" );
					const at = p[0] === 2 ? 3 : 2;
					if ( p.length < at + 4 ) throw new Error( "Truncated COS result identity" );
					// 74FD2E..74FD40: zero failure code discards the remaining
					// packet before selector-specific reads (including pickup GID).
					if ( p[0] === 2 && p[2] === 0 ) return true;
					if ( p.length !== at + 4 + (p[1] === 8 ? 4 : 0) ) throw new Error( "Invalid COS result" );
					const v = viewOf( p );
					cosResult = {
						subtype: p[0]!,
						selector: p[1]!,
						result: p[0] === 2 ? p[2] : undefined,
						gid: v.getUint32( at, true ),
						itemGid: p[1] === 8 ? v.getUint32( at + 4, true ) : undefined
					};
					// Port-only, not native (owner 2026-11-21: the default, no row):
					// a full bag pauses the refused pickup instead of the native
					// 0x77DE3D disable request (cos-pickup.ts result).
					cosPickup.result( cosResult, now );
					// 74FD56..74FE15: selector 2 failures dispatch category 4
					// (74FDEB) and clear the assist target (+0xAB2C, 74FE0B);
					// pickup (74FDCC) and every other selector (74FD6C) dispatch
					// category 0x0C (12, e.g. 0xB4/0xB5 full-bag notices).
					if ( p[0] === 2 ) {
						const resolution = p[1] === 2 ?
							resolveNativeNotice( 4, p[2]!, {
								country: localCountry,
								war: fortressActive( fortress ),
								pkProhibited: false
							} ) :
							resolveNativeNotice( 12, p[2]! );
						if ( resolution.kind === "notice" ) {
							notices = [ ...notices.slice( -99 ), { ...resolution.notice, sequence: ++noticeSequence } ];
						}
						if ( p[1] === 2 && petAssists.has( cosResult.gid ) ) {
							const next = new Map( petAssists );
							next.delete( cosResult.gid );
							petAssists = next;
						}
					}
					dirty = true;
					return true;
				}
				if (
					frame.opcode === OBJECT_STATE_REFRESH_OPCODE && frame.payload.length === 6 &&
					frame.payload[4] === 0 &&
					(frame.payload[5] === 1 || frame.payload[5] === 2) &&
					new DataView( frame.payload.buffer, frame.payload.byteOffset, 4 ).getUint32( 0, true ) === localGid
				) {
					movement.life( frame.payload[5] as 1 | 2, now );
					potionFacts = { ...potionFacts, alive: (frame.payload[5]! & 1) !== 0 };
					if ( frame.payload[5] === 2 ) summonFlowerPlacement = null;
					else partyRevive.alive();
					dirty = true;
				}
				if (
					frame.opcode === OBJECT_STATE_REFRESH_OPCODE && frame.payload.length === 6 &&
					frame.payload[4] === BATTLE_STATE_CHANNEL &&
					new DataView( frame.payload.buffer, frame.payload.byteOffset, 4 ).getUint32( 0, true ) === localGid
				) {
					inBattle = frame.payload[5] === 1;
					if ( !inBattle ) macroPotionQueue = macroPotionBattleOver( macroPotionQueue, now );
				}
				if (
					frame.opcode === OBJECT_STATE_REFRESH_OPCODE && frame.payload.length === 6 &&
					frame.payload[4] === 1 &&
					new DataView( frame.payload.buffer, frame.payload.byteOffset, 4 ).getUint32( 0, true ) === localGid
				) {
					movement.mode( frame.payload[5]!, now );
					dirty = true;
				}
				if (
					frame.opcode === MOVEMENT_ACK_OPCODE && frame.payload.length >= 4 &&
					new DataView( frame.payload.buffer, frame.payload.byteOffset, 4 ).getUint32( 0, true ) === localGid
				) {
					movement.native( frame.payload, now, localGid );
					if ( frame.payload[4] === 0 ) selectionDecal = null;
					dirty = true;
					return true;
				}
				if ( frame.opcode === 10 ) {
					if ( receiveMovementReceipt( frame, now, localGid ) ) dirty = true;
					return true;
				}
				// 77A570 case 1 (CPSMission_OnCosPetExpUpdate0x3508): the server's
				// detach notice (v1.188 0x30C9 type 1, 4D2140, sent on every release
				// and COS death) is the only thing that drops an owned companion:
				// CIFCOSManager_RemoveCompanion (6F2900) takes its status icon, its
				// command panel and its record, and its open bag window closes.
				if ( frame.opcode === COS_INFO_UPDATE_OPCODE && frame.payload[4] === 1 ) {
					if ( frame.payload.length !== 5 ) throw Error( "Invalid COS removal" );
					const gid = new DataView( frame.payload.buffer, frame.payload.byteOffset, 4 ).getUint32( 0, true ),
						removed = cosRecords.get( gid );
					cosJournal.note(
						now,
						cosJournalRows.COS_JOURNAL_REMOVED,
						gid,
						removed?.refObjId ?? 0,
						removed?.band ?? 0
					);
					dirty = true;
					if ( removed ) {
						cosSelection.remove( gid, cosRecords );
						cosRecords.delete( gid );
						cosPickup.spaceChanged( gid );
						const visible = readEntity( gid );
						if ( !visible ) combat.remove( gid );
						if ( activeCos?.gid === gid ) {
							activeCos = undefined;
							cosResult = undefined;
							cosError = null;
						}
						// Only viewers of the attacker receive its public despawn.
						// Pass the private detach through to the entity owner if
						// the companion is still visible. A stale detach cannot
						// remove an unrelated actor or a newly borrowed identity.
						if ( visible?.kind === "cos" && (!visible.ownerGid || visible.ownerGid === localGid) ) {
							if ( selectionDecal?.kind === "target" && selectionDecal.gid === gid ) {
								selectionDecal = null;
							}
							return false;
						}
					}
					return true;
				}
				// A despawn only takes the object out of view. An owned companion that
				// leaves view (or relocates to its owner, despawn then spawn) keeps its
				// record and status icon, as native: only the 0x3508 removal above
				// drops it. Kind-3 windows likewise stay: retail erases one only on
				// the 0x3691 zero pair or the 0x3369/0x366A reset sweep (6E6270).
				if ( frame.opcode === OBJECT_DESPAWN_OPCODE && frame.payload.length === 4 ) {
					const gid = new DataView( frame.payload.buffer, frame.payload.byteOffset, 4 ).getUint32( 0, true );
					if ( selectionDecal?.kind === "target" && selectionDecal.gid === gid ) selectionDecal = null;
					targeting.remove( gid );
					combat.remove( gid );
					if ( skillPress.queued()?.command.gid === gid ) skillPress.cancel();
					skillPress.targetGone( gid );
					dirty = true;
					return false;
				}
				if (
					frame.opcode === ITEM_MOVE_RESPONSE_OPCODE && frame.payload[0] === 1 &&
					(frame.payload[1] === 0x1a || frame.payload[1] === 0x1b)
				) {
					if ( frame.payload.length !== 8 ) throw Error( "Invalid COS transfer result" );
					const gid = new DataView( frame.payload.buffer, frame.payload.byteOffset, 8 ).getUint32( 2, true ),
						record = cosRecords.get( gid );
					// Native 756CF0 guards both transfer arms with
					// CCosDataManager_FindCharData(...) != 0: a result for a
					// COS with no record (a replay ahead of the re-entry
					// bootstrap that rebuilds it) is silently dropped.
					if ( !record ) return true;
					const next = inventory.cosTransferred( record, frame.payload, cosItemCaps );
					cosRecords.set( gid, next );
					cosPickup.spaceChanged();
					dirty = true;
					return true;
				}
				if (
					frame.opcode === ITEM_MOVE_RESPONSE_OPCODE && frame.payload[0] === 1 &&
					(frame.payload[1] === 0x11 || frame.payload[1] === 0x12)
				) {
					if ( frame.payload.length < 7 ) throw Error( "Invalid COS ground result" );
					const gid = viewOf( frame.payload )
							.getUint32( 2, true ),
						record = cosRecords.get( gid );
					if ( !record ) throw Error( "Absent COS ground owner" );
					const next = cosGroundResult( record, frame.payload, cosItemRefs, inventory.rentRefs() );
					if ( frame.payload[1] !== 0x11 || !cosPickup.receipt( gid ) ) {
						inventory.cosGrounded( frame.payload );
					}
					if ( frame.payload[1] === 0x12 ) cosPickup.spaceChanged( gid );
					// 74EF50 resolves a pet pickup (0x11) to the pet bag (0x7A) and
					// 756CF0's pet branch prints the bag's item line for a ground
					// source (7571C0 / 757145 / 757007); it has no gold line.
					if ( frame.payload[1] === 0x11 && frame.payload[6] !== 254 ) {
						const slot = frame.payload[6]!,
							after = next.inventory?.find( row => row.slot === slot ),
							notice = pickupNotice(
								record.inventory?.find( row => row.slot === slot ),
								after && { ...after, name: after.name ?? inventory.reference( after.refObjId ).name }
							);
						if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					}
					cosRecords.set( gid, next );
					dirty = true;
					return true;
				}
				if (
					frame.opcode === ITEM_MOVE_RESPONSE_OPCODE && frame.payload[0] === 1 && frame.payload[1] === 0x15
				) {
					if ( frame.payload.length < 7 ) throw Error( "Invalid COS grant result" );
					const gid = viewOf( frame.payload )
							.getUint32( 2, true ),
						record = cosRecords.get( gid );
					if ( !record ) throw Error( "Absent COS grant owner" );
					const next = cosGrantResult( record, frame.payload, cosItemRefs, inventory.rentRefs() );
					// 756CF0's print case (756EEC) is shared by ground (0) and
					// quest (3) sources and dispatches on the destination: a
					// grant into the pet bag (0x7A) prints with grant rules -
					// a new row names itself (75741B), a merge stays silent
					// (7570DD) - and the gold slot has no line (#2258).
					if ( frame.payload[6] !== 254 ) {
						const slot = frame.payload[6]!,
							after = next.inventory?.find( row => row.slot === slot ),
							notice = pickupNotice(
								record.inventory?.find( row => row.slot === slot ),
								after && { ...after, name: after.name ?? inventory.reference( after.refObjId ).name },
								true
							);
						if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					}
					cosRecords.set( gid, next );
					cosPickup.spaceChanged( gid );
					dirty = true;
					return true;
				}
				if (
					frame.opcode === ITEM_MOVE_RESPONSE_OPCODE && frame.payload[0] === 1 && frame.payload[1] === 0x16
				) {
					if ( frame.payload.length !== 7 ) throw Error( "Invalid COS removal result" );
					const gid = viewOf( frame.payload )
							.getUint32( 2, true ),
						record = cosRecords.get( gid );
					if ( !record ) throw Error( "Absent COS removal owner" );
					// The quest sink (758C13) prints nothing for a removal.
					cosRecords.set( gid, cosRemovalResult( record, frame.payload ) );
					cosPickup.spaceChanged( gid );
					dirty = true;
					return true;
				}
				if (
					frame.opcode === ITEM_MOVE_RESPONSE_OPCODE && frame.payload[0] === 1 && frame.payload[1] === 0x10
				) {
					if ( frame.payload.length !== 10 ) throw Error( "Invalid COS container result" );
					const gid = new DataView( frame.payload.buffer, frame.payload.byteOffset, 10 ).getUint32( 2, true ),
						record = cosRecords.get( gid );
					if ( !record ) throw Error( "COS container result references absent record" );
					const next = cosContainerResult( record, frame.payload, cosItemCaps );
					inventory.cosMoved( frame.payload );
					cosRecords.set( gid, next );
					cosPickup.spaceChanged( gid );
					dirty = true;
					return true;
				}
				if ( frame.opcode === 12 ) {
					const r = commerceJson( frame.payload );
					if ( r.cosGid !== undefined ) {
						const record = cosRecords.get( commerceInteger( r.cosGid, 0xffffffff, 1 ) );
						if ( !record ) throw Error( "COS shop snapshot references absent record" );
						const next = inventory.cosShopSnapshot( record, frame.payload );
						cosRecords.set( record.gid, next );
						dirty = true;
						return true;
					}
				}
				if ( frame.opcode === CREST_UPLOAD_CONTROL ) {
					// #2282 (register half): the upload lane's one answer. A
					// success raises nothing here - the 0xB5BD behind it opens
					// the completion box, as a delete's does. A refusal prints
					// its native line: the gate's notice byte when one rides
					// along, else the reason's own line.
					const result = crestRegisterResult( frame.payload );
					crestUploadInFlight = false;
					if ( !result.ok ) {
						const notice = result.code !== undefined ?
							constantNativeNotice( 1, result.code ) :
							crestRegisterRefusalLine( "guild", result.reason );
						if ( notice ) {
							notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
						}
					}
					dirty = true;
					return true;
				}
				if ( frame.opcode === ITEM_MOVE_RESPONSE_OPCODE && frame.payload[0] === 1 && frame.payload[1] === 19 ) {
					inventory.cosPurchase( frame.payload );
					dirty = true;
					return true;
				}
				const sale = saleResult( frame.opcode, frame.payload );
				if ( sale?.cosGid !== undefined ) {
					const cos = cosRecords.get( sale.cosGid );
					if ( !cos?.inventory ) throw Error( "Sale result references absent COS inventory" );
					const next = soldInventory( cos.inventory, sale.slot, sale.quantity );
					inventory.cosSold( cos.gid, sale.slot, sale.quantity, sale.context );
					cosRecords.set( cos.gid, { ...cos, inventory: next } );
					cosPickup.spaceChanged( cos.gid );
					dirty = true;
					return true;
				}
				// 7641D0 tells the local player its skin changed (chat kind 5); the
				// entity owner applies the skin itself.
				if (
					frame.opcode === SKIN_CHANGE_OPCODE && frame.payload.length >= 8 &&
					new DataView( frame.payload.buffer, frame.payload.byteOffset, 4 ).getUint32( 0, true ) === localGid
				) {
					notices = [ ...notices.slice( -99 ), {
						key: "UIIT_MSG_CHAR_SKIN_CHANGE_SUCCESS",
						value: 0,
						sequence: ++noticeSequence
					} ];
					dirty = true;
				}
				if ( frame.opcode === RETURN_CANCEL_RESULT_OPCODE ) {
					const p = frame.payload;
					if ( p[0] === 1 && p.length === 1 ) {
						notices = [ ...notices.slice( -99 ), {
							key: "UIIT_MSG_TRANSITION_CANCEL_RESULT",
							value: 0,
							sequence: ++noticeSequence
						} ];
						dirty = true;
						return true;
					}
					if ( p[0] === 2 && p.length === 2 ) return true;
					throw Error( "Invalid return cancellation response" );
				}
				const previousTarget = targeting.state();
				// The used item is the slot's only while it is the answer's type
				// (inventory.ts applies nothing otherwise).
				const used =
					frame.opcode === ITEM_USE_RESPONSE_OPCODE && frame.payload[0] === 1 && frame.payload.length === 6 ?
						inventory.state().inventory.find( i =>
							i.slot === frame.payload[1] && i.typeFlags === (frame.payload[4]! | frame.payload[5]! << 8)
						) :
						undefined;
				// Later-native (#3903): an enroll's success starts no cast
				// (nothing is spent, nobody travels), so it predicts none.
				const cast = used && reverseFlight !== REVERSE_RETURN_ENROLL ?
					returnScrollCast( used, now, fastDenReturn ) :
					undefined;
				// 755E40's codename chain: a crest delete's success raises
				// the completion box (confirm variant, UIIT_STT_CONFIRM_BOX
				// title, the DELETE_COMPLETE body); a crest register's
				// success raises its 0x1A/0x1B box (the REGISTER_COMPLETE
				// body and the four information lines).
				const crestKind = used ? crestDeleteKind( used.refObjId ) : undefined;
				if ( used && crestKind ) {
					notices = [ ...notices.slice( -99 ), {
						key: "",
						value: 0,
						bannerOnly: true,
						dialog: {
							title: "UIIT_STT_CONFIRM_BOX",
							lines: [ crestDeleteKeys( crestKind ).complete ]
						},
						sequence: ++noticeSequence
					} ];
					dirty = true;
				}
				// 7565BE: the master's scroll was spent; the members are asked.
				if ( used && isGuildRecallScroll( used.typeFlags ) ) {
					notices = [ ...notices.slice( -99 ), {
						...guildRecallRequestedNotice(),
						sequence: ++noticeSequence
					} ];
					dirty = true;
				}
				const registerKind = used ? crestRegisterKind( used.refObjId ) : undefined;
				if ( used && registerKind ) {
					const keys = crestRegisterKeys( registerKind );
					notices = [ ...notices.slice( -99 ), {
						key: "",
						value: 0,
						bannerOnly: true,
						dialog: {
							title: "UIIT_STT_CONFIRM_BOX",
							lines: [ keys.complete, ...keys.information ]
						},
						sequence: ++noticeSequence
					} ];
					dirty = true;
				}
				// 755E40: a subtype-4 item's success names the change it made,
				// on the notice window (67D030), not in chat.
				if ( used && isStallChangeItem( used.typeFlags ) ) {
					notices = [ ...notices.slice( -99 ), {
						key: "UIIT_MSG_ITEMB_STSTALL_CHAINGE",
						value: 0,
						arguments: [ used.name ?? "" ],
						notificationBanner: true,
						bannerOnly: true,
						sequence: ++noticeSequence
					} ];
					dirty = true;
				}
				// 756CF0 compares the bag slot before and after a 0xB06D pickup
				// (types 6 and 0x1C) or server grant (type 0xE).
				const pickupGrant = frame.opcode === ITEM_MOVE_RESPONSE_OPCODE && frame.payload[0] === 1 &&
					frame.payload[1] === 14;
				const pickupSlot =
					(pickupGrant || frame.opcode === ITEM_MOVE_RESPONSE_OPCODE && frame.payload[0] === 1 &&
								(frame.payload[1] === 6 || frame.payload[1] === 0x1c)) &&
						frame.payload.length > 3 && frame.payload[2] !== 254 ?
						frame.payload[2] :
						undefined;
				const pickupBefore = pickupSlot === undefined ?
					undefined :
					inventory.state().inventory.find( i => i.slot === pickupSlot );
				const mallRequest = inventory.state().itemMall?.pending === true;
				// A warehouse move answered after its window closed still settles.
				const room = storage.settling();
				if ( frame.opcode === ITEM_MOVE_RESPONSE_OPCODE && room ) {
					const next = inventory.storageSettle( room, frame.payload, cosItemCaps );
					if ( next ) {
						storage.apply( next );
						cosPickup.spaceChanged();
						dirty = true;
						return true;
					}
				}
				// A growth pet's satiety fall across 30% on this packet, if
				// any, judged against the pet record's stored satiety: the
				// record is the one satiety store both satiety packets
				// write (the original's single +0x10 word), so a fall one
				// lane already printed cannot print again on the other
				// (see cosSatietyDroppedLow).
				let satietyDrop:
					| { readonly gid: number; readonly before: number | undefined; readonly next: number; }
					| undefined;
				if ( frame.opcode === VITALS_UPDATE_OPCODE ) {
					const update = vitalsUpdate( frame.payload ), gid = update.gid;
					// CPSMission_OnVitalsUpdate0x33A6 (0x0077a080): resolves gid via
					// GidObjectRegistry_FindEntityByGid (0x0077a0d7) or the local
					// player's CCosDataManager_FindCharData (0x0077a0f7); if neither
					// exists (0x0077a100: je 0x77a199), consumes the packet and returns.
					if (
						gid !== localGid && !readEntity( gid ) && !cosRecords.has( gid ) &&
						!combat.state().vitals.some( row => row.gid === gid )
					) {
						return false;
					}
					const watched = cosRecords.get( gid );
					if ( update.satiety !== undefined && watched?.band === 3 ) {
						satietyDrop = { gid, before: watched.satiety, next: update.satiety };
					}
				}
				const item = inventory.receive( frame.opcode, frame.payload, now, {
						country: localCountry,
						abnormal: potionFacts.abnormal,
						unlimitedItems
					} ),
					target = targeting.receive( frame.opcode, frame.payload ),
					fight = combat.receive( frame.opcode, frame.payload, now );
				if ( fight && frame.opcode === MACRO_EFFECT_ATTACH_OPCODE ) observeMacroCoatingEffect();
				if ( fight && macroSwapRetries.size && closesOwnCast( frame ) ) clearCastLockedMacroSwaps();
				const sources = combat.takeLocalDamageSources();
				if ( sources.length && live && sroMacroEnabled ) {
					const settings = sroMacro.view();
					if ( settings?.huntOn ) {
						for ( const gid of sources ) {
							if ( readEntity( gid )?.kind === "monster" ) macroHuntArea.attackers.set( gid, now );
						}
					}
				}
				if ( macroDotFlight ) observeMacroDotFlight( frame );
				if (
					macroSwapPending !== undefined && frame.opcode === ITEM_MOVE_RESPONSE_OPCODE && item &&
					!inventory.state().inventoryPending
				) {
					const entry = macroSwapPending;
					macroSwapPending = undefined;
					// 0x34: equipment is locked by an in-flight server action.
					if ( frame.payload[0] === 2 && frame.payload[1] === 0x34 ) {
						stopAttackForSwap();
						const retries = macroSwapRetries.get( entry ) ?? 0;
						if ( retries < 3 ) {
							macroSwapRetries.set( entry, retries + 1 );
							macroSwapWaits.delete( entry );
						}
					} else {
						macroSwapRetries.delete( entry );
						// Explicit loadouts already wait for the committed inventory move.
						// Keep the swap delay on refusals, not after a confirmed equip.
						if ( frame.payload[0] === 1 ) {
							macroSkillLoop = { ...macroSkillLoop, readyAt: Math.min( macroSkillLoop.readyAt, now ) };
						}
					}
				}
				// Port-only (#3529): a consignment market event is the centre
				// notice, a message-list line and a (Notice) line in every chat tab.
				for ( const notice of inventory.takeMarketNotices() ) {
					notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					if ( notice.text ) chat.notice( notice.text );
					dirty = true;
				}
				// Port-only (SRO_NASRUN): a Spirit woken in the bag plays its
				// dark force on its owner (spirit-effects.ts).
				for ( const spirit of inventory.takeSpiritWakes() ) {
					if ( localGid === 0 ) continue;
					publishFeedback( {
						kind: "spirit-effect",
						gid: localGid,
						item: spirit.refObjId,
						typeFlags: spirit.typeFlags,
						transition: "awake"
					} );
				}
				if ( frame.opcode === ARENA_CHEST_OPCODE ) {
					const chest = inventory.state().arenaChest;
					if ( chest?.skillCooldowns ) combat.restoreCooldowns( chest, catalog, now );
				}
				if ( item ) {
					cosPickup.spaceChanged();
					// A settled move can change the suit the server stamps
					// own chat lines with; the dedupe name follows it.
					chat.equipment( inventory.state().inventory );
				}
				if ( satietyDrop ) {
					if ( cosSatietyDroppedLow( satietyDrop.before, satietyDrop.next ) ) {
						notices = [ ...notices.slice( -99 ), {
							key: "UIIT_MSG_COSPETERR_HGP_30LOW",
							value: 0,
							sequence: ++noticeSequence
						} ];
					}
					const record = cosRecords.get( satietyDrop.gid );
					if ( record ) {
						cosRecords.set( satietyDrop.gid, { ...record, satiety: satietyDrop.next } );
						dirty = true;
					}
				}
				if ( frame.opcode === OBJECT_SOURCE_CORRECTION_OPCODE && frame.payload.length >= 4 ) {
					// 775B50 (0x775BDE): a halt naming an owned pet that holds
					// an assist target starts its countdown (+0xAB30).
					petAssistCountdowns = haltedPetAssistCountdowns(
						petAssistCountdowns,
						viewOf( frame.payload )
							.getUint32( 0, true ),
						petAssists,
						now
					);
				}
				if ( fight && frame.opcode === SKILL_CAST_RESULT_OPCODE ) {
					// 776830: the local player's own cast of a skill that assists,
					// at a target in the world, sends its attack pets in.
					const cast = ownCastTarget( frame.payload, localGid );
					if ( cast && cast.target && combat.assistsCompanions( cast.skill ) && readEntity( cast.target ) ) {
						const pets = [ ...cosRecords.values() ].map( record => ({
							...record,
							present: readEntity( record.gid ) !== undefined
						}) );
						const assist = petAssistOrders( cast.target, pets, petAssists );
						petAssists = assist.assisting;
						for ( const order of assist.orders ) sendWhenLive( order, true );
					}
				}
				if (
					fight && frame.opcode === VITALS_UPDATE_OPCODE &&
					viewOf( frame.payload ).getUint32(
							0,
							true
						) === localGid
				) {
					const vital = combat.state().vitals.find( row => row.gid === localGid )!;
					// 77A080 processes HP, MP, then abnormal state. Inactive
					// channels can attempt use here; armed channels wait for Tick.
					if ( frame.payload[6]! & 1 ) {
						// 70C550 compares the wire HP (+0x440), never a hit-predicted one.
						potionFacts = { ...potionFacts, hp: combat.wireHp( localGid ) ?? vital.hp ?? potionFacts.hp };
						checkAutomaticPotion( 0, now, "vitals" );
					}
					if ( frame.payload[6]! & 2 ) {
						potionFacts = { ...potionFacts, mp: vital.mp ?? potionFacts.mp };
						mpObservedAtMs = now;
						checkAutomaticPotion( 1, now, "vitals" );
					}
					if ( frame.payload[6]! & 4 ) {
						potionFacts = { ...potionFacts, abnormal: vital.abnormal ?? potionFacts.abnormal };
						checkAutomaticPotion( 2, now, "vitals" );
					}
				}

				// B245 [2, code]: the server refused the targeted command at the
				// press, before touching movement (an empty MP pool is 0x3004).
				if ( frame.opcode === SKILL_CAST_RESULT_OPCODE && frame.payload[0] === 2 ) {
					groundSkillMoveSuppressUntil = 0;
					movement.castRefused( now );
				}
				if ( frame.opcode === SKILL_CAST_RESULT_OPCODE ) {
					// 776830 (0x7769D8): an opened cast by an owned pet cancels
					// its halt countdown (+0xAB30 = -1); the pet keeps its
					// target. The entry gates live in castPetAssistCountdowns.
					petAssistCountdowns = castPetAssistCountdowns( petAssistCountdowns, frame.payload );
				}
				if ( item && cast ) returnScroll = cast;
				if ( returnScroll?.skillId && (fight || item && cast) ) {
					const effect = combat.state().attachedEffects.find( row =>
						row.gid === localGid && row.skill === returnScroll?.skillId && row.subject
					);
					if ( effect ) returnScroll = { ...returnScroll, token: effect.token };
					if ( frame.opcode === ENDED_EFFECT_INSTANCES_OPCODE && returnScroll.token && !effect ) {
						returnScroll = undefined;
					}
				}
				// A spent warehouse ticket opens the room on the player's own gid.
				if ( item && used && localGid && isWarehouseTicket( used.typeFlags ) ) {
					targeting.serviceRequested( localGid, true );
					storage.open( localGid );
					dirty = true;
				}
				if ( item && pickupSlot !== undefined ) {
					// Source-window line rules: a pickup (types 6/0x1C, source
					// 0) names the gain even on a merge; a grant (type 0x0E,
					// source 3) stays silent on a merge (#2256, #2257).
					const notice = pickupNotice(
						pickupBefore,
						inventory.state().inventory.find( i => i.slot === pickupSlot ),
						pickupGrant
					);
					if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
				}
				// A gain into the gold slot (0xFE) prints the whole heap: pickup
				// types 6/0x1C and the grant type 0x0E resolve to window 0x46 with
				// slot 0xFE (7653D0), and that branch of
				// CPSMission_ApplyInventoryOperation reads the u32 and prints
				// UIIT_MSG_STATE_GAIN_GOLD (7571E1). The balance itself rides 0x30B3.
				if (
					item && frame.opcode === ITEM_MOVE_RESPONSE_OPCODE && frame.payload.length === 7 &&
					frame.payload[0] === 1 &&
					(frame.payload[1] === 6 || frame.payload[1] === 0x1c || frame.payload[1] === 14) &&
					frame.payload[2] === 254
				) {
					notices = [ ...notices.slice( -99 ), {
						key: "UIIT_MSG_STATE_GAIN_GOLD",
						value: new DataView( frame.payload.buffer, frame.payload.byteOffset, 7 ).getUint32( 3, true ),
						nativeType: 1,
						sequence: ++noticeSequence
					} ];
				}
				if (
					frame.opcode === OBJECT_STATE_REFRESH_OPCODE && frame.payload.length === 6 &&
					frame.payload[4] === 11 &&
					new DataView( frame.payload.buffer, frame.payload.byteOffset, 6 ).getUint32( 0, true ) === localGid
				) {
					teleportMode = frame.payload[5]!;
					if ( teleportMode === 0 ) {
						if ( returnScroll ) {
							notices = [ ...notices.slice( -99 ), {
								key: "UIIT_MSG_TRANSITION_CANCEL_RESULT",
								value: 0,
								sequence: ++noticeSequence
							} ];
						}
						returnScroll = undefined;
					}
					dirty = true;
				}
				const answer = jobGuildAnswer( frame, job, jobWarGuideRule );
				if ( answer ) {
					job = answer.job;
					if ( answer.aliasChecked !== undefined ) {
						jobAliasChecked = { alias: answer.aliasChecked, sequence: ++jobAliasChecks };
					}
					if ( answer.notice ) {
						notices = [ ...notices.slice( -99 ), { ...answer.notice, sequence: ++noticeSequence } ];
					}
					dirty = true;
					return true;
				}
				const rankAnswer = jobRankAnswer( frame );
				if ( rankAnswer ) {
					const list = rankAnswer.list;
					if ( list ) {
						jobRanks = {
							lists: [
								...jobRanks.lists.filter( l => l.job !== list.job || l.kind !== list.kind ),
								list
							],
							opened: { job: list.job, kind: list.kind, sequence: (jobRanks.opened?.sequence ?? 0) + 1 }
						};
					}
					if ( rankAnswer.notice ) {
						notices = [ ...notices.slice( -99 ), { ...rankAnswer.notice, sequence: ++noticeSequence } ];
					}
					dirty = true;
					return true;
				}
				const outcomeAnswer = jobOutcomeAnswer( frame, jobOutcome, targeting.state().target ?? 0 );
				const prevAnswer = outcomeAnswer ? null : jobPrevInfoAnswer( frame );
				if ( outcomeAnswer || prevAnswer ) {
					if ( outcomeAnswer ) jobOutcome = outcomeAnswer.outcome;
					const notice = outcomeAnswer ? outcomeAnswer.notice : prevAnswer;
					if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					dirty = true;
					return true;
				}
				const jobExp = jobExpUpdate( frame, job, localCountry );
				if ( jobExp ) {
					job = jobExp.job;
					for ( const notice of jobExp.notices ) {
						notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					}
					dirty = true;
					return true;
				}
				// The suit move's answer waits for the dress bar (jobdress.go).
				const dress = jobDressSeconds( frame, localGid );
				if ( dress !== null ) inventory.holdForDress( now + dress * 1000 + JOB_DRESS_ANSWER_GRACE_MS );
				if ( frame.opcode === BERSERK_RESPONSE_OPCODE ) {
					const p = frame.payload;
					if ( !p.length || p.length !== (p[0] === 1 ? 1 : 2) ) throw Error( "Invalid Berserk response" );
					if ( p[0] !== 1 ) berserkPending = false;
					const notice = p[0] === 1 ? null : constantNativeNotice( 26, p[1]! );
					if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					dirty = true;
					return true;
				}
				// The flag-war event (4b2530): notices plus the mission
				// timer and carrier the snapshot publishes. The own team
				// arrives with the match work; null keeps scored-mission
				// notices silent until then.
				if ( frame.opcode === FLAG_WAR_EVENT_OPCODE ) {
					const event = decodeFlagWarEvent( frame.payload );
					if ( event ) {
						if ( event.type === "missionStart" ) {
							flagWarTeam = event.team;
							flagWarTimerEndsAt = now + FLAG_WAR_MATCH_MS;
						} else if ( event.type === "elapsed" ) {
							flagWarTimerEndsAt = now + Math.max( 0, FLAG_WAR_MATCH_MS - event.ms );
						} else if ( event.type === "timerStop" || event.type === "gameStart" ) {
							flagWarTimerEndsAt = 0;
							flagWarCarrierGid = 0;
							if ( event.type === "gameStart" ) flagWarTeam = null;
						} else if ( event.type === "flagDrop" || event.type === "missionScored" ) {
							// The flag is on the ground, or scored: nobody
							// carries it until the next carrier mark.
							flagWarCarrierGid = 0;
						}
						if ( event.type === "carrier" ) flagWarCarrierGid = event.gid;
						const notice = flagWarNotice( event, flagWarRequest !== 2, flagWarTeam );
						if ( targeting.settleFlagWar( event.type, flagWarRequest ) ) flagWarRequest = 0;
						if ( notice ) notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
						dirty = true;
					}
					return true;
				}
				// Port-only (#1689, and the weapon switch scroll): while a
				// port scroll's use is in flight its refusal bytes read as
				// that scroll's own lines; any 0xB5BD answer retires the
				// flight. All other refusals stay on the native mapper,
				// byte-exact.
				const portRefusal = frame.opcode === ITEM_USE_RESPONSE_OPCODE && frame.payload[0] === 2 &&
					frame.payload[1] !== undefined;
				const portLine = renameUseInFlight && portRefusal ?
					nameChangeFailureText( frame.payload[1]! ) :
					weaponSwitchUseInFlight && portRefusal ?
					weaponSwitchFailureText( frame.payload[1]! ) :
					raceSwitchUseInFlight && portRefusal ?
					raceSwitchFailureText( raceSwitchUseInFlight, frame.payload[1]! ) :
					undefined;
				// Later-native (#3903): a party/user/enroll flight's refusal
				// byte names its text row; an enroll's success is the set
				// line. Any 0xB5BD answer retires the flight.
				const reverseKey = reverseFlight !== 0 && portRefusal ?
					reverseReturnFailureKey( frame.payload[1]! ) :
					undefined;
				const reverseSet = frame.opcode === ITEM_USE_RESPONSE_OPCODE && frame.payload[0] === 1 &&
					reverseFlight === REVERSE_RETURN_ENROLL;
				// The v1.188 Collection Book (#4898): a confirmed talisman
				// use's answer. The success prints RECORD_FINISH; the
				// already-registered refusal (0x1818's low byte) prints
				// RECORD_ERR and keeps the item. Any ask retires the flight.
				const bookFlight = collectionBookUseInFlight;
				const bookLine = frame.opcode !== ITEM_USE_RESPONSE_OPCODE || bookFlight === null ?
					undefined :
					frame.payload[0] === 1 && frame.payload[1] === bookFlight ?
					"UIIT_MSG_COLLECTION_WINDOW_RECORD_FINISH" :
					frame.payload[0] === 2 && frame.payload[1] === COLLECTION_BOOK_ALREADY_REGISTERED_CODE ?
					"UIIT_MSG_COLLECTION_WINDOW_RECORD_ERR" :
					undefined;
				if ( frame.opcode === ITEM_USE_RESPONSE_OPCODE ) {
					renameUseInFlight = false;
					weaponSwitchUseInFlight = false;
					raceSwitchUseInFlight = null;
					reverseFlight = 0;
					collectionBookUseInFlight = null;
				}
				// Port-only (#4136): a 0xB495 answer retires the noted
				// gate band; the level refusal below reads the note.
				const notedMinLevel = gateTravelMinLevel, notedMaxLevel = gateTravelMaxLevel;
				if ( frame.opcode === PORTAL_RESULT_OPCODE ) gateTravelMinLevel = gateTravelMaxLevel = 0;
				const refusal = (portLine ?
					{ key: "", value: 0, text: portLine, nativeType: 5 as const } :
					undefined) ??
					(bookLine ? { key: bookLine, value: 0, nativeType: 5 as const } : undefined) ??
					(reverseKey ? { key: reverseKey, value: 0, nativeType: 5 as const } : undefined) ??
					(reverseSet ?
						{
							key: "UIIT_MSG_REVERSE_RETRUN_SCROLL_USER_APPOINT_SELECTION_END",
							value: 0,
							nativeType: 5 as const
						} :
						undefined) ??
					recallAppointmentNotice( frame.opcode, frame.payload ) ??
					targetNotice( frame.opcode, frame.payload ) ??
					portalNotice( frame.opcode, frame.payload, notedMinLevel, notedMaxLevel ) ??
					repairNotice( frame.opcode, frame.payload ) ??
					inventoryNotice( frame.opcode, frame.payload, localCountry, mallRequest, battleArena.enabled() ) ??
					alchemyNotice( frame.opcode, frame.payload ) ??
					socketAlchemyNotice( frame.opcode, frame.payload ) ??
					awakenNotice( frame.opcode, frame.payload ) ??
					skillNotice(
						frame.opcode,
						frame.payload,
						localCountry,
						fortressActive( fortress ),
						false,
						frame.opcode === 0xb245 && !!previousTarget.target &&
							readEntity( previousTarget.target )?.kind === "structure"
					);
				if ( refusal ) notices = [ ...notices.slice( -99 ), { ...refusal, sequence: ++noticeSequence } ];
				const exchanged = inventory.takeExchangeNotice();
				if ( exchanged ) notices = [ ...notices.slice( -99 ), { ...exchanged, sequence: ++noticeSequence } ];
				if ( target ) {
					const selection = targeting.state();
					if (
						frame.opcode === OBJECT_SELECT_RESULT_OPCODE && frame.payload[0] === 1 &&
						previousTarget.targetPending &&
						!selection.targetPending && targeting.opensTalkPane()
					) npcConversation.select( selection.target );
					else if ( !selection.target ) npcConversation.clear();
				}
				if ( frame.opcode === ARENA_CHEST_OPCODE ) {
					const chest = inventory.state().arenaChest;
					if ( chest?.skillCooldowns ) combat.restoreCooldowns( chest, catalog, now );
				}
				if ( item ) {
					guide = queueGuide(
						guide,
						guideInventoryEvents(
							inventory.state().inventory,
							inventory.state().equipmentSlotCount ?? 0,
							guideSummons
						)
					);
				}
				if ( frame.opcode === OBJECT_SOURCE_MOVE_OPCODE ) dirty = true;
				if (
					item || target || fight || (refusal && frame.opcode === EXCHANGE_RESULT_OPCODE) ||
					frame.opcode === PORTAL_RESULT_OPCODE ||
					frame.opcode === REBIRTH_POINT_APPOINT_RESULT_OPCODE
				) {
					dirty = true;
					return true;
				}
				return false;
			} finally {
				const inventoryAfter = inventory.state().inventory, moves = inventory.takeBindingMoves();
				if ( inventoryBefore !== inventoryAfter || moves.length ) {
					const next = reconcileQuickslotInventory(
						bindings.quickSlots,
						inventoryBefore,
						inventoryAfter,
						moves,
						{
							inventorySlotCount: inventory.state().inventorySlotCount,
							country: localCountry,
							progression,
							maxHp: potionFacts.maxHp,
							maxMp: potionFacts.maxMp
						},
						frame.opcode === ITEM_USE_RESPONSE_OPCODE && frame.payload[0] === 1
					);
					for ( let i = 0; i < next.length; i++ ) {
						if ( next[i] !== bindings.quickSlots[i] ) {
							bindingRepairs.set( next[i]!.slot, next[i]! );
							dirty = true;
						}
					}
					bindings = { ...bindings, quickSlots: next.filter( row => row.kind !== 0 ) };
					flushBindingRepairs();
				}
			}
		},
		/*
================
noteGateTravel

Port-only, not native (#4136, #3541): the world core notes the
clicked gate link's level band as its 0x7495 request goes out; the
0xB495 answer reads the note (a level refusal names the band) and
retires it. A band of 0/0 notes nothing.
================
		*/
		noteGateTravel( minLevel: number, maxLevel = 0 ) {
			gateTravelMinLevel = minLevel;
			gateTravelMaxLevel = maxLevel;
		},
		/*
================
outstandingSince

When the oldest request still waiting for its answer left (a movement
command, the open inventory transaction or a pending target select or
release), or undefined. The world
session reads it to tell a stalled connection from a lost answer.
================
		*/
		noteInput: movement.noteInput,
		outstandingSince(): number | undefined {
			return oldestOutstanding()?.at;
		},
		/*
================
outstandingLane

Which lane the oldest outstanding request belongs to, or undefined.
The stall incident names it: one lane stuck while the world streams
is not a silent link (#2148).
================
		*/
		outstandingLane(): string | undefined {
			return oldestOutstanding()?.lane;
		},
		/*
================
step

Advance deadlines on the worker clock after queued packets commit and
before take assembles the presentation snapshot.
================
		*/
		step( now: number, local?: EntityState, sentFrames = 0 ) {
			repeatPress.budget( now, sentFrames );
			inventorySince = inventory.state().inventoryPending ? inventorySince ?? now : undefined;
			movement.holdPrediction( movementDropped( now ) );
			if ( arrowKeys.step( now, arrowMover( local ), arrowGate( now, local ) === "open" ) ) {
				pickup.clear();
				selectionDecal = null;
			}
			// A turn changes the facing every tick, walking or standing: publish
			// it (a standing turn moves nothing else that would).
			if ( arrowKeys.rate() ) dirty = true;
			// A gate can open or close with no command or frame (a cast's action
			// window ends): republish when the answer changes.
			const refusal = groundWalkRefusal( now, local );
			const predictable = boat !== 2 && refusal === null;
			const held = refusal === "cast" || refusal === "suppressed";
			if ( predictable !== walkPredictable || held !== walkHeld ) {
				walkPredictable = predictable;
				walkHeld = held;
				dirty = true;
			}
			const pickupOpen = !!local && pickupPredictableNow( now, local );
			if ( pickupOpen !== pickupPredictable ) {
				pickupPredictable = pickupOpen;
				dirty = true;
			}
			if ( petAssists.size || petAssistCountdowns.size ) {
				const targets = new Map<number, EntityState>();
				for ( const target of petAssists.values() ) {
					const row = readEntity( target );
					if ( row ) targets.set( target, row );
				}
				petAssists = retainedPetAssists( petAssists, new Set( cosRecords.keys() ), targets );
				// 77DFA0: a halt countdown that reaches zero forgets the
				// pet's assist target; one whose target is gone resets.
				const advanced = advancedPetAssistCountdowns( petAssists, petAssistCountdowns, now );
				petAssists = advanced.assisting;
				petAssistCountdowns = advanced.countdowns;
			}
			const warNext = advanceGuildWarClock( social, now );
			if ( warNext !== social ) {
				if ( warNext.notice ) {
					notices = [ ...notices.slice( -99 ), { ...warNext.notice, sequence: ++noticeSequence } ];
				}
				social = { ...warNext, notice: undefined };
				dirty = true;
			}
			if ( crafting.step( now ) ) dirty = true;
			flushBindingRepairs();
			const fortressNext = advanceFortressCountdowns( fortress, now );
			if ( fortressNext !== fortress ) {
				fortress = fortressNext;
				if ( social.guild ) {
					for ( const notice of fortressCountdownNotices( fortress ) ) {
						notices = [ ...notices.slice( -99 ), { ...notice, sequence: ++noticeSequence } ];
					}
				}
				dirty = true;
			}
			if ( moveReservation.holding() && (!local || local.appearanceState?.[0] === 2) ) {
				moveReservation.clear();
				if ( selectionDecal?.kind === "ground" ) selectionDecal = null;
				dirty = true;
			}
			if ( moveReservation.holding() && local && local.appearanceState?.[0] !== 2 ) {
				cancelActionForMovement();
			}
			const sharedOwners = new Set( (social.options & 2) ? social.members.map( member => member.id ) : [] );
			for (
				const frame of cosPickup.step( {
					now,
					local,
					records: cosRecords.values(),
					sharedOwners,
					read: readEntity,
					pickupKinds: petPickupKinds,
					petGearFilter: attackPetExpansion ? petGearFilterRule : undefined
				} )
			) {
				sendFrame( frame );
			}
			const huntReturning = guardMacroHuntArea( now, local );
			// A held click walks as soon as every gate that held it clears:
			// the caster leaves action state 2 (the skill's action window
			// ends or it is cancelled) and the ground-skill suppress window
			// runs out. Death forfeits it.
			if (
				moveReservation.holding() && !castLocked( now ) &&
				now >= groundSkillMoveSuppressUntil
			) {
				const held = moveReservation.take()!;
				if ( !local || local.appearanceState?.[0] === 2 ) {
					// A forfeited click takes its marker with it.
					if ( held.kind === "move" && selectionDecal?.kind === "ground" ) selectionDecal = null;
					dirty = true;
				} else {
					try {
						api.command( held, now, undefined, local );
					} catch ( error ) {
						moveReservation.fail( String( error ) );
						dirty = true;
					}
				}
			}
			// A held skill press goes out when due, through the same command
			// path as a fresh one: aimed at the newest selection, as core.ts
			// aims a fresh press. Death forfeits it, and so does a monster
			// that died while it was held.
			const duePress = skillPress.due( now );
			if ( duePress ) {
				dirty = true;
				const { gid: _held, ...press } = duePress.command, gid = targeting.selectionIntent() || undefined;
				const command = gid ? { ...press, gid } : press;
				const target = gid === undefined ? undefined : readEntity( gid );
				if (
					local && local.appearanceState?.[0] !== 2 &&
					!(target?.kind === "monster" && target.appearanceState?.[0] === 2)
				) {
					try {
						api.command( command, now, target, local );
					} catch {
						// The press lost its target or skill while held: it lapses.
					}
				}
			}
			if ( quests.step( now ) ) dirty = true;
			if ( approach.phase === "moving" ) {
				const approachingTarget = approach.target;
				const m = movement.state();
				if ( !local || local.appearanceState?.[0] === 2 ) {
					approach = interactionApproachTransition( approach, { kind: "cancel" } );
				} else if (
					!targeting.state().targetPending &&
					(m.pose && !interactionApproach( m.pose, approachingTarget ) || !m.moving && !m.pendingMoves)
				) {
					// 693AD0 via CNavigationDeadreckon_OnTick: the pending select is
					// dispatched once in reach or when the walk ends, wherever that is;
					// the server's 4A8E10 range check decides.
					if ( approach.visit ) visitStall( approachingTarget );
					else selectEntity( approachingTarget, now );
					approach = interactionApproachTransition( approach, { kind: "arrived" } );
					dirty = true;
				}
			}
			if ( npcConversation.step( now ) ) dirty = true;
			// The member's recall box lives 20 seconds: at the deadline it
			// closes and nothing is sent (finding claim 3.4).
			if ( social.partyRecallPrompt && now >= social.partyRecallPrompt.expiresAt ) {
				social = withoutPartyRecallPrompt( social );
				dirty = true;
			}
			// 5491D0: the Guild Recall window closes after 180 s, sending nothing.
			if ( social.guildRecallPrompt && now >= social.guildRecallPrompt.expiresAt ) {
				social = withoutGuildRecallPrompt( social );
				dirty = true;
			}
			const conversation = npcConversation.state();
			if ( conversation.phase !== "closed" && targeting.state().target !== conversation.gid ) {
				npcConversation.clear();
				dirty = true;
			}
			if ( academy?.joinRequest && now >= academy.joinRequest.expires ) {
				// 526580: the box's 15 s timer answers a refusal.
				send( academyJoinAnswer( academy.joinRequest, false ) );
				academy = { ...academy, joinRequest: null };
				dirty = true;
			}
			if ( partyMatching.request && now >= partyMatching.request.expires ) {
				const { a, b } = partyMatching.request,
					next = partyMatchRequest(
						partyMatching,
						{ kind: "party-match-answer", a, b, answer: 2 },
						0,
						levelCap
					);
				if ( next.frame ) send( next.frame );
				partyMatching = next.state;
				dirty = true;
			}

			const vital = combat.state().vitals.find( v => v.gid === localGid );
			potionFacts = {
				...potionFacts,
				alive: !!local && ((local.appearanceState?.[0] ?? 1) & 1) !== 0,
				// The wire HP, as 70C550: a hit result predicted after an absolute
				// that already held it would otherwise drink early (BR-261014-1051-49A0).
				hp: combat.wireHp( localGid ) ?? vital?.hp ?? potionFacts.hp,
				mp: vital?.mp ?? potionFacts.mp,
				abnormal: vital?.abnormal ?? potionFacts.abnormal
			};
			finishEndedMotions( now );
			if ( !huntReturning ) predictQueuedCast( now, local );
			const low = [
				vitalWarning( potionFacts.hp, potionFacts.maxHp ),
				vitalWarning( potionFacts.mp, potionFacts.maxMp )
			];
			for ( const kind of [ 0, 1 ] as const ) {
				if (
					local && low[kind] && !warnings[kind] && options.warningSound &&
					(kind === 0 ? options.hpWarning : options.mpWarning)
				) play( "SND_ALARM", now );
			}
			warnings = local ? low : [ false, false ];
			if (
				returnScroll?.skillId &&
				(!potionFacts.alive || now >= returnScroll.startedAtMs + returnScroll.durationMs)
			) {
				returnScroll = undefined;
				dirty = true;
			}
			for ( const kind of [ 0, 1, 2 ] as const ) checkAutomaticPotion( kind, now, "timer" );
			checkMacroPotion( now );
			// Hunt selects (and survives) before the skill tick so a new
			// target is visible to Auto-Skills on the same frame.
			const strikes = combat.takeLocalStrikeTargets();
			if ( !huntReturning ) {
				const fallback = checkMacroHunt( now, local, strikes );
				checkMacroPetSkill( now, local );
				if ( !checkMacroSkill( now, local ) && fallback && local ) macroHuntBasicAttack( now, local, fallback );
			}

			// A predicted attack chase follows its target: while the target
			// moves, the leg re-aims at its new boundary, as the server's
			// follow re-aims its own walk. A target gone, dead, or in another
			// region ends the follow where the walker stands. The chase
			// clears itself when the prediction closes (adopted or answered).
			if ( chase !== undefined ) {
				if ( movement.approachPredictedSince() === undefined ) chase = undefined;
				else {
					const target = readEntity( chase.gid ), pose = movement.state().pose;
					if (
						!target || !pose || target.regionId !== pose.regionId ||
						target.kind === "monster" && target.appearanceState?.[0] === 2
					) {
						movement.settlePrediction( now );
						chase = undefined;
					} else {
						const stop = combatStopPoint( pose.x, pose.z, target.x, target.z, chase.admission );
						if (
							Math.hypot( stop.x - chase.stopX, stop.z - chase.stopZ ) >= 1 &&
							movement.retargetPrediction(
								{ regionId: pose.regionId, x: stop.x, y: target.y, z: stop.z, angle: pose.angle },
								now
							)
						) {
							chase.stopX = stop.x;
							chase.stopZ = stop.z;
						}
					}
				}
			}

			// A predicted skill run-up the server did not walk: it cast the
			// pressed skill where the caster stood (the target was within its
			// reach after all), or never answered. Walk back to the start the
			// server kept. Another cast meanwhile (an imbue) is not that answer.
			// A predicted attack chase answers the same way: its attack cast.
			const runUpSince = movement.approachPredictedSince();
			if (
				runUpSince !== undefined &&
				(combat.state().casts.some( c =>
					c.caster === localGid && c.receivedAtMs !== undefined &&
					(c.skill === runUpSkill || chase !== undefined && c.target === chase.gid) &&
					c.receivedAtMs >= runUpSince && c.cancelledAtMs === undefined
				) || now - runUpSince > 4 * skillPress.oneWayMs() + SKILL_ANSWER_SLACK_MS)
			) movement.endPrediction( now );
			const combatChanged = combat.step( now ), inventoryStepped = inventory.step( now );
			const sortEnded = stepInventorySort( now );
			const petBagEnded = stepPetBagRun( now );
			const storageTakeAllEnded = stepStorageTakeAll( now );
			journalClock = now;
			journalBagChange( now, INVENTORY_JOURNAL_LOCAL, NO_PAYLOAD );
			const trained = training.step( now ), moved = movement.step( now ), targeted = targeting.step( now );
			if ( (boat === 1 || boat === 2 && deck?.snapshot().mode === "helm") && innPath.length && now >= innDue ) {
				const state = movement.state();
				if ( state.pose && !state.moving ) {
					const p = innLocal( state.pose );
					while ( innPath.length ) {
						const dest = innPath[0]!, t = innLocal( dest );
						if ( Math.hypot( t.x - p.x, t.z - p.z ) < .65 ) {
							innPath.shift();
							if ( dest === sitAt ) {
								sitAt = undefined;
								if (
									local && !local.mountedOn && local.appearanceState?.[0] !== 2 &&
									local.movementMode !== MOVEMENT_SEATED && !castLocked( now )
								) {
									sendFrame( { opcode: MOTION_STATE_REQUEST_OPCODE, payload: Uint8Array.of( 4 ) } );
								}
							}
							continue;
						}
						if (
							Math.hypot( t.x - p.x, t.z - p.z ) > 198 || castLocked( now ) ||
							local?.appearanceState?.[0] === 2
						) {
							innPath = [];
							break;
						}
						const goal = boat === 2 ? dest : innClip( state.pose, dest ) ?? dest;
						const end = innLocal( goal );
						if ( Math.hypot( end.x - t.x, end.z - t.z ) > 1.5 ) {
							innPath = [];
							break;
						}
						movement.request( goal, now );
						innDue = now + 300;
						break;
					}
				}
			}
			const trip = waitress?.Trip;
			if (
				trip?.Stage === "pay" && trip.GID === localGid && trip.Start !== paidTurn &&
				local?.movementMode === MOVEMENT_SEATED && dishes[trip.Slot] && !inventory.state().inventoryPending
			) {
				const pose = movement.state().pose;
				if ( pose && nearestSeat( pose ) === trip.Seat ) {
					paidTurn = trip.Start;
					inventory.trade( true, trip.Slot, 1, 0, now, undefined, true );
					dirty = true;
				}
			}
			if ( berth && !innPath.length ) {
				berth = undefined;
				dirty = true;
			}
			if ( fleet.step( now ) ) {
				if ( deck ) {
					const ship = fleet.snapshot().find( s => s.crew.some( m => m.gid === localGid ) );
					if ( ship && passenger ) movement.carry( ship.pose, now );
					else if ( ship ) {
						const local = movement.state().pose;
						if ( local && Math.abs( local.y - ship.pose.y ) > 1 ) {
							movement.carry( { ...local, y: ship.pose.y }, now );
						}
					}
				}
				dirty = true;
			}
			if ( deck ) {
				if (
					deck.step(
						now,
						movement.state().pose && parked( movement.state().pose! ) ?
							8192 :
							movement.state().pose?.angle ?? 0
					)
				) dirty = true;
				if ( localGid && now >= reportAt ) {
					const state = deck.snapshot();
					const key = [ Math.round( state.x ), Math.round( state.z ), state.facing, state.walking ].join(
						","
					);
					if ( key !== reported || state.walking ) {
						send( deckReport( localGid, state ) );
						reported = key;
					}
					reportAt = now + 100;
				}
			}
			if ( crossing !== undefined && localGid ) {
				const p = movement.state().pose;
				const ships = fleet.snapshot();
				const aboard = ships.find( s => s.crew.some( m => m.gid === localGid ) );
				const edge = deck?.snapshot();
				const vessel = ships.find( s => s.gid === crossing );
				const plank = crossing === 0 ? p && landingAt( p ) : vessel && landingAt( vessel.pose );
				if ( crossing === 0 && deck && !aboard && plank && ships.some( s => parked( s.pose ) && s.board ) ) {
					movement.sail( false, true );
					movement.carry( plank, now );
					deck = undefined;
					boat = 1;
					passenger = false;
					crossing = undefined;
					innPath = pierRoute( plank, false );
					innDue = now;
					dirty = true;
				} else if ( crossing && aboard?.gid === crossing && !deck ) {
					passenger = crossing !== localGid;
					boat = 2;
					movement.sail( true, true );
					movement.carry( aboard.pose, now );
					deck = createDeck( 8192, passenger, true );
					crossing = undefined;
					reported = "";
					dirty = true;
				} else if ( p && now >= crossDue && !movement.state().moving ) {
					const a = innLocal( p );
					const ready = crossing === 0 ?
						edge && parked( p ) && !edge.walking && edge.x >= 50 && Math.abs( edge.z ) < 1 &&
						Math.cos( edge.yaw - Math.PI / 4 ) > .999 :
						!innPath.length && plank &&
						Math.hypot( a.x - innLocal( plank ).x, a.z - innLocal( plank ).z ) < .95;
					if ( ready ) {
						send( plankReport( localGid, crossing ) );
						crossDue = now + 350;
					}
				}
			}
			dirty = combatChanged || inventoryStepped || sortEnded || petBagEnded || storageTakeAllEnded || trained ||
				chat.step( now ) ||
				moved ||
				targeted || dirty;
		},
		/*
================
die
================
		*/
		die( gid: number, now: number ) {
			combat.cancelGuided( gid, now );
			if ( gid === localGid ) {
				groundSkillMoveSuppressUntil = 0;
				downUntil = 0;
				summonFlowerPlacement = null;
				summonFlowerSentAtMs = null;
				movement.life( 2, now );
				potionFacts = { ...potionFacts, alive: false };
				selectionDecal = null;
				summonFlowerPlacement = null;
				summonFlowerSentAtMs = null;
				dirty = true;
			}
		},
		takeDisplacements: combat.takeDisplacements,
		takeCancellations: combat.takeCancellations,
		// The inventory, social, tier-roster and damaged-frame lanes'
		// skipped steps, for the world's degraded reports (core
		// takeDegradations drains every owner).
		takeDegradations: () => [
			...inventory.takeDegradations(),
			...jobHonorTiers.takeDegradations(),
			...socialDegradations.splice( 0 ),
			...frameDegradations.splice( 0 )
		],
		/*
================
cancelCast
================
		*/
		cancelCast( token: number, now: number ) {
			movement.cancelCast( token, now );
			dirty = true;
		},
		guidedArrival: combat.guidedArrival,
		/*
================
displace
================
		*/
		displace( command: import("@/engine/contracts/gameplay").CastDisplacement, now: number ) {
			if ( command.gid === localGid ) {
				const arrival = movement.displace( command, now );
				trackKnockdown( command, now );
				dirty = true;
				return arrival;
			}
		},
		/*
================
take

Publish only after mutation. Clear the dirty flag once all owner snapshots
have been collected so consumers never observe half of a packet update.
================
		*/
		/*
================
bindReferences

The composition root hands over the world catalog's lookups.
================
		*/
		bindReferences( references: WorldReferences ) {
			worldReferences = references;
			social = withMemberCountries( social );
		},
		/*
================
take

The published plane when something changed since the last take, else null.
================
		*/
		isPassenger: () => passenger,
		canBoard( gid: number ) {
			return boat === 1 && fleet.snapshot().some( s => s.gid === gid && s.board );
		},
		take(): GameplayState | null {
			// A bag change no frame or tick made (a local command) is still a change.
			journalBagChange( journalClock, INVENTORY_JOURNAL_LOCAL, NO_PAYLOAD );
			if ( reconcileSummonFlower() ) dirty = true;
			if ( !dirty ) {
				return null;
			}
			dirty = false;
			const m = movement.state(), i = inventory.state(), c = combat.state();
			for ( const row of petTraining.recipients() ) {
				if ( row.gid !== localGid && !readEntity( row.gid ) ) petTraining.removeRecipient( row.gid );
			}
			const npcState = {
				npcConversation: npcConversation.state(),
				npcWindow: npcConversation.window(),
				restorationRevision: npcConversation.restorationRevision(),
				npcEventGreeting: npcConversation.eventGreeting()
			};
			const cosVital = activeCos ? c.vitals.find( v => v.gid === activeCos!.gid ) : undefined;
			const cos = activeCos ?
				{
					...activeCos,
					hp: cosVital?.hp ?? activeCos.hp,
					mp: cosVital?.mp ?? activeCos.mp,
					dead: (cosVital?.hp ?? activeCos.hp) === 0 || activeCos.dead
				} :
				undefined;
			return {
				...npcState,
				abnormalRecords,
				returnScroll,
				musicMode: eventMusicMode( musicMode, environment.groups, christmasCarols ),
				gmReplies,
				tradeStars,
				// Port-only (#3163): the cargo's distance to the next star,
				// published under SRO_TRADE_TIERS (trade-progress.ts).
				...(tradeProgress.state() ? { tradeProgress: tradeProgress.state()! } : {}),
				// Port-only caravan hire window (caravan-hire.ts).
				...(caravanHire.state() ? { caravanHire: caravanHire.state()! } : {}),
				...(caravanHire.lead() ? { caravanLead: caravanHire.lead()! } : {}),
				...(caravanHire.hireNpc() ? { caravanHireNpc: caravanHire.hireNpc()! } : {}),
				// The v1.696 Server Mission gauge 0x34F2 sets (server-event.ts).
				...(serverEvent.state() ? { serverEventGauge: serverEvent.state()! } : {}),
				// Port-only Server Mission Engine state 0x3FE3 sets (server-mission.ts).
				...(serverMission.state() ? { serverMission: serverMission.state()! } : {}),
				eligibility,
				...(gmCatalogPending && gmCatalog ? { gmCatalog } : {}),
				autoPotion,
				selectionDecal,
				summonFlowerPlacement,
				siegeGroundPlacement: siegeGroundArmPublished(),
				notices,
				partyMatching,
				levelCap,
				...(equipmentSets.length ? { equipmentSets } : {}),
				academy,
				pkStatus,
				guide,
				bubbleGuide,
				paramJobs: paramJobs.state(),
				countJobs: countJobs.state(),
				reverseReturnChoice: countJobs.choosing() !== null,
				...(storageAutoStack ? { storageAutoStack } : {}),
				...(chatItemLinks ? { chatItemLinks } : {}),
				...(boat ? { boat, boatOwned, berth, passenger, waitress, darts: hall, ships: fleet.snapshot() } : {}),
				...(deck ? { deck: deck.snapshot() } : {}),
				uiTuning,
				...(tradeTiers ? { tradeTiers } : {}),
				...(consignment ? { consignment } : {}),
				...(mainMenu ? { mainMenu } : {}),
				...(pvpQueue ? { pvpQueue } : {}),
				...(jobSuitHidesArmor ? { jobSuitHidesArmor } : {}),
				...(moonlitThiefSuit ? { moonlitThiefSuit } : {}),
				...(fellowRiding ? { fellowRiding } : {}),
				...(fellowLoadoutRule ? { fellowLoadoutRule } : {}),
				...(attackPetExpansion ? { attackPetExpansion } : {}),
				...(alchemyBox ? { alchemyBox } : {}),
				...(alexandria ? { alexandria } : {}),
				...(battleArena.enabled() ? { battleArenaOn: true } : {}),
				// The v1.188 Collection Book (#4898): the snapshot says in one
				// frame both that the shard runs the book and what it holds,
				// so its presence is the shard's word (finding section 3,
				// port choice 3).
				...(collectionBook.view() ? { collectionBook: collectionBook.view()! } : {}),
				...(raisedGoldCaps ? { raisedGoldCaps } : {}),
				...(wideTradeGold ? { wideTradeGold } : {}),
				...(publishedStorageGoldDepositLimit !== undefined ?
					{ storageGoldDepositLimit: publishedStorageGoldDepositLimit } :
					{}),
				...(inventorySortRule ? { inventorySort: true } : {}),
				...(storageTakeAllRule ? { storageTakeAll: true } : {}),
				...(shipwreckFrom90Rule ? { shipwreckFrom90: true } : {}),
				...(activityHonorRule ? { activityHonor: true } : {}),
				...(shardHelp.length ? { shardHelp } : {}),
				...(jobWarGuideRule ? { jobWarGuide: true } : {}),
				...(v1696SocialRule ? { v1696Social: true } : {}),
				...(homingProjectiles ? { homingProjectiles } : {}),
				...(questMarkerColors ? { questMarkerColors } : {}),
				...reverseDestinations,
				...(reverseUserPoint.point() ? { reverseUserPoint: reverseUserPoint.point()! } : {}),
				storage: presentedStorage(),
				playerModels: localPlayerModels(),
				localSex: localPlayerSex(),
				job,
				jobRanks,
				jobOutcome,
				jobAliasChecked,
				cosWindows: cosWindows.filter( row => cosItemRefs2.has( row.itemRefObjId ) ).map( row => ({
					...row,
					reference: cosItemRefs2.get( row.itemRefObjId )!
				}) ),
				...bindings,
				spiritSkills,
				...(spiritSocket ? { spiritSocket: true } : {}),
				...training.state(),
				social,
				fortress,
				fortressForge: presentedForge(),
				...(fortressApplication ? { fortressApplication } : {}),
				...(fortressPortalUntilMs ? { fortressPortalUntilMs } : {}),
				skillCatalog: catalog,
				progression,
				selectedCosGid: cosSelection.selected(),
				cosStatusRecords: cosSelection.statusRecords( cosRecords ),
				cosRecords: [ ...cosRecords.values() ].map( record => {
					const v = c.vitals.find( row => row.gid === record.gid );
					const assistTarget = petAssists.get( record.gid );
					return {
						...record,
						inventory: record.inventory?.map( inventory.present ),
						hp: v?.hp ?? record.hp,
						mp: v?.mp ?? record.mp,
						satiety: v?.satiety ?? record.satiety,
						...(assistTarget ? { assistTarget } : {})
					};
				} ),
				worldClock,
				rebirthMode,
				weather: environment.effective,
				eventGroups: environment.groups,
				...quests.state(),
				chat: chat.state(),
				friends: friends.state(),
				letters: letters.state(),
				activeCos: cos,
				cosResult,
				revision: ++revision,
				localGid,
				...m,
				movementTurnRate: arrowKeys.rate(),
				walkPredictable,
				walkHeld,
				moveHeld: moveReservation.holding(),
				pickupPredictable,
				...i,
				inventorySorting: inventorySort.container(),
				storageTakingAll: storageTakeAll.direction() ?? undefined,
				petBagAction: petBagRun.action() ?? undefined,
				...(i.shop ? { shop: liveShop( i.shop ) } : {}),
				inventoryJournal,
				...c,
				...speedJournal.state( c.buffSlots ),
				...cosJournal.state( cosRecords.values() ),
				...targeting.state(),
				flagWar: { timerEndsAt: flagWarTimerEndsAt, carrierGid: flagWarCarrierGid },
				...skillPress.state(),
				betaPlayers: betaMap.players(),
				jobWar: jobWarMap.players(),
				caravanStars: caravanStars.gids(),
				// Port-only (#3358): the shown Contributor roster
				// (contributor-titles.ts), under SRO_CONTRIBUTOR_TITLES.
				contributorTitles: contributorTitles.names(),
				// Port-only (staff-roster.ts): every staff member's tag and colours,
				// and this character's own capability bits.
				staffRoster,
				staffCapabilities,
				// Port-only (#3907): the SRO Macro settings (sro-macro.ts),
				// under SRO_AUTO_MACRO.
				...(sroMacro.view() ? { sroMacro: sroMacro.view() } : {}),
				uniqueDamageRank: uniqueRank.current(),
				jobHonor: jobHonor.current(),
				// Port-only (#3255): the attendance month and tiers
				// (attendance.ts), under SRO_ATTENDANCE.
				attendance: attendance.present( attendanceReferences ),
				// Port-only (#3648): the Styria Clash standing and its
				// latched result (styria.ts), under SRO_STYRIA_CLASH.
				styria: styria.current(),
				styriaResult: styria.result(),
				// Port-only (#3910): the Battle Arena feed (battle-arena.ts),
				// null while the Experimental row is off.
				battleArena: battleArena.current(),
				// Port-only (#3530): the tier titles' roster
				// (job-honor-tiers.ts), under SRO_JOB_HONOR.
				jobHonorTiers: jobHonorTiers.tiers(),
				// Port-only (#3531): the Unique Status feed
				// (unique-status.ts), under SRO_UNIQUE_STATUS.
				uniqueStatus: uniqueStatus.current(),
				// Port-only (#4961): the Unique History answer
				// (unique-history.ts), under SRO_UNIQUE_HISTORY.
				uniqueHistory: uniqueHistory.current(),
				...(templeReputation.current() ? { templeReputation: templeReputation.current()! } : {}),
				...crafting.view(),
				// Port-only (#4960): the Dynamic Ranking answer
				// (dynamic-ranking.ts), under SRO_DYNAMIC_RANKING.
				dynamicRanking: dynamicRanking.current(),
				// Port-only, custom: the ranked duel's feed (pvp-duel.ts).
				pvpDuel: pvpDuel.current(),
				// The owned titles and the one worn (title-window.ts,
				// #3502), answered on the Title window's ask.
				titleWindow: titleWindow.current(),
				// Every achievement with the player's progress
				// (achievement-window.ts, #6176).
				achievementWindow: achievementWindow.current(),
				mostWanted: mostWanted.current(),
				hwanLevel: localGid === undefined ? undefined : hwanLevel.levelOf( localGid ) || undefined,
				hwanLevels: hwanLevel.all(),
				berserkLooks: berserkLooks.all(),
				fireworks: fireworks.all(),
				petTraining: petTraining.state(),
				fellowLoadout,
				petTailwind: petTraining.tailwind(),
				petGuidance: petTraining.guidance(),
				petHowl: petTraining.howl(),
				petRecipientBuffs: petTraining.recipients(),
				unlimitedItems,
				error: m.error ?? i.error ?? c.error ?? targeting.error() ?? progression.error ??
					training.state().trainingError ?? social.error ?? cosError ?? moveReservation.error() ?? null
			};
		},
		// 0x3369 answers 0x36DD and runs the 0x366A handler (74B880 -> 74B250),
		// whose 685400 -> 6E6270(board, 0) empties every board row, kind 3
		// included; the server re-raises what is still live after the reset.
		// References stay: a re-entry does not resend the item snapshot.
		/*
================
resetWorld

World transfer retires spatial work while retaining character/session data.
================
		*/
		resetWorld() {
			live = false;
			deferredSends = [];
			actionSession.clear();
			pickup.clear();
			repeatPress.clear();
			cosPickup.clear();
			groundSkillMoveSuppressUntil = 0;
			downUntil = 0;
			summonFlowerPlacement = null;
			summonFlowerSentAtMs = null;
			removeSiegePreviews();
			walkPredictable = false;
			walkHeld = false;
			moveReservation.clear();
			quests.clearGathering();
			approach = interactionApproachTransition( approach, { kind: "cancel" } );
			returnScroll = undefined;
			flagWarTimerEndsAt = 0;
			flagWarCarrierGid = 0;
			flagWarRequest = 0;
			flagWarTeam = null;
			teleportMode = 0;
			npcConversation.clear();
			storageTakeAll.cancel();
			storage.close();
			cosWindows = [];
			paramJobs.clear();
			countJobs.clear();
			const vital = combat.state().vitals.find( row => row.gid === localGid );
			if ( vital ) {
				entryVitals = {
					hp: vital.hp,
					mp: vital.mp,
					maxHp: vital.maxHp,
					maxMp: vital.maxMp,
					abnormal: vital.abnormal
				};
			}
			warnings = [ false, false ];
			potionTimers.fill( emptyAutoPotionTimer() );
			autoPotionInputBlocked = false;
			potionFacts = { ...potionFacts, alive: false };
			selectionDecal = null;
			social = withoutResurrection( { ...social, invitation: null } );
			movement.clear();
			arrowKeys.clear();
			targeting.clear();
			combat.clear( true );
			macroDotFlight = undefined;
			berserkPending = false;
			macroCoating.pending = undefined;
			macroCoating.target = 0;
			macroCoating.tried.clear();
			macroCoating.parked.clear();
			macroQueuedAttack = undefined;
			clearMacroHuntArea();
			skillPress.clear();
			localGid = 0;
			worldClock = undefined;
			environment = transferEnvironment( environment );
			activeCos = undefined;
			cosResult = undefined;
			cosError = null;
			cosRecords.clear();
			petAssists = new Map();
			petAssistCountdowns = new Map();
			cosSelection.reset();
			dirty = true;
		},
		/*
================
reset
================
		*/
		reset( keepChat = false ) {
			live = false;
			deferredSends = [];
			clearState( keepChat );
			dirty = true;
		},
		/*
================
worldReady

The loading screen retired (0x3012 sent): requests held while loading
leave in the order their packets raised them.
================
		*/
		worldReady() {
			live = true;
			const held = deferredSends;
			deferredSends = [];
			for ( const row of held ) sendWhenLive( row.frame, row.tracked );
			// An entry with the reload row on redeclares it (#4527): the
			// server holds the choice per character for the session and
			// forgets it at restart, so this session keeps the word. A
			// row that is off declares nothing - the server's default is
			// the native reload, and a tab that never opted in sends
			// exactly what it sent before the row existed.
			if ( ammoReloadSmallest ) sendAmmoReloadPreference();
		},
		/*
================
dispose
================
		*/
		dispose() {
			clearState();
			training.dispose();
			cosRefs.clear();
			bodyRadii.clear();
			dirty = false;
		}
	};
	// Every frame, whichever owner answers it, leaves the bag it changed in
	// the journal: the receive path has many exits, so the check follows it.
	const receiveFrame = api.receive;
	api.receive = ( frame, now, chatSender, stallReceipt ) => {
		// Any frame at all proves the inbound stream is delivering: a
		// movement receipt still missing is behind it, not lost (#1978).
		movement.noteInboundProgress( now );
		// The item and target lanes hold their open answers the same way:
		// ordered behind this stream, an answer is lost only when the
		// stream itself falls silent (#2148).
		inventory.noteInboundProgress( now );
		targeting.noteInboundProgress( now );
		const handled = receiveFrame( frame, now, chatSender, stallReceipt );
		journalClock = now;
		journalBagChange( now, frame.opcode, frame.payload );
		return handled;
	};
	/*
================
macroHuntDotFull

Port-only, custom. A monster is full only on observed authority; an
unresolved local DoT press does not make the target ineligible for hunting.
================
	*/
	function macroHuntDotFull( gid: number ): boolean {
		if ( !macroDotLimit ) return false;
		const { vitals, attachedEffects } = combat.state();
		return macroDotAtLimit( gid, vitals.find( row => row.gid === gid )?.abnormal ?? 0, attachedEffects, catalog );
	}
	/*
================
macroDotAreaAdmitted

A target-centred authored area reaches every live monster whose body
intersects the circle: the authored radius plus that monster's own body
radius. The press stays admissible only while this cast's family keeps
every such victim at <= MACRO_DOT_FAMILY_LIMIT distinct families: a
neighbour already carrying two other families refuses it, one carrying the
same family does not.
================
	*/
	function macroDotAreaAdmitted( metadata: SkillMetadata ): boolean {
		const family = macroDotFamily( metadata.name );
		const area = macroDotAreaRadius( metadata );
		const target = readEntity( targeting.selectionIntent() ?? 0 );
		if ( !family || !area ) return false;
		// No selected victim means no footprint and no press (the loop needs
		// a monster target); nothing to refuse here.
		if ( !target ) return true;
		const { vitals, attachedEffects } = combat.state();
		// The target may not have reached the scan list yet (a fresh click),
		// so victims come from the same entity source the hunt reads plus the
		// pressed target itself.
		const seen = new Set<number>();
		for ( const monster of [ target, ...listMonsters() ] ) {
			if ( seen.has( monster.gid ) ) continue;
			seen.add( monster.gid );
			if ( monster.kind !== "monster" || monster.appearanceState?.[0] === 2 ) continue;
			if ( !sameCoordinateSpace( target.regionId, monster.regionId ) ) continue;
			// No snapshot radius: the authored radius alone, never an invented body.
			const radius = refBodyRadius( monster.kind, bodyRadii.get( monster.refObjId ), monster.rarity ?? 0 );
			if ( !huntContains( target, monster, area + (radius ?? 0) ) ) continue;
			const abnormal = vitals.find( row => row.gid === monster.gid )?.abnormal ?? 0;
			const families = macroDotFamilies( monster.gid, abnormal, attachedEffects, catalog );
			families.add( family );
			if ( families.size > MACRO_DOT_FAMILY_LIMIT ) return false;
		}
		return true;
	}
	/*
================
macroHuntSkillAllowed

Release-time victims are chosen by GameWorld. The catalogue exposes the
Warlock families by authored codename but not general offensive geometry.
In place therefore admits only the known single-target Warlock attacks;
a moving hunt admits an area DoT only while its whole footprint keeps this
family inside the per-victim cap.
================
	*/
	function macroHuntSkillAllowed( metadata: SkillMetadata, hunt: readonly number[] ): boolean {
		const stationary = macroHuntStationary( hunt );
		if ( stationary && !isWarlockMacroDot( metadata ) ) return false;
		if ( stationary ) return macroDotAreaRadius( metadata ) === 0;
		if ( !macroDotLimit ) return true;
		return macroDotAreaRadius( metadata ) === 0 || macroDotAreaAdmitted( metadata );
	}
	/*
================
macroHuntChainingImbue

Lightning Force can turn a basic strike into a release-time area strike.
The catalogue identifies the authored family but does not publish its efr.
================
	*/
	function macroHuntChainingImbue( metadata: SkillMetadata ): boolean {
		return metadata.name.startsWith( "SKILL_CH_LIGHTNING_GIGONGTA_" );
	}
	/*
================
isMacroWeaponCoating

Authored skilldata Basic_Code families admitted by parseSkillImbue and
compilePoisonCoating. Category 3 and the poison instruction alone are not
specific: Rogue poison traps and Warlock DoTs are not weapon coatings.
================
	*/
	function isMacroWeaponCoating( metadata: SkillMetadata ): boolean {
		return macroHuntChainingImbue( metadata ) || metadata.name.startsWith( "SKILL_CH_FIRE_GIGONGTA_" ) ||
			metadata.name.startsWith( "SKILL_CH_COLD_GIGONGTA_" ) ||
			metadata.name.startsWith( "SKILL_EU_ROG_POISONA_BLADE_" );
	}
	/*
================
observeMacroCoating

The instant lane does not own the ordinary skill-press acknowledgement.
A matching open proves admission, not attachment. Before the open, a
private refusal has no skill ID; the macro sends no other attack while
waiting for this reply.
================
	*/
	function observeMacroCoating( frame: WireFrame, now: number ): boolean {
		const pending = macroCoating.pending;
		if ( !pending || frame.opcode !== SKILL_CAST_RESULT_OPCODE ) return false;
		if ( !pending.opened && frame.payload[0] === MACRO_CAST_REFUSED ) {
			macroCoating.pending = undefined;
			return true;
		}
		const cast = ownCastTarget( frame.payload, localGid );
		if ( cast?.skill !== pending.skill || cast.target !== localGid ) return false;
		if ( !pending.opened && now <= pending.until ) {
			pending.opened = true;
			pending.until = now + MACRO_SKILL_QUEUE_HOLD_MS;
		}
		return true;
	}
	/*
================
observeMacroCoatingEffect

Combat appends the decoded B419. Record success on receipt, even if the
effect expires before the hunt loop can take another step.
================
	*/
	function observeMacroCoatingEffect() {
		const effect = combat.state().attachedEffects.at( -1 );
		if ( !effect || effect.gid !== localGid ) return;
		macroCoating.tried.delete( effect.skill );
		macroCoating.parked.delete( effect.skill );
		if ( macroCoating.pending?.skill === effect.skill ) macroCoating.pending = undefined;
	}
	/*
================
checkMacroCoating

Port-only, custom. Coat on a viable automatic attack's initiation, before
its request. GameWorld runs this instant activity outside the action queue;
its attachment, not the cast-open or a client prediction, unlocks the attack.
Try each usable coating once per initiation and never swap the attacking gear.
================
	*/
	function checkMacroCoating( now: number, local: EntityState, victim: EntityState ): boolean {
		const settings = sroMacro.view();
		if ( !settings?.skillOn ) return false;
		if ( macroRegionIsTown( local.regionId ) || teleportMode === 1 || returnScroll ) return false;
		const state = combat.state();
		if ( macroCoating.target !== victim.gid ) {
			macroCoating.target = victim.gid;
			macroCoating.tried.clear();
			macroCoating.parked.clear();
		}
		if (
			state.attachedEffects.some( effect =>
				effect.gid === localGid &&
				(effect.remainingMs === undefined || now - (effect.receivedAtMs ?? now) < effect.remainingMs) &&
				catalog.some( row => row.id === effect.skill && isMacroWeaponCoating( row ) )
			)
		) {
			macroCoating.pending = undefined;
			return false;
		}
		const pending = macroCoating.pending;
		if ( pending && pending.until > now ) return true;
		if ( pending ) {
			// A self buff can still attach after a target switch. Its timeout
			// only counts against the monster that triggered the attempt.
			if ( pending.target === victim.gid ) macroCoating.parked.add( pending.skill );
			macroCoating.pending = undefined;
		}
		const stationary = settings.huntOn && macroHuntStationary( settings.hunt );
		for ( const { skill } of [ ...settings.buff, ...settings.attack ] ) {
			if ( macroCoating.tried.has( skill ) || macroCoating.parked.has( skill ) ) continue;
			const row = catalog.find( r => r.id === skill );
			if ( !row || !isMacroWeaponCoating( row ) || !castableSkill( skill ) || row.haltsWalk !== false ) continue;
			if ( stationary && macroHuntChainingImbue( row ) ) continue;
			if ( skillCooldown( state.skillCooldowns, row, now ) ) continue;
			if ( !pressAdmitted( row, local, "instant" ) ) continue;
			// This instant activity does not own movement or the ordinary
			// skill-press acknowledgement. Retry if transport cannot send it.
			try {
				send( combat.skill( skill ) );
			} catch {
				return true;
			}
			macroCoating.tried.add( skill );
			macroCoating.pending = { skill, target: victim.gid, until: now + MACRO_COATING_OPEN_MS, opened: false };
			return true;
		}
		return false;
	}
	/*
================
observeMacroDotFlight

Only the matching cast's close unlocks after B245 opens it. An arm is not
a result: an accepted press may still have to run into range first.
================
	*/
	function observeMacroDotFlight( frame: WireFrame ) {
		const flight = macroDotFlight;
		if ( !flight ) return;
		const p = frame.payload;
		if ( flight.token ) {
			if (
				frame.opcode === MACRO_CAST_PHASE_OPCODE && p.length === MACRO_CAST_CLOSE_BYTES &&
				p[0] === MACRO_CAST_CLOSE &&
				viewOf( p ).getUint32( MACRO_CAST_CLOSE_TOKEN_OFFSET, true ) === flight.token
			) macroDotFlight = undefined;
			return;
		}
		if ( frame.opcode === SKILL_CAST_RESULT_OPCODE ) {
			if ( p[0] === MACRO_CAST_REFUSED ) {
				macroDotFlight = undefined;
				return;
			}
			const open = ownCastTarget( p, localGid );
			if ( open?.skill === flight.skill && (!open.target || open.target === flight.gid) ) {
				flight.token = viewOf( p ).getUint32( MACRO_CAST_OPEN_TOKEN_OFFSET, true );
			}
			return;
		}
		if ( frame.opcode !== ACTION_STATE_OPCODE ) return;
		if ( p[0] === ACTION_STATE_ARM ) flight.armed = true;
		if ( p[1] === 0 && (p[0] === ACTION_STATE_NOTICE || flight.armed && p[0] === ACTION_STATE_RELEASE) ) {
			macroDotFlight = undefined;
		}
	}
	/*
================
observeMacroAttack

Only a matching cast-open starts the queued skill. A front cast closing
does not release the back slot: GameWorld can still be pursuing or waiting
for readiness. A refusal skips the sent entry without an action re-arm.
================
	*/
	function observeMacroAttack( frame: WireFrame, now: number ) {
		const queued = macroQueuedAttack;
		if ( !queued ) return;
		const p = frame.payload;
		if ( frame.opcode === SKILL_CAST_RESULT_OPCODE ) {
			if ( p[0] === MACRO_CAST_REFUSED ) {
				macroAttackRefused( queued.skill, now );
				return;
			}
			const cast = ownCastTarget( p, localGid );
			if ( cast?.skill === queued.skill && cast.target === queued.gid ) {
				macroQueuedAttack = undefined;
				macroRefusedAttacks.clear();
			}
			return;
		}
		if ( frame.opcode !== ACTION_STATE_OPCODE ) return;
		if ( p[0] === ACTION_STATE_ARM ) queued.armed = true;
		if ( p[1] === 0 && (p[0] === ACTION_STATE_NOTICE || queued.armed && p[0] === ACTION_STATE_RELEASE) ) {
			macroAttackRefused( queued.skill, now );
		}
	}
	/*
================
macroAttackRefused

The next entry goes out at once. An attack refused for the second time with
no cast in between means the whole list came round: the loop then re-arms as
after a cast. Without that a list the server keeps refusing was pressed again
as fast as the answers came back.
================
	*/
	function macroAttackRefused( skill: number, now: number ) {
		const again = macroRefusedAttacks.has( skill );
		if ( again ) macroRefusedAttacks.clear();
		macroRefusedAttacks.add( skill );
		macroQueuedAttack = undefined;
		macroSkillLoop = { ...macroSkillLoop, readyAt: again ? now + MACRO_SKILL_REARM_MS : now };
	}
	/*
================
stopAttackForSwap

A repeating basic attack keeps opening swings, and each one locks the hands,
so a due weapon swap stops it. Only that attack: a pickup, a pressed skill
that has not started and a command queued behind the front one were asked
for, and a cancel would drop them for good. The swap waits for those.
================
	*/
	function stopAttackForSwap() {
		if ( actionSession.released() || pickup.pending() || skillPress.queued() || skillPress.starting() ) return;
		// Without clearQueue a second held command keeps the cancel back.
		cancelActionForMovement();
	}
	/*
================
clearCastLockedMacroSwaps

A 0x34 refusal is a temporary server cast lock, not a permanent loadout
failure. Once the action session releases or the player's own cast closes,
any swap parked after exhausting its 0x34 retries may try again.
================
	*/
	function clearCastLockedMacroSwaps() {
		if ( !macroSwapRetries.size ) return;
		for ( const entry of macroSwapRetries.keys() ) macroSwapWaits.delete( entry );
		macroSwapRetries.clear();
	}
	/*
================
closesOwnCast

The server broadcasts every nearby caster's close. Only the player's own cast
holds the hands, so in a crowd the others must not renew the retries. A
closed cast stays in the combat state until its next step.
================
	*/
	function closesOwnCast( frame: WireFrame ): boolean {
		const p = frame.payload;
		if ( frame.opcode !== MACRO_CAST_PHASE_OPCODE || p[0] !== MACRO_CAST_CLOSE ) return false;
		if ( p.length !== MACRO_CAST_CLOSE_BYTES ) return false;
		const token = viewOf( p ).getUint32( MACRO_CAST_CLOSE_TOKEN_OFFSET, true );
		return combat.state().casts.some( cast => cast.token === token && cast.caster === localGid );
	}
	/*
================
checkMacroSkill

Port-only, not native (#3907): one tick of the SRO Macro's auto-skill
loop (sro-macro-skill.ts), while the Experimental row is on and the
 server has accepted Auto-Skills ON. The picker advances in list order:
 finish the buff pass, then try the attack pass. Unusable entries are
 skipped in the same tick without restarting the buff pass, so the attack
 list cannot starve behind buffs. A sent cast or gear swap re-arms the
 loop. GameWorld holds one back entry: once it or the front action is
 open, the lane reports true (no fallback) until the reply names what
 happened. False means no attack in the list can act now.
================
	*/
	function checkMacroSkill( now: number, local: EntityState | undefined ): boolean {
		const settings = sroMacro.view();
		if ( !live || !sroMacroEnabled || !settings?.skillOn || !potionFacts.alive || !local ) {
			macroSkillLoop = emptyMacroSkillLoop();
			macroSwapWaits.clear();
			macroSwapPending = undefined;
			macroSwapRetries.clear();
			macroQueuedAttack = undefined;
			macroRefusedAttacks.clear();
			return false;
		}
		// Keep the cursor on this skill until the equipment transaction resolves.
		if ( inventory.state().inventoryPending || now < macroSkillLoop.readyAt || skillPress.queued() ) return true;
		if ( macroDotLimit && settings.huntOn && macroDotFlight ) return true;
		if ( actionSession.queued() >= QUEUED_COMMANDS ) return true;
		if (
			macroQueuedAttack && (
				now - macroQueuedAttack.atMs >= MACRO_SKILL_QUEUE_HOLD_MS ||
				macroQueuedAttack.armed && actionSession.released()
			)
		) macroQueuedAttack = undefined;
		if ( macroQueuedAttack ) return true;
		// selectionIntent: the clicked monster even before its B45A grant, as
		// a hotbar press does (targeting.ts). state().target alone lagged the
		// grant and left the attack step idle after a fresh click.
		const targetGid = targeting.selectionIntent();
		const target = targetGid ? readEntity( targetGid ) : undefined;
		// Persistent auras keep their cast record until the effect expires.
		// A released cast only blocks the macro for its actual action window.
		const ownCasts = combat.state().casts.filter( cast =>
			cast.caster === localGid && cast.cancelledAtMs === undefined && !cast.resultOnly &&
			(cast.shotAtMs === undefined ||
				castMotion.locked( [ cast ], localGid, now, !actionSession.released(), castMotionEnds.running ))
		);

		const attackOpen = macroAttackOpen( settings, target );
		// One entry is judged per look; an entry that cannot be pressed (not
		// learned, on cooldown, refused, already on) is passed over at once so
		// the next usable entry of the list goes out in the same tick.
		let attacksLeft = settings.attack.length;
		const looks = settings.buff.length + settings.attack.length + 2;
		for ( let look = 0; look < looks; look++ ) {
			// Restoration belongs to the buff/attack boundary, not to the next attack's admission.
			if ( macroSkillLoop.buff >= settings.buff.length ) {
				const worn = inventory.state().inventory;
				const restore = macroSkillLoadout( settings, "attack", worn )?.[0];
				if ( restore ) {
					if ( ownCasts.length > 0 || !actionSession.released() ) {
						stopAttackForSwap();
						return true;
					}
					const weapon = worn.find( row => row.slot === WEAPON_SOCKET )?.refObjId;
					const shield = worn.find( row => row.slot === SHIELD_SOCKET )?.refObjId;
					const ref = worn.find( row => row.slot === restore.source )?.refObjId;
					const wait = macroSwapWaits.get( 0 );
					if (
						!wait || wait.weapon !== weapon || wait.shield !== shield || wait.source !== restore.source ||
						wait.ref !== ref
					) {
						try {
							if ( !api.command( restore, now, undefined, local ) ) return true;
							macroSwapPending = 0;
							macroSwapWaits.set( 0, { weapon, shield, source: restore.source, ref } );
							macroSkillLoop = macroSkillCast( macroSkillLoop, now, MACRO_SKILL_SWAP_MS );
							return true;
						} catch {
							return true;
						}
					}
				} else {
					macroSwapRetries.delete( 0 );
					macroSwapWaits.delete( 0 );
				}
			}
			const previousAttack = macroSkillLoop.attack;
			const pick = pickMacroSkill(
				macroSkillLoop,
				{ buff: settings.buff, attack: settings.attack },
				now,
				attackOpen
			);
			macroSkillLoop = pick.loop;
			if ( !("entry" in pick) ) {
				if ( !settings.huntOn || !attackOpen || !previousAttack || !attacksLeft ) return false;
				// Check the ready head of the list before allowing a fallback at the wrap.
				macroSkillLoop = { ...macroSkillLoop, buff: settings.buff.length };
				continue;
			}
			if ( macroSkillEntry( pick, now, local, settings, targetGid, target, ownCasts.length > 0 ) ) return true;
			if ( pick.list !== "attack" ) continue;
			attacksLeft--;
			if ( attacksLeft === 0 ) return false;
			// Skipping an unavailable entry does not begin a new buff pass.
			macroSkillLoop = { ...macroSkillLoop, buff: settings.buff.length };
		}
		return false;
	}
	/*
================
macroAttackOpen

Whether Auto-Skills may attack target: a living monster, and one that
attacked first while the hunt stands its ground.
================
	*/
	function macroAttackOpen(
		settings: NonNullable<ReturnType<typeof sroMacro.view>>,
		target: EntityState | undefined
	): boolean {
		if ( !target || target.kind !== "monster" || target.appearanceState?.[0] === 2 ) return false;
		if ( combat.state().vitals.find( row => row.gid === target.gid )?.hp === 0 ) return false;
		return !settings.huntOn || !macroHuntStationary( settings.hunt ) || macroHuntArea.attackers.has( target.gid );
	}
	/*
================
checkMacroPetSkill

Port-only, custom: sends the attack pet's next ready skill at the monster
Auto-Skills fights (macro-pet-skill.ts). It neither waits for nor holds
back the owner's own casts. The server refuses a mounted pet and a cast
in town.
================
	*/
	function checkMacroPetSkill( now: number, local: EntityState | undefined ) {
		const settings = sroMacro.view();
		if ( !macroHuntPolicy.petSkills || !live || !sroMacroEnabled || !settings?.skillOn ) return;
		if ( !potionFacts.alive || !local || local.mountedOn ) return;
		if ( macroRegionIsTown( movement.state().pose?.regionId ?? local.regionId ) ) return;
		const gid = targeting.selectionIntent();
		const target = gid ? readEntity( gid ) : undefined;
		const training = petTraining.state();
		if ( !training ) return;
		const command = petSkills.next( {
			training,
			record: cosRecords.get( training.gid ),
			target: target && macroAttackOpen( settings, target ) ? target.gid : 0,
			hp: potionFacts.hp,
			maxHp: potionFacts.maxHp,
			now
		} );
		if ( command ) api.command( command, now, undefined, local );
	}
	/*
================
macroBuffRows

The catalogue rows of the effects on the caster, as macroBuffAlreadyOn
compares them. The catalogue is the server's whole skill table, so it is
looked up by id and never copied: this runs per buff on every tick.
================
	*/
	function macroBuffRows( effects: readonly { readonly skill: number; }[] ) {
		return effects.flatMap( effect => {
			const row = motionWindows.get( effect.skill );
			if ( !row ) return [];
			return [ {
				id: row.id,
				group: row.group,
				...(row.admit?.replace ? { replace: row.admit.replace } : {})
			} ];
		} );
	}
	/*
================
macroSkillEntry

Judges one list entry for checkMacroSkill. Returns true when a press or
equip was attempted (or this entry must hold the attack step), false when
the next entry may be tried immediately.
================
	*/
	function macroSkillEntry(
		pick: Extract<ReturnType<typeof pickMacroSkill>, { readonly entry: unknown; }>,
		now: number,
		local: EntityState,
		settings: NonNullable<ReturnType<typeof sroMacro.view>>,
		targetGid: number | undefined,
		target: EntityState | undefined,
		casting: boolean
	): boolean {
		const skillId = pick.entry.skill;
		if ( !castableSkill( skillId ) ) return false;
		const metadata = catalog.find( row => row.id === skillId );
		if ( !metadata || metadata.groundTarget || metadata.basicAttack || metadata.passive ) return false;
		if ( !macroSkillFitsPage( metadata, pick.list ) ) return false;
		if ( isMacroWeaponCoating( metadata ) ) return false;
		if ( settings.huntOn && pick.list === "attack" && !macroHuntSkillAllowed( metadata, settings.hunt ) ) {
			return false;
		}
		if ( settings.huntOn && pick.list === "buff" ) {
			const stationary = macroHuntStationary( settings.hunt );
			if (
				(stationary || macroDotLimit) && isWarlockMacroDot( metadata ) ||
				stationary && macroHuntChainingImbue( metadata )
			) return false;
		}
		const limitsDot = macroDotLimit && settings.huntOn && pick.list === "attack" && isWarlockMacroDot( metadata );
		if ( limitsDot && targetGid && (casting || macroHuntDotFull( targetGid )) ) return false;
		if (
			pick.list === "attack" && settings.huntOn && macroHuntStationary( settings.hunt ) &&
			(!target || !macroHuntArea.attackers.has( target.gid ) || !macroHuntCanStrike( target, metadata ))
		) return false;
		if ( skillCooldown( combat.state().skillCooldowns, metadata, now ) ) {
			return false;
		}
		// A rider is refused at the press with a notice; skip quietly here.
		if ( local.mountedOn || local.movementMode === MOVEMENT_SEATED ) return false;
		// Buff list: skip when the caster already holds this buff
		// (00686bc0 → 00abd630). Exact id, skilldata group, or replace
		// group — a live shield must not be re-pressed every pass. An
		// exhausted UI timer no longer counts (Grass Walk rebuff).
		if ( pick.list === "buff" ) {
			const mine = combat.state().attachedEffects.filter( effect => effect.gid === localGid );
			if (
				macroBuffAlreadyOn(
					{
						id: skillId,
						group: metadata.group,
						...(metadata.admit?.replace ? { replace: metadata.admit.replace } : {})
					},
					mine,
					macroBuffRows( mine ),
					now
				)
			) {
				return false;
			}
		}
		const bag = inventory.state().inventory;
		if ( pick.list === "buff" && macroBuffLostOnRestore( settings, bag, metadata.admit?.reqi ) ) return false;
		// Only rows with a published replace descriptor feed DecideReplacement.
		// Mapping missing ones to undefined made every attack with replace
		// return "undecided effect" while a non-replace buff was attached.
		const replaceEffects = combat.state().attachedEffects.filter( effect => effect.gid === localGid ).map(
			effect => catalog.find( row => row.id === effect.skill )?.admit?.replace
		).filter( ( row ): row is NonNullable<typeof row> => !!row );
		const admissionFor = ( equipped: typeof bag, castRunning: boolean ) =>
			pressAdmission( {
				admit: metadata.admit,
				needsFooting: metadata.needsFooting,
				mpCost: skillMpCost( metadata, potionFacts.maxMp )
			}, {
				abnormal: combat.state().vitals.find( v => v.gid === localGid )?.abnormal ?? 0,
				hp: potionFacts.hp,
				maxHp: potionFacts.maxHp,
				mp: potionFacts.mp,
				maxMp: potionFacts.maxMp,
				body: local.appearanceState?.[2] ?? 0,
				mounted: !!local.mountedOn,
				seated: local.movementMode === MOVEMENT_SEATED,
				equipped,
				fortressRole: guildSelf( social )?.role,
				effects: replaceEffects,
				casting: castRunning
			} );
		const admission = admissionFor( bag, casting );
		const needsBuffGear = pick.list === "buff" && admission.kind === "refuse" &&
			macroSkillSwapHelps( admission.code );
		const loadout = pick.list === "buff" ?
			(needsBuffGear ?
				macroBuffSwapCandidates( settings, bag ).find( moves => {
					const after = moves.reduce( ( rows, move ) => macroInventoryAfterEquipmentMove( rows, move ), [
						...bag
					] );
					// Equipment gates run before replacement. An aura's party-state
					// prediction is unknown, not an equipment refusal; let the server
					// decide the cast after the required weapon is confirmed.
					return admissionFor( after, false ).kind !== "refuse";
				} ) ?? [] :
				[]) :
			[];
		if ( pick.list === "attack" && macroSkillLoadout( settings, "attack", bag )?.length !== 0 ) return false;
		const configuredSwap = loadout[0];
		const legacySwap = !settings.gearRefs.some( Boolean ) &&
			admission.kind === "refuse" && macroSkillSwapHelps( admission.code );
		if ( configuredSwap || legacySwap ) {
			const wornWeapon = bag.find( row => row.slot === WEAPON_SOCKET )?.refObjId;
			const wornShield = bag.find( row => row.slot === SHIELD_SOCKET )?.refObjId;
			const wait = macroSwapWaits.get( skillId );
			const retry = pick.list === "attack" ?
				{ ...macroSkillLoop, buff: settings.buff.length, attack: Math.max( 0, macroSkillLoop.attack - 1 ) } :
				{ ...macroSkillLoop, buff: Math.max( 0, macroSkillLoop.buff - 1 ) };
			const moves = configuredSwap ? [ configuredSwap ] : macroSkillSwapCandidates( settings.skillFlags, bag );
			for ( const swap of moves ) {
				const ref = bag.find( row => row.slot === swap.source )?.refObjId;
				if (
					wait && wait.weapon === wornWeapon && wait.shield === wornShield &&
					wait.source === swap.source && wait.ref === ref
				) continue;
				const afterBag = (configuredSwap ? loadout : [ swap ]).reduce(
					( rows, move ) =>
						configuredSwap ?
							macroInventoryAfterEquipmentMove( rows, move ) :
							macroInventoryAfterSwap( rows, move.source, move.destination ),
					bag
				);
				const after = admissionFor( afterBag, false );
				// Weapon equip can load the correct ammunition in the same server transaction.
				// Recheck the real offhand before casting after the swap.
				if (
					after.kind === "refuse" && (configuredSwap ?
						after.code !== NO_AMMUNITION || swap.destination !== WEAPON_SOCKET :
						macroSkillSwapHelps( after.code ))
				) continue;
				// The server locks weapon and shield moves during an open skill cast,
				// and a repeating basic attack on a single target keeps opening swings
				// until cancelled. Cancel the action session first so new swings stop,
				// then wait for both the session and any open cast to clear.
				if ( configuredSwap && (casting || !actionSession.released()) ) {
					stopAttackForSwap();
					macroSkillLoop = retry;
					return true;
				}
				try {
					if ( !api.command( swap, now, undefined, local ) ) return true;
				} catch {
					return true;
				}
				// Native does not advance the list cursor on a swap
				// (00687af5); rewind the picker's already-advanced entry.
				macroSwapWaits.set( skillId, { weapon: wornWeapon, shield: wornShield, source: swap.source, ref } );
				// The legacy slot binding intentionally skips a refused move (#4697).
				if ( configuredSwap ) macroSwapPending = skillId;
				macroSkillLoop = macroSkillCast( retry, now, MACRO_SKILL_SWAP_MS );
				dirty = true;
				return true;
			}
			return false;
		}
		// Refuse never casts. While our own cast runs (replace gate "own cast
		// running") an attack is pressed only when it would be admitted with
		// the caster idle: the server queues that press behind the cast and
		// starts it with no basic swing in between, as it does for a hotbar
		// press. Skip entries the idle check cannot admit, such as a skill
		// whose weapon requirement is no longer met by the current loadout.
		// Other unknowns still send — the hotbar does. Buffs always send on
		// unknown so Grass Walk rebuffs during an attack cast.
		if ( admission.kind === "refuse" ) return false;
		const behindCast = pick.list === "attack" && admission.kind === "unknown" &&
			admission.gate === "own cast running";
		if ( behindCast && admissionFor( bag, false ).kind === "refuse" ) return false;
		if ( pick.list === "attack" && (!targetGid || !target) ) return false;
		if (
			pick.list === "attack" && settings.huntOn && target && !macroHuntCanStrike( target, metadata ) &&
			!macroHuntFights( target )
		) {
			if ( casting || !macroHuntApproach( target, now, local ) ) return false;
			// An approach is not a cast: keep this entry for the next look.
			macroSkillLoop = { ...macroSkillLoop, attack: Math.max( 0, macroSkillLoop.attack - 1 ) };
			return true;
		}
		if ( pick.list === "attack" && target && checkMacroCoating( now, local, target ) ) {
			macroSkillLoop = { ...macroSkillLoop, buff: settings.buff.length, attack: macroSkillLoop.attack - 1 };
			return true;
		}
		const command = pick.list === "attack" && targetGid ?
			{ kind: "skill" as const, skillId, gid: targetGid } :
			{ kind: "skill" as const, skillId };
		try {
			if ( !api.command( command, now, pick.list === "attack" ? target : undefined, local ) ) return true;
		} catch {
			return true;
		}
		macroSkillLoop = macroSkillCast( macroSkillLoop, now, metadata.actionMs ?? 0 );
		if ( pick.list === "attack" ) macroCoating.tried.clear();
		if ( limitsDot && targetGid ) macroDotFlight = { skill: skillId, gid: targetGid };
		macroSwapWaits.delete( skillId );
		if ( pick.list === "attack" && targetGid ) {
			macroQueuedAttack = { skill: skillId, gid: targetGid, atMs: now, armed: false };
		}
		dirty = true;
		return true;
	}
	/*
================
requestMacroOff

Send 0x7554 OFF for a kind that is currently on (006865e0 / 006861c0).
================
	*/
	function requestMacroOff( kind: typeof MACRO_SKILL | typeof MACRO_HUNT ) {
		const frame = sroMacro.switchFrame( kind, false );
		if ( frame ) send( frame );
	}

	/*
================
macroHuntRepeats

True while the same Auto-Hunt request went out less than windowMs ago
(port-only pacing: the native loop waits on its own request state, which
the worker has no mirror of). Otherwise records this request and
returns false.
================
	*/
	function macroHuntRepeats( key: string, now: number, windowMs: number ): boolean {
		if ( key === macroHuntLastAction && now - macroHuntLastActionAtMs < windowMs ) return true;
		macroHuntLastAction = key;
		macroHuntLastActionAtMs = now;
		return false;
	}
	/*
================
clearMacroHuntArea
================
	*/
	function clearMacroHuntArea() {
		macroHuntArea.center = undefined;
		macroHuntArea.engagedGid = undefined;
		macroHuntArea.attackers.clear();
		macroHuntArea.returning = false;
		macroHuntArea.searchIndex = 0;
		macroHuntArea.retryWalkAt = 0;
		macroHuntArea.retryEnergyAt = 0;
		macroHuntArea.returnGoal = undefined;
	}
	/*
================
countJobFacts

What a premium package's limited uses check about the player (6AD990).
================
	*/
	function countJobFacts( local: EntityState | undefined ): CountJobFacts {
		return {
			alive: potionFacts.alive,
			transportOut: [ ...cosRecords.values() ].some( c => c.band === 2 && !c.dead ),
			pvpState: local?.pvpState ?? 0
		};
	}
	/*
================
macroHuntEnergyUse

What the Energy of Life step can spend now (6dbbd0): the charge of a buff
already on the bar, else a scroll from the bag. Nothing while Berserk: the
server refuses the charge then, and 9dc2f0 holds the scroll back.
================
	*/
	function macroHuntEnergyUse( now: number, local: EntityState ): MacroEnergyUse | undefined {
		if ( now < macroHuntArea.retryEnergyAt || local.appearanceState?.[2] === BODY_BERSERK ) return undefined;
		const charge = countJobs.admit( "hwan-charge", countJobFacts( local ) );
		if ( "row" in charge ) return { kind: "charge", row: charge.row };
		// A buff that cannot be spent now still blocks a second scroll.
		if ( charge.code !== COUNT_JOB_NONE ) return undefined;
		const { inventory: bag, itemCooldowns } = inventory.state();
		const slot = energyOfLifeSlot( bag, {
			level: progression.level ?? 0,
			blueBerserkLevel: hwanLevel.levelOf( local.gid ),
			cooldowns: itemCooldowns,
			nowMs: now
		} );
		return slot === undefined ? undefined : { kind: "scroll", slot };
	}
	/*
================
macroHuntUseEnergy

Send the use through the path a player's own click takes. True when it
went out.
================
	*/
	function macroHuntUseEnergy( use: MacroEnergyUse, now: number, local: EntityState ): boolean {
		if ( use.kind === "scroll" ) return useAutomaticItem( use.slot, now, true );
		const { packageRefObjId, itemRefObjId } = use.row;
		return !!api.command( { kind: "count-job-use", packageRefObjId, itemRefObjId }, now, undefined, local );
	}
	/*
================
macroHuntStopCombat

Dismissing a target alone does not stop a server-side action.
================
	*/
	function macroHuntStopCombat( now: number, local: EntityState ) {
		cancelActionForMovement( true );
		macroQueuedAttack = undefined;
		if ( movement.approachPredictedSince() !== undefined ) movement.settlePrediction( now );
		chase = undefined;
		runUpSkill = 0;
		const target = targeting.selectionIntent();
		if ( !target ) return;
		// Drop an unanswered select too; the late grant names its gid and
		// will not replace a different selection or clear a release barrier.
		targeting.remove( target );
		api.command( { kind: "release-target" }, now, undefined, local );
	}
	/*
================
macroHuntWalk

Recompute from the live pose rather than storing an autonomous click.
================
	*/
	function macroHuntWalk( destination: Pose, now: number, local: EntityState ): boolean {
		if ( groundWalkRefusal( now, local ) || npcRefusesWalk( destination, worldReferences.npcs() ) ) return false;
		try {
			return !!api.command( { kind: "move", destination }, now, undefined, local );
		} catch {
			return false;
		}
	}
	/*
================
macroHuntStationary
================
	*/
	function macroHuntStationary( hunt: readonly number[] ): boolean {
		return (hunt[HUNT_BYTE_RANGE] ?? HUNT_RANGE_IN_PLACE) === HUNT_RANGE_IN_PLACE;
	}
	/*
================
macroHuntCanStrike

Conservative client-side range, without counting either body. Ordinary
combat commands can still pursue if the live server spacing changes.
================
	*/
	function macroHuntCanStrike( target: EntityState, metadata: SkillMetadata ): boolean {
		const pose = movement.state().pose;
		const reach = metadata.range || equippedReach();
		return !!pose && reach !== undefined && huntContains( pose, target, reach );
	}
	/*
================
macroHuntFights

Whether the server's running attack is on this target. It then owns the
distance: it refuses the hunt's own walk, and it stands wherever that
attack reaches with both bodies added. That is farther than the hunt allows
any weapon skill, and with a bow much farther than a force skill's range. A
target knocked back into that gap would get basic attacks only, so the skill
is pressed behind the attack and the server's pursuit closes in for it.
Casts are kept in the order they opened, and a shot can outlive its action:
only the latest one aimed at something says what the server attacks now.
================
	*/
	function macroHuntFights( target: EntityState ): boolean {
		if ( actionSession.released() ) return false;
		const latest = combat.state().casts.filter( cast =>
			cast.caster === localGid && !!cast.target && cast.target !== localGid && !cast.resultOnly
		).at( -1 );
		return latest?.target === target.gid && latest.cancelledAtMs === undefined;
	}
	/*
================
macroHuntBasicAdmission

GameWorld's skillActionReach uses the positive basic row range first (EU
casters), otherwise the item (bows). CBRA/WIRU and range-up can only add to
this base; the client catalogue does not provide their live totals. Myopia
can shorten it by an unpublished amount, so no new ranged engage is admitted
under Myopia. Melee retains its existing check without body radii.
================
	*/
	function macroHuntBasicAdmission( target: EntityState, local: EntityState, ranged: boolean ): number | undefined {
		const basic = basicAttackRow();
		const reach = basic?.range || equippedReach();
		if ( !ranged ) return reach;
		if ( !basic || !reach || (potionFacts.abnormal & MYOPIA_ABNORMAL) ) return undefined;
		const casterRadius = refBodyRadius( local.kind, bodyRadii.get( local.refObjId ), 0 );
		const targetRadius = refBodyRadius( target.kind, bodyRadii.get( target.refObjId ), target.rarity ?? 0 );
		return (casterRadius !== undefined && targetRadius !== undefined ?
			combatAdmissionRadius( casterRadius, targetRadius, reach ) :
			undefined) ?? reach;
	}
	/*
================
macroHuntServerChase

A walking target outruns the stepwise melee approach, one leg per
retry (BR-261213-2023-0C86). Hand it to the server's pursuit, as the
native hunt combat step does (sro-macro-hunt.ts), inside the hunt circle.
================
	*/
	function macroHuntServerChase( target: EntityState, ranged: boolean ): boolean {
		const hunt = sroMacro.view()?.hunt;
		const center = macroHuntArea.center;
		if ( ranged || !target.moving || !hunt || !center || macroHuntStationary( hunt ) ) return false;
		return huntContains( center, target, huntRangeReach( hunt[HUNT_BYTE_RANGE] ?? HUNT_RANGE_IN_PLACE ) );
	}
	/*
================
macroHuntApproachPoint

Aim just inside ranged admission, not at the server's deeper pursuit goal.
Compute in the mover's sector frame and normalize the rounded wire point.
================
	*/
	function macroHuntApproachPoint( from: Pose, target: EntityState, admission?: number ): Pose {
		if ( admission === undefined ) {
			return { ...from, regionId: target.regionId, x: target.x, y: target.y, z: target.z };
		}
		const [x, z] = regionRelativeXZ( from.regionId, target );
		const stop = combatStopPoint( from.x, from.z, x, z, admission - MACRO_HUNT_STANDOFF_INSET );
		return { ...from, ...normalizeRegionXZ( from.regionId, stop.x, stop.z ), y: target.y };
	}
	/*
================
macroHuntApproach

Do not start a server-led chase to a moving target from outside attack
range. Walk to a fixed, admitted point inside the circle first.
================
	*/
	function macroHuntApproach( target: EntityState, now: number, local: EntityState, admission?: number ): boolean {
		const hunt = sroMacro.view()?.hunt;
		const center = macroHuntArea.center;
		if ( !hunt || !center || macroHuntStationary( hunt ) ) return false;
		const walk = movement.state(), from = walk.pose;
		if ( !from || !actionSession.released() || groundWalkRefusal( now, local ) ) return false;
		if ( walk.pendingMoves || walk.moving ) return true;
		const reach = huntRangeReach( hunt[HUNT_BYTE_RANGE] ?? HUNT_RANGE_IN_PLACE );
		if ( admission !== undefined && !sameCoordinateSpace( from.regionId, target.regionId ) ) return false;
		const point = macroHuntApproachPoint( from, target, admission );
		const route = movement.huntRoute( point );
		if ( !route ) return false;
		// Keep the verified horizontal wire point, with the terrain's resolved Y.
		const goal = admission === undefined ? route : { ...point, y: route.y };
		if (
			!huntContains( center, goal, reach ) ||
			huntContains( from, goal, admission === undefined ? MACRO_HUNT_CENTER_TOLERANCE : 0 ) ||
			(admission !== undefined && !huntContains( goal, target, admission ))
		) return false;
		if ( now < macroHuntArea.retryWalkAt ) return true;
		macroHuntArea.retryWalkAt = now + MACRO_HUNT_RETRY_MS;
		return macroHuntWalk( goal, now, local );
	}
	/*
================
macroHuntSearch
================
	*/
	function macroHuntSearch( center: Pose, reach: number, now: number, local: EntityState ) {
		const walk = movement.state();
		const from = walk.pose;
		if (
			!from || walk.moving || walk.pendingMoves || now < macroHuntArea.retryWalkAt ||
			!actionSession.released() || groundWalkRefusal( now, local ) || !reach
		) return;
		macroHuntArea.retryWalkAt = now + MACRO_HUNT_RETRY_MS;
		const leg = macroHuntLeg( center, reach, goal => {
			const end = movement.huntRoute( goal );
			return end && !huntContains( from, end, MACRO_HUNT_CENTER_TOLERANCE ) &&
					!npcRefusesWalk( end, worldReferences.npcs() ) ?
				end :
				null;
		} );
		if ( leg && macroHuntWalk( leg.goal, now, local ) ) macroHuntArea.searchIndex = leg.next;
	}
	/*
================
macroHuntLeg
================
	*/
	function macroHuntLeg( center: Pose, reach: number, admit: ( goal: Pose ) => Pose | null ) {
		for ( const point of huntSearchPoints( center, reach, macroHuntArea.searchIndex ) ) {
			const goal = admit( point.goal );
			if ( goal && huntContains( center, goal, reach ) ) return { goal, next: point.next };
		}
		return undefined;
	}
	/*
================
macroHuntReturnWaypoint

Search the existing bounded ring samples for a route all the way home.
Expand each sample at most once and walk only the first proven leg. A
leg can move away from home, but we never send a blind exploratory walk.
================
	*/
	function macroHuntReturnWaypoint( from: Pose, center: Pose, reach: number ): Pose | undefined {
		const samples = huntSearchPoints( center, reach, 0 ).filter( point =>
			!huntContains( from, point.goal, MACRO_HUNT_CENTER_TOLERANCE ) &&
			!npcRefusesWalk( point.goal, worldReferences.npcs() )
		);
		const legs: { end: Pose; first: Pose; }[] = [];
		const visited = new Set<number>();
		for ( let i = 0; i <= legs.length; i++ ) {
			const leg = legs[i - 1];
			if ( leg && movement.huntRoute( center, leg.end ) ) return leg.first;
			for ( const [index, point] of samples.entries() ) {
				if ( visited.has( index ) ) continue;
				const end = movement.huntRoute( point.goal, leg?.end );
				if ( !end || !huntContains( center, end, reach ) ) continue;
				visited.add( index );
				legs.push( { end, first: leg?.first ?? end } );
			}
		}
		return undefined;
	}
	/*
================
autoPartyRevive

Use the manual response and its prompt cleanup in the same receive turn.
Never defer consent across loading screens or a change of map.
================
	*/
	function autoPartyRevive( now: number ) {
		if ( !live || !localGid || !sroMacroEnabled || !macroHuntPolicy.partyRevive || potionFacts.alive ) return;
		const pose = movement.state().pose;
		if ( !pose || teleportMode === 1 || macroRegionIsTown( pose.regionId ) ) return;
		const decision = partyRevive.offer( social, sroMacro.view(), now );
		if ( decision === "pause" ) api.notice( { key: "", text: REVIVE_PAUSED, nativeType: 5, value: 0 } );
		if ( decision === "accept" ) api.command( { kind: "resurrection-consent", accept: true }, now, undefined );
	}
	/*
================
guardMacroHuntArea

Port-only, custom inside the Experimental SRO Macro feature. Run before
the held-skill and skill lanes; a return stays latched until the center.
================
	*/
	function guardMacroHuntArea( now: number, local: EntityState | undefined ): boolean {
		const settings = sroMacro.view();
		if ( !live || !sroMacroEnabled || !settings?.huntOn ) {
			clearMacroHuntArea();
			macroDotFlight = undefined;
			macroHuntStartedAtMs = 0;
			macroHuntLastAction = "";
			return false;
		}
		if ( !local || local.appearanceState?.[0] === 2 || teleportMode === 1 ) return false;
		const pose = movement.current( now );
		if ( !pose || macroRegionIsTown( pose.regionId ) ) return false;
		if ( !macroHuntArea.center ) {
			macroHuntArea.center = { ...pose };
			macroHuntStartedAtMs = now;
		}
		const center = macroHuntArea.center;
		const range = settings.hunt[HUNT_BYTE_RANGE] ?? HUNT_RANGE_IN_PLACE;
		const stationary = macroHuntStationary( settings.hunt );
		if ( stationary ) {
			macroHuntArea.returning = false;
			macroHuntArea.returnGoal = undefined;
			return false;
		}
		const radius = huntRangeReach( range );
		const atCenter = huntContains( center, pose, MACRO_HUNT_CENTER_TOLERANCE );
		const engaged = macroHuntArea.engagedGid === undefined ? undefined : readEntity( macroHuntArea.engagedGid );
		const stillFighting = engaged?.kind === "monster" && engaged.appearanceState?.[0] !== 2 &&
			targeting.selectionIntent() === engaged.gid && huntContains( center, engaged, radius ) &&
			!macroHuntDotFull( engaged.gid );
		const mustReturn = !huntContains( center, pose, radius ) || (macroStayInCenter && !stillFighting);
		if ( !macroHuntArea.returning && mustReturn ) macroHuntArea.retryWalkAt = 0;
		macroHuntArea.returning = !atCenter && (macroHuntArea.returning || mustReturn);
		if ( !macroHuntArea.returning ) {
			macroHuntArea.returnGoal = undefined;
			const target = readEntity( targeting.selectionIntent() ?? 0 );
			if ( target?.kind === "monster" && !huntContains( center, target, huntRangeReach( range ) ) ) {
				macroHuntStopCombat( now, local );
			}
			return false;
		}
		macroHuntStopCombat( now, local );
		moveReservation.clear();
		pickup.clear();
		repeatPress.clear();
		if ( !actionSession.released() ) return true;
		const aim = movement.state().movementAim;
		if (
			macroHuntArea.returnGoal && aim?.kind === "goal" &&
			huntContains( macroHuntArea.returnGoal, aim.destination, MACRO_HUNT_CENTER_TOLERANCE )
		) return true;
		if ( now < macroHuntArea.retryWalkAt || !sameCoordinateSpace( pose.regionId, center.regionId ) ) return true;
		macroHuntArea.retryWalkAt = now + MACRO_HUNT_RETRY_MS;
		const direct = movement.huntRoute( center );
		// Without a loaded collision mesh ask GameWorld only for the known start point.
		const goal = direct === undefined ? center : direct ?? macroHuntReturnWaypoint( pose, center, radius );
		if ( goal && macroHuntWalk( goal, now, local ) ) {
			macroHuntArea.returnGoal = goal;
		}
		return true;
	}

	/*
================
macroHuntBasicAttack

Run only after Auto-Skills has found no usable attack. The fallback must
not replace an open or held action, or swing on the buff loadout.
================
	*/
	function macroHuntBasicAttack( now: number, local: EntityState, target: EntityState ) {
		const settings = sroMacro.view();
		if (
			!settings?.huntOn || (!settings.skillOn && (settings.attack.length || !macroEmptyAttackSwing)) ||
			local.mountedOn ||
			local.movementMode === MOVEMENT_SEATED
		) return;
		if ( !actionSession.released() || localCastHolds( now ) || skillPress.queued() ) return;
		const { inventory: bag, inventoryPending } = inventory.state();
		if ( inventoryPending || (settings.skillOn && macroSkillLoadout( settings, "attack", bag )?.length) ) return;
		const state = combat.state();
		if ( state.vitals.find( row => row.gid === target.gid )?.hp === 0 ) return;
		const stationary = macroHuntStationary( settings.hunt );
		if (
			stationary && state.attachedEffects.some( effect =>
				effect.gid === localGid &&
				catalog.some( row => row.id === effect.skill && macroHuntChainingImbue( row ) )
			)
		) return;
		const ranged = MACRO_HUNT_RANGED_WEAPON_KINDS.has( equippedWeaponKind( bag ) );
		const admission = macroHuntBasicAdmission( target, local, ranged );
		const pose = movement.state().pose;
		if ( ranged && admission === undefined ) return;
		const inReach = !!pose && admission !== undefined && huntContains( pose, target, admission );
		if ( !inReach && !macroHuntServerChase( target, ranged ) ) {
			macroHuntApproach( target, now, local, ranged ? admission : undefined );
			return;
		}
		const basic = basicAttackRow();
		if ( basic?.admit && !pressAdmitted( basic, local ) ) return;
		const key = `basic-attack:${target.gid}`;
		if ( key === macroHuntLastAction && now - macroHuntLastActionAtMs < MACRO_HUNT_BASIC_ATTACK_REARM_MS ) return;
		if ( checkMacroCoating( now, local, target ) ) return;
		try {
			if ( !api.command( { kind: "attack", gid: target.gid }, now, target, local ) ) return;
			macroHuntRepeats( key, now, MACRO_HUNT_BASIC_ATTACK_REARM_MS );
			macroCoating.tried.clear();
			dirty = true;
		} catch {
			return;
		}
	}
	/*
================
checkMacroHunt

Port-only, not native (#3907): one tick of the SRO Macro's Auto-Hunt
(sro-macro-hunt.ts), while the Experimental row is on and the server has
accepted Auto-Hunt ON. Survival steps (resurrect, return, repair, Energy
of Life, berserk) run first; then pickup / nearest-monster select inside
the configured range. Notices mirror 00dade90 / return-reason UIIT rows
(sro-macro-notices.ts). Attack after select is the Auto-Skill tick
(006882e0 needs skill-on); with no castable attack entry the hunt
basic-attacks its target through the attack command instead — the
native combat step's own fallback (006de280, #5170).
================
	*/
	function checkMacroHunt( now: number, local: EntityState | undefined, strikes: readonly number[] | undefined ) {
		const settings = sroMacro.view();
		const pose = movement.state().pose;
		const inTown = macroRegionIsTown( pose?.regionId ?? -1 );
		// 006861c0: skill/hunt OFF in town (known non-battlefield region).
		if ( settings && live && sroMacroEnabled ) {
			for ( const kind of macroTownDisableKinds( settings.skillOn, settings.huntOn, inTown ) ) {
				requestMacroOff( kind );
				api.notice( { key: MACRO_NOTICE_TOWN_OFF, value: 0, nativeType: 5 } );
			}
		}
		if ( !live || !sroMacroEnabled || !settings?.huntOn || !local || inTown ) return;

		// 68b330: a teleport ends Auto-Hunt with TELEPORT_OFF. teleportMode is
		// the 0x3057 state-11 latch, 1 while a teleport is under way. A region
		// id change alone is a walk across a 192 m cell, not a teleport.
		if ( teleportMode === 1 ) {
			if ( !macroHuntRepeats( "teleport-off", now, MACRO_HUNT_RETRY_MS ) ) {
				api.notice( { key: MACRO_NOTICE_TELEPORT_OFF, value: 0, nativeType: 5 } );
				requestMacroOff( MACRO_HUNT );
				dirty = true;
			}
			return;
		}

		const bag = inventory.state().inventory;
		const countRef = ( ref: number ) => {
			if ( !ref ) return 0;
			let total = 0;
			for ( const entry of bag ) {
				if ( entry.slot >= BAG_FIRST_SLOT && entry.refObjId === ref ) total += entry.quantity;
			}
			return total;
		};
		const findKindSlot = ( kind: ReturnType<typeof huntItemKind> ) => {
			for ( const entry of bag ) {
				if ( entry.slot < BAG_FIRST_SLOT || entry.quantity <= 0 ) continue;
				if ( huntItemKind( entry.typeFlags ) === kind ) return entry.slot;
			}
			return undefined;
		};
		// 006872d0: the worn Spirit's first granted skill that may be cast
		// now — the step needs skill-on (+0x181), the buff not already on
		// (00abd630, macroBuffAlreadyOn) and the cooldown ready
		// (SkillCoolTimeManager). spiritSkills is the server-sent lent list,
		// present only while a Spirit is worn and awake.
		const findSpiritSkill = () => {
			if ( !settings.skillOn || spiritSkills.length === 0 ) return undefined;
			const mine = combat.state().attachedEffects.filter( effect => effect.gid === localGid );
			const buffCatalog = macroBuffRows( mine );
			for ( const id of spiritSkills ) {
				const metadata = catalog.find( row => row.id === id );
				if ( !metadata || metadata.groundTarget || metadata.basicAttack ) continue;
				if ( skillCooldown( combat.state().skillCooldowns, metadata, now ) ) {
					continue;
				}
				const alreadyOn = macroBuffAlreadyOn(
					{
						id,
						group: metadata.group,
						...(metadata.admit?.replace ? { replace: metadata.admit.replace } : {})
					},
					mine,
					buffCatalog,
					now
				);
				if ( !alreadyOn ) return id;
			}
			return undefined;
		};
		const hpRef = potionSlot( settings.potion, MACRO_ROW_HP ).item;
		const mpRef = potionSlot( settings.potion, MACRO_ROW_MP ).item;
		const center = macroHuntArea.center;
		const reach = huntRangeReach( settings.hunt[HUNT_BYTE_RANGE] ?? HUNT_RANGE_IN_PLACE );
		const stationary = macroHuntStationary( settings.hunt );
		const attacks = settings.attack.flatMap( entry => {
			const metadata = catalog.find( row => row.id === entry.skill );
			return settings.skillOn && metadata && !metadata.groundTarget && !metadata.basicAttack &&
					!isMacroWeaponCoating( metadata ) &&
					!metadata.passive && macroSkillFitsPage( metadata, "attack" ) &&
					castableSkill( entry.skill ) && macroHuntSkillAllowed( metadata, settings.hunt ) ?
				[ metadata ] :
				[];
		} );
		const skipPillar = (settings.hunt[HUNT_BYTE_PILLAR] ?? 0) !== 0;
		const rangedBasic = MACRO_HUNT_RANGED_WEAPON_KINDS.has( equippedWeaponKind( bag ) );
		for ( const [gid, lastHitAt] of macroHuntArea.attackers ) {
			const attacker = readEntity( gid );
			if (
				!attacker || attacker.appearanceState?.[0] === 2 ||
				(!stationary && now - lastHitAt >= MACRO_HUNT_THREAT_MS)
			) {
				macroHuntArea.attackers.delete( gid );
			}
		}
		// 68c310 always drops summon flowers; 68c3d0 drops pillars when byte 10 is on.
		const eligible = ( monster: EntityState ) => {
			if (
				!center || !pose || monster.kind !== "monster" || monster.appearanceState?.[0] === 2 ||
				(stationary ? !macroHuntArea.attackers.has( monster.gid ) : !huntContains( center, monster, reach ))
			) return false;
			if ( macroHuntDotFull( monster.gid ) ) return false;
			if ( stationary && attacks.length && !attacks.some( row => macroHuntCanStrike( monster, row ) ) ) {
				return false;
			}
			if ( stationary && !attacks.length ) {
				const admission = macroHuntBasicAdmission( monster, local, rangedBasic );
				if ( admission === undefined || !huntContains( pose, monster, admission ) ) return false;
			}
			const code = worldReferences.monsterCodename?.( monster.refObjId ) ?? "";
			if ( isMacroHuntNeverTarget( monster.name, code ) ) return false;
			if ( skipPillar && isDimensionPillarTarget( monster.name, code ) ) return false;
			return movement.huntRoute( {
				...pose,
				regionId: monster.regionId,
				x: monster.x,
				y: monster.y,
				z: monster.z
			} ) !==
				null;
		};
		const targetGid = targeting.selectionIntent();
		const target = targetGid ? readEntity( targetGid ) : undefined;
		const attackers = macroHuntArea.attackers;
		const currentEligible = !!target && eligible( target );
		// A confirmed attacker may preempt a neutral, never vice versa.
		// Keep an eligible attacker already in combat instead of thrashing.
		const nearest = pose && (!currentEligible || (!attackers.has( target.gid ) && attackers.size > 0)) ?
			huntPreferredMonster( listMonsters(), pose, macroHuntPolicy.priority ?? "none", attackers, eligible ) :
			undefined;
		const targetLivingMonster = currentEligible && (!nearest || !attackers.has( nearest.gid ));
		const clicked = stationary && !nearest && huntKeepsClicked( target, macroHuntArea.engagedGid );
		macroHuntArea.engagedGid = targetLivingMonster ? target.gid : undefined;
		if ( target?.kind === "monster" && !targetLivingMonster && !clicked ) macroHuntStopCombat( now, local );
		const party = new Set( social.members.map( member => member.id ) );
		// Loot waits for a living target and for an attacker, and each route
		// test walks the navigation mesh: look only when a drop could be taken.
		const wantsPickup = (settings.hunt[HUNT_BYTE_PICKUP] ?? 0) !== 0 && !targetLivingMonster &&
			!(nearest && attackers.has( nearest.gid ));
		const pickup = wantsPickup && pose && center && localGid && !stationary ?
			nearestPickable(
				listGroundItems(),
				{ gid: localGid, regionId: pose.regionId, x: pose.x, z: pose.z },
				party,
				drop =>
					huntContains( center, drop, macroStayInCenter ? MACRO_HUNT_CENTER_TOLERANCE : reach ) &&
					!!movement.huntRoute( { ...pose, regionId: drop.regionId, x: drop.x, y: drop.y, z: drop.z } )
			) :
			undefined;
		// Only Auto-Skills takes a bound weapon back out of the bag.
		const broken = brokenHuntGear( bag, settings.skillOn ? settings.gearRefs : [] );
		const returnSlot = huntReturnSlot( bag, partyActiveJob( bag ) === JOB_THIEF );
		const spiritSkill = findSpiritSkill();
		const energyUse = macroHuntEnergyUse( now, local );
		// Port-only byte 9: the usage-time return also requires skill-on.
		const usageTimeEnded = !!settings.skillOn &&
			macroUsageTimeEnded( paramJobs.state(), countJobs.state(), now );
		const action = pickMacroHuntAction( settings.hunt, {
			alive: potionFacts.alive,
			startedAtMs: macroHuntStartedAtMs,
			nowMs: now,
			berserkGauge: feedback.gauge(),
			berserkOnAttack: macroHuntPolicy.berserk === undefined ?
				undefined :
				!berserkPending && !!target && targetLivingMonster && settings.skillOn &&
				strikes?.includes( target.gid ) === true && huntBerserkMatches( macroHuntPolicy.berserk, target ),
			munitionCount: macroHuntPolicy.munition ? huntMunitionCount( bag ) : undefined,
			potionOn: settings.potionOn,
			skillOn: settings.skillOn,
			hpPotionCount: countRef( hpRef ),
			mpPotionCount: countRef( mpRef ),
			hasReturnScroll: returnSlot !== undefined,
			hasResurrectScroll: findKindSlot( "resurrect" ) !== undefined,
			hasRepairHammer: findKindSlot( "repair-hammer" ) !== undefined && broken.some( hammerMends ),
			hasEnergyOfLife: energyUse !== undefined,
			equipmentBroken: broken.length > 0,
			usageTimeEnded,
			spiritSkill,
			// Ask for a fallback candidate. The actual skill pass runs before
			// we use it; catalogue membership alone cannot say what can cast.
			hasAttackSkill: false,
			emptyAttackList: macroEmptyAttackSwing && settings.attack.length === 0,
			targetGid,
			targetLivingMonster,
			nearestMonsterGid: nearest?.gid,
			nearestPickupGid: pickup?.gid
		} );

		const announce = () => {
			const key = macroHuntNoticeText( action );
			if ( key ) api.notice( { key, value: 0, nativeType: 5 } );
		};
		if ( action.kind === "basic-attack" ) return target;
		if ( action.kind !== "none" && action.kind !== "wait-resurrect" ) {
			const key = "gid" in action ? `${action.kind}:${action.gid}` : action.kind;
			if ( macroHuntRepeats( key, now, MACRO_HUNT_RETRY_MS ) ) return;
		}

		try {
			switch ( action.kind ) {
				case "none":
					if ( center && !stationary && !macroStayInCenter && !targetLivingMonster && !nearest ) {
						macroHuntSearch( center, reach, now, local );
					}
					return;
				case "wait-resurrect":
					return;
				case "resurrect-town":
					if ( !api.command( { kind: "rebirth", choice: 1 }, now, undefined, local ) ) return;
					announce();
					dirty = true;
					return;
				case "resurrect-scroll": {
					const slot = findKindSlot( "resurrect" );
					if ( slot === undefined || !useAutomaticItem( slot, now, true ) ) return;
					dirty = true;
					return;
				}
				case "return-scroll": {
					if ( returnSlot === undefined || !useAutomaticItem( returnSlot, now, true ) ) return;
					announce();
					// 006865e0: queue hunt OFF after a return that ends the session.
					if ( action.endHunt ) requestMacroOff( MACRO_HUNT );
					dirty = true;
					return;
				}
				case "repair-hammer": {
					const slot = findKindSlot( "repair-hammer" );
					if ( slot === undefined || !useAutomaticItem( slot, now, true ) ) return;
					announce();
					dirty = true;
					return;
				}
				case "energy-of-life": {
					// The step waits a second after a request (rule 3, 6e8720), so
					// one the server refuses never holds the rest of the hunt.
					macroHuntArea.retryEnergyAt = now + MACRO_HUNT_RETRY_MS;
					if ( !energyUse || !macroHuntUseEnergy( energyUse, now, local ) ) return;
					announce();
					dirty = true;
					return;
				}
				case "spirit-skill": {
					// 006872d0 casts through the same command a buff press uses.
					if ( !api.command( { kind: "skill", skillId: action.skill }, now, undefined, local ) ) return;
					dirty = true;
					return;
				}
				case "berserk":
					if ( !api.command( { kind: "berserk" }, now, undefined, local ) ) return;
					dirty = true;
					return;
				case "select": {
					const monster = readEntity( action.gid );
					if ( !monster || !api.command( { kind: "select", gid: action.gid }, now, monster, local ) ) {
						return;
					}
					macroHuntArea.engagedGid = action.gid;
					dirty = true;
					return;
				}

				case "pickup": {
					const drop = readEntity( action.gid );
					if ( !drop || !api.command( { kind: "pickup", gid: action.gid }, now, drop, local ) ) {
						return;
					}
					dirty = true;
					return;
				}
			}
		} catch {
			return;
		}
	}
	return api;
}
