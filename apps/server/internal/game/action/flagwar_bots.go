/*
===========================================================================
flagwar_bots.go - Match-owned participants and party membership
===========================================================================
*/
package action

import (
	"fmt"
	"math/rand/v2"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const flagWarActorBase int64 = 91000

// FlagWarActorRegistry owns sessionless actors only for the life of a match.
type FlagWarActorRegistry interface {
	RegisterFlagWarActors(string, []*domain.Character) error
	UnregisterFlagWarActors(string, []*domain.Character)
}

type flagWarBot struct {
	progress   flagWarProgress
	look       simulation.PeerAppearance
	attacks    []flagWarSpell
	imbue      uint32
	aura       flagWarSpell
	nextAttack int
	partyAura  bool
	speedAt    int64
	retaking   bool
	post       int
	lane       float64
	patrol     simulation.Spawn
	patrolAt   int64
	ready      int64
	waypoint   int
	target     uint32
	retry      int64
	dead       bool
}

/*
================
FlagWarTeammate

FlagWarTeammate authorizes both forming and extending a party, never across sides.
================
*/
func (rt *Runtime) FlagWarTeammate(division, player, actor string) bool {
	m := rt.flagWarMatchFor(division)
	if m == nil {
		return false
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closeMs != 0 || rt.Now().UnixMilli() >= m.endsMs {
		return false
	}
	var human, bot *flagWarParticipant
	for _, p := range m.participants {
		if !p.entered {
			continue
		}
		if p.bot == nil && strings.EqualFold(p.registrant.Name, player) {
			human = p
		}
		if p.bot != nil && strings.EqualFold(p.registrant.Name, actor) {
			bot = p
		}
	}
	return human != nil && bot != nil && human.team == bot.team
}

/*
================
fillFlagWar

fillFlagWar continues the alternating human draft with mixed AI roles.
================
*/
func (rt *Runtime) fillFlagWar(m *flagWarMatch) bool {
	humans := len(m.order)
	if humans == flagWarPlayerCap {
		return true
	}
	if humans == 0 || rt.FlagWarActors == nil {
		return false
	}
	models, ok := rt.deps.(skinModels)
	if !ok {
		return false
	}
	// Stage the whole roster until registration and admission succeed.
	var actors []*enterworld.Character
	var seats []*flagWarParticipant
	var filled [2]int
	for slot := humans; slot < flagWarPlayerCap; slot++ {
		id := flagWarActorBase + int64(slot)
		if _, taken := m.participants[id]; taken {
			return false
		}
		side := slot % 2
		level := m.participants[m.order[(slot/2)%humans]].level
		if level < 1 {
			return false
		}
		packed := uint32(m.lease.ID)
		c := &domain.Character{RuntimeOnly: true, ID: id, Name: fmt.Sprintf("CTF-%s%02d", []string{"Red", "Blue"}[side], slot/2+1),
			EventMembership: battleArenaTeam(m.lease, side), World: &domain.CharacterWorld{PackedInstance: &packed}}
		c.Level, c.MaxLevel = &level, &level
		bot := &flagWarBot{ready: m.startMs + 12000 + rand.Int64N(4200), lane: rand.Float64()*16 - 8}
		bot.post = filled[side]
		rt.trainFlagWarBot(c, bot, bot.post)
		filled[side]++
		bot.look = flagWarBotAppearance(c, models, side)
		at := flagWarTeamSpawns[side]
		if !rt.Monsters.SpawnGrounds(at) {
			at = flagWarCompactSpawns[side]
		}
		at.X += float64((slot/2)%4-2) * 18
		at.Z += float64(slot/8*2-1) * 18
		writeBackWorld(c, simulation.DefaultWorldState(at))
		c.World.SpawnSet = true
		row := FlagWarRegistrant{Division: m.division, CharacterID: c.ID, Name: c.Name, Gid: enterworld.ObjectIDForCharacter(c)}
		seats = append(seats, &flagWarParticipant{registrant: row, team: side, level: flagWarLevelOf(c.Level), camp: at, lastSpawn: at, hasPose: true, entered: true, bot: bot})
		actors = append(actors, c)
	}
	if err := rt.FlagWarActors.RegisterFlagWarActors(m.division, actors); err != nil {
		logFlagWarStart("ai_registration_failed", humans, 0, 1)
		return false
	}
	m.bots = actors
	for _, c := range actors {
		_, hp, _, mp := rt.GameplayVitals(m.division, c)
		rt.deps.MutateDeferred(c, "ctf bot vitals", func() { c.CurrentHP, c.CurrentMP = &hp, &mp })
		rt.BindPetSession(m.division, c, uint64(c.ID))
		if err := rt.AdmitServerActor(m.division, c.Name); err != nil {
			rt.retireFlagWarBots(m)
			return false
		}
	}
	for _, seat := range seats {
		id := seat.registrant.CharacterID
		m.participants[id] = seat
		m.order = append(m.order, id)
	}
	return true
}

/*
================
retireFlagWarBots

retireFlagWarBots drops party, action and population ownership before the lease closes.
================
*/
func (rt *Runtime) retireFlagWarBots(m *flagWarMatch) {
	if len(m.bots) == 0 {
		return
	}
	for _, c := range m.bots {
		if rt.RemoveFlagWarPartyMember != nil {
			rt.RemoveFlagWarPartyMember(m.division, c.Name)
		}
		rt.ForgetCharacter(m.division, c.Name)
		rt.Worlds.Forget(simulation.WorldKey(m.division, c.Name))
	}
	rt.FlagWarActors.UnregisterFlagWarActors(m.division, m.bots)
	m.bots = nil
}

/*
================
FlagWarCombatants

FlagWarCombatants returns the same live roster for monster targeting and peer visibility.
================
*/
func (rt *Runtime) FlagWarCombatants(division string) []simulation.SessionSnapshot {
	m := rt.flagWarMatchFor(division)
	if m == nil {
		return nil
	}
	m.mu.Lock()
	if m.closeMs != 0 || len(m.bots) == 0 {
		m.mu.Unlock()
		return nil
	}
	actors := m.bots
	m.mu.Unlock()
	out := make([]simulation.SessionSnapshot, 0, len(actors))
	for _, c := range actors {
		p := m.participants[c.ID]
		snap := simulation.SessionSnapshot{DivisionID: division, CharacterID: c.ID, WorldInstance: uint32(m.lease.ID), Population: m.lease, BodyRadius: 6}
		rt.deps.Read(division, func() { snap.CombatEligible = enterworld.CharacterAlive(c) })
		snap.World = rt.Worlds.Snapshot(simulation.WorldKey(division, c.Name), func() simulation.WorldState { return simulation.SeedWorldState(c) })
		look := p.bot.look
		look.Walk, look.Run = snap.World.MovementSpeeds()
		snap.Appearance = &look
		out = append(out, snap)
	}
	return out
}

/*
================
FlagWarObject
================
*/
func (rt *Runtime) FlagWarObject(division string, gid uint32) bool {
	if gid < simulation.PlayerObjectID(flagWarActorBase) || gid >= simulation.PlayerObjectID(flagWarActorBase+flagWarPlayerCap) {
		return false
	}
	m := rt.flagWarMatchFor(division)
	if m == nil {
		return false
	}
	for _, p := range m.participants {
		if p.bot != nil && p.registrant.Gid == gid {
			return true
		}
	}
	return false
}

/*
================
flagWarBotAppearance
================
*/
func flagWarBotAppearance(c *domain.Character, models skinModels, side int) simulation.PeerAppearance {
	team := uint8(side)
	look := simulation.PeerAppearance{Name: c.Name, EventTeam: &team, Walk: 20, Run: simulation.RunSpeed}
	look.RefObjID = models.CharacterModelRef(c)
	ref := int64(look.RefObjID)
	c.ModelRef = &ref
	for _, r := range c.MissionInventory {
		if r.Slot < domain.JobSuitSlot {
			look.Equipment = append(look.Equipment, wire.PlayerEquipItem{RefObjID: r.RefObjID, TypeFlags: r.TypeFlags, OptLevel: uint8(r.Plus)})
		}
	}
	return look
}
