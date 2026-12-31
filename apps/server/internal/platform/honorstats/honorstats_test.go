/*
===========================================================================

honorstats_test.go - session measurements, restart, retention and privacy

===========================================================================
*/
package honorstats

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

/*
================
TestMinuteSplitAndPrivateFlush
================
*/
func TestMinuteSplitAndPrivateFlush(t *testing.T) {
	dir := t.TempDir()
	s := New(dir)
	now := time.Now().UTC()
	stamp := now.Truncate(time.Minute).UnixMilli()
	s.Play("private-login", stamp+1500, 3000, true, true)
	s.Play("private-login", stamp+2500, 1000, false, true)
	prev := s.minutes[stamp/60000-1].Time["private-login"]
	cur := s.minutes[stamp/60000].Time["private-login"]
	if prev.Online != 1500 || cur.Online != 2500 || cur.Active != 1500 || cur.Human != 1500 {
		t.Fatal(prev, cur)
	}
	var wg sync.WaitGroup
	for range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for range 100 {
				s.Observe("queue-duel", "granted", 1)
			}
		}()
	}
	wg.Wait()
	s.Flush()
	old := filepath.Join(s.dir, "2001-01-02.jsonl")
	if err := os.WriteFile(old, nil, 0600); err != nil {
		t.Fatal(err)
	}
	New(dir).Flush()
	if _, err := os.Stat(old); !os.IsNotExist(err) {
		t.Fatal(err)
	}
	b, err := os.ReadFile(filepath.Join(s.dir, now.Format(time.DateOnly)+".jsonl"))
	if err != nil || strings.Contains(string(b), "private-login") || strings.Count(string(b), "monitor/heartbeat") != 2 || !strings.Contains(string(b), `"queue-duel/granted":400`) {
		t.Fatal(err, string(b))
	}
}
