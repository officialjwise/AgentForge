package store

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io/fs"
	"regexp"
	"slices"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type migration struct{ name, sql, digest string }

var numbered = regexp.MustCompile(`^([0-9]{4})_[a-z0-9_]+\.sql$`)

// read lists the files in order and refuses a gap in their numbers.
func read(files fs.FS) ([]migration, error) {
	names, err := fs.Glob(files, "*.sql")
	if err != nil {
		return nil, err
	}
	slices.Sort(names)
	var all []migration
	for i, name := range names {
		m := numbered.FindStringSubmatch(name)
		if m == nil || m[1] != fmt.Sprintf("%04d", i+1) {
			return nil, fmt.Errorf("migration %s is not number %d", name, i+1)
		}
		sql, err := fs.ReadFile(files, name)
		if err != nil {
			return nil, err
		}
		sum := sha256.Sum256(sql)
		all = append(all, migration{name, string(sql), hex.EncodeToString(sum[:])})
	}
	if len(all) == 0 {
		return nil, fmt.Errorf("there are no migrations")
	}
	return all, nil
}

type querier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

// history says how many of the files were applied. A file that is unknown here or was changed since
// is an error: this build does not fit the database.
func history(ctx context.Context, db querier, all []migration) (int, error) {
	rows, err := db.Query(ctx, "SELECT name,digest FROM runtime.migrations ORDER BY name")
	if err != nil {
		return 0, err
	}
	applied, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (m migration, err error) {
		return m, r.Scan(&m.name, &m.digest)
	})
	if err != nil {
		return 0, err
	}
	for i, a := range applied {
		if i >= len(all) || all[i].name != a.name || all[i].digest != a.digest {
			return 0, fmt.Errorf("the history of the database does not fit: %s", a.name)
		}
	}
	return len(applied), nil
}

// Migrate applies what is missing, all of it or nothing. It needs the owner of the schema.
func Migrate(ctx context.Context, db *pgxpool.Pool, files fs.FS) (applied int, err error) {
	all, err := read(files)
	if err != nil {
		return 0, err
	}
	err = pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtext('agentforge.runtime.migrate'))"); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `CREATE SCHEMA IF NOT EXISTS runtime;
CREATE TABLE IF NOT EXISTS runtime.migrations(name text PRIMARY KEY,digest text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())`)
		if err != nil {
			return err
		}
		done, err := history(ctx, tx, all)
		if err != nil {
			return err
		}
		for _, m := range all[done:] {
			if _, err := tx.Exec(ctx, m.sql); err != nil {
				return fmt.Errorf("%s: %w", m.name, err)
			}
			if _, err := tx.Exec(ctx, "INSERT INTO runtime.migrations(name,digest) VALUES($1,$2)", m.name, m.digest); err != nil {
				return err
			}
			applied++
		}
		return nil
	})
	return applied, err
}

// Current is an error unless exactly the migrations of this build were applied.
func Current(ctx context.Context, db querier, files fs.FS) error {
	all, err := read(files)
	if err != nil {
		return err
	}
	done, err := history(ctx, db, all)
	if err == nil && done != len(all) {
		err = fmt.Errorf("%d migrations are pending", len(all)-done)
	}
	return err
}
