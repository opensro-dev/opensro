package economy

import (
	"database/sql"
	"encoding/json"
	"net/http/httptest"
	"testing"
)

func TestWealthPages(t *testing.T) {
	rows := make([]wealthRow, wealthPageSize+1)
	rows[0] = wealthRow{"Z", "world", 0}
	for i := 1; i < len(rows); i++ {
		rows[i] = wealthRow{"A", "world", 9876543210}
	}
	sortWealth(rows)
	for _, page := range []string{"-1", "0", "2", "3", "abc"} {
		w := httptest.NewRecorder()
		serveWealth(w, Distribution{wealth: rows}, page)
		if page != "2" {
			if w.Code != 400 {
				t.Fatal(page)
			}
			continue
		}
		var got struct {
			Rows  []wealthRow
			Total int
		}
		if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil || len(got.Rows) != 1 || got.Rows[0].Name != "Z" || got.Total != 26 {
			t.Fatal(got, err)
		}
	}
}
func TestLegacyAttribution(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	_, err = db.Exec(`CREATE TABLE economy_ledger (at_ms,division,reason,door,gold);
 INSERT INTO economy_ledger VALUES (100,'a','unattributed','job-war-pay',100000000),(101,'a','unattributed','job-war-pay',100000000)`)
	if err != nil {
		t.Fatal(err)
	}
	rows := []rollupEntry{{division: "a", reason: "unattributed", gain: true, sum: 200000000, min: 100000000, max: 100000000, count: 2}}
	incomplete := append([]rollupEntry(nil), rows...)
	incomplete[0].count++
	if err := resolveLegacyGains(db, rows); err != nil || rows[0].reason != "job_war_prize" {
		t.Fatal(rows, err)
	}
	if err := resolveLegacyGains(db, incomplete); err != nil || incomplete[0].reason != "unattributed" {
		t.Fatal(incomplete, err)
	}
}
