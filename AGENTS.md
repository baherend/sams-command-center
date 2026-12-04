# CRDC Platform

Read `README.md` at the repository root completely before changing anything. It is the single source of truth. Its section 8 (البيئات) and section 13 (قواعد المساعدين / AI agents) are mandatory.

## AI-agent skills setup

Skills are not committed (.claude/skills/, .agents/ and agent/ are gitignored). Restore them locally from the pinned versions in skills-lock.json:

    npx skills@1.9.1 experimental_install -a claude-code

Preview first with --dry-run. Do not use `skills add` or `skills update` unless you intend to change skills-lock.json: they pull the latest versions instead of the pinned ones.
