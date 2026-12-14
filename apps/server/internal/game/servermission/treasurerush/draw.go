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

===========================================================================
*/
package treasurerush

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
proportional to its weight among the entries not yet chosen. The caller
validated draws <= len(table) and every weight > 0.
================
*/
func drawContents(table []LootEntry, draws int, random func(int) int) []Reward {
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
		out = append(out, Reward{Codename: left[index].Codename, Quantity: left[index].Quantity})
		left = append(left[:index], left[index+1:]...)
	}
	return out
}
