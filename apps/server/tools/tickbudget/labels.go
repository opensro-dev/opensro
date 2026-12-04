/*
===========================================================================

labels.go - the CPU profile read by the server's zone labels (#4587)

A server with zone labels (simulation/zone_labels.go) sets the pprof
label "zone" on every goroutine while one of its tick zones is open:
the innermost zone's tick_zones key. A sample carries it whichever
goroutine took it - the tick goroutine, a shard worker, a monster-leg
plan worker - so "on the tick" and "in which zone" are read off the
sample itself. A profile from an older server carries no label; its
reads keep the stack markers (profile.go), and the report says so.

===========================================================================
*/

package main

import "github.com/google/pprof/profile"

// zoneLabelKey is the pprof label the server's tick zones set.
const zoneLabelKey = "zone"

// topZonesByCPU is how many zones the "cpu by zone" read prints.
const topZonesByCPU = 25

/*
================
sampleZone

The innermost tick zone a sample ran in, "" when it ran in none.
================
*/
func sampleZone(sample *profile.Sample) string {
	if zones := sample.Label[zoneLabelKey]; len(zones) > 0 {
		return zones[0]
	}
	return ""
}

/*
================
profileLabelled

Whether any sample carries a zone label: a profile from a server that
labels its zones.
================
*/
func profileLabelled(prof *profile.Profile) bool {
	for _, sample := range prof.Sample {
		if sampleZone(sample) != "" {
			return true
		}
	}
	return false
}

/*
================
cpuProfile.onTick

Whether a sample was taken on the tick: by its zone label when the
profile has them, by the stack markers otherwise.
================
*/
func (p *cpuProfile) onTick(sample *profile.Sample) bool {
	if p.labelled {
		return sampleZone(sample) != ""
	}
	return onTickStack(stackFuncs(sample))
}

/*
================
cpuProfile.byZone

Every zone's own CPU (its innermost-label samples), heaviest first, at
most limit rows. The rows sum to tickMs.
================
*/
func (p *cpuProfile) byZone(limit int) []funcTime {
	perZone := make(map[string]float64)
	for _, sample := range p.prof.Sample {
		if zone := sampleZone(sample); zone != "" {
			perZone[zone] += p.sampleCPU(sample)
		}
	}
	return topFuncTimes(perZone, limit)
}

/*
================
cpuProfile.zoneFrames

The top functions of one zone's own samples, the zone's entry first.
The frames every one of the zone's samples shares are the road into
it (the goroutine's start, the tick entry, the hook runner) and the
deepest of them is the zone's own entry: that one leads, the rest of
the road is dropped, and the functions below follow heaviest first.
Nil when the zone has no sample.
================
*/
func (p *cpuProfile) zoneFrames(zone string, limit int) []funcTime {
	perFunc := make(map[string]float64)
	var total float64
	var any *profile.Sample
	for _, sample := range p.prof.Sample {
		if sampleZone(sample) != zone {
			continue
		}
		ns := p.sampleCPU(sample)
		total += ns
		any = sample
		for _, name := range stackFuncs(sample) {
			perFunc[name] += ns
		}
	}
	if any == nil {
		return nil
	}
	entry := zoneEntry(stackFuncs(any), perFunc, total)
	var out []funcTime
	if entry != "" {
		out = append(out, funcTime{Func: entry, Ms: total / 1e6})
	}
	below := make(map[string]float64)
	for name, ns := range perFunc {
		if ns < total {
			below[name] = ns
		}
	}
	return append(out, topFuncTimes(below, limit)...)
}

/*
================
zoneEntry

The deepest frame of one of a zone's samples (leaf first) that every
sample of the zone shares: the first, from the leaf, whose cumulative
time is the zone's whole.
================
*/
func zoneEntry(names []string, perFunc map[string]float64, total float64) string {
	for _, name := range names {
		if perFunc[name] >= total {
			return name
		}
	}
	return ""
}

/*
================
cpuProfile.framesOf

One zone row's top frames: its own labelled samples when the profile
has labels, the functions named for it on older profiles.
================
*/
func (p *cpuProfile) framesOf(key string) []funcTime {
	if p.labelled {
		return p.zoneFrames(key, topFramesPerZone)
	}
	pattern := zonePattern(key)
	if pattern == nil {
		return nil
	}
	return p.topFuncsUnder(pattern, topFramesPerZone)
}
