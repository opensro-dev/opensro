/*
===========================================================================

character_lifecycle.go - a character's creation and deletion reservation

Character creation and deletion-reservation policy, the roster's lookup
by id, and the store's published health. Persistence remains behind the
mutation doors; callers never edit authority state directly.

===========================================================================
*/

package store

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"opensro.online/server/internal/domain"
)

var nativeCharacterNameShapePattern = regexp.MustCompile(`^[A-Za-z0-9_]+$`)

var (
	// ErrCharacterSlotsFull is returned before mutation when an account already
	// owns the retail maximum number of live records on the requested shard.
	ErrCharacterSlotsFull = errors.New("character roster is full")
	// ErrCharacterNameInvalid identifies only native character-name validation
	// failures. Callers must not infer this class from arbitrary error text.
	ErrCharacterNameInvalid = errors.New("invalid character name")
	// ErrCharacterNameConflict identifies a case-insensitive live-name collision.
	ErrCharacterNameConflict = errors.New("character name already exists")
)

// The character lifecycle facts the store reports to its installed
// sink: a record installed by CreateCharacter, a record archived by
// the deletion reap. Kind carries one of these two words.
const (
	CharacterEventCreated = "created"
	CharacterEventDeleted = "deleted"
)

/*
================
CharacterEvent

CharacterEvent is one committed character lifecycle fact: the record
existed (creation) or stopped existing (deletion) under the store
lock, so no creation or deletion can be missed by construction (the
ledger doors' argument). Level is the record's level at the fact.
================
*/
type CharacterEvent struct {
	Kind     string
	Division string
	Account  string
	Name     string
	Level    int64
}

/*
================
SetCharacterEventSink

SetCharacterEventSink installs the lifecycle observer (the operator
history journal, at composition). The sink runs under the store lock:
it must only enqueue, never block and never call back into the store.
Nil, the default, records nothing.
================
*/
func (s *Store) SetCharacterEventSink(sink func(CharacterEvent)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.characterEventSink = sink
}

/*
================
SetCreationGift

SetCreationGift installs what a new character's record is handed after the
creation seeds (port-only, SRO_STARTER_PREMIUM). It comes from the item lane,
which is built after the store, so it is installed at composition and not an
option. The gift runs under the store lock on a record nothing else sees yet:
it must only write that record and never call back into the store. Nil, the
default, gives nothing.
================
*/
func (s *Store) SetCreationGift(gift func(*domain.Character)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.creationGift = gift
}

/*
================
noteCharacterEventLocked

noteCharacterEventLocked reports one committed fact to the sink. The
caller holds the store lock and has just committed the fact. Runtime
actors are not characters and never report.
================
*/
func (s *Store) noteCharacterEventLocked(kind, divisionID string, c *domain.Character) {
	if s.characterEventSink == nil || c == nil || c.RuntimeOnly {
		return
	}
	level := int64(1)
	if c.Level != nil && *c.Level > 1 {
		level = *c.Level
	}
	s.characterEventSink(CharacterEvent{Kind: kind, Division: divisionID, Account: c.AccountID, Name: c.Name, Level: level})
}

/*
================
CharacterNameShapeValid

CharacterNameShapeValid reports whether name matches the native
character-name allowance AND the native 2..12 length bound - the same
verdict CreateCharacter's name validation reaches. Exported for the agent
API's pre-checks; a pre-check answering on charset alone used to say
"name is OK" for 1- and 13-char names the create then refused.
CreateCharacter enforces the same rules regardless.
================
*/
func CharacterNameShapeValid(name string) bool {
	if strings.TrimSpace(name) == "" || !nativeCharacterNameShapePattern.MatchString(name) {
		return false
	}
	// Same bound and idiom as CreateCharacter (native 2..12 inclusive; the
	// evidence block lives there). The charset above is ASCII-only, so rune
	// count, byte length, and UTF-16 code units all coincide.
	n := utf8.RuneCountInString(name)
	return n >= domain.CharacterNameMinBytes && n <= domain.CharacterNameMaxBytes
}

/*
================
CreateCharacter

CreateCharacter allocates the division's next id (watermark, never
reused), installs the record and commits. The error is for
VALIDATION only (name conflicts refuse before any mutation); write
failures follow the door's fail-open rule like every other commit.
================
*/
func (s *Store) CreateCharacter(divisionID, accountID string, c *domain.Character) error {
	if c == nil {
		return fmt.Errorf("nil character")
	}
	if divisionID == "" || strings.TrimSpace(divisionID) != divisionID {
		return fmt.Errorf("division id must be non-empty and unpadded")
	}
	if !domain.AccountIDValid(accountID) {
		return fmt.Errorf("account id is empty, over %d bytes, or contains control text", domain.AccountIDMaxBytes)
	}
	if c.AccountID != "" && c.AccountID != accountID {
		return fmt.Errorf("character owner %q does not match create account %q", c.AccountID, accountID)
	}
	c.AccountID = accountID
	if strings.TrimSpace(c.Name) == "" {
		return fmt.Errorf("%w: empty", ErrCharacterNameInvalid)
	}
	if !nativeCharacterNameShapePattern.MatchString(c.Name) {
		return fmt.Errorf("%w: %q violates the native name shape (letters, digits, underscore)", ErrCharacterNameInvalid, c.Name)
	}
	// Native name-length bound: 2..12 inclusive. Three v1.150 client
	// sites gate it with the same unsigned idiom (len - 2 > 0xa),
	// refusing len < 2 or len > 12 (CPSCharacterCreate_ValidateNameLocally
	// and CPSCharacterCreate_ValidateNameEdit raise
	// UIO_MSG_ERROR_CHARACTER_NAME_STRING, the rename window's
	// CPSCharacterSelect_ValidateNameChangeEdit raises
	// UIO_MSG_ERROR_CHARACTER_NAME); the shipped string tells the
	// player "Only 12 English letters are available.[Min., Max.]". The
	// retail server enforced it too, refusing with
	// UIO_SMERR_NOT_ALLOWED_CHARNAME.
	// The client counts an edit-control length; the
	// charset gate above has already restricted the name to ASCII
	// [A-Za-z0-9_], so byte length == rune count == UTF-16 code-unit count -
	// all three notions coincide and RuneCountInString is exact. Boundary
	// matches the client: 2 and 12 are both LEGAL (len-2 > 0xa is strict).
	// The current-schema loader re-validates the same invariant on every
	// boot, so persisted and newly created identities share one rule.
	if n := utf8.RuneCountInString(c.Name); n < domain.CharacterNameMinBytes || n > domain.CharacterNameMaxBytes {
		return fmt.Errorf("%w: %q length %d out of the native 2..12 range", ErrCharacterNameInvalid, c.Name, n)
	}
	// Durable door (#2802): the created name is only answered once its
	// batch is on disk; the wait runs after the unlock.
	var durable durableTicket
	defer durable.wait()
	s.mu.Lock()
	defer s.mu.Unlock()
	defer durable.captureLocked(s)
	for _, existing := range s.characters[divisionID] {
		if strings.EqualFold(existing.Name, c.Name) {
			return fmt.Errorf("%w: %q in division %s", ErrCharacterNameConflict, c.Name, divisionID)
		}
		if existing.Job.Alias != "" && strings.EqualFold(existing.Job.Alias, c.Name) {
			// A new name may not take a job alias already spoken for:
			// the alias would shadow (or be shadowed by) the new
			// character in every typed-name path, and a suited player
			// could be impersonated by registration. The reference
			// server never refuses this clash; that is a native bug
			// we do not copy (owner, 2026-10-28), so the refusal is
			// unconditional. It reuses the duplicate-name error class
			// (and therefore the client's name-taken reply).
			return fmt.Errorf("%w: %q in division %s", ErrCharacterNameConflict, c.Name, divisionID)
		}
	}
	// A name a rename gave up inside its 90-day hold (#1689) is not
	// free for a new character: re-registering it at once is the
	// impersonation the reservation exists to close.
	if s.nameReservedLocked(divisionID, c.Name, s.now().UnixMilli(), 0) {
		return fmt.Errorf("%w: %q in division %s", ErrNameReserved, c.Name, divisionID)
	}
	owned := 0
	for _, existing := range s.characters[divisionID] {
		if existing.AccountID == accountID {
			owned++
		}
	}
	if owned >= domain.MaxCharactersPerShardAccount {
		return fmt.Errorf(
			"%w: account %q already owns %d characters in shard %q (maximum %d)",
			ErrCharacterSlotsFull,
			accountID,
			owned,
			divisionID,
			domain.MaxCharactersPerShardAccount,
		)
	}
	// v6 records carry the racial base-attack skills (the retail
	// _AddNewChar creation seed - lane6 notes section 3, superseding
	// lane4's in-repo evidence-negative). Resolved BY CODENAME from the
	// shipped skilldata; a resolution failure REFUSES the creation
	// before any mutation (a short seed persisted into a record is
	// worse than a refusal). Runtime creation and offline database
	// migration take the same posture. The
	// seed resolves before the id allocates so a refusal mutates
	// nothing.
	if len(c.Skills) == 0 {
		if s.defaultSkills == nil {
			// A permanently unseeded current-schema record is corrupt
			// data under every posture.
			return fmt.Errorf("creating %q refused: no skilldata seeder wired (Options.DefaultSkills); current-schema records require racial base skills", c.Name)
		}
		seeded, err := s.defaultSkills(domain.ResolveCharacterRaceKey(c), nil)
		if err != nil {
			return fmt.Errorf("creation skill seed for %q: %w", c.Name, err)
		}
		c.Skills = seeded
	}
	// The racial creation quest seed (the retail _RefCharDefault_Quest
	// mechanism, internal/game/quest/seed.go). OPTIONAL wiring - nil seeds
	// nothing (see the Options.DefaultQuests doc) - but a WIRED seeder
	// that fails refuses the creation before any mutation, exactly like
	// the skill seed above.
	if c.ActiveQuests == nil && s.defaultQuests != nil {
		seeded, err := s.defaultQuests(domain.ResolveCharacterRaceKey(c))
		if err != nil {
			return fmt.Errorf("creation quest seed for %q: %w", c.Name, err)
		}
		if len(seeded) > 0 {
			c.ActiveQuests = seeded
		}
	}
	// The starter items and gold of the creation choice (retail _AddNewChar
	// inserts them with the record), so the list shows the new character
	// dressed. Unwired, the first enter-world bootstrap grants the same set.
	if c.MissionInventory == nil && s.defaultInventory != nil {
		s.defaultInventory(c)
	}
	// The port-only inventory-pages base (SRO_INVENTORY_PAGES, #2769) is
	// part of the record from birth, not a first-login patch-up: the floor
	// raise leaves a caller-stamped larger capacity alone.
	if s.inventoryPages {
		c.RaiseInventoryFloor(domain.InventoryPagesBase)
	}
	if s.creationGift != nil && !c.RuntimeOnly {
		s.creationGift(c)
	}
	id := s.meta.NextCharID[divisionID]
	if id < 1 {
		id = s.maxCharIDLocked(divisionID) + 1
	}
	// Transient server actors reserve identities without advancing durable character counters.
	for row := s.characterLookup(divisionID).ids[id]; row != nil && row.RuntimeOnly; row = s.characterLookup(divisionID).ids[id] {
		id++
	}
	if id < 1 || id > domain.MaxCharacterID {
		return fmt.Errorf("character id space exhausted for division %s (next %d, maximum %d)", divisionID, id, domain.MaxCharacterID)
	}
	c.ID = id
	// Current records carry explicit creation-base stats. MaxHP/MaxMP are
	// deliberately NOT persisted: the maxima are DERIVED
	// (charactervitals.DerivedMaxHP/MP - level 1 with BaseStat 20/20 yields
	// exactly the retail _AddNewChar 200/200) and an absent current
	// reads as full, so a fresh record matches retail with no vestigial
	// vitals fields that could rot against the derivation.
	if c.Strength == nil {
		base := domain.BaseStat
		c.Strength = &base
	}
	if c.Intellect == nil {
		base := domain.BaseStat
		c.Intellect = &base
	}
	// Current records carry the racial mastery set (the equip gates'
	// bit 0x100 walk needs the records to EXIST).
	if len(c.Masteries) == 0 {
		c.Masteries = domain.DefaultMasteries(domain.ResolveCharacterRaceKey(c))
	}
	s.meta.NextCharID[divisionID] = id + 1
	s.characters[divisionID] = append(s.characters[divisionID], c)
	s.rebuildCharacterLookupLocked(divisionID)
	s.charDivision[c] = divisionID
	// A new character's gold and items are granted by its creation: its
	// door starts from nothing, so the creation records what it starts
	// with (ledger_door.go).
	s.beginNewCharacterLocked(c)
	s.changes.nextCharID[divisionID] = true
	s.finishDoorLocked("create-character "+c.Name, false, []*domain.Character{c})
	s.noteCharacterEventLocked(CharacterEventCreated, divisionID, c)
	return nil
}

/*
================
ValidateCharacterOwners

ValidateCharacterOwners proves that every live record belongs to an
account accepted by the current title-login configuration. It is a boot
gate, not a migration: unknown owners refuse and no record is rewritten.
================
*/
func (s *Store) ValidateCharacterOwners(accountIDs []string) error {
	valid := make(map[string]struct{}, len(accountIDs))
	for _, accountID := range accountIDs {
		if accountID = strings.TrimSpace(accountID); accountID != "" {
			valid[accountID] = struct{}{}
		}
	}
	if len(valid) == 0 {
		return fmt.Errorf("no valid account ids")
	}

	s.mu.RLock()
	defer s.mu.RUnlock()
	for divisionID, characters := range s.characters {
		for _, c := range characters {
			if _, ok := valid[c.AccountID]; !ok {
				return fmt.Errorf("character %s/%s belongs to unknown account %q", divisionID, c.Name, c.AccountID)
			}
		}
	}
	return nil
}

/*
================
ReserveCharacterDeletion

ReserveCharacterDeletion installs the seven-day deletion reservation only
when the character is live and belongs to no guild or training camp. An
already-pending retry succeeds idempotently without extending its timestamp.
The membership check and character mutation share one store lock, so a
social-plane join cannot race the reservation.
================
*/
func (s *Store) ReserveCharacterDeletion(c *domain.Character, reservedAt string) bool {
	return s.ReserveDeletionResult(c, reservedAt) == DeletionReserved
}

// DeletionResult keeps a storage read error distinct from a positive match.
type DeletionResult uint8

const (
	DeletionUnavailable DeletionResult = iota
	DeletionReserved
	DeletionGroupMember
	DeletionHasStorage
)

/*
================
ReserveDeletionResult

Report the blocker from the same locked decision as the reservation.
================
*/
func (s *Store) ReserveDeletionResult(c *domain.Character, reservedAt string) DeletionResult {
	if c == nil {
		return DeletionUnavailable
	}
	if _, err := time.Parse(time.RFC3339, reservedAt); err != nil {
		return DeletionUnavailable
	}

	// Durable door (#2802), as CreateCharacter.
	var durable durableTicket
	defer durable.wait()
	s.mu.Lock()
	defer s.mu.Unlock()
	defer durable.captureLocked(s)
	divisionID, known := s.charDivision[c]
	if !known {
		return DeletionUnavailable
	}
	if s.characterHasGroupMembershipLocked(divisionID, c.ID) {
		return DeletionGroupMember
	}
	stored, err := s.storedBelongingsLocked(c)
	if err != nil {
		return DeletionUnavailable
	}
	if stored {
		return DeletionHasStorage
	}
	// A retry after an uncertain HTTP response is idempotent: preserve the
	// original reservation timestamp instead of silently extending the window.
	if c.DeletePending {
		return DeletionReserved
	}
	s.beginDoorLocked(c)
	c.DeletePending = true
	c.DeleteReservedAt = reservedAt
	s.finishDoorLocked("delete-reserve "+c.Name, false, []*domain.Character{c})
	return DeletionReserved
}

/*
================
characterByIDLocked

The division's character with this id, or nil, through the published
index (character_lookup.go). It used to walk the whole roster: every
guild view asks once per member and every session's appearance asks for
its guild each tick, so that walk was members times characters, 2.1 ms
of a 61 ms tick at 105 players (live profile 2026-11-10), growing with
every account created. The index is rebuilt under the write lock by
every roster change, first row winning as the walk did.
================
*/
func (s *Store) characterByIDLocked(divisionID string, characterID int64) *domain.Character {
	return s.characterLookup(divisionID).ids[characterID]
}

/*
================
characterHasGroupMembershipLocked

Whether the character sits in any guild or training camp of the
division: the deletion reservation refuses while it does.
================
*/
func (s *Store) characterHasGroupMembershipLocked(divisionID string, characterID int64) bool {
	for _, members := range s.guildMembers[divisionID] {
		for _, member := range members {
			if member.CharID == characterID {
				return true
			}
		}
	}
	for _, members := range s.campMembers[divisionID] {
		for _, member := range members {
			if member.CharID == characterID {
				return true
			}
		}
	}
	return false
}

/*
================
maxCharIDLocked

maxCharIDLocked is the safety net for an unseeded division (fresh
environments without a migration): live records only - the migration
tool seeds the watermark for anything with history.
================
*/
func (s *Store) maxCharIDLocked(divisionID string) int64 {
	max := int64(0)
	for _, c := range s.characters[divisionID] {
		if c.ID > max {
			max = c.ID
		}
	}
	return max
}

/*
================
Health

The observable write condition as last published. It takes no store lock:
the readiness probe calls it, and a probe queued behind a waiting writer
could not answer at all (#570). Safe from anywhere, Mutate closures
included.
================
*/
func (s *Store) Health() Health {
	health := Health{}
	if view := s.healthView.Load(); view != nil {
		health = *view
	}
	if message := s.integrityError.Load(); message != nil {
		health.IntegrityError = *message
	}
	return health
}

/*
================
publishHealthLocked

Publishes a copy of s.health for Health. Every writer of s.health holds
s.mu and calls this after its change.
================
*/
func (s *Store) publishHealthLocked() {
	view := s.health
	s.healthView.Store(&view)
}

/*
================
MetaView

MetaView copies the counters for boot logs and tests. Never call from
inside a Mutate closure.
================
*/
func (s *Store) MetaView() MetaView {
	s.mu.RLock()
	defer s.mu.RUnlock()
	next := make(map[string]int64, len(s.meta.NextCharID))
	for divisionID, id := range s.meta.NextCharID {
		next[divisionID] = id
	}
	gid := s.ground.loadedGidCounter
	if s.ground.source != nil {
		gid = s.ground.source.Snapshot().GidCounter
	}
	return MetaView{GidCounter: gid, NextCharID: next}
}
