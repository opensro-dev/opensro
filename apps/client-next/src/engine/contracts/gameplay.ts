/*
===========================================================================

gameplay.ts - commands and immutable world gameplay publications

Simulation owns these values. UI and presentation consume snapshots and
submit intents; they never mutate inventory, learned ranks or server state.
Only skillCatalog, social and an omitted shop retain their previous values
until a full reset (foundation/gameplay/gameplay-snapshot.ts). An explicitly
undefined shop closes it; other fields belong to the newest snapshot.

===========================================================================
*/
import type { MoverPublication } from "./mover-publication";
import type { ItemFieldValues } from "./item-wire-fields";
import type { ServerMissionState } from "./server-mission";
import type { ArenaChest } from "@/engine/foundation/gameplay/arena-chest";
import type { CaravanHire, CaravanHireNpc, CaravanLead } from "@/engine/foundation/gameplay/caravan-hire";
export type { MovementAim } from "./mover-publication";

/*
================
WorldClockSeed

The receipt time anchors the native clock between server publications.
================
*/
export interface WorldClockSeed {
	readonly day: number;
	readonly hour: number;
	readonly minute: number;
	readonly receivedAtMs: number;
}
// Native 3498 / 30EA and enter-world section 3 (75C0F0 / 8673D0).
// This is the NPC-marker registry, distinct from journal minimap tracking.
/*
================
QuestMarker

Preserves the native NPC marker payload independently of journal tracking.
================
*/
export interface QuestMarker {
	readonly refId: number;
	readonly flags: number;
	readonly valueA: number;
	readonly word: number;
	readonly tail6: readonly number[];
	readonly optional?: number;
}
/*
================
QuestRecord

Authored contents and target identities are server-owned journal state.
================
*/
export interface QuestRecord {
	readonly refId: number;
	readonly u08: number;
	readonly u09: number;
	readonly flags: number;
	readonly progress?: number;
	readonly u10?: number;
	readonly contents: readonly {
		readonly tag: number;
		readonly kind: number;
		readonly description: string;
		readonly objectiveSentinel: boolean;
		readonly objectiveValues: readonly number[];
	}[];
	readonly targetIds: readonly number[];
}
/*
================
QuestProgressEvent

One sequenced before/after pair drives journal progress presentation.
================
*/
export interface QuestProgressEvent {
	readonly sequence: number;
	readonly refId: number;
	readonly before: QuestRecord["contents"][number];
	readonly after: QuestRecord["contents"][number];
}
/*
================
QuestGathering

36BD carries a quest identity and seconds. The worker receipt clock anchors
the short native collection gauge independently of journal minute timers.
================
*/
export interface QuestGathering {
	readonly refId: number;
	readonly startedAtMs: number;
	readonly durationMs: number;
}
/*
================
Pose

Coordinates remain local to the native region, with height on the Y axis.
================
*/
/*
================
SpectatorFocus

Port-only, custom (server SRO_PVP_QUEUE): a ranked duel spectator's eye,
in a pose's region terms (world-camera.ts spectatorFocus).
================
*/
export type SpectatorFocus = Pick<Pose, "regionId" | "x" | "y" | "z">;

export interface Pose {
	readonly regionId: number;
	readonly x: number;
	readonly y: number;
	readonly z: number;
	readonly angle: number;
}

/*
================
MovementPath

The worker's admitted leg. Its duration includes receipt reconciliation and
speed changes; presentation must not replace it with the nominal run speed.
Older untimed publishers retain sample-based presentation.
================
*/
export interface MovementPath {
	readonly from: Pose;
	readonly to: Pose;
	readonly walkingPath?: readonly Pose[];
	readonly durationMs?: number;
	/** Simulation clock origin of a fixed-timing displacement leg. */
	readonly startedAtMs?: number;
	/** Skill-owned travel continues when an animation exits ordinary navigation. */
	readonly displacement?: boolean;
}

/*
================
MovementTransition

Navigation owns permission to glide. A relocation generation survives
coalesced publications so a teleport cannot look like an ordinary receipt;
it moves on worker-chosen discontinuities (the reset transitions) and on a
server correction into another coordinate frame, never on a same-frame
correction, whose glide verdict rides eligible instead (#5310).
================
*/
export interface MovementTransition {
	readonly logicalDistance?: number;
	readonly relocation: number;
	readonly reason:
		| "spawn"
		| "input"
		| "correction"
		| "receipt"
		| "native"
		| "cast"
		| "displacement"
		| "death"
		| "clear";
	readonly eligible: boolean;
	readonly pathEligible?: boolean;
	readonly corridor?: { readonly from: Pose; readonly to: Pose; };
	// Ordered connected ground samples, including terrain-following heights.
	// This proves recovery behind the current pose, not future velocity.
	readonly walkingPath?: readonly Pose[];
	// An accepted receipt can replace the first publication of its click.
	// Retain the admitted walk behind its rebased anchor for presentation.
	readonly previousPath?: { readonly from: Pose; readonly to: Pose; };
	// A turn joins two walks admitted by the movement owner. The outgoing
	// start is sampled on the incoming walk, including its surface owner.
	readonly turn?: {
		readonly incoming: { readonly from: Pose; readonly to: Pose; };
		readonly outgoing: { readonly from: Pose; readonly to: Pose; };
	};
}
/*
================
ChatLine

Outgoing intent and received chat share display data, not delivery status.
================
*/
/*
================
EventCall

What an event call's link joins: the event (1 Capture the Flag, 2 the
Battle Arena, 3 Styria Clash) and its option (the arena window's mode).
================
*/
export interface EventCall {
	readonly progress?: { readonly expires: number; readonly alert: boolean; readonly invitation: number; };
	readonly observation?: { readonly invitation: number; readonly stage: number; };
	readonly registration?: number;
	readonly event: number;
	readonly option: number;
}

export interface ChatLine {
	readonly sequence?: number;
	// Epoch milliseconds when the line was said. Live 0x3667 lines carry no send
	// time, so they take this client's clock at arrival; replayed history takes
	// the server's clock from OpChatHistory.
	readonly sentAt?: number;
	readonly channel: number;
	readonly name: string;
	readonly gid?: number;
	readonly text: string;
	readonly outgoing: boolean;
	// A line from the server's replayed transcript (OpChatHistory): already
	// said before this session, so never speech over a head.
	readonly history?: boolean;
	// Port-only: the player and item a drop/plus notice names
	// (foundation/gameplay/notice-links.ts), linked in the chat log.
	readonly notice?: { readonly name?: string; readonly item?: InventoryItem; };
	// Port-only: a channel-7 line that arrived on a port-only event notice
	// channel (system-notices.ts 0x80-0x83: job kills, drops and plus
	// results, item breaks, renames). With the Event tab on, these leave
	// All; a native type-7 server notice (the restart warning) stays.
	readonly event?: boolean;
	// Port-only: a line this client raised that shows on every native chat
	// tab (the consignment market's notices, #3529; chat-layout.ts
	// chatTabShows). A native notice line never carries it.
	readonly everyTab?: boolean;
	readonly queueInvite?: boolean;
	// Port-only (SRO_EVENT_CALLS): an event's call, whose "Click here"
	// joins the event it names (chat-layout.ts, server wire/eventcall.go).
	readonly eventCall?: EventCall;
	// Port-only (SRO_CHAT_ITEM_LINKS): the items a player line links, link i
	// for the i-th marker (foundation/gameplay/chat-item-links.ts); undefined
	// where a body could not be decoded.
	readonly links?: readonly (InventoryItem | undefined)[];
}
/*
================
InventorySortContainer

Port-only, not native (SRO_INVENTORY_SORT): what a sort
rearranges. "storage" is the open warehouse, personal or guild.
================
*/
export type InventorySortContainer = "bag" | "storage" | "cos";
/*
================
StorageTakeAllDirection

Port-only, custom (SRO_STORAGE_TAKE_ALL): which way an open
warehouse's Withdraw All / Deposit All button empties it.
================
*/
export type StorageTakeAllDirection = "withdraw" | "deposit";
// Only the confirmed slots in this warehouse are candidates for a move.
export interface StoragePlan {
	readonly npc: number;
	readonly guild: boolean;
	readonly rows: readonly { readonly slot: number; readonly identity: string; readonly quantity: number; }[];
}

/*
================
PetBagAction

Port-only, not native: bulk pick-pet bag action driven one request at a
time (pet-bag-run.ts): transfer all items into the player bag, or sell
all non-sealed items to an open NPC shop.
================
*/
export type PetBagAction = "transfer" | "sell";
/*
================
GameplayCommand

Closed intent vocabulary accepted by the simulation command owner. Server
operations carry identities and choices, never client-calculated rewards.
================
*/
export type GameplayCommand =
	| { readonly kind: "dock"; readonly target?: number; }
	| { readonly kind: "darts"; readonly op: number; readonly data: number; }
	| { readonly kind: "table-voice"; readonly seat: number; readonly audio: Uint8Array; }
	| { readonly kind: "inn-service"; readonly data: number; }
	| { readonly kind: "inn-seat"; readonly seat: number; }
	| { readonly kind: "inn-walk"; readonly passage: "west" | "front" | "stairs"; }
	| { readonly kind: "boat-helm"; }
	| { readonly kind: "berserk"; }
	// A native refusal the UI raised itself (a typed guild name), shown as a notice.
	| {
		readonly kind: "local-notice";
		readonly notice: import("@/engine/foundation/gameplay/system-notices").SystemNotice;
	}
	| { readonly kind: "recall-appoint"; readonly gid: number; }
	// The flag-war talk row (5D3630 action 0x38): one 0x7753 toggle send.
	| { readonly kind: "flagwar-register"; readonly mode: number; }
	// Port-only (#3910): the Battle Arena's 0x74D3 apply (the rule
	// window's confirm) and cancel (the manager's cancel row).
	| {
		readonly kind: "battle-arena-apply";
		readonly apply: import("@/engine/foundation/gameplay/battle-arena").ArenaApply;
	}
	| { readonly kind: "battle-arena-cancel"; }
	| { readonly kind: "return-cancel"; }
	| { readonly kind: "gathering-cancel"; }
	| { readonly kind: "effect-cancel"; readonly skillId: number; readonly token: number; }
	// The character presentation's motion facts about server casts
	// (cast-motion-end.ts): drawn, or the time a cast's last clip ended.
	| {
		readonly kind: "cast-motion";
		readonly reports: readonly import("@/engine/foundation/gameplay/cast-motion-end").CastMotionReport[];
	}
	| { readonly kind: "minimap-floors"; readonly poses: readonly Pose[]; }
	| { readonly kind: "avatar-move"; readonly equip: boolean; readonly source: number; readonly destination: number; }
	// Port-only (SRO_JOB_EQUIPMENT, #4575): job gear put on from the bag or taken off into it.
	| { readonly kind: "job-gear-move"; readonly on: boolean; readonly source: number; readonly destination: number; }
	// Port-only (#3906): Magic Cube deposit / withdraw (0x706D 0x27 / 0x28).
	| {
		readonly kind: "magic-cube-push";
		readonly source: number;
		readonly cubeSlot: number;
		readonly quantity: number;
	}
	| {
		readonly kind: "magic-cube-pop";
		readonly cubeSlot: number;
		readonly destination: number;
		readonly refObjId: number;
		readonly quantity: number;
	}
	| import("@/engine/foundation/gameplay/party-matching").PartyMatchCommand
	| { readonly kind: "gm-command"; readonly line: string; }
	// Job war: teleport onto the Behemoth (0x7FC8, empty body).
	| { readonly kind: "jobwar-teleport"; }
	// The debug console's weather rows: a mode to set (mode 1 releases the
	// console hold; absent only tunes the live amount) and the amount,
	// into the worker's console weather slot (event-environment.ts).
	| { readonly kind: "debug-weather"; readonly mode?: 1 | 2 | 3; readonly amount: number; }
	| { readonly kind: "gm-catalog-ack"; }
	| { readonly kind: "whisper-block"; readonly name: string; readonly blocked: boolean; }
	| { readonly kind: "cos-name"; readonly gid: number; readonly name: string; }
	| { readonly kind: "friend-request"; readonly name: string; }
	| { readonly kind: "friend-answer"; readonly accept: boolean; }
	| { readonly kind: "friend-delete"; readonly jid: number; }
	| { readonly kind: "friend-conclusion-close"; }
	| { readonly kind: "letter-send"; readonly receiver: string; readonly body: string; }
	| {
		readonly kind: "letter-send-group";
		readonly mode: number;
		readonly names: readonly string[];
		readonly body: string;
	}
	| { readonly kind: "letter-read"; readonly id: number; }
	| { readonly kind: "letter-close"; }
	| { readonly kind: "letter-delete"; readonly id: number; }
	| { readonly kind: "letter-view"; }
	| { readonly kind: "stat-increase"; readonly stat: "str" | "int"; }
	| { readonly kind: "beginner-mark"; readonly enabled: boolean; }
	| { readonly kind: "helper-mark"; }
	| {
		readonly kind: "auto-potion-save";
		readonly settings: import("@/engine/foundation/gameplay/auto-potion").AutoPotionSettings;
	}
	// Port-only (#3907): an SRO Macro switch or save (0x7554).
	| {
		readonly kind: "macro-switch";
		readonly macro: import("@/engine/foundation/gameplay/sro-macro").MacroKind;
		readonly on: boolean;
	}
	| {
		readonly kind: "macro-save";
		readonly macro: import("@/engine/foundation/gameplay/sro-macro").MacroKind;
		readonly settings: import("@/engine/foundation/gameplay/sro-macro").MacroSettings;
	}
	| { readonly kind: "rebirth"; readonly choice: 1 | 2; }
	// An arrow key's press or release (#1574): Up walks the facing, Left and
	// Right turn it (arrow-keys.ts).
	| { readonly kind: "arrow-key"; readonly key: "up" | "left" | "right"; readonly down: boolean; }
	| {
		readonly kind: "ground-move";
		readonly query: import("./navigation").GroundPickQuery;
		// Set by the world session while a logout/restart countdown runs.
		readonly departing?: boolean;
	}
	| import("@/engine/foundation/gameplay/academy").AcademyCommand
	| import("@/engine/foundation/gameplay/travel").GateCommand
	| { readonly kind: "cos-pickup"; readonly gid: number; readonly target: number; }
	| { readonly kind: "cos-drop"; readonly gid: number; readonly slot: number; }
	| { readonly kind: "guide-event"; readonly event: number; }
	// Port-only beginner bubble (#5735): dismissing the bubble acks its bit.
	| { readonly kind: "bubble-guide-dismiss"; readonly event: number; }
	| { readonly kind: "storage-open"; readonly gid: number; }
	// The fortress official (fortress.ts): the application window's status,
	// then an application or withdrawal for one fortress.
	| { readonly kind: "fortress-war-status"; readonly gid: number; }
	| { readonly kind: "fortress-staff"; readonly gid: number; readonly fortress: number; readonly flag?: number; }
	| { readonly kind: "fortress-schedule"; readonly gid: number; readonly fortress: number; }
	// The battle aide's fortress map (fortress-map.ts): the structure list
	// 0x18 that opens it, an upgrade or construction 0x0B and a repair 0x0C.
	| {
		readonly kind: "fortress-structure";
		readonly gid: number;
		readonly fortress: number;
		readonly action: number;
		readonly zone?: number;
		readonly type?: number;
	}
	// 0x71E1 actions 0 (query), 1 (rate) and 2 (collect) from the tax window.
	| { readonly kind: "fortress-tax"; readonly gid: number; readonly fortress: number; }
	// The structure target window's delete (517CA0): dismiss 0x16 or demolish 0x17.
	| {
		readonly kind: "fortress-dismantle";
		readonly gid: number;
		readonly action: number;
		readonly fortress: number;
	}
	| { readonly kind: "fortress-tax-rate"; readonly gid: number; readonly fortress: number; readonly rate: number; }
	| { readonly kind: "fortress-tax-collect"; readonly gid: number; readonly fortress: number; readonly gold: string; }
	// 0x71E1 actions 0x19 (read) and 0x1A (write) from the manager's
	// introduction window (#5341).
	| { readonly kind: "fortress-intro-query"; readonly gid: number; readonly fortress: number; }
	| { readonly kind: "fortress-intro-set"; readonly gid: number; readonly fortress: number; readonly text: string; }
	// 0x71E1 actions 0x1D (query), 0x1E (create) and 0x1F (enter) from the
	// manager's cave window (#5880).
	| { readonly kind: "fortress-dungeon-query"; readonly gid: number; readonly fortress: number; }
	// One of the fortress's blessings, by its row (#4980).
	| {
		readonly kind: "fortress-blessing";
		readonly gid: number;
		readonly fortress: number;
		readonly blessing: number;
	}
	| { readonly kind: "fortress-dungeon-create"; readonly gid: number; readonly fortress: number; }
	| { readonly kind: "fortress-dungeon-enter"; readonly gid: number; readonly fortress: number; }
	// 0x71E1 actions 0x0D..0x14 from the smith's or trainer's production window.
	| {
		readonly kind: "fortress-production";
		// Local query correlation only; never written to the native packet.
		readonly queryId?: number;
		readonly gid: number;
		readonly fortress: number;
		readonly action: number;
		readonly reference?: number;
		readonly count?: number;
		readonly stackLimit?: number;
	}
	| {
		readonly kind: "fortress-war-apply";
		readonly gid: number;
		readonly fortress: number;
		readonly request: number;
		readonly withdraw: boolean;
	}
	// The gate pulley's operate row (npc-talk.ts): 0x71E1 action 0x15
	// with the state the clicked row carries (2 opens, 0 shuts).
	| { readonly kind: "fortress-gate"; readonly gid: number; readonly fortress: number; readonly state: number; }
	// The guild manager's warehouse row (storage-room.ts openGuild) and the
	// declined war compensation quote (guild-manager-hud.ts).
	| { readonly kind: "storage-open-guild"; readonly gid: number; }
	| { readonly kind: "compensation-dismiss"; }
	// The job guild confirmations (job-guild.ts): join, withdraw and the alias.
	| { readonly kind: "job-join"; readonly gid: number; readonly job: number; }
	| { readonly kind: "job-withdraw"; readonly gid: number; }
	| { readonly kind: "job-alias"; readonly gid: number; readonly mode: number; readonly alias: string; }
	| { readonly kind: "job-rank"; readonly gid: number; readonly job: number; readonly rank: number; }
	| { readonly kind: "job-outcome"; readonly gid: number; readonly mode: number; }
	| { readonly kind: "job-previous"; readonly gid: number; }
	| { readonly kind: "storage-close"; }
	| { readonly kind: "storage-move"; readonly move: import("@/engine/foundation/gameplay/storage-room").StorageMove; }
	| {
		readonly kind: "cos-transfer";
		readonly gid: number;
		readonly toCos: boolean;
		readonly source: number;
		// Omitted by a quick transfer: the worker picks it (cosQuickDestination).
		readonly destination?: number;
	}
	| {
		readonly kind: "cos-shop-buy";
		readonly gid: number;
		readonly tab: number;
		readonly slot: number;
		readonly quantity: number;
	}
	| { readonly kind: "cos-shop-sell"; readonly gid: number; readonly slot: number; readonly quantity: number; }
	| {
		readonly kind: "cos-inventory-move";
		readonly gid: number;
		readonly source: number;
		readonly destination: number;
		readonly quantity: number;
	}
	| { readonly kind: "cos-behavior"; readonly gid: number; readonly mode: number; }
	// Port-only wolf skill tree (op and arg of the server's tag F0 command).
	| {
		readonly kind: "cos-training";
		readonly gid: number;
		readonly operation: number;
		readonly arg: number;
		readonly target?: number;
	}
	| {
		readonly kind: "fellow-loadout";
		readonly gid: number;
		readonly operation: number;
		readonly position: number;
		readonly slot: number;
	}
	| { readonly kind: "cos-follow"; readonly gid: number; }
	| { readonly kind: "cos-cancel"; readonly gid: number; }
	| { readonly kind: "cos-clean"; readonly gid: number; }
	// The stable keeper's sale box OK (6A9E30): 0x71DC [u32 npc][u8 3].
	| { readonly kind: "cos-sell"; readonly npc: number; }
	| { readonly kind: "cos-pet-attack"; readonly gid: number; readonly pet: number; readonly alt?: boolean; }
	| { readonly kind: "cos-ride"; readonly gid: number; readonly mounted: boolean; }
	| { readonly kind: "shop-buyback"; readonly id: number; }
	// 0x746F at the open shop's smith: mode 1 repairs one slot, 2 everything.
	| { readonly kind: "shop-repair"; readonly mode: 1 | 2; readonly slot: number; }
	| import("./item-process").ItemProcessCommand
	| import("./crafting").CraftCommand
	| { readonly kind: "mall-open"; }
	| {
		readonly kind: "mall-buy";
		readonly request: import("@/engine/foundation/gameplay/item-mall-wire").MallPurchase;
	}
	| {
		readonly kind: "mall-silk-inquire";
		readonly period: number;
		readonly list: import("./item-mall").MallSilkList;
	}
	// Port-only, not native (SRO_CONSIGNMENT, #3529): one consignment market request.
	| { readonly kind: "market"; readonly request: import("./market").MarketRequest; }
	| { readonly kind: "shop-open"; readonly gid: number; }
	| { readonly kind: "shop-buy"; readonly tab: number; readonly slot: number; readonly quantity: number; }
	| { readonly kind: "shop-sell"; readonly disposal?: string; readonly slot: number; readonly quantity: number; }
	| { readonly kind: "item-drop"; readonly slot: number; }
	| { readonly kind: "gold-drop"; readonly amount: number; }
	| { readonly kind: "quickslot-set"; readonly binding: import("@/engine/foundation/gameplay/quickslots").QuickSlot; }
	| { readonly kind: "action-command"; readonly id: number; }
	| { readonly kind: "cos-attack"; readonly gid: number; }
	| import("@/engine/foundation/gameplay/social").SocialCommand
	// "/Invite to party name" (party-chat-command.ts): the world core turns
	// the name into a party-invite at the visible player of that name.
	| { readonly kind: "party-invite-named"; readonly name: string; readonly options: number; }
	// 6AD990 "/Exchange name": the world core finds the named player in view.
	| { readonly kind: "exchange-request-named"; readonly name: string; }
	| { readonly kind: "skill-train"; readonly id: number; }
	| { readonly kind: "mastery-train"; readonly id: number; }
	| { readonly kind: "quickslot-bind"; readonly slot: number; readonly skillId: number; }
	| { readonly kind: "quest-abandon"; readonly refId: number; }
	// picks: the reward window's chosen item RefObjIDs (a selection quest's
	// claim); absent for a plain kind-2 claim.
	| { readonly kind: "quest-reward"; readonly refId: number; readonly picks?: readonly number[]; }
	| {
		readonly kind: "chat";
		readonly channel: number;
		readonly text: string;
		readonly target?: string;
		// Port-only (SRO_CHAT_ITEM_LINKS): where each linked item is.
		readonly links?: readonly import("@/engine/foundation/gameplay/chat-item-links").ChatLinkRef[];
	}
	// The premium chat commands (count-job.ts); a reverse return's second
	// command carries its point.
	| {
		readonly kind: "premium-command";
		readonly command: import("@/engine/foundation/gameplay/count-job").PremiumCommand;
		readonly choice?: number;
	}
	| { readonly kind: "premium-command-cancel"; }
	// A package window button (count-job.ts rowAdmission): one row's use.
	| { readonly kind: "count-job-use"; readonly packageRefObjId: number; readonly itemRefObjId: number; }
	| { readonly kind: "mount"; readonly gid: number; }
	// world: sent by a world click (698740), which also takes an armed
	// siege manual's previews down; a window's or a macro's never does.
	| { readonly kind: "pickup"; readonly gid: number; readonly world?: boolean; }
	// The pickup shortcut: the worker chooses the item (pickup-nearest.ts).
	| { readonly kind: "pickup-nearest"; }
	// Auto Select: the worker chooses the monster (select-nearest.ts).
	| { readonly kind: "select-nearest-monster"; }
	// A click on another player: the worker decides whether it attacks
	// (player-attack.ts). Sent before the click's select.
	| { readonly kind: "player-interact"; readonly gid: number; readonly alt: boolean; }
	| { readonly kind: "cos-interact"; readonly gid: number; readonly alt: boolean; }
	// A click on a fortress structure or guard: the worker decides whether
	// it attacks (player-attack.ts siegeTargetAttack). Sent before the select.
	| { readonly kind: "siege-interact"; readonly gid: number; readonly ctrl: boolean; }
	| {
		readonly kind: "release-target";
	}
	| {
		readonly kind: "move";
		readonly destination: Pose;
	}
	// /GetPos (690C40 case 3): flip the local player's body visual state
	// (appearanceState[2], the 85EC00 byte) between 0 and 1, locally only.
	| { readonly kind: "debug-body-visual"; }
	// /showme and /hideme (690C40 cases 112/113): write the local player's
	// shown byte (CICPlayer +0xB8), locally only; no server frame either way.
	| { readonly kind: "debug-local-visible"; readonly visible: boolean; }
	| {
		readonly kind: "select";
		readonly gid: number;
		// world: as pickup's.
		readonly world?: boolean;
	}
	| {
		readonly kind: "attack";
		readonly gid: number;
	}
	| {
		readonly kind: "skill";
		readonly query?: import("./navigation").GroundPickQuery;
		readonly skillId: number;
		readonly gid?: number;
		// GetKeyState(VK_MENU) when the press executes (6FCD50): Alt admits an
		// offensive skill at a player who is not otherwise hostile.
		readonly alt?: boolean;
	}
	| {
		readonly kind: "inventory-move";
		readonly source: number;
		readonly destination: number;
		readonly quantity: number;
		// An item activation (567290, double-click) composes the same
		// equip move directly; only an equipment drop passes the
		// drop-action gate (594980) that owns the free-battle warning.
		readonly activation?: boolean;
	}
	// Port-only, not native (SRO_INVENTORY_SORT): sort the bag,
	// the open warehouse (personal or guild) or a companion's bag with
	// ordinary moves, one at a time (inventory-sort-run.ts). gid names the
	// companion.
	| { readonly kind: "inventory-sort"; readonly container: InventorySortContainer; readonly gid?: number; }
	// Port-only, custom (SRO_STORAGE_TAKE_ALL): empty an open warehouse
	// into the bag or the bag into it with ordinary moves, one at a time
	// (storage-take-all-run.ts).
	| {
		readonly kind: "storage-take-all";
		readonly direction: StorageTakeAllDirection;
		readonly plan: StoragePlan | null;
	}
	// Port-only, not native: bulk pick-pet transfer to player bag or auto-sell
	// of non-sealed items to an open NPC shop (pet-bag-run.ts).
	| { readonly kind: "pet-bag-action"; readonly action: PetBagAction; readonly gid: number; }
	| {
		readonly kind: "item-use";
		readonly slot: number;
		readonly companionGid?: number;
		readonly revivalSlot?: number;
		readonly fellowEvolutionChoice?: number;
		readonly summonerSlot?: number;
		// The skin change window's choice (CIFChangePlayerModel_OnConfirm).
		readonly skin?: import("@/engine/foundation/gameplay/skin-change").SkinChoice;
		readonly targetSlot?: number;
		// The Global Chatting window's line (CIFGlobalChatItem_OnSend 6D1EE0).
		readonly message?: string;
		// Port-only (SRO_CHAT_ITEM_LINKS): the line's item links.
		readonly links?: readonly import("@/engine/foundation/gameplay/chat-item-links").ChatLinkRef[];
		// The reverse return scroll's point (6971B0 message box 0x1E).
		readonly reverseChoice?: number;
		// The port-only map choice's point id (reverse-return-map.ts).
		readonly reverseMapPoint?: number;
		// The party member a party move names, by gid (reverse-user-point.ts).
		readonly reversePartyGid?: number;
		// The name-change scroll's new name (#1689, port-only): the entry
		// window's text, carried raw in the use tail.
		readonly renameName?: string;
		// The crest delete's confirmed use (#2282): the confirm box
		// (0x16/0x19) already asked, so the use goes out as composed.
		readonly crestDelete?: boolean;
		// The v1.188 Collection Book's confirmed use (#4898): the confirm box
		// (UIIT_MSG_COLLECTION_WINDOW_RECORD_CONFIRM) already asked, so the
		// ordinary use goes out and registers the talisman.
		readonly collectionBook?: boolean;
		// The weapon switch box's kind (port-only, weapon-switch.ts): the
		// target weapon's new fourth TypeID; targetSlot names the weapon.
		readonly weaponKind?: number;
		// A siege manual's local judgement (siege-manual.ts), made where the
		// fortress map catalog lives: a refusal, or the previews to stand.
		readonly siegePlan?: import("@/engine/foundation/gameplay/siege-manual").SiegeManualPlan;
		// A fortress tablet's or guard scroll's local judgement
		// (siege-tablet.ts), made where the fortress state and guild live:
		// a refusal, or the fortress and Range the ground pick sends under.
		readonly siegeArm?: import("@/engine/foundation/gameplay/siege-tablet").SiegeGroundPlan;
	}
	// Port-only, not native: cancel a Magic POP summon flower's placement
	// mode (right-click, Escape, or the slot changing or emptying).
	| { readonly kind: "summon-flower-cancel"; }
	| {
		readonly kind: "crest-register";
		readonly slot: number;
		readonly crestKind: import("@/engine/foundation/gameplay/crest-register").CrestRegisterKind;
		// The picked image's raw bytes (owner's 2026-11-07 contract,
		// #2282): the worker base64s them onto the crest upload lane;
		// the server alone judges and re-encodes them.
		readonly image: Uint8Array;
	}
	| {
		readonly kind: "navigation";
		readonly requestId?: number;
		readonly regionId: number;
		readonly bundle: unknown;
	}
	| { readonly kind: "auto-potion-input"; readonly blocked: boolean; }
	| { readonly kind: "cos-select"; readonly gid: number; }
	| { readonly kind: "npc-talk"; }
	| { readonly kind: "arena-dismiss"; }
	// Port-only caravan hire window (caravan-hire.ts): refresh, hire or lead, and close.
	| {
		readonly kind: "caravan-hire";
		readonly operation: 0 | 1 | 2 | 3;
		readonly stars: number;
		readonly name: string;
	}
	| { readonly kind: "caravan-hire-close"; }
	// Port-only attendance calendar request (#3255, attendance.ts): operation
	// 0 checks in today, 1 claims a continuity tier, 2 an accumulation tier.
	| { readonly kind: "attendance"; readonly operation: 0 | 1 | 2; readonly tier: number; }
	// Port-only Unique History ask (#4961, unique-history.ts): the window
	// opened; the worker sends 0x7FDA and the answer is the latest kills.
	| { readonly kind: "unique-history"; }
	// Port-only Temple area Point ask (#5994, temple-reputation.ts): the
	// window opened; the worker sends 0x74DF {1} and 0xB4DF answers.
	| { readonly kind: "temple-reputation-request"; }
	// Port-only Dynamic Ranking ask (#4960, dynamic-ranking.ts): the
	// window opened, picked a board, or is re-asking while open; the
	// worker sends 0x7FDC and the answer is that board's top fifty.
	| { readonly kind: "dynamic-ranking"; readonly board: import("./dynamic-ranking").DynamicRankingBoard; }
	// Port-only, custom (SRO_PVP_QUEUE, pvp-duel.ts): the ranked duel's
	// asks on 0x7FE1 - join a mode's queue, leave it, ask the status
	// (and so whether the shard runs the queue), or one board page.
	| { readonly kind: "pvp-duel-join"; readonly mode: import("./pvp-duel").PvpDuelMode; }
	// Port-only, custom (SRO_EVENT_CALLS, foundation/gameplay/event-calls.ts):
	// an event call's "Click here" joins its event (0x7FE2).
	| ({ readonly kind: "event-join"; } & EventCall)
	| { readonly kind: "pvp-duel-leave"; }
	| { readonly kind: "pvp-duel-status"; }
	| {
		readonly kind: "pvp-duel-board";
		readonly mode: import("./pvp-duel").PvpDuelMode;
		readonly page: number;
	}
	// The spectators' asks: one page of the running matches, watch one,
	// stop watching.
	| { readonly kind: "pvp-duel-matches"; readonly page: number; }
	| { readonly kind: "pvp-duel-watch"; readonly id: number; }
	| { readonly kind: "pvp-duel-unwatch"; }
	// A fighter gives the running match up.
	| { readonly kind: "pvp-duel-surrender"; }
	| { readonly kind: "pvp-duel-ready"; }
	// The Title window's ask (#3502, title-window.ts): the window
	// opened; the worker sends 0x7FDB and the answer is the owned set.
	| { readonly kind: "title-window"; }
	// The Title window's choice (#3502): wear this owned title id
	// (0x7FDD), 0 to untitle; the wearer's own 0x3FC3 echo answers.
	| { readonly kind: "title-choose"; readonly id: number; }
	// The Achievement page's ask (#6176, achievement-window.ts): the tab
	// opened; the worker sends 0x7FE0 and the answer is every achievement.
	| { readonly kind: "achievement-window"; }
	| { readonly kind: "arena-decision"; readonly operation: 0 | 1 | 2 | 5; readonly id: string; }
	| {
		readonly kind: "arena-decision";
		readonly operation: 4;
		readonly id: string;
		readonly source: number;
		readonly destination: number;
	}
	| { readonly kind: "npc-withdraw"; }
	| { readonly kind: "npc-event-exchange"; }
	| { readonly kind: "npc-choice"; readonly choice: number; }
	| { readonly kind: "npc-close"; }
	// The Forgotten World attendants (party-recall.ts): the exit row's
	// 0x751D, the recall roster's 0x7519, a row's 0x751B and the member's
	// 0x751C answer.
	| { readonly kind: "temple-exit"; readonly gid: number; }
	| { readonly kind: "party-recall-roster"; readonly gid: number; }
	| { readonly kind: "party-recall-pick"; readonly gid: number; }
	| { readonly kind: "party-recall-answer"; readonly accept: boolean; }
	// The member's Guild Recall Agreement window: 0x7178 (guild-recall.ts).
	| { readonly kind: "guild-recall-answer"; readonly accept: boolean; }
	| import("@/engine/foundation/gameplay/withdrawal").WithdrawalCommand
	| import("@/engine/foundation/gameplay/exchange").ExchangeCommand
	| import("@/engine/foundation/gameplay/stall").StallCommand;
/*
================
InventoryItem

An authoritative slot publication includes its reference and instance data.
Moving a UI icon does not change this record before a server receipt.
================
*/
/*
================
ItemSocket

Port-only (#3911): one made socket. Stone is the socket stone's item id, 0
while it is empty; the last three are the shard's listing of that stone.
================
*/
export interface ItemSocket {
	readonly index: number;
	readonly stone: number;
	readonly level: number;
	readonly name?: string;
	readonly icon?: string;
	readonly skill?: number;
}

export interface InventoryItem {
	// Local identity of a presented bag row while socket alchemy is enabled.
	readonly socketRevision?: number;
	readonly binding?: "character" | "account" | "foreign" | "resale";
	// A foreign Magic POP prize that the current character may claim once.
	readonly prizeClaim?: number;
	readonly tooltip?: import("@/engine/foundation/gameplay/item-tooltip-reference").ItemTooltipReference;
	readonly magicReferences?:
		readonly import("@/engine/foundation/gameplay/item-tooltip-reference").ItemMagicReference[];
	readonly icon?: string;
	readonly slotState?: number;
	readonly durationMs?: string;
	readonly label?: string;
	readonly summon?: {
		readonly state: number;
		readonly gid?: number;
		readonly refObjId?: number;
		readonly name?: string;
		readonly remainingSeconds?: number;
		readonly rentals: readonly {
			readonly kind: 0 | 5;
			readonly id: number;
			readonly seconds: number;
			readonly tag?: number;
			readonly flag?: number;
		}[];
	};
	readonly transformRefObjId?: number;
	// A rented row's deletion deadline in unix milliseconds (native
	// _RentItemInfo PeriodEndTime, #4240); absent on every other row.
	// The tooltip's Time Remains counts down from it.
	readonly rentExpiresUnixMs?: number;
	// Port-only (#3911): the made sockets; absent on an item without one.
	readonly sockets?: readonly ItemSocket[];
	// A Magic Pop result card's recorded prize (3.3.14.2, params key 0 =
	// RefObjID, key 1 = quantity), resolved for its tooltip line. Only
	// while the server publishes the v1.696 pool (gachaPool); absent on
	// every other row and on the v1.150 machine.
	readonly gachaPrize?: { readonly name: string; readonly quantity: number; };
	readonly name?: string;
	// The reference's codename, as the server's reference rows name it;
	// the port-only scrolls that are build-staged items (their RefObjID is
	// the build's) are known by it (weapon-switch.ts, race-switch.ts).
	readonly codename?: string;
	// The reference row's authored itemdata fields (the same record
	// the tooltip reference carries), so activation rules can read
	// them - the mall-use gate reads canUse (token 24).
	readonly nativeFields?: ItemFieldValues;
	// Port-only (#3906): a Magic Cube's linked elixir rows. Absent on
	// every other item. Quantity on the cube itself is StoredItemCount
	// (not the bag stack); merchant sale uses merchantSaleQuantity.
	readonly linkedStorage?: {
		readonly capacity: number;
		readonly rows: readonly InventoryItem[];
	};
	readonly slot: number;
	readonly refObjId: number;
	readonly typeFlags: number;
	readonly quantity: number;
	readonly plus: number;
	readonly durability: number;
	readonly variance: string;
	readonly magic: readonly string[];
}
/*
================
CastImpact

Result stages retain native ordering so delayed presentation cannot repeat
damage or move a later impact ahead of an earlier stage.
================
*/
export interface CastImpact {
	/** Absolute result-stage index; absent on legacy single-batch fixtures. */
	readonly stage?: number;
	readonly type?: number;
	readonly displacement?: Omit<Pose, "angle">;
	readonly auxiliary?: readonly [number, number];
	readonly damage: number;
	readonly fatal: boolean;
	readonly flags: number;
	readonly secondaryAmount: number;
}
/*
================
CastTargetResult

Each target owns its ordered impacts within a cast result.
================
*/
export interface CastTargetResult {
	readonly target: number;
	readonly impacts: readonly CastImpact[];
}
/*
================
CastDisplacement

The cast token correlates a forced displacement with its visual action.
================
*/
export interface CastDisplacement {
	readonly gid: number;
	readonly token: number;
	readonly kind: 2 | 4 | 5 | 8;
	readonly destination: Omit<Pose, "angle">;
	// The caster's own motion (its travel, its landing correction, or an
	// impact it struck onto itself): the one displacement the main-thread
	// mover steps (#1569). A knockback struck onto another entity - or
	// onto the player by someone else - never carries it.
	readonly self?: boolean;
}
/*
================
CastState

Keeps cast identity, timing and results together across incremental packets.
================
*/
export interface CastState {
	/** 7756D0/8D9940 capture this before the trap is despawned. */
	readonly effectPosition?: Pose;
	readonly resultStageCount?: number;
	/** A parsed temporary instance: results only, never a cast animation. */
	readonly resultOnly?: boolean;
	readonly discardPendingResults?: boolean;
	readonly cancellationDeferred?: boolean;
	readonly cancellationRequestedAtMs?: number;
	readonly cancelledAtMs?: number;
	// The client prediction this server cast took over (cast-prediction.ts):
	// the presentation keeps that prediction's running action.
	readonly predictedToken?: number;
	readonly results?: readonly CastTargetResult[];
	readonly shotAtMs?: number;
	readonly receivedAtMs?: number;
	// When the last linked stage (or WAIT release) joined this deco: the
	// undrawn motion bound counts from it (cast-motion-end.ts).
	readonly continuedAtMs?: number;
	readonly impacts?: readonly CastImpact[];
	readonly token: number;
	readonly caster: number;
	readonly skill: number;
	readonly target: number;
	readonly damage: number;
	readonly fatal: boolean;
}
/*
================
CosRecord

The server owns companion life, equipment and inventory state.
================
*/
export interface CosRecord {
	readonly inventory?: readonly InventoryItem[];
	readonly gid: number;
	readonly refObjId: number;
	readonly band: number;
	readonly hp: number;
	readonly mp: number;
	readonly status: number;
	readonly dead: boolean;
	readonly experience?: readonly [number, number];
	readonly level?: number;
	readonly satiety?: number;
	readonly commandMode?: number;
	// The GID the owner last ordered this attack pet onto (0x769E tag 2; #4222).
	readonly assistTarget?: number;
	readonly name?: string;
	readonly inventorySlot?: number;
}
/*
================
PetTrainingSkill

One pet skill as the server reports it (port-only 0x3FB1; pet-training.ts).
value and nextValue are its effect now (at the effective level, with
"+skills" blues) and at the next learned level.
================
*/
export interface PetTrainingSkill {
	readonly id: number;
	readonly level: number;
	readonly effectiveLevel: number;
	// The pet level the next skill level needs; 0 at the maximum.
	readonly nextPetLevel: number;
	readonly action: boolean;
	// The owner used it: the pet performs it on its next attack.
	readonly queued: boolean;
	readonly learnable: boolean;
	readonly live: boolean;
	readonly slotted: boolean;
	readonly value: number;
	readonly nextValue: number;
}
/*
================
PetTrainingRow

An active row's shared cooldown: milliseconds left on a timer, or events
left on a counter of kind ("Attacks", "Hits taken", "Kills", "Spells").
================
*/
export interface PetTrainingRow {
	readonly durationMs?: number;
	readonly timerMs: number;
	readonly left: number;
	readonly kind: string;
}
/*
================
PetTraining

An attack pet's skill tree and worn gear (collar, harness, charm; null is
an empty slot), from the latest server state.
================
*/
export interface PetTraining {
	readonly howl?: {
		readonly gid: number;
		readonly book: number;
		readonly speedPercent: number;
		readonly expiresAtMs: number;
	};
	readonly guidance?: {
		readonly gid: number;
		readonly book: number;
		readonly stacks: number;
		readonly hitPercent: number;
	};
	readonly tailwind?: {
		readonly gid: number;
		readonly book: number;
		readonly stacks: number;
		readonly speedPercent: number;
	};
	readonly counters?: {
		readonly attacks: number;
		readonly wolfExecute?: number;
		readonly ownerExecute?: number;
		readonly wolfBlood?: number;
		readonly ownerBlood?: number;
		readonly hunt?: number;
		readonly huntTarget?: number;
		readonly penguinResonance?: number;
		readonly ownerResonance?: number;
		readonly hourglass?: number;
		readonly bearHits: number;
		readonly ownerHits: number;
		readonly resolve: number;
	};
	readonly stats?: {
		readonly maxHp: number;
		readonly magicPercent: number;
		readonly magicDefensePercent: number;
		readonly magicPrimary: boolean;
		readonly gearStats?: readonly number[];
		readonly cooldownPercent?: number;
	};
	readonly gid: number;
	readonly points: number;
	readonly attackPercent: number;
	readonly defensePercent: number;
	readonly rows: readonly PetTrainingRow[];
	readonly slotted: readonly number[];
	readonly skills: readonly PetTrainingSkill[];
	readonly gear: readonly (InventoryItem | null)[];
	readonly receivedAtMs: number;
}
/*
================
SelectionDecal

Ground intent and entity selection have separate presentation lifetimes.
================
*/
export type SelectionDecal = { readonly kind: "ground"; readonly pose: Pose; } | {
	readonly kind: "target";
	readonly gid: number;
	readonly slot: 1 | 2 | 3;
};
/*
================
GameplayState

The simulation's immutable publication boundary. Revision changes expose
committed state to consumers without sharing mutable owner collections.
================
*/
/*
================
BetaMapPlayer

One row of the beta world map roster (port-only 0x3FB0; beta-map.ts).
================
*/
export interface BetaMapPlayer {
	readonly gid: number;
	readonly regionId: number;
	readonly x: number;
	readonly z: number;
	readonly name: string;
}
/*
================
GameplayState

Worker publications may omit unchanged catalog, social and shop values.
Presentation owns the derived skillIndex; it never travels back to simulation.
================
*/
/*
================
PetRecipientBuffs

Port-only public buff metadata, separate from the owner-only training profile.
================
*/
export interface PetRecipientBuffs {
	readonly gid: number;
	readonly tailwind?: PetTraining["tailwind"];
	readonly guidance?: PetTraining["guidance"];
	readonly howl?: PetTraining["howl"];
}
export type WaitressKey = [number, number, number, number, number];
export type ServiceState = {
	Now: number;
	Idle: number;
	Position: number;
	received: number;
	Trip: null | {
		Stage: "call" | "menu" | "pickup" | "return" | "pay" | "served" | "failed" | "leave";
		Start: number;
		Due: number;
		GID: number;
		Seat: number;
		Slot: number;
		Keys: WaitressKey[];
	};
};
/*
================
CastPredictionOutcomes

Session totals include direct presses. The queued counts are a subset.
For adopted queued casts only, sum the start-to-answer interval and
the estimated one-way delay at prediction time, in milliseconds.
================
*/
export interface CastPredictionOutcomes {
	readonly adopted: number;
	readonly missed: number;
	readonly queuedAdopted: number;
	readonly queuedMissed: number;
	readonly queuedLeadMs: number;
	readonly queuedOneWayMs: number;
}

export interface GameplayState extends MoverPublication {
	readonly petRecipientBuffs?: readonly PetRecipientBuffs[];
	readonly itemMall?: import("./item-mall").MallState;
	readonly itemMallSilkHistory?: import("./item-mall").MallSilkHistoryState;
	// Port-only, not native (SRO_CONSIGNMENT, #3529): the consignment market's view.
	readonly market?: import("./market").MarketState;
	readonly betaPlayers?: readonly BetaMapPlayer[];
	// Job war (port-only, not native): the caravan Behemoth's map position.
	readonly jobWar?: readonly BetaMapPlayer[];
	// Port-only (#2958): the 5-star caravan transport gids (caravan-stars.ts).
	readonly caravanStars?: readonly number[];
	// Port-only (#3358): the shown Contributor character names
	// (contributor-titles.ts), under SRO_CONTRIBUTOR_TITLES.
	readonly contributorTitles?: readonly string[];
	// Port-only (staff-roster.ts): the staff roster and this character's
	// capability bits; absent or empty on a shard without staff.
	readonly staffRoster?: readonly import("@/engine/foundation/gameplay/staff-roster").StaffRosterEntry[];
	readonly staffCapabilities?: number;
	// Port-only damage ranking of the latest unique kill (unique-rank.ts).
	readonly uniqueDamageRank?: import("./unique-rank").UniqueDamageRank | null;
	// Port-only job honor board and own standing (job-honor.ts), under SRO_JOB_HONOR.
	readonly jobHonor?: import("./job-honor").JobHonorFeed | null;
	// Port-only (#5994): the Egypt temple area-point feed (temple-reputation.ts),
	// answered on the Temple area Point window's ask under SRO_PHARAOH_TEMPLE.
	readonly templeReputation?: import("./temple-reputation").TempleReputationFeed | null;
	// Port-only (#3255): the attendance month and its reward tiers
	// (attendance.ts), under SRO_ATTENDANCE.
	readonly attendance?: import("./attendance").AttendanceFeed | null;
	// Port-only (#3648): the Styria Clash standing (styria.ts) and its
	// latched result, under SRO_STYRIA_CLASH.
	readonly styria?: import("./styria").StyriaFeed | null;
	readonly styriaResult?: import("./styria").StyriaFeed | null;
	// Port-only (#3910): the Battle Arena feed (battle-arena.ts), null
	// while the Experimental row is off.
	readonly battleArena?: import("./battle-arena").BattleArenaFeed | null;
	// The v1.188 Collection Book (#4898): the character's registered slots,
	// published as the port's own snapshot (0x3FD4) at enter-world and after
	// each registration. Absent means the shard does not run the book
	// (SRO_CAP110_TEMPLE off), and no window is offered.
	readonly collectionBook?: import("./collection-book").CollectionBookFeed;
	// Port-only (#3530): the tier titles' roster (job-honor-tiers.ts) -
	// the held tier (1 Silver, 2 Gold, 3 King) by character name, under
	// SRO_JOB_HONOR.
	readonly jobHonorTiers?: ReadonlyMap<string, number>;
	readonly uniqueStatus?: import("./unique-status").UniqueStatusFeed | null;
	// Port-only (#4961): the Unique History answer (unique-history.ts),
	// under SRO_UNIQUE_HISTORY.
	readonly uniqueHistory?: import("./unique-history").UniqueHistoryFeed | null;
	// Port-only (#4960): the Dynamic Ranking answer (dynamic-ranking.ts),
	// under SRO_DYNAMIC_RANKING.
	readonly dynamicRanking?: import("./dynamic-ranking").DynamicRankingFeed | null;
	// Port-only, custom: the ranked duel's feed (pvp-duel.ts), null
	// until the shard answers (SRO_PVP_QUEUE off answers nothing).
	readonly pvpDuel?: import("./pvp-duel").PvpDuelFeed | null;
	// The owned titles and the one worn (title-window.ts, #3502),
	// answered on the Title window's ask.
	readonly titleWindow?: import("./title-window").TitleWindowFeed | null;
	// Every achievement with the player's progress (achievement-window.ts,
	// #6176), answered on the Achievement page's ask.
	readonly achievementWindow?: import("./achievement-window").AchievementWindowFeed | null;
	// Port-only most-wanted state of the local player (most-wanted.ts).
	readonly mostWanted?: import("./most-wanted").MostWantedState;
	// Port-only Blue Berserk level of the local player (hwan-level.ts); absent at 0.
	readonly hwanLevel?: number;
	// Port-only Blue Berserk level of every player told (hwan-level.ts), by object id.
	readonly hwanLevels?: Readonly<Record<number, number>>;
	// Port-only, custom (SRO_FIREWORKS): the firework shows burning now (fireworks.ts).
	readonly fireworks?: readonly import("./fireworks").FireworkShow[];
	// Port-only running Berserk look of every player told (berserk-look.ts), by object id.
	readonly berserkLooks?: Readonly<Record<number, number>>;
	// Port-only wolf skill tree of the pet window's wolf (pet-training.ts).
	readonly petTraining?: PetTraining;
	readonly fellowLoadout?: import("@/engine/foundation/gameplay/fellow-loadout").FellowLoadout;
	readonly arenaChest?: ArenaChest;
	readonly caravanHire?: CaravanHire;
	// Who leads the hirer's hired Traders (port-only, caravan-hire.ts).
	readonly caravanLead?: CaravanLead;
	// The NPC whose menu lists the caravan hire row first (caravan-hire.ts).
	readonly caravanHireNpc?: CaravanHireNpc;
	readonly petTailwind?: PetTraining["tailwind"];
	readonly petGuidance?: PetTraining["guidance"];
	readonly petHowl?: PetTraining["howl"];
	/** RefObjIDs the server never spends (the beta starter kit), drawn as unlimited. */
	readonly unlimitedItems?: readonly number[];
	readonly returnScroll?: import("@/engine/foundation/gameplay/return-scroll").ReturnScrollCast;
	readonly huntingPoints?: readonly import("@/engine/foundation/gameplay/hunting").HuntingPoint[];
	readonly npcConversation?: import("@/engine/foundation/gameplay/npc-dialogue").NpcConversation;
	// The greeting symbol a firing 0xB47C exchange answer left on the
	// talk window (75D030), or null: while it stands the prompt is that
	// symbol and the talk capabilities read as cleared.
	readonly npcEventGreeting?: string | null;
	// Hiding CIFNpcWindow does not release the selected NPC or its service lock.
	readonly npcWindow?: { readonly hidden: boolean; readonly revision: number; };
	readonly restorationRevision?: number;
	readonly buffSlots?: readonly import("@/engine/foundation/gameplay/buff-slots").BuffSlot[];
	readonly attachedEffects?: readonly import("@/engine/foundation/gameplay/attached-effects").AttachedEffect[];
	readonly environmentalDamage?: readonly import("./combat-feedback").EnvironmentalDamage[];
	readonly gmReplies?:
		readonly (import("@/engine/foundation/gameplay/gm-command").GmReply & { readonly sequence: number; })[];
	// 0x352D: the transport bag's trade level (cos-trade-info.ts).
	readonly tradeStars?: number;
	// Port-only (#3163): the cargo's stars and the gold short of the
	// next star, published with the star answer under SRO_TRADE_TIERS.
	readonly tradeProgress?: { readonly stars: number; readonly gap: number; };
	// The Server Mission the v1.696 client's CNIFServerEvent shows (native:
	// a later native client's window), set by 0x34F2 (server-event.ts).
	readonly serverEventGauge?: { readonly id: number; readonly count: number; readonly goal: number; };
	// Port-only, custom (server SRO_SERVER_MISSIONS): the Server Mission
	// Engine's state, set by 0x3FE3 (server-mission.ts); absent while the
	// shard does not run the engine.
	readonly serverMission?: ServerMissionState;
	readonly eventGroups?: Readonly<Record<number, number>>;
	readonly eligibility?: { readonly gm: boolean; readonly pcRoomEvent: boolean; };
	// Port-only: a GM's compact console catalogues, resent until the UI
	// acknowledges them so no first-publication race can lose the list.
	readonly gmCatalog?: import("@/engine/foundation/gameplay/gm-command").GmCatalog;
	readonly autoPotion?: import("@/engine/foundation/gameplay/auto-potion").AutoPotionSettings;
	// Port-only (#3907): the SRO Macro settings the server replayed under
	// SRO_AUTO_MACRO (sro-macro.ts); absent on a shard without it.
	readonly sroMacro?: import("@/engine/foundation/gameplay/sro-macro").MacroSettings;
	readonly storage?: import("@/engine/foundation/gameplay/storage-room").StorageRoom | null;
	readonly playerModels?: readonly import("@/engine/foundation/gameplay/skin-change").PlayerModel[];
	// The local player's sex selector (its model reference's +0x1AC):
	// the wearer value the native 789C60 compares an item's ReqGender
	// against, read off the live actor's model. Undefined until the
	// local actor and its model are known.
	readonly localSex?: number;
	readonly job?: import("@/engine/foundation/gameplay/job-guild").LocalJob;
	// The cached job rank lists and the one whose window last opened.
	readonly jobRanks?: import("@/engine/foundation/gameplay/job-guild").JobRanks;
	// The week's outcome the guild NPC last told (0xB7BE).
	readonly jobOutcome?: import("@/engine/foundation/gameplay/job-guild").JobOutcome | null;
	// The last alias the server called free (0xB620 [1][0]), numbered so the
	// alias window marks each answer once (CIFJobAlias_MarkNameChecked 646110).
	readonly jobAliasChecked?: { readonly alias: string; readonly sequence: number; } | null;
	readonly cosWindows?: readonly (import("@/engine/foundation/gameplay/cos-timer").CosItemWindow & {
		readonly reference: import("@/engine/foundation/gameplay/cos-timer").CosItemWindowReference;
	})[];
	readonly paramJobs?: readonly (import("@/engine/foundation/gameplay/param-job").ParamJobRow & {
		readonly reference: import("@/engine/foundation/gameplay/param-job").ParamJobReference;
	})[];
	// A premium package's limited uses (count-job.ts), and a reverse return
	// waiting for its point.
	readonly countJobs?: readonly (import("@/engine/foundation/gameplay/count-job").CountJobRow & {
		readonly reference: import("@/engine/foundation/gameplay/count-job").CountJobReference;
		readonly itemName?: string;
	})[];
	readonly reverseReturnChoice?: boolean;
	// The server's port-only SRO_STORAGE_AUTO_STACK rule, published at world
	// entry: storage quick moves prefer a matching stack (storage-panel.ts).
	readonly storageAutoStack?: boolean;
	// The server's port-only SRO_CHAT_ITEM_LINKS rule as its per-line link
	// limit, published at world entry; absent is off (chat-item-links.ts).
	readonly boat?: 1 | 2;
	readonly boatOwned?: boolean;
	readonly berth?: number;
	readonly passenger?: boolean;
	readonly waitress?: ServiceState;
	readonly darts?: import("@/engine/foundation/gameplay/darts").Hall;
	readonly ships?: readonly import("@/engine/foundation/gameplay/fleet").Vessel[];
	readonly deck?: import("@/engine/foundation/gameplay/ship-deck").DeckState;
	readonly chatItemLinks?: number;
	// The shard's client tuning from the world-entry bootstrap (port-only, ui-tuning.ts).
	readonly uiTuning?: import("@/engine/foundation/ui/ui-tuning").UiTuning;
	// The server's port-only SRO_TRADE_TIERS rule, published at world entry:
	// the trade-scale combo rates a purchase by gold (specialty-deal.ts).
	readonly tradeTiers?: boolean;
	// The server's port-only SRO_CONSIGNMENT market, published at world entry:
	// the storage keeper's menu offers it (market-window.ts); absent is off.
	readonly consignment?: boolean;
	// The server's port-only SRO_MAIN_MENU, published at world entry: the
	// Features menu lists Achievements, Changelog and the Event Calendar
	// (with the Experimental row); absent is off (#4962).
	readonly mainMenu?: boolean;
	// The server's port-only, custom SRO_PVP_QUEUE, published at world
	// entry: the right column shows the duel queue's icon and the Features
	// menu its PvP Kings board (with the Experimental row); absent is off.
	readonly pvpQueue?: boolean;
	// The server's port-only SRO_JOB_SUIT_HIDES_ARMOR rule, published at world
	// entry: trader and hunter suits hide worn armour (equipment-visuals.ts).
	readonly jobSuitHidesArmor?: boolean;
	// The server's port-only SRO_MOONLIT_THIEF_SUIT rule, published at world
	// entry: level-20 thief suits draw the Moonlit Ash model (equipment-appearance.ts).
	readonly moonlitThiefSuit?: boolean;
	// The server's later-native (v1.696) SRO_FELLOW_RIDING rule, published
	// at world entry: a Fellow pet may be ridden (#4796).
	readonly fellowRiding?: boolean;
	// The server's later-native (v1.696) SRO_FELLOW_LOADOUT rule, published
	// at world entry: the Fellow loadout is asked for and offered (#4797).
	readonly fellowLoadoutRule?: boolean;
	// The server's port-only SRO_ATTACK_PET_EXPANSION switch, published at
	// world entry: gates attack-pet expansion UI such as pet-gear pickup filtering.
	readonly attackPetExpansion?: boolean;
	// The server's later-native (v1.696) SRO_ALCHEMY_BOX rule, published
	// at world entry: the tabbed Alchemy box, with the Advanced
	// Destroyer Rondo's degree-12 dismantle (#3915).
	readonly alchemyBox?: boolean;
	// Port-only, not native: the shard runs Alexandria (SRO_ALEXANDRIA), so
	// the M window uses the published wider overview and town pages.
	readonly alexandria?: boolean;
	// Port-only, not native (#3910): the shard runs the Battle Arena
	// (SRO_BATTLE_ARENA), published at world entry. The server switch alone
	// decides it: on, the client reads the arena notices and shows the
	// manager's rows, the arena windows and the coin store.
	readonly battleArenaOn?: boolean;
	// Port-only SRO_RAISED_GOLD_CAPS: the stall and warehouse deposit caps are raised.
	readonly raisedGoldCaps?: boolean;
	// Port-only SRO_WIDE_TRADE_GOLD (#4264): the trade window's gold may pass
	// 4,294,967,295; absent keeps the native u32 bound.
	readonly wideTradeGold?: boolean;
	// Port-only SRO_RAISED_GOLD_CAPS: the shard's chosen warehouse deposit
	// cap, published at world entry; absent keeps the native deposit cap.
	readonly storageGoldDepositLimit?: number;
	// Port-only SRO_INVENTORY_SORT, published at world entry: the bag, the
	// warehouses and companion bags carry a sort button (inventory-sort-run.ts).
	readonly inventorySort?: boolean;
	// Port-only SRO_STORAGE_TAKE_ALL, published at world entry: an open
	// warehouse carries Withdraw All / Deposit All buttons
	// (storage-take-all-run.ts).
	readonly storageTakeAll?: boolean;
	// Port-only SRO_SHIPWRECK_FROM_90, published at world entry: the
	// 91-100 Shipwreck Holes print their level band from 90
	// (item-tooltip-hole.ts); absent is native.
	readonly shipwreckFrom90?: boolean;
	// Port-only SRO_ACTIVITY_HONOR, published at world entry: the buy confirm
	// lists one price row per currency (merchantPriceRows); absent is native.
	readonly activityHonor?: boolean;

	// Port-only SRO_JOB_WAR, published at world entry: the H guide lists the
	// Job War articles (job-war-guide.ts); absent is native.
	readonly jobWarGuide?: boolean;
	readonly shardHelp?: readonly string[];
	// Port-only SRO_V1696_SOCIAL, published in the world references: the
	// v1.696 interface's party, guild and community actions answer; absent is native.
	readonly v1696Social?: boolean;
	// The Experimental "Homing projectiles" row (port-only, default off):
	// target-bone projectiles re-read the victim's socket in flight instead of
	// flying to the launch-captured endpoint (effects.ts).
	readonly homingProjectiles?: boolean;
	// The Experimental "Quest marker colours" row (port-only, default on):
	// NPC quest markers draw the v1.696 coloured models (effects.ts,
	// quest-marker-art.ts) instead of the native scrolls.
	readonly questMarkerColors?: boolean;
	// Later-native party travel is independent of the scroll's map table.
	readonly reverseReturnParty?: boolean;
	// The server's port-only SRO_REVERSE_RETURN_MAP option is on (reverse-return-map.ts).
	readonly reverseMapPoints?: readonly import("@/engine/foundation/gameplay/reverse-return-map").ReverseMapPoint[];
	// The owner's enrolled reverse return location, told on the port-only
	// 0x3FCE frame (reverse-user-point.ts); absent while none is enrolled.
	readonly reverseUserPoint?: import("@/engine/foundation/gameplay/reverse-user-point").ReverseUserPoint;
	// The shard's configured character level cap, published at world entry
	// (level-cap.ts): the party form and the quest guide bound their level
	// windows by it. Absent means the native cap (foundation/gameplay/level-cap.ts).
	readonly levelCap?: number;
	// The set groups of a shard that applies set bonuses (equipment-sets.ts); absent means none.
	readonly equipmentSets?: readonly import("@/engine/foundation/gameplay/equipment-sets").EquipmentSet[];
	readonly abnormalRecords?: readonly import("@/engine/foundation/gameplay/abnormal-snapshot").AbnormalRecord[];
	readonly selectionDecal?: SelectionDecal | null;
	// Port-only, not native: the bag row of a Magic POP summon flower
	// waiting for its ground click (summon-flower placement mode). The
	// worker owns the arm; the main thread draws the placement cursor and
	// routes the ground click through it. Cleared by the placement, the
	// explicit cancel, or the row leaving or changing.
	readonly summonFlowerPlacement?: {
		readonly slot: number;
		readonly refObjId: number;
	} | null;
	// The bag row of a fortress tablet, guard scroll or flag waiting for
	// its ground click (560B1F CGInterface_SetGroundTargetingMode, see
	// siege-tablet.ts). The main thread routes the click as the flower's.
	readonly siegeGroundPlacement?: {
		readonly slot: number;
		readonly refObjId: number;
	} | null;
	readonly notices?: readonly import("@/engine/foundation/gameplay/system-notices").SystemNotice[];
	readonly partyMatching?: import("@/engine/foundation/gameplay/party-matching").PartyMatching;
	readonly academy?: import("@/engine/foundation/gameplay/academy").AcademyState;
	readonly friends?: import("@/engine/foundation/gameplay/friends").FriendsState;
	readonly letters?: import("@/engine/foundation/gameplay/letters").LettersState;
	readonly pkStatus?: import("@/engine/foundation/gameplay/pk-status").PkStatus;
	readonly guide?: import("@/engine/foundation/gameplay/guide").GuideState;
	// Port-only beginner bubbles (#5735): their own seen mask, never the
	// popup lane's bits; absent when the server sent no bubble mask.
	readonly bubbleGuide?: import("@/engine/foundation/gameplay/guide").BubbleGuideState;
	readonly weather?: import("@/engine/foundation/gameplay/weather").WeatherOptions;
	readonly alchemy?: import("./item-process").AlchemyState;
	// Port-only (#3911): the Alchemy window's Socket page; absent on a shard
	// without the server's SRO_SOCKET_ALCHEMY.
	readonly socketAlchemy?: import("./item-process").SocketAlchemyState;
	// Port-only (#4574): the Alchemy window's Upgrade page; absent on a shard
	// without the server's SRO_AWAKEN_STONES.
	readonly awakenStones?: import("./item-process").AwakenState;
	// Port-only (#4575): the shard's recipes and the player's own; absent on a
	// shard without the server's SRO_CRAFTING.
	readonly craftRecipes?: readonly import("./crafting").CraftRecipe[];
	readonly craft?: import("./crafting").CraftState;
	readonly gacha?: import("./item-process").GachaState;
	readonly exchange?: import("./item-process").ExchangeState;
	readonly stall?: import("@/engine/foundation/gameplay/stall").StallState;
	readonly magicOption?: import("./item-process").MagicOptionGrantState;
	readonly targetCapabilities?: number;
	// The selected NPC's flag-war row mode (1 sign-up, 2 cancel).
	readonly targetFlagWarMode?: number;
	// Port-only (#3910): the selected Battle Arena manager's word (the
	// v1.188 server's 669DD0: 0x8000 registered, else open mode | rule
	// mask); absent for every other NPC.
	readonly targetArenaManager?: number;
	// The selected gate pulley's requested-state latch: the select
	// grant's tail seeds it and each pulley click overwrites it, so the
	// talk row offers the opposite of the last request (targeting.ts).
	readonly targetGateState?: number;
	// The flag-war timer and carrier, owned by the gameplay worker.
	readonly flagWar?: { readonly timerEndsAt: number; readonly carrierGid: number; };
	readonly targetTaxRate?: number;
	// The fortress whose ratio targetTaxRate is (a bound merchant's or
	// gate's); absent for an unbound target. It names the tax line.
	readonly targetTaxFortress?: number;
	// targetGateRows is a quest exit gate's rows (talk bit 0x8000000):
	// each a row of action 0x2A whose click sends 0x7495 type 3.
	readonly targetGateRows?: readonly GateRow[];
	readonly shopCompletionRevision?: number;
	readonly shop?: import("@/engine/foundation/gameplay/commerce").ShopState;
	readonly masteryTotalOverride?: number;
	readonly trainingPending?: boolean;
	readonly trainingReceipt?: number;
	readonly trainingError?: string | null;
	// Included with the dynamic snapshot; omission does not retain an older fortress.
	readonly fortress?: import("@/engine/foundation/gameplay/fortress").FortressState;
	// The forge catalog with each item's name, icon and stack limit.
	readonly fortressForge?: readonly import("@/engine/foundation/gameplay/fortress-production").FortressForgeItem[];
	// The official's last answer; sequence advances with every answer, which
	// opens or refreshes the application window.
	readonly fortressApplication?:
		& import("@/engine/foundation/gameplay/fortress").FortressApplication
		& { readonly sequence: number; };
	// When the action window's fortress portal (1015) may be used again,
	// on the simulation clock.
	readonly fortressPortalUntilMs?: number;
	readonly musicMode?: number;
	readonly social?: import("@/engine/foundation/gameplay/social").SocialState;
	readonly skillCatalog?: readonly import("@/engine/foundation/gameplay/skill-catalog").SkillMetadata[];
	// skillCatalog by id. Main thread only: presentation builds it once per
	// catalog, because per-frame UI looked rows up by scanning ~3800 skills.
	readonly skillIndex?: ReadonlyMap<number, import("@/engine/foundation/gameplay/skill-catalog").SkillMetadata>;
	readonly progression?: import("@/engine/foundation/gameplay/progression").Progression;
	readonly skills?: readonly number[];
	// Port-only (SRO_NASRUN, #4384): the worn Devil's Spirit's lent skills.
	readonly spiritSkills?: readonly number[];
	// Port-only (SRO_NASRUN, #4384): the shard runs the Devil's Spirit
	// feature, so the avatar tab lays out the fifth socket (#5933).
	readonly spiritSocket?: boolean;
	readonly quickSlots?: readonly import("@/engine/foundation/gameplay/quickslots").QuickSlot[];
	readonly cosRecords?: readonly CosRecord[];
	readonly selectedCosGid?: number;
	readonly cosStatusRecords?: readonly CosRecord[];
	readonly worldClock?: WorldClockSeed;
	/** The last death's kind from the 0x37CE notice (CGInterface+0x640); 2 is a team death. */
	readonly rebirthMode?: number;
	readonly questMarkers?: readonly QuestMarker[];
	readonly completedQuests?: readonly number[];
	readonly quests?: readonly QuestRecord[];
	readonly questProgress?: readonly QuestProgressEvent[];
	readonly questPending?: number;
	// The last refused reward claim (result 2, with the server's reason
	// byte); the HUD answers it with the reward error line.
	readonly questRefusal?: { readonly refId: number; readonly reason: number; };
	readonly questGathering?: QuestGathering;
	readonly inventorySlotCount?: number;
	readonly equipmentSlotCount?: number;
	readonly chat?: {
		readonly blocked?: readonly string[];
		readonly blockPending?: boolean;
		readonly blockError?: string | null;
		readonly feedback?: readonly import("@/engine/foundation/gameplay/chat-feedback").ChatFeedback[];
		readonly lines: readonly ChatLine[];
		readonly pending: boolean;
		readonly error: string | null;
	};
	readonly navigationFloor?: number;
	readonly navigationRoom?: number;
	readonly minimapFloors?: Readonly<Record<string, number | undefined>>;
	readonly navigationRequestId?: number;
	readonly navigationFailure?: { readonly region: number; readonly requestId?: number; readonly error: string; };
	readonly navigationRegion?: number;
	// The local mover's navigation owner (a deck or dungeon cell), as the
	// worker's movement owner holds it; the main-thread mover (#1440) starts
	// its walk from it.
	readonly navigationOwner?: import("@/engine/foundation/navigation/dungeon-ownership").NavOwner;
	// Terrain retention beside navigationOwner (#3006): the stand is
	// terrain the mover walked to, not a fresh FindNavCell point.
	readonly navigationTerrainRetained?: boolean;
	readonly navigationBlock?: number;
	readonly activeCos?: {
		readonly gid: number;
		readonly refObjId: number;
		readonly hp: number;
		readonly mp: number;
		readonly status: number;
		readonly dead: boolean;
	};
	readonly cosResult?: {
		readonly subtype: number;
		readonly selector: number;
		readonly result?: number;
		readonly gid: number;
		readonly itemGid?: number;
	};
	readonly revision: number;
	readonly localGid: number;
	readonly pose: Pose | null;
	readonly movementPath?: MovementPath;
	readonly movementRevision?: number;
	readonly movementTransition?: MovementTransition;
	readonly movementDiagnostics?: {
		readonly total: number;
		readonly recent: readonly {
			readonly revision: number;
			readonly source: string;
			readonly distance: number;
			readonly before: Pose;
			readonly after: Pose;
		}[];
	};
	readonly moving?: boolean;
	/** Simulation time (ms) at which pose was sampled; ClockSample.originMs maps it to wall time. */
	readonly poseAtMs?: number;
	/** Receipt reference sample, refreshed on arrival; it may predate an already-settled stop. Not a live server query. */
	readonly authoritativePose: Pose | null;
	readonly pendingMoves: number;
	readonly acknowledgedMove: number;
	readonly target: number;
	readonly targetPending: number;
	readonly avatarInventory?: readonly InventoryItem[];
	// Port-only (SRO_JOB_EQUIPMENT, #4575): the worn job gear by its slots;
	// absent on a server without it, and then the window has no page for it.
	readonly jobGear?: readonly InventoryItem[];
	// The server's switch is off: what is worn only comes off.
	readonly jobGearOff?: boolean;
	readonly inventory: readonly InventoryItem[];
	readonly inventoryPending: boolean;
	// What the Item Mall waits for: inventoryPending without an item use.
	readonly mallBusy: boolean;
	// Port-only, not native: the container a sort is rearranging
	// (inventory-sort-run.ts), absent when none is.
	readonly inventorySorting?: InventorySortContainer;
	// Port-only, custom: the warehouse Withdraw All / Deposit All run
	// currently moving items (storage-take-all-run.ts), absent when idle.
	readonly storageTakingAll?: StorageTakeAllDirection;
	// Port-only, not native: the bulk pick-pet bag action currently running
	// (pet-bag-run.ts), absent when idle.
	readonly petBagAction?: PetBagAction;
	// Port-only diagnostics: the bag slots each inventory answer changed,
	// flattened rows (foundation/gameplay/inventory-journal.ts).
	readonly inventoryJournal?: readonly number[];
	// Port-only diagnostics (#3508): the speed frames, effects and mount the
	// client applied and the buff board, flattened rows
	// (foundation/gameplay/speed-journal.ts).
	readonly speedJournal?: readonly number[];
	readonly effectJournal?: readonly number[];
	readonly mountJournal?: readonly number[];
	readonly buffJournal?: readonly number[];
	// Port-only diagnostics: the owned-companion records kept, dropped and
	// removed, and those held (foundation/gameplay/cos-journal.ts).
	readonly cosJournal?: readonly number[];
	readonly cosHeld?: readonly number[];
	// Slot flashes raised by the 0x3645 item-state and 0x31E8 durability updates
	// (item-slot-effects.ts).
	readonly itemFlashes?: readonly {
		readonly slot: number;
		readonly kind: "changed" | "life" | "repair";
		readonly atMs: number;
	}[];
	readonly vitals: readonly VitalState[];
	readonly itemCooldowns?: readonly import("@/engine/foundation/gameplay/item-cooldowns").ItemCooldown[];
	readonly skillCooldowns?: readonly import("@/engine/foundation/gameplay/skill-cooldowns").SkillCooldown[];
	// The skill that casts next, held by the client for its cooldown or by
	// the server behind its open command, and the newest denied press
	// (skill-queue.ts); the HUD draws both.
	readonly skillQueue?: import("@/engine/foundation/gameplay/skill-queue").SkillQueueState;
	readonly skillDenied?: import("@/engine/foundation/gameplay/skill-queue").DeniedPress;
	// The local press's predicted cast, animated until the server's cast
	// adopts it or it blends out (cast-prediction.ts).
	readonly castPrediction?: CastState;
	// Port-only diagnostics (#4745): the session's prediction tally —
	// adopted by the server's cast, and missed (refused, queued away,
	// replaced or unanswered), so a report counts the wrong guesses.
	readonly predictionOutcomes?: CastPredictionOutcomes;
	readonly casts: readonly CastState[];
	readonly error: string | null;
}

// deathState is presentation-owned (native action state 1): the fatal impact has
// landed, or HP reached zero with no fatal pending. LIFE remains the durable authority.
/*
================
VitalState

Current gauges and projected maxima have distinct packet producers. Missing
fields retain prior knowledge rather than silently becoming zero.
================
*/
export interface VitalState {
	readonly gid: number;
	readonly hp?: number;
	readonly mp?: number;
	readonly maxHp?: number;
	readonly maxMp?: number;
	readonly satiety?: number;
	readonly abnormal?: number;
	readonly abnormalLevels?: readonly { readonly bit: number; readonly level: number; }[];
	readonly deathState?: boolean;
}

/*
================
GateRow

One quest exit gate row, as the grant carries it: kind 0 is the return
(SN_TALK_COMMON_INS_WADDUNGOT), 1 a text symbol, 2 a numbered point.
================
*/
export type GateRow = { readonly kind: number; readonly symbol?: string; readonly point?: number; };
