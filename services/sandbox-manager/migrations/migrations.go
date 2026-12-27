// Package migrations holds the SQL of the runtime schema. A file that was released never changes.
package migrations

import "embed"

//go:embed *.sql
var Files embed.FS
