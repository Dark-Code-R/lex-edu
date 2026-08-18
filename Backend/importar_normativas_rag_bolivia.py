from __future__ import annotations

import argparse
import json
import mimetypes
import os
import re
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path


DEFAULT_BACKEND_URL = os.getenv("BACKEND_URL", "http://127.0.0.1:5000").rstrip("/")
DEFAULT_FOLDER = Path("dataset") / "normativa_rag_bolivia"
DEFAULT_MANIFEST = DEFAULT_FOLDER / "manifest.json"


def _clean_title(name: str) -> str:
    base = Path(name).stem
    base = re.sub(r"[_-]+", " ", base)
    base = re.sub(r"\s+", " ", base).strip()
    return base


def _infer_metadata(filename: str) -> dict[str, str]:
    normalized = filename.lower()

    if any(token in normalized for token in ["603", "familiar", "familia", "filiacion", "asistencia", "ninez", "niñez", "nino", "niño", "adolescente", "guarda", "tenencia", "divorcio"]):
        materia = "familiar"
    elif any(token in normalized for token in ["cpe", "constitucion", "constitucional", "tcp", "254", "025", "027", "1104"]):
        materia = "constitucional"
    elif any(token in normalized for token in ["548", "348"]):
        materia = "familiar"
    else:
        materia = "constitucional"

    if "603" in normalized:
        submateria = "codigo de las familias"
        tema = "proceso familiar"
    elif "548" in normalized or "ninez" in normalized or "niñez" in normalized or "nino" in normalized or "niño" in normalized:
        submateria = "ninez y adolescencia"
        tema = "proteccion integral"
    elif "348" in normalized:
        submateria = "violencia"
        tema = "vida libre de violencia"
    elif "025" in normalized:
        submateria = "organo judicial"
        tema = "estructura y administracion judicial"
    elif "254" in normalized:
        submateria = "codigo procesal constitucional"
        tema = "procedimiento constitucional"
    elif "027" in normalized:
        submateria = "tribunal constitucional plurinacional"
        tema = "funcion constitucional"
    elif "1104" in normalized:
        submateria = "salas constitucionales"
        tema = "control constitucional"
    elif "439" in normalized:
        submateria = "codigo procesal civil"
        tema = "procedimiento civil"
    elif "cpe" in normalized or "constitucion" in normalized:
        submateria = "constitucion politica del estado"
        tema = "derechos y garantias constitucionales"
    else:
        submateria = "normativa"
        tema = "documento normativo"

    return {
        "materia": materia,
        "submateria": submateria,
        "tema_principal": tema,
    }


def _load_manifest(manifest_path: Path | None) -> dict[str, dict[str, str]]:
    if not manifest_path:
        return {}
    if not manifest_path.exists() or not manifest_path.is_file():
        return {}

    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    entries: dict[str, dict[str, str]] = {}

    if isinstance(data, list):
        for item in data:
            if not isinstance(item, dict):
                continue
            filename = str(item.get("filename") or item.get("file") or "").strip()
            if not filename:
                continue
            entries[filename] = {
                "materia": str(item.get("materia") or "").strip(),
                "submateria": str(item.get("submateria") or "").strip(),
                "tema_principal": str(item.get("tema_principal") or "").strip(),
            }

    elif isinstance(data, dict):
        for filename, item in data.items():
            if not isinstance(item, dict):
                continue
            key = str(filename).strip()
            if not key:
                continue
            entries[key] = {
                "materia": str(item.get("materia") or "").strip(),
                "submateria": str(item.get("submateria") or "").strip(),
                "tema_principal": str(item.get("tema_principal") or "").strip(),
            }

    return entries


def _encode_multipart(fields: dict[str, str], file_field: tuple[str, str, bytes, str]) -> tuple[bytes, str]:
    boundary = f"----JURIX{uuid.uuid4().hex}"
    chunks: list[bytes] = []

    def add_line(line: str | bytes = b"") -> None:
        if isinstance(line, str):
            chunks.append(line.encode("utf-8"))
        else:
            chunks.append(line)
        chunks.append(b"\r\n")

    for key, value in fields.items():
        add_line(f"--{boundary}")
        add_line(f'Content-Disposition: form-data; name="{key}"')
        add_line()
        add_line(value)

    field_name, filename, file_bytes, content_type = file_field
    add_line(f"--{boundary}")
    add_line(
        f'Content-Disposition: form-data; name="{field_name}"; filename="{filename}"'
    )
    add_line(f"Content-Type: {content_type}")
    add_line()
    chunks.append(file_bytes)
    chunks.append(b"\r\n")

    add_line(f"--{boundary}--")
    body = b"".join(chunks)
    return body, f"multipart/form-data; boundary={boundary}"


def _upload_pdf(endpoint: str, pdf_path: Path, metadata: dict[str, str], timeout: int = 180) -> dict[str, object]:
    pdf_bytes = pdf_path.read_bytes()
    mime = mimetypes.guess_type(pdf_path.name)[0] or "application/pdf"
    fields = {
        "title": _clean_title(pdf_path.name),
        "materia": metadata["materia"],
        "submateria": metadata["submateria"],
        "tema_principal": metadata["tema_principal"],
        "auto_process": "true",
    }
    body, content_type = _encode_multipart(fields, ("pdf", pdf_path.name, pdf_bytes, mime))
    request = urllib.request.Request(
        endpoint,
        data=body,
        method="POST",
        headers={"Content-Type": content_type, "Content-Length": str(len(body))},
    )

    with urllib.request.urlopen(request, timeout=timeout) as response:
        payload = response.read().decode("utf-8")
        return {"status_code": response.status, "payload": payload}


def main() -> int:
    parser = argparse.ArgumentParser(description="Carga PDFs al repositorio JURIX y los deja indexados para RAG.")
    parser.add_argument("--folder", default=str(DEFAULT_FOLDER), help="Carpeta con PDFs a subir.")
    parser.add_argument("--backend-url", default=DEFAULT_BACKEND_URL, help="URL del backend, por defecto http://127.0.0.1:5000")
    parser.add_argument("--limit", type=int, default=0, help="Limita la cantidad de PDFs a subir. 0 = sin limite.")
    parser.add_argument("--dry-run", action="store_true", help="Solo muestra lo que subiria sin enviar.")
    parser.add_argument("--manifest", default=str(DEFAULT_MANIFEST), help="JSON opcional con clasificacion por archivo.")
    parser.add_argument(
        "--only",
        default="",
        help="Lista separada por comas de nombres de archivo o stems a subir. Ej: 05_Ley_439_Codigo_Procesal_Civil.pdf",
    )
    args = parser.parse_args()

    folder = Path(args.folder).expanduser().resolve()
    if not folder.exists() or not folder.is_dir():
        print(f"Carpeta no encontrada: {folder}")
        return 1

    pdfs = sorted([p for p in folder.rglob("*.pdf") if p.is_file()])
    only_items = {item.strip() for item in (args.only or "").split(",") if item.strip()}
    if only_items:
        pdfs = [
            pdf
            for pdf in pdfs
            if pdf.name in only_items or pdf.stem in only_items
        ]
    if args.limit and args.limit > 0:
        pdfs = pdfs[: args.limit]

    if not pdfs:
        print(f"No se encontraron PDFs en {folder}")
        return 1

    manifest_path = Path(args.manifest).expanduser().resolve() if args.manifest else None
    manifest = _load_manifest(manifest_path)

    endpoint = f"{args.backend_url}/repositorios/subir"
    print(f"Subiendo {len(pdfs)} PDFs a {endpoint}")
    if args.dry_run:
        for pdf in pdfs:
            meta = manifest.get(pdf.name) or manifest.get(pdf.stem) or _infer_metadata(pdf.name)
            print(f"[DRY-RUN] {pdf.name} -> materia={meta['materia']} | submateria={meta['submateria']} | tema={meta['tema_principal']}")
        return 0

    ok = 0
    fail = 0
    for idx, pdf in enumerate(pdfs, start=1):
        meta = manifest.get(pdf.name) or manifest.get(pdf.stem) or _infer_metadata(pdf.name)
        print(f"[{idx}/{len(pdfs)}] Subiendo {pdf.name} ...", end=" ")
        try:
            result = _upload_pdf(endpoint, pdf, meta)
            print(f"OK {result['status_code']}")
            print(result["payload"])
            ok += 1
        except urllib.error.HTTPError as exc:
            fail += 1
            body = exc.read().decode("utf-8", errors="replace") if exc.fp else ""
            print(f"HTTP {exc.code}")
            if body:
                print(body)
        except Exception as exc:
            fail += 1
            print(f"ERROR {exc}")

        time.sleep(0.2)

    print(f"Finalizado. Exitosos: {ok}, fallidos: {fail}")
    return 0 if fail == 0 else 2


if __name__ == "__main__":
    raise SystemExit(main())
