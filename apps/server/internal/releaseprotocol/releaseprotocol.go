/*
===========================================================================

releaseprotocol.go - the one version a browser and a server must agree on

A release protocol names the complete set of browser-facing wire contracts
(the EnterWorld DTO, the character list). This package owns those contract
versions; their encoders read them from here, so a wire change cannot
happen without a new release protocol.

Every browser request declares the protocol it was built for in the
X-OpenSRO-Protocol header. A server serves every protocol from Oldest to
Current and refuses any other with 426 Upgrade Required and the protocol
it speaks; the browser then offers the newer
release instead of failing inside a decoder. Release admission publishes a
protocol change only as one coordinated server and client release.

Transport sessions need no second check: their admission tokens are minted
only by requests that passed this one.

This package imports only the standard library, so every owner can use it.

===========================================================================
*/
package releaseprotocol

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Header carries the release protocol a browser was built for.
const Header = "X-OpenSRO-Protocol"

// Contracts are the browser-facing wire contracts one protocol fixes.
/*
================
Contracts
================
*/
type Contracts struct {
	Companions int // native populated summoner items and concurrent COS lifetimes
	Bootstrap  int // the EnterWorld DTO
	Roster     int // the character list
	References int // the public reference file beside the transport
	Effects    int // the attached-effect stream the transport sends
	Friends    int // the friend request's prompt and consent
	Notices    int // the port-only 0x3667 notice channels
	Movement   int // the 0xB738 movement acknowledgement's source block
	Wanted     int // the port-only 0x3FBA most-wanted state frame
	Chat       int // the port-only item-link tails on player chat
	World      int // the seasonal layer a region bundle's placement carries
	Market     int // the port-only opcode-20 consignment market control frame
	Arena      int // the Battle Arena manager word on the NPC select grant
	Attendance int // the port-only 0x3FD2 attendance snapshot's tier rows
}

// Current is the release protocol this build speaks, and the contract
// versions it fixes. Encoders version their payloads from these.
const (
	// Protocol 25 publishes the v1.696 Magic POP pool and category tree
	// (gachaPool, reference file contract 4): the server rolls that
	// table's entry ids 1..12, which a protocol-24 tab shows as its own
	// hard-coded v1.150 prizes (client gacha-catalog.ts), so it would
	// pay a prize other than the one it shows. A roll is ordinary play,
	// so Oldest moves with Current.
	// Protocol 23 admits the port-only smallest-stack reload control
	// (opcode 22, client commerce-controls.ts AMMO_RELOAD_CONTROL;
	// action/ammunitionpreference.go, #4527): one byte the client
	// declares per session, read per shot, never answered. Only the
	// Experimental row's opt-in reaches it, and the frame is
	// client-to-server only, so a protocol-22 tab computes nothing
	// wrong and stays served (Oldest does not move, per the rule below).
	// Protocol 22 (BootstrapContract 3) sends the EnterWorld session
	// constants - the bootstrap's refObjSnapshot and magicOptionSnapshot
	// and the game-ready commerce seed - once per session (#4421): a
	// re-entry whose request states the constants digest it holds omits
	// them and keeps its tables. A protocol-21 tab refuses the
	// contract-3 bootstrap outright (its bootstrap requires
	// protocolVersion 2), so it cannot re-enter at all; Oldest moves
	// with Current and the 426 reloads every open tab.
	// Protocol 21 writes the rent deadline leg on every row of a rental
	// reference, as 0 on a permanent one (item/wire rentrefs.go, #4240). A
	// tab without the leg decode (protocol 19, or a 20 built before
	// #4311) misreads a permanent Halloween or Sparta avatar and is
	// refused entry (S2), so Oldest moves with Current.
	// Protocol 20 admits the port-only skill reset control (opcode 21,
	// progression/skillrecall.go SkillRecallControl; SRO_SKILL_RESET_SCROLL),
	// which a protocol-19 tab's world gate would end the session on.
	// Protocol 19 adds the port-only 0x3FCB Blue Berserk level (cap-110), so a
	// client that reads it is the one served. Protocol 18 admits the
	// port-only consignment market's control frame (see MarketContract 1).
	// Protocol 17 adds survival checkpoint
	// rewards and tags the seasonal decoration's placements with their
	// world layer (see WorldContract 1). Protocol 16 grows a pet chat
	// link to name its pet (see ChatContract 2).
	// Protocol 26 admits ten-second Blood Hunt shields on 0x3FB2.
	// Protocol 27 (ArenaContract 1) grows the arena manager's 0xB45A
	// select grant by the Battle Arena state word (SRO_BATTLE_ARENA,
	// #3910).
	// The port-only 0x3FD4 Collection Book snapshot (#4898) rides
	// Current unbumped, like the frames above: only a shard running
	// SRO_CAP110_TEMPLE sends it, and a client that predates it drops
	// the unknown frame and shows no book. No contract carries it.
	// The port-only 0x3FD5 honor points column (SRO_ACTIVITY_HONOR) rides
	// Current unbumped the same way: sent only by a shard running the
	// Activity Honor, before each 0xB2D0; a client that predates it
	// drops it and keeps the native column head.
	// Protocol 28 reads asset schema 6: every archive image is its NTX
	// container (.texture), not a PNG (#5301, #5302).
	// Protocol 29 (AttendanceContract 1) gives each attendance tier on
	// 0x3FD2 a list of items with counts (SRO_ATTENDANCE, #3255).
	// Protocol 30 marks bound inventory bodies and accepts confirmed disposal.
	// Protocol 31 reads the one-sale inventory mark. Older decoders include it in the item ID.
	// Protocol 32 appends the ranked round meter to duel state.
	// Protocol 33 reads level and max HP on scaled solo Survival Arena spawns.
	// Protocol 34 ends a skill action on the client's own last clip: a
	// normal action end publishes no 0xB505 mode 2, as the v1.188 server
	// (docs/native/COMBAT_ACTION_END.md).
	// Protocol 35 states the Cave of Discipline's payers: the entrant's
	// own gold and their guild's points (SRO_SIEGE_DUNGEON, #4981).
	Current = 35
	// Oldest is the oldest protocol this server still serves. A bump
	// whose change an older client cannot survive in ordinary play moves
	// Oldest with Current; a bump whose change only a new, opt-in action
	// reaches keeps the older protocol served, so a running client (a
	// player's open tab, an unattended automation client) is not locked
	// out by a release it never needed (r204k, 2026-11-25: protocol 20
	// refused every protocol-19 client with 426 although 19 and 20 differ
	// only in the skill reset reply).
	// 21 serves only 21: the rent leg is ordinary play (any character
	// holding a permanent rental-kind avatar), which no older tab reads.
	// 22 serves only 22: the contract-3 bootstrap refusal is ordinary
	// play too (every re-entry after a teleport).
	// 23 serves 22 too: only the opt-in reload declaration reaches the
	// new frame (see Current), so an open 22 tab is never locked out.
	// 24 serves 22 and 23: only a wide amount a protocol-24 tab sends
	// reaches the wide frames (see Current).
	// 25 serves only 25: a 24 tab (or 23 or 22, which share its
	// contracts) reads no gachaPool, so it shows the twelve v1.150
	// prizes its client hard-codes while the server rolls the v1.696
	// table's entry ids 1..12, and a roll would pay a prize other than
	// the one shown. The reference fetch that carries the pool is
	// ordinary play, so all three are refused with the 426 that
	// reloads them.
	// 27 keeps 26 served, except on a shard with SRO_BATTLE_ARENA on
	// (an opt-in feature, off by default): there selecting the arena
	// manager, a town NPC, is ordinary play and sends the longer grant a
	// 26 tab cannot read, so that shard serves only 27 (RequireFrom,
	// wired by sro-gameworld).
	// Protocol 25 rejects the Blood Hunt flag and duration.
	// 28 serves only 28: a 27 tab asks for the .png images asset schema
	// 6 no longer publishes, in ordinary play (every icon and window),
	// so it is refused with the 426 that reloads it.
	// 29 keeps 28 served, except on a shard with SRO_ATTENDANCE on (an
	// opt-in feature, off by default): there every entered session gets
	// the attendance snapshot on first sight, ordinary play, and a 28
	// tab ends its session on the contract-1 tier rows, so that shard
	// serves only 29 (RequireFrom, wired by sro-gameworld).
	// Earlier tabs cannot decode a bound row on login.
	// Only ranked shards require the meter after the roster.
	// 34 serves only 34: a 33 tab waits on the 0xB505 mode 2 a normal
	// action end no longer sends, and a chain root held its caster
	// until it came, in ordinary play (every skill).
	// 35 keeps 34 served, except on a shard with SRO_SIEGE_DUNGEON on
	// (off by default): there a 34 tab says the guild pays the entry's
	// gold while the server takes it from the player, so that shard
	// serves only 35 (RequireFrom, wired by sro-gameworld).
	Oldest                = 34
	PvpMeterProtocol      = 32
	SurvivalSpawnProtocol = 33
	// SiegeDungeonProtocol is the first protocol whose cave window names
	// the entrant as the gold's payer.
	SiegeDungeonProtocol = 35
	// The arena contract: 1 appends the Battle Arena manager's u16 state
	// word (applied, or the open window's mode and rule mask) to the
	// 0xB45A select grant of NPC_BATTLE_ARENA_MANAGER, as the later
	// server writes it. A protocol-25 client refuses a grant longer than
	// it knows and ends the session, so a tab that selects the manager
	// must be one that reads the word.
	ArenaContract = 1
	// ArenaProtocol is the first protocol carrying ArenaContract 1: the
	// oldest a shard with SRO_BATTLE_ARENA on serves (RequireFrom).
	ArenaProtocol = 27
	// The attendance contract: 1 writes each tier of the port-only
	// 0x3FD2 snapshot as its days and a list of (u16 count, codename)
	// items (item/wire attendance.go), where contract 0 wrote one
	// codename. A protocol-28 client's decoder reads the new rows as a
	// malformed body and the throw ends its session, so a tab on a shard
	// that sends the snapshot must be one that reads the rows.
	AttendanceContract = 1
	// AttendanceProtocol is the first protocol carrying
	// AttendanceContract 1: the oldest a shard with SRO_ATTENDANCE on
	// serves (RequireFrom).
	AttendanceProtocol = 29
	// The market contract: 1 carries the port-only consignment market
	// (SRO_CONSIGNMENT) on control opcode 20 both ways, and the server
	// pushes it unasked: a sale's proceeds and notice to an online
	// seller (action market.go MarketProceedsTick, marketPaySeller) and
	// an offer's change to the other party (marketTell). A protocol-17
	// client's world gate admits only controls 11-19 and ends the
	// session on any other (commerce-controls.ts isWorldControl, the F10
	// Item Mall disconnect), so the bump sends every open tab the 426
	// that reloads it onto a client that admits the frame.
	MarketContract = 1
	// The world contract: 1 tags a region bundle placement with the
	// seasonal layer that owns it (layerobject.json, #3265), drawn only
	// while that layer's event group is on. Region bundles keep their
	// path across releases, so a protocol-16 tab that loads a rebuilt one
	// ignores the tag and draws every season's props at once; the bump
	// sends it the 426 that reloads it onto a client that filters them.
	WorldContract = 1
	// The chat contract: 1 carries the port-only item links
	// (SRO_CHAT_ITEM_LINKS): a link block after the text of a 0x7367 request
	// and of a 0x75BD Global Chatting use, and the linked item bodies after
	// the text of a player 0x3667 line. A protocol-13 client reads that
	// tail as trailing bytes and fails its session, so the bump sends every
	// open tab the 426 that reloads it onto a client that reads links.
	// 2 names the pet a pet-source link means: [u32 gid] after the slot
	// (a grab pet lives on its summon item's row, beside other bagged
	// companions), so a protocol-15 client would misread the request
	// block; the bump reloads it onto a client that names the pet.
	ChatContract = 2
	// The wanted contract: 1 sends the port-only 0x3FBA most-wanted
	// state (level, kills into the level, dressed job, kills per level,
	// lapse) to a streak holder for the buff-board row (#1849). A
	// protocol-11 client decodes nothing wrong but never shows the row;
	// the bump sends every open tab the 426 that reloads it onto a
	// client that can. 2 grows the body with the level's bounty gold
	// and the milliseconds until the next decay step (a duration the
	// server measures, never a clock time), so the row shows the
	// bounty and counts down on any client clock (#2721). A
	// protocol-12 client refuses the longer body as malformed; the
	// bump exists to reload it away, as contract 1's did.
	WantedContract = 2
	// The movement contract: 1 carries the 0xB738 acknowledgement's
	// source block as [f32 x][f32 y][f32 z] on every floor (#1744). The
	// retail i16 x10 source words cap at +-3276.7 units, which the
	// port's one-frame tomb floors (0x8002-0x8006) overflow, so the
	// block was simply omitted there and viewers saw the walker frozen
	// until the next settle. The owner waived byte-parity for this one
	// block (option 5): a protocol-10 client reads the longer block as
	// a malformed ack and drops every walk, which is exactly what the
	// bump exists to reload away from.
	MovementContract = 1
	// The notice contract: 1 carries the job-kill announcement on 0x3667
	// channel 0x80 (#1011) and the seal-drop and +8..+11 announcements on
	// 0x81 (#1019), laid out like channel 7 so a player can hide them; 0x81
	// also carries the player and item it names after its text (#1068). A
	// protocol-9 client decodes the packet but drops both channels
	// (decodeChatBroadcast returns null), so its player never sees them;
	// the bump (F9) sends every open tab the 426 that reloads it onto a
	// client that shows them.
	NoticesContract = 1
	// The friend contract: 1 asks the target first, as the original does
	// (#965/#966): S->C 0x7164 prompts the target, its C->S 0x3012 {jid,
	// serial, accept} answers, and 0xB164/0xB5DB carry the results. A
	// protocol-8 client decodes nothing wrong but ignores the prompt, so
	// every request to it waits out the 30 s window and cancels. The owner
	// made that a protocol change (2026-10-14, F8): the bump sends every
	// open tab the 426 that reloads it onto a client that can answer.
	FriendsContract = 1
	// The attached-effect contract: 1 sends every heal, cure and revival
	// recipient a token-0 0xB419 (the server's attached-effect send). No
	// B6A0 ever ends one, so a client must retire it itself; a protocol-7
	// client keeps every one and ends its session at 2048 rows. It decodes
	// the packet but cannot sustain the stream, which is a protocol change
	// all the same.
	EffectsContract = 1
	// The companion contract: 3 adds pet passive cooldowns, paid Bond
	// feedback, public buffs and a separate crow wind opcode; 2 lifts the COS bag capacity bound to its
	// one wire byte (#801), so an item-mall transport's 141 to 177 slots
	// decode; 1 added populated summoners and concurrent COS lifetimes and
	// refused a bag over 140.
	// Contract 4 adds Blood Hunt shield grants and retirement.
	CompanionsContract = 4
	// The EnterWorld DTO: 3 lets a re-entry omit the session constants
	// (refObjSnapshot, magicOptionSnapshot) when its request states the
	// digest the bootstrap named (#4421); 2 was the first browser DTO.
	BootstrapContract = 3
	RosterContract    = 2 // the character list: worn items as (RefItemID, plus)
	// The reference file: 4 adds the v1.696 Magic POP pool and category
	// tree (gachaPool) a protocol-24 tab cannot read; 3 adds every
	// creatable monster's row (refObjSnapshot, #369); 2 published the
	// static item rows a login used to repeat (refItemSnapshot); 1 held
	// skills and item commands only.
	ReferencesContract = 4
)

// history names every protocol a release has shipped. A browser and a
// server agree only when they speak the same one.
var history = map[int]Contracts{
	2:  {Bootstrap: 2, Roster: 1, References: 1},
	3:  {Bootstrap: 2, Roster: 2, References: 1},
	4:  {Bootstrap: 2, Roster: 2, References: 2},
	5:  {Bootstrap: 2, Roster: 2, References: 2, Companions: 1},
	6:  {Bootstrap: 2, Roster: 2, References: 3, Companions: 1},
	7:  {Bootstrap: 2, Roster: 2, References: 3, Companions: 2},
	8:  {Bootstrap: 2, Roster: 2, References: 3, Companions: 2, Effects: 1},
	9:  {Bootstrap: 2, Roster: 2, References: 3, Companions: 2, Effects: 1, Friends: 1},
	10: {Bootstrap: 2, Roster: 2, References: 3, Companions: 2, Effects: 1, Friends: 1, Notices: 1},
	11: {Bootstrap: 2, Roster: 2, References: 3, Companions: 2, Effects: 1, Friends: 1, Notices: 1, Movement: 1},
	12: {Bootstrap: 2, Roster: 2, References: 3, Companions: 2, Effects: 1, Friends: 1, Notices: 1, Movement: 1, Wanted: 1},
	13: {Bootstrap: 2, Roster: 2, References: 3, Companions: 2, Effects: 1, Friends: 1, Notices: 1, Movement: 1, Wanted: 2},
	14: {Bootstrap: 2, Roster: 2, References: 3, Companions: 2, Effects: 1, Friends: 1, Notices: 1, Movement: 1, Wanted: 2, Chat: 1},
	15: {Bootstrap: 2, Roster: 2, References: 3, Companions: 3, Effects: 1, Friends: 1, Notices: 1, Movement: 1, Wanted: 2, Chat: 1},
	16: {Bootstrap: 2, Roster: 2, References: 3, Companions: 3, Effects: 1, Friends: 1, Notices: 1, Movement: 1, Wanted: 2, Chat: 2},
	17: {Bootstrap: 2, Roster: 2, References: 3, Companions: 3, Effects: 1, Friends: 1, Notices: 1, Movement: 1, Wanted: 2, Chat: 2, World: 1},
	21: {Bootstrap: 2, Roster: 2, References: 3, Companions: 3, Effects: 1, Friends: 1, Notices: 1, Movement: 1, Wanted: 2, Chat: 2, World: 1, Market: 1},
	24: {Bootstrap: 3, Roster: 2, References: 3, Companions: 3, Effects: 1, Friends: 1, Notices: 1, Movement: 1, Wanted: 2, Chat: 2, World: 1, Market: 1},
	25: {Bootstrap: 3, Roster: 2, References: 4, Companions: 3, Effects: 1, Friends: 1, Notices: 1, Movement: 1, Wanted: 2, Chat: 2, World: 1, Market: 1},
	26: {Bootstrap: 3, Roster: 2, References: 4, Companions: 4, Effects: 1, Friends: 1, Notices: 1, Movement: 1, Wanted: 2, Chat: 2, World: 1, Market: 1},
	28: {Bootstrap: 3, Roster: 2, References: 4, Companions: 4, Effects: 1, Friends: 1, Notices: 1, Movement: 1, Wanted: 2, Chat: 2, World: 1, Market: 1, Arena: 1},
	Current: {Bootstrap: BootstrapContract, Roster: RosterContract, References: ReferencesContract, Companions: CompanionsContract,
		Effects: EffectsContract, Friends: FriendsContract, Notices: NoticesContract, Movement: MovementContract, Wanted: WantedContract,
		Chat: ChatContract, World: WorldContract, Market: MarketContract, Arena: ArenaContract, Attendance: AttendanceContract},
}

/*
================
ContractsOf

The contracts a released protocol fixes.
================
*/
func ContractsOf(protocol int) (Contracts, bool) {
	contracts, ok := history[protocol]
	return contracts, ok
}

/*
================
Require

Refuses a browser request whose declared protocol Accepts refuses. CORS
preflights pass untouched: they carry no declaration and no application
state, and the browser sends the declared request next.
================
*/
func Require(next http.Handler) http.Handler {
	return RequireRetiring(nil, next)
}

/*
================
RequireFrom

Require with a later oldest protocol for this server: a shard whose
switches make an older tab's ordinary play fail serves only from oldest
(see Oldest). An oldest below Oldest is Oldest; one past Current is
Current.
================
*/
func RequireFrom(oldest int, next http.Handler) http.Handler {
	return requireFrom(min(max(oldest, Oldest), Current), nil, next)
}

/*
================
RequireRetiring

Require for a route whose job is to forget browser state: leaving the
world for character select, or logging out. An outdated tab's request is
still refused, so the tab learns to reload, but retire runs first on
the refused request. Forgetting is subtractive and its wire shape has
never changed, and a forget that only a current tab could make left an
outdated tab's remembered character in place, so its next reload walked
straight back into the world (ops #329). retire may be nil.
================
*/
func RequireRetiring(retire func(http.ResponseWriter, *http.Request), next http.Handler) http.Handler {
	return requireFrom(Oldest, retire, next)
}

/*
================
requireFrom

The one declaration check: serves oldest through Current.
================
*/
func requireFrom(oldest int, retire func(http.ResponseWriter, *http.Request), next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			next.ServeHTTP(w, r)
			return
		}
		value := r.Header.Get(Header)
		declared, err := strconv.Atoi(value)
		if err != nil || declared < oldest || !Accepts(declared) {
			if retire != nil {
				retire(w, r)
			}
			refusals.note(value, time.Now())
			refuse(w)
			return
		}
		next.ServeHTTP(w, r)
	})
}

/*
================
Accepts

True when this server serves a browser built for protocol declared.
================
*/
func Accepts(declared int) bool {
	return declared >= Oldest && declared <= Current
}

//============================================================================

// refusalLogInterval paces the refusal summary: a release turns every
// open tab away at once, and one line per request would flood the log.
const refusalLogInterval = time.Minute

// maxRefusalKinds bounds the declared values one summary counts; the
// header is client text, so anything past the bound is counted as other.
const maxRefusalKinds = 8

// undeclared counts the callers that sent no protocol header.
const undeclared = "none"

/*
================
refusalLog

Counts refused declarations and writes one summary per interval, naming
each declared value, so a release that locks clients out shows in the
log with the protocol they speak (r204k: the edge log keeps no request
headers, and the lockout was found only by reading loopback traffic).
================
*/
type refusalLog struct {
	mu     sync.Mutex
	since  time.Time
	counts map[string]int
}

var refusals refusalLog

/*
================
refusalLog.note
================
*/
func (l *refusalLog) note(declared string, now time.Time) {
	// The header is client text and becomes a log field key: only a
	// short run of digits is named; anything else (spaces, "=", line
	// breaks that could forge log text) is counted as other.
	switch {
	case declared == "":
		declared = undeclared
	case len(declared) > 8 || strings.Trim(declared, "0123456789") != "":
		declared = "other"
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.counts == nil {
		l.counts, l.since = map[string]int{}, now
	}
	// One slot stays free for "other" itself.
	if _, seen := l.counts[declared]; !seen && declared != "other" && len(l.counts) >= maxRefusalKinds-1 {
		declared = "other"
	}
	l.counts[declared]++
	if now.Sub(l.since) < refusalLogInterval {
		return
	}
	attrs := []any{"served", strconv.Itoa(Oldest) + "-" + strconv.Itoa(Current), "window", now.Sub(l.since).Round(time.Second).String()}
	for value, count := range l.counts {
		attrs = append(attrs, "declared_"+value, count)
	}
	level, message := slog.LevelWarn, "releaseprotocol: refused outdated clients with 426"
	if len(l.counts) == 1 && l.counts[undeclared] > 0 {
		// Every game client declares its protocol. A caller that declares
		// none is a script reading the served protocol off the refusal.
		level, message = slog.LevelInfo, "releaseprotocol: answered undeclared callers with 426"
	}
	slog.Log(context.Background(), level, message, attrs...)
	l.counts, l.since = map[string]int{}, now
}

/*
================
refuse

426 with a body naming the protocol this server speaks.
================
*/
func refuse(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusUpgradeRequired)
	_ = json.NewEncoder(w).Encode(map[string]any{"error": "client-outdated", "protocol": Current})
}
