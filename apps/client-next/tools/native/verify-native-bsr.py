"""
===========================================================================

verify-native-bsr.py - original BSR machine evidence and the bounded EFP admission branches

Two checks, run by the BSR audit (pnpm audit:bsr --verify):

1. Every machine-evidence fixture (tests/fixtures/native/bsr-*.json) still
   names the pinned client's bytes: each recorded basic block's bytes and
   each recorded vtable slot's target are read back from SRO_Client.exe.
2. Unicorn executes original B1F270 (CEFStoredEffect_LoadFile) and AFF730
   (the cache that keeps a failed load) on four cases: an absent file, a
   wrong header, a valid header, and a failed load the cache retains. The
   allocator, archive I/O and parser are explicit boundary stubs; this is
   not whole-client equivalence.

Writes temp/artifacts/bsr-parity/native-validation.json under the client
and prints its path. SRO_Client.exe is read from the game root
(scripts/core/sro_paths.py).

===========================================================================
"""
import hashlib
import json
import struct
import sys
from pathlib import Path

import pefile
from unicorn import UC_ARCH_X86, UC_HOOK_CODE, UC_MODE_32, Uc
from unicorn.x86_const import UC_X86_REG_EAX, UC_X86_REG_ECX, UC_X86_REG_EIP, UC_X86_REG_ESP

# This file sits at apps/client-next/tools/native/: the client is two
# folders up, the repository root (whose scripts/ holds core.sro_paths)
# four.
CLIENT_DEPTH = 2
REPO_DEPTH = 4
FIXTURES = "tests/fixtures/native"
# The fixture whose binary hash every other one must share.
LINEAGE_FIXTURE = "bsr-native.json"
EVIDENCE_FIXTURES = [
	"bsr-native.json", "bsr-activation-native.json", "bsr-visibility-native.json", "bsr-query-native.json",
	"bsr-material-clock-native.json", "bsr-modifier-delta-native.json", "bsr-video-native.json",
	"bsr-route-native.json", "bsr-animation-native.json", "bsr-night-native.json", "bsr-firework-lod-native.json",
	"bsr-pose-lod-native.json", "bsr-blended-modifiers-native.json",
]
# The port's effect program decoder, whose hash names what was validated.
CANDIDATE = "src/engine/runtime/assets/worker/effects/program/program.ts"
REPORT = "temp/artifacts/bsr-parity/native-validation.json"
# The four admission cases.
ABSENT = "absent"
WRONG_HEADER = "wrong-header"
VALID_HEADER = "valid-header"
RETAINED = "cache-retains-failed-load"
CASES = [ABSENT, WRONG_HEADER, VALID_HEADER, RETAINED]
VALID_HEADER_BYTES = b"JMXVEFF 1000"
WRONG_HEADER_BYTES = b"JMXVBAD 1000"
HEADER_LENGTH = 12
# The functions run: the stored effect's load (thiscall, the name on the
# stack) and the cache entry (cdecl-style, name and out pointer).
LOAD_FILE = 0xB1F270
CACHE_LOAD = 0xAFF730
LOAD_FILE_STACK = 8
CACHE_LOAD_STACK = 12
MAX_INSTRUCTIONS = 5000
LOW_BYTE = 0xFF
# The boundaries (seed names): _alloca_probe adjusts ESP by EAX;
# SecurityCheckCookie and CJArchiveFm_Flush return; CJArchiveFm_Read
# answers the case's header (two stack words); CEFStoredEffect_DeserializeTree
# answers success (one); and, for the retained case, sub_afdc50 answers the
# effect object and the inner B1F270 answers failure (one).
ALLOCA_PROBE = 0x9C5180
SECURITY_CHECK = 0x9C366A
ARCHIVE_FLUSH = 0x40EAA0
ARCHIVE_READ = 0x410B50
ARCHIVE_READ_ARGS = 8
DESERIALIZE = 0xB29E30
DESERIALIZE_ARGS = 4
CACHE_ALLOCATE = 0xAFDC50
INNER_LOAD_ARGS = 4
# The archive's globals: the open file system and the read cursor.
FILE_SYSTEM = 0xF16FD0
FILE_SYSTEM_CURSOR = 0xF16FD4
# The scratch arena: the effect object, its name string, its vtable, the
# file system object, the out slot, the reset and open stubs, the stack.
PAGE_MASK = 0xFFF
NULL_PAGE_SIZE = 0x1000
ARENA = 0x10000000
ARENA_SIZE = 0x40000
EFFECT = ARENA + 0x1000
NAME = ARENA + 0x2000
VTABLE = ARENA + 0x3000
FILE_SYSTEM_OBJECT = ARENA + 0x4000
OUT_SLOT = ARENA + 0x5000
RESET_STUB = ARENA + 0x6000
OPEN_STUB = ARENA + 0x6010
OPEN_ARGS = 16
STACK = ARENA + 0x30000
STOP = ARENA + 0x3F000
# The effect's vtable reset slot; the file system's vtable (inside the
# effect's block) and its open slot; the name string's text and capacity.
VTABLE_RESET = 0x8
FILE_SYSTEM_VTABLE = VTABLE + 0x100
FILE_SYSTEM_OPEN = 0x28
NAME_TEXT = 0x4
NAME_CAPACITY = 0x18
NAME_CAPACITY_VALUE = 15
MISSING_NAME = b"missing.efp\0"

sys.path.insert(0, str(Path(__file__).resolve().parents[REPO_DEPTH] / "scripts"))
from core.sro_paths import GAME_ROOT  # noqa: E402  (SRO_GAME_ROOT or beside the main checkout)

ROOT = Path(__file__).resolve().parents[CLIENT_DEPTH]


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
# return_from
#
# Returns from the function at the stack top, popping argument_bytes and
# answering EAX when value is given.
# ================
def return_from(machine, argument_bytes=0, value=None):
	sp = machine.reg_read(UC_X86_REG_ESP)
	address = get(machine, sp)
	machine.reg_write(UC_X86_REG_ESP, sp + 4 + argument_bytes)
	if value is not None:
		machine.reg_write(UC_X86_REG_EAX, value)
	machine.reg_write(UC_X86_REG_EIP, address)


# ================
# read_fixture
# ================
def read_fixture(name):
	return json.loads((ROOT / FIXTURES / name).read_text())


# ================
# verify_evidence
#
# Every evidence fixture's blocks and vtable slots against the client;
# returns how many blocks were verified.
# ================
def verify_evidence(pe, binary_sha256):
	base = pe.OPTIONAL_HEADER.ImageBase
	verified = 0
	for name in EVIDENCE_FIXTURES:
		contract = read_fixture(name)
		assert contract["binarySha256"] == binary_sha256, name
		verified += verify_blocks(pe, base, name, contract["functions"])
		verify_vtables(pe, base, contract["vtables"])
	return verified


# ================
# verify_blocks
# ================
def verify_blocks(pe, base, name, functions):
	blocks = [(function, block) for function in functions for block in function["blocks"]]
	for function, block in blocks:
		length = block["end"] - block["start"]
		assert pe.get_data(block["start"] - base, length).hex() == block["bytes"], (name, hex(function["va"]))
	return len(blocks)


# ================
# verify_vtables
# ================
def verify_vtables(pe, base, vtables):
	for slot in vtables:
		assert slot["slotOffset"] == slot["slotIndex"] * 4 and slot["entryVa"] == slot["tableVa"] + slot["slotOffset"]
		assert struct.unpack("<I", pe.get_data(slot["entryVa"] - base, 4))[0] == slot["targetVa"]


# ================
# new_machine
#
# The image and a null page mapped; the effect on its vtable with the
# reset stub, the file system on its vtable with the open stub, and the
# missing file's name.
# ================
def new_machine(pe):
	base = pe.OPTIONAL_HEADER.ImageBase
	machine = Uc(UC_ARCH_X86, UC_MODE_32)
	machine.mem_map(base, (pe.OPTIONAL_HEADER.SizeOfImage + PAGE_MASK) & ~PAGE_MASK)
	machine.mem_write(base, pe.get_memory_mapped_image())
	machine.mem_map(0, NULL_PAGE_SIZE)
	machine.mem_map(ARENA, ARENA_SIZE)
	put(machine, EFFECT, VTABLE)
	put(machine, VTABLE + VTABLE_RESET, RESET_STUB)
	put(machine, FILE_SYSTEM_OBJECT, FILE_SYSTEM_VTABLE)
	put(machine, FILE_SYSTEM_VTABLE + FILE_SYSTEM_OPEN, OPEN_STUB)
	put(machine, FILE_SYSTEM, FILE_SYSTEM_OBJECT)
	put(machine, NAME + NAME_CAPACITY, NAME_CAPACITY_VALUE)
	machine.mem_write(NAME + NAME_TEXT, MISSING_NAME)
	put(machine, FILE_SYSTEM_CURSOR, 0)
	return machine


# ================
# answer_read
#
# CJArchiveFm_Read: the case's header into the caller's buffer, and the
# byte count (none for an absent file).
# ================
def answer_read(machine, case):
	target = get(machine, machine.reg_read(UC_X86_REG_ESP) + 4)
	if case["kind"] == VALID_HEADER:
		machine.mem_write(target, VALID_HEADER_BYTES)
	elif case["kind"] == WRONG_HEADER:
		machine.mem_write(target, WRONG_HEADER_BYTES)
	return_from(machine, ARCHIVE_READ_ARGS, 0 if case["kind"] == ABSENT else HEADER_LENGTH)


# ================
# retained_boundary
#
# The retained case's two extra boundaries; False when address is
# neither, or the case is another.
# ================
def retained_boundary(machine, address, case):
	if case["kind"] != RETAINED or address not in (CACHE_ALLOCATE, LOAD_FILE):
		return False
	if address == CACHE_ALLOCATE:
		case["calls"].append("allocate")
		return_from(machine, value=EFFECT)
		return True
	case["calls"].append("load-false")
	return_from(machine, INNER_LOAD_ARGS, 0)
	return True


# ================
# boundary_hook
#
# The Unicorn code hook; case is the hook's user data: its kind and the
# calls recorded so far.
# ================
def boundary_hook(machine, address, _size, case):
	if address == ALLOCA_PROBE:
		sp = machine.reg_read(UC_X86_REG_ESP)
		machine.reg_write(UC_X86_REG_ESP, sp + 4 - machine.reg_read(UC_X86_REG_EAX))
		machine.reg_write(UC_X86_REG_EIP, get(machine, sp))
	elif address in (SECURITY_CHECK, ARCHIVE_FLUSH):
		return_from(machine)
	elif address == RESET_STUB:
		case["calls"].append("reset")
		return_from(machine)
	elif address == OPEN_STUB:
		case["calls"].append("open")
		return_from(machine, OPEN_ARGS)
	elif address == ARCHIVE_READ:
		case["calls"].append("read")
		answer_read(machine, case)
	elif address == DESERIALIZE:
		case["calls"].append("parse")
		return_from(machine, DESERIALIZE_ARGS, 1)
	else:
		retained_boundary(machine, address, case)


# ================
# run_case
#
# One admission case; asserts the call sequence the original makes and
# returns the report row.
# ================
def run_case(pe, kind):
	machine = new_machine(pe)
	case = {"kind": kind, "calls": []}
	machine.hook_add(UC_HOOK_CODE, boundary_hook, case)
	if kind == RETAINED:
		machine.mem_write(STACK, struct.pack("<III", STOP, NAME, OUT_SLOT))
		entry, cleanup = CACHE_LOAD, CACHE_LOAD_STACK
	else:
		machine.mem_write(STACK, struct.pack("<II", STOP, NAME))
		entry, cleanup = LOAD_FILE, LOAD_FILE_STACK
		machine.reg_write(UC_X86_REG_ECX, EFFECT)
	machine.reg_write(UC_X86_REG_ESP, STACK)
	machine.emu_start(entry, STOP, count=MAX_INSTRUCTIONS)
	assert machine.reg_read(UC_X86_REG_EIP) == STOP and machine.reg_read(UC_X86_REG_ESP) == STACK + cleanup
	success = machine.reg_read(UC_X86_REG_EAX) & LOW_BYTE
	assert success == (1 if kind in (VALID_HEADER, RETAINED) else 0)
	calls = case["calls"]
	if kind == RETAINED:
		assert get(machine, OUT_SLOT) == EFFECT and calls == ["allocate", "load-false"]
	else:
		assert calls == ["reset", "open", "read"] + (["parse"] if kind == VALID_HEADER else [])
	return {"case": kind, "return": success, "calls": calls}


# ================
# main
# ================
def main():
	raw = (GAME_ROOT / "SRO_Client.exe").read_bytes()
	binary_sha256 = read_fixture(LINEAGE_FIXTURE)["binarySha256"]
	assert hashlib.sha256(raw).hexdigest() == binary_sha256
	pe = pefile.PE(data=raw)
	verified = verify_evidence(pe, binary_sha256)
	candidate = hashlib.sha256((ROOT / CANDIDATE).read_bytes()).hexdigest()
	results = [run_case(pe, kind) for kind in CASES]
	out = ROOT / REPORT
	out.parent.mkdir(parents=True, exist_ok=True)
	out.write_text(json.dumps({"candidateSha256": candidate, "binarySha256": binary_sha256,
		"verifiedBlocks": verified, "cases": results}, indent=2) + "\n")
	print(out)


main()
