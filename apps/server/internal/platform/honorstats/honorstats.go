/*
===========================================================================

honorstats.go - bounded side observations for the Activity Honor ledger

===========================================================================
*/
package honorstats

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	log "github.com/sirupsen/logrus"
)

// The money ledger remains authoritative. Never wait for disk on a
// gameplay thread. Rotate UTC files and retain 21 days on this shard.
type Service struct {
	dir     string
	mu      sync.Mutex
	minutes map[int64]*bucket
}

type duration struct {
	Online int64 `json:"online"`
	Active int64 `json:"active"`
	Human  int64 `json:"present"`
}
type bucket struct {
	Minute int64                `json:"minute"`
	Time   map[string]*duration `json:"time"`
	Events map[string]int64     `json:"events"`
}

/*
================
New
================
*/
func New(dir string) *Service {
	return &Service{dir: filepath.Join(dir, "honor-observations")}
}

// All account data stays in process until the detached batch is written.
/*
================
minute
================
*/
func (s *Service) minute(ms int64) *bucket {
	if s.minutes == nil {
		s.minutes = make(map[int64]*bucket)
	}
	key := ms / 60000
	b := s.minutes[key]
	if b == nil {
		b = &bucket{key, make(map[string]*duration), make(map[string]int64)}
		s.minutes[key] = b
	}
	return b
}

/*
================
Observe
================
*/
func (s *Service) Observe(source, outcome string, n int64) {
	if n <= 0 {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.minute(time.Now().UnixMilli()).Events[source+"/"+outcome] += n
}

// The beta session clock already coalesces concurrent alts. Split a
// step across minute boundaries so a reset never moves the whole step.
/*
================
Play
================
*/
func (s *Service) Play(account string, end, step int64, active, present bool) {
	if account == "" || step <= 0 || step > 60000 {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for start := end - step; start < end; {
		b := s.minute(start)
		d := b.Time[account]
		if d == nil {
			d = &duration{}
			b.Time[account] = d
		}
		n := min(end, (b.Minute+1)*60000) - start
		d.Online += n
		if active {
			d.Active += n
			if present {
				d.Human += n
			}
		}
		start += n
	}
}

/*
================
Run
================
*/
func (s *Service) Run(ctx context.Context) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.Flush()
		}
	}
}

// Losing a sample must never reject a payment or block shard shutdown.
// A heartbeat allows the report to distinguish downtime from zero income.
/*
================
Flush
================
*/
func (s *Service) Flush() {
	now := time.Now().UTC()
	s.mu.Lock()
	s.minute(now.UnixMilli()).Events["monitor/heartbeat"]++
	rows := s.minutes
	s.minutes = nil
	s.mu.Unlock()
	if err := s.write(rows, now); err != nil {
		log.WithError(err).Warn("honor observations incomplete")
	}
}

/*
================
write
================
*/
func (s *Service) write(rows map[int64]*bucket, now time.Time) error {
	if err := os.MkdirAll(s.dir, 0700); err != nil {
		return err
	}
	for _, b := range rows {
		hashed := make(map[string]*duration, len(b.Time))
		for account, d := range b.Time {
			hashed[fmt.Sprintf("%x", sha256.Sum256([]byte("honor-v1/"+account)))] = d
		}
		b.Time = hashed
		data, err := json.Marshal(b)
		if err != nil {
			return err
		}
		path := filepath.Join(s.dir, time.Unix(b.Minute*60, 0).UTC().Format(time.DateOnly)+".jsonl")
		f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0600)
		if err != nil {
			return err
		}
		_, writeErr := f.Write(append(data, '\n'))
		closeErr := f.Close()
		if writeErr != nil {
			return writeErr
		}
		if closeErr != nil {
			return closeErr
		}
	}
	entries, err := os.ReadDir(s.dir)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		name := entry.Name()
		day, err := time.Parse(time.DateOnly, strings.TrimSuffix(name, ".jsonl"))
		if err == nil && strings.HasSuffix(name, ".jsonl") && entry.Type().IsRegular() && day.Before(now.AddDate(0, 0, -21).Truncate(24*time.Hour)) {
			if err := os.Remove(filepath.Join(s.dir, name)); err != nil {
				return err
			}
		}
	}
	return nil
}
