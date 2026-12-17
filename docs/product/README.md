# Faculty Academic Productivity Platform — Documentation Pack

This pack defines the product, application flows, API contracts, technology choices, frontend component requirements, database domains, and n8n automation boundaries.

## Files
- `PRD.md` — product requirements, scope, roles, workflows, acceptance criteria.
- `TECH_STACK.md` — languages, frameworks, services, platforms, architecture decisions.
- `API_SPEC.md` — REST API conventions, endpoint catalogue, request/response contracts and security rules.
- `DATABASE_MODEL.md` — core entities, relationships, constraints and data rules.
- `FRONTEND_SPEC.md` — page inventory, navigation, UI components and Figma/Claude Code collaboration. Visual styling is intentionally left to the product owner.
- `WORKFLOWS_N8N.md` — application workflows and bounded n8n automations.
- `IMPLEMENTATION_PLAN.md` — staged development plan, quality gates and Claude Code operating instructions.
- `PHASE_0_REVIEW.md` — cross-document contradictions, gaps, risks, proposed architecture, revised n8n inventory and decisions awaiting owner approval.
- `FRONTEND_DECISIONS.md` — visual identity: colour tokens, typography, layout and the owner's design decisions (from the Straightforward brand guide).
- `DEPLOYMENT.md` — production runbook: images, configuration, deploy, backups and restore drill, monitoring, and the go-live checklist.

## Important interpretation
The request's phrase “text tag” is interpreted as **tech stack**. If a different artifact was intended, it can be added separately.

## Product boundary
This is a faculty-first application. Teachers are the only interactive end users in the initial release. Student records are stored and managed by faculty, but there are no student or proctor logins/dashboards in the initial scope.

## How to use with Claude Code
1. Put this folder in the project repository, preferably under `/docs/product/`.
2. Ask Claude Code to read every file before proposing implementation.
3. Ask Claude Code to summarize the product boundaries, identify contradictions and missing decisions, and ask the product owner questions in small batches.
4. Do not allow Claude Code to invent the visual style. The owner will decide styling and visual direction in Figma.
5. Build in phases and require tests and acceptance criteria before marking each module complete.
