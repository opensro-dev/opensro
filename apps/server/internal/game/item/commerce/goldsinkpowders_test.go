/*
===========================================================================

goldsinkpowders_test.go - every Lucky Powder offer follows the hour

===========================================================================
*/
package commerce

import "testing"

/*
================
TestLuckyPowdersFollowTheGoldSinkHour

With the hour set, every gold offer of the degree 9 powder, Hotan's
native ones and the added grocers' alike, costs 0.025 hours; with the
hour 0 nothing moves.
================
*/
func TestLuckyPowdersFollowTheGoldSinkHour(t *testing.T) {
	const a09 = "ITEM_ETC_ARCHEMY_REINFORCE_PROB_UP_A_09"
	const want = goldSinkTestHour / 40
	c, refs := shippedCatalog(t)
	goods, _ := ParseExtraGoods("on")
	if err := c.AddExtraGoods(goods, refs); err != nil {
		t.Fatal(err)
	}
	if c.PriceLuckyPowders(0) != 0 {
		t.Fatal("hour 0 repriced an offer")
	}
	priced := c.PriceLuckyPowders(goldSinkTestHour)
	seen := 0
	for _, offers := range c.Tabs {
		for _, offer := range offers {
			if offer.Ref == nil || offer.Ref.Codename != a09 {
				continue
			}
			seen++
			if offer.Price != want {
				t.Fatalf("A_09 offer at %d gold, want %d", offer.Price, want)
			}
		}
	}
	// Hotan's native offer plus every grocer's added one.
	if seen < 2 || priced < seen {
		t.Fatalf("priced %d of %d A_09 offers", priced, seen)
	}
}
