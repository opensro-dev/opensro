// Job War load test. One tick-owned cohort follows the live animal.
// Its character source, action queues, effects and monsters are private.
// Only the scoped movement and combat publications reach real sessions.
package main

import (
	"fmt"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	debugPairs       = 50
	debugPopulation  = debugPairs * 2
	debugFirstID     = caravanActorIDBase + 100
	debugCastBuckets = 10
	debugPairSize    = 2
)

type jobWarDebug struct {
	runID                     string
	game                      *gameplayPlane
	tick                      simulation.TickHook
	units                     [debugPopulation]caravanai.AgentUnit
	now                       time.Time
	step, casts, hits, imbues int
	visible                   bool
}

func (war *jobWar) debugActive() bool {
	return war.debug != nil && war.isLive() && war.debug.runID == war.run.ID
}

func (war *jobWar) debugStatus() string {
	if !war.debugActive() {
		return ""
	}
	b := war.debug
	return fmt.Sprintf(" Debug 50v50: %d casts, %d imbues, %d hits.", b.casts, b.imbues, b.hits)
}

func (war *jobWar) startDebug(cmd jobWarCommand, nowMs int64) string {
	if war.debugActive() {
		return "Already running." + war.debugStatus()
	}
	if war.debug != nil {
		return "Previous debug run is clearing. Try again next tick."
	}
	if war.debugGame == nil {
		return "Job War debug requires caravan AI."
	}
	b, err := war.debugGame.newDebugCohort(nowMs)
	if err != nil {
		return "Job War debug unavailable: " + err.Error()
	}
	if !war.isLive() {
		msg := war.start(cmd, nowMs)
		if !war.isLive() {
			return msg
		}
	}
	b.runID = war.run.ID
	pace := float32(war.config().Routes[war.run.Route].Speed)
	for i := range b.units {
		b.units[i].EscortPace = pace
	}
	war.debug = b
	return "Caravan debug enabled. 50 hunters and 50 thieves on the road. /jobwar stop ends the run."
}

// Clone equipped, trained fighters once. Never admit them to the shard's
// persistent roster or use its character mutation callbacks.
func (game *gameplayPlane) newDebugCohort(nowMs int64) (*jobWarDebug, error) {
	var hunters, thieves []*enterworld.Character
	game.deps.Read(game.divisionID, func() {
		for _, c := range game.caravanActors {
			if !c.RuntimeOnly || game.caravanImbueSkill[c.Name] == 0 || len(game.caravanSkills[c.Name]) == 0 {
				continue
			}
			switch c.Job.Type {
			case domain.JobHunter:
				hunters = append(hunters, c.Snapshot())
			case domain.JobThief:
				thieves = append(thieves, c.Snapshot())
			}
		}
	})
	if len(hunters) == 0 || len(thieves) == 0 {
		return nil, fmt.Errorf("trained hunters and thieves required")
	}
	actors := make([]*enterworld.Character, debugPopulation)
	b := &jobWarDebug{now: time.UnixMilli(nowMs)}
	b.game = game.debugPlane(actors)
	for pair := range debugPairs {
		b.addFighter(game, pair*debugPairSize, hunters[pair%len(hunters)], caravanai.RoleHunter)
		b.addFighter(game, pair*debugPairSize+1, thieves[pair%len(thieves)], caravanai.RoleThief)
	}
	rt := b.game.items
	rt.NonlethalActors = true
	rt.Now = func() time.Time { return b.now }
	rt.ServerActorHit = func(_, _, _ string, damage int, _ bool, _ int64) {
		if damage > 0 {
			b.hits++
		}
	}
	b.tick = rt.TickHook()
	for _, c := range actors {
		if game.deps.CharacterByID(game.divisionID, c.ID) != nil || game.deps.CharacterByName(game.divisionID, c.Name) != nil {
			return nil, fmt.Errorf("debug identity already in use")
		}
		rt.BindPetSession(game.divisionID, c, uint64(c.ID))
		if err := rt.AdmitServerActor(game.divisionID, c.Name); err != nil {
			return nil, err
		}
	}
	return b, nil
}

func (game *gameplayPlane) debugPlane(actors []*enterworld.Character) *gameplayPlane {
	src := game.deps
	div := game.divisionID
	deps := &enterworld.Deps{Roster: src.Roster, Items: src.Items, Levels: src.Levels, Skills: src.Skills,
		MagicOptions: src.MagicOptions, SetGroups: src.SetGroups, EquipItemsEnabled: src.EquipItemsEnabled, LevelCap: src.LevelCap,
		Characters: enterworld.StaticCharacterSource{div: actors}}
	rt := action.NewRuntime(deps, nil)
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(nil, nil))
	rt.Monsters.StartDivision(div)
	return &gameplayPlane{divisionID: div, deps: deps, items: rt, hub: game.hub, water: game.water, caravanActors: actors,
		caravanSkills: map[string][]uint32{}, caravanImbueSkill: map[string]uint32{}}
}

func (b *jobWarDebug) addFighter(src *gameplayPlane, i int, template *enterworld.Character, role caravanai.AgentRole) {
	game := b.game
	c := template.Snapshot()
	c.ID = debugFirstID + int64(i)
	c.Name = fmt.Sprintf("[D]%s%02d", role.Title(), i/debugPairSize+1)
	c.Job.Alias = c.Name
	c.OffensiveSkillCooldowns, c.SharedSkillCooldowns = nil, nil
	c.ActiveCOS, c.RuntimeTransportGID = nil, 0
	game.caravanActors[i] = c
	game.caravanSkills[c.Name] = src.caravanSkills[template.Name]
	game.caravanImbueSkill[c.Name] = src.caravanImbueSkill[template.Name]
	hp, mp := enterworld.DerivedMaxHP(c), enterworld.DerivedMaxMP(c)
	c.CurrentHP, c.CurrentMP = &hp, &mp
	b.units[i] = caravanai.AgentUnit{Name: c.Name, Role: role, RunSpeed: game.caravanRunSpeed(c)}
}

func (war *jobWar) tickDebug(ticker *simulation.Ticker, nowMs int64) []simulation.DivisionFrames {
	b := war.debug
	if b == nil {
		return nil
	}
	if !war.debugActive() {
		b.hide(ticker)
		simulation.JobWarLog.Infof("jobwar: debug ended after %d ticks: %d casts, %d imbues, %d hits", b.step, b.casts, b.imbues, b.hits)
		war.debug = nil
		return nil
	}
	if war.run.Phase != jobwar.PhaseRoad || war.run.GID == 0 {
		b.hide(ticker)
		return nil
	}
	at, ok := war.actor.Where(war.run.GID, nowMs)
	if !ok {
		b.hide(ticker)
		return nil
	}
	return b.advance(ticker, at, nowMs)
}
