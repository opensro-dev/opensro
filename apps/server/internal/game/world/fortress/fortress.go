/*
===========================================================================

fortress.go - who holds each fortress, and whether its war is running

Package fortress is the fortress-manager state the rest of the server asks
about a fortress: the occupying guild (_SiegeFortress.GuildID), the guild
holding it temporarily during a war (TempGuildID), and the war mode the
entry rules branch on. It owns no wire and no
schedule; the war lane drives it through its functions.

A fresh shard has every fortress unoccupied and no war running, which is
the state New builds. Occupation changes only when a war ends with a
capture, and that writer persists it.

===========================================================================
*/
package fortress

import (
	"sync"

	"opensro.online/server/internal/domain"

	"opensro.online/server/internal/game/world/instance"
)

/*
================
Record

One fortress row: the authored fortress identity joined to its live state.
================
*/
type Record struct {
	// _SiegeFortress +0x30: hired staff, independent of the war period.
	StaffFlags uint8
	ID         uint32
	CodeName   string
	// GuildID is the occupying guild (_SiegeFortress.GuildID); zero when
	// nobody holds the fortress.
	GuildID int64
	// TempGuildID holds the fortress between a war's capture and its end
	// (UPDATE _SiegeFortress SET TempGuildID).
	TempGuildID int64
	// The native tax record carries the signed tax ratio and accumulated
	// tax gold.
	TaxRate int16
	TaxGold int64
	// The Cave of Discipline's daily creation counter and the last
	// creation's instant (_SiegeFortress CreatedDungeonCount and
	// CreatedDungeonTime), persisted on the row. The counter is the
	// raw stored value: only the manager's query resets it on a new
	// local day (dungeon.go), so a create always reads it as stored.
	CreatedDungeonCount   int
	CreatedDungeonStampMs int64
	// Introduction is the holder guild's fortress introduction text
	// (_SiegeFortress.Introduction, at most MaxIntroductionBytes
	// bytes), written by the guild master through the manager
	// (introduction.go, port-only #5341). It rides the fortress row,
	// so it survives a restart; a war end resets it.
	Introduction string
	// IntroductionPermission mirrors the stored
	// IntroductionModificationPermission flag (default 1): while
	// false the master may not rewrite the introduction. Nothing in
	// the game writes it; it stands at the database default here.
	IntroductionPermission bool
	// dungeon is the cave's live state (dungeon.go). It is never
	// persisted: the native open layer dies with the server process,
	// and a restart finds every cave shut with its counter intact.
	dungeon dungeonState
	// savedTax is the TaxGold last written (the native record's +0x80); the
	// treasury is written again once it has grown past it by taxFlushThreshold.
	savedTax int64
	// MaxEntrance, MaxGuards, MaxBarricades, RequestFee and OfficialNpc
	// copy the catalog row.
	MaxEntrance   uint32
	MaxGuards     uint8
	MaxBarricades uint8
	RequestFee    uint64
	OfficialNpc   string
	TownGate      string
	// Applicants are the guilds registered for the coming war
	// (_SiegeFortressRequest), each with its request kind.
	Applicants map[int64]RequestKind
	// EntryOpen is the siege world's +0x84 flag: open from the world's
	// construction, shut by a temporary capture and open again five
	// minutes later (the siege world tick's capture case, 0x493E0 ms); it
	// lets attackers through the gates (slot 41).
	EntryOpen bool
	// The capture state of a running war (capture.go).
	capture
	battles           map[int64]domain.FortressBattleRecord
	battleCheckpoints map[int64]domain.FortressBattleRecord
	// forges are the running production orders (forge.go), at most one
	// per staff member.
	forges []domain.FortressItemForgeRecord
}

/*
================
Catalog

The fortress identities a shard serves: siegefortress.txt's enabled rows.
================
*/
type Catalog struct {
	ID       uint32
	CodeName string
	// MaxEntrance is the row's u16 at +0x7A (siegefortress.txt column 8):
	// how many PCs one side may bring into the fortress during its war.
	MaxEntrance uint32
	// MaxGuards is the row's byte at +0x7C (column 9): how many guards
	// may stand in the fortress at once (the server's siege summon
	// refuses a guard scroll 0x18EF at the cap).
	MaxGuards uint8
	// MaxBarricades is the row's byte at +0x7D (column 10): how many
	// barricades may stand in the fortress at once (the server's
	// barricade manual refuses 0x18EF at the cap).
	MaxBarricades uint8
	// RequestFee is the row's u32 at +0x80 (column 12), the gold an
	// attacking guild pays to apply (charged by the 0xA result).
	RequestFee uint64
	// OfficialNpc is the codename of the NPC that takes applications
	// (column 14; the native application check matches the selected NPC
	// against it).
	OfficialNpc string
	// TownGate is the teleport code of the fortress's town gate (column 6),
	// where the war's phases send the PCs that must leave.
	TownGate string
	// Off marks a fortress whose shard switch is off (#5322, port-only,
	// not native): it is not served, and its stored rows are parked.
	Off bool
}

/*
================
RequestKind

The application's kind byte (0x71E1 subtype 7/8): an attacker, or a guild
allied with the owner.
================
*/
type RequestKind uint8

const (
	RequestAttack RequestKind = 0
	RequestAlly   RequestKind = 1
)

/*
================
Authority

The per-division fortress table. One lock orders every read and change.
================
*/
type Authority struct {
	mu      sync.Mutex
	catalog []Catalog
	// parked are the switched-off fortresses (Catalog.Off) and the
	// stored ones the catalogue does not list at all: Restore leaves
	// their stored rows in the store, unread and untouched.
	parked map[uint32]bool
	// unserved are the stored fortresses the catalogue does not list
	// (parkUnservedLocked), named for the boot log.
	unserved []uint32
	// unservedHeld says a guild has something in one of them.
	unservedHeld bool
	divisions    map[string]*division
	// war mirrors each division's warActive (division -> bool) so WarActive
	// takes no lock: action code asks it while holding a character store
	// door, and CollectTax/HireStaff hold mu while they write the store, so
	// a locked read here would invert the store and authority lock order.
	war sync.Map
	// store keeps the occupation and request rows (persist.go); nil keeps
	// them in memory only.
	store domain.FortressStore
	// observer hears the fortress facts (events.go); nil hears none.
	observer func(Event)
}

type division struct {
	records map[uint32]*Record
	// warActive is the shard's fortress-war mode (MainProcess +0x42425):
	// one flag for every fortress, set while SiegeProgressing runs.
	warActive bool
	// requestPeriod is MainProcess +0x42424, taxPeriod +0x42426; the
	// manager's shard-message handler sets them on the 0x33/0x34 and
	// 0x31/0x32 edges.
	requestPeriod, taxPeriod bool
}

/*
================
Period

The three shard-wide fortress periods, the flags byte of the fortress list
(the native fortress-list write: war 1, request 2, tax 4).
================
*/
type Period uint8

const (
	PeriodWar     Period = 1
	PeriodRequest Period = 2
	PeriodTax     Period = 4
)

/*
================
New
================
*/
func New(catalog []Catalog) *Authority {
	a := &Authority{divisions: map[string]*division{}, parked: map[uint32]bool{}}
	for _, row := range catalog {
		if row.Off {
			a.parked[row.ID] = true
			continue
		}
		a.catalog = append(a.catalog, row)
	}
	return a
}

/*
================
parkUnservedLocked

Parks a stored fortress the catalogue does not list. A fortress switch
is a build input too: with SRO_FORT_HOTAN off the importer leaves Hotan
out of the data, so its catalogue row is gone, not marked Off, and the
holding #5884 promised to keep stopped the world at boot ("stored
fortress 3 is not served", #5940). Its rows stay in the store unread,
as a switched-off fortress's do, and come back with the fortress. A
foreign catalogue, the case that refusal guarded, is the world's
game-data bundle record's to refuse (#5776), before Restore runs. held
says the row is worth something to a guild: a holder, taxes or a request.
================
*/
func (a *Authority) parkUnservedLocked(id uint32, held bool) {
	a.unservedHeld = a.unservedHeld || held
	if a.parked[id] {
		return
	}
	a.parked[id] = true
	a.unserved = append(a.unserved, id)
}

/*
================
Unserved

The stored fortresses Restore parked because the catalogue does not
list them, in the order met, and whether a guild has anything in one.
================
*/
func (a *Authority) Unserved() (ids []uint32, held bool) {
	if a == nil {
		return nil, false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	return append([]uint32(nil), a.unserved...), a.unservedHeld
}

/*
================
Serves

Whether the shard serves any fortress; with every switch off there is no
fortress war at all.
================
*/
func (a *Authority) Serves() bool { return a != nil && len(a.catalog) > 0 }

/*
================
divisionLocked

Opens a division's table on first use, every fortress unoccupied.
================
*/
func (a *Authority) divisionLocked(divisionID string) *division {
	if state, ok := a.divisions[divisionID]; ok {
		return state
	}
	state := &division{records: make(map[uint32]*Record, len(a.catalog))}
	for _, row := range a.catalog {
		state.records[row.ID] = &Record{ID: row.ID, CodeName: row.CodeName, MaxEntrance: row.MaxEntrance,
			MaxGuards: row.MaxGuards, MaxBarricades: row.MaxBarricades, RequestFee: row.RequestFee, OfficialNpc: row.OfficialNpc, TownGate: row.TownGate, EntryOpen: true,
			// The stored IntroductionModificationPermission defaults
			// to 1 (allowed); no writer turns it off.
			IntroductionPermission: true}
	}
	a.divisions[divisionID] = state
	return state
}

/*
================
ForWorld

The fortress a siege world belongs to (the native fortress resolution),
bound at world creation by joining the RefGameWorld's fortress codename
(its first string column) to REF_SIEGE_FORTRESS.
================
*/
func (a *Authority) ForWorld(world instance.Definition) (uint32, bool) {
	if a == nil || !world.Siege() {
		return 0, false
	}
	for _, row := range a.catalog {
		if row.CodeName == world.Strings[0] {
			return row.ID, true
		}
	}
	return 0, false
}

/*
================
Get
================
*/
func (a *Authority) Get(divisionID string, fortressID uint32) (Record, bool) {
	if a == nil {
		return Record{}, false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	record, ok := a.divisionLocked(divisionID).records[fortressID]
	if !ok {
		return Record{}, false
	}
	copied := *record
	copied.battleCheckpoints = nil
	copied.battles = nil // Scores are read through BattleRecord, never a mutable map alias.
	copied.forges = nil  // Orders are read through ItemForge.
	copied.Applicants = make(map[int64]RequestKind, len(record.Applicants))
	for guild, kind := range record.Applicants {
		copied.Applicants[guild] = kind
	}
	return copied, true
}

/*
================
AppliedFortress

The fortress a guild has applied to, if any (the native scan checks every
fortress's requests).
================
*/
func (a *Authority) AppliedFortress(divisionID string, guildID int64) (uint32, bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	for id, record := range a.divisionLocked(divisionID).records {
		if _, ok := record.Applicants[guildID]; ok {
			return id, true
		}
	}
	return 0, false
}

/*
================
SetApplication

Adds (apply) or removes (cancel) a guild's request; reports whether the
table changed.
================
*/
func (a *Authority) SetApplication(divisionID string, fortressID uint32, guildID int64, kind RequestKind, applied bool) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	record, ok := a.divisionLocked(divisionID).records[fortressID]
	if !ok || guildID == 0 {
		return false
	}
	previous, present := record.Applicants[guildID]
	if applied == present {
		return false
	}
	if applied {
		if record.Applicants == nil {
			record.Applicants = map[int64]RequestKind{}
		}
		record.Applicants[guildID] = kind
	} else {
		delete(record.Applicants, guildID)
	}
	if err := a.saveRequestLocked(divisionID, fortressID, guildID, kind, applied); err != nil {
		// The official must not confirm what the store does not hold.
		if applied {
			delete(record.Applicants, guildID)
		} else {
			record.Applicants[guildID] = previous
		}
		return false
	}
	return true
}

/*
================
Occupy

Hands the fortress to guildID (0 leaves it unoccupied) and ends any
temporary capture: the occupation a war's end settles. Reports whether
the fortress exists.
================
*/
func (a *Authority) Occupy(divisionID string, fortressID uint32, guildID int64) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	record, ok := a.divisionLocked(divisionID).records[fortressID]
	if !ok {
		return false
	}
	record.GuildID, record.TempGuildID = guildID, 0
	_ = a.saveRecordLocked(divisionID, record)
	return true
}

/*
================
GuildOwns

The native ownership query: the fortress's occupying guild is this guild. A
guildless player never owns one.
================
*/
func (a *Authority) GuildOwns(divisionID string, fortressID uint32, guildID int64) bool {
	if guildID == 0 {
		return false
	}
	record, ok := a.Get(divisionID, fortressID)
	return ok && record.GuildID == guildID
}

/*
================
SetPeriod

Turns one period on or off; reports whether it changed.
================
*/
func (a *Authority) SetPeriod(divisionID string, period Period, on bool) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	state := a.divisionLocked(divisionID)
	var flag *bool
	switch period {
	case PeriodWar:
		flag = &state.warActive
	case PeriodRequest:
		flag = &state.requestPeriod
	case PeriodTax:
		flag = &state.taxPeriod
	default:
		return false
	}
	if *flag == on {
		return false
	}
	*flag = on
	if period == PeriodWar {
		a.war.Store(divisionID, on)
		if on {
			a.reportWarStartLocked(divisionID, state)
		}
	}
	return true
}

/*
================
Periods
================
*/
func (a *Authority) Periods(divisionID string) Period {
	if a == nil {
		return 0
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	state := a.divisionLocked(divisionID)
	var out Period
	if state.warActive {
		out |= PeriodWar
	}
	if state.requestPeriod {
		out |= PeriodRequest
	}
	if state.taxPeriod {
		out |= PeriodTax
	}
	return out
}

/*
================
Records

Every fortress of a division, in catalog order.
================
*/
func (a *Authority) Records(divisionID string) []Record {
	if a == nil {
		return nil
	}
	out := make([]Record, 0, len(a.catalog))
	for _, row := range a.catalog {
		if record, ok := a.Get(divisionID, row.ID); ok {
			out = append(out, record)
		}
	}
	return out
}

/*
================
GuildInWar

A guild fighting a running war: it holds, temporarily holds or applied
to a fortress (the siege manager's out-of-war check asks every fortress
whether the guild takes part). Union changes are refused then.
================
*/
func (a *Authority) GuildInWar(divisionID string, guildID int64) bool {
	if a == nil || guildID == 0 {
		return false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	state := a.divisionLocked(divisionID)
	if !state.warActive {
		return false
	}
	for _, record := range state.records {
		if _, applied := record.Applicants[guildID]; applied || record.GuildID == guildID || record.TempGuildID == guildID {
			return true
		}
	}
	return false
}

/*
================
GuildInFortressWar

The disband test's wider set, at any time (the reference server's
out-of-war scan): the guild has a request standing on a fortress or
owns one. A temporary holder rides its request row, as natively.
================
*/
func (a *Authority) GuildInFortressWar(divisionID string, guildID int64) bool {
	if a == nil || guildID == 0 {
		return false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	for _, record := range a.divisionLocked(divisionID).records {
		if _, applied := record.Applicants[guildID]; applied || record.GuildID == guildID {
			return true
		}
	}
	return false
}

/*
================
GuildHoldsOrRequestsInWar

The position grant's war lock (the reference server's holder-or-request
test): a war runs and the guild holds a fortress (Record.Holder) or has
a request standing on one. Unlike GuildInWar, an owner displaced by a
temporary holder does not count unless it applied (#5396).
================
*/
func (a *Authority) GuildHoldsOrRequestsInWar(divisionID string, guildID int64) bool {
	if a == nil || guildID == 0 {
		return false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	state := a.divisionLocked(divisionID)
	if !state.warActive {
		return false
	}
	for _, record := range state.records {
		if _, applied := record.Applicants[guildID]; applied || record.Holder() == guildID {
			return true
		}
	}
	return false
}

/*
================
GuildHoldsFortress

The guild holds a fortress at any time (the reference server's holder
test, used by disband and the position grant): the temporary holder
while one exists, else the owner, so a displaced owner does not hold
until the war's end settles the fortress (#5396).
================
*/
func (a *Authority) GuildHoldsFortress(divisionID string, guildID int64) bool {
	_, ok := a.HeldFortress(divisionID, guildID)
	return ok
}

/*
================
HeldFortress

The fortress a guild holds (Record.Holder), if any: the one GuildHoldsFortress
tests, by id, for the return to fortress (#5400).
================
*/
func (a *Authority) HeldFortress(divisionID string, guildID int64) (uint32, bool) {
	if a == nil || guildID == 0 {
		return 0, false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	for id, record := range a.divisionLocked(divisionID).records {
		if record.Holder() == guildID {
			return id, true
		}
	}
	return 0, false
}

/*
================
WarActive
================
*/
func (a *Authority) WarActive(divisionID string) bool {
	if a == nil {
		return false
	}
	on, _ := a.war.Load(divisionID)
	return on == true
}
