"""Check the portable example pack in memory, never against a populated demo."""

from __future__ import annotations

import re
from collections.abc import Container

from .parser import parse_markdown_page


_ASSETS = "@example/@attachments/"
# These files ship with the regular vault kit. All other local dependencies
# must be included in the example manifest, even if the demo has a namesake.
_KIT_LINKS = {"@INDEX.md", "@example/@INDEX.md", "setup/workspace-tools.md", "setup/tools/xpkm/xpkm.py",
              "@templates/scripts/getTitleSnippet.js"}
_YAML_ASSET = re.compile(r"""^\s*(?:banner|cover_local)\s*:\s*["']?([^"'\s#]+)""")


def check_example_links(sources: dict[str, bytes]) -> None:
    """Reject local dependencies outside the kit, including sample YAML."""
    for name, data in sources.items():
        if not name.lower().endswith(".md"):
            continue
        check_example_note(name, data, sources)


def check_example_note(name: str, data: bytes, sources: Container[str]) -> None:
    """Use a name-only inventory for lint. Never open the referenced path."""
    text = data.decode("utf-8-sig")
    page = parse_markdown_page(name, text)
    if page.frontmatter_error:
        raise ValueError(f"Invalid example frontmatter: {name}")

    def asset(target: object, field: str) -> None:
        if not isinstance(target, str) or not target.startswith(_ASSETS) or target not in sources:
            raise ValueError(f"{name}:{field}: expected a bundled image under {_ASSETS}")

    for field in ("banner", "cover_local"):
        if field in page.frontmatter:
            asset(page.frontmatter[field], field)
    # The layout lesson also teaches a banner path in a YAML code block.
    for line_no, line in enumerate(text.splitlines(), 1):
        if line_no > page.frontmatter_end_line and (match := _YAML_ASSET.match(line)):
            asset(match[1], str(line_no))
    for link in page.links:
        if link.is_image:
            asset(link.dst, str(link.line_no))
        elif link.escapes_root or (link.dst not in sources and link.dst not in _KIT_LINKS):
            raise ValueError(f"{name}:{link.line_no}: missing local example dependency {link.dst}")
    for link in page.wikilinks:
        if link.is_embed:
            asset(link.target, str(link.line_no))
