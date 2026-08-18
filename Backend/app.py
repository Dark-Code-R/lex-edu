from __future__ import annotations
import os
import glob
import logging
import io
import json
import re
import time
import unicodedata
import uuid
from typing import Dict, Any

from document_pipeline import process_legal_document

from flask import Flask, request, jsonify, send_from_directory, send_file
from flask_cors import CORS
from dotenv import load_dotenv

try:
    from supabase import create_client
except Exception:
    create_client = None

import fitz  # PyMuPDF para leer PDFs
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

# ==========================
# CONFIG BÃSICA
# ==========================

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ENV_PATH = os.path.join(BASE_DIR, ".env")
load_dotenv(ENV_PATH, override=True)

SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY")

sb = create_client(SUPABASE_URL, SUPABASE_KEY) if (create_client and SUPABASE_URL and SUPABASE_KEY) else None

# Carpeta local donde estÃ¡n los PDFs
PDFS_DIR = os.path.join(BASE_DIR, "dataset", "pdf", "subidos")

# Crear Flask app
app = Flask(__name__)
app.config["JSON_AS_ASCII"] = False

# CORS
_default_origins = ["http://localhost:5173", "http://127.0.0.1:5175"]
env_origins = os.getenv("CORS_ORIGINS", "")
origins = [o.strip() for o in env_origins.split(",") if o.strip()] or _default_origins
CORS(app, resources={r"/*": {"origins": origins}})

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s :: %(message)s",
)
log = logging.getLogger("lexedu.backend")


# ==========================
# SERVIR PDFs DIRECTAMENTE
# ==========================

@app.get("/pdf/<path:filename>")
def serve_pdf(filename):
    """
    Sirve un PDF del dataset para abrirlo desde el frontend.
    Ej: GET /pdf/SCP_0102_2012.pdf
    """
    safe = os.path.normpath(filename)
    if ".." in safe or safe.startswith("/"):
        return {"error": "Ruta invÃ¡lida"}, 400

    fullpath = os.path.join(PDFS_DIR, safe)
    if not os.path.isfile(fullpath):
        return {"error": "Archivo no encontrado"}, 404

    return send_from_directory(PDFS_DIR, safe, as_attachment=False)


def _count_related_rows(table_name: str, document_id: str) -> int:
    if sb is None:
        return 0
    try:
        result = sb.table(table_name).select("id", count="exact").eq("document_id", document_id).execute()
        count = getattr(result, "count", None)
        if count is not None:
            return int(count)
        rows = getattr(result, "data", None) or []
        return len(rows)
    except Exception:
        return 0


def _count_table_rows(table_name: str) -> int:
    if sb is None:
        return 0
    try:
        result = sb.table(table_name).select("id", count="exact").execute()
        count = getattr(result, "count", None)
        if count is not None:
            return int(count)
        rows = getattr(result, "data", None) or []
        return len(rows)
    except Exception as exc:
        log.warning("No se pudo contar la tabla %s: %s", table_name, exc)
        return 0


def _normalize_case_status(status: str | None) -> str:
    return _normalize_text(status or "")


def _build_cases_dashboard_summary() -> dict[str, Any]:
    if sb is None:
        return {
            "casos_total": 0,
            "casos_activos": 0,
            "casos_resueltos": 0,
            "casos_otros": 0,
            "clientes_total": 0,
            "casos_por_estado": [],
            "relacion": "cases.client_id -> clients.id",
            "regla_estado": "sin_supabase",
        }

    active_markers = {
        "abierto",
        "abierta",
        "en proceso",
        "en tramite",
        "en trámite",
        "pendiente",
        "activo",
        "activa",
        "seguimiento",
    }
    resolved_markers = {
        "resuelto",
        "resuelta",
        "cerrado",
        "cerrada",
        "archivado",
        "archivada",
        "finalizado",
        "finalizada",
        "concluido",
        "concluida",
        "terminado",
        "terminada",
        "desestimado",
        "desestimada",
        "sentenciado",
        "sentenciada",
    }

    try:
        cases_result = sb.table(SUPABASE_CASES_TABLE).select("status").execute()
        cases_rows = cases_result.data or []
    except Exception as exc:
        log.warning("No se pudieron cargar los estados de cases: %s", exc)
        cases_rows = []

    casos_total = _count_table_rows(SUPABASE_CASES_TABLE)
    clientes_total = _count_table_rows(SUPABASE_CLIENTS_TABLE)

    status_counts: dict[str, int] = {}
    casos_activos = 0
    casos_resueltos = 0

    for row in cases_rows:
        status_raw = (row.get("status") or "").strip()
        if not status_raw:
            status_raw = "sin estado"
        status_norm = _normalize_case_status(status_raw)
        status_counts[status_raw] = status_counts.get(status_raw, 0) + 1

        if any(marker == status_norm or marker in status_norm for marker in active_markers):
            casos_activos += 1
        elif any(marker == status_norm or marker in status_norm for marker in resolved_markers):
            casos_resueltos += 1

    casos_otros = max(casos_total - casos_activos - casos_resueltos, 0)
    casos_por_estado = [
        {"estado": estado, "cantidad": cantidad, "total": cantidad}
        for estado, cantidad in sorted(status_counts.items(), key=lambda item: item[1], reverse=True)
    ]

    regla_estado = "activo=abierto/en proceso/pendiente/activo; resuelto=cerrado/archivado/finalizado/concluido"
    if not cases_rows:
        regla_estado = "sin_datos"

    return {
        "casos_total": casos_total,
        "casos_activos": casos_activos,
        "casos_resueltos": casos_resueltos,
        "casos_otros": casos_otros,
        "clientes_total": clientes_total,
        "casos_por_estado": casos_por_estado,
        "relacion": "cases.client_id -> clients.id",
        "regla_estado": regla_estado,
    }


def _get_document_detail(document_id: str) -> dict[str, Any] | None:
    if sb is None:
        return None

    try:
        result = (
            sb.table(SUPABASE_LEGAL_TABLE)
            .select("id,title,summary,case_number,original_filename,storage_path,year,type,tags,materia,submateria,tema_principal,created_at")
            .eq("id", document_id)
            .maybe_single()
            .execute()
        )
        document = result.data
        if not document:
            return None

        texts_count = _count_related_rows(SUPABASE_LEGAL_TEXTS_TABLE, document_id)
        chunks_count = _count_related_rows(SUPABASE_LEGAL_CHUNKS_TABLE, document_id)

        status = "pendiente"
        if chunks_count > 0 and texts_count > 0:
            status = "indexado"
        elif texts_count > 0 or chunks_count > 0:
            status = "procesando"

        document["estado"] = status
        document["textos_count"] = texts_count
        document["chunks_count"] = chunks_count
        document["pdf_public_url"] = f"/expedientes/{document_id}/pdf"
        document["ai_detectado"] = bool(document.get("materia") or document.get("submateria") or document.get("tema_principal"))
        return document
    except Exception as exc:
        log.warning("No se pudo leer el expediente %s: %s", document_id, exc)
        return None


def _list_documentos_expedientes(limit: int = 200) -> list[dict[str, Any]]:
    if sb is None:
        return []

    try:
        result = (
            sb.table(SUPABASE_LEGAL_TABLE)
            .select("id,title,summary,case_number,original_filename,storage_path,year,type,tags,materia,submateria,tema_principal,created_at")
            .order("created_at", desc=True)
            .limit(limit)
            .execute()
        )
        docs = result.data or []
        items: list[dict[str, Any]] = []
        for doc in docs:
            doc_id = doc.get("id")
            if not doc_id:
                continue
            detail = _get_document_detail(doc_id) or doc
            items.append(detail)
        return items
    except Exception as exc:
        log.warning("No se pudieron listar los expedientes: %s", exc)
        return []


def _document_pdf_response(document_id: str):
    document = _get_document_detail(document_id)
    if not document:
        return {"error": "Documento no encontrado"}, 404

    storage_path = (document.get("storage_path") or "").strip()
    if not storage_path:
        return {"error": "El documento no tiene storage_path"}, 404

    try:
        pdf_bytes = download_storage_bytes(sb, SUPABASE_LEGAL_BUCKET, storage_path)
    except Exception as exc:
        log.warning("No se pudo descargar el PDF %s: %s", document_id, exc)
        return {"error": "No se pudo descargar el PDF"}, 500

    return send_file(
        io.BytesIO(pdf_bytes),
        mimetype="application/pdf",
        as_attachment=False,
        download_name=(document.get("original_filename") or f"{document_id}.pdf"),
    )


def _delete_document_storage(storage_path: str) -> bool:
    if sb is None or not storage_path:
        return False
    try:
        storage = sb.storage.from_(SUPABASE_LEGAL_BUCKET)
        storage.remove([storage_path])
        return True
    except Exception as exc:
        log.warning("No se pudo eliminar el objeto de Storage %s: %s", storage_path, exc)
        return False


def _delete_document_related_data(document_id: str) -> dict[str, bool]:
    if sb is None:
        return {"storage_deleted": False, "chunks_deleted": False, "texts_deleted": False, "document_deleted": False}

    storage_deleted = False
    chunks_deleted = False
    texts_deleted = False
    document_deleted = False

    try:
        detail = _get_document_detail(document_id)
        if detail:
            storage_deleted = _delete_document_storage((detail.get("storage_path") or "").strip())
    except Exception as exc:
        log.warning("No se pudo obtener detalle para eliminar %s: %s", document_id, exc)

    try:
        sb.table(SUPABASE_LEGAL_CHUNKS_TABLE).delete().eq("document_id", document_id).execute()
        chunks_deleted = True
    except Exception as exc:
        log.warning("No se pudieron eliminar los chunks de %s: %s", document_id, exc)

    try:
        sb.table(SUPABASE_LEGAL_TEXTS_TABLE).delete().eq("document_id", document_id).execute()
        texts_deleted = True
    except Exception as exc:
        log.warning("No se pudieron eliminar los textos de %s: %s", document_id, exc)

    try:
        sb.table(SUPABASE_LEGAL_TABLE).delete().eq("id", document_id).execute()
        document_deleted = True
    except Exception as exc:
        log.warning("No se pudo eliminar el documento %s: %s", document_id, exc)

    return {
        "storage_deleted": storage_deleted,
        "chunks_deleted": chunks_deleted,
        "texts_deleted": texts_deleted,
        "document_deleted": document_deleted,
    }


def _get_indexed_document_chunks(document_id: str) -> list[dict[str, Any]]:
    if sb is None:
        return []
    try:
        result = (
            sb.table(SUPABASE_LEGAL_CHUNKS_TABLE)
            .select("document_id,title,storage_path,chunk_index,content,materia,submateria,tema_principal,tipo_documento,anio")
            .eq("document_id", document_id)
            .order("chunk_index")
            .execute()
        )
        return result.data or []
    except Exception as exc:
        log.warning("No se pudieron cargar los chunks indexados de %s: %s", document_id, exc)
        return []


def _get_repository_chunks(matter: str | None = None, limit: int = 1500) -> list[dict[str, Any]]:
    if sb is None:
        return []

    rows: list[dict[str, Any]] = []
    page_size = 300
    start = 0

    while True:
        try:
            query = (
                sb.table(SUPABASE_LEGAL_CHUNKS_TABLE)
                .select("document_id,title,storage_path,chunk_index,content,materia,submateria,tema_principal,tipo_documento,anio")
                .order("document_id")
                .order("chunk_index")
            )
            if matter and matter in {"familiar", "constitucional"}:
                query = query.eq("materia", matter)

            result = query.range(start, start + page_size - 1).execute()
            batch = result.data or []
            if not batch:
                break

            rows.extend(batch)
            if len(rows) >= limit or len(batch) < page_size:
                break
            start += page_size
        except Exception as exc:
            log.warning("No se pudieron cargar chunks del repositorio: %s", exc)
            break

    return rows[:limit]


def _rank_document_chunks(question: str, docs: list[str], top_k: int = 4) -> list[str]:
    if not docs:
        return []

    local_vectorizer = TfidfVectorizer(
        lowercase=True,
        strip_accents="unicode",
        max_df=0.9,
        min_df=1,
        ngram_range=(1, 2),
    )
    local_matrix = local_vectorizer.fit_transform(docs)
    q_vec = local_vectorizer.transform([question])
    sims = cosine_similarity(q_vec, local_matrix).flatten()
    idxs = sims.argsort()[::-1][:top_k]
    return [docs[i][:2000] for i in idxs]


def _build_document_context_from_chunks(chunks: list[dict[str, Any]], pregunta: str, top_k: int = 4) -> tuple[str, str]:
    if not chunks:
        return "", ""

    docs: list[str] = []
    for row in chunks:
        title = (row.get("title") or "").strip()
        storage_path = (row.get("storage_path") or "").strip()
        materia = (row.get("materia") or "").strip()
        submateria = (row.get("submateria") or "").strip()
        tema_principal = (row.get("tema_principal") or "").strip()
        label = title or storage_path or "documento"
        metadata_bits = [bit for bit in [f"materia:{materia}" if materia else "", f"submateria:{submateria}" if submateria else "", f"tema:{tema_principal}" if tema_principal else ""] if bit]
        if metadata_bits:
            label = f"{label} | {' | '.join(metadata_bits)}"
        content = (row.get("content") or "").strip()
        if content:
            docs.append(f"[{label}]\n{content}")

    if not docs:
        return "", ""

    ranked = _rank_document_chunks(pregunta, docs, top_k)
    contexto = "\n---\n".join(ranked) if ranked else "\n---\n".join(docs[:top_k])
    bloque = _select_focus_block(contexto, pregunta)
    return contexto, bloque


def _build_global_repository_context(chunks: list[dict[str, Any]], pregunta: str, top_k: int = 5) -> tuple[str, str, str]:
    if not chunks:
        return "", "", "Clasificación no disponible"

    docs: list[str] = []
    for row in chunks:
        title = (row.get("title") or "").strip()
        storage_path = (row.get("storage_path") or "").strip()
        materia = (row.get("materia") or "").strip()
        submateria = (row.get("submateria") or "").strip()
        tema_principal = (row.get("tema_principal") or "").strip()
        label = title or storage_path or "documento"
        metadata_bits = [bit for bit in [f"materia:{materia}" if materia else "", f"submateria:{submateria}" if submateria else "", f"tema:{tema_principal}" if tema_principal else ""] if bit]
        if metadata_bits:
            label = f"{label} | {' | '.join(metadata_bits)}"
        content = (row.get("content") or "").strip()
        if content:
            docs.append(f"[{label}]\n{content}")

    if not docs:
        return "", "", "Clasificación no disponible"

    ranked = _rank_document_chunks(pregunta, docs, top_k)
    contexto = "\n---\n".join(ranked) if ranked else "\n---\n".join(docs[:top_k])
    bloque = _select_focus_block(contexto, pregunta)

    first_chunk = chunks[0]
    clasificacion = _format_document_classification(first_chunk)
    return contexto, bloque, clasificacion


def _dominant_repository_matter(chunks: list[dict[str, Any]]) -> str | None:
    counts: dict[str, int] = {"constitucional": 0, "familiar": 0}
    for row in chunks:
        matter = normalize_matter(row.get("materia"))
        if matter in counts:
            counts[matter] += 1
    if counts["constitucional"] == 0 and counts["familiar"] == 0:
        return None
    return max(counts, key=counts.get)


def _rank_repository_documents(chunks: list[dict[str, Any]], pregunta: str, top_k: int = 5) -> list[dict[str, Any]]:
    if not chunks:
        return []

    docs_by_id: dict[str, dict[str, Any]] = {}
    for row in chunks:
        document_id = str(row.get("document_id") or "").strip()
        if not document_id:
            continue

        entry = docs_by_id.setdefault(
            document_id,
            {
                "document_id": document_id,
                "title": (row.get("title") or "").strip() or (row.get("storage_path") or "").strip() or "documento",
                "materia": (row.get("materia") or "").strip(),
                "submateria": (row.get("submateria") or "").strip(),
                "tema_principal": (row.get("tema_principal") or "").strip(),
                "chunks": [],
            },
        )
        content = (row.get("content") or "").strip()
        if content:
            entry["chunks"].append(content)

    ordered_docs = list(docs_by_id.values())
    if not ordered_docs:
        return []

    corpus: list[str] = []
    for entry in ordered_docs:
        meta_bits = [bit for bit in [entry["materia"], entry["submateria"], entry["tema_principal"]] if bit]
        text = " ".join(meta_bits + entry["chunks"]).strip()
        corpus.append(text[:6000])

    vectorizer = TfidfVectorizer(
        lowercase=True,
        strip_accents="unicode",
        stop_words=SPANISH_STOPWORDS,
        max_df=0.9,
        min_df=1,
        ngram_range=(1, 2),
    )
    matrix = vectorizer.fit_transform(corpus)
    q_vec = vectorizer.transform([pregunta])
    sims = cosine_similarity(q_vec, matrix).flatten()
    idxs = sims.argsort()[::-1][:top_k]

    ranked: list[dict[str, Any]] = []
    for idx in idxs:
        entry = ordered_docs[idx]
        preview = " ".join(entry["chunks"])[:600]
        ranked.append(
            {
                "document_id": entry["document_id"],
                "titulo": entry["title"],
                "materia": entry["materia"] or None,
                "submateria": entry["submateria"] or None,
                "tema_principal": entry["tema_principal"] or None,
                "clasificacion": _format_document_classification(entry),
                "fragmento": preview,
                "score": round(float(sims[idx]), 4),
            }
        )

    return ranked


def _format_document_classification(document: dict[str, Any]) -> str:
    parts = [
        document.get("materia"),
        document.get("submateria"),
        document.get("tema_principal"),
    ]
    cleaned = [str(part).strip() for part in parts if part]
    return " / ".join(cleaned) if cleaned else "Clasificación no disponible"


def _coerce_visible_answer(text: str | None) -> str:
    cleaned = (text or "").strip()
    if cleaned:
        return cleaned
    return "No se pudo generar una respuesta útil con el contexto indexado."


def _repository_agent_label(matter: str | None) -> str:
    matter_norm = normalize_matter(matter)
    if "constitucional" in matter_norm:
        return "Agente Constitucional"
    if "familiar" in matter_norm:
        return "Agente Familiar"
    return "Agente Jurídico"


def _repository_out_of_scope_message() -> str:
    return "Esta consulta pertenece a otra rama jurídica y aún no estoy habilitado para responderla con precisión."


def _unsupported_branch_message() -> str:
    return (
        "Por ahora solo estoy habilitado para consultas constitucionales y familiares. "
        "Esta consulta parece pertenecer a otra rama jurídica."
    )


def _prefix_agent_label(text: str | None, agent_label: str) -> str:
    cleaned = (text or "").strip()
    if not cleaned:
        return f"Respondido por {agent_label}."
    prefix = f"Respondido por {agent_label}"
    if cleaned.startswith(prefix):
        return cleaned
    return f"{prefix}\n\n{cleaned}"


def _is_out_of_scope_branch_question(text: str) -> bool:
    normalized = _normalize_text(text)
    if not normalized:
        return False
    other_branch_markers = [
        "penal",
        "laboral",
        "administrativo",
        "comercial",
        "tributario",
        "agrario",
        "ambiental",
        "minero",
        "mercantil",
    ]
    penal_case_markers = [
        "delito",
        "robo",
        "homicidio",
        "lesiones",
        "aprehension",
        "imputado",
        "acusado",
        "detenido",
        "condena",
        "fiscal",
        "ministerio publico",
        "victima",
        "agravado",
        "procesado",
        "preso",
        "prision",
        "pena",
    ]
    explicit_other_branch = any(marker in normalized for marker in other_branch_markers)
    # "matrimonio civil" pertenece al análisis familiar; no debe confundirse
    # con una consulta de Derecho Civil.
    if "matrimonio civil" in normalized:
        explicit_other_branch = explicit_other_branch and "derecho civil" in normalized
    explicit_penal_case = any(marker in normalized for marker in penal_case_markers)

    detected_matter = infer_matter(text)
    if detected_matter in {"constitucional", "familiar"} and not (explicit_other_branch or explicit_penal_case):
        return False

    return explicit_other_branch or explicit_penal_case


def _is_similarity_question(text: str) -> bool:
    normalized = _normalize_text(text)
    if not normalized:
        return False
    markers = [
        "similar",
        "similares",
        "parecido",
        "parecidos",
        "parecida",
        "parecidas",
        "semejante",
        "semejantes",
        "relacionado",
        "relacionados",
        "relacionada",
        "relacionadas",
        "documentos parecidos",
        "sentencias parecidas",
        "casos parecidos",
    ]
    return any(marker in normalized for marker in markers)


def _is_count_question(text: str) -> bool:
    normalized = _normalize_text(text)
    if not normalized:
        return False
    if _is_similarity_question(text) or any(token in normalized for token in ["resumen", "resumir", "resume"]):
        return False
    count_markers = [
        "cuantos",
        "cuantas",
        "cuanto",
        "cuanta",
        "cantidad",
        "total",
        "numero de",
        "número de",
        "hay",
        "existen",
        "registrados",
        "repositorio tiene",
        "base de datos",
    ]
    return any(marker in normalized for marker in count_markers)


def _count_repository_documents(matter: str | None = None) -> int:
    if sb is None:
        return 0
    try:
        query = sb.table(SUPABASE_LEGAL_TABLE).select("id", count="exact")
        if matter and matter in {"familiar", "constitucional"}:
            query = query.eq("materia", matter)
        result = query.execute()
        count = getattr(result, "count", None)
        if count is not None:
            return int(count)
        rows = getattr(result, "data", None) or []
        return len(rows)
    except Exception as exc:
        log.warning("No se pudo contar documentos del repositorio: %s", exc)
        return 0


def _build_repository_count_answer(pregunta: str) -> dict[str, Any]:
    matter = infer_matter(pregunta)
    total = _count_repository_documents()
    familiar = _count_repository_documents("familiar")
    constitucional = _count_repository_documents("constitucional")

    if matter == "constitucional":
        answer = f"Hay {constitucional} documentos constitucionales indexados en el repositorio."
        clasificacion = "constitucional"
    elif matter == "familiar":
        answer = f"Hay {familiar} documentos familiares indexados en el repositorio."
        clasificacion = "familiar"
    else:
        answer = (
            f"En el repositorio hay {total} documentos indexados en total: "
            f"{constitucional} constitucionales y {familiar} familiares."
        )
        clasificacion = "global / conteo"

    return {
        "respuesta": answer,
        "response": answer,
        "answer": answer,
        "message": answer,
        "result": answer,
        "clasificacion": clasificacion,
        "metadata": {
            "document_id": "global",
            "status": "indexado",
            "modo": "repositorio-conteo",
        },
        "conteo": {
            "total": total,
            "constitucional": constitucional,
            "familiar": familiar,
        },
    }


def _clean_optional_text(value: str | None) -> str | None:
    cleaned = (value or "").strip()
    return cleaned or None


def _parse_bool(value: str | None, default: bool = True) -> bool:
    if value is None:
        return default
    normalized = value.strip().lower()
    if normalized in {"1", "true", "yes", "on", "si", "sí"}:
        return True
    if normalized in {"0", "false", "no", "off"}:
        return False
    return default


def _upload_pdf_to_storage(pdf_bytes: bytes, storage_path: str, content_type: str = "application/pdf") -> str:
    if sb is None:
        raise RuntimeError("Supabase no configurado")

    storage = sb.storage.from_(SUPABASE_LEGAL_BUCKET)
    storage.upload(
        storage_path,
        pdf_bytes,
        file_options={"content-type": content_type, "upsert": "true"},
    )
    return storage_path


# ==========================
# LLM + RAG
# ==========================

LLM_PROVIDER = (os.getenv("LLM_PROVIDER") or "openai").strip().lower()


class QuotaExceededError(Exception):
    pass


class ModelNotFoundError(Exception):
    pass


try:
    if LLM_PROVIDER == "openai":
        from llm_engine_openai import load_model, ask_model, ask_model_from_image, QuotaExceededError, ModelNotFoundError
    else:
        from llm_engine_ollama import load_model, ask_model
        ask_model_from_image = None
except Exception as e:
    log.warning("No se pudo cargar el motor LLM '%s': %s", LLM_PROVIDER, e)

    def load_model():
        return object()

    def ask_model(_llm, prompt: str):
        return "[STUB] " + prompt[:600]

    def ask_model_from_image(_llm, _image_bytes: bytes, prompt: str, mime_type: str = "image/png"):
        return "[STUB-IMAGE] " + prompt[:600]


try:
    from rag_engine import buscar_contexto, buscar_normativa_familiar, buscar_similares_por_texto
    from services.familiar_agent import run_familiar_agent
except Exception as e:
    log.warning("No se pudo cargar el motor RAG: %s", e)

    def buscar_contexto(q, top_k=6, matter=None): return "Sin contexto (stub)."
    def buscar_normativa_familiar(q, top_k=4): return "Sin normativa (stub)."
    def buscar_similares_por_texto(t, top_k=5, matter=None): return []
    def run_familiar_agent(question, history, llm, ask_model, buscar_contexto):
        return {"response": "Agente Familiar no disponible.", "fuentes": [], "agent_plan": [], "context_found": False}

from config.matters import ACTIVE_MATTERS, classify_supported_branch_ordered, infer_matter, is_branch_followup, normalize_matter
from services.performance_metrics import (
    compute_linear_regression,
    count_loaded_documents,
    fetch_chat_metrics,
    fetch_repository_metrics,
    fetch_rag_metrics,
    record_chat_metric,
    record_repository_metric,
    record_rag_metric,
    seed_demo_chat_metrics,
    seed_demo_repository_metrics,
    seed_demo_rag_metrics,
)
from services.document_pipeline import download_storage_bytes


llm = load_model()


# ==========================
# HELPERS
# ==========================

def _coalesce_question(data: Dict[str, Any]) -> str:
    candidates = [
        data.get("pregunta"),
        data.get("content"),
        data.get("user_input"),
        data.get("message"),
        data.get("texto"),
        data.get("text"),
        data.get("query"),
        data.get("question"),
    ]
    for candidate in candidates:
        value = (candidate or "").strip()
        if value:
            return value

    filename_hint = (
        data.get("_filename_hint")
        or data.get("filename")
        or data.get("file_name")
        or data.get("archivo")
        or data.get("documento")
        or data.get("attachment_name")
    )
    return (filename_hint or "").strip()


def _normalize_text(text: str) -> str:
    text = (text or "").strip().lower()
    # Normaliza acentos y caracteres combinados para comparaciones simples.
    text = unicodedata.normalize("NFKD", text)
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    return text


def _display_first_name(raw_name: str | None) -> str:
    if not raw_name:
        return ""
    clean = re.sub(r"\s+", " ", raw_name).strip()
    if not clean:
        return ""
    parts = [p for p in clean.split(" ") if p]
    if not parts:
        return ""
    first = parts[0]
    return first[:1].upper() + first[1:]


def _extract_display_name(data: Dict[str, Any]) -> str:
    if not isinstance(data, dict) or not data:
        return ""
    direct = (
        data.get("display_name")
        or data.get("user_name")
        or data.get("name")
    )
    if isinstance(direct, str) and direct.strip():
        return direct.strip()

    user = data.get("user") or data.get("profile") or {}
    if isinstance(user, dict):
        nested = user.get("display_name") or user.get("name") or user.get("full_name")
        if isinstance(nested, str) and nested.strip():
            return nested.strip()

    return ""


def _parse_history_field(value: Any) -> list[dict[str, Any]]:
    if not value:
        return []
    if isinstance(value, list):
        return [item for item in value if isinstance(item, dict)]
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return []
        try:
            parsed = json.loads(text)
        except Exception:
            return []
        if isinstance(parsed, list):
            return [item for item in parsed if isinstance(item, dict)]
    return []


def _smalltalk_response(text: str, display_name: str | None = None) -> str | None:
    normalized = _normalize_text(text)
    if not normalized:
        return None

    first_name = _display_first_name(display_name)
    greeting = f"Hola {first_name}." if first_name else "Hola."

    greeting_markers = [
        "hola", "holaa", "holaaa", "holaaaa", "buenas", "buenos dias", "buenas tardes", "buenas noches", "que tal",
    ]
    gratitude_markers = ["gracias", "muchas gracias"]
    short_ack_markers = ["ok", "okei", "listo", "dale"]

    if any(normalized.startswith(marker) for marker in greeting_markers) or any(marker in normalized for marker in [" que tal", " soy "]):
        return f"{greeting} Soy Jurix. Puedes consultarme sobre sentencias, documentos o comparacion de casos."

    if any(marker in normalized for marker in gratitude_markers):
        return f"A tu disposicion{(' ' + first_name) if first_name else ''}. Si quieres, continuamos con tu consulta juridica."

    if normalized in short_ack_markers:
        return "Indica la sentencia, el documento o el caso que deseas revisar."

    return None


def _meta_response(text: str, history: list[dict[str, Any]] | None = None, display_name: str | None = None) -> str | None:
    normalized = _normalize_text(text)
    if not normalized:
        return None

    first_name = _display_first_name(display_name)
    name_part = f" {first_name}" if first_name else ""
    history_text = _normalize_text(" ".join((m.get("content") or "") for m in (history or [])[-6:]))

    if any(token in normalized for token in ["quien eres", "como te llamas", "eres jurix"]):
        return (
            f"Soy Jurix{name_part if first_name else ''}, un asistente juridico boliviano orientado al estudio de documentos, "
            "analisis de sentencias y comparacion de casos con jurisprudencia similar."
        )

    if "solo" in normalized and any(token in normalized for token in ["familiar", "rama", "ramas"]) and any(token in history_text for token in ["ramas", "especializ", "familiar"]):
        return (
            "No solo en familiar. Hoy estoy mejor preparado en jurisprudencia constitucional y en documentos de materia familiar, "
            "porque esa es la base que esta mas trabajada. Si se incorporan colecciones separadas para penal, civil u otras ramas, "
            "puedo ampliarme sin problema."
        )

    asks_capabilities = any(token in normalized for token in [
        "que puedes hacer",
        "que haces",
        "como puedes ayudarme",
        "en que ayudas",
        "sobre que temas",
        "sobre que ramas",
        "en que ramas",
        "en que te especializas",
        "estas especializado",
        "especializado",
        "especializada",
    ])

    if asks_capabilities:
        return (
            "Puedo ayudarte a estudiar sentencias y documentos juridicos, resumir y explicar su contenido, "
            "comparar un caso con jurisprudencia similar y responder preguntas sobre el contexto recuperado. "
            "Ahora mismo mi base esta mas trabajada en jurisprudencia constitucional y en documentos de materia familiar; "
            "la idea es crecer por ramas con colecciones RAG separadas."
        )

    if any(token in normalized for token in ["penal", "civil", "laboral", "administrativo", "constitucional"]):
        return (
            "Puedo trabajar en esas ramas si la base documental correspondiente esta cargada y bien separada. "
            "Hoy el enfoque mas consolidado esta en jurisprudencia constitucional y materia familiar."
        )

    return None


def _history_to_text(history, max_turns=20):
    if not history:
        return ""
    return "\n".join(
        f"{(m.get('role') or '').upper()}: {(m.get('content') or '').strip()}"
        for m in history[-max_turns:]
    )


def _register_rag_performance(endpoint: str, modo: str, total_seconds: float, rag_seconds: float | None = None) -> int:
    cantidad_documentos = count_loaded_documents(sb, SUPABASE_LEGAL_TABLE, PDFS_DIR)
    try:
        record_rag_metric(
            sb,
            SUPABASE_METRICS_TABLE,
            cantidad_documentos,
            total_seconds,
            tiempo_rag_segundos=rag_seconds,
            endpoint=endpoint,
            modo=modo,
        )
    except Exception as exc:
        log.warning("No se pudo guardar la metrica de rendimiento: %s", exc)
    return cantidad_documentos


def _register_chat_performance(
    endpoint: str,
    modo: str,
    total_seconds: float,
    rag_seconds: float | None,
    llm_seconds: float | None,
    *,
    fallback_usado: bool | None,
    longitud_historial: int,
) -> int:
    cantidad_documentos = count_loaded_documents(sb, SUPABASE_LEGAL_TABLE, PDFS_DIR)
    try:
        record_chat_metric(
            sb,
            SUPABASE_CHAT_METRICS_TABLE,
            cantidad_documentos,
            total_seconds,
            tiempo_rag_segundos=rag_seconds,
            tiempo_llm_segundos=llm_seconds,
            endpoint=endpoint,
            modo=modo,
            fallback_usado=fallback_usado,
            longitud_historial=longitud_historial,
        )
    except Exception as exc:
        log.warning("No se pudo guardar la metrica del chat: %s", exc)
    return cantidad_documentos


def _register_repository_performance(
    endpoint: str,
    modo: str,
    total_seconds: float,
    rag_seconds: float | None = None,
    *,
    document_id: str | None = None,
    accion: str | None = None,
) -> int:
    cantidad_documentos = count_loaded_documents(sb, SUPABASE_LEGAL_TABLE, PDFS_DIR)
    try:
        record_repository_metric(
            sb,
            SUPABASE_REPOSITORY_METRICS_TABLE,
            cantidad_documentos,
            total_seconds,
            tiempo_rag_segundos=rag_seconds,
            endpoint=endpoint,
            modo=modo,
            document_id=document_id,
            accion=accion,
        )
    except Exception as exc:
        log.warning("No se pudo guardar la metrica de repositorios: %s", exc)
    return cantidad_documentos


def _select_relevant_excerpt(contexto: str, pregunta: str, max_blocks: int = 2) -> str:
    if not contexto.strip():
        return contexto

    question_tokens = set(re.findall(r"[A-Za-z??????????????0-9]{3,}", pregunta.lower()))
    blocks = [block.strip() for block in contexto.split("\n---\n") if block.strip()]
    if not blocks:
        return contexto

    scored: list[tuple[int, int, str]] = []
    for block in blocks:
        block_tokens = set(re.findall(r"[A-Za-z??????????????0-9]{3,}", block.lower()))
        overlap = len(question_tokens.intersection(block_tokens))
        scored.append((overlap, len(block), block))

    scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
    selected = [block for overlap, _size, block in scored[:max_blocks] if overlap > 0]
    if not selected:
        selected = [scored[0][2]]

    return "\n---\n".join(selected)


def _mentions_scp_reference(text: str) -> bool:
    return bool(re.search(r"(?:SCP|AS|AUTO\s+SUPREMO)[\s/_-]*0*\d{1,4}[\s/_-]*\d{4}", text or "", re.IGNORECASE))


def _extract_context_sources(contexto: str) -> list[dict]:
    sources: list[dict] = []
    grouped: dict[tuple[str, str, str], dict] = {}

    for block in (contexto or "").split("\n---\n"):
        header = block.split("\n", 1)[0].strip()
        if not header.startswith("[") or "]" not in header:
            continue

        label = header[1:header.find("]")]

        def read_field(name: str) -> str:
            match = re.search(rf"(?:^|\s\|\s){name}:([^|]+)", label, re.IGNORECASE)
            return match.group(1).strip() if match else ""

        pareja_key = read_field("pareja_key")
        tipo_fuente = read_field("tipo_fuente") or read_field("tipo_documento")
        pagina = read_field("pagina")
        documento = label.split(" | ", 1)[0].strip()
        key = (pareja_key, tipo_fuente, documento)
        source = grouped.setdefault(key, {
            "documento": documento,
            "pareja_key": pareja_key,
            "tipo_fuente": tipo_fuente,
            "paginas": [],
        })
        if pagina and pagina not in source["paginas"]:
            source["paginas"].append(pagina)

    sources.extend(grouped.values())
    return sources


def _select_focus_block(contexto: str, pregunta: str) -> str:
    if not contexto.strip():
        return contexto

    blocks = [block.strip() for block in contexto.split("\n---\n") if block.strip()]
    if not blocks:
        return contexto

    q_norm = _normalize_text(pregunta)
    question_tokens = set(re.findall(r"[A-Za-z0-9]{3,}", q_norm))
    asks_reason = any(token in q_norm for token in ["por que", "porque", "razon", "motivo", "ilegal", "indebida", "argumento", "acto", "cuestiono"])
    asks_decision = any(token in q_norm for token in ["decision", "fallo", "resolvio", "concedio", "denego", "confirmo", "dispuso"])

    ranked: list[tuple[float, int, str]] = []
    for idx, block in enumerate(blocks):
        b_norm = _normalize_text(block)
        block_tokens = set(re.findall(r"[A-Za-z0-9]{3,}", b_norm))
        overlap = len(question_tokens.intersection(block_tokens))
        score = float(overlap)

        if asks_reason and any(token in b_norm for token in ["mandamiento de apremio", "vacacion judicial", "circular", "ilegal", "arbitrari", "vulner", "indebida privacion"]):
            score += 4.0
        if asks_decision and any(token in b_norm for token in ["por tanto", "en consecuencia", "conced", "deneg", "confirm", "dispuso"]):
            score += 4.0
        if any(token in b_norm for token in ["conclusiones", "contenido de la demanda", "antecedentes", "por tanto"]):
            score += 1.5
        if any(token in b_norm for token in ["naturaleza juridica", "jurisprudencia constitucional", "la scp ", "la sc ", "sscc"]):
            score -= 2.0
        if len(block) > 1800:
            score -= 0.5

        ranked.append((score, idx, block))

    ranked.sort(key=lambda item: (item[0], -item[1]), reverse=True)
    return ranked[0][2]


def _build_doc_focus_prompt(pregunta: str, history_text: str, contexto: str) -> str:
    return f"""
Historial reciente:
{history_text}

Bloque relevante del contexto:
{contexto}

Pregunta: {pregunta}

Instrucciones:
- Responde en UNA sola oracion.
- Da solo el fundamento principal o el acto principal que responde la pregunta.
- No agregues hechos accesorios, citas doctrinales, jurisprudencia complementaria ni detalles secundarios.
- No menciones ninguna sentencia distinta de la consultada.
- Si la pregunta es de motivo o razon, identifica la causa central del caso.
- Si la pregunta es de decision, identifica solo la decision principal.
- No inventes ni completes fuera del bloque mostrado.
- Si el bloque no alcanza, usa exactamente: No se puede determinar con certeza solo con el contexto recuperado.
Respuesta:
""".strip()


def _build_repository_answer_prompt(
    pregunta: str,
    history_text: str,
    contexto: str,
    bloque: str,
    clasificacion: str,
    agent_label: str,
    scope: str = "documento",
) -> str:
    is_global = (scope or "").strip().lower() == "global"
    scope_title = "Repositorio global" if is_global else "Documento seleccionado"
    refusal_message = _repository_out_of_scope_message()
    scope_focus = (
        "Explica el panorama general del repositorio, identifica los temas predominantes, "
        "resume las materias mas frecuentes y responde la pregunta con base en todos los documentos indexados."
        if is_global
        else "Explica de forma concreta de que trata el documento seleccionado, su conflicto juridico y su decision principal."
    )
    scope_closure = (
        "Si el contexto permite inferir una tendencia general, menciónala. Si no, responde solo con lo recuperado."
        if is_global
        else "Si el contexto lo permite, indica la decision, criterio o resultado principal."
    )
    return f"""
Historial reciente:
{history_text}

Rol:
{agent_label}

Clasificacion detectada:
{clasificacion}

Alcance:
{scope_title}

Contexto recuperado:
{contexto}

Fragmento mas relevante:
{bloque}

Pregunta: {pregunta}

Instrucciones:
- Si la consulta corresponde a otra rama juridica distinta de constitucional o familiar, responde exactamente: {refusal_message}
- Inicia tu respuesta con: Respondido por {agent_label}
- Responde en español formal y de forma descriptiva.
- {scope_focus}
- Resume el conflicto juridico o el tema principal.
- {scope_closure}
- Cierra con una conclusion breve y clara.
- Redacta entre 4 y 8 lineas.
- No repitas solo la clasificacion.
- No copies el texto literal del documento.
- No inventes informacion fuera del contexto.
- Si el contexto no alcanza para una respuesta descriptiva, di exactamente: No se puede determinar con certeza solo con el contexto recuperado.
Respuesta:
""".strip()


def _fallback_case_summary(texto_caso: str) -> str:
    texto = re.sub(r"\s+", " ", (texto_caso or "")).strip()
    if not texto:
        return ""
    if len(texto) <= 450:
        return texto
    partes = re.split(r"(?<=[\.!?])\s+", texto)
    seleccionadas = []
    total = 0
    for parte in partes:
        p = parte.strip()
        if not p:
            continue
        if total + len(p) > 520 and seleccionadas:
            break
        seleccionadas.append(p)
        total += len(p) + 1
        if len(seleccionadas) >= 3:
            break
    return " ".join(seleccionadas).strip() or texto[:520].strip()


def _summarize_case_for_similarity(texto_caso: str) -> str:
    texto = (texto_caso or "").strip()
    if not texto:
        return ""

    if LLM_PROVIDER != "openai":
        return _fallback_case_summary(texto)

    prompt = f"""
Texto del caso:
{texto[:5000]}

Instrucciones:
- Resume este caso en 3 oraciones maximo.
- Identifica hechos juridicamente relevantes.
- Indica el problema juridico principal.
- No cites articulos ni jurisprudencia.
- No copies el texto completo.
- Redacta un resumen corto y claro para mostrar en una tarjeta de interfaz.
Resumen:
""".strip()

    try:
        resumen = ask_model(llm, prompt).strip()
        if not resumen:
            return _fallback_case_summary(texto)
        return resumen[:700].strip()
    except Exception:
        return _fallback_case_summary(texto)


def _clean_result_title(filename: str) -> str:
    title = (filename or "").strip()
    if " | " in title:
        title = title.split(" | ", 1)[0].strip()
    return title


def _fallback_similarity_explanation(caso_resumen: str, fragmento: str) -> dict[str, str]:
    frag = re.sub(r"\s+", " ", (fragmento or "")).strip()
    if len(frag) > 260:
        frag = frag[:260].rsplit(" ", 1)[0].strip() + "..."

    case_norm = _normalize_text(caso_resumen)
    frag_norm = _normalize_text(fragmento)

    tema = "debido proceso"
    if any(token in frag_norm for token in ["asistencia familiar", "apremio", "liquidacion"]):
        tema = "asistencia familiar y debido proceso"
    if any(token in frag_norm for token in ["domicilio", "citacion", "notificacion"]):
        tema = "notificacion defectuosa e indefension"

    por_que = frag or "Existe coincidencia en los hechos juridicamente relevantes del caso."
    como_ayuda = "Puede servir para identificar el criterio aplicable y sostener una comparacion con tu caso."

    if "notificacion" in case_norm or "domicilio" in case_norm:
        como_ayuda = "Puede servir para argumentar notificacion defectuosa, indefension o nulidad de actuaciones."
    elif "apremio" in case_norm or "vacacion judicial" in case_norm:
        como_ayuda = "Puede servir para analizar la legalidad del apremio y sus efectos sobre la libertad o defensa."

    return {
        "tema_principal": tema,
        "por_que_se_parece": por_que,
        "como_ayuda": como_ayuda,
    }


def _enrich_similarity_result(caso_resumen: str, item: dict[str, Any]) -> dict[str, Any]:
    enriched = dict(item)
    enriched["titulo"] = _clean_result_title(item.get("filename") or "")

    if LLM_PROVIDER != "openai":
        enriched.update(_fallback_similarity_explanation(caso_resumen, item.get("fragmento") or ""))
        return enriched

    prompt = f"""
Caso detectado:
{caso_resumen[:1400]}

Sentencia similar encontrada:
Titulo: {_clean_result_title(item.get('filename') or '')}
Fragmento: {(item.get('fragmento') or '')[:1600]}

Instrucciones:
- Devuelve exactamente 3 lineas.
- Linea 1: TEMA: <tema juridico principal>
- Linea 2: SIMILITUD: <por que esta sentencia se parece al caso>
- Linea 3: UTILIDAD: <como puede ayudar en este caso>
- Se preciso y breve.
- No cites articulos ni sentencias distintas.
- No inventes hechos fuera del fragmento.
""".strip()

    try:
        raw = ask_model(llm, prompt)
        tema = ""
        similitud = ""
        utilidad = ""
        for line in raw.splitlines():
            clean = line.strip()
            upper = clean.upper()
            if upper.startswith("TEMA:"):
                tema = clean.split(":", 1)[1].strip()
            elif upper.startswith("SIMILITUD:"):
                similitud = clean.split(":", 1)[1].strip()
            elif upper.startswith("UTILIDAD:"):
                utilidad = clean.split(":", 1)[1].strip()

        if not (tema and similitud and utilidad):
            enriched.update(_fallback_similarity_explanation(caso_resumen, item.get("fragmento") or ""))
            return enriched

        enriched["tema_principal"] = tema
        enriched["por_que_se_parece"] = similitud
        enriched["como_ayuda"] = utilidad
        return enriched
    except Exception:
        enriched.update(_fallback_similarity_explanation(caso_resumen, item.get("fragmento") or ""))
        return enriched


def _enrich_similarity_results(caso_resumen: str, resultados: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [_enrich_similarity_result(caso_resumen, item) for item in resultados]


LEGAL_HINTS = [
    "sentencia", "scp", "demanda", "proceso", "notificacion", "citacion", "defensa", "debido proceso",
    "asistencia familiar", "familiar", "penal", "civil", "laboral", "jurisprudencia", "memorial",
    "apremio", "resolucion", "juez", "tribunal", "accion", "tutela", "nulidad", "expediente", "pdf",
    "documento", "caso", "articulo", "codigo", "constitucional", "garantia", "audiencia",
    "divorcio", "matrimonio", "separacion de hecho", "bienes gananciales", "bien ganancial",
    "comunidad ganancial", "division de bienes", "bienes propios", "ley 603", "herencia",
    "deuda bancaria", "medida cautelar", "medidas provisionales", "negocio familiar",
]

NON_LEGAL_HINTS = [
    "clima", "tiempo", "musica", "cancion", "pelicula", "serie", "novia", "novio", "amor", "comida",
    "futbol", "meme", "chiste", "juego", "fortnite", "whatsapp", "facebook", "instagram", "tiktok",
    "cumpleanos", "fiesta", "ropa", "cabello", "cocina", "viaje", "turismo", "anime",
]


def _non_legal_fallback(text: str, display_name: str | None = None) -> str | None:
    normalized = _normalize_text(text)
    if not normalized:
        return None

    if any(token in normalized for token in LEGAL_HINTS):
        return None

    short_first_name = _display_first_name(display_name)
    name_part = f" {short_first_name}" if short_first_name else ""
    seems_non_legal = any(token in normalized for token in NON_LEGAL_HINTS)
    seems_general = len(normalized.split()) <= 12 and not _mentions_scp_reference(text)

    if not (seems_non_legal or seems_general):
        return None

    variants = [
        f"Puedo comentarlo brevemente{name_part}, aunque mi enfoque principal es juridico. Si quieres, tambien podemos llevar la conversacion a una sentencia, un documento o un caso.",
        f"Puedo responder de forma general{name_part}, pero estoy dise?ado sobre todo para apoyo juridico. Si prefieres, centremos la consulta en un tema legal.",
        f"Te sigo{name_part}, aunque mi especialidad es juridica. Si quieres una respuesta util en ese marco, puedes darme una sentencia, un documento o los hechos de un caso.",
        f"Puedo orientarte de forma breve{name_part}, pero donde resulto mas util es en analisis juridico, estudio de documentos y comparacion de casos.",
    ]
    idx = sum(ord(ch) for ch in normalized) % len(variants)
    return variants[idx]


def _should_use_general_chat(text: str) -> bool:
    normalized = _normalize_text(text)
    if not normalized:
        return False
    if _mentions_scp_reference(text):
        return False
    # Las consultas de una rama habilitada siempre deben pasar por su RAG,
    # aunque sean largas y no contengan una palabra de LEGAL_HINTS.
    if infer_matter(text) in ACTIVE_MATTERS:
        return False
    if is_branch_followup(text):
        return True
    if any(token in normalized for token in LEGAL_HINTS):
        return False
    return True


def _build_general_chat_prompt(pregunta: str, history_text: str, display_name: str | None = None) -> str:
    first_name = _display_first_name(display_name)
    user_line = f"Usuario: {first_name}" if first_name else "Usuario:"
    return f"""
Historial reciente:
{history_text}

{user_line}
Pregunta: {pregunta}

Instrucciones:
- Responde como Jurix, con tono humano, claro, sobrio y natural.
- Sigue la conversacion con fluidez, sin sonar como texto prefabricado.
- Si la pregunta no es juridica, puedes responder de forma general y breve.
- Si la pregunta toca tu especializacion, explica con naturalidad lo que hoy puedes hacer y tus limites actuales.
- No menciones RAG, contexto recuperado ni detalles tecnicos salvo que te lo pidan.
- No repitas bloques identicos si el usuario hace una repregunta; aclara el punto concreto que esta preguntando.
- Mantente profesional y cercano.
Respuesta:
""".strip()


def _build_branch_assistant_prompt(
    pregunta: str,
    history_text: str,
    contexto: str,
    bloque: str,
    agent_label: str,
    scope: str = "global",
) -> str:
    is_global = (scope or "").strip().lower() == "global"
    refusal_message = _repository_out_of_scope_message()
    scope_title = "Asistente juridico global" if is_global else "Asistente juridico de documento"
    scope_focus = (
        "Analiza el corpus juridico disponible, resume la respuesta con base en jurisprudencia, codigos y normas indexadas, y mantente dentro de la rama detectada."
        if is_global
        else "Analiza el documento o expediente consultado y responde sobre su contenido juridico concreto."
    )
    return f"""
Historial reciente:
{history_text}

Rol:
{agent_label}

Alcance:
{scope_title}

Contexto recuperado:
{contexto}

Bloque relevante:
{bloque}

Pregunta: {pregunta}

Instrucciones:
- Inicia tu respuesta con: Respondido por {agent_label}
- Si la consulta pertenece a otra rama juridica, responde exactamente: {refusal_message}
- Responde solo con base en el contexto recuperado.
- {scope_focus}
- Explica de que trata, cual es el conflicto juridico y cual es la idea principal.
- Si el contexto permite, menciona el criterio o la tendencia general.
- Si no hay contexto suficiente, dilo con claridad.
- Si la consulta plantea un caso hipotetico o varias cuestiones, organiza la respuesta en hechos proporcionados, hechos que requieren prueba, analisis juridico, pruebas sugeridas, medidas provisionales y conclusion.
- No inventes articulos, numeros de resolucion, paginas ni fuentes.
- Si el contexto no contiene una fuente suficiente, dilo expresamente.
- Mantente formal, tecnico y util.
    Respuesta:
    """.strip()


def _build_study_mode_prompt(
    pregunta: str,
    history_text: str,
    contexto: str,
    agent_label: str,
) -> str:
    return f"""
Historial reciente:
{history_text}

Contexto del documento o consulta:
{contexto}

Pregunta del usuario:
{pregunta}

Instrucciones:
- Inicia tu respuesta con: Respondido por {agent_label}
- Este es el modo estudio: no compares jurisprudencias ni devuelvas paneles de similitud.
- Si hay un documento adjunto, úsalo como base principal.
- Si no hay documento adjunto, responde directamente a la pregunta de forma útil y breve.
- Resume el documento o la idea principal si corresponde.
- Explica términos, conflicto jurídico, hechos relevantes y dudas de seguimiento.
- Si detectas que falta información, dilo y sugiere qué dato conviene revisar.
- No rechaces por rama en este modo.
- No inventes hechos fuera del texto disponible.
- Mantén un tono claro, técnico y pedagógico.
Respuesta:
""".strip()


def _extract_study_case_text_from_request() -> tuple[str, str]:
    if request.files:
        file = request.files.get("pdf") or request.files.get("image") or request.files.get("captura") or request.files.get("file")
        if file:
            contenido = file.read()
            if not contenido:
                return "", "empty"
            mimetype = (file.mimetype or "").lower()
            filename = (file.filename or "").lower()
            if "pdf" in mimetype or filename.endswith(".pdf"):
                return extraer_texto_pdf(contenido), "pdf"
            if mimetype.startswith("image/") or filename.endswith((".png", ".jpg", ".jpeg", ".webp", ".bmp")):
                if LLM_PROVIDER != "openai" or ask_model_from_image is None:
                    return "", "image-not-supported"
                prompt_imagen = (
                    "Extrae solo los hechos juridicamente relevantes visibles en esta captura o documento. "
                    "Si hay texto, transcribelo de forma limpia y breve. "
                    "Si parece un relato de caso, resume en 5 a 8 lineas los hechos, problema juridico y partes visibles, sin inventar lo no legible."
                )
                texto = ask_model_from_image(llm, contenido, prompt_imagen, mime_type=mimetype or "image/png")
                return texto or "", "image"
            return "", "unsupported"

    data = request.get_json(force=True, silent=True) or {}
    texto = (data.get("texto_caso") or data.get("texto") or data.get("caso") or "").strip()
    return texto, "text"


def _build_prompt(pregunta: str, history_text: str, contexto: str) -> str:
    return f"""
Historial reciente:
{history_text}

Contexto encontrado:
{contexto}

Pregunta: {pregunta}

Instrucciones:
- Responde con precision juridica de Bolivia.
- Responde SOLO con base en el contexto encontrado.
- No cites ni mezcles otras sentencias, normas o hechos que no aparezcan expresamente en el contexto.
- Si el contexto es parcial pero util, responde con la mejor conclusion posible basada en el contexto recuperado y aclara brevemente que se basa en ese contexto.
- Usa exactamente "No se puede determinar con certeza solo con el contexto recuperado" solo cuando el contexto realmente no permita responder.
- Si mencionas una sentencia, usa solo la que aparezca en el contexto.
- No infieras nombres, numeros de sentencias, articulos o hechos no visibles en el contexto.
- Identifica con precision los sujetos procesales: quien demanda, quien solicita, quien resuelve, quien apela y quien resulta afectado.
- Si la respuesta depende de quien hizo una solicitud o a quien se atribuye un acto, menciona expresamente el sujeto correcto segun el contexto.
- No reemplaces sujetos concretos por pronombres ambiguos como "el", "ella" o "ellos" si eso puede cambiar el sentido juridico.
- Si el contexto describe literalmente quien hizo algo, prioriza esa formulacion antes que parafrasear.
- Usa articulos o normas solo si estan en el contexto o si son absolutamente seguros.
- Se claro, directo y breve.
Respuesta:
""".strip()


def _build_doc_strict_prompt(pregunta: str, history_text: str, contexto: str) -> str:
    return f"""
Historial reciente:
{history_text}

Contexto encontrado:
{contexto}

Pregunta: {pregunta}

Instrucciones:
- Responde SOLO con los hechos visibles en el contexto.
- No menciones ninguna sentencia distinta de la consultada, aunque aparezca citada dentro del contexto.
- Ignora referencias jurisprudenciales complementarias, doctrinales o comparativas.
- No infieras nada fuera del contexto.
- Si la respuesta depende de quien hizo una solicitud, identifica el sujeto exacto.
- No uses pronombres ambiguos si puedes nombrar al sujeto concreto.
- Responde en 2 o 3 oraciones maximo.
- Si el contexto es suficiente para una respuesta factual, respondela directamente.
- Si el contexto es parcial, responde con la mejor conclusion posible basada en lo recuperado, sin inventar.
- Usa exactamente "No se puede determinar con certeza solo con el contexto recuperado" solo cuando el contexto realmente no permita responder.
Respuesta:
""".strip()


def _safe_join_under(base_dir: str, relative_path: str) -> str | None:
    """
    Une una ruta relativa asegurando que no escape del directorio base.
    Devuelve la ruta absoluta segura o None si es invÃ¡lida.
    """
    if not relative_path:
        return None

    safe = os.path.normpath(relative_path).strip()
    if (
        safe.startswith("..")
        or os.path.isabs(safe)
        or safe.startswith(("/", "\\"))
    ):
        return None

    base_abs = os.path.abspath(base_dir)
    full_abs = os.path.abspath(os.path.join(base_abs, safe))
    if not (full_abs == base_abs or full_abs.startswith(base_abs + os.sep)):
        return None

    return full_abs


def _detect_scp_filename(text: str) -> str | None:
    """
    Detecta referencias como:
    - SCP 0102/2012
    - SCP/0102/2012
    - SCP_0102_2012
    - SCP-0102-2012
    y retorna el nombre de PDF mÃ¡s probable dentro de PDFS_DIR.
    """
    flexible = re.search(r"SCP[\s/_-]*0*(\d{1,4})[\s/_-]*(\d{4})", text or "", re.IGNORECASE)
    if not flexible:
        return None

    num = flexible.group(1).zfill(4)
    year = flexible.group(2)
    canonical = f"SCP_{num}_{year}.pdf"

    canonical_path = _safe_join_under(PDFS_DIR, canonical)
    if canonical_path and os.path.isfile(canonical_path):
        return canonical

    # Fallback para variantes tipo _V2, -S1, etc.
    pattern = os.path.join(PDFS_DIR, f"SCP_{num}_{year}*.pdf")
    candidates = glob.glob(pattern)
    if not candidates:
        return None

    candidates_sorted = sorted(
        candidates,
        key=lambda p: (
            0 if os.path.basename(p).lower() == canonical.lower() else 1,
            len(os.path.basename(p)),
            os.path.basename(p).lower(),
        ),
    )
    return os.path.basename(candidates_sorted[0])


# ==========================
# PDF UTILS
# ==========================

def extraer_texto_pdf(pdf_bytes: bytes) -> str:
    texto_total = []
    with fitz.open(stream=pdf_bytes, filetype="pdf") as doc:
        for page in doc:
            texto_total.append(page.get_text())
    return "\n".join(texto_total)


def split_en_parrafos(texto: str):
    texto = texto.replace("\r\n", "\n").replace("\r", "\n")
    bloques = re.split(r"\n\s*\n", texto)
    return [b.strip() for b in bloques if len(b.strip()) >= 120]


def construir_contexto_desde_doc(texto_doc: str, pregunta: str, top_k=5):
    parrafos = split_en_parrafos(texto_doc)
    if not parrafos:
        return ""

    vec = TfidfVectorizer(lowercase=True, strip_accents="unicode")
    matriz = vec.fit_transform(parrafos)
    q_vec = vec.transform([pregunta])

    sims = cosine_similarity(q_vec, matriz).flatten()
    idxs = sims.argsort()[::-1][:top_k]

    return "\n---\n".join(parrafos[i] for i in idxs)


# ==========================
# ENDPOINTS PRINCIPALES
# ==========================

@app.get("/")
def home():
    return {"message": "LexEdu / JusticiaIA activo!"}


# ---------- Preguntas normales + RAG ----------
@app.post("/preguntar")
def preguntar():
    inicio = time.perf_counter()
    try:
        data = request.get_json(force=True)
        pregunta = _coalesce_question(data)

        if not pregunta:
            return {"error": "Pregunta vacia"}, 400

        filename = _detect_scp_filename(pregunta)
        if filename:
            rag_inicio = time.perf_counter()
            path = _safe_join_under(PDFS_DIR, filename)
            if path and os.path.isfile(path):
                with open(path, "rb") as f:
                    texto = extraer_texto_pdf(f.read())
                matter = infer_matter(pregunta)
                if _is_out_of_scope_branch_question(pregunta):
                    refusal = _prefix_agent_label(_repository_out_of_scope_message(), _repository_agent_label(matter))
                    documentos = _register_rag_performance("/preguntar", "fuera-de-rama", 0.0, 0.0)
                    return {
                        "respuesta": refusal,
                        "agente": _repository_agent_label(matter),
                        "modo": "fuera-de-rama",
                        "tiempo_rag_segundos": 0.0,
                        "tiempo_llm_segundos": 0.0,
                        "tiempo_respuesta_segundos": 0.0,
                        "cantidad_documentos_cargados": documentos,
                    }
                contexto = construir_contexto_desde_doc(texto, pregunta)
                bloque = _select_focus_block(contexto, pregunta)
                agent_label = _repository_agent_label(matter)
                prompt = _build_branch_assistant_prompt(pregunta, "", contexto, bloque, agent_label, scope="documento")
                resp = _prefix_agent_label(ask_model(llm, prompt), agent_label)
                rag_segundos = time.perf_counter() - rag_inicio
                total_segundos = time.perf_counter() - inicio
                documentos = _register_rag_performance("/preguntar", "doc-controlado", total_segundos, rag_segundos)
                return {
                    "respuesta": resp,
                    "agente": agent_label,
                    "contexto_usado": contexto,
                    "bloque_usado": bloque,
                    "modo": "doc-controlado",
                    "tiempo_rag_segundos": round(rag_segundos, 4),
                    "tiempo_respuesta_segundos": round(total_segundos, 4),
                    "cantidad_documentos_cargados": documentos,
                }

        rag_inicio = time.perf_counter()
        matter = infer_matter(pregunta)
        if matter is None and re.search(r"(?:AS|AUTO\s+SUPREMO)[\s/_-]*0*\d{1,4}[\s/_-]*\d{4}", pregunta, re.IGNORECASE):
            matter = "familiar"
        if _is_out_of_scope_branch_question(pregunta):
            refusal = _prefix_agent_label(_repository_out_of_scope_message(), _repository_agent_label(matter))
            documentos = _register_rag_performance("/preguntar", "fuera-de-rama", 0.0, 0.0)
            return {
                "respuesta": refusal,
                "agente": _repository_agent_label(matter),
                "modo": "fuera-de-rama",
                "tiempo_rag_segundos": 0.0,
                "tiempo_llm_segundos": 0.0,
                "tiempo_respuesta_segundos": 0.0,
                "cantidad_documentos_cargados": documentos,
            }
        contexto = buscar_contexto(pregunta, matter=matter)
        if _mentions_scp_reference(pregunta) and not re.search(r"(?:AS|AUTO\s+SUPREMO)[\s/_-]*0*\d{1,4}[\s/_-]*\d{4}", pregunta, re.IGNORECASE):
            bloque = _select_focus_block(contexto, pregunta)
            agent_label = _repository_agent_label(matter)
            prompt = _build_branch_assistant_prompt(pregunta, "", contexto, bloque, agent_label, scope="global")
            resp = _prefix_agent_label(ask_model(llm, prompt), agent_label)
            rag_segundos = time.perf_counter() - rag_inicio
            total_segundos = time.perf_counter() - inicio
            documentos = _register_rag_performance("/preguntar", "rag-controlado", total_segundos, rag_segundos)
            return {
                "respuesta": resp,
                "agente": agent_label,
                "contexto_usado": contexto,
                "bloque_usado": bloque,
                "modo": "rag-controlado",
                "tiempo_rag_segundos": round(rag_segundos, 4),
                "tiempo_respuesta_segundos": round(total_segundos, 4),
                "cantidad_documentos_cargados": documentos,
            }

        if matter in {"constitucional", "familiar"}:
            bloque = _select_focus_block(contexto, pregunta)
            agent_label = _repository_agent_label(matter)
            llm_inicio = time.perf_counter()
            prompt = _build_branch_assistant_prompt(pregunta, "", contexto, bloque, agent_label, scope="global")
            resp = _prefix_agent_label(ask_model(llm, prompt), agent_label)
            llm_segundos = time.perf_counter() - llm_inicio
            rag_segundos = time.perf_counter() - rag_inicio
            total_segundos = time.perf_counter() - inicio
            documentos = _register_rag_performance("/preguntar", "rag-rama", total_segundos, rag_segundos)
            return {
                "respuesta": resp,
                "agente": agent_label,
                "contexto_usado": contexto,
                "bloque_usado": bloque,
                "modo": "rag-rama",
                "tiempo_rag_segundos": round(rag_segundos, 4),
                "tiempo_llm_segundos": round(llm_segundos, 4),
                "tiempo_respuesta_segundos": round(total_segundos, 4),
                "cantidad_documentos_cargados": documentos,
            }

        prompt = _build_prompt(pregunta, "", contexto)
        resp = ask_model(llm, prompt)
        rag_segundos = time.perf_counter() - rag_inicio
        total_segundos = time.perf_counter() - inicio
        documentos = _register_rag_performance("/preguntar", "global", total_segundos, rag_segundos)
        return {
            "respuesta": resp,
            "contexto_usado": contexto,
            "modo": "global",
            "tiempo_rag_segundos": round(rag_segundos, 4),
            "tiempo_respuesta_segundos": round(total_segundos, 4),
            "cantidad_documentos_cargados": documentos,
        }

    except QuotaExceededError as e:
        log.warning("Cuota agotada en /preguntar: %s", e)
        return {"error": str(e)}, 429
    except ModelNotFoundError as e:
        log.warning("Modelo no encontrado en /preguntar: %s", e)
        return {"error": str(e)}, 404
    except Exception as e:
        log.exception("Error en /preguntar")
        return {"error": str(e)}, 500


# ---------- Chat con historial ----------
@app.post("/chat")
def chat():
    inicio = time.perf_counter()
    try:
        data = request.get_json(force=True)
        pregunta = _coalesce_question(data)
        history = data.get("history") or []

        if not pregunta:
            return {"error": "La pregunta no puede estar vacia"}, 400

        display_name = _extract_display_name(data)
        casual = _smalltalk_response(pregunta, display_name)
        if casual:
            total_segundos = time.perf_counter() - inicio
            documentos = _register_chat_performance(
                "/chat",
                "smalltalk",
                total_segundos,
                rag_seconds=0.0,
                llm_seconds=0.0,
                fallback_usado=False,
                longitud_historial=len(history),
            )
            return {
                "response": casual,
                "mode": "smalltalk",
                "tiempo_rag_segundos": 0.0,
                "tiempo_llm_segundos": 0.0,
                "tiempo_respuesta_segundos": round(total_segundos, 4),
                "cantidad_documentos_cargados": documentos,
            }

        hist = _history_to_text(history)

        if _should_use_general_chat(pregunta):
            llm_inicio = time.perf_counter()
            prompt = _build_general_chat_prompt(pregunta, hist, display_name)
            resp = ask_model(llm, prompt)
            llm_segundos = time.perf_counter() - llm_inicio
            total_segundos = time.perf_counter() - inicio
            documentos = _register_chat_performance(
                "/chat",
                "general-chat",
                total_segundos,
                rag_seconds=0.0,
                llm_seconds=llm_segundos,
                fallback_usado=False,
                longitud_historial=len(history),
            )
            return {
                "response": resp,
                "mode": "general-chat",
                "tiempo_rag_segundos": 0.0,
                "tiempo_llm_segundos": round(llm_segundos, 4),
                "tiempo_respuesta_segundos": round(total_segundos, 4),
                "cantidad_documentos_cargados": documentos,
            }

        rag_inicio = time.perf_counter()
        matter = infer_matter(pregunta)
        if matter is None and re.search(r"(?:AS|AUTO\s+SUPREMO)[\s/_-]*0*\d{1,4}[\s/_-]*\d{4}", pregunta, re.IGNORECASE):
            matter = "familiar"
        if _is_out_of_scope_branch_question(pregunta):
            # El frontend muestra el nombre del agente en su propia cabecera.
            refusal = _repository_out_of_scope_message()
            documentos = _register_chat_performance(
                "/chat",
                "fuera-de-rama",
                time.perf_counter() - inicio,
                rag_seconds=0.0,
                llm_seconds=0.0,
                fallback_usado=False,
                longitud_historial=len(history),
            )
            return {
                "response": refusal,
                "agente": _repository_agent_label(matter),
                "mode": "fuera-de-rama",
                "tiempo_rag_segundos": 0.0,
                "tiempo_llm_segundos": 0.0,
                "tiempo_respuesta_segundos": 0.0,
                "cantidad_documentos_cargados": documentos,
            }
        contexto = buscar_contexto(pregunta, matter=matter)

        if _mentions_scp_reference(pregunta) and not re.search(r"(?:AS|AUTO\s+SUPREMO)[\s/_-]*0*\d{1,4}[\s/_-]*\d{4}", pregunta, re.IGNORECASE):
            bloque = _select_focus_block(contexto, pregunta)
            llm_inicio = time.perf_counter()
            agent_label = _repository_agent_label(matter)
            prompt = _build_branch_assistant_prompt(pregunta, hist, contexto, bloque, agent_label, scope="global")
            resp = _prefix_agent_label(ask_model(llm, prompt), agent_label)
            llm_segundos = time.perf_counter() - llm_inicio
            rag_segundos = time.perf_counter() - rag_inicio
            total_segundos = time.perf_counter() - inicio
            documentos = _register_chat_performance(
                "/chat",
                "scp-controlado",
                total_segundos,
                rag_segundos,
                llm_segundos,
                fallback_usado=False,
                longitud_historial=len(history),
            )
            return {
                "response": resp,
                "agente": agent_label,
                "mode": "scp-controlado",
                "fuentes": _extract_context_sources(contexto),
                "tiempo_rag_segundos": round(rag_segundos, 4),
                "tiempo_llm_segundos": round(llm_segundos, 4),
                "tiempo_respuesta_segundos": round(total_segundos, 4),
                "cantidad_documentos_cargados": documentos,
            }

        llm_inicio = time.perf_counter()
        if matter == "familiar":
            agent_label = _repository_agent_label(matter)
            agent_result = run_familiar_agent(
                pregunta,
                hist,
                llm,
                ask_model,
                buscar_contexto,
                buscar_normativa_familiar,
            )
            # La respuesta del endpoint no incluye la cabecera; el frontend
            # la renderiza una sola vez junto con las fuentes.
            resp = agent_result["response"]
            llm_segundos = time.perf_counter() - llm_inicio
            rag_segundos = time.perf_counter() - rag_inicio
            total_segundos = time.perf_counter() - inicio
            documentos = _register_chat_performance(
                "/chat",
                "rag-rama",
                total_segundos,
                rag_seconds=rag_segundos,
                llm_seconds=llm_segundos,
                fallback_usado=False,
                longitud_historial=len(history),
            )
            return {
                "response": resp,
                "agente": agent_label,
                "mode": "rag-rama",
                "fuentes": agent_result.get("fuentes", []),
                "tiempo_rag_segundos": round(rag_segundos, 4),
                "tiempo_llm_segundos": round(llm_segundos, 4),
                "tiempo_respuesta_segundos": round(total_segundos, 4),
                "cantidad_documentos_cargados": documentos,
            }

        prompt = _build_prompt(pregunta, hist, contexto)
        resp = ask_model(llm, prompt)
        llm_segundos = time.perf_counter() - llm_inicio
        rag_segundos = time.perf_counter() - rag_inicio
        total_segundos = time.perf_counter() - inicio
        documentos = _register_chat_performance(
            "/chat",
            "rag",
            total_segundos,
            rag_segundos,
            llm_segundos,
            fallback_usado=False,
            longitud_historial=len(history),
        )
        return {
            "response": resp,
            "mode": "rag",
            "fuentes": _extract_context_sources(contexto),
            "tiempo_rag_segundos": round(rag_segundos, 4),
            "tiempo_llm_segundos": round(llm_segundos, 4),
            "tiempo_respuesta_segundos": round(total_segundos, 4),
            "cantidad_documentos_cargados": documentos,
        }

    except QuotaExceededError as e:
        log.warning("Cuota agotada en /chat: %s", e)
        return {"error": str(e)}, 429
    except ModelNotFoundError as e:
        log.warning("Modelo no encontrado en /chat: %s", e)
        return {"error": str(e)}, 404
    except Exception as e:
        log.exception("Error en /chat")
        return {"error": str(e)}, 500


@app.post("/asistente/consultar")
def asistente_consultar():
    inicio = time.perf_counter()
    try:
        data = request.get_json(force=True, silent=True) or {}
        if request.form:
            form_data = request.form.to_dict(flat=True)
            data = {**form_data, **data}
        if request.files:
            first_file = next(iter(request.files.values()), None)
            if first_file and first_file.filename:
                data.setdefault("_filename_hint", first_file.filename)
        mode = (data.get("mode") or data.get("modo") or "agente").strip().lower()
        pregunta = _coalesce_question(data)
        history = _parse_history_field(data.get("history"))
        display_name = _extract_display_name(data)
        hist = _history_to_text(history)

        if mode not in {"agente", "estudio"}:
            return {
                "error": "Modo no soportado. Usa agente o estudio.",
                "message": "Modo no soportado. Usa agente o estudio.",
            }, 400

        if mode == "agente":
            texto_adjunto = ""
            source = "text"
            if request.files:
                texto_adjunto, source = _extract_study_case_text_from_request()

            filename_hint = data.get("_filename_hint") or data.get("filename")
            document_matter = classify_supported_branch_ordered(texto_adjunto, filename_hint)
            question_matter = classify_supported_branch_ordered(pregunta)
            matter = document_matter or question_matter
            if not pregunta and not texto_adjunto and not filename_hint:
                return {
                    "error": "Falta texto utilizable en la consulta.",
                    "message": "Falta texto utilizable en la consulta.",
                    "hint": "Envía una pregunta o adjunta un PDF/imagen para que el agente detecte la rama.",
                    "mode": "agente",
                    }, 400

            if not matter or (not document_matter and _is_out_of_scope_branch_question(pregunta)):
                refusal = _prefix_agent_label(_unsupported_branch_message(), _repository_agent_label(matter))
                total_segundos = time.perf_counter() - inicio
                documentos = _register_chat_performance(
                    "/asistente/consultar",
                    "agente-fuera-de-rama",
                    total_segundos,
                    rag_seconds=0.0,
                    llm_seconds=0.0,
                    fallback_usado=False,
                    longitud_historial=len(history),
                )
                return {
                    "response": refusal,
                    "respuesta": refusal,
                    "agente": _repository_agent_label(matter),
                    "mode": "agente",
                    "tiempo_rag_segundos": 0.0,
                    "tiempo_llm_segundos": 0.0,
                    "tiempo_respuesta_segundos": round(total_segundos, 4),
                    "cantidad_documentos_cargados": documentos,
                }

            contexto_base = texto_adjunto or pregunta
            contexto = buscar_contexto(contexto_base, matter=matter)
            bloque = _select_focus_block(contexto, pregunta or texto_adjunto)
            agent_label = _repository_agent_label(matter)
            llm_inicio = time.perf_counter()
            prompt = _build_branch_assistant_prompt(pregunta, hist, contexto, bloque, agent_label, scope="global")
            resp = _prefix_agent_label(ask_model(llm, prompt), agent_label)
            llm_segundos = time.perf_counter() - llm_inicio
            rag_segundos = time.perf_counter() - inicio
            total_segundos = time.perf_counter() - inicio
            documentos = _register_chat_performance(
                "/asistente/consultar",
                "agente",
                total_segundos,
                rag_seconds=rag_segundos,
                llm_seconds=llm_segundos,
                fallback_usado=False,
                longitud_historial=len(history),
            )
            return {
                "response": resp,
                "respuesta": resp,
                "agente": agent_label,
                "mode": "agente",
                "contexto_usado": contexto,
                "bloque_usado": bloque,
                "tiempo_rag_segundos": round(rag_segundos, 4),
                "tiempo_llm_segundos": round(llm_segundos, 4),
                "tiempo_respuesta_segundos": round(total_segundos, 4),
                "cantidad_documentos_cargados": documentos,
                "source": source,
            }

        texto_caso, source = _extract_study_case_text_from_request()

        if not pregunta and not texto_caso:
            return {
                "error": "Debe enviar una pregunta o un PDF/imagen para el modo estudio.",
                "message": "Debe enviar una pregunta o un PDF/imagen para el modo estudio.",
                "mode": "estudio",
            }, 400

        if not pregunta:
            pregunta = f"Analisis libre sobre {data.get('_filename_hint') or data.get('filename') or 'documento adjunto'}"

        filename_hint = data.get("_filename_hint") or data.get("filename")
        matter = infer_matter(texto_caso or filename_hint or pregunta)
        agent_label = _repository_agent_label(matter) if matter else "Asistente Jurídico"
        contexto = texto_caso.strip() if texto_caso.strip() else pregunta
        bloque = _select_focus_block(contexto, pregunta or texto_caso or "")
        llm_inicio = time.perf_counter()
        prompt = _build_study_mode_prompt(
            pregunta or "Analisis de caso para estudio",
            hist,
            contexto or "Sin documento adjunto.",
            agent_label,
        )
        resp = _prefix_agent_label(ask_model(llm, prompt), agent_label)
        llm_segundos = time.perf_counter() - llm_inicio
        rag_segundos = time.perf_counter() - inicio
        total_segundos = time.perf_counter() - inicio
        documentos = _register_chat_performance(
            "/asistente/consultar",
            "estudio",
            total_segundos,
            rag_seconds=rag_segundos,
            llm_seconds=llm_segundos,
            fallback_usado=False,
            longitud_historial=len(history),
        )

        return {
            "response": resp,
            "respuesta": resp,
            "agente": agent_label,
            "mode": "estudio",
            "source": source,
            "contexto_usado": contexto,
            "bloque_usado": bloque,
            "tiempo_rag_segundos": round(rag_segundos, 4),
            "tiempo_llm_segundos": round(llm_segundos, 4),
            "tiempo_respuesta_segundos": round(total_segundos, 4),
            "cantidad_documentos_cargados": documentos,
        }

    except QuotaExceededError as e:
        log.warning("Cuota agotada en /asistente/consultar: %s", e)
        return {"error": str(e)}, 429
    except ModelNotFoundError as e:
        log.warning("Modelo no encontrado en /asistente/consultar: %s", e)
        return {"error": str(e)}, 404
    except Exception as e:
        log.exception("Error en /asistente/consultar")
        return {"error": str(e)}, 500


@app.post("/preguntar-doc")
def preguntar_doc():
    inicio = time.perf_counter()
    try:
        data = request.get_json(force=True)
        pregunta = _coalesce_question(data)
        filename = (data.get("filename") or "").strip()

        if not pregunta:
            return {"error": "La pregunta no puede estar vacia"}, 400
        if not filename:
            return {"error": "Falta filename"}, 400

        path = _safe_join_under(PDFS_DIR, filename)
        if not path or not os.path.isfile(path):
            return {"error": "Archivo no encontrado"}, 404

        with open(path, "rb") as f:
            texto = extraer_texto_pdf(f.read())

        contexto = construir_contexto_desde_doc(texto, pregunta)
        bloque = _select_focus_block(contexto, pregunta)
        prompt = _build_doc_focus_prompt(pregunta, "", bloque)
        resp = ask_model(llm, prompt)
        rag_segundos = time.perf_counter() - inicio
        total_segundos = rag_segundos
        documentos = _register_rag_performance("/preguntar-doc", "doc-controlado", total_segundos, rag_segundos)

        return {
            "respuesta": resp,
            "contexto_usado": contexto,
            "bloque_usado": bloque,
            "modo": "preguntar-doc-controlado",
            "tiempo_rag_segundos": round(rag_segundos, 4),
            "tiempo_respuesta_segundos": round(total_segundos, 4),
            "cantidad_documentos_cargados": documentos,
        }

    except QuotaExceededError as e:
        log.warning("Cuota agotada en /preguntar-doc: %s", e)
        return {"error": str(e)}, 429
    except ModelNotFoundError as e:
        log.warning("Modelo no encontrado en /preguntar-doc: %s", e)
        return {"error": str(e)}, 404
    except Exception as e:
        log.exception("Error en /preguntar-doc")
        return {"error": str(e)}, 500


# ---------- Comparar jurisprudencias ----------
@app.post("/buscar-jurisprudencia-similar")
def buscar_jurisprudencia_similar():
    try:
        texto_caso = ""
        top_k = 5
        fuente = "texto"

        if request.files:
            file = request.files.get("pdf") or request.files.get("image") or request.files.get("captura") or request.files.get("file")
            if not file:
                return {"error": "Debe enviar un archivo valido"}, 400

            contenido = file.read()
            if not contenido:
                return {"error": "Archivo vacio"}, 400

            top_k = int(request.form.get("top_k") or request.args.get("top_k") or 5)
            mimetype = (file.mimetype or "").lower()
            filename = (file.filename or "").lower()

            if "pdf" in mimetype or filename.endswith(".pdf"):
                texto_caso = extraer_texto_pdf(contenido)
                fuente = "pdf"
            elif mimetype.startswith("image/") or filename.endswith((".png", ".jpg", ".jpeg", ".webp", ".bmp")):
                if LLM_PROVIDER != "openai" or ask_model_from_image is None:
                    return {"error": "El analisis de imagen requiere LLM_PROVIDER=openai"}, 400
                prompt_imagen = (
                    "Extrae solo los hechos juridicamente relevantes visibles en esta captura o documento. "
                    "Si hay texto, transcribelo de forma limpia y breve. "
                    "Si parece un relato de caso, resume en 5 a 8 lineas los hechos, problema juridico y partes visibles, sin inventar lo no legible."
                )
                texto_caso = ask_model_from_image(llm, contenido, prompt_imagen, mime_type=mimetype or "image/png")
                fuente = "imagen"
            else:
                return {"error": "Formato no soportado. Usa PDF, imagen o texto."}, 400
        else:
            data = request.get_json(force=True, silent=True) or {}
            texto_caso = (data.get("texto_caso") or "").strip()
            top_k = int(data.get("top_k") or 5)
            fuente = "texto"

        if not texto_caso:
            return {"error": "Debe enviar PDF, imagen o texto"}, 400

        filename_hint = None
        if request.files:
            file = request.files.get("pdf") or request.files.get("image") or request.files.get("captura") or request.files.get("file")
            filename_hint = (file.filename or "").strip() if file and file.filename else None

        matter = classify_supported_branch_ordered(texto_caso, filename_hint)
        if not matter:
            refusal = _prefix_agent_label(_unsupported_branch_message(), _repository_agent_label(matter))
            return {
                "error": refusal,
                "message": refusal,
                "response": refusal,
                "respuesta": refusal,
                "agente": _repository_agent_label(matter),
                "mode": "estudio",
                "status": "fuera-de-rama",
                "fuente": fuente,
                "resultados": [],
                "caso_resumen": _fallback_case_summary(texto_caso),
                "caso_completo": texto_caso[:5000],
            }, 409

        resultados = buscar_similares_por_texto(texto_caso, top_k=top_k, matter=matter)

        caso_resumen = _summarize_case_for_similarity(texto_caso)
        resultados = _enrich_similarity_results(caso_resumen, resultados)

        return {
            "top_k": top_k,
            "fuente": fuente,
            "caso_resumen": caso_resumen,
            "caso_completo": texto_caso[:5000],
            "resultados": resultados
        }

    except QuotaExceededError as e:
        log.warning("Cuota agotada en /buscar-jurisprudencia-similar: %s", e)
        return {"error": str(e)}, 429
    except ModelNotFoundError as e:
        log.warning("Modelo no encontrado en /buscar-jurisprudencia-similar: %s", e)
        return {"error": str(e)}, 404
    except Exception as e:
        log.exception("Error en /buscar-jurisprudencia-similar")
        return {"error": str(e)}, 500


# ==========================
# INGESTA SUPABASE
# ==========================

SUPABASE_LEGAL_BUCKET = os.getenv("SUPABASE_LEGAL_BUCKET", "legal-documents")
SUPABASE_LEGAL_TABLE = os.getenv("SUPABASE_LEGAL_TABLE", "legal_documents")
SUPABASE_LEGAL_TEXTS_TABLE = os.getenv("SUPABASE_LEGAL_TEXTS_TABLE", "legal_document_texts")
SUPABASE_LEGAL_CHUNKS_TABLE = os.getenv("SUPABASE_LEGAL_CHUNKS_TABLE", "legal_document_chunks")
SUPABASE_CASES_TABLE = os.getenv("SUPABASE_CASES_TABLE", "cases")
SUPABASE_CLIENTS_TABLE = os.getenv("SUPABASE_CLIENTS_TABLE", "clients")
SUPABASE_METRICS_TABLE = os.getenv("SUPABASE_METRICS_TABLE", "metricas_rendimiento")
SUPABASE_CHAT_METRICS_TABLE = os.getenv("SUPABASE_CHAT_METRICS_TABLE", "metricas_chat")
SUPABASE_REPOSITORY_METRICS_TABLE = os.getenv("SUPABASE_REPOSITORY_METRICS_TABLE", "metricas_repositorios")
LOCAL_EXTRACTED_TXT_DIR = os.path.join(BASE_DIR, "dataset", "txt")


@app.post("/admin/process-legal-document")
def process_legal_document_endpoint():
    if sb is None:
        return {"error": "Supabase no configurado"}, 503

    try:
        data = request.get_json(force=True) or {}
        document_id = (data.get("document_id") or "").strip()
        if not document_id:
            return {"error": "Falta document_id"}, 400

        result = process_legal_document(
            sb=sb,
            document_id=document_id,
            bucket=SUPABASE_LEGAL_BUCKET,
            documents_table=SUPABASE_LEGAL_TABLE,
            texts_table=SUPABASE_LEGAL_TEXTS_TABLE,
            chunks_table=SUPABASE_LEGAL_CHUNKS_TABLE,
            local_txt_dir=LOCAL_EXTRACTED_TXT_DIR,
        )
        return {"status": "ok", "result": result}
    except Exception as e:
        log.exception("Error en /admin/process-legal-document")
        return {"error": str(e)}, 500


@app.post("/admin/expedientes/<document_id>/procesar")
def procesar_expediente(document_id: str):
    if sb is None:
        return {"error": "Supabase no configurado"}, 503

    try:
        result = process_legal_document(
            sb=sb,
            document_id=document_id,
            bucket=SUPABASE_LEGAL_BUCKET,
            documents_table=SUPABASE_LEGAL_TABLE,
            texts_table=SUPABASE_LEGAL_TEXTS_TABLE,
            chunks_table=SUPABASE_LEGAL_CHUNKS_TABLE,
            local_txt_dir=LOCAL_EXTRACTED_TXT_DIR,
        )
        return {"status": "ok", "result": result}
    except Exception as e:
        log.exception("Error en /admin/expedientes/<document_id>/procesar")
        return {"error": str(e)}, 500


@app.delete("/repositorios/<document_id>")
def eliminar_repositorio(document_id: str):
    if sb is None:
        return {"error": "Supabase no configurado"}, 503

    try:
        document = _get_document_detail(document_id)
        if not document:
            return {"error": "Documento no encontrado"}, 404

        deleted = _delete_document_related_data(document_id)
        return {
            "status": "ok",
            "message": "Documento eliminado correctamente.",
            "metadata": {
                "document_id": document_id,
                "status": "eliminado",
                "modo": "repositorio-delete",
            },
            "detalles": deleted,
        }
    except Exception as e:
        log.exception("Error en DELETE /repositorios/<document_id>")
        return {
            "error": "No se pudo eliminar el documento del repositorio.",
            "message": "No se pudo eliminar el documento del repositorio.",
            "detalle": str(e),
        }, 500


@app.delete("/expedientes/<document_id>")
def eliminar_expediente(document_id: str):
    return eliminar_repositorio(document_id)


def _handle_document_upload(*, modo: str):
    if sb is None:
        return {"error": "Supabase no configurado"}, 503

    try:
        file = request.files.get("pdf") or request.files.get("file")
        if not file:
            return {"error": "Debe enviar un PDF en el campo pdf"}, 400

        contenido = file.read()
        if not contenido:
            return {"error": "Archivo vacio"}, 400

        filename = (file.filename or "").strip() or "expediente.pdf"
        if not filename.lower().endswith(".pdf"):
            return {"error": "Solo se permiten archivos PDF"}, 400

        title = _clean_optional_text(request.form.get("title")) or os.path.splitext(filename)[0]
        summary = _clean_optional_text(request.form.get("summary"))
        case_number = _clean_optional_text(request.form.get("case_number"))
        year_raw = _clean_optional_text(request.form.get("year"))
        type_raw = _clean_optional_text(request.form.get("type"))
        tags_raw = _clean_optional_text(request.form.get("tags"))
        uploader_id = _clean_optional_text(request.form.get("uploader_id"))
        materia_raw = _clean_optional_text(request.form.get("materia") or request.form.get("rama"))
        submateria_raw = _clean_optional_text(request.form.get("submateria"))
        tema_principal_raw = _clean_optional_text(request.form.get("tema_principal") or request.form.get("tema"))
        auto_process = _parse_bool(request.form.get("auto_process"), default=True)

        year = int(year_raw) if year_raw and year_raw.isdigit() else None
        doc_type = type_raw or None
        tags = [tag.strip() for tag in (tags_raw or "").split(",") if tag.strip()]
        materia = materia_raw.lower() if materia_raw else None
        submateria = submateria_raw.lower() if submateria_raw else None
        tema_principal = tema_principal_raw or None

        document_id = str(uuid.uuid4())
        safe_name = re.sub(r"[^A-Za-z0-9._-]+", "_", filename).strip("_") or f"{document_id}.pdf"
        storage_path = f"expedientes/{document_id}/{safe_name}"

        _upload_pdf_to_storage(contenido, storage_path, content_type=file.mimetype or "application/pdf")

        payload = {
            "id": document_id,
            "title": title,
            "summary": summary,
            "case_number": case_number,
            "original_filename": filename,
            "storage_path": storage_path,
            "year": year,
            "type": doc_type,
            "tags": tags or None,
            "uploader_id": uploader_id,
            "materia": materia,
            "submateria": submateria,
            "tema_principal": tema_principal,
        }

        sb.table(SUPABASE_LEGAL_TABLE).insert(payload).execute()

        result = {
            "document_id": document_id,
            "title": title,
            "storage_path": storage_path,
            "original_filename": filename,
            "auto_process": auto_process,
            "uploaded": True,
        }

        if auto_process:
            processed = process_legal_document(
                sb=sb,
                document_id=document_id,
                bucket=SUPABASE_LEGAL_BUCKET,
                documents_table=SUPABASE_LEGAL_TABLE,
                texts_table=SUPABASE_LEGAL_TEXTS_TABLE,
                chunks_table=SUPABASE_LEGAL_CHUNKS_TABLE,
                local_txt_dir=LOCAL_EXTRACTED_TXT_DIR,
                forced_materia=materia,
                forced_submateria=submateria,
                forced_tema_principal=tema_principal,
            )
            result["processed"] = processed
        else:
            result["processed"] = None

        response_payload = {
            "status": "ok",
            "document_id": document_id,
            "storage_path": storage_path,
            "original_filename": filename,
            "auto_process": auto_process,
            "metadata": {
                "document_id": document_id,
                "status": "indexado" if auto_process else "subido",
                "modo": modo,
            },
            "result": result,
        }
        return response_payload
    except Exception as e:
        log.exception("Error en subida de documento")
        return {"error": str(e)}, 500


@app.post("/admin/expedientes/subir")
def subir_expediente():
    return _handle_document_upload(modo="admin-expediente-subir")


@app.post("/repositorios/subir")
def subir_repositorio():
    return _handle_document_upload(modo="repositorio-subir")


@app.get("/catalogo/ramas")
def catalogo_ramas():
    return {
        "items": [
            {"value": "familiar", "label": "Familiar"},
            {"value": "constitucional", "label": "Constitucional"},
        ]
    }


@app.get("/expedientes")
def listar_expedientes():
    if sb is None:
        return {"error": "Supabase no configurado"}, 503

    try:
        inicio = time.perf_counter()
        limit = int(request.args.get("limit", 100))
        limit = max(1, min(limit, 500))
        items = _list_documentos_expedientes(limit=limit)
        total_segundos = time.perf_counter() - inicio
        _register_repository_performance(
            "/expedientes",
            "repositorios-listado",
            total_segundos,
            rag_seconds=0.0,
            accion="listar",
        )
        return {"items": items, "count": len(items)}
    except Exception as e:
        log.exception("Error en /expedientes")
        return {"error": str(e)}, 500


@app.get("/expedientes/<document_id>")
def detalle_expediente(document_id: str):
    if sb is None:
        return {"error": "Supabase no configurado"}, 503

    try:
        inicio = time.perf_counter()
        document = _get_document_detail(document_id)
        if not document:
            return {"error": "Documento no encontrado"}, 404
        total_segundos = time.perf_counter() - inicio
        _register_repository_performance(
            f"/expedientes/{document_id}",
            "repositorios-detalle",
            total_segundos,
            rag_seconds=0.0,
            document_id=document_id,
            accion="abrir",
        )
        return document
    except Exception as e:
        log.exception("Error en /expedientes/<document_id>")
        return {"error": str(e)}, 500


@app.get("/expedientes/<document_id>/pdf")
def ver_pdf_expediente(document_id: str):
    if sb is None:
        return {"error": "Supabase no configurado"}, 503
    inicio = time.perf_counter()
    response = _document_pdf_response(document_id)
    total_segundos = time.perf_counter() - inicio
    if not isinstance(response, tuple):
        _register_repository_performance(
            f"/expedientes/{document_id}/pdf",
            "repositorios-pdf",
            total_segundos,
            rag_seconds=0.0,
            document_id=document_id,
            accion="ver_pdf",
        )
    return response


@app.post("/expedientes/<document_id>/consultar")
def consultar_expediente(document_id: str):
    inicio = time.perf_counter()
    try:
        if sb is None:
            return {"error": "Supabase no configurado"}, 503

        document = _get_document_detail(document_id)
        if not document:
            return {"error": "Documento no encontrado"}, 404

        data = request.get_json(force=True) or {}
        pregunta = _coalesce_question(data)
        if not pregunta:
            return {"error": "La pregunta no puede estar vacia"}, 400

        storage_path = (document.get("storage_path") or "").strip()
        if not storage_path:
            return {"error": "El documento no tiene storage_path"}, 404

        rag_inicio = time.perf_counter()
        pdf_bytes = download_storage_bytes(sb, SUPABASE_LEGAL_BUCKET, storage_path)
        texto = extraer_texto_pdf(pdf_bytes)
        contexto = construir_contexto_desde_doc(texto, pregunta)
        bloque = _select_focus_block(contexto, pregunta)
        prompt = _build_doc_focus_prompt(pregunta, "", bloque)
        llm_inicio = time.perf_counter()
        resp = _coerce_visible_answer(ask_model(llm, prompt))
        llm_segundos = time.perf_counter() - llm_inicio
        rag_segundos = time.perf_counter() - rag_inicio
        total_segundos = time.perf_counter() - inicio
        documentos = _register_rag_performance(
            f"/expedientes/{document_id}/consultar",
            "expediente-controlado",
            total_segundos,
            rag_segundos,
        )

        return {
            "respuesta": resp,
            "documento": {
                "id": document.get("id"),
                "title": document.get("title"),
                "materia": document.get("materia"),
                "submateria": document.get("submateria"),
                "tema_principal": document.get("tema_principal"),
                "estado": document.get("estado"),
                "pdf_public_url": document.get("pdf_public_url"),
                "ai_detectado": document.get("ai_detectado"),
            },
            "contexto_usado": contexto,
            "bloque_usado": bloque,
            "tiempo_rag_segundos": round(rag_segundos, 4),
            "tiempo_llm_segundos": round(llm_segundos, 4),
            "tiempo_respuesta_segundos": round(total_segundos, 4),
            "cantidad_documentos_cargados": documentos,
            "modo": "expediente-controlado",
        }
    except Exception as e:
        log.exception("Error en /expedientes/<document_id>/consultar")
        return {"error": str(e)}, 500


@app.get("/repositorios")
def listar_repositorios():
    return listar_expedientes()


@app.get("/repositorios/<document_id>")
def detalle_repositorio(document_id: str):
    return detalle_expediente(document_id)


@app.get("/repositorios/<document_id>/pdf")
def pdf_repositorio(document_id: str):
    return ver_pdf_expediente(document_id)


@app.post("/repositorios/<document_id>/consultar")
def consultar_repositorio(document_id: str):
    inicio = time.perf_counter()
    try:
        if sb is None:
            return {"error": "Supabase no configurado"}, 503

        document = _get_document_detail(document_id)
        if not document:
            return {"error": "Documento no encontrado"}, 404

        data = request.get_json(force=True, silent=True) or {}
        pregunta = _coalesce_question(data)
        if not pregunta:
            return {"error": "La pregunta no puede estar vacia"}, 400

        if _is_out_of_scope_branch_question(pregunta):
            refusal = _repository_out_of_scope_message()
            agent_label = _repository_agent_label(document.get("materia"))
            refusal = _prefix_agent_label(refusal, agent_label)
            return {
                "respuesta": refusal,
                "response": refusal,
                "answer": refusal,
                "message": refusal,
                "result": refusal,
                "clasificacion": _format_document_classification(document),
                "metadata": {
                    "document_id": document_id,
                    "status": document.get("estado") or "indexado",
                    "modo": "repositorio-fuera-de-rama",
                    "agente": agent_label,
                },
                "agente": agent_label,
            }, 409

        if (document.get("estado") or "").strip().lower() != "indexado":
            return {
                "error": "El documento aun no esta indexado. Procesa el expediente antes de consultarlo con IA.",
                "metadata": {
                    "document_id": document_id,
                    "status": document.get("estado") or "pendiente",
                    "modo": "repositorio-no-indexado",
                },
            }, 409

        chunks = _get_indexed_document_chunks(document_id)
        if not chunks:
            return {
                "error": "No se encontraron chunks indexados para este documento.",
                "metadata": {
                    "document_id": document_id,
                    "status": document.get("estado") or "indexado",
                    "modo": "repositorio-sin-chunks",
                },
            }, 409

        rag_inicio = time.perf_counter()
        contexto, bloque = _build_document_context_from_chunks(chunks, pregunta, top_k=4)
        if not contexto.strip():
            return {
                "error": "No fue posible construir contexto con el documento indexado.",
                "message": "No fue posible construir contexto con el documento indexado.",
                "metadata": {
                    "document_id": document_id,
                    "status": document.get("estado") or "indexado",
                    "modo": "repositorio-sin-contexto",
                },
            }, 503

        clasificacion = _format_document_classification(document)
        agent_label = _repository_agent_label(document.get("materia") or infer_matter(pregunta))
        prompt = _build_repository_answer_prompt(pregunta, "", contexto, bloque, clasificacion, agent_label, scope="documento")
        llm_inicio = time.perf_counter()
        resp = _prefix_agent_label(_coerce_visible_answer(ask_model(llm, prompt)), agent_label)
        llm_segundos = time.perf_counter() - llm_inicio
        rag_segundos = time.perf_counter() - rag_inicio
        total_segundos = time.perf_counter() - inicio

        _register_repository_performance(
            f"/repositorios/{document_id}/consultar",
            "rag-extractivo",
            total_segundos,
            rag_segundos,
            document_id=document_id,
            accion="consultar",
        )

        metadata = {
            "document_id": document_id,
            "status": document.get("estado") or "indexado",
            "modo": "rag-extractivo",
            "agente": agent_label,
        }

        return {
            "respuesta": resp,
            "response": resp,
            "answer": resp,
            "message": resp,
            "result": resp,
            "clasificacion": clasificacion,
            "metadata": metadata,
            "agente": agent_label,
            "documento": {
                "id": document.get("id"),
                "title": document.get("title"),
                "materia": document.get("materia"),
                "submateria": document.get("submateria"),
                "tema_principal": document.get("tema_principal"),
                "estado": document.get("estado"),
                "pdf_public_url": document.get("pdf_public_url"),
                "ai_detectado": document.get("ai_detectado"),
            },
            "contexto_usado": contexto,
            "bloque_usado": bloque,
            "tiempo_rag_segundos": round(rag_segundos, 4),
            "tiempo_llm_segundos": round(llm_segundos, 4),
            "tiempo_respuesta_segundos": round(total_segundos, 4),
        }
    except QuotaExceededError as e:
        log.warning("Cuota agotada en /repositorios/<document_id>/consultar: %s", e)
        return {
            "error": str(e),
            "message": str(e),
            "metadata": {
                "document_id": document_id,
                "status": "error-cuota",
                "modo": "rag-extractivo",
            },
        }, 503
    except ModelNotFoundError as e:
        log.warning("Modelo no encontrado en /repositorios/<document_id>/consultar: %s", e)
        return {
            "error": str(e),
            "message": str(e),
            "metadata": {
                "document_id": document_id,
                "status": "error-modelo",
                "modo": "rag-extractivo",
            },
        }, 503
    except Exception as e:
        log.exception("Error en /repositorios/<document_id>/consultar")
        return {
            "error": "No se pudo completar la consulta asistida sobre el repositorio.",
            "message": "No se pudo completar la consulta asistida sobre el repositorio.",
            "detalle": str(e),
            "metadata": {
                "document_id": document_id,
                "status": "error",
                "modo": "rag-extractivo",
            },
        }, 503


@app.post("/repositorios/consultar")
def consultar_repositorio_global():
    inicio = time.perf_counter()
    try:
        if sb is None:
            return {"error": "Supabase no configurado"}, 503

        data = request.get_json(force=True, silent=True) or {}
        pregunta = _coalesce_question(data)
        if not pregunta:
            return {"error": "La pregunta no puede estar vacia"}, 400

        scope = (data.get("scope") or "global").strip().lower()
        if scope and scope != "global":
            return {
                "error": "Este endpoint solo acepta scope=global.",
                "message": "Este endpoint solo acepta scope=global.",
                "metadata": {
                    "document_id": "global",
                    "status": "error-scope",
                    "modo": "repositorio-global",
                },
            }, 400

        if _is_out_of_scope_branch_question(pregunta):
            refusal = _repository_out_of_scope_message()
            refusal = _prefix_agent_label(refusal, "Agente Jurídico")
            return {
                "respuesta": refusal,
                "response": refusal,
                "answer": refusal,
                "message": refusal,
                "result": refusal,
                "clasificacion": "Fuera de rama",
                "metadata": {
                    "document_id": "global",
                    "status": "fuera-de-rama",
                    "modo": "repositorio-fuera-de-rama",
                    "agente": "Agente Jurídico",
                },
                "agente": "Agente Jurídico",
            }, 409

        if _is_count_question(pregunta):
            count_payload = _build_repository_count_answer(pregunta)
            _register_repository_performance(
                "/repositorios/consultar",
                "repositorio-global-conteo",
                0.0,
                rag_seconds=0.0,
                accion="conteo",
            )
            return count_payload

        chunks = _get_repository_chunks(limit=1500)
        if not chunks:
            return {
                "error": "No se encontraron documentos indexados en el repositorio.",
                "message": "No se encontraron documentos indexados en el repositorio.",
                "metadata": {
                    "document_id": "global",
                    "status": "sin-indexar",
                    "modo": "repositorio-global",
                },
            }, 409

        rag_inicio = time.perf_counter()
        question_matter = infer_matter(pregunta) or _dominant_repository_matter(chunks)
        agent_label = _repository_agent_label(question_matter)
        if _is_similarity_question(pregunta):
            documentos_similares = _rank_repository_documents(chunks, pregunta, top_k=5)
            if documentos_similares:
                contexto = "\n---\n".join(
                    f"[{item['titulo']} | {item['clasificacion']} | score:{item['score']}]\n{item['fragmento']}"
                    for item in documentos_similares
                )
                bloque = documentos_similares[0]["fragmento"]
                clasificacion = "global / similitud documental"
                prompt = _build_repository_answer_prompt(pregunta, "", contexto, bloque, clasificacion, agent_label, scope="global")
                llm_inicio = time.perf_counter()
                resp = _prefix_agent_label(_coerce_visible_answer(ask_model(llm, prompt)), agent_label)
                llm_segundos = time.perf_counter() - llm_inicio
                rag_segundos = time.perf_counter() - rag_inicio
                total_segundos = time.perf_counter() - inicio

                _register_repository_performance(
                    "/repositorios/consultar",
                    "repositorio-global-similitud",
                    total_segundos,
                    rag_segundos,
                    accion="similitud",
                )

                return {
                    "respuesta": resp,
                    "response": resp,
                    "answer": resp,
                    "message": resp,
                    "result": resp,
                    "clasificacion": clasificacion,
                    "metadata": {
                        "document_id": "global",
                        "status": "indexado",
                        "modo": "repositorio-global-similitud",
                        "agente": agent_label,
                    },
                    "agente": agent_label,
                    "documentos_similares": documentos_similares,
                    "contexto_usado": contexto,
                    "bloque_usado": bloque,
                    "tiempo_rag_segundos": round(rag_segundos, 4),
                    "tiempo_llm_segundos": round(llm_segundos, 4),
                    "tiempo_respuesta_segundos": round(total_segundos, 4),
                }

        contexto, bloque, clasificacion = _build_global_repository_context(chunks, pregunta, top_k=5)
        if not contexto.strip():
            return {
                "error": "No fue posible construir contexto global con los documentos indexados.",
                "message": "No fue posible construir contexto global con los documentos indexados.",
                "metadata": {
                    "document_id": "global",
                    "status": "sin-contexto",
                    "modo": "repositorio-global",
                },
            }, 503

        prompt = _build_repository_answer_prompt(pregunta, "", contexto, bloque, clasificacion, agent_label, scope="global")
        llm_inicio = time.perf_counter()
        resp = _prefix_agent_label(_coerce_visible_answer(ask_model(llm, prompt)), agent_label)
        llm_segundos = time.perf_counter() - llm_inicio
        rag_segundos = time.perf_counter() - rag_inicio
        total_segundos = time.perf_counter() - inicio

        _register_repository_performance(
            "/repositorios/consultar",
            "repositorio-global",
            total_segundos,
            rag_segundos,
            accion="consultar_global",
        )

        metadata = {
            "document_id": "global",
            "status": "indexado",
            "modo": "repositorio-global",
            "agente": agent_label,
        }

        return {
            "respuesta": resp,
            "response": resp,
            "answer": resp,
            "message": resp,
            "result": resp,
            "clasificacion": clasificacion,
            "metadata": metadata,
            "agente": agent_label,
            "contexto_usado": contexto,
            "bloque_usado": bloque,
            "tiempo_rag_segundos": round(rag_segundos, 4),
            "tiempo_llm_segundos": round(llm_segundos, 4),
            "tiempo_respuesta_segundos": round(total_segundos, 4),
        }
    except QuotaExceededError as e:
        log.warning("Cuota agotada en /repositorios/consultar: %s", e)
        return {
            "error": str(e),
            "message": str(e),
            "metadata": {
                "document_id": "global",
                "status": "error-cuota",
                "modo": "repositorio-global",
            },
        }, 503
    except ModelNotFoundError as e:
        log.warning("Modelo no encontrado en /repositorios/consultar: %s", e)
        return {
            "error": str(e),
            "message": str(e),
            "metadata": {
                "document_id": "global",
                "status": "error-modelo",
                "modo": "repositorio-global",
            },
        }, 503
    except Exception as e:
        log.exception("Error en /repositorios/consultar")
        return {
            "error": "No se pudo completar la consulta global del repositorio.",
            "message": "No se pudo completar la consulta global del repositorio.",
            "detalle": str(e),
            "metadata": {
                "document_id": "global",
                "status": "error",
                "modo": "repositorio-global",
            },
        }, 503


@app.post("/admin/rebuild-rag-index")
def rebuild_rag_index_endpoint():
    try:
        from rag_engine import rebuild_index

        total = rebuild_index()
        return {"status": "ok", "chunks": total}
    except Exception as e:
        log.exception("Error en /admin/rebuild-rag-index")
        return {"error": str(e)}, 500


@app.post("/admin/metrics-rendimiento/seed-demo")
def seed_metrics_rendimiento_demo():
    if sb is None:
        return {"error": "Supabase no configurado"}, 503

    try:
        rows = seed_demo_rag_metrics(sb, SUPABASE_METRICS_TABLE)
        return {"status": "ok", "insertados": rows}
    except Exception as e:
        log.exception("Error en /admin/metrics-rendimiento/seed-demo")
        return {"error": str(e)}, 500


@app.post("/admin/metrics-chat/seed-demo")
def seed_metrics_chat_demo():
    if sb is None:
        return {"error": "Supabase no configurado"}, 503

    try:
        rows = seed_demo_chat_metrics(sb, SUPABASE_CHAT_METRICS_TABLE)
        return {"status": "ok", "insertados": rows}
    except Exception as e:
        log.exception("Error en /admin/metrics-chat/seed-demo")
        return {"error": str(e)}, 500


@app.post("/admin/metrics-repositorios/seed-demo")
def seed_metrics_repositorios_demo():
    if sb is None:
        return {"error": "Supabase no configurado"}, 503

    try:
        rows = seed_demo_repository_metrics(sb, SUPABASE_REPOSITORY_METRICS_TABLE)
        return {"status": "ok", "insertados": rows}
    except Exception as e:
        log.exception("Error en /admin/metrics-repositorios/seed-demo")
        return {"error": str(e)}, 500


@app.post("/admin/metrics-rendimiento")
def crear_metrica_rendimiento():
    if sb is None:
        return {"error": "Supabase no configurado"}, 503

    try:
        data = request.get_json(force=True) or {}
        cantidad_documentos = int(data.get("cantidad_documentos"))
        tiempo_respuesta_segundos = float(data.get("tiempo_respuesta_segundos"))
        tiempo_rag_segundos = data.get("tiempo_rag_segundos")

        record_rag_metric(
            sb,
            SUPABASE_METRICS_TABLE,
            cantidad_documentos,
            tiempo_respuesta_segundos,
            tiempo_rag_segundos=float(tiempo_rag_segundos) if tiempo_rag_segundos is not None else None,
            endpoint=data.get("endpoint"),
            modo=data.get("modo"),
        )
        return {"status": "ok"}
    except Exception as e:
        log.exception("Error en /admin/metrics-rendimiento")
        return {"error": str(e)}, 500


@app.get("/metrics/rendimiento")
def listar_metricas_rendimiento():
    if sb is None:
        return {"error": "Supabase no configurado"}, 503

    try:
        limit = int(request.args.get("limit", 200))
        limit = max(1, min(limit, 1000))
        rows = fetch_rag_metrics(sb, SUPABASE_METRICS_TABLE, limit=limit)
        return {"items": rows, "count": len(rows)}
    except Exception as e:
        log.exception("Error en /metrics/rendimiento")
        return {"error": str(e)}, 500


@app.get("/metrics/rendimiento/regresion")
def regresion_metricas_rendimiento():
    if sb is None:
        return {"error": "Supabase no configurado"}, 503

    try:
        limit = int(request.args.get("limit", 200))
        limit = max(2, min(limit, 1000))
        rows = fetch_rag_metrics(sb, SUPABASE_METRICS_TABLE, limit=limit)
        resumen = compute_linear_regression(rows)
        return resumen
    except Exception as e:
        log.exception("Error en /metrics/rendimiento/regresion")
        return {"error": str(e)}, 500


@app.get("/metrics/chat")
def listar_metricas_chat():
    if sb is None:
        return {"error": "Supabase no configurado"}, 503

    try:
        limit = int(request.args.get("limit", 200))
        limit = max(1, min(limit, 1000))
        rows = fetch_chat_metrics(sb, SUPABASE_CHAT_METRICS_TABLE, limit=limit)
        return {"items": rows, "count": len(rows)}
    except Exception as e:
        log.exception("Error en /metrics/chat")
        return {"error": str(e)}, 500


@app.get("/metrics/chat/regresion")
def regresion_metricas_chat():
    if sb is None:
        return {"error": "Supabase no configurado"}, 503

    try:
        limit = int(request.args.get("limit", 200))
        limit = max(2, min(limit, 1000))
        rows = fetch_chat_metrics(sb, SUPABASE_CHAT_METRICS_TABLE, limit=limit)
        resumen = compute_linear_regression(rows)
        return resumen
    except Exception as e:
        log.exception("Error en /metrics/chat/regresion")
        return {"error": str(e)}, 500


@app.get("/metrics/repositorios")
def listar_metricas_repositorios():
    if sb is None:
        return {"error": "Supabase no configurado"}, 503

    try:
        limit = int(request.args.get("limit", 200))
        limit = max(1, min(limit, 1000))
        rows = fetch_repository_metrics(sb, SUPABASE_REPOSITORY_METRICS_TABLE, limit=limit)
        return {"items": rows, "count": len(rows)}
    except Exception as e:
        log.exception("Error en /metrics/repositorios")
        return {"error": str(e)}, 500


@app.get("/metrics/repositorios/regresion")
def regresion_metricas_repositorios():
    if sb is None:
        return {"error": "Supabase no configurado"}, 503

    try:
        limit = int(request.args.get("limit", 200))
        limit = max(2, min(limit, 1000))
        rows = fetch_repository_metrics(sb, SUPABASE_REPOSITORY_METRICS_TABLE, limit=limit)
        resumen = compute_linear_regression(rows)
        return resumen
    except Exception as e:
        log.exception("Error en /metrics/repositorios/regresion")
        return {"error": str(e)}, 500


@app.get("/dashboard/casos-clientes")
def dashboard_casos_clientes():
    if sb is None:
        return {"error": "Supabase no configurado"}, 503

    try:
        resumen = _build_cases_dashboard_summary()
        return {
            "status": "ok",
            "resumen": resumen,
            "casos": {
                "total": resumen["casos_total"],
                "activos": resumen["casos_activos"],
                "resueltos": resumen["casos_resueltos"],
                "otros": resumen["casos_otros"],
                "por_estado": resumen["casos_por_estado"],
            },
            "clientes": {
                "total": resumen["clientes_total"],
            },
            "relacion": resumen["relacion"],
            "regla_estado": resumen["regla_estado"],
        }
    except Exception as e:
        log.exception("Error en /dashboard/casos-clientes")
        return {"error": str(e)}, 500


# ==========================
# DEBUG
# ==========================

@app.get("/debug/routes")
def debug_routes():
    rutas = [
        {"endpoint": r.endpoint, "methods": list(r.methods), "rule": str(r)}
        for r in app.url_map.iter_rules()
    ]
    return {"routes": rutas}


@app.get("/debug/pdf-count")
def debug_pdf_count():
    pdfs = []
    for root, dirs, files in os.walk(PDFS_DIR):
        for fname in files:
            if fname.lower().endswith(".pdf"):
                pdfs.append(fname)

    return {
        "base_dir": PDFS_DIR,
        "pdf_count": len(pdfs),
        "files": pdfs
    }


# ==========================
# RUN SERVER
# ==========================

if __name__ == "__main__":
    port = int(os.getenv("PORT", "5000"))
    app.run(host="0.0.0.0", port=port, debug=True)

