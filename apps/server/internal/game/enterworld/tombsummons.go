/*
===========================================================================

tombsummons.go - summoners outside the tomb that call the tomb's kinds

Port-only, not native. The Qin-Shi tomb's monsters and their skills are a
server overlay (monster/qinshi_tomb.go) that SRO_QINSHI_TOMB switches on.
A tree built with that switch on leaves the overlay's kinds to the server,
so its Rigid Black Snake (scripts/content/rigid_import.py) summons them by
the overlay's identities. A server that runs such a tree with the tomb off
still needs those kinds and their skills: without them the summon closure
refuses the bootstrap. It gets the references alone, as the survival arena
does: no nest, no door.

===========================================================================
*/
package enterworld

import (
	"os"

	"opensro.online/server/internal/game/sookarena"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
summonsTombKind

Reports whether a skill's summon names a kind the tomb overlay owns.
================
*/
func summonsTombKind(summon monster.SummonSkill) bool {
	if !summon.Present {
		return false
	}
	for _, entry := range summon.Entries {
		if monster.IsQinShiTombKind(entry.RefObjID) {
			return true
		}
	}
	return false
}

/*
================
SummonsTombKinds

Reports whether the tree's own skills, not the overlay's, summon the tomb
overlay's kinds. Such a table carries the overlay's skills with any switch
position; the population needs the overlay's references with it.
================
*/
func (t *TextdataSkills) SummonsTombKinds() bool {
	t.once.Do(t.load)
	return t.tombSummons
}

/*
================
withTombPopulation

The tomb's part of the bootstrap population: its references and nests while
SRO_QINSHI_TOMB is on, its references alone while the survival arena or a
summoner outside the tomb needs them, and nothing on a native tree.
================
*/
func withTombPopulation(template monster.Template, skills *TextdataSkills, textdataDir string) (monster.Template, error) {
	if monster.QinShiTombFromEnv() {
		withTomb, err := template.WithQinShiTomb(textdataDir)
		if err != nil {
			return template, err
		}
		// Port-only, not native: copies of tomb nests in the floors'
		// walkable gaps (monster/jangan_cave_nests.go).
		return withTomb.WithJanganCaveExtraNests(monster.JanganCaveExtraNestsEnabled())
	}
	if sookarena.Enabled(os.Getenv(sookarena.Env)) || skills.SummonsTombKinds() {
		return template.WithQinShiArenaRefs(textdataDir)
	}
	return template, nil
}
