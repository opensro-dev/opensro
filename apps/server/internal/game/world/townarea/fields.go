/*
===========================================================================

fields.go - the field areas of regioninfo.txt (port-only, custom)

Treasure Rush (SRO_SERVER_MISSIONS) places a wave's chests anywhere in
one player-facing area: the field around a town ("Jangan" is the
#FIELD section 장안필드). The client's region list groups the outdoor
regions by area in its #FIELD sections, with the same rows as the
#TOWN sections (townarea.go): "x z ALL" for a whole region, "x z RECT
x0 z0 x1 z1" for a part of one.

A field keeps only its battlefield parts: a row on a protected region
(a safe zone) holds no field ground, as section.addRow already rules
for towns. The town areas themselves are the caller's to refuse
(Areas.Contains), since a field row may reach into a town's walls.

===========================================================================
*/
package townarea

import (
	"bufio"
	"bytes"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/text/encoding/korean"

	worldgeom "opensro.online/server/internal/game/world"
)

// fieldHeader starts a field section; its name is the next field.
const fieldHeader = "#FIELD"

// maxOutdoorSectorZ is the last outdoor sector row; above it the client's
// region ids name dungeons (section.addRow refuses them).
const maxOutdoorSectorZ = 0x7f

/*
================
Field

One #FIELD section's battlefield parts, in the continuous outdoor grid.
================
*/
type Field struct {
	Name  string
	areas []area
}

/*
================
LoadFields

The #FIELD sections of regioninfo.txt in the textdata directory, by
name.
================
*/
func LoadFields(textdataDir string) (map[string]*Field, error) {
	f, err := os.Open(filepath.Join(textdataDir, RegionInfoFile))
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return ParseFields(f)
}

/*
================
ParseFields

The file is CP949: the section names are kept as their UTF-8 reading.
A malformed row is an error, as for the towns. Two sections of one name
make one field.
================
*/
func ParseFields(r io.Reader) (map[string]*Field, error) {
	out := map[string]*Field{}
	var current *section
	var name string
	flush := func() {
		if current != nil && len(current.areas) > 0 {
			field := out[name]
			if field == nil {
				field = &Field{Name: name}
				out[name] = field
			}
			field.areas = append(field.areas, current.areas...)
		}
		current = nil
	}
	scanner := bufio.NewScanner(r)
	line := 0
	for scanner.Scan() {
		line++
		fields := strings.Split(string(bytes.TrimRight(scanner.Bytes(), "\r")), "\t")
		switch {
		case fields[0] == fieldHeader:
			flush()
			current, name = &section{}, sectionName(fields)
			continue
		case strings.HasPrefix(fields[0], "#"):
			flush()
			continue
		case strings.TrimSpace(fields[0]) == "":
			continue
		}
		if current == nil || !outdoorRow(fields) {
			// A dungeon's field section (돈황던젼, 진시황릉...) names
			// dungeon sectors: no outdoor ground for a field.
			continue
		}
		if err := current.addRow(fields); err != nil {
			return nil, fmt.Errorf("%s line %d: %w", RegionInfoFile, line, err)
		}
	}
	if err := scanner.Err(); err != nil {
		return nil, err
	}
	flush()
	for _, field := range out {
		field.dropStrays()
	}
	return out, nil
}

/*
================
Field.dropStrays

A sector with no neighbour of its field (within one sector on each
axis) is a stray row far from the area players know by that name: the
shipped Jangan field lists (182,89), nine sectors from the rest, and the
Eastern Europe field (182,87), a hundred away. The draw leaves them out.
================
*/
func (f *Field) dropStrays() {
	sectors := map[[2]int]bool{}
	for _, part := range f.areas {
		sectors[part.sector()] = true
	}
	kept := f.areas[:0]
	for _, part := range f.areas {
		if hasNeighbour(sectors, part.sector()) {
			kept = append(kept, part)
		}
	}
	f.areas = kept
}

/*
================
hasNeighbour
================
*/
func hasNeighbour(sectors map[[2]int]bool, at [2]int) bool {
	for dx := -1; dx <= 1; dx++ {
		for dz := -1; dz <= 1; dz++ {
			if (dx != 0 || dz != 0) && sectors[[2]int{at[0] + dx, at[1] + dz}] {
				return true
			}
		}
	}
	return false
}

/*
================
sectionName

A header's name, decoded from CP949: the operator file names a field
as the client spells it (장안필드).
================
*/
func sectionName(fields []string) string {
	if len(fields) < 2 {
		return ""
	}
	return decodeCP949(strings.TrimSpace(fields[1]))
}

/*
================
outdoorRow

Whether a row names an outdoor sector (x 0-255, z 0-127); a row that
does not read is left to addRow, which refuses it.
================
*/
func outdoorRow(fields []string) bool {
	if len(fields) < 2 {
		return true
	}
	numbers, err := atois(fields[:2])
	if err != nil {
		return true
	}
	return numbers[1] <= maxOutdoorSectorZ
}

/*
================
decodeCP949

The client's tables are CP949; EUC-KR decodes every Hangul syllable a
section name uses. A name that does not decode is kept as it is.
================
*/
func decodeCP949(raw string) string {
	decoded, err := korean.EUCKR.NewDecoder().String(raw)
	if err != nil {
		return raw
	}
	return decoded
}

/*
================
Field.Regions

The regions the field holds ground in, without repeats.
================
*/
func (f *Field) Regions() []uint16 {
	seen := map[uint16]bool{}
	var out []uint16
	for _, part := range f.areas {
		region := part.region()
		if !seen[region] {
			seen[region] = true
			out = append(out, region)
		}
	}
	return out
}

/*
================
Field.Sample

One point drawn uniformly over the field's ground: a part chosen by its
size, then a point in it. random returns a value in [0, 1).
================
*/
func (f *Field) Sample(random func() float64) (worldgeom.RegionXZ, bool) {
	total := 0.0
	for _, part := range f.areas {
		total += part.size()
	}
	if total <= 0 {
		return worldgeom.RegionXZ{}, false
	}
	pick := random() * total
	for _, part := range f.areas {
		pick -= part.size()
		if pick > 0 {
			continue
		}
		point := worldgeom.GridXZ{X: part.x0 + random()*(part.x1-part.x0), Z: part.z0 + random()*(part.z1-part.z0)}
		return worldgeom.LocalFromGrid(part.region(), point), true
	}
	return worldgeom.RegionXZ{}, false
}

/*
================
area.size
================
*/
func (a area) size() float64 {
	return (a.x1 - a.x0) * (a.z1 - a.z0)
}

/*
================
area.sector
================
*/
func (a area) sector() [2]int {
	return [2]int{int(math.Floor(a.x0 / worldgeom.OutdoorRegionSize)), int(math.Floor(a.z0 / worldgeom.OutdoorRegionSize))}
}

/*
================
area.region

The outdoor region a part lies in: a row names one region, so its low
corner's sector is that region.
================
*/
func (a area) region() uint16 {
	sector := a.sector()
	return worldgeom.RegionIDForSectors(sector[0], sector[1])
}
