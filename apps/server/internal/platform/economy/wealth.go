// Staff-only character gold pages from the existing snapshot.
package economy

import (
	"cmp"
	"net/http"
	"slices"
	"strconv"
)

const wealthPageSize = 25

type wealthRow struct {
	Name     string `json:"name"`
	Division string `json:"division"`
	Gold     int64  `json:"gold,string"`
}

func sortWealth(rows []wealthRow) {
	slices.SortFunc(rows, func(a, b wealthRow) int {
		return cmp.Or(cmp.Compare(b.Gold, a.Gold), cmp.Compare(a.Name, b.Name), cmp.Compare(a.Division, b.Division))
	})
}
func serveWealth(w http.ResponseWriter, b Distribution, raw string) {
	if raw == "" {
		raw = "1"
	}
	page, err := strconv.Atoi(raw)
	pages := max(1, (len(b.wealth)+wealthPageSize-1)/wealthPageSize)
	if err != nil || page < 1 || page > pages {
		writeError(w, http.StatusBadRequest, queryError{"bad_page", "invalid wealth page"})
		return
	}
	start := (page - 1) * wealthPageSize
	rows := b.wealth[start:min(start+wealthPageSize, len(b.wealth))]
	writeJSON(w, map[string]any{"rows": rows, "page": page, "pages": pages, "total": len(b.wealth), "offset": start, "snapshotAt": b.SnapshotAt})
}
