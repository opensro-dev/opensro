/*
===========================================================================
malltransport.go - identify the mall transport families for speed and cargo
===========================================================================
*/
package enterworld

import (
	"strings"

	"opensro.online/server/internal/domain"
)

// EnvMallTransportSpeed selects the factor for the three mall families.
const EnvMallTransportSpeed = "SRO_MALL_TRANSPORT_SPEED"

// mallTransportFamilies are the COS_T_ codename families MALL_PET_D_CART sells.
var mallTransportFamilies = []string{"COS_T_BUFFALO", "COS_T_RHINOCEROS", "COS_T_WHITEELEPHANT"}

const (
	// tidKindMask keeps a characterdata TID word's TypeID1-3 bits (the
	// same mask cossummoning.go and cosrecord.go test inline).
	tidKindMask = 0x7fe
	// tidKindCOS is the masked TID word of a COS (TypeID1-3 1/2/3).
	tidKindCOS = 0x1c6
	// transportBand is a COS's TypeID4 band for a trade transport.
	transportBand = domain.TransportBand
)

/*
================
isMallTransport
================
*/
func isMallTransport(ref *CharacterRef) bool {
	if ref == nil || ref.TidWord&tidKindMask != tidKindCOS || ref.TidWord>>11 != transportBand {
		return false
	}
	for _, family := range mallTransportFamilies {
		if ref.Codename == family || strings.HasPrefix(ref.Codename, family+"_") {
			return true
		}
	}
	return false
}

/*
================
IsMallTransport

Whether a character row is an Item Mall trade transport (the families
MALL_PET_D_CART sells). The trade tier measures those against the
largest ordinary transport's bag instead of their own (#3142).
================
*/
func IsMallTransport(ref *CharacterRef) bool {
	return isMallTransport(ref)
}
