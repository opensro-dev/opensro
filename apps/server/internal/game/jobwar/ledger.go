/*
===========================================================================

ledger.go - the participation ledger: who earns what in one run

A Ledger is one run's record of participation (JOB_WAR.md
"Participation", "Hunters", "Thieves", "Kills"): which character of each
account engaged and in which suit, the hunters' cumulated presence and
the thresholds they crossed, the event kills with their per-pair
timestamps, and the thieves' sales with the party shares they credit
(thiefsales.go). It decides what is acquired; it pays nothing. The controller samples it every step, the
kill and sale hooks call into it from action goroutines, and the
settlement reads it at the end.

One rewarded character per account per run (owner, 2026-11-24): the
first character of an account to engage is the only one that earns,
whatever role the others wear. A suit change after engagement stops
that character's earning; what it acquired stays.

Locks: mu guards the run's state and the party seats; gidMu guards only
the gid -> account map, which the monster simulation reads under its own lock (AccountOf).
mu may take gidMu, never the reverse, and nothing calls out of the
ledger while holding either.

Port-only, not native.

===========================================================================
*/
package jobwar

import (
	"encoding/json"
	"fmt"
	"sort"
	"sync"
)

// Private notices the controller sends to one character.
const (
	NoticeHunterBase   = "Caravan: hunter reward acquired, paid when the caravan ends."
	NoticeHunterBonus  = "Caravan: hunter bonus acquired, paid when the caravan ends."
	NoticeAccountTaken = "Caravan: another character of your account takes part; this one earns nothing."
)

/*
================
DailyCapNotice

The private notice of a character the day's run cap holds (runs is
Config.DailyRunCap).
================
*/
func DailyCapNotice(runs int) string {
	return fmt.Sprintf("Caravan: this character already earned from %d caravans today; it earns nothing in this one.", runs)
}

/*
================
Role

The suit a character wears, as the event sees it. A trader is RoleNone:
it never engages (D8).
================
*/
type Role uint8

const (
	RoleNone Role = iota
	RoleHunter
	RoleThief
)

/*
================
Sample

One character as the controller or a hook sees it. Dist is the flat
distance to the Behemoth, computed by the caller.
================
*/
type Sample struct {
	CharID           int64
	Gid              uint32
	Account          string
	Role             Role
	Alive, OpenWorld bool
	Dist             float64
	// Party is the character's party (a process-local key, 0: none):
	// the samples time each thief's membership (thiefsales.go).
	Party uint64
}

/*
================
Notice

A private notice for one character.
================
*/
type Notice struct {
	CharID int64
	Text   string
}

/*
================
Kill

A job kill the action layer saw: killer and victim at the moment of the
kill.
================
*/
type Kill struct {
	Killer, Victim Sample
}

/*
================
Earned

What one engaged character acquired, for the settlement. Earning is
false once the character changed suit. A thief's sale shares settle
apart (ThiefSettlement).
================
*/
type Earned struct {
	CharID                  int64
	Account                 string
	Role                    Role
	HunterBase, HunterBonus bool
	Kills                   int
	Earning                 bool
}

/*
================
participant

One engaged character. Stopped is set by a suit change.
================
*/
type participant struct {
	Account    string `json:"account"`
	Role       Role   `json:"role"`
	Stopped    bool   `json:"stopped"`
	PresenceMs int64  `json:"presenceMs"`
	Base       bool   `json:"base"`
	Bonus      bool   `json:"bonus"`
	Kills      int    `json:"kills"`
}

/*
================
ledgerState

Everything a run's ledger knows, as Snapshot writes it. The gid map is
not here: gids do not survive a restart, and the next Sample rebuilds it.
================
*/
type ledgerState struct {
	RunID        string                 `json:"runId"`
	Participants map[int64]*participant `json:"participants"`
	AccountChar  map[string]int64       `json:"accountChar"`
	Refused      map[int64]bool         `json:"refused"`
	// Capped holds the characters already rewarded in DailyRunCap runs
	// that day when the run was made (SetDailyCapped).
	Capped    map[int64]bool              `json:"capped,omitempty"`
	Pairs     map[string]map[string]int64 `json:"pairs"`
	InRadius  map[int64]bool              `json:"inRadius"`
	FerryIn   map[int64]bool              `json:"ferryIn"`
	Arrived   bool                        `json:"arrived"`
	ArrivedMs int64                       `json:"arrivedMs"`
	Pending   []Notice                    `json:"pending"`
	// The thieves' sales (thiefsales.go): the last sale applied, each
	// character's accumulated micro-stars, the payout rows issued to it,
	// and whether the run's end settled them.
	SaleSeq      int                  `json:"saleSeq,omitempty"`
	ThiefMicro   map[int64]int64      `json:"thiefMicro,omitempty"`
	ThiefRows    map[int64][]ThiefRow `json:"thiefRows,omitempty"`
	ThiefSettled bool                 `json:"thiefSettled,omitempty"`
}

/*
================
Ledger

One run's participation ledger. See the file header for the locks.
================
*/
type Ledger struct {
	cfg Config
	rc  RouteConfig

	mu sync.Mutex
	st ledgerState

	gidMu sync.RWMutex
	gids  map[uint32]string

	// seats times each online character's party (thiefsales.go), under
	// mu. Not in the snapshot: parties do not survive a restart, and
	// their keys are process-local.
	seats map[int64]partySeat
}

/*
================
NewLedger
================
*/
func NewLedger(runID string, cfg Config, rc RouteConfig) *Ledger {
	l := &Ledger{cfg: cfg, rc: rc, gids: map[uint32]string{}, seats: map[int64]partySeat{}}
	l.st.RunID = runID
	l.st.initMaps()
	return l
}

/*
================
initMaps

Gives every nil map of the state an empty one (a new ledger, or a
snapshot written with an empty map as null).
================
*/
func (st *ledgerState) initMaps() {
	if st.Participants == nil {
		st.Participants = map[int64]*participant{}
	}
	if st.AccountChar == nil {
		st.AccountChar = map[string]int64{}
	}
	if st.Refused == nil {
		st.Refused = map[int64]bool{}
	}
	if st.Capped == nil {
		st.Capped = map[int64]bool{}
	}
	if st.Pairs == nil {
		st.Pairs = map[string]map[string]int64{}
	}
	if st.ThiefMicro == nil {
		st.ThiefMicro = map[int64]int64{}
	}
	if st.ThiefRows == nil {
		st.ThiefRows = map[int64][]ThiefRow{}
	}
	if st.InRadius == nil {
		st.InRadius = map[int64]bool{}
	}
	if st.FerryIn == nil {
		st.FerryIn = map[int64]bool{}
	}
}

//============================================================================

/*
================
Sample

One presence step (JOB_WAR.md "Hunters": every 2 s, +stepMs). Each
character inside the radius, alive and in the open world engages; an
engaged hunter earning in the run accrues stepMs when it is alive, in
the open world and inside the radius, or outside it while ferryGrace is
open if it was inside at BeginFerry. A suit change seen here stops the
character's earning. Returns the threshold notices and any refusal
notices queued since the last step.

The gid -> account map is rebuilt from samples: a gid that left the
world stops answering AccountOf.
================
*/
func (l *Ledger) Sample(nowMs, stepMs int64, samples []Sample, ferryGrace bool) []Notice {
	l.mu.Lock()
	defer l.mu.Unlock()

	gids := make(map[uint32]string, len(samples))
	for _, s := range samples {
		if s.Account != "" {
			gids[s.Gid] = s.Account
		}
	}
	l.gidMu.Lock()
	l.gids = gids
	l.gidMu.Unlock()
	l.seatLocked(nowMs, samples)

	inRadius := make(map[int64]bool, len(samples))
	var notices []Notice
	for _, s := range samples {
		near := l.near(s)
		if near {
			inRadius[s.CharID] = true
			l.engageLocked(s)
		}
		p := l.earningLocked(s)
		if p == nil || p.Role != RoleHunter || !s.Alive || !s.OpenWorld {
			continue
		}
		if !near && (!ferryGrace || !l.st.FerryIn[s.CharID]) {
			continue
		}
		notices = append(notices, l.accrue(s.CharID, p, stepMs)...)
	}
	l.st.InRadius = inRadius
	notices = append(l.st.Pending, notices...)
	l.st.Pending = nil
	return notices
}

/*
================
near

Alive, in the open world and inside the radius of the Behemoth.
================
*/
func (l *Ledger) near(s Sample) bool {
	return s.Alive && s.OpenWorld && s.Dist <= l.cfg.Radius
}

/*
================
accrue

Adds stepMs of presence and returns the notice of each threshold it
crosses, once per character.
================
*/
func (l *Ledger) accrue(char int64, p *participant, stepMs int64) []Notice {
	p.PresenceMs += stepMs
	var notices []Notice
	if !p.Base && p.PresenceMs >= int64(l.rc.HunterBaseMinutes)*msPerMinute {
		p.Base = true
		notices = append(notices, Notice{CharID: char, Text: NoticeHunterBase})
	}
	if !p.Bonus && p.PresenceMs >= int64(l.rc.HunterBonusMinutes)*msPerMinute {
		p.Bonus = true
		notices = append(notices, Notice{CharID: char, Text: NoticeHunterBonus})
	}
	return notices
}

/*
================
BeginFerry

The Behemoth boards the ferry: the hunters inside the radius at the
last Sample keep accruing while Sample's ferryGrace is open (until the
respawn on the far side plus ferryGraceS, the controller's clock).
================
*/
func (l *Ledger) BeginFerry() {
	l.mu.Lock()
	defer l.mu.Unlock()
	ferryIn := make(map[int64]bool, len(l.st.InRadius))
	for char := range l.st.InRadius {
		if p := l.st.Participants[char]; p != nil && p.Role == RoleHunter && !p.Stopped {
			ferryIn[char] = true
		}
	}
	l.st.FerryIn = ferryIn
}

/*
================
MarkArrived

The run reached its last dock: marked sales count until nowMs plus
saleWindowMinutes. The first arrival wins.
================
*/
func (l *Ledger) MarkArrived(nowMs int64) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if !l.st.Arrived {
		l.st.Arrived, l.st.ArrivedMs = true, nowMs
	}
}

/*
================
SetRadius

A GM retune of the participation radius, live: the next Sample and the
next kill read it.
================
*/
func (l *Ledger) SetRadius(radius float64) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.cfg.Radius = radius
}

//============================================================================

/*
================
SetDailyCapped

Marks chars as held by the day's run cap (Config.DailyRunCap): they
never engage in this run and are told once. Set when the run is made;
the snapshot keeps it, so a restart does not reopen the run to them.
================
*/
func (l *Ledger) SetDailyCapped(chars []int64) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, char := range chars {
		l.st.Capped[char] = true
	}
}

/*
================
Engage

Engages s (a strike on the Behemoth, a teleport onto it). False when s
is not a living participant in hunter or thief suit in the open world,
when it changed suit since it engaged, or when its account already
earns with another character; that refusal is told once per character,
in the next Sample's notices.
================
*/
func (l *Ledger) Engage(s Sample) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.engageLocked(s)
}

/*
================
engageLocked

Engage under mu.
================
*/
func (l *Ledger) engageLocked(s Sample) bool {
	if s.Role == RoleNone || !s.Alive || !s.OpenWorld || s.Account == "" {
		return false
	}
	if _, ok := l.st.Participants[s.CharID]; ok {
		return l.earningLocked(s) != nil
	}
	// Checked before the account's slot: a capped character leaves it
	// to another character of the account.
	if l.st.Capped[s.CharID] {
		if !l.st.Refused[s.CharID] {
			l.st.Refused[s.CharID] = true
			l.st.Pending = append(l.st.Pending, Notice{CharID: s.CharID, Text: DailyCapNotice(l.cfg.DailyRunCap)})
		}
		return false
	}
	if _, taken := l.st.AccountChar[s.Account]; taken {
		if !l.st.Refused[s.CharID] {
			l.st.Refused[s.CharID] = true
			l.st.Pending = append(l.st.Pending, Notice{CharID: s.CharID, Text: NoticeAccountTaken})
		}
		return false
	}
	l.st.Participants[s.CharID] = &participant{Account: s.Account, Role: s.Role}
	l.st.AccountChar[s.Account] = s.CharID
	l.gidMu.Lock()
	l.gids[s.Gid] = s.Account
	l.gidMu.Unlock()
	return true
}

/*
================
earningLocked

The participant row of s when it is engaged and still earning, else nil.
s in another suit than it engaged in (or out of suit while alive: a dead
character may report none) stops its earning for the run.
================
*/
func (l *Ledger) earningLocked(s Sample) *participant {
	p := l.st.Participants[s.CharID]
	if p == nil {
		return nil
	}
	if s.Role != p.Role && (s.Role != RoleNone || s.Alive) {
		p.Stopped = true
	}
	if p.Stopped {
		return nil
	}
	return p
}

//============================================================================

/*
================
CreditKill

Credits an event kill (JOB_WAR.md "Kills"): opposite suits, the victim
inside the radius, different accounts, the (killer account, victim
account) pair not credited within KillVictimCooldownS, the killer under
KillCap. The killer must earn in the run; a killer not yet engaged
engages by the kill, once the suit, radius and account rules pass
(controller ruling: JOB_WAR.md "Engagement" lists "scores an event
kill"), and only then must it earn. Returns the killer's credit count and whether this kill was credited.
================
*/
func (l *Ledger) CreditKill(k Kill, nowMs int64) (count int, credited bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	killer, victim := k.Killer, k.Victim
	if !opposite(killer.Role, victim.Role) || !(victim.Dist <= l.cfg.Radius) || killer.Account == victim.Account {
		return l.killsOf(killer.CharID), false
	}
	l.engageLocked(killer)
	p := l.earningLocked(killer)
	if p == nil {
		return l.killsOf(killer.CharID), false
	}
	if p.Kills >= l.cfg.KillCap {
		return p.Kills, false
	}
	victims := l.st.Pairs[killer.Account]
	if last, ok := victims[victim.Account]; ok && nowMs-last < int64(l.cfg.KillVictimCooldownS)*msPerSecond {
		return p.Kills, false
	}
	if victims == nil {
		victims = map[string]int64{}
		l.st.Pairs[killer.Account] = victims
	}
	victims[victim.Account] = nowMs
	p.Kills++
	return p.Kills, true
}

/*
================
opposite

Hunter against thief, either way.
================
*/
func opposite(a, b Role) bool {
	return (a == RoleHunter && b == RoleThief) || (a == RoleThief && b == RoleHunter)
}

/*
================
killsOf

A character's credited kills, zero when it never engaged.
================
*/
func (l *Ledger) killsOf(char int64) int {
	if p := l.st.Participants[char]; p != nil {
		return p.Kills
	}
	return 0
}

//============================================================================

//============================================================================

/*
================
AccountOf

The account of a gid seen at the last Sample or engaged since. Safe from
any goroutine: the simulation calls it under its own lock.
================
*/
func (l *Ledger) AccountOf(gid uint32) (string, bool) {
	l.gidMu.RLock()
	defer l.gidMu.RUnlock()
	acct, ok := l.gids[gid]
	return acct, ok
}

/*
================
Earned

What an engaged character acquired; false when it never engaged.
================
*/
func (l *Ledger) Earned(charID int64) (Earned, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	p := l.st.Participants[charID]
	if p == nil {
		return Earned{}, false
	}
	return l.earnedLocked(charID, p), true
}

/*
================
earnedLocked

The Earned row of an engaged character, under mu.
================
*/
func (l *Ledger) earnedLocked(charID int64, p *participant) Earned {
	return Earned{
		CharID: charID, Account: p.Account, Role: p.Role,
		HunterBase: p.Base, HunterBonus: p.Bonus, Kills: p.Kills,
		Earning: !p.Stopped,
	}
}

/*
================
RunID

The run this ledger records.
================
*/
func (l *Ledger) RunID() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.st.RunID
}

/*
================
Earners

Every engaged character's Earned row, sorted by CharID so a settlement
is deterministic. Read-only.
================
*/
func (l *Ledger) Earners() []Earned {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := make([]Earned, 0, len(l.st.Participants))
	for char, p := range l.st.Participants {
		out = append(out, l.earnedLocked(char, p))
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CharID < out[j].CharID })
	return out
}

/*
================
Snapshot

The whole ledger as JSON, for the crash-safe run record. Maps encode
with sorted keys, so equal ledgers give equal bytes.
================
*/
func (l *Ledger) Snapshot() ([]byte, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return json.Marshal(&l.st)
}

/*
================
RestoreLedger

A ledger from Snapshot's bytes. The gid map starts empty: the next
Sample rebuilds it.
================
*/
func RestoreLedger(data []byte, cfg Config, rc RouteConfig) (*Ledger, error) {
	l := &Ledger{cfg: cfg, rc: rc, gids: map[uint32]string{}, seats: map[int64]partySeat{}}
	if err := json.Unmarshal(data, &l.st); err != nil {
		return nil, fmt.Errorf("jobwar ledger: %w", err)
	}
	l.st.initMaps()
	for char, p := range l.st.Participants {
		if p == nil {
			return nil, fmt.Errorf("jobwar ledger: participant %d is null", char)
		}
	}
	return l, nil
}
