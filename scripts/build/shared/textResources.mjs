/*
===========================================================================

textResources.mjs - the textdata cluster: text catalogs, worldmap/npcpos
rows, message tips, event guide, mall notify

Every source is a game path read through the game tree; a catalog's
sourcePath names it.

===========================================================================
*/
import { deployedSwitchOn } from "../../lib/buildSettings.mjs";
import { flagWarZoneNames } from "./flagWarLayout.mjs";
import path from "node:path";

import { EVENT_DATA_FOLDER, publicRoot, readGameText, TEXTDATA_FOLDER, writeJson } from "./resourceIo.mjs";
import { imagePublicPath } from "./cifResources.mjs";
import { iterateTextDataLines, readGameLocalizedTextDataRows, stripFullLineComment } from "./textDataIo.mjs";
import { completeItemText, ITEM_TEXT_COMPLETIONS } from "./itemTextCompletions.mjs";
import { assertItemNameCoverage, gameItemDataRows } from "./itemNameCoverage.mjs";
import { assertEnglishCompletionCoverage, completedEnglish, ENGLISH_COMPLETION_FILES } from "./englishCompletions.mjs";
import { EXPANDED_BUILD } from "../../lib/expandedBuild.mjs";

export async function buildTextResources() {
	assertTextEnglishCoverage();
	const textCatalog = await buildTextCatalog( `${TEXTDATA_FOLDER}/textuisystem.txt` );
	completeUiText( textCatalog.entries, { joinAnywhere: deployedSwitchOn( "SRO_EVENT_CALLS" ) } );
	const zoneNameCatalog = await buildTextCatalog( `${TEXTDATA_FOLDER}/textzonename.txt` );
	Object.assign( zoneNameCatalog.entries, flagWarZoneNames() );
	// SN_* symbol -> text catalog (textdataname.txt): the world-map overlay
	// labels resolve their SN_ZONE_* keys through the localized-text manager
	// twin (CTextStringManager_GetTextByWString), seeded from this catalog.
	const dataNameCatalog = await buildTextCatalog( `${TEXTDATA_FOLDER}/textdataname.txt` );
	completeItemText( dataNameCatalog.entries );
	assertItemNameCoverage( gameItemDataRows(), dataNameCatalog.entries );
	// worldmap_localinfo.txt rows (native CGlobalDataManager_ParseScriptRecord
	// case 4): shipped as raw tab-token rows; the browser plane runs the REAL
	// CWorldMap_LocalInfo_ParseRecordBody parse fold per row into the 0xcec870 +0x1d8 record map twin.
	const worldMapLocalInfo = await buildWorldMapLocalInfoRows(
		`${TEXTDATA_FOLDER}/worldmap_localinfo.txt`
	);
	// npcpos.txt rows (native media load @0x00723b34, parser CGlobalDataManager_LoadTextDataFile case
	// 0x1d -> the 0xcec870+0x414 CNPCPosData map): shipped as raw tab-token
	// rows; the quest plane runs the REAL CNpcPositionData_ParseTextRow parse fold per row.
	const npcPosRows = await buildNpcPosRows( `${TEXTDATA_FOLDER}/npcpos.txt` );
	const regionCodeCatalog = await buildRegionCodeCatalog( `${TEXTDATA_FOLDER}/regioncode.txt` );
	const helpTextPath = `${TEXTDATA_FOLDER}/texthelp.txt`;
	const helpTextCatalog = await buildTextCatalog( helpTextPath );
	completeGuideTitles( helpTextCatalog.entries );
	const messageTipTextEntries = await buildStrictEnglishTextEntries( helpTextPath );
	const messageTipCatalog = await buildMessageTipCatalog(
		`${TEXTDATA_FOLDER}/messagetipdata.txt`,
		helpTextCatalog,
		messageTipTextEntries
	);
	const eventGuideCatalog = await buildEventGuideCatalog(
		`${TEXTDATA_FOLDER}/gameguidedata.txt`,
		helpTextCatalog,
		messageTipTextEntries
	);
	const mallNotifyData = await buildMallNotifyData( `${EVENT_DATA_FOLDER}/mall_notify.txt` );
	const eventInterfaceData = await buildEventInterfaceData(
		`${EVENT_DATA_FOLDER}/event_interface.txt`
	);
	await writeJson( path.join( publicRoot, "assets", "text", "textuisystem.en.json" ), textCatalog );
	await writeJson( path.join( publicRoot, "assets", "text", "textzonename.en.json" ), zoneNameCatalog );
	await writeJson( path.join( publicRoot, "assets", "text", "textdataname.en.json" ), dataNameCatalog );
	await writeJson( path.join( publicRoot, "assets", "data", "worldmap-localinfo.json" ), worldMapLocalInfo );
	if ( EXPANDED_BUILD ) {
		await writeJson(
			path.join( publicRoot, "assets", "data", "worldmap-mapinfo.json" ),
			await buildWorldMapInfoRows( `${TEXTDATA_FOLDER}/worldmap_mapinfo.txt` )
		);
	}
	await writeJson( path.join( publicRoot, "assets", "data", "npcpos.json" ), npcPosRows );
	await writeJson( path.join( publicRoot, "assets", "text", "regioncode.json" ), regionCodeCatalog );
	await writeJson( path.join( publicRoot, "assets", "text", "texthelp.en.json" ), helpTextCatalog );
	await writeJson( path.join( publicRoot, "assets", "text", "messagetips.en.json" ), messageTipCatalog );
	await writeJson( path.join( publicRoot, "assets", "data", "event-guide-catalog.json" ), eventGuideCatalog );
	await writeJson( path.join( publicRoot, "assets", "data", "mall-notify.json" ), mallNotifyData );
	await writeJson( path.join( publicRoot, "assets", "data", "event-interface.json" ), eventInterfaceData );
	return {
		textCatalog,
		zoneNameCatalog,
		dataNameCatalog,
		worldMapLocalInfo,
		npcPosRows,
		regionCodeCatalog,
		helpTextCatalog,
		messageTipCatalog,
		eventGuideCatalog,
		mallNotifyData,
		eventInterfaceData
	};
}
async function buildTextCatalog( sourcePath ) {
	const raw = await readGameText( sourcePath );
	const completionFile = englishCompletionFileOf( sourcePath );
	const entries = {};

	for ( const record of splitTextDataRecords( raw ) ) {
		if ( !record.trim() || record.trim().startsWith( "//" ) ) {
			continue;
		}

		const columns = record.split( "\t" );
		const key = columns[1]?.trim();
		if ( !key || key.startsWith( "//" ) ) {
			continue;
		}

		// Native 791F50 selects English column 8; 7933B0 preserves an empty cell.
		// Never turn translator notes/Korean into English UI text. Cells Joymax
		// left untranslated take the authored product completion
		// (englishCompletions.mjs); a shipped translation always overrides it.
		const english = completionFile ? completedEnglish( completionFile, columns ) : columns[8]?.trim() ?? "";
		entries[key] = english.replaceAll( "\\n", "\n" );
	}

	return {
		sourcePath: sourcePath,
		language: "en",
		entries
	};
}

// Product localization corrections, NOT byte-for-byte retail English parity.
// Keep the native capture/oracle unchanged when updating this override table.
// English completions for guide/quest titles Joymax shipped untranslated
// (empty or literal "0" English cells). These are translations of
// the row's own Korean label, corroborated by another shipped column or by
// Joymax-authored English zone/item text:
// - QCH/QWC/QKT/QTK regions: koreanLabels (Jangan/Donhwang/Hotan/Taklamakan)
//   match EN zone names (SN_ZONE_22003 Hotan, SN_ZONE_24010 Taklamakan,
//   Jangan/Donwhang fort zones) and the Chinese/Vietnamese columns
//   (Chang'an/Dunhuang/Hotan/Taklamakan readings).
// - QWC_DG/QCONS/QEASTEU/QAM/QCA/QSP groups: koreanLabels transliterate to
//   Donwhang Stone Cave (verbatim EN zone string), Constantinople (the
//   Europe town; children are Constantinople starter quests), East Europe,
//   Asia Minor, Central Asia, Special (trade-market children).
// - GDG guild menu/content: koreanLabels transliterate to Guild *; the
//   parent reading is attested by the shipped English child body
//   "[guild system]". Stub bodies echo their title plus the authored
//   revision ordinal, preserved here as " (1st)"/" (2nd)".
// Applied only when the built value has no ASCII letters, so a future
// Joymax translation automatically wins over these completions.
export const GUIDE_TITLE_COMPLETIONS = {
	SRO_GGW_MENU_QCH_MSG: "Jangan",
	SRO_GGW_MENU_QWC_MSG: "Donwhang",
	SRO_GGW_MENU_QKT_MSG: "Hotan",
	SRO_GGW_MENU_QTK_MSG: "Taklamakan",
	SRO_GGW_MENU_QWC_DG_MSG: "Donwhang Stone Cave",
	SRO_GGW_MENU_QCONS_MSG: "Constantinople",
	SRO_GGW_MENU_QEASTEU_MSG: "East Europe",
	SRO_GGW_MENU_QAM_MSG: "Asia Minor",
	SRO_GGW_MENU_QCA_MSG: "Central Asia",
	SRO_GGW_MENU_QSP_MSG: "Special",
	SRO_GGW_MENU_GDG_MSG: "Guild system",
	SRO_GGW_MENU_GDG_GROWTH2: "Guild growth",
	SRO_GGW_MENU_GDG_WAREHOUSE: "Guild warehouse",
	SRO_GGW_MENU_GDG_PAPER: "Guild/alliance note",
	SRO_GGW_MENU_GDG_SHOP: "Guild shop",
	SRO_GGW_MENU_GDG_CREST: "Guild/alliance crest",
	SRO_GGW_MENU_GDG_SOLDIER: "Guild mercenary",
	SRO_GGW_MENU_GDG_RECALL: "Guild recall",
	SRO_GGW_GDG_GROWTH2: "Guild growth (2nd)",
	SRO_GGW_GDG_WAREHOUSE: "Guild warehouse (1st)",
	SRO_GGW_GDG_PAPER: "Guild/alliance note (1st)",
	SRO_GGW_GDG_SHOP: "Guild shop (2nd)",
	SRO_GGW_GDG_CREST: "Guild/alliance crest (2nd)",
	SRO_GGW_GDG_SOLDIER: "Guild mercenary (2nd)",
	SRO_GGW_GDG_RECALL: "Guild recall (2nd)"
};
export function completeGuideTitles( entries ) {
	for ( const [key, english] of Object.entries( GUIDE_TITLE_COMPLETIONS ) ) {
		if ( key in entries && !/[A-Za-z]/.test( entries[key] ?? "" ) ) {
			entries[key] = english;
		}
	}
	return entries;
}

// Corrections to defective shipped English, applied over the shipped cell.
// - Regional NPC shop groups: official English omitted the Chinese vs
//   European distinction the Korean, Chinese, Japanese and Vietnamese carry.
// - UIIT_CTL_MENU_CAMERASET (#4512): the Option window's camera tab (native
//   0x5c9f19 resolves it into tab slot 2). v1.150 ships "Set time" in the
//   English cell, while every other cell of the row names the camera page.
//   The later client corrected the row itself: v1.696 textuisystem_800.txt
//   row 796 reads "View", its own English, taken here.
export const UI_TEXT_COMPLETIONS = Object.freeze( {
	// The shipped English cart-distance line mistakenly mentions a ferry dock.
	UIIT_MSG_INTERACTION_FAIL_TOO_FAR_FROM_TRADECART:
		"Your transport is over 100 m away. Walk back to it. Clean destroys it and drops its cargo there.",
	UIIT_MSG_FLAGWAR_GO_TO_ZONE: "Camp revival in 30 seconds if the match is still active.",
	UIIT_MSG_FLAGWAR_GAME_START_MISSION: "Defeat the monsters, take the key to open your gate, then capture the flag.",
	UIIT_MSG_FLAGWAR_STANDBY_1: "Capture the Flag starts in 1 minute. Be in town and dismount to enter.",
	UIIT_MSG_FLAGWAR_GAME_JOIN_REQ: "Register for Capture the Flag",
	UIIT_MSG_FLAGWAR_GAME_JOIN_REQ_CANCEL: "Cancel Capture the Flag registration",
	UIIT_MSG_FLAGWAR_GAME_CANCEL: "Capture the Flag cancelled. Too few players were ready to enter.",
	UIIT_MSG_FLAGWAR_GAME_JOIN_SUCCES: "Registered for Capture the Flag. Be in town at the start. Cancel with So-Ok.",
	UIIT_MSG_FLAGWAR_GAME_JOIN_CANCEL: "You cancelled your Capture the Flag registration.",
	UIIT_MSG_FLAGWAR_GAME_START_NOT_ENTER: "Capture the Flag is full. You did not get a spot this round.",
	UIIT_MSG_FLAGWAR_GAME_ENTERD_ERORR:
		"CTF entry failed. Be in town on foot. End trades, job mode, free battle and travel quests.",
	UIIT_CTL_MENU_CAMERASET: "View",
	SN_STORE_SMITH_GROUP1: "Purchase/sell/repair Chinese weapon",
	SN_STORE_SMITH_EU_GROUP1: "Purchase/sell/repair European weapon",
	SN_STORE_ARMOR_GROUP1: "Purchase/sell/repair Chinese protector for men",
	SN_STORE_ARMOR_GROUP2: "Purchase/sell/repair Chinese protector for women",
	SN_STORE_ARMOR_EU_GROUP1: "Purchase/sell/repair European protector for men",
	SN_STORE_ARMOR_EU_GROUP2: "Purchase/sell/repair European protector for women",
	SN_STORE_ACCESSORY_GROUP1: "Purchase/sell Chinese goods",
	SN_STORE_ACCESSORY_EU_GROUP1: "Purchase/sell European goods"
} );

// The later client's brightness rows (#3908): v1.696 textuisystem_200.txt
// rows 100-104 and 107 (the five steps of the video page's brightness spin
// and its section title), plus textuisystem_1000.txt row 923
// (UIIT_STT_LUMINOSITY, the label the v1.150-authored video layout already
// names at GDR_OPT_VIDEO_ST_BR). v1.150 ships neither the rows nor the
// behaviour, so the built catalog has no value for these keys at all.
// Applied only when the built value has no ASCII letters, so a shipped
// row wins over the completion. The later client's own English for the
// section title reads "Set Brigntness"; the typo is fixed, not copied
// (UIIT_STT_LUMINOSITY's shipped English is already "Set Brightness").
export const BRIGHTNESS_TEXT_COMPLETIONS = Object.freeze( {
	UIIT_STT_LUMINOSITY: "Set Brightness",
	UILM_TEXT_BRIGHT: "Set Brightness",
	UILM_TEXT_BRIGHT_FIRST: "Very dark",
	UILM_TEXT_BRIGHT_SECOND: "Dark",
	UILM_TEXT_BRIGHT_THIRD: "Normal",
	UILM_TEXT_BRIGHT_FORTH: "Bright",
	UILM_TEXT_BRIGHT_FIFTH: "Very bright"
} );

// v1.696 SRO Macro system-chat rows (00dade90 / 68ea80 / 68b330). v1.150
// textuisystem has none of these keys; the product catalog completes them
// so api.notice({ key }) resolves. English follows the v1.696 English
// column where present; town-refuse uses the exe key CANUSEMACRO
// (00dade90 @ 0x00daded9 / 0x00dadf73) — Media.pk2 misspells that row
// CANTUSEMACRO with empty English, so product English follows the
// Korean meaning (same wording the port already shipped).
export const MACRO_NOTICE_UIIT_COMPLETIONS = Object.freeze( {
	UIIT_STT_SRO_MACRO_SYSTEM_RETURN_TOWN_CANUSEMACRO: "You cannot start the skill/hunting macro in town.",
	UIIT_STT_SRO_MACRO_SYSTEM_RETURN_TOWN_MACRO_OFF: "The skill/hunting macro is disabled in towns.",
	UIIT_STT_SRO_MACRO_AUTO_POTION_ON_FAIL:
		"There is no registered item in auto potion. Please register items and try again.",
	UIIT_STT_SRO_MACRO_AUTO_HUNTING_TELEPORT_OFF: "You’ve moved out of the map, Hunting Macro will end.",
	UIIT_STT_SRO_MACRO_SYSTEM_RETURN_TOWN_HP_POTION_EMPTY: "Insufficient HP Potions.  Using Return Scroll.",
	UIIT_STT_SRO_MACRO_SYSTEM_RETURN_TOWN_MP_POTION_EMPTY: "Insufficient MP Potions.  Using Return Scroll.",
	UIIT_STT_SRO_MACRO_SYSTEM_RETURN_TOWN_ITEM_DURA: "Item durability has reached 0.  Using Return Scroll.",
	UIIT_STT_SRO_MACRO_SYSTEM_RETURN_TOWN_NOT_HAMMER: "No Repair Hammer.  Using Return Scroll.",
	UIIT_STT_SRO_MACRO_SYSTEM_RETURN_TOWN_TIME_OVER: "Auto-Hunt time expired.  Using Return Scroll.",
	UIIT_STT_SRO_MACRO_SYSTEM_RETURN_TOWN_NOT_REVIVAL_SCROLL: "No Resurrection Scroll.  Using Return Scroll.",
	UIIT_STT_SRO_MACRO_SYSTEM_RETURN_TOWN_DIE: "Character is dead.  Resurrecting in town.",
	UIIT_STT_SRO_MACRO_SYSTEM_RETURN_TOWN_ERORR: "Using Return Scroll.",
	UIIT_STT_SRO_MACRO_SYSTEM_WHAN_POTION: "Using Energy of Life",
	UIIT_STT_SRO_MACRO_SYSTEM_USE_HAMMER: "Using Repair Hammer"
} );

// Product correction for defective shipped English, not a claim of native output
// for those inputs. 74BFF0 supplies six arguments: year/month/day/period/hour/minute.
// Preserve already-correct translations and retain the original typo key as data.
export function completeRestrictionText( entries ) {
	const chat = "UIIT_MSG_GM_PUNISHMENT_CHAT_BLOCK";
	const trade = "UIIT_MSG_GM_PUNISHMENT_TRADE_BLOCK";
	const malformedChat = "Chat restricted by GM. Can chat from %year %month %date %s %dhour %dminute(s).";
	const malformedTrade = "Trading restricted by GM. Can trade from %year %month %date %s %dhour %dminute(s).";
	if ( entries[chat] === malformedChat ) {
		entries[chat] = "Chat restricted by GM. Can chat from %d-%d-%d %s %dhour %dminute(s).";
	}
	if ( !(trade in entries) && entries["UIIT_MSG_GM_PUNISHMENT_TRADE _BLOCK"] === malformedTrade ) {
		entries[trade] = "Trading restricted by GM. Can trade from %d-%d-%d %s %dhour %dminute(s).";
	}
	return entries;
}

// Rows the v1.150 textuisystem does not ship at all, imported from the
// v1.696 client's textuisystem (Media textuisystem_4200.txt). Injected
// only when blank in completeUiText, so a shipped row would win.
// - NASRUN_WEAR_EXTENSION (row id 4174): the v1.696 client refuses the
//   Devil's Spirit extension gear aimed at the worn Spirit with this line.
// - REVERSE_RETRUN_SCROLL (#3903): the v1.696 client adds two reverse
//   return scroll destinations (a party member, a user-registered
//   location). In its textuisystem_4300.txt the band ids 4200..4221
//   ships 20 of these rows, with holes at 4207 and 4214; those 20
//   English texts below are the later client's own wording,
//   byte-for-byte. The two keys in the holes
//   (UIIT_MSG_REVERSE_RETRUN_SCROLL_USER_APPOINT_SELECTION_INTRODUCTION
//   and ..._SELECTION_RE_CHECK) are port-written: no native row exists
//   for the settings window's introduction or its overwrite question.
// - GOD_LV_EXTENT (#4950): the Dimension Hole tooltip's level line, the
//   VSRO 1.188 textuisystem.txt line 4476, byte-for-byte (no client reads _1.._7).
// - GOD_CLASS (#5028): the same block's grade label and its 1..4 star
//   rows, the same VSRO 1.188 textuisystem.txt, byte-for-byte.
// - QUESTREWARD (textuisystem_4800.txt row ids 4763-4773) and
//   QUEST_HELPER_FULL (textuisystem_4500.txt row id 4443): the
//   reward-selection window's prompts, refusals and value labels, and
//   the quick quest window's full line (#3920).
// - PARTY_SUMMON (textuisystem_4600.txt row ids 4528-4537, 4552-4563,
//   4579 and textuisystem_5500.txt row id 5404): the party summon
//   window's title, headers, eligibility lines, refusals and leader
//   lines (#3918). The native key spellings (POSSILBE, IMPOSSILBE,
//   MGS) are kept as the later client ships them.
// - The rental item strings (#4240): the later client's tooltip renders
//   the remainder from the instance's millisecond deadline
//   (ItemTooltip_BuildLines kind 0x15) with the first, and the expired
//   state with the second. The native template names its units through
//   <PARAM_HOUR> / <PARAM_MINUTE>; the completion carries them as %s for
//   the same tooltipFormat that fills them.
// - NASRUN awakening (textuisystem rows UIIT_STT_NASRUN_*): the Devil's
//   Spirit tooltip's basic option header, dormant line, awakening header
//   and lapsed line (#4384), byte-for-byte, the later client's "awaken" included.
// - UIIT_MSG_USE_MAGIC_HOLE_CREATE_GATE (the v1.188 client's
//   textuisystem): the question asked before a Dimension Hole is used,
//   byte-for-byte.
// - STORAGE_EXPANSION (textuisystem_4300.txt row ids 4223-4224): the
//   storage expansion items' use questions (#3904), byte-for-byte,
//   the later client's "expended" included; USE_ERORR (the later key's
//   own spelling) is the limit refusal's line, 01:FE.
export const LATER_UI_TEXT_COMPLETIONS = Object.freeze( {
	// v1.696's Fellow rows (textuisystem, English column), for the port's
	// Fellow loadout window and evolution chooser (#4797).
	UIIT_CTL_WK_COS_PET2_ITEM: "Fellow Equipment",
	UIIT_STT_PET2_ITEM_TOOLTIP_1: "Claw",
	UIIT_STT_PET2_ITEM_TOOLTIP_2: "Talisman",
	UIIT_STT_PET2_ITEM_TOOLTIP_3: "Saddle",
	UIIT_STT_PET2_ITEM_TOOLTIP_4: "Scale",
	UIIT_STT_PET2_ITEM_TOOLTIP_5: "Amulet",
	UIIT_STT_PET2_ITEM_TOOLTIP_6: "Necklace",
	UIIT_STT_PET2_ITEM_TOOLTIP_7: "Tattoo",
	UIIT_STT_PET2_PETTYPE_ASS: "Aggressive",
	UIIT_STT_PET2_PETTYPE_PRO: "Defensive",
	UIIT_STT_PET2_PETTYPE_ENC: "Buff",
	UIIT_STT_PET2_UNTITLE: "Unnamed",
	UIIT_STT_PET2_INFO_STRING_2: "Stored SP",
	UIIT_STT_PET2_INFO_STRING_6: "Readied Skills",
	UIIT_STT_PET2_LEVEL: "Fellow Level",
	UIIT_STT_PET2_INTERACTION_2: "Fellow Skill Removal",
	UIIT_STT_PET2_UI_TITLE_1: "Pet Evolution",
	UIIT_STT_PET2_NEED_MONEY: "Gold needed: %d",
	UIIT_STT_PET2_ERR6: "No evolution item available",
	UIIT_STT_PET2_GROW_ERR_1: "Only growth-type pets are allowed.",
	UIIT_STT_PET2_GROW_ERR_2: "A growth-type pet cannot evolve into a Fellow while it is dead.",
	UIIT_STT_PET2_GROW_ERR_3: "Summoned growth-pets cannot evolve.  Dismiss your pet and try again.",
	UIIT_STT_PET2_GROW_ERR_4: "This pet cannot be evolved.",
	// Port-written: v1.696 ships these two with the Korean column only
	// (textuisystem_5300.txt); translated from it in the voice of their
	// _1/_3 siblings, which carry v1.696's own English.
	UIIT_STT_PET2_GROW_MSG_2: "Insert the evolution item.",
	UIIT_STT_PET2_TRANSFER_LEVEL_MSG_2: "Insert the Fellow level transfer item.",
	UIIT_MSG_NASRUN_WEAR_EXTENSION_ITEM_NOT_USE: "You cannot use this while you are wearing it.",
	UIIT_CLT_REVERSE_RETRUN_SCROLL_TO_APPOINT_CHANGE: "Move to certain location at the map.",
	UIIT_CLT_REVERSE_RETRUN_SCROLL_PARTY_MOVE: "Move to party members.",
	UIIT_CLT_REVERSE_RETRUN_SCROLL_USER_APPOINT: "Move to the user's set location.",
	UIIT_PAG_REVERSE_RETRUN_SCROLL_PARTY_MOVE: "Movement of Party Members.",
	UIIT_MSG_REVERSE_RETRUN_SCROLL_PARTY_MOVE: "Cannot move because the user has left the party.",
	UIIT_MSG_REVERSE_RETRUN_SCROLL_PARTY_MOVE_1: "A party member is in a location you cannot move to.",
	UIIT_PAG_REVERSE_RETRUN_SCROLL_USER_APPOINT_SELECTION: "User Settings Window",
	// Port-written (#3903; id 4207 is a hole in the v1.696 band).
	UIIT_MSG_REVERSE_RETRUN_SCROLL_USER_APPOINT_SELECTION_INTRODUCTION:
		"Setting Location: Register current location as user location.\nMovement: Move to registered location.",
	UIIT_CLT_REVERSE_RETRUN_SCROLL_USER_APPOINT_SELECTION: "Setting Location",
	UIIT_CLT_REVERSE_RETRUN_SCROLL_USER_MOVE: "Movement",
	UIIT_PAG_REVERSE_RETRUN_SCROLL_USER_APPOINT_ENROLL: "Location Registration Information Window",
	UIIT_MSG_REVERSE_RETRUN_SCROLL_USER_APPOINT_ENROLL_INTRODUCTION: "Click button to set location.",
	UIIT_CLT_REVERSE_RETRUN_SCROLL_USER_APPOINT_BUTTON: "Set location",
	UIIT_MSG_REVERSE_RETRUN_SCROLL_USER_APPOINT_ENROLL_INTRODUCTION_1: "This location cannot be set.",
	// Port-written (#3903; id 4214 is a hole in the v1.696 band).
	UIIT_MSG_REVERSE_RETRUN_SCROLL_USER_APPOINT_SELECTION_RE_CHECK:
		"Do you want to delete the existing location and register a new location?",
	UIIT_MSG_REVERSE_RETRUN_SCROLL_USER_APPOINT_SELECTION_END: "Location has been set.",
	UIIT_PAG_REVERSE_RETRUN_SCROLL_USER_APPOINT_MOVE: "Location Movement Information Window.",
	UIIT_MSG_REVERSE_RETRUN_SCROLL_USER_MOVE_INTRODUCTION: "You may move to the set location on the button.",
	UIIT_MSG_REVERSE_RETRUN_SCROLL_USER_MOVE_INTRODUCTION_1: "This button does not have a set location.",
	UIIT_MSG_REVERSE_RETRUN_SCROLL_USER_MOVE_FAIL_1: "Failed to save user location.",
	UIIT_MSG_REVERSE_RETRUN_SCROLL_USER_MOVE_FAIL_2: "Failed to move to set user location.",
	UIIT_MSG_REVERSE_RETRUN_SCROLL_USER_MOVE_FAIL_3: "Cannot set location.",
	UIIT_STT_GOD_LV_EXTENT: "Level : %s",
	UIIT_STT_GOD_CLASS: "Grade : %s",
	UIIT_STT_GOD_CLASS_1: "★",
	UIIT_STT_GOD_CLASS_2: "★★",
	UIIT_STT_GOD_CLASS_3: "★★★",
	UIIT_STT_GOD_CLASS_4: "★★★★",
	UIIT_STT_QUESTREWARD_MSG01: "You must select your reward.",
	UIIT_STT_QUESTREWARD_MSG02: "Will you take this reward?",
	UIIT_STT_QUESTREWARD_MSG03: "You cannot select more.",
	UIIT_STT_QUESTREWARD_MSG04: "You must select all items.",
	UIIT_STT_QUESTREWARD_GOLD: "Gold",
	UIIT_STT_QUESTREWARD_EXP: "EXP",
	UIIT_STT_QUESTREWARD_SP: "SP",
	UIIT_STT_QUESTREWARD_SPEXP: "SP EXP",
	UIIT_STT_QUESTREWARD_AP: "AP",
	UIIT_STT_QUESTREWARD_ERROR: "The reward was not given due to an unknown error.",
	UIIT_STT_QUESTREWARD_JOBEXP: "JOB EXP",
	UIIT_CTL_QUEST_HELPER_FULL: "Max. of three quests can be listed in quick window.",
	UIIT_PAG_PARTY_SUMMON: "Summon Party member",
	UIIT_STT_PARTY_SUMMON: "Number of Players Allowed: 1-%d",
	UIIT_STT_PARTY_SUMMON_PERSONNEL: "Current summoned number : %d",
	UIIT_STT_PARTY_SUMMON_MEMBER_NAME: "Party Member Name",
	UIIT_STT_PARTY_SUMMON_ENTRANCE: "Eligibility",
	UIIT_STT_PARTY_SUMMON_LIMIT_TIME: "Time Limit for Entry",
	UIIT_CTL_PARTY_SUMMON: "Summon",
	UIIT_CTL_PARTY_SUMMON_POSSILBE: "Possible",
	UIIT_CTL_PARTY_SUMMON_IMPOSSILBE: "Impossible",
	UIIT_STT_PARTY_SUMMON_CONFIRM_BOX: "[%s] invites you to the world unknown. Would you like to comply?",
	UIIT_STT_PARTY_SUMMON_IMPOSSILBE:
		"The target character cannot be summoned for entry if the character is outside of a town, the number of the players allowed in the dungeon is full, or if the target character does not meet the level requirements for the dungeon, is wearing the Job outfit, using a private store, trading, in a guild war, or on a transport or a vehicle.",
	UIIT_STT_PARTY_SUMMON_IMPOSSILBE_1:
		"The target character cannot be summoned for entry if the character is outside of a town.",
	UIIT_STT_PARTY_SUMMON_IMPOSSILBE_2: "The number of players allowed is at full.",
	UIIT_STT_PARTY_SUMMON_IMPOSSILBE_3:
		"The level of the target character does not meet the level requirement for the dungeon.",
	UIIT_STT_PARTY_SUMMON_IMPOSSILBE_4: "The target character is currently wearing a Job outfit.",
	UIIT_STT_PARTY_SUMMON_IMPOSSILBE_5: "The target character is using a private store or trading.",
	UIIT_STT_PARTY_SUMMON_IMPOSSILBE_6: "The target character is on a transport.",
	UIIT_STT_PARTY_SUMMON_IMPOSSILBE_7: "The target character is in a guild war.",
	UIIT_STT_PARTY_SUMMON_IMPOSSILBE_8: "The target character is dead.",
	UIIT_STT_PARTY_SUMMON_IMPOSSILBE_9: "The target character is in the Free PvP mode.",
	UIIT_STT_PARTY_SUMMON_WAIT_ERR: "The summoning request is currently pending.",
	UIIT_STT_PARTY_SUMMON_BUTTON: "You must wait for 5 seconds before summoning again.",
	UIIT_MGS_ERR_PARTY_SUMMON_NOT: "You must be a party leader to use it.",
	UIIT_STT_PARTY_SUMMON_LIMIT_COUNT: "Entry Remaining",
	// Forgotten World attendant rows and refusals (#4896): the v1.188
	// client's textuisystem row 5271 (UIIT_STT_DUNGEON_EXIT) and rows
	// 5290-5301 (the GOD 0x1Cxx router's lines), byte-for-byte. The recall
	// window reuses the party summon title and status cells above. The
	// Dimension Hole's level refusal (#4949) joins them.
	UIIT_STT_DUNGEON_EXIT: "Exit Dungeon",
	UIIT_MGS_ERR_GOD_LIMIT_TIME: "Unable to enter instance dungeon, because re-entering time limit is not over.",
	UIIT_MGS_ERR_GOD_LEVEL: "Required level is not reached for entering.",
	UIIT_MGS_ERR_GOD_TELEPORT_HOLE_NOT_PARTY: "Dimensions Holes can only be used in a party.",
	UIIT_MSG_PARTYMATCH_RECORD_ERROR_PARTYLEADER: "Only party leader has this option.",
	UIIT_MGS_ERR_GOD_INS_WORLD: "You already belong to another instance dungeon and cannot enter.",
	UIIT_MGS_ERR_GOD_DEADSTATE: "Unable to enter while Character is dead.",
	UIIT_MGS_ERR_GOD_TELEPORT_HOLE_NOT_TOWN: "Dimension Holes cannot be used outside of a town.",
	UIIT_MGS_ERR_GOD_BATTLE_STATE: "Unable to enter during battle.",
	UIIT_MGS_ERR_GOD_GUILD: "You cannot enter dungeon during guild or fortress war.",
	UIIT_MSG_INTERACTION_FAIL_OUT_OF_REQUIRED_NUMBER_FOR_TELEPORT: "Max number is reached therefore unable to enter.",
	UIIT_MSG_INTERACTION_FAIL_CANT_USE_TELEPORT_WITH_TRADECART: "Cannot teleport while utilizing a transport.",
	UIIT_STT_RENT_REMNANTS_TIME: "Time Remains: %d %s %d %s",
	UIIT_STT_RENT_USED_TIME_OVER: "Time Period is over",
	UIIT_STT_NASRUN_NOT_AWAKE: "This devil's spirit is not awaken.",
	UIIT_STT_NASRUN_AWAKE_TIME: "Awaken period.",
	UIIT_STT_NASRUN_AWAKE_TIMEOVER: "Awaken period is over.",
	UIIT_STT_NASRUN_BASIC_OPTION: "Basic option",
	// The v1.188 client's Hole use question (textuisystem, byte-for-byte).
	UIIT_MSG_USE_MAGIC_HOLE_CREATE_GATE: "Will you create the gate to the Forgotten World?",
	UIIT_STT_STORAGE_EXPANSION_INVENTORY_ADDITION_ITEM_USE:
		"Inventory will be expended to 32 rooms permanently. Do you want to use it now?",
	UIIT_STT_STORAGE_EXPANSION_WAREHOUSE_ADDITION_ITEM_USE:
		"Personal Storage will be expended to 30 rooms permanently. Do you want to use it now?",
	UIIT_STT_STORAGE_EXPANSION_USE_ERORR: "Limit is reached, unable to use it."
} );

// With SRO_EVENT_CALLS a player joins Capture the Flag from anywhere, so its
// notices must not send them to town (action/flagwar_admission.go).
const FLAG_WAR_ANYWHERE_TEXT = Object.freeze( {
	UIIT_MSG_FLAGWAR_STANDBY_1: "Capture the Flag starts in 1 minute. Dismount and leave dungeons to enter.",
	UIIT_MSG_FLAGWAR_GAME_JOIN_SUCCES:
		"Registered for Capture the Flag. Be on foot and outside dungeons when it starts.",
	UIIT_MSG_FLAGWAR_GAME_ENTERD_ERORR:
		"CTF entry failed. Be on foot, outside dungeons. End trades, job mode, free battle and travel quests."
} );

/*
================
completeUiText

joinAnywhere: the deployed shard signs players up outside town too.
================
*/
export function completeUiText( entries, { joinAnywhere = false } = {} ) {
	completeRestrictionText( entries );
	// Port-only, custom. Private town revival guidance on opted-in shards.
	if ( !entries.UIIT_MSG_TRANSPORT_REVIVE_RECOVERY?.trim() ) {
		entries.UIIT_MSG_TRANSPORT_REVIVE_RECOVERY =
			"Walk back within 100 m of your transport. Clean destroys it and drops its cargo there.";
	}
	// Client 7508C0 requests this key, but v1.150 omits the entire row.
	// Product completion uses the shipped Shaitan appearance/kill wording.
	if ( !entries.UIIT_MSG_DEAD_TAHOMET?.trim() ) {
		entries.UIIT_MSG_DEAD_TAHOMET = "Main shaitan has disappeared from Mt. Roc.";
	}
	// Rows the v1.150 data lacks: the SRO Macro system chat (#3907) and
	// the later client's lines (#3909). Fill-if-blank, so a shipped row wins.
	for ( const table of [ MACRO_NOTICE_UIIT_COMPLETIONS, LATER_UI_TEXT_COMPLETIONS ] ) {
		for ( const [key, english] of Object.entries( table ) ) {
			if ( !entries[key]?.trim() ) {
				entries[key] = english;
			}
		}
	}
	// The brightness rows (#3908) apply only when the built value has no
	// ASCII letters, so a shipped row wins over the completion.
	for ( const [key, english] of Object.entries( BRIGHTNESS_TEXT_COMPLETIONS ) ) {
		if ( !/[A-Za-z]/.test( entries[key] ?? "" ) ) {
			entries[key] = english;
		}
	}
	const corrections = joinAnywhere ? { ...UI_TEXT_COMPLETIONS, ...FLAG_WAR_ANYWHERE_TEXT } : UI_TEXT_COMPLETIONS;
	for ( const [key, english] of Object.entries( corrections ) ) {
		if ( key in entries ) {
			entries[key] = english;
		}
	}
	return entries;
}

/**
 * worldmap_localinfo.txt -> raw tab-token rows (comments dropped). The
 * columns mirror the native record-body token stream exactly:
 * id, kind, name x4, eight dwords (mode, pageId, regionX, regionY, posX,
 * posY, sizeW, sizeH/styleIndex), r, g, b, three state bytes - the browser
 * plane feeds them through the REAL CWorldMap_LocalInfo_ParseRecordBody parse fold.
 */
async function buildWorldMapLocalInfoRows( sourcePath ) {
	const raw = await readGameText( sourcePath );
	const rows = [];

	for ( const record of splitTextDataRecords( raw ) ) {
		const trimmed = record.trim();
		if ( !trimmed || trimmed.startsWith( "//" ) ) {
			continue;
		}
		const columns = record.split( "\t" ).map( ( column ) => column.trim() );
		if ( columns.length < 20 || !/^\d+$/.test( columns[0] ) ) {
			continue;
		}
		rows.push( columns.slice( 0, 20 ) );
	}

	return {
		format: "sro-worldmap-localinfo",
		version: 1,
		sourcePath: sourcePath,
		rows
	};
}

/*
================
buildWorldMapInfoRows

worldmap_mapinfo.txt -> the map pages the M window draws: one 19-token row per
page (id, kind, name, picture, sizes, region box, ...). The client reads the
overview's region box and any town page beyond the five it knows from here, so
a build that ships another page shows it with no client change.
================
*/
async function buildWorldMapInfoRows( sourcePath ) {
	const raw = await readGameText( sourcePath );
	const rows = [];
	for ( const record of splitTextDataRecords( raw ) ) {
		const trimmed = record.trim();
		if ( !trimmed || trimmed.startsWith( "//" ) ) continue;
		const columns = record.split( "\t" ).map( ( column ) => column.trim() );
		if ( columns.length < 19 || !/^\d+$/.test( columns[0] ) || !/^\d+$/.test( columns[1] ) ) continue;
		rows.push( columns.slice( 0, 19 ) );
	}
	return {
		format: "sro-worldmap-mapinfo",
		version: 1,
		sourcePath: sourcePath,
		rows
	};
}

/*
 * npcpos.txt -> raw tab-token rows (comments dropped). The columns mirror
 * the native CNPCPosData record-body token stream exactly: id, regionId,
 * x, y, z (parser CNpcPositionData_ParseTextRow @0x0080d9d0 - id/region via CTextParser_ReadInt
 * ParseInt, x/y/z via CTextParser_ReadFloat ParseFloat). Native loads the file at
 * media boot ("%stextdata\\npcpos.txt" @0x00723b34, fmt data_c05184) and
 * the CGlobalDataManager_LoadTextDataFile case-0x1d walk (@0x007f481f) inserts each record into the
 * data_cec870+0x414 map - the browser quest plane (questPlane.ts) feeds
 * the SAME raw rows through the REAL parse folds into the map twin the
 * minimap quest pass resolves (REAL CGlobalDataManager_GetNpcPositionData).
 *
 * (Plain block comment, not JSDoc: the checkJs parser reads the @0x...
 * native offsets above as malformed JSDoc tags - TS1003.)
 */
async function buildNpcPosRows( sourcePath ) {
	const raw = await readGameText( sourcePath );
	const rows = [];

	for ( const rawLine of raw.split( /\r?\n/ ) ) {
		const line = rawLine.trim();
		if ( !line || line.startsWith( "//" ) ) {
			continue;
		}
		const columns = line.split( "\t" ).map( ( column ) => column.trim() );
		if ( columns.length < 5 || !/^\d+$/.test( columns[0] ) ) {
			continue;
		}
		// Ship the raw tab-joined row: the plane's tokenizer view runs the
		// REAL ScriptTokenizer folds over it, exactly like native's per-line
		// parse (no pre-parsing here - fidelity stays in the folds).
		rows.push( columns.slice( 0, 5 ).join( "\t" ) );
	}

	return {
		format: "sro-npcpos",
		version: 1,
		sourcePath: sourcePath,
		rows
	};
}

async function buildRegionCodeCatalog( sourcePath ) {
	return {
		sourcePath: sourcePath,
		format: "sro-regioncode",
		version: 1,
		...parseRegionCodes( await readGameText( sourcePath ) )
	};
}

/*
================
parseRegionCodes

regioncode.txt's enabled RN_ rows: entries maps a region id to its code,
rows lists every row in file order.
================
*/
export function parseRegionCodes( raw ) {
	const entries = {};
	const rows = [];

	for ( const line of iterateTextDataLines( raw, { trim: true } ) ) {
		const columns = line.split( "\t" ).map( ( column ) => column.trim() );
		const enabled = columns[0] === "1";
		const regionId = Number( columns[1] );
		const key = columns[2] ?? "";
		if (
			!enabled || !Number.isInteger( regionId ) || regionId < 0 || regionId > 0xffff ||
			!/^RN_[A-Z0-9_]+$/u.test( key )
		) {
			continue;
		}

		// The client keeps the first row of a repeated id: its region table
		// insert (sub_721530, called from the regioncode loader sub_722460)
		// returns the existing entry unchanged. v1.696 names region 22478
		// both RN_JUPITER_GOD and RN_JUPITER_SEA; the first one stands.
		entries[String( regionId )] ??= key;
		rows.push( {
			regionId,
			key,
			label: columns[3] ?? ""
		} );
	}

	return { entries, rows };
}

async function buildStrictEnglishTextEntries( sourcePath ) {
	const raw = await readGameText( sourcePath );
	const entries = {};

	for ( const record of splitTextDataRecords( raw ) ) {
		if ( !record.trim() || record.trim().startsWith( "//" ) ) {
			continue;
		}

		const columns = record.split( "\t" );
		const key = columns[1]?.trim();
		if ( !key || key.startsWith( "//" ) ) {
			continue;
		}

		const completionFile = englishCompletionFileOf( sourcePath );
		const english = completionFile ? completedEnglish( completionFile, columns ) : columns[8]?.trim() ?? "";
		entries[key] = english.replaceAll( "\\n", "\n" );
	}

	return entries;
}

function englishCompletionFileOf( sourcePath ) {
	const name = path.basename( sourcePath ).toLowerCase();
	return ENGLISH_COMPLETION_FILES.includes( name ) ? name : null;
}

/**
 * Publication gate: every active row with Korean text has English, from
 * retail, an authored completion, or one of the key-specific layers.
 */
export function assertTextEnglishCoverage( textDataFolder = TEXTDATA_FOLDER ) {
	const layers = new Set( [
		...Object.keys( ITEM_TEXT_COMPLETIONS ),
		...Object.keys( GUIDE_TITLE_COMPLETIONS ),
		...Object.keys( UI_TEXT_COMPLETIONS ),
		...Object.keys( BRIGHTNESS_TEXT_COMPLETIONS )
	] );
	for ( const file of ENGLISH_COMPLETION_FILES ) {
		const rows = readGameLocalizedTextDataRows( `${textDataFolder}/${file}` );
		assertEnglishCompletionCoverage( file, rows, ( key ) => layers.has( key ) );
	}
}

async function buildEventGuideCatalog( sourcePath, helpTextCatalog, strictEnglishEntries ) {
	const raw = await readGameText( sourcePath );
	const rows = [];
	const rowsById = {};
	const eventRowsByState = {};

	for ( const line of iterateTextDataLines( raw, { trim: true } ) ) {
		const columns = line.split( "\t" ).map( ( column ) => column.trim() );
		if ( columns.length < 7 ) {
			continue;
		}

		const enabled = columns[0] === "1";
		const id = Number( columns[1] );
		if ( !Number.isInteger( id ) ) {
			continue;
		}

		const depth = Number( columns[3] ) || 0;
		const parentOrCount = Number( columns[4] ) || 0;
		const contentKey = columns[5] || "";
		const menuKey = columns[6] || "";
		const europeanKey = id === 50001 ?
			"SRO_GGW_EVE_WELCOME_EUROPE" :
			id === 50003 ?
			"SRO_GGW_EVE_WEARARMOR_EUROPE" :
			id === 50013 ?
			"SRO_GGW_EVE_JOBCHOICE_EUROPE" :
			null;
		const row = {
			enabled,
			id,
			koreanLabel: columns[2] || "",
			depth,
			parentOrCount,
			contentKey,
			menuKey,
			englishContent: helpTextCatalog.entries[contentKey],
			// Never substitute translator notes (column 3) for missing English
			// content in the country-dependent native branches (667AB0).
			...(europeanKey ? { englishEuropeanContent: strictEnglishEntries[europeanKey] ?? "" } : {})
		};
		rows.push( row );
		rowsById[String( id )] = row;

		if ( id >= 50001 && id <= 50021 ) {
			eventRowsByState[String( id - 50000 )] = row;
		}
	}

	return {
		sourcePath: sourcePath,
		format: "sro-gameguidedata",
		version: 1,
		eventCategoryId: 50000,
		rows,
		rowsById,
		eventRowsByState
	};
}

async function buildMessageTipCatalog( sourcePath, helpTextCatalog, englishTextEntries ) {
	const raw = await readGameText( sourcePath );
	const rows = [];
	const rowsById = {};
	const rowsByTextKey = {};
	const unresolvedTextKeys = [];

	for ( const line of iterateTextDataLines( raw, { trim: true } ) ) {
		// Strict single-tab split preserving empty cells: the old \s+ split +
		// filter(Boolean) collapsed an empty field and mis-shaped the row. An
		// empty numeric cell parses as Number("") = 0 (the native atoi view).
		const columns = line.split( "\t" ).map( ( column ) => column.trim() );
		if ( columns.length < 7 || columns[0] !== "1" ) {
			continue;
		}

		const id = Number( columns[1] );
		const type = Number( columns[2] );
		const minLevel = Number( columns[3] );
		const maxLevel = Number( columns[4] );
		const group = Number( columns[5] );
		const textKey = columns[6] || "";
		if (
			!Number.isInteger( id ) ||
			!Number.isInteger( type ) ||
			!Number.isInteger( minLevel ) ||
			!Number.isInteger( maxLevel ) ||
			!Number.isInteger( group ) ||
			!textKey
		) {
			continue;
		}

		const text = englishTextEntries[textKey];
		if ( text === undefined ) {
			unresolvedTextKeys.push( textKey );
		}

		const row = {
			id,
			type,
			minLevel,
			maxLevel,
			group,
			textKey,
			text: text ?? ""
		};
		rows.push( row );
		rowsById[String( id )] = row;
		rowsByTextKey[textKey] = row;
	}

	return {
		sourcePath: sourcePath,
		textSourcePath: helpTextCatalog.sourcePath,
		format: "sro-messagetipdata",
		version: 1,
		language: "en",
		rows,
		rowsById,
		rowsByTextKey,
		unresolvedTextKeys
	};
}

async function buildMallNotifyData( sourcePath ) {
	const raw = await readGameText( sourcePath );
	const fields = {};

	for ( const rawLine of raw.split( /\r?\n/ ) ) {
		const parsed = parseQuotedKeyValue( rawLine );
		if ( !parsed ) {
			continue;
		}
		fields[parsed.key] = parsed.value;
	}

	return {
		sourcePath: sourcePath,
		format: "sro-mall-notify",
		version: 1,
		open: parseBooleanFlag( fields.Open, false ),
		textLineSpacing: parseInteger( fields.TextMargin, 5 ),
		textString: decodeRetailEscapes( fields.TextString ?? "" ),
		mallOpen: parseBooleanFlag( fields.Mall_Open, false ),
		mallFrontImage: fields.Mall_FrontImg ? imagePublicPath( fields.Mall_FrontImg ) : undefined,
		mallManItemString: fields.Mall_ManItemString ?? "",
		mallWomanItemString: fields.Mall_WomanItemString ?? "",
		mallSellingTime: fields.Mall_SellingTime ?? "",
		rawFields: fields
	};
}

// CIFEventInterface_LoadLayout (546B50) reads the event gate layout file
// (type 0 in OnCreate, 547750) as Key = "value" lines; an Open of 0 or a
// missing file kills the window before it is seen. The published shape is
// the one the client decodeEventInterfaceLayout accepts; the PC-room and
// winter files ride import_vsro_event_interface.py in the same shape.
export function buildEventInterfaceLayout( fields ) {
	return {
		open: parseBooleanFlag( fields.Open, true ),
		titleFont: parseInteger( fields.TitleFont, 0 ),
		titleColor: parseEventColor( fields.TitleColor ),
		titlePosition: parseEventInts( fields.TitlePosition, 2, [ 0, 0 ] ),
		title: decodeRetailEscapes( fields.TitleString ?? "" ),
		titleCode: fields.TitleStringCode ?? "",
		textFont: parseInteger( fields.TextFont, 0 ),
		textColor: parseEventColor( fields.TextColor ),
		textPosition: parseEventInts( fields.TextPosition, 2, [ 0, 0 ] ),
		textMargin: parseInteger( fields.TextMargin, 5 ),
		text: decodeRetailEscapes( fields.TextString ?? "" ),
		textCode: fields.TextStringCode ?? "",
		picBg: fields.PicBG ? imagePublicPath( fields.PicBG ) : undefined,
		picButton: fields.PicButton ? imagePublicPath( fields.PicButton ) : undefined,
		buttonRect: fields.ButtonPosition ?
			parseEventInts( fields.ButtonPosition, 4, undefined ) :
			undefined
	};
}

async function buildEventInterfaceData( sourcePath ) {
	const raw = await readGameText( sourcePath );
	const fields = {};

	for ( const rawLine of raw.split( /\r?\n/ ) ) {
		const parsed = parseQuotedKeyValue( rawLine );
		if ( !parsed ) {
			continue;
		}
		fields[parsed.key] = parsed.value;
	}

	return {
		sourcePath: sourcePath,
		format: "sro-event-interface",
		version: 1,
		layout: buildEventInterfaceLayout( fields )
	};
}

// Colors are authored "a,r,g,b" in 0..255; the client takes [r,g,b,a] 0..1.
function parseEventColor( value ) {
	if ( !value ) {
		return [ 1, 1, 1, 1 ];
	}

	const parts = value.split( "," ).map( v => parseInteger( v.trim(), 255 ) );
	if ( parts.length !== 4 ) {
		return [ 1, 1, 1, 1 ];
	}

	return [ parts[1] / 255, parts[2] / 255, parts[3] / 255, parts[0] / 255 ];
}

function parseEventInts( value, count, fallback ) {
	if ( !value ) {
		return fallback;
	}

	const parts = value.split( "," ).map( v => Number.parseInt( v.trim(), 10 ) );
	if ( parts.length !== count || parts.some( n => !Number.isFinite( n ) ) ) {
		return fallback;
	}

	return parts;
}

function parseQuotedKeyValue( rawLine ) {
	const line = stripFullLineComment( rawLine ).trim();
	const match = /^([A-Za-z0-9_]+)\s*=\s*"([^"]*)"/.exec( line );
	if ( !match ) {
		return undefined;
	}

	return {
		key: match[1],
		value: match[2]
	};
}

function parseBooleanFlag( value, fallback ) {
	if ( value === undefined || value === null || value === "" ) {
		return fallback;
	}

	return value === "1" || /^true$/i.test( value );
}

function parseInteger( value, fallback ) {
	if ( value === undefined || value === null || value === "" ) {
		return fallback;
	}

	const parsed = Number.parseInt( value, 10 );
	return Number.isFinite( parsed ) ? parsed : fallback;
}

function decodeRetailEscapes( value ) {
	return String( value ?? "" )
		.replace( /\\[nN]/g, "\n" )
		.replace( /\\[tT]/g, "\t" );
}

// Exported for probe_parser_latent_textsplit.mjs, which proves the
// record-start rule against the real splitter rather than a replica.
export function splitTextDataRecords( raw ) {
	const records = [];
	let currentRecord = "";

	for ( const line of raw.split( /\r?\n/ ) ) {
		const trimmed = line.trim();

		if ( trimmed.startsWith( "//" ) ) {
			if ( currentRecord ) {
				records.push( currentRecord );
				currentRecord = "";
			}
			continue;
		}

		// Record-start rule: a leading "<digits>\t" starts a record even when the
		// SECOND field is empty ("123\t\tX...") - the old /^\d+\t[^\t]+\t/ demanded
		// a non-empty second field, so such a line silently merged into the
		// previous record as a fake continuation, corrupting its columns. Scope:
		// this splitter serves exactly the five files fed through it (textuisystem,
		// textzonename, textdataname, texthelp, worldmap_localinfo), where
		// continuation lines never begin with "<digits>\t"; other textdata files
		// with 2-column rows (erasableskill.txt etc.) never flow through here, so
		// the relaxed rule must not be copied to their parsers.
		if ( /^\d+\t/.test( line ) ) {
			if ( currentRecord ) {
				records.push( currentRecord );
			}
			currentRecord = line;
			continue;
		}

		if ( currentRecord ) {
			currentRecord += `\n${line}`;
		}
	}

	if ( currentRecord ) {
		records.push( currentRecord );
	}

	return records;
}
