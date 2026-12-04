/*
===========================================================================

guilds.go - guilds

===========================================================================
*/
package store

// The guild plane's door (domain.GuildStore over the guilds and
// guild_members tables): the memos-door pattern with a two-part dirty
// unit - one guildKey marks the guild row AND its whole member set, and
// the commit rewrites both with a whole-set replace (replaceGuildTx).

import (
	"fmt"
	"math"
	"strings"
	"time"

	"opensro.online/server/internal/domain"
)

// guildGPHistorySchema is layout 20's addition (layout_steps.go,
// #3917): one row per guild holding its GP spend history as one JSON
// list, newest first (domain/guild_gp_history.go).
const guildGPHistorySchema = `
CREATE TABLE IF NOT EXISTS guild_gp_history (
  division TEXT    NOT NULL,
  guild_id INTEGER NOT NULL,
  record   TEXT    NOT NULL,
  PRIMARY KEY (division, guild_id)
);
`

// Guilds returns the guild door (domain.GuildStore over the guilds /
// guild_members tables). Same lifetime contract as Characters().
/*
================
Guilds
================
*/
func (s *Store) Guilds() domain.GuildStore {
	return storeGuildDoor{s: s}
}

type storeGuildDoor struct{ s *Store }

/*
================
markGuildLocked

Record one committed write to a guild: the dirty mark the commit
carries, plus the revision bump the tick's kept guild appearance keys
on. Every guild door that writes the row or its member set goes
through here. s.mu held.
================
*/
func (s *Store) markGuildLocked(key guildKey) {
	s.bumpGuildRevisionLocked(key)
	s.changes.guilds[key] = true
}

/*
================
noteGuildGPHistoryLocked

Record one committed GP spend on the guild's history: the entry goes
to the head of the list (newest first, capped at
domain.GuildGPHistoryRows) and the key joins the commit's dirty set,
so the history lands in the same transaction as the debit that
caused it. Doors whose debit runs in their own transaction (the
fortress staff hire, the item forge) write the row there instead and
publish the list to the map after their commit. s.mu held.
================
*/
func (s *Store) noteGuildGPHistoryLocked(divisionID string, guildID int64, entry domain.GuildGPHistoryEntry) {
	key := guildKey{division: divisionID, guildID: guildID}
	if s.guildGPHistory == nil {
		s.guildGPHistory = map[guildKey][]domain.GuildGPHistoryEntry{}
	}
	s.guildGPHistory[key] = domain.GuildGPHistoryPrepend(s.guildGPHistory[key], entry)
	s.changes.guildGPHistory[key] = true
}

/*
================
publishGuildGPHistoryLocked

Publish a history list a door's own transaction already wrote (the
fortress staff hire, the item forge): the map takes the list the
transaction committed, with no dirty mark of its own. s.mu held.
================
*/
func (s *Store) publishGuildGPHistoryLocked(key guildKey, entries []domain.GuildGPHistoryEntry) {
	if s.guildGPHistory == nil {
		s.guildGPHistory = map[guildKey][]domain.GuildGPHistoryEntry{}
	}
	s.guildGPHistory[key] = entries
}

/*
================
flushGuildGPHistoryTx

The commit's history leg (persistence.go): whole-list replace per
dirty key; the dirtyAll sweep rewrites every live list, the same
lossless answer as the guild rows.
================
*/
func (s *Store) flushGuildGPHistoryTx(tx sqlExecer) error {
	if s.changes.all {
		for key, entries := range s.guildGPHistory {
			if err := replaceGuildGPHistoryTx(tx, key.division, key.guildID, entries); err != nil {
				return err
			}
		}
		return nil
	}
	for key := range s.changes.guildGPHistory {
		if err := replaceGuildGPHistoryTx(tx, key.division, key.guildID, s.guildGPHistory[key]); err != nil {
			return err
		}
	}
	return nil
}

/*
================
GuildGPHistory

A copy of the guild's GP spend history, newest first; nil when the
guild is unknown or nothing was spent yet.
================
*/
func (door storeGuildDoor) GuildGPHistory(divisionID string, guildID int64) []domain.GuildGPHistoryEntry {
	door.s.mu.RLock()
	defer door.s.mu.RUnlock()
	entries := door.s.guildGPHistory[guildKey{division: divisionID, guildID: guildID}]
	if len(entries) == 0 {
		return nil
	}
	out := make([]domain.GuildGPHistoryEntry, len(entries))
	copy(out, entries)
	return out
}

/*
================
RecordGuildGPSpend

Append one spend in its own commit, for a caller whose debit another
door already committed (the UpdateGuildAs spenders): the spend is
final when this runs, so a refunded debit never reaches it. False
when no such guild is stored.
================
*/
func (door storeGuildDoor) RecordGuildGPSpend(divisionID string, guildID int64, entry domain.GuildGPHistoryEntry) bool {
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.guilds[divisionID][guildID]; !ok {
		return false
	}
	s.noteGuildGPHistoryLocked(divisionID, guildID, entry)
	s.finishDoorLocked(fmt.Sprintf("guild-gp-history %s/%d", divisionID, guildID), false, nil)
	return true
}

/*
================
bumpGuildRevisionLocked

Move only the guild's commit count, without the dirty mark, for a
door that persisted the guild rows itself (the applied rename's own
transaction); see bumpCharacterRevisionLocked. s.mu held.
================
*/
func (s *Store) bumpGuildRevisionLocked(key guildKey) {
	if s.guildRevisions == nil {
		s.guildRevisions = map[guildKey]uint64{}
	}
	s.guildRevisions[key]++
}

/*
================
GuildRevision

The guild's committed-write count, for presentation caches that keep
a resolved guild half between ticks: the count moves exactly when a
guild door commits a write to the row or its member set, so a kept
half is re-resolved on the first snapshot after any guild change.
ok=false when no such guild is stored (never created, or dissolved).
================
*/
func (door storeGuildDoor) GuildRevision(divisionID string, guildID int64) (uint64, bool) {
	door.s.mu.RLock()
	defer door.s.mu.RUnlock()
	if _, ok := door.s.guilds[divisionID][guildID]; !ok {
		return 0, false
	}
	return door.s.guildRevisions[guildKey{division: divisionID, guildID: guildID}], true
}

// Guild returns copies of the guild row and its member list in wire order;
// ok=false when no such guild is stored.
/*
================
Guild
================
*/
func (door storeGuildDoor) Guild(divisionID string, guildID int64) (domain.GuildRecord, []domain.GuildMemberRecord, bool) {
	door.s.mu.RLock()
	defer door.s.mu.RUnlock()
	guild, ok := door.s.guilds[divisionID][guildID]
	if !ok {
		return domain.GuildRecord{}, nil, false
	}
	members, coherent := door.guildMemberViewsLocked(
		divisionID,
		guildID,
		door.s.guildMembers[divisionID][guildID],
	)
	if !coherent {
		return domain.GuildRecord{}, nil, false
	}
	return guild, members, true
}

/*
================
GuildRecord

The guild row alone (#3126): the full door's member view is the cost
of a lookup, and record-only callers (the guild name a fortress or a
mercenary presentation resolves, an admission existence check) paid
it per call for a slice they discard.
================
*/
func (door storeGuildDoor) GuildRecord(divisionID string, guildID int64) (domain.GuildRecord, bool) {
	door.s.mu.RLock()
	defer door.s.mu.RUnlock()
	guild, ok := door.s.guilds[divisionID][guildID]
	if !ok {
		return domain.GuildRecord{}, false
	}
	return guild, true
}

/*
================
GuildMember

One member's view (#3126): the same row Guild's list carries for that
member, live level included, without building the other members'
views. The appearance path resolves one peer per lookup and scanned
the fresh slice for it. A member whose character record is gone
answers not-ok, the coherence the full view demands; the store's own
doors never leave one behind (the deletion reaper refuses a character
that still belongs to a guild), so per-member coherence answers the
same as the whole set on every reachable state.
================
*/
func (door storeGuildDoor) GuildMember(divisionID string, guildID int64, characterID int64) (domain.GuildMemberRecord, bool) {
	door.s.mu.RLock()
	defer door.s.mu.RUnlock()
	if _, ok := door.s.guilds[divisionID][guildID]; !ok {
		return domain.GuildMemberRecord{}, false
	}
	for _, member := range door.s.guildMembers[divisionID][guildID] {
		if member.CharID != characterID {
			continue
		}
		character := door.s.characterByIDLocked(divisionID, member.CharID)
		if character == nil {
			return domain.GuildMemberRecord{}, false
		}
		member.Level = guildMemberLevel(character)
		return member, true
	}
	return domain.GuildMemberRecord{}, false
}

// GuildOfCharacter answers the guild a character is a MEMBER of, resolved
// from the stored member sets (the honest source: the character record's
// GuildID FK points here, never the other way around).
/*
================
GuildOfCharacter
================
*/
func (door storeGuildDoor) GuildOfCharacter(divisionID string, characterID int64) (int64, bool) {
	door.s.mu.RLock()
	defer door.s.mu.RUnlock()
	for guildID, members := range door.s.guildMembers[divisionID] {
		for _, member := range members {
			if member.CharID == characterID {
				return guildID, true
			}
		}
	}
	return 0, false
}

// UpdateGuildAs is the existing-guild metadata/member-field command door.
// Authorization and the update execute under the same store lock; roster
// topology cannot pass through this callback.
/*
================
UpdateGuildAs
================
*/
func (door storeGuildDoor) UpdateGuildAs(
	divisionID string,
	actorID int64,
	label string,
	authorization domain.GuildAuthorization,
	update func(
		guild domain.GuildRecord,
		members []domain.GuildMemberRecord,
	) (domain.GuildRecord, []domain.GuildMemberRecord, bool),
) (domain.GuildSnapshot, domain.GuildRefusal) {
	var refused domain.GuildSnapshot
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()

	guildID, guild, liveMembers, _, _, refusal :=
		door.authorizedGuildActorLocked(divisionID, actorID, authorization)
	if refusal.Refused() {
		return refused, refusal
	}

	if update == nil {
		return refused, domain.GuildRefusalUpdateRejected
	}
	snapshot := make([]domain.GuildMemberRecord, len(liveMembers))
	copy(snapshot, liveMembers)
	nextGuild, nextMembers, changed := update(guild, snapshot)
	if !changed || !door.validGuildUpdateLocked(
		divisionID,
		guildID,
		liveMembers,
		nextGuild,
		nextMembers,
	) {
		return refused, domain.GuildRefusalUpdateRejected
	}

	storedMembers := guildMembersForStorage(nextMembers)
	s.guilds[divisionID][guildID] = nextGuild
	s.guildMembers[divisionID][guildID] = storedMembers
	s.markGuildLocked(guildKey{division: divisionID, guildID: guildID})
	s.commitLocked(label)

	committedMembers, coherent := door.guildMemberViewsLocked(divisionID, guildID, storedMembers)
	if !coherent {
		return refused, domain.GuildRefusalInconsistentMembership
	}
	return domain.GuildSnapshot{
		Guild:   nextGuild,
		Members: committedMembers,
	}, domain.GuildRefusalNone
}

// CreateGuild is the ATOMIC guild-creation door: the guild row, the
// leader's member row, the leader character's GuildID FK and the guild-id
// watermark all move under ONE lock hold and commit in ONE transaction.
// Two sequential guild/character doors would not be
// atomic - a crash between the commits tears guild-vs-FK state, which is
// exactly the torn state the FK's dangling-link guard logs loud about.
//
// The guild id allocates from the per-division watermark (next_char_id's
// twin: allocate, increment, never reuse), falling back to
// max(live guild id)+1 for a division whose watermark was never seeded
// (a fresh empty environment). The returned id is also written into the
// installed guild record and the leader character's FK.
//
// The error is for VALIDATION only (the CreateCharacter posture): a
// case-insensitive name conflict among the division's guilds refuses
// before any mutation - EqualFold, the same uniqueness rule
// CreateCharacter applies to character names (a DECISION documented in
// internal/game/social/guild; no native pin exists for guild-name collation). Write
// failures follow the door's fail-open-loud rule like every other commit.
/*
================
CreateGuild
================
*/
func (door storeGuildDoor) CreateGuild(divisionID string, guild domain.GuildRecord, leader domain.GuildMemberRecord, leaderCharacter *domain.Character) (int64, error) {
	s := door.s
	if leaderCharacter == nil {
		return 0, fmt.Errorf("nil leader character")
	}
	if strings.TrimSpace(guild.Name) == "" {
		return 0, fmt.Errorf("guild name empty")
	}
	if len(guild.Name) > domain.GuildNameMaxBytes ||
		len(guild.NoticeSubject) > domain.GuildNoticeSubjectBytes ||
		len(guild.NoticeContents) > domain.GuildNoticeBodyBytes {
		return 0, fmt.Errorf("guild record exceeds native string bounds")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if actualDivision, known := s.charDivision[leaderCharacter]; !known || actualDivision != divisionID {
		return 0, fmt.Errorf("leader character %q is not live in division %s", leaderCharacter.Name, divisionID)
	}
	if leader.CharID != leaderCharacter.ID {
		return 0, fmt.Errorf("leader member id %d does not match character id %d", leader.CharID, leaderCharacter.ID)
	}
	if leader.Name != leaderCharacter.Name {
		return 0, fmt.Errorf("leader member name %q does not match character name %q", leader.Name, leaderCharacter.Name)
	}
	if leader.Grade != 0 {
		return 0, fmt.Errorf("leader member grade %d must be 0", leader.Grade)
	}
	if leaderCharacter.DeletePending {
		return 0, fmt.Errorf("leader character %q is pending deletion", leaderCharacter.Name)
	}
	if leaderCharacter.GuildID != nil {
		return 0, fmt.Errorf("leader character %q already belongs to guild %d", leaderCharacter.Name, *leaderCharacter.GuildID)
	}
	if existingGuildID, joined := door.guildOfCharacterLocked(divisionID, leaderCharacter.ID); joined {
		return 0, fmt.Errorf("leader character %q already has a member row in guild %d", leaderCharacter.Name, existingGuildID)
	}
	for _, existing := range s.guilds[divisionID] {
		if strings.EqualFold(existing.Name, guild.Name) {
			return 0, fmt.Errorf("guild %q already exists in division %s", guild.Name, divisionID)
		}
	}
	id := s.meta.NextGuildID[divisionID]
	if id < 1 {
		id = s.maxGuildIDLocked(divisionID) + 1
	}
	if id < 1 || id > domain.MaxGuildID {
		return 0, fmt.Errorf("guild id space exhausted for division %s (next %d, maximum %d)", divisionID, id, domain.MaxGuildID)
	}
	guild.ID = id
	// The store stamps the founding time itself, as the native procedure
	// does in the database (GuildRecord.FoundedAtMs).
	guild.FoundedAtMs = s.now().UnixMilli()
	if err := validateGuildRecord(guild); err != nil {
		return 0, err
	}
	if len(leader.GrantName) > domain.GuildGrantNameMaxBytes {
		return 0, fmt.Errorf("leader grant name exceeds %d bytes", domain.GuildGrantNameMaxBytes)
	}
	if s.guilds[divisionID] == nil {
		s.guilds[divisionID] = map[int64]domain.GuildRecord{}
	}
	if s.guildMembers[divisionID] == nil {
		s.guildMembers[divisionID] = map[int64][]domain.GuildMemberRecord{}
	}
	s.guilds[divisionID][id] = guild
	s.guildMembers[divisionID][id] = guildMembersForStorage(
		[]domain.GuildMemberRecord{leader},
	)
	s.beginDoorLocked(leaderCharacter)
	leaderCharacter.GuildID = &id
	s.meta.NextGuildID[divisionID] = id + 1
	s.markGuildLocked(guildKey{division: divisionID, guildID: id})
	s.changes.nextGuildID[divisionID] = true
	s.finishDoorLocked("guild-create "+guild.Name, false, []*domain.Character{leaderCharacter})
	return id, nil
}

// KickGuildMember authorizes and applies one exact-name kick under one lock.
/*
================
KickGuildMember
================
*/
func (door storeGuildDoor) KickGuildMember(
	divisionID string,
	actorID int64,
	targetName string,
	requiredPermission uint32,
) (domain.GuildRemovalResult, domain.GuildRefusal) {
	var refused domain.GuildRemovalResult
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()

	guildID, guild, members, _, _, refusal :=
		door.authorizedGuildActorLocked(
			divisionID,
			actorID,
			domain.GuildAuthorization{RequiredPermission: requiredPermission},
		)
	if refusal.Refused() {
		return refused, refusal
	}
	targetIndex := -1
	for i := range members {
		if members[i].Name == targetName {
			targetIndex = i
			break
		}
	}
	if targetIndex < 0 {
		return refused, domain.GuildRefusalTargetNotFound
	}
	if members[targetIndex].CharID == actorID {
		return refused, domain.GuildRefusalSelfTarget
	}
	if members[targetIndex].Grade == 0 {
		return refused, domain.GuildRefusalTargetLeader
	}
	if guild.Vote != nil && guild.Vote.Involves(members[targetIndex].JID) {
		return refused, domain.GuildRefusalVoteInProgress
	}
	return door.removeGuildMemberLocked(
		divisionID,
		guildID,
		guild,
		members,
		targetIndex,
		"guild-kick-member",
	)
}

// LeaveGuild removes the acting non-leader under the same authority lock that
// proves their current membership and FK.
/*
================
LeaveGuild
================
*/
func (door storeGuildDoor) LeaveGuild(
	divisionID string,
	actorID int64,
) (domain.GuildRemovalResult, domain.GuildRefusal) {
	var refused domain.GuildRemovalResult
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()

	guildID, guild, members, actorIndex, _, refusal :=
		door.authorizedGuildActorLocked(divisionID, actorID, domain.GuildAuthorization{})
	if refusal.Refused() {
		return refused, refusal
	}
	if members[actorIndex].Grade == 0 {
		return refused, domain.GuildRefusalLeaderCannotLeave
	}
	if guild.Vote != nil && guild.Vote.Involves(members[actorIndex].JID) {
		return refused, domain.GuildRefusalVoteInProgress
	}
	return door.removeGuildMemberLocked(
		divisionID,
		guildID,
		guild,
		members,
		actorIndex,
		"guild-leave",
	)
}

// AddGuildMemberAs authorizes the inviter and installs the member row plus
// joining character FK under one lock.
/*
================
AddGuildMemberAs
================
*/
func (door storeGuildDoor) AddGuildMemberAs(
	divisionID string,
	expectedGuildID int64,
	actorID int64,
	requiredPermission uint32,
	member domain.GuildMemberRecord,
) (domain.GuildSnapshot, domain.GuildRefusal) {
	var refused domain.GuildSnapshot
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()

	guildID, guild, members, _, _, refusal :=
		door.authorizedGuildActorLocked(
			divisionID,
			actorID,
			domain.GuildAuthorization{RequiredPermission: requiredPermission},
		)
	if refusal.Refused() {
		return refused, refusal
	}
	if guildID != expectedGuildID {
		return refused, domain.GuildRefusalGuildChanged
	}
	if member.Grade == 0 {
		return refused, domain.GuildRefusalInvalidMember
	}
	if len(members) >= min(domain.GuildMemberMaxCount, domain.GuildMemberCapacity(guild.Level)) {
		return refused, domain.GuildRefusalRosterFull
	}
	for _, existing := range members {
		if existing.CharID == member.CharID || existing.JID == member.JID {
			return refused, domain.GuildRefusalAlreadyMember
		}
	}
	joiner := s.characterByIDLocked(divisionID, member.CharID)
	if joiner == nil || joiner.DeletePending || member.Name != joiner.Name ||
		len(member.GrantName) > domain.GuildGrantNameMaxBytes {
		return refused, domain.GuildRefusalInvalidMember
	}
	if joiner.GuildID != nil {
		return refused, domain.GuildRefusalAlreadyMember
	}
	if _, joined := door.guildOfCharacterLocked(divisionID, joiner.ID); joined {
		return refused, domain.GuildRefusalAlreadyMember
	}
	// Copy-then-swap: the fresh slice replaces the live one, so a member
	// list a concurrent Guild() call copied keeps its view.
	next := make([]domain.GuildMemberRecord, len(members), len(members)+1)
	copy(next, members)
	next = append(next, member)
	storedMembers := guildMembersForStorage(next)
	s.guildMembers[divisionID][guildID] = storedMembers
	id := guildID
	s.beginDoorLocked(joiner)
	joiner.GuildID = &id
	s.markGuildLocked(guildKey{division: divisionID, guildID: guildID})
	s.finishDoorLocked(fmt.Sprintf("guild-add-member %s/%d", divisionID, guildID), false, []*domain.Character{joiner})

	committedMembers, coherent := door.guildMemberViewsLocked(divisionID, guildID, storedMembers)
	if !coherent {
		return refused, domain.GuildRefusalInconsistentMembership
	}
	return domain.GuildSnapshot{
		Guild:   guild,
		Members: committedMembers,
	}, domain.GuildRefusalNone
}

// DissolveGuildAs authorizes the acting leader and dissolves the coherent
// aggregate under one lock. Any FK drift refuses the entire command.
/*
================
DissolveGuildAs
================
*/
func (door storeGuildDoor) DissolveGuildAs(
	divisionID string,
	actorID int64,
	storageHeld bool,
) (domain.GuildSnapshot, domain.GuildRefusal) {
	var refused domain.GuildSnapshot
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()

	guildID, guild, members, _, _, refusal :=
		door.authorizedGuildActorLocked(
			divisionID,
			actorID,
			domain.GuildAuthorization{LeaderOnly: true},
		)
	if refusal.Refused() {
		return refused, refusal
	}
	// The server's disband check refuses disbanding while the guild has any war enemy.
	var warCount int
	if err := s.syncDBLocked().QueryRow("SELECT count(*) FROM guild_wars WHERE division = ? AND (guild_a = ? OR guild_b = ?)", divisionID, guildID, guildID).Scan(&warCount); err != nil {
		s.recordWriteFailureLocked("guild-dissolve-war-check", err)
		return refused, domain.GuildRefusalUpdateRejected
	}
	if warCount != 0 {
		return refused, domain.GuildRefusalWarActive
	}
	// Then the storage-user test: the disband job checks the warehouse
	// holder after the master and war arms, so a guild at war with its
	// room held hears the war answer (#4710).
	if storageHeld {
		return refused, domain.GuildRefusalStorageHeld
	}
	memberCharacters := make([]*domain.Character, 0, len(members))
	for _, member := range members {
		character := s.characterByIDLocked(divisionID, member.CharID)
		if character == nil ||
			character.GuildID == nil ||
			*character.GuildID != guildID {
			return refused, domain.GuildRefusalInconsistentMembership
		}
		memberCharacters = append(memberCharacters, character)
	}
	delete(s.guilds[divisionID], guildID)
	delete(s.guildMembers[divisionID], guildID)
	key := guildKey{division: divisionID, guildID: guildID}
	// A retained dirty mark from an earlier FAILED commit would now
	// point at no live row and fail every commit; the DELETE-only set
	// subsumes it (deleting the rows persists strictly more than
	// re-writing their last pre-dissolve state would have).
	delete(s.changes.guilds, key)
	delete(s.guildRevisions, key)
	// The spend history is the guild's own record (#3917): it goes with
	// the guild, and a pending history mark must not rewrite its row
	// after the delete.
	delete(s.guildGPHistory, key)
	delete(s.changes.guildGPHistory, key)
	s.guildViewMu.Lock()
	delete(s.guildViews, key)
	s.guildViewMu.Unlock()
	s.changes.dissolvedGuild[key] = true
	s.beginDoorLocked(memberCharacters...)
	for _, character := range memberCharacters {
		character.GuildID = nil
	}
	s.finishDoorLocked(fmt.Sprintf("guild-dissolve %s/%d", divisionID, guildID), false, memberCharacters)

	resultMembers := make([]domain.GuildMemberRecord, len(members))
	copy(resultMembers, members)
	return domain.GuildSnapshot{
		Guild:   guild,
		Members: resultMembers,
	}, domain.GuildRefusalNone
}

// DonateGuildPoints is the ATOMIC guild-point donation door (the 0x740F
// GP-donate job): debit the donating character's SP, credit the guild
// row's GP and the donor's member-row DonatedGP - all under ONE lock
// hold and ONE commit (the CreateGuild rationale: two sequential doors
// would tear SP-vs-GP state on a crash between commits, minting or
// destroying points). The character resolves by id INSIDE the door and
// every precondition re-validates under the lock (the AddGuildMemberAs
// posture - the caller's pre-checks ran without it): guild stored,
// donor's member row present, character record known, amount >= 1,
// amount <= the character's SP (nil or negative SP reads as 0), and
// neither the guild GP nor the member DonatedGP u32 may wrap. Returns
// the new guild GP and the donor's new DonatedGP; a non-zero refusal
// means no mutation and no commit.
/*
================
DonateGuildPoints
================
*/
func (door storeGuildDoor) DonateGuildPoints(
	divisionID string,
	characterID int64,
	amount uint32,
) (domain.GuildDonationResult, domain.GuildRefusal) {
	return door.moveGuildPoints(divisionID, characterID, amount, true)
}

// CreditGuildPoints is the passive-accrual credit (issue #4051): the
// hunted-SP flush lands here. Same door, same lock, same commit shape
// as DonateGuildPoints, but nothing is debited - the SP were earned
// and spent into SP by the progression mint already.
/*
================
CreditGuildPoints
================
*/
func (door storeGuildDoor) CreditGuildPoints(
	divisionID string,
	characterID int64,
	amount uint32,
) (domain.GuildDonationResult, domain.GuildRefusal) {
	return door.moveGuildPoints(divisionID, characterID, amount, false)
}

/*
================
moveGuildPoints

The one GP-credit body both doors share: guild GP and the member row's
DonatedGP rise together under one lock hold and one commit. debitSP
(the manual 0x740F donation) also takes the amount from the character's
SP in the same commit; the accrual credit (debitSP=false) never
touches SP. Every precondition re-validates under the lock; a refusal
means no mutation and no commit.
================
*/
func (door storeGuildDoor) moveGuildPoints(
	divisionID string,
	characterID int64,
	amount uint32,
	debitSP bool,
) (domain.GuildDonationResult, domain.GuildRefusal) {
	var refused domain.GuildDonationResult
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()

	guildID, guild, members, memberIndex, donor, refusal :=
		door.authorizedGuildActorLocked(
			divisionID,
			characterID,
			domain.GuildAuthorization{},
		)
	if refusal.Refused() {
		return refused, refusal
	}
	sp := int64(0)
	if donor.SkillPoints != nil && *donor.SkillPoints > 0 {
		sp = *donor.SkillPoints
	}
	if amount < 1 {
		return refused, domain.GuildRefusalInvalidAmount
	}
	if debitSP && int64(amount) > sp {
		return refused, domain.GuildRefusalInsufficientPoints
	}
	if guild.GP > 0xffffffff-amount || members[memberIndex].DonatedGP > 0xffffffff-amount {
		return refused, domain.GuildRefusalNumericOverflow
	}
	// Copy-then-swap on the member slice (the RemoveGuildMember rule:
	// a list a concurrent Guild() call copied keeps its view).
	next := make([]domain.GuildMemberRecord, len(members))
	copy(next, members)
	next[memberIndex].DonatedGP += amount
	guild.GP += amount
	s.guilds[divisionID][guildID] = guild
	storedMembers := guildMembersForStorage(next)
	s.guildMembers[divisionID][guildID] = storedMembers
	s.markGuildLocked(guildKey{division: divisionID, guildID: guildID})
	label := "guild-gp-accrual"
	var donors []*domain.Character
	if debitSP {
		s.beginDoorLocked(donor)
		remaining := sp - int64(amount)
		donor.SkillPoints = &remaining
		donors = append(donors, donor)
		label = "guild-gp-donate"
	}
	s.finishDoorLocked(fmt.Sprintf("%s %s/%d", label, divisionID, guildID), false, donors)

	committedMembers, coherent := door.guildMemberViewsLocked(divisionID, guildID, storedMembers)
	if !coherent {
		return refused, domain.GuildRefusalInconsistentMembership
	}
	return domain.GuildDonationResult{
		Snapshot: domain.GuildSnapshot{
			Guild:   guild,
			Members: committedMembers,
		},
		Donor: committedMembers[memberIndex],
	}, domain.GuildRefusalNone
}

// LevelUpGuildAs is the ATOMIC level-up door (the guild manager's 0x73F0,
// v1.188 0x70FA -> guild job 9): the acting
// leader's guild pays the next level's GP, the leader pays its gold, and
// the level rises by one, under ONE lock hold and ONE commit. The server's check tests
// the gold (0x4C31) before the GP (0x4C32).
/*
================
LevelUpGuildAs
================
*/
func (door storeGuildDoor) LevelUpGuildAs(divisionID string, actorID int64) (domain.GuildSnapshot, domain.GuildRefusal) {
	var refused domain.GuildSnapshot
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()

	guildID, guild, members, _, leader, refusal := door.authorizedGuildActorLocked(
		divisionID, actorID, domain.GuildAuthorization{LeaderOnly: true})
	if refusal.Refused() {
		return refused, refusal
	}
	cost, ok := domain.GuildLevelUpCostAt(guild.Level)
	if !ok {
		return refused, domain.GuildRefusalMaxLevel
	}
	if leader.Gold == nil || *leader.Gold < cost.Gold {
		return refused, domain.GuildRefusalGoldDeficit
	}
	if guild.GP < cost.GP {
		return refused, domain.GuildRefusalGPDeficit
	}
	s.beginDoorLocked(leader)
	gold := *leader.Gold - cost.Gold
	leader.Gold = &gold
	guild.GP -= cost.GP
	guild.Level++
	s.noteGuildGPHistoryLocked(divisionID, guildID, domain.GuildGPHistoryEntry{
		CharacterID: actorID, Name: leader.Name, Amount: cost.GP,
		Category: domain.GuildGPHistoryGrowth, AtMs: time.Now().UnixMilli()})
	s.guilds[divisionID][guildID] = guild
	s.markGuildLocked(guildKey{division: divisionID, guildID: guildID})
	s.finishDoorLocked(fmt.Sprintf("guild-level-up %s/%d", divisionID, guildID), false, []*domain.Character{leader})
	return domain.GuildSnapshot{Guild: guild, Members: members}, domain.GuildRefusalNone
}

// ClaimWarCompensationAs is the ATOMIC compensation door (the guild
// manager's 0x73F7, v1.188 0x7113 -> guild job 0x1E): the acting
// leader is paid what guild wars owe the guild and the debt clears, under
// ONE lock hold and ONE commit. Nothing owed refuses (0x4C45).
/*
================
ClaimWarCompensationAs
================
*/
func (door storeGuildDoor) ClaimWarCompensationAs(divisionID string, actorID int64) (int64, domain.GuildRefusal) {
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()

	guildID, guild, _, _, leader, refusal := door.authorizedGuildActorLocked(
		divisionID, actorID, domain.GuildAuthorization{LeaderOnly: true})
	if refusal.Refused() {
		return 0, refusal
	}
	amount := guild.WarCompensation
	if amount <= 0 {
		return 0, domain.GuildRefusalNoCompensation
	}
	gold := int64(0)
	if leader.Gold != nil {
		gold = *leader.Gold
	}
	if gold > math.MaxInt64-amount {
		return 0, domain.GuildRefusalNumericOverflow
	}
	gold += amount
	s.beginDoorLocked(leader)
	leader.Gold = &gold
	guild.WarCompensation = 0
	s.guilds[divisionID][guildID] = guild
	s.markGuildLocked(guildKey{division: divisionID, guildID: guildID})
	s.finishDoorLocked(fmt.Sprintf("guild-war-compensation %s/%d", divisionID, guildID), false, []*domain.Character{leader})
	return amount, domain.GuildRefusalNone
}

/*
================
guildOfCharacterLocked
================
*/
func (door storeGuildDoor) guildOfCharacterLocked(
	divisionID string,
	characterID int64,
) (int64, bool) {
	for guildID, members := range door.s.guildMembers[divisionID] {
		for _, member := range members {
			if member.CharID == characterID {
				return guildID, true
			}
		}
	}
	return 0, false
}

/*
================
authorizedGuildActorLocked
================
*/
func (door storeGuildDoor) authorizedGuildActorLocked(
	divisionID string,
	actorID int64,
	authorization domain.GuildAuthorization,
) (
	guildID int64,
	guild domain.GuildRecord,
	members []domain.GuildMemberRecord,
	actorIndex int,
	actor *domain.Character,
	refusal domain.GuildRefusal,
) {
	actor = door.s.characterByIDLocked(divisionID, actorID)
	if actor == nil {
		return 0, domain.GuildRecord{}, nil, -1, nil, domain.GuildRefusalActorNotFound
	}
	if actor.DeletePending {
		return 0, domain.GuildRecord{}, nil, -1, nil, domain.GuildRefusalDeletePending
	}
	if actor.GuildID == nil {
		return 0, domain.GuildRecord{}, nil, -1, nil, domain.GuildRefusalNotMember
	}
	guildID, joined := door.guildOfCharacterLocked(divisionID, actorID)
	if !joined || *actor.GuildID != guildID {
		return 0, domain.GuildRecord{}, nil, -1, nil, domain.GuildRefusalInconsistentMembership
	}
	guild, exists := door.s.guilds[divisionID][guildID]
	if !exists {
		return 0, domain.GuildRecord{}, nil, -1, nil, domain.GuildRefusalInconsistentMembership
	}
	members, coherent := door.guildMemberViewsLocked(
		divisionID,
		guildID,
		door.s.guildMembers[divisionID][guildID],
	)
	if !coherent {
		return 0, domain.GuildRecord{}, nil, -1, nil, domain.GuildRefusalInconsistentMembership
	}
	actorIndex = -1
	for i := range members {
		if members[i].CharID == actorID {
			actorIndex = i
			break
		}
	}
	if actorIndex < 0 {
		return 0, domain.GuildRecord{}, nil, -1, nil, domain.GuildRefusalInconsistentMembership
	}
	actorMember := members[actorIndex]
	if authorization.RequiredPermission != 0 &&
		actorMember.PermMask&authorization.RequiredPermission == 0 {
		return 0, domain.GuildRecord{}, nil, -1, nil, domain.GuildRefusalPermissionDenied
	}
	if authorization.LeaderOnly && actorMember.Grade != 0 {
		return 0, domain.GuildRecord{}, nil, -1, nil, domain.GuildRefusalLeaderRequired
	}
	return guildID, guild, members, actorIndex, actor, domain.GuildRefusalNone
}

/*
================
validGuildUpdateLocked
================
*/
func (door storeGuildDoor) validGuildUpdateLocked(
	divisionID string,
	guildID int64,
	liveMembers []domain.GuildMemberRecord,
	nextGuild domain.GuildRecord,
	nextMembers []domain.GuildMemberRecord,
) bool {
	if validateGuildRecord(nextGuild) != nil ||
		len(nextMembers) != len(liveMembers) {
		return false
	}
	// The founding time is the store's, stamped once at creation: no
	// update may move it.
	if nextGuild.FoundedAtMs != door.s.guilds[divisionID][guildID].FoundedAtMs {
		return false
	}
	for otherID, other := range door.s.guilds[divisionID] {
		if otherID != guildID && strings.EqualFold(other.Name, nextGuild.Name) {
			return false
		}
	}

	leaders := 0
	seenJIDs := make(map[uint32]bool, len(nextMembers))
	for i, member := range nextMembers {
		if member.CharID != liveMembers[i].CharID {
			return false
		}
		character := door.s.characterByIDLocked(divisionID, member.CharID)
		if character == nil ||
			character.DeletePending ||
			character.GuildID == nil ||
			*character.GuildID != guildID ||
			member.Name != character.Name ||
			len(member.GrantName) > domain.GuildGrantNameMaxBytes ||
			seenJIDs[member.JID] {
			return false
		}
		seenJIDs[member.JID] = true
		if member.Grade == 0 {
			leaders++
		}
	}
	return leaders == 1
}

/*
================
removeGuildMemberLocked
================
*/
func (door storeGuildDoor) removeGuildMemberLocked(
	divisionID string,
	guildID int64,
	guild domain.GuildRecord,
	members []domain.GuildMemberRecord,
	targetIndex int,
	label string,
) (domain.GuildRemovalResult, domain.GuildRefusal) {
	var refused domain.GuildRemovalResult
	if targetIndex < 0 || targetIndex >= len(members) {
		return refused, domain.GuildRefusalTargetNotFound
	}
	target := members[targetIndex]
	character := door.s.characterByIDLocked(divisionID, target.CharID)
	if character == nil ||
		character.GuildID == nil ||
		*character.GuildID != guildID {
		return refused, domain.GuildRefusalInconsistentMembership
	}

	membersBefore := make([]domain.GuildMemberRecord, len(members))
	copy(membersBefore, members)
	kept := make([]domain.GuildMemberRecord, 0, len(members)-1)
	kept = append(kept, members[:targetIndex]...)
	kept = append(kept, members[targetIndex+1:]...)
	door.s.guildMembers[divisionID][guildID] = guildMembersForStorage(kept)
	door.s.beginDoorLocked(character)
	character.GuildID = nil
	door.s.markGuildLocked(guildKey{division: divisionID, guildID: guildID})
	door.s.finishDoorLocked(fmt.Sprintf("%s %s/%d", label, divisionID, guildID), false, []*domain.Character{character})
	return domain.GuildRemovalResult{
		Guild:         guild,
		RemovedMember: target,
		MembersBefore: membersBefore,
	}, domain.GuildRefusalNone
}

// maxGuildIDLocked is the watermark safety net for an unseeded division
// (maxCharIDLocked's twin): live guild rows only - a division that has
// ever allocated through the watermark carries the row instead.
/*
================
maxGuildIDLocked
================
*/
func (s *Store) maxGuildIDLocked(divisionID string) int64 {
	max := int64(0)
	for guildID := range s.guilds[divisionID] {
		if guildID > max {
			max = guildID
		}
	}
	return max
}
