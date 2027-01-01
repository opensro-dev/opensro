/*
===========================================================================
entry_references.go - item metadata required to decode a world entry
===========================================================================
*/
package enterworld

import "opensro.online/server/internal/domain"

/*
================
buildRefItemSnapshot

Reference rows for every item the entered world can show: the character's
own inventories (worn, bag, COS, avatars, pet windows), ground drops and
the static set (StaticRefItemRows). The starter roster is a first-boot seed
only and contributes nothing here: once seeded, the character's items are
its inventory.

With published BrowserReferences the static set is not repeated: every login
used to resend it (4.6 MB of JSON, BUG-035), and the browser already holds
it from the cached reference file. Rows the file publishes are skipped, so
the two lists stay disjoint, which the browser's item catalog requires.
Persisted TypeFlags are the itemdata word (the avatar note below), so the
published row carries the same flags a login row would.
================
*/
func buildRefItemSnapshot(deps *Deps, divisionID string, character *Character) []RefItemRow {
	return sceneRefItemSnapshot(deps, divisionID, character, nil)
}

/*
================
sceneRefItemSnapshot

The production ticker sends each peer reference before the first spawn
in the viewer's new scene. Seed the drops already in the object list,
not distant bags or drops. Detached callers retain the complete seed.
================
*/
func sceneRefItemSnapshot(deps *Deps, divisionID string, character *Character, ground []string) []RefItemRow {
	collector := newRefItemCollector(deps)
	if deps.BrowserReferences != nil {
		// The published set is immutable process-owned data
		// (browser_references.go); the collector consults it directly
		// instead of copying it into its own set per entry (#1820).
		collector.published = deps.BrowserReferences.itemIDs
	}
	if character != nil {
		for _, row := range character.MissionInventory {
			flags := row.TypeFlags
			collector.add(row.Codename, &flags)
		}
		for _, pet := range character.Companions() {
			if pet.Container == nil {
				continue
			}
			for _, row := range pet.Container.Rows {
				flags := row.TypeFlags
				collector.add(row.Codename, &flags)
			}
		}
		// A window outlives the stack that raised it; its reference must still
		// reach the browser or the re-raised row has no icon or limit.
		for _, window := range character.PetSkillWindows {
			collector.add(window.Codename, nil)
		}
		// A param job's board row resolves its icon from the internal item.
		for _, job := range character.ParamJobs {
			collector.add(job.Codename, nil)
		}
		// A premium package's board slot and its limited rows resolve from
		// the package and the target items. Neither needs a bag row - the
		// package is spent on use and a limited item runs without one - so
		// the references ride this snapshot, or the board loses them at the
		// world-entry reference reset. Other composite works own no board
		// row and seed nothing. The collector keeps one row per item, so a
		// target the bag also carries is not repeated.
		for _, job := range character.CompositeJobs {
			if job.Kind != domain.CompositeUsedItemLimit {
				continue
			}
			if deps.Items != nil {
				if pkg, ok := deps.Items.ItemRefByID(job.PackageRefObjID); ok && pkg != nil {
					collector.add(pkg.Codename, nil)
				}
			}
			collector.add(job.TargetCodename, nil)
		}
		if character.AvatarInventory != nil {
			// Avatar rows ride the SAME snapshot: the client's entered
			// avatar loop parses each row through the full CSOItem reader,
			// and an unseeded refObjId desyncs the stream (client 78C830
			// L182-183) - the row's family word must be the real itemdata
			// avatar-band word ((typeFlags & 0x780) == 0x680).
			collector.addRows(character.AvatarInventory.Rows)
		}
		collector.addRows(character.WornJobGear())
	}
	if deps.SceneItemReferences && deps.BrowserReferences != nil {
		for _, name := range ground {
			collector.add(name, nil)
		}
		return collector.finish()
	}
	// Detached consumers have no peer delta producer. Preserve the
	// division seed and its first-row flag precedence for those callers.
	if deps.Characters != nil {
		peers := deps.Characters.CharactersForDivision(divisionID)
		var peerRows []refItemRowRef
		deps.Read(divisionID, func() {
			for _, peer := range peers {
				if peer == nil {
					continue
				}
				for _, row := range peer.MissionInventory {
					peerRows = append(peerRows, refItemRowRef{codename: row.Codename, typeFlags: row.TypeFlags})
				}
			}
		})
		for _, row := range peerRows {
			flags := row.typeFlags
			collector.add(row.codename, &flags)
		}
	}
	if deps.ExtraRefItemCodenames != nil {
		for _, codename := range deps.ExtraRefItemCodenames(divisionID) {
			collector.add(codename, nil)
		}
	}
	if deps.BrowserReferences == nil {
		// Detached callers (fixtures, tools) publish no reference file.
		collector.addStatic()
	}
	return collector.finish()
}

/*
================
StaticRefItemRows

The item references every viewer needs whatever the division holds: the
runtime's static set (Deps.StaticRefItemCodenames) and the gold heap tiers
(spawnable at any time; without their rows the client's 0x30D7 parse hits
the unguarded RefObjData miss). The composition root publishes these once in
BrowserReferences.
================
*/
func StaticRefItemRows(deps *Deps) []RefItemRow {
	collector := newRefItemCollector(deps)
	collector.addStatic()
	return collector.finish()
}

/*
================
refItemRowRef

One inventory row's contribution to the reference seed: the codename and
its persisted type word, copied off the live record under the read door.
================
*/
type refItemRowRef struct {
	codename  string
	typeFlags uint16
}

/*
================
refItemCollector

refItemCollector accumulates item reference rows unique by RefObjID, the
first request for an id deciding its flags.
================
*/
type refItemCollector struct {
	deps *Deps
	rows []RefItemRow
	// known holds the ids this collector has already emitted;
	// published is the browser reference file's set, consulted
	// directly and never copied (nil when nothing is published).
	known     map[uint32]bool
	published map[uint32]bool
}

/*
================
newRefItemCollector
================
*/
func newRefItemCollector(deps *Deps) *refItemCollector {
	return &refItemCollector{deps: deps, rows: []RefItemRow{}, known: map[uint32]bool{}}
}

/*
================
refItemCollector.addRows

The itemdata rows of worn pieces, each with its persisted type word.
================
*/
func (c *refItemCollector) addRows(rows []InventoryRow) {
	for i := range rows {
		c.add(rows[i].Codename, &rows[i].TypeFlags)
	}
}

/*
================
refItemCollector.add

Adds the itemdata row for codename; typeFlags, when given, is the persisted
word of the row that asked for it.
================
*/
func (c *refItemCollector) add(codename string, typeFlags *uint16) {
	if codename == "" || c.deps.Items == nil {
		return
	}
	row, ok := c.deps.Items.ItemRefByCodename(codename)
	if !ok || row == nil || c.known[row.RefObjID] || c.published[row.RefObjID] {
		return
	}
	c.known[row.RefObjID] = true
	flags := row.TypeFlags()
	if typeFlags != nil {
		flags = *typeFlags
	}
	c.rows = append(c.rows, RefItemRow{
		RefObjID:     row.RefObjID,
		Icon:         row.Icon,
		TypeFlags:    flags,
		Codename:     row.Codename,
		Kind:         "equipment",
		Name:         row.Name,
		NativeFields: ItemWireFields(row.NativeFields),
		Rent:         row.Rent,
	})
}

/*
================
refItemCollector.addStatic
================
*/
func (c *refItemCollector) addStatic() {
	if c.deps.StaticRefItemCodenames != nil {
		for _, codename := range c.deps.StaticRefItemCodenames() {
			c.add(codename, nil)
		}
	}
	for _, goldCodename := range []string{
		goldHeapSmallCodename,
		goldHeapMediumCodename,
		goldHeapLargeCodename,
	} {
		c.add(goldCodename, nil)
	}
}

/*
================
refItemCollector.finish

Completes each row from its itemdata record. The server follows the
item's associated character before deciding between riding and transport
tutorials, so the summoned type word is resolved, never inferred from names.
================
*/
func (c *refItemCollector) finish() []RefItemRow {
	items := c.deps.Items
	if items == nil {
		return c.rows
	}
	characters, _ := items.(CharacterRefSource)
	for i := range c.rows {
		item, found := items.ItemRefByCodename(c.rows[i].Codename)
		if !found || item == nil {
			continue
		}
		c.rows[i].DescriptionSymbol = item.DescriptionSymbol
		c.rows[i].NativeFields = ItemWireFields(ItemReferenceFields(item, c.deps.Skills, c.deps.MagicOptions))
		c.rows[i].Recipe = ItemRecipeOf(item, items)
		if characters == nil || item.AssociatedCharacterCodename == "" {
			continue
		}
		if flags, found := summonCharacterTypeFlags(characters, item); found {
			c.rows[i].SummonedCharacterTypeFlags = &flags
		}
	}
	return c.rows
}
