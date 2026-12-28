/*
===========================================================================

seasonal_sky_test.go - the decoration's snowfalls and the town snow

Both skies are port-only (seasonal_sky.go); each test covers the flag
off (the native climate weather) beside on.

===========================================================================
*/
package action

import (
	"bytes"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/progression"
)

// An even UTC hour inside the decoration window: a snowfall falls from
// 00:00 to 01:00, and 01:10 is between snowfalls.
var (
	skySnowfallStart = time.Date(2026, 12, 20, 0, 0, 0, 0, time.UTC)
	skyInSnowfall    = skySnowfallStart.Add(10 * time.Minute)
	skyBetween       = skySnowfallStart.Add(70 * time.Minute)
)

/*
================
setDecoration

Reads the Christmas switch in mode decoration (on) or with the switch
off, the way the composition root reads it.
================
*/
func setDecoration(t *testing.T, rt *Runtime, on bool) {
	t.Helper()
	t.Setenv(progression.EnvChristmasEvent, map[bool]string{true: "on", false: "off"}[on])
	t.Setenv(progression.EnvChristmasEventWindow, "2026-12-20T00:00:00Z/2027-01-03T00:00:00Z")
	t.Setenv(progression.EnvChristmasEventMode, string(progression.ChristmasModeDecoration))
	rt.ChristmasDecoration = progression.ChristmasDecorationFromEnv()
}

/*
================
sceneWeather
================
*/
func sceneWeather(t *testing.T, rt *Runtime, i int, characters [2]*enterworld.Character) []byte {
	t.Helper()
	frames := rt.SceneWeatherFrames(testDivision, characters[i])
	if len(frames) != 1 {
		t.Fatalf("character %d scene weather %+v", i, frames)
	}
	return frames[0].Payload
}

/*
================
TestCitySnowSnowsOnlyInTowns

On, the town region snows at the steady strength and the open field
keeps its climate; off, both keep the climate's weather.
================
*/
func TestCitySnowSnowsOnlyInTowns(t *testing.T) {
	if !townRegion(weatherJangan) || townRegion(weatherSnowy) {
		t.Fatalf("fixture: Jangan town %v, snowy field town %v", townRegion(weatherJangan), townRegion(weatherSnowy))
	}
	for _, on := range []bool{false, true} {
		rt, characters := newWeatherTestRuntime(t, true, [2]uint16{weatherJangan, weatherSnowy})
		rt.CitySnow = on
		town := []byte{1, 180}
		if on {
			town = []byte{3, citySnowAmount}
		}
		if got := sceneWeather(t, rt, 0, characters); !bytes.Equal(got, town) {
			t.Fatalf("city snow %v: town weather % X, want % X", on, got, town)
		}
		if got := sceneWeather(t, rt, 1, characters); !bytes.Equal(got, []byte{1, 100}) {
			t.Fatalf("city snow %v: field weather % X, want the climate's 01 64", on, got)
		}
	}
}

/*
================
TestDecorationSnowfallReachesEveryone

On, a snowfall's start sends every player its strength and its end sends
the climate back; off, the tick sends nothing at either time.
================
*/
func TestDecorationSnowfallReachesEveryone(t *testing.T) {
	for _, on := range []bool{false, true} {
		rt, characters := newWeatherTestRuntime(t, true, [2]uint16{weatherJangan, weatherSnowy})
		setDecoration(t, rt, on)
		now := skyInSnowfall
		rt.Now = func() time.Time { return now }
		got := weatherDeliveries(t, rt.advanceWeather(1))
		if !on {
			if len(got) != 0 {
				t.Fatalf("decoration off sent %v", got)
			}
			continue
		}
		snow := []byte{3, snowfallAmount(skySnowfallStart)}
		for _, c := range characters {
			if !bytes.Equal(got[c.ID], snow) {
				t.Fatalf("snowfall start sent %v, want % X to everyone", got, snow)
			}
		}
		if scene := sceneWeather(t, rt, 1, characters); !bytes.Equal(scene, snow) {
			t.Fatalf("a late entry saw % X, want % X", scene, snow)
		}
		if again := rt.advanceWeather(2); len(again) != 0 {
			t.Fatalf("a steady snowfall resent %+v", again)
		}
		now = skyBetween
		got = weatherDeliveries(t, rt.advanceWeather(3))
		if !bytes.Equal(got[characters[0].ID], []byte{1, 180}) || !bytes.Equal(got[characters[1].ID], []byte{1, 100}) {
			t.Fatalf("snowfall end sent %v, want each climate back", got)
		}
	}
}

/*
================
TestSnowfallStrengthsVary

Each snowfall draws its own strength inside the range, and the same
snowfall always draws the same one.
================
*/
func TestSnowfallStrengthsVary(t *testing.T) {
	seen := map[uint8]bool{}
	for i := 0; i < 24; i++ {
		start := skySnowfallStart.Add(time.Duration(2*i) * time.Hour)
		amount := snowfallAmount(start)
		if amount < snowfallMinAmount || amount > snowfallMaxAmount {
			t.Fatalf("snowfall %v strength %d outside [%d, %d]", start, amount, snowfallMinAmount, snowfallMaxAmount)
		}
		if amount != snowfallAmount(start) {
			t.Fatalf("snowfall %v drew two strengths", start)
		}
		seen[amount] = true
	}
	if len(seen) < 12 {
		t.Fatalf("24 snowfalls drew only %d strengths", len(seen))
	}
}

/*
================
TestGMSpellWinsOverTheSeasonalSky

A GM's /WEATHER rain in a snowing town shows the climate's own weather,
fading toward rain, while its spell runs.
================
*/
func TestGMSpellWinsOverTheSeasonalSky(t *testing.T) {
	rt, characters := newWeatherTestRuntime(t, true, [2]uint16{weatherJangan, weatherSnowy})
	rt.CitySnow, rt.GMWeather = true, true
	setDecoration(t, rt, true)
	rt.Now = func() time.Time { return skyInSnowfall }
	rt.advanceResidentRegions(1)
	rt.advanceWeather(1)
	if _, ok := rt.SetWeatherGM(testDivision, characters[0].Name, 2, 200, 0); !ok {
		t.Fatal("SetWeatherGM refused")
	}
	got := weatherDeliveries(t, rt.advanceWeather(3000))
	// The spell fades the clear sky out before its rain falls, as
	// TestGMWeatherFadesItsClimateIn shows: the first step is clear 142.
	if !bytes.Equal(got[characters[0].ID], []byte{1, 142}) {
		t.Fatalf("the GM's rain delivered %v, want the climate's fade 01 8E to %d, not the town snow", got, characters[0].ID)
	}
	if _, other := got[characters[1].ID]; other {
		t.Fatalf("the spell on Jangan's climate reached the field: %v", got)
	}
}

/*
================
TestTownSnowsBackAfterASpellOnItsWeather

A GM's /WEATHER that repeats the town climate's standing weather moves no
weather word. The town still gets the GM's sky while the spell holds and
its town snow back the tick the spell ends, not at the next roll.
================
*/
func TestTownSnowsBackAfterASpellOnItsWeather(t *testing.T) {
	rt, characters := newWeatherTestRuntime(t, true, [2]uint16{weatherJangan, weatherSnowy})
	rt.CitySnow, rt.GMWeather = true, true
	// The GM's spell is stamped on rt.Now, the tick on its own clock: one
	// clock, as TestGMWeatherFadesItsClimateIn does.
	rt.Now = func() time.Time { return time.UnixMilli(0) }
	rt.advanceWeather(1)
	if _, ok := rt.SetWeatherGM(testDivision, characters[0].Name, 1, 180, 1); !ok {
		t.Fatal("SetWeatherGM refused")
	}
	got := weatherDeliveries(t, rt.advanceWeather(3000))
	if !bytes.Equal(got[characters[0].ID], []byte{1, 180}) {
		t.Fatalf("the spell's start sent %v, want the GM's clear 01 B4 in the town", got)
	}
	// The town's next delivery: the field's own climate may roll meanwhile.
	var back map[int64][]byte
	for now := int64(3000); now < 3_600_000 && back == nil; now += 3000 {
		if out := weatherDeliveries(t, rt.advanceWeather(now)); out[characters[0].ID] != nil {
			back = out
		}
	}
	if !bytes.Equal(back[characters[0].ID], []byte{3, citySnowAmount}) {
		t.Fatalf("after the spell the town was sent %v, want its snow 03 %02X", back, citySnowAmount)
	}
}

/*
================
TestTownSnowfallNeverLighterThanTownSnow

With the town snow on, a decoration snowfall drawn lighter than it falls
at the town snow's strength in town, and at its own in the field.
================
*/
func TestTownSnowfallNeverLighterThanTownSnow(t *testing.T) {
	rt, characters := newWeatherTestRuntime(t, true, [2]uint16{weatherJangan, weatherSnowy})
	rt.CitySnow = true
	setDecoration(t, rt, true)
	// The first snowfall in the window drawn lighter than the town snow.
	start := skySnowfallStart
	for snowfallAmount(start) >= citySnowAmount {
		start = start.Add(2 * time.Hour)
	}
	if !start.Before(skySnowfallStart.AddDate(0, 0, 13)) {
		t.Fatal("fixture: no snowfall in the window draws under the town snow")
	}
	at := start.Add(10 * time.Minute)
	if _, snowing := rt.ChristmasDecoration.SnowfallAt(at); !snowing {
		t.Skipf("the light snowfall at %v falls in the quiet hours", start)
	}
	rt.Now = func() time.Time { return at }
	if got := sceneWeather(t, rt, 0, characters); !bytes.Equal(got, []byte{3, citySnowAmount}) {
		t.Fatalf("a light snowfall in town % X, want the town snow 03 %02X", got, citySnowAmount)
	}
	if got := sceneWeather(t, rt, 1, characters); !bytes.Equal(got, []byte{3, snowfallAmount(start)}) {
		t.Fatalf("a light snowfall in the field % X, want its own % X", got, snowfallAmount(start))
	}
}

/*
================
TestGMWeatherIsMarkedWhileItsSpellRuns

The winter event's snow is the client's own, so only the mark right before
the weather lets a GM's sky be drawn over it: on every delivery and in a
scene while the spell runs, on none once it is over.
================
*/
func TestGMWeatherIsMarkedWhileItsSpellRuns(t *testing.T) {
	mark := EventGroupStatePayload(GMWeatherEventGroup, true)
	rt, characters := newWeatherTestRuntime(t, true, [2]uint16{weatherJangan, weatherSnowy})
	rt.GMWeather = true
	rt.Now = func() time.Time { return time.UnixMilli(0) }
	rt.advanceResidentRegions(1)
	if frames := rt.SceneWeatherFrames(testDivision, characters[0]); len(frames) != 1 {
		t.Fatalf("the climate's own weather came as %+v, want one frame", frames)
	}
	if _, ok := rt.SetWeatherGM(testDivision, characters[0].Name, 1, 180, 1); !ok {
		t.Fatal("SetWeatherGM refused")
	}
	out := rt.advanceWeather(3000)
	if len(out) != 1 || len(out[0].Frames) != 2 || out[0].Frames[0].Opcode != eventGroupStateOpcode ||
		!bytes.Equal(out[0].Frames[0].Payload, mark) || out[0].Frames[1].Opcode != weatherOpcode {
		t.Fatalf("the spell went out as %+v, want the mark, then the weather", out)
	}
	scene := rt.SceneWeatherFrames(testDivision, characters[0])
	if len(scene) != 2 || !bytes.Equal(scene[0].Payload, mark) || scene[1].Opcode != weatherOpcode {
		t.Fatalf("a scene under the spell came as %+v, want the mark, then the weather", scene)
	}
	for now := int64(6000); now < 3_600_000; now += 3000 {
		for _, batch := range rt.advanceWeather(now) {
			if batch.OnlyCharacterID != characters[0].ID {
				continue
			}
			if len(batch.Frames) != 1 {
				t.Fatalf("after the spell the weather came as %+v, want it unmarked", batch)
			}
			return
		}
	}
	t.Fatal("the spell's end sent nothing")
}
