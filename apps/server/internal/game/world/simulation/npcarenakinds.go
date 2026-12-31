/*
===========================================================================

npcarenakinds.go - the arena NPC kinds, resolved by codename

Port-only, not native (#3648, #3910). The Styria Clash and the Battle
Arena stand NPC kinds the v1.150 tables do not carry: the arena manager
and exchanger in town, the treasure box in world 107, the Flag worlds'
poles and dropped flag. The client draws an object only from a
characterdata row it holds (it binds the spawn's RefObjID to the row and
loads the row's .bsr), so the variant build stages each kind as a row
(scripts/content/styria_import.py, scripts/content/battle_arena_import.py, through
later_npc_kinds), at identities of its own allocation; a codename the
tree already holds keeps its row (the VSRO import authors
NPC_BATTLE_ARENA_MANAGER at its own identity). Nothing here hard-codes
an identity: every kind is resolved by codename from the loaded tables,
and a switch whose kind the tables lack refuses at boot, naming the
codename and the layer that stages it, instead of spawning an object no
client can draw.

===========================================================================
*/
package simulation

import (
	"fmt"
	"sort"
	"strings"

	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/styria"
)

// The build layers that stage the arena kinds, named in a boot refusal.
const (
	styriaKindsLayer = "scripts/content/styria_import.py (SRO_STYRIA_CLASH)"
	arenaKindsLayer  = "scripts/content/battle_arena_import.py (SRO_BATTLE_ARENA)"
)

/*
================
arenaKindNeed

One kind a switch stands, and the build layer that stages its row.
================
*/
type arenaKindNeed struct {
	codename string
	layer    string
}

/*
================
arenaKindNeeds

The kinds the switches in force stand: the manager for either
programme, the box for the Styria Clash, the exchanger and the Flag
kinds for the Battle Arena. Off, none.
================
*/
func arenaKindNeeds() []arenaKindNeed {
	var needs []arenaKindNeed
	if styria.Enabled() {
		needs = append(needs,
			arenaKindNeed{styria.ManagerCodename, styriaKindsLayer},
			arenaKindNeed{styria.BoxCodename, styriaKindsLayer})
	}
	if battlearena.Enabled() {
		needs = append(needs,
			arenaKindNeed{styria.ManagerCodename, arenaKindsLayer},
			arenaKindNeed{battlearena.ExchangerCodename, arenaKindsLayer})
		for _, code := range battlearena.FlagKindCodenames() {
			needs = append(needs, arenaKindNeed{code, arenaKindsLayer})
		}
	}
	return needs
}

/*
================
arenaRefsByCodename

The NPC-class references by codename. A codename two rows share is
ambiguous and resolves to neither (one codename stands in one row).
================
*/
func arenaRefsByCodename(refs map[uint32]npcWorldRef) map[string]npcWorldRef {
	byCodename := make(map[string]npcWorldRef, len(refs))
	shared := make(map[string]bool)
	for _, ref := range refs {
		if _, seen := byCodename[ref.codename]; seen {
			shared[ref.codename] = true
			continue
		}
		byCodename[ref.codename] = ref
	}
	for code := range shared {
		delete(byCodename, code)
	}
	return byCodename
}

/*
================
ArenaKinds

The arena kinds the switches in force stand, resolved from the tables.
The zero value resolves nothing.
================
*/
type ArenaKinds struct {
	refs map[string]npcWorldRef
}

/*
================
LoadArenaKinds

Resolves every kind the switches in force need from textdataDir's
characterdata. A missing (or ambiguous) codename refuses with the
codenames and the layers that stage them.
================
*/
func LoadArenaKinds(textdataDir string) (ArenaKinds, error) {
	needs := arenaKindNeeds()
	for _, code := range FlagWarKindCodenames() {
		needs = append(needs, arenaKindNeed{code, "Capture the Flag characterdata"})
	}
	return resolveArenaKinds(arenaRefsByCodename(loadNpcWorldRefs(textdataDir)), needs)
}

/*
================
resolveArenaKinds

The needs against a codename index; the refusal lists every missing
codename once, sorted, with its layer.
================
*/
func resolveArenaKinds(byCodename map[string]npcWorldRef, needs []arenaKindNeed) (ArenaKinds, error) {
	kinds := ArenaKinds{refs: make(map[string]npcWorldRef, len(needs))}
	missing := make(map[string]string)
	for _, need := range needs {
		ref, ok := byCodename[need.codename]
		if !ok {
			if _, listed := missing[need.codename]; !listed {
				missing[need.codename] = need.layer
			}
			continue
		}
		kinds.refs[need.codename] = ref
	}
	if len(missing) == 0 {
		return kinds, nil
	}
	codes := make([]string, 0, len(missing))
	for code := range missing {
		codes = append(codes, code)
	}
	sort.Strings(codes)
	parts := make([]string, 0, len(codes))
	for _, code := range codes {
		parts = append(parts, code+" (staged by "+missing[code]+")")
	}
	return ArenaKinds{}, fmt.Errorf("arena NPC kinds absent from characterdata: %s", strings.Join(parts, ", "))
}

/*
================
ID

The RefObjID a resolved codename stands at; 0 for one not resolved.
================
*/
func (k ArenaKinds) ID(codename string) uint32 {
	return k.refs[codename].refObjID
}

/*
================
Name

The display name of a resolved codename and the string identity it
came from (characterdata's name column, through textdataname): the
spawn row's name, which the client draws over the object before its own
reference row. A codename not resolved names itself, with no identity.
================
*/
func (k ArenaKinds) Name(codename string) (name, nameStrID string) {
	ref, ok := k.refs[codename]
	if !ok || ref.name == "" {
		return codename, ""
	}
	return ref.name, ref.nameID
}

/*
================
ref

The resolved reference row for a codename.
================
*/
func (k ArenaKinds) ref(codename string) (npcWorldRef, bool) {
	ref, ok := k.refs[codename]
	return ref, ok
}

/*
================
Defs

One reference-only def per resolved kind, sorted by identity: the
client's NPC mirror rows (enterworld NpcRefObjSnapshot) and the model
bake's roster (sro-evidence spawnable-npcs) carry every kind a match
or a world may stand, though none is placed here.
================
*/
func (k ArenaKinds) Defs() []NpcDef {
	defs := make([]NpcDef, 0, len(k.refs))
	for _, ref := range k.refs {
		defs = append(defs, newWorldNpc(ref, 0, Spawn{}, worldNpcLookups{}))
	}
	sort.Slice(defs, func(i, j int) bool { return defs[i].RefObjID < defs[j].RefObjID })
	return defs
}
