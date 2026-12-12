/*
===========================================================================

malllimit.go - account limits on earned Silk goods

===========================================================================
*/
package domain

import "fmt"

// Key is the delivered item, independent of package, tab and buyer.
type MallLimit struct {
	Key  string
	Days uint8
}

type MallWait struct{ Minutes int64 }

/*
================
Error
================
*/
func (w MallWait) Error() string {
	return fmt.Sprintf("Account purchase limit reached. Try again in %d min.", w.Minutes)
}
