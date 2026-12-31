/*
===========================================================================

enraged_unique.go - the Enraged unique's spawn with its aura

Port-only, custom (SRO_SERVER_MISSIONS, Enraged Unique Hunt). The aura
an Enraged unique wears (F34, pending the owner's visual approval) is a
linked skill effect its spawn row carries, so every viewer that sees the
unique appear sees it wearing the effect, with no broadcast. Its
instance token comes from the cast token counter, the one every live
linked effect draws from, so it never collides with another effect.

===========================================================================
*/
package action

import (
	"sync/atomic"

	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
Runtime.SpawnEnraged

Places the variant, wearing auraSkillID when nonzero. The gid, or false
when the population refused the point.
================
*/
func (rt *Runtime) SpawnEnraged(request simulation.EnragedSpawn, auraSkillID uint32) (uint32, bool) {
	if rt.Monsters == nil {
		return 0, false
	}
	if auraSkillID != 0 {
		token := atomic.AddUint32(&rt.castTokenCounter, 1)
		if token == 0 {
			token = atomic.AddUint32(&rt.castTokenCounter, 1)
		}
		request.Aura = monster.AttachedSkill{SkillID: auraSkillID, Token: token}
	}
	return rt.Monsters.SpawnEnraged(request)
}
