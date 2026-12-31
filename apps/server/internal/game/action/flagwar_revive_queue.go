/*
===========================================================================
flagwar_revive_queue.go - a fallen player's requested return to camp

One wait per life and resident. The match tick gathers only due records,
then takes the division door before inspecting the match and reviving.
===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const flagWarReviveDelayMs = 30_000

/*
================
flagWarRebirthRequest

The request starts the clock. Repeated clicks keep the first deadline.
An ended or retiring match uses the existing return to town.
================
*/
func (rt *Runtime) flagWarRebirthRequest(division string, c *enterworld.Character) (OpResult, bool) {
	m := rt.flagWarResidentMatch(division, c)
	if m == nil || rt.instanceWorldRetiring(division, m.lease) {
		return OpResult{}, false
	}
	now := rt.Now().UnixMilli()
	alive := true
	rt.deps.Read(division, func() { alive = enterworld.CharacterAlive(c) })
	life := rt.liveWorld(simulation.WorldKey(division, c.Name), c, now).LifeRevision
	m.mu.Lock()
	defer m.mu.Unlock()
	p := m.activeParticipant(c, now)
	if p == nil {
		return OpResult{}, false
	}
	if alive || (p.reviveAt != 0 && p.reviveLife == life) {
		return OpResult{}, true
	}
	p.reviveAt, p.reviveLife = now+flagWarReviveDelayMs, life
	return OpResult{Frames: []wire.Frame{{Opcode: wire.OpFlagWarEvent, Payload: wire.EncodeFlagWarEventSubtype(wire.FlagWarCampWait)}}}, true
}

/*
================
flagWarReviveDue

Called with no locks held. Poll in roster order without allocating a
queue or taking any division locks while no requests are due.
================
*/
func (rt *Runtime) flagWarReviveDue(m *flagWarMatch, nowMs int64) []simulation.DivisionFrames {
	m.mu.Lock()
	var due []FlagWarRegistrant
	if m.closeMs == 0 && nowMs < m.endsMs {
		for _, id := range m.order {
			p := m.participants[id]
			if p != nil && p.entered && p.reviveAt != 0 && nowMs >= p.reviveAt {
				due = append(due, p.registrant)
			}
		}
	}
	m.mu.Unlock()
	var out []simulation.DivisionFrames
	for _, row := range due {
		result := rt.flagWarReviveOne(m, row, nowMs)
		// Camp re-entry starts with ResetClient. Send it through the scene
		// reset path so the observer set and sent equipment references are
		// rebuilt along with the client's cleared actor catalogue.
		if len(result.Frames) > 0 && rt.PushCharacterFrames != nil {
			if m.participants[row.CharacterID].bot == nil {
				rt.PushCharacterFrames(m.division, row.Name, result.Frames)
			}
			result.Frames = nil
		}
		out = append(out, campRevivalFrames(m.division, row.CharacterID, row.Gid, result)...)
	}
	return out
}

/*
================
flagWarReviveOne

The original resident, the same death, and a live match must all
still agree. A lost lease must never turn this into a town teleport.
================
*/
func (rt *Runtime) flagWarReviveOne(m *flagWarMatch, row FlagWarRegistrant, nowMs int64) OpResult {
	unlock := rt.lockDivision(m.division)
	defer unlock()
	c := rt.findCharacter(m.division, row.Name)
	if c == nil || c.ID != row.CharacterID || rt.flagWarResidentMatch(m.division, c) != m || rt.instanceWorldRetiring(m.division, m.lease) {
		return OpResult{}
	}
	m.mu.Lock()
	p := m.activeParticipant(c, nowMs)
	if p == nil || p.reviveAt == 0 || p.reviveAt > nowMs {
		m.mu.Unlock()
		return OpResult{}
	}
	life := p.reviveLife
	p.reviveAt = 0
	m.mu.Unlock()
	if rt.liveWorld(simulation.WorldKey(m.division, c.Name), c, nowMs).LifeRevision != life {
		return OpResult{}
	}
	plan, _, ready := rt.planRebirth(m.division, c, wire.RebirthAtSpecifiedPoint, false)
	if !ready || plan.camp != m {
		return OpResult{}
	}
	return rt.commitRebirth(m.division, c, plan)
}
