# 21 — Skills (skills.sh) and how each is used

Install at repo setup (`infra/scripts/setup-skills.sh` runs these). Read each SKILL.md before the work it governs. Note: Vercel's own evals show that passive context (CLAUDE.md/AGENTS.md) outperforms on-demand skills for framework knowledge, so this repo also keeps framework rules in `CLAUDE.md`; skills are for craft and workflows.

| Skill | Install | Use for |
|---|---|---|
| emil-design-eng | `npx skills add https://github.com/emilkowalski/skills --skill emil-design-eng` | Design-engineering philosophy; every interaction on widget, inbox, dashboard |
| better-ui | `npx skills add https://github.com/jakubkrehel/skills --skill better-ui` | Exact polish values: radii, easing, scale, blur, optical alignment |
| better-typography | `npx skills add https://github.com/jakubkrehel/skills --skill better-typography` | Type scale, wrapping, tabular numbers, spacing |
| better-accessibility | `npx skills add https://github.com/jakubkrehel/skills --skill better-accessibility` | Hit areas, focus, keyboard, ARIA, reduced motion |
| better-layout | `npx skills add https://github.com/jakubkrehel/skills --skill better-layout` | Grouping, section spacing, breakpoints, RTL |
| next-dev-loop | `npx skills add vercel/next.js --skill next-dev-loop` | Inspect–edit–verify loop against the running dev server after every UI/API change |
| vercel-labs/agent-skills (pack) | `npx skills add vercel-labs/agent-skills` | React composition patterns, View Transitions for dashboard navigation |

## Discovery rule
Before starting an epic, run `npx skills find <topic>` for the epic's domain (e.g., `mongoose`, `socket.io`, `playwright`, `tailwind`, `stripe`, `security review`, `accessibility`, `qdrant`). Install a skill only if it has passed a listed security audit on skills.sh and has ≥ 1k installs; record installed skills in `DECISIONS-LOG.md`. Never install skills that request network access to unknown hosts.

## Prompts to pair with skills
- After every UI edit: "Verify the page at runtime using next-dev-loop; then review the interaction at 25% speed against better-ui and emil-design-eng."
- Before merging UI: "Run better-accessibility checklist and axe; attach results."
