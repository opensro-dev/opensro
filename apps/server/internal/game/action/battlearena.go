/*
===========================================================================

battlearena.go - Battle Arena registration: the application lane and
its schedule

Port-only, not native (#3910). The v1.150 client has no Battle Arena;
the v1.188 reference server runs one, and this file is its registration
half on the later client's own wire (wire/battlearena.go):

  - C->S 0x74D3 applies for or cancels an arena application, answered
    on S->C 0x34D2 with the reference server's refusal codes or an
    accepted frame (the decision itself is battlearena.Admit);
  - the daily windows (battlearena.DefaultSlots, SRO_BATTLE_ARENA_SCHEDULE)
    broadcast their open, reminder, alarm and closed notices to every
    division with players in it, as the reference server relays the
    shard manager's codes to every world; the matches' arm and end go
    out the same way (battlearena_field.go, battlearena_match.go);
  - the arena manager's select result carries its state word, so the
    later client offers registration or its cancel and lists the
    window's rules.

The match - fielding the closed window's buckets onto the Score and
Flag worlds - is battlearena_field.go's and battlearena_match.go's: a window's close drains its
mode's applications through battleArenaClosed into the matcher. With SRO_BATTLE_ARENA off none of this
exists: 0x74D3 is refused silently (v1.150 has no such request), no
notice is sent and the manager's select result is the shipped bytes.

===========================================================================
*/

package action

import (
	"fmt"
	"sort"
	"sync"
	"sync/atomic"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/styria"
)

/*
================
battleArenaEvent

The registration book and the scheduler's last tick. Built only while
the switch is on (ConfigureBattleArena); a nil event is the feature
off.
================
*/
type battleArenaEvent struct {
	book *battlearena.Book
	// matches are the running matches (battlearena_match.go).
	matches battleArenaMatches

	// draining is set once the server begins to stop
	// (battlearena_shutdown.go): no window, application or match
	// survives it.
	draining atomic.Bool

	mu         sync.Mutex
	lastTickMs int64
	ticked     bool
}

/*
================
ConfigureBattleArena

Installs the Battle Arena registration lane while its switch is on.
Called once at startup; the schedule is read live from
rt.BattleArenaSlots (battleArenaSlots), which composition fills from
the environment.
================
*/
func (rt *Runtime) ConfigureBattleArena(value string) {
	if !battlearena.EnabledValue(value) {
		return
	}
	rt.battleArena = &battleArenaEvent{book: battlearena.NewBook()}
	rt.battleArenaMatcher = rt.battleArenaField
}

/*
================
battleArenaSlots

The runtime's daily windows, defaulted when unwired.
================
*/
func (rt *Runtime) battleArenaSlots() []battlearena.Slot {
	if len(rt.BattleArenaSlots) == 0 {
		return battlearena.DefaultSlots
	}
	return rt.BattleArenaSlots
}

/*
================
battleArenaAnswer

One 0x34D2 frame to the applicant.
================
*/
func battleArenaAnswer(payload []byte) OpResult {
	return OpResult{Frames: []wire.Frame{{Opcode: wire.OpBattleArenaNotice, Payload: payload}}}
}

/*
================
HandleBattleArenaRequest

Answers C->S 0x74D3. A cancel withdraws the talker's application
(refused with 1 when there is none); an apply is admitted or
refused by battlearena.Admit on the facts read here, under the
division lane, from the character record, its party and its guild.
================
*/
func (rt *Runtime) HandleBattleArenaRequest(divisionID string, character *enterworld.Character, payload []byte) OpResult {
	if rt.battleArena == nil {
		return OpResult{DiagnosticRefusal: "battle arena is off"}
	}
	if character == nil {
		return OpResult{DiagnosticRefusal: "characterNotFound"}
	}
	request, err := wire.DecodeBattleArenaRequest(payload)
	if err != nil {
		return OpResult{DiagnosticRefusal: err.Error()}
	}
	if rt.battleArena.draining.Load() {
		return OpResult{DiagnosticRefusal: "battle arena is stopping with the server"}
	}
	switch request.Action {
	case battlearena.ActionCancel:
		return battleArenaAnswer(rt.battleArenaCancel(divisionID, character.Name))
	case battlearena.ActionApply:
	default:
		return OpResult{DiagnosticRefusal: "battle arena request action is unknown"}
	}
	return rt.battleArenaApply(divisionID, character, request)
}

/*
================
battleArenaApply

An application, admitted or refused by battlearena.Admit on the facts
read here, under the division lane, from the character record, its
party and its guild. An accepted one posts its event call line
(eventcall.go).
================
*/
func (rt *Runtime) battleArenaApply(divisionID string, character *enterworld.Character, request wire.BattleArenaRequest) OpResult {
	book := rt.battleArena.book
	// The shard manager reads sixteen entrant ids at most and ignores the
	// rest of the body.
	if len(request.Entrants) > battlearena.MaxGuildEntrants {
		request.Entrants = request.Entrants[:battlearena.MaxGuildEntrants]
	}

	mode, rule := int(request.Mode), int(request.Rule)
	unlock := rt.lockDivision(divisionID)
	defer unlock()
	applicant, entry, publicName := rt.battleArenaApplicant(divisionID, character, mode, rule, request.Entrants)
	_, applicant.Registered = book.Marked(divisionID, character.Name)
	window, open := battlearena.OpenSlot(rt.battleArenaSlots(), rt.Now())
	if code := battlearena.Admit(mode, rule, window, open, applicant); code != battlearena.AnswerAccepted {
		return battleArenaAnswer(wire.EncodeBattleArenaRefusal(code))
	}
	if !book.Add(entry) {
		return battleArenaAnswer(wire.EncodeBattleArenaRefusal(battlearena.RefuseAlreadyRegistered))
	}
	if mode != battlearena.ModeGuild {
		rt.callRegistration(divisionID, character.AccountID, publicName, wire.EventCallBattleArena, uint8(mode),
			fmt.Sprintf("%s (%s)", arenaCallName, window.Describe()))
	}
	return battleArenaAnswer(wire.EncodeBattleArenaAccepted(uint8(mode), battlearena.ActionApply))
}

/*
================
battleArenaCancel

The answer to a cancel. The game server refuses 1 to a talker it holds
no mark for and forwards the rest; the shard manager answers 4 outside
the mark's mode's participation and 3 for an applicant it no longer
files, and only its acceptance drops the mark. So a fielded applicant,
still marked until the arena close, hears 4.
================
*/
func (rt *Runtime) battleArenaCancel(divisionID, name string) []byte {
	book := rt.battleArena.book
	mode, marked := book.Marked(divisionID, name)
	if !marked {
		return wire.EncodeBattleArenaRefusal(battlearena.RefuseNotRegistered)
	}
	if window, open := battlearena.OpenSlot(rt.battleArenaSlots(), rt.Now()); !open || window.Mode != mode {
		return wire.EncodeBattleArenaRefusal(battlearena.RefuseClosed)
	}
	entry, held := book.Remove(divisionID, name)
	if !held {
		return wire.EncodeBattleArenaRefusal(battlearena.RefuseUnknownUser)
	}
	return wire.EncodeBattleArenaAccepted(uint8(entry.Mode), battlearena.ActionCancel)
}

/*
================
battleArenaApplicant

The admission's facts and the book entry an accepted application
files. The record fields are read under the division door, as the
flag war's entry reads them; party and guild come from their owners.
================
*/
func (rt *Runtime) battleArenaApplicant(divisionID string, character *enterworld.Character,
	mode, rule int, entrants []uint32) (battlearena.Applicant, battlearena.Entry, string) {
	var (
		applicant  battlearena.Applicant
		guildID    int64
		jobThief   bool
		publicName string
	)
	gid := enterworld.ObjectIDForCharacter(character)
	rt.deps.Read(divisionID, func() {
		if character.Level != nil {
			applicant.Level = int(*character.Level)
		}
		applicant.CanEnter = rt.battleArenaCanEnter(divisionID, character)
		job := enterworld.DressedJob(character)
		applicant.JobSuit = job != 0
		publicName = character.Name
		if applicant.JobSuit {
			publicName = jobKillAlias(character, job)
		}
		jobThief = job == domain.JobThief
		if character.GuildID != nil {
			guildID = *character.GuildID
		}
	})
	entry := battlearena.Entry{
		Division: divisionID, CharacterID: character.ID, Name: character.Name, Gid: gid,
		Mode: mode, Rule: rule, Level: applicant.Level, JobSuit: applicant.JobSuit, JobThief: jobThief,
	}
	if party := rt.rewardPartyOf(divisionID, gid); party != nil {
		applicant.InParty = true
		applicant.PartySize = len(party.Members)
		entry.PartyMembers = append([]uint32(nil), party.Members...)
		entry.PartyOrder = party.Order
	}
	if mode == battlearena.ModeGuild {
		applicant.Entrants = len(entrants)
		var resolved int64
		resolved, applicant.InGuild, applicant.EntrantsValid = rt.battleArenaGuild(divisionID, character, guildID, entrants)
		if applicant.InGuild {
			entry.GuildID = resolved
			entry.GuildEntrants = append([]uint32(nil), entrants...)
		}
	}
	return applicant, entry, publicName
}

/*
================
battleArenaCanEnter

The entry conditions' "can enter" half, which the application and the
close both run (the reference server runs one check at both;
battleArenaCheckEntries). The
flag war's entry admission (alive, open world, not mounted, not in a
free battle), no return anchor of another programme, not pending
deletion, and no stall kept: the reference check refuses the stall
keeper's action states. It does not refuse the exchange's state, so an
exchange is no refusal here. Read under the division door.
================
*/
func (rt *Runtime) battleArenaCanEnter(divisionID string, character *enterworld.Character) bool {
	return rt.flagWarCanEnter(character) && rt.battleArenaFree(divisionID, character)
}

/*
================
battleArenaFree

The entry conditions past the flag war's admission: not pending
deletion, no return anchor of another programme, no stall kept.
================
*/
func (rt *Runtime) battleArenaFree(divisionID string, character *enterworld.Character) bool {
	if character == nil || character.DeletePending {
		return false
	}
	if character.World != nil && character.World.InstanceReturn != nil {
		return false
	}
	return rt.Stalls == nil || !rt.Stalls.Keeping(divisionID, character.Name)
}

/*
================
battleArenaGuild

The applicant's guild (the store's answer over the record's), whether
the applicant is in it, and whether every
named entrant is one of its members (an entrant outside the guild
voids the list: the shard manager drops an unknown guild member at
confirmation, so the port refuses the list up front - PORT
INFERENCE). Entrants are identities: a member's is its character's
object identity.
================
*/
func (rt *Runtime) battleArenaGuild(divisionID string, character *enterworld.Character,
	guildID int64, entrants []uint32) (resolved int64, inGuild, entrantsValid bool) {
	store := rt.guildStore()
	if store == nil {
		return 0, false, false
	}
	if owned, ok := store.GuildOfCharacter(divisionID, character.ID); ok && owned != 0 {
		guildID = owned
	}
	if guildID == 0 {
		return 0, false, false
	}
	_, members, ok := store.Guild(divisionID, guildID)
	if !ok {
		return 0, false, false
	}
	memberGids := make(map[uint32]bool, len(members))
	for _, member := range members {
		memberGids[enterworld.ObjectIDForCharacter(&enterworld.Character{ID: member.CharID})] = true
	}
	entrantsValid = true
	seen := make(map[uint32]bool, len(entrants))
	for _, entrant := range entrants {
		if !memberGids[entrant] || seen[entrant] {
			entrantsValid = false
		}
		seen[entrant] = true
	}
	return guildID, true, entrantsValid
}

/*
================
battleArenaManagerState

The arena manager's state word for one selecting player:
0x8000 while they hold a mark (an application, and after the window's
close a fielded or silently dropped one, until the arena close), else
the open window's mode OR its rule mask, or the no-window mode (4) when
none is open. ok is false
for any other NPC and while the switch is off: those select results
stay the shipped bytes.
================
*/
func (rt *Runtime) battleArenaManagerState(divisionID string, character *enterworld.Character, npcCodename string) (uint16, bool) {
	if rt.battleArena == nil || character == nil || npcCodename != styria.ManagerCodename {
		return 0, false
	}
	if _, marked := rt.battleArena.book.Marked(divisionID, character.Name); marked {
		return battleArenaStateRegistered, true
	}
	window, open := battlearena.OpenSlot(rt.battleArenaSlots(), rt.Now())
	if !open {
		return battlearena.ModeNone, true
	}
	return uint16(window.Mode) | window.RuleMask, true
}

// battleArenaStateRegistered is the manager state of a marked player.
const battleArenaStateRegistered uint16 = 0x8000

/*
================
advanceBattleArena

The scheduler's tick step: every window notice whose instant passed
since the last tick broadcasts, in time order; a window's close also
drains its mode's applications (battleArenaClosed), and an arena close
drops every applicant's mark. Off, or once the
server has begun to stop (battlearena_shutdown.go), the step is the
nil check.
================
*/
func (rt *Runtime) advanceBattleArena(nowMs int64) []simulation.DivisionFrames {
	if rt.battleArena == nil || rt.battleArena.draining.Load() {
		return nil
	}
	event := rt.battleArena
	event.mu.Lock()
	if !event.ticked {
		event.ticked = true
		event.lastTickMs = nowMs
	}
	previous := event.lastTickMs
	event.lastTickMs = nowMs
	event.mu.Unlock()

	// An arena close wipes every mark, of every mode, and ends its mode
	// server-wide, ahead of the instant's window edges (inference: the
	// end is handled first at a shared second).
	var out []simulation.DivisionFrames
	for _, slot := range battlearena.ArenaClosesBetween(rt.battleArenaSlots(), time.UnixMilli(previous), time.UnixMilli(nowMs)) {
		event.book.ClearMarks()
		out = append(out, rt.battleArenaArenaClose(slot.Mode, nowMs)...)
	}
	for _, edge := range battlearena.EdgesBetween(rt.battleArenaSlots(), time.UnixMilli(previous), time.UnixMilli(nowMs)) {
		mask := edge.Slot.RuleMask
		var fielded []simulation.DivisionFrames
		if edge.Notice == battlearena.NoticeClosed {
			// An earlier window's decided matches end before this
			// window fields (battleArenaEndDecided).
			out = append(out, rt.battleArenaEndDecided(nowMs)...)
			// The close zeroes the manager's mask word before it sends it
			mask = 0
			fielded = rt.battleArenaClosed(edge.Slot, event.book.Drain(edge.Slot.Mode))
		}
		out = append(out, rt.battleArenaBroadcast(wire.EncodeBattleArenaNotice(edge.Notice, uint8(edge.Slot.Mode), mask))...)
		rt.callBattleArena(edge)
		// The participation's end is heard before the fielded matches'
		// arm: the shard manager ends the participation, then fields.
		out = append(out, fielded...)
	}
	// The running matches tick after the schedule, so a window's close
	// starts its matches on the same tick (battlearena_match.go).
	return append(out, rt.advanceBattleArenaMatches(nowMs)...)
}

/*
================
battleArenaClosed

A window's close with its applications, by the shard manager's
(mode, rule) bucket. The matcher (battleArenaField, installed by
ConfigureBattleArena) takes them from here; with no matcher installed
(a test runtime) the applications simply end with the window. Returns
the fielding's server-wide arm and state syncs (battleArenaField).
================
*/
func (rt *Runtime) battleArenaClosed(slot battlearena.Slot, buckets map[int][]battlearena.Entry) []simulation.DivisionFrames {
	if rt.battleArenaMatcher != nil {
		return rt.battleArenaMatcher(slot, buckets)
	}
	return nil
}

/*
================
battleArenaBroadcast

One notice to every division with admitted players.
================
*/
func (rt *Runtime) battleArenaBroadcast(payload []byte) []simulation.DivisionFrames {
	divisions := rt.admittedDivisionIDs()
	out := make([]simulation.DivisionFrames, 0, len(divisions))
	for _, division := range divisions {
		out = append(out, simulation.DivisionFrames{
			DivisionID: division,
			Frames:     []simulation.Frame{{Opcode: wire.OpBattleArenaNotice, Payload: payload}},
		})
	}
	return out
}

/*
================
admittedDivisionIDs

The divisions with admitted players, sorted: the audience of a
world-wide notice.
================
*/
func (rt *Runtime) admittedDivisionIDs() []string {
	divisions := map[string]bool{}
	rt.characterAdmissions.Range(func(_, value any) bool {
		divisions[value.(populationAdmission).division] = true
		return true
	})
	names := make([]string, 0, len(divisions))
	for division := range divisions {
		names = append(names, division)
	}
	sort.Strings(names)
	return names
}
