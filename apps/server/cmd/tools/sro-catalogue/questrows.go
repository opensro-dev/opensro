/*
===========================================================================

questrows.go - catalogue export of executable quest rows under shard settings

===========================================================================
*/
package main

import (
	"fmt"
	"os"

	"opensro.online/server/internal/catalogue"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/quest"
	"opensro.online/server/internal/game/tunables"
)

/*
================
shardQuests
================
*/
func shardQuests(dir string, items *enterworld.TextdataItems, itemID func(string) uint32) ([]catalogue.Quest, error) {
	catalog := quest.NewCatalog(dir)
	definitions, err := quest.LoadDefinitions(catalog, items)
	if err != nil {
		return nil, fmt.Errorf("quest definitions: %w", err)
	}
	hwan, err := quest.HwanKnobsFromEnv(os.Getenv)
	if err != nil {
		return nil, err
	}
	settings, err := tunables.Parse(os.Getenv)
	if err != nil {
		return nil, err
	}
	return catalogue.BuildQuests(catalogue.QuestSource{Catalog: catalog, Definitions: definitions,
		Text: englishText(dir), Listed: listedQuests(dir), ItemID: itemID, Levels: enterworld.NewTextdataLevels(dir),
		Monsters: items, Hwan: hwan, Tunables: settings}), nil
}
