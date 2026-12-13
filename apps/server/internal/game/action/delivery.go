// Match paid cargo to the original trader. Bonuses never enter the party split, tax or job pool.
package action

import (
	"fmt"
	"math"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/inventory"
	"os"
	"strings"
)

const EnvTradeDelivery = "SRO_TRADE_DELIVERY"

// TradeDeliveryFromEnv requires an explicit opt-in and the trade pricing rules.
func TradeDeliveryFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvTradeDelivery))) {
	case "on", "true", "1":
		return TradeTiersFromEnv()
	}
	return false
}

type deliveryWallet interface {
	CreditDeliveryInDoor(*domain.Character, domain.DeliveryResult) bool
}

func (s *commerceSettlement) deliveryKey(ref uint32, owner string) string {
	_, enabled := s.rt.HonorWallet.(deliveryWallet)
	if !s.rt.TradeDelivery || !enabled || !s.rt.TradeTiers || owner == "" || owner != s.c.Job.Alias || jobWarMarked(owner) || enterworld.DressedJob(s.c) != domain.JobTrader {
		return ""
	}
	return fmt.Sprintf("%d/%d", s.c.ID, ref)
}
func (s *commerceSettlement) recordCargo(content commerce.Content, cost uint64) {
	id := content.Ref.RefObjID
	key := s.deliveryKey(id, content.TradeOwner)
	town := tradeTownOf(s.npc.Codename)
	if key == "" || town == townNone || town != s.rt.tradeOrigins[id] {
		return
	}
	var held uint64
	for _, row := range s.before {
		if row.RefObjID == id && row.TradeOwner == content.TradeOwner {
			held += uint64(row.Quantity)
		}
	}
	units := uint64(s.q.Quantity) * uint64(max(content.Data, 1))
	s.settledPool.BuyCargo(s.c.AccountID, key, units, cost, held)
}
func (s *commerceSettlement) rewardDelivery(item inventory.Item, profit int64) bool {
	key := s.deliveryKey(item.RefObjID, item.TradeOwner)
	if key == "" {
		return true
	}
	from, to := s.rt.tradeOrigins[item.RefObjID], tradeTownOf(s.npc.Codename)
	credit := s.credit
	if profit <= 0 || from == townNone || to == townNone || from == to {
		credit = 0
	}
	s.delivery = s.settledPool.SellCargo(s.c.AccountID, key, uint64(item.Quantity), credit, s.rt.Now())
	if s.delivery.Bonus > math.MaxInt64-s.credit {
		return false
	}
	s.credit += s.delivery.Bonus
	return true
}
func (s *commerceSettlement) commitDeliveryHonor() bool {
	if s.delivery.Honor == 0 {
		return true
	}
	w, ok := s.rt.HonorWallet.(deliveryWallet)
	return ok && w.CreditDeliveryInDoor(s.c, s.delivery)
}
func (s *commerceSettlement) deliveryNotice() string {
	return honor.DeliveryNotice(s.delivery, s.availableHonor+s.delivery.Honor)
}
