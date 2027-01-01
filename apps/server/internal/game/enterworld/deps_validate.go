/*
===========================================================================

deps_validate.go - the dependencies a server cannot start without

A hook missing here would fail a player, not the start: an entry that seats
nobody, a teleport without terrain. So the start refuses it by name.

===========================================================================
*/
package enterworld

import (
	"fmt"
	"strings"
)

/*
================
Validate

Rejects incomplete production composition before gameplay starts.
================
*/
func (d *Deps) Validate() error {
	var missing []string
	require := func(name string, absent bool) {
		if absent {
			missing = append(missing, name)
		}
	}

	require("Roster", d.Roster == nil)
	require("Characters", d.Characters == nil)
	require("ResolveDivisionID", d.ResolveDivisionID == nil)
	require("LockPublication", d.LockPublication == nil)
	require("LeaveWorld", d.LeaveWorld == nil)
	require("MutateCharacter", d.MutateCharacter == nil)
	require("MutateCharacters", d.MutateCharacters == nil)
	require("UpdateCharacter", d.UpdateCharacter == nil)
	require("UpdateCharacters", d.UpdateCharacters == nil)
	require("UpdateTrade", d.UpdateTrade == nil)
	require("CloseJobWeek", d.CloseJobWeek == nil)
	require("JobRankings", d.JobRankings == nil)
	require("ReadCharacter", d.ReadCharacter == nil)
	require("Letters", d.Letters == nil)
	require("Guilds", d.Guilds == nil)
	require("TrainingCamps", d.TrainingCamps == nil)
	require("ObjectListRows", d.ObjectListRows == nil)
	require("ExtraRefItemCodenames", d.ExtraRefItemCodenames == nil)
	require("StaticRefItemCodenames", d.StaticRefItemCodenames == nil)
	require("TrackTimedWindows", d.TrackTimedWindows == nil)
	require("TrackMostWanted", d.TrackMostWanted == nil)
	require("SpawnTerrainHeight", d.SpawnTerrainHeight == nil)
	require("SpawnSurfaceHeight", d.SpawnSurfaceHeight == nil)
	require("RelocateStrandedSpawn", d.RelocateStrandedSpawn == nil)
	require("AdoptEntrySpawn", d.AdoptEntrySpawn == nil)
	require("CanEnterWorldRegion", d.CanEnterWorldRegion == nil)
	require("PlayerBaseStats", d.PlayerBaseStats == nil)
	require("CommunitySeedFramesFor", d.CommunitySeedFramesFor == nil)
	require("OnWorldBound", d.OnWorldBound == nil)
	require("EntryCompanionSpawn", d.EntryCompanionSpawn == nil)
	require("SceneReferenceFrames", d.SceneReferenceFrames == nil)
	require("ReconcileSceneObjects", d.ReconcileSceneObjects == nil)

	if len(missing) > 0 {
		return fmt.Errorf(
			"required field(s) nil before gameplay start: %s",
			strings.Join(missing, ", "),
		)
	}
	return nil
}
