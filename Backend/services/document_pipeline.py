from __future__ import annotations

import os
import re
from typing import Any

import fitz

from config.matters import classify_document, infer_submatter, infer_topic, normalize_matter, ACTIVE_MATTERS


def normalize_extracted_text(text: str) -> str:
    """Limpia el texto extra?do sin resumirlo ni reinterpretarlo."""
    if not text:
        return ""

    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = text.replace("\x00", " ")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()



def extract_text_from_pdf_bytes(pdf_bytes: bytes) -> str:
    pages: list[str] = []
    with fitz.open(stream=pdf_bytes, filetype="pdf") as doc:
        for page in doc:
            pages.append(page.get_text())
    return normalize_extracted_text("\n".join(pages))



def split_text_into_chunks(text: str, max_chars: int = 1800, min_chars: int = 250) -> list[str]:
    """Parte el texto completo en bloques razonables para RAG."""
    if not text:
        return []

    blocks = [b.strip() for b in re.split(r"\n\s*\n", text) if b.strip()]
    chunks: list[str] = []
    current = ""

    for block in blocks:
        candidate = block if not current else f"{current}\n\n{block}"
        if len(candidate) <= max_chars:
            current = candidate
            continue

        if current and len(current) >= min_chars:
            chunks.append(current.strip())
            current = block
            continue

        sentences = re.split(r"(?<=[\.!?])\s+", block)
        temp = current.strip()
        for sentence in sentences:
            sentence = sentence.strip()
            if not sentence:
                continue
            sentence_candidate = sentence if not temp else f"{temp} {sentence}"
            if len(sentence_candidate) <= max_chars:
                temp = sentence_candidate
            else:
                if temp:
                    chunks.append(temp.strip())
                temp = sentence
        current = temp

    if current.strip():
        chunks.append(current.strip())

    return [c for c in chunks if len(c) >= min_chars]



def download_storage_bytes(sb: Any, bucket: str, storage_path: str) -> bytes:
    if not bucket:
        raise ValueError("Falta SUPABASE_LEGAL_BUCKET")
    if not storage_path:
        raise ValueError("El documento no tiene storage_path")
    return sb.storage.from_(bucket).download(storage_path)



def save_local_txt(text: str, title: str, directory: str | None) -> str | None:
    if not directory:
        return None

    os.makedirs(directory, exist_ok=True)
    safe_name = re.sub(r"[^A-Za-z0-9._-]+", "_", (title or "documento")).strip("_") or "documento"
    path = os.path.join(directory, f"{safe_name}.txt")
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(text)
    return path



def process_legal_document(
    sb: Any,
    document_id: str,
    bucket: str,
    documents_table: str = "legal_documents",
    texts_table: str = "legal_document_texts",
    chunks_table: str = "legal_document_chunks",
    local_txt_dir: str | None = None,
    forced_materia: str | None = None,
    forced_submateria: str | None = None,
    forced_tema_principal: str | None = None,
) -> dict[str, Any]:
    if sb is None:
        raise RuntimeError("Supabase no configurado")

    doc_result = (
        sb.table(documents_table)
        .select("id,title,storage_path,year,type,tags,summary,case_number,original_filename")
        .eq("id", document_id)
        .maybe_single()
        .execute()
    )
    document = doc_result.data
    if not document:
        raise ValueError("Documento no encontrado")

    pdf_bytes = download_storage_bytes(sb, bucket=bucket, storage_path=document["storage_path"])
    full_text = extract_text_from_pdf_bytes(pdf_bytes)
    if not full_text:
        raise ValueError("No se pudo extraer texto del PDF")

    chunks = split_text_into_chunks(full_text)
    if not chunks:
        raise ValueError("No se pudieron generar chunks utiles")

    classification_text = "\n".join(
        [
            document.get("title") or "",
            document.get("summary") or "",
            document.get("case_number") or "",
            document.get("original_filename") or "",
            document.get("storage_path") or "",
            full_text[:15000],
        ]
    )
    doc_meta = classify_document(classification_text)

    if forced_materia:
        forced = normalize_matter(forced_materia)
        if forced not in ACTIVE_MATTERS:
            raise ValueError("La materia indicada no es valida")
        doc_meta["materia"] = forced
        doc_meta["submateria"] = (
            normalize_matter(forced_submateria) if forced_submateria else infer_submatter(classification_text, matter=forced)
        )
        doc_meta["tema_principal"] = forced_tema_principal or infer_topic(classification_text, matter=forced)
    elif forced_submateria or forced_tema_principal:
        if forced_submateria:
            doc_meta["submateria"] = normalize_matter(forced_submateria)
        if forced_tema_principal:
            doc_meta["tema_principal"] = forced_tema_principal.strip()

    sb.table(documents_table).update({
        "materia": doc_meta.get("materia"),
        "submateria": doc_meta.get("submateria"),
        "tema_principal": doc_meta.get("tema_principal"),
        "anio": document.get("year"),
        "tipo_documento": document.get("type"),
    }).eq("id", document_id).execute()

    sb.table(texts_table).delete().eq("document_id", document_id).execute()
    sb.table(chunks_table).delete().eq("document_id", document_id).execute()

    sb.table(texts_table).insert({
        "document_id": document_id,
        "title": document.get("title"),
        "storage_path": document.get("storage_path"),
        "full_text": full_text,
        "materia": doc_meta.get("materia"),
        "submateria": doc_meta.get("submateria"),
        "tema_principal": doc_meta.get("tema_principal"),
        "tipo_documento": document.get("type"),
        "anio": document.get("year"),
    }).execute()

    rows = [
        {
            "document_id": document_id,
            "title": document.get("title"),
            "storage_path": document.get("storage_path"),
            "chunk_index": idx,
            "content": chunk,
            "materia": doc_meta.get("materia"),
            "submateria": doc_meta.get("submateria"),
            "tema_principal": doc_meta.get("tema_principal"),
            "tipo_documento": document.get("type"),
            "anio": document.get("year"),
        }
        for idx, chunk in enumerate(chunks)
    ]

    batch_size = 100
    for start in range(0, len(rows), batch_size):
        sb.table(chunks_table).insert(rows[start:start + batch_size]).execute()

    local_path = save_local_txt(full_text, document.get("title") or document_id, local_txt_dir)

    return {
        "document_id": document_id,
        "title": document.get("title"),
        "storage_path": document.get("storage_path"),
        "materia": doc_meta.get("materia"),
        "submateria": doc_meta.get("submateria"),
        "tema_principal": doc_meta.get("tema_principal"),
        "chars": len(full_text),
        "chunks": len(chunks),
        "local_txt_path": local_path,
    }
