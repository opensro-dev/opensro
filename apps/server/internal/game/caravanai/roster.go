/*
===========================================================================

roster.go - port-only caravan agent profiles for the three-town highway

20 Hunters, 10 Traders and 10 Thieves. Traders and Hunters start idle in
town (the scheduler sends out the standing runs); four Thieves start on the
highway and the rest wait in town for hire.

===========================================================================
*/
package caravanai

import (
	"fmt"
	"math"
	"strings"
	"time"
)

const (
	RosterHunters = 28
	RosterTraders = 10
	RosterThieves = 10
	// rosterHighwayThieves start on ambush patrol instead of in town.
	rosterHighwayThieves = 4
)

var (
	traderNames = []string{"Jin", "Mei", "Bao", "Lin", "Hua", "Qiao", "Fen", "Zhou", "Yun", "Tao"}
	hunterNames = []string{"Kwan", "Sora", "Wei", "Lei", "Shan", "Ming", "Gang", "Rui", "Feng", "Long",
		"Hao", "Jun", "Kai", "Bo", "Yi", "Xue", "Lan", "Chen", "Ning", "Tian",
		"Zhen", "Peng", "Biao", "Yan", "Qing", "Kang", "Shuo", "Tai"}
	thiefNames   = []string{"Viper", "Kael", "Crow", "Rook", "Jackal", "Shade", "Fang", "Moth", "Wisp", "Raven"}
	rosterTowns  = []TownID{TownJangan, TownDonwhang, TownHotan}
	rosterArms   = []string{"ITEM_CH_SPEAR_07_C_RARE", "ITEM_CH_BOW_07_C_RARE", "ITEM_CH_BLADE_07_C_RARE", "ITEM_CH_SWORD_07_C_RARE", "ITEM_CH_TBLADE_07_C_RARE"}
	rosterPeople = []Personality{PersonalityCautious, PersonalityGreedy, PersonalityHonorable, PersonalityVengeful}
)

/*
================
DisplayName

"[AI]Hunter_Kwan" reads as "Kwan" in dialogs.
================
*/
func DisplayName(name string) string {
	if cut := strings.LastIndexByte(name, '_'); cut >= 0 && strings.HasPrefix(name, "[AI]") {
		return name[cut+1:]
	}
	return name
}

/*
================
defaultDivisionRoster
================
*/
func defaultDivisionRoster(division string, heat map[uint16]int) []*AgentUnit {
	var roster []*AgentUnit
	add := func(role AgentRole, name, suit string, i int) *AgentUnit {
		home := rosterTowns[i%len(rosterTowns)]
		at := TownWaypoint(home)
		gender := "M"
		if i%2 == 1 {
			gender = "F"
		}
		unit := &AgentUnit{
			townSlot:    len(roster),
			Name:        fmt.Sprintf("[AI]%s_%s", role.Title(), name),
			Division:    division,
			Role:        role,
			Personality: rosterPeople[i%len(rosterPeople)],
			State:       StateIdleInTown,
			HomeTown:    home,
			OriginTown:  home,
			DestTown:    nextTown(home),
			RegionID:    at.RegionID,
			X:           at.X + float32(i%5)*8 - 16,
			Y:           at.Y,
			Z:           at.Z + float32(i/5%4)*8 - 12,
			MaxHP:       12000,
			HP:          12000,
			MaxMP:       6000,
			MP:          6000,
			WeaponCode:  rosterArms[i%len(rosterArms)],
			JobSuitCode: fmt.Sprintf("ITEM_CH_%s_TRADE_%s_02", gender, suit),
		}
		unit.Route = SelectRoute(unit.OriginTown, unit.DestTown, 3, unit.Personality, heat)
		roster = append(roster, unit)
		return unit
	}
	for i := 0; i < RosterTraders; i++ {
		unit := add(RoleTrader, traderNames[i], "TRADER", i)
		unit.CargoStars = uint8(3 + i%3)
		unit.standingCargoStars = unit.CargoStars
		unit.CargoStacks = 10
		unit.StackValueGold = int64(20_000 + 5_000*(i%3))
	}
	for i := 0; i < RosterHunters; i++ {
		unit := add(RoleHunter, hunterNames[i], "HUNTER", i)
		unit.AvailableForHire = true
	}
	for i := 0; i < RosterThieves; i++ {
		unit := add(RoleThief, thiefNames[i], "THIEF", i)
		den := TownWaypoint(TownThiefDen)
		unit.HomeTown, unit.OriginTown, unit.DestTown = TownThiefDen, TownThiefDen, TownThiefDen
		unit.RegionID, unit.X, unit.Y, unit.Z = den.RegionID, den.X+float32(i%5)*8-16, den.Y, den.Z+float32(i/5%2)*8-4
		if i < rosterHighwayThieves {
			unit.State = StateTraveling
			switch i {
			case 0:
				unit.OriginTown, unit.DestTown = TownJangan, TownDonwhang
			case 1:
				unit.OriginTown, unit.DestTown = TownDonwhang, TownHotan
			case 2:
				unit.OriginTown, unit.DestTown = TownDonwhang, TownJangan
			case 3:
				unit.OriginTown, unit.DestTown = TownHotan, TownDonwhang
			}
			unit.Route = SelectRoute(unit.OriginTown, unit.DestTown, 3, unit.Personality, heat)
			if start, _, ok := thiefRouteBounds(unit.Route); ok {
				unit.WaypointIndex = start
				point := unit.Route[start]
				unit.RegionID, unit.X, unit.Y, unit.Z = point.RegionID, point.X, point.Y, point.Z
			}
		} else {
			unit.AvailableForHire = true
		}
	}
	return roster
}

/*
================
nextTown

The default destination of a run leaving town.
================
*/
func nextTown(town TownID) TownID {
	switch town {
	case TownJangan:
		return TownDonwhang
	case TownDonwhang:
		return TownHotan
	default:
		return TownDonwhang
	}
}

/*
==================
EnsureDivisionRoster

EnsureDivisionRoster hydrates persisted memories and spawns the default
Jangan <-> Donwhang <-> Hotan roster of AI Traders, Hunters, and Thieves for
division if not already present.
==================
*/
func (r *Runtime) EnsureDivisionRoster(division string) []*AgentUnit {
	division = r.ensureDivisionRosterLoaded(division)
	r.mu.Lock()
	defer r.mu.Unlock()
	return cloneUnits(r.agents[division])
}

/*
==================
SnapshotDivisionRosterInto

Copies the division's AgentUnit roster by value into dst so the 100ms tick
never allocates per-agent heap snapshots.
==================
*/
func (r *Runtime) SnapshotDivisionRosterInto(division string, dst []AgentUnit) []AgentUnit {
	division = r.ensureDivisionRosterLoaded(division)
	r.mu.Lock()
	defer r.mu.Unlock()
	src := r.agents[division]
	if cap(dst) < len(src) {
		dst = make([]AgentUnit, len(src))
	} else {
		dst = dst[:len(src)]
	}
	for i, u := range src {
		dst[i] = *u
	}
	return dst
}

/*
==================
ensureDivisionRosterLoaded

Initializes the division's roster once without cloning AgentUnit snapshots on
steady-state internal calls.
==================
*/
func (r *Runtime) ensureDivisionRosterLoaded(division string) string {
	division = strings.TrimSpace(division)
	if division == "" {
		division = "default"
	}
	r.mu.Lock()
	if _, ok := r.agents[division]; ok {
		r.mu.Unlock()
		return division
	}
	r.mu.Unlock()

	_ = r.memories.LoadDivision(division)
	heat := r.memories.HeatSnapshot(division)
	hires := r.loadHires(division)

	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.agents[division]; ok {
		return division
	}
	roster := defaultDivisionRoster(division, heat)
	for _, unit := range roster {
		if terminal, ok := r.cfg.Terminals[unit.OriginTown]; ok && (isTownRegion(unit.RegionID) || unit.OriginTown == TownThiefDen) {
			if unit.OriginTown == TownThiefDen {
				angle := escortFormationAngle(unit.Name)
				spot := offsetPoint(terminal, 25*math.Cos(angle), 25*math.Sin(angle))
				unit.RegionID, unit.X, unit.Y, unit.Z = spot.RegionID, spot.X, spot.Y, spot.Z
			} else {
				unit.RegionID, unit.X, unit.Y, unit.Z = terminal.RegionID, terminal.X, terminal.Y, terminal.Z
			}
		}
		unit.PotionCharges = defaultPotionCharges(unit.Role)
		unit.transportHPPercent = FullHPPercent
		if unit.Role == RoleHunter && !unit.AvailableForHire && unit.EscortingTrader != "" {
			unit.DedicatedEscortFor = unit.EscortingTrader
		}
		unit.Route = r.route(unit)
		if unit.Role == RoleThief && unit.State == StateTraveling {
			if start, _, ok := thiefRouteBounds(unit.Route); ok {
				point := unit.Route[start]
				unit.RegionID, unit.X, unit.Y, unit.Z = point.RegionID, point.X, point.Y, point.Z
				unit.WaypointIndex = start
			}
		}
	}
	for _, unit := range roster {
		if unit.Role == RoleHunter && unit.EscortingTrader != "" {
			for _, leader := range roster {
				if leader.Name == unit.EscortingTrader {
					unit.RegionID, unit.X, unit.Y, unit.Z = leader.RegionID, leader.X+10, leader.Y, leader.Z
					unit.OriginTown, unit.DestTown = leader.OriginTown, leader.DestTown
					break
				}
			}
		}
	}
	for _, u := range roster {
		if u.State != StateIdleInTown && u.State != StateRecruiting {
			continue
		}
		if spot, ok := r.townStandLocked(u, u.OriginTown); ok {
			u.place(spot, 0)
		}
	}
	r.agents[division] = roster
	r.agentIndex[division] = indexAgentNames(roster)
	r.restoreHiresLocked(division, hires, time.Now().UnixMilli())
	return division
}

/*
==================
ActiveRoadActors

Populates dst with the names of living, non-idle road actors in division so
town-resting AI agents do not wake field monster nests around empty cities.
==================
*/
func (r *Runtime) ActiveRoadActors(division string, nowMs int64, dst map[string]bool) map[string]bool {
	clear(dst)
	if r == nil {
		return dst
	}
	if dst == nil {
		dst = make(map[string]bool)
	}
	division = strings.TrimSpace(division)
	if division == "" {
		division = "default"
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, u := range r.agents[division] {
		if u.RespawnPending || u.IsDead(nowMs) {
			continue
		}
		if (u.State == StateIdleInTown || u.State == StateRecruiting) && !u.UnderAttack {
			continue
		}
		dst[u.Name] = true
	}
	return dst
}

/*
================
indexAgentNames

The division roster's units by exact name, built once when the roster is
loaded (ensureDivisionRosterLoaded): a unit's name never changes, so the
index needs no upkeep. A query that is not an exact name (padding, case
fold) falls back to findAgentLocked's roster scan.
================
*/
func indexAgentNames(roster []*AgentUnit) map[string]*AgentUnit {
	index := make(map[string]*AgentUnit, len(roster))
	for _, u := range roster {
		index[u.Name] = u
	}
	return index
}

/*
================
findAgentLocked

The division roster unit called agentName. The exact name answers from
the roster index without allocating; anything else (surrounding space,
another case) walks the roster as before.
================
*/
func (r *Runtime) findAgentLocked(division, agentName string) *AgentUnit {
	division = strings.TrimSpace(division)
	if unit, ok := r.agentIndex[division][agentName]; ok {
		return unit
	}
	wanted := strings.TrimSpace(agentName)
	for _, u := range r.agents[division] {
		if strings.EqualFold(u.Name, wanted) {
			return u
		}
	}
	return nil
}

func cloneUnits(src []*AgentUnit) []*AgentUnit {
	out := make([]*AgentUnit, len(src))
	for i, u := range src {
		cp := *u
		out[i] = &cp
	}
	return out
}
