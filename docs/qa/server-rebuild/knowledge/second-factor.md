# Second factor: behaviour rules (started, not complete)

_What the platform does for the second sign-in step, as far as product decisions of December 2026 needed it written down. This file holds only the four rules that have an open question or a decision. It is **not** a full extraction: the complete rule set of the second factor lives in the test plan, `server-api/src/functional-api/second-factor/second-factor-test-plan.md`, and in its decisions D1 to D47. A full extraction in the layout of the other knowledge files is still to be done._

_Open questions per owner: Security Lead 3 · Product Lead 0. By state: 3 open · 1 decided. Proof of the 4 rules: each has an API case in `server-api/src/functional-api/second-factor/`, switched off while the new server differs._

**How to read it**

- **Rule** is one or two plain sentences. The exact behaviour, with codes and limits, is in the test plan under the decision named in **Decided by**.
- A marker in bold at the end of a rule points at section 3: **(open: Q39)** means a question on this rule is still open.
- The Q ids are those of the review list "New-server differences that have no issue yet" (December 2026).

## 1. Rules

| ID | Rule | Why: business | Why: product | Why: technical | Decided by |
|---|---|---|---|---|---|
| 2FA-01 | The limit on wrong second-step codes counts per address and holds across a new password sign-in. More than 20 sign-in submissions from one address inside 120 seconds, the password step and the code step counted together, are refused, whatever the sign-ins in between. **(open: Q39)** | Whoever knows a password must not get a fresh batch of guesses at the second step with every sign-in. | — | The limit is enforced in front of the identity service and cannot be cleared from the caller's side. | Second-factor decisions D28, D34, D36 |
| 2FA-02 | A session cannot change its account's e-mail address through the identity service's profile settings; that route is switched off. **(open: Q40)** | The recovery address is the way back in after a support reset, so a session must not be able to re-point it to an unverified address. | — | — | Second-factor decision D47 |
| 2FA-03 | When Platform Support resets a member's second factor, and when a member signs out, the member's open live connections are closed and deliver nothing more. **(open: Q41)** | A reset is made when an account may be compromised; nothing may keep flowing to the old session. | — | A live connection whose session record is gone is closed with code 4401. | Second-factor decisions D37, R11; US2-AS5 |
| 2FA-04 | The audit records of a second-factor reset name the platform role the reset was made under: Platform Support or Platform Users Admin. | An audit trail must show under which authority a reset was made. | — | — | Second-factor decision D6; Product, 2026-12-15 (was Q42) |

## 2. Rights

| Action | Who |
|---|---|
| Reset a member's second factor | Platform Support, Platform Users Admin |
| Read the audit records of a reset | Platform Audit Reader |

## 3. Open questions

### Security Lead

[Security Lead](https://github.com/alkem-io/organisation/blob/develop/vault/Model/Alkemio/Sub-circles/Delivery/Roles/Security%20Lead.md) · Delivery (Valentin) · 3 to answer

**To answer**

| ID | Area | Type | Question | Owner | Proposed answer | State |
|---|---|---|---|---|---|---|
| Q39 | Second step | new server | On the new server the limit on wrong second-step codes per address starts again after every successful password sign-in. A bug to file, or acceptable? Last seen 2026-12-14; the case locks the runner's address when it passes, so it runs last and alone. | Security Lead | A bug: rule 2FA-01 stands. | open, asked 2026-12-15 |
| Q40 | Account address | new server | On the new server a session signed in with a password alone can change the account's e-mail address through the profile settings; the recovery address moves with it, unverified. A bug to file, or acceptable? Seen 2026-12-15. | Security Lead | A bug: rule 2FA-02 stands. | open, asked 2026-12-15 |
| Q41 | Live connections | new server | On the new server a live connection that is open when Platform Support resets a member's second factor, or when the member signs out, stays open and keeps delivering. A bug to file, or acceptable? Seen 2026-12-15. | Security Lead | A bug: rule 2FA-03 stands. | open, asked 2026-12-15 |

### Decided

| Was | Decision | Decided by | Now |
|---|---|---|---|
| Q42 | The audit records of a second-factor reset name the platform role the reset was made under. Filed. | Product, 2026-12-15 | 2FA-04; alkem-io/server-go#235 |

## Appendix

_The exact behaviour per rule, with the steps and the answers seen, is in the API cases:_

| Rule | Case |
|---|---|
| 2FA-01 | `second-factor/factors-totp.it-spec.ts` › "D28 D34 D36 the per-address bound survives a re-login and forged address headers" |
| 2FA-02 | `second-factor/reset-compromise.it-spec.ts` › "D47 the settings profile method is refused and the identity's addresses are unchanged" |
| 2FA-03 | `second-factor/reset.it-spec.ts` › "US2-AS5 an open subscription of the reset member delivers nothing more and closes with 4401"; "D37 a subscription whose session record is gone is closed with 4401 and delivers nothing" |
| 2FA-04 | `second-factor/reset.it-spec.ts` › "US2-AS5 D6 both rows of a reset name the role it was made under" |
