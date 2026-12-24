/*
===========================================================================

monstersummonrefs.go - the unique encounter's monster reference closure

Unique encounters summon creatures (and their _L2/_L3 variants) that have
no npcpos nest. The closure joins them to the template's spawnable set
before network admission. What the browser can draw is wider: every
creatable monster rides the public reference file (#369).

===========================================================================
*/
package enterworld

import (
	"fmt"
	"sort"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
WithMonsterSummonReferences

Sets template.SummonRefs to every unique-policy reference plus the summon
children of their default skills, transitively, and the Enraged uniques'
raised summons. Computed before network
admission: omitting a summoned creature from the initial mirror makes a
valid later spawn disappear in the client.
================
*/
func WithMonsterSummonReferences(template monster.Template, skills SkillDataSource) (monster.Template, error) {
	var seeds []uint32
	for id, ref := range template.Refs {
		if monster.UniqueSummonPolicy(ref.BaseCodename()) != monster.NoSummonPolicy || monster.IsTemplePillar(ref.BaseCodename()) {
			seeds = append(seeds, id)
		}
	}
	refs, err := MonsterSummonClosure(template, skills, seeds)
	if err != nil {
		return template, err
	}
	// The raised summons of the Enraged uniques (SRO_SERVER_MISSIONS, F40.1)
	// stream like any child: no default skill names them, so they join here.
	for _, raised := range template.EnragedSummons {
		refs = append(refs, raised)
	}
	sort.Slice(refs, func(i, j int) bool { return refs[i] < refs[j] })
	template.SummonRefs = refs
	return template, nil
}

/*
================
MonsterSummonClosure

The seeds plus the summon children of their default skills, transitively,
in RefObjID order. The client roster seeds it with every unique-policy
reference (WithMonsterSummonReferences); the catalogue seeds it with the
uniques the shard actually places, so a variant no nest holds summons
nothing into the list.
================
*/
func MonsterSummonClosure(template monster.Template, skills SkillDataSource, seeds []uint32) ([]uint32, error) {
	seen := map[uint32]bool{}
	var pending []uint32
	for _, id := range seeds {
		if !seen[id] {
			seen[id] = true
			pending = append(pending, id)
		}
	}
	if len(pending) > 0 && skills == nil {
		return nil, fmt.Errorf("unique encounter roster requires skill data")
	}
	for i := 0; i < len(pending); i++ {
		ref := template.Refs[pending[i]]
		for _, id := range ref.DefaultSkillIDs {
			if id == 0 {
				continue
			}
			skill, ok := skills.SkillByID(id)
			if !ok {
				return nil, fmt.Errorf("monster %s has missing default skill %d", ref.Codename, id)
			}
			if !skill.Summon.Present {
				continue
			}
			for _, entry := range skill.Summon.Entries {
				if entry.RefObjID == 0 {
					continue
				}
				if _, ok := template.Refs[entry.RefObjID]; !ok {
					return nil, missingSummonReference(ref.Codename, id, entry.RefObjID)
				}
				if !seen[entry.RefObjID] {
					seen[entry.RefObjID] = true
					pending = append(pending, entry.RefObjID)
				}
			}
		}
	}
	sort.Slice(pending, func(i, j int) bool { return pending[i] < pending[j] })
	return pending, nil
}

/*
================
missingSummonReference

The closure's refusal for a summon whose child the template does not hold.
A Qin-Shi Emperor Tomb kind is missing because SRO_QINSHI_TOMB is off: the
later content stages its summoning skills against the tomb overlay the boot
appends only while the tomb is on, so the refusal names the switch instead
of leaving the admin to find which content took the kind (#5001).
================
*/
func missingSummonReference(codename string, skill uint32, refObjID uint32) error {
	if !monster.QinShiTombFromEnv() && monster.QinShiTombOverlayRef(refObjID) {
		return fmt.Errorf("monster %s summon %d has missing reference %d, a Qin-Shi Emperor Tomb kind: the data tree holds the later content that summons it and %s is off, so turn the tomb on or serve a tree built with it off",
			codename, skill, refObjID, monster.EnvQinShiTomb)
	}
	return fmt.Errorf("monster %s summon %d has missing reference %d", codename, skill, refObjID)
}
