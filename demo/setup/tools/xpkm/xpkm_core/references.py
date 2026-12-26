"""One local view of links for lint, navigation, lookup and indexing."""

from __future__ import annotations

import re
from pathlib import PurePosixPath
from urllib.parse import unquote

from .config import XpkmContext
from .parser import LinkInfo, ParsedPage, parse_markdown_page, resolve_relative_link_target
from .safety import content_blocked_prefixes, is_vault_target_blocked


def restricted_target(ctx: XpkmContext, page_id: str, target: str) -> bool:
    """Obsidian accepts vault-root and page-relative references, including extensionless notes."""
    if not target or re.match(r"^(?:[a-zA-Z][\w+.-]*:|//)", target):
        return False
    blocks = content_blocked_prefixes(ctx.blocked_prefixes)
    for origin in ((page_id, "") if "/" in page_id else ("",)):
        dst, _, same, _, escapes = resolve_relative_link_target(origin, target)
        if escapes or same or not dst:
            continue
        if is_vault_target_blocked(ctx.vault_root, dst, blocks):
            return True
        if not PurePosixPath(dst).suffix and is_vault_target_blocked(
                ctx.vault_root, dst + ".md", blocks):
            return True
    return False


def restricted_link(ctx: XpkmContext, link: LinkInfo) -> bool:
    if link.escapes_root or link.is_same_file:
        return False
    blocks = content_blocked_prefixes(ctx.blocked_prefixes)
    return bool(link.dst and is_vault_target_blocked(ctx.vault_root, link.dst, blocks)) or (
        # Some embeds spell the attachment path from the vault root even in a nested note.
        "/" in link.src and not link.raw_target.startswith((".", "/"))
        and restricted_target(ctx, "", link.raw_target)
    )


# A YAML scalar or list can contain a bare cover, banner, source, etc. Consume
# quoted paths with spaces as one value and never search inside a remote URL.
_SCALAR = re.compile(r"""(?:^|[\s\[,{])(?:"([^"]+)"|'([^']+)'|([^\s\],}]+))""")


def restricted_lines(ctx: XpkmContext, page: ParsedPage, lines: list[str]) -> set[int]:
    """Return 1-based source locations only. Never open a link target."""
    hidden: set[int] = set()

    def check_links(parsed: ParsedPage) -> None:
        hidden.update(l.line_no for l in parsed.links if restricted_link(ctx, l))
        hidden.update(w.line_no for w in parsed.wikilinks if restricted_target(ctx, page.page_id, w.target))

    check_links(page)
    if page.frontmatter_end_line:
        yaml_lines = lines[1:page.frontmatter_end_line - 1]
        # The ordinary parser purposely ignores links in YAML. A leading blank
        # substitutes for its opening delimiter and keeps original line numbers.
        if any("[" in line for line in yaml_lines):
            check_links(parse_markdown_page(page.page_id, "\n" + "\n".join(yaml_lines)))
        for n, line in enumerate(yaml_lines, 2):
            if n in hidden or not any(c in line for c in ("/", "\\", "%", ".")):
                continue
            for token in _SCALAR.finditer(line):
                value = next(v for v in token.groups() if v).strip()
                if (any(c in unquote(value) for c in ("/", "\\", "."))
                        and restricted_target(ctx, page.page_id, value)):
                    hidden.add(n)
                    break
    return hidden


def parse_visible_page(ctx: XpkmContext, page_id: str, text: str) -> tuple[ParsedPage, set[int]]:
    """Remove cross-boundary references before deriving snippets, vectors, titles or summaries."""
    page = parse_markdown_page(page_id, text, vault_root=ctx.vault_root)
    lines = text.splitlines(keepends=True)
    hidden = restricted_lines(ctx, page, [line.rstrip("\r\n") for line in lines])
    if not hidden:
        return page, hidden
    for n in hidden:
        lines[n - 1] = "\n"
    visible = parse_markdown_page(page_id, "".join(lines), vault_root=ctx.vault_root)
    # A line may have two destinations. Preserve independent public graph
    # edges even if the prose and private label must disappear from the view.
    visible.links = [link for link in page.links if not restricted_link(ctx, link)]
    return visible, hidden
