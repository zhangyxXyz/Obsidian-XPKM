# Changelog

**English** · [简体中文](CHANGELOG.zh-CN.md) · [README](README.md)

## v1.0.3

2026-12-27

### Navigation and search

- Each device builds `@INDEX.md` and `Home.md` from notes it can access. Setup backs up handwritten indexes before replacing them and keeps custom home pages.
- Setup builds full-text and link indexes locally. The desktop plugin can update `wiki.db` without a model. See the [search guide (Chinese)](demo/setup/knowledge-architecture.md) and [Syncthing template](setup/syncthing.stignore).

### Installation and upgrades

- Choose any combination of the five components in [Setup](setup/README.md). The installer checks each package version and SHA-256 digest.
- Use `--dry-run` to preview changes. Setup preserves personal notes, settings and templates, flags modified program files and keeps the demo in a separate folder.
- The CLI and MCP server use `~/.config/xpkm/root` for the default vault. Pass `--vault` to select another vault. `XPKM_ROOT` is no longer used.

### Writing

- Set your preferences under `我的写作偏好` in [`meta/writing-style.md`](demo/meta/writing-style.md). The XPKM skill reads this note before drafting. Setup creates it only if it is missing.
