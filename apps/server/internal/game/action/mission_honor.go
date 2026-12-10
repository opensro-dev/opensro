/*
===========================================================================

mission_honor.go - the Activity Honor a Server Mission contribution pays

Port-only, custom (wave 1 "Earn, Don't Buy", slice 2). The spec's
server-mission source pays per milestone, credited by "the mission's
own contribution count": each report the winter Server Missions count
(winter_missions.go), a Snow Slave kill or a So-ok exchange, is one
contribution and pays the server-mission award once to the character
who made it. The award's price and its daily cap are the shard's
SRO_ACTIVITY_HONOR_REWARDS and SRO_ACTIVITY_HONOR_CAPS (1 honor, 5 a
day), so honor.Engine.Earn cuts the sixth contribution of a day to
nothing and an unpriced source pays nothing.

An exchange counts once whatever its gift count: the talk is the
player's one act. Only a report the mission counted pays: outside the
event window, or before the tick prepared the division, nothing does.

A kill is paid after its settlement's door (the kill honor plans,
payNasrunUniqueHonor); an exchange is reported after its own commit
and pays at once.

===========================================================================
*/
package action

import (
	"fmt"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
)

const (
	// missionHonorRef names one contribution in the honor ledger: the
	// kind, the character and the time.
	missionHonorRef = "server-mission:%s:%d:%d"
	// The contribution kinds the ledger reference names.
	missionHonorKill     = "kill"
	missionHonorExchange = "exchange"
)

/*
================
missionHonorPlan

One contribution's award, by kind and time.
================
*/
func missionHonorPlan(c *enterworld.Character, kind string, nowMs int64) killHonorPlan {
	return killHonorPlan{character: c, source: honor.SourceServerMission,
		ref: fmt.Sprintf(missionHonorRef, kind, c.ID, nowMs)}
}

/*
================
earnMissionHonor

One award through the engine, priced and capped by the shard's
settings; a refusal is logged and dropped, since a contribution has
nothing to retry from.
================
*/
func (rt *Runtime) earnMissionHonor(plan killHonorPlan) {
	if rt.HonorAwards == nil || plan.character == nil {
		return
	}
	_, err := rt.HonorAwards.Earn(honor.Earning{CharacterID: plan.character.ID, Source: plan.source, Ref: plan.ref})
	if err != nil {
		log.WithError(err).WithField("character", plan.character.ID).Warn("server mission honor: award refused")
	}
}
