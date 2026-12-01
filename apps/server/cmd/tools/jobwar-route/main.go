/*
===========================================================================

jobwar-route - turn a walked trace into a validated job war route

Port-only, not native (the job war, internal/game/jobwar). Reads the points a
GM traced, one JSON waypoint per line, and writes the route file the
job war data file names (routes.<name>.file). Every leg is checked with the monster planner
the Behemoth uses (movement.WaterValidator.MonsterChordClear, a clipped
straight chord; the server checks the written route with the same
planner at load, MonsterLegWalkable):

  - consecutive points are merged while one clear chord of at most
    -max-leg units joins them, so the route keeps few, straight legs;
  - a leg the chord cannot walk takes the planner's local detour
    (PlanMonsterRoute, the bounded A* the monster AI uses);
  - a leg neither can walk is kept and reported BLOCKED.

A point marked ferry is a departure dock: the leg to the next point is
the crossing and is not walked.

Usage:

	go run ./cmd/tools/jobwar-route -authority <server-game-data>/world-authority \
		-in temp/jobwar-record.txt -out temp/jobwar-route.json

===========================================================================
*/
package main

import (
	"bufio"
	"encoding/json"
	"flag"
	"fmt"
	"math"
	"os"
	"strings"

	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
poseOf

The monster planner's pose for a waypoint.
================
*/
func poseOf(w jobwar.Waypoint) monster.Pose {
	return monster.Pose{RegionID: w.Region, X: float64(w.X), Y: float64(w.Y), Z: float64(w.Z)}
}

/*
================
fromPose
================
*/
func fromPose(p monster.Pose) jobwar.Waypoint {
	return jobwar.Waypoint{Region: p.RegionID, X: float32(math.Round(p.X)), Y: float32(math.Round(p.Y)), Z: float32(math.Round(p.Z))}
}

/*
================
distance
================
*/
func distance(a, b monster.Pose) float64 {
	return simulation.WorldDistance2D(simulation.Spawn{RegionID: a.RegionID, X: a.X, Z: a.Z}, simulation.Spawn{RegionID: b.RegionID, X: b.X, Z: b.Z})
}

/*
================
report

What the build did, for the closing summary.
================
*/
type report struct {
	in, out, detours, blocked int
	length                    float64
	notes                     []string
}

/*
================
main
================
*/
func main() {
	authority := flag.String("authority", "", "the server game data's world-authority directory")
	in := flag.String("in", "", "the traced points (one JSON waypoint per line)")
	out := flag.String("out", "", "the route file to write")
	maxLeg := flag.Float64("max-leg", 600, "the longest merged leg, in units")
	start := flag.String("start", "Donwhang south gate", "the first waypoint's name")
	end := flag.String("end", "Hotan", "the last waypoint's name")
	flag.Parse()
	if *authority == "" || *in == "" || *out == "" {
		flag.Usage()
		os.Exit(2)
	}
	points, err := readPoints(*in)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	v := movement.NewAuthorityValidator(*authority)
	route, r := build(v, points, *maxLeg)
	route[0].Name, route[len(route)-1].Name = *start, *end
	if err := writeRoute(*out, route); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	for _, note := range r.notes {
		fmt.Println(note)
	}
	fmt.Printf("%d traced points -> %d waypoints, %d detour leg(s), %d BLOCKED leg(s), %.0f units walked (%.1f min at 35 u/s)\n",
		r.in, r.out, r.detours, r.blocked, r.length, r.length/35/60)
	fmt.Printf("wrote %s\n", *out)
}

/*
================
readPoints
================
*/
func readPoints(path string) ([]jobwar.Waypoint, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	var points []jobwar.Waypoint
	scanner := bufio.NewScanner(file)
	for line := 1; scanner.Scan(); line++ {
		text := strings.TrimSuffix(strings.TrimSpace(scanner.Text()), ",")
		if text == "" || text == "[" || text == "]" {
			continue
		}
		var w jobwar.Waypoint
		if err := json.Unmarshal([]byte(text), &w); err != nil {
			return nil, fmt.Errorf("%s:%d: %w", path, line, err)
		}
		points = append(points, w)
	}
	if len(points) < 2 {
		return nil, fmt.Errorf("%s: %d points, want at least 2", path, len(points))
	}
	return points, scanner.Err()
}

/*
================
build

The route: each section between ferry crossings is walked from point to
point, merging points while one clear chord joins them.
================
*/
func build(v *movement.WaterValidator, points []jobwar.Waypoint, maxLeg float64) ([]jobwar.Waypoint, report) {
	r := report{in: len(points)}
	route := []jobwar.Waypoint{points[0]}
	for i := 0; i < len(points)-1; {
		here := points[i]
		if here.Ferry {
			// The crossing: the next point is the arrival dock.
			route[len(route)-1].Ferry = true
			route[len(route)-1].Name = "ferry departure dock"
			arrival := points[i+1]
			arrival.Name = "ferry arrival dock"
			route = append(route, arrival)
			r.notes = append(r.notes, fmt.Sprintf("ferry: region %d (%.0f, %.0f) -> region %d (%.0f, %.0f)",
				here.Region, here.X, here.Z, arrival.Region, arrival.X, arrival.Z))
			i++
			continue
		}
		// The farthest point a clear chord reaches, before a dock.
		next := i + 1
		for j := i + 2; j < len(points); j++ {
			if points[j-1].Ferry || distance(poseOf(here), poseOf(points[j])) > maxLeg || !v.MonsterChordClear(poseOf(here), poseOf(points[j])) {
				break
			}
			next = j
		}
		target := points[next]
		switch {
		case next > i+1 || v.MonsterChordClear(poseOf(here), poseOf(target)):
			route = append(route, target)
		default:
			detour := v.PlanMonsterRoute(poseOf(here), poseOf(target))
			if detour != nil && detour.Status() == monster.NavigationRouteReady {
				for k := 0; k < detour.Len(); k++ {
					route = append(route, fromPose(detour.Point(k)))
				}
				r.detours++
				r.notes = append(r.notes, fmt.Sprintf("detour: region %d (%.0f, %.0f) -> region %d (%.0f, %.0f) through %d point(s)",
					here.Region, here.X, here.Z, target.Region, target.X, target.Z, detour.Len()))
			} else {
				route = append(route, target)
				r.blocked++
				r.notes = append(r.notes, fmt.Sprintf("BLOCKED: region %d (%.0f, %.0f) -> region %d (%.0f, %.0f), %.0f units: neither the chord nor the local detour walks it",
					here.Region, here.X, here.Z, target.Region, target.X, target.Z, distance(poseOf(here), poseOf(target))))
			}
		}
		i = next
	}
	for k := 1; k < len(route); k++ {
		if !route[k-1].Ferry {
			r.length += distance(poseOf(route[k-1]), poseOf(route[k]))
		}
	}
	r.out = len(route)
	return route, r
}

/*
================
writeRoute
================
*/
func writeRoute(path string, route []jobwar.Waypoint) error {
	lines := make([]string, 0, len(route))
	for _, w := range route {
		line, err := json.Marshal(w)
		if err != nil {
			return err
		}
		lines = append(lines, "  "+string(line))
	}
	return os.WriteFile(path, []byte("[\n"+strings.Join(lines, ",\n")+"\n]\n"), 0o644)
}
