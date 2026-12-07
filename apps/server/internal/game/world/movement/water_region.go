package movement

import (
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"
)

const (
	regionIDRadix         = 16
	regionIDParseBitWidth = 16
)

func formatRegionID(id uint16) string {
	return fmt.Sprintf("0x%04x", id)
}

func parseRegionID(id string) uint16 {
	trimmed := strings.TrimPrefix(strings.TrimPrefix(strings.TrimSpace(id), "0X"), "0x")
	parsed, err := strconv.ParseUint(trimmed, regionIDRadix, regionIDParseBitWidth)
	if err != nil {
		return 0
	}
	return uint16(parsed)
}

/*
================
regionIDMatches

Whether a region id as the assets spell it ("0x6060", "6060", any case)
names regionID, without formatting a string: the surface resolution
compares it against every row of the world index on a region's first
touch, and formatting each row was most of what a caravan agent
allocated entering new ground (#4587). An empty id matches nothing and
an unparseable one reads as 0, as the formatted comparison did.
================
*/
func regionIDMatches(id string, regionID uint16) bool {
	return id != "" && parseRegionID(id) == regionID
}

func jsonInt(number json.Number) (int, bool) {
	if number == "" {
		return 0, false
	}
	value, err := number.Float64()
	if err != nil || math.IsNaN(value) || math.IsInf(value, 0) {
		return 0, false
	}
	if value != math.Trunc(value) {
		return 0, false
	}
	return int(value), true
}

/*
================
jsonU16

A non-negative integral JSON number no wider than a u16, else 0. The
placement identity fields (event_zone_gate.go) degrade to 0, which matches
no objectstring row.
================
*/
func jsonU16(number json.Number) uint16 {
	value, ok := jsonInt(number)
	if !ok || value < 0 || value > 0xffff {
		return 0
	}
	return uint16(value)
}

/*
================
jsonU32

jsonU16 for the placement's local object id.
================
*/
func jsonU32(number json.Number) uint32 {
	value, ok := jsonInt(number)
	if !ok || value < 0 {
		return 0
	}
	return uint32(value)
}
