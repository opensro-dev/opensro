/*
===========================================================================

pvpchampionship.go - the pvp-match-completed kind: ranked matches won
together

Port-only, custom (SRO_SERVER_MISSIONS; PvP Championship). A mission of
kind "pvp-match-completed" counts ranked PvP Queue matches (1v1 and 2v2)
that end with a real verdict between two sides that both fought. The
engine (game/servermission) owns the count, the completion and the
deduplication; this package only validates the definition, says whether
the kind can run, and produces contributions.

The producer is the duel's verdict observer (action.PvpMatchObserver):
the duel's own participation rule decides what is eligible, so there is
no second anti-abuse rule here. A match is one contribution of one,
whatever its fighters and rounds, keyed by the match (unique across
restarts), for the mission active at the verdict and before its
deadline. The kind is unavailable while the PvP Queue is off
(servermission.MissionAvailability): its missions are never drawn.

The verdict is not inside a store door (the Elo and Activity Honor keep
their own ledgers), so the contribution commits on its own. A crash
between the verdict and that commit loses at most that match's point.

===========================================================================
*/
package pvpchampionship

import (
	"fmt"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/servermission"
)

const (
	// Kind is the mission kind's name in the operator file.
	Kind = "pvp-match-completed"
	// contributionAmount is one completed match, 1v1 or 2v2.
	contributionAmount = 1
)

/*
================
Mission

The kind's mission handler. Queue is whether the PvP Queue runs on this
shard (SRO_PVP_QUEUE, read at boot).
================
*/
type Mission struct {
	Queue bool
}

/*
================
Mission.Validate

The kind takes no params: the count to reach is the definition's target.
================
*/
func (Mission) Validate(def servermission.MissionDef) error {
	if len(def.Params) == 0 || string(def.Params) == "null" {
		return nil
	}
	var params struct{}
	if err := servermission.DecodeStrict(def.Params, &params); err != nil {
		return fmt.Errorf("%s: %s takes no params: %w", def.ID, Kind, err)
	}
	return nil
}

/*
================
Mission.Available

Without the PvP Queue no match can ever complete.
================
*/
func (m Mission) Available() bool {
	return m.Queue
}

//============================================================================

/*
================
Store

The store's call the producer makes (store.Store).
================
*/
type Store interface {
	AppendServerMissionContribution(division string, c domain.ServerMissionContribution) (int64, error)
}

/*
================
Objectives

The division engine's active objective (servermission.Engine).
================
*/
type Objectives interface {
	Objective() *servermission.Objective
}

/*
================
Observer

The duel verdict's observer for one division.
================
*/
type Observer struct {
	Division   string
	Store      Store
	Objectives Objectives
}

/*
================
Observer.PvpMatchCompleted

Runs once per contested match, at its verdict (action
pvpduel_observer.go). A verdict at or past the deadline, or with no
mission of this kind active, contributes nothing.
================
*/
func (o *Observer) PvpMatchCompleted(division, key string, atMs int64) {
	if division != o.Division || key == "" {
		return
	}
	objective := o.Objectives.Objective()
	if objective == nil || objective.Kind != Kind || atMs >= objective.ExpiresAtMs {
		return
	}
	contribution := domain.ServerMissionContribution{
		Instance: objective.Instance, Kind: Kind, Key: key, Amount: contributionAmount, AtMs: atMs,
	}
	if _, err := o.Store.AppendServerMissionContribution(o.Division, contribution); err != nil {
		log.WithError(err).WithFields(log.Fields{"division": o.Division, "instance": objective.Instance, "key": key}).
			Error("pvpchampionship: the match's contribution was not kept")
	}
}
