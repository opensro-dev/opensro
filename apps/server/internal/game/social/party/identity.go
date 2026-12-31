/*
===========================================================================

identity.go - a party's stable key and its members' join times

Port-only, custom (SRO_SERVER_MISSIONS, the Enraged ranking; owner,
2026-12-22). The native server has no party identity beyond its object
(Snapshot.ObjectOrder, a reused address) and no join time. The Enraged
ranking needs both: damage counts for the party a hit was struck in,
whatever its leader later becomes, and a member is rewarded only after
a continuous tenure. So each party gets a key at its formation, kept
across leader changes and never reused in the process (a dissolved and
re-formed party is a new key), and each member the instant it entered;
leaving forgets it, so a rejoin starts a new tenure. Parties do not
survive a restart, and neither do these.

===========================================================================
*/
package party

import "time"

/*
================
Registry.nowMs

The registry clock: Now, or the wall clock.
================
*/
func (r *Registry) nowMs() int64 {
	if r.Now != nil {
		return r.Now()
	}
	return time.Now().UnixMilli()
}

/*
================
Registry.stampFormationLocked

A new party's key and its two founders' join time. Callers hold r.mu.
================
*/
func (r *Registry) stampFormationLocked(p *partyState, leader, second Member) {
	r.lastKey++
	now := r.nowMs()
	p.key = r.lastKey
	p.joinedAtMs = map[uint32]int64{leader.MemberID: now, second.MemberID: now}
}

/*
================
Registry.KeyOf

The key of the party member gid belongs to in the division, 0 when it
is in none. The Enraged ledger asks it at every hit on an Enraged
unique, so the damage counts for the party it was struck in.
================
*/
func (r *Registry) KeyOf(divisionID string, gid uint32) uint64 {
	r.mu.Lock()
	defer r.mu.Unlock()
	if p := r.partyByGIDLocked(divisionID, gid); p != nil {
		return p.key
	}
	return 0
}

/*
================
Registry.partyByGIDLocked

Find the roster by actor identity when no current name is available.
================
*/
func (r *Registry) partyByGIDLocked(divisionID string, gid uint32) *partyState {
	for _, p := range r.byKey {
		if p.divisionID != divisionID {
			continue
		}
		if p.hasMemberGID(gid) {
			return p
		}
	}
	return nil
}

/*
================
Registry.MemberSetFor

Copy only the caster's roster. A stale name must never select another
actor's party. The returned set belongs to the caller.
================
*/
func (r *Registry) MemberSetFor(divisionID, name string, gid uint32) map[uint32]bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	p := r.byKey[memberKey(divisionID, name)]
	if p == nil || !p.hasMemberGID(gid) {
		p = r.partyByGIDLocked(divisionID, gid)
	}
	if p == nil {
		return map[uint32]bool{}
	}
	out := make(map[uint32]bool, len(p.members))
	for _, member := range p.members {
		out[member.MemberID] = true
	}
	return out
}

/*
================
partyState.hasMemberGID

Join times are indexed by member ID for the lifetime of each membership.
================
*/
func (p *partyState) hasMemberGID(gid uint32) bool {
	_, joined := p.joinedAtMs[gid]
	return joined
}
