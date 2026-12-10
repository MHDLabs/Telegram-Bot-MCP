# Ponytail development workflow

This project follows the engineering rules in the official [Ponytail repository](https://github.com/DietrichGebert/ponytail), adapted in the root [AGENTS.md](../AGENTS.md).

## Default level

Use Ponytail **full** by default. Use lite or ultra only when the owner explicitly asks.

## Required sequence

1. Read the task, relevant source and project documentation.
2. Map callers, tests, fixtures, config and user-visible behavior affected.
3. Identify data exposure, data loss and compatibility risks.
4. Choose the smallest complete solution. Reuse existing code and platform features.
5. Preserve validation, error handling, security and accessibility.
6. Add a focused test for non-trivial logic and risky boundaries.
7. Review the diff, run focused tests and project checks.
8. Run Ponytail review/audit when the environment provides those skills.
9. Report what changed, what was tested, what was skipped and remaining risks.

## Project ownership boundary

Muse owns application source implementation. ChatGPT may maintain documentation only unless the owner explicitly changes this instruction. No agent should infer permission to expand scope from a roadmap item.

## Keep the roadmap honest

A feature is shipped only when code, tests, configuration and documentation support it. Release notes must distinguish implemented behavior from planned work.
