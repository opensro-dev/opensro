/*
===========================================================================

zonetable.go - the tick zones as a tree: every row under its parent

tick_zones is a flat map of "<kind>:<name>" keys. This file sorts them
into the tree the tick runs them in, so the printed table nests every
row under the zone that contains it and each container prints the time
no child claims:

	phase:total
	  phase:before_hooks   before_hook:<name> rows, their steps
	  phase:divisions      division:<id> rows, then the sub:<name> rows
	  phase:hooks          hook:<name> rows, their steps
	  phase:prepare, phase:commit, ...

A step says which hook it ran in ("step:<hook>/<name>") and a hook says
which phase holds it (before_hook or hook). A capture from a server
that did not say so yet has bare "step:<name>" keys and every hook as
"hook:"; those steps print as one group under phase:hooks, as before,
and their hooks' unclaimed time cannot be told.

===========================================================================
*/

package main

import (
	"sort"
	"strings"
)

// The zone kinds, and the phase keys the tree hangs the others on.
const (
	zoneKindPhase      = "phase"
	zoneKindDivision   = "division"
	zoneKindSub        = "sub"
	zoneKindBeforeHook = "before_hook"
	zoneKindHook       = "hook"
	zoneKindStep       = "step"

	zonePhaseTotal       = "phase:total"
	zonePhaseDivisions   = "phase:divisions"
	zonePhaseBeforeHooks = "phase:before_hooks"
	zonePhaseHooks       = "phase:hooks"

	// zoneOwnerSeparator joins a step's hook and its name.
	zoneOwnerSeparator = "/"
	// unattributedLabel starts the row that prints parent minus children.
	unattributedLabel = "unattributed"
)

/*
================
zoneRow

One printed row of the nested table.
================
*/
type zoneRow struct {
	Key       string
	Depth     int
	MsPerTick float64
	Children  []*zoneRow
}

/*
================
zoneTree

The zones of one window, sorted by where they run. Every list is
heaviest first. stepsByHook maps a hook's zone key to the keys of the
steps that ran in it; bareSteps are the steps that name no hook.
================
*/
type zoneTree struct {
	zones       map[string]float64
	phases      []string
	divisions   []string
	subs        []string
	beforeHooks []string
	hooks       []string
	bareSteps   []string
	other       []string
	stepsByHook map[string][]string
}

/*
================
unclaimed

One container's time that none of its children claims.
================
*/
type unclaimed struct {
	Container string
	ParentMs  float64
	Ms        float64
}

/*
================
newZoneTree
================
*/
func newZoneTree(zones map[string]float64) *zoneTree {
	tree := &zoneTree{
		zones:       zones,
		divisions:   sortedZoneKeys(zones, zoneKindDivision),
		subs:        sortedZoneKeys(zones, zoneKindSub),
		beforeHooks: sortedZoneKeys(zones, zoneKindBeforeHook),
		hooks:       sortedZoneKeys(zones, zoneKindHook),
		stepsByHook: make(map[string][]string),
	}
	for _, key := range sortedZoneKeys(zones, zoneKindPhase) {
		if key != zonePhaseTotal {
			tree.phases = append(tree.phases, key)
		}
	}
	for _, key := range sortedZoneKeys(zones, zoneKindStep) {
		tree.placeStep(key)
	}
	tree.other = unknownKindKeys(zones)
	return tree
}

/*
================
zoneTree.placeStep

Files one step under the hook it names, or with the bare steps when it
names none or names a hook the window has no zone for.
================
*/
func (tree *zoneTree) placeStep(key string) {
	_, name := splitZoneKey(key)
	hook, _, named := strings.Cut(name, zoneOwnerSeparator)
	for _, kind := range []string{zoneKindHook, zoneKindBeforeHook} {
		owner := kind + ":" + hook
		if _, found := tree.zones[owner]; named && found {
			tree.stepsByHook[owner] = append(tree.stepsByHook[owner], key)
			return
		}
	}
	tree.bareSteps = append(tree.bareSteps, key)
}

/*
================
unknownKindKeys

Keys of a kind this tool does not know, sorted: printed at the root so a
new kind is seen, never dropped.
================
*/
func unknownKindKeys(zones map[string]float64) []string {
	known := []string{zoneKindPhase, zoneKindDivision, zoneKindSub, zoneKindBeforeHook, zoneKindHook, zoneKindStep}
	var other []string
	for key := range zones {
		kind, _ := splitZoneKey(key)
		if !containsString(known, kind) {
			other = append(other, key)
		}
	}
	sort.Strings(other)
	return other
}

/*
================
containsString
================
*/
func containsString(list []string, want string) bool {
	for _, item := range list {
		if item == want {
			return true
		}
	}
	return false
}

/*
================
zoneTree.ownedSteps

Whether any step of the window names its hook.
================
*/
func (tree *zoneTree) ownedSteps() bool {
	return len(tree.stepsByHook) > 0
}

/*
================
zoneTree.hooksPhaseMs

The time the "hook:" zones ran in. A capture whose hooks do not say
which phase ran them (no before_hook zone) holds its before-hooks among
the "hook:" zones, so their parent is both hook phases together.
================
*/
func (tree *zoneTree) hooksPhaseMs() float64 {
	if len(tree.beforeHooks) > 0 {
		return tree.zones[zonePhaseHooks]
	}
	return tree.zones[zonePhaseHooks] + tree.zones[zonePhaseBeforeHooks]
}

/*
================
zoneTree.row
================
*/
func (tree *zoneTree) row(key string, depth int) *zoneRow {
	return &zoneRow{Key: key, Depth: depth, MsPerTick: tree.zones[key]}
}

/*
================
unattributedRow
================
*/
func unattributedRow(of string, depth int, ms float64) *zoneRow {
	return &zoneRow{Key: unattributedLabel + " (" + of + ")", Depth: depth, MsPerTick: ms}
}

/*
================
zoneTree.rows

The nested table. Without a phase:total (a server from before the
ledger's phases) every zone prints flat.
================
*/
func (tree *zoneTree) rows() []*zoneRow {
	total, hasTotal := tree.zones[zonePhaseTotal]
	if !hasTotal {
		return tree.flatRows()
	}
	root := tree.row(zonePhaseTotal, 0)
	for _, key := range tree.phases {
		root.Children = append(root.Children, tree.phaseRow(key))
	}
	root.Children = append(root.Children, unattributedRow("phases", 1, total-sumKeys(tree.zones, tree.phases)))
	return append([]*zoneRow{root}, tree.rowsOf(tree.other, 0)...)
}

/*
================
zoneTree.flatRows
================
*/
func (tree *zoneTree) flatRows() []*zoneRow {
	var rows []*zoneRow
	for _, keys := range [][]string{tree.phases, tree.divisions, tree.subs, tree.beforeHooks, tree.hooks, sortedZoneKeys(tree.zones, zoneKindStep), tree.other} {
		rows = append(rows, tree.rowsOf(keys, 0)...)
	}
	return rows
}

/*
================
zoneTree.rowsOf
================
*/
func (tree *zoneTree) rowsOf(keys []string, depth int) []*zoneRow {
	rows := make([]*zoneRow, 0, len(keys))
	for _, key := range keys {
		rows = append(rows, tree.row(key, depth))
	}
	return rows
}

/*
================
zoneTree.phaseRow
================
*/
func (tree *zoneTree) phaseRow(key string) *zoneRow {
	switch key {
	case zonePhaseDivisions:
		return tree.divisionsRow()
	case zonePhaseBeforeHooks:
		return tree.hookPhaseRow(key, tree.beforeHooks, "before hooks", tree.zones[key])
	case zonePhaseHooks:
		row := tree.hookPhaseRow(key, tree.hooks, "hooks", tree.hooksPhaseMs())
		row.Children = append(row.Children, tree.bareStepRows()...)
		return row
	}
	return tree.row(key, 1)
}

/*
================
zoneTree.divisionsRow

phase:divisions with its divisions, then the sub-steps. Sub-steps are
keyed by name alone and run in every division, so they nest under the
phase as a group against the divisions' sum.
================
*/
func (tree *zoneTree) divisionsRow() *zoneRow {
	row := tree.row(zonePhaseDivisions, 1)
	divisionSum := sumKeys(tree.zones, tree.divisions)
	row.Children = append(row.Children, tree.rowsOf(tree.divisions, 2)...)
	row.Children = append(row.Children, unattributedRow("divisions", 2, row.MsPerTick-divisionSum))
	if len(tree.subs) == 0 {
		return row
	}
	row.Children = append(row.Children, tree.rowsOf(tree.subs, 2)...)
	row.Children = append(row.Children, unattributedRow("sub-steps", 2, divisionSum-sumKeys(tree.zones, tree.subs)))
	return row
}

/*
================
zoneTree.hookPhaseRow

A phase that runs hooks: each hook with the steps that named it, then
the time of parentMs no hook claims. A phase with no hook zone (a
capture whose before-hook was still a "hook:") prints bare.
================
*/
func (tree *zoneTree) hookPhaseRow(phase string, hooks []string, label string, parentMs float64) *zoneRow {
	row := tree.row(phase, 1)
	if len(hooks) == 0 {
		return row
	}
	for _, hook := range hooks {
		row.Children = append(row.Children, tree.hookRow(hook))
	}
	row.Children = append(row.Children, unattributedRow(label, 2, parentMs-sumKeys(tree.zones, hooks)))
	return row
}

/*
================
zoneTree.hookRow

One hook, its steps under it, and the time none of them claims.
================
*/
func (tree *zoneTree) hookRow(hook string) *zoneRow {
	row := tree.row(hook, 2)
	steps := tree.stepsByHook[hook]
	if len(steps) == 0 {
		return row
	}
	row.Children = append(row.Children, tree.rowsOf(steps, 3)...)
	_, name := splitZoneKey(hook)
	row.Children = append(row.Children, unattributedRow(name, 3, row.MsPerTick-sumKeys(tree.zones, steps)))
	return row
}

/*
================
zoneTree.bareStepRows

The steps that name no hook, as a group under phase:hooks. When no
step of the window names its hook (an older server), the group also
prints the hooks' time no step claims, as the table always did.
================
*/
func (tree *zoneTree) bareStepRows() []*zoneRow {
	if len(tree.bareSteps) == 0 {
		return nil
	}
	rows := tree.rowsOf(tree.bareSteps, 2)
	if tree.ownedSteps() {
		return rows
	}
	return append(rows, unattributedRow("steps", 2, sumKeys(tree.zones, tree.hooks)-sumKeys(tree.zones, tree.bareSteps)))
}

/*
================
zoneTree.unclaimedTime

Every container's unclaimed time, for the check that reads it: the
phases under phase:total, the divisions under their phase, the
sub-steps under the divisions, the hooks under their phases, and each
hook's steps under the hook. A hook with no step of its own is a leaf
and has nothing to claim.
================
*/
func (tree *zoneTree) unclaimedTime() []unclaimed {
	var out []unclaimed
	add := func(container string, parentMs float64, children []string) {
		out = append(out, unclaimed{Container: container, ParentMs: parentMs, Ms: parentMs - sumKeys(tree.zones, children)})
	}
	if total, ok := tree.zones[zonePhaseTotal]; ok {
		add(zonePhaseTotal, total, tree.phases)
	}
	if divisions, ok := tree.zones[zonePhaseDivisions]; ok && len(tree.divisions) > 0 {
		add(zonePhaseDivisions, divisions, tree.divisions)
	}
	if len(tree.subs) > 0 {
		add("the divisions (sub-steps)", sumKeys(tree.zones, tree.divisions), tree.subs)
	}
	if before, ok := tree.zones[zonePhaseBeforeHooks]; ok && len(tree.beforeHooks) > 0 {
		add(zonePhaseBeforeHooks, before, tree.beforeHooks)
	}
	if _, ok := tree.zones[zonePhaseHooks]; ok && len(tree.hooks) > 0 {
		add(zonePhaseHooks, tree.hooksPhaseMs(), tree.hooks)
	}
	for _, hook := range append(append([]string(nil), tree.beforeHooks...), tree.hooks...) {
		if steps := tree.stepsByHook[hook]; len(steps) > 0 {
			add(hook, tree.zones[hook], steps)
		}
	}
	return out
}
