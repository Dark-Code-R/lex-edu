from __future__ import annotations

import argparse
import os
from datetime import datetime, timedelta, timezone
from typing import Any

from dotenv import load_dotenv

try:
    from supabase import create_client
except Exception:
    create_client = None


BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ENV_PATH = os.path.join(BASE_DIR, ".env")
load_dotenv(ENV_PATH, override=True)

SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY")

CLIENTS_TABLE = os.getenv("SUPABASE_CLIENTS_TABLE", "clients")
CASES_TABLE = os.getenv("SUPABASE_CASES_TABLE", "cases")

DEMO_MARKER = "seed_demo_dashboard"


CLIENT_NAMES = [
    "Carlos Rivera",
    "Mariana Flores",
    "Luis Alberto Rojas",
    "Ana Patricia Quispe",
    "Jorge Mamani",
    "Lucia Castillo",
    "Pedro Saavedra",
    "Gabriela Choque",
    "Fernando Vera",
    "Sofía Aguilar",
    "Ricardo Paredes",
    "Daniela Núñez",
    "Marcelo Torres",
    "Paola Gutiérrez",
    "Héctor Lima",
    "Valeria Ramos",
    "Andrés Suárez",
    "Cynthia Molina",
    "Kevin Flores",
    "Elena Cabrera",
]

CASE_STATUS_CYCLE = [
    "ABIERTO",
    "EN PROCESO",
    "PENDIENTE",
    "ACTIVO",
    "RESUELTO",
    "CERRADO",
    "ARCHIVADO",
    "FINALIZADO",
]

MATTERS = [
    ("constitucional", "accion_de_libertad", "acción de libertad"),
    ("constitucional", "debido_proceso", "debido proceso"),
    ("constitucional", "amparo", "acción de amparo"),
    ("familiar", "proceso_familiar", "proceso familiar"),
    ("familiar", "ninez_y_adolescencia", "niñez y adolescencia"),
    ("familiar", "violencia", "violencia familiar"),
]

CASE_TITLES = [
    "Demanda de asistencia familiar",
    "Impugnación de filiación",
    "Acción de libertad por detención indebida",
    "Acción de amparo constitucional",
    "Proceso de violencia familiar",
    "Solicitud de guarda y custodia",
    "Nulidad de notificación",
    "Tutela de derechos fundamentales",
    "Asistencia familiar y medidas provisionales",
    "Revisión de sentencia constitucional",
]


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _make_supabase():
    if create_client is None:
        raise RuntimeError("No se pudo importar supabase. Revisa las dependencias del entorno.")
    if not SUPABASE_URL or not SUPABASE_KEY:
        raise RuntimeError("Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en .env")
    return create_client(SUPABASE_URL, SUPABASE_KEY)


def _insert_fallback(sb, table_name: str, rows: list[dict[str, Any]], variants: list[list[str]] | None = None) -> list[dict[str, Any]]:
    if not rows:
        return []

    variants = variants or []

    last_error: Exception | None = None
    for keep_keys in variants:
        try:
            payload = [{k: row.get(k) for k in keep_keys if k in row} for row in rows]
            result = sb.table(table_name).insert(payload).execute()
            return result.data or []
        except Exception as exc:
            last_error = exc

    raise RuntimeError(f"No se pudo insertar en {table_name}: {last_error}")


def _delete_demo_rows(sb) -> dict[str, int]:
    deleted_cases = 0

    try:
        result = sb.table(CASES_TABLE).delete().eq("task_notes", DEMO_MARKER).execute()
        deleted_cases = len(result.data or [])
    except Exception:
        deleted_cases = 0

    return {"cases": deleted_cases}


def _client_row(index: int) -> dict[str, Any]:
    base_name = CLIENT_NAMES[index % len(CLIENT_NAMES)]
    return {
        "full_name": base_name,
        "ci": f"CI-D{index:03d}",
        "phone": f"+591700{index:03d}{index:03d}",
        "email": f"demo{index:02d}@jurix.local",
        "address": f"Zona Demo {index + 1}, La Paz",
        "notes": DEMO_MARKER,
    }


def _case_row(index: int, client_id: str, created_at: datetime) -> dict[str, Any]:
    status = CASE_STATUS_CYCLE[index % len(CASE_STATUS_CYCLE)]
    started = created_at - timedelta(days=40 - index)
    deadline = started + timedelta(days=20 + (index % 12))
    title = CASE_TITLES[index % len(CASE_TITLES)]
    return {
        "title": title,
        "client_id": client_id,
        "status": status,
        "honorarios": float(500 + (index * 75)),
        "task_notes": DEMO_MARKER,
        "notes": f"{DEMO_MARKER} | {title}",
    }


def _load_existing_client_ids(sb, limit: int = 20) -> list[str]:
    result = sb.table(CLIENTS_TABLE).select("id,full_name").order("created_at", desc=True).limit(limit).execute()
    rows = result.data or []
    client_ids = [str(row.get("id") or "").strip() for row in rows if row.get("id")]
    return client_ids


def seed_demo(count: int = 20, clear_first: bool = False, dry_run: bool = False) -> dict[str, Any]:
    sb = _make_supabase()

    if clear_first and not dry_run:
        deleted = _delete_demo_rows(sb)
        print(f"Demo previo eliminado: casos={deleted['cases']}")

    case_rows: list[dict[str, Any]] = []

    existing_client_ids = _load_existing_client_ids(sb, limit=max(count, 20))
    if not existing_client_ids:
        raise RuntimeError("No hay clientes existentes para vincular los casos.")

    now = _now_utc()
    for i in range(count):
        client_id = existing_client_ids[i % len(existing_client_ids)]
        case_rows.append(_case_row(i, client_id, now - timedelta(days=i)))

    if dry_run:
        print(f"[DRY-RUN] Se crearían {count} casos demo vinculados a {len(existing_client_ids)} clientes existentes.")
        return {"clients": len(existing_client_ids), "cases": count, "dry_run": True}

    created_cases = _insert_fallback(
        sb,
        CASES_TABLE,
        case_rows,
        variants=[
            ["title", "client_id", "status", "honorarios", "task_notes"],
            ["title", "client_id", "status", "honorarios"],
            ["title", "client_id", "status"],
            ["title", "client_id"],
        ],
    )

    return {
        "clients": len(existing_client_ids),
        "cases": len(created_cases),
        "dry_run": False,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed de prueba para dashboard de casos y clientes")
    parser.add_argument("--count", type=int, default=20, help="Cantidad de clientes/casos a crear")
    parser.add_argument("--clear-demo", action="store_true", help="Elimina antes los registros demo creados por este script")
    parser.add_argument("--dry-run", action="store_true", help="Solo muestra lo que haría sin escribir en la base")
    args = parser.parse_args()

    if args.count < 1:
        raise SystemExit("--count debe ser mayor que 0")

    result = seed_demo(count=args.count, clear_first=args.clear_demo, dry_run=args.dry_run)
    print(result)


if __name__ == "__main__":
    main()
