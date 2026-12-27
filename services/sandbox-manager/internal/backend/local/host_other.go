//go:build !linux

package local

import "syscall"

func kernel() string {
	release, _ := syscall.Sysctl("kern.osrelease")
	return release
}

// bootID is empty where it is not observed. Nothing is guessed.
func bootID() string { return "" }
