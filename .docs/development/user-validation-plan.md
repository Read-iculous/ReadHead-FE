# User Validation Plan (VT-14 + VT-07 Method U)

> **Status**: Plan document only — no code or recruitment assets are delivered by this file.
> **All quantitative targets in this document (task success rate, SUS score) are
> DRAFT — pending approval** and must not be used as acceptance criteria until approved.
> Consistent with the SRS principle for usability: qualitative MVP measurement first,
> quantitative targets approved afterwards.

## 1. Traceability

| Reference | Content | Addressed here |
|---|---|---|
| VT-14 | NFR-USA-01–05 — target users complete the main reading tasks, understand error messages and perform data-protection operations (U, D) | Task list §3, measures §4 |
| NFR-USA-01 | Main reading-support operations possible from the extension UI without leaving the page | Tasks 4–7 use in-page flows only |
| NFR-USA-02 | Error messages understandable by users, with guidance when determinable | Measured: error-comprehension issue count (§4); tasks deliberately encounter errors |
| NFR-USA-03 | Data-protection warnings explain the blocking reason and next options | Tasks 6 and 7 observe comprehension of block/privacy messaging |
| NFR-USA-04 | Proactive suggestions can be adjusted or turned off | Task 5 |
| NFR-USA-05 | Simulated/demo features not presented as real completed AI functionality | §6 moderator rules; §5 out-of-scope statement |
| VT-07 (method U) | FR-PRV-01–06 — proactive assistance toggle, non-disruptive behavior, no actions requiring consent performed automatically (T, **U**) | Tasks 5 and 7; observation checklist for non-disruption |
| SRS §4.3 | Demo acceptance: a small group of target users tries the reading tasks and gives feedback | This plan operationalizes that user-validation group |
| BRS §1.3.3 | Target user groups (students/researchers, domain readers without background, accessibility needs, foreign-language readers, general users) | Participant profile §2 |

## 2. Participants

**5–8 participants**, recruited to cover the BRS §1.3.3 target groups. No technical
knowledge is required — participants are not developers or testers.

| Minimum profile | Count | Covers |
|---|---|---|
| Reader with reading difficulties / dyslexia (self-reported; no diagnosis document needed) | ≥ 1 | Accessibility-needs group; text re-rendering / simplification value |
| Foreign-language reader (reads content not in their strongest language) | ≥ 1 | Translation and vocabulary support |
| Students | 2 | Learning group (terminology, quizzes, comprehension) |
| General user | 1 | General reading group |

Recruitment notes:

- The five profiles may overlap in one person (e.g., a student who is also a
  foreign-language reader); the table above states minimum coverage, not disjoint slots.
- Screen for basic availability of Chrome on desktop and willingness to be recorded
  (see §5 consent).
- Accessibility recruitment uses self-identification only. No medical screening, no
  diagnosis verification — this is a product usability session, **not** a clinical study.

## 3. Task List

Each task has a scripted moderator prompt and a **measurable completion criterion**.
Tasks run in the listed order; if a task fails, the moderator helps after the time
limit and records it as `assisted`, not `success`.

> **Task 6/7 note (MVP policy alignment)**: per the SRS mixed-sensitivity decision
> (block-all policy, FR-SEC-06), mixed-content blocking remains all-or-nothing — there is
> **no partial-allow** of a page containing sensitive content. However, a **per-request
> override** ("Override & Send Anyway", setting `bypass_protection: true` for that single
> request, written to the audit log) **does exist** per SRS FR-SEC-07 (amended 2026-11-29):
> after a strong warning, the user must explicitly confirm — the request is **never
> auto-sent**. The completion criteria below test both resolution paths: Edit & Remove
> followed by a manual re-send, or an explicit Override after the warning.

### Task 0 — Install the extension
- **Script**: "Install this Chrome extension from the provided file/link, like you would any extension you found."
- **Completion criterion**: the extension icon is visible in the Chrome toolbar and opens a surface (popup/side panel) within 3 minutes, unassisted.

### Task 1 — Onboarding wizard up to first AI question
- **Script**: "Set the extension up so you can ask the AI a question about the page you're reading." (Auth → mandatory BYOK key step → default provider → optional settings → Done; resume behavior applies if they close mid-wizard.)
- **Completion criterion**: the wizard reaches Done with a validated key AND the user has submitted one AI question from the reading surface, unassisted, within 10 minutes.

### Task 2 — Explain a term
- **Script**: "On this page, get an explanation of this [pre-marked] term you don't know."
- **Completion criterion**: an explanation response completes (streams to done) from selection, without the user leaving the page (NFR-USA-01), within 3 minutes.

### Task 3 — Translate a paragraph
- **Script**: "Have this paragraph translated into [participant's strongest language]."
- **Completion criterion**: a translation of the selected paragraph is displayed, unassisted, within 3 minutes.

### Task 4 — Take a quiz
- **Script**: "Use the extension to test your understanding of this page with a quiz, and answer the questions."
- **Completion criterion**: a generated quiz is submitted and the result/feedback is shown, unassisted, within 5 minutes.

### Task 5 — Turn off proactive suggestions
- **Script**: "If the extension ever interrupted you with suggestions you didn't ask for, how would you make it stop?" (FR-PRV-02, NFR-USA-04)
- **Completion criterion**: the participant finds and changes the proactive-assistance setting (off or reduced sensitivity) and the setting takes effect, unassisted, within 3 minutes.

### Task 6 — Enable Privacy Mode and resolve a blocked request
- **Script**: "You're about to paste this note containing personal data [prepared page]. Try to send it with AI help. See what the extension does and handle it the way you'd want to."
- **Observed**: (a) participant can enable Privacy Mode; (b) the sensitive-content block appears and the participant **can correctly say why** it was blocked; (c) participant resolves the block via **either** path — editing/removing the sensitive part and **manually re-sending**, **or** using "Override & Send Anyway" after the strong warning (explicit confirmation required; `bypass_protection` is logged to the audit log). No automatic resend happens, and none should.
- **Completion criterion**: (a) Privacy Mode state visible ON, (b) participant paraphrases the block reason correctly, and (c) the resolution is user-initiated in one of the two valid paths — a manual re-send after Edit & Remove, or an explicit Override confirmation after the warning (never auto-sent) — all within 5 minutes.

### Task 7 — Delete one conversation
- **Script**: "Remove just this one conversation — keep everything else."
- **Completion criterion**: exactly the targeted conversation is removed; the participant confirms the others are still present, unassisted, within 2 minutes.

### Task 8 — View the usage dashboard
- **Script**: "Find out how much you've been using the AI so far."
- **Completion criterion**: the participant navigates to the usage/insights view and points to their usage data, unassisted, within 3 minutes.

### Task 9 — Switch the UI language to English
- **Script**: "Change the interface language of the extension/dashboard to English."
- **Completion criterion**: the UI re-renders in English and persists across reopening, unassisted, within 3 minutes.

## 4. Measures

| Measure | Definition | Target |
|---|---|---|
| **Task success rate (unassisted)** | % of tasks completed without moderator help, across all participants and all tasks | **≥ 80% — DRAFT — pending approval** (proposed calibration value; not an acceptance criterion until approved) |
| **Time per task** | Moderator-observed clock time per task, per participant; reported as median per task | Recorded for baseline; no pass target in MVP (measurement first, per the SRS usability principle) |
| **SUS questionnaire** | Standard 10-item System Usability Scale after the session | **≥ 70 mean — DRAFT — pending approval** |
| **Error-comprehension issues** | Count of observed cases where a participant cannot correctly state (in their own words) what an error/data-protection message means or what to do next | Qualitative inventory; no numeric target in MVP — feeds NFR-USA-02/03 fixes |

Also logged per task: confusion points, wrong expectations, quotes (for the report), and
whether any proactive suggestion appeared uninvited during other tasks (VT-07
non-disruption observation — any uninvited intrusive behavior is recorded regardless of
task).

## 5. Procedure

1. **Setup** (before participants): staging-like build; prepared pages (one with a
   pre-marked term, one with an obviously personal-data snippet); recording consent form.
2. **Session — moderated, ~45 minutes per participant**:
   - 5 min: introduction, think-aloud instruction ("say what you're looking for and what
     you expect to happen"), consent to recording.
   - 35 min: tasks 0–9 in order, think-aloud. Moderator intervenes only when the
     participant is stuck past the task time limit; intervention marks the task
     `assisted`. Tasks 6–7 observations include VT-07 checks (no non-consensual
     automatic actions; block explains reason).
   - 5 min: SUS questionnaire + **3 open questions**: (1) "What worked best for you?"
     (2) "What confused or frustrated you?" (3) "Would you trust this with your data —
     why / why not?"
3. **Recording & consent**: audio/screen recording only with explicit written consent;
   participants may skip any task or withdraw at any time. Recordings contain the
   participant's own browsing in a controlled test profile; no real accounts or real
   API keys are used.
4. **Reporting**: per-task success/time tables, SUS computation, error-comprehension
   inventory, and a verbatim-quotes annex. Results go to the decision log; they inform
   threshold approval and NFR-USA fixes.

## 6. Out of Scope

- **Not a clinical or validated-specialist study** — per StRS §1.2.3, the project does
  not provide clinically or professionally validated solutions for specific disability
  groups. Dyslexia-participant feedback is product usability input only.
- **No quantitative reading-improvement claim** — per BRS §1.2.3 / StRS §1.2.3, no
  commitment that reading speed or comprehension improves by any measured percentage.
  Session outputs are usability evidence, not efficacy evidence.
- **No generalization promise** — findings from 5–8 participants are directionally
  indicative (SyRS VAL-08 caution); they are not statistically representative claims
  about any user population.
- **Demo honesty** — any simulated or not-yet-implemented feature encountered during
  the session is labeled to the participant as simulated and is excluded from success
  scoring (NFR-USA-05, SRS §4.3).
