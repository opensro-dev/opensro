"""
===========================================================================

native-animation-dispatch.py - original ADD670/AE0450 over timed animation layers

The BSR audit's animation-dispatch check
(tools/audit/checks/animation-dispatch.mjs) pipes its cases here. Each
case's layers become installations on the original group's list, and
ADD670 advances the group frame by frame from the licensed v1.150 bytes:
the group clock, AE05D0's installation cursor and AE0450's dispatch run
unchanged. The clip updates and the key, sound and motion receivers are
boundaries: AE0380 (CRTAniTimed_DispatchEventsFrom) records the range it
was handed and returns, AE0280 (DispatchSoundRange) returns, and ADF080
(DispatchEventRange) is redirected to a stub that answers 0.0.

The output is, per case and frame, the [layer, from, to] ranges AE0380
was asked to dispatch.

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
from unicorn.x86_const import UC_X86_REG_ECX, UC_X86_REG_EIP, UC_X86_REG_ESP, UC_X86_REG_FPCW

# This file sits at apps/client-next/tools/native/: the repository root,
# whose scripts/ holds core.sro_paths, is four folders up.
REPO_DEPTH = 4
CLIENT_SHA256 = "375e868234437e815af8ce9289ddea7ec9144430f4ea24e32988a6d6c9dd108a"
# The group update (thiscall, delta ms on the stack) and the real
# installation update its vtable slot names.
GROUP_UPDATE = 0xADD670
INSTALLATION_UPDATE = 0xAE05D0
# The boundaries (seed names): CRTAniTimed_DispatchEventsFrom records its
# range (two stack words), CRTAniInstallation_DispatchSoundRange returns
# (three), CRTAniInstallation_DispatchEventRange runs a stub answering 0.0.
KEY_DISPATCH = 0xAE0380
KEY_DISPATCH_ARGS = 8
SOUND_DISPATCH = 0xAE0280
SOUND_DISPATCH_ARGS = 12
EVENT_RANGE_DISPATCH = 0xADF080
# fldz; ret 8
ZERO_STUB_CODE = b"\xd9\xee\xc2\x08\x00"
MAX_INSTRUCTIONS = 100000000
# The x87 control word the client runs with (24-bit precision, round to
# nearest, all exceptions masked).
CLIENT_FPCW = 0x027F
PAGE_MASK = 0xFFF
# The scratch arena: the group object, its installation list head and
# event list head, the installation vtable, the motion stub, one node per
# layer, and the stack.
ARENA = 0x10000000
ARENA_SIZE = 0x40000
GROUP = ARENA + 0x1000
LIST_HEAD = ARENA + 0x2000
EVENT_HEAD = LIST_HEAD + 0x20
VTABLE = LIST_HEAD + 0x40
ZERO_STUB = LIST_HEAD + 0x90
LAYER_NODES = ARENA + 0x3000
LAYER_STRIDE = 0x400
STACK = ARENA + 0x30000
STOP = ARENA + 0x3F000
# A layer node: list links, then the installation it holds; the
# installation and its clip sit inside the node's block.
NODE_NEXT = 0x0
NODE_PREVIOUS = 0x4
NODE_INSTALLATION = 0x8
INSTALLATION_IN_NODE = 0x40
CLIP_IN_NODE = 0x180
# The group: its installation list and event list.
GROUP_LIST = 0x28
GROUP_EVENTS = 0x34
# The installation vtable slot that updates one installation.
VTABLE_UPDATE = 0x8
# An installation: vtable, clip, state (3, as its constructor writes),
# rate and weight, the current weight, the retained-range cap.
INSTALLATION_CLIP = 0x8
INSTALLATION_STATE = 0x10
INSTALLATION_RATE_WEIGHT = 0x34
INSTALLATION_WEIGHT = 0x38
INSTALLATION_BLEND_WEIGHT = 0x8C
INSTALLATION_RETAINED_CAP = 0x88
CONSTRUCTED_STATE = 3
RETAINED_CAP = 1000000
# A clip: its length in ms and its loaded flag.
CLIP_LENGTH_MS = 0x58
CLIP_LOADED = 0xA0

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
# put_float
# ================
def put_float(machine, address, value):
	machine.mem_write(address, struct.pack("<f", value))


# ================
# return_from
#
# Returns from the function at the stack top as stdcall would, popping
# argument_bytes of arguments.
# ================
def return_from(machine, argument_bytes):
	sp = machine.reg_read(UC_X86_REG_ESP)
	machine.reg_write(UC_X86_REG_ESP, sp + 4 + argument_bytes)
	machine.reg_write(UC_X86_REG_EIP, get(machine, sp))


# ================
# load_client
# ================
def load_client():
	raw = (GAME_ROOT / "SRO_Client.exe").read_bytes()
	assert hashlib.sha256(raw).hexdigest() == CLIENT_SHA256
	return pefile.PE(data=raw)


# ================
# new_machine
#
# The image mapped, the group pointing at its (empty, self-linked) event
# list and its installation list head, the vtable on the real update.
# ================
def new_machine(pe):
	base = pe.OPTIONAL_HEADER.ImageBase
	machine = Uc(UC_ARCH_X86, UC_MODE_32)
	machine.mem_map(base, (pe.OPTIONAL_HEADER.SizeOfImage + PAGE_MASK) & ~PAGE_MASK)
	machine.mem_write(base, pe.get_memory_mapped_image())
	machine.mem_map(ARENA, ARENA_SIZE)
	put(machine, GROUP + GROUP_LIST, LIST_HEAD)
	put(machine, GROUP + GROUP_EVENTS, EVENT_HEAD)
	put(machine, EVENT_HEAD + NODE_NEXT, EVENT_HEAD)
	put(machine, EVENT_HEAD + NODE_PREVIOUS, EVENT_HEAD)
	put(machine, VTABLE + VTABLE_UPDATE, INSTALLATION_UPDATE)
	machine.mem_write(ZERO_STUB, ZERO_STUB_CODE)
	return machine


# ================
# install_layer
#
# One layer as a list node holding a constructed installation of a
# loaded clip; returns the node.
# ================
def install_layer(machine, index, row, previous):
	node = LAYER_NODES + index * LAYER_STRIDE
	installation = node + INSTALLATION_IN_NODE
	clip = node + CLIP_IN_NODE
	put(machine, previous + NODE_NEXT, node)
	put(machine, node + NODE_PREVIOUS, previous)
	put(machine, node + NODE_INSTALLATION, installation)
	put(machine, installation, VTABLE)
	put(machine, installation + INSTALLATION_CLIP, clip)
	put(machine, clip + CLIP_LENGTH_MS, row["duration"])
	put(machine, clip + CLIP_LOADED, 1)
	put(machine, installation + INSTALLATION_STATE, CONSTRUCTED_STATE)
	put(machine, installation + INSTALLATION_RETAINED_CAP, RETAINED_CAP)
	machine.mem_write(installation + INSTALLATION_RATE_WEIGHT, struct.pack("<ff", 1, row["weight"]))
	put_float(machine, installation + INSTALLATION_BLEND_WEIGHT, row["weight"])
	return node


# ================
# install_layers
#
# The case's layers on the group's list; returns {installation: layer}.
# ================
def install_layers(machine, layers):
	installations = {}
	previous = LIST_HEAD
	for index, row in enumerate(layers):
		previous = install_layer(machine, index, row, previous)
		installations[previous + INSTALLATION_IN_NODE] = index
	put(machine, previous + NODE_NEXT, LIST_HEAD)
	put(machine, LIST_HEAD + NODE_PREVIOUS, previous)
	return installations


# ================
# boundary_hook
#
# Records each key dispatch as [layer, from, to] and steps over the
# sound dispatch and the event range dispatch.
# ================
def boundary_hook(installations, ranges):
	def hook(machine, address, _size, _user):
		if address == KEY_DISPATCH:
			sp = machine.reg_read(UC_X86_REG_ESP)
			layer = installations[machine.reg_read(UC_X86_REG_ECX)]
			ranges.append([layer, get(machine, sp + 4), get(machine, sp + 8)])
			return_from(machine, KEY_DISPATCH_ARGS)
		elif address == SOUND_DISPATCH:
			return_from(machine, SOUND_DISPATCH_ARGS)
		elif address == EVENT_RANGE_DISPATCH:
			machine.reg_write(UC_X86_REG_EIP, ZERO_STUB)
	return hook


# ================
# set_weights
#
# A frame's weights on every installation, when the case changes them.
# ================
def set_weights(machine, installations, weights):
	for installation, layer in installations.items():
		put_float(machine, installation + INSTALLATION_WEIGHT, weights[layer])
		put_float(machine, installation + INSTALLATION_BLEND_WEIGHT, weights[layer])


# ================
# run_case
#
# The dispatched ranges of every frame of one case.
# ================
def run_case(pe, case):
	machine = new_machine(pe)
	installations = install_layers(machine, case["layers"])
	ranges = []
	machine.hook_add(UC_HOOK_CODE, boundary_hook(installations, ranges))
	frames = []
	for frame, delta in enumerate(case["steps"]):
		if "weights" in case:
			set_weights(machine, installations, case["weights"][frame])
		ranges.clear()
		put(machine, STACK, STOP)
		put(machine, STACK + 4, delta)
		machine.reg_write(UC_X86_REG_ESP, STACK)
		machine.reg_write(UC_X86_REG_ECX, GROUP)
		machine.reg_write(UC_X86_REG_FPCW, CLIENT_FPCW)
		machine.emu_start(GROUP_UPDATE, STOP, count=MAX_INSTRUCTIONS)
		frames.append(list(ranges))
	return frames


# ================
# main
# ================
def main():
	pe = load_client()
	print(json.dumps([run_case(pe, case) for case in json.load(sys.stdin)]))


main()
