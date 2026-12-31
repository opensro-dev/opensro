/*
===========================================================================

malllimit.go - character limits on timed Silk goods

===========================================================================
*/
package domain

import "fmt"

// BasicPickupScroll is the only timed item payable with regular Silk.
const BasicPickupScroll = "ITEM_COS_P_MYOWON_SCROLL"

// Key is the delivered item, independent of package and tab.
type MallLimit struct {
	Key  string
	Days uint8
}

/*
================
MallRenewalKey

IDs are stable across renames and unique within a division. Old account
receipts only named the product, so they cannot identify the buyer and
must not reserve any character's first interval.
================
*/
func MallRenewalKey(division string, id int64, code string) string {
	return fmt.Sprintf("%q/%d/%s", division, id, code)
}

type MallWait struct{ Minutes int64 }

/*
================
Error
================
*/
func (w MallWait) Error() string {
	return fmt.Sprintf("Character purchase limit reached. Try again in %d min.", w.Minutes)
}
