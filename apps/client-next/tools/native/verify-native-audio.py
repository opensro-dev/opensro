"""
===========================================================================

verify-native-audio.py - extracted sound evidence against the pinned PE; the pure TID selector exhausted

The audio audit (pnpm audit:audio --verify) runs this with --binary and
--output. No original process is launched:

1. The evidence (tests/fixtures/native/item-sound-native.json) and the
   audio surface (scripts/build/reference/native-audio-surface.json) are
   read back from the binary: strings, basic blocks, code references and
   vtable slots.
2. A conservative census searches every byte offset of the executable
   sections for each surface string's address and the sound manager's,
   not only disassembler-recognized instructions; embedded tables and
   coincidental constants stay explicit candidates, never "producers".
3. Unicorn runs 8ED490 (CItemData_GetSoundLabel) and its closed scalar
   predicate callees for all 65,536 TIDs and groups them by label.

The candidate's hash is taken before the differential evaluation; its
outcomes are not a source of lifting rules. Other audio producers remain
evidence, not proof.

===========================================================================
"""
import argparse
import hashlib
import json
import struct
from pathlib import Path

import pefile
from unicorn import UC_ARCH_X86, UC_MODE_32, Uc
from unicorn.x86_const import UC_X86_REG_EAX, UC_X86_REG_ESP

# This file sits at apps/client-next/tools/native/: the client is two
# folders up, the repository root four.
CLIENT_DEPTH = 2
REPO_DEPTH = 4
CLIENT_SHA256 = "375e868234437e815af8ce9289ddea7ec9144430f4ea24e32988a6d6c9dd108a"
EVIDENCE = "tests/fixtures/native/item-sound-native.json"
SURFACE = "scripts/build/reference/native-audio-surface.json"
CANDIDATE = "src/engine/foundation/audio/item-sounds.ts"
SCHEMA = "sro-item-sound-differential-v1"
# CItemData_GetSoundLabel: stdcall, the TID on the stack, a UTF-16 label
# pointer in EAX.
SOUND_LABEL = 0x8ED490
SOUND_LABEL_ENTRY = "0x8ed490"
TID_COUNT = 65536
MAX_INSTRUCTIONS = 1000
LABEL_READ_BYTES = 128
UTF16_TERMINATOR = b"\0\0"
# The sound manager singleton, censused with the surface strings.
SOUND_MANAGER = 0xF08EFC
SOUND_MANAGER_LABEL = "sound-manager"
SECTION_EXECUTABLE = 0x20000000
PAGE_MASK = 0xFFF
STACK_ARENA = 0x10000000
STACK_ARENA_SIZE = 0x10000
STACK = STACK_ARENA + 0x8000
STOP = STACK_ARENA + 0xF000

ROOT = Path(__file__).resolve().parents[CLIENT_DEPTH]
REPO_ROOT = Path(__file__).resolve().parents[REPO_DEPTH]


# ================
# Image
#
# The pinned PE and a reader of its bytes by virtual address.
# ================
class Image:
	def __init__(self, raw):
		self.pe = pefile.PE(data=raw)
		self.base = self.pe.OPTIONAL_HEADER.ImageBase

	def read(self, va, length):
		return self.pe.get_data(va - self.base, length)


# ================
# verify_strings
# ================
def verify_strings(image, surface):
	for string in surface["strings"]:
		va = int(string["va"], 16)
		encodings = [string["value"].encode("utf-8") + b"\0", string["value"].encode("utf-16-le") + UTF16_TERMINATOR]
		if not any(image.read(va, len(encoded)) == encoded for encoded in encodings):
			raise ValueError(f"Changed native string {va:x}")


# ================
# verify_blocks
#
# Every evidence block's bytes; returns how many were checked.
# ================
def verify_blocks(image, evidence):
	blocks = [block for function in evidence["functions"] for block in function["blocks"]]
	for block in blocks:
		lo, hi = int(block["start"], 16), int(block["end"], 16)
		if image.read(lo, hi - lo).hex() != block["bytes"]:
			raise ValueError(f"Changed native block {lo:x}")
	return len(blocks)


# ================
# verify_references
# ================
def verify_references(image, surface):
	references = surface["ownerReferences"] + [ref for string in surface["strings"] for ref in string["codeReferences"]]
	for ref in references:
		if image.read(int(ref["va"], 16), len(ref["bytes"]) // 2).hex() != ref["bytes"]:
			raise ValueError("Changed reference bytes")


# ================
# verify_vtables
# ================
def verify_vtables(image, evidence, surface):
	for entry in [evidence["vtableEntry"], *surface["vtableEntries"]]:
		offset = int(entry["slotOffset"], 0) if isinstance(entry["slotOffset"], str) else entry["slotOffset"]
		if offset != entry["slotIndex"] * 4:
			raise ValueError("Invalid vtable slot offset")
		if int(entry["entryVa"], 16) != int(entry["tableVa"], 16) + entry["slotIndex"] * 4:
			raise ValueError("Invalid vtable provenance")
		if struct.unpack("<I", image.read(int(entry["entryVa"], 16), 4))[0] != int(entry["targetVa"], 16):
			raise ValueError("Changed vtable")


# ================
# operand_offsets
#
# Every byte offset in data where needle occurs, overlapping included.
# ================
def operand_offsets(data, needle):
	found = data.find(needle)
	while found >= 0:
		yield found
		found = data.find(needle, found + 1)


# ================
# is_listed
#
# Whether a 4-byte operand at va lies inside one of the listed references.
# ================
def is_listed(va, refs):
	return any(int(ref["va"], 16) <= va and va + 4 <= int(ref["va"], 16) + len(ref["bytes"]) // 2 for ref in refs)


# ================
# unlisted_references
#
# The census: each target's address as an operand anywhere in an
# executable section, outside the references the surface lists.
# ================
def unlisted_references(image, surface):
	targets = [(int(string["va"], 16), string["value"], string["codeReferences"]) for string in surface["strings"]]
	targets.append((SOUND_MANAGER, SOUND_MANAGER_LABEL, surface["ownerReferences"]))
	executable = [section for section in image.pe.sections if section.Characteristics & SECTION_EXECUTABLE]
	unlisted = []
	for target, label, refs in targets:
		needle = struct.pack("<I", target)
		operands = [image.base + section.VirtualAddress + offset for section in executable
			for offset in operand_offsets(section.get_data(), needle)]
		unlisted += [{"operandVa": hex(va), "targetVa": hex(target), "label": label,
			"status": "unclassified-executable-reference"} for va in operands if not is_listed(va, refs)]
	return unlisted


# ================
# read_label
#
# The UTF-16 label at address, up to its terminator.
# ================
def read_label(machine, address):
	data = bytes(machine.mem_read(address, LABEL_READ_BYTES))
	end = 0
	while data[end:end + 2] != UTF16_TERMINATOR:
		end += 2
	return data[:end].decode("utf-16-le")


# ================
# label_categories
#
# 8ED490 for every TID: {label: [tid, ...]}, the empty default left out.
# ================
def label_categories(image):
	machine = Uc(UC_ARCH_X86, UC_MODE_32)
	machine.mem_map(image.base, (image.pe.OPTIONAL_HEADER.SizeOfImage + PAGE_MASK) & ~PAGE_MASK)
	machine.mem_write(image.base, image.pe.get_memory_mapped_image())
	machine.mem_map(STACK_ARENA, STACK_ARENA_SIZE)
	categories, labels = {}, {}
	for tid in range(TID_COUNT):
		machine.mem_write(STACK, struct.pack("<II", STOP, tid))
		machine.reg_write(UC_X86_REG_ESP, STACK)
		machine.emu_start(SOUND_LABEL, STOP, count=MAX_INSTRUCTIONS)
		if machine.reg_read(UC_X86_REG_ESP) != STACK + 4:
			raise ValueError("Unclosed selector ABI")
		address = machine.reg_read(UC_X86_REG_EAX)
		if address not in labels:
			labels[address] = read_label(machine, address)
		if labels[address]:
			categories.setdefault(labels[address], []).append(tid)
	return categories


# ================
# verify
# ================
def verify(binary, output):
	raw = binary.read_bytes()
	if hashlib.sha256(raw).hexdigest() != CLIENT_SHA256:
		raise ValueError("Wrong retail version")
	image = Image(raw)
	evidence = json.loads((ROOT / EVIDENCE).read_text())
	surface = json.loads((REPO_ROOT / SURFACE).read_text())
	if evidence["binarySha256"] != CLIENT_SHA256 or surface["binarySha256"] != CLIENT_SHA256:
		raise ValueError("Mismatched evidence lineage")
	verify_strings(image, surface)
	checked = verify_blocks(image, evidence)
	verify_references(image, surface)
	verify_vtables(image, evidence, surface)
	unlisted = unlisted_references(image, surface)
	# The candidate's hash is taken before the differential evaluation.
	source_sha = hashlib.sha256((ROOT / CANDIDATE).read_bytes()).hexdigest()
	categories = label_categories(image)
	result = {"schema": SCHEMA, "binarySha256": CLIENT_SHA256, "candidateSha256": source_sha,
		"entryVa": SOUND_LABEL_ENTRY, "cases": TID_COUNT, "default": "", "categories": categories,
		"verifiedBlocks": checked, "unlistedExecutableReferences": unlisted}
	output.parent.mkdir(parents=True, exist_ok=True)
	output.write_text(json.dumps(result, indent=2) + "\n")
	print(json.dumps({"cases": TID_COUNT, "categories": len(categories),
		"nonemptyCases": sum(map(len, categories.values())), "verifiedBlocks": checked,
		"unlistedExecutableReferences": len(unlisted), "output": str(output)}))


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--binary", type=Path, required=True)
	parser.add_argument("--output", type=Path, required=True)
	arguments = parser.parse_args()
	verify(arguments.binary, arguments.output)


if __name__ == "__main__":
	main()
