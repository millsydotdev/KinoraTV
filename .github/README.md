# GitHub community setup

## Reporting and discussion

- Bug reports and feature ideas use short forms with a starting type label and
  `needs-triage`.
- Questions, early ideas, general chat, and project showcases have matching
  Discussion forms in `DISCUSSION_TEMPLATE/`.
- Security reports stay private through GitHub Security Advisories. Never ask for
  private source URLs, credentials, PINs, or tokens in public.

## Triage labels

Keep the built-in `bug`, `enhancement`, and `documentation` labels for type.
Apply `area: android`, `area: docs`, `area: playback`, `area: remote`,
`area: server`, or `area: sources` when an issue is triaged. Use `needs-info`
when the report needs a safe, specific follow-up. Remove `needs-triage` after
review.

## Markdown checks

`npm run lint:markdown` checks the README, GitHub Markdown, app READMEs, and
installation guide. CI runs it with the repository guard and quality gates.
