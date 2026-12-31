// An active transport can authorize a report after title login expires.
// The worker and this session alone hold the random WELCOME resume key.
package transport

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"strconv"
	"strings"
)

const reportDomain = "opensro/bug-report/v1\n"

// AcceptReport consumes one worker proof. Never take an account or a
// character from the uploaded report. A detached session has no authority.
func (h *Hub) AcceptReport(account, shard, digest, proof string) (string, bool) {
	parts := strings.Split(proof, ".")
	if len(parts) != 3 || len(digest) != sha256.Size*2 {
		return "", false
	}
	id, err := strconv.ParseUint(parts[0], 10, 64)
	if err != nil {
		return "", false
	}
	seq, err := strconv.ParseUint(parts[1], 10, 64)
	if err != nil || seq == 0 {
		return "", false
	}
	signature, err := hex.DecodeString(parts[2])
	if err != nil || len(signature) != sha256.Size {
		return "", false
	}
	s, ok := h.Session(id)
	if !ok {
		return "", false
	}
	mac := hmac.New(sha256.New, s.resumeToken[:])
	mac.Write([]byte(reportDomain + parts[0] + "." + parts[1] + "\n" + digest))
	if !hmac.Equal(signature, mac.Sum(nil)) {
		return "", false
	}
	return s.consumeReport(account, shard, seq)
}

func (s *Session) consumeReport(account, shard string, seq uint64) (string, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || !s.attached || seq <= s.reportSequence {
		return "", false
	}
	s.player.mu.RLock()
	defer s.player.mu.RUnlock()
	p := &s.player
	if !p.worldReady || account == "" || p.accountID != account || shard == "" || p.accountShard != shard || p.divisionID != shard || p.characterName == "" {
		return "", false
	}
	s.reportSequence = seq
	return p.characterName, true
}
