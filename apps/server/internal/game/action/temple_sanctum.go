/*
===========================================================================

temple_sanctum.go - the temple sanctums' scheduled gates (#3787)

Port-only, not native to v1.150: the job temple rides SRO_PHARAOH_TEMPLE.
The later server opens each pair of sanctums twice a day and lets players
in through gates it places itself (pharaohtemple/sanctum.go has the
table and its evidence). Without them no sanctum can be entered.

What this owns, per division, each tick:

	open    half an hour into a pair's window (pharaohtemple.OpenAfter)
	        the pair's enter gates stand in the Temple and their leave
	        gates in the sanctums, and each opened sanctum's keeper
	        nest activates and hatches its authored keeper count at its
	        own nest for the rest of the window. The Haroeris & Seth
	        window also spawns Haroeris once, where the native wave
	        places him.
	seth    when that Haroeris is dead, Seth's enter gate (in Haroeris's
	        sanctum) stands and Seth's keeper nest activates: the native wave fires its trigger once its one
	        monster is gone.
	close   at the window's end every gate of the pair comes down, its
	        keeper nests close and their keepers and summons leave
	        silently, and everyone still inside one of its sanctums
	        leaves through the sanctum's leave target, as the native
	        world's end returns its residents. Haroeris and his summons
	        leave too.
	reputation  when the Anubis & Isis or Haroeris & Seth gates open, the
	        association's gate state is computed from its totals and its
	        two totals reset, as the reference shard's open job does
	        (pharaohtemple/reputation.go). The pair's enter gates admit
	        only the union that state names, by the joined job, and in
	        state 0 (equal Haroeris totals) none stands; the reference
	        server puts that condition on the gate it stands and tests it
	        when the gate is used (questgate.go). At the pair's open a 0x300C
	        0x0C18 union notice carries the state and schedule stamps, and
	        at its close a 0x0C19 notice writes the state back to 0.
	notice  at the native timeline's 30, 10 and 5 minutes before an open,
	        the pair's countdown goes to every player of the division. The
	        native server writes a 0x300C shrine alarm (0x0C17), which the
	        v1.150 client has no handler for; the port keeps the existing
	        0x3058 kind 0x18 countdown (schedule pair order, so old tabs
	        keep decoding it) and carries the union (0x17) and close (0x19)
	        notices on kinds v1.150 ignores (client unique-notices.ts).

The port keeps the sanctums as regions of the persistent world (the
temple's model, pharaohtemple), not as instance worlds, so the gates
stand in the open world and are scoped to their division; the travel
rules that ask for a permanent world ask temple_sanctum_place.go too.

Not here yet, its own stage of #3787: the keepers' native AI tactic rows.

===========================================================================
*/
package action

import (
	"log"
	"sync"
	"time"

	"opensro.online/server/internal/game/world/pharaohtemple"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// haroerisCodename is the one monster of the native wave
	// Temple_Of_Haroeris (a MobShower of count 1).
	haroerisCodename = "MOB_SD_HAROERIS"
	// sanctumGateLabel names a sanctum gate's move in the store.
	sanctumGateLabel = "temple-sanctum-gate"
	// sanctumCloseLabel names the move out of a closing sanctum.
	sanctumCloseLabel = "temple-sanctum-close"
)

// haroerisSpawn is the wave's fixed point: region -32754 (0x800E),
// position (9919, 100, 24).
var haroerisSpawn = simulation.Spawn{RegionID: 0x800E, X: 9919, Y: 100, Z: 24}

// The 0x3058 event-notice kinds carrying the later client's temple
// notices. The v1.150 client has no 0x300C string-notice handler, so the
// port carries the native subcodes on its own event-notice kinds, like
// the Roc's countdown kinds 0x14 and 0x15 and the Sarin gate's 0x10 and
// 0x11. The existing countdown stays kind 0x18 in the port's schedule
// pair order so a v1.150 tab keeps decoding it; the new union (native
// 0x0C18) and close (native 0x0C19) use kinds 0x17 and 0x19, which the
// v1.150 0x3058 handler ignores silently (no category 0x11 row).
const (
	templeCountdownKind     byte = 0x18
	templeUnionEntranceKind byte = 0x17
	templeGateCloseKind     byte = 0x19
)

/*
================
sanctumRuntime

The temple's sanctum state, per division. Nil while the temple is off.
================
*/
type sanctumRuntime struct {
	mu          sync.Mutex
	loc         *time.Location
	divisions   map[string]*sanctumDivision
	spawn       func(simulation.QuestMonsterSpawn) (uint32, bool)
	alive       func(division string, gid uint32) bool
	openKeeper  func(population simulation.WorldPopulation, codename string, region uint16, nowMs int64) (int, bool)
	closeKeeper func(population simulation.WorldPopulation, codename string, region uint16, nowMs int64) bool
	retireActor func(population simulation.WorldPopulation, gid uint32) bool
}

/*
================
sanctumDivision

One division's open pairs and countdown notices, by schedule define.
================
*/
type sanctumDivision struct {
	open       map[int]*sanctumPair
	countdowns map[int]*sanctumCountdown
}

/*
================
sanctumCountdown

One pair's notice progress inside a window: the window it belongs to and
the index of the next NoticeOffsets entry not yet sent.
================
*/
type sanctumCountdown struct {
	windowStartMs int64
	next          int
}

/*
================
sanctumPair

One open pair: the window it opened for, the gates standing for each
sanctum group, and Haroeris's gid (zero for the other pairs, or when he
did not spawn).
================
*/
type sanctumPair struct {
	windowStartMs int64
	windowEndMs   int64
	gates         map[string][]uint32
	keepers       []pharaohtemple.Sanctum
	haroeris      uint32
	sethOpened    bool
}

/*
================
ConfigureTempleSanctums

Turns the sanctum gates on with the temple (SRO_PHARAOH_TEMPLE). Off
leaves rt.sanctums nil: no gate stands and every hook returns at once.
================
*/
func (rt *Runtime) ConfigureTempleSanctums(enabled bool) {
	if !enabled || rt.Monsters == nil {
		rt.sanctums = nil
		return
	}
	rt.sanctums = &sanctumRuntime{
		loc:         time.Local,
		divisions:   map[string]*sanctumDivision{},
		spawn:       rt.Monsters.SpawnQuestMonsterGID,
		alive:       rt.Monsters.QuestMonsterAlive,
		openKeeper:  rt.Monsters.ActivateSanctumKeeper,
		closeKeeper: rt.Monsters.CloseSanctumKeeper,
		retireActor: rt.Monsters.RetireTempleActor,
	}
}

/*
================
advanceTempleSanctums

The tick's pass over every division: opens, chains and closes each pair
as its windows say.
================
*/
func (rt *Runtime) advanceTempleSanctums(nowMs int64) []simulation.DivisionFrames {
	s := rt.sanctums
	if s == nil || rt.Monsters == nil || rt.portals == nil {
		return nil
	}
	now := rt.Now()
	var out []simulation.DivisionFrames
	for _, population := range rt.Monsters.OpenWorldPopulations() {
		unlock := rt.lockDivision(population.Division)
		var frames []simulation.Frame
		for _, define := range []int{
			pharaohtemple.ScheduleSelkisNeith, pharaohtemple.ScheduleAnubisIsis, pharaohtemple.ScheduleHaroerisSeth,
		} {
			frames = append(frames, rt.advanceSanctumPair(population, define, now, nowMs)...)
		}
		unlock()
		if len(frames) > 0 {
			out = append(out, simulation.DivisionFrames{DivisionID: population.Division, Frames: frames})
		}
	}
	return out
}

/*
================
sanctumWindow

The define's window that contains now: its start and end, and true
from the window's start to its end.
================
*/
func sanctumWindow(define int, now time.Time, loc *time.Location) (time.Time, time.Time, bool) {
	for _, window := range pharaohtemple.Windows(define) {
		start, end, in := window.Current(now, loc)
		if in {
			return start, end, true
		}
	}
	return time.Time{}, time.Time{}, false
}

/*
================
sanctumReputationArea

The association area whose gate period runs on a schedule define: the
Anubis & Isis window resets Anubis, the Haroeris & Seth window resets
Haroeris; Selkis & Neith resets neither.
================
*/
func sanctumReputationArea(define int) (pharaohtemple.Area, bool) {
	switch define {
	case pharaohtemple.ScheduleAnubisIsis:
		return pharaohtemple.AreaAnubis, true
	case pharaohtemple.ScheduleHaroerisSeth:
		return pharaohtemple.AreaHaroeris, true
	}
	return pharaohtemple.AreaAnubis, false
}

/*
================
openSanctumReputationPeriod

Opens the association's gate period at startMs (the gate-open instant,
half an hour into the schedule window), approximating the native open
job that runs then. The reputation book keeps each area's opened start
with its totals, so every later tick of the window, and a restart later
in it, resets nothing there and keeps that opening's state.
opened reports whether this tick opened the period: only a fresh opening
may announce the state, never a restart. decided reports whether who may
enter is known: a failed save has decided nothing, so the gates wait for
the next tick. The caller holds the division lock.
================
*/
func (rt *Runtime) openSanctumReputationPeriod(division string, define int, startMs int64) (opened, decided bool) {
	area, ok := sanctumReputationArea(define)
	if !ok || rt.templeReputation == nil {
		return false, true
	}
	opened, err := rt.OpenTempleReputationPeriod(division, area, false, startMs)
	if err != nil {
		log.Printf("temple: division %s: reputation period %v: %v", division, area, err)
		return false, false
	}
	return opened, true
}

/*
================
sanctumEntrance

The state a pair's enter gates stand in: its association's, or Show all
for Selkis & Neith, which no association decides, and while the standings
are off. The caller holds the division lock.
================
*/
func (rt *Runtime) sanctumEntrance(division string, define int) uint8 {
	area, ok := sanctumReputationArea(define)
	if !ok || rt.templeReputation == nil {
		return pharaohtemple.EntranceAll
	}
	return rt.templeReputationState(division, area)
}

/*
================
advanceSanctumPair

One pair in one division. The caller holds the division lock.
================
*/
func (rt *Runtime) advanceSanctumPair(population simulation.WorldPopulation, define int, now time.Time, nowMs int64) []simulation.Frame {
	s := rt.sanctums
	division := population.Division
	start, end, inWindow := sanctumWindow(define, now, s.loc)
	open := inWindow && !now.Before(start.Add(pharaohtemple.OpenAfter))
	s.mu.Lock()
	state := s.divisions[division]
	if state == nil {
		state = &sanctumDivision{open: map[int]*sanctumPair{}, countdowns: map[int]*sanctumCountdown{}}
		s.divisions[division] = state
	}
	pair := state.open[define]
	notices := sanctumCountdownFrames(state, define, start, now, inWindow)
	s.mu.Unlock()
	if pair != nil && (!open || pair.windowStartMs != start.UnixMilli()) {
		rt.closeSanctumPair(population, define, pair, nowMs)
		notices = append(notices, rt.templeGateCloseFrames(division, define)...)
		s.mu.Lock()
		delete(state.open, define)
		s.mu.Unlock()
		pair = nil
	}
	if !open {
		return notices
	}
	periodOpened, decided := rt.openSanctumReputationPeriod(division, define, start.Add(pharaohtemple.OpenAfter).UnixMilli())
	if !decided {
		return notices
	}
	pairOpened := false
	if pair == nil {
		pair = rt.openSanctumPair(population, define, start, end, nowMs)
		pairOpened = true
		s.mu.Lock()
		state.open[define] = pair
		s.mu.Unlock()
	}
	notices = append(notices, rt.templeUnionEntranceFrames(division, define, now, periodOpened, pairOpened)...)
	if pair.haroeris != 0 && !pair.sethOpened && !s.alive(division, pair.haroeris) {
		pair.sethOpened = true
		for _, sanctum := range pharaohtemple.Sanctums() {
			if sanctum.Schedule == define && sanctum.OpenedBy == haroerisCodename {
				// The reference server lets anyone through Seth's gate: only
				// those let in to Haroeris reach it.
				pair.gates[sanctum.Group] = append(pair.gates[sanctum.Group],
					rt.standSanctumGates(population, sanctum.Group, enterGateOf(sanctum, pharaohtemple.EntranceAll))...)
				rt.openSanctumKeeper(pair, population, sanctum, nowMs)
			}
		}
	}
	return notices
}

/*
================
sanctumCountdownFrames

The countdown notices due for one pair before its gates open. The
NoticeOffsets instants only decide when a line goes out; its minutes are
the time actually left until the open, rounded up, so a late or
restarted tick never announces more than remains. A tick that crossed
several instants announces only the latest one, so a stalled shard sends
no stale stack; past the open the window's progress clears. The caller
holds the division lock.
================
*/
func sanctumCountdownFrames(state *sanctumDivision, define int, start, now time.Time, inWindow bool) []simulation.Frame {
	openAt := start.Add(pharaohtemple.OpenAfter)
	if !inWindow || !now.Before(openAt) {
		delete(state.countdowns, define)
		return nil
	}
	if state.countdowns == nil {
		state.countdowns = map[int]*sanctumCountdown{}
	}
	entry := state.countdowns[define]
	if entry == nil || entry.windowStartMs != start.UnixMilli() {
		entry = &sanctumCountdown{windowStartMs: start.UnixMilli()}
		state.countdowns[define] = entry
	}
	offsets := pharaohtemple.NoticeOffsets()
	due := false
	for entry.next < len(offsets) && !now.Before(start.Add(offsets[entry.next])) {
		entry.next++
		due = true
	}
	if !due {
		return nil
	}
	pair, ok := pharaohtemple.PairIndex(define)
	if !ok {
		return nil
	}
	minutes := sanctumCountdownMinutes(openAt, now)
	if minutes <= 0 {
		return nil
	}
	if minutes > 255 {
		minutes = 255
	}
	return []simulation.Frame{{
		Opcode:  opEventNotice,
		Payload: []byte{templeCountdownKind, pair, byte(minutes)},
	}}
}

/*
================
templeUnionEntranceFrames

The union entrance notice a fresh open sends: the native pair byte,
the state byte, and for Anubis/Haroeris the two four-byte schedule
stamps. The v1.696 client formats
UIIT_MSG_EGYPT_SHRINE_ENTRANCE_UNION_ALARM_01 (with _04, equal totals,
for Haroeris in state 0); Selkis & Neith carries the fixed Show all state
3 with no stamps, as the native Selkis open job writes. An association
pair announces on the tick its period save succeeds (periodOpened); a
restart with an already saved period stays silent because that opening
was announced. Selkis has no book and announces on its pair opening
alone.
================
*/
func (rt *Runtime) templeUnionEntranceFrames(division string, define int, now time.Time, periodOpened, pairOpened bool) []simulation.Frame {
	pair, ok := pharaohtemple.UnionPairIndex(define)
	if !ok {
		return nil
	}
	area, association := sanctumReputationArea(define)
	if !association {
		if !pairOpened {
			return nil
		}
		return []simulation.Frame{{
			Opcode:  opEventNotice,
			Payload: []byte{templeUnionEntranceKind, pair, pharaohtemple.EntranceAll},
		}}
	}
	if !periodOpened || rt.templeReputation == nil {
		return nil
	}
	state := rt.templeReputationState(division, area)
	start, end := pharaohtemple.ReputationStamps(area, now, rt.sanctums.loc)
	payload := make([]byte, 0, 3+len(start)+len(end))
	payload = append(payload, templeUnionEntranceKind, pair, state)
	payload = append(payload, start[:]...)
	payload = append(payload, end[:]...)
	return []simulation.Frame{{Opcode: opEventNotice, Payload: payload}}
}

/*
================
templeGateCloseFrames

The close notice a pair sends: it writes the state byte back to 0 in
the client window and resets it in the book. Selkis & Neith carries no
association state, so its close stays silent.
================
*/
func (rt *Runtime) templeGateCloseFrames(division string, define int) []simulation.Frame {
	area, ok := sanctumReputationArea(define)
	if !ok || rt.templeReputation == nil {
		return nil
	}
	pair, ok := pharaohtemple.UnionPairIndex(define)
	if !ok {
		return nil
	}
	rt.CloseTempleReputationPeriod(division, area)
	return []simulation.Frame{{
		Opcode:  opEventNotice,
		Payload: []byte{templeGateCloseKind, pair, pharaohtemple.EntranceNone},
	}}
}

/*
================
sanctumCountdownMinutes

The minutes a notice announces: the time left until the gates open,
rounded up so a slightly late tick keeps the whole minute.
================
*/
func sanctumCountdownMinutes(openAt, now time.Time) int {
	remaining := openAt.Sub(now)
	if remaining <= 0 {
		return 0
	}
	return int((remaining + time.Minute - 1) / time.Minute)
}

/*
================
openSanctumPair

Stands the leave gate of every sanctum of the pair and the enter gate of
those the schedule opens and, for the Haroeris & Seth pair, spawns
Haroeris for the rest of the window.
================
*/
func (rt *Runtime) openSanctumPair(population simulation.WorldPopulation, define int, start, end time.Time, nowMs int64) *sanctumPair {
	pair := &sanctumPair{windowStartMs: start.UnixMilli(), windowEndMs: end.UnixMilli(), gates: map[string][]uint32{}}
	entrance := rt.sanctumEntrance(population.Division, define)
	for _, sanctum := range pharaohtemple.Sanctums() {
		if sanctum.Schedule != define {
			continue
		}
		pair.gates[sanctum.Group] = rt.standSanctumGates(population, sanctum.Group, leaveGateOf(sanctum))
		if sanctum.OpenedBy == "" {
			pair.gates[sanctum.Group] = append(pair.gates[sanctum.Group],
				rt.standSanctumGates(population, sanctum.Group, enterGateOf(sanctum, entrance))...)
			if sanctum.Keeper != haroerisCodename {
				rt.openSanctumKeeper(pair, population, sanctum, nowMs)
			}
		}
		if sanctum.Keeper == haroerisCodename {
			pair.haroeris = rt.spawnHaroeris(population, pair.windowEndMs-nowMs, nowMs)
		}
	}
	return pair
}

/*
================
spawnHaroeris

The wave's one monster at its fixed point, living until the window
ends. Zero when the data lacks him: Seth's gate then never opens, as the
native wave whose spawn failed never fires its trigger.

Aggressive, by inference: the native wave hands him the monster
factory's default tactics, and the port's default tactics table holds
only the v1.150 kinds, none of the temple's. A sanctum's lord standing
passive in the room built for his fight is not the game, so he takes
the port's fill for tactics without controls (attack on sight).
================
*/
func (rt *Runtime) spawnHaroeris(population simulation.WorldPopulation, lifetimeMs, nowMs int64) uint32 {
	gid, ok := rt.sanctums.spawn(simulation.QuestMonsterSpawn{
		Division: population.Division, Population: population.Lease, Codename: haroerisCodename,
		Position: haroerisSpawn, FixedPosition: true, NowMs: nowMs, LifetimeMs: lifetimeMs, Aggressive: true,
	})
	if !ok {
		log.Printf("temple: division %s: %s did not spawn", population.Division, haroerisCodename)
		return 0
	}
	return gid
}

/*
================
openSanctumKeeper

Activates one sanctum's keeper nest for the rest of the window: the
nest owns its keepers (authored count, home radius, tactics, unique
notices, death and summons), exactly as its own world's nest does while
open. A kind with no authored nest stands nothing and says so once in
the log; the sanctum still opens, as the native world with a missing
nest would. Haroeris is the special case spawnHaroeris handles.
================
*/
func (rt *Runtime) openSanctumKeeper(pair *sanctumPair, population simulation.WorldPopulation, sanctum pharaohtemple.Sanctum, nowMs int64) {
	s := rt.sanctums
	if s == nil || s.openKeeper == nil {
		return
	}
	placed, ok := s.openKeeper(population, sanctum.Keeper, sanctum.Region, nowMs)
	if !ok {
		log.Printf("temple: division %s: keeper nest %s in %#x did not open", population.Division, sanctum.Keeper, sanctum.Region)
		return
	}
	if placed == 0 {
		log.Printf("temple: division %s: keeper nest %s in %#x opened with no keeper placed yet; retrying", population.Division, sanctum.Keeper, sanctum.Region)
	}
	pair.keepers = append(pair.keepers, sanctum)
}

/*
================
sanctumGate

One gate of a sanctum: its building, where it stands, where it leads and
the entrance state it asks for.
================
*/
type sanctumGate struct {
	building   string
	at, target pharaohtemple.Point
	union      uint8
}

/*
================
enterGateOf

A sanctum's enter gate, for the union its entrance state names.
================
*/
func enterGateOf(sanctum pharaohtemple.Sanctum, entrance uint8) sanctumGate {
	return sanctumGate{sanctum.EnterTeleporter(), sanctum.Enter, sanctum.EnterTarget, entrance}
}

/*
================
leaveGateOf

A sanctum's leave gate, which asks nothing. Port-only: it stands for as
long as the pair is open, in state 0 and before Seth's enter gate too,
where the reference server stands neither. A restart inside a window
leaves its characters where they were and brings Haroeris back, so
without it they would be shut in with him, or with Seth.
================
*/
func leaveGateOf(sanctum pharaohtemple.Sanctum) sanctumGate {
	return sanctumGate{pharaohtemple.TempleTeleporter, sanctum.Leave, sanctum.LeaveTarget, pharaohtemple.EntranceAll}
}

/*
================
standSanctumGates

Stands gates of one sanctum in the division's open world; an enter gate
in state 0 does not stand. Answers the gids that stood; a building the
data lacks stands nothing and says so once in the log.
================
*/
func (rt *Runtime) standSanctumGates(population simulation.WorldPopulation, group string, gates ...sanctumGate) []uint32 {
	world := population.Lease.ID
	var gids []uint32
	for _, gate := range gates {
		if gate.union == pharaohtemple.EntranceNone {
			continue
		}
		building := rt.portals.teleporters[gate.building]
		if building == nil {
			log.Printf("temple: %s: no %s building in the data", group, gate.building)
			continue
		}
		to := travelPoint{spawn: sanctumSpawn(gate.target), world: world}
		gid, ok := rt.placeGate(questGate{
			world: world, division: population.Division, spawn: sanctumSpawn(gate.at),
			to: &to, building: building, label: sanctumGateLabel, union: gate.union,
		})
		if ok {
			gids = append(gids, gid)
		}
	}
	return gids
}

/*
================
closeSanctumPair

Takes the pair's gates down and moves everyone still inside one of its
sanctums out through that sanctum's leave target.
================
*/
func (rt *Runtime) closeSanctumPair(population simulation.WorldPopulation, define int, pair *sanctumPair, nowMs int64) {
	for _, gids := range pair.gates {
		for _, gid := range gids {
			rt.removeGate(gid)
		}
	}
	for _, sanctum := range pair.keepers {
		if rt.sanctums.closeKeeper != nil {
			rt.sanctums.closeKeeper(population, sanctum.Keeper, sanctum.Region, nowMs)
		}
	}
	if pair.haroeris != 0 && rt.sanctums.retireActor != nil {
		rt.sanctums.retireActor(population, pair.haroeris)
	}
	targets := map[uint16]travelPoint{}
	for _, sanctum := range pharaohtemple.Sanctums() {
		if sanctum.Schedule == define {
			targets[sanctum.Region] = travelPoint{spawn: sanctumSpawn(sanctum.LeaveTarget), world: population.Lease.ID}
		}
	}
	for _, c := range rt.worldResidents(population.Division, population.Lease.ID) {
		state, ok := rt.Worlds.SnapshotExisting(simulation.WorldKey(population.Division, c.Name))
		if !ok {
			continue
		}
		target, inside := targets[state.Spawn.RegionID]
		if !inside {
			continue
		}
		rt.relocateCharacter(population.Division, c, sanctumCloseLabel, func() (travelPoint, bool) { return target, true })
	}
}

/*
================
sanctumSpawn

A table point as a world spawn.
================
*/
func sanctumSpawn(point pharaohtemple.Point) simulation.Spawn {
	return simulation.Spawn{RegionID: point.Region, X: float64(point.X), Y: float64(point.Y), Z: float64(point.Z)}
}
