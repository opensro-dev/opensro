/*
===========================================================================

world_definition_test.go - missing positions and unknown definition IDs

===========================================================================
*/
package enterworld

import (
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
TestWorldDefinitionDefaultAndUnknown
================
*/
func TestWorldDefinitionDefaultAndUnknown(t *testing.T) {
	c := &Character{}
	if d, ok := PermanentWorld(c); !ok || uint32(d.ID) != domain.DefaultWorldInstance&0xffff {
		t.Fatal("missing position must retain the default world")
	}
	unknown := uint32(0x1ffff)
	c.World = &domain.CharacterWorld{PackedInstance: &unknown}
	if _, ok := WorldDefinition(c); ok {
		t.Fatal("unknown world silently changed to default")
	}
	if _, ok := PermanentWorld(c); ok {
		t.Fatal("unknown world allowed a return destination")
	}
}
