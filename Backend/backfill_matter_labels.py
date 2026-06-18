from __future__ import annotations

import os
import logging
from collections import Counter

from dotenv import load_dotenv

from config.matters import classify_document

try:
    from supabase import create_client
except Exception:
    create_client = None


logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s :: %(message)s")
log = logging.getLogger("jurix.backfill")

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ENV_PATH = os.path.join(BASE_DIR, ".env")
load_dotenv(ENV_PATH, override=True)

SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
DOCS_TABLE = os.getenv("SUPABASE_LEGAL_TABLE", "legal_documents")
TEXTS_TABLE = os.getenv("SUPABASE_LEGAL_TEXTS_TABLE", "legal_document_texts")
CHUNKS_TABLE = os.getenv("SUPABASE_LEGAL_CHUNKS_TABLE", "legal_document_chunks")
CATEGORIES_TABLE = os.getenv("SUPABASE_LEGAL_CATEGORIES_TABLE", "legal_categories")
DOC_CATEGORIES_TABLE = os.getenv("SUPABASE_LEGAL_DOC_CATEGORIES_TABLE", "legal_document_categories")
ACTIVE_SLUGS = ("familiar", "constitucional")


def _fetch_text(
    sb,
    document_id: str,
    title: str,
    summary: str | None,
    case_number: str | None,
    original_filename: str | None,
    storage_path: str | None,
) -> str:
    text_row = (
        sb.table(TEXTS_TABLE)
        .select("full_text")
        .eq("document_id", document_id)
        .maybe_single()
        .execute()
    ).data
    full_text = (text_row or {}).get("full_text") or ""
    if full_text.strip():
        return full_text

    chunk_rows = (
        sb.table(CHUNKS_TABLE)
        .select("content,chunk_index")
        .eq("document_id", document_id)
        .order("chunk_index")
        .execute()
    ).data or []
    if chunk_rows:
        joined = "\n\n".join(
            (row.get("content") or "").strip()
            for row in chunk_rows
            if (row.get("content") or "").strip()
        )
        if joined.strip():
            return joined

    parts = [title or "", summary or "", case_number or "", original_filename or "", storage_path or ""]
    return "\n".join(part for part in parts if part).strip()


def _ensure_categories(sb) -> dict[str, str]:
    wanted = {
        "familiar": ("Materia Familiar", "Jurisprudencia y documentos de familia"),
        "constitucional": ("Materia Constitucional", "Jurisprudencia constitucional y control de derechos fundamentales"),
    }
    ids: dict[str, str] = {}

    existing = (
        sb.table(CATEGORIES_TABLE)
        .select("id,slug")
        .in_("slug", list(ACTIVE_SLUGS))
        .execute()
    ).data or []
    for row in existing:
        slug = (row.get("slug") or "").strip().lower()
        if slug:
            ids[slug] = row["id"]

    for slug, (name, description) in wanted.items():
        if slug in ids:
            continue
        created = (
            sb.table(CATEGORIES_TABLE)
            .insert({"slug": slug, "name": name, "description": description})
            .execute()
        ).data or []
        if created:
            ids[slug] = created[0]["id"]

    return ids


def main() -> None:
    if create_client is None:
        raise RuntimeError("No se pudo importar supabase")
    if not SUPABASE_URL or not SUPABASE_KEY:
        raise RuntimeError("Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en .env")

    sb = create_client(SUPABASE_URL, SUPABASE_KEY)
    category_ids = _ensure_categories(sb)

    docs = (
        sb.table(DOCS_TABLE)
        .select("id,title,summary,case_number,original_filename,storage_path,year,type,materia,submateria,tema_principal")
        .order("created_at", desc=False)
        .execute()
    ).data or []

    if not docs:
        log.warning("No se encontraron documentos en %s", DOCS_TABLE)
        return

    totals = Counter()

    for idx, doc in enumerate(docs, start=1):
        document_id = doc["id"]
        title = doc.get("title") or document_id
        text = _fetch_text(
            sb,
            document_id=document_id,
            title=title,
            summary=doc.get("summary"),
            case_number=doc.get("case_number"),
            original_filename=doc.get("original_filename"),
            storage_path=doc.get("storage_path"),
        )
        meta = classify_document(text)
        matter = meta.get("materia")
        submatter = meta.get("submateria")
        topic = meta.get("tema_principal")

        if not matter:
            totals["unclassified"] += 1
            log.info("[%s/%s] SKIP %s :: sin materia clara", idx, len(docs), title)
            continue

        payload = {
            "materia": matter,
            "submateria": submatter,
            "tema_principal": topic,
        }

        sb.table(DOCS_TABLE).update(payload).eq("id", document_id).execute()
        sb.table(TEXTS_TABLE).update({**payload, "anio": doc.get("year"), "tipo_documento": doc.get("type")}).eq("document_id", document_id).execute()
        sb.table(CHUNKS_TABLE).update({**payload, "anio": doc.get("year"), "tipo_documento": doc.get("type")}).eq("document_id", document_id).execute()

        if matter in category_ids:
            category_id = category_ids[matter]
            exists_result = (
                sb.table(DOC_CATEGORIES_TABLE)
                .select("document_id,category_id")
                .eq("document_id", document_id)
                .eq("category_id", category_id)
                .execute()
            )
            exists = bool((exists_result.data or []))
            if not exists:
                sb.table(DOC_CATEGORIES_TABLE).insert({"document_id": document_id, "category_id": category_id}).execute()

        totals[matter] += 1
        log.info("[%s/%s] OK %s => materia=%s submateria=%s tema=%s", idx, len(docs), title, matter, submatter, topic)

    log.info("Resumen backfill: %s", dict(totals))


if __name__ == "__main__":
    main()
