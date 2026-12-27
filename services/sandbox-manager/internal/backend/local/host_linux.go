package local

import (
	"os"
	"strings"
)

func kernel() string { return line("/proc/sys/kernel/osrelease") }

// bootID tells apart processes with the same number before and after a restart of the machine.
func bootID() string { return line("/proc/sys/kernel/random/boot_id") }

func line(path string) string {
	content, _ := os.ReadFile(path)
	return strings.TrimSpace(string(content))
}
