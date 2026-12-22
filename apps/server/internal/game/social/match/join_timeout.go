/*
===========================================================================

join_timeout.go - retire join requests the listing owner never answered

===========================================================================
*/
package match

// joinNoReplyAfterMs is how long the server waits for the owner's answer. The
// owner's client answers no-reply by itself after 10 s (party) or 15 s
// (mentor), so this only ends a request that client will never answer: its
// player changed worlds with the prompt open, or it shows no prompt at all.
const joinNoReplyAfterMs = 20_000

/*
================
expire

Removes and returns the requests parked joinNoReplyAfterMs or longer.
================
*/
func (t *joinTable) expire(nowMs int64) []pendingJoin {
	t.mu.Lock()
	defer t.mu.Unlock()
	var expired []pendingJoin
	for key, pending := range t.byOwner {
		if nowMs-pending.parkedAtMs < joinNoReplyAfterMs {
			continue
		}
		expired = append(expired, pending)
		delete(t.byOwner, key)
	}
	return expired
}

/*
================
ExpireJoinRequests

Answers no-reply to every joiner whose request ran out, on the mission
clock. The joiner's client blocks the whole matching window until its
answer arrives (BR-261221-0624-2CB5). A later answer from the owner finds
no request and changes nothing.
================
*/
func (r *Runtime) ExpireJoinRequests(nowMs int64) {
	for _, pending := range r.joins.expire(nowMs) {
		r.ackDisplaced(pending)
	}
}
