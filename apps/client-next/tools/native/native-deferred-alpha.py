"""
===========================================================================

native-deferred-alpha.py - original AEC0D0, 410890 and AEC4B0 from licensed bytes

The BSR audit's deferred-alpha check (tools/audit/checks/deferred-alpha.mjs)
pipes cases here in one of three modes:

  (default)  AEC0D0, the deferred particle fader: alpha, visibility and
             last frame after one step, no fader arithmetic substituted
  --points   410890, the query point's normalization, on float triples
  --routes   AEC4B0, the render route: hidden, deferred or immediate, with
             the two manager getters, the transform refresh, the linked
             model step, draw and queue as recording stubs (the route is
             compared; those callees are not)

One machine serves every case of a run, as it always has: the image's
globals a case writes stay written for the next.

SRO_Client.exe is read from the game root (scripts/core/sro_paths.py).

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
ROUTES_FLAG = "--routes"
POINTS_FLAG = "--points"
# The three functions, each thiscall on the particle object.
FADER = 0xAEC0D0
NORMALIZE = 0x410890
ROUTE = 0xAEC4B0
MAX_INSTRUCTIONS = 10000
# The x87 control word the client runs with.
CLIENT_FPCW = 0x027F
PAGE_MASK = 0xFFF
# The scratch arena: the particle object, the two managers the getters
# answer and the draw instance, their vtables, the stubs and the stack.
ARENA = 0x10000000
ARENA_SIZE = 0x10000
PARTICLE = ARENA + 0x1000
PARTICLE_SIZE = 0x100
MODEL_MANAGER_INSTANCE = ARENA + 0x2000
CAMERA_MANAGER_INSTANCE = ARENA + 0x3000
DRAW_INSTANCE = ARENA + 0x4000
CAMERA_VTABLE = ARENA + 0x5000
DRAW_VTABLE = ARENA + 0x5100
DEFERRED_STUB = ARENA + 0x6000
DRAW_STUB = ARENA + 0x6010
STACK = ARENA + 0x8000
STOP = ARENA + 0xF000
# The route's boundaries (seed names): CCompoundModelManager_GetInstance_Internal
# and GFXEngine_GetCameraManager_Inline (answering a manager),
# CEffectParticle_RefreshAttachmentTransform (returns),
# CEffectParticle_StepLinkedModel (recorded as the tick), and the vtable
# slots that queue a deferred draw (one stack word) or draw now.
MODEL_MANAGER = 0xA2E560
CAMERA_MANAGER = 0xA2E520
REFRESH_TRANSFORM = 0xAEC1F0
STEP_LINKED_MODEL = 0xAEC040
VTABLE_DEFERRED = 0x34
VTABLE_DRAW = 0x4
# (recorded call or None, argument bytes popped, EAX answer or None)
BOUNDARIES = {
	MODEL_MANAGER: (None, 0, MODEL_MANAGER_INSTANCE),
	CAMERA_MANAGER: (None, 0, CAMERA_MANAGER_INSTANCE),
	REFRESH_TRANSFORM: (None, 0, None),
	STEP_LINKED_MODEL: ("tick", 0, None),
	DEFERRED_STUB: ("deferred", 4, None),
	DRAW_STUB: ("draw", 0, None),
}
# The only call sequences the route can make, and what each means.
ROUTE_OUTCOMES = {(): "hidden", ("tick", "draw"): "immediate", ("deferred",): "deferred"}
# The particle object's fields.
PARTICLE_ALPHA = 0x4C
PARTICLE_DRAW_INSTANCE = 0x54
PARTICLE_OFFSET_AND_NIGHT_ONLY = 0x90
PARTICLE_ENABLED = 0xB0
PARTICLE_LAST_FRAME = 0xB8
PARTICLE_VISIBLE = 0xBC
# The image's globals the three read: the render backend's state, and the
# client's frame state (its frame number, delta and night flag).
BACKEND_ACTIVE = 0xF10278
BACKEND_SUPPORTED = 0xF10274
BACKEND_ENABLED = 0xF1026C
FRAME_STATE = 0xF100C8
FRAME_NUMBER = FRAME_STATE + 0x188
FRAME_NIGHT = FRAME_STATE + 0x1A8
FRAME_DELTA = FRAME_STATE + 0x1D8
POINT_FLOATS = "<3f"
POINT_BYTES = 12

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
# new_machine
# ================
def new_machine():
	raw = (GAME_ROOT / "SRO_Client.exe").read_bytes()
	assert hashlib.sha256(raw).hexdigest() == CLIENT_SHA256
	pe = pefile.PE(data=raw)
	base = pe.OPTIONAL_HEADER.ImageBase
	machine = Uc(UC_ARCH_X86, UC_MODE_32)
	machine.mem_map(base, (pe.OPTIONAL_HEADER.SizeOfImage + PAGE_MASK) & ~PAGE_MASK)
	machine.mem_write(base, pe.get_memory_mapped_image())
	machine.mem_map(ARENA, ARENA_SIZE)
	return machine


# ================
# boundary_hook
#
# With --routes, returns from each boundary as its stub would, answers
# the manager getters and records the calls the route makes.
# ================
def boundary_hook(calls):
	def hook(machine, address, _size, _user):
		boundary = BOUNDARIES.get(address)
		if boundary is None:
			return
		call, argument_bytes, answer = boundary
		if call:
			calls.append(call)
		sp = machine.reg_read(UC_X86_REG_ESP)
		machine.reg_write(UC_X86_REG_ESP, sp + 4 + argument_bytes)
		if answer is not None:
			machine.reg_write(UC_X86_REG_EAX, answer)
		machine.reg_write(UC_X86_REG_EIP, get(machine, sp))
	return hook


# ================
# call
#
# Runs one thiscall on the particle object with the stack's return
# address on STOP and any further stack words after it.
# ================
def call(machine, function, *arguments):
	put(machine, STACK, STOP)
	for index, value in enumerate(arguments):
		put(machine, STACK + 4 * (index + 1), value)
	machine.reg_write(UC_X86_REG_ECX, PARTICLE)
	machine.reg_write(UC_X86_REG_ESP, STACK)
	machine.emu_start(function, STOP, count=MAX_INSTRUCTIONS)


# ================
# route_case
#
# One render route: the instances and their vtables laid out, the
# backend's and the night's state set, then AEC4B0.
# ================
def route_case(machine, calls, case):
	calls.clear()
	machine.mem_write(PARTICLE, bytes(PARTICLE_SIZE))
	put(machine, PARTICLE + PARTICLE_ENABLED, 1)
	put(machine, PARTICLE + PARTICLE_DRAW_INSTANCE, DRAW_INSTANCE)
	put(machine, CAMERA_MANAGER_INSTANCE, CAMERA_VTABLE)
	put(machine, CAMERA_VTABLE + VTABLE_DEFERRED, DEFERRED_STUB)
	put(machine, DRAW_INSTANCE, DRAW_VTABLE)
	put(machine, DRAW_VTABLE + VTABLE_DRAW, DRAW_STUB)
	put(machine, BACKEND_ACTIVE, 1)
	put(machine, BACKEND_SUPPORTED, int(case["supported"]))
	put(machine, BACKEND_ENABLED, int(case["enabled"]))
	put(machine, FRAME_NIGHT, int(case["night"]))
	machine.mem_write(PARTICLE + PARTICLE_OFFSET_AND_NIGHT_ONLY, bytes([case["offset"], int(case["nightOnly"])]))
	call(machine, ROUTE)
	assert machine.reg_read(UC_X86_REG_ESP) == STACK + 4
	assert tuple(calls) in ROUTE_OUTCOMES, calls
	return ROUTE_OUTCOMES[tuple(calls)]


# ================
# point_case
#
# One float triple through 410890's normalization, in place.
# ================
def point_case(machine, case):
	machine.mem_write(PARTICLE, struct.pack(POINT_FLOATS, *case))
	call(machine, NORMALIZE)
	return list(struct.unpack(POINT_FLOATS, machine.mem_read(PARTICLE, POINT_BYTES)))


# ================
# alpha_case
#
# One fader step: the particle's alpha, last frame and visibility, the
# frame number and delta set, then AEC0D0 with the requested flag.
# ================
def alpha_case(machine, case):
	machine.mem_write(PARTICLE, bytes(PARTICLE_SIZE))
	machine.mem_write(PARTICLE + PARTICLE_ALPHA, bytes([case["alpha"]]))
	put(machine, PARTICLE + PARTICLE_LAST_FRAME, case["last"])
	put(machine, PARTICLE + PARTICLE_VISIBLE, int(case["visible"]))
	put(machine, FRAME_NUMBER, case["frame"])
	put(machine, FRAME_DELTA, case["delta"])
	call(machine, FADER, int(case["requested"]))
	return {
		"alpha": machine.mem_read(PARTICLE + PARTICLE_ALPHA, 1)[0],
		"visible": bool(get(machine, PARTICLE + PARTICLE_VISIBLE)),
		"last": get(machine, PARTICLE + PARTICLE_LAST_FRAME),
	}


# ================
# main
# ================
def main():
	machine = new_machine()
	calls = []
	routes = ROUTES_FLAG in sys.argv
	if routes:
		machine.hook_add(UC_HOOK_CODE, boundary_hook(calls))
	out = []
	for case in json.load(sys.stdin):
		machine.reg_write(UC_X86_REG_FPCW, CLIENT_FPCW)
		if routes:
			out.append(route_case(machine, calls, case))
		elif POINTS_FLAG in sys.argv:
			out.append(point_case(machine, case))
		else:
			out.append(alpha_case(machine, case))
	print(json.dumps(out))


main()
