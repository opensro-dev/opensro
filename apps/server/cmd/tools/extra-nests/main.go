/*
===========================================================================

extra-nests - generates the extra-nest tables (port-only, not native)

Writes the two tables the extra-nest switches append (monster/nest_copies.go):

  - the Ch'in Tomb floors (SRO_JANGAN_CAVE_EXTRA_NESTS), anchors among the
    floors' walkable cell centres (movement.CaveFloorPoints); a copy's cap
    is half its source's, at least minCaveCopyCap;
  - Alexandria's field (SRO_ALEXANDRIA_EXTRA_NESTS), anchors on a grid of
    half the spacing over every region holding a cap-110 field nest, kept
    where the terrain is walkable (WalkableTerrainHeightAt); a copy holds
    monster.AlexandriaFieldNestCount.

On each ground, a candidate at least -spacing units from every nest and
every anchor taken before it becomes an anchor, in candidate order, and
copies the nearest ordinary nest of that ground (live, respawning, not
unique). Cave distances weigh height double, so a cell on another storey
of the same floor counts as farther; the field compares in plan, in the
world frame, across regions.

The tool reads the server game data with the cap-110 field at its fullest
(SRO_ALEXANDRIA, SRO_CAP110_LEVEL100 on, set here): the loader leaves out
the copies of level-100 nests while that switch is off.

	go run ./cmd/tools/extra-nests -data <server-game-data> \
		-cave internal/game/world/monster/data/jangan_cave_extra_nests.tsv \
		-alexandria internal/game/world/monster/data/alexandria_extra_nests.tsv

===========================================================================
*/
package main

import (
	"bufio"
	"flag"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"sort"

	"opensro.online/server/internal/game/world/alexandria"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
)

// caveFloors are the Ch'in Tomb floors that hold ordinary nests, among the
// regions the cave respawn rule names (simulation.janganCaveRegion).
var caveFloors = []uint16{32772, 32773, 32774, 32775}

// defaultSpacing is the owner's choice after an in-game pass (2026-12-04):
// 600 left the grounds a little empty, 400 crowded them.
const defaultSpacing = 500

// caveHeightWeight is how much a height difference counts on a cave floor.
const caveHeightWeight = 2

// minCaveCopyCap is the smallest live cap a cave copy gets.
const minCaveCopyCap = 3

// outdoorRegionSize is one outdoor region's side in world units.
const outdoorRegionSize = 1920

// gridDivisions is how many grid steps one spacing spans outdoors.
const gridDivisions = 2

type anchor struct {
	x, y, z float64
}

// ground is one hunting ground during generation: the nests a copy may
// clone, where nests stand in the ground's frame, and the anchors taken.
type ground struct {
	t       monster.Template
	sources []monster.NestRow
	place   func(monster.NestRow) anchor
	limit   func(monster.NestRow) int
	taken   []anchor
	spacing float64
	out     *bufio.Writer
	written int
}

/*
================
distance
================
*/
func distance(a, b anchor) float64 {
	dy := (a.y - b.y) * caveHeightWeight
	return math.Sqrt((a.x-b.x)*(a.x-b.x) + dy*dy + (a.z-b.z)*(a.z-b.z))
}

/*
================
caveAnchor and fieldAnchor

A cave floor is one region, so its frame is the floor's; the field spans
regions and compares in the world frame, in plan.
================
*/
func caveAnchor(nest monster.NestRow) anchor { return anchor{nest.X, nest.Y, nest.Z} }

func fieldAnchor(nest monster.NestRow) anchor { return outdoorAnchor(nest.RegionID, nest.X, nest.Z) }

func outdoorAnchor(region uint16, x, z float64) anchor {
	return anchor{
		float64(simulation.SectorX(region))*outdoorRegionSize + x,
		0,
		float64(simulation.SectorY(region))*outdoorRegionSize + z,
	}
}

/*
================
newGround

nests are every live nest standing on the ground.
================
*/
func newGround(t monster.Template, nests []monster.NestRow, place func(monster.NestRow) anchor, out *bufio.Writer) *ground {
	g := &ground{t: t, place: place, out: out}
	for _, nest := range nests {
		g.taken = append(g.taken, place(nest))
		if nest.Respawn && !monster.NestIsUnique(nest, t.Refs[nest.RefObjID]) {
			g.sources = append(g.sources, nest)
		}
	}
	return g
}

/*
================
ground.offer

Takes the candidate at when it stands at least the spacing from every
anchor: writes a copy of the nearest source standing at (region, x, y, z).
================
*/
func (g *ground) offer(at anchor, region uint16, x, y, z float64) {
	if len(g.sources) == 0 {
		return
	}
	for _, other := range g.taken {
		if distance(at, other) < g.spacing {
			return
		}
	}
	g.taken = append(g.taken, at)
	source, best := g.sources[0], math.Inf(1)
	for _, nest := range g.sources {
		if d := distance(at, g.place(nest)); d < best {
			source, best = nest, d
		}
	}
	// The source anchor keeps full precision: the loader keys it as the
	// population evidence does (nativeAnchorTenth), which a printed tenth
	// can round across.
	fmt.Fprintf(g.out, "%s\t%d\t%v\t%v\t%v\t%d\t%.1f\t%.1f\t%.1f\t%d\n",
		g.t.Refs[source.RefObjID].Codename, source.RegionID, source.X, source.Y, source.Z,
		region, x, y, z, g.limit(source))
	g.written++
}

/*
================
writeCave
================
*/
func writeCave(t monster.Template, v *movement.WaterValidator, spacing float64, out *bufio.Writer) {
	for _, region := range caveFloors {
		var nests []monster.NestRow
		for _, nest := range t.Nests {
			if nest.RegionID == region && nest.InstanceLimit() > 0 {
				nests = append(nests, nest)
			}
		}
		g := newGround(t, nests, caveAnchor, out)
		g.spacing = spacing
		g.limit = func(source monster.NestRow) int { return max((source.InstanceLimit()+1)/2, minCaveCopyCap) }
		for _, point := range v.CaveFloorPoints(region) {
			g.offer(anchor{point[0], point[1], point[2]}, region, point[0], point[1], point[2])
		}
		fmt.Printf("cave floor %d: +%d nests\n", region, g.written)
	}
}

/*
================
writeAlexandria

field is the cap-110 layer's own nests: their regions bound the grid.
================
*/
func writeAlexandria(t monster.Template, field []monster.NestRow, v *movement.WaterValidator, spacing float64, out *bufio.Writer) {
	regionSet := map[uint16]bool{}
	for _, nest := range field {
		regionSet[nest.RegionID] = true
	}
	regions := make([]uint16, 0, len(regionSet))
	for region := range regionSet {
		regions = append(regions, region)
	}
	sort.Slice(regions, func(i, j int) bool { return regions[i] < regions[j] })
	g := newGround(t, field, fieldAnchor, out)
	g.spacing = spacing
	g.limit = func(monster.NestRow) int { return monster.AlexandriaFieldNestCount }
	step := spacing / gridDivisions
	for _, region := range regions {
		for x := step / 2; x < outdoorRegionSize; x += step {
			offerColumn(g, v, region, x, step)
		}
	}
	fmt.Printf("Alexandria field: +%d nests\n", g.written)
}

/*
================
offerColumn
================
*/
func offerColumn(g *ground, v *movement.WaterValidator, region uint16, x, step float64) {
	for z := step / 2; z < outdoorRegionSize; z += step {
		if y, ok := v.WalkableTerrainHeightAt(region, x, z); ok {
			g.offer(outdoorAnchor(region, x, z), region, x, y, z)
		}
	}
}

/*
================
writeTable
================
*/
func writeTable(path, title string, spacing float64, write func(*bufio.Writer)) error {
	file, err := os.Create(path)
	if err != nil {
		return err
	}
	out := bufio.NewWriter(file)
	fmt.Fprintf(out, "# Generated by cmd/tools/extra-nests -spacing %.0f; do not edit.\n", spacing)
	fmt.Fprintf(out, "# %s (port-only, not native): each row copies a native nest to empty ground.\n", title)
	fmt.Fprintln(out, "# sourceCodename\tsourceRegion\tsourceX\tsourceY\tsourceZ\tregion\tx\ty\tz\tmaxCount")
	write(out)
	if err := out.Flush(); err != nil {
		return err
	}
	return file.Close()
}

/*
================
run
================
*/
func run(data, cavePath, alexandriaPath string, spacing float64) error {
	for _, env := range []string{alexandria.EnvAlexandria, monster.EnvCap110Level100} {
		if err := os.Setenv(env, "on"); err != nil {
			return err
		}
	}
	textdata := filepath.Join(data, "textdata")
	base := monster.LoadTemplate(textdata)
	withField, err := monster.AppendCap110(base, textdata, true)
	if err != nil {
		return err
	}
	var field []monster.NestRow
	for _, nest := range withField.Nests[len(base.Nests):] {
		if nest.InstanceLimit() > 0 {
			field = append(field, nest)
		}
	}
	t, err := withField.WithQinShiTomb(textdata)
	if err != nil {
		return err
	}
	v := movement.NewAuthorityValidator(filepath.Join(data, "world-authority"))
	if err := writeTable(cavePath, "Extra Ch'in Tomb nests, SRO_JANGAN_CAVE_EXTRA_NESTS", spacing, func(out *bufio.Writer) { writeCave(t, v, spacing, out) }); err != nil {
		return err
	}
	return writeTable(alexandriaPath, "Extra Alexandria field nests, SRO_ALEXANDRIA_EXTRA_NESTS", spacing, func(out *bufio.Writer) { writeAlexandria(t, field, v, spacing, out) })
}

func main() {
	data := flag.String("data", "", "server game data root (holds textdata and world-authority)")
	cavePath := flag.String("cave", "", "cave table to write (internal/game/world/monster/data/jangan_cave_extra_nests.tsv)")
	alexandriaPath := flag.String("alexandria", "", "field table to write (internal/game/world/monster/data/alexandria_extra_nests.tsv)")
	spacing := flag.Float64("spacing", defaultSpacing, "smallest distance between two nests, world units")
	flag.Parse()
	if *data == "" || *cavePath == "" || *alexandriaPath == "" || *spacing <= 0 {
		flag.Usage()
		os.Exit(2)
	}
	if err := run(*data, *cavePath, *alexandriaPath, *spacing); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
