/*
===========================================================================

accountfeed.go - asks a shard's own program again and again what it has to say
of the accounts

Port-only, custom. The GameWorld asks, nobody calls it: GET <address> with the
token as a bearer header. Who reads the answer decides what it means
(game/decor, game/freegoods).

An outage, or an answer that cannot be read, changes nothing: the last good one
stays. A restart starts from none.

===========================================================================
*/
package accountfeed

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/storecall"
)

const (
	// PollInterval is how long a change waits at most.
	PollInterval = 10 * time.Second
	// requestTimeout bounds one request, body included.
	requestTimeout = 10 * time.Second
	// maxAnswerBytes bounds an answer; ten thousand accounts fit.
	maxAnswerBytes = 8 << 20
	// remindPolls is how many failed polls pass between two log lines: ten
	// minutes of them.
	remindPolls = 60
)

/*
================
Feed

One address of the program. setting is the name it was given by.
================
*/
type Feed struct {
	setting string
	address string
	token   string
	client  *http.Client
}

/*
================
FromEnv

The feed the setting names; nil when it names none. It uses the credit feed's
token (storecall.EnvTokenFile).
================
*/
func FromEnv(setting string) (*Feed, error) {
	address, path := strings.TrimSpace(os.Getenv(setting)), strings.TrimSpace(os.Getenv(storecall.EnvTokenFile))
	if address == "" {
		return nil, nil
	}
	if path == "" {
		return nil, fmt.Errorf("%s needs %s", setting, storecall.EnvTokenFile)
	}
	content, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", storecall.EnvTokenFile, err)
	}
	return New(setting, address, strings.TrimSpace(string(content)))
}

/*
================
New

The address is https, or http to this machine only: the token travels with
every request.
================
*/
func New(setting, address, token string) (*Feed, error) {
	base, err := storecall.PlainAddress(setting, address)
	if err != nil {
		return nil, err
	}
	if token == "" || strings.ContainsAny(token, " \t\r\n") {
		return nil, fmt.Errorf("%s must hold one token", storecall.EnvTokenFile)
	}
	// A redirect would carry the token to another address.
	refuse := func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return &Feed{setting: setting, address: base.String(), token: token,
		client: &http.Client{Timeout: requestTimeout, CheckRedirect: refuse}}, nil
}

/*
================
Feed.Run

Polls every PollInterval until ctx ends. read takes one answer over, or says
why it cannot.
================
*/
func (f *Feed) Run(ctx context.Context, read func(answer []byte) error) {
	ticker := time.NewTicker(PollInterval)
	defer ticker.Stop()
	failed := 0
	for {
		err := f.Poll(ctx, read)
		if ctx.Err() != nil {
			return
		}
		failed = f.report(err, failed)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

/*
================
Feed.report

Logs a poll's result after failed failures in a row; returns the new count.
================
*/
func (f *Feed) report(err error, failed int) int {
	if err == nil && failed > 0 {
		log.WithField("setting", f.setting).Info("account feed: the program is back")
	}
	if err == nil {
		return 0
	}
	if failed%remindPolls == 0 {
		log.WithError(err).WithFields(log.Fields{"setting": f.setting, "polls": failed + 1}).
			Error("account feed: no answer, the last one stays; retrying")
	}
	return failed + 1
}

/*
================
Feed.Poll
================
*/
func (f *Feed) Poll(ctx context.Context, read func(answer []byte) error) error {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, f.address, nil)
	if err != nil {
		return err
	}
	request.Header.Set("Authorization", "Bearer "+f.token)
	response, err := f.client.Do(request)
	if err != nil {
		return err
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("account feed: the program answered %d", response.StatusCode)
	}
	answer, err := io.ReadAll(io.LimitReader(response.Body, maxAnswerBytes+1))
	if err != nil {
		return err
	}
	if len(answer) > maxAnswerBytes {
		return fmt.Errorf("account feed: the answer is over %d bytes", maxAnswerBytes)
	}
	return read(answer)
}
