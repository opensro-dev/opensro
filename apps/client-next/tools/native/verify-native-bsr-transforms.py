"""
===========================================================================

verify-native-bsr-transforms.py - bounded execution of the original AD05F0 and AEC1F0

The BSR audit's transforms check (tools/audit/checks/bsr-transforms.mjs)
freezes the port's candidates first: it writes
temp/artifacts/bsr-parity/rotation-candidates.json with the port's
rotation matrices and particle transforms and the hash of the source that
made them. This script refuses a stale freeze, then runs the original
bytes on the same inputs:

  Matrix_FromEulerAngles (AD05F0), native CRT trigonometry included, on
  every frozen angle triple (within 1e-6);
  CEffectParticle_RefreshAttachmentTransform (AEC1F0) on every frozen
  transform, with the owner's world matrix, the effect's scale and
  matrix receivers as stubs (within 1e-5).

Writes temp/artifacts/bsr-parity/rotation-native-validation.json under the
client and prints the summary. SRO_Client.exe is read from the game root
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
from unicorn.x86_const import UC_X86_REG_EAX, UC_X86_REG_ECX, UC_X86_REG_EIP, UC_X86_REG_ESP, UC_X86_REG_FPCW

# This file sits at apps/client-next/tools/native/: the client is two
# folders up, the repository root (whose scripts/ holds core.sro_paths)
# four.
CLIENT_DEPTH = 2
REPO_DEPTH = 4
CLIENT_SHA256 = "375e868234437e815af8ce9289ddea7ec9144430f4ea24e32988a6d6c9dd108a"
CANDIDATE = "src/engine/foundation/animation/bsr-particle-transform.ts"
FROZEN = "temp/artifacts/bsr-parity/rotation-candidates.json"
REPORT = "temp/artifacts/bsr-parity/rotation-native-validation.json"
ROTATION_TOLERANCE = 1e-6
TRANSFORM_TOLERANCE = 1e-5
# The two functions (thiscall): the rotation takes the angles' address,
# the transform refresh nothing.
EULER_MATRIX = 0xAD05F0
REFRESH_TRANSFORM = 0xAEC1F0
MAX_INSTRUCTIONS = 100000
# The x87 control word the rotation runs with (64-bit precision).
ROTATION_FPCW = 0x37F
PAGE_MASK = 0xFFF
MATRIX_FLOATS = "<16f"
MATRIX_BYTES = 64
# The scratch arena.
ARENA = 0x10000000
ARENA_SIZE = 0x10000
MATRIX_OUT = ARENA + 0x1000
ANGLES = ARENA + 0x2000
PARTICLE = ARENA + 0x3000
PARTICLE_SIZE = 0xD0
OWNER = ARENA + 0x4000
OWNER_VTABLE = ARENA + 0x5000
WORLD = ARENA + 0x6000
EFFECT = ARENA + 0x6100
EFFECT_VTABLE = ARENA + 0x6200
BONE = ARENA + 0x6300
BONE_DATA = ARENA + 0x6400
WORLD_STUB = ARENA + 0x7000
SCALE_STUB = ARENA + 0x7010
MATRIX_STUB = ARENA + 0x7020
STACK = ARENA + 0x8000
STOP = ARENA + 0xF000
# The particle: rotated flag and rotation, bone, effect, owner, offset,
# scale. The owner's vtable world slot, the effect's scale and matrix
# receiver slots, the bone's data and its matrix within it.
PARTICLE_ROTATED = 0x8
PARTICLE_ROTATION = 0xC
PARTICLE_BONE = 0x50
PARTICLE_EFFECT = 0x54
PARTICLE_OWNER = 0x5C
PARTICLE_OFFSET = 0x94
PARTICLE_SCALE = 0xC0
OWNER_WORLD_SLOT = 0x18
EFFECT_SCALE_SLOT = 0x28
EFFECT_MATRIX_SLOT = 0x1C
BONE_DATA_POINTER = 0x80
BONE_MATRIX = 0x40
# The receivers that take one stack word.
ONE_ARG = 4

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
# put_floats
# ================
def put_floats(machine, address, values):
	machine.mem_write(address, struct.pack("<" + "f" * len(values), *values))


# ================
# float32
#
# A value rounded through a 32-bit float, as the port stores it.
# ================
def float32(value):
	return struct.unpack("<f", struct.pack("<f", value))[0]


# ================
# max_error
# ================
def max_error(actual, expected):
	return max(abs(a - b) for a, b in zip(actual, expected))


# ================
# new_machine
#
# One machine for every case, as the original run used: what a case
# leaves in the arena or the FPU control word stays for the next.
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
# rotation_case
#
# AD05F0 on one frozen angle triple, against the port's matrix.
# ================
def rotation_case(machine, case):
	machine.mem_write(STACK, struct.pack("<II", STOP, ANGLES))
	put_floats(machine, ANGLES, case["angles"])
	machine.mem_write(MATRIX_OUT, bytes(MATRIX_BYTES))
	machine.reg_write(UC_X86_REG_FPCW, ROTATION_FPCW)
	machine.reg_write(UC_X86_REG_ESP, STACK)
	machine.reg_write(UC_X86_REG_ECX, MATRIX_OUT)
	machine.emu_start(EULER_MATRIX, STOP, count=MAX_INSTRUCTIONS)
	assert machine.reg_read(UC_X86_REG_EIP) == STOP and machine.reg_read(UC_X86_REG_ESP) == STACK + 8
	actual = struct.unpack(MATRIX_FLOATS, machine.mem_read(MATRIX_OUT, MATRIX_BYTES))
	error = max_error(actual, case["matrix"])
	assert error <= ROTATION_TOLERANCE, (case, error, actual)
	return {"angles": case["angles"], "maxAbsoluteError": error}


# ================
# receiver_hook
#
# The three receiver stubs; captured is the hook's user data, where the
# scale and matrix the original hands the effect are kept.
# ================
def receiver_hook(machine, address, _size, captured):
	if address not in (WORLD_STUB, SCALE_STUB, MATRIX_STUB):
		return
	sp = machine.reg_read(UC_X86_REG_ESP)
	returned = get(machine, sp)
	argument_bytes = ONE_ARG
	if address == WORLD_STUB:
		machine.reg_write(UC_X86_REG_EAX, WORLD)
		argument_bytes = 0
	elif address == SCALE_STUB:
		captured["scale"] = struct.unpack("<f", machine.mem_read(sp + 4, 4))[0]
	else:
		captured["matrix"] = struct.unpack(MATRIX_FLOATS, machine.mem_read(get(machine, sp + 4), MATRIX_BYTES))
	machine.reg_write(UC_X86_REG_ESP, sp + 4 + argument_bytes)
	machine.reg_write(UC_X86_REG_EIP, returned)


# ================
# lay_out_particle
#
# One frozen transform's particle: its owner and effect on their stub
# vtables, the world matrix, scale and offset, and the bone and rotation
# when the case has them.
# ================
def lay_out_particle(machine, case):
	machine.mem_write(PARTICLE, bytes(PARTICLE_SIZE))
	put(machine, PARTICLE + PARTICLE_OWNER, OWNER)
	put(machine, OWNER, OWNER_VTABLE)
	put(machine, OWNER_VTABLE + OWNER_WORLD_SLOT, WORLD_STUB)
	put(machine, PARTICLE + PARTICLE_EFFECT, EFFECT)
	put(machine, EFFECT, EFFECT_VTABLE)
	put(machine, EFFECT_VTABLE + EFFECT_SCALE_SLOT, SCALE_STUB)
	put(machine, EFFECT_VTABLE + EFFECT_MATRIX_SLOT, MATRIX_STUB)
	put_floats(machine, WORLD, case["world"])
	put_floats(machine, PARTICLE + PARTICLE_SCALE, [case["scale"]])
	offset = case["offset"]
	put_floats(machine, PARTICLE + PARTICLE_OFFSET, [offset[0], float32(offset[1] * case["scale"]), offset[2]])
	if case["bone"] is not None:
		put(machine, PARTICLE + PARTICLE_BONE, BONE)
		put(machine, BONE + BONE_DATA_POINTER, BONE_DATA)
		put_floats(machine, BONE_DATA + BONE_MATRIX, case["bone"])
	if case["rotation"] is not None:
		machine.mem_write(PARTICLE + PARTICLE_ROTATED, b"\1")
		put_floats(machine, PARTICLE + PARTICLE_ROTATION, case["rotation"])


# ================
# transform_case
#
# AEC1F0 on one frozen transform: the scale and matrix it hands the
# effect, against the port's.
# ================
def transform_case(machine, case):
	lay_out_particle(machine, case)
	captured = {}
	handle = machine.hook_add(UC_HOOK_CODE, receiver_hook, captured)
	put(machine, STACK, STOP)
	machine.reg_write(UC_X86_REG_ESP, STACK)
	machine.reg_write(UC_X86_REG_ECX, PARTICLE)
	machine.emu_start(REFRESH_TRANSFORM, STOP, count=MAX_INSTRUCTIONS)
	machine.hook_del(handle)
	assert machine.reg_read(UC_X86_REG_EIP) == STOP and machine.reg_read(UC_X86_REG_ESP) == STACK + 4
	error = max_error(captured["matrix"], case["matrix"])
	assert captured["scale"] == case["scale"] and error <= TRANSFORM_TOLERANCE, (case, captured, error)
	return {"root": case["bone"] is None, "rotated": case["rotation"] is not None, "scale": case["scale"],
		"maxAbsoluteError": error}


# ================
# main
# ================
def main():
	frozen = json.loads((ROOT / FROZEN).read_text())
	assert frozen["sourceSha256"] == hashlib.sha256((ROOT / CANDIDATE).read_bytes()).hexdigest()
	machine = new_machine()
	results = [rotation_case(machine, case) for case in frozen["cases"]]
	transforms = [transform_case(machine, case) for case in frozen["transforms"]]
	(ROOT / REPORT).write_text(json.dumps({"sourceSha256": frozen["sourceSha256"],
		"entries": [EULER_MATRIX, REFRESH_TRANSFORM], "cases": results, "transforms": transforms}, indent=2) + "\n")
	print(json.dumps({"rotations": len(results), "transforms": len(transforms),
		"maxRotationError": max(row["maxAbsoluteError"] for row in results),
		"maxTransformError": max(row["maxAbsoluteError"] for row in transforms)}))


main()
