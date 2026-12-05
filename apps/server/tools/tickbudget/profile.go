/*
===========================================================================

profile.go - CPU profile reduction with no node dropping

The hand analysis this tool replaces lost time to pprof's node
dropping (-focus totals that silently trim). Here every sample is
walked: total CPU is the sum of the profile's own cpu sample values,
and a function's cumulative time credits the sample once per distinct
function on its stack. Nothing is dropped, folded or hidden.

===========================================================================
*/

package main

import (
	"fmt"
	"os"
	"regexp"
	"slices"
	"sort"
	"strings"

	"github.com/google/pprof/profile"
)

const (
	// tickOwner is the owner every tick goroutine's samples are filed
	// under, and noStackOwner the owner of a sample with no frames.
	tickOwner    = "the tick goroutines"
	noStackOwner = "(no stack)"
	// noZoneFrame is outermostMatch's answer for a stack no frame of
	// which is named for the zone.
	noZoneFrame = -1
)

// goroutineLaunchers are the frames a goroutine's stack starts with
// whatever work it does. A sample is filed under the first frame past
// them, the function that says what the goroutine is for.
var goroutineLaunchers = []string{
	"runtime.goexit", "runtime.main", "runtime.systemstack", "runtime.mstart", "runtime.mcall",
	"golang.org/x/sync/errgroup.(*Group).Go.func1", "sync.(*Once).Do", "sync.(*Once).doSlow",
}

/*
================
funcTime

One function's cumulative CPU over a set of samples.
================
*/
type funcTime struct {
	Func string
	Ms   float64
}

/*
================
cpuProfile

A parsed CPU profile reduced to exact totals.
================
*/
type cpuProfile struct {
	// labelled: the samples carry the server's zone labels (labels.go),
	// so tick membership is read off each sample, not its stack.
	labelled  bool
	totalNs   float64
	samples   int
	perFuncNs map[string]float64
	prof      *profile.Profile
	cpuIndex  int
}

/*
================
findCPUProfile

The CPU profile in a capture directory: cpu.pb.gz as capture writes
it, else any *.pb.gz whose sample types carry cpu time. Heap profiles
never match (their sample types are alloc/inuse), so a heap pull in
the same directory is never mistaken for CPU.
================
*/
func findCPUProfile(dir string) (string, bool) {
	names := []string{"cpu.pb.gz", "cpu.prof", "profile.pb.gz"}
	entries, _ := os.ReadDir(dir)
	seen := make(map[string]bool)
	for _, entry := range entries {
		seen[entry.Name()] = true
	}
	for _, name := range names {
		if seen[name] {
			return dir + string(os.PathSeparator) + name, true
		}
	}
	for _, entry := range entries {
		name := entry.Name()
		if len(name) > 6 && name[len(name)-6:] == ".pb.gz" {
			path := dir + string(os.PathSeparator) + name
			if prof, err := parseProfile(path); err == nil && cpuValueIndex(prof) >= 0 {
				return path, true
			}
		}
	}
	return "", false
}

/*
================
parseProfile
================
*/
func parseProfile(path string) (*profile.Profile, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	prof, err := profile.Parse(f)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	return prof, nil
}

/*
================
cpuValueIndex

The sample-value index carrying CPU nanoseconds, or the sample count
index when the profile has no cpu type (then the sampling period
turns counts into time). -1 when neither exists - a heap profile.
================
*/
func cpuValueIndex(prof *profile.Profile) int {
	samplesIndex := -1
	for i, st := range prof.SampleType {
		if st.Type == "cpu" {
			return i
		}
		if st.Type == "samples" {
			samplesIndex = i
		}
	}
	return samplesIndex
}

/*
================
sampleCPU

One sample's CPU nanoseconds: the cpu value itself when the profile
carries one, else count x period.
================
*/
func (p *cpuProfile) sampleCPU(sample *profile.Sample) float64 {
	if p.cpuIndex < 0 || p.cpuIndex >= len(sample.Value) {
		return 0
	}
	value := float64(sample.Value[p.cpuIndex])
	if p.prof.SampleType[p.cpuIndex].Type == "samples" {
		return value * float64(p.prof.Period)
	}
	return value
}

/*
================
loadCPUProfile

Parse and reduce a CPU profile: exact total CPU and per-function
cumulative nanoseconds over every sample, no node dropping.
================
*/
func loadCPUProfile(path string) (*cpuProfile, error) {
	prof, err := parseProfile(path)
	if err != nil {
		return nil, err
	}
	idx := cpuValueIndex(prof)
	if idx < 0 {
		return nil, fmt.Errorf("%s: no cpu or samples sample type - not a CPU profile", path)
	}
	out := &cpuProfile{prof: prof, cpuIndex: idx, perFuncNs: make(map[string]float64), labelled: profileLabelled(prof)}
	for _, sample := range prof.Sample {
		ns := out.sampleCPU(sample)
		out.totalNs += ns
		out.samples++
		seen := make(map[string]bool)
		for _, loc := range sample.Location {
			for _, line := range loc.Line {
				if line.Function == nil || seen[line.Function.Name] {
					continue
				}
				seen[line.Function.Name] = true
				out.perFuncNs[line.Function.Name] += ns
			}
		}
	}
	return out, nil
}

/*
================
totalMs
================
*/
func (p *cpuProfile) totalMs() float64 {
	return p.totalNs / 1e6
}

/*
================
tickMs

The CPU of the samples taken on the tick: those that carry a zone
label (labels.go), or for a profile from before the labels, a stack
through one of the tick entries (tickStackMarkers). The process also runs the session read and write
loops, the store's lanes and the collector; comparing their CPU with
the tick goroutines' running time reported a blind spot on every
healthy capture (live read of 2026-11-11: 68.9 ms/tick whole process,
44.1 on the tick, 42.2 running in the trace).
================
*/
func (p *cpuProfile) tickMs() float64 {
	ns := 0.0
	for _, sample := range p.prof.Sample {
		if p.onTick(sample) {
			ns += p.sampleCPU(sample)
		}
	}
	return ns / 1e6
}

/*
================
onTickStack
================
*/
func onTickStack(funcs []string) bool {
	for _, name := range funcs {
		for _, marker := range tickStackMarkers {
			if strings.Contains(name, marker) {
				return true
			}
		}
	}
	return false
}

/*
================
stackFuncs

One sample's distinct function names, leaf first as recorded.
================
*/
func stackFuncs(sample *profile.Sample) []string {
	var names []string
	seen := make(map[string]bool)
	for _, loc := range sample.Location {
		for _, line := range loc.Line {
			if line.Function != nil && !seen[line.Function.Name] {
				seen[line.Function.Name] = true
				names = append(names, line.Function.Name)
			}
		}
	}
	return names
}

/*
================
funcBaseName

A function's name without its package path: the part a zone's name can
appear in. "opensro.online/server/internal/game/action.(*Runtime).advancePets"
reads "(*Runtime).advancePets", so a zone called "action" does not match
every function of package action.
================
*/
func funcBaseName(name string) string {
	if slash := strings.LastIndex(name, "/"); slash >= 0 {
		name = name[slash+1:]
	}
	if dot := strings.Index(name, "."); dot >= 0 {
		return name[dot+1:]
	}
	return name
}

/*
================
topFuncsUnder

The top cumulative functions under a zone - the "frames under a zone"
read. A sample belongs to the zone when a function on its stack is
named for it (pattern, against the name without its package path). It
then counts once for that function and once for each function it
called, down to the leaf: the frames above the zone's own (the tick
entry, the goroutine's start) are on every tick sample and say nothing
about the zone. They were what this read printed for every zone.
================
*/
func (p *cpuProfile) topFuncsUnder(pattern *regexp.Regexp, limit int) []funcTime {
	perFunc := make(map[string]float64)
	for _, sample := range p.prof.Sample {
		names := stackFuncs(sample)
		ns := p.sampleCPU(sample)
		for _, name := range names[:outermostMatch(names, pattern)+1] {
			perFunc[name] += ns
		}
	}
	return topFuncTimes(perFunc, limit)
}

/*
================
outermostMatch

The index of the outermost frame named for the zone on a leaf-first
stack: the last match. noZoneFrame when none is.
================
*/
func outermostMatch(names []string, pattern *regexp.Regexp) int {
	zone := noZoneFrame
	for i, name := range names {
		if pattern.MatchString(funcBaseName(name)) {
			zone = i
		}
	}
	return zone
}

/*
================
launchedOwner

The outermost frame of a stack that is not a goroutine launcher.
================
*/
func launchedOwner(names []string) string {
	for i := len(names) - 1; i >= 0; i-- {
		if !slices.Contains(goroutineLaunchers, names[i]) {
			return names[i]
		}
	}
	if len(names) == 0 {
		return noStackOwner
	}
	return names[len(names)-1]
}

/*
================
byOwner

The whole process's CPU by what each goroutine is for, heaviest first.
Every sample is filed under exactly one owner, so the rows and the rest
sum to the profile's total: the read that says what "the rest of the
process" is (the collector, the session read and write loops, the
store).
================
*/
func (p *cpuProfile) byOwner(limit int) (top []funcTime, restMs float64) {
	perOwner := make(map[string]float64)
	for _, sample := range p.prof.Sample {
		owner := tickOwner
		if !p.onTick(sample) {
			owner = launchedOwner(stackFuncs(sample))
		}
		perOwner[owner] += p.sampleCPU(sample)
	}
	all := topFuncTimes(perOwner, len(perOwner))
	if len(all) <= limit {
		return all, 0
	}
	for _, row := range all[limit:] {
		restMs += row.Ms
	}
	return all[:limit], restMs
}

/*
================
topFuncs
================
*/
func (p *cpuProfile) topFuncs(limit int) []funcTime {
	return topFuncTimes(p.perFuncNs, limit)
}

/*
================
topFuncTimes
================
*/
func topFuncTimes(perFuncNs map[string]float64, limit int) []funcTime {
	out := make([]funcTime, 0, len(perFuncNs))
	for fn, ns := range perFuncNs {
		out = append(out, funcTime{Func: fn, Ms: ns / 1e6})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Ms != out[j].Ms {
			return out[i].Ms > out[j].Ms
		}
		return out[i].Func < out[j].Func
	})
	if len(out) > limit {
		out = out[:limit]
	}
	return out
}

/*
================
heapLiveBytes

The live heap a heap profile reports (inuse_space), for the capture's
two heap pulls. 0 when the profile carries no inuse_space type.
================
*/
func heapLiveBytes(path string) (uint64, error) {
	prof, err := parseProfile(path)
	if err != nil {
		return 0, err
	}
	idx := -1
	for i, st := range prof.SampleType {
		if st.Type == "inuse_space" {
			idx = i
		}
	}
	if idx < 0 {
		return 0, nil
	}
	var total int64
	for _, sample := range prof.Sample {
		total += sample.Value[idx]
	}
	return uint64(total), nil
}
