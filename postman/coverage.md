# What the Postman collections cover

Written by `pnpm postman:build`. It compares the published contracts with the collections. `pnpm postman:test` compares both with the routes that the running programs register, and reports which requests really ran.

| Contract | Operations | In the reference | Missing | Twice | Not in the contract | Other uses of an operation | Workflow steps |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Customer API | 112 | 112 | 0 | 0 | 0 | 14 | 273 |
| Administration API | 74 | 74 | 0 | 0 | 0 | 11 | 198 |
| Support access | 5 | 5 | 0 | 0 | 0 | 0 | 12 |

Together 191 of 191 operations. They have 188 different combinations of method and path, because each program has health checks of its own.

## AgentForge customer API

| Folder | Operations | Other uses |
| --- | --- | --- |
| Health and readiness | 3 | 0 |
| Authentication and identity | 4 | 2 |
| Registration and verification | 0 | 1 |
| Password recovery | 0 | 2 |
| Sessions | 5 | 0 |
| MFA and step-up | 0 | 4 |
| User profiles | 2 | 2 |
| Organizations | 6 | 0 |
| Tenants | 3 | 0 |
| Memberships | 4 | 0 |
| Roles and permissions | 3 | 0 |
| Invitations | 9 | 0 |
| Teams | 8 | 0 |
| Projects | 8 | 0 |
| Project environments | 4 | 0 |
| Service identities | 6 | 0 |
| Steps and approvals | 7 | 0 |
| Settings | 3 | 0 |
| Entitlements | 1 | 0 |
| Support access | 4 | 1 |
| Notices | 1 | 0 |
| Audit trail | 2 | 1 |
| Cases | 10 | 0 |
| Evidence metadata | 4 | 0 |
| Evidence verification | 3 | 0 |
| Custody and access records | 1 | 1 |
| Evidence export requests and approvals | 6 | 0 |
| Historical cases | 5 | 0 |

| Workflow | Steps |
| --- | --- |
| 1. Register and confirm the address | 6 |
| 2. Sign in and manage sessions | 17 |
| 3. Second factor and step-up | 8 |
| 4. Create an organization | 19 |
| 5. Invite people and manage members | 39 |
| 6. Teams, projects and environments | 28 |
| 7. Evidence in a personal workspace | 11 |
| 8. Evidence in a managed organization | 16 |
| 9. Cases and their scope | 15 |
| 10. Read and verify evidence | 19 |
| 11. Ask for an export and approve it | 11 |
| 12. Settings and the audit trail | 7 |
| 13. Service identities | 12 |
| 14. Turn a personal workspace into an organization | 25 |
| 15. Tenants for the platform's services | 5 |
| 16. Let support look, and stop it | 11 |
| 17. Ask for a step and let somebody agree | 18 |
| 18. Take access away and sign out | 10 |

Requests that do not go to an API of AgentForge: 5.18 The letter in the local inbox; 5.19 Open it; 13.3 The program gets a token; 13.9 The former secret has stopped working.

## AgentForge staff API

| Folder | Operations | Other uses |
| --- | --- | --- |
| Health and readiness | 3 | 0 |
| Staff authentication | 5 | 2 |
| Your staff account | 5 | 0 |
| Staff administration | 9 | 1 |
| Platform approvals | 5 | 2 |
| Reviews | 3 | 0 |
| Organization administration | 5 | 0 |
| Customer accounts | 6 | 0 |
| Data requests | 2 | 0 |
| Configuration | 7 | 2 |
| Notices and maintenance | 3 | 1 |
| Administrative audit | 8 | 2 |
| Delegated access | 5 | 0 |
| What support can read | 5 | 0 |
| Break-glass operations | 1 | 1 |
| Administrative overview | 4 | 0 |
| Bootstrap and recovery | 3 | 0 |

| Workflow | Steps |
| --- | --- |
| 1. Sign in to the console and sign out | 11 |
| 2. Prove the second factor again | 9 |
| 3. What each role can see | 12 |
| 4. Appoint a member of staff | 30 |
| 5. Ask, decide and take back | 14 |
| 6. Change the configuration | 23 |
| 7. Close an organization and open it again | 13 |
| 8. Protect a customer's account | 19 |
| 9. Look at a customer's content with their agreement | 20 |
| 10. Emergency access | 11 |
| 11. Tell customers something, and pause their changes | 10 |
| 12. Read, check and export the audit trail | 12 |
| 13. Record what a customer asks about their data | 7 |
| 14. What runs, and what protects | 10 |
| 15. Your own sessions and authenticators | 9 |

Requests that do not go to an API of AgentForge: none.
