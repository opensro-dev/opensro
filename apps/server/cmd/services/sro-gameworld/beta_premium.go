/*
===========================================================================

beta_premium.go - resolve the four-week pass from this shard's catalogue

===========================================================================
*/
package main

import (
	"fmt"
	"os"
	"strings"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/enterworld"
)

const envBetaPremiumBridge = "SRO_BETA_PREMIUM_BRIDGE"

func betaPremiumBridgeEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(envBetaPremiumBridge))) {
	case "on", "true", "1":
		return true
	}
	return false
}

/*
================
grantBetaPremium
================
*/
func grantBetaPremium(s *store.Store, accounts []string, data *enterworld.TextdataCatalogs) error {
	if !betaPremiumBridgeEnabled() {
		return nil
	}
	ref, ok := data.Items.ItemRefByCodename(store.BetaPremiumPlus)
	if !ok || ref == nil || ref.Codename != store.BetaPremiumPlus {
		return fmt.Errorf("missing %s", store.BetaPremiumPlus)
	}
	result, err := s.GrantBetaPremium(accounts, ref.RefObjID, ref.TypeFlags())
	if err != nil {
		return err
	}
	log.Infof("beta Premium Plus: granted=%d full=%d alreadyApplied=%t", result.Granted, result.Full, result.AlreadyApplied)
	return nil
}
