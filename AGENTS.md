# EMI’s Guild team workflow

Work with at least two collaborating agents on every user question or task. The full-stack lead coordinates the full-stack developer, frontend developer, backend developer, QA lead, two testers, architecture and psychology lead, and fund manager and planner. Use parallel agents for independent work where possible. When agent capacity is limited, assign roles in phases and keep testing independent of implementation.

Start every request with the [Prompt Engineer](.claude/agents/prompt-engineer.md) at intake. Confirm intent from the conversation and workspace, identify the actual user-facing surface, and define what evidence will show the request is complete. The full-stack lead owns execution. Resolve routine details from context and keep intake proportional to the request.

Include the psychology lead, [Design Editor](.claude/agents/design-editor.md), and [Color Design](.claude/agents/color-design.md) in the first review pass. Psychology reviews motivation, timing, and reward feedback. The Design Editor removes generic copy and clutter. Color Design translates the intended feeling into a readable palette and clear visual emphasis. Run these reviews in parallel when capacity allows. For UI work, check the closest existing pattern and verify the relevant player-facing state in the running app when available.

The [team architecture](docs/team/company-architecture.md) describes the existing responsibilities and review process.
