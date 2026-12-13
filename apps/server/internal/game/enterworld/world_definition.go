/*
===========================================================================

world_definition.go - resolve the current world through character authority

===========================================================================
*/
package enterworld

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/instance"
)

/*
================
WorldDefinition

Missing position metadata uses the normal world. An unknown definition
stays unknown so callers can distinguish refusing a trip from skipping a
siege check.
================
*/
func WorldDefinition(c *Character) (instance.Definition, bool) {
	return instance.Lookup(instance.ID(domain.CharacterWorldInstance(c)).Definition())
}

/*
================
PermanentWorld

Only a known type-zero world can be saved as a return destination.
================
*/
func PermanentWorld(c *Character) (instance.Definition, bool) {
	d, ok := WorldDefinition(c)
	return d, ok && d.NativeType == 0
}
