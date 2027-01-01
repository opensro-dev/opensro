package action

// The division lock spans selection and transfer. Reserve a place before the
// next fleet update, including when several riders board on the same tick.
func (rt *Runtime) freeBoardingSpot(division string, f *boatFleet, captain uint32, voyage int64, gid uint32) *deckStep {
	var occupied []deckStep
	for id, step := range f.steps {
		if step.voyage != voyage || id == gid {
			continue
		}
		// Voyages are timestamped, so two captains may share the same stamp.
		if id != captain && !rt.ridesWith(division, id, captain) {
			continue
		}
		occupied = append(occupied, step)
	}
	// Paired lanes clear the masts, cargo, stairs and wheel. Fill the
	// amidships positions first so new arrivals have space on both sides.
	for _, z := range [...]int{-48, 42, 66, -76, 2, 22, 92} {
		if spot := openDeckSpot(occupied, z, gid, voyage); spot != nil {
			return spot
		}
	}
	return nil
}

func (rt *Runtime) ridesWith(division string, id, captain uint32) bool {
	rider := rt.findCharacterByGid(division, id)
	return rider != nil && rider.World != nil && rider.World.BoatCaptain == captain
}

func openDeckSpot(occupied []deckStep, z int, gid uint32, voyage int64) *deckStep {
	for _, x := range [...]int{20, -20, 39, -39} {
		if clearSpot(occupied, x, z) {
			return &deckStep{GID: gid, X: x, Z: z, voyage: voyage}
		}
	}
	return nil
}
func clearSpot(occupied []deckStep, x, z int) bool {
	for _, step := range occupied {
		dx, dz := x-step.X, z-step.Z
		if dx*dx+dz*dz < 16*16 {
			return false
		}
	}
	return true
}
