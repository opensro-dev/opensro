/*
===========================================================================

walletcredits_test.go - the feed's rules against a local server

===========================================================================
*/
package walletcredits

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	log "github.com/sirupsen/logrus"
	logtest "github.com/sirupsen/logrus/hooks/test"
	"opensro.online/server/internal/domain"
)

const testToken = "test-token"

/*
================
memoryStore

The store's contract in memory. failAt is an ID it cannot write; loads
counts the reads of the last ID.
================
*/
type memoryStore struct {
	last   int64
	paid   map[string]uint32
	failAt int64
	faults map[int64]string
	loads  int
}

func (m *memoryStore) LastWalletCredit() (int64, error) {
	m.loads++
	return m.last, nil
}

func (m *memoryStore) ApplyWalletCredit(c domain.WalletCredit) (domain.WalletCreditOutcome, domain.MallBalance, error) {
	if c.ID == m.failAt {
		return domain.WalletCreditKnown, domain.MallBalance{}, errors.New("disk full")
	}
	m.last = c.ID
	if c.Fault != "" {
		m.faults[c.ID] = c.Fault
		return domain.WalletCreditRefused, domain.MallBalance{}, nil
	}
	m.paid[c.AccountID] += c.Silk
	return domain.WalletCreditPaid, domain.MallBalance{Silk: m.paid[c.AccountID]}, nil
}

/*
================
feedAgainst

A feed over a local server that answers by the "after" it is asked for.
================
*/
func feedAgainst(t *testing.T, pages map[string]string) (*Feed, *memoryStore) {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		page, known := pages[r.URL.Query().Get(afterParam)]
		if !known || r.Header.Get("Authorization") != "Bearer "+testToken {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		fmt.Fprint(w, page)
	}))
	t.Cleanup(server.Close)
	store := &memoryStore{paid: map[string]uint32{}, faults: map[int64]string{}}
	feed, err := New(store, server.URL+"/credits", testToken)
	if err != nil {
		t.Fatal(err)
	}
	return feed, store
}

/*
================
TestPollReadsToTheEnd

Pages follow the last ID, unknown fields are ignored, each payment is told.
================
*/
func TestPollReadsToTheEnd(t *testing.T) {
	feed, store := feedAgainst(t, map[string]string{
		"0": `[{"id":3,"account_id":"a","silk":100,"note":"extra"},{"id":5,"account_id":"b","silk":7}]`,
		"5": `[{"id":6,"account_id":"a","silk":1}]`,
		"6": `[]`,
	})
	told := 0
	feed.Paid = func(domain.WalletCredit, domain.MallBalance) { told++ }
	n, err := feed.Poll(context.Background())
	if err != nil || n != 3 || told != 3 || store.paid["a"] != 101 || store.paid["b"] != 7 || store.last != 6 {
		t.Fatalf("%d new, %d told, %v: %+v", n, told, err, store)
	}
	if n, err := feed.Poll(context.Background()); n != 0 || err != nil {
		t.Fatalf("again: %d, %v", n, err)
	}
	if store.loads != 1 {
		t.Fatalf("idle polls read the store: %d", store.loads)
	}
}

/*
================
TestPollPaysAroundABadCredit

A credit that cannot be paid is handed on with its fault, and the one
behind it is paid. As much as a wallet holds is still payable.
================
*/
func TestPollPaysAroundABadCredit(t *testing.T) {
	for name, bad := range map[string]string{
		"zero silk":       `{"id":1,"account_id":"a","silk":0}`,
		"negative silk":   `{"id":1,"account_id":"a","silk":-5}`,
		"fraction":        `{"id":1,"account_id":"a","silk":1.5}`,
		"text":            `{"id":1,"account_id":"a","silk":"5"}`,
		"null":            `{"id":1,"account_id":"a","silk":null}`,
		"over the wallet": `{"id":1,"account_id":"a","silk":4294967296}`,
		"no account":      `{"id":1,"silk":5}`,
		"empty account":   `{"id":1,"account_id":"","silk":5}`,
		"number account":  `{"id":1,"account_id":42,"silk":5}`,
	} {
		t.Run(name, func(t *testing.T) {
			feed, store := feedAgainst(t, map[string]string{
				"0": `[` + bad + `,{"id":2,"account_id":"b","silk":4294967295}]`, "2": `[]`})
			n, err := feed.Poll(context.Background())
			if err != nil || n != 2 || store.faults[1] == "" || store.paid["a"] != 0 || store.paid["b"] != math.MaxUint32 {
				t.Fatalf("%d settled, %v: %+v", n, err, store)
			}
		})
	}
}

/*
================
TestPollPaysNothingFromAnotherFeed

Out of order, without silk or unreadable: good rows before it wait too.
================
*/
func TestPollPaysNothingFromAnotherFeed(t *testing.T) {
	good := `{"id":1,"account_id":"a","silk":5},`
	for name, page := range map[string]string{
		"no silk field": `[` + good + `{"id":2,"account_id":"a","cents":500}]`,
		"repeated id":   `[` + good + `{"id":1,"account_id":"a","silk":5}]`,
		"id zero":       `[{"id":0,"account_id":"a","silk":5}]`,
		"not json":      `<html>`,
		"oversize":      `[` + good + strings.Repeat(" ", maxPageBytes) + `]`,
	} {
		t.Run(name, func(t *testing.T) {
			feed, store := feedAgainst(t, map[string]string{"0": page})
			if n, err := feed.Poll(context.Background()); err == nil || n != 0 || len(store.paid) != 0 {
				t.Fatalf("%d paid, %v: %+v", n, err, store.paid)
			}
		})
	}
}

/*
================
TestReportRemindsWhileTheFeedIsDown
================
*/
func TestReportRemindsWhileTheFeedIsDown(t *testing.T) {
	hook := logtest.NewGlobal()
	defer hook.Reset()
	failed := 0
	for range remindPolls + 1 {
		failed = report(errors.New("down"), failed)
	}
	if n := len(hook.AllEntries()); n != 2 {
		t.Fatalf("%d lines for %d failures, want 2", n, failed)
	}
	if report(nil, failed) != 0 || hook.LastEntry().Level != log.InfoLevel {
		t.Fatal("the recovery was not told")
	}
}

/*
================
TestPollStopsAtAStoreFailure

A later credit must not pass one that is still owed.
================
*/
func TestPollStopsAtAStoreFailure(t *testing.T) {
	feed, store := feedAgainst(t, map[string]string{
		"0": `[{"id":1,"account_id":"a","silk":1},{"id":2,"account_id":"a","silk":1},{"id":3,"account_id":"a","silk":1}]`,
		"1": `[{"id":2,"account_id":"a","silk":1},{"id":3,"account_id":"a","silk":1}]`,
		"3": `[]`,
	})
	store.failAt = 2
	if n, err := feed.Poll(context.Background()); err == nil || n != 1 || store.last != 1 {
		t.Fatalf("%d paid, %v, last %d", n, err, store.last)
	}
	store.failAt = 0
	if n, err := feed.Poll(context.Background()); err != nil || n != 2 || store.paid["a"] != 3 {
		t.Fatalf("after the failure: %d, %v: %+v", n, err, store.paid)
	}
}

/*
================
TestPollKeepsTheTokenHome

A redirect is an error, not a place to send the token.
================
*/
func TestPollKeepsTheTokenHome(t *testing.T) {
	reached := false
	other := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { reached = true }))
	defer other.Close()
	server := httptest.NewServer(http.RedirectHandler(other.URL, http.StatusFound))
	defer server.Close()
	feed, err := New(&memoryStore{}, server.URL, testToken)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := feed.Poll(context.Background()); err == nil || reached {
		t.Fatalf("redirect followed: %v, %v", reached, err)
	}
}

/*
================
TestFromEnv

Off when unset; half a setting or an open address refuses the start, and
no refusal repeats the token.
================
*/
func TestFromEnv(t *testing.T) {
	file := filepath.Join(t.TempDir(), "token")
	if err := os.WriteFile(file, []byte(testToken+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		address, path string
		on, refused   bool
	}{
		{"", "", false, false},
		{"http://127.0.0.1:9000/credits", file, true, false},
		{"http://[::1]:9000/credits", file, true, false},
		{"https://pay.example/credits", file, true, false},
		{"http://pay.example/credits", file, false, true},
		{"https://user:pass@pay.example/credits", file, false, true},
		{"ftp://127.0.0.1/credits", file, false, true},
		{"/credits", file, false, true},
		{"https://pay.example/credits", "", false, true},
		{"", file, false, true},
		{"https://pay.example/credits", file + ".missing", false, true},
	} {
		t.Setenv(EnvURL, c.address)
		t.Setenv(EnvTokenFile, c.path)
		feed, err := FromEnv(&memoryStore{})
		if (feed != nil) != c.on || (err != nil) != c.refused {
			t.Errorf("%q, %q: feed %v, %v", c.address, c.path, feed != nil, err)
		}
		if err != nil && (strings.Contains(err.Error(), testToken) || strings.Contains(err.Error(), "pass@")) {
			t.Errorf("the refusal shows a secret: %v", err)
		}
	}
}
