/*
===========================================================================

route.go - the route file: waypoints, parsing and the walk's duration

A route is the JSON list a GM traced and the jobwar-route tool built:
[{name?, region, x, y, z, ferry?}]. A waypoint marked ferry is a departure
dock: the next waypoint is the arrival dock and the leg between them is
the crossing, not walked. The route tool and the event share this type.

Port-only, not native.

===========================================================================
*/
package jobwar

import (
	"errors"
	"fmt"
	"time"

	"opensro.online/server/internal/game/world"
)

// minRoutePoints is the fewest waypoints that make a walk.
const minRoutePoints = 2

/*
================
Waypoint

One route point. Ferry marks a departure dock.
================
*/
type Waypoint struct {
	Name   string  `json:"name,omitempty"`
	Region uint16  `json:"region"`
	X      float32 `json:"x"`
	Y      float32 `json:"y"`
	Z      float32 `json:"z"`
	Ferry  bool    `json:"ferry,omitempty"`
}

/*
================
Waypoint.Position

The point as the world geometry reads it (region, x, z).
================
*/
func (w Waypoint) Position() world.RegionXZ {
	return world.RegionXZ{RegionID: w.Region, X: float64(w.X), Z: float64(w.Z)}
}

/*
================
ParseRoute

Parses a route file, strictly: unknown keys and trailing data refuse, at
least two points are required, and the last may not be a ferry dock (no
arrival dock would follow it).
================
*/
func ParseRoute(data []byte) ([]Waypoint, error) {
	var route []Waypoint
	if err := decodeStrict(data, &route); err != nil {
		return nil, fmt.Errorf("jobwar route: %w", err)
	}
	if len(route) < minRoutePoints {
		return nil, fmt.Errorf("jobwar route: %d waypoints, want at least %d", len(route), minRoutePoints)
	}
	if route[len(route)-1].Ferry {
		return nil, errors.New("jobwar route: the last waypoint is a ferry dock with no arrival dock after it")
	}
	return route, nil
}

/*
================
EstimateDuration

How long one run takes: the walked legs at speed (units per second), plus
ferryWaitS for every crossing. The leg leaving a ferry dock is the
crossing and adds no walking.
================
*/
func EstimateDuration(wps []Waypoint, speed float64, ferryWaitS int) time.Duration {
	if speed <= 0 {
		return 0
	}
	walked, ferries := 0.0, 0
	for i := 1; i < len(wps); i++ {
		if wps[i-1].Ferry {
			ferries++
			continue
		}
		walked += world.Distance(wps[i-1].Position(), wps[i].Position())
	}
	seconds := walked/speed + float64(ferries*ferryWaitS)
	return time.Duration(seconds * float64(time.Second))
}

/*
================
LegCheck

Whether the monster planner walks the leg from one waypoint to the next
(the route tool's check, movement.WaterValidator.MonsterLegWalkable).
================
*/
type LegCheck func(from, to Waypoint) bool

/*
================
ValidateRoute

Every walked leg of route through walkable (JOB_WAR.md "Configuration":
a leg the monster planner refuses rejects the route). The leg leaving a
ferry dock is the crossing and is not walked. The error names the first
refused leg.
================
*/
func ValidateRoute(route []Waypoint, walkable LegCheck) error {
	for i := 1; i < len(route); i++ {
		from, to := route[i-1], route[i]
		if from.Ferry || walkable(from, to) {
			continue
		}
		return fmt.Errorf("jobwar route: leg %d -> %d refused by the planner: region %d (%.0f, %.0f) -> region %d (%.0f, %.0f)",
			i-1, i, from.Region, from.X, from.Z, to.Region, to.X, to.Z)
	}
	return nil
}
