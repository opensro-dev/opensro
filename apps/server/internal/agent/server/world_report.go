/*
===========================================================================

world_report.go - who a report filed from the world comes from

A tab in the world sends a single-use proof of its own game connection with
its report. The configured GameWorld verifies it and names the character that
connection plays. Two things rest on that answer: a player whose title login
expired can still report, and the report names the right character when
several tabs share one browser. No login is renewed and no other endpoint
accepts this proof.

===========================================================================
*/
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
	"opensro.online/server/internal/cluster/shard"
	"opensro.online/server/internal/security/auth"
)

const (
	reportProofHeader = "X-OpenSRO-Report-Proof"
	maxProofLength    = 128
	proofTimeout      = 3 * time.Second
)

/*
================
worldReportIdentity

The reporter behind an expired login: admitted on the world proof alone.
================
*/
func (server *Server) worldReportIdentity(r *http.Request, token string) (browserIdentity, bool) {
	claims, expired := server.sessionSigner.ExpiredReportBinding(token, server.now())
	if !expired {
		return browserIdentity{}, false
	}
	definition, live := server.liveSession(claims)
	if !live {
		return browserIdentity{}, false
	}
	character, ok := server.worldReportCharacter(r, claims, definition, token)
	if !ok {
		return browserIdentity{}, false
	}
	return browserIdentity{accountID: claims.AccountID, definition: definition, character: character}, true
}

/*
================
worldReportCharacter

The character the filing connection plays, by the GameWorld's own word. The
proof is spent by the question, so a request asks once.
================
*/
func (server *Server) worldReportCharacter(r *http.Request, claims auth.AgentSessionClaims, definition shard.Definition, token string) (string, bool) {
	proof := r.Header.Get(reportProofHeader)
	if proof == "" || len(proof) > maxProofLength {
		return "", false
	}
	sum := sha256.Sum256([]byte(token))
	data, _ := json.Marshal(agentapi.ReportProof{Account: claims.AccountID, Shard: claims.ShardID, Digest: hex.EncodeToString(sum[:]), Proof: proof})
	ctx, cancel := context.WithTimeout(r.Context(), proofTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimSuffix(definition.ControlURL, "/")+agentapi.ReportProofPath, bytes.NewReader(data))
	if err != nil {
		return "", false
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := server.client.Do(req)
	if err != nil {
		return "", false
	}
	defer res.Body.Close()
	var name string
	if res.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(res.Body, maxProofLength)).Decode(&name) != nil {
		return "", false
	}
	return name, name != ""
}
