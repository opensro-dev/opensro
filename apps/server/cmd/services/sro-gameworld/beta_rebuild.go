/*
===========================================================================

beta_rebuild.go - port-only beta parity and a free optional stat rebuild

===========================================================================
*/
package main

import (
	"fmt"
	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/progression"
	"os"
	"strings"
)

const envRebuild = "SRO_BETA_MASTERY_REBUILD"

/*
================
betaRebuildPolicy
================
*/
func betaRebuildPolicy() (bool, error) {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(envRebuild))) {
	case "", "off", "false", "0":
		return false, nil
	case "on", "true", "1":
		return true, nil
	}
	return false, fmt.Errorf("invalid %s", envRebuild)
}

/*
================
rebuildEarlyCharacters
================
*/
func rebuildEarlyCharacters(s *store.Store, division string, data *enterworld.TextdataCatalogs) (map[int64]store.RebuildReceipt, error) {
	enabled, err := betaRebuildPolicy()
	if err != nil || !enabled {
		return nil, err
	}
	wide, err := progression.BetaMasteryFromEnv()
	if err != nil || wide != 0 {
		return nil, fmt.Errorf("rebuild requires native mastery budget")
	}
	early, err := enterworld.BetaMasteryEarlyFromEnv()
	if err != nil || early {
		return nil, fmt.Errorf("rebuild conflicts with early mastery exception")
	}
	ref, ok := data.Items.ItemRefByCodename(commerce.StatResetScrollItem)
	if !ok || ref == nil || ref.RefObjID == 0 {
		return nil, fmt.Errorf("stat reset reference unavailable")
	}
	cfg := store.LegacyRebuild{Division: division,
		Plan: func(c *domain.Character) (*domain.Character, error) {
			return progression.LegacyBuild(c, data.Skills, data.Levels)
		},
		Grant: func(c *domain.Character) bool { return giveRebuildScroll(c, ref) },
	}
	report, err := s.RebuildLegacyBuilds(cfg)
	if err != nil {
		return nil, err
	}
	log.Infof("mastery rebuild: rebuilt=%d statScroll=%d pendingSpace=%d", report.Rebuilt, report.Granted, report.Waiting)
	return report.Receipts, nil
}

// Full inventory leaves the gift pending for the next boot. Never replace
// anything in the bag or add value to a tradable stack.
/*
================
giveRebuildScroll
================
*/
func giveRebuildScroll(c *domain.Character, ref *enterworld.ItemRef) bool {
	var occupied [domain.MaxInventorySize]bool
	for _, row := range c.MissionInventory {
		if row.Slot < 0 || row.Slot >= int64(len(occupied)) {
			return false
		}
		occupied[row.Slot] = true
	}
	for slot := inventory.EquipmentSlotEnd; slot < c.InventoryCapacity(); slot++ {
		if occupied[slot] {
			continue
		}
		gift := domain.InventoryRow{Slot: int64(slot), RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags(), StackCount: 1, CharacterBound: true}
		c.MissionInventory = append(c.MissionInventory, gift)
		return true
	}
	return false
}
