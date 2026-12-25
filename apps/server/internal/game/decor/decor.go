/*
===========================================================================

decor.go - how a shard's own program decorates its characters

Port-only, custom (SRO_DECOR_URL, off by default): the original has no such
thing. Unset, nothing here runs and no address is contacted.

The answer (game/accountfeed) is a JSON array of every account that has
something now,

	[{"account_id": "abc", "decor": {"lead": {"text": "Hello", "color": 255}}}]

An account that is not listed has nothing. The GameWorld does not read what a
decoration says; it only bounds its size and passes it to the clients, which
know the format (docs/features/SHARD_DECOR.md). The pictures it names come
from the address in SRO_DECOR_BOOK, never from this repository. A decoration
is looks only, and why an account has it is the program's business.

A short outage undresses nobody: the last good answer stays.

===========================================================================
*/
package decor

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"sync"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/accountfeed"
	"opensro.online/server/internal/game/storecall"
)

const (
	// EnvURL is the program's address; empty is off.
	EnvURL = "SRO_DECOR_URL"
	// EnvBook is where the clients find the pictures' book; empty leaves
	// the decorations that are words.
	EnvBook = "SRO_DECOR_BOOK"

	// maxDecorBytes bounds one account's decoration, as compact JSON.
	maxDecorBytes = 768
	objectStart   = '{'
)

/*
================
Book

Who wears what, as last heard, and the roster each session last received
(Push). The poll writes it; the tick reads it.
================
*/
type Book struct {
	feed *accountfeed.Feed
	// pictures is EnvBook, told to every client.
	pictures string

	mu     sync.Mutex
	worn   map[string][]byte
	roster roster
}

/*
================
FromEnv

The book of the program the environment names; nil when none is.
================
*/
func FromEnv() (*Book, error) {
	feed, err := accountfeed.FromEnv(EnvURL)
	if feed == nil || err != nil {
		return nil, err
	}
	pictures, err := storecall.PublicAddress(EnvBook)
	if err != nil {
		return nil, err
	}
	return New(feed, pictures)
}

/*
================
New
================
*/
func New(feed *accountfeed.Feed, pictures string) (*Book, error) {
	if len(pictures) > maxBookBytes {
		return nil, fmt.Errorf("%s is over %d bytes", EnvBook, maxBookBytes)
	}
	return &Book{feed: feed, pictures: pictures, worn: map[string][]byte{}}, nil
}

/*
================
Book.Run
================
*/
func (b *Book) Run(ctx context.Context) {
	b.feed.Run(ctx, b.read)
}

/*
================
Book.read

Takes an answer over.
================
*/
func (b *Book) read(answer []byte) error {
	worn, err := parse(answer)
	if err != nil {
		return err
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	b.worn = worn
	return nil
}

/*
================
parse

An account without a decoration has nothing to show. One that is no object, or
too long, is dropped and logged; the other accounts keep theirs.
================
*/
func parse(body []byte) (map[string][]byte, error) {
	var rows []struct {
		AccountID string          `json:"account_id"`
		Decor     json.RawMessage `json:"decor"`
	}
	if err := json.Unmarshal(body, &rows); err != nil {
		return nil, fmt.Errorf("decor: %w", err)
	}
	worn := make(map[string][]byte, len(rows))
	for _, row := range rows {
		if row.AccountID == "" {
			return nil, fmt.Errorf("decor: a row names no account")
		}
		if len(row.Decor) == 0 {
			continue
		}
		var compact bytes.Buffer
		if err := json.Compact(&compact, row.Decor); err != nil {
			return nil, fmt.Errorf("decor: %w", err)
		}
		if compact.Bytes()[0] != objectStart || compact.Len() > maxDecorBytes {
			log.WithField("account", row.AccountID).Warn("decor: the decoration cannot be shown")
			continue
		}
		worn[row.AccountID] = compact.Bytes()
	}
	return worn, nil
}
