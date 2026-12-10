/*
===========================================================================

session_account.go - the account a session was admitted for

A game lane that keys its state by account (the beta silk presence
report, action/betasilk_presence.go) reads it here; admission records it
before attach (hub.go), and a session attached without one (in-process
use) has none.

===========================================================================
*/
package transport

/*
================
Account

The admitted account, or "" before admission.
================
*/
func (s *Session) Account() string {
	if account := s.account.Load(); account != nil {
		return *account
	}
	return ""
}
