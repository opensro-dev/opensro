/*
===========================================================================

sealpercents.go - the "tier=percent" lists the port-only seal knobs share

Two owner knobs name seal chances as percents per tier: the Magic Pop
prizes (SRO_MAGIC_POP_SEAL_CHANCES, "star=50,moon=10,sun=5") and the
unique kill seals (SRO_UNIQUE_SEAL_CHANCES, "moon=10,sun=5"). One parser
reads both, so a typo refuses the same way in each: an unknown or repeated
tier, a missing "=", or a percent outside 0..100 is an error that stops the
boot, never a silent default.

===========================================================================
*/

package progression

import (
	"fmt"
	"strconv"
	"strings"
)

// maxSealPercent is the largest chance a tier may name.
const maxSealPercent = 100

/*
================
SealPercents

The percent each tier of text names, keyed by its lower-case tier name.
allowed lists the tiers the knob accepts; env names the knob in errors.
Empty text is an empty map: the caller keeps its shipped chances.
================
*/
func SealPercents(env, text string, allowed ...string) (map[string]uint32, error) {
	percents := map[string]uint32{}
	text = strings.TrimSpace(text)
	if text == "" {
		return percents, nil
	}
	for _, field := range strings.Split(text, ",") {
		name, value, found := strings.Cut(field, "=")
		if !found {
			return nil, fmt.Errorf("%s: %q is not tier=percent", env, field)
		}
		tier := strings.ToLower(strings.TrimSpace(name))
		if err := sealTierAdmitted(env, tier, allowed, percents); err != nil {
			return nil, err
		}
		percent, err := strconv.Atoi(strings.TrimSpace(value))
		if err != nil || percent < 0 || percent > maxSealPercent {
			return nil, fmt.Errorf("%s: %s chance %q is not a percent 0..%d", env, tier, value, maxSealPercent)
		}
		percents[tier] = uint32(percent)
	}
	return percents, nil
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
