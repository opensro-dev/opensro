// Reclassify only complete one-door buckets from the retained audit trail.
package economy

import (
	"database/sql"
	"opensro.online/server/internal/domain"
)

func resolveLegacyGains(db *sql.DB, rows []rollupEntry) error {
	wanted := make(map[rollupEntry]int)
	for i, e := range rows {
		if e.gain && e.reason == domain.EconomyReasonUnattributed {
			wanted[e] = i
		}
	}
	if len(wanted) == 0 {
		return nil
	}
	// The post-fold ledger has no time index. Scan it once for all hours.
	audit, err := db.Query(`SELECT at_ms/3600000,division,min(door),count(*),sum(gold),min(gold),max(gold)
 FROM economy_ledger WHERE reason=? AND gold>0 GROUP BY at_ms/3600000,division
 HAVING min(door)=max(door) AND count(door)=count(*)`, domain.EconomyReasonUnattributed)
	if err != nil {
		return err
	}
	defer audit.Close()
	for audit.Next() {
		e := rollupEntry{gain: true, reason: domain.EconomyReasonUnattributed}
		var door string
		if err := audit.Scan(&e.t, &e.division, &door, &e.count, &e.sum, &e.min, &e.max); err != nil {
			return err
		}
		e.t *= 3600
		if i, ok := wanted[e]; ok {
			rows[i].reason = domain.EconomyReason(door, true)
		}
	}
	return audit.Err()
}
