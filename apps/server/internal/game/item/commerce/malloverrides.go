/*
===========================================================================

malloverrides.go - an operator's own Item Mall prices, from a file

Port-only, custom (SRO_MALL_OVERRIDES, off by default). A shard can sell
another selection than the built mall without a change here. The file is
JSON, one entry per package code, each with exactly one instruction:

	{"offers": {
		"PACKAGE_ITEM_A": {"silk": 100},
		"PACKAGE_ITEM_B": {"gold": 1000000},
		"PACKAGE_ITEM_C": {"remove": true},
		"PACKAGE_ITEM_D": {"alsoSilk": 100}
	}}

alsoSilk leaves the package's own listing as it is, an Honor good's price
and daily cap included, and lists it a second time for silk. Beside gold,
the own listing gets the gold price.

honor stands beside gold, and prices a good in both:

	"PACKAGE_ITEM_E": {"gold": 2000000, "honor": 1, "alsoSilk": 50}

Only a package of one item without a daily cap takes it: the caps count a
good's uses by the Honor Shop's own prices (mallhonor.go).

A package the file does not name keeps what the other switches made of it.
The file names one price, so a package listed twice (mallsilkpets.go)
keeps its first listing at that price.

What a package binds like follows how it is paid, as elsewhere: gold binds
it to its buyer; silk binds an earned good to the account, so that free
silk never becomes a pet sold for gold, and leaves any other good to the
silk rule. Buying for gold needs SRO_ACTIVITY_HONOR, whose purchase door
it shares.

A file that cannot be read exactly refuses the start: a wrong price is
worse than a late one. A code the mall does not hold is only reported, so
turning off a switch that lists goods does not stop the shard.

===========================================================================
*/
package commerce

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"hash/fnv"
	"io"
	"os"
	"slices"
	"strings"
)

// EnvMallOverrides is the path of the file; empty is off.
const EnvMallOverrides = "SRO_MALL_OVERRIDES"

const (
	// overrideIdentityMask is the part of a package's identity its price
	// decides. The bits above it are the other switches' masks.
	overrideIdentityMask uint32 = 1<<26 - 1
	// currencySilk is the package's silk payment bit.
	currencySilk uint8 = 2
	// currencyBonusSilk is its Bonus Silk payment bit.
	currencyBonusSilk uint8 = 4
)

/*
================
MallOverride

One package's instruction: remove it, or price it in one of silk and gold,
the gold with honor on top if honor is named.
bonusSilk prices it in Bonus Silk, alone or beside the other price; a good
with two prices is listed twice, and its buyer picks. alsoSilk gives a
second listing in silk to a package that keeps its price, or that honor
and gold price.
================
*/
type MallOverride struct {
	Remove    bool   `json:"remove"`
	Silk      uint32 `json:"silk"`
	Gold      uint32 `json:"gold"`
	BonusSilk uint32 `json:"bonusSilk"`
	AlsoSilk  uint32 `json:"alsoSilk"`
	Honor     uint32 `json:"honor"`
}

// MallOverrides are the instructions by package code; nil changes nothing.
type MallOverrides map[string]MallOverride

/*
================
MallOverridesFromEnv
================
*/
func MallOverridesFromEnv() (MallOverrides, error) {
	path := strings.TrimSpace(os.Getenv(EnvMallOverrides))
	if path == "" {
		return nil, nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", EnvMallOverrides, err)
	}
	overrides, err := ParseMallOverrides(data)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", EnvMallOverrides, err)
	}
	return overrides, nil
}

/*
================
ParseMallOverrides
================
*/
func ParseMallOverrides(data []byte) (MallOverrides, error) {
	var file struct {
		Offers MallOverrides `json:"offers"`
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&file); err != nil {
		return nil, err
	}
	if _, err := decoder.Token(); !errors.Is(err, io.EOF) {
		return nil, fmt.Errorf("text after the document")
	}
	if len(file.Offers) == 0 {
		return nil, fmt.Errorf("no offers")
	}
	for code, o := range file.Offers {
		if !o.valid() {
			return nil, fmt.Errorf("%s: want one of remove, silk, gold and alsoSilk, or bonusSilk alone or beside silk or gold, or honor beside gold, with alsoSilk or without", code)
		}
	}
	return file.Offers, nil
}

/*
================
MallOverride.valid
================
*/
func (o MallOverride) valid() bool {
	if o.Honor > 0 || o.Gold > 0 && o.AlsoSilk > 0 {
		return o.Gold > 0 && !o.Remove && o.Silk == 0 && o.BonusSilk == 0
	}
	set := 0
	for _, given := range []bool{o.Remove, o.Silk > 0, o.Gold > 0, o.AlsoSilk > 0} {
		if given {
			set++
		}
	}
	if o.BonusSilk > 0 {
		return set == 0 || set == 1 && !o.Remove && o.AlsoSilk == 0
	}
	return set == 1
}

/*
================
MallCatalog.ApplyOverrides

Runs after every other pass. A removed offer's slot stays unused, so every
other good keeps its mall address, and a second listing goes behind its
tab's last. Returns how many packages changed, and
the codes that changed nothing: unknown to this mall, an earned bundle
priced in silk or a good honor cannot price (repriced), or a second price
on a full tab.
================
*/
func (c *MallCatalog) ApplyOverrides(overrides MallOverrides) (changed int, unused []string) {
	if len(overrides) == 0 {
		return 0, nil
	}
	done := make(map[string]bool, len(overrides))
	taken := make(map[uint32]bool, len(c.Offers))
	for _, offer := range c.Offers {
		taken[offer.PackageID] = true
	}
	next := newTabSlots(c.Offers)
	kept := make([]MallPackage, 0, len(c.Offers))
	for _, offer := range c.Offers {
		override, named := overrides[offer.Code]
		if !named {
			kept = append(kept, offer)
			continue
		}
		if override.Remove || done[offer.Code] {
			done[offer.Code] = true
			continue
		}
		priced, ok := offer, true
		if override.pricesFirst() {
			priced, ok = offer.repriced(override)
		}
		done[offer.Code] = ok
		if ok && override.pricesFirst() {
			priced.PackageID = pricedIdentity(priced, taken)
		}
		kept = append(kept, priced)
		if !ok || !override.twoPrices() {
			continue
		}
		second, free := offer.secondListing(override, next)
		done[offer.Code] = free
		if free {
			second.PackageID = pricedIdentity(second, taken)
			kept = append(kept, second)
		}
	}
	c.Offers = kept
	for code := range overrides {
		if done[code] {
			changed++
			continue
		}
		unused = append(unused, code)
	}
	slices.Sort(unused)
	return changed, unused
}

/*
================
MallOverrides.TakeBonusSilk

Whether any package is priced in Bonus Silk.
================
*/
func (o MallOverrides) TakeBonusSilk() bool {
	for _, override := range o {
		if override.BonusSilk > 0 {
			return true
		}
	}
	return false
}

/*
================
MallOverride.pricesFirst

Whether the package's own listing gets a new price; alsoSilk alone leaves it.
================
*/
func (o MallOverride) pricesFirst() bool {
	return o.AlsoSilk == 0 || o.Gold > 0
}

/*
================
MallOverride.twoPrices
================
*/
func (o MallOverride) twoPrices() bool {
	return o.AlsoSilk > 0 || o.BonusSilk > 0 && (o.Silk > 0 || o.Gold > 0)
}

/*
================
MallPackage.secondListing

The Bonus Silk or silk listing of a package with two prices; false on a
full tab, or for an earned bundle in silk (repriced).
================
*/
func (p MallPackage) secondListing(o MallOverride, next tabSlots) (MallPackage, bool) {
	p, priced := p.repriced(MallOverride{BonusSilk: o.BonusSilk, Silk: o.AlsoSilk})
	if !priced {
		return p, false
	}
	address, free := next.take(p.MallAddress)
	p.MallAddress = address
	return p, free
}

/*
================
pricedIdentity

A repriced package's identity: another one for every price, so that a
confirmation left open across a restart cannot buy at a price its player
never saw, and none another offer has, since the client's basket goes by it.
================
*/
func pricedIdentity(p MallPackage, taken map[uint32]bool) uint32 {
	sum := fnv.New32a()
	fmt.Fprintf(sum, "%s/%d/%d/%d", p.Code, p.Silk, p.GoldPrice, p.GiftSilk)
	if p.HonorPrice > 0 {
		fmt.Fprintf(sum, "/%d", p.HonorPrice)
	}
	flags, low := p.PackageID&^overrideIdentityMask, sum.Sum32()&overrideIdentityMask
	for low == 0 || taken[flags|low] {
		low = (low + 1) & overrideIdentityMask
	}
	taken[flags|low] = true
	return flags | low
}

/*
================
MallPackage.bonusPriced

The package, freed of its old terms, for Bonus Silk alone.
================
*/
func (p MallPackage) bonusPriced(price uint32) MallPackage {
	p.Silk, p.GoldPrice = 0, 0
	p.GiftSilk, p.CurrencyMask = price, currencyBonusSilk
	p.StyleBound, p.AccountBound, p.AccountSupply = false, false, false
	return p
}

/*
================
MallPackage.takesHonor

Whether honor from the file can price the package: one item, no daily cap.
================
*/
func (p MallPackage) takesHonor() bool {
	if len(p.Contents) != 1 || p.Contents[0].Ref == nil {
		return false
	}
	_, _, capped := HonorDailyCapFor(p.Contents[0].Ref.Codename)
	return !capped
}

/*
================
MallPackage.repriced

The package at the override's price alone. The terms of its old price go
with it: the wait of a timed offer, the second warehouse's honor, the
prestige mark. False leaves the package as it was.
================
*/
func (p MallPackage) repriced(o MallOverride) (MallPackage, bool) {
	earned := p.HonorPrice > 0 || p.GoldPrice > 0 || p.EarnedDays > 0 || p.AccountBound
	// The client reads an account-bound offer as one item.
	if o.Silk > 0 && earned && len(p.ItemIDs) != 1 {
		return p, false
	}
	if o.Honor > 0 && !p.takesHonor() {
		return p, false
	}
	p.Repriced = true
	p.HonorPrice, p.SecondHonor, p.Prestige, p.EarnedDays, p.StarterSilk = 0, 0, false, 0, false
	p.GiftSilk, p.AllowsPoints = 0, false
	if o.Gold > 0 {
		p.Silk, p.CurrencyMask, p.GoldPrice, p.HonorPrice = 0, 0, uint64(o.Gold), uint64(o.Honor)
		p.StyleBound, p.AccountBound = false, false
		p.AccountSupply = o.Honor == 0 && p.AccountSupplyEligible()
		return p, true
	}
	if o.Silk == 0 {
		return p.bonusPriced(o.BonusSilk), true
	}
	p.Silk, p.CurrencyMask, p.GoldPrice = o.Silk, currencySilk, 0
	p.AccountSupply, p.AccountBound = false, earned
	return p, true
}
