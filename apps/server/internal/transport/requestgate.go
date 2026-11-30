/*
===========================================================================

requestgate.go - the one gate every game request passes before its handler

The reference server hands a player's requests to their character object,
which sends them through a second dispatcher while the character is busy:
that dispatcher refuses a few requests, serves two and drops the rest. The
gate is that switch for the port. It sits ahead of every registered
handler, so no request lane has to know the busy states; the game installs
one gate and decides per request.

===========================================================================
*/
package transport

// RequestGateFunc sees one game request before its handler. It returns
// true when it consumed the request (answered or dropped it), and the
// handler then never runs.
type RequestGateFunc func(s *Session, opcode uint16, payload []byte) bool

/*
================
SetRequestGate

Installs the request gate; nil removes it. Safe during live traffic.
================
*/
func (h *Hub) SetRequestGate(gate RequestGateFunc) {
	if gate == nil {
		h.requestGate.Store(nil)
		return
	}
	h.requestGate.Store(&gate)
}

/*
================
gateConsumed

Whether the installed gate consumed a request.
================
*/
func (h *Hub) gateConsumed(s *Session, opcode uint16, payload []byte) bool {
	gate := h.requestGate.Load()
	return gate != nil && (*gate)(s, opcode, payload)
}
