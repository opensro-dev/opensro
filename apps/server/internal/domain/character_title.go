/*
===========================================================================

character_title.go - the worn and owned title facts on the character record

The worn id shipped with the first title slice (#3502): a scalar the
name line and the peer title frame resolve through the server title
table. The owned list rides beside it behind a pointer (store schema
69): the choose carrier accepts only owned ids, the window snapshot
lists them in grant order with the grant instant the later client's
use-time column carries, and the pointer keeps the record shell one
word wide so the combat copies that clone the shell per pulse do not
pay a slice header for a list they never read. Grants enter through
GrantTitle only; the achievement rewards that call it natively are a
later slice, so the list stays empty until a source lands.

===========================================================================
*/
package domain

/*
================
OwnedTitle

One owned title: the table id and the grant instant
(milliseconds since the epoch, zero when the grant source does not
carry one). Order in OwnedTitleRows is grant order.
================
*/
type OwnedTitle struct {
	ID          uint32 `json:"id"`
	GrantedAtMs int64  `json:"grantedAtMs,omitempty"`
}

/*
================
OwnedTitleRows

The owned titles in grant order. A named slice so the record can hold
it behind one pointer (see the file banner).
================
*/
type OwnedTitleRows []OwnedTitle

/*
================
TitleState

TitleID is the worn title from the server-owned title table, or zero
for no title. OwnedTitles is nil until the first grant lands.
================
*/
type TitleState struct {
	TitleID     uint32          `json:"titleId,omitempty"`
	OwnedTitles *OwnedTitleRows `json:"ownedTitles,omitempty"`
}

/*
================
OwnedRows

The owned titles in grant order, nil while none are owned.
================
*/
func (state TitleState) OwnedRows() OwnedTitleRows {
	if state.OwnedTitles == nil {
		return nil
	}
	return *state.OwnedTitles
}

/*
================
OwnsTitle

Whether the character owns the given title id.
================
*/
func (state TitleState) OwnsTitle(id uint32) bool {
	if state.OwnedTitles == nil {
		return false
	}
	for _, owned := range *state.OwnedTitles {
		if owned.ID == id {
			return true
		}
	}
	return false
}

/*
================
GrantTitle

Own the title from now on: true when this call granted it, false
when the character already owned it (the original grant instant
stands). Callers gate the id on the title table first; this only
records ownership.
================
*/
func (state *TitleState) GrantTitle(id uint32, nowMs int64) bool {
	if state.OwnsTitle(id) {
		return false
	}
	if state.OwnedTitles == nil {
		rows := OwnedTitleRows{}
		state.OwnedTitles = &rows
	}
	*state.OwnedTitles = append(*state.OwnedTitles, OwnedTitle{ID: id, GrantedAtMs: nowMs})
	return true
}
