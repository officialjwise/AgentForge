# Google Cloud x86-64 validation: minimum infrastructure proposal

| Field | Value |
| --- | --- |
| Status | **Proposal only.** Accepted in principle (DEC-1D-37). Nothing is provisioned, no paid service is activated, no billing setting is changed and no credit is consumed (DEC-1D-30, DEC-1D-43). Use needs Daniel's separate authorization naming account, region, scope, duration, spending limit and teardown (DEC-1D-14) |
| Serves | [Phase 1D-P plan](../planning/phase-1d-p-plan.md) slice 1D-P.7; methodology section 9 and amendment A-12 |
| Prices | Retrieved from Google's official pricing and documentation pages on 2026-12-17; the pages carry no "as of" date. On-demand USD, Linux, without sustained-use or committed-use discounts. Prices change; they are re-checked before any authorization |
| Revision | 2026-12-17: refreshed cost breakdown (section 4) for DEC-1D-37, covering logging, monitoring, evidence storage, CPU platform and the free trial |

## 1. What the environment is for

x86-64 Linux validation of the same commit, harness and workloads as the ARM64 lab:

- live eBPF load, attach, events and detach on an x86-64 kernel;
- the 1D-P.3 capacity grid;
- the 1D-P.6 subset (sustained, outage, restart).

Results are a separate environment, never pooled with ARM64 (methodology section 9). The ARM64 VirtualBox lab stays.

## 2. Proposed minimum

| Item | Proposal | Reason |
| --- | --- | --- |
| Project | One dedicated project for validation only, nothing else in it | Teardown is a project shutdown; no shared resources |
| Region and zone | `us-central1`, one zone (a, b, c or f) chosen at authorization | The cheapest of the regions checked. N2D and C3 are both listed in all four zones, but the list names machine series, not machine types: the exact type is confirmed when the VM is created |
| Machine | **One** `n2d-standard-4` (4 vCPU, 16 GiB). Alternative: `c3-standard-4` (4 vCPU, 16 GiB). One family for every trial | Each family has a single CPU platform: N2D only AMD EPYC Milan (7B13), C3 only Intel Sapphire Rapids (8481C). A minimum-platform setting is therefore not needed. `e2` (Broadwell or Milan, and not selectable) and `n2` (Cascade Lake or Ice Lake) vary from VM to VM. Each run records `lscpu` (A-12) |
| Provisioning model | On-demand, not Spot | A Spot VM can be preempted at any time, which invalidates trials. Whether the trial credit applies to Spot is not confirmed |
| Image | Ubuntu 24.04 LTS amd64 (`ubuntu-2404-lts-amd64`, project `ubuntu-os-cloud`), licence "Free" | The same distribution as the lab. Its kernel is the rolling `linux-gcp` HWE kernel. The version and BTF are **not confirmed**; they are checked on first boot with `scripts/verify-ebpf-env.sh` (read-only) |
| Disk | 50 GB `pd-balanced` boot disk, deleted with the VM | Build, vcpkg cache and evidence fit. Its throughput limits affect spool fsync results, so they are recorded (A-12) |
| Network | Ephemeral external IPv4 for outbound (package mirrors, Git). Inbound SSH only from Google's IAP range `35.235.240.0/20`, through IAP TCP forwarding | No open SSH port to the internet; no Cloud NAT charge |
| Receiver placement | Co-located on the same VM, as in the lab | Comparable with the lab. A second VM for a separate receiver is a later, separately approved option |
| Credentials | None stored on the VM. The repository is cloned anonymously while it is public; if it is private again, a short-lived read-only credential is needed, approved separately | No secrets in a cloud VM |
| Privileged steps | Daniel runs each privileged loader command himself, as in the lab. On a cloud VM the login user has `sudo`; the rule that Claude does not run privileged commands still applies | Same authority model as the lab |
| Monitoring and logging | No Ops Agent, no custom metrics, no VPC Flow Logs, no Firewall Rules Logging, no Cloud NAT logs | Keeps Cloud Logging and Cloud Monitoring at no charge (section 4.6) |
| Evidence storage | No Cloud Storage bucket. Evidence is copied from the VM to the Mac through IAP and verified by its digests, as in the lab | No extra resource to tear down (section 4.7) |

## 3. Expected runtime

| Session | Content | VM hours (estimate) |
| --- | --- | --- |
| S1 | Bring-up: environment record (kernel, BTF digest, CPU platform), toolchain install (approved package list), Release and Debug builds, unprivileged tests | 2 |
| S2 | 1D-P.1 and 1D-P.3 grids, interleaved repetitions | 6 to 8 |
| S3 | 1D-P.6 subset, including one long-duration run | 3 to 4 |
| Total | | about 11 to 14 |

The VM is deleted after each session. A rebuild from the pinned commit is cheaper than keeping a disk for weeks.

## 4. Cost breakdown (refreshed for DEC-1D-37)

All rates are for `us-central1`, retrieved 2026-12-17.

### 4.1 Machine family and CPU platform

| Machine | Platform | Rate | 14 h |
| --- | --- | --- | --- |
| `n2d-standard-4` (proposed) | AMD EPYC Milan (7B13) only | $0.16898/h | $2.37 |
| `c3-standard-4` (alternative) | Intel Sapphire Rapids (8481C) only | $0.20161/h | $2.82 |

For comparison only (not proposed): `e2-standard-4` $0.13402/h (platform varies), `n2-standard-4` $0.19424/h (platform varies). Sources:

- <https://cloud.google.com/products/compute/pricing/general-purpose>
- <https://docs.cloud.google.com/compute/docs/cpu-platforms>
- <https://docs.cloud.google.com/compute/docs/instances/specify-min-cpu-platform>

### 4.2 Region and zone

- `us-central1` was the cheapest of the three regions checked: `europe-west1` costs $0.18589/h and `europe-west4` $0.18604/h for `n2d-standard-4`.
- One zone only. Traffic between zones costs $0.01/GiB and is avoided by keeping the VM and its receiver together.
- Source: <https://docs.cloud.google.com/compute/docs/regions-zones>.

### 4.3 VM runtime

- **Planned.** 11 to 14 VM hours over three sessions (section 3).
- **A forgotten VM.** Each session's VM has a runtime limit of 5 h and deletes itself (section 5.3). So an unattended VM costs at most 5 h more: $0.84 (`n2d`) or $1.01 (`c3`).
- **A stopped VM.** Its compute charges end, but its disks, snapshots and external addresses keep billing. Sessions therefore end by deleting the VM, never only stopping it. Source: <https://docs.cloud.google.com/compute/docs/instances/stop-start-instance>.

### 4.4 Persistent storage

| Item | Rate | Planned | Worst case |
| --- | --- | --- | --- |
| 50 GB `pd-balanced`, deleted with the VM | $0.10 per GB-month ($0.000136986 per GiB-hour, billed per second) | 14 h: $0.10 | Kept 30 days by mistake: $5.00 |
| Snapshots | $0.05 per GB-month | None planned | Not used |

**Auto-delete.** A boot disk is deleted with its VM by default ("Enabled by default, use `--no-boot-disk-auto-delete` to disable"). The flag is still set explicitly at creation.

Sources:

- <https://cloud.google.com/compute/disks-image-pricing>
- <https://docs.cloud.google.com/sdk/gcloud/reference/compute/instances/create>

### 4.5 Network

| Item | Rate | Planned |
| --- | --- | --- |
| Ingress (packages, Git clone) | Free | $0 |
| Internet egress (Premium Tier) | First 1 GiB a month free, then $0.12/GiB | Evidence copies of a few hundred MB: $0 |
| Ephemeral external IPv4, in use | $0.005/h | 14 h: $0.07 |
| Static external IPv4 | $0.01/h when unattached | Not used |
| Firewall rules, including the IAP rule | Free | $0 |
| IAP TCP forwarding | Google states that IAP for Google Cloud resources is at no charge; TCP forwarding is not named. **Likely free, not confirmed** | $0 expected |
| Cloud NAT | Charged | Not used |

Sources:

- <https://cloud.google.com/vpc/network-pricing>
- <https://cloud.google.com/vpc/pricing>
- <https://cloud.google.com/firewall/pricing>
- <https://cloud.google.com/iap/pricing>

### 4.6 Cloud Logging and Cloud Monitoring

**Cloud Logging.**

- **Rates.**
  - Ingestion costs $0.50/GiB after the first 50 GiB per project per month, which are free. The free amount includes 30 days of storage.
  - Retention costs nothing for the default period. Logs kept longer cost $0.01/GiB-month.
  - The `_Required` bucket (admin activity audit logs, 400 days) has no charge.
- **Keeping it at zero.**
  - No Ops Agent is installed.
  - VPC Flow Logs, Firewall Rules Logging and Cloud NAT logs stay off. These "vended" network logs cost $0.25/GiB.
- **Not confirmed.** Which Compute Engine platform logs reach the `_Default` bucket without an agent. The volume is read in the Logs Explorer during S1 and recorded; it is expected far below 50 GiB.

**Cloud Monitoring.**

- **Free.** Compute Engine system metrics, collected without an agent, are non-chargeable.
- **Charged.** Agent metrics, custom metrics and `workload.googleapis.com` metrics cost $0.258/MiB after 150 MiB per billing account per month. None is used.

Sources:

- <https://cloud.google.com/stackdriver/pricing>
- <https://docs.cloud.google.com/logging/docs/routing/overview>

**Expected: $0 for both.**

### 4.7 Artifact and evidence storage

**Proposed: no bucket.**

- Evidence goes from the VM straight to the Mac through IAP, then is verified against its digests.
- It counts as internet egress, within the free 1 GiB a month or at $0.12/GiB.
- Build outputs are not stored: they are rebuilt from the pinned commit.

**For comparison, a bucket (not proposed).**

- **Rates.** Standard storage in `us-central1` costs $0.02/GiB-month. Operations cost $0.005 per 1,000 for class A and $0.0004 per 1,000 for class B.
- **Always Free.** 5 GB-months, aggregated across `us-west1`, `us-central1` and `us-east1`.
- **Cost.** About $0.20 a month for 10 GB before the free amount.
- **Drawbacks.** It adds a resource that keeps billing after the VM is gone, and bucket egress on download. Its one advantage is durability if the VM is deleted before the copy; the teardown order (section 6) removes that need.

Source: <https://cloud.google.com/storage/pricing>.

### 4.8 Shutdown and teardown controls

Each control and the cost it bounds:

| Control | What it bounds |
| --- | --- |
| `--max-run-duration=5h` with `--instance-termination-action=DELETE` | A forgotten VM: at most 5 h ($0.84 to $1.01) |
| Boot disk auto-delete, on by default and set explicitly | A disk left behind: $5.00 a month if missed |
| Session end listing of instances, disks, snapshots, images and addresses | Any resource that keeps billing after the VM |
| Project shutdown after 1D-P.7 | Everything in the project |

The steps are in sections 5 and 6.

### 4.9 Free-trial eligibility and the remaining credit

- **The trial.** $300 to spend within 90 days of sign-up. Upgrading does not extend the credit.
- **Eligibility.** The trial excludes GPUs on VMs, Windows Server images, quota increases, Marketplace, VMware Engine, crypto mining and Gemini/Vertex. N2D and C3 are not excluded.
- **The remaining credit and its expiry are not known to me.** Daniel reads them in his own Billing console, on the Payment overview or Credits page, before any authorization. The Billing documentation says that trial accounts show the remaining credit and days.
- **The CPU quota.** New projects may have a global "CPUs (All Regions)" quota, and a trial account cannot raise any quota.
  - The value is not documented; the earlier "8 vCPU" figure is **not confirmed**.
  - Daniel reads it on the Quotas page. If it is below 4, the plan cannot run on the trial.

Sources:

- <https://docs.cloud.google.com/free/docs/free-cloud-features>
- <https://docs.cloud.google.com/compute/quotas>
- <https://docs.cloud.google.com/billing/docs/how-to/billing-cycle>

### 4.10 Totals

| Case | `n2d-standard-4` | `c3-standard-4` |
| --- | --- | --- |
| Expected: 14 h, disk deleted with the VM, one ephemeral address, no logging, monitoring or bucket charges | $2.37 + $0.10 + $0.07 = **$2.54** | $2.82 + $0.10 + $0.07 = **$2.99** |
| Worst case: as expected, plus one forgotten VM until its 5 h limit, a disk kept 30 days by mistake, and 1 GiB of extra egress | $2.54 + $0.90 + $5.00 + $0.12 = **$8.56** | $2.99 + $1.07 + $5.00 + $0.12 = **$9.18** |

Notes on the worst case:

- The forgotten-VM amount includes its address and its disk for those hours.
- An Ops Agent or network logs installed by mistake would add $0.50/GiB of logs after 50 GiB; this plan installs neither.

**The whole plan stays under $10 in the worst case.** That is about 3% of the $300 trial credit, if the credit is still intact.

## 5. Budget safeguards

**Google Cloud budgets alert; they do not cap** Compute Engine spend, and their cost data arrives late. Spend-cap budgets exist only for a few services, and Compute Engine is not one of them. The safeguards are therefore layered, and none of them is presented as a cap.

1. **Trial limits.**
   - When the $300 or the 90 days run out, the billing account closes and resources stop.
   - Trial resources are deleted after a 30-day grace period.
   - Charges beyond the credit start only after a **manual** upgrade. That is Daniel's decision alone and is not part of this proposal.

   Source: <https://docs.cloud.google.com/free/docs/free-cloud-features>.
2. **A budget alert at $25** on the project, at 50%, 90% and 100%, e-mailed to Daniel.
   - It notifies; it does not stop or limit spending.
   - Its data can lag by hours, so it may arrive after the amount was reached.

   Sources: <https://docs.cloud.google.com/billing/docs/how-to/budgets> and <https://docs.cloud.google.com/billing/docs/how-to/budgets-spend-caps>.
3. **A runtime limit on every VM.** `--max-run-duration` per session (5 h) with `--instance-termination-action=DELETE`, so a forgotten VM deletes itself. Termination can be up to 30 s late. Source: <https://docs.cloud.google.com/compute/docs/instances/limit-vm-runtime>.
4. **A quota override,** if Compute Engine allows lowering the project's regional CPU quota to 4 vCPUs. That is not confirmed (quota overrides are not available for every service); it is checked in the console first. Source: <https://docs.cloud.google.com/docs/quotas/view-manage>.
5. **Automatic billing disable** (budget to Pub/Sub to a function) is **not** proposed.
   - Google documents that it does not guarantee staying under budget and can delete resources irretrievably.
   - It adds services.

   Source: <https://docs.cloud.google.com/billing/docs/how-to/disable-billing-with-notifications>.
6. **A session log.** Every session starts and ends with a listing of instances, disks, snapshots, images and addresses in the project, and the listing goes into the evidence.

## 6. Teardown

**After each session:**

1. Copy the evidence off the VM and verify its digests.
2. Delete the VM. Confirm that no disk, snapshot, image or static address remains; each of these keeps billing after the VM is gone.
3. Record the empty listing.

**At the end of 1D-P.7:**

1. Disable billing on the project.
2. Shut the project down. This stops all billing and resource usage. A 30-day recovery window follows, then permanent deletion, and a restored project does not re-enable billing by itself. Source: <https://docs.cloud.google.com/resource-manager/docs/delete-restore-projects>.

## 7. To confirm before authorization

**Read by Daniel in his own console** (reading changes nothing):

- the remaining trial credit and its expiry date;
- the project's "CPUs (All Regions)" and `us-central1` CPU quotas.

**Checked on first boot,** before any privileged step:

- the kernel version and BTF of the current Ubuntu 24.04 image;
- the CPU platform, with `lscpu`.

**Checked during S1:**

- the Cloud Logging volume without an agent.

**Still open from the documentation:**

- whether the regional CPU quota can be lowered;
- whether IAP TCP forwarding is free.

## 8. The authorization requested later

When 1D-P.7 is due, Daniel's authorization names:

- the billing account (the free-trial account) and the project name;
- the region and zone;
- the machine type;
- the sessions and their maximum durations;
- the spending limit: the most Daniel allows the plan to spend (proposed: $25). Google Cloud does not enforce it. It is kept by the controls of sections 4.8 and 5, and the budget alert at that amount only notifies;
- the teardown steps of section 6;
- the approved package list for the VM.

Until then, this document is the only Google Cloud artefact.
