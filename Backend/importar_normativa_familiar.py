from __future__ import annotations

import argparse
import hashlib
import os
import re
from pathlib import Path

import fitz
from dotenv import load_dotenv
from supabase import create_client


BASE_DIR = Path(__file__).resolve().parent
DATASET_DIR = BASE_DIR / "dataset" / "normativa_rag_bolivia"
TEXT_DATASET_DIR = BASE_DIR / "dataset" / "txt"
BUCKET = "legal-pdfs"
CORPUS = "normativa_familiar"

FAMILY_FILES = [
    "01_Constitucion_Politica_del_Estado_2009.pdf",
    "02_Ley_603_Codigo_de_las_Familias_y_del_Proceso_Familiar.pdf",
    "05_Ley_439_Codigo_Procesal_Civil.pdf",
    "06_Compendio_Ninez_Nino_Adolescente_Ley_548.pdf",
    "07_Ley_348_Vida_Libre_de_Violencia.pdf",
    "10_Protocolo_Actuacion_Materia_Familiar_2026.pdf",
    "11_Protocolo_Participacion_NNA_Procesos_Judiciales.pdf",
    "12_Protocolo_Juzgar_con_Perspectiva_de_Genero.pdf",
]

load_dotenv(BASE_DIR / ".env", override=True)


def file_hash(path: Path) -> str:
    digest = hashlib.sha1()
    with path.open("rb") as fh:
        for block in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def extract_pages(path: Path) -> list[str]:
    if path.suffix.lower() in {".txt", ".md"}:
        return [path.read_text(encoding="utf-8", errors="ignore")]
    with fitz.open(path) as document:
        return [page.get_text() for page in document]


def split_chunks(pages: list[str], max_chars: int = 1800, overlap: int = 220) -> list[dict]:
    chunks: list[dict] = []
    index = 0
    for page_number, raw_page in enumerate(pages, start=1):
        text = re.sub(r"\s+", " ", raw_page or "").strip()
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


def document_type(filename: str) -> str:
    normalized = filename.lower()
    if "codigo" in normalized or "compendio" in normalized:
        return "Código"
    if "ley_" in normalized or "constitucion" in normalized:
        return "Ley"
    return "Otro"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    prepared: list[dict] = []
    for filename in FAMILY_FILES:
        path = DATASET_DIR / filename
        # La copia PDF de la Ley 603 está escaneada; usamos su extracción TXT
        # verificada cuando existe, conservando el nombre jurídico original.
        if filename.startswith("02_Ley_603"):
            text_path = TEXT_DATASET_DIR / "02_Ley_603_Codigo_de_las_Familias_y_del_Proceso_Familiar.txt"
            if text_path.exists():
                path = text_path
        if not path.exists():
            print(f"SKIP archivo faltante: {filename}")
            continue
        pages = extract_pages(path)
        chunks = split_chunks(pages)
        if not chunks:
            print(f"SKIP sin texto util: {filename}")
            continue
        full_text = "\n\n".join(page.strip() for page in pages if page.strip())
        prepared.append({
            "path": path,
            "pages": len(pages),
            "chunks": chunks,
            "text": full_text,
            "hash": file_hash(path),
        })
        print(f"{filename} | paginas={len(pages)} | chunks={len(chunks)} | texto={len(full_text)}")

    print(f"Normas familiares listas: {len(prepared)}")
    if args.dry_run:
        print("DRY RUN: no se subieron normas ni se insertaron registros")
        return

    url = os.getenv("SUPABASE_URL")
    key = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
    bucket = os.getenv("SUPABASE_LEGAL_BUCKET", BUCKET)
    if not url or not key:
        raise SystemExit("Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY")

    sb = create_client(url, key)
    inserted = 0
    skipped = 0

    for item in prepared:
        path = item["path"]
        existing = (
            sb.table("legal_documents")
            .select("id")
            .eq("corpus", CORPUS)
            .eq("hash_sha1", item["hash"])
            .limit(1)
            .execute()
        )
        if existing.data:
            print(f"SKIP duplicado: {path.name}")
            skipped += 1
            continue

        storage_path = f"{CORPUS}/{path.name}"
        content_type = "text/plain" if path.suffix.lower() == ".txt" else "application/pdf"
        sb.storage.from_(bucket).upload(
            storage_path,
            path.read_bytes(),
            {"content-type": content_type, "upsert": "true"},
        )

        title = path.stem.replace("_", " ")
        inserted_document = (
            sb.table("legal_documents")
            .insert({
                "title": title,
                "original_filename": path.name,
                "storage_path": storage_path,
                "hash_sha1": item["hash"],
                "type": document_type(path.name),
                "tipo_fuente": "norma",
                "corpus": CORPUS,
                "materia": "familiar",
                "anio": 2026 if "2026" in path.name else None,
                "year": 2026 if "2026" in path.name else None,
            })
            .select("id")
            .execute()
        )
        if not inserted_document.data:
            raise RuntimeError(f"No se pudo insertar la norma: {path.name}")
        document_id = inserted_document.data[0]["id"]

        sb.table("legal_document_texts").insert({
            "document_id": document_id,
            "title": title,
            "storage_path": storage_path,
            "full_text": item["text"],
            "materia": "familiar",
            "corpus": CORPUS,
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
            "corpus": CORPUS,
            "pagina": chunk["pagina"],
            "tipo_documento": "norma",
            "anio": 2026 if "2026" in path.name else None,
        } for chunk in item["chunks"]]

        for start in range(0, len(rows), 100):
            sb.table("legal_document_chunks").insert(rows[start:start + 100]).execute()

        inserted += 1
        print(f"OK: {path.name} | chunks={len(rows)}")

    print(f"Normas insertadas: {inserted}; omitidas por duplicado: {skipped}")


if __name__ == "__main__":
    main()
