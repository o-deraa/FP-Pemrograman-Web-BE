# Implementation matrix — v0.3

| Capability | Implemented now? | Notes |
|---|---|---|
| Express server + health | YES (HTTP tested) | GET `/api/v1/health` returned 200 |
| Prisma connection to Neon | YES (direct + pooled target verified) | Approved P3 development project and branch |
| Prisma schema + config | YES (P3 migration applied on approved development branch) | `20261205_p3_initial`; migration status up to date |
| Neon Object Storage adapter/smoke | YES (source only) | P3 did not perform Object Storage operations |
| Fictional seed demo | YES (P3 executed twice) | 4 users, 5 categories, 8 locations, 12 attendants, 3 teams, 30 reports; no physical evidence |
| Read-only parking locations & attendants | YES (HTTP tested) | Paginated public SIMULASI data, no auth yet |
| JWT auth | YES (P4 backend) | Cookie-only 60m JWT (DEC-017), PostgreSQL session revocation, CSRF and role middleware; FE integration pending |
| Upload report images in UI | NO | Planned |
| Report CRUD/state machine/transactions | NO | Planned |
| Dashboard monitoring | NO | Planned |
| End-to-end test/evidence | NO | Planned |

`docs/openapi.yaml` remains target contract, not a claim that all endpoints exist.
