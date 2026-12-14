// The title credential can expire while a player remains in the world.
// Ask the configured GameWorld to verify a single-use proof for this upload.
// No login is renewed and no other endpoint accepts this proof.
package agentserver

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"time"

	agentapi "opensro.online/server/internal/agent/api"
)

const (
	reportProofHeader = "X-OpenSRO-Report-Proof"
	maxProofLength    = 128
	proofTimeout      = 3 * time.Second
)

func (server *Server) worldReportIdentity(r *http.Request, token string) (browserIdentity, bool) {
	proof := r.Header.Get(reportProofHeader)
	if proof == "" || len(proof) > maxProofLength {
		return browserIdentity{}, false
	}
	claims, expired := server.sessionSigner.ExpiredReportBinding(token, server.now())
	if !expired {
		return browserIdentity{}, false
	}
	def, ok := server.liveSession(claims)
	if !ok {
		return browserIdentity{}, false
	}
	sum := sha256.Sum256([]byte(token))
	data, _ := json.Marshal(agentapi.ReportProof{Account: claims.AccountID, Shard: claims.ShardID, Digest: hex.EncodeToString(sum[:]), Proof: proof})
	ctx, cancel := context.WithTimeout(r.Context(), proofTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimSuffix(def.ControlURL, "/")+agentapi.ReportProofPath, bytes.NewReader(data))
	if err != nil {
		return browserIdentity{}, false
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := server.client.Do(req)
	if err != nil {
		return browserIdentity{}, false
	}
	defer res.Body.Close()
	var name string
	if res.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(res.Body, maxProofLength)).Decode(&name) != nil || name == "" {
		return browserIdentity{}, false
	}
	return browserIdentity{accountID: claims.AccountID, definition: def, character: name}, true
}
