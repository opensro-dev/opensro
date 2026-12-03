"""
===========================================================================

native-action-entry.py - original one-shot entry and completion clocks

Runs AE00C0/ADFFB0 reset, ADF310 transition setup and AE07E0 advancement from
licensed v1.150 bytes. Only key/sound receivers and root motion are isolated;
the cursor, blend, completion and reset implementations execute unchanged.

tests/runtime/action-schedule.test.mjs regenerates its fixture
(tests/fixtures/native/action-entry.json) through this script when
SRO_NATIVE_ACTION_ORACLE=1: stdin is the fixture's cases without their
frames, stdout must be the fixture.

===========================================================================
"""
import hashlib
import json
import struct
import sys
from pathlib import Path

import pefile
from unicorn import UC_ARCH_X86, UC_HOOK_CODE, UC_MODE_32, Uc
from unicorn.x86_const import UC_X86_REG_EAX, UC_X86_REG_ECX, UC_X86_REG_EIP, UC_X86_REG_ESP, UC_X86_REG_FPCW

# This file sits at apps/client-next/tools/native/: the repository root,
# whose scripts/ holds core.sro_paths, is four folders up.
REPO_DEPTH = 4
CLIENT_SHA256 = "375e868234437e815af8ce9289ddea7ec9144430f4ea24e32988a6d6c9dd108a"
# The functions under test, each thiscall on the installation.
RESET = 0xAE00C0
TRANSITIONS = 0xADF310
ADVANCE = 0xAE07E0
GET_CURSOR = 0xADF3A0
SET_RATE = 0xADF030
FADE_OUT = 0xADF370
# The boundaries (seed names): CRTAniOneShot_DispatchEventsFrom records
# its range (two stack words), CRTAniInstallation_DispatchSoundRange
# returns (three), CRTAniInstallation_DispatchEventRange runs a stub
# answering 0.0, CRTAniInstallation_FireAllEvents returns.
KEY_DISPATCH = 0xAE0710
KEY_DISPATCH_ARGS = 8
SOUND_DISPATCH = 0xAE0280
SOUND_DISPATCH_ARGS = 12
EVENT_RANGE_DISPATCH = 0xADF080
FIRE_ALL_EVENTS = 0xAE0200
# fldz; ret 8
ZERO_STUB_CODE = b"\xd9\xee\xc2\x08\x00"
MAX_INSTRUCTIONS = 100000
# The x87 control word the client runs with.
CLIENT_FPCW = 0x027F
PAGE_MASK = 0xFFF
# The scratch arena: the installation, its clip and vtable, the advance's
# output, the 0.0 stub and the stack.
ARENA = 0x10000000
ARENA_SIZE = 0x40000
INSTALLATION = ARENA + 0x1000
CLIP = ARENA + 0x2000
VTABLE = ARENA + 0x3000
OUTPUT = ARENA + 0x4000
ZERO_STUB = ARENA + 0x5000
STACK = ARENA + 0x30000
STOP = ARENA + 0x3F000
# The installation: its clip, mode, cursor and weight; its vtable's
# cursor slot; a clip's length and loaded flag.
INSTALLATION_CLIP = 0x8
INSTALLATION_MODE = 0x10
INSTALLATION_CURSOR = 0x2C
INSTALLATION_WEIGHT = 0x38
VTABLE_CURSOR = 0xC
CLIP_LENGTH_MS = 0x58
CLIP_LOADED = 0xA0
# The fixture's default animation rate.
DEFAULT_RATE = 1

sys.path.insert(0, str(Path(__file__).resolve().parents[REPO_DEPTH] / "scripts"))
from core.sro_paths import GAME_ROOT  # noqa: E402  (SRO_GAME_ROOT or beside the main checkout)


# ================
# put
# ================
def put(machine, address, value):
	machine.mem_write(address, struct.pack("<I", value))


# ================
# get
# ================
def get(machine, address):
	return struct.unpack("<I", machine.mem_read(address, 4))[0]


# ================
# float_word
#
# A float's bit pattern as the stack word a float argument travels in.
# ================
def float_word(value):
	return struct.unpack("<I", struct.pack("<f", value))[0]


# ================
# return_from
#
# Returns from the receiver at the stack top as stdcall would.
# ================
def return_from(machine, argument_bytes):
	sp = machine.reg_read(UC_X86_REG_ESP)
	machine.reg_write(UC_X86_REG_ESP, sp + 4 + argument_bytes)
	machine.reg_write(UC_X86_REG_EIP, get(machine, sp))


# ================
# boundary_hook
#
# Records each key dispatch range and steps over the sound dispatch, the
# event range dispatch and the fire-all receiver.
# ================
def boundary_hook(ranges):
	def hook(machine, address, _size, _data):
		sp = machine.reg_read(UC_X86_REG_ESP)
		if address == KEY_DISPATCH:
			ranges.append([get(machine, sp + 4), get(machine, sp + 8)])
			return_from(machine, KEY_DISPATCH_ARGS)
		elif address == SOUND_DISPATCH:
			return_from(machine, SOUND_DISPATCH_ARGS)
		elif address == EVENT_RANGE_DISPATCH:
			machine.reg_write(UC_X86_REG_EIP, ZERO_STUB)
		elif address == FIRE_ALL_EVENTS:
			return_from(machine, 0)
	return hook


# ================
# call
#
# One thiscall on the installation; returns EAX. A run that does not
# come back to STOP is a truncated execution, never a result.
# ================
def call(machine, address, args=()):
	put(machine, STACK, STOP)
	for index, arg in enumerate(args):
		put(machine, STACK + 4 + index * 4, arg)
	machine.reg_write(UC_X86_REG_ESP, STACK)
	machine.reg_write(UC_X86_REG_ECX, INSTALLATION)
	machine.reg_write(UC_X86_REG_FPCW, CLIENT_FPCW)
	machine.emu_start(address, STOP, count=MAX_INSTRUCTIONS)
	if machine.reg_read(UC_X86_REG_EIP) != STOP:
		raise RuntimeError("Native execution did not return")
	return machine.reg_read(UC_X86_REG_EAX)


# ================
# new_machine
#
# The image mapped, the installation on a loaded clip of the case's
# length, its vtable's cursor slot on the real cursor getter.
# ================
def new_machine(pe, case, ranges):
	machine = Uc(UC_ARCH_X86, UC_MODE_32)
	base = pe.OPTIONAL_HEADER.ImageBase
	machine.mem_map(base, (pe.OPTIONAL_HEADER.SizeOfImage + PAGE_MASK) & ~PAGE_MASK)
	machine.mem_write(base, pe.get_memory_mapped_image())
	machine.mem_map(ARENA, ARENA_SIZE)
	machine.mem_write(ZERO_STUB, ZERO_STUB_CODE)
	machine.hook_add(UC_HOOK_CODE, boundary_hook(ranges))
	put(machine, INSTALLATION, VTABLE)
	put(machine, INSTALLATION + INSTALLATION_CLIP, CLIP)
	put(machine, CLIP + CLIP_LENGTH_MS, case["durationMs"])
	put(machine, CLIP + CLIP_LOADED, 1)
	put(machine, VTABLE + VTABLE_CURSOR, GET_CURSOR)
	return machine


# ================
# frame_state
#
# What one advance left: the clocks, the sampled cursor, the mode, the
# weight, the advance's flags and the key ranges it dispatched.
# ================
def frame_state(machine, elapsed, flags, ranges):
	return {
		"elapsedMs": elapsed,
		"cursorMs": get(machine, INSTALLATION + INSTALLATION_CURSOR),
		"sampleMs": call(machine, GET_CURSOR),
		"mode": get(machine, INSTALLATION + INSTALLATION_MODE),
		"weight": struct.unpack("<f", machine.mem_read(INSTALLATION + INSTALLATION_WEIGHT, 4))[0],
		"flags": flags,
		"ranges": list(ranges),
	}


# ================
# capture
#
# One case: reset, transitions and rate set, then every step advanced
# (with the fade-out requested at cancelAtMs), each frame recorded.
# ================
def capture(pe, case):
	ranges = []
	machine = new_machine(pe, case, ranges)
	call(machine, RESET)
	call(machine, TRANSITIONS, (case["enterMs"], case["exitMs"]))
	call(machine, SET_RATE, (float_word(case.get("rate", DEFAULT_RATE)),))
	elapsed = 0
	frames = []
	for delta in case["steps"]:
		if elapsed == case.get("cancelAtMs"):
			call(machine, FADE_OUT, (case["exitMs"],))
		ranges.clear()
		flags = call(machine, ADVANCE, (delta, OUTPUT, 0))
		elapsed += delta
		frames.append(frame_state(machine, elapsed, flags, ranges))
	return {**case, "frames": frames}


# ================
# main
# ================
def main():
	raw = (GAME_ROOT / "SRO_Client.exe").read_bytes()
	if hashlib.sha256(raw).hexdigest() != CLIENT_SHA256:
		raise RuntimeError("Wrong native client")
	pe = pefile.PE(data=raw)
	cases = json.load(sys.stdin)
	print(json.dumps({"sha256": CLIENT_SHA256, "cases": [capture(pe, case) for case in cases]}, indent=2))


if __name__ == "__main__":
	main()
