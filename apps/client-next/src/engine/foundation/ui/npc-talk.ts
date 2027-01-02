/*
===========================================================================

npc-talk.ts - the NPC talk window (CIFNpcTalk) text box and menu

Lays out the prompt, the dialogue choices or the service menu (talk, shop
branches, warehouse, recall, teleport, end) in the authored talk box, with
the native 18-pixel line pitch, 19 visible lines and its scrollbar. Pure
geometry: the conversation itself belongs to the gameplay worker.

===========================================================================
*/
import { HIRE_BOAT } from "@/engine/foundation/gameplay/boat";
import { textLines, textBoxParagraphs } from "./text-lines";
import { chatScrollbar } from "./chat-scrollbar";
import { gearExchangeCopy } from "./gear-exchange-copy";
import type { NpcConversation } from "@/engine/foundation/gameplay/npc-dialogue";
import type { AuthoredLayout } from "./authored-layout";
import type { GameplayCommand } from "@/engine/contracts/gameplay";
import type { UiControl, UiQuad, UiRect } from "@/engine/contracts/ui";
import type { MerchantBranch } from "@/engine/foundation/gameplay/merchant-branches";

/*
================
EVENT_EXCHANGE_FUNCTION

The NPC capability bit the event exchange hangs on: 5D9100 tests
capabilities & 0x40000 at 5D9409 (the prompt becomes the SO-OK line)
and at 5D96BD (row 0x15 joins the menu). Named once here because the
runtime UI and the gameplay guard both test it.
================
*/
export const EVENT_EXCHANGE_FUNCTION = 0x40000;
// The control of a dialogue row, before its choice byte.
const CHOICE_ID = "npc-choice:";
const SNOWFLAKE_CHOICE = "SN_TALK_QEV_SERVER_EVENT_QUEST_B";
const JEWEL_BOX_CHOICE = "SN_TALK_QEV_CH_EVENT_KISAENG_061220_B";
const HALLOWEEN_CHOICE = "SN_TALK_QEV_CH_EVENT_KISAENG_071030_B";

/*
================
GATE_STATE_SHUT / GATE_STATE_OPEN

The gate state word's two pulley values: bit 0 (1) destroyed, bit 1
(2) open, so the operate requests are 2 (open) and 0 (close). The
talk window latches the last requested word; only 0 and 2 offer a row.
================
*/
export const GATE_STATE_SHUT = 0;
export const GATE_STATE_OPEN = 2;

// The fortress smith's repair row (action 0x36 row 2, 5D84FA).
export const FORTRESS_SMITH_REPAIR_ROW = "npc-fortress-repair";

/*
================
fortressShopTaxLine

5D9337: SN_FORTRESS_SHOP_TAX through swprintf, the fortress's name
(7D4E70) for %s and the signed ratio for %d; %% prints one percent.
================
*/
export function fortressShopTaxLine( template: string, fortressName: string, rate: number ): string {
	return template.replace(
		/%(%|s|d)/g,
		( _, kind: string ) => kind === "%" ? "%" : kind === "s" ? fortressName : String( rate )
	);
}

/*
================
gatePulleyRow

Action 0x35's row (5D7AD0 case 0x35): the latch at 0 offers "Opens the
gate." and sends GATE_STATE_OPEN; at 2, "Closed the gate." sending
GATE_STATE_SHUT; any other word offers nothing. The row's id carries
the state its click sends. Without an operator role (fortressGateOperator)
the row is drawn 0xFFFF4A4A and disabled, so its click sends nothing.
================
*/
function gatePulleyRow(
	gate: { readonly state: number; readonly allowed: boolean; },
	copy: ( symbol: string ) => string
) {
	if ( gate.state !== GATE_STATE_SHUT && gate.state !== GATE_STATE_OPEN ) return null;
	const open = gate.state === GATE_STATE_SHUT;
	return {
		id: "npc-gate-pulley:" + (open ? GATE_STATE_OPEN : GATE_STATE_SHUT),
		label: copy( open ? "SN_FORTRESS_STRUCTURE_OPERATE_OPEN" : "SN_FORTRESS_STRUCTURE_OPERATE_CLOSE" ),
		...(gate.allowed ? {} : { disabled: true, color: [ 1, 74 / 255, 74 / 255, 1 ] as UiQuad["color"] })
	};
}

/*
================
npcChoiceColor

5D31D0: signed difference of two level bytes. Only SN_ choices consult
the quest by-code table; missing records keep the ordinary menu color.
================
*/
export function npcChoiceColor(
	symbol: string,
	level: number,
	requiredLevel: ( code: string ) => number | undefined
): UiQuad["color"] {
	const required = symbol.startsWith( "SN_" ) ? requiredLevel( symbol.slice( 3 ) ) : undefined;
	if ( required !== undefined ) {
		const delta = (level & 255) - (required & 255);
		if ( delta >= 10 ) return [ 101 / 255, 175 / 255, 162 / 255, 1 ];
		if ( delta < 0 ) return [ 1, 74 / 255, 74 / 255, 1 ];
	}
	return [ 239 / 255, 218 / 255, 164 / 255, 1 ];
}

/*
================
npcTalkCommand

What a pressed control of the talk window asks the conversation's owner.
================
*/
export function npcTalkCommand( id: string ): GameplayCommand {
	if ( id.startsWith( CHOICE_ID ) ) return { kind: "npc-choice", choice: Number( id.slice( CHOICE_ID.length ) ) };
	if ( id === "npc-talk" || id === "npc-withdraw" || id === "npc-event-exchange" ) return { kind: id };
	return { kind: "npc-close" };
}

/*
================
npcChosenRow

The text key of the dialogue row a pressed control stands for; "" for none.
================
*/
export function npcChosenRow( conversation: NpcConversation | undefined, id: string ): string {
	if ( conversation?.phase !== "ready" || !id.startsWith( CHOICE_ID ) ) return "";
	const choice = Number( id.slice( CHOICE_ID.length ) );
	return conversation.dialogue.options.find( row => row.choice === choice )?.symbol ?? "";
}

/*
================
npcDialogueCaption

Hash-bound executable literals use STT; shipped textuisystem only contains
CTL captions for these three identical actions. This is a named same-caption
compatibility mapping, not evidence that native TextManager aliases them.
================
*/
export function npcDialogueCaption( symbol: string, copy: ( symbol: string ) => string ): string {
	// Port-only (SRO_GEAR_EXCHANGE): the exchange's lines name their piece.
	const exchange = gearExchangeCopy( symbol, copy );
	if ( exchange !== null ) return exchange;
	const value = copy( symbol );
	if ( value.trim() && value !== symbol ) return value;
	switch ( symbol ) {
		case SNOWFLAKE_CHOICE:
			return "Exchange Snowflakes";
		case "SN_TALK_CTF_TROPHY_EXCHANGE":
			return "Exchange all CTF Trophies";
		case "SN_TALK_CTF_TROPHY_PROMPT":
			return "Each CTF Trophy earns one random buff scroll or, rarely, a Rudolph mount.";
		case "SN_TALK_CTF_TROPHY_GRANTED":
			return "Your CTF rewards are in your inventory.";
		case "SN_TALK_CTF_TROPHY_FULL":
			return "Make space in your inventory to exchange CTF Trophies.";
		case "SN_TALK_CTF_TROPHY_EMPTY":
			return "Bring me a CTF Trophy to receive a gift.";
		case JEWEL_BOX_CHOICE:
			return "Exchange Jewel Boxes";
		case HALLOWEEN_CHOICE:
			return "Exchange Halloween Boxes";
		case "UIIT_STT_YES":
			return copy( "UIIT_CTL_YES" );
		case "UIIT_STT_NO":
			return copy( "UIIT_CTL_NO" );
		case "UIIT_STT_CONFIRM":
			return copy( "UIIT_CTL_CONFIRM" );
		default:
			return value;
	}
}

/*
================
npcBranchLabel

Disambiguates identical branch labels (e.g. unpatched official English
"Purchase/sell/repair weapon") using regional group symbol conventions.
================
*/
export function npcBranchLabel(
	branch: MerchantBranch,
	branches: readonly MerchantBranch[],
	copy: ( symbol: string ) => string
): string {
	const label = copy( branch.labelSymbol );
	if ( branches.filter( b => copy( b.labelSymbol ) === label ).length > 1 ) {
		if ( branch.labelSymbol.includes( "_EU_" ) || branch.labelSymbol.includes( "EU_" ) ) {
			return `${label} (European)`;
		}
		if (
			branch.labelSymbol.includes( "_CH_" ) || branch.labelSymbol.includes( "CH_" ) ||
			branch.labelSymbol.includes( "_GROUP" )
		) return `${label} (Chinese)`;
	}
	return label;
}

/*
================
NpcTalkInput

One frame of the talk window: the conversation, the authored layout and
its origin, the text services, the pointer state and the NPC's service
menu. Service flags left out are off, except talk; portalRows replaces
the service menu with the teleport destinations. canReverseReturn adds the
reverse return's two destinations (5D4410, capability 0x20000000, CICNPC only at
5D95AD): the beginner guides' free return.
================
*/
export interface NpcTalkInput {
	readonly state: Exclude<NpcConversation, { phase: "closed"; }>;
	readonly layout: AuthoredLayout;
	readonly origin: readonly [number, number];
	readonly copy: ( symbol: string ) => string;
	readonly measure: ( text: string ) => number;
	readonly draw: ( text: string, rect: UiRect, clip: UiRect, color: UiQuad["color"] ) => UiQuad[];
	readonly size: ( path: string ) => readonly [number, number] | undefined;
	readonly hover: string | null;
	readonly pressed: string | null;
	readonly top: number;
	readonly canShop?: boolean;
	readonly shopLabel?: string;
	readonly branches?: readonly MerchantBranch[];
	readonly choiceColor?: ( symbol: string ) => UiQuad["color"];
	readonly canPortal?: boolean;
	readonly boatOffer?: string;
	readonly portalRows?: readonly { id: string; label: string; }[] | null;
	readonly canTalk?: boolean;
	// Port-only, not native: the caravan hire row (caravan-hire.ts), listed
	// first so hiring needs no conversation.
	readonly caravanHireRow?: string;
	readonly prompt?: string;
	readonly canRecall?: boolean;
	// canReturnPoint is row 0x10 (capability 0x100, the Bandit Den gate):
	// "Teleport to return point", 0x7495 type 1.
	readonly canReturnPoint?: boolean;
	readonly canStorage?: boolean;
	// Port-only, not native (SRO_CONSIGNMENT, #3529): the storage keeper's
	// consignment market row, after the storage row, while the Experimental
	// row is on.
	readonly canMarket?: boolean;
	// canAcademyOpen is 5D9100's row 0x2D under capability 4: a campless
	// player of level 60 or more may open an Academy.
	readonly canAcademyOpen?: boolean;
	// canMagicOption is the smith's row 0x2F (capability 0x80000000).
	readonly canMagicOption?: boolean;
	// canGacha is row 0x27 (5D9737, mask 0x10000): the Magic Pang machine's game row.
	readonly canGacha?: boolean;
	// canGachaOperator is row 0x28 (5D9750, mask 0x20000): Gori's voucher exchange.
	readonly canGachaOperator?: boolean;
	// canEventExchange is row 0x15 (5D9100 tests capability 0x40000 at
	// 5D96BD and appends it at 5D96CF, right before row 0x16): the
	// Christmas socks-for-a-gift exchange row (5D6A50 case 0x15).
	readonly canEventExchange?: boolean;
	// canWithdrawSkill is row 0x16 (5D9100, capability 0x200): the
	// herbalist's skill-withdrawal row; the click sends mask 0x200.
	readonly canWithdrawSkill?: boolean;
	readonly canReverseReturn?: boolean;
	// gateRows are a quest exit gate's rows (capability 0x8000000):
	// 5D9100 appends them after every service row, each action 0x2A.
	readonly gateRows?: readonly import("@/engine/contracts/gameplay").GateRow[];
	// 5D8FF0 0x800000: the fortress official's application row.
	readonly canFortressOfficial?: boolean;
	// 5D8FF0 0x1000000, 5D7AD0 action 0x32: the battle aide's structure row,
	// only for the holding guild while the aide is hired (#5316).
	readonly canFortressAide?: boolean;
	// 5D7AD0 action 0x33: the manager's rows, only for the holding guild and
	// its allies (canFortressManager); canFortressHire is the holder alone.
	readonly canFortressManager?: boolean;
	// Port-only (#5341): the manager's introduction row joins the list
	// only while the player's Fortress introduction row is on.
	readonly fortressIntroduction?: boolean;
	readonly guildSoldierRows?: readonly { id: string; label: string; }[] | null;
	readonly fortressStaffRows?: readonly { id: string; label: string; disabled?: boolean; }[] | null;
	// The fortress's blessings while the manager's blessing row is open, and
	// whether that row shows at all (later-native, #4980).
	readonly fortressBlessingRows?: readonly { id: string; label: string; }[] | null;
	readonly fortressBlessing?: boolean;
	readonly canFortressHire?: boolean;
	// 5D8C86: the fortress smith's (0x2000000) and trainer's (0x4000000)
	// production rows, only for the holding guild while that staff
	// member is hired (#5316).
	readonly canFortressSmith?: boolean;
	readonly canFortressTrainer?: boolean;
	// 5D9337: the SN_FORTRESS_SHOP_TAX line of an NPC bound to a fortress,
	// already formatted (fortressShopTaxLine); empty for any other NPC.
	readonly taxLine?: string;
	// gatePulley is the gate pulley's operate row (5D7AD0 case 0x35,
	// capability 0x40000000): present only for the holding guild, with
	// the window's requested-state latch and the role 1/2/4 test.
	readonly gatePulley?: { readonly state: number; readonly allowed: boolean; };
	// jobRows are the job guild rows (job-guild.ts jobMenuRows).
	readonly jobRows?: readonly { readonly id: string; readonly label: string; }[];
	// flagWarMode is the grant byte the reference server writes for the registration
	// NPC: 1 offers sign-up, 2 offers cancel (5D3630, action 0x38).
	readonly flagWarMode?: number;
	// Port-only (#3910, the shard's SRO_BATTLE_ARENA): the arena manager's
	// row (the VSRO client's 6F87B0: the open mode's join row, or the
	// cancel row while registered), after the service menu.
	readonly battleArenaRow?: { readonly id: string; readonly label: string; } | null;
	// Port-only (#3910): the manager's second page (VSRO 7037DC) replaces
	// the menu with its register row; the end row still closes it.
	readonly battleArenaPageRows?: readonly { readonly id: string; readonly label: string; }[] | null;
	// Port-only, later-native (#4575): "Learn Recipe" at an NPC that teaches.
	readonly craftRow?: { readonly id: string; readonly label: string; } | null;
	// The Forgotten World attendants' rows (finding claim 4): the recall
	// pillar's UIIT_PAG_PARTY_SUMMON and the exit NPC's
	// UIIT_STT_DUNGEON_EXIT. Empty for every other NPC.
	readonly attendantRows?: readonly { readonly id: string; readonly label: string; }[] | null;
}

/*
================
npcTalkLayout

5D4A10: font 0, 18px pitch, 19 visible lines. 5D5AE0 inserts the white
prompt and one spacer; 5D60C0 adds numbered interactive rows.
================
*/
export function npcTalkLayout( input: NpcTalkInput ) {
	const state = input.state,
		layout = input.layout,
		origin = input.origin,
		hover = input.hover,
		pressed = input.pressed;
	const copy = input.copy, measure = input.measure, draw = input.draw, size = input.size, top = input.top;
	const branches = input.branches ?? [], portalRows = input.portalRows ?? null, prompt = input.prompt ?? "";
	const choiceColor = input.choiceColor ?? (() => [ 239 / 255, 218 / 255, 164 / 255, 1 ] as UiQuad["color"]);
	const box = layout.GDR_NT_TALKBOX!, scroll = layout.GDR_NPCTALK_SCROLL!;
	const bounds: UiRect = [ origin[0] + box.rect[0], origin[1] + box.rect[1], box.rect[2], box.rect[3] ];
	const rows: { text: string; id?: string; disabled?: boolean; color: UiQuad["color"]; }[] = [],
		normal: UiQuad["color"] = [ 239 / 255, 218 / 255, 164 / 255, 1 ];
	const dialogue = state.phase === "menu" ? null : state.dialogue;
	const wrap = ( value: string ) =>
		textBoxParagraphs( value ).flatMap( paragraph => textLines( paragraph, bounds[2], measure ) );
	if ( !dialogue && prompt ) {
		for ( const text of wrap( prompt ) ) rows.push( { text, color: [ 1, 1, 1, 1 ] } );
		rows.push( { text: "", color: normal } );
	}
	// 5D9100 appends the tax line after the greeting, in 0xFFD6FF7E (5D9386), then
	// one empty line, before the service rows.
	if ( !dialogue && input.taxLine ) {
		const taxColor: UiQuad["color"] = [ 0xd6 / 255, 1, 0x7e / 255, 1 ];
		for ( const text of wrap( input.taxLine ) ) rows.push( { text, color: taxColor } );
		rows.push( { text: "", color: normal } );
	}
	if ( dialogue ) {
		// 5D60C0 kind 5: the prompt formats the item's name, then its count.
		const item = dialogue.item,
			promptText = item ?
				copy( dialogue.prompt ).replace( "%s", copy( "SN_" + item.codename ) ).replace(
					"%d",
					String( item.count )
				) :
				npcDialogueCaption( dialogue.prompt, copy );
		for ( const text of wrap( promptText ) ) rows.push( { text, color: [ 1, 1, 1, 1 ] } );
		rows.push( { text: "", color: normal } );
	}
	const pulleyRow = !dialogue && input.gatePulley ? gatePulleyRow( input.gatePulley, copy ) : null;
	const options: { id: string; label: string; disabled?: boolean; color?: UiQuad["color"]; }[] = dialogue ?
		dialogue.options.map( r => ({ id: CHOICE_ID + r.choice, label: npcDialogueCaption( r.symbol, copy ) }) ) :
		[
			...(input.battleArenaPageRows ?? input.guildSoldierRows ?? input.fortressStaffRows ??
				input.fortressBlessingRows ?? portalRows ??
				[
					...(input.caravanHireRow ? [ { id: "npc-caravan-hire", label: input.caravanHireRow } ] : []),
					...((input.canTalk ?? true) ?
						[ { id: "npc-talk", label: copy( "UIIT_STT_NPC_CHATTING_WND_TALKSTART" ) } ] :
						[]),
					...(input.canShop ?
						(branches.length ?
							branches.map( branch => ({
								id: branches.length === 1 ? "shop-open" : "shop-group:" + branch.id,
								label: input.shopLabel ?? npcBranchLabel( branch, branches, copy )
							}) ) :
							[ {
								id: "shop-open",
								label: input.shopLabel ?? copy( "UIIT_STT_NPC_CHATTING_WND_SHOP" )
							} ]) :
						[]),
					...(input.canStorage ?
						[ { id: "storage-open", label: copy( "UIIT_STT_UNITY_SERVER_USE_STORAGEROOM" ) } ] :
						[]),
					// 5D9100 appends 0x2D right after the storage row (both under
					// capability 4), then 0x2E unconditionally under capability 4.
					...(input.canAcademyOpen ?
						[ { id: "npc-academy-open", label: copy( "UIIT_STT_TC_OPEN" ) } ] :
						[]),
					...(input.canStorage ?
						[ { id: "npc-academy-honor", label: copy( "UIIT_STT_TC_HONOR_RANKING" ) } ] :
						[]),
					// Port-only (#3529): after the storage keeper's native rows, so
					// they keep their order.
					...(input.canMarket ? [ { id: "market-open", label: "Consignment market" } ] : []),
					// 5D9100 lists row 0x2F after the storage rows.
					...(input.canMagicOption ?
						[ {
							id: "magic-option-open",
							label: copy( "UIIT_STT_AVATAR_MAGICOPTION_ENCHANT_MAGIC_PARAM" )
						} ] :
						[]),
					...(input.canRecall ?
						[ { id: "npc-recall-designate", label: copy( "UIIT_CTL_RECALL_POSITION" ) } ] :
						[]),
					// 5D9100 tests 0x40, then 0x100, then 0x80.
					...(input.canReturnPoint ?
						[ { id: "npc-return-point", label: copy( "UIIT_CTL_TELEPORT_TO_RESURRECT_POS" ) } ] :
						[]),
					...(input.boatOffer ?
						[ { id: "npc-portal:" + HIRE_BOAT, label: input.boatOffer } ] :
						[]),
					...(input.canPortal ?
						[ { id: "npc-portal-open", label: copy( "UIIT_CTL_TELEPORT_TARGET" ) } ] :
						[]),
					// 5D4410: action 0x2B rows 1 and 2 send 0x7495 type 5 with 2 (the
					// last recall point) or 3 (where the player died).
					...(input.canReverseReturn ?
						[ {
							id: "npc-reverse-return:2",
							label: copy( "UIIT_MSG_ITEM_USE_REVERSE_PORTAL_RETRUN_TO_LAST_RETURN" )
						}, {
							id: "npc-reverse-return:3",
							label: copy( "UIIT_MSG_ITEM_USE_REVERSE_PORTAL_RETRUN_TO_LAST_DEATH" )
						} ] :
						[]),
					...(input.jobRows ?? []),
					...(input.gateRows ?? []).map( ( row, index ) => ({
						id: "npc-gate-row:" + index,
						label: row.kind === 1 && row.symbol ?
							copy( row.symbol ) :
							row.kind === 2 ?
							copy( "UIIT_CTL_TELEPORT_FREE_RESULT" ).replace( "%s", copy( String( row.point ?? 0 ) ) ) :
							copy( "SN_TALK_COMMON_INS_WADDUNGOT" )
					}) ),
					// 5D7AD0 action 0x33 lists tax, staff and service in that order. An
					// ally's staff row is drawn 0xFFFF4A4A and 5D8930 ignores its click.
					...(input.canFortressManager ?
						[
							{ id: "npc-fortress-tax", label: copy( "SN_FORTRESS_MANAGER_TAX" ) },
							{
								id: "npc-fortress-staff",
								label: copy( "SN_FORTRESS_MANAGER_NPC" ),
								...(input.canFortressHire ?
									{} :
									{ disabled: true, color: [ 1, 74 / 255, 74 / 255, 1 ] })
							},
							{ id: "npc-fortress-schedule", label: copy( "SN_FORTRESS_MANAGER_SERVICE" ) },
							// Later-native (#4980): the later window's fourth row.
							...(input.fortressBlessing ?
								[ { id: "npc-fortress-blessing", label: copy( "UIIT_STT_FORTRESS_BUFF" ) } ] :
								[]),
							// Port-only (#5880): the cave row under the same
							// manager grant; the stock window lists three.
							{ id: "npc-fortress-dungeon", label: copy( "UIIT_PORT_FORTRESS_DUNGEON" ) },
							// Port-only (#5341): the introduction row under
							// the same grant, behind its Experimental row.
							...(input.fortressIntroduction ?
								[ { id: "npc-fortress-intro", label: copy( "UIIT_PORT_FORTRESS_INTRO" ) } ] :
								[])
						] :
						[]),
					// 5D7AD0 action 0x34: the official's one row.
					...(input.canFortressOfficial ?
						[ { id: "npc-fortress-war", label: copy( "SN_FORTRESS_OFFICIAL_WARAPPLY" ) } ] :
						[]),
					// 5D8FF0 lists the aide's action 0x32 after the official's 0x34.
					...(input.canFortressAide ?
						[ { id: "npc-fortress-structure", label: copy( "SN_FORTRESS_BATTLEAIDE_STRUCTURE" ) } ] :
						[]),
					// 5D8439/5D84FA: action 0x36 row 1 produces, row 2 repairs
					// everything like the shop's Repair All (5D8C6F).
					...(input.canFortressSmith ?
						[
							{ id: "npc-fortress-production:smith", label: copy( "SN_FORTRESS_SMITH_PRODUCT" ) },
							{ id: FORTRESS_SMITH_REPAIR_ROW, label: copy( "SN_FORTRESS_SMITH_REPAIR" ) }
						] :
						[]),
					...(input.canFortressTrainer ?
						[ { id: "npc-fortress-production:trainer", label: copy( "UIIT_STT_FORT_ETC_TRAINING" ) } ] :
						[]),
					// 5D7AD0 appends the pulley's action 0x35 after the
					// trainer's 0x37 in the fortress cluster.
					...(pulleyRow ? [ pulleyRow ] : []),
					// 5D96BD appends row 0x15 under capability 0x40000,
					// immediately before the 0x200 test at 5D96D6.
					...(input.canEventExchange ?
						[ { id: "npc-event-exchange", label: copy( "UIIT_MSG_XMAS_EVENT_CHANGE" ) } ] :
						[]),
					// 5D9100 appends row 0x16 after the job rows, before 0x27.
					...(input.canWithdrawSkill ?
						[ { id: "npc-withdraw", label: copy( "UIIT_MSG_CIRCULATION_WITHDRAW_SKILL" ) } ] :
						[]),
					// 5D9100 adds row 0x27 after the fortress rows; 5D6E92 labels it.
					...(input.canGacha ?
						[ { id: "gacha-open", label: copy( "SN_TALK_CH_GACHA_MACHINE_2" ) } ] :
						[]),
					// 5D9750 adds row 0x28 straight after row 0x27.
					...(input.canGachaOperator ?
						[ { id: "gacha-exchange", label: copy( "SN_TALK_CH_GACHA_OPERATOR_2" ) } ] :
						[]),
					// 5D3630 appends the flag-war row after the service menu.
					...(input.flagWarMode === 1 ?
						[ { id: "npc-flagwar", label: copy( "UIIT_MSG_FLAGWAR_GAME_JOIN_REQ" ) } ] :
						input.flagWarMode === 2 ?
						[ { id: "npc-flagwar", label: copy( "UIIT_MSG_FLAGWAR_GAME_JOIN_REQ_CANCEL" ) } ] :
						[]),
					...(input.battleArenaRow ? [ input.battleArenaRow ] : []),
					...(input.craftRow ? [ input.craftRow ] : []),
					...(input.attendantRows ?? [])
				]),
			{ id: "npc-talkend", label: copy( "UIIT_STT_NPC_CHATTING_WND_TALKEND" ) }
		];
	options.forEach( ( option, i ) => {
		const color = option.color ?? (option.disabled ?
			[ 180 / 255, 180 / 255, 180 / 255, 1 ] as const :
			dialogue ?
			choiceColor( dialogue.options[i]!.symbol ) :
			normal);
		for ( const text of wrap( `${i + 1}. ${option.label}` ) ) {
			rows.push( { text, id: option.id, disabled: option.disabled, color } );
		}
	} );
	if ( rows.length > 1024 ) throw Error( "NPC text row capacity" );
	const range = Math.max( 0, rows.length - 19 ),
		offset = Math.max( 0, Math.min( range, Math.round( top ) ) ),
		quads: UiQuad[] = [],
		controls: UiControl[] = [];
	const busy = state.phase === "waiting" || state.phase === "uncertain";
	rows.slice( offset, offset + 19 ).forEach( ( row, i ) => {
		const rect: UiRect = [ bounds[0], bounds[1] + i * 18, bounds[2], 18 ],
			disabled = !!row.disabled || busy && row.id !== "npc-talkend";
		const color = row.id && (hover === row.id || pressed === row.id) && !disabled ?
			[ 1, 138 / 255, 0, 1 ] as const :
			row.color;
		quads.push( ...draw( row.text, rect, bounds, color ) );
		if ( row.id ) {
			const index = controls.findIndex( c => c.id === row.id ), previous = controls[index];
			if ( previous ) {
				controls[index] = {
					...previous,
					label: previous.label + " " + row.text,
					rect: [ previous.rect[0], previous.rect[1], previous.rect[2], rect[1] + 18 - previous.rect[1] ]
				};
			} else controls.push( { id: row.id, label: row.text, rect, kind: "button", disabled } );
		}
	} );
	// 5D4A10/5D4BA0 -> 544C10: 320 is thumb travel, not outer height.
	// Native child offsets are up=-16, thumb=0, down=travel+16.
	const r: UiRect = [ origin[0] + scroll.rect[0], origin[1] + scroll.rect[1], 16, scroll.rect[3] ];
	const bar = chatScrollbar( "npc-scroll", r, rows.length, 19, range - offset, size, bounds, hover, pressed );
	// Scroll chrome lies outside the text clip, inside the authored child window.
	const clip: UiRect = [ origin[0], origin[1], 364, 391 ];
	quads.push( ...bar.quads.map( q => ({ ...q, clip }) ) );
	controls.push( ...bar.controls );
	return { quads, controls, paths: bar.paths, bounds, range, travel: bar.travel };
}
