/*
===========================================================================

sealpercents.go - the "tier=percent" lists the port-only seal knobs share

Two owner knobs name seal chances as percents per tier: the Magic Pop
prizes (SRO_MAGIC_POP_SEAL_CHANCES, "star=50,moon=10,sun=5") and the
unique kill seals (SRO_UNIQUE_SEAL_CHANCES, "moon=10,sun=5"). One parser
reads both, so a typo refuses the same way in each: an unknown or repeated
tier, a missing "=", or a percent outside 0..100 is an error that stops the
boot, never a silent default. Magic Pop's percents may carry two decimals
(owner 2026-12-06: half the unique chances, so a 2.5% Sun); the unique
knob stays whole percents.

===========================================================================
*/

package progression

import (
	"fmt"
	"strconv"
	"strings"
)

const (
	// maxSealPercent is the largest chance a tier may name.
	maxSealPercent = 100
	// hundredthsPerPercent scales a percent to the hundredths
	// SealHundredths returns.
	hundredthsPerPercent = 100
	// maxSealDecimals is the most decimals a percent may carry.
	maxSealDecimals = 2
)

/*
================
SealPercents

The whole percent each tier of text names, keyed by its lower-case tier
name. allowed lists the tiers the knob accepts; env names the knob in
errors. Empty text is an empty map: the caller keeps its shipped chances.
A percent with decimals is refused here (SealHundredths takes them).
================
*/
func SealPercents(env, text string, allowed ...string) (map[string]uint32, error) {
	hundredths, err := SealHundredths(env, text, allowed...)
	if err != nil {
		return nil, err
	}
	percents := map[string]uint32{}
	for tier, value := range hundredths {
		if value%hundredthsPerPercent != 0 {
			return nil, fmt.Errorf("%s: %s chance must be a whole percent", env, tier)
		}
		percents[tier] = value / hundredthsPerPercent
	}
	return percents, nil
}

/*
================
SealHundredths

As SealPercents, in hundredths of a percent, admitting up to
maxSealDecimals decimals ("sun=2.5" is 250).
================
*/
func SealHundredths(env, text string, allowed ...string) (map[string]uint32, error) {
	chances := map[string]uint32{}
	text = strings.TrimSpace(text)
	if text == "" {
		return chances, nil
	}
	for _, field := range strings.Split(text, ",") {
		name, value, found := strings.Cut(field, "=")
		if !found {
			return nil, fmt.Errorf("%s: %q is not tier=percent", env, field)
		}
		tier := strings.ToLower(strings.TrimSpace(name))
		if err := sealTierAdmitted(env, tier, allowed, chances); err != nil {
			return nil, err
		}
		hundredths, ok := percentHundredths(strings.TrimSpace(value))
		if !ok {
			return nil, fmt.Errorf("%s: %s chance %q is not a percent 0..%d", env, tier, value, maxSealPercent)
		}
		chances[tier] = hundredths
	}
	return chances, nil
}

/*
================
percentHundredths

A percent 0..maxSealPercent with at most maxSealDecimals decimals, in
hundredths. Parsed as two integers, never a float, so "2.5" is exactly 250.
================
*/
func percentHundredths(value string) (uint32, bool) {
	whole, fraction, _ := strings.Cut(value, ".")
	if whole == "" || len(fraction) > maxSealDecimals || strings.HasPrefix(whole, "-") {
		return 0, false
	}
	percent, err := strconv.Atoi(whole)
	if err != nil {
		return 0, false
	}
	fraction += strings.Repeat("0", maxSealDecimals-len(fraction))
	cents, err := strconv.Atoi(fraction)
	if err != nil || strings.HasPrefix(fraction, "-") || strings.HasPrefix(fraction, "+") {
		return 0, false
	}
	hundredths := percent*hundredthsPerPercent + cents
	if hundredths > maxSealPercent*hundredthsPerPercent {
		return 0, false
	}
	return uint32(hundredths), true
}

/*
================
sealTierAdmitted

Refuses a tier the knob does not accept, or one already named.
================
*/
func sealTierAdmitted(env, tier string, allowed []string, seen map[string]uint32) error {
	if _, repeated := seen[tier]; repeated {
		return fmt.Errorf("%s: seal tier %q named twice", env, tier)
	}
	for _, name := range allowed {
		if name == tier {
			return nil
		}
	}
	return fmt.Errorf("%s: unknown seal tier %q (accepts %s)", env, tier, strings.Join(allowed, ", "))
}
