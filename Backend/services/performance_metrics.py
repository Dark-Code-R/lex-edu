from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
from sklearn.linear_model import LinearRegression
from sklearn.metrics import r2_score


def _count_local_pdfs(pdfs_dir: str | Path) -> int:
    base = Path(pdfs_dir)
    if not base.exists():
        return 0
    return sum(1 for path in base.rglob("*.pdf") if path.is_file())


def count_loaded_documents(sb: Any, documents_table: str, pdfs_dir: str | Path) -> int:
    """
    Devuelve la cantidad de documentos cargados en el sistema.
    Prioriza Supabase y cae a la carpeta local de PDFs si no hay cliente.
    """
    if sb is not None:
        try:
            result = sb.table(documents_table).select("id", count="exact").execute()
            count = getattr(result, "count", None)
            if count is not None:
                return int(count)
            rows = getattr(result, "data", None) or []
            return len(rows)
        except Exception:
            pass

    return _count_local_pdfs(pdfs_dir)


def record_rag_metric(
    sb: Any,
    metrics_table: str,
    cantidad_documentos: int,
    tiempo_respuesta_segundos: float,
    *,
    tiempo_rag_segundos: float | None = None,
    endpoint: str | None = None,
    modo: str | None = None,
    log_path: str | Path | None = None,
) -> None:
    event = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "cantidad_documentos": int(cantidad_documentos),
        "tiempo_respuesta_segundos": round(float(tiempo_respuesta_segundos), 4),
        "tiempo_rag_segundos": round(float(tiempo_rag_segundos), 4) if tiempo_rag_segundos is not None else None,
        "endpoint": endpoint,
        "modo": modo,
    }

    _write_jsonl_event(log_path, event)

    if sb is None:
        return

    payload: dict[str, Any] = {
        "cantidad_documentos": int(cantidad_documentos),
        "tiempo_respuesta_segundos": round(float(tiempo_respuesta_segundos), 4),
    }
    if tiempo_rag_segundos is not None:
        payload["tiempo_rag_segundos"] = round(float(tiempo_rag_segundos), 4)
    if endpoint:
        payload["endpoint"] = endpoint
    if modo:
        payload["modo"] = modo

    sb.table(metrics_table).insert(payload).execute()


def _write_jsonl_event(log_path: str | Path | None, event: dict[str, Any]) -> None:
    target = Path(log_path or os.getenv("RAG_METRICS_LOG_PATH", "logs/rag_metrics.jsonl"))
    target.parent.mkdir(parents=True, exist_ok=True)

    with target.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(event, ensure_ascii=False, separators=(",", ":")) + "\n")


def record_chat_metric(
    sb: Any,
    metrics_table: str,
    cantidad_documentos: int,
    tiempo_respuesta_segundos: float,
    *,
    tiempo_rag_segundos: float | None = None,
    tiempo_llm_segundos: float | None = None,
    endpoint: str | None = None,
    modo: str | None = None,
    fallback_usado: bool | None = None,
    longitud_historial: int | None = None,
    log_path: str | Path | None = None,
) -> None:
    event = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "cantidad_documentos": int(cantidad_documentos),
        "tiempo_respuesta_segundos": round(float(tiempo_respuesta_segundos), 4),
        "tiempo_rag_segundos": round(float(tiempo_rag_segundos), 4) if tiempo_rag_segundos is not None else None,
        "tiempo_llm_segundos": round(float(tiempo_llm_segundos), 4) if tiempo_llm_segundos is not None else None,
        "endpoint": endpoint,
        "modo": modo,
        "fallback_usado": bool(fallback_usado) if fallback_usado is not None else None,
        "longitud_historial": int(longitud_historial) if longitud_historial is not None else None,
    }

    _write_jsonl_event(log_path or os.getenv("CHAT_METRICS_LOG_PATH", "logs/chat_metrics.jsonl"), event)

    if sb is None:
        return

    payload: dict[str, Any] = {
        "cantidad_documentos": int(cantidad_documentos),
        "tiempo_respuesta_segundos": round(float(tiempo_respuesta_segundos), 4),
    }
    if tiempo_rag_segundos is not None:
        payload["tiempo_rag_segundos"] = round(float(tiempo_rag_segundos), 4)
    if tiempo_llm_segundos is not None:
        payload["tiempo_llm_segundos"] = round(float(tiempo_llm_segundos), 4)
    if endpoint:
        payload["endpoint"] = endpoint
    if modo:
        payload["modo"] = modo
    if fallback_usado is not None:
        payload["fallback_usado"] = fallback_usado
    if longitud_historial is not None:
        payload["longitud_historial"] = int(longitud_historial)

    sb.table(metrics_table).insert(payload).execute()


def record_repository_metric(
    sb: Any,
    metrics_table: str,
    cantidad_documentos: int,
    tiempo_respuesta_segundos: float,
    *,
    tiempo_rag_segundos: float | None = None,
    endpoint: str | None = None,
    modo: str | None = None,
    document_id: str | None = None,
    accion: str | None = None,
    log_path: str | Path | None = None,
) -> None:
    event = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "cantidad_documentos": int(cantidad_documentos),
        "tiempo_respuesta_segundos": round(float(tiempo_respuesta_segundos), 4),
        "tiempo_rag_segundos": round(float(tiempo_rag_segundos), 4) if tiempo_rag_segundos is not None else None,
        "endpoint": endpoint,
        "modo": modo,
        "document_id": document_id,
        "accion": accion,
    }

    _write_jsonl_event(log_path or os.getenv("REPOSITORY_METRICS_LOG_PATH", "logs/repository_metrics.jsonl"), event)

    if sb is None:
        return

    payload: dict[str, Any] = {
        "cantidad_documentos": int(cantidad_documentos),
        "tiempo_respuesta_segundos": round(float(tiempo_respuesta_segundos), 4),
    }
    if tiempo_rag_segundos is not None:
        payload["tiempo_rag_segundos"] = round(float(tiempo_rag_segundos), 4)
    if endpoint:
        payload["endpoint"] = endpoint
    if modo:
        payload["modo"] = modo
    if document_id:
        payload["document_id"] = document_id
    if accion:
        payload["accion"] = accion

    sb.table(metrics_table).insert(payload).execute()


def fetch_rag_metrics(sb: Any, metrics_table: str, limit: int = 200) -> list[dict[str, Any]]:
    if sb is None:
        return []

    result = (
        sb.table(metrics_table)
        .select("*")
        .order("fecha_prueba", desc=False)
        .limit(limit)
        .execute()
    )
    return result.data or []


def fetch_chat_metrics(sb: Any, metrics_table: str, limit: int = 200) -> list[dict[str, Any]]:
    if sb is None:
        return []

    result = (
        sb.table(metrics_table)
        .select("*")
        .order("fecha_prueba", desc=False)
        .limit(limit)
        .execute()
    )
    return result.data or []


def fetch_repository_metrics(sb: Any, metrics_table: str, limit: int = 200) -> list[dict[str, Any]]:
    if sb is None:
        return []

    result = (
        sb.table(metrics_table)
        .select("*")
        .order("fecha_prueba", desc=False)
        .limit(limit)
        .execute()
    )
    return result.data or []


def compute_linear_regression(metrics: list[dict[str, Any]]) -> dict[str, Any]:
    data = [
        (
            int(row["cantidad_documentos"]),
            float(row["tiempo_respuesta_segundos"]),
        )
        for row in metrics
        if row.get("cantidad_documentos") is not None and row.get("tiempo_respuesta_segundos") is not None
    ]

    if len(data) < 2:
        return {
            "n_muestras": len(data),
            "pendiente": None,
            "intercepto": None,
            "r2": None,
            "mensaje": "Se necesitan al menos 2 puntos para calcular regresion lineal.",
        }

    X = np.array([[x] for x, _y in data], dtype=float)
    y = np.array([y for _x, y in data], dtype=float)

    model = LinearRegression()
    model.fit(X, y)
    y_pred = model.predict(X)

    return {
        "n_muestras": len(data),
        "pendiente": float(model.coef_[0]),
        "intercepto": float(model.intercept_),
        "r2": float(r2_score(y, y_pred)),
        "puntos": [
            {
                "cantidad_documentos": x,
                "tiempo_respuesta_segundos": y_val,
            }
            for (x, y_val) in data
        ],
    }


def seed_demo_rag_metrics(sb: Any, metrics_table: str) -> list[dict[str, Any]]:
    demo_rows = [
        {"cantidad_documentos": 10, "tiempo_respuesta_segundos": 1.2},
        {"cantidad_documentos": 20, "tiempo_respuesta_segundos": 1.8},
        {"cantidad_documentos": 30, "tiempo_respuesta_segundos": 2.4},
        {"cantidad_documentos": 40, "tiempo_respuesta_segundos": 3.0},
        {"cantidad_documentos": 50, "tiempo_respuesta_segundos": 3.6},
    ]

    if sb is None:
        return demo_rows

    sb.table(metrics_table).insert(demo_rows).execute()
    return demo_rows


def seed_demo_chat_metrics(sb: Any, metrics_table: str) -> list[dict[str, Any]]:
    demo_rows = [
        {"cantidad_documentos": 10, "tiempo_respuesta_segundos": 0.9, "tiempo_rag_segundos": 0.35, "tiempo_llm_segundos": 0.55, "modo": "rag", "fallback_usado": False, "longitud_historial": 2},
        {"cantidad_documentos": 20, "tiempo_respuesta_segundos": 1.1, "tiempo_rag_segundos": 0.48, "tiempo_llm_segundos": 0.62, "modo": "rag", "fallback_usado": False, "longitud_historial": 2},
        {"cantidad_documentos": 30, "tiempo_respuesta_segundos": 1.35, "tiempo_rag_segundos": 0.61, "tiempo_llm_segundos": 0.74, "modo": "rag", "fallback_usado": False, "longitud_historial": 3},
        {"cantidad_documentos": 40, "tiempo_respuesta_segundos": 1.62, "tiempo_rag_segundos": 0.74, "tiempo_llm_segundos": 0.88, "modo": "rag", "fallback_usado": False, "longitud_historial": 4},
        {"cantidad_documentos": 50, "tiempo_respuesta_segundos": 1.89, "tiempo_rag_segundos": 0.91, "tiempo_llm_segundos": 0.98, "modo": "rag", "fallback_usado": False, "longitud_historial": 4},
    ]

    if sb is None:
        return demo_rows

    sb.table(metrics_table).insert(demo_rows).execute()
    return demo_rows


def seed_demo_repository_metrics(sb: Any, metrics_table: str) -> list[dict[str, Any]]:
    demo_rows = [
        {"cantidad_documentos": 10, "tiempo_respuesta_segundos": 0.7, "tiempo_rag_segundos": 0.3, "modo": "repositorios-listado", "accion": "listar"},
        {"cantidad_documentos": 20, "tiempo_respuesta_segundos": 0.85, "tiempo_rag_segundos": 0.36, "modo": "repositorios-detalle", "accion": "abrir"},
        {"cantidad_documentos": 30, "tiempo_respuesta_segundos": 1.02, "tiempo_rag_segundos": 0.44, "modo": "repositorios-consulta", "accion": "consultar"},
        {"cantidad_documentos": 40, "tiempo_respuesta_segundos": 1.18, "tiempo_rag_segundos": 0.52, "modo": "repositorios-listado", "accion": "listar"},
        {"cantidad_documentos": 50, "tiempo_respuesta_segundos": 1.34, "tiempo_rag_segundos": 0.61, "modo": "repositorios-consulta", "accion": "consultar"},
    ]

    if sb is None:
        return demo_rows

    sb.table(metrics_table).insert(demo_rows).execute()
    return demo_rows
