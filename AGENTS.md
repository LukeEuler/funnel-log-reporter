# Required validation for code development

For every code development task, run `make test` after the final code changes
and before marking the task complete. Targeted tests and other checks may
supplement `make test`, but must not replace it. Report the actual command and
result.

If `make test` fails, or you believe its requirements are incorrect or
inappropriate for the task, investigate and explain the failure or concern to
the user. Discuss whether to change the code or the `make test` rules, and
obtain the user's decision before making either change to resolve the issue.
Do not silently weaken, skip, or bypass checks, or treat a failed run as a
successful validation.

After applying the agreed changes, run `make test` again. If validation remains
blocked or fails, report the actual result and obtain the user's acceptance of
the outstanding validation gap before marking the task complete.

## Codex sandbox caches

When running `make test` inside the Codex sandbox, use writable, Codex-only
Go and golangci-lint caches. The sandbox may read the default macOS Go build
cache without being able to write it. This can cause golangci-lint to report
`no go files to analyze` instead of the underlying permission error.

```bash
mkdir -p /tmp/funnel-log-reporter-codex-cache/go-build /tmp/funnel-log-reporter-codex-cache/golangci-lint
GOCACHE=/tmp/funnel-log-reporter-codex-cache/go-build \
GOLANGCI_LINT_CACHE=/tmp/funnel-log-reporter-codex-cache/golangci-lint \
make test
```

Use this environment override for agent commands in the Codex sandbox only.
Developers should continue to run plain `make test` with their normal caches.
This changes cache locations only; all `make test` checks remain required.

If tests fail because the sandbox prohibits a local test server from listening
on a port (`bind: operation not permitted`), request sandbox escalation and
rerun the same complete command with these cache overrides. Do not skip the
affected tests or change the Makefile to work around sandbox permissions.
