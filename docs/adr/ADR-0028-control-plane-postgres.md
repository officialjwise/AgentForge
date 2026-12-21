# ADR-0028 PostgreSQL ownership and migration history

Proposed, 2026-12-21.

Use pg and parameterized SQL. Keep plain numbered migrations, checksums, a transaction advisory lock and explicit status instead of implicit ORM synchronization. Review SQL and forward fixes as code. The trade-off is maintaining runner tests and row types ourselves. Separate owner, app and relay credentials. Force RLS and bind scope inside transactions. Creation is a platform operation selecting a new server-generated tenant. Use transaction-scoped locking for immediate duplicate detection. Store the outcome in the same transaction as the aggregate, event and audit so a crash cannot leave a committed aggregate without a response. This removes stale lease reclamation and the risk of stealing a live claim.
