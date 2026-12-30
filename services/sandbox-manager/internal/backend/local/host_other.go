//go:build !linux

package local

import "syscall"

func kernel() string {
	release, _ := syscall.Sysctl("kern.osrelease")
	return release
}
