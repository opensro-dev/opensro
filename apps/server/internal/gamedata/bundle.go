/*
===========================================================================

bundle.go - verify the immutable server game-data projection

Package gamedata validates the generated data GameWorld reads. Build tooling
creates the projection from lawful source material; runtime code consumes its
manifest and files without knowing source checkouts or browser publish paths.

===========================================================================
*/
package gamedata

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync"
)

const (
	ManifestFilename         = "manifest.json"
	ManifestFormat           = "sro-game-data-bundle"
	SupportedSchemaVersion   = 1
	SupportedGameVersion     = "1.150"
	SupportedProjection      = "server"
	SupportedProtocolVersion = 2

	// Bound concurrent opens even when the host has dozens of CPUs.
	maxDigestWorkers  = 8
	digestBufferBytes = 64 << 10
	maxManifestBytes  = 16 << 20
	maxBundleFiles    = 100_000
	maxBundleBytes    = int64(32) << 30
)

var requiredServerFiles = []string{
	"character-authority/catalog.json",
	"textdata/abusefilter.txt",
	"textdata/characterdata.txt",
	"textdata/gachaitemset.txt",
	"textdata/gachanpcmap.txt",
	"textdata/itemdata.txt",
	"textdata/leveldata.txt",
	"textdata/magicoption.txt",
	"textdata/npcpos.txt",
	"textdata/questdata.txt",
	// regioninfo.txt: the town walls of SRO_THIEF_CART_TOWN_AREAS (world/townarea).
	"textdata/regioninfo.txt",
	"textdata/skilldata.txt",
	"world-authority/areas/catalog.json",
	"world-authority/movement/catalog.json",
}

/*
================
Descriptor

One exact projection file: the media type, content digest and byte size are
the OCI descriptor properties relevant to a filesystem bundle.
================
*/
type Descriptor struct {
	Path      string `json:"path"`
	MediaType string `json:"mediaType"`
	Size      int64  `json:"size"`
	Digest    string `json:"digest"`
}

/*
================
Manifest

The version and compatibility boundary. ContentDigest commits to the ordered
descriptor set; Bundle.ManifestDigest commits to the exact manifest bytes
that deployment pins.
================
*/
type Manifest struct {
	Format         string `json:"format"`
	SchemaVersion  int    `json:"schemaVersion"`
	GameVersion    string `json:"gameVersion"`
	DataVersion    string `json:"dataVersion"`
	SourceRevision string `json:"sourceRevision"`
	// Imports names the content imports the tree was built with (empty for
	// a native tree); only the data tests read it (clientdata).
	Imports         []string     `json:"imports,omitempty"`
	Projection      string       `json:"projection"`
	ProtocolVersion int          `json:"protocolVersion"`
	ContentDigest   string       `json:"contentDigest"`
	Files           []Descriptor `json:"files"`
}

/*
================
Bundle

A verified server projection. Callers receive paths inside its root rather
than reconstructing paths to sibling workspaces.
================
*/
type Bundle struct {
	Root                  string
	Manifest              Manifest
	ManifestDigest        string
	CharacterAuthorityDir string
	TextdataDir           string
	WorldAuthorityDir     string
}

/*
================
Open

Validates identity, compatibility, the exact file set, every size and digest,
and the projection tree digest. Local inspection may omit the manifest pin;
deployments pass the sha256 digest from their desired state.
================
*/
func Open(root, expectedManifestDigest string) (Bundle, error) {
	absoluteRoot, err := filepath.Abs(strings.TrimSpace(root))
	if err != nil {
		return Bundle{}, fmt.Errorf("resolve root: %w", err)
	}
	rootInfo, err := os.Stat(absoluteRoot)
	if err != nil {
		return Bundle{}, fmt.Errorf("root %q: %w", absoluteRoot, err)
	}
	if !rootInfo.IsDir() {
		return Bundle{}, fmt.Errorf("root %q is not a directory", absoluteRoot)
	}
	realRoot, err := filepath.EvalSymlinks(absoluteRoot)
	if err != nil {
		return Bundle{}, fmt.Errorf("resolve root links: %w", err)
	}

	// Every read goes through one os.Root: the OS refuses a path that
	// escapes it, symlinks included, so no read resolves links itself.
	tree, err := os.OpenRoot(realRoot)
	if err != nil {
		return Bundle{}, fmt.Errorf("open root: %w", err)
	}
	defer func() { _ = tree.Close() }()

	manifestBytes, err := readBoundedRegularFile(tree, ManifestFilename, maxManifestBytes)
	if err != nil {
		return Bundle{}, fmt.Errorf("manifest: %w", err)
	}
	manifestDigest := digestBytes(manifestBytes)
	if expected := strings.TrimSpace(expectedManifestDigest); expected != "" {
		if err := validateSHA256Digest(expected); err != nil {
			return Bundle{}, fmt.Errorf("expected manifest digest: %w", err)
		}
		if manifestDigest != expected {
			return Bundle{}, fmt.Errorf("manifest digest %s does not match deployment pin %s", manifestDigest, expected)
		}
	}

	var manifest Manifest
	decoder := json.NewDecoder(strings.NewReader(string(manifestBytes)))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&manifest); err != nil {
		return Bundle{}, fmt.Errorf("decode manifest: %w", err)
	}
	if err := requireJSONEOF(decoder); err != nil {
		return Bundle{}, fmt.Errorf("decode manifest: %w", err)
	}
	if err := validateManifest(manifest); err != nil {
		return Bundle{}, err
	}

	described := make(map[string]Descriptor, len(manifest.Files))
	for _, descriptor := range manifest.Files {
		described[descriptor.Path] = descriptor
	}
	if err := verifyFiles(tree, manifest.Files); err != nil {
		return Bundle{}, err
	}
	if err := validateExactFileSet(tree, described); err != nil {
		return Bundle{}, err
	}

	return Bundle{
		Root:                  filepath.Clean(realRoot),
		Manifest:              manifest,
		ManifestDigest:        manifestDigest,
		CharacterAuthorityDir: filepath.Join(realRoot, "character-authority"),
		TextdataDir:           filepath.Join(realRoot, "textdata"),
		WorldAuthorityDir:     filepath.Join(realRoot, "world-authority"),
	}, nil
}

/*
================
validateManifest
================
*/
func validateManifest(manifest Manifest) error {
	if manifest.Format != ManifestFormat {
		return fmt.Errorf("unsupported manifest format %q", manifest.Format)
	}
	if manifest.SchemaVersion != SupportedSchemaVersion {
		return fmt.Errorf("unsupported game-data schema %d (supported: %d)", manifest.SchemaVersion, SupportedSchemaVersion)
	}
	if manifest.GameVersion != SupportedGameVersion {
		return fmt.Errorf("game-data version %q is incompatible with GameWorld %s", manifest.GameVersion, SupportedGameVersion)
	}
	if manifest.Projection != SupportedProjection {
		return fmt.Errorf("projection %q is not the required %q projection", manifest.Projection, SupportedProjection)
	}
	if manifest.ProtocolVersion != SupportedProtocolVersion {
		return fmt.Errorf("game-data protocol %d is incompatible with GameWorld protocol %d", manifest.ProtocolVersion, SupportedProtocolVersion)
	}
	if err := validateLabel("dataVersion", manifest.DataVersion); err != nil {
		return err
	}
	if err := validateLabel("sourceRevision", manifest.SourceRevision); err != nil {
		return err
	}
	if len(manifest.Files) == 0 || len(manifest.Files) > maxBundleFiles {
		return fmt.Errorf("manifest has %d files; expected 1..%d", len(manifest.Files), maxBundleFiles)
	}
	if err := validateSHA256Digest(manifest.ContentDigest); err != nil {
		return fmt.Errorf("contentDigest: %w", err)
	}

	seenFolded := make(map[string]struct{}, len(manifest.Files))
	seenRequired := make(map[string]bool, len(requiredServerFiles))
	var total int64
	previous := ""
	for index, descriptor := range manifest.Files {
		if !fs.ValidPath(descriptor.Path) || descriptor.Path == ManifestFilename || path.Clean(descriptor.Path) != descriptor.Path {
			return fmt.Errorf("files[%d].path %q is not a safe bundle-relative path", index, descriptor.Path)
		}
		if previous != "" && descriptor.Path <= previous {
			return fmt.Errorf("file descriptors are not strictly path-sorted at %q", descriptor.Path)
		}
		previous = descriptor.Path
		folded := strings.ToLower(descriptor.Path)
		if _, duplicate := seenFolded[folded]; duplicate {
			return fmt.Errorf("case-insensitive duplicate file path %q", descriptor.Path)
		}
		seenFolded[folded] = struct{}{}
		if descriptor.MediaType == "" || len(descriptor.MediaType) > 128 || strings.TrimSpace(descriptor.MediaType) != descriptor.MediaType {
			return fmt.Errorf("files[%d].mediaType is invalid", index)
		}
		if descriptor.Size < 0 || descriptor.Size > maxBundleBytes-total {
			return fmt.Errorf("files[%d].size exceeds the %d-byte bundle limit", index, maxBundleBytes)
		}
		total += descriptor.Size
		if err := validateSHA256Digest(descriptor.Digest); err != nil {
			return fmt.Errorf("files[%d].digest: %w", index, err)
		}
		seenRequired[descriptor.Path] = true
	}
	for _, required := range requiredServerFiles {
		if !seenRequired[required] {
			return fmt.Errorf("required server projection file %s is absent", required)
		}
	}
	if digest := ContentDigest(manifest.Files); digest != manifest.ContentDigest {
		return fmt.Errorf("contentDigest %s does not match descriptor tree %s", manifest.ContentDigest, digest)
	}
	return nil
}

/*
================
validateLabel
================
*/
func validateLabel(name, value string) error {
	if value == "" || len(value) > 128 || strings.TrimSpace(value) != value {
		return fmt.Errorf("%s is invalid", name)
	}
	for _, character := range value {
		if character < 0x21 || character > 0x7e {
			return fmt.Errorf("%s must contain printable ASCII without spaces", name)
		}
	}
	return nil
}

/*
================
validateSHA256Digest
================
*/
func validateSHA256Digest(value string) error {
	const prefix = "sha256:"
	if !strings.HasPrefix(value, prefix) || len(value) != len(prefix)+sha256.Size*2 {
		return fmt.Errorf("%q is not a sha256 digest", value)
	}
	encoded := value[len(prefix):]
	if encoded != strings.ToLower(encoded) {
		return fmt.Errorf("sha256 digest must use lowercase hexadecimal")
	}
	if _, err := hex.DecodeString(encoded); err != nil {
		return fmt.Errorf("invalid sha256 hexadecimal: %w", err)
	}
	return nil
}

/*
================
ContentDigest

Digests an already path-sorted descriptor set. Length-prefixed fields avoid
depending on JSON map order or a language-specific canonical JSON format.
================
*/
func ContentDigest(files []Descriptor) string {
	digest := sha256.New()
	var length [8]byte
	for _, descriptor := range files {
		writeFramedString(digest, length[:], descriptor.Path)
		writeFramedString(digest, length[:], descriptor.MediaType)
		binary.BigEndian.PutUint64(length[:], uint64(descriptor.Size))
		_, _ = digest.Write(length[:])
		writeFramedString(digest, length[:], descriptor.Digest)
	}
	return "sha256:" + hex.EncodeToString(digest.Sum(nil))
}

/*
================
writeFramedString
================
*/
func writeFramedString(writer io.Writer, scratch []byte, value string) {
	binary.BigEndian.PutUint64(scratch, uint64(len(value)))
	_, _ = writer.Write(scratch)
	_, _ = io.WriteString(writer, value)
}

/*
================
digestBytes
================
*/
func digestBytes(contents []byte) string {
	sum := sha256.Sum256(contents)
	return "sha256:" + hex.EncodeToString(sum[:])
}

/*
================
verifyFiles

Overlap independent reads on one confined root. Each worker returns its
first failed index. Joining in manifest order keeps diagnostics stable
and ensures no worker still owns a file when the caller closes the root.
================
*/
func verifyFiles(root *os.Root, files []Descriptor) error {
	workers := min(maxDigestWorkers, len(files))
	failures := make([]error, len(files))
	var group sync.WaitGroup
	for start := range workers {
		group.Go(func() { verifyStripe(root, files, failures, start, workers) })
	}
	group.Wait()
	for _, err := range failures {
		if err != nil {
			return err
		}
	}
	return nil
}

/*
================
verifyStripe

A worker owns every stride-th slot, so results need no shared lock.
================
*/
func verifyStripe(root *os.Root, files []Descriptor, failures []error, start, stride int) {
	// Manifest paths are sorted. Each stripe keeps at most one confined
	// parent open, avoiding repeated ancestor walks for sibling meshes.
	var current digestParent
	defer current.close()
	buf := make([]byte, digestBufferBytes)
	for i := start; i < len(files); i += stride {
		directory, name := filepath.Split(filepath.FromSlash(files[i].Path))
		tree, err := current.resolve(root, directory)
		if err != nil {
			failures[i] = fmt.Errorf("file %s: %w", files[i].Path, err)
			return
		}
		if err := verifyFile(tree, name, files[i], buf); err != nil {
			failures[i] = err
			return
		}
	}
}

type digestParent struct {
	directory string
	tree      *os.Root
}

/*
================
digestParent.close
================
*/
func (p *digestParent) close() {
	if p.tree != nil {
		_ = p.tree.Close()
	}
	*p = digestParent{}
}

/*
================
digestParent.resolve

Only child handles belong to the stripe. The bundle root is borrowed.
================
*/
func (p *digestParent) resolve(root *os.Root, directory string) (*os.Root, error) {
	if directory == "" {
		return root, nil
	}
	if directory == p.directory {
		return p.tree, nil
	}
	p.close()
	tree, err := root.OpenRoot(filepath.Clean(directory))
	if err != nil {
		return nil, err
	}
	p.directory, p.tree = directory, tree
	return tree, nil
}

/*
================
verifyFile
================
*/
func verifyFile(tree *os.Root, name string, descriptor Descriptor, buf []byte) error {
	actualDigest, actualSize, err := digestRegularFile(tree, name, descriptor.Size, buf)
	if err != nil {
		return fmt.Errorf("file %s: %w", descriptor.Path, err)
	}
	if actualSize != descriptor.Size {
		return fmt.Errorf("file %s size %d does not match manifest %d", descriptor.Path, actualSize, descriptor.Size)
	}
	if actualDigest != descriptor.Digest {
		return fmt.Errorf("file %s digest %s does not match manifest %s", descriptor.Path, actualDigest, descriptor.Digest)
	}
	return nil
}

/*
================
digestRegularFile
================
*/
func digestRegularFile(root *os.Root, filename string, expectedSize int64, buf []byte) (string, int64, error) {
	file, info, err := openVerifiedRegularFile(root, filename)
	if err != nil {
		return "", 0, err
	}
	defer func() { _ = file.Close() }()
	if info.Size() != expectedSize {
		return "", info.Size(), nil
	}
	digest := sha256.New()
	// Hide File.WriteTo so io.CopyBuffer uses the stripe's scratch even
	// when the destination does not support a kernel copy.
	read, err := io.CopyBuffer(digest, struct{ io.Reader }{file}, buf)
	if err != nil {
		return "", read, err
	}
	return "sha256:" + hex.EncodeToString(digest.Sum(nil)), read, nil
}

/*
================
readBoundedRegularFile
================
*/
func readBoundedRegularFile(root *os.Root, filename string, limit int64) ([]byte, error) {
	file, info, err := openVerifiedRegularFile(root, filename)
	if err != nil {
		return nil, err
	}
	defer func() { _ = file.Close() }()
	if info.Size() < 0 || info.Size() > limit {
		return nil, fmt.Errorf("size %d exceeds limit %d", info.Size(), limit)
	}
	contents, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(contents)) > limit {
		return nil, fmt.Errorf("file grew beyond limit %d while reading", limit)
	}
	return contents, nil
}

/*
================
openVerifiedRegularFile

Opens a regular file relative to the root. os.Root rejects any path,
symlinked or not, that resolves outside the root.
================
*/
func openVerifiedRegularFile(root *os.Root, filename string) (*os.File, os.FileInfo, error) {
	file, err := root.Open(filename)
	if err != nil {
		return nil, nil, err
	}
	info, err := file.Stat()
	if err != nil {
		_ = file.Close()
		return nil, nil, err
	}
	if !info.Mode().IsRegular() {
		_ = file.Close()
		return nil, nil, fmt.Errorf("%s is not a regular file", filename)
	}
	return file, info, nil
}

/*
================
validateExactFileSet

Requires exactly the described regular files, without links or extra files.
================
*/
func validateExactFileSet(root *os.Root, described map[string]Descriptor) error {
	actual := make([]string, 0, len(described))
	err := fs.WalkDir(root.FS(), ".", func(relative string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if relative == "." {
			return nil
		}
		if entry.Type()&fs.ModeSymlink != 0 {
			return fmt.Errorf("bundle contains symlink %q", relative)
		}
		if entry.IsDir() {
			return nil
		}
		if !entry.Type().IsRegular() {
			return fmt.Errorf("bundle contains non-regular file %q", relative)
		}
		if relative != ManifestFilename {
			actual = append(actual, relative)
		}
		return nil
	})
	if err != nil {
		return fmt.Errorf("walk bundle: %w", err)
	}
	sort.Strings(actual)
	for _, relative := range actual {
		if _, ok := described[relative]; !ok {
			return fmt.Errorf("bundle contains undescribed file %s", relative)
		}
	}
	if len(actual) != len(described) {
		return fmt.Errorf("bundle contains %d data files but manifest describes %d", len(actual), len(described))
	}
	return nil
}

/*
================
requireJSONEOF
================
*/
func requireJSONEOF(decoder *json.Decoder) error {
	var trailing any
	if err := decoder.Decode(&trailing); err == io.EOF {
		return nil
	} else if err != nil {
		return err
	}
	return fmt.Errorf("multiple JSON values are not allowed")
}
