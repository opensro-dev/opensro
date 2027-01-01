/*
===========================================================================

wiring_caravanprey.go - which players an AI caravan agent can see

Port-only, not native (SRO_AI_CARAVANS). Each agent of the pass asks which
job-suited players stand in its sight. The entered players are read once for
the whole pass and only the ones in range are read again in full.

===========================================================================
*/
package main

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
playerHPPercent

A player's live HP as a percentage of the effective maximum the gameplay
uses (gear and statuses included, action.Runtime.GameplayVitals), so the
agents' "cornered" and parley rules read what the player's own gauge shows.
================
*/
func (game *gameplayPlane) playerHPPercent(c *enterworld.Character) int {
	if c == nil || !enterworld.CharacterAlive(c) {
		return 0
	}
	if game.items == nil {
		return caravanai.FullHPPercent
	}
	current, maximum, _, _ := game.items.GameplayVitals(game.divisionID, c)
	return caravanai.HPPercent(current, maximum)
}

/*
================
caravanPreyCandidate

One entered player of the pass and where it stood when read.
================
*/
type caravanPreyCandidate struct {
	name string
	at   caravanai.Waypoint
}

/*
================
caravanPreyCandidates

The division's entered players in the default world and where they
stand, read once for every agent of the pass instead of once per
agent. The list is a coarse filter: appendNearbyPrey reads region and
X/Z only (WaypointDistance), and a player inside sight range is then
read whole by caravanPrey. The candidates therefore take the view's
own interpolated pose - the pose the world map push already uses -
and never the ground-clipped one: re-stepping every player's ground
walk (LiveSpawnFor, through caravanPlayer) on every rebuild cost
43 ms of a tick at 110 sessions on production (capture 2026-12-08),
on top of the per-player snapshot under the store read lock.
The list is read again after any agent acts (publishCaravanAction),
since a cast can move or hurt a player within the pass; the cheap
read keeps that rebuild cheap too (#4587).
================
*/
func (game *gameplayPlane) caravanPreyCandidates(views []simulation.SessionView, nowMs int64) []caravanPreyCandidate {
	if !game.caravanPreyStale {
		return game.caravanPreyAt
	}
	game.caravanPreyStale = false
	game.caravanPreyAt = game.caravanPreyAt[:0]
	for _, view := range views {
		if view.DivisionID != game.divisionID || view.WorldInstance != domain.DefaultWorldInstance {
			continue
		}
		c := game.deps.CharacterByID(game.divisionID, view.CharacterID)
		if c == nil || c.RuntimeOnly {
			continue
		}
		pose := view.World.LiveSpawnAt(nowMs)
		game.caravanPreyAt = append(game.caravanPreyAt, caravanPreyCandidate{name: c.Name, at: caravanai.Waypoint{RegionID: pose.RegionID, X: float32(pose.X), Z: float32(pose.Z)}})
	}
	return game.caravanPreyAt
}

/*
================
appendNearbyPrey

The players one agent can see. A candidate out of sight range where
the pass read it is out of range now - nothing between that read and
this one moved it - so only the ones in range are read again whole
(caravanPrey: alive, dressed for a job, and where they stand now).
================
*/
func (game *gameplayPlane) appendNearbyPrey(nearby []caravanai.ObservedPlayer, views []simulation.SessionView, unit *caravanai.AgentUnit, leaderAt caravanai.Waypoint, hasLeader bool, nowMs int64) []caravanai.ObservedPlayer {
	from := caravanai.Waypoint{RegionID: unit.RegionID, X: unit.X, Z: unit.Z}
	for _, candidate := range game.caravanPreyCandidates(views, nowMs) {
		if caravanai.WaypointDistance(candidate.at, from) > caravanSightRange &&
			(!hasLeader || caravanai.WaypointDistance(candidate.at, leaderAt) > caravanSightRange) {
			continue
		}
		p, ok := game.caravanPrey(candidate.name)
		if !ok {
			continue
		}
		p.Distance = float32(caravanai.WaypointDistance(p.At, from))
		leaderDist := float64(caravanSightRange) + 1
		if hasLeader && p.JobType == domain.JobThief {
			leaderDist = caravanai.WaypointDistance(p.At, leaderAt)
		}
		if p.Distance <= caravanSightRange || leaderDist <= caravanSightRange {
			p.AttackingCaravan = leaderDist <= caravanAmbushProximity
			nearby = append(nearby, p.ObservedPlayer)
		}
	}
	return nearby
}
