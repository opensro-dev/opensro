/*
===========================================================================

opcodes.go - inventory and item opcodes and error codes

Package wire implements the typed encoders and decoders for the
Silkroad Online v1.150 inventory/item wire surface.

Every layout in this package is pinned to an address in the SRO_Client.exe
v1.150 decompile. Where a field order or width is easy to get
wrong the constructor doc comment names the instruction address so the next
reader can check it without re-deriving the layout.

The framework's network.Packet is a fixed 4096-byte buffer whose readers
bound-check against the buffer rather than the received payload, so decoding
here operates on plain []byte payloads and rejects both short and
over-long input. Encoders return []byte; the Packet helpers in packet.go
wrap them with the right MessageID for handlers that speak the framework.

===========================================================================
*/
package wire

// Opcodes carried by the inventory/item plane. Direction is from the server's
// point of view: Request opcodes arrive from the client, the rest are sent.
const (
	// OpItemMoveRequest is the client's item-operation request.
	// Composer CGInterface_RequestItemMove (client 699250), serializer
	// ItemMoveRequest_Serialize (client 697E80).
	OpItemMoveRequest uint16 = 0x706D
	// OpItemMoveResponse is the server's item-operation result row.
	// Parser ItemMoveResponse_Deserialize (client 759A30), handler
	// CPSMission_OnInventoryItemUseAck0xB06D (client 75A3D0).
	OpItemMoveResponse uint16 = 0xB06D
	// OpTargetInteract is the multiplexed target/action request. A CIItem click
	// serializes the pickup execute in CGInterface_OnWorldClick (client 698740); the one-byte form of
	// CGInterface_CancelSkillForKeyboardMove (0x693190) is a throttled
	// cancel/recovery command, not an execute heartbeat.
	OpTargetInteract uint16 = 0x72CD
	// OpItemUseRequest is the selected inventory-item use request composed by
	// CIFInventory_ExecuteItemAction (client 6961B0). The common potion
	// body is [u8 slot][u16 type word].
	OpItemUseRequest uint16 = 0x75BD
	// OpItemUseResponse is the item-use result parsed by the client's
	// CPSMission_OnItemUseResponse0xB5BD. Its
	// successful potion arm drives cooldown bookkeeping, SND_POTION, and the
	// inventory stack replacement in that order.
	OpItemUseResponse uint16 = 0xB5BD
	// OpPickupAnim triggers the pickup scoop animation. Handler: the
	// client's CPSMission_OnPickupAnim_0x35C7.
	OpPickupAnim uint16 = 0x35C7
	// OpTradeStarCount is the transport bag's trade level (tradestars.go).
	OpTradeStarCount uint16 = 0x352D
	// OpObjectDespawn removes a single entity. Handler: the client's
	// CPSMission_OnEntityDespawn36AB.
	OpObjectDespawn uint16 = 0x36AB
	// OpSingleObjectSpawn spawns one entity outside an object list.
	// Handler: the client's CPSMission_OnLevelUpEffect0x30D7 ->
	// CPSMission_DeserializeObjectSpawn single-object mode.
	OpSingleObjectSpawn uint16 = 0x30D7
	// OpGroundOwnershipExpired clears CIItem's temporary owner reservation.
	// v1.150 payload is exactly the ground entity GID dword (client 0x31E2).
	OpGroundOwnershipExpired uint16 = 0x31E2
	// OpObjectListChunk carries object-list entity rows. Handler: the
	// client's CPSMission_OnAck0x3417.
	OpObjectListChunk uint16 = 0x3417
	// OpObjectSourceMove repositions a remote entity. Handler: the
	// client's CPSMission_OnEntitySpeedMode0x30E3.
	OpObjectSourceMove uint16 = 0x30E3
	// OpObjectSourceCorrection hard-corrects a remote entity's position.
	// Handler: the client's CPSMission_OnEntityMoveUpdate0xB2F5.
	OpObjectSourceCorrection uint16 = 0xB2F5
	// OpCosDistanceError tells a player its step was refused by a COS
	// tether: one byte, 1 = too far from the trade transport, 2 = too far
	// from the capture-quest monster (CPSMission_OnCosTradeDistanceError0x342F
	// (client 75DF40); the v1.188 server sends 0x30E7 from its
	// COS-tether move validation).
	OpCosDistanceError uint16 = 0x342F
	// OpObjectStateRefresh flips one discrete state channel on an entity.
	// Handler: the client's CPSMission_OnEntityStateUpdate0x3122.
	OpObjectStateRefresh uint16 = 0x3122
	// OpLocalRebirthRequest is CIFMessageBox kind 3's self-rebirth choice.
	// Inside the client's CGInterface_OnMsgBoxResult, client 6971F0
	// composes a one-byte body at client 0x00697278 / client 0x00697346:
	// 1 = the specified rebirth point, 2 = the present point (level <= 10).
	OpLocalRebirthRequest uint16 = 0x32DC
	// OpRebirthPointAppointRequest designates the selected teleport guide's
	// town return point. Response is OpRebirthPointAppointResult.
	OpRebirthPointAppointRequest uint16 = 0x720D
	OpRebirthPointAppointResult  uint16 = 0xB20D
)

// Item movement types, the discriminator byte shared by the 0x706D request and
// the 0xB06D result (client ItemMoveRequest_Serialize / client
// ItemMoveResponse_Deserialize dispatch on the same value).
const (
	// MoveTypeInventory moves between bag and equipment slots.
	MoveTypeInventory uint8 = 0x00
	// MoveTypePickup grants a ground item (or gold) into the bag.
	MoveTypePickup uint8 = 0x06
	// MoveTypeGroundDrop drops a bag item onto the ground.
	MoveTypeGroundDrop uint8 = 0x07
	// MoveTypeGoldDrop drops gold onto the ground.
	MoveTypeGoldDrop uint8 = 0x0A
)

// Result byte values leading a 0xB06D payload.
const (
	ResultSuccess uint8 = 0x01
	ResultError   uint8 = 0x02
)

// PickupGoldSlot is the sentinel slot a type-0x06 grant carries when the
// pickup was gold rather than an item; the remainder is then a u32 amount
// instead of a CSOItem body.
const PickupGoldSlot uint8 = 0xFE

// Native error codes for a failed 0xB06D ([0x02][code]).
//
// The client maps [0x02][code] through its
// CPSMission_OnInventoryItemUseAck0xB06D ->
// CGInterface_ShowSystemNotification as notice category 0x01; the
// per-code UIIT keys below are read off that dispatcher's recovered
// jump table (the CGInterface_ShowSystemNotification WIP fold). The
// retired Node fixture collapsed every storage
// refusal into 0x07; the per-cause codes replaced that in the
// clothes/hard-armor wave so the player reads the retail reason instead of
// a wrong "inventory full".
const (
	// ErrCodeInvalidRequest is the generic rejection: unsupported movement
	// type, a character pending deletion, a missing reference-data row, or a
	// request the retail client cannot compose at all (slot out of range,
	// empty source slot). The client notice table has no 01:02 entry, so the
	// refusal is silent - matching the native client, which never sends
	// these shapes.
	ErrCodeInvalidRequest uint8 = 0x02
	// ErrCodeStorageFull is UIIT_MSG_STRGERR_INVENTORY_FULL (01:07): the bag
	// genuinely has no free slot.
	ErrCodeStorageFull uint8 = 0x07
	// ErrCodeItemCommandHeld is the reference server's 0x181D, its answer to
	// an item command of a frozen, sleeping or stunned player. The client
	// notice table has no 01:1D entry, so the refusal is silent.
	ErrCodeItemCommandHeld uint8 = 0x1D
	// ErrCodeStorageOperationBlocked is
	// UIIT_MSG_STRGERR_STORAGE_OPERATION_BLOCKED (01:34, "You cannot move
	// items or trade at the moment."): the guild warehouse answers it
	// when the acting member does not hold the room (#3568).
	ErrCodeStorageOperationBlocked uint8 = 0x34
	// ErrCodeSpiritAsleep is the v1.188 server's 0x18F9 (port-only behind
	// SRO_NASRUN, nasrun/clock.go): a Devil's Spirit that is dormant or
	// whose awakening has lapsed cannot be worn. The v1.150 notice table
	// has no 01:F9 entry, so its client shows nothing, as for any code it
	// lacks.
	ErrCodeSpiritAsleep uint8 = 0xF9
	// ErrCodeStorageAdditionLimit is the later v1.696 client's 0x18FE,
	// UIIT_STT_STORAGE_EXPANSION_USE_ERORR ("Limit is reached, unable to
	// use it."): its category-1 jump (base 0x180F) sends index 0xEF to
	// that text. A bag addition already spent or a full bag, and a
	// warehouse addition past its two uses or the room's ceiling, answer
	// it (expansion.go, #3904). The v1.150 notice table has no 01:FE row;
	// the port's client adds it beside the other later-client rows.
	ErrCodeStorageAdditionLimit uint8 = 0xFE
	// ErrCodeCannotEnterCosBag is UIIT_MSG_COSPETERR_CANT_MOVETO_SUMITEM
	// (01:B1, a banner): an item class that never enters a companion's
	// bag. The generic code leaves such a refusal silent; this names the
	// banner the client shows for it.
	ErrCodeCannotEnterCosBag uint8 = 0xB1
	// ErrCodePartyInventoryFull is UIIT_MSG_STRGERR_PARTY_INVENTORY_FULL
	// (01:DA, 689420 index 0xDA): the server's ground-pickup executor
	// returns 0x18DA to the picker after sending 0x1807
	// (ErrCodeStorageFull) to the rotated party recipient whose bag is
	// full.
	ErrCodePartyInventoryFull uint8 = 0xDA
	// ErrCodeCantEquip is UIIT_MSG_STRGERR_EQUIPITEM (01:0e, "Cannot equipt
	// the selected item"): the item cannot sit in the requested socket
	// (non-equipable item, wrong socket class). INFERRED from the client
	// notice table; the official GameServer byte for this cause is
	// unverified. Reachability verdict (dump-audited): LIVE player-facing -
	// the bag->equip composer (client CIFEquipment_DispatchItemDropAction
	// / client CGInterface_RequestItemMove) does not socket-check, and
	// the equip<->equip and unequip-swap-back legs reach this refusal
	// from real UI drags. The client also self-raises the SAME string
	// (guide-only, no 0xB06D) on its avatar/itemmall pre-checks
	// (at client 0x00594B63, client 0x006CA826), so the copy is already
	// familiar to
	// players and notice-consistent for the server path.
	ErrCodeCantEquip uint8 = 0x0E
	// ErrCodeNotEnoughGold is UIIT_MSG_STRGERR_NOT_ENOUGH_GOLD (01:0f,
	// banner + guide): the request exceeds the carried balance.
	ErrCodeNotEnoughGold uint8 = 0x0F
	// ErrCodeGuildShopNotMaster is UIIT_MSG_GUILD_STORE_BUY_LIMIT (01:C4,
	// CGInterface_ShowSystemNotification 689BBA; the server's shop-payment
	// check returns 0x18C4): a guild-point-priced package bought by a
	// player who is not a guild master (not in a guild or its guild-master
	// test fails).
	ErrCodeGuildShopNotMaster uint8 = 0xC4
	// ErrCodeNotEnoughGuildPoints is UIIT_MSG_GUILD_LACK_GP (01:C5,
	// CGInterface_ShowSystemNotification 689CA4; the server's shop-payment
	// check returns 0x18C5): a guild-point-priced package the buyer's
	// guild points cannot pay.
	ErrCodeNotEnoughGuildPoints uint8 = 0xC5
	// ErrCodeCrestGuildLevelTooLow is UIIT_MSG_GUILD_ITEM_RIGHT_LIMIT
	// (01:BB, banner): a crest delete item used from a guild below the
	// level its crest requires (guild 4, union 5). Client notice
	// contract; not a claim about later-server error numbering.
	ErrCodeCrestGuildLevelTooLow uint8 = 0xBB
	// ErrCodeCrestNotMaster is the same notice (01:BC, banner): the
	// crest delete user is not the guild master, or - for the union
	// item - their guild is not the union's master guild.
	ErrCodeCrestNotMaster uint8 = 0xBC
	// ErrCodeCrestNoUnion is UIIT_MSG_UNION_NOT_ERROR (01:BD, banner):
	// the union crest delete item used by a guild standing in no union.
	ErrCodeCrestNoUnion uint8 = 0xBD
	// ErrCodeGuildRecallRefused is UIIT_MSG_GUILD_RECALL_ERROR (01:C1):
	// the recall scroll's shared refusal. The later server returns it as
	// the u16 0x18C1 both for a use from a world the recall cannot start
	// in and for an answer from a member in a forbidden state; the reply
	// lanes here carry the low byte, as everywhere in this table.
	ErrCodeGuildRecallRefused uint8 = 0xC1
	// ErrCodeGuildRecallBusy is the same recall-error notice (01:C2):
	// the later server's 0x18C2, a master whose state byte is busy.
	ErrCodeGuildRecallBusy uint8 = 0xC2
	// ErrCodeGuildRecallNotMaster is UIIT_MSG_GUILD_ITEM_RIGHT_LIMIT
	// (01:BC), the byte ErrCodeCrestNotMaster also carries: the later
	// server's 0x18BC, a recall used by a non-master or by a guild
	// below the item's level floor.
	ErrCodeGuildRecallNotMaster uint8 = 0xBC
	// ErrCodeNotEnoughHonor is UIIT_MSG_TC_LACK_HONOR_POINT (01:D4,
	// CGInterface_ShowSystemNotification 689CDE: table index 0xD1 + 3): an
	// honor-priced package the character's honor points cannot pay.
	ErrCodeNotEnoughHonor uint8 = 0xD4
	// ErrCodeHonorDailyLimit is port-only, custom: an Item Mall honor
	// purchase over its good's daily cap (commerce.HonorDailyCaps). The
	// v1.150 category-01 table and the later rows leave 0xFD silent, so
	// only the mall's own dialog (the client's mallRefusal) names it; an
	// older client shows its generic refusal line.
	ErrCodeHonorDailyLimit uint8 = 0xFD
	// ErrCodeNotEnoughArenaCoin is UIIT_MGS_ARENA_NOT_ENOUGH_COIN (port-only,
	// SRO_BATTLE_ARENA, #3910): the v1.188 server's payment check returns
	// 0x184D for a coin-priced package the bag's arena coins cannot pay
	// (its shop-payment check), and the VSRO client's notice table shows
	// that string for it (the VSRO client's case 0x184D at 7B9613). The
	// v1.150 client authors nothing at 01:4D; the reply lanes carry the low
	// byte, as everywhere in this table.
	ErrCodeNotEnoughArenaCoin uint8 = 0x4D
	// ErrCodeLevelRequired is UIIT_MSG_STRGERR_HIGHER_LEVEL_REQUIRED
	// (01:10, banner + guide): the character level is below the item's
	// RequiredLevel floor (native full-mask CSOItem_Query_789C60 bit
	// 0x020, level
	// byte player+0x820 vs the type-1 ReqLevel quad). NOTE: the retired Node fixture once
	// misused this byte as "unknown character"; that use is gone - an item
	// op without a bound character answers the silent generic
	// ErrCodeInvalidRequest, and 0x10 now carries exactly the meaning the
	// client notice table always gave it. (The enter-world/bootstrap
	// envelope's NativeErrorCode 0x10 = UIO_MSG_ERROR_ID is a DIFFERENT
	// channel and keeps its meaning there.)
	ErrCodeLevelRequired uint8 = 0x10
	// v1.150 client 01:6C, 689555: HIGHER_LEVEL_REQUIRED_TO_USE_THISITEM.
	// Client notice contract; not a claim about later-server error numbering.
	ErrCodeItemUseLevelRequired uint8 = 0x6C
	// The research server's item-use and summon-family checks return
	// 1889/185B/185C. v1.150 category 1 retains these low-byte meanings;
	// its reply uses u8.
	ErrCodeItemUseDead uint8 = 0x89
	// ErrCodeCantUseItemWhileInteract is
	// UIIT_MSG_STRGERR_CANT_USEITEM_WHILE_INTERACT (01:35): the native
	// use door answers it, before the item is read, while the character
	// interacts with a stall - as its keeper or as a visitor. An open
	// exchange is a different interaction state and may still use
	// items, so this is not the exchange door's refusal.
	ErrCodeCantUseItemWhileInteract uint8 = 0x35
	// ErrCodeCosTarget is the low byte of the server COS-expendable
	// producer's 0x1871. The v1.150 0xB5BD body carries one notice byte
	// (the client's CPSMission_OnItemUseResponse0xB5BD).
	ErrCodeCosTarget uint8 = 0x71
	// ErrCodeCosRefused is the same producer's plain 3: every refusal of
	// the pet-cure
	// arm (target missing, dead or not the caller's COS) and of the revival
	// arm (no COS, or the COS is already alive). Only the pet-potion arm
	// uses 0x1871.
	ErrCodeCosRefused     uint8 = 0x03
	ErrCodeItemReuseDelay uint8 = 0x5B
	ErrCodeMultipleCOS    uint8 = 0x5C
	// ErrCodeSummonInDungeon is the low byte of the expendable handler's
	// 0x1879: a monster summon scroll other than the anti-bot stone used
	// in a dungeon region. v1.150 notice 01:79 is UIIT_MSG_COS_CREATE_DUNGEON.
	ErrCodeSummonInDungeon uint8 = 0x79
	// ErrCodeInputFewerThanRemain is
	// UIIT_MSG_STRGERR_ENABLEINPUT_FEWERTHAN_REMAIN (01:14): a quantity
	// larger than the stack holds. INFERRED from the client notice table;
	// unverified against the official GameServer. Reachability verdict
	// (dump-audited): the retail divide dialog clamps its input to
	// [1, stack-1] via SetNumericRange before composing (client
	// CIFInventory_OpenSplitStack at client 0x0059C22B), so a genuine
	// client never sends an over-remain split -
	// this byte only answers hostile/malformed type-0 packets, where the
	// notice copy still matches the cause.
	ErrCodeInputFewerThanRemain uint8 = 0x14
	// ErrCodeGenderMismatch is UIIT_MSG_STRGERR_GENDER_MISMATCH (01:16,
	// banner + guide): the item's RequiredSex (0 female, 1 male; 2 never
	// refuses) does not match the character (native CSOItem_Query_789C60
	// bit 0x040, charRecord+0x1ac vs ref[0x6b]).
	ErrCodeGenderMismatch uint8 = 0x16
	// ErrCodeCannotBeMerged is UIIT_MSG_STRGERR_CAN_NOT_BE_MERGED (01:19,
	// "The selected item cannot be combined."; the client notice table's
	// 0x119 row). Port-only use (#6120): a move that would merge two rows
	// a hidden mark keeps apart (inventory.hiddenMarkMergeRefused).
	ErrCodeCannotBeMerged uint8 = 0x19
	// ErrCodePositiveNumberOnly is
	// UIIT_MSG_STRGERR_SPECIFY_POSITIVE_NUMBER_ONLY (01:29): a zero/absent
	// quantity where one is required. INFERRED from the client notice table;
	// unverified against the official GameServer. Reachability verdict
	// (dump-audited): the retail gold dialog clamps to the carried balance
	// and its OK handler silently retires amounts <= 0 without composing
	// (client CIFInventory_OnMessageBoxResult at client 0x0059CB0C),
	// and the divide dialog seeds its amount to 1
	// - so zero-quantity/zero-gold requests only arrive from hostile
	// packets, where this byte keeps the semantically matching notice.
	ErrCodePositiveNumberOnly uint8 = 0x29
	// ErrCodeCountryMismatch is UIIT_MSG_STRGERR_COUNTRY_MISMATCH (01:2f,
	// banner + guide): the item's Country (0 China, 1 Europe; 3 never
	// refuses) does not match the character's race (native
	// CSOItem_Query_789C60 bit
	// 0x200, ref[0x27] vs charBody+0x9c).
	ErrCodeCountryMismatch uint8 = 0x2F
	// ErrCodeStrengthRequired / ErrCodeIntellectRequired are
	// UIIT_MSG_STRGERR_HIGHER_STRENGTH_REQUIRED (01:30) /
	// UIIT_MSG_STRGERR_HIGHER_INTELLECT_REQUIRED (01:31), banner + guide:
	// native CSOItem_Query_789C60 bits 0x008/0x010 (STR/INT words
	// player+0x834/+0x836
	// vs ReqStr/ReqInt +0x1b0/+0x1b4). The shipped itemdata carries 0 in
	// every ReqStr/ReqInt cell, so these are unreachable until an item
	// actually requires a stat - and the character stat model lands with
	// them.
	ErrCodeStrengthRequired  uint8 = 0x30
	ErrCodeIntellectRequired uint8 = 0x31
	// ErrCodeExclusiveArmorMix is the clothes/hard body-armor exclusivity
	// refusal (bug C): the client's CGInterface_ShowSystemNotification
	// special body (client 0x0068960A) maps 01:32 to the country-split
	// UIIT_MSG_STRGERR_CANT_MIX_EXCLUSIVE_ARMOR_TYPE strings ("Armor and
	// robe cannot be equipped at the same time."), banner + guide type 5.
	ErrCodeExclusiveArmorMix uint8 = 0x32
	// ErrCodeCantEquipRazed is UIIT_MSG_STRGERR_CANT_EQUIP_RAZED_ITEM
	// (01:37, banner + guide type 5): the razed/broken gate, native
	// CSOItem_Query_789C60 bit 0x004 at client 0x00789CC7 - an item
	// whose class carries a
	// durability attribute (instance blob (+0xc0)[5]; itemdata Dur_U > 0)
	// refuses to equip while its current durability reads 0.
	ErrCodeCantEquipRazed uint8 = 0x37
	// ErrCodeFortressPosition is UIIT_STT_FORT_ITEMUSE_ERROR_POSITION
	// (01:e0, guide type 5), the low byte of the server's 0x18E0: a
	// fortress siege weapon equipped without a guild, a member record or
	// a fortress role its role mask names.
	ErrCodeFortressPosition uint8 = 0xE0
	// ErrCodeTargetGone is UIIT_MSG_STRGERR_INVALID_TARGET (01:03, "Cannot
	// find target"): the ground item is already gone. The v1.188 server's
	// pickup gate sets 3 before its object lookup and returns it when the
	// gid resolves to nothing, so a pickup that lost the race to another
	// grant reads this.
	ErrCodeTargetGone uint8 = 0x03
	// ErrCodeCannotBePicked is UIIT_MSG_STRGERR_CANNOT_BE_PICKED (01:39):
	// the same gate writes 0x1839 for one cause only - the drop object's
	// own pickable virtual (+0xD4) refusing. Another character's protected
	// drop is a different native byte (ErrCodeLockedByOther); the two were
	// once conflated here, which cost the specific message.
	ErrCodeCannotBePicked uint8 = 0x39
	// ErrCodeQuestGoalHeld is
	// UIIT_MSG_STRGERR_CANNOT_BE_PICKED_AT_QUEST_ACHIEVE_CONDITION
	// (01:74): the v1.188 server's 0x1874 for picking up a quest item
	// while every gathering goal asking for it already holds its
	// count; a mission whose item is given past the count never
	// refuses.
	ErrCodeQuestGoalHeld uint8 = 0x74
	// ErrCodeCannotBeDropped is UIIT_MSG_STRGERR_CANNOT_BE_DROPPED
	// (01:38, "The selected item is indisposable"): the ground-drop
	// refusal for an item that may never leave for the ground.
	ErrCodeCannotBeDropped uint8 = 0x38
	// ErrCodeCannotDealAtShop is UIIT_MSG_STRGERR_CANNOT_DEAL_AT_SHOP
	// (01:3B, "Cannot trade the selected item at the current shop"):
	// the notice the client has for a sale its shop refuses. Whether
	// the v1.150 client also refuses such a sale locally (canSell byte
	// clear) is untraced; the byte is the safe answer either way, and
	// a server-side refusal of the sale uses it.
	ErrCodeCannotDealAtShop uint8 = 0x3B
	// ErrCodeMagicCubeFull is UIIT_STT_MAGIC_CUBE_INVENTORY_FULL (01:8A):
	// deposit into a full Magic Cube (v1.696 client notice table at
	// client 0xbf42c0 index 123; issue #3906).
	ErrCodeMagicCubeFull uint8 = 0x8A
	// ErrCodeMagicCubeStoreSell is UIIT_STT_MAGIC_CUBE_STORE_SELL_ERROR
	// (01:8E): selling a non-empty Magic Cube to a merchant (v1.696
	// client notice table index 127; issue #3906).
	ErrCodeMagicCubeStoreSell uint8 = 0x8E
	// ErrCodeLockedByOther is UIIT_MSG_STRGERR_LOCKED_BY_OTHER_ONE
	// (01:12, banner + guide type 5): the drop is inside its ownership
	// window and this character is neither its owner nor entitled by the
	// party's distribution option. The same gate's tail writes 0x1812 for
	// exactly this (same party with the option bit may pass).
	ErrCodeLockedByOther uint8 = 0x12
	// ErrCodeCannotDropEquipped is the equipment-source ground-drop refusal
	// (01:6d). PINNED in v1.150: the drop-confirm dialog, the client's
	// CGInterface_RequestItemGroundDrop at client 0x0068D430, opens ONLY
	// for an inventory-bag source (kind 0x46, client 0x0068D49D); an
	// equipment source (kind 0x47) hits the notice arm inside
	// CGInterface_RequestItemGroundDrop itself (client 0x0068D606, raising
	// CGInterface_ShowSystemNotification category 01) and abandons
	// without ever composing the type-0x07 packet. So a stock client cannot
	// drop a worn item; a modified client can, and the server must refuse
	// it here (LANE-4, levelup wave; GROK-V4 seq 76, COORD sign-off seq 93).
	// The notice byte routes through the client's
	// CPSMission_OnInventoryItemUseAck0xB06D ->
	// CGInterface_ShowSystemNotification category 01,
	// where 01:6d resolves to UIIT_MSG_STRGERR_CANT_DROP_EQUIPED_ITEM_DIRECTLY
	// (guide type 5) - the same worn-item message the retail UI shows
	// locally, so the server refusal surfaces the retail notice with no
	// client work.
	ErrCodeCannotDropEquipped uint8 = 0x6D
)

// Object state channels carried by 0x3122's stateType byte (the
// client's CPSMission_OnEntityStateUpdate0x3122).
const (
	StateChannelLife   uint8 = 0
	StateChannelMove   uint8 = 1
	StateChannelBody   uint8 = 4
	StateChannelPvp    uint8 = 7
	StateChannelBattle uint8 = 8
	StateChannelScroll uint8 = 11
)

// Values for StateChannelLife.
const (
	LifeStateAlive uint8 = 1
	LifeStateDead  uint8 = 2
)

// Values for StateChannelMove. One shared motion enum: the client routes
// the value through CICharactor_ApplyMovementMode (client 0x858450), whose mode
// table handles exactly 0 (stand, motion state 3), 2 (walk, speed channel
// 0), 3 (run, speed channel 1) and 4 (sit, motion state 6); the paired
// CIFActionTabPanel_SetMotionStateIcon (client 58BBC0) jump table
// re-skins the toolbar for the same four values.
const (
	MoveStateStand uint8 = 0
	MoveStateWalk  uint8 = 2
	MoveStateRun   uint8 = 3
	MoveStateSit   uint8 = 4
)
