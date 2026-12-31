package enterworld

import (
	"os"
	"time"

	"opensro.online/server/internal/domain"

	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/world/simulation"
)

// Object-list row assembly (the 0x3417 chunks between 0x30CB start and
// 0x330A finalize): division ground drops always, plus the NPC roster when
// MISSION_SPAWN_NPCS=1 (buildMissionObjectListPackets order: NPC rows first,
// then ground rows).

// NpcSpawnConfig controls whether and where the configured NPC roster spawns.
type NpcSpawnConfig struct {
	// Enabled makes NPC create rows ride the object
	// list and the refObjSnapshot carries their PK2 mirror rows.
	Enabled bool
	// AtPlayer anchors the roster at the start
	// profile instead of the fixed Constantinople shop anchor (shared
	// servers keep getting Balbardo parked on playtesters otherwise).
	AtPlayer bool
	// Roster is the immutable shipped npcpos/characterdata projection. An
	// enabled production composition must provide a non-empty roster.
	Roster []simulation.NpcDef
	// WorldNpcs stand only in their world definition's layers, never in
	// the field roster (the fortress staff, simulation/npcnestworld.go;
	// port-only Muhan arena NPCs, simulation/muhan_npcs.go). The action
	// runtime publishes and resolves them.
	WorldNpcs []simulation.WorldNpc
	// ArenaKinds are the arena NPC kinds the switches in force stand,
	// resolved by codename at boot (port-only, simulation/
	// npcarenakinds.go): the runtime spawns a match's objects at their
	// identities, and their rows ride the client's mirror below.
	ArenaKinds simulation.ArenaKinds
	// GateKinds are the gate buildings no table places, raised at run
	// time (simulation.LoadRuntimeGateKinds: INS_QUEST_TELEPORT). No
	// roster spawns them; only their rows ride the client's mirror below.
	GateKinds []simulation.NpcDef
	// Look, when set, dresses one NPC as another reference for a window
	// (port-only, not native; simulation/npc_looks.go). The bootstrap
	// resolves it into Looks once the roster is loaded.
	Look *NpcLookConfig
	// Looks are the roster's seasonal variants, built from Look; the zero
	// value answers Roster at every instant.
	Looks simulation.NpcLookRosters
}

/*
================
NpcLookConfig

Which NPC wears which reference (both by codename), and when.
================
*/
type NpcLookConfig struct {
	Codename     string
	LookCodename string
	StartsAt     time.Time
	EndsAt       time.Time
}

/*
================
NpcSpawnConfig.RosterAt

The roster spawned from at now: Roster, or its seasonal look variant.
================
*/
func (c NpcSpawnConfig) RosterAt(now time.Time) []simulation.NpcDef {
	if look, ok := c.Looks.Look(); ok && look.RefObjID != 0 {
		return c.Looks.At(now)
	}
	return c.Roster
}

// NpcSpawnConfigFromEnv reads the NPC spawn policy.
func NpcSpawnConfigFromEnv() NpcSpawnConfig {
	return NpcSpawnConfig{
		// Static world population is normal gameplay, not an opt-in diagnostic.
		// MISSION_SPAWN_NPCS=0 is the explicit emergency kill switch.
		Enabled:  os.Getenv("MISSION_SPAWN_NPCS") != "0",
		AtPlayer: os.Getenv("MISSION_SPAWN_NPCS_AT_PLAYER") == "1",
	}
}

func (c NpcSpawnConfig) roster() []simulation.NpcDef {
	return c.Roster
}

// Anchor ports resolveMissionNpcSpawnAnchor: the player's start placement
// with AtPlayer, else the fixed Constantinople shop anchor.
func (c NpcSpawnConfig) Anchor(start simulation.Spawn) simulation.Spawn {
	if c.AtPlayer {
		return start
	}
	return simulation.NpcShopSpawn()
}

// npcSpawnAnchor is Anchor for the entry's start profile.
func (c NpcSpawnConfig) npcSpawnAnchor(entry *LocalPlayerEntry) simulation.Spawn {
	return c.Anchor(simulation.Spawn{
		RegionID: uint16(entry.StartProfile.RegionID),
		X:        entry.StartProfile.X,
		Y:        entry.StartProfile.Y,
		Z:        entry.StartProfile.Z,
		Angle:    uint16(entry.StartProfile.Angle),
	})
}

// NpcObjectListRows builds the 0x3417 NPC create rows for the roster.
func (c NpcSpawnConfig) NpcObjectListRows(entry *LocalPlayerEntry) []Packet {
	if !c.Enabled {
		return nil
	}
	anchor := c.npcSpawnAnchor(entry)
	viewer := simulation.Spawn{RegionID: uint16(entry.StartProfile.RegionID), X: entry.StartProfile.X, Y: entry.StartProfile.Y, Z: entry.StartProfile.Z}
	roster := c.RosterAt(time.Now())
	rows := make([]Packet, 0, len(roster))
	for _, npc := range roster {
		if !simulation.NpcVisibleAt(npc, viewer) {
			continue
		}
		row := NewPacket(OpcodeObjectListChunk, simulation.BuildNpcCreateRow(npc, anchor))
		row.Scope = []domain.ObjectScopeChange{{GID: npc.ObjectID, Visible: true}}
		rows = append(rows, row)
	}
	return rows
}

// NpcRefObjSnapshot ports buildMissionRefObjSnapshot: the RefObjData/TID
// mirror rows for the object-list NPCs; empty when spawns are disabled
// (nothing on the wire to seed).
func (c NpcSpawnConfig) NpcRefObjSnapshot() []RefObjRow {
	if !c.Enabled {
		return []RefObjRow{}
	}
	roster := c.roster()
	if look, ok := c.Looks.Look(); ok {
		roster = append(append(make([]simulation.NpcDef, 0, len(roster)+1), roster...), look)
	}
	// A world NPC can stream to any session that enters its world, and the
	// client seeds its mirror once per session, so its row rides here too.
	// So do the arena kinds a match spawns (the Flag worlds' poles and
	// dropped flag): no roster places them, yet any session may meet one.
	// A runtime gate (a quest instance's exit, a Forgotten World Hole's
	// gate) streams to whoever stands near it, and a reference the mirror
	// was not seeded with is dropped on the spawn, so its kind rides too.
	arenaKinds := c.ArenaKinds.Defs()
	if len(c.WorldNpcs) > 0 || len(arenaKinds) > 0 || len(c.GateKinds) > 0 {
		roster = append(make([]simulation.NpcDef, 0, len(roster)+len(c.WorldNpcs)+len(arenaKinds)+len(c.GateKinds)), roster...)
		for _, worldNpc := range c.WorldNpcs {
			roster = append(roster, worldNpc.Npc)
		}
		roster = append(roster, arenaKinds...)
		roster = append(roster, c.GateKinds...)
	}
	rows := make([]RefObjRow, 0, len(roster))
	seen := make(map[uint32]bool)
	for _, npc := range roster {
		if seen[npc.RefObjID] {
			continue
		}
		seen[npc.RefObjID] = true
		var storeGroups *[]simulation.NpcTalkStoreGroup
		if len(npc.NpcTalkStoreGroups) != 0 {
			copyOfGroups := append(
				[]simulation.NpcTalkStoreGroup(nil),
				npc.NpcTalkStoreGroups...,
			)
			storeGroups = &copyOfGroups
		}
		kind, fortressID := "npc", npc.FortressID
		if npc.Teleport != nil {
			kind, fortressID = "teleport", 0
		}
		rows = append(rows, RefObjRow{
			Teleport:           npc.Teleport,
			RefObjID:           npc.RefObjID,
			TidWord:            npc.TidWord,
			Codename:           npc.Codename,
			NameStrID:          npc.NameStrID,
			Name:               npc.Name,
			Level:              npc.Level,
			MaxHP:              npc.MaxHP,
			FortressID:         fortressID,
			Kind:               kind,
			NpcTalkStoreGroups: storeGroups,
		})
	}
	return rows
}

/*
================
LocalPlayerEntry.GroundRows

Capture names from the very same visible drops that become object rows.
A later registry pass would race pickup and miss entries already encoded.
================
*/
func (entry *LocalPlayerEntry) GroundRows(items []grounditem.Item) []Packet {
	seen := make(map[string]struct{})
	for i := range items {
		name := items[i].Codename
		if _, exists := seen[name]; exists || name == "" {
			continue
		}
		seen[name] = struct{}{}
		entry.groundCodenames = append(entry.groundCodenames, name)
	}
	return GroundObjectListRows(items)
}

// GroundObjectListRows builds the 0x3417 chunks for a division's ground
// drops (the CIItem rows, same wire the 0x30D7 single spawn uses minus the
// appear tail - the list path skips it).
func GroundObjectListRows(items []grounditem.Item) []Packet {
	rows := make([]Packet, 0, len(items))
	for _, item := range items {
		row := NewPacket(OpcodeObjectListChunk, item.SpawnRow(false).Encode())
		row.Scope = []domain.ObjectScopeChange{{GID: item.Gid, Visible: true}}
		rows = append(rows, row)
	}
	return rows
}
