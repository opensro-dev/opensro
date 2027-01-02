// Beta podium titles. Only immutable results are passed to the world tick.
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/title"
)

const (
	podiumFlag   = "SRO_LEADERBOARD_TITLES"
	awardRefresh = 5 * time.Minute
	awardGrace   = 3 * awardRefresh
	feedTimeout  = 12 * time.Second
	feedLimit    = 1024
	bugFeedURL   = "http://127.0.0.1:3000/data/bug-podium"
)

type podiumCache struct {
	names               []string
	lastBugs, lastBoard time.Time
}

// --- Keep the original game free of custom titles and database work. ---
func leaderboardTitlesEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(podiumFlag))) {
	case "on", "true", "1":
		return true
	}
	return false
}

// --- An unavailable optional index must not break ordinary kill history. ---
func enableAwards(db *store.Store) bool {
	if !leaderboardTitlesEnabled() {
		return false
	}
	if err := db.EnableMonthlyUniques(); err != nil {
		log.WithError(err).Error("leaderboard titles unavailable")
		return false
	}
	return true
}

// --- Accept only the local site's short ordered list. No redirects or credentials. ---
func readBugPodium(ctx context.Context, endpoint string) ([]string, error) {
	client := http.Client{Timeout: feedTimeout, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("bug podium HTTP %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, feedLimit+1))
	if err != nil {
		return nil, err
	}
	var names []string
	if len(raw) > feedLimit || json.Unmarshal(raw, &names) != nil || names == nil || len(names) > title.PodiumSize {
		return nil, fmt.Errorf("invalid bug podium")
	}
	return names, nil
}

// --- A brief website outage must not remove every award. Bound stale grants. ---
func (p *podiumCache) refresh(ctx context.Context, s *publicstats.Service) {
	names, err := readBugPodium(ctx, bugFeedURL)
	if ctx.Err() != nil {
		return
	}
	now := time.Now()
	if err == nil {
		p.names, p.lastBugs = names, now
	} else {
		// The bot answers 503 until its first scan after a restart. The kept
		// names bridge that; losing them is what somebody must look at.
		level := log.InfoLevel
		if now.Sub(p.lastBugs) >= awardGrace {
			p.names, level = nil, log.WarnLevel
		}
		log.WithError(err).Log(level, "bug podium refresh failed")
	}
	awards, err := s.Podium(p.names)
	if err == nil {
		p.lastBoard = now
		title.Publish(&title.Snapshot{Places: awards, MissingBugs: p.names == nil})
		return
	}
	log.WithError(err).Warn("leaderboard refresh failed")
	if now.Sub(p.lastBoard) >= awardGrace {
		title.Publish(&title.Snapshot{MissingAll: true})
	}
}

// --- Start and join exactly one refresh worker per GameWorld. ---
func startAwards(s *publicstats.Service) func() {
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		var p podiumCache
		ticker := time.NewTicker(awardRefresh)
		defer ticker.Stop()
		p.refresh(ctx, s)
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				p.refresh(ctx, s)
			}
		}
	}()
	return func() { cancel(); <-done; title.Publish(nil) }
}
