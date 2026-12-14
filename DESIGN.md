---
name: DTT Knowledge Studio — Skill Manager
description: Current P6 visual system for the /skills operational surface.
colors:
  accent: "#086d68"
  accent-hover: "#075853"
  ink: "#172b41"
  background: "#f3f5f7"
  paper: "#fff"
  line: "#d4dce4"
  muted: "#4c6075"
  control-border: "#aab8c5"
  danger: "#9b2434"
  focus: "#16817b"
  notice-background: "#eaf0f4"
  notice-text: "#314c64"
  error-background: "#fff0f1"
  error-text: "#861f2d"
  error-border: "#e8afb6"
  button-hover: "#e7eef1"
  button-active: "#d5e5e7"
  disabled-background: "#edf1f4"
  disabled-text: "#586b7b"
  link-hover: "#064e4a"
  selection: "#c7e6e1"
  skeleton: "#e1e7ec"
  pending-text: "#5c6570"
  catalog-hover: "#edf5f4"
  badge-background: "#e9eef3"
  badge-text: "#36516d"
  badge-good-background: "#dff0e9"
  badge-good-text: "#12634d"
  badge-off-background: "#f0e9da"
  badge-off-text: "#765615"
  selected-background: "#deeeeb"
  selected-text: "#065e59"
  selected-border: "#40847f"
typography:
  body:
    fontFamily: '"Segoe UI", system-ui, sans-serif'
    fontSize: "16px"
  headline:
    fontSize: "1.75rem"
    fontWeight: 650
    lineHeight: 1.25
    letterSpacing: "-.02em"
  detail-title:
    fontSize: "1.5rem"
    lineHeight: 1.35
    letterSpacing: "-.015em"
  section-title:
    fontSize: "1.125rem"
    lineHeight: 1.4
  code:
    fontFamily: "Consolas, monospace"
    fontSize: ".8125rem"
rounded:
  badge: "4px"
  control: "6px"
  dialog: "12px"
components:
  button:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "9px 15px"
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "white"
    rounded: "{rounded.control}"
    padding: "9px 15px"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
  button-disabled:
    backgroundColor: "{colors.disabled-background}"
    textColor: "{colors.disabled-text}"
  badge:
    backgroundColor: "{colors.badge-background}"
    textColor: "{colors.badge-text}"
    rounded: "{rounded.badge}"
    padding: "2px 7px"
---

# Design System: Skill Manager /skills

## Overview

P7 keeps this visual system and adds a live status strip above the existing notice: trusted Founder verifier readiness, durable-state readiness, persistence generation/time, reconciliation and explicit audit-retirement metadata. It reuses the notice/error classes. The footer explains durable governance and ephemeral runtime cache; failed state fetches mark readiness UNVERIFIED. All authority and durability values remain backend projections.

Mode: **Operate**. This records the implemented P6 surface in `web/skills.html`, `web/skills.css`, and `web/skills.js`; it is scoped to `/skills`, not a replacement design system for other DTT products. The mobile-first operational tool uses white and slate work surfaces, navy text, restrained teal actions, native controls, compact summary counts, seven-consumer coverage, a filtered catalog, and candidate review/runtime/audit panels. No raster imagery ships in this UI.

This document records implementation, not Founder acceptance or new product authority. DTT authority remains: Founder Accepted / LOCKED decisions → DTT Product Specification → existing app design system → Impeccable → coding agent. Preserve accepted architecture, hierarchy, content, Vietnamese copy, flows, and functionality. Apply PRESERVE → AUDIT → DIAGNOSE → REPAIR → REFINE → QA; classify findings as BUG / MUST FIX, SHOULD FIX, OPTIONAL, or PROTECTED / FOUNDER ACCEPTED. Optional transformations and product-impacting alternatives require explicit Founder approval.

## Colors

The frontmatter retains actual CSS values. Teal identifies primary actions, links, active navigation, and ready coverage labels. Navy is the base foreground; muted slate supports metadata. White catalog rows and coverage cells sit on the slate page. Thin line-colored borders separate records and sections. Error notices use their dedicated pale-red fill, red text, and border; destructive buttons use danger text and border. Badges carry textual state as well as color. The green badge variant exists in CSS; its presence alone makes no claim about runtime state.

## Typography

All ordinary text and controls inherit Segoe UI, system-ui, sans-serif from a 16px root. No remote fonts are loaded. Code fields use Consolas, monospace at .8125rem. Paragraphs use 1.5 line-height and a 72ch maximum; footer text uses .8125rem, 1.5 line-height, and 80ch maximum.

Page h1 uses the headline token; h2 is 1.125rem / 1.4 and h3 is 1rem. Detail titles use the detail-title token. Catalog names use 1rem / 1.4 at weight 650; identity and cells use .875rem. Field lists use .9375rem / 1.5. Badges use .75rem / 1.5 at weight 650. Summary labels use .75rem at weight 600 and values 1.125rem at weight 650 with tabular numerals. Coverage names use .9375rem, readiness labels .6875rem / 1.5 at weight 600. Audit rows use .875rem / 1.5, details .8125rem, and tabular timestamps.

The document language is Vietnamese; technical identifiers and English status/name elements are marked `lang="en"` by the implementation. Preserve Vietnamese diacritics and copy. Wrap long identifiers and field values; English code can break anywhere.

## Layout

Header and main share a centered 1180px maximum width. Desktop header padding is 24px 24px 20px; main padding is 0 24px 32px. Navigation has a 24px gap and an 18px bottom margin. Summary uses five equal columns with 12px 18px gaps. Coverage uses seven equal bordered cells. Filters use four equal columns with 12px gaps. Catalog rows have three columns (`minmax(0,1fr)`, then two `minmax(175px,.6fr)`), 16px gaps, 16px 12px padding, and an 88px minimum height.

At **≤900px**, coverage becomes four columns; filters become two. Catalog becomes two columns, with the last metadata cell spanning the full row and wrapping. At **≤600px**, header padding becomes 20px 16px 16px; main becomes 0 16px 24px. Summary becomes compact two-column label/value rows, with 8px 16px gaps; labels are .6875rem and counts 1rem. Coverage stays four columns with 9px 7px cell padding. Catalog becomes one column with 10px gaps and 14px 10px padding; metadata wraps and uses .8125rem. Page h1 becomes 1.5rem, detail title 1.25rem. Field lists, compatibility lists, and audit rows become single-column. Dialog field lists retain an 80px label column alongside flexible values.

Detail field lists otherwise use a 100–160px label column plus flexible values and 10px 18px gaps. Compatibility uses two columns; audit uses a 180px time column plus content. Action groups wrap with 10px gaps. Detail tabs retain a horizontal row; mobile tab buttons reduce padding to 9px 8px and text to .8125rem.

## Elevation & Depth

The resting interface is flat: backgrounds and 1px borders express grouping without card shadows. Only the native confirmation dialog has a shadow (`0 12px 40px #172b4140`) and backdrop (`#172b416b`). Button and link background transitions are 150ms ease-out only when reduced motion is not requested.

## Shapes

Controls, notices, skeleton blocks, and coverage containers use 6px corners; badges use 4px; the dialog uses 12px. Catalog and audit records use straight divider lines. Buttons, text inputs, selects, navigation links, back links, and filter disclosure summaries have a 44px minimum interaction height. Checkbox geometry is 22px; its padded label has a 44px minimum height.

## Components

- **Buttons and fields:** buttons use a 1px control border and weight 600. Primary buttons use teal fill and matching border; destructive buttons use white fill with danger border/text. Disabled buttons use disabled tokens and a not-allowed cursor. Inputs/selects are full-width, white, padded 8px, with 1px borders. All keyboard focus uses a 3px focus-colored outline with 3px offset. The skip link becomes visible on focus.
- **Navigation:** Catalog / Nhật ký links use muted text at rest; `aria-current="page"` adds teal text and a 3px teal bottom border. Detail panel buttons use `aria-pressed`; selected buttons use selected background/text/border tokens. Hash navigation returns focus to the detail title or main content.
- **Catalog and filters:** native `details` disclosure switches its plus/minus indicator. Native selects filter consumer, lifecycle, risk, and readiness; each record is one linked row. Empty results show explanatory text and a clear-filters button. Summary and coverage are compact operational data, not promotional dashboard cards.
- **Status and loading:** notice is `role="status"`, error is `role="alert"`. Initial loading has three 84px skeleton blocks, 14px gaps, and is hidden from assistive technology. Failed refresh hides the workspace and exposes an error; gateway authentication reveals a password-token form. Busy actions disable controls. Successful action display follows backend state reload; failures remain explicit.
- **Review and audit:** detail exposes provenance, security/governance, runtime evidence, routing/compatibility, and history through separate panels. Audit timestamps use Vietnamese locale with Asia/Bangkok timezone. Empty history has text; record details wrap. Visual badges never grant Founder authority, activation, availability, or advertisement eligibility.
- **Confirmation:** approve, activate, and revoke open a native dialog with candidate/version/provenance/risk/permissions context. Width is `min(620px,calc(100% - 24px))`, maximum height `calc(100dvh - 32px)`, overflow scrolls, padding is 24px (20px mobile). Cancel receives initial focus. Confirm remains disabled until the explicit checkbox is checked; native cancel/close clears the pending action. Authority and stale-snapshot checks remain backend responsibilities.

## Do's and Don'ts

- **Do** preserve the operational hierarchy and native interaction patterns described here.
- **Do** retain real backend provenance/runtime/routing/audit values and explicit authority confirmations; distinguish local module evidence from full endpoint/workflow verification.
- **Do** verify material repairs at desktop, tablet, 360, 390, and 430px; verify overflow, navigation/touch, modal/overlay, relevant loading/error/empty states, Vietnamese rendering, and language separation before claiming a pass.
- **Don't** reinterpret this implementation record as Founder approval or permission to redesign protected decisions.
- **Don't** introduce marketing-dashboard treatment or replace compact mobile counts with large decorative cards.
- **Don't** ship QA screenshots as UI imagery. P6 review evidence is under `docs/evidence/p6`; screenshot blur limits fine desktop typography assessment. Verification claims belong in QA records and must have evidence.
