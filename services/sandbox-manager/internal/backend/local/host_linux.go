package local

import (
	"os"
	"strings"
)

func kernel() string {
	content, _ := os.ReadFile("/proc/sys/kernel/osrelease")
	return strings.TrimSpace(string(content))
}
