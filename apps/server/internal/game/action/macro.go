/*
===========================================================================

macro.go - the SRO Macro settings lane on the action runtime (#3907)

Port-only, not native (SRO_AUTO_MACRO). internal/game/macro owns the wire
and the rules; this file stores its answers on the character and replays
the configuration at login. Off, the default, is native: 0x7554 is
dropped unanswered and no 0x3555 is sent, exactly what a v1.150 shard does.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/macro"
)

/*
================
ConfigureMacro - called once at startup with macro.Enabled's answer.
================
*/
func (rt *Runtime) ConfigureMacro(enabled bool) {
	rt.macro = enabled
}

/*
================
HandleMacroRequest

One 0x7554 switch or save. Register installs it whatever the flag says
and the flag is read here, so ConfigureMacro and Register may run in
either order. A change the store refuses answers the failure word, so the
client keeps its pending copy instead of believing a write that did not
happen.
================
*/
func (rt *Runtime) HandleMacroRequest(_ string, c *enterworld.Character, payload []byte) OpResult {
	if !rt.macro || c == nil {
		return OpResult{}
	}
	current := characterMacroSettings(c)
	result := macro.Apply(current, payload)
	if result.Payload == nil {
		return OpResult{DiagnosticRefusal: "macro request without an action and kind"}
	}
	if result.Changed {
		next := result.Settings
		if !rt.deps.Update(c, "macro-settings", func() bool {
			if c.DeletePending || characterMacroSettings(c) == next {
				return false
			}
			c.Macro = next.MacroSettings
			if next.GearRefs != current.GearRefs {
				c.MacroGearRefs = nil
				if next.GearRefs != ([domain.MacroGearRefs]uint32{}) {
					c.MacroGearRefs = &next.GearRefs
				}
			}
			return true
		}) && characterMacroSettings(c) != next {
			return OpResult{Frames: []wire.Frame{{Opcode: macro.OpAnswer, Payload: macro.RefusalPayload(payload)}}}
		}
	}
	return OpResult{Frames: []wire.Frame{{Opcode: macro.OpAnswer, Payload: result.Payload}}}
}

/*
================
macroEntryFrames

The 0x3555 configuration replay, once per login; nothing with the lane off.
================
*/
func (rt *Runtime) macroEntryFrames(c *enterworld.Character) []enterworld.Packet {
	if !rt.macro || c == nil {
		return nil
	}
	var out []enterworld.Packet
	if c.MacroGearRefs != nil && *c.MacroGearRefs != ([domain.MacroGearRefs]uint32{}) {
		out = append(out, enterworld.NewPacket(macro.OpGearConfig, macro.GearConfigPayload(*c.MacroGearRefs)))
	}
	return append(out, enterworld.NewPacket(macro.OpConfig, macro.ConfigPayload(c.Macro)))
}

/*
================
characterMacroSettings

Read the persisted macro as a value so parsing cannot mutate live settings.
================
*/
func characterMacroSettings(c *enterworld.Character) macro.Settings {
	settings := macro.Settings{MacroSettings: c.Macro}
	if c.MacroGearRefs != nil {
		settings.GearRefs = *c.MacroGearRefs
	}
	return settings
}
