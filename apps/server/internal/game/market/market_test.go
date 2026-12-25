/*
===========================================================================

market_test.go - the market flag and the expiry pass

===========================================================================
*/
package market

import (
	"errors"
	"testing"

	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/domain"
)

type fakeStore struct {
	limits       []int
	err          error
	orphanLimits []int
}

func (f *fakeStore) ExpireMarketListings(limit int) (int, error) {
	f.limits = append(f.limits, limit)
	return 3, f.err
}

func (f *fakeStore) SettleOrphanedMarketProceeds(limit int) (int, error) {
	f.orphanLimits = append(f.orphanLimits, limit)
	return 0, f.err
}

/*
================
TestFromEnvIsOffByDefault
================
*/
func TestFromEnvIsOffByDefault(t *testing.T) {
	for value, want := range map[string]bool{"": false, "off": false, "on": true, "1": true, "TRUE": true, "yes": false} {
		t.Setenv(EnvConsignment, value)
		if got := FromEnv(); got != want {
			t.Errorf("%s=%q: FromEnv() = %v, want %v", EnvConsignment, value, got, want)
		}
	}
}

/*
================
TestRulesAreTheOwnersNumbers
================
*/
func TestRulesAreTheOwnersNumbers(t *testing.T) {
	rules := Rules()
	if rules.FeePercent != 1 || rules.DurationMs != 7*24*60*60*1000 || rules.OpenCap != 20 || rules.OfferCap != OpenOfferCap {
		t.Fatalf("rules = %+v", rules)
	}
	if fee := rules.MarketFee(1000); fee != 10 {
		t.Fatalf("fee on 1000 = %d, want 10", fee)
	}
	if fee := rules.MarketFee(99); fee != 0 {
		t.Fatalf("fee on 99 = %d, want 0", fee)
	}
}

/*
================
TestExpireBoundsEachPass
================
*/
func TestExpireBoundsEachPass(t *testing.T) {
	store := &fakeStore{}
	if returned := Expire(store); returned != 3 || len(store.limits) != 1 || store.limits[0] != ExpiryBatch {
		t.Fatalf("expire = %d, limits %v", returned, store.limits)
	}
	if len(store.orphanLimits) != 1 || store.orphanLimits[0] != ExpiryBatch {
		t.Fatalf("the pass did not settle orphaned proceeds: %v", store.orphanLimits)
	}
	store.err = errors.New("disk")
	Expire(store)
}

/*
================
TestGoldOnly

Off by default. On, the rules, the account page and the search leave Silk
out.
================
*/
func TestGoldOnly(t *testing.T) {
	store := &fakeServiceStore{open: []domain.MarketListing{
		{ID: 1, Currency: domain.MarketGold, Price: 1}, {ID: 2, Currency: domain.MarketSilk, Price: 1}}}
	for value, shown := range map[string]int{"": 2, "off": 2, "on": 1} {
		t.Setenv(EnvGoldOnly, value)
		page, err := testService(store).Search(publicstats.MarketSearch{Sort: publicstats.MarketSortNewest, Page: 1})
		if err != nil || page.Total != shown {
			t.Errorf("%q: %d listings, %v; want %d", value, page.Total, err, shown)
		}
		if goldOnly := shown == 1; Rules().GoldOnly != goldOnly || rulesView().GoldOnly != goldOnly {
			t.Errorf("%q: rules %+v", value, Rules())
		}
	}
}
