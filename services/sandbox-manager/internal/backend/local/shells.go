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
// that starts a shell, such as env or an interpreter of another language. The shells that the backend offers
// count wherever they lie.
func knownShell(program fs.FileInfo, folders, offered []string) bool {
	shells := slices.Clone(offered)
	for _, folder := range slices.Concat(shellFolders, folders) {
		for _, name := range shellNames {
			shells = append(shells, filepath.Join(folder, name))
		}
	}
	return slices.ContainsFunc(shells, func(path string) bool {
		shell, err := os.Stat(path)
		return err == nil && os.SameFile(shell, program)
	})
}
