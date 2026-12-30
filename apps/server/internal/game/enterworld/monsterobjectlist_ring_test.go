/*
===========================================================================

monsterobjectlist_ring_test.go - an Enraged variant's ground ring and name emblem

Port-only, custom: an Enraged reference row names its build's ring (slot
and tint) as wide as its body, within the client's bounds, and none
when the boot shows no ring.

===========================================================================
*/

package enterworld

import (
	"testing"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestEnragedGroundRing
================
*/
func TestEnragedGroundRing(t *testing.T) {
	ring := monster.EnragedRing{Shown: true, STRSlot: 3, INTSlot: 2,
		STR: [3]float64{1, 0.3, 0.25}, INT: [3]float64{0.6, 0.8, 1}}
	str := monster.MonsterRef{UniqueBuild: monster.UniqueBuildSTR, BodyRadius: 10}
	got := enragedGroundRing(ring, str)
	if got == nil || got.Slot != 3 || got.Tint != ring.STR || got.Size != 10*enragedRingBodies {
		t.Fatalf("STR ring = %+v, want slot 3, the STR tint, %v body radii", got, enragedRingBodies)
	}
	intl := monster.MonsterRef{UniqueBuild: monster.UniqueBuildINT, BodyRadius: 1}
	if got = enragedGroundRing(ring, intl); got.Slot != 2 || got.Tint != ring.INT || got.Size != selectionRingSize {
		t.Fatalf("small INT ring = %+v, want slot 2, the INT tint, the native width", got)
	}
	if got = enragedGroundRing(ring, monster.MonsterRef{BodyRadius: 1000}); got.Size != maxGroundRingSize {
		t.Fatalf("huge ring = %+v, want the client's widest", got)
	}
	if got = enragedGroundRing(monster.EnragedRing{}, str); got != nil {
		t.Fatalf("hidden ring = %+v, want none", got)
	}
}

/*
================
TestEnragedNameEmblem

Port-only, custom: an Enraged row names its build's emblem texture,
label and label colour, and the variant's name without its prefix; the
row's own name keeps the prefix. A hidden emblem publishes none.
================
*/
func TestEnragedNameEmblem(t *testing.T) {
	emblem := monster.EnragedEmblem{Shown: true,
		STRTexture: "Media/icon/item/etc/mall_vip_scroll_str.ddj", STR: [3]float64{1, 0.42, 0.34},
		INTTexture: "Media/icon/item/etc/mall_vip_scroll_int.ddj", INT: [3]float64{0.45, 0.7, 1}}
	base := monster.MonsterRef{Name: "Tiger Girl"}
	str := monster.MonsterRef{UniqueBuild: monster.UniqueBuildSTR}
	got := enragedNameEmblem(emblem, str, base)
	if got == nil || got.Texture != emblem.STRTexture || got.Name != "Enraged Tiger Girl" || got.Label != "STR" ||
		got.LabelColor != emblem.STR {
		t.Fatalf("STR emblem = %+v", got)
	}
	intl := monster.MonsterRef{UniqueBuild: monster.UniqueBuildINT}
	if got = enragedNameEmblem(emblem, intl, base); got.Texture != emblem.INTTexture || got.Label != "INT" ||
		got.LabelColor != emblem.INT {
		t.Fatalf("INT emblem = %+v", got)
	}
	if got = enragedNameEmblem(monster.EnragedEmblem{}, str, base); got != nil {
		t.Fatalf("hidden emblem = %+v, want none", got)
	}
}

/*
================
TestEnragedAura

Port-only, custom: an Enraged row names its build's permanent aura effect
and tint, and a hidden aura publishes none.
================
*/
func TestEnragedAura(t *testing.T) {
	aura := monster.EnragedAura{Shown: true, Effect: "monster/skill_nachal_attack1_motion_wait.efp",
		STR: [3]float64{1, 0.42, 0.34}, INT: [3]float64{0.45, 0.7, 1}}
	str := monster.MonsterRef{UniqueBuild: monster.UniqueBuildSTR}
	got := enragedAura(aura, str)
	if got == nil || got.Effect != aura.Effect || got.Tint != aura.STR {
		t.Fatalf("STR aura = %+v", got)
	}
	intl := monster.MonsterRef{UniqueBuild: monster.UniqueBuildINT}
	if got = enragedAura(aura, intl); got == nil || got.Tint != aura.INT {
		t.Fatalf("INT aura = %+v", got)
	}
	if got = enragedAura(monster.EnragedAura{}, str); got != nil {
		t.Fatalf("hidden aura = %+v, want none", got)
	}
}
