from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import re
from pathlib import Path

import fitz
from dotenv import load_dotenv
from supabase import create_client


BASE_DIR = Path(__file__).resolve().parent
DATASET_DIR = BASE_DIR / "dataset" / "rag_familiar"
METADATA_PATH = DATASET_DIR / "metadata.json"
CSV_PATH = DATASET_DIR / "parejas.csv"

load_dotenv(BASE_DIR / ".env", override=True)


def normalize_key(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (value or "").lower())


def sha1_file(path: Path) -> str:
    digest = hashlib.sha1()
    with path.open("rb") as fh:
        for block in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def chunks_from_pages(pages: list[str], max_chars: int = 1800, overlap: int = 220) -> list[dict]:
    chunks: list[dict] = []
    index = 0
    for page_number, page_text in enumerate(pages, start=1):
        text = re.sub(r"\s+", " ", page_text or "").strip()
        if not text:
            continue
        start = 0
        while start < len(text):
            end = min(start + max_chars, len(text))
            content = text[start:end].strip()
            if len(content) >= 120:
                chunks.append({"chunk_index": index, "pagina": page_number, "content": content})
                index += 1
            if end >= len(text):
                break
            start = max(end - overlap, start + 1)
    return chunks


def load_pairs(limit: int) -> list[dict]:
    rows: list[dict] = []
    if CSV_PATH.exists():
        with CSV_PATH.open("r", encoding="utf-8-sig", newline="") as fh:
            rows = list(csv.DictReader(fh))
    elif METADATA_PATH.exists():
        rows = json.loads(METADATA_PATH.read_text(encoding="utf-8"))
    else:
        raise FileNotFoundError("No existe metadata.json ni parejas.csv")

    complete: list[dict] = []
    for row in rows:
        state = (row.get("estado") or "").strip().upper()
        if state and state != "PAREJA_ENCONTRADA":
            continue
        key = (row.get("numero_resolucion") or "").strip()
        jurisprudencia = Path(row.get("jurisprudencia") or "").name
        auto_supremo = Path(row.get("auto_supremo") or "").name
        if not key or not jurisprudencia or not auto_supremo:
            continue
        juris_path = DATASET_DIR / "jurisprudencias" / jurisprudencia
        auto_path = DATASET_DIR / "autos_supremos" / auto_supremo
        if juris_path.exists() and auto_path.exists():
            complete.append({"pareja_key": key, "jurisprudencia": juris_path, "auto_supremo": auto_path})
        if len(complete) >= limit:
            break
    return complete


def extract_pdf(path: Path) -> tuple[list[str], str]:
    with fitz.open(path) as document:
        pages = [page.get_text() for page in document]
    return pages, "\n\n".join(pages).strip()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int, default=10)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    candidate_pairs = load_pairs(100000)
    print(f"Parejas candidatas: {len(candidate_pairs)}")
    if not candidate_pairs:
        raise SystemExit("No se encontraron parejas completas con ambos PDFs")

    prepared = []
    invalid_pairs = 0
    for pair in candidate_pairs:
        pair_items = []
        invalid_reason = None
        for tipo, path in (("auto_supremo", pair["auto_supremo"]), ("jurisprudencia", pair["jurisprudencia"])):
            pages, full_text = extract_pdf(path)
            chunks = chunks_from_pages(pages)
            if not chunks:
                invalid_reason = f"{tipo} sin texto util"
                break
            pair_items.append({"pair": pair, "tipo": tipo, "path": path, "hash": sha1_file(path), "text": full_text, "pages": len(pages), "chunks": chunks})

        if invalid_reason:
            invalid_pairs += 1
            print(f"SKIP pareja invalida: {pair['pareja_key']} | {invalid_reason}")
            continue

        prepared.extend(pair_items)
        for item in pair_items:
            print(f"{pair['pareja_key']} | {item['tipo']} | paginas={item['pages']} | chunks={len(item['chunks'])} | texto={len(item['text'])}")
        if len(prepared) // 2 >= max(1, args.limit):
            break

    print(f"Parejas validas seleccionadas: {len(prepared) // 2}; parejas invalidas omitidas: {invalid_pairs}")
    if not prepared:
        raise SystemExit("No se encontraron parejas con ambos PDFs y texto util")

    if args.dry_run:
        print("DRY RUN: no se subieron PDFs ni se insertaron registros")
        return

    url = os.getenv("SUPABASE_URL")
    key = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
    bucket = os.getenv("SUPABASE_LEGAL_BUCKET", "legal-pdfs")
    if not url or not key:
        raise SystemExit("Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY")

    sb = create_client(url, key)
    inserted = 0
    skipped = 0

    for item in prepared:
        pair_key = item["pair"]["pareja_key"]
        tipo = item["tipo"]
        existing = (
            sb.table("legal_documents")
            .select("id")
            .eq("corpus", "rag_familiar")
            .eq("pareja_key", pair_key)
            .eq("tipo_fuente", tipo)
            .limit(1)
            .execute()
        )
        if existing.data:
            print(f"SKIP duplicado: {pair_key} | {tipo}")
            skipped += 1
            continue

        existing_hash = (
            sb.table("legal_documents")
            .select("id")
            .eq("corpus", "rag_familiar")
            .eq("hash_sha1", item["hash"])
            .limit(1)
            .execute()
        )
        if existing_hash.data:
            print(f"SKIP hash duplicado: {pair_key} | {tipo}")
            skipped += 1
            continue

        storage_path = f"rag_familiar/{tipo}/{item['path'].name}"
        sb.storage.from_(bucket).upload(storage_path, item["path"].read_bytes(), {"content-type": "application/pdf", "upsert": "true"})

        year_match = re.search(r"(\d{4})", pair_key)
        year = int(year_match.group(1)) if year_match else None
        title = f"{tipo.replace('_', ' ').title()} {pair_key}"
        document = (
            sb.table("legal_documents")
            .insert({
                "title": title,
                "original_filename": item["path"].name,
                "storage_path": storage_path,
                "hash_sha1": item["hash"],
                "type": "Sentencia",
                "tipo_fuente": tipo,
                "corpus": "rag_familiar",
                "pareja_key": pair_key,
                "materia": "familiar",
                "anio": year,
                "year": year,
            })
            .select("id")
            .execute()
        )
        if not document.data:
            raise RuntimeError(f"Supabase no devolvio el documento insertado: {pair_key} | {tipo}")
        document_id = document.data[0]["id"]

        sb.table("legal_document_texts").insert({
            "document_id": document_id,
            "title": title,
            "storage_path": storage_path,
            "full_text": item["text"],
            "materia": "familiar",
            "corpus": "rag_familiar",
            "pareja_key": pair_key,
            "pagina_inicio": 1,
            "pagina_fin": item["pages"],
        }).execute()

        rows = [{
            "document_id": document_id,
            "title": title,
            "storage_path": storage_path,
            "chunk_index": chunk["chunk_index"],
            "content": chunk["content"],
            "materia": "familiar",
            "corpus": "rag_familiar",
            "pareja_key": pair_key,
            "pagina": chunk["pagina"],
            "tipo_documento": tipo,
            "anio": year,
        } for chunk in item["chunks"]]
        for start in range(0, len(rows), 100):
            sb.table("legal_document_chunks").insert(rows[start:start + 100]).execute()
        inserted += 1
        print(f"OK: {pair_key} | {tipo} | chunks={len(rows)}")

    print(f"Documentos insertados: {inserted}; omitidos por duplicado: {skipped}")


if __name__ == "__main__":
    main()
