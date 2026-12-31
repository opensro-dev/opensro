// Private GameWorld control route, never exposed by the browser proxy.
package agentapi

import (
	"encoding/json"
	"net/http"
)

const ReportProofPath = "/internal/report-proof"
const maxReportProofBytes = 1024

type ReportProof struct{ Account, Shard, Digest, Proof string }

func (api *API) acceptReportProof(w http.ResponseWriter, r *http.Request) {
	var v ReportProof
	if r.Method != http.MethodPost || json.NewDecoder(http.MaxBytesReader(w, r.Body, maxReportProofBytes)).Decode(&v) != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	character, ok := api.reportProof(v.Account, v.Shard, v.Digest, v.Proof)
	if !ok {
		http.Error(w, "refused", http.StatusUnauthorized)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(character)
}
