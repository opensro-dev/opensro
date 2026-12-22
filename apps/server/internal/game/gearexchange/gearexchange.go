/*
===========================================================================

gearexchange.go - the clothing and jewelry exchange: its switch and its price

Port-only, custom (SRO_GEAR_EXCHANGE). A town's protector trader turns a
piece of clothing or jewelry made for another race or sex into the same
piece for the character that carries it, for gold.

The fee follows the gold players hold. The economy service reads the
shard's gold on every snapshot (platform/economy, six hours apart by
default); the fee is a share of what the middle active account holds, held
between a floor and a ceiling. The median is used, not the mean, so one
hoard cannot move everybody's price. Until enough accounts are active, or
with the snapshots off, a fixed base stands in; before the first snapshot
the traders offer nothing (action/gearexchange.go). A Moon piece costs two
times the Star fee and a Sun piece four times; a piece without a seal costs
a part of it, and jewelry can be priced apart from clothing.

This package owns the switch, the pricing setting and the arithmetic;
action/gearexchange.go owns the talk and the swap.

===========================================================================
*/
package gearexchange

import (
	"fmt"
	"math"
	"math/bits"
	"strconv"
	"strings"
)

const (
	// Env is the switch; absent and unknown values leave the trader native.
	Env = "SRO_GEAR_EXCHANGE"
	// EnvPrice overrides parts of DefaultPricing: comma-separated
	// key=number pairs (base, share, min, max, accounts, normal, jewelry).
	EnvPrice = "SRO_GEAR_EXCHANGE_PRICE"

	// Service is the talk row's service codename.
	Service = "GEAR_EXCHANGE"
	// npcPrefix and npcSuffix frame the codename of every town's protector trader
	// (NPC_CH_ARMOR, NPC_WC_ARMOR, NPC_KT_ARMOR, NPC_EU_ARMOR, NPC_CA_ARMOR).
	npcPrefix = "NPC_"
	npcSuffix = "_ARMOR"
)

const (
	// ReferenceLevel is the item level that pays the whole Star fee: the
	// first degree 11 piece. Lower levels pay in proportion to what a
	// monster of their level drops.
	ReferenceLevel = 101

	// maxPercent is a whole: the bound of every percentage.
	maxPercent = 100
	// feeStep is what a fee rounds down to, so the trader names a round sum.
	feeStep = 1000
	// maxStarFee keeps four times the Star fee inside the 32 bits every
	// other price on the shard fits.
	maxStarFee = math.MaxUint32 / sunFactor

	starFactor = 1
	moonFactor = 2
	sunFactor  = 4

	// TierNormal is a Piece without a seal.
	TierNormal = -1
)

// tierFactors multiplies the Star fee by seal tier (enterworld.SealStar,
// SealMoon, SealSun).
var tierFactors = [...]uint64{starFactor, moonFactor, sunFactor}

/*
================
Pricing

The Star fee of a ReferenceLevel piece: Base gold until Accounts accounts
are active, then SharePercent of the median active account's gold, never
under Min nor over Max. A piece without a seal pays NormalPercent of the
Star fee, and jewelry JewelryPercent of what clothing of its seal pays.
================
*/
type Pricing struct {
	Base         uint64
	SharePercent uint64
	Min          uint64
	Max          uint64
	Accounts     uint64

	NormalPercent  uint64
	JewelryPercent uint64
}

// DefaultPricing is the price while EnvPrice is unset.
var DefaultPricing = Pricing{Base: 20_000_000, SharePercent: 10, Min: 5_000_000, Max: 1_000_000_000, Accounts: 20,
	NormalPercent: 50, JewelryPercent: 100}

/*
================
Holdings

What the newest economy snapshot says active accounts hold: how many there
are and the gold of the middle one, warehouse included. The zero value is
"the snapshots are off": it pays the base.
================
*/
type Holdings struct {
	Accounts   int
	MedianGold int64
}

/*
================
Enabled
================
*/
func Enabled(value string) bool {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "1", "true", "on":
		return true
	}
	return false
}

/*
================
OffersAt

Whether the exchange is a row of this NPC: a town's protector trader.
================
*/
func OffersAt(npc string) bool {
	town, ok := strings.CutPrefix(npc, npcPrefix)
	if !ok {
		return false
	}
	town, ok = strings.CutSuffix(town, npcSuffix)
	return ok && town != "" && !strings.Contains(town, "_")
}

/*
================
ParsePricing

DefaultPricing with the named parts replaced. An unknown name, a repeated
one, a number out of range or a floor above the ceiling is an error that
names the setting, so a typo stops the boot instead of setting a price.
================
*/
func ParsePricing(text string) (Pricing, error) {
	pricing := DefaultPricing
	if strings.TrimSpace(text) == "" {
		return pricing, nil
	}
	fields := map[string]*uint64{"base": &pricing.Base, "share": &pricing.SharePercent,
		"min": &pricing.Min, "max": &pricing.Max, "accounts": &pricing.Accounts,
		"normal": &pricing.NormalPercent, "jewelry": &pricing.JewelryPercent}
	for _, part := range strings.Split(text, ",") {
		name, raw, _ := strings.Cut(part, "=")
		name = strings.ToLower(strings.TrimSpace(name))
		field := fields[name]
		value, err := strconv.ParseUint(strings.TrimSpace(raw), 10, 32)
		if field == nil || err != nil {
			return Pricing{}, fmt.Errorf("%s=%q: %q is not one of base, share, min, max, accounts, normal or jewelry, each given once with a whole number", EnvPrice, text, part)
		}
		*field = value
		delete(fields, name)
	}
	for _, percent := range []uint64{pricing.SharePercent, pricing.NormalPercent, pricing.JewelryPercent} {
		if percent < 1 || percent > maxPercent {
			return Pricing{}, fmt.Errorf("%s=%q: share, normal and jewelry are percentages from 1 to %d", EnvPrice, text, maxPercent)
		}
	}
	if pricing.Accounts < 1 ||
		pricing.Min < feeStep || pricing.Max < pricing.Min || pricing.Max > maxStarFee ||
		pricing.Base < feeStep || pricing.Base > maxStarFee {
		return Pricing{}, fmt.Errorf("%s=%q: want accounts at least 1, and %d <= min <= max and base, all at most %d",
			EnvPrice, text, feeStep, uint64(maxStarFee))
	}
	return pricing, nil
}

/*
================
Pricing.StarFee

The current Star fee of a ReferenceLevel piece.
================
*/
func (p Pricing) StarFee(held Holdings) uint64 {
	if held.Accounts < 0 || uint64(held.Accounts) < p.Accounts {
		return p.Base
	}
	median := uint64(max(held.MedianGold, 0))
	// Divide first: the lost remainder is under one percent-step of gold.
	return min(max(median/maxPercent*p.SharePercent, p.Min), p.Max)
}

/*
================
Weight

An item level's part of the Star fee: what a monster of that level drops
over what one of ReferenceLevel does.
================
*/
type Weight struct {
	Gold      uint64
	Reference uint64
}

/*
================
Piece

What a fee depends on: the seal tier (TierNormal without one), whether it is
jewelry, and its level's weight.
================
*/
type Piece struct {
	Tier    int
	Jewelry bool
	Weight  Weight
}

/*
================
Pricing.Fee

The fee of one piece, rounded down to feeStep and never free. False for a
tier or weight that names no price.
================
*/
func (p Pricing) Fee(held Holdings, piece Piece) (uint64, bool) {
	weight := piece.Weight
	if piece.Tier < TierNormal || piece.Tier >= len(tierFactors) || weight.Gold == 0 || weight.Reference == 0 {
		return 0, false
	}
	full := p.StarFee(held)
	if piece.Tier == TierNormal {
		full = full * p.NormalPercent / maxPercent
	} else {
		full *= tierFactors[piece.Tier]
	}
	if piece.Jewelry {
		full = full * p.JewelryPercent / maxPercent
	}
	// A piece above ReferenceLevel pays the whole fee, no more.
	high, low := bits.Mul64(full, min(weight.Gold, weight.Reference))
	if high != 0 {
		return 0, false
	}
	fee := low / weight.Reference
	return max(fee-fee%feeStep, feeStep), true
}
