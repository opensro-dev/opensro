/*
===========================================================================

commerce_references.go - item reference deltas and immutable merchandise seeds

Reference metadata is shared by bootstrap and live transactions. It never
contains inventory ownership or quantities.

===========================================================================
*/
package action

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"io"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"reflect"
	"sort"
)

// A public reference delta contains no item owner, slot, quantity or modifiers.
// Publish before new equipment can appear in a peer's native equip/spawn packet.
const opCommerceItemReferences uint16 = 14

/*
================
commerceReferences
================
*/
func (rt *Runtime) commerceReferences(items, before []inventory.Item) wire.Frame {
	rows := changedItems(items, before)
	type ref struct {
		DescriptionSymbol string                  `json:"descriptionSymbol,omitempty"`
		ID                uint32                  `json:"refObjId"`
		Type              uint16                  `json:"typeFlags"`
		Codename          string                  `json:"codename,omitempty"`
		Name              string                  `json:"name"`
		MaxStack          uint16                  `json:"maxStack"`
		Icon              string                  `json:"icon,omitempty"`
		NativeFields      enterworld.NativeFields `json:"nativeFields,omitempty"`
		Recipe            *enterworld.ItemRecipe  `json:"recipe,omitempty"`
		Rent              bool                    `json:"rent,omitempty"`
	}
	refs := []ref{}
	seen := map[uint32]bool{}
	for _, row := range rows {
		if !seen[row.RefObjID] {
			seen[row.RefObjID] = true
			codename := row.Codename
			name := codename
			icon := ""
			descriptionSymbol := ""
			var nativeFields enterworld.NativeFields
			var recipe *enterworld.ItemRecipe
			var reference *enterworld.ItemRef
			if source := rt.deps.ItemReferences(); source != nil {
				if row.RefObjID != 0 {
					if byID, ok := source.ItemRefByID(row.RefObjID); ok && byID != nil && byID.RefObjID == row.RefObjID {
						reference = byID
					}
				}
				if reference == nil && codename != "" {
					if byCodename, ok := source.ItemRefByCodename(codename); ok && byCodename != nil {
						reference = byCodename
					}
				}
			}
			if reference != nil {
				if reference.Codename != "" {
					codename = reference.Codename
				}
				name = reference.Name
				icon = reference.Icon
				descriptionSymbol = reference.DescriptionSymbol
				nativeFields = enterworld.ItemWireFields(enterworld.ItemReferenceFields(reference, rt.deps.SkillData(), rt.deps.MagicOptionDefinitions()))
				recipe = enterworld.ItemRecipeOf(reference, rt.deps.ItemReferences())
			}
			rent := reference != nil && reference.Rent
			refs = append(refs, ref{descriptionSymbol, row.RefObjID, row.TypeFlags, codename, name, rt.maxStackFor(row.TypeFlags, codename), icon, nativeFields, recipe, rent})
		}
	}
	b, _ := json.Marshal(struct {
		Version int   `json:"version"`
		Items   []ref `json:"items"`
	}{1, refs})
	return wire.Frame{Opcode: opCommerceItemReferences, Payload: b}
}

/*
================
changedItems

The items not equal to any row of before: what a transaction added or
changed.
================
*/
func changedItems(items, before []inventory.Item) []inventory.Item {
	rows := []inventory.Item{}
	for _, item := range items {
		same := false
		for _, old := range before {
			if reflect.DeepEqual(item, old) {
				same = true
				break
			}
		}
		if !same {
			rows = append(rows, item)
		}
	}
	return rows
}

/*
================
publicCommerceReferences

The observers' copy of commerceReferences(items, before): the same rows,
keyed one per frame (itemReferenceFrames), so a session that already
holds a row is not sent it again. The actor keeps its single frame.
================
*/
func (rt *Runtime) publicCommerceReferences(items, before []inventory.Item) []wire.Frame {
	return rt.itemReferenceFrames(changedItems(items, before))
}

// The immutable merchandise dictionary is retained compressed and decoded into
// detached frames at world readiness; its wire encoding is unchanged.
// It closes the bootstrap/purchase race without forwarding inventory contents.
/*
================
CommerceReferenceSeed
================
*/
func (rt *Runtime) CommerceReferenceSeed() []wire.Frame {
	frames := make([]wire.Frame, len(rt.commerceReferenceSeed))
	for i, f := range rt.commerceReferenceSeed {
		reader, err := gzip.NewReader(bytes.NewReader(f.Payload))
		if err != nil {
			panic(err)
		}
		payload, err := io.ReadAll(reader)
		reader.Close()
		if err != nil {
			panic(err)
		}
		frames[i] = wire.Frame{Opcode: f.Opcode, Payload: payload}
	}
	return frames
}

/*
================
prepareCommerceReferences

The seed covers every shop content and every fortress's forge items. The
native client reads its own refobjitem; here the production window names
and draws the forge items, which no shop sells, from this seed.
================
*/
func (rt *Runtime) prepareCommerceReferences() {
	rt.commerceReferenceSeed = nil
	seen := map[uint32]bool{}
	items := []inventory.Item{}
	for _, offers := range rt.Commerce.Tabs {
		for _, offer := range offers {
			for _, content := range offer.Contents {
				ref := content.Ref
				if seen[ref.RefObjID] {
					continue
				}
				seen[ref.RefObjID] = true
				items = append(items, inventory.Item{RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags()})
			}
		}
	}
	if source := rt.deps.ItemReferences(); source != nil {
		for id := range rt.fortressForges.refs() {
			if ref, ok := source.ItemRefByID(id); ok && ref != nil && !seen[id] {
				seen[id] = true
				items = append(items, inventory.Item{RefObjID: id, Codename: ref.Codename, TypeFlags: ref.TypeFlags()})
			}
		}
	}
	sort.Slice(items, func(i, j int) bool { return items[i].RefObjID < items[j].RefObjID })
	for len(items) > 0 {
		n := len(items)
		if n > 64 {
			n = 64
		}
		frame := rt.commerceReferences(items[:n], nil)
		var compressed bytes.Buffer
		writer := gzip.NewWriter(&compressed)
		if _, err := writer.Write(frame.Payload); err != nil {
			panic(err)
		}
		if err := writer.Close(); err != nil {
			panic(err)
		}
		frame.Payload = compressed.Bytes()
		rt.commerceReferenceSeed = append(rt.commerceReferenceSeed, frame)
		items = items[n:]
	}
}
