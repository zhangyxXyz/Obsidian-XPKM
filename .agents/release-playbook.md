# Release & Component Expansion Playbook

This playbook documents how to iterate on existing components, add new themes/plugins, and trigger atomic or combined releases on `main`.

---

## 1. Routine Iteration (Existing Theme / Plugin / Engine)

1. Edit source files strictly under `themes/`, `plugins/`, `engine/`, or `setup/`.
2. Run unit tests for the modified component(s):
   - Plugin: `npm --prefix plugins/xpkm-suite run typecheck && npm --prefix plugins/xpkm-suite test`
   - Engine: `python -m unittest discover -s engine/xpkm/tests -t engine/xpkm`
3. Rebuild and assemble into `demo/`:
   ```bash
   python scripts/assemble_demo.py
   ```
4. Validate repository integrity & demo sync:
   ```bash
   python scripts/validate.py
   python scripts/assemble_demo.py --check
   ```
5. Commit source changes **together with** the updated `demo/` artifacts on `main`.

---

## 2. Adding a Brand-New Theme or Plugin

When adding e.g. `plugins/xpkm-graph` (or `themes/xpkm-paper`):

1. **Create source directory** under `plugins/<name>/` (or `themes/<name>/`) containing:
   - `manifest.json` (and `package.json`, `src/`, `tests/`, `esbuild.config.mjs` for plugins; `theme.css` for themes)
   - Standalone `README.md` (and optional `README.zh-CN.md` with top switcher)
2. **Register in `.github/catalog.json`** with `type`, `directory`, `workflow`, `display_name`, `manifest`, and demo assembly metadata (`demo_target` if bundled into `demo/`).
3. **Add version section in `versions.ini`**:
   ```ini
   [xpkm-graph]
   version = 0.1.0
   ```
4. **Create atomic reusable workflow** `.github/workflows/plugin-<name>.yml` (or `theme-<name>.yml`) using `on: workflow_call` with inputs `mode` (`check`/`publish`) and `draft_tags` (JSON string).
5. **Wire the atomic job** into `.github/workflows/release.yml`:
   - Add the job calling `./.github/workflows/<type>-<name>.yml` guarded by `contains(fromJSON(needs.plan.outputs.selected), '<name>')`
   - Add the job ID to `summary.needs`
6. **Verify wiring & assembly**:
   ```bash
   python scripts/assemble_demo.py
   python scripts/validate.py
   python -m unittest discover -s scripts/tests -t .
   ```

---

## 3. Version Management (`versions.ini`) & Explicit Release Tags

Default branch is **`main`**. Regular pushes and PRs only run `check` mode (zero release artifacts published).

### Tagging Conventions

| Release Scope | Tag Pattern | Must Match in `versions.ini` | What Gets Built & Published |
| --- | --- | --- | --- |
| **Full Combined Bundle** | `v<X.Y.Z>` (e.g. `v1.0.0`) | `[bundle] version` | All registered themes + plugins + engine + assembled `Obsidian-XPKM-demo-v<X.Y.Z>.zip` |
| **Single Theme** | `xpkm/v<X.Y.Z>` | `[xpkm] version` | `themes/xpkm` atomic build & release |
| **Single Plugin** | `xpkm-suite/v<X.Y.Z>` | `[xpkm-suite] version` | `plugins/xpkm-suite` atomic build & release |
| **Single Engine** | `xpkm-engine/v<X.Y.Z>` | `[xpkm-engine] version` | `engine/xpkm` atomic build & release |

### Release Checklist

1. Bump target version(s) in `versions.ini`.
2. Run `python scripts/assemble_demo.py` (automatically stamps `manifest.json` / `package.json` and refreshes `demo/`).
3. Run `python scripts/validate.py` and all test suites.
4. Commit and push to `main`.
5. Push the explicit release tag:
   ```bash
   # Example: single plugin release
   git tag -a xpkm-suite/v1.0.1 -m "Release xpkm-suite v1.0.1"
   git push origin xpkm-suite/v1.0.1

   # Example: full combined release
   git tag -a v1.0.0 -m "Release Obsidian-XPKM v1.0.0"
   git push origin v1.0.0
   ```
6. Alternatively, trigger arbitrary combinations via GitHub Actions **Release → Run workflow** (`targets`: `all`, single name, or comma-separated list like `xpkm,xpkm-suite`; `mode`: `check` or `publish`).

### Transactional Draft Safety

1. `plan` validates `catalog.json`, `versions.ini`, and tag consistency.
2. `drafts` creates temporary annotated build tags and unpublished Draft GitHub Releases.
3. Selected atomic workflows run in parallel, verifying tests and uploading SHA-256 verified archives to their temporary drafts.
4. `summary` verifies every selected job succeeded.
5. For all components plus the demo, `publish` downloads and verifies each archive, uploads the four ZIPs with a combined checksum file, checks them again and publishes only the bundle. Partial selections retain individual releases. Failed runs clean up unpublished drafts.

For an explicitly requested same-version rebuild, dispatch `publish` from `main` with the full previous commit SHA in `republish_from`. The workflow checks that every selected tag points to that commit before updating the tags in one atomic push. Leave this field blank for new versions. For a consolidated release with only a bundle tag, rebuild only the tags already present.
