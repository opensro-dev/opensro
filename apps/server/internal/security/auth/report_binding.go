package auth

import (
	"errors"
	"time"
)

// ExpiredReportBinding identifies the signed login which an independent
// live transport must corroborate. This never authorizes a request.
// Verify checks the signature BEFORE reporting ErrAgentSessionExpired.
func (s *AgentSessionSigner) ExpiredReportBinding(token string, now time.Time) (AgentSessionClaims, bool) {
	if _, err := s.Verify(token, now); !errors.Is(err, ErrAgentSessionExpired) {
		return AgentSessionClaims{}, false
	}
	p, err := parseAgentSession(token)
	if err != nil {
		return AgentSessionClaims{}, false
	}
	return p.claims(), true
}
