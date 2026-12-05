/*
===========================================================================

errors.go - the guild lanes' result-2 error codes

One low-byte code per guild refusal the v1.150 client words (category
0x10), with the reference server's trigger for each.

===========================================================================
*/

package guild

// v1.150 client 75F9B0/75C950 decodes result 2 and one error byte.
// The later research server uses u16 4Cxx errors; only the verified low-byte
// semantic contract is adapted here, never that later packet width.
const (
	// Reference server: missing guild; native v1.150 category 10:0D is silent.
	GuildErrNotMember byte = 0x0D
	// The reference server checks permission mask 10; the client
	// localizes the denial (CGInterface_ShowSystemNotification).
	GuildErrPermissionDenied byte = 0x1E
	// Existing create-length contract: the reference server covers empty names.
	GuildErrInvalidGuildNameLen byte = 0x18
	// Reference server comment and title checks; v1.150 68A8A0/68A8AA.
	GuildErrInvalidMasterCommentTitle byte = 0x22
	GuildErrInvalidMasterComment      byte = 0x23
	// Category 0x10 rows of 68A0xx (table index + 6): the guild level-up
	// answers (0xB3F0) and the per-level member cap.
	GuildErrMemberFull     byte = 0x13
	GuildErrMemberNotFound byte = 0x1D
	// GuildErrNoCompensation is 0xB140's 0x45 (UIIT_CTL_GUILDWAR_
	// NOTCOMPENSATION, client CPSMission_OnGuildWarCompensationResponse0xB140;
	// v1.188 0x4C45).
	GuildErrNoCompensation byte = 0x45
	// GuildErrManagerOutOfReach is the NPC-function range check's
	// 3: no selected guild manager in range.
	GuildErrManagerOutOfReach byte = 0x03
	// The release vote's guards: 0x38 UIIT_MSG_MRELEASEERR_NOTSECEDE (leave,
	// 0xB56E), 0x39 _NOTREMOVE (expel, 0xB4B1), 0x33 _NOTVOTETIME (0xB6DC,
	// 760270) and the v1.188 master release request's raw 0x37 for a vote already running.
	GuildErrVoteNoLeave        byte = 0x38
	GuildErrVoteNoExpel        byte = 0x39
	GuildErrVoteNotTime        byte = 0x33
	GuildErrVoteRunning        byte = 0x37
	GuildErrLevelUpFull        byte = 0x21
	GuildErrLevelUpGoldDeficit byte = 0x31
	GuildErrLevelUpGPDeficit   byte = 0x32
	// The manual GP donation's refusals, as the reference server's donate
	// validation answers them (the v1.150 client reads them as 0xB40F
	// result 2 in CNetProcess_OnResponse0xB40F, category 0x10): amount 0 ->
	// 0x02, not alive -> 0x07, not in a guild -> 0x0D, more than the
	// character's SP -> 0x32. Its guild-level arm (above 5 -> 0x02) cannot
	// fire: v1.150 guilds stop at level 5.
	GuildErrDonateInvalidAmount byte = 0x02
	// A donor who is not alive, checked after the amount and before the
	// guild, as the reference server orders it.
	GuildErrDonateNotAlive  byte = 0x07
	GuildErrDonateNotMember byte = 0x0D
	GuildErrDonateSPDeficit byte = 0x32
	// While a member holds the guild warehouse open, that member cannot
	// leave or be expelled and the guild cannot be dissolved; the
	// reference server refuses all three with this code (the v1.150
	// client names it UIIT_MSG_GUILD_WAREHOUSE_INTERRUPT).
	GuildErrStorageHeld byte = 0x48
	// A permission update that would clear the warehouse holder's
	// storage right is refused whole; the v1.150 client names it
	// UIIT_MSG_GUILD_WAREHOUSE_USE_ING.
	GuildErrStorageRightHeld byte = 0x4C
	// The fortress-war guild locks (#5330): the reference server
	// refuses the disband of a guild in the war (a request or a
	// fortress owned) with the low byte 0x74, of a guild holding a
	// fortress (owner or temporary holder) with 0x70, and the member
	// invite, the warehouse open and the kick of a guild fighting a
	// running war with 0x71, 0x72 and 0x73; the v1.150 client answers
	// the whole 0x70-0x77 band with the one not-allowed notice. The
	// invite lane has no result frame to carry 0x71 (invite.go), so
	// that refusal stays silent there.
	GuildErrFortressDisbandHolder byte = 0x70
	GuildErrFortressInviteWar     byte = 0x71
	GuildErrFortressStorageWar    byte = 0x72
	// The leave of a member of a guild fighting a running war hears
	// the same word as the warehouse open (0x72): the reference
	// server's leave handler answers that one word for the war arm,
	// ahead of the holder and vote arms.
	GuildErrFortressLeaveWar   byte = 0x72
	GuildErrFortressKickWar    byte = 0x73
	GuildErrFortressDisbandWar byte = 0x74
	// The fortress position grant's refusals (0xB65F result 2), in the
	// reference server's grant order; the v1.150 client reads them as
	// category 0x10 (CNetProcess_OnResponse0xB65F, client 768E0B) and
	// words them UIIT_MSG_FORT_POSITION_GRANT_FAIL_01..06.
	GuildErrPositionWar        byte = 0x5D // FAIL_01: war running, guild staked
	GuildErrPositionCommander  byte = 0x58 // FAIL_04: the commander role
	GuildErrPositionNotHeld    byte = 0x5C // FAIL_06: removing from a member without one
	GuildErrPositionOccupied   byte = 0x5A // FAIL_02: target holds a position already
	GuildErrPositionNoFortress byte = 0x5B // FAIL_05: 4/8/0x10 need a fortress held
	GuildErrPositionFull       byte = 0x59 // FAIL_03: the role's count limit reached
)

/*
================
EncodeGuildErrorResult

The category is supplied by the client opcode handler, not on the wire.
Wider per-opcode branches (e.g. B663/3C) require their own encoder.
================
*/
func EncodeGuildErrorResult(code byte) []byte { return []byte{2, code} }

// Not established by these constants: create duplicate/name-policy/database
// triggers, other guild mutators, direct/local dialogs and missing carriers.
// Notice client limits (127/1023) differ from the later server (128/2048).
// Do not reuse its out-of-range codes for those narrower limits without evidence.
