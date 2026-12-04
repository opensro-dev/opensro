/*
===========================================================================

guild.go - guild

===========================================================================
*/
package domain

// GuildRecord is one persisted guild row: the guild-level half of the
// client's 0x32C4 guild-info block (fold SGuildData_ReadGuildBlock_826610).
// Field widths mirror the pinned wire layout - u8 level, u32 GP, u32
// crest parameter, the mercenary attribute byte at +0x10
// (CNetProcessSecond_HandleGuildSoldierAttributeReply), retained as Byte10.
//
// Guilds deliberately do NOT live on any Character record: a guild is a
// cross-character entity, so it persists in the authority store's guilds /
// guild_members tables (the memos-table pattern), reached through the
// GuildStore door below. Character.GuildID is the FK pointing here.
type GuildRecord struct {
	ID             int64  `json:"id"`
	Name           string `json:"name"`
	Level          uint8  `json:"level"`
	GP             uint32 `json:"gp"`
	NoticeSubject  string `json:"noticeSubject"`
	NoticeContents string `json:"noticeContents"`
	// Introduce is the guild's About text (v1.696, #3917): written
	// through the introduce edit, shown by the later client's guild
	// window page and its fortress tooltip. Empty until a guild
	// writes one; records from before the field decode empty.
	Introduce  string `json:"introduce,omitempty"`
	CrestParam uint32 `json:"crestParam"`
	Byte10     uint8  `json:"byte10"`
	// WarCompensation is the gold guild wars owe the guild (v1.188 guild
	// +0x8C, paid to the master at a guild manager, by the server's compensation handlers).
	WarCompensation int64 `json:"warCompensation,omitempty"`
	// Vote is the open master release vote (guildvote.go), or nil.
	Vote *GuildVote `json:"vote,omitempty"`
	// Storage is the guild warehouse's gold and rows; its capacity follows
	// the level (GuildStorageCapacity), never the record.
	Storage *AccountStorage `json:"storage,omitempty"`
	// FoundedAtMs is when the guild was created (unix ms), the native
	// _Guild.FoundationDate column (the reference server's guild schema
	// registers it; SRO_VT_SHARD keeps it as smalldatetime, and _AllianceCreate
	// stamps a union's with GetDate()). The guild-create procedure is not in
	// the shard backup; that it stamps creation time as the union one does
	// is an INFERENCE. Zero for a guild created before store schema 26.
	FoundedAtMs int64 `json:"foundedAtMs,omitempty"`
}

// GuildMemberRecord is one guild membership row plus the read-model fields
// needed by the 0x32C4 block. CharID is the store character id (the same
// per-division watermark id every other lane keys by); JID is the wire member
// id the client folds.
//
// Level is a character-owned projection and is deliberately excluded from
// persistence. The authority store derives it from the current Character
// while it owns the read or write lock. Persisting a second mutable level in
// the guild row would let the guild roster rot after character progression.
// The offline flag is likewise derived from live session presence at encode
// time.
type GuildMemberRecord struct {
	CharID       int64  `json:"charId"`
	JID          uint32 `json:"jid"`
	Name         string `json:"name"`
	Grade        uint8  `json:"grade"`
	Level        uint8  `json:"-"`
	DonatedGP    uint32 `json:"donatedGp"`
	PermMask     uint32 `json:"permMask"`
	Dword30      uint32 `json:"dword30"`
	Dword34      uint32 `json:"dword34"`
	Dword38      uint32 `json:"dword38"`
	GrantName    string `json:"grantName"`
	RefObjID     uint32 `json:"refObjId"`
	FortressRole uint8  `json:"fortressRole"`
}

// GuildLeaderGrade is the master's member grade; GuildFortressRoleCommander
// is the fortress role the master alone holds. The retail
// _Guild_FnAddMember gives MemberClass 0 SiegeAuthority 1, and a master
// handover moves it (the v1.188 master handover, _Guild_Delegate_Master). The client's
// fortress windows gate on the role (GuildMember_IsFortressRole1), the
// server on the grade.
const (
	GuildLeaderGrade           uint8 = 0
	GuildFortressRoleCommander uint8 = 0x01
)

// GuildAuthorization describes the actor policy a guild command must satisfy
// while the authority store owns the aggregate.
type GuildAuthorization struct {
	RequiredPermission uint32
	LeaderOnly         bool
}

// GuildSnapshot is a coherent copy of a committed guild aggregate.
type GuildSnapshot struct {
	Guild   GuildRecord
	Members []GuildMemberRecord
}

// GuildRemovalResult carries the pre-removal audience and the member that
// left. The wire layer needs both to publish the resulting delta.
type GuildRemovalResult struct {
	Guild         GuildRecord
	RemovedMember GuildMemberRecord
	MembersBefore []GuildMemberRecord
}

// GuildDonationResult is the committed snapshot plus the donor's updated row.
type GuildDonationResult struct {
	Snapshot GuildSnapshot
	Donor    GuildMemberRecord
}

// GuildRefusal is the closed reason a guild command made no change.
//
// Authorization belongs inside the aggregate lock, but protocol handlers
// still need to distinguish an ordinary player refusal from corrupt stored
// ownership. Returning this domain value preserves both properties without
// leaking wire text or store implementation details across the boundary.
type GuildRefusal uint8

const (
	GuildRefusalNone GuildRefusal = iota
	GuildRefusalActorNotFound
	GuildRefusalDeletePending
	GuildRefusalNotMember
	GuildRefusalInconsistentMembership
	GuildRefusalPermissionDenied
	GuildRefusalLeaderRequired
	GuildRefusalUpdateRejected
	GuildRefusalGuildChanged
	GuildRefusalInvalidMember
	GuildRefusalRosterFull
	GuildRefusalAlreadyMember
	GuildRefusalTargetNotFound
	GuildRefusalSelfTarget
	GuildRefusalTargetLeader
	GuildRefusalLeaderCannotLeave
	GuildRefusalInvalidAmount
	GuildRefusalInsufficientPoints
	GuildRefusalNumericOverflow
	GuildRefusalMaxLevel
	GuildRefusalGPDeficit
	GuildRefusalGoldDeficit
	GuildRefusalNoCompensation
	GuildRefusalVoteOpen
	GuildRefusalVoteNotTime
	GuildRefusalNoVote
	GuildRefusalNotCandidate
	GuildRefusalVoteInProgress
	GuildRefusalWarActive
	// GuildRefusalStorageHeld: a member holds the guild warehouse, so the
	// guild cannot be dissolved (the dissolve door, after its war test).
	GuildRefusalStorageHeld
)

// Refused reports whether a command made no change.
/*
================
Refused
================
*/
func (refusal GuildRefusal) Refused() bool {
	return refusal != GuildRefusalNone
}

// GuildStore is the authority store's guild door (the guilds/guild_members
// tables' twin of LetterStore). The dirty unit is the WHOLE guild - the row
// plus its member set - committed as one whole-set replace, and the member
// SLICE ORDER is the wire order the 0x32C4 member loop emits.
type GuildStore interface {
	// Guild returns copies of the guild row and its member list in wire
	// order; ok=false when no such guild is stored.
	Guild(divisionID string, guildID int64) (GuildRecord, []GuildMemberRecord, bool)
	// GuildRecord returns the guild row alone, for callers that need no
	// member facts; ok=false when no such guild is stored. The full
	// Guild door builds the whole member view per call, and a caller
	// that discards it still pays for every member (#3126).
	GuildRecord(divisionID string, guildID int64) (GuildRecord, bool)
	// GuildMember returns ONE member's view - the stored row with its
	// live level resolved from the character record, exactly as that
	// member appears in Guild's list; ok=false when the guild or the
	// member is not stored, or the member's character record is gone.
	GuildMember(divisionID string, guildID int64, characterID int64) (GuildMemberRecord, bool)
	// GuildOfCharacter answers the guild a character is a MEMBER of
	// (resolved from the stored member sets, not from the character
	// record's FK); ok=false when the character belongs to none.
	GuildOfCharacter(divisionID string, characterID int64) (int64, bool)
	// UpdateGuildAs edits metadata or existing member fields. Actor
	// membership, lifecycle, FK coherence, and authorization are checked
	// under the same lock as the callback and commit. The callback cannot
	// change roster topology and must explicitly report a change.
	UpdateGuildAs(
		divisionID string,
		actorID int64,
		label string,
		authorization GuildAuthorization,
		update func(guild GuildRecord, members []GuildMemberRecord) (GuildRecord, []GuildMemberRecord, bool),
	) (GuildSnapshot, GuildRefusal)
	// CreateGuild is the ATOMIC creation door: allocate the division's
	// next guild id (watermark, never reused), install the guild row and
	// the leader's member row, and set leaderCharacter.GuildID - all in
	// ONE commit (two sequential doors would tear guild-vs-FK state on a
	// crash between them). The record's ID field is overwritten with the
	// allocated id, which is also returned. The error is for VALIDATION
	// only (case-insensitive name conflict, live non-pending grade-0
	// leader, and no existing membership); write failures follow the
	// door's fail-open rule.
	CreateGuild(divisionID string, guild GuildRecord, leader GuildMemberRecord, leaderCharacter *Character) (int64, error)
	// AddGuildMemberAs atomically revalidates the inviter's current
	// membership and permission in expectedGuildID, appends the member
	// row, and sets the joining character's GuildID FK.
	AddGuildMemberAs(
		divisionID string,
		expectedGuildID int64,
		actorID int64,
		requiredPermission uint32,
		member GuildMemberRecord,
	) (GuildSnapshot, GuildRefusal)
	// KickGuildMember atomically authorizes the actor, resolves the target
	// by exact member name, removes the non-leader target, and clears the
	// target character's GuildID FK.
	KickGuildMember(
		divisionID string,
		actorID int64,
		targetName string,
		requiredPermission uint32,
	) (GuildRemovalResult, GuildRefusal)
	// LeaveGuild atomically removes the acting non-leader and clears their
	// GuildID FK.
	LeaveGuild(divisionID string, actorID int64) (GuildRemovalResult, GuildRefusal)
	// DissolveGuildAs atomically requires the acting leader, deletes the
	// guild and member set, and clears every member character's GuildID FK.
	// It refuses in the v1.188 disband job's order: the leader, a running
	// war (GuildRefusalWarActive), then storageHeld - a member holding the
	// guild warehouse, live runtime state the caller reads
	// (GuildRefusalStorageHeld).
	DissolveGuildAs(divisionID string, actorID int64, storageHeld bool) (GuildSnapshot, GuildRefusal)
	// DonateGuildPoints is the ATOMIC guild-point donation door (the
	// 0x740F GP-donate job): debit the donating character's SP, credit
	// the guild's GP and the donor's member-row DonatedGP in ONE
	// commit. Every precondition re-validates under the store lock
	// (guild stored, member row present, character known, 1 <= amount
	// <= the character's SP, no u32 wrap). Returns the new guild GP and
	// the donor's new DonatedGP. A non-zero refusal means no mutation and
	// no commit.
	DonateGuildPoints(divisionID string, characterID int64, amount uint32) (GuildDonationResult, GuildRefusal)
	// CreditGuildPoints is the ATOMIC passive-accrual credit (issue
	// #4051): the credit half of DonateGuildPoints - guild GP and the
	// member row's DonatedGP rise in ONE commit - with NO SP debit,
	// because the points were already earned as SP by hunting. Every
	// precondition re-validates under the store lock exactly as the
	// donation door's (guild stored, member row present, amount >= 1,
	// no u32 wrap). A non-zero refusal means no mutation and no commit.
	CreditGuildPoints(divisionID string, characterID int64, amount uint32) (GuildDonationResult, GuildRefusal)
	// LevelUpGuildAs is the ATOMIC level-up door: the acting leader's
	// guild pays the next level's GP and the leader pays its gold, and the
	// level rises by one, in ONE commit. The refusals are the last level,
	// a GP deficit and a gold deficit.
	LevelUpGuildAs(divisionID string, actorID int64) (GuildSnapshot, GuildRefusal)
	// GuildGPHistory returns a copy of the guild's GP spend history,
	// newest first (guild_gp_history.go, #3917); nil when the guild is
	// unknown or nothing was spent yet. Spends the store's own doors
	// commit (level-up, mercenary attribute, fortress staff and forge)
	// are recorded inside those commits; callers that debit through
	// UpdateGuildAs record theirs with RecordGuildGPSpend once the
	// spend is final (a refunded debit must leave no entry).
	GuildGPHistory(divisionID string, guildID int64) []GuildGPHistoryEntry
	// RecordGuildGPSpend appends one spend to the guild's history in
	// its own commit. False when no such guild is stored, so a spend
	// whose guild vanished under it is dropped, never misfiled.
	RecordGuildGPSpend(divisionID string, guildID int64, entry GuildGPHistoryEntry) bool
	// ClaimWarCompensationAs is the ATOMIC compensation door: the acting
	// leader receives the gold the guild is owed and the debt clears, in
	// ONE commit. It answers the amount paid.
	ClaimWarCompensationAs(divisionID string, actorID int64) (int64, GuildRefusal)
	// OpenMasterReleaseVoteAs opens the acting member's guild vote when its
	// master has been gone GuildMasterAbsenceMs. seen answers a member's
	// last-seen time (now while online, 0 when never recorded).
	OpenMasterReleaseVoteAs(divisionID string, actorID int64, nowMs int64, seen func(characterID int64) int64) (GuildSnapshot, GuildRefusal)
	// CastGuildBallotAs places or moves the acting member's ballot.
	CastGuildBallotAs(divisionID string, actorID int64, voteID uint32, option uint8) (GuildVoteBallot, GuildRefusal)
	// CloseDueGuildVotes closes every vote past its end, electing where the
	// tally allows; the replaced master takes formerGrade and formerPerm.
	CloseDueGuildVotes(divisionID string, nowMs int64, formerGrade uint8, formerPerm uint32) []GuildVoteOutcome
	// TransactGuildStorageAs runs mutate on detached copies of the acting
	// member and their guild's warehouse; only the member's inventory and
	// gold and the warehouse commit, together, or nothing does.
	TransactGuildStorageAs(divisionID string, actorID int64, mutate func(next *Character, storage *AccountStorage) error) (AccountStorage, GuildRefusal, error)
}
