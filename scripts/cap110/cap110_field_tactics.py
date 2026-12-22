"""
===========================================================================
cap110_field_tactics.py - the optional Alexandria field's spawn controls.
===========================================================================
"""
APIS_CODENAME = "MOB_SD_APIS"
CLIENT_NEST_SIGHT_RANGE = 100
# ISRO-R Tab_RefNest and Tab_RefTactics, cross-checked by position
# against the pinned client's placements. Promotion uses rand() % 101.
FIELD_PROMOTION_THRESHOLD = 10
# Every matched row has this same posture, even at a changed species.
# Keep the overlay's population tuning separate from combat tactics.
FIELD_TACTICS = {
	"MaxStamina": 150, "StaminaVariance": 50, "SightRange": 130,
	"ChangeTarget": 2, "HelpRequest": 2, "HelpResponse": 2,
	"DiversionBasis": 5, "DiversionKeepBasis": 4,
	"TraceBoundary": 1, "TraceData": 500, "AggressOnHoming": 1,
}
FIELD_DIVERSION = (0, 0, 0, 0, 0, 30, 0, 0)
# Inline tactics have no database identity. Reserve the unsigned sentinel
# for their link, never borrow a live tactics ID and its skill bindings.
FIELD_INLINE_CHAMPION = 0xFFFFFFFF
# These world-57 sectors have no dungeon bit in npcpos. The overlay also
# uses them as extra-nest anchors. Only one of four Heron nests rolls.
TOMB_ANCHOR_REGIONS = frozenset({
	29376, 29377, 29380, 29631, 29632, 29633, 29634, 29887, 29888, 29889, 29891, 30144, 30145,
})
TOMB_PROMOTING_NEST = ("MOB_SD_HERON", 29633, 937.57, 819.5, 1768.78)
NEST_KEY_PRECISION = 2


# ================
# client_controls
#
# The tactics_controls key set at the client-only posture: an ordinary
# aggressive field monster (AggressType 0, as the server reads it) with
# the synthesized sight range and no champion. Every other field is 0,
# the value the native template itself keeps for an anchor whose
# database tactics row it does not hold.
# ================
def client_controls():
	return {
		"ID": 0, "ObjectID": 0, "AIQoS": 0, "MaxStamina": 0, "StaminaVariance": 0,
		"SightRange": CLIENT_NEST_SIGHT_RANGE, "AggressType": 0, "AggressData": 0,
		"ChangeTarget": 0, "HelpRequest": 0, "HelpResponse": 0, "BattleStyle": 0,
		"BattleStyleData": 0, "DiversionBasis": 0, "DiversionKeepBasis": 0,
		"KeepDistance": 0, "KeepDistanceData": 0, "TraceType": 0, "TraceBoundary": 0,
		"TraceData": 0, "HomingType": 0, "HomingData": 0, "AggressOnHoming": 0,
		"FleeType": 0, "ChampionID": 0, "Flags": 0,
		"DiversionBasisData": [0] * 8, "DiversionKeepBasisData": [0] * 8,
	}


# ================
# field_promotion_threshold
#
# All ordinary world-1 placements agree, including the 278 positions
# where ISRO-R changed the species. Infer the same rule for the client's
# species there. Keep each tomb anchor's own rate and never promote Apis.
# ================
def field_promotion_threshold(code, region, x, y, z):
	if region not in TOMB_ANCHOR_REGIONS:
		return FIELD_PROMOTION_THRESHOLD
	key = (code, region, *(round(value, NEST_KEY_PRECISION) for value in (x, y, z)))
	return FIELD_PROMOTION_THRESHOLD if key == TOMB_PROMOTING_NEST else 0


# ================
# client_field_tactics
#
# The linked controls match the ordinary row except for identity and
# the link itself. A linked zero-rate nest still consumes the native
# promotion draw. Only Apis has no link. Other overlays keep their defaults.
# ================
def client_field_tactics(code, region, x, y, z):
	threshold = 0
	normal = client_controls()
	normal.update(FIELD_TACTICS, DiversionBasisData=list(FIELD_DIVERSION))
	champion = None
	if code != APIS_CODENAME:
		threshold = field_promotion_threshold(code, region, x, y, z)
		normal["ChampionID"] = FIELD_INLINE_CHAMPION
		champion = dict(normal, ID=FIELD_INLINE_CHAMPION, ChampionID=0)
	return {"ChampionGenPercentage": threshold, "Controls": normal, "Champion": champion}
