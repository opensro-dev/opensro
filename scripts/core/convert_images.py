"""
===========================================================================

convert_images.py - DDJ and texture conversion into the image intermediate

Converts the extracted client textures (DDJ, DDS, TGA, BMP) into PNG
under .generated/intermediate/images and keeps the conversion manifest.
Roots come from sro_paths.py.

The asset build decides what to convert by content (plan slice B2,
scripts/build/images/imageActions.mjs): it asks for the plan

	convert_images.py --plan <plan.json>

(every image asset, its output name and kind, and the toolchain that
writes the PNG bytes), keys each image on its source bytes, this
converter's code and that toolchain, lays the hits down from the action
store, and hands the misses back

	convert_images.py --convert-list <list.json>

which converts exactly those and writes the manifest for every asset.
A run with no flag, or with path filters (a model builder's targeted
pass), still keeps a PNG newer than its source; that mtime rule retires
with the stat machinery (plan slice B5).

===========================================================================
"""
from __future__ import annotations

import csv
import hashlib
import io
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path

from PIL import Image

from core import state_document
from core import tree_scan
from core.build_parallelism import build_jobs
from core.rebuild_lock import generated_assets_lock
from core.sro_paths import EXTRACTED_ROOT, GAME_ROOT, GENERATED_ROOT
from core import build_env


SOURCE_ROOTS = [
    "Data_extracted",
    "Map_extracted",
    "Media_extracted",
    "Particles_extracted",
]
OUTPUT_ROOT = GENERATED_ROOT / "intermediate" / "images"
MANIFEST_PATH = GENERATED_ROOT / "intermediate" / "image-manifest.csv"
# Which candidate files are images, by path, size and mtime: discovery opens
# a file to read its header only when it is new or changed. Opening a file
# costs about 7.5 ms on the build PC against 0.11 ms for a stat (3000 DDJ
# files, 2026-11-15; the on-access scan reads each opened file), so
# classifying 25k candidates by header took 186 s of every asset build.
DISCOVERY_CACHE_PATH = GENERATED_ROOT / "intermediate" / "image-discovery.json"
DISCOVERY_CACHE_FORMAT = "sro-image-discovery"
# Each output PNG's SHA-256 by its size and mtime, so a run that converts
# nothing names every output's content without reading it again. The
# manifest carries the digests: it is the producer's content record of
# the images, and the asset build's fingerprint reads it instead of
# walking 30k outputs (resourceBuildFingerprint.mjs, #4337).
OUTPUT_DIGEST_CACHE_PATH = GENERATED_ROOT / "intermediate" / "image-output-digests.json"
OUTPUT_DIGEST_CACHE_FORMAT = "sro-image-output-digests"
MANIFEST_HEADER = ["source", "output", "kind", "bytes", "sha256"]
DIGEST_THREADS = 16
SUPPORTED_EXTENSIONS = {".ddj", ".tga", ".dat"}
PLAN_FORMAT = "sro-image-plan"
# Assets handed to a worker per round trip: small enough to balance, large
# enough that pickling stays negligible next to a decode.
CONVERT_CHUNK = 32


# ================
# ImageAsset
# ================
FORCE_CONVERT_FLAG = "SRO_FORCE_IMAGE_CONVERT"
# Build-only: unset converts only what changed.
FORCE_CONVERT_DEFAULT = "off"


@dataclass(frozen=True)
class ImageAsset:
    source: Path
    relative: Path
    output: Path
    kind: str


# ================
# convert
# ================
def convert() -> int:
    start = time.monotonic()
    OUTPUT_ROOT.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)

    # Optional CLI filters: only convert assets whose relative path contains any
    # of the given substrings (case-insensitive). Useful for targeted re-converts.
    arguments = sys.argv[1:]
    if arguments[:1] == ["--plan"] and len(arguments) == 2:
        return write_plan(Path(arguments[1]))
    listed = None
    if arguments[:1] == ["--convert-list"] and len(arguments) == 2:
        listed = set(json.loads(Path(arguments[1]).read_text(encoding="utf-8")))
        arguments = []
    filters = [arg.lower() for arg in arguments]
    assets = discover_assets(filters)
    if filters:
        assets = [a for a in assets if any(f in a.relative.as_posix().lower() for f in filters)]
    print(f"Discovered {len(assets)} image assets.")
    print(f"Output: {OUTPUT_ROOT}")

    ok = 0
    skipped = 0
    failed: list[tuple[ImageAsset, str]] = []
    # Incremental by default: a target PNG that is newer than its source is not re-decoded.
    # SRO_FORCE_IMAGE_CONVERT=1 restores the old always-convert behavior.
    force_convert = build_env.switch(FORCE_CONVERT_FLAG, default=FORCE_CONVERT_DEFAULT)
    jobs = build_jobs()
    print(f"Conversion processes: {jobs} (SRO_BUILD_JOBS)")

    # The manifest is written only when it changes: a run that converts
    # nothing leaves its mtime, so the build's stat fingerprints over the
    # intermediate tree (the resource lane memo) stay hits.
    rows: list[list] = []

    # Results come back in input order, so the manifest is identical
    # whatever the process count.
    if listed is not None:
        # The caller keyed every asset by content: convert what it lists,
        # keep the rest exactly as it laid them down.
        modes = ["force" if output_name(asset) in listed else "keep" for asset in assets]
    else:
        modes = ["force" if force_convert else "auto"] * len(assets)
    with ProcessPoolExecutor(max_workers=jobs) as pool:
        results = pool.map(convert_one, assets, modes, chunksize=CONVERT_CHUNK)
        for index, (asset, (status, detail)) in enumerate(zip(assets, results), start=1):
            if status == "failed":
                failed.append((asset, detail))
            else:
                if status == "skipped":
                    skipped += 1
                else:
                    ok += 1
                source_bytes, sha = detail
                rows.append([asset.relative.as_posix(), output_name(asset), asset.kind, source_bytes, sha])

            if index == 1 or index % 500 == 0 or index == len(assets):
                elapsed = time.monotonic() - start
                print(
                    f"[{index}/{len(assets)}] converted={ok} skipped={skipped} failed={len(failed)} elapsed={elapsed:.1f}s"
                )

    fill_output_digests(rows)
    manifest = io.StringIO(newline="")
    writer = csv.writer(manifest)
    writer.writerow(MANIFEST_HEADER)
    writer.writerows(rows)
    data = manifest.getvalue().encode("utf-8")
    # A partial run (filters) names only some outputs: it neither retires nor
    # replaces the full record. The manifest is replaced atomically, so an
    # interrupted run never leaves a torn record behind.
    previous = MANIFEST_PATH.read_bytes() if MANIFEST_PATH.exists() else b""
    if not filters:
        retired = retire_outputs(previous, {output_name(asset) for asset in assets})
        if retired:
            print(f"Retired {retired} converted images whose source left the tree.")
    if previous != data:
        state_document.write_atomically(MANIFEST_PATH, data)

    if failed:
        failure_path = GENERATED_ROOT / "intermediate" / "image-conversion-failures.txt"
        with failure_path.open("w", encoding="utf-8") as failure_file:
            for asset, error in failed:
                failure_file.write(f"{asset.relative.as_posix()}: {error}\n")
        print(f"Failures written to {failure_path}", file=sys.stderr)
        return 1

    elapsed = time.monotonic() - start
    print(f"Converted {ok} image assets ({skipped} already fresh) in {elapsed:.1f}s.")
    print(f"Manifest: {MANIFEST_PATH}")
    return 0


# ================
# retire_outputs
#
# Delete the PNGs the previous manifest (previous, its CSV bytes) listed
# that this run no longer produces (current, output names): a source that
# left the tree, as a later layer's when its flag is switched off, keeps no
# converted image for a publisher to find. Only manifest-listed outputs
# go; files other writers keep in the image tree are never touched.
# Returns how many were listed and gone from current.
# ================
def retire_outputs(previous: bytes, current: set[str]) -> int:
    retired = 0
    for row in csv.DictReader(io.StringIO(previous.decode("utf-8"))):
        name = row.get("output") or ""
        if name and name not in current:
            (OUTPUT_ROOT / name).unlink(missing_ok=True)
            retired += 1
    return retired


# ================
# write_plan
#
# Every image asset (source below the extracted root, output below the
# image root, kind) and the toolchain, as JSON, for imageActions.mjs. The
# discovery cache is kept as a full run keeps it.
# ================
def write_plan(target: Path) -> int:
    assets = discover_assets([])
    plan = {
        "format": PLAN_FORMAT,
        "toolchain": toolchain(),
        "assets": [
            {"source": asset.relative.as_posix(), "output": output_name(asset), "kind": asset.kind}
            for asset in assets
        ],
    }
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(plan, separators=(",", ":")), encoding="utf-8")
    print(f"Planned {len(assets)} image assets.")
    return 0


# ================
# toolchain
#
# What besides this module's code decides the PNG bytes: the Python and
# Pillow that encode them, and the ffmpeg the fallback runs.
# ================
def toolchain() -> str:
    import PIL

    ffmpeg = shutil.which("ffmpeg")
    version = "no ffmpeg"
    if ffmpeg:
        result = subprocess.run([ffmpeg, "-version"], capture_output=True, text=True, check=False)
        version = (result.stdout.splitlines() or ["ffmpeg (unreadable version)"])[0]
    return f"python {sys.version.split()[0]}; pillow {PIL.__version__}; {version}"


# ================
# output_name
# ================
def output_name(asset: ImageAsset) -> str:
    return asset.output.relative_to(OUTPUT_ROOT).as_posix()


# ================
# convert_one
#
# One asset in a worker process: ("skipped" | "converted", (source bytes,
# output sha256 or None)) or ("failed", the error). A converted output is
# hashed here, beside the write; a skipped one is named by the main
# process's digest cache (fill_output_digests). Every conversion failure
# is reported, none raised. mode is "force" (convert), "keep" (the caller
# holds a current output) or "auto" (convert unless the output is newer
# than the source).
# ================
def convert_one(asset: ImageAsset, mode: str) -> tuple[str, tuple[int, str | None] | str]:
    try:
        if mode == "keep" or mode == "auto" and output_is_fresh(asset):
            return "skipped", (asset.source.stat().st_size, None)
        convert_asset(asset)
        return "converted", (asset.source.stat().st_size, file_sha256(asset.output))
    except Exception as exc:  # noqa: BLE001 - report all conversion failures.
        return "failed", str(exc)


# ================
# file_sha256
# ================
def file_sha256(path: Path) -> str:
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


# ================
# fill_output_digests
#
# The sha256 column for rows whose output was kept: from the digest cache
# when the output's size and mtime are the ones it recorded, else read and
# hashed. A converted row's digest (from its worker) is recorded too. The
# cache keeps only the current outputs.
# ================
def fill_output_digests(rows: list[list]) -> None:
    cache = state_document.read_document(OUTPUT_DIGEST_CACHE_PATH, OUTPUT_DIGEST_CACHE_FORMAT, "entries") or {}
    entries: dict[str, list] = {}
    pending = []
    for row in rows:
        output = OUTPUT_ROOT / row[1]
        try:
            stat = output.stat()
        except OSError:
            row[4] = "<missing>"
            continue
        if row[4] is None:
            known = cache.get(row[1])
            if known and known[0] == stat.st_size and known[1] == stat.st_mtime_ns:
                row[4] = known[2]
            else:
                pending.append(row)
                continue
        entries[row[1]] = [stat.st_size, stat.st_mtime_ns, row[4]]
    with ThreadPoolExecutor(max_workers=DIGEST_THREADS) as pool:
        for row, sha in zip(pending, pool.map(lambda row: file_sha256(OUTPUT_ROOT / row[1]), pending)):
            row[4] = sha
            stat = (OUTPUT_ROOT / row[1]).stat()
            entries[row[1]] = [stat.st_size, stat.st_mtime_ns, sha]
    state_document.write_document(OUTPUT_DIGEST_CACHE_PATH, OUTPUT_DIGEST_CACHE_FORMAT, "entries", entries)


# ================
# output_is_fresh
# ================
def output_is_fresh(asset: ImageAsset) -> bool:
    try:
        output_stat = asset.output.stat()
        if output_stat.st_size == 0:
            return False
        return output_stat.st_mtime >= asset.source.stat().st_mtime
    except OSError:
        return False


# ================
# discover_assets
# ================
def discover_assets(filters: list[str] | None = None) -> list[ImageAsset]:
    candidates: list[Path] = []
    # Each source's path below EXTRACTED_ROOT, computed once per directory:
    # pathlib.relative_to three times per asset was the rest of the cost.
    relatives: dict[Path, Path] = {}
    scan_roots = pruned_scan_roots(filters) if filters else None
    if scan_roots is None:
        scan_roots = [EXTRACTED_ROOT / root_name for root_name in SOURCE_ROOTS]

    # os.walk lists files from the directory read itself; rglob plus is_file()
    # stat'ed all ~57k extracted entries (3.4 s against 0.3 s, measured
    # 2026-10-08). The extension is checked on the name before any Path or
    # header read.
    named: list[tuple[Path, Path]] = []
    for root in scan_roots:
        if not root.exists():
            continue
        for directory, _, names in os.walk(root):
            relative_directory = Path(os.path.relpath(directory, EXTRACTED_ROOT))
            for name in names:
                if os.path.splitext(name)[1].lower() not in SUPPORTED_EXTENSIONS:
                    continue
                named.append((Path(directory, name), relative_directory / name))
    for path, relative in classify_candidates(named, persist=not filters):
        candidates.append(path)
        relatives[path] = relative

    candidates.sort(key=lambda value: relatives[value].as_posix().lower())
    output_paths = build_output_paths(candidates, relatives)

    assets: list[ImageAsset] = []
    for source in candidates:
        relative = relatives[source]
        assets.append(
            ImageAsset(
                source=source,
                relative=relative,
                output=output_paths[source],
                kind=detect_kind(source),
            )
        )
    return assets


# ================
# classify_candidates
#
# The named files that are image assets, in input order. A file whose
# path, size and mtime match the discovery cache keeps its recorded
# answer; any other is classified by its header (is_image_asset), those
# reads in parallel. A full scan (persist) rewrites the cache with what it
# saw, so files that left the tree leave it too.
# ================
def classify_candidates(named: list[tuple[Path, Path]], persist: bool) -> list[tuple[Path, Path]]:
    cache = load_discovery_cache()
    keys: list[tuple[str, int, int]] = []
    answers: dict[int, bool] = {}
    pending: list[int] = []
    for index, (path, relative) in enumerate(named):
        try:
            stat = os.stat(path)
        except OSError:
            keys.append(("", 0, 0))
            answers[index] = False
            continue
        key = (relative.as_posix(), stat.st_size, stat.st_mtime_ns)
        keys.append(key)
        known = cache.get(key[0])
        if known is not None and known[0] == key[1] and known[1] == key[2]:
            answers[index] = known[2]
        else:
            pending.append(index)
    if pending:
        with ThreadPoolExecutor(max_workers=build_jobs()) as pool:
            for index, answer in zip(pending, pool.map(lambda i: is_image_asset(named[i][0]), pending)):
                answers[index] = answer
    if persist:
        entries = {key[0]: [key[1], key[2], answers[index]] for index, key in enumerate(keys) if key[0]}
        write_discovery_cache(entries)
    return [named[index] for index in range(len(named)) if answers[index]]


# ================
# load_discovery_cache / write_discovery_cache
#
# {relative path: [size, mtime_ns, is image]}; an unreadable or foreign
# file is an empty cache, so the worst case is a cold discovery.
# ================
def load_discovery_cache() -> dict[str, list]:
    return state_document.read_document(DISCOVERY_CACHE_PATH, DISCOVERY_CACHE_FORMAT, "entries") or {}


def write_discovery_cache(entries: dict[str, list]) -> None:
    # Written only when it changes, like the manifest, so a no-op run leaves
    # the intermediate tree's stat fingerprints alone (state_document.py).
    state_document.write_document(DISCOVERY_CACHE_PATH, DISCOVERY_CACHE_FORMAT, "entries", entries)


# ================
# pruned_scan_roots
# ================
def pruned_scan_roots(filters: list[str]) -> list[Path] | None:
    """Map exact files and subtree filters onto the narrowest safe scan directories.

    Exact files deliberately map to their parent: output-name collision groups are
    per-directory, so the sibling scan preserves the .ddj.png naming contract when a
    same-stem TGA/DAT exists. Unknown substring filters retain the full-scan fallback.
    """
    subtrees: list[Path] = []
    for raw_filter in filters:
        fragment = raw_filter.replace("\\", "/").strip("/")
        if not fragment or fragment.startswith(".") or ".." in fragment.split("/"):
            return None
        matches = []
        for root_name in SOURCE_ROOTS:
            candidate = EXTRACTED_ROOT / root_name / Path(fragment)
            if candidate.is_dir():
                matches.append(candidate)
            elif candidate.is_file() and candidate.suffix.lower() in SUPPORTED_EXTENSIONS:
                matches.append(candidate.parent)
        if not matches:
            return None
        subtrees.extend(matches)

    unique: list[Path] = []
    for subtree in sorted(subtrees, key=lambda value: len(value.as_posix())):
        if not any(other == subtree or other in subtree.parents for other in unique):
            unique.append(subtree)
    return unique


# ================
# build_output_paths
# ================
def build_output_paths(paths: list[Path], relatives: dict[Path, Path] | None = None) -> dict[Path, Path]:
    desired: dict[Path, list[Path]] = {}
    for source in paths:
        relative = relatives[source] if relatives else source.relative_to(EXTRACTED_ROOT)
        target = OUTPUT_ROOT / relative.parent / f"{source.stem}.png"
        desired.setdefault(target, []).append(source)

    output_paths: dict[Path, Path] = {}
    for target, sources in desired.items():
        if len(sources) == 1:
            output_paths[sources[0]] = target
            continue

        for source in sources:
            output_paths[source] = target.with_name(f"{source.stem}.{source.suffix.lower().lstrip('.')}.png")

    return output_paths


# ================
# is_image_asset
# ================
def is_image_asset(path: Path) -> bool:
    suffix = path.suffix.lower()
    if suffix == ".tga":
        return True

    # Read only the header: read_bytes() pulled ENTIRE files into memory during
    # discovery, which dominated every invocation (gigabytes across the roots).
    try:
        with path.open("rb") as handle:
            header = handle.read(20)
    except OSError:
        return False

    if suffix == ".ddj":
        return header.startswith(b"JMXVDDJ ")
    if suffix == ".dat":
        return header.startswith(b"BM")
    return False


# ================
# detect_kind
# ================
def detect_kind(path: Path) -> str:
    suffix = path.suffix.lower()
    if suffix == ".ddj":
        return "ddj-dds"
    if suffix == ".tga":
        return "tga"
    if suffix == ".dat":
        return "bmp-dat"
    return "unknown"


# ================
# convert_asset
#
# The PNG is written beside its target and renamed over it, never written
# in place: the asset build's action store hard-links each converted PNG
# (imageActions.mjs), and an in-place write would rewrite the stored copy
# and every other path linked to it. The temp name keeps the .png suffix
# ffmpeg picks its encoder by.
# ================
def convert_asset(asset: ImageAsset) -> None:
    asset.output.parent.mkdir(parents=True, exist_ok=True)
    suffix = asset.source.suffix.lower()
    if suffix not in {".ddj", ".tga", ".dat"}:
        raise ValueError(f"unsupported image extension: {suffix}")
    temporary = asset.output.with_name(f"{asset.output.stem}.{os.getpid()}.tmp.png")
    try:
        if suffix == ".ddj":
            payload = extract_ddj_payload(asset.source)
            save_image_payload(payload, temporary, source_for_fallback=asset.source)
        else:
            save_image_file(asset.source, temporary)
        os.replace(temporary, asset.output)
    finally:
        temporary.unlink(missing_ok=True)


# ================
# extract_ddj_payload
# ================
def extract_ddj_payload(path: Path) -> bytes:
    data = path.read_bytes()
    if len(data) < 20 or not data.startswith(b"JMXVDDJ "):
        raise ValueError("not a JMXVDDJ texture")

    size, _texture_type = struct.unpack_from("<II", data, 12)
    payload = data[20 : 20 + size]
    if not payload.startswith(b"DDS "):
        raise ValueError("DDJ payload is not DDS")
    return payload


# ================
# decode_native_rgb16
# ================
def decode_native_rgb16(payload: bytes) -> Image.Image | None:
    """Retail A1R5G5B5/R5G6B5 expansion replicates high bits into low bits.

    Pillow truncates scaled channels. Normalized rounding also differs at
    5-bit values 7, 24 and 28. Retail screenshot samples discriminate both.
    Keep compressed/32-bit DDS formats on their existing decoder.
    """
    if len(payload) < 128 or payload[:4] != b"DDS ":
        return None
    size, flags, height, width, pitch = struct.unpack_from("<5I", payload, 4)
    pixel_format = struct.unpack_from("<8I", payload, 76)
    alpha = pixel_format == (32, 65, 0, 16, 0x7C00, 0x3E0, 0x1F, 0x8000)
    rgb565 = pixel_format == (32, 64, 0, 16, 0xF800, 0x7E0, 0x1F, 0)
    if size != 124 or not (alpha or rgb565):
        return None
    stride = pitch if flags & 8 else width * 2
    if not width or not height or stride < width * 2 or len(payload) < 128 + stride * height:
        raise ValueError("truncated or invalid native RGB16 DDS")
    pixels = bytearray(width * height * 4)
    for y in range(height):
        for x in range(width):
            value = struct.unpack_from("<H", payload, 128 + y * stride + x * 2)[0]
            r = value >> (10 if alpha else 11) & 31
            g = value >> 5 & (31 if alpha else 63)
            b = value & 31
            at = (y * width + x) * 4
            pixels[at:at + 4] = bytes((r << 3 | r >> 2, (g << 3 | g >> 2) if alpha else (g << 2 | g >> 4), b << 3 | b >> 2, 255 if not alpha or value & 0x8000 else 0))
    return Image.frombytes("RGBA", (width, height), bytes(pixels))


# ================
# save_image_payload
# ================
def save_image_payload(payload: bytes, output: Path, source_for_fallback: Path) -> None:
    native = decode_native_rgb16(payload)
    if native is not None:
        native.save(output, "PNG")
        return
    try:
        with Image.open(BytesIO(payload)) as image:
            image.save(output, "PNG")
        return
    except Exception:
        pass

    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("Pillow failed and ffmpeg is unavailable")

    with tempfile.TemporaryDirectory(prefix="sro-ddj-") as temp_dir:
        dds_path = Path(temp_dir) / f"{source_for_fallback.stem}.dds"
        dds_path.write_bytes(payload)
        run_ffmpeg(dds_path, output)


# ================
# save_image_file
# ================
def save_image_file(source: Path, output: Path) -> None:
    try:
        with Image.open(source) as image:
            image.save(output, "PNG")
        return
    except Exception:
        pass

    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("Pillow failed and ffmpeg is unavailable")
    run_ffmpeg(source, output)


# ================
# run_ffmpeg
# ================
def run_ffmpeg(source: Path, output: Path) -> None:
    result = subprocess.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-i",
            str(source),
            str(output),
        ],
        check=False,
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip() or f"ffmpeg failed with {result.returncode}")


# ================
# main
#
# The conversion under the generated-assets lock: a full build or another
# conversion in any worktree may be writing the same intermediate tree.
# ================
def main() -> int:
    with generated_assets_lock("image conversion"):
        return convert()
