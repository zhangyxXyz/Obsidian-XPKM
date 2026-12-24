"""H1–H3 natural section chunker with bounded Contextual Header, unclosed-fence safety, repeated table headers, and accurate overlap line spans."""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass
from typing import Sequence

from .parser import ParsedPage, clean_heading_display_text, line_bq_depth_and_rest


_FENCE_RE = re.compile(r"^(?:[ \t]{0,3}>[ \t]?)*[ \t]{0,3}(`{3,}|~{3,})(.*)$")
_H123_RE = re.compile(r"^[ \t]{0,3}(#{1,3})[ \t]+(.*?)[ \t]*#*[ \t]*$")
_TABLE_SEP_RE = re.compile(r"^[ \t]*(?:>[ \t]*)?\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)+(?:\|[ \t]*)?$")


@dataclass
class WikiChunk:
    chunk_id: str
    page_id: str
    chunk_index: int
    start_line: int
    end_line: int
    heading_path: str
    contextual_text: str
    body_text: str
    content_hash: str


@dataclass
class _AtomicBlock:
    kind: str  # 'code' | 'table' | 'text'
    start_line: int
    end_line: int
    lines: list[str]
    fence_open: str = ""
    fence_close: str = ""
    has_closing_fence: bool = False


def build_contextual_header(page: ParsedPage, heading_path: str, *, max_header_chars: int = 420) -> str:
    """
    Deterministic zero-LLM Contextual Header (Section 6.2) with strict header length budget
    so pathological ultra-long heading titles never starve `body_text`:
    `[File: <rel-path> | Section: <H1 > H2 > H3> | Summary: <summary> | Aliases: <aliases> | Updated: <updated>]`
    """
    pid = page.page_id[:120]
    raw_sec = (heading_path or page.title or page.page_id).replace("\n", " ").strip()
    section = raw_sec[:120] if len(raw_sec) <= 120 else ("..." + raw_sec[-117:])
    summary = (page.summary or "-").replace("\n", " ").strip()[:110]
    aliases = (", ".join(page.aliases) if page.aliases else "-").replace("\n", " ")[:70]
    updated = (page.updated or "-")[:20]
    hdr = f"[File: {pid} | Section: {section} | Summary: {summary} | Aliases: {aliases} | Updated: {updated}]"
    if len(hdr) > max_header_chars:
        hdr = hdr[: max(80, max_header_chars - 1)] + "]"
    return hdr


def _is_table_row(line: str) -> bool:
    s = line.strip()
    if s.startswith(">"):
        s = s.lstrip(">").strip()
    return "|" in s and (s.startswith("|") or s.count("|") >= 2)


def _is_table_start(lines: list[str], idx: int) -> bool:
    if idx + 1 >= len(lines):
        return False
    return _is_table_row(lines[idx]) and bool(_TABLE_SEP_RE.match(lines[idx + 1]))


def _segment_section_blocks(lines: list[str], base_line_1based: int) -> list[_AtomicBlock]:
    """Partition lines inside a single H1–H3 section into atomic `code`, `table`, and `text` blocks."""
    blocks: list[_AtomicBlock] = []
    n = len(lines)
    i = 0

    while i < n:
        line = lines[i]
        if not line.strip():
            i += 1
            continue

        m_fence = _FENCE_RE.match(line)
        if m_fence:
            marker = m_fence.group(1)
            f_char = marker[0]
            f_len = len(marker)
            f_bq, _ = line_bq_depth_and_rest(line)
            start_i = i
            j = i + 1
            close_marker = f_char * f_len
            closed = False
            while j < n:
                j_bq, _ = line_bq_depth_and_rest(lines[j])
                if j_bq < f_bq:
                    # Leaving the enclosing blockquote closes the blockquote-scoped fenced block before lines[j]
                    break
                m_close = _FENCE_RE.match(lines[j])
                if (
                    j_bq == f_bq
                    and m_close
                    and m_close.group(1)[0] == f_char
                    and len(m_close.group(1)) >= f_len
                    and not m_close.group(2).strip()
                ):
                    close_marker = lines[j]
                    closed = True
                    j += 1
                    break
                j += 1
            blocks.append(
                _AtomicBlock(
                    kind="code",
                    start_line=base_line_1based + start_i,
                    end_line=base_line_1based + j - 1,
                    lines=lines[start_i:j],
                    fence_open=line,
                    fence_close=close_marker,
                    has_closing_fence=closed,
                )
            )
            i = j
            continue

        if _is_table_start(lines, i):
            start_i = i
            j = i + 2
            while j < n and (_is_table_row(lines[j]) or _TABLE_SEP_RE.match(lines[j])):
                j += 1
            blocks.append(
                _AtomicBlock(
                    kind="table",
                    start_line=base_line_1based + start_i,
                    end_line=base_line_1based + j - 1,
                    lines=lines[start_i:j],
                )
            )
            i = j
            continue

        start_i = i
        j = i + 1
        while j < n:
            if not lines[j].strip():
                break
            if _FENCE_RE.match(lines[j]):
                break
            if _is_table_start(lines, j):
                break
            j += 1
        blocks.append(
            _AtomicBlock(
                kind="text",
                start_line=base_line_1based + start_i,
                end_line=base_line_1based + j - 1,
                lines=lines[start_i:j],
            )
        )
        i = j

    return blocks


def _split_oversized_block(
    block: _AtomicBlock,
    max_body_chars: int,
    overlap_chars: int,
    repeat_table_header: bool,
) -> list[tuple[int, int, str]]:
    """Split a single block whose joined text exceeds `max_body_chars` while protecting table headers and unclosed fences."""
    out: list[tuple[int, int, str]] = []

    if block.kind == "table":
        has_header = len(block.lines) >= 3 and bool(_TABLE_SEP_RE.match(block.lines[1]))
        header_lines = block.lines[:2] if (has_header and repeat_table_header) else []
        header_prefix = ("\n".join(header_lines) + "\n") if header_lines else ""
        data_start_offset = 2 if (has_header and repeat_table_header) else 0
        if len(header_prefix) >= max_body_chars - 60:
            header_lines = []
            header_prefix = ""
            data_start_offset = 0

        cur_rows: list[str] = list(header_lines) if data_start_offset == 2 else []
        cur_start = block.start_line
        cur_end = block.start_line + max(0, data_start_offset - 1)

        for rel_idx in range(data_start_offset, len(block.lines)):
            row = block.lines[rel_idx]
            row_line_no = block.start_line + rel_idx
            row_budget = max_body_chars - len(header_prefix) - 2
            if len(row) > max(40, row_budget):
                row = row[: max(40, row_budget)]
            candidate = "\n".join([*cur_rows, row]) if cur_rows else row
            if len(candidate) > max_body_chars and len(cur_rows) > len(header_lines):
                out.append((cur_start, cur_end, "\n".join(cur_rows)[:max_body_chars]))
                # When header is repeated, start_line of continuation chunk reflects the first new data row
                cur_rows = [*header_lines, row]
                cur_start = row_line_no
                cur_end = row_line_no
            else:
                cur_rows.append(row)
                cur_end = row_line_no
        if cur_rows and (len(cur_rows) > len(header_lines) or not out):
            out.append((cur_start, cur_end, "\n".join(cur_rows)[:max_body_chars]))
        return out

    if block.kind == "code":
        fence_open = block.fence_open or "```"
        fence_close = (block.fence_close.strip() or "```") if block.has_closing_fence else (fence_open[:3] or "```")
        if block.has_closing_fence and len(block.lines) >= 2:
            inner_lines = block.lines[1:-1]
            line_offset = 1
        elif len(block.lines) >= 1 and _FENCE_RE.match(block.lines[0]):
            inner_lines = block.lines[1:]
            line_offset = 1
        else:
            inner_lines = block.lines
            line_offset = 0

        wrapper_overhead = len(fence_open) + len(fence_close) + 4
        inner_budget = max(40, max_body_chars - wrapper_overhead)

        if not inner_lines:
            body = f"{fence_open}\n{fence_close}"[:max_body_chars]
            return [(block.start_line, block.end_line, body)]

        cur_lines: list[str] = []
        cur_len = 0
        cur_start = block.start_line
        cur_end = block.start_line

        for idx, cl in enumerate(inner_lines):
            line_no = block.start_line + line_offset + idx
            if len(cl) > inner_budget:
                if cur_lines:
                    body = f"{fence_open}\n" + "\n".join(cur_lines) + f"\n{fence_close}"
                    out.append((cur_start, cur_end, body[:max_body_chars]))
                    cur_lines, cur_len = [], 0
                pos = 0
                while pos < len(cl):
                    piece = cl[pos : pos + inner_budget]
                    body = f"{fence_open}\n{piece}\n{fence_close}"
                    out.append((line_no, line_no, body[:max_body_chars]))
                    pos += inner_budget
                cur_start = min(block.end_line, line_no + 1)
                cur_end = cur_start
                continue

            add_len = len(cl) + (1 if cur_lines else 0)
            if cur_lines and cur_len + add_len > inner_budget:
                body = f"{fence_open}\n" + "\n".join(cur_lines) + f"\n{fence_close}"
                out.append((cur_start, cur_end, body[:max_body_chars]))
                cur_lines = [cl]
                cur_len = len(cl)
                cur_start = line_no
                cur_end = line_no
            else:
                if not cur_lines:
                    cur_start = line_no if out else block.start_line
                cur_lines.append(cl)
                cur_len += add_len
                cur_end = line_no

        if cur_lines:
            end_ln = block.end_line if block.has_closing_fence else min(block.end_line, max(cur_end, cur_start))
            body = f"{fence_open}\n" + "\n".join(cur_lines) + f"\n{fence_close}"
            out.append((cur_start, end_ln, body[:max_body_chars]))
        return out

    # Oversized text/list block: split by lines/characters with `overlap_chars` and accurate overlap start line
    full_lines = block.lines
    cur_buf: list[tuple[int, str]] = []
    cur_len = 0

    for idx, tl in enumerate(full_lines):
        line_no = block.start_line + idx
        if len(tl) > max_body_chars:
            if cur_buf:
                out.append((cur_buf[0][0], cur_buf[-1][0], "\n".join(x[1] for x in cur_buf)[:max_body_chars]))
                cur_buf, cur_len = [], 0
            step = max(60, max_body_chars - max(0, overlap_chars))
            pos = 0
            while pos < len(tl):
                piece = tl[pos : pos + max_body_chars]
                out.append((line_no, line_no, piece))
                if pos + max_body_chars >= len(tl):
                    break
                pos += step
            continue

        add_len = len(tl) + (1 if cur_buf else 0)
        if cur_buf and cur_len + add_len > max_body_chars:
            out.append((cur_buf[0][0], cur_buf[-1][0], "\n".join(x[1] for x in cur_buf)[:max_body_chars]))
            # Carry trailing lines up to `overlap_chars` preserving their exact source line numbers!
            carried: list[tuple[int, str]] = []
            carried_len = 0
            if overlap_chars > 0:
                for prev_ln, prev_txt in reversed(cur_buf):
                    if carried_len + len(prev_txt) + 1 <= overlap_chars:
                        carried.insert(0, (prev_ln, prev_txt))
                        carried_len += len(prev_txt) + 1
                    elif not carried:
                        tail_slice = prev_txt[-overlap_chars:].lstrip()
                        if tail_slice:
                            carried.insert(0, (prev_ln, tail_slice))
                            carried_len = len(tail_slice)
                        break
                    else:
                        break
            if carried and carried_len + 1 + len(tl) <= max_body_chars:
                cur_buf = [*carried, (line_no, tl)]
                cur_len = sum(len(x[1]) for x in cur_buf) + len(cur_buf) - 1
            else:
                cur_buf = [(line_no, tl)]
                cur_len = len(tl)
        else:
            cur_buf.append((line_no, tl))
            cur_len += add_len

    if cur_buf:
        out.append((cur_buf[0][0], cur_buf[-1][0], "\n".join(x[1] for x in cur_buf)[:max_body_chars]))
    return out


def chunk_parsed_page(
    page: ParsedPage,
    *,
    target_chars: int = 600,
    max_chars: int = 1400,
    overlap_chars: int = 80,
    repeat_table_header: bool = True,
) -> list[WikiChunk]:
    """
    Split `page.cleaned_lines` by natural H1–H3 sections while protecting code blocks & tables,
    attaching a budget-capped Contextual Header, tracking overlap source lines, and guaranteeing
    `len(contextual_text) <= max_chars`.
    """
    eff_max_chars = max(300, int(max_chars))
    header_cap = min(420, eff_max_chars // 2)

    lines = page.cleaned_lines
    start_idx = page.frontmatter_end_line
    total_lines = len(lines)

    sections: list[tuple[str, int, int, list[str]]] = []
    h_stack: dict[int, str] = {}
    cur_sec_lines: list[str] = []
    cur_sec_start = start_idx + 1
    cur_heading_path = page.title or page.page_id

    in_fence = False
    fence_char = ""
    fence_len = 0
    fence_bq_depth = 0

    for idx in range(start_idx, total_lines):
        line = lines[idx]
        line_no = idx + 1
        bq_depth, _ = line_bq_depth_and_rest(line)
        if in_fence and bq_depth < fence_bq_depth:
            in_fence = False
            fence_char = ""
            fence_len = 0
            fence_bq_depth = 0

        m_fence = _FENCE_RE.match(line)
        if m_fence:
            marker = m_fence.group(1)
            rest = m_fence.group(2).strip()
            if not in_fence:
                in_fence = True
                fence_char = marker[0]
                fence_len = len(marker)
                fence_bq_depth = bq_depth
                cur_sec_lines.append(line)
                continue
            elif bq_depth == fence_bq_depth and marker[0] == fence_char and len(marker) >= fence_len and not rest:
                in_fence = False
                fence_char = ""
                fence_len = 0
                fence_bq_depth = 0
                cur_sec_lines.append(line)
                continue

        if not in_fence:
            m_h = _H123_RE.match(line)
            if m_h:
                if any(s.strip() for s in cur_sec_lines):
                    sections.append((cur_heading_path, cur_sec_start, line_no - 1, cur_sec_lines))
                lvl = len(m_h.group(1))
                h_title = clean_heading_display_text(m_h.group(2)) or m_h.group(2).strip()
                h_stack[lvl] = h_title
                for deeper in [k for k in list(h_stack.keys()) if k > lvl]:
                    del h_stack[deeper]
                cur_heading_path = " > ".join(h_stack[k] for k in sorted(h_stack.keys()))
                cur_sec_lines = [line]
                cur_sec_start = line_no
                continue

        cur_sec_lines.append(line)

    if any(s.strip() for s in cur_sec_lines):
        sections.append((cur_heading_path, cur_sec_start, total_lines, cur_sec_lines))

    chunks: list[WikiChunk] = []
    chunk_idx = 0

    for heading_path, sec_start_line, _, sec_lines in sections:
        header = build_contextual_header(page, heading_path, max_header_chars=header_cap)
        max_body = max(140, eff_max_chars - len(header) - 1)
        eff_target = min(max(120, int(target_chars)), max_body)

        blocks = _segment_section_blocks(sec_lines, sec_start_line)
        if not blocks:
            continue

        pending_segments: list[list[tuple[int, str]]] = []
        pending_kind_has_body = False

        def _extract_numbered_lines(block_item: _AtomicBlock) -> list[tuple[int, str]]:
            b_len = len(block_item.lines)
            lo = 0
            while lo < b_len and not block_item.lines[lo].strip():
                lo += 1
            hi = b_len - 1
            while hi >= lo and not block_item.lines[hi].strip():
                hi -= 1
            if lo > hi:
                return []
            numbered: list[tuple[int, str]] = []
            for k in range(lo, hi + 1):
                txt = block_item.lines[k]
                if k == hi:
                    txt = txt.rstrip()
                numbered.append((block_item.start_line + k, txt))
            return numbered

        def _segments_char_len(segs: Sequence[Sequence[tuple[int, str]]]) -> int:
            if not segs:
                return 0
            total = 0
            for s_idx, seg in enumerate(segs):
                if s_idx > 0:
                    total += 2  # "\n\n" between blocks
                total += sum(len(t) for _, t in seg) + max(0, len(seg) - 1)
            return total

        def flush_pending(carry_overlap: bool = False) -> list[tuple[int, str]]:
            nonlocal chunk_idx, pending_segments, pending_kind_has_body
            if not pending_segments:
                return []
            flat_lines: list[tuple[int, str]] = []
            for seg in pending_segments:
                if not seg:
                    continue
                if flat_lines:
                    flat_lines.append((seg[0][0], ""))
                flat_lines.extend(seg)
            while flat_lines and not flat_lines[0][1].strip():
                flat_lines.pop(0)
            while flat_lines and not flat_lines[-1][1].strip():
                flat_lines.pop()
            if not flat_lines:
                pending_segments = []
                pending_kind_has_body = False
                return []

            capped_lines: list[tuple[int, str]] = []
            used_chars = 0
            for ln_no, ln_txt in flat_lines:
                sep_cost = 1 if capped_lines else 0
                if used_chars + sep_cost >= max_body:
                    break
                avail = max_body - used_chars - sep_cost
                if len(ln_txt) <= avail:
                    capped_lines.append((ln_no, ln_txt))
                    used_chars += sep_cost + len(ln_txt)
                else:
                    capped_lines.append((ln_no, ln_txt[:avail]))
                    used_chars += sep_cost + avail
                    break

            while capped_lines and not capped_lines[-1][1].strip() and len(capped_lines) > 1:
                capped_lines.pop()

            body_capped = "\n".join(t for _, t in capped_lines)
            if not body_capped.strip():
                pending_segments = []
                pending_kind_has_body = False
                return []

            actual_start = capped_lines[0][0]
            actual_end = max(actual_start, capped_lines[-1][0])
            ctx_text = f"{header}\n{body_capped}"[:eff_max_chars]
            c_hash = hashlib.sha256(ctx_text.encode("utf-8")).hexdigest()
            chunks.append(
                WikiChunk(
                    chunk_id=f"{page.page_id}#c{chunk_idx}",
                    page_id=page.page_id,
                    chunk_index=chunk_idx,
                    start_line=actual_start,
                    end_line=actual_end,
                    heading_path=heading_path,
                    contextual_text=ctx_text,
                    body_text=body_capped,
                    content_hash=c_hash,
                )
            )
            chunk_idx += 1

            tail_lines: list[tuple[int, str]] = []
            if carry_overlap and overlap_chars > 0 and body_capped:
                raw_offset = max(0, len(body_capped) - overlap_chars)
                raw_tail = body_capped[raw_offset:]
                lstrip_delta = len(raw_tail) - len(raw_tail.lstrip())
                eff_offset = raw_offset + lstrip_delta
                if eff_offset < len(body_capped):
                    cursor = 0
                    for ln_no, ln_txt in capped_lines:
                        ln_end = cursor + len(ln_txt)
                        if tail_lines:
                            tail_lines.append((ln_no, ln_txt))
                        elif eff_offset < ln_end:
                            sliced = ln_txt[max(0, eff_offset - cursor) :]
                            if sliced:
                                tail_lines.append((ln_no, sliced))
                        cursor = ln_end + 1  # +1 for '\n'

            pending_segments = []
            pending_kind_has_body = False
            return tail_lines

        for blk in blocks:
            blk_numbered = _extract_numbered_lines(blk)
            if not blk_numbered:
                continue
            blk_text_len = sum(len(t) for _, t in blk_numbered) + max(0, len(blk_numbered) - 1)
            is_heading_only = len(blk_numbered) == 1 and bool(_H123_RE.match(blk_numbered[0][1]))

            # If a pending `# Heading` plus this block exceeds `max_body`, flush heading or split block so code/table never gets truncated!
            joined_len = _segments_char_len([*pending_segments, blk_numbered])

            if blk_text_len > max_body:
                flush_pending(carry_overlap=False)
                pieces = _split_oversized_block(
                    blk,
                    max_body_chars=max_body,
                    overlap_chars=overlap_chars,
                    repeat_table_header=repeat_table_header,
                )
                for p_start, p_end, p_body in pieces:
                    p_lines = p_body.split("\n")
                    span = max(0, p_end - p_start)
                    p_numbered = [
                        (min(p_end, p_start + min(k, span)), ln_s)
                        for k, ln_s in enumerate(p_lines)
                    ]
                    if p_numbered:
                        p_numbered[-1] = (p_end, p_numbered[-1][1])
                    pending_segments = [p_numbered]
                    pending_kind_has_body = True
                    flush_pending(carry_overlap=False)
                continue

            if pending_segments and (joined_len > max_body or (pending_kind_has_body and joined_len > eff_target)):
                carry = blk.kind == "text" and pending_kind_has_body
                tail_lines = flush_pending(carry_overlap=carry)
                if tail_lines and _segments_char_len([tail_lines, blk_numbered]) <= max_body:
                    pending_segments = [tail_lines, blk_numbered]
                else:
                    pending_segments = [blk_numbered]
                pending_kind_has_body = not is_heading_only
            else:
                pending_segments.append(blk_numbered)
                if not is_heading_only:
                    pending_kind_has_body = True

        flush_pending(carry_overlap=False)

    if not chunks and (page.title or page.summary):
        header = build_contextual_header(page, page.title or page.page_id, max_header_chars=header_cap)
        body = f"# {page.title}\n{page.summary}".strip()[: max(1, eff_max_chars - len(header) - 1)]
        ctx_text = f"{header}\n{body}"[:eff_max_chars]
        c_hash = hashlib.sha256(ctx_text.encode("utf-8")).hexdigest()
        chunks.append(
            WikiChunk(
                chunk_id=f"{page.page_id}#c0",
                page_id=page.page_id,
                chunk_index=0,
                start_line=1,
                end_line=max(1, page.line_count),
                heading_path=page.title or page.page_id,
                contextual_text=ctx_text,
                body_text=body,
                content_hash=c_hash,
            )
        )

    return chunks


def check_chunks_invariants(chunks: Sequence[WikiChunk], max_chars: int = 1400) -> bool:
    return all(len(c.contextual_text) <= max_chars and 1 <= c.start_line <= c.end_line and len(c.body_text) > 0 for c in chunks)
