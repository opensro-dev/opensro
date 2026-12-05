/*
===========================================================================

titleoptions.go - the worn title's magic option in the keeper (#3502)

Later-native, not port-only: a title in the later client's table
carries one magic option (RefMagicOptByTitle, cut to titleoptions.txt
by scripts/content/title_import.py) that applies while the title is
worn. Only the worn title counts; owning one changes nothing, and
choosing or untitling swaps the writes with the id, because the whole
projection is one pure function of the character record.

The option joins the port's own magicoption table BY CODENAME: the
later and v1.150 param-id spaces differ, but a MATTR_* codename is
the same option in both, and its keeper writing is the v1.150 tag's
(the tag is degree-invariant, so the codename's lowest row answers).
What a codename lands as is therefore exactly what the same option
does on a worn item, through the one option-to-keeper pass
(magicOptionWrites), keyed to the title as its own keeper source:
the flat and percent families (STR, INT, HP, MP, the avatar rates,
the elemental resists, the evasion rates, the regen rates) and the
written-nothing ones (luck, the item ratings) behave as they do on
items. The status resistances are not keeper writes; they join the
abnormal buckets the learned projection fills, and MATTR_RESIST_ALL_SET
rides the port's option-390 treatment (the elemental keeper params
flat plus the Sleep/Fear/Disease/Combustion bucket percents).

Options whose codename the v1.150 table does not carry (the
move-speed, critical, regen-pair, party-damage and kindred titles)
write nothing here; the boot audit at wiring time names them, and
the deferred families are recorded on #3502. An option that resolves
but whose tag this build's pass cannot write also writes nothing:
a worn title must never refuse the wearer's whole projection.

===========================================================================
*/
package combat

import (
	"fmt"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/paramkeeper"
	"opensro.online/server/internal/game/title"
)

const (
	// titleOptionSource keys the worn title's keeper writes.
	// INFERENCE: the native keeper keys a write by its owner; the
	// port numbers equipment 1024+socket and avatar rows 1088+socket
	// (avatar sockets stay under 64), so the title takes 1152, clear
	// of both and of the 2048+ set/passive range.
	titleOptionSource = 1152

	// The later codenames with no keeper write of their own: each
	// lands in the abnormal buckets below instead. MATTR_RESIST_CSMP
	// is the combustion resistance (the later 'csmp' tag names the
	// abnormal Combustion status).
	titleResistStunCodename       = "MATTR_RESIST_STUN"
	titleResistSleepCodename      = "MATTR_RESIST_SLEEP"
	titleResistFearCodename       = "MATTR_RESIST_FEAR"
	titleResistDiseaseCodename    = "MATTR_RESIST_DISEASE"
	titleResistCombustionCodename = "MATTR_RESIST_CSMP"
	titleResistAllCodename        = "MATTR_RESIST_ALL_SET"
)

// magicOptionCodenameSource is the codename door into the magic
// option table (enterworld.TextdataMagicOptions carries it): the
// worn title's option names its MATTR_* codename, never a param id.
type magicOptionCodenameSource interface {
	MagicOptionByCodename(codename string) (*enterworld.MagicOptionRow, bool)
}

/*
================
titleResistStatuses

The abnormal statuses one title resistance codename raises: a
single status, or the option-390 four for the all-set codename.
Empty for every other codename.
================
*/
func titleResistStatuses(codename string) []abnormal.Status {
	switch codename {
	case titleResistStunCodename:
		return []abnormal.Status{abnormal.Stun}
	case titleResistSleepCodename:
		return []abnormal.Status{abnormal.Sleep}
	case titleResistFearCodename:
		return []abnormal.Status{abnormal.Fear}
	case titleResistDiseaseCodename:
		return []abnormal.Status{abnormal.Disease}
	case titleResistCombustionCodename:
		return []abnormal.Status{abnormal.Combustion}
	case titleResistAllCodename:
		return []abnormal.Status{abnormal.Sleep, abnormal.Fear, abnormal.Disease, abnormal.Combustion}
	}
	return nil
}

/*
================
TitleOptionApplies

Whether a title option codename applies in this build: a status
codename lands in its abnormal bucket, and any other codename
applies when the magic-option table resolves it by codename. The
boot audit (cmd/services/sro-gameworld) names the rest.
================
*/
func TitleOptionApplies(codename string, source enterworld.MagicOptionSource) bool {
	if len(titleResistStatuses(codename)) > 0 {
		return true
	}
	codenames, ok := source.(magicOptionCodenameSource)
	if !ok || codenames == nil {
		return false
	}
	_, ok = codenames.MagicOptionByCodename(codename)
	return ok
}

/*
================
titleOptionWrites

The keeper writes of the worn title's magic option, under the
title's own source: the option resolved by codename through the
same option-to-keeper pass a worn item's options run. No worn
title, no option row, a status-resistance codename (those land in
applyTitleStatusResistance) or a codename this build's table
cannot resolve all write nothing.
================
*/
func titleOptionWrites(character *domain.Character, source enterworld.MagicOptionSource) []paramkeeper.Write {
	option, ok := wornTitleOption(character)
	if !ok {
		return nil
	}
	if len(titleResistStatuses(option.Codename)) > 0 && option.Codename != titleResistAllCodename {
		return nil
	}
	if option.Codename == titleResistAllCodename {
		return titleResistAllWrites(option.Value)
	}
	codenames, ok := source.(magicOptionCodenameSource)
	if !ok || codenames == nil {
		return nil
	}
	row, ok := codenames.MagicOptionByCodename(option.Codename)
	if !ok || row == nil || row.Tag == 0 {
		return nil
	}
	writes, err := magicOptionWrites(titleOptionName(character), []magicOption{{tag: row.Tag, value: option.Value}}, titleOptionSource)
	if err != nil {
		return nil
	}
	return writes
}

/*
================
titleResistAllWrites

The all-set title's flat half: its value on each of the six
abnormal-resistance keeper params, under the title's source - the
port's option-390 writing (setbonus.go) carried by a title instead
of a worn set group. The bucket half rides applyTitleStatusResistance.
================
*/
func titleResistAllWrites(value uint32) []paramkeeper.Write {
	writes := make([]paramkeeper.Write, 0, setResistParamCount)
	for i := uint16(0); i < setResistParamCount; i++ {
		writes = append(writes, paramkeeper.Write{
			Parameter: setResistParamFirst + i,
			Channel:   paramkeeper.Flat,
			Source:    titleOptionSource,
			Value:     float32(value),
		})
	}
	return writes
}

/*
================
applyTitleStatusResistance

Adds the worn title's status resistance as a percent to its
buckets, through the abnormal source table itself - the same
buckets the learned real projection files by.
================
*/
func applyTitleStatusResistance(out *[17]abnormal.Resistance, character *domain.Character) {
	option, ok := wornTitleOption(character)
	if !ok {
		return
	}
	statuses := titleResistStatuses(option.Codename)
	if len(statuses) == 0 {
		return
	}
	for _, source := range abnormal.Sources {
		for _, status := range statuses {
			if source.Status == status {
				out[source.Resist].Percent += int32(option.Value)
			}
		}
	}
}

/*
================
wornTitleOption

The magic option of the title the character wears; false untitled
or when the option table carries no row for the worn id.
================
*/
func wornTitleOption(character *domain.Character) (title.Option, bool) {
	if character == nil || character.TitleID == 0 {
		return title.Option{}, false
	}
	return title.OptionOf(character.TitleID)
}

/*
================
titleOptionName

The worn title's codename for option error messages; the option
table can carry titles the name-line table leaves out (their
formats unauthored), so the id names those.
================
*/
func titleOptionName(character *domain.Character) string {
	if row, ok := title.Row(character.TitleID); ok {
		return row.Codename
	}
	return fmt.Sprintf("title %d", character.TitleID)
}
