# Voice, Tone & Microcopy

**Source of truth:** `docs/superpowers/specs/2026-12-24-ui-copy-humanization-design.md`, `frontend/src/pages/`

Family Finance speaks in **crisp, utilitarian Indian fintech English** — direct, trustworthy, and scannable without chatty narration.

---

## 1. Terminology Standards

Preserve standard Indian household finance terms:
- `₹`, `FY` (`FY 2026–27`), `80C`, `80D`, `24(b)`, `80E`, `80G`, `80CCD(1B)`, `HRA`, `EMI`, `SIP`, `FD`, `RD`, `XIRR`, `ITR-2`, `PAN`, `IFSC`, `UPI`, `NEFT`.
- Prefer standard finance headings over folksy paraphrases:
  - `Assets` / `Liabilities` (not *"What you own"* / *"What you owe"*)
  - `Physical assets` (not *"Everything you own outside the bank"*)
  - `Role permissions` (not *"Who can do what"*)
- Avoid filler openers (*"Just looking?"*, *"Nothing is here yet."*, *"We work out..."*).

---

## 2. Punctuation Rules

| Rule | Do | Don't |
|---|---|---|
| **No em-dashes (`—`) in prose, labels, options, or toasts** | `Section 80C (investments & insurance)` · `Old regime (with deductions)` · `Select…` · `Deleted 3 of 5 (2 failed)` | `80C — investments & insurance` · `— Select —` · `Deleted 3/5 — 2 failed` |
| **Reserve `—` strictly for empty data cells** | Table cell or KPI tile with no value: `—` | Using `—` inside sentences |
| **Middle dot (`·`) for compact metadata pairs only** | `FY 2026–27 · HDFC Bank` · `2 active · ₹79,131/mo` | Chaining full sentences with dots |
| **En-dash (`–`) for ranges** | `FY 2026–27`, `Apr–Jun`, `Showing 1–20 of 156` | `FY 2026-27` in display headings |
| **No colon-stitched mini essays** | One short factual sentence or omit helper text | *"Value drops each year: update it at renewal"* |

---

## 3. Component Copy Patterns

- **Page & Card Subtitles:** Omit when the title is self-explanatory. Keep required subtitles concise (factual count, date, or scope: `"9 accounts across 3 family members"`, `"January 2027 · 30 days left"`).
- **Empty States:** Short factual title (`"No loans added yet"`, `"Nothing due soon"`) + at most one plain action sentence (`"Add home, car, or personal loans to track EMIs, outstanding balance, and prepayment savings."`).
- **Errors:** State what failed plainly and offer a Retry button (`"Unable to load net worth."`, `"Could not load budgets."`). Never show `₹0` or empty-state copy when a fetch failed.
- **Toasts:** Short past-tense confirmation (`"Transaction updated"`, `"Budget saved"`) or specific actionable error (`"Advance tax payment not saved"` + `"Nothing was recorded. Check the amount and try again."`).
- **Destructive Confirmations:** Name the specific record and its exact side effects (e.g., `DeleteHoldingDialog`: `"3 linked transactions will count as spending or income again. The transactions themselves are kept."`).
