# ADR-0029 Private TypeScript SDK

Proposed, 2026-12-21.

Generate paths and components with openapi-typescript and bind them to openapi-fetch. This avoids maintaining handwritten request models or requiring a Java toolchain. Drift checks regenerate from the reviewed schema source. Consumers supply their own transport and origin, keeping staff sessions separate from customer sessions. No public package release. See the Phase 3A API notes for pins and licenses.
