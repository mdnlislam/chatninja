# 17 — Design and UI

## Skills (install first; read every SKILL.md before UI work)
```
npx skills add https://github.com/jakubkrehel/skills --skill better-ui
npx skills add https://github.com/jakubkrehel/skills --skill better-typography
npx skills add https://github.com/jakubkrehel/skills --skill better-accessibility
npx skills add https://github.com/jakubkrehel/skills --skill better-layout
npx skills add https://github.com/emilkowalski/skills --skill emil-design-eng
npx skills add vercel/next.js --skill next-dev-loop
npx skills add vercel-labs/agent-skills
```
(`vercel-labs/agent-skills` includes React composition patterns and View Transitions guidance; use them for dashboard routing transitions.)

## Design system
- Tailwind + shadcn/ui as the component base; tokens in `packages/shared/tokens.css`: spacing 4px grid, radius scale 6/8/12/16 with concentric rule (outer = inner + padding), type scale 12/13/14/16/20/24, weights 400/500 only, colors: neutral ramp + one brand accent (indigo) + semantic (success/warning/danger).
- Typography per `better-typography`: tabular numbers in tables and stats, balanced wrapping on headings, 1.5–1.7 line-height body.
- Motion per `emil-design-eng` and `better-ui`: exact curves and durations from the skill; enter 200 ms, exit 150 ms, `cubic-bezier(0.2, 0, 0, 1)`; scale 0.96 on press; no bounce on productivity surfaces; `prefers-reduced-motion` disables non-essential motion.
- Layout per `better-layout`: 3-pane inbox with resizable panes (min widths 280/480/320), responsive collapse at 1024 and 768.
- Accessibility per `better-accessibility`: focus rings visible, 44px hit areas on mobile, ARIA for live regions (streaming text uses `aria-live="polite"`), keyboard shortcuts documented and remappable.

## Surfaces and their signature interactions
- Widget: launcher press → panel open (scale from launcher origin), streaming text with a soft caret, citations expand with height animation, lead form slides in as a card, handoff card with a calm confirmation.
- Inbox: list item state changes animate position (FLIP), unread pulse subtle, composer grows smoothly, note mode changes composer tint, "replying" indicator fades.
- Dashboard: page transitions via View Transitions; tables dense but airy; empty states illustrated with one-line CTAs; toasts bottom-left, 4 s.
- Marketing/hosted pages: same tokens; no separate visual language.

## Review protocol (Claude decides; founder reviews per release)
1. Before UI work, load the skills and the tokens file.
2. Build; then "slow it down" — record a 10-second screen capture at 25% speed; check alignment, radii, easing, focus, contrast.
3. Run axe-core (AA) and the reduced-motion path.
4. Attach the recording and axe report to the PR; note any deviation from the skills with a reason.

## UI definition of done
axe AA pass · reduced-motion path · concentric radii verified · keyboard flow complete · tabular numbers where numeric · recording attached · matches tokens (no ad-hoc colors, radii, or durations).
