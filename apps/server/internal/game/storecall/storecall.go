/*
===========================================================================

storecall.go - the store page's questions, passed to the shard's own program

Port-only, custom (SRO_STORE_PAGE and SRO_STORE_URL, off by default): the
original has no such thing. Unset, nothing here runs and no address is
contacted.

A shard can show a page of its own as its store (docs/features/SHARD_STORE.md).
What that page asks beyond the mall goes to a program of the shard's own:

	POST SRO_STORE_URL   {"account_id": "...", "request": <the page's JSON>}

and the program's JSON goes back to the page. The GameWorld reads neither. It
adds the one thing a browser cannot be trusted with, whose account is asking,
and the token, which a browser never sees.

===========================================================================
*/
package storecall

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

const (
	// EnvPage is the address of the store page the client opens; empty is off.
	EnvPage = "SRO_STORE_PAGE"
	// EnvURL is the program's address; empty answers every question with
	// "unavailable". https, or http to this machine only: the token travels
	// with every request.
	EnvURL = "SRO_STORE_URL"
	// EnvTokenFile is the file that holds the token, the credit feed's own
	// (game/walletcredits).
	EnvTokenFile = "SRO_WALLET_CREDITS_TOKEN_FILE"

	// Timeout bounds one request; the program may ask others first.
	Timeout = 60 * time.Second
	// maxAnswerBytes bounds an answer.
	maxAnswerBytes = 1 << 16

	schemeHTTP  = "http"
	schemeHTTPS = "https"
	localhost   = "localhost"
	// rootPath starts an address on the client's own site; siteless starts
	// one that leaves it without naming a scheme.
	rootPath = "/"
	siteless = "//"
)

// ErrUnavailable is a program that is down, refuses, or is not one.
var ErrUnavailable = errors.New("store call: unavailable")

/*
================
call
================
*/
type call struct {
	AccountID string          `json:"account_id"`
	Request   json.RawMessage `json:"request"`
}

/*
================
Client
================
*/
type Client struct {
	address string
	token   string
	client  *http.Client
}

/*
================
PageFromEnv
================
*/
func PageFromEnv() (string, error) {
	return PublicAddress(EnvPage)
}

/*
================
PublicAddress

The address a setting names for the client's own use: a path on the client's
site, or a plain address. Empty is off.
================
*/
func PublicAddress(setting string) (string, error) {
	raw := strings.TrimSpace(os.Getenv(setting))
	if raw == "" || strings.HasPrefix(raw, rootPath) && !strings.HasPrefix(raw, siteless) {
		return raw, nil
	}
	if _, err := PlainAddress(setting, raw); err != nil {
		return "", err
	}
	return raw, nil
}

/*
================
FromEnv

The program the environment names; nil when none is.
================
*/
func FromEnv() (*Client, error) {
	raw, path := strings.TrimSpace(os.Getenv(EnvURL)), strings.TrimSpace(os.Getenv(EnvTokenFile))
	if raw == "" {
		return nil, nil
	}
	if path == "" {
		return nil, fmt.Errorf("%s needs %s", EnvURL, EnvTokenFile)
	}
	content, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", EnvTokenFile, err)
	}
	return New(raw, strings.TrimSpace(string(content)))
}

/*
================
New
================
*/
func New(address, token string) (*Client, error) {
	base, err := PlainAddress(EnvURL, address)
	if err != nil {
		return nil, err
	}
	if token == "" || strings.ContainsAny(token, " \t\r\n") {
		return nil, fmt.Errorf("%s must hold one token", EnvTokenFile)
	}
	// A redirect would carry the token to another address.
	refuse := func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return &Client{address: base.String(), token: token, client: &http.Client{Timeout: Timeout, CheckRedirect: refuse}}, nil
}

/*
================
PlainAddress

An https address, or http on this machine, without a password or a query.
================
*/
func PlainAddress(setting, address string) (*url.URL, error) {
	base, err := url.Parse(address)
	// The parse error repeats the address, which may hold a password.
	if err != nil || base.Host == "" || base.User != nil || base.RawQuery != "" {
		return nil, fmt.Errorf("%s is not a plain address", setting)
	}
	if base.Scheme != schemeHTTPS && (base.Scheme != schemeHTTP || !loopback(base.Hostname())) {
		return nil, fmt.Errorf("%s must be https, or http on this machine", setting)
	}
	return base, nil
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
Client.Call

The program's answer to the account's request, both as they are.
================
*/
func (c *Client) Call(ctx context.Context, account string, question json.RawMessage) (json.RawMessage, error) {
	body, err := json.Marshal(call{AccountID: account, Request: question})
	if err != nil {
		return nil, err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, c.address, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	request.Header.Set("Authorization", "Bearer "+c.token)
	request.Header.Set("Content-Type", "application/json")
	response, err := c.client.Do(request)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrUnavailable, err)
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%w: the program answered %d", ErrUnavailable, response.StatusCode)
	}
	answer, err := io.ReadAll(io.LimitReader(response.Body, maxAnswerBytes+1))
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrUnavailable, err)
	}
	if len(answer) > maxAnswerBytes || !json.Valid(answer) {
		return nil, fmt.Errorf("%w: the answer is not JSON of at most %d bytes", ErrUnavailable, maxAnswerBytes)
	}
	return answer, nil
}
