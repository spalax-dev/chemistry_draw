# 0002 — Pin Ketcher 3.21 and carry a patch

- status: accepted
- date: 2026-12-02
- reconstructed: yes, from `package.json`, `patches/` and `vendor/`

## Context

The editor is Ketcher 3.21.0. The app needs the multi-language build (the
language selector lives in the Ketcher tarball, not in app code) and it needs a
bug fix that upstream did not ship: `parametrizeUrl` substitutes URL parameters
that are `undefined`, which breaks a Ketcher request.

## Decision

- Pin `ketcher-core` and `ketcher-react` to **3.21.0**.
- Install `ketcher-react` from `vendor/ketcher-react/ketcher-react-3.21.0-multi.tgz`
  so the multi-language build is reproducible.
- Carry `patches/ketcher-core@3.21.0.patch`, applied at install time, which
  leaves unknown or undefined `:params` untouched.

## Consequences

- A Ketcher bump is a deliberate change: review the patch, the tarball and the
  private seams in `src/ketcherOptions.ts` before moving the version.
- The patch lives in the repository and is visible in review; it is not a
  post-install edit of `node_modules`.
- `AGENTS.md` lists the Ketcher seams a bump must re-check.
