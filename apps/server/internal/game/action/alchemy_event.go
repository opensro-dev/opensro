/*
===========================================================================

alchemy_event.go - a reward event's bonus on equipment reinforcement

Port-only, custom (SRO_SERVER_MISSIONS). A Server Mission reward event
(Blacksmith's Blessing, servermission/blacksmithblessing) raises every
equipment reinforcement's success chance in its division for a while.
The reinforcement asks the event for its bonus at the attempt's own
server instant, inside the attempt's door, so an expired instance never
grants one even before the engine's next step ends it. The bonus joins
the chance after the whole native calculation (alchemy.ReinforceBonus).

After a committed attempt that ran under the bonus, the event is told
the outcome for its statistics; they never feed back into a roll. With
the switch off ReinforceEvent is nil: no bonus, no statistics.

===========================================================================
*/
package action

import "opensro.online/server/internal/game/item/alchemy"

/*
================
ReinforceEvent

ReinforceBonus is the bonus in force in division at nowMs, in whole
percentage points (0: none); it must answer in constant time. It runs
inside the character door, under the division lock. ReinforceDone gets
a committed attempt that ran under a bonus (result.EventBonus > 0).
================
*/
type ReinforceEvent interface {
	ReinforceBonus(division string, nowMs int64) int
	ReinforceDone(division string, result alchemy.Outcome)
}

/*
================
Runtime.reinforceEventBonus
================
*/
func (rt *Runtime) reinforceEventBonus(division string, nowMs int64) int {
	if rt.ReinforceEvent == nil {
		return 0
	}
	return rt.ReinforceEvent.ReinforceBonus(division, nowMs)
}

/*
================
Runtime.reinforceEventDone
================
*/
func (rt *Runtime) reinforceEventDone(division string, result alchemy.Outcome) {
	if rt.ReinforceEvent == nil || result.EventBonus <= 0 {
		return
	}
	rt.ReinforceEvent.ReinforceDone(division, result)
}

/*
================
KillExpEvent

KillExpBonus is the reward event's EXP and SP bonus on monster kills in
force in division at nowMs, in percent of the kill's own award (0:
none); it must answer in constant time. Port-only, custom
(SRO_SERVER_MISSIONS, Blacksmith's Blessing's expBonusPercent): with the
switch off KillExpEvent is nil and kills are native.
================
*/
type KillExpEvent interface {
	KillExpBonus(division string, nowMs int64) int
}

/*
================
Runtime.killExpEventBonus

The event's bonus on the kill's own award (base, baseSkill), added to
what the award already carries, as the winter Snow Flake Event's.
================
*/
func (rt *Runtime) killExpEventBonus(division string, base, baseSkill, exp, skillExp int64, nowMs int64) (int64, int64) {
	if rt.KillExpEvent == nil {
		return exp, skillExp
	}
	percent := int64(rt.KillExpEvent.KillExpBonus(division, nowMs))
	if percent <= 0 {
		return exp, skillExp
	}
	if base > 0 {
		exp += base * percent / 100
	}
	if baseSkill > 0 {
		skillExp += baseSkill * percent / 100
	}
	return exp, skillExp
}
