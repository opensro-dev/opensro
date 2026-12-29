/*
===========================================================================

flagwar_match.go - the Capture the Flag match owner

PR 2 of the flag war (#887): the daily match itself. PR 1 shipped the
registration scheduler; this file is the rt.FlagWarMatchStart hook the
scheduler fires at the start instant, the match tick (channels, the
carrier, the elapsed sync, the ending), and the reward mint queue.
The arena objects, the click/combat interactions and the side
monsters live in flagwar_arena.go.

Native evidence (research/docs/reverse-engineering/server/
FlagWarServer.md checkpoints 2-4, client FlagWarClient.md checkpoint
1; the checkpoint-4 geometry was pinned at the decisive layer):

  - The arena is region 0x8009. Pole 0 (white, centre) stands at
    (992, 0, -340), pole 1 (red, side 0) at (1578, 0, 202), pole 2
    (blue, side 1) at (339, 0, 198). Team spawns: side 0 (2104, 0, -8),
    side 1 (-183, 0, 5). Each side fields ten monsters scattered
    within 300 of its anchor (side 0 (1314, 0, 255), side 1
    (607, 0, 200)); exactly one per side carries the master key: its
    death spawns the key NPC at the corpse.
  - The monster family follows the match level bracket byte 0..6.
    The reference server fields seven level-tagged event monsters;
    the shipped v1.150 characterdata carries the same event family
    under its own names and levels: MOB_EV_WOLF (level 25, brackets
    0-1), MOB_EV_RAVEN (45, bracket 2), MOB_EV_PENGUIN (60, bracket
    3), MOB_EV_KANGAROO (75, bracket 4), MOB_EV_JINN (85, bracket 5).
    No 95-class event monster ships in v1.150 data, so bracket 6
    fields the jinn again (PORT CHOICE, recorded here).
    PORT INFERENCE (recorded, not a native fact): the port flies one
    bracket per match from the mean participant level,
    clamp((avg-20)/15, 0, 6).
  - Channels run five seconds; the carrier drops the flag after sixty
    seconds (0xEA60 = 60000 ms); the elapsed sync rides every ten
    seconds; the match clock is twenty minutes (client timer
    0x124F80 ms). The winner is the side whose team pole flies when
    the clock ends; the centre pole alone never wins.
  - Rewards: winning-team players (contributors only when the trophy
    exchange is enabled) take one
    ITEM_ETC_E070919_TROPHY (owner substitution for the reference
    server's ice trophy, which does not exist in the shipped data);
    a human killer earns one for an enemy carrier within nine levels.
    Optional kill trophies include other human opponents. Earned cards
    pay on captures or, optionally, at the end for contributors.

Port choices (labelled, reversible): teams split evenly alternating by
sign-up order; a match object (pole, dropped flag, master key, door)
is a match-owned NPC-band object whose clicks are intercepted before
roster resolution, because a click must arrive as an NPC interaction,
not a monster attack. Dead side monsters do not respawn.

===========================================================================
*/

package action

import (
	"sort"
	"sync"
	"sync/atomic"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

// The arena region (FlagWarServer.md checkpoint 4: the pole records
// are keyed -1/0/1 against regioncode 0x8009's world-size anchor).
const flagWarArenaRegionID uint16 = 0x8009

// Arena geometry (native, checkpoint 4). Y is the authored height 0.
var (
	flagWarPoleSpawns = [3]simulation.Spawn{
		{RegionID: flagWarArenaRegionID, X: 992, Y: 0, Z: -340}, // 0 white, centre
		{RegionID: flagWarArenaRegionID, X: 1578, Y: 0, Z: 202}, // 1 red, side 0
		{RegionID: flagWarArenaRegionID, X: 339, Y: 0, Z: 198},  // 2 blue, side 1
	}
	flagWarTeamSpawns = [2]simulation.Spawn{
		{RegionID: flagWarArenaRegionID, X: 2104, Z: -8}, // red revival room
		{RegionID: flagWarArenaRegionID, X: -183, Z: 5},  // blue revival room
	}
	// The five-block v1.150 map has no revival rooms or side passages.
	flagWarCompactSpawns = [2]simulation.Spawn{
		{RegionID: flagWarArenaRegionID, X: 1540, Y: 0, Z: 200}, // side 0
		{RegionID: flagWarArenaRegionID, X: 380, Y: 0, Z: 200},  // side 1
	}
	flagWarMonsterAnchors = [2]simulation.Spawn{
		{RegionID: flagWarArenaRegionID, X: 1314, Y: 0, Z: 255}, // side 0
		{RegionID: flagWarArenaRegionID, X: 607, Y: 0, Z: 200},  // side 1
	}
)

// The pole side each pole defends: -1 centre, else the owning side.
var flagWarPoleSides = [3]int{-1, 0, 1}

// The two named STEP zones in the arena mesh, indexed in descending
// eventzonedata order. Place each visible gate on its own doorway.
var flagWarDoors = [2]struct {
	zone     string
	id       uint32
	codename string
	spawn    simulation.Spawn
}{
	{"STRUCTURE_POS_EVENT_GATE_RED", 233, simulation.FlagWarCodenameDoorRed, simulation.Spawn{RegionID: flagWarArenaRegionID, X: 1299.65, Z: -102.6}},
	{"STRUCTURE_POS_EVENT_GATE_BLUE", 232, simulation.FlagWarCodenameDoorBlue, simulation.Spawn{RegionID: flagWarArenaRegionID, X: 619.65, Z: -102.6}},
}

// The monster codename per level bracket 0..6. These are the event
// monsters that ship in v1.150 characterdata (see the file header);
// the reference server's level-tagged names do not exist in the
// shipped data, and bracket 6 reuses the jinn because no 95-class
// event monster ships.
var flagWarBracketCodenames = [7]string{
	"MOB_EV_WOLF",     // 0 (level 25)
	"MOB_EV_WOLF",     // 1 (level 25)
	"MOB_EV_RAVEN",    // 2 (level 45)
	"MOB_EV_PENGUIN",  // 3 (level 60)
	"MOB_EV_KANGAROO", // 4 (level 75)
	"MOB_EV_JINN",     // 5 (level 85)
	"MOB_EV_JINN",     // 6 (level 85; no 95-class ships)
}

// Match pacing (native values; see the file header).
const (
	flagWarMatchDurationMs   int64 = 20 * 60 * 1000
	flagWarChannelMs         int64 = 5 * 1000
	flagWarCarrierDropMs     int64 = 60000 // 0xEA60
	flagWarElapsedSyncMs     int64 = 10 * 1000
	flagWarCloseAfterEndMs   int64 = 60 * 1000
	flagWarDeadlineSlackMs   int64 = 5 * 60 * 1000
	flagWarPlayerCap               = 16
	flagWarMonstersPerSide         = 10
	flagWarChannelRange            = 15.0
	flagWarChannelMoveLeeway       = 5.0
	flagWarKeyLevelWindow    int64 = 9
	flagWarTrophyCodename          = "ITEM_ETC_E070919_TROPHY"
)

// Match object kinds (the interception set).
const (
	flagWarObjectPole uint8 = iota
	flagWarObjectFlag
	flagWarObjectKey
	flagWarObjectDoor
)

// Match object gid slots inside the NPC band. The roster uses a few
// hundred ids from the band base and the magic-pop / gate lanes sit at
// 240000+ and 250000+RefObjID; 90000 leaves every lane clear, and the
// interception never resolves through the roster anyway.
const flagWarObjectGIDBase = domain.NPCGIDBase + 90_000

const (
	flagWarSlotPole0 = 0
	flagWarSlotFlag  = 3
	flagWarSlotKey0  = 4
	flagWarSlotDoor0 = 6
)

/*
================
flagWarParticipant

One entered player: team, the level the bracket and the killer reward
read, and the last live pose the carrier drop and the channel leeway
measure.
================
*/
type flagWarParticipant struct {
	killTrophyPaid bool // Survives rebirth for the rest of the match.
	registrant     FlagWarRegistrant
	bot            *flagWarBot
	team           int
	camp           simulation.Spawn
	level          int64
	entered        bool
	lastSpawn      simulation.Spawn
	hasPose        bool
	reviveAt       int64
	reviveLife     uint64
}

/*
================
flagWarChannel

One five-second pole channel. Mode 1 steals a flying pole, mode 0
scores on the channeler's own plain pole (the native channel-mode
byte).
================
*/
type flagWarChannel struct {
	characterID int64
	gid         uint32 // the channeler's player entity id (the 0x0A mark)
	name        string
	team        int
	mode        uint8
	deadlineMs  int64
	startX      float64
	startZ      float64
}

/*
================
flagWarArenaObject

One match-owned NPC-band object published as a create row and
intercepted on click.
================
*/
type flagWarArenaObject struct {
	gid       uint32
	kind      uint8
	poleIndex int
	side      int
	refObjID  uint32
	codename  string
	spawn     simulation.Spawn
	live      bool
}

/*
================
flagWarMatch

The live match in one division. One match per division: the event is
daily, so a second start in the same division is a cancel, not a queue.
================
*/
type flagWarMatch struct {
	practice bool
	// mu guards every field below: the tick, the request lanes
	// (select, attack relations) and the death hook all reach the
	// match book, on different locks of their own. Lock order is the
	// division lane first, then mu (the request lanes already hold
	// the lane when they arrive); mu is never held across a call
	// that takes the division lane (transfers, world closes, trophy
	// mints all run after it is released).
	mu           sync.Mutex
	division     string
	lease        instance.Lease
	startMs      int64
	endsMs       int64
	closeMs      int64 // 0 until the match ends
	participants map[int64]*flagWarParticipant
	order        []int64 // participant ids in entry order (frame fan-out is sorted, deterministic)

	// Trophy mints owed, by character name. The killer's mint is
	// decided on the death lane, which already holds the division
	// lock the mint lane takes, so the mint itself is queued here
	// and drained by the match tick outside every lane.
	pendingMints     []string
	pendingKillMints []string // Account-capped, separate from winner and native carrier trophies.
	// Earned Gacha Cards owed at match end (gacha_earned.go), drained
	// with the mints.
	pendingCards []flagWarCardAward

	poles    [3]bool // flying per pole index
	channels [3]*flagWarChannel

	carrierID      int64 // character id, 0 = nobody carries
	carrierSinceMs int64
	flagLive       bool // the dropped-flag NPC stands in the arena
	flagSpawn      simulation.Spawn

	objects map[uint32]*flagWarArenaObject

	bots          []*enterworld.Character
	monsters      [2][]uint32
	nextAI        int64
	keyMonsterGid [2]uint32
	keyGone       [2]bool
	keyTaken      [2]atomic.Bool // movement readers never need the match lock
	keyLastSpawn  [2]simulation.Spawn

	lastSyncMs int64
	announced  bool // the mission-start + create rows went out
	winner     int  // -1 undecided/draw, else the winning side
	// emptySinceMs is when the last player left an AI match, 0 while one
	// plays; deserted ended it without a winner (flagwar_deserted.go).
	emptySinceMs int64
	deserted     bool

	// The match's honor contributors and the awards its end owes
	// (match_honor.go), paid by the drain beside the mints.
	honor        matchContribution
	pendingHonor []matchHonorDue
	// bracket is the match's level bracket 0..6 (flagWarBracketFor),
	// fixed at the start; it picks the monsters and the honor.
	bracket int
}

/*
================
flagWarMatches

The runtime's live-match book, keyed by division. mu guards the map
only (a leaf lock: no other lock is taken under it); each match then
guards its own book with its own mu.
================
*/
type flagWarMatches struct {
	mu         sync.Mutex
	byDivision map[string]*flagWarMatch
}

//============================================================================

/*
================
flagWarLevelOf

A participant's level: the character's About level, 0 when shapeless.
================
*/
func flagWarLevelOf(level *int64) int64 {
	if level == nil {
		return 0
	}
	return *level
}

/*
================
flagWarBracketFor

The match bracket from the mean participant level (PORT INFERENCE,
see the file header).
================
*/
func flagWarBracketFor(levels []int64) int {
	if len(levels) == 0 {
		return 0
	}
	var total int64
	for _, level := range levels {
		total += level
	}
	avg := total / int64(len(levels))
	bracket := (avg - 20) / 15
	if bracket < 0 {
		bracket = 0
	}
	if bracket > 6 {
		bracket = 6
	}
	return int(bracket)
}

/*
================
flagWarObjectGID
================
*/
func flagWarObjectGID(slot int) uint32 {
	return uint32(flagWarObjectGIDBase) + uint32(slot)
}

/*
================
flagWarMatchFor

The live match in a division, or nil.
================
*/
func (rt *Runtime) flagWarMatchFor(division string) *flagWarMatch {
	rt.flagWarLive.mu.Lock()
	defer rt.flagWarLive.mu.Unlock()
	if rt.flagWarLive.byDivision == nil {
		return nil
	}
	return rt.flagWarLive.byDivision[division]
}

//============================================================================

/*
================
startFlagWarMatch

The scheduler's match hook (rt.FlagWarMatchStart). Registrants arrive
in sign-up order. Each division checks the eligible minimum, fills up to sixteen seats,
and alternates successful entrants in queue order. Unavailable arenas,
rejected entrants and full matches have separate outcomes.

The native send order is game start, teleports, mission start: the
0x04 goes on the push lane BEFORE each transfer so it lands first,
and the mission start plus the arena create rows ride the match tick
that follows, after every relocation.
================
*/
func (rt *Runtime) startFlagWarMatch(registrants []FlagWarRegistrant) []simulation.DivisionFrames {
	nowMs := rt.Now().UnixMilli()
	byDivision := make(map[string][]FlagWarRegistrant)
	divisions := make([]string, 0, 4)
	for _, registrant := range registrants {
		if _, seen := byDivision[registrant.Division]; !seen {
			divisions = append(divisions, registrant.Division)
		}
		byDivision[registrant.Division] = append(byDivision[registrant.Division], registrant)
	}
	sort.Strings(divisions)

	var out []simulation.DivisionFrames
	for _, division := range divisions {
		out = append(out, rt.flagWarStartDivision(division, byDivision[division], nowMs)...)
	}
	return out
}

/*
================
flagWarCancelFrames

The game-cancel notice for every registrant of one division.
================
*/
func flagWarCancelFrames(registrants []FlagWarRegistrant) []simulation.DivisionFrames {
	out := make([]simulation.DivisionFrames, 0, len(registrants))
	for _, registrant := range registrants {
		out = append(out, flagWarRefusal(registrant, wire.FlagWarGameCancel))
	}
	return out
}

/*
================
flagWarStartDivision

One division's match start: house rules, the instance open, the
native entry admission (flagWarCanEnter) on each registrant, the
transfers of the admitted, the monsters, the live match state.
================
*/
func (rt *Runtime) flagWarStartDivision(division string, registrants []FlagWarRegistrant, nowMs int64) []simulation.DivisionFrames {
	settings := rt.flagWarSettings()
	minimum := settings.MinPlayers
	practice := settings.practicePair(registrants)
	if practice {
		minimum = flagWarPracticePlayers
	}
	if len(registrants) < minimum {
		logFlagWarStart("insufficient_signups", len(registrants), 0, minimum)
		return flagWarCancelFrames(registrants)
	}
	if rt.flagWarMatchFor(division) != nil || rt.Monsters == nil {
		return flagWarUnavailable(registrants, minimum)
	}
	accepted, out := rt.flagWarCheckEntries(division, registrants)
	if len(accepted) < minimum {
		logFlagWarStart("insufficient_eligible", len(registrants), len(accepted), minimum)
		return append(out, flagWarCancelFrames(accepted)...)
	}
	lease, status := rt.OpenInstanceWorld(InstanceOpenRequest{
		Division:   division,
		Definition: flagWarWorldDefinition,
		DeadlineMs: nowMs + flagWarMatchDurationMs + flagWarDeadlineSlackMs,
	})
	if status != instance.Success {
		return append(out, flagWarUnavailable(accepted, minimum)...)
	}

	match := &flagWarMatch{
		practice:     practice,
		division:     division,
		lease:        lease,
		startMs:      nowMs,
		endsMs:       nowMs + flagWarMatchDurationMs,
		participants: make(map[int64]*flagWarParticipant),
		objects:      make(map[uint32]*flagWarArenaObject),
		winner:       -1,
	}
	match.poles[0] = true // the centre pole flies when the match starts

	levels := make([]int64, 0, len(accepted))
	for _, registrant := range accepted {
		participant := &flagWarParticipant{registrant: registrant, team: len(match.order) % 2}
		character, level := rt.flagWarEligible(division, registrant)
		if character == nil {
			out = append(out, flagWarRefusal(registrant, wire.FlagWarEnteredError))
			continue
		}
		participant.level = level
		participant.camp = flagWarTeamSpawns[participant.team]
		if !rt.Monsters.SpawnGrounds(participant.camp) {
			participant.camp = flagWarCompactSpawns[participant.team]
		}
		rt.flagWarPush(division, registrant.Name, simulation.Frame{
			Opcode:  wire.OpFlagWarEvent,
			Payload: wire.EncodeFlagWarEventType(wire.FlagWarGameStart),
		})
		if rt.transferToTeamInstance(division, character, lease, participant.camp, participant.team) != instance.Success {
			out = append(out, flagWarRefusal(registrant, wire.FlagWarEnteredError))
			continue
		}
		participant.entered = true
		match.participants[registrant.CharacterID] = participant
		match.order = append(match.order, registrant.CharacterID)
		levels = append(levels, participant.level)
	}
	humans := len(match.order)
	if humans >= minimum && !practice && settings.AI && !rt.fillFlagWar(match) {
		// Reduced entry depends on having enough opponents.
		minimum = max(minimum, flagWarDefaultMinPlayers)
	}
	if humans < minimum {
		rt.CloseInstanceWorld(division, lease)
		logFlagWarStart("insufficient_arrivals", len(registrants), humans, minimum)
		for _, id := range match.order {
			out = append(out, flagWarRefusal(match.participants[id].registrant, wire.FlagWarGameCancel))
		}
		return out
	}
	result := "started"
	if practice {
		result = "practice"
	}
	logFlagWarStart(result, len(registrants), humans, minimum)
	match.bracket = flagWarBracketFor(levels)
	rt.flagWarSpawnSides(match, nowMs)
	rt.flagWarBuildObjects(match)

	// Publish last: until this store no other lane can see the match,
	// so the build above needs no lock of its own.
	rt.flagWarLive.mu.Lock()
	if rt.flagWarLive.byDivision == nil {
		rt.flagWarLive.byDivision = make(map[string]*flagWarMatch)
	}
	rt.flagWarLive.byDivision[division] = match
	rt.flagWarLive.mu.Unlock()
	rt.recordEventRun(EventRun{Event: EventRunCaptureTheFlag, Phase: EventRunStart, Division: division,
		Ref: eventRunRef(lease), Players: len(levels)})
	return out
}

//============================================================================

/*
================
advanceFlagWarMatches

The match tick step: mission start, reconciliation, channels, the
carrier clock, the key poll, the elapsed sync, the ending. Runs just
before the announcement drain (the step-order test pins the drain
last; PR 1 learned that once).
================
*/
func (rt *Runtime) advanceFlagWarMatches(nowMs int64) []simulation.DivisionFrames {
	rt.flagWarLive.mu.Lock()
	divisions := make([]string, 0, len(rt.flagWarLive.byDivision))
	for division := range rt.flagWarLive.byDivision {
		divisions = append(divisions, division)
	}
	sort.Strings(divisions)
	matches := make([]*flagWarMatch, 0, len(divisions))
	for _, division := range divisions {
		if match := rt.flagWarLive.byDivision[division]; match != nil {
			matches = append(matches, match)
		}
	}
	rt.flagWarLive.mu.Unlock()

	var out []simulation.DivisionFrames
	for _, match := range matches {
		out = append(out, rt.flagWarTickMatch(match, nowMs)...)
		out = append(out, rt.flagWarReviveDue(match, nowMs)...)
		out = append(out, rt.runFlagWarBots(match, nowMs)...)

		// Mints and the world close take the division lane: they run
		// here, after the match lock is released, so a request lane
		// holding the division lock and waiting on the match can
		// never meet this tick waiting back.
		match.mu.Lock()
		kills := match.pendingKillMints
		match.pendingKillMints = nil
		mints, cards := match.pendingMints, match.pendingCards
		match.pendingMints, match.pendingCards = nil, nil
		closeNow := match.closeMs != 0 && nowMs >= match.closeMs
		match.mu.Unlock()
		for _, name := range kills {
			rt.flagWarGrantTrophy(match.division, name, flagWarKillLimit())
		}
		for _, name := range mints {
			rt.flagWarGrantTrophy(match.division, name, rt.FlagWar.winLimit())
		}
		for _, award := range cards {
			rt.grantFlagWarCards(match.division, award)
		}
		rt.payFlagWarHonor(match)
		if closeNow {
			rt.retireFlagWarBots(match)
			rt.CloseInstanceWorld(match.division, match.lease)
			// A fallible evacuation leaves the layer retiring. Keep its match
			// policy until the instance owner has actually released that lease.
			if live, open := rt.Monsters.PopulationLease(match.division, match.lease.ID); open && live == match.lease {
				continue
			}
			rt.flagWarLive.mu.Lock()
			if rt.flagWarLive.byDivision[match.division] == match {
				delete(rt.flagWarLive.byDivision, match.division)
			}
			rt.flagWarLive.mu.Unlock()
		}
	}
	return out
}

/*
================
flagWarTickMatch

One match, one tick.
================
*/
func (rt *Runtime) flagWarTickMatch(match *flagWarMatch, nowMs int64) []simulation.DivisionFrames {
	var out []simulation.DivisionFrames
	match.mu.Lock()
	if !match.announced {
		match.announced = true
		if match.practice {
			notice := wire.NotificationFrame(flagWarPracticeNotice)
			out = append(out, match.allFrames(notice.Opcode, notice.Payload)...)
		}
		match.lastSyncMs = match.startMs
		for _, id := range match.order {
			p := match.participants[id]
			if p == nil || !p.entered || p.bot != nil {
				continue
			}
			for _, frame := range rt.flagWarSceneFrames(match, p, nowMs) {
				out = append(out, flagWarParticipantFrames(p, frame.Opcode, frame.Payload))
			}
		}
	}
	over := match.closeMs != 0
	match.mu.Unlock()
	if over {
		// The clock ended: the play lanes stay quiet until the close.
		return out
	}

	// Reconciliation takes the division lane in short bursts, so it
	// runs between the two locked halves, never under the match lock.
	out = append(out, rt.flagWarReconcile(match, nowMs)...)

	match.mu.Lock()
	out = append(out, rt.flagWarTickChannels(match, nowMs)...)
	out = append(out, rt.flagWarTickCarrier(match, nowMs)...)
	out = append(out, rt.flagWarTickKeys(match, nowMs)...)
	if nowMs-match.lastSyncMs >= flagWarElapsedSyncMs && nowMs < match.endsMs {
		match.lastSyncMs = nowMs
		out = append(out, match.allFrames(wire.OpFlagWarEvent,
			wire.EncodeFlagWarElapsed(uint32(nowMs-match.startMs)))...)
	}
	match.deserted = rt.flagWarDesertedLocked(match, nowMs)
	if match.deserted || nowMs >= match.endsMs {
		out = append(out, rt.flagWarEndMatch(match, nowMs)...)
	}
	match.mu.Unlock()
	return out
}

/*
================
flagWarReconcile

Entered participants who left the instance world (disconnected,
rebirthed to town, walked out) leave the match: their channel dies,
a carried flag drops where they last stood, and their return anchor
is cleared so the closing world cannot pull them back from wherever
they now play.
================
*/
func (rt *Runtime) flagWarReconcile(match *flagWarMatch, nowMs int64) []simulation.DivisionFrames {
	// Phase 1 reads world truth under the division lane, exactly as
	// before - but with the match lock dropped (lock order: lane,
	// then match). Phase 2 applies the departures to the book.
	type sighting struct {
		p         *flagWarParticipant
		character *enterworld.Character
		gone      bool
		pose      simulation.Spawn
	}
	match.mu.Lock()
	entered := make([]*flagWarParticipant, 0, len(match.order))
	for _, id := range match.order {
		if p := match.participants[id]; p != nil && p.entered {
			entered = append(entered, p)
		}
	}
	match.mu.Unlock()

	sightings := make([]sighting, 0, len(entered))
	for _, p := range entered {
		s := sighting{p: p, gone: true}
		unlock := rt.lockDivision(match.division)
		s.character = rt.findCharacter(match.division, p.registrant.Name)
		if s.character != nil && s.character.ID != p.registrant.CharacterID {
			s.character = nil
		}
		if s.character != nil &&
			instance.ID(domain.CharacterWorldInstance(s.character)) == match.lease.ID {
			s.gone = false
			s.pose = rt.liveSpawn(simulation.WorldKey(match.division, s.character.Name), s.character, nowMs)
		}
		unlock()
		if s.character != nil && s.gone {
			character := s.character
			rt.deps.UpdateDeferred(character, "flagwar-anchor-clear", func() bool {
				if character.World != nil {
					character.World.InstanceReturn = nil
				}
				return true
			})
		}
		sightings = append(sightings, s)
	}

	var out []simulation.DivisionFrames
	match.mu.Lock()
	defer match.mu.Unlock()
	for _, s := range sightings {
		p := s.p
		if !p.entered {
			continue // another lane settled this departure first
		}
		if !s.gone {
			p.lastSpawn = s.pose
			p.hasPose = true
			continue
		}
		p.entered = false
		out = append(out, match.interruptChannel(p.registrant.CharacterID)...)
		if match.carrierID == p.registrant.CharacterID {
			at := p.lastSpawn
			if !p.hasPose {
				at = p.camp
			}
			out = append(out, rt.flagWarDropFlag(match, at)...)
		}
	}
	return out
}

// The v1.150 gameworld row INS_EVENT_RANDOMMATCH.
const flagWarWorldDefinition instance.DefinitionID = 29
