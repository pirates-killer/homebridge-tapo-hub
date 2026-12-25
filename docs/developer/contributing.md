# Contributing & releasing <span class="badge dev">developer</span>

- Issues: include **model, firmware version** and a debug log without e-mail addresses.
- Pull requests: one topic each, with tests; `npm test` and `npm run lint` must pass. CI runs on
  Node 20, 22, 24 and 26.
- No code copied from GPL projects (python-kasa, plugp100): this project is Apache-2.0. Protocol facts
  are fine; please say where they come from.

## Releasing (maintainers)

The docs site is built from `docs/` on `main`, and the *Guide* links in every version lead there. So a **beta** also
updates the docs on `main` in the same step (docs only, no code): new things carry
`<span class="badge beta">beta X.Y.Z</span>`, and a page says what the normal version does instead. When the
version is released, take these labels out. Things of a version nobody can install yet carry `<span class="badge soon">not available yet</span>`.

1. Update `version` in `package.json` and the `CHANGELOG.md` section.
2. Merge to `main`, then create a GitHub release with tag `vX.Y.Z` and the changelog section as notes
   (the Homebridge UI shows them in its update dialog).
3. The `publish` workflow publishes to npm with Trusted Publishing (no token).
