/*
===========================================================================

fellowriding.go - riding a Fellow pet (COS_PET2_*), a later-native switch

Later-native (v1.696, #4796): the Fellow kinds and their saddle models
are the v1.696 client's (CICPet2, ICPet2.cpp). The v1.150 client that
sets our scope has no Fellow, but its ride toggle (74B5), ride state
(B4B5), saddle-bone seating and CanRide command gate are kind-generic,
so a Fellow rides through the transport transition unchanged. Off, the
default here, is the v1.150 baseline: a Fellow is a growth pet nobody
rides. On, HandleCosRide admits a Fellow kind beside bands 1 and 2 and
the client presents the kind's saddle model (its characterinfo ride
BSR, staged by the v1.696 pet pass).

===========================================================================
*/
package action

import (
	"os"
	"strings"
)

// EnvFellowRiding turns Fellow riding on ("on", "1", "true").
const EnvFellowRiding = "SRO_FELLOW_RIDING"

// fellowCodenamePrefix names every Fellow kind the pet pass stages:
// the COS_PET2_* level rows and their single-row evolution summons.
const fellowCodenamePrefix = "COS_PET2_"

/*
================
FellowRidingFromEnv
================
*/
func FellowRidingFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvFellowRiding))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
isFellowCodename

Whether a character codename is a Fellow kind: the one later-native
COS family the growth lane carries (#4788), so the prefix is the kind
test every Fellow gate shares. The evolution summons match it too;
their rows carry no CanRide, so the shared ride transition still
refuses them on its own gate.
================
*/
func isFellowCodename(codename string) bool {
	return strings.HasPrefix(codename, fellowCodenamePrefix)
}
