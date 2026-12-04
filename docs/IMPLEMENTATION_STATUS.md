# Implementation matrix — v0.3

| Capability | Implemented now? | Notes |
|---|---|---|
| Express server + health | YES (source) | Need local npm install/run |
| Prisma connection to Neon | YES (source) | Needs valid `DATABASE_URL` |
| Prisma schema + config | YES (source, schema not migrated yet) | Needs generate/migration |
| Neon Object Storage adapter/smoke | YES (source) | Needs S3 credential + private bucket; `neon:smoke` verifies network |
| Fictional seed demo | YES (source) | Explicit opt-in and DB migration first |
| Read-only parking locations & attendants | YES (source) | Sample endpoints, no auth yet |
| JWT auth | NO | Planned |
| Upload report images in UI | NO | Planned |
| Report CRUD/state machine/transactions | NO | Planned |
| Dashboard monitoring | NO | Planned |
| End-to-end test/evidence | NO | Planned |

`docs/openapi.yaml` remains target contract, not a claim that all endpoints exist.
