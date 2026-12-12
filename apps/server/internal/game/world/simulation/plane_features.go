/*
===========================================================================

plane_features.go - which world features each plane has (#1646)

Some features exist only in the open world. Rather than test the dungeon
region bit at each feature's door, every feature's availability per plane
is one row here, read by name (FeaturesAt(region).CaravanBandits), so the
table is the single place the outdoor/cave difference lives and a feature
a cave later gains is a one-field change. The cave column is today's
behaviour; where the reason is the port's reading rather than native
evidence, the field says so (the AGENTS.md scope rule).

The table test pins both columns. A change that turns a cave field
on also adds that feature's cave and outdoor behaviour tests.

===========================================================================
*/
package simulation

/*
================
PlaneFeatures
================
*/
type PlaneFeatures struct {
	// QuestMonsterSpawns: a quest's summoned guardian or lure. Inference:
	// the three quest guardians appear at field positions, and the port
	// places them with the outdoor nest placement (radius sample, then
	// the sector-grid region clamp), which has no cave-floor form. A
	// spawn at a named point samples nothing and is taken on either
	// plane (QuestMonsterSpawn.atNamedPoint).
	QuestMonsterSpawns bool
	// CaravanBandits: the ambush around a trade vehicle. Inference: the
	// trade routes run over open terrain and a caravan never enters a cave,
	// and the bandits are placed around the vehicle by the same outdoor
	// nest placement.
	CaravanBandits bool
	// CaravanAgents: the port-only AI caravans (SRO_AI_CARAVANS) travel
	// this plane, so a player standing on it can see one. Inference as for
	// CaravanBandits: the trade routes run over open terrain and never
	// enter a cave, so a player in one observes no caravan.
	CaravanAgents bool
	// UniqueReturnAnchors: a unique's field nest as a reverse return
	// scroll destination (port-only, action/reversemap.go). Field nests
	// only: a return point must be one the scroll can land on in the open
	// world.
	UniqueReturnAnchors bool
	// Dormancy: a settled population no player is near sleeps (port-only,
	// monster_dormancy.go). Outdoors the unit is the region; a cave floor
	// is one region id for the whole dungeon, so there it is the native
	// message block, and a cave without an installed grid stays awake.
	Dormancy bool
	// DormancyByBlock: the plane sleeps and wakes by message block
	// (worldgeom.InterestBlockAt) instead of by region, because one region
	// id spans the whole cave floor (monster_dormancy.go).
	DormancyByBlock bool
	// SpawnTerrainLift: the enter-world repair that raises a spawn onto
	// the terrain heightfield (enterworld.LiftSpawnAboveTerrain). The
	// heightfield describes outdoor terrain only; a cave spawn stands
	// on its dungeon surface, so there is nothing to lift against.
	SpawnTerrainLift bool
	// SpawnStrandedRescue: the enter-world unstuck that relocates a
	// spawn stranded on the outdoor walkability plane
	// (enterworld.RescueStrandedSpawn). A cave has no such plane - its
	// floors are the dungeon nav data - so the rescue is outdoor-only.
	SpawnStrandedRescue bool
	// QuestGatherAreas: proximity to a gather quest's area
	// (quest.withinQuestArea). The gather areas are field positions and
	// the check is the outdoor planar distance; a position inside a
	// cave never satisfies one.
	QuestGatherAreas bool
	// HelpCallSight: a monster answering another's call for help also
	// needs a clear movement query to the target (bit 0 clear;
	// monsterhelp.go). Today's behaviour, from before the cave clip
	// existed: a cave receiver accepts within its home trace alone. The
	// native receiver tests bit 0 on every plane, so the cave column is a
	// port gap kept as it is here; turning it on is a behaviour change for
	// its own PR (#1764).
	HelpCallSight bool
	// AreaSight is a port rule. In stacked rooms the shape test alone
	// can admit victims through a floor, so area attacks also check
	// sight from the effect origin before counting a secondary hit.
	AreaSight bool
	// MonsterSummonScrolls: a scroll that calls one monster beside its
	// user (action/monstersummonscroll.go). Native: the reference
	// server's expendable handler refuses every such scroll in a dungeon
	// region except the anti-bot stone, with the client's
	// UIIT_MSG_COS_CREATE_DUNGEON; the stone row opts out of this field.
	MonsterSummonScrolls bool
	// SummonFlowerFields: a Magic POP summon flower's standing field
	// (action/summonflower.go). Inference from the v1.696 tooltip, which
	// refuses the flower in the Secret Tomb and the Temple of
	// Destruction: the field is an outdoor feature. Port-only, not
	// native (v1.150 has neither the item nor the field).
	SummonFlowerFields bool
}

/*
================
featuresFor

Caves use block dormancy and require sight for area attacks.
================
*/
func featuresFor(kind PlaneKind) PlaneFeatures {
	if kind == PlaneCave {
		return PlaneFeatures{Dormancy: true, DormancyByBlock: true, AreaSight: true}
	}
	return PlaneFeatures{QuestMonsterSpawns: true, CaravanBandits: true, CaravanAgents: true, UniqueReturnAnchors: true, Dormancy: true,
		SpawnTerrainLift: true, SpawnStrandedRescue: true, QuestGatherAreas: true, HelpCallSight: true,
		MonsterSummonScrolls: true, SummonFlowerFields: true}
}

/*
================
FeaturesAt

The features of the plane regionID belongs to.
================
*/
func FeaturesAt(regionID uint16) PlaneFeatures {
	return featuresFor(PlaneKindOf(regionID))
}
