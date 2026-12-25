/*
===========================================================================

freegoods.go - the accounts that may take goods of the mall for nothing

Port-only, custom (SRO_FREE_GOODS_URL, off by default). Unset, nothing here
runs and no address is contacted. The answer (game/accountfeed) is a JSON array
of account ids:

	["abc", "def"]

Each of them may take every good sold for Silk alone once for nothing
(action/itemmall_free.go). Why an account is listed is the program's business.

===========================================================================
*/
package freegoods

import (
	"context"
	"encoding/json"
	"fmt"
	"sync"

	"opensro.online/server/internal/game/accountfeed"
)

// EnvURL is the program's address; empty is off.
const EnvURL = "SRO_FREE_GOODS_URL"

/*
================
List

The accounts, as last heard. The poll writes it; the mall reads it.
================
*/
type List struct {
	feed *accountfeed.Feed
	// Changed, when set, hears of every account that came or went.
	Changed func(accountID string)

	mu       sync.Mutex
	accounts map[string]bool
}

/*
================
FromEnv

The list the environment names; nil when none is.
================
*/
func FromEnv() (*List, error) {
	feed, err := accountfeed.FromEnv(EnvURL)
	if feed == nil || err != nil {
		return nil, err
	}
	return &List{feed: feed}, nil
}

/*
================
List.Run
================
*/
func (l *List) Run(ctx context.Context) {
	l.feed.Run(ctx, l.read)
}

/*
================
List.Has
================
*/
func (l *List) Has(accountID string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.accounts[accountID]
}

/*
================
List.read

Takes an answer over. Changed runs after the lock is gone: it asks Has.
================
*/
func (l *List) read(answer []byte) error {
	var ids []string
	if err := json.Unmarshal(answer, &ids); err != nil {
		return fmt.Errorf("free goods: %w", err)
	}
	if ids == nil {
		return fmt.Errorf("free goods: the answer is no list")
	}
	next := make(map[string]bool, len(ids))
	for _, id := range ids {
		if id == "" {
			return fmt.Errorf("free goods: an empty account id")
		}
		next[id] = true
	}
	for _, id := range l.replace(next) {
		if l.Changed != nil {
			l.Changed(id)
		}
	}
	return nil
}

/*
================
List.replace

Returns the accounts on only one of the two lists.
================
*/
func (l *List) replace(next map[string]bool) []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	last := l.accounts
	l.accounts = next
	return append(missing(last, next), missing(next, last)...)
}

/*
================
missing

The accounts of one list that the other does not name.
================
*/
func missing(from, in map[string]bool) []string {
	var ids []string
	for id := range from {
		if !in[id] {
			ids = append(ids, id)
		}
	}
	return ids
}
