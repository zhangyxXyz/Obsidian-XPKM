"""Zero-dependency YAML subset parser/dumper with strict duplicate-key & YAML-1.2 parity across PyYAML and builtin fallback."""

from __future__ import annotations

import datetime
import json
import re
from pathlib import Path
from typing import Any

try:
    import yaml as _pyyaml  # type: ignore
except ImportError:  # pragma: no cover
    _pyyaml = None


class YamlParseError(ValueError):
    """Raised when YAML content is syntactically invalid or uses disallowed duplicate keys / unsupported constructs."""


def has_pyyaml() -> bool:
    return _pyyaml is not None


_YAML12_BOOL_RE = re.compile(r"^(?:true|True|TRUE|false|False|FALSE)$")
_YAML12_INT_RE = re.compile(r"^(?:[+-]?[0-9]+|0o[0-7]+|0x[0-9a-fA-F]+)$")
_YAML12_FLOAT_RE = re.compile(r"^[+-]?(?:(?:\.[0-9]+|[0-9]+\.[0-9]*)(?:[eE][+-]?[0-9]+)?|[0-9]+[eE][+-]?[0-9]+)$")


def _parse_yaml12_int(raw: str) -> int:
    if raw.startswith(("0o", "0O")):
        return int(raw[2:], 8)
    if raw.startswith(("0x", "0X")):
        return int(raw[2:], 16)
    return int(raw, 10)


if _pyyaml is not None:
    _STRIPPED_YAML11_TAGS = {
        "tag:yaml.org,2002:bool",
        "tag:yaml.org,2002:int",
        "tag:yaml.org,2002:float",
    }

    class _StrictYaml12SafeLoader(_pyyaml.SafeLoader):  # type: ignore[misc]
        """PyYAML SafeLoader hardened with duplicate-key rejection and YAML 1.2 Core Schema scalar parity."""

        yaml_implicit_resolvers = {
            k: [(tag, rx) for (tag, rx) in v if tag not in _STRIPPED_YAML11_TAGS]
            for k, v in _pyyaml.SafeLoader.yaml_implicit_resolvers.items()
        }
        yaml_constructors = dict(_pyyaml.SafeLoader.yaml_constructors)

    _StrictYaml12SafeLoader.add_implicit_resolver(
        "tag:yaml.org,2002:bool",
        _YAML12_BOOL_RE,
        list("tTfF"),
    )
    _StrictYaml12SafeLoader.add_implicit_resolver(
        "tag:yaml.org,2002:int",
        _YAML12_INT_RE,
        list("+-0123456789"),
    )
    _StrictYaml12SafeLoader.add_implicit_resolver(
        "tag:yaml.org,2002:float",
        _YAML12_FLOAT_RE,
        list("+-.0123456789"),
    )

    def _construct_yaml12_int(loader: Any, node: Any) -> int:
        return _parse_yaml12_int(str(loader.construct_scalar(node)))

    def _construct_yaml12_float(loader: Any, node: Any) -> float:
        return float(str(loader.construct_scalar(node)))

    def _construct_mapping_no_dups(loader: Any, node: Any, deep: bool = False) -> dict[str, Any]:
        loader.flatten_mapping(node)
        mapping: dict[str, Any] = {}
        for key_node, value_node in node.value:
            key = loader.construct_object(key_node, deep=deep)
            key_str = str(key)
            if key_str in mapping:
                raise YamlParseError(f"Duplicate YAML mapping key {key_str!r} is forbidden")
            mapping[key_str] = loader.construct_object(value_node, deep=deep)
        return mapping

    _StrictYaml12SafeLoader.add_constructor("tag:yaml.org,2002:int", _construct_yaml12_int)
    _StrictYaml12SafeLoader.add_constructor("tag:yaml.org,2002:float", _construct_yaml12_float)
    _StrictYaml12SafeLoader.add_constructor(
        _pyyaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG,
        _construct_mapping_no_dups,
    )

    class _StrictYaml12SafeDumper(_pyyaml.SafeDumper):  # type: ignore[misc]
        """Ensure dumped strings like '012', '08', or '1e3' remain quoted under YAML 1.2 Core Schema rules."""

        yaml_implicit_resolvers = {
            k: [(tag, rx) for (tag, rx) in v if tag not in _STRIPPED_YAML11_TAGS]
            for k, v in _pyyaml.SafeDumper.yaml_implicit_resolvers.items()
        }

    _StrictYaml12SafeDumper.add_implicit_resolver("tag:yaml.org,2002:bool", _YAML12_BOOL_RE, list("tTfF"))
    _StrictYaml12SafeDumper.add_implicit_resolver("tag:yaml.org,2002:int", _YAML12_INT_RE, list("+-0123456789"))
    _StrictYaml12SafeDumper.add_implicit_resolver("tag:yaml.org,2002:float", _YAML12_FLOAT_RE, list("+-.0123456789"))


def _normalize_loaded_dates(obj: Any) -> Any:
    """Ensure PyYAML datetime.date/datetime values become ISO strings matching yaml_lite."""
    if isinstance(obj, datetime.datetime):
        return obj.isoformat()
    if isinstance(obj, datetime.date):
        return obj.isoformat()
    if isinstance(obj, dict):
        return {str(k): _normalize_loaded_dates(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_normalize_loaded_dates(v) for v in obj]
    return obj


def strip_inline_comment(line: str) -> str:
    """Strip unquoted `# ...` comment when `#` is at start or preceded by whitespace."""
    in_single = False
    in_double = False
    escaped = False
    for i, ch in enumerate(line):
        if escaped:
            escaped = False
            continue
        if in_double and ch == "\\":
            escaped = True
            continue
        if ch == "'" and not in_double:
            in_single = not in_single
        elif ch == '"' and not in_single:
            in_double = not in_double
        elif ch == "#" and not in_single and not in_double:
            if i == 0 or line[i - 1] in (" ", "\t"):
                return line[:i].rstrip()
    return line.rstrip()


def _split_top_level(text: str, sep: str = ",") -> list[str]:
    """Split flow collection items by `sep` ignoring separators inside quotes or nested brackets/braces."""
    parts: list[str] = []
    buf: list[str] = []
    in_single = False
    in_double = False
    escaped = False
    depth_sq = 0
    depth_cb = 0
    for ch in text:
        if escaped:
            buf.append(ch)
            escaped = False
            continue
        if in_double and ch == "\\":
            buf.append(ch)
            escaped = True
            continue
        if ch == "'" and not in_double:
            in_single = not in_single
            buf.append(ch)
            continue
        if ch == '"' and not in_single:
            in_double = not in_double
            buf.append(ch)
            continue
        if not in_single and not in_double:
            if ch == "[":
                depth_sq += 1
            elif ch == "]":
                depth_sq -= 1
                if depth_sq < 0:
                    raise YamlParseError(f"Unbalanced ']' in flow YAML: {text!r}")
            elif ch == "{":
                depth_cb += 1
            elif ch == "}":
                depth_cb -= 1
                if depth_cb < 0:
                    raise YamlParseError(f"Unbalanced '}}' in flow YAML: {text!r}")
            elif ch == sep and depth_sq == 0 and depth_cb == 0:
                parts.append("".join(buf).strip())
                buf = []
                continue
        buf.append(ch)
    if in_single or in_double or depth_sq != 0 or depth_cb != 0:
        raise YamlParseError(f"Unclosed quote or bracket in YAML expression: {text!r}")
    tail = "".join(buf).strip()
    if tail or parts:
        if tail != "":
            parts.append(tail)
    return parts


def _split_key_value(line: str) -> tuple[str, str] | None:
    """Split `key: value` at the first unquoted/unnested `:` followed by whitespace or EOL."""
    in_single = False
    in_double = False
    escaped = False
    depth_sq = 0
    depth_cb = 0
    for i, ch in enumerate(line):
        if escaped:
            escaped = False
            continue
        if in_double and ch == "\\":
            escaped = True
            continue
        if ch == "'" and not in_double:
            in_single = not in_single
            continue
        if ch == '"' and not in_single:
            in_double = not in_double
            continue
        if not in_single and not in_double:
            if ch == "[":
                depth_sq += 1
            elif ch == "]":
                depth_sq = max(0, depth_sq - 1)
            elif ch == "{":
                depth_cb += 1
            elif ch == "}":
                depth_cb = max(0, depth_cb - 1)
            elif ch == ":" and depth_sq == 0 and depth_cb == 0:
                if i + 1 == len(line) or line[i + 1] in (" ", "\t"):
                    key_raw = line[:i].strip()
                    val_raw = line[i + 1 :].strip()
                    if not key_raw:
                        raise YamlParseError(f"Empty mapping key in line: {line!r}")
                    if key_raw == "<<":
                        raise YamlParseError("YAML merge key '<<' is not supported in strict XPKM YAML subset")
                    return (_unquote_key(key_raw), val_raw)
    return None


def _unquote_key(k: str) -> str:
    if len(k) >= 2 and k[0] == '"' and k[-1] == '"':
        return json.loads(k)
    if len(k) >= 2 and k[0] == "'" and k[-1] == "'":
        return k[1:-1].replace("''", "'")
    return k


_INT_RE = _YAML12_INT_RE
_FLOAT_RE = _YAML12_FLOAT_RE


def _parse_scalar(val: str) -> Any:
    if val == "" or val in ("null", "Null", "NULL", "~"):
        return None
    if val in ("true", "True", "TRUE"):
        return True
    if val in ("false", "False", "FALSE"):
        return False
    if val.startswith(("&", "*", "!")):
        raise YamlParseError(f"YAML anchors/aliases/tags ({val!r}) are not supported in strict XPKM YAML subset")
    if val.startswith("[") and val.endswith("]"):
        inner = val[1:-1].strip()
        if not inner:
            return []
        return [_parse_scalar(item) for item in _split_top_level(inner, ",")]
    if val.startswith("{") and val.endswith("}"):
        inner = val[1:-1].strip()
        if not inner:
            return {}
        out: dict[str, Any] = {}
        for item in _split_top_level(inner, ","):
            kv = _split_key_value(item)
            if kv is None:
                raise YamlParseError(f"Invalid flow mapping entry: {item!r}")
            if kv[0] in out:
                raise YamlParseError(f"Duplicate YAML mapping key {kv[0]!r} in flow mapping")
            out[kv[0]] = _parse_scalar(kv[1])
        return out
    if val.startswith('"'):
        if not val.endswith('"') or len(val) < 2:
            raise YamlParseError(f"Unclosed double-quoted string: {val!r}")
        try:
            return json.loads(val)
        except json.JSONDecodeError as exc:
            raise YamlParseError(f"Invalid double-quoted string {val!r}: {exc}") from exc
    if val.startswith("'"):
        if not val.endswith("'") or len(val) < 2:
            raise YamlParseError(f"Unclosed single-quoted string: {val!r}")
        return val[1:-1].replace("''", "'")
    if ("[" in val or "{" in val) and (val.startswith("[") or val.startswith("{")):
        raise YamlParseError(f"Unclosed flow collection: {val!r}")
    if _INT_RE.match(val):
        return _parse_yaml12_int(val)
    if _FLOAT_RE.match(val):
        return float(val)
    return val


def parse_yaml_lite(text: str) -> Any:
    """Built-in deterministic parser for YAML subset (mappings, sequences, flow, multiline scalars) with duplicate-key rejection."""
    raw_lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    entries: list[tuple[int, str, int, str]] = []
    in_doc = False
    after_end_marker = False
    for idx, orig in enumerate(raw_lines, start=1):
        if "\t" in orig[: len(orig) - len(orig.lstrip(" \t"))]:
            raise YamlParseError(f"Tab indentation is not allowed in YAML (line {idx})")
        cleaned = strip_inline_comment(orig)
        stripped = cleaned.strip()
        if not stripped:
            if not after_end_marker:
                entries.append((-1, "", idx, orig))
            continue
        if after_end_marker:
            raise YamlParseError(f"Multiple YAML documents or trailing content after '...' at line {idx}")
        if stripped == "---":
            if in_doc:
                raise YamlParseError(f"Multiple YAML documents ('---') are not supported at line {idx}")
            in_doc = True
            continue
        if stripped == "...":
            after_end_marker = True
            continue
        in_doc = True
        indent = len(cleaned) - len(cleaned.lstrip(" "))
        entries.append((indent, stripped, idx, orig))

    non_empty = [e for e in entries if e[0] >= 0]
    if not non_empty:
        return None

    pos = 0

    def peek_next_non_empty(start: int) -> int:
        j = start
        while j < len(entries) and entries[j][0] < 0:
            j += 1
        return j

    def parse_block_scalar(parent_indent: int, style: str) -> str:
        nonlocal pos
        chomp_strip = "-" in style
        chomp_keep = "+" in style
        folded = style.startswith(">")
        block_lines: list[str] = []
        content_indent: int | None = None
        while pos < len(entries):
            _, _, _, orig = entries[pos]
            raw_indent = len(orig) - len(orig.lstrip(" "))
            if orig.strip() == "":
                block_lines.append("")
                pos += 1
                continue
            if raw_indent <= parent_indent:
                break
            if content_indent is None:
                content_indent = raw_indent
            if raw_indent < content_indent:
                break
            block_lines.append(orig[content_indent:])
            pos += 1
        trailing_empties = 0
        while block_lines and block_lines[-1] == "":
            block_lines.pop()
            trailing_empties += 1
        if folded:
            paragraphs: list[str] = []
            cur: list[str] = []
            for bl in block_lines:
                if bl == "":
                    if cur:
                        paragraphs.append(" ".join(cur))
                        cur = []
                    paragraphs.append("")
                else:
                    cur.append(bl)
            if cur:
                paragraphs.append(" ".join(cur))
            res = "\n".join(paragraphs)
        else:
            res = "\n".join(block_lines)
        if chomp_keep:
            res += "\n" * (1 + trailing_empties)
        elif not chomp_strip and block_lines:
            res += "\n"
        return res

    def parse_node(min_indent: int) -> Any:
        nonlocal pos
        pos = peek_next_non_empty(pos)
        if pos >= len(entries):
            return None
        ind, content, _, _ = entries[pos]
        if ind < min_indent:
            return None
        if content == "-" or content.startswith("- "):
            return parse_sequence(ind)
        if _split_key_value(content) is not None:
            return parse_mapping(ind)
        pos += 1
        return _parse_scalar(content)

    def parse_sequence(seq_indent: int) -> list[Any]:
        nonlocal pos
        items: list[Any] = []
        while True:
            nxt = peek_next_non_empty(pos)
            if nxt >= len(entries):
                break
            ind, content, line_no, _ = entries[nxt]
            if ind < seq_indent:
                break
            if ind > seq_indent:
                raise YamlParseError(f"Unexpected indentation {ind} > {seq_indent} at line {line_no}")
            if not (content == "-" or content.startswith("- ")):
                break
            pos = nxt + 1
            rest = content[1:].strip() if content != "-" else ""
            if not rest:
                child = parse_node(seq_indent + 1)
                items.append(child)
            elif rest in ("|", "|-", "|+", ">", ">-", ">+"):
                items.append(parse_block_scalar(seq_indent, rest))
            else:
                kv = _split_key_value(rest)
                if kv is not None and not (rest.startswith('"') or rest.startswith("'")):
                    item_indent = ind + 2
                    sub_map: dict[str, Any] = {}
                    k0, v0 = kv
                    if v0 == "":
                        sub_map[k0] = parse_node(item_indent + 1)
                    elif v0 in ("|", "|-", "|+", ">", ">-", ">+"):
                        sub_map[k0] = parse_block_scalar(item_indent, v0)
                    else:
                        sub_map[k0] = _parse_scalar(v0)
                    while True:
                        nxt2 = peek_next_non_empty(pos)
                        if nxt2 >= len(entries):
                            break
                        ind2, content2, ln2, _ = entries[nxt2]
                        if ind2 < item_indent:
                            break
                        if ind2 != item_indent:
                            raise YamlParseError(f"Invalid indentation inside sequence dict at line {ln2}")
                        kv2 = _split_key_value(content2)
                        if kv2 is None:
                            break
                        if kv2[0] in sub_map:
                            raise YamlParseError(f"Duplicate YAML mapping key {kv2[0]!r} at line {ln2}")
                        pos = nxt2 + 1
                        if kv2[1] == "":
                            sub_map[kv2[0]] = parse_node(item_indent + 1)
                        elif kv2[1] in ("|", "|-", "|+", ">", ">-", ">+"):
                            sub_map[kv2[0]] = parse_block_scalar(item_indent, kv2[1])
                        else:
                            sub_map[kv2[0]] = _parse_scalar(kv2[1])
                    items.append(sub_map)
                else:
                    items.append(_parse_scalar(rest))
        return items

    def parse_mapping(map_indent: int) -> dict[str, Any]:
        nonlocal pos
        result: dict[str, Any] = {}
        while True:
            nxt = peek_next_non_empty(pos)
            if nxt >= len(entries):
                break
            ind, content, line_no, _ = entries[nxt]
            if ind < map_indent:
                break
            if ind > map_indent:
                raise YamlParseError(f"Unexpected indentation {ind} > {map_indent} at line {line_no}")
            if content == "-" or content.startswith("- "):
                break
            kv = _split_key_value(content)
            if kv is None:
                raise YamlParseError(f"Expected 'key: value' mapping entry at line {line_no}: {content!r}")
            key, val_str = kv
            if key in result:
                raise YamlParseError(f"Duplicate YAML mapping key {key!r} at line {line_no}")
            pos = nxt + 1
            if val_str in ("|", "|-", "|+", ">", ">-", ">+"):
                result[key] = parse_block_scalar(map_indent, val_str)
            elif val_str == "":
                nxt_child = peek_next_non_empty(pos)
                if nxt_child < len(entries):
                    c_ind, c_content, _, _ = entries[nxt_child]
                    if c_ind > map_indent:
                        result[key] = parse_node(map_indent + 1)
                    elif c_ind == map_indent and (c_content == "-" or c_content.startswith("- ")):
                        result[key] = parse_sequence(map_indent)
                    else:
                        result[key] = None
                else:
                    result[key] = None
            else:
                result[key] = _parse_scalar(val_str)
        return result

    root = parse_node(0)
    rem = peek_next_non_empty(pos)
    if rem < len(entries):
        raise YamlParseError(f"Trailing unparsed YAML content at line {entries[rem][2]}: {entries[rem][1]!r}")
    return root


def _format_scalar(val: Any) -> str:
    if val is None:
        return "null"
    if isinstance(val, bool):
        return "true" if val else "false"
    if isinstance(val, (int, float)):
        return str(val)
    s = str(val)
    if (
        s == ""
        or s != s.strip()
        or any(ch in s for ch in (":", "#", "[", "]", "{", "}", ",", '"', "'", "\n", "\r", "&", "*", "!", "|", ">", "%", "@"))
        or s in ("true", "false", "True", "False", "TRUE", "FALSE", "null", "Null", "NULL", "~", "yes", "no", "on", "off")
        or _INT_RE.match(s)
        or _FLOAT_RE.match(s)
    ):
        return json.dumps(s, ensure_ascii=False)
    return s


def dump_yaml_lite(data: Any, indent: int = 0) -> str:
    """Serialize Python nested dicts/lists/scalars to clean UTF-8 YAML."""
    pad = " " * indent
    if isinstance(data, dict):
        if not data:
            return f"{pad}{{}}\n"
        lines: list[str] = []
        for k, v in data.items():
            k_str = _format_scalar(str(k)) if ":" in str(k) or " " in str(k) else str(k)
            if isinstance(v, dict):
                if not v:
                    lines.append(f"{pad}{k_str}: {{}}")
                else:
                    lines.append(f"{pad}{k_str}:")
                    lines.append(dump_yaml_lite(v, indent + 2).rstrip("\n"))
            elif isinstance(v, list):
                if not v:
                    lines.append(f"{pad}{k_str}: []")
                else:
                    lines.append(f"{pad}{k_str}:")
                    for item in v:
                        if isinstance(item, (dict, list)):
                            sub = dump_yaml_lite(item, indent + 4).lstrip(" ")
                            lines.append(f"{pad}  - {sub.rstrip()}")
                        else:
                            lines.append(f"{pad}  - {_format_scalar(item)}")
            else:
                lines.append(f"{pad}{k_str}: {_format_scalar(v)}")
        return "\n".join(lines) + "\n"
    if isinstance(data, list):
        if not data:
            return f"{pad}[]\n"
        lines = []
        for item in data:
            if isinstance(item, (dict, list)):
                sub = dump_yaml_lite(item, indent + 2).lstrip(" ")
                lines.append(f"{pad}- {sub.rstrip()}")
            else:
                lines.append(f"{pad}- {_format_scalar(item)}")
        return "\n".join(lines) + "\n"
    return f"{pad}{_format_scalar(data)}\n"


def load_yaml(text: str, *, force_builtin: bool = False) -> Any:
    """Parse YAML string using hardened YAML-1.2 PyYAML loader when installed, falling back to parse_yaml_lite."""
    if not force_builtin and _pyyaml is not None:
        if "<<" in text:
            # Guard against YAML merge key ambiguity before loading
            for ln in text.splitlines():
                if strip_inline_comment(ln).lstrip().startswith("<<:"):
                    raise YamlParseError("YAML merge key '<<' is not supported in strict XPKM YAML subset")
        try:
            loaded = _pyyaml.load(text, Loader=_StrictYaml12SafeLoader)
        except YamlParseError:
            raise
        except Exception as exc:
            raise YamlParseError(str(exc)) from exc
        return _normalize_loaded_dates(loaded)
    return parse_yaml_lite(text)


def load_yaml_file(path: Path, *, force_builtin: bool = False) -> Any:
    raw = path.read_bytes()
    if raw.startswith(b"\xef\xbb\xbf"):
        raw = raw[3:]
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise YamlParseError(f"Invalid UTF-8 in YAML file {path}: {exc}") from exc
    return load_yaml(text, force_builtin=force_builtin)


def dump_yaml(data: Any, *, force_builtin: bool = False) -> str:
    if not force_builtin and _pyyaml is not None:
        return _pyyaml.dump(
            data,
            Dumper=_StrictYaml12SafeDumper,
            allow_unicode=True,
            sort_keys=False,
            default_flow_style=False,
        )
    return dump_yaml_lite(data)
