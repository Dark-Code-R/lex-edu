from __future__ import annotations

import os
import logging

from dotenv import load_dotenv

from document_pipeline import process_legal_document
from rag_engine import rebuild_index

try:
    from supabase import create_client
except Exception:
    create_client = None


logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s :: %(message)s",
)
log = logging.getLogger("lexedu.batch")


BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ENV_PATH = os.path.join(BASE_DIR, ".env")
load_dotenv(ENV_PATH, override=True)

SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
SUPABASE_LEGAL_BUCKET = os.getenv("SUPABASE_LEGAL_BUCKET", "legal-documents")
SUPABASE_LEGAL_TABLE = os.getenv("SUPABASE_LEGAL_TABLE", "legal_documents")
SUPABASE_LEGAL_TEXTS_TABLE = os.getenv("SUPABASE_LEGAL_TEXTS_TABLE", "legal_document_texts")
SUPABASE_LEGAL_CHUNKS_TABLE = os.getenv("SUPABASE_LEGAL_CHUNKS_TABLE", "legal_document_chunks")
LOCAL_EXTRACTED_TXT_DIR = os.path.join(BASE_DIR, "dataset", "txt")


def main() -> None:
    if create_client is None:
        raise RuntimeError("No se pudo importar supabase")
    if not SUPABASE_URL or not SUPABASE_KEY:
        raise RuntimeError("Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en .env")

    sb = create_client(SUPABASE_URL, SUPABASE_KEY)

    result = (
        sb.table(SUPABASE_LEGAL_TABLE)
        .select("id,title,storage_path")
        .order("created_at", desc=False)
        .execute()
    )
    documents = result.data or []
    if not documents:
        log.warning("No se encontraron documentos en %s", SUPABASE_LEGAL_TABLE)
        return

    processed = 0
    failed = 0

    for idx, document in enumerate(documents, start=1):
        document_id = document["id"]
        title = document.get("title") or document_id
        try:
            summary = process_legal_document(
                sb=sb,
                document_id=document_id,
                bucket=SUPABASE_LEGAL_BUCKET,
                documents_table=SUPABASE_LEGAL_TABLE,
                texts_table=SUPABASE_LEGAL_TEXTS_TABLE,
                chunks_table=SUPABASE_LEGAL_CHUNKS_TABLE,
                local_txt_dir=LOCAL_EXTRACTED_TXT_DIR,
            )
            processed += 1
            log.info(
                "[%s/%s] OK %s | chars=%s chunks=%s",
                idx,
                len(documents),
                title,
                summary["chars"],
                summary["chunks"],
            )
        except Exception as exc:
            failed += 1
            log.exception("[%s/%s] ERROR %s :: %s", idx, len(documents), title, exc)

    total_chunks = rebuild_index()
    log.info(
        "Proceso finalizado. processed=%s failed=%s indexed_chunks=%s",
        processed,
        failed,
        total_chunks,
    )


if __name__ == "__main__":
    main()
