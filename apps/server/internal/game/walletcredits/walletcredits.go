/*
===========================================================================

walletcredits.go - Silk credits read from an outside program's feed

Port-only, custom (SRO_WALLET_CREDITS_URL, off by default): the original
has no such feed. Unset, nothing here runs and no address is contacted.

The GameWorld asks, nobody calls it: GET <url>?after=<last id> with the
token as a bearer header answers a JSON array, oldest first,

	[{"id": 7, "account_id": "abc", "silk": 1000}]

with every ID above "after". Other fields are ignored. An ID must rise
with every credit and never be reused, and a credit must become visible
before any later one. The feed says how much Silk, so what it was given
for and at what rate stay the feed's business. The store pays each ID once
(data/store/walletcredits.go); reading the same page again is harmless.

Exactly one shard may read a feed: each shard has its own wallets, so a
second one would pay every credit again.

One credit that cannot be paid as it stands - no account, an amount that is
no whole number, or more than a wallet holds - is recorded unpaid with its reason,
for an operator to settle, and the ones behind it are paid. A page whose IDs
do not rise, or that names no silk at all, is not this feed: it pays nothing
and is asked for again, with an error in the log until it is right.

===========================================================================
*/
package walletcredits

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
)

const (
	// EnvURL is the feed's address; empty is off. https, or http to this
	// machine only: the token travels with every request.
	EnvURL = "SRO_WALLET_CREDITS_URL"
	// EnvTokenFile is the path of the file that holds the feed's token. A
	// path, not the token: job variables are shown to operators.
	EnvTokenFile = "SRO_WALLET_CREDITS_TOKEN_FILE"

	// PollInterval is how long a credit waits at most.
	PollInterval = 10 * time.Second
	// requestTimeout bounds one request, body included.
	requestTimeout = 10 * time.Second
	// maxPageBytes bounds an answer; 500 credits need a fifth of it.
	maxPageBytes = 1 << 20
	// remindPolls is how many failed polls pass between two log lines: ten
	// minutes of them.
	remindPolls = 60
	// maxFaultBytes bounds how much of an unreadable value is kept.
	maxFaultBytes = 64
	// maxPages bounds one poll; a longer backlog drains over polls.
	maxPages = 20

	schemeHTTP  = "http"
	schemeHTTPS = "https"
	localhost   = "localhost"
	afterParam  = "after"
)

/*
================
Store

The store doors the feed needs (data/store/walletcredits.go).
================
*/
type Store interface {
	LastWalletCredit() (int64, error)
	ApplyWalletCredit(domain.WalletCredit) (domain.WalletCreditOutcome, domain.MallBalance, error)
}

/*
================
Feed

Paid, when set, hears of every credit that reached a wallet.
================
*/
type Feed struct {
	Store Store
	Paid  func(credit domain.WalletCredit, balance domain.MallBalance)

	address *url.URL
	token   string
	client  *http.Client
	// last is the store's last credit while known: an idle poll then never
	// waits for the store's queued writes.
	last  int64
	known bool
}

/*
================
row

One credit on the wire. The account and the amount stay raw, so that one bad
value faults its own credit and not the page.
================
*/
type row struct {
	ID        int64           `json:"id"`
	AccountID json.RawMessage `json:"account_id"`
	Silk      json.RawMessage `json:"silk"`
}

/*
================
FromEnv

The feed the environment names; nil when none is. A half-made setting is
an error: the operator meant to take credits.
================
*/
func FromEnv(store Store) (*Feed, error) {
	raw, path := strings.TrimSpace(os.Getenv(EnvURL)), strings.TrimSpace(os.Getenv(EnvTokenFile))
	if raw == "" && path == "" {
		return nil, nil
	}
	if raw == "" || path == "" {
		return nil, fmt.Errorf("%s and %s must be set together", EnvURL, EnvTokenFile)
	}
	content, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", EnvTokenFile, err)
	}
	return New(store, raw, strings.TrimSpace(string(content)))
}

/*
================
New
================
*/
func New(store Store, address, token string) (*Feed, error) {
	parsed, err := url.Parse(address)
	// The parse error repeats the address, which may hold a password.
	if err != nil || parsed.Host == "" || parsed.User != nil {
		return nil, fmt.Errorf("%s is not a plain address", EnvURL)
	}
	if parsed.Scheme != schemeHTTPS && (parsed.Scheme != schemeHTTP || !loopback(parsed.Hostname())) {
		return nil, fmt.Errorf("%s must be https, or http on this machine", EnvURL)
	}
	if token == "" || strings.ContainsAny(token, " \t\r\n") {
		return nil, fmt.Errorf("%s must hold one token", EnvTokenFile)
	}
	// A redirect would carry the token to another address.
	refuse := func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return &Feed{Store: store, address: parsed, token: token,
		client: &http.Client{Timeout: requestTimeout, CheckRedirect: refuse}}, nil
}

/*
================
loopback
================
*/
func loopback(host string) bool {
	ip := net.ParseIP(host)
	return host == localhost || ip != nil && ip.IsLoopback()
}

/*
================
Feed.Run

Polls every PollInterval until ctx ends. An outage logs when it starts,
every remindPolls while it lasts, and when it ends.
================
*/
func (f *Feed) Run(ctx context.Context) {
	ticker := time.NewTicker(PollInterval)
	defer ticker.Stop()
	failed := 0
	for {
		_, err := f.Poll(ctx)
		if ctx.Err() != nil {
			return
		}
		failed = report(err, failed)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

/*
================
report

Logs a poll's result after failed failures in a row; returns the new count.
================
*/
func report(err error, failed int) int {
	if err == nil && failed > 0 {
		log.Info("wallet credits: feed is back")
	}
	if err == nil {
		return 0
	}
	if failed%remindPolls == 0 {
		log.WithError(err).WithField("polls", failed+1).Error("wallet credits: feed failed, no credit is paid; retrying")
	}
	return failed + 1
}

/*
================
Feed.Poll

Reads pages until one is empty and pays them. Returns how many credits
were new.
================
*/
func (f *Feed) Poll(ctx context.Context) (int, error) {
	settled := 0
	for range maxPages {
		if err := f.load(); err != nil {
			return settled, err
		}
		credits, err := f.page(ctx, f.last)
		if err != nil || len(credits) == 0 {
			return settled, err
		}
		n, err := f.settle(credits)
		settled += n
		if err != nil {
			return settled, err
		}
	}
	return settled, nil
}

/*
================
Feed.load

Reads the last credit from the store, at the start and after a failure.
================
*/
func (f *Feed) load() error {
	if f.known {
		return nil
	}
	last, err := f.Store.LastWalletCredit()
	f.last, f.known = last, err == nil
	return err
}

/*
================
Feed.settle

Settles one page in order and stops at the first store failure, so no later
credit can pass one that is still owed.
================
*/
func (f *Feed) settle(credits []domain.WalletCredit) (int, error) {
	for i, credit := range credits {
		outcome, balance, err := f.Store.ApplyWalletCredit(credit)
		if err != nil {
			f.known = false
			return i, err
		}
		f.last = credit.ID
		entry := log.WithFields(log.Fields{"credit": credit.ID, "account": credit.AccountID, "silk": credit.Silk})
		switch outcome {
		case domain.WalletCreditRefused:
			entry.WithField("fault", credit.Fault).Error("wallet credits: NOT paid, recorded with its reason; settle it by hand")
		case domain.WalletCreditPaid:
			entry.Info("wallet credits: paid")
			f.notify(credit, balance)
		}
	}
	return len(credits), nil
}

/*
================
Feed.notify
================
*/
func (f *Feed) notify(credit domain.WalletCredit, balance domain.MallBalance) {
	if f.Paid != nil {
		f.Paid(credit, balance)
	}
}

/*
================
Feed.page

The credits above after; the page's order is checked before any is paid.
================
*/
func (f *Feed) page(ctx context.Context, after int64) ([]domain.WalletCredit, error) {
	address := *f.address
	query := address.Query()
	query.Set(afterParam, strconv.FormatInt(after, 10))
	address.RawQuery = query.Encode()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, address.String(), nil)
	if err != nil {
		return nil, err
	}
	request.Header.Set("Authorization", "Bearer "+f.token)
	response, err := f.client.Do(request)
	if err != nil {
		return nil, err
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("wallet credits: the feed answered %d", response.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, maxPageBytes+1))
	if err != nil {
		return nil, err
	}
	if len(body) > maxPageBytes {
		return nil, fmt.Errorf("wallet credits: the answer is over %d bytes", maxPageBytes)
	}
	return parsePage(body, after)
}

/*
================
parsePage
================
*/
func parsePage(body []byte, after int64) ([]domain.WalletCredit, error) {
	var rows []row
	if err := json.Unmarshal(body, &rows); err != nil {
		return nil, fmt.Errorf("wallet credits: %w", err)
	}
	credits := make([]domain.WalletCredit, 0, len(rows))
	for _, r := range rows {
		if r.ID <= after {
			return nil, fmt.Errorf("wallet credits: credit %d does not follow %d", r.ID, after)
		}
		if r.Silk == nil {
			return nil, fmt.Errorf("wallet credits: credit %d has no silk field; is this the right feed?", r.ID)
		}
		after = r.ID
		credits = append(credits, r.credit())
	}
	return credits, nil
}

/*
================
row.credit

The credit, with its fault when it cannot be paid.
================
*/
func (r row) credit() domain.WalletCredit {
	credit := domain.WalletCredit{ID: r.ID}
	if err := json.Unmarshal(r.AccountID, &credit.AccountID); err != nil || credit.AccountID == "" {
		credit.Fault = "no account: " + excerpt(r.AccountID)
	}
	err := json.Unmarshal(r.Silk, &credit.Silk)
	if err != nil || credit.Silk == 0 {
		credit.Fault = fmt.Sprintf("silk is not 1 to %d: %s", uint32(math.MaxUint32), excerpt(r.Silk))
	}
	return credit
}

/*
================
excerpt
================
*/
func excerpt(raw json.RawMessage) string {
	return strings.ToValidUTF8(string(raw[:min(len(raw), maxFaultBytes)]), "")
}
