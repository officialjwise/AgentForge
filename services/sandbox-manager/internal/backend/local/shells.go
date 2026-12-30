package local

import (
	"io/fs"
	"os"
	"path/filepath"
	"slices"
)

// The names of shells, more than any backend offers. Two of them are many programs in one file, and shells
// among them: on a system where every tool is such a link, all of them are taken for a shell.
var shellNames = []string{
	"sh", "bash", "rbash", "dash", "ash", "zsh", "ksh", "ksh93", "rksh", "mksh", "lksh", "oksh", "pdksh", "yash", "posh",
	"csh", "tcsh", "fish", "elvish", "nu", "xonsh", "pwsh", "busybox", "toybox",
}

var shellFolders = []string{
	"/bin", "/usr/bin", "/usr/local/bin", "/sbin", "/usr/sbin", "/opt/homebrew/bin", "/opt/local/bin",
}

// knownShell says whether a program is one of the shells of this machine. The files are compared, so neither
// a link nor another path hides one. A copy under another name is not recognized, and neither is a program
// that starts a shell, such as env or an interpreter of another language.
func knownShell(program fs.FileInfo, folders []string) bool {
	for _, folder := range slices.Concat(shellFolders, folders) {
		for _, name := range shellNames {
			if shell, err := os.Stat(filepath.Join(folder, name)); err == nil && os.SameFile(shell, program) {
				return true
			}
		}
	}
	return false
}
