// Reclassify only complete one-door buckets from the retained audit trail.
package economy

import (
	"database/sql"
	"opensro.online/server/internal/domain"
)

func resolveLegacyGains(db *sql.DB, rows []rollupEntry) error {
	for i, e := range rows {
		if !e.gain || e.reason != domain.EconomyReasonUnattributed {
			continue
		}
		var door string
		err := db.QueryRow(`SELECT min(door) FROM economy_ledger WHERE at_ms>=? AND at_ms<? AND division=? AND reason=? AND gold>0
 HAVING min(door)=max(door) AND count(*)=? AND sum(gold)=? AND min(gold)=? AND max(gold)=?`, e.t*1000, (e.t+3600)*1000, e.division, e.reason, e.count, e.sum, e.min, e.max).Scan(&door)
		if err == sql.ErrNoRows {
			continue
		}
		if err != nil {
			return err
		}
		rows[i].reason = domain.EconomyReason(door, true)
	}
	return nil
}
