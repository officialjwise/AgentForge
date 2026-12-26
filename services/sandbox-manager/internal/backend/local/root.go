package local

import (
	"os"
	"path/filepath"
	"strings"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

// CheckRoot refuses a workspace root that nobody should hand to a run: "/", the home directory,
// anything above it, and a path that is not exactly what the file system calls it (4A-F16).
func CheckRoot(path string) error {
	refuse := func(why string) error {
		return domain.Errorf(domain.LocalRootNotAuthorized, "this workspace root is not allowed: %s", why)
	}
	if !filepath.IsAbs(path) || filepath.Clean(path) != path {
		return refuse("it is not a clean absolute path")
	}
	if path == "/" {
		return refuse("it is the whole file system")
	}
	real, err := filepath.EvalSymlinks(path)
	if err != nil {
		return refuse("it does not exist")
	}
	if real != path {
		return refuse("it leads through a symbolic link; name the real directory")
	}
	info, err := os.Stat(path)
	if err != nil || !info.IsDir() {
		return refuse("it is not a directory")
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return refuse("the home directory is unknown, so it cannot be told apart")
	}
	if real, err := filepath.EvalSymlinks(home); err == nil {
		home = real
	}
	for at := home; at != "/" && at != "."; at = filepath.Dir(at) {
		if above, err := os.Stat(at); err == nil && os.SameFile(above, info) {
			return refuse("it is the home directory or lies above it")
		}
	}
	return nil
}

// within says whether path is dir or lies below it.
func within(dir, path string) bool {
	return path == dir || strings.HasPrefix(path, strings.TrimSuffix(dir, "/")+"/")
}
