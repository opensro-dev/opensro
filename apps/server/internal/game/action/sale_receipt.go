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
contestRequirement
================
*/
func contestRequirement(run *honorRun, job uint8) string {
	switch {
	case run.paid:
		return "Contest already counted this run."
	case job == domain.JobThief && (!run.validTheft || !strings.HasPrefix(run.victim, "account:")):
		return "Contest requires cargo stolen from a verified player."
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
