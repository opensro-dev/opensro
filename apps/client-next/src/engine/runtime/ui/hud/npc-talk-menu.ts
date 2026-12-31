/*
===========================================================================

npc-talk-menu.ts - what an NPC says and offers

The greeting and the service rows of the talk window, read from the grant's
capability word, the guild, the fortress and the job of the player, and the
page one of the NPC's services has opened. npc-talk.ts orders and lays the
rows out; npc-talk-window.ts draws them. This file keeps nothing.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { EntityState } from "@/engine/contracts/world";
import { ACADEMY_OPEN_LEVEL } from "@/engine/foundation/gameplay/academy";
import { AVATAR_MAGIC_OPTION_FUNCTION } from "@/engine/foundation/gameplay/avatar-magic-option";
import { ARENA_MANAGER_GREETING, arenaManagerPage, arenaManagerRow } from "@/engine/foundation/gameplay/battle-arena";
import { FORTRESS_GATE_PULLEY_CAPABILITY, fortressGateOperator } from "@/engine/foundation/gameplay/fortress";
import type { OfferedBlessing } from "@/engine/foundation/gameplay/fortress-blessing";
import { FORTRESS_AIDE_CAPABILITY } from "@/engine/foundation/gameplay/fortress-map";
import { fortressHireRows } from "@/engine/foundation/gameplay/fortress-production";
import { guildManagerRows, guildSoldierPrompt, guildSoldierRows } from "@/engine/foundation/gameplay/guild-manager";
import { jobGuildsOffered, jobMenuRows, noJob } from "@/engine/foundation/gameplay/job-guild";
import type { NpcConversation } from "@/engine/foundation/gameplay/npc-dialogue";
import { craftTeacher } from "@/engine/foundation/gameplay/craft-recipes";
import { attendantGreeting, attendantTalkRows } from "@/engine/foundation/gameplay/party-recall";
import { portalMenu } from "@/engine/foundation/gameplay/portal";
import { CRAFT_LESSON_OPEN } from "@/engine/foundation/ui/craft-list";
import { fortressBlessingLabel } from "@/engine/foundation/ui/fortress-copy";
import { fortressStaffFee } from "@/engine/foundation/ui/fortress-staff";
import { GACHA_FUNCTION, GACHA_OPERATOR_FUNCTION } from "@/engine/foundation/ui/gacha-window";
import {
	EVENT_EXCHANGE_FUNCTION,
	fortressShopTaxLine,
	npcChoiceColor,
	type NpcTalkInput
} from "@/engine/foundation/ui/npc-talk";
import type { HudData } from "../frame/frame-contract";

// The grant's capability bits (5D9100 and 5D8FF0 test them in turn).
const TALK = 0x2;
// A shop, or a trader in special goods.
const SHOP = 0x801;
const STORAGE = 0x4;
const RECALL = 0x40;
const TELEPORT = 0x80;
const RETURN_POINT = 0x100;
const WITHDRAW_SKILL = 0x200;
const FORTRESS_MANAGER = 0x400000;
const FORTRESS_OFFICIAL = 0x800000;
const FORTRESS_SMITH = 0x2000000;
const FORTRESS_TRAINER = 0x4000000;
const GATE_ROWS = 0x8000000;
const REVERSE_RETURN = 0x20000000;
// The hired-staff bits of the holder's staff flags (the values the employ
// question hires by): battle aide, smith, trainer. A staff row shows only
// while its bit stands (#5316).
const STAFF_AIDE = 1, STAFF_SMITH = 2, STAFF_TRAINER = 4;

type Copy = ( symbol: string ) => string;

// What the window adds to the menu before it lays the rows out.
type Placement = "state" | "layout" | "origin" | "copy" | "measure" | "draw" | "size" | "hover" | "pressed" | "top";
export type NpcTalkMenu = Omit<NpcTalkInput, Placement>;

/*
================
NpcTalkPages

The page one of the NPC's services has opened in place of its menu.
destinations is the open teleport group, "" for the gate's own list and null
while the menu shows.
================
*/
export interface NpcTalkPages {
	readonly arena: { readonly mode: number; } | null;
	readonly outcome: boolean;
	readonly noVoucher: boolean;
	readonly soldiers: boolean;
	readonly staff: boolean;
	readonly blessings: boolean;
	readonly destinations: string | null;
}

/*
================
NpcTalkView

staff is the player's standing in the fortress of this world.
================
*/
export interface NpcTalkView {
	readonly game: GameplayState;
	readonly conversation: Exclude<NpcConversation, { readonly phase: "closed"; }>;
	readonly target: EntityState | undefined;
	readonly hud: Pick<HudData, "portals" | "zones">;
	readonly pages: NpcTalkPages;
	readonly staff: {
		readonly fortress: number | undefined;
		readonly holder: boolean;
		readonly ally: boolean;
		readonly commander: boolean;
		readonly member: { readonly role?: number; } | undefined;
		readonly flags: number;
	};
	readonly blessings: readonly OfferedBlessing[];
	readonly options: { readonly fortressIntroduction: boolean; readonly guildGpHistory: boolean; };
	readonly copy: Copy;
	readonly skillName: ( blessing: OfferedBlessing ) => string;
	readonly questLevel: ( code: string ) => number | undefined;
}

/*
================
capabilityWord

75D030 clears the talk capabilities on a firing exchange answer: while its
greeting stands, the menu reads as if the word were zero.
================
*/
function capabilityWord( game: GameplayState ): number {
	return game.npcEventGreeting ? 0 : (game.targetCapabilities ?? 0);
}

/*
================
arenaRow

Port-only (#3910): the arena manager's row, while the shard runs the arena
and the grant carried the word.
================
*/
function arenaRow( game: GameplayState ) {
	if ( game.battleArenaOn !== true || game.targetArenaManager === undefined ) return null;
	return arenaManagerRow( game.targetArenaManager );
}

/*
================
outcomePrompt

5D7870's outcome page replaces the menu of the NPC that told it.
================
*/
function outcomePrompt( { game, copy }: NpcTalkView ): string {
	const reward = (game.jobOutcome?.reward ?? 0).toLocaleString( "en-US" );
	return copy( "UIIT_STT_OUTCOME_WINDOW" ).replace( "%s", game.social?.localName ?? "" ).replace( "%s", reward );
}

/*
================
talkPrompt

What the NPC says over its rows. An opened page speaks before the menu.
================
*/
function talkPrompt( view: NpcTalkView ): string {
	const { game, target, pages, copy } = view;
	if ( pages.arena ) return copy( arenaManagerPage( pages.arena.mode ).prompt );
	// Port-only (#3910): the arena manager's menu shows the npcchat greeting
	// over the mode row (the official guide's first page).
	if ( view.conversation.phase === "menu" && arenaRow( game ) ) return copy( ARENA_MANAGER_GREETING );
	if ( game.npcEventGreeting ) return copy( game.npcEventGreeting );
	// 5D9409: the event exchange replaces the greeting with its own line.
	if ( capabilityWord( game ) & EVENT_EXCHANGE_FUNCTION ) return copy( "UIIT_MSG_XMAS_EVENT_SO-OK" );
	if ( pages.noVoucher ) return copy( "SN_TALK_CH_GACHA_OPERATOR_3" );
	if ( pages.outcome ) return outcomePrompt( view );
	if ( pages.soldiers ) return guildSoldierPrompt( game.social?.guild?.flags ?? 0, copy );
	if ( pages.staff ) return copy( "UIIT_STT_FORT_MANAGER_HIRE" );
	if ( pages.blessings ) return copy( "UIIT_MSG_FORTRESS_BUFF_SELECT" );
	return target?.kind === "teleport" ? target.name : attendantGreeting( target?.codename, copy );
}

/*
================
destinationRows
================
*/
function destinationRows( { game, target, hud, pages, copy }: NpcTalkView ) {
	if ( pages.destinations === null ) return null;
	return portalMenu( hud.portals, target?.refObjId ?? 0, key => hud.zones[key] ?? copy( key ), {
		taxRate: game.targetTaxRate ?? 0,
		group: pages.destinations
	} );
}

/*
================
outcomeRows

5D7870: the outcome page offers only the collect row (0x25), and only for a
reward above zero.
================
*/
function outcomeRows( { game, copy }: NpcTalkView ) {
	if ( (game.jobOutcome?.reward ?? 0) <= 0 ) return [];
	return [ {
		id: "npc-job-collect:" + (game.job?.type ?? 0),
		label: copy( "UIIT_STT_NPC_CHATTING_HUNTERMENU_OUTCOME" )
	} ];
}

/*
================
hireRows
================
*/
function hireRows( { game, staff, copy }: NpcTalkView ) {
	return fortressHireRows( game.fortressForge ?? [], staff.fortress ).map( ( [flag, name] ) => ({
		id: "npc-fortress-hire:" + flag,
		// 5D7AD0 fills the fee line with swprintf before it joins the row.
		label: copy( "SN_FORTRESS_MANAGER_EMPLOY_" + name ) + " " + fortressStaffFee( copy ),
		disabled: !staff.commander || !!(staff.flags & flag)
	}) );
}

/*
================
openedPage

The rows of the page a service has opened; each is null while it is shut.
================
*/
function openedPage( view: NpcTalkView ): Partial<NpcTalkMenu> {
	const { pages, blessings, copy, skillName } = view;
	const soldiers = () => guildSoldierRows().map( row => ({ id: row.id, label: copy( row.symbol ) }) );
	const arena = ( mode: number ) =>
		arenaManagerPage( mode ).rows.map( row => ({ id: row.id, label: copy( row.label ) }) );
	const blessingRows = () =>
		blessings.map( row => ({
			id: "npc-fortress-bless:" + row.id,
			label: fortressBlessingLabel( skillName( row ), row )
		}) );
	return {
		portalRows: destinationRows( view ),
		guildSoldierRows: pages.outcome ? outcomeRows( view ) : pages.soldiers ? soldiers() : null,
		fortressStaffRows: pages.staff ? hireRows( view ) : null,
		fortressBlessingRows: pages.blessings ? blessingRows() : null,
		battleArenaPageRows: pages.arena ? arena( pages.arena.mode ) : null
	};
}

/*
================
taxLine

5D92B1: a talk context bound to a fortress prints its ratio.
================
*/
function taxLine( { game, copy }: NpcTalkView ): string {
	if ( !game.targetTaxFortress ) return "";
	const row = game.fortress?.fortresses.find( fortress => fortress.id === game.targetTaxFortress );
	return fortressShopTaxLine( copy( "SN_FORTRESS_SHOP_TAX" ), copy( row?.nameStrId ?? "" ), game.targetTaxRate ?? 0 );
}

/*
================
fortressServices

The holding guild's rows; its union reads the manager's too.
================
*/
function fortressServices( view: NpcTalkView, can: ( bits: number ) => boolean ): Partial<NpcTalkMenu> {
	const { game, staff, blessings, options } = view, hired = ( bit: number ) => staff.holder && !!(staff.flags & bit);
	return {
		canFortressOfficial: can( FORTRESS_OFFICIAL ),
		canFortressAide: can( FORTRESS_AIDE_CAPABILITY ) && hired( STAFF_AIDE ),
		canFortressManager: can( FORTRESS_MANAGER ) && (staff.holder || staff.ally),
		canFortressHire: can( FORTRESS_MANAGER ) && staff.holder,
		canFortressSmith: can( FORTRESS_SMITH ) && hired( STAFF_SMITH ),
		canFortressTrainer: can( FORTRESS_TRAINER ) && hired( STAFF_TRAINER ),
		// Port-only (#5341): the introduction row shows only with its
		// Experimental row on.
		fortressIntroduction: options.fortressIntroduction,
		fortressBlessing: blessings.length > 0,
		taxLine: taxLine( view ),
		// 5D7AD0 case 0x35: the pulley row belongs to the holding guild; its
		// latch rides the select grant.
		gatePulley: can( FORTRESS_GATE_PULLEY_CAPABILITY ) && staff.holder ?
			{ state: game.targetGateState ?? 0, allowed: fortressGateOperator( staff.member?.role ?? 0 ) } :
			undefined
	};
}

/*
================
guildAndJobRows

5D9100 lists the guild set ahead of the job menu.
================
*/
function guildAndJobRows( { game, options, copy }: NpcTalkView ) {
	const word = capabilityWord( game ), name = game.social?.localName ?? "";
	const guild = guildManagerRows( word, game.social?.guild, name, options.guildGpHistory );
	const jobs = jobMenuRows( jobGuildsOffered( word ), game.job ?? noJob() );
	return [
		...guild.map( row => ({ id: "npc-guild:" + row.row, label: copy( row.symbol ) }) ),
		...jobs.map( row => ({ id: row.id, label: copy( row.symbol ) }) )
	];
}

/*
================
addedRows

The rows the original's menu does not have.
================
*/
function addedRows( view: NpcTalkView, can: ( bits: number ) => boolean ): Partial<NpcTalkMenu> {
	const { game, target, copy } = view, arena = arenaRow( game ), hire = game.caravanHireNpc;
	return {
		...(hire && hire.gid === view.conversation.gid ? { caravanHireRow: hire.label } : {}),
		// Port-only, later-native (#4575): the later client's row at an NPC that
		// teaches recipes.
		craftRow: craftTeacher( game.craftRecipes ?? [], target?.codename ) ?
			{ id: CRAFT_LESSON_OPEN, label: copy( "UIIT_CTL_MK_RC_LEARN" ) } :
			null,
		// Port-only (#3529): the storage keeper also opens the market while the
		// shard runs it (server SRO_CONSIGNMENT).
		canMarket: can( STORAGE ) && game.consignment === true,
		battleArenaRow: arena && {
			id: arena.kind === "cancel" ? "npc-battle-arena-cancel" : "npc-battle-arena-mode",
			label: copy( arena.label )
		},
		// The two Forgotten World attendant codenames add their later-client rows
		// (finding claim 4); every other NPC gets none.
		attendantRows: attendantTalkRows( target?.codename, copy )
	};
}

/*
================
npcTalkMenu
================
*/
export function npcTalkMenu( view: NpcTalkView ): NpcTalkMenu {
	const { game, target, questLevel } = view, word = capabilityWord( game ), level = game.progression?.level ?? 0;
	const can = ( bits: number ) => (word & bits) !== 0;
	return {
		prompt: talkPrompt( view ),
		choiceColor: symbol => npcChoiceColor( symbol, level, questLevel ),
		branches: target?.merchantBranches,
		canTalk: can( TALK ),
		canShop: can( SHOP ),
		canStorage: can( STORAGE ),
		// 5D9100: the TC manager's +0x20 (set by any camp record) is clear and
		// the player is level 60 or more.
		canAcademyOpen: can( STORAGE ) && !game.academy?.member && level >= ACADEMY_OPEN_LEVEL,
		canRecall: can( RECALL ),
		canReturnPoint: can( RETURN_POINT ),
		canPortal: can( TELEPORT ),
		// 5D959D..5D95C2: capability 0x20000000 adds action 0x2B only on a CICNPC
		// (0xcf000c), never on a CITeleportGate.
		canReverseReturn: can( REVERSE_RETURN ) && target?.kind === "npc",
		gateRows: can( GATE_ROWS ) ? game.targetGateRows : undefined,
		canMagicOption: can( AVATAR_MAGIC_OPTION_FUNCTION ),
		canGacha: can( GACHA_FUNCTION ),
		canGachaOperator: can( GACHA_OPERATOR_FUNCTION ),
		canEventExchange: can( EVENT_EXCHANGE_FUNCTION ),
		canWithdrawSkill: can( WITHDRAW_SKILL ),
		flagWarMode: game.targetFlagWarMode ?? 0,
		jobRows: guildAndJobRows( view ),
		...fortressServices( view, can ),
		...addedRows( view, can ),
		...openedPage( view )
	};
}
