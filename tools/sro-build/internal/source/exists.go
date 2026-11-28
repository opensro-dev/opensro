package source

import (
	"os"
	"path/filepath"
)

// exists reports whether a repository-relative path names a file.
func exists(root, relative string) bool {
	info, err := os.Stat(filepath.Join(root, filepath.FromSlash(relative)))
	return err == nil && !info.IsDir()
}
