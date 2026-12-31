/*
===========================================================================

character_lobby_panel_test.go - the roster fields the later lobby panel reads

===========================================================================
*/
package agentapi

import (
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
TestRosterCarriesStatPointsAndRegion
================
*/
func TestRosterCarriesStatPointsAndRegion(t *testing.T) {
	points, region := int64(3), int64(25000)
	api, _ := newTestAPI(t)
	api.characterPresentation = func(*domain.Character) CharacterPresentation { return CharacterPresentation{} }
	c := &domain.Character{
		StatPoints: &points,
		World:      &domain.CharacterWorld{Spawn: &domain.WorldSpawn{RegionID: &region}},
	}
	out := api.createdCharacterJSON(c)
	if out["statPoints"] != points || out["regionId"] != region {
		t.Fatalf("roster statPoints = %v, regionId = %v", out["statPoints"], out["regionId"])
	}
	out = api.createdCharacterJSON(&domain.Character{})
	if _, ok := out["statPoints"]; ok {
		t.Fatal("absent stat points were sent")
	}
	if _, ok := out["regionId"]; ok {
		t.Fatal("absent spawn sent a region")
	}
}
