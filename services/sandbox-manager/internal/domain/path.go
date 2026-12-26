package domain

import (
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	maxPath      = 4096
	maxComponent = 255
)

// Characters that look like a separator or a dot, or become one under Unicode compatibility
// normalization, which some file systems and editors apply.
const lookalikes = "\u2024\u2025\u2026\ufe52\uff0e\u2044\u2215\u29f8\uff0f\u2216\ufe68\uff3c\u29f5\u2571\u2572"

// CleanPath checks a path that a caller gives for something inside a workspace. It repairs nothing:
// a path is a list of names joined by "/", or it is refused. The empty path is the workspace itself.
func CleanPath(p string) error {
	if p == "" {
		return nil
	}
	refuse := func(why string) error { return Errorf(PathOutside, "the path is not allowed: %s", why) }
	switch {
	case len(p) > maxPath:
		return refuse("it is too long")
	case !utf8.ValidString(p):
		return refuse("it is not valid UTF-8")
	case p[0] == '/':
		return refuse("it is absolute")
	case strings.ContainsRune(p, '\\'):
		return refuse("it contains a backslash")
	case strings.ContainsAny(p, lookalikes):
		return refuse("it contains a character that looks like a dot or a separator")
	}
	for _, r := range p {
		// Cf holds what nobody sees: zero-width characters and changes of direction.
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) || r == '\u2028' || r == '\u2029' {
			return refuse("it contains a character that is not visible")
		}
	}
	for name := range strings.SplitSeq(p, "/") {
		switch {
		case name == "":
			return refuse("it has an empty component")
		case name == "." || name == "..":
			return refuse("it has a relative component")
		case len(name) > maxComponent:
			return refuse("a component is too long")
		}
	}
	return nil
}
