/*
===========================================================================

public_schedule_test.go - the schedule feed relayed through the Agent

===========================================================================
*/

package agentserver

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"opensro.online/server/internal/cluster/shard"
)

/*
================
scheduleCatalog

The fixture's default shard with its public API at publicAPI ("" for none).
================
*/
func scheduleCatalog(t *testing.T, publicAPI string) func(*Config) {
	return func(config *Config) {
		catalog, err := shard.NewCatalog([]shard.Definition{{
			ID:             "alpha",
			Name:           "Alpha",
			NativeServerID: 1,
			Capacity:       2,
			Default:        true,
			Enabled:        true,
			ControlURL:     "http://127.0.0.1:9000",
			TransportURL:   "https://127.0.0.1:9001",
			PublicAPIURL:   publicAPI,
		}})
		if err != nil {
			t.Fatal(err)
		}
		directory, err := shard.NewDirectory(catalog, 10*time.Second)
		if err != nil {
			t.Fatal(err)
		}
		config.Catalog = catalog
		config.Directory = directory
	}
}

/*
================
TestPublicScheduleRelaysTheDefaultShardsFeed

The client's GET reaches the default shard's public API and comes back as
it was answered; other methods are refused; a shard without a public API
answers 404, as before the route existed.
================
*/
func TestPublicScheduleRelaysTheDefaultShardsFeed(t *testing.T) {
	const feed = `{"serverTime":"2026-12-06T07:00:00Z","events":[]}`
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != publicSchedulePath || r.Method != http.MethodGet {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "max-age=30")
		_, _ = w.Write([]byte(feed))
	}))
	t.Cleanup(api.Close)
	worker := http.NotFoundHandler()
	f := newAgentFixture(t, worker, worker, scheduleCatalog(t, api.URL))
	got := performJSON(t, f.handler, http.MethodGet, publicSchedulePath, "", "")
	if got.Code != http.StatusOK || got.Body.String() != feed {
		t.Fatalf("GET %s = %d %q, want 200 %q", publicSchedulePath, got.Code, got.Body.String(), feed)
	}
	if cache := got.Header().Get("Cache-Control"); cache != "max-age=30" {
		t.Fatalf("Cache-Control = %q, want the public API's", cache)
	}
	if refused := performJSON(t, f.handler, http.MethodPost, publicSchedulePath, "{}", ""); refused.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST %s = %d, want 405", publicSchedulePath, refused.Code)
	}
	none := newAgentFixture(t, worker, worker, scheduleCatalog(t, ""))
	if missing := performJSON(t, none.handler, http.MethodGet, publicSchedulePath, "", ""); missing.Code != http.StatusNotFound {
		t.Fatalf("GET without publicApiUrl = %d, want 404", missing.Code)
	}
}

/*
================
TestPublicScheduleRefusesAnOversizedAnswer

A body past the bound is never passed on.
================
*/
func TestPublicScheduleRefusesAnOversizedAnswer(t *testing.T) {
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write(make([]byte, publicScheduleMaxBytes+1))
	}))
	t.Cleanup(api.Close)
	worker := http.NotFoundHandler()
	f := newAgentFixture(t, worker, worker, scheduleCatalog(t, api.URL))
	if got := performJSON(t, f.handler, http.MethodGet, publicSchedulePath, "", ""); got.Code != http.StatusBadGateway {
		t.Fatalf("oversized answer = %d, want 502", got.Code)
	}
}
