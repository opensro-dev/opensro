/*
===========================================================================

guild_portal.go - escape from a fortress teleport pad after a denied transfer

===========================================================================
*/
package movement

import "strings"

const (
	guildPortalDirectory = "prim/mesh/artifact/guild/gate_4/"
	portalWallBothWays   = 3
	portalWallEntry      = 1
)

/*
================
guildPortalPath
================
*/
func guildPortalPath(path string) bool {
	return strings.HasPrefix(path, guildPortalDirectory)
}

/*
================
portalExitMeshes

The four guild teleport pads share a two-triangle EVENT floor. Its closed
perimeter can trap a character admitted onto it from terrain. Keep the
entry wall and allow travel out to terrain. This is a recovery rule for
the port. Never alter cached meshes, linked walls or siege doorways.
================
*/
func portalExitMeshes(rows []*objectNavMesh) []*objectNavMesh {
	if len(rows) != 1 {
		return rows
	}
	m := rows[0]
	if m.cellCount() != 2 || len(m.eventNames) != 1 || m.eventNames[0] != "EVENT" || len(m.outline.flags) != 4 {
		return rows
	}
	for _, f := range m.outline.flags {
		if f != portalWallBothWays {
			return rows
		}
	}
	pad := *m
	pad.outline.flags = []byte{portalWallEntry, portalWallEntry, portalWallEntry, portalWallEntry}
	return []*objectNavMesh{&pad}
}
