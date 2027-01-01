/*
===========================================================================

craftrecipes.go - the crafting recipes as the world-entry blob lists them

Port-only, later-native (v1.696, #4575). The later client reads its recipes
from its own tables; this client gets the ones the shard runs, with the names
and icons of items it may never have met. What the player has learned comes as
the later client's own list packet.

===========================================================================
*/
package enterworld

/*
================
CraftItemPublication

Chance is a result's, out of 1; a material has none. Degree is an element's,
whose material line names it instead of the item.
================
*/
type CraftItemPublication struct {
	RefObjID uint32  `json:"refObjId"`
	Name     string  `json:"name"`
	Icon     string  `json:"icon,omitempty"`
	Amount   uint32  `json:"amount"`
	Chance   float64 `json:"chance,omitempty"`
	Degree   int     `json:"degree,omitempty"`
}

/*
================
CraftGroupPublication

One takes any one of Items; otherwise all of them are needed. A group too
long to list names its kind in Caption, a text key, and its items in AnyOf: a
piece takes one of them.
================
*/
type CraftGroupPublication struct {
	One     bool                   `json:"one,omitempty"`
	Items   []CraftItemPublication `json:"items,omitempty"`
	Caption string                 `json:"caption,omitempty"`
	AnyOf   []uint32               `json:"anyOf,omitempty"`
}

/*
================
CraftRecipePublication

Tab is the later client's page of recipes. Lessons is the gold each NPC asks
for the recipe, by the NPC's codename. Wait is the seconds before it can be
crafted again.
================
*/
type CraftRecipePublication struct {
	ID        uint32                  `json:"id"`
	Code      string                  `json:"code"`
	Name      string                  `json:"name"`
	Tab       int64                   `json:"tab"`
	Order     int64                   `json:"order"`
	Level     int64                   `json:"level"`
	Seconds   uint8                   `json:"seconds"`
	Wait      uint32                  `json:"wait,omitempty"`
	Materials []CraftGroupPublication `json:"materials"`
	Results   []CraftItemPublication  `json:"results"`
	Lessons   map[string]uint64       `json:"lessons,omitempty"`
}
