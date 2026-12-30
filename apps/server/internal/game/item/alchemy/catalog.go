/*
===========================================================================

catalog.go - the alchemy reference catalog

Package alchemy owns reference-driven Alchemy rules. It never mutates a
character or writes to a session; action commits its detached plans. The
catalog is the itemdata, magicoption and magicoptionassign projection
those rules read.

===========================================================================
*/

package alchemy

import (
	"fmt"
	"math"
	"path/filepath"
	"strconv"
	"strings"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
)

/*
================
Reference

One itemdata row as alchemy reads it.
================
*/
type Reference struct {
	ID    uint32
	Name  string
	Flags uint16
	// Cash is itemdata column 7 (CashItem), natively bit 0 of the type
	// word; Flags leaves that bit clear (enterworld ItemRef.TypeFlags).
	Cash         bool
	Class        int
	Rarity       int
	MaxMagic     int
	Price        uint32
	Stack        uint16
	Params       [5]uint32
	Descriptions [5]string
	// SocketCount is the most sockets the item can hold, StoneSkills the
	// skill of each level of a socket stone (socketrules.go).
	SocketCount int
	StoneSkills []string
}

/*
================
Magic

One magicoption.txt row: param id, codename, degree, tag, the three
generator params and the item categories it may land on.
================
*/
type Magic struct {
	ID         uint16
	Name       string
	Degree     int
	Tag        uint32
	Params     [3]uint32
	Categories []string
}

/*
================
Catalog
================
*/
type Catalog struct {
	Items map[string]Reference
	Magic map[uint16]Magic
	// Loaded through the explicit v1.150 compatibility profile. Missing or
	// malformed pools still refuse before mutation; no on-demand fallback.
	DissolveDrops map[int]DissolvePool
	// AvatarOptions are the option codenames magicoptionassign.txt gives
	// each avatar part, keyed by TID4 (avatar.go).
	AvatarOptions map[uint8][]string
	// Rates is the shard's port-only reinforcement table (rates.go); nil
	// keeps every elixir's authored chance.
	Rates ReinforceRates
	// MaxPlus is the shard's enhancement cap (maxplus.go); 0 is native.
	MaxPlus uint8
	// NoAssimilation removes stone assimilation (noassimilation.go);
	// false is native.
	NoAssimilation bool
	// StoneCheckFirst checks a magic stone before the roll
	// (stonecheckfirst.go); false is native.
	StoneCheckFirst bool
	// Nasrun admits the Devil's Spirit as a reinforce target for
	// Sabakun's jewel (nasrun.go); false is native.
	Nasrun bool
	// MagicCube admits a non-empty Magic Cube in the reinforce elixir slot
	// (port-only, not native, #3906); false is native.
	MagicCube bool
	// AlchemyBox charges the Advanced Destroyer Rondo for a degree-12
	// dismantle (later-native v1.696, #3915; box.go); false is the
	// v1.150 baseline.
	AlchemyBox bool
	// Sockets are the socket rules (socketrules.go, #3911); nil is native:
	// no item takes a socket.
	Sockets *SocketRules
	// Crafting are the recipes (craftrules.go, #4575); nil is native: nothing
	// is learned or crafted.
	Crafting *CraftRules
	// Awaken are the gear upgrades (awakenrules.go, #4574); nil is native:
	// an Awaken Stone does nothing.
	Awaken *AwakenRules
}

/*
================
LoadCatalog
================
*/
func LoadCatalog(dir string, source enterworld.ItemRefSource) (*Catalog, error) {
	c := &Catalog{Items: map[string]Reference{}, Magic: map[uint16]Magic{}}
	stackOverrides := map[string]uint16{}
	files, err := filepath.Glob(filepath.Join(dir, "itemdata*.txt"))
	if err != nil {
		return nil, err
	}
	for _, path := range files {
		for _, a := range enterworld.ReadTextdataFile(path) {
			if len(a) < 128 || a[0] != "1" || !enterworld.ItemRowServed(a[2]) {
				continue
			}
			ref, ok := source.ItemRefByCodename(a[2])
			if !ok || ref == nil {
				return nil, fmt.Errorf("alchemy: missing item reference %s", a[2])
			}
			r := Reference{ID: ref.RefObjID, Name: a[2], Flags: ref.TypeFlags(), Cash: ref.CashItem}
			price, pe := strconv.ParseInt(a[26], 10, 64)
			stack, se := strconv.ParseInt(a[57], 10, 64)
			if pe != nil || se != nil || price < -1 || price > 0x7fffffff || stack < -1 || stack > 65535 {
				return nil, fmt.Errorf("alchemy: invalid price/stack %s", a[2])
			}
			r.Price, r.Stack = uint32(max(price, 0)), uint16(max(stack, 0))
			effectiveStack := ref.NativeFields.Get("maxStack")
			if math.IsNaN(effectiveStack) || math.IsInf(effectiveStack, 0) || effectiveStack < -1 ||
				effectiveStack > math.MaxUint16 || effectiveStack != math.Trunc(effectiveStack) {
				return nil, fmt.Errorf("alchemy: invalid effective stack %s", a[2])
			}
			if effective := uint16(max(effectiveStack, 0)); effective != r.Stack {
				stackOverrides[r.Name] = effective
			}
			if len(a) < 159 {
				return nil, fmt.Errorf("alchemy: incomplete item %s", a[2])
			}
			r.Rarity, err = strconv.Atoi(a[15])
			if err != nil {
				return nil, err
			}
			r.MaxMagic, err = strconv.Atoi(a[158])
			if err != nil || r.MaxMagic < 0 || r.MaxMagic > 12 {
				return nil, fmt.Errorf("alchemy: invalid magic capacity %s", a[2])
			}
			r.Class, err = strconv.Atoi(a[61])
			if err != nil {
				return nil, fmt.Errorf("alchemy: %s item class: %w", a[2], err)
			}
			for i := range r.Params {
				n, e := strconv.ParseInt(a[118+2*i], 10, 64)
				if e != nil || n < -1 || n > 0xffffffff {
					return nil, fmt.Errorf("alchemy: %s parameter %d", a[2], i+1)
				}
				r.Params[i] = uint32(n)
				r.Descriptions[i] = a[119+2*i]
			}
			readSocketColumns(&r, a)
			c.Items[r.Name] = r
		}
	}
	for _, a := range enterworld.ReadTextdataFile(filepath.Join(dir, "magicoption.txt")) {
		if len(a) < 31 || a[0] != "1" {
			continue
		}
		id, e := strconv.ParseUint(a[1], 10, 16)
		if e != nil || id == 0 {
			return nil, fmt.Errorf("alchemy: invalid magic id")
		}
		degree, e := strconv.Atoi(a[4])
		if e != nil {
			return nil, e
		}
		tag, e := strconv.ParseUint(a[7], 10, 32)
		if e != nil {
			return nil, e
		}
		m := Magic{ID: uint16(id), Name: a[2], Degree: degree, Tag: uint32(tag)}
		for i := range m.Params {
			n, e := strconv.ParseUint(a[8+i], 10, 32)
			if e != nil {
				return nil, e
			}
			m.Params[i] = uint32(n)
		}
		for i := 29; i+1 < len(a); i += 2 {
			if a[i] != "xxx" && a[i+1] != "0" {
				m.Categories = append(m.Categories, strings.ToLower(a[i]))
			}
		}
		if _, exists := c.Magic[m.ID]; exists {
			return nil, fmt.Errorf("alchemy: duplicate magic id %d", m.ID)
		}
		c.Magic[m.ID] = m
	}
	if len(c.Items) == 0 || len(c.Magic) == 0 {
		return nil, fmt.Errorf("alchemy: itemdata and magicoption tables are required")
	}
	// Always append the v1.188 avatar Lucky and 4x stacking rows absent from
	// v1.150 magicoption.txt (Media.pk2 rows 370..376; avatar-luck-and-4x-stacking.md);
	// refuse any id collision with the loaded table.
	// The Devil's Spirit stone's row rides with them (enterworld/nasrunoption.go).
	for _, overlay := range enterworld.PortMagicOptions() {
		id := uint16(overlay.ParamID)
		if _, exists := c.Magic[id]; exists {
			return nil, enterworld.AvatarV188OptionCollisionError(overlay.ParamID)
		}
		m := Magic{
			ID:     id,
			Name:   overlay.OptionName,
			Degree: int(overlay.Degree),
			Tag:    overlay.Tag,
		}
		if overlay.RangeWords != nil {
			m.Params = *overlay.RangeWords
		}
		for _, cat := range overlay.Descriptors {
			m.Categories = append(m.Categories, strings.ToLower(cat))
		}
		c.Magic[id] = m
	}
	if _, ok := c.Option("MATTR_DEC_MAXDUR", 3); !ok {
		return nil, fmt.Errorf("alchemy: missing native durability curse level 3")
	}
	if err := c.loadAvatarOptions(dir); err != nil {
		return nil, err
	}
	if err := c.loadDissolveProfile(); err != nil {
		return nil, err
	}
	// The dissolution profile validates authored singleton stones. Apply
	// port-only placement caps after admission so production uses the same
	// effective limits as pickup without weakening that native-data check.
	for name, stack := range stackOverrides {
		ref := c.Items[name]
		ref.Stack = stack
		c.Items[name] = ref
	}
	return c, nil
}

/*
================
Option

The magicoption row with this codename at this degree.
================
*/
func (c *Catalog) Option(name string, degree int) (Magic, bool) {
	for _, m := range c.Magic {
		if m.Name == name && m.Degree == degree {
			return m, true
		}
	}
	return Magic{}, false
}

/*
================
OptionByTag

The magicoption row with this tag at this degree: how a later gacha
spec's M token names its option (the reference server's resolver finds the
tag's group, then picks the degree row; see
research/findings/magic-pop-biiv-server-v1188.md).
================
*/
func (c *Catalog) OptionByTag(tag uint32, degree int) (Magic, bool) {
	if c == nil {
		return Magic{}, false
	}
	for _, m := range c.Magic {
		if m.Tag == tag && m.Degree == degree {
			return m, true
		}
	}
	return Magic{}, false
}

/*
================
MagicValueBounds

The lowest and highest value RollMagicValue can draw for the option, the
range the v1.188 row loader holds a fixed gacha value to (see
research/findings/magic-pop-biiv-server-v1188.md).
================
*/
func MagicValueBounds(m Magic) (uint32, uint32, bool) {
	var low, high uint32
	found := false
	for _, p := range m.Params {
		for _, v := range []uint32{p >> 16, p & 65535} {
			if v == 0 {
				continue
			}
			if !found || v < low {
				low = v
			}
			high = max(high, v)
			found = true
		}
	}
	return low, high, found
}

/*
================
Catalog.MagicLimit

The most magic options an item may carry: its reference's MaxMagic,
one more per 'dura'/'nrep' option already on it, hard-capped at 12 -
magicLimit, exported for the GM item forge, which must refuse a blue
set the alchemy lanes would refuse to grow (action/forge.go).
================
*/
func (c *Catalog) MagicLimit(item inventory.Item) int {
	return c.magicLimit(item)
}

/*
================
Reference.Degree

The item's degree: equipment classes come in threes per degree.
================
*/
func (r Reference) Degree() int {
	if r.Class <= 0 {
		return 0
	}
	if r.Flags&0x7c == 0x2c {
		return (r.Class-1)/3 + 1
	}
	return r.Class
}

/*
================
EquipmentCategory

The alchemy family of an item's type flags: weapon, shield, armor or
accessory; empty for anything else (the Devil's Spirit included).
================
*/
func EquipmentCategory(flags uint16) string {
	return category(flags)
}

/*
================
category
================
*/
func category(flags uint16) string {
	if flags&0x7e != 0x2c {
		return ""
	}
	switch (flags >> 7) & 15 {
	case 6:
		return "weapon"
	case 4:
		return "shield"
	case 5, 12:
		return "accessory"
	case 1, 2, 3, 9, 10, 11:
		return "armor"
	}
	return ""
}

/*
================
Magic.Allows
================
*/
func (m Magic) Allows(flags uint16) bool {
	itemCategory := category(flags)
	// magicoption.txt can constrain an option to a body part (HP/MP use
	// helm/mail/pants), not just the broad armor family. Resolve those names
	// through the shared equipment socket owner; treating them as "armor"
	// would incorrectly admit shoulders, gloves and boots.
	bodyPart := ""
	if itemCategory == "armor" {
		socket, valid := inventory.EquipSocketForTypeFlags(flags)
		if valid {
			switch socket {
			case inventory.SocketHead:
				bodyPart = "helm"
			case inventory.SocketBody:
				bodyPart = "mail"
			case inventory.SocketLeg:
				bodyPart = "pants"
			}
		}
	}
	for _, c := range m.Categories {
		if c != "" && (c == itemCategory || c == bodyPart) {
			return true
		}
	}
	return false
}
