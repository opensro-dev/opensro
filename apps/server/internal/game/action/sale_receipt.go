/*
===========================================================================

sale_receipt.go - port-only private breakdown of a committed caravan sale

===========================================================================
*/
package action

import (
	"fmt"
	"strings"

	"opensro.online/server/internal/domain"
)

type saleReceipt struct {
	rank   int
	wallet int64
	reason string
}

/*
================
theftRival

The same eligibility drives both the F10 receipt and the ledger.
Unresolved aliases and unverified hires never grant a wallet bonus.
================
*/
func (run *honorRun) theftRival() string {
	if !run.validTheft {
		return ""
	}
	if account, ok := strings.CutPrefix(run.victim, "account:"); ok {
		return account
	}
	if strings.HasPrefix(run.victim, honorAgentPrefix) && run.cargoOwner != "" {
		return run.victim
	}
	return ""
}

/*
================
contestRequirement
================
*/
func contestRequirement(run *honorRun, job uint8) string {
	switch {
	case run.paid:
		return "Contest already counted this run."
	case job == domain.JobThief && run.theftRival() == "":
		return "Capture the goods yourself from a verified player or AI trader."
	case run.salePoints < contestedSalePoints:
		return fmt.Sprintf("Contest progress %d/%d sale points.", run.salePoints, contestedSalePoints)
	case job == domain.JobTrader && (run.damage < contestedDamage || run.opponent == ""):
		return fmt.Sprintf("Contest needs %d damage from a player thief.", contestedDamage)
	}
	return ""
}

/*
================
notice

Delivery bonuses have their own notice. Keep the two payouts separate.
================
*/
func (r saleReceipt) notice(gold, experience int64) string {
	text := fmt.Sprintf("Sale +%d gold, +%d Job EXP, +%d Job Honor, +%d contest Honor (F10).", gold, experience, r.rank, r.wallet)
	if r.reason != "" {
		return text + " " + r.reason
	}
	return text
}
