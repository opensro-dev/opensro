"""
===========================================================================

native-modifier-keys.py - original AE0380/ADF890 over a bounded authored key tree

The BSR audit's modifier-keys check (tools/audit/checks/modifier-keys.mjs)
pipes its cases here: each case's authored keys become the std::map the
original walks, and AE0380 runs over each dispatch range from the
licensed v1.150 bytes. The activation receiver (the owner's virtual at
vtable+0x24) is a stub that records which authored entry it was handed;
the output is those entry indices per case, in the original's order.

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
from unicorn.x86_const import UC_X86_REG_ECX, UC_X86_REG_EIP, UC_X86_REG_ESP

# This file sits at apps/client-next/tools/native/: the repository root,
# whose scripts/ holds core.sro_paths, is four folders up.
REPO_DEPTH = 4
CLIENT_SHA256 = "375e868234437e815af8ce9289ddea7ec9144430f4ea24e32988a6d6c9dd108a"
# The key dispatch: thiscall on the emission object, (start, end) on the stack.
KEY_DISPATCH = 0xAE0380
MAX_INSTRUCTIONS = 100000
PAGE_MASK = 0xFFF
# One scratch arena holds the object, the map head, the owner, its vtable,
# the receiver stub, the nodes and the stack.
ARENA = 0x10000000
ARENA_SIZE = 0x10000
OBJECT = ARENA + 0x1000
HEAD = ARENA + 0x2000
OWNER = ARENA + 0x3000
VTABLE = OWNER + 0x100
RECEIVER_STUB = VTABLE + 0x100
NODES = ARENA + 0x4000
NODE_STRIDE = 0x40
STACK = ARENA + 0xF000
STOP = STACK + 0x100
# The emission object: its enabled word and its key map.
OBJECT_ENABLED = 0x40
OBJECT_KEY_MAP = 0x4C
# The owner's activation receiver slot.
VTABLE_RECEIVER = 0x24
# std::map (MSVC): the head's leftmost, root and rightmost links and its
# nil flag; a node's links, then its key, owner and authored entry index.
LINK_LEFT = 0x0
LINK_PARENT = 0x4
LINK_RIGHT = 0x8
HEAD_IS_NIL = 0x19
NODE_KEY = 0xC
NODE_OWNER = 0x10
NODE_ENTRY = 0x14
# The stub is stdcall with one argument: return address plus one word.
STDCALL_ONE_ARG = 8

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
# load_client
#
# The pinned v1.150 executable, parsed once for every case.
# ================
def load_client():
	raw = (GAME_ROOT / "SRO_Client.exe").read_bytes()
	assert hashlib.sha256(raw).hexdigest() == CLIENT_SHA256
	return pefile.PE(data=raw)


# ================
# new_machine
#
# A fresh 32-bit machine with the image mapped and the arena laid out: the
# object enabled and pointing at the map head, the owner's receiver slot
# on the stub, the head flagged nil.
# ================
def new_machine(pe):
	base = pe.OPTIONAL_HEADER.ImageBase
	machine = Uc(UC_ARCH_X86, UC_MODE_32)
	machine.mem_map(base, (pe.OPTIONAL_HEADER.SizeOfImage + PAGE_MASK) & ~PAGE_MASK)
	machine.mem_write(base, pe.get_memory_mapped_image())
	machine.mem_map(ARENA, ARENA_SIZE)
	put(machine, OBJECT + OBJECT_ENABLED, 1)
	put(machine, OBJECT + OBJECT_KEY_MAP, HEAD)
	put(machine, OWNER, VTABLE)
	put(machine, VTABLE + VTABLE_RECEIVER, RECEIVER_STUB)
	machine.mem_write(HEAD + HEAD_IS_NIL, b"\x01")
	return machine


# ================
# build_tree
#
# The balanced subtree of keys[lo:hi] under parent; returns its root, or
# the head (nil) when empty. keys are (authored index, key) sorted by key.
# ================
def build_tree(machine, keys, lo, hi, parent):
	if lo >= hi:
		return HEAD
	middle = (lo + hi) // 2
	node = NODES + middle * NODE_STRIDE
	put(machine, node + LINK_LEFT, build_tree(machine, keys, lo, middle, node))
	put(machine, node + LINK_PARENT, parent)
	put(machine, node + LINK_RIGHT, build_tree(machine, keys, middle + 1, hi, node))
	put(machine, node + NODE_KEY, keys[middle][1])
	put(machine, node + NODE_OWNER, OWNER)
	put(machine, node + NODE_ENTRY, keys[middle][0])
	return node


# ================
# install_keys
#
# The case's keys as the std::map the original walks.
# ================
def install_keys(machine, authored):
	keys = sorted(enumerate(authored), key=lambda pair: pair[1])
	put(machine, HEAD + LINK_PARENT, build_tree(machine, keys, 0, len(keys), HEAD))
	put(machine, HEAD + LINK_LEFT, NODES if keys else HEAD)
	put(machine, HEAD + LINK_RIGHT, NODES + (len(keys) - 1) * NODE_STRIDE if keys else HEAD)


# ================
# record_receiver
#
# A code hook that returns from the receiver stub as stdcall would and
# records the authored entry it was handed.
# ================
def record_receiver(hits):
	def hook(machine, address, _size, _user):
		if address != RECEIVER_STUB:
			return
		sp = machine.reg_read(UC_X86_REG_ESP)
		hits.append(get(machine, sp + 4))
		machine.reg_write(UC_X86_REG_ESP, sp + STDCALL_ONE_ARG)
		machine.reg_write(UC_X86_REG_EIP, get(machine, sp))
	return hook


# ================
# run_case
#
# The authored entries AE0380 activates over each of the case's ranges.
# ================
def run_case(pe, case):
	machine = new_machine(pe)
	install_keys(machine, case["keys"])
	hits = []
	machine.hook_add(UC_HOOK_CODE, record_receiver(hits))
	for start, end in case["ranges"]:
		put(machine, STACK, STOP)
		put(machine, STACK + 4, start)
		put(machine, STACK + 8, end)
		machine.reg_write(UC_X86_REG_ESP, STACK)
		machine.reg_write(UC_X86_REG_ECX, OBJECT)
		machine.emu_start(KEY_DISPATCH, STOP, count=MAX_INSTRUCTIONS)
	return hits


# ================
# main
# ================
def main():
	pe = load_client()
	print(json.dumps([run_case(pe, case) for case in json.load(sys.stdin)]))


main()
