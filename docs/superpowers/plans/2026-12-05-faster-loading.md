# Faster Loading Implementation Plan

> For agentic workers: use superpowers:subagent-driven-development task-by-task.

Goal: bounded startup prefetch with optional persistent chunk cache for PC streaming.
Architecture: UI stores per-mount loading policy; service worker patches known engine memory-block loader with a tested self-contained helper; existing authenticated range adapter remains unchanged.
Tech: JavaScript modules, IndexedDB, browser workers, Node tests, Playwright.
Spec: docs/superpowers/specs/2026-12-05-faster-loading-design.md

Constraints: no unbounded prefetch/cache; no game assets or credentials in Git; no save deletion; direct relay and local playback preserved; publish is already authorized.
Review: cache namespace and size validity, cache failure fallback, expiry, prefetch bounds/demand priority, settings round trip and source isolation.

## Task 1 runtime helper
- [x] Add startup-loading.mjs with self-contained worker helper and isolated clear-cache utility; tests for cache/prefetch behavior.
- [x] Add runtime patch integration for known io_worker only, validated/idempotent anchors; test actual worker syntax with external source.
- [x] Review tests and implementation.

## Task 2 controls
- [x] Add Faster loading, Keep downloaded chunks and Clear downloaded cache controls. Persist loading flags on mount before Play; hydrate on load/reconnect; source-specific controls, no passwords stored.
- [x] Add focused startup tests; update user docs.
- [x] Review controls and persistence.

## Task 3 integration and release
- [x] SW supplies server-only loading config/cache namespace/expiry; bump modules toV22; prove actual worker and fixture in browser with prefetch/cache/reload/failure/clear.
- [ ] Run Node and existing local/server smoke suites, final review and publish; wait Pages.
- [ ] Live-check Pages modes and direct multiplayer; report limitations.
