/*
===========================================================================

draw.go - the Treasure Rush's random choices

Port-only, custom. Two draws, both pure over the handler's random
source so the tests can pin them:

  - the regions: a bag of the configured regions, drawn without
    repeats until it is empty, then refilled (never starting with the
    region just drawn when there is another). Each event starts with a
    full bag, so a new event may revisit any region.
  - a chest's contents: Draws entries of its table, weighted, without
    replacement, so one chest never holds one item twice.
  - in hunting grounds: a wave's grounds, distinct and away from the
    last wave's, and its rarities dealt evenly over them.

===========================================================================
*/
package treasurerush

import (
	"slices"
	"strings"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
drawRegion

Takes one region index out of the bag, refilling it first when empty.
last is the region drawn before (-1: none).
================
*/
func drawRegion(bag []int, regions, last int, random func(int) int) (int, []int) {
	if len(bag) == 0 {
		bag = make([]int, 0, regions)
		for i := range regions {
			bag = append(bag, i)
		}
	}
	candidates := len(bag)
	pick := random(candidates)
	if bag[pick] == last && candidates > 1 {
		// A refilled bag never repeats the region that just ran.
		pick = (pick + 1 + random(candidates-1)) % candidates
	}
	region := bag[pick]
	rest := append(append([]int(nil), bag[:pick]...), bag[pick+1:]...)
	return region, rest
}

/*
================
drawContents

draws distinct entries of the table, each chosen with probability
proportional to its weight among the entries not yet chosen; a pool
entry then hands out one of its models, uniformly, at its quantity. The
caller validated draws <= len(table), every weight > 0 and every pool.
================
*/
func drawContents(table []LootEntry, pools map[string][]string, draws int, random func(int) int) []Reward {
	left := append([]LootEntry(nil), table...)
	out := make([]Reward, 0, draws)
	for range draws {
		if len(left) == 0 {
			break
		}
		total := 0
		for _, entry := range left {
			total += entry.Weight
		}
		roll := random(total)
		index := 0
		for ; index < len(left)-1; index++ {
			if roll < left[index].Weight {
				break
			}
			roll -= left[index].Weight
		}
		models := left[index].models(pools)
		out = append(out, Reward{Codename: models[random(len(models))], Quantity: left[index].Quantity})
		left = append(left[:index], left[index+1:]...)
	}
	return out
}

/*
================
drawGrounds

want distinct grounds among the candidates, uniformly, leaving out the
previous wave's while enough others remain; fewer when fewer exist.
================
*/
func drawGrounds(candidates, previous []waveGround, want int, random func(int) int) []waveGround {
	fresh := make([]waveGround, 0, len(candidates))
	for _, ground := range candidates {
		if !slices.Contains(previous, ground) {
			fresh = append(fresh, ground)
		}
	}
	pool := candidates
	if len(fresh) >= want {
		pool = fresh
	}
	pool = slices.Clone(pool)
	drawn := make([]waveGround, 0, min(want, len(pool)))
	for len(drawn) < want && len(pool) > 0 {
		pick := random(len(pool))
		drawn = append(drawn, pool[pick])
		pool = slices.Delete(pool, pick, pick+1)
	}
	return drawn
}

/*
================
dealRarities

Every rarity's chests, shuffled, then cut into grounds near-equal
parts, so which ground holds the Gold chests changes with every wave.
================
*/
func dealRarities(counts map[monster.TreasureRarity]int, grounds int, random func(int) int) [][]monster.TreasureRarity {
	var deck []monster.TreasureRarity
	for _, rarity := range monster.TreasureRarities {
		for range counts[rarity] {
			deck = append(deck, rarity)
		}
	}
	for i := len(deck) - 1; i > 0; i-- {
		j := random(i + 1)
		deck[i], deck[j] = deck[j], deck[i]
	}
	dealt := make([][]monster.TreasureRarity, grounds)
	for g := range grounds {
		dealt[g] = deck[g*len(deck)/grounds : (g+1)*len(deck)/grounds]
	}
	return dealt
}

/*
================
joinNames

"Hotan", "Hotan and Jangan", "Hotan, Jangan and Samarkand".
================
*/
func joinNames(names []string) string {
	if len(names) < 2 {
		return strings.Join(names, "")
	}
	return strings.Join(names[:len(names)-1], ", ") + " and " + names[len(names)-1]
}
