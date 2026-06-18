from __future__ import annotations

import os
import re
import unicodedata
from pathlib import Path
from typing import Any


def normalize_text(text: str) -> str:
    cleaned = (text or '').strip().lower()
    cleaned = unicodedata.normalize('NFKD', cleaned).encode('ascii', 'ignore').decode('ascii')
    cleaned = re.sub(r'\s+', ' ', cleaned)
    return cleaned


def coalesce_question(data: dict[str, Any]) -> str:
    return (data.get('pregunta') or data.get('content') or data.get('user_input') or '').strip()


def display_first_name(raw_name: str | None) -> str:
    if not raw_name:
        return ''
    clean = re.sub(r'\s+', ' ', raw_name).strip()
    if not clean:
        return ''
    parts = [part for part in clean.split(' ') if part]
    if not parts:
        return ''
    first = parts[0]
    return first[:1].upper() + first[1:]


def extract_display_name(data: dict[str, Any]) -> str:
    if not data:
        return ''
    direct = data.get('display_name') or data.get('user_name') or data.get('name')
    if isinstance(direct, str) and direct.strip():
        return direct.strip()

    user = data.get('user') or data.get('profile') or {}
    if isinstance(user, dict):
        nested = user.get('display_name') or user.get('name') or user.get('full_name')
        if isinstance(nested, str) and nested.strip():
            return nested.strip()

    return ''


def history_to_text(history: list[dict[str, Any]] | None, max_turns: int = 20) -> str:
    if not history:
        return ''
    return '\n'.join(
        f"{(message.get('role') or '').upper()}: {(message.get('content') or '').strip()}"
        for message in history[-max_turns:]
    )


def mentions_scp_reference(text: str) -> bool:
    return bool(re.search(r'SCP[\s/_-]*0*\d{1,4}[\s/_-]*\d{4}', text or '', re.IGNORECASE))


def safe_join_under(base_dir: str | Path, relative_path: str) -> str | None:
    if not relative_path:
        return None

    safe = os.path.normpath(relative_path).strip()
    if safe.startswith('..') or os.path.isabs(safe) or safe.startswith(('/', '\\')):
        return None

    base_abs = os.path.abspath(str(base_dir))
    full_abs = os.path.abspath(os.path.join(base_abs, safe))
    if not (full_abs == base_abs or full_abs.startswith(base_abs + os.sep)):
        return None

    return full_abs
