import os
import glob
import logging
import re
from typing import Any, List
from collections import defaultdict

SCP_PATTERN = re.compile(r"SCP[\s/_-]*0*(\d{1,4})[\s/_-]*(\d{4})", re.IGNORECASE)
AS_PATTERN = re.compile(r"(?:AUTO\s+SUPREMO|AS)[\s/_-]*0*(\d{1,4})[\s/_-]*(\d{4})", re.IGNORECASE)

import fitz  # PyMuPDF
from dotenv import load_dotenv
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

from config.matters import ACTIVE_MATTERS, infer_matter, matches_matter

try:
    from supabase import create_client
except Exception:
    create_client = None

log = logging.getLogger("lexedu.rag")

# ========== CONFIG ==========

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS_DIR = os.path.join(BASE_DIR, "dataset", "rag_familiar")
ENV_PATH = os.path.join(BASE_DIR, ".env")
load_dotenv(ENV_PATH, override=True)

SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
SUPABASE_CHUNKS_TABLE = os.getenv("SUPABASE_RAG_CHUNKS_TABLE", "legal_document_chunks")

sb = create_client(SUPABASE_URL, SUPABASE_KEY) if (create_client and SUPABASE_URL and SUPABASE_KEY) else None

# ========== LECTURA DE PDFs / TXT ==========

def _extraer_texto_pdf(path: str) -> str:
    try:
        texto_total: list[str] = []
        with fitz.open(path) as doc:
            for page in doc:
                texto_total.append(page.get_text())
        return "\n".join(texto_total)
    except Exception as e:
        log.warning("No se pudo leer PDF %s: %s", path, e)
        return ""


def _split_en_parrafos(texto: str) -> list[str]:
    texto = texto.replace("\r\n", "\n").replace("\r", "\n")
    bloques = re.split(r"\n\s*\n", texto)
    parrafos: list[str] = []
    for b in bloques:
        p = b.strip()
        if len(p) >= 120:
            parrafos.append(p)
    return parrafos


def _load_docs_local() -> List[str]:
    textos: List[str] = []

    if not os.path.isdir(DOCS_DIR):
        log.warning("La carpeta de documentos no existe: %s", DOCS_DIR)
        return textos

    patrones = [
        os.path.join(DOCS_DIR, "**", "*.pdf"),
        os.path.join(DOCS_DIR, "**", "*.txt"),
        os.path.join(DOCS_DIR, "**", "*.md"),
    ]

    for pattern in patrones:
        for path in glob.glob(pattern, recursive=True):
            path_lower = path.lower()
            try:
                if path_lower.endswith(".pdf"):
                    txt = _extraer_texto_pdf(path)
                else:
                    with open(path, "r", encoding="utf-8", errors="ignore") as f:
                        txt = f.read()

                if not txt.strip():
                    continue

                filename = os.path.basename(path)
                parrafos = _split_en_parrafos(txt)

                for p in parrafos:
                    textos.append(f"[{filename}]\n{p}")
            except Exception as e:
                log.warning("No se pudo leer %s: %s", path, e)

    log.info("Se cargaron %d chunks locales desde %s", len(textos), DOCS_DIR)
    return textos


def _load_docs_supabase(matter: str | None = None) -> List[str]:
    if sb is None:
        return []

    textos: List[str] = []
    page_size = 1000
    start = 0

    while True:
        query = (
            sb.table(SUPABASE_CHUNKS_TABLE)
            .select("title,storage_path,chunk_index,content,materia,pareja_key,tipo_documento,pagina")
        )
        if matter and matter in ACTIVE_MATTERS:
            query = query.eq("materia", matter)
        else:
            query = query.in_("materia", list(ACTIVE_MATTERS))

        result = query.range(start, start + page_size - 1).execute()
        rows = result.data or []
        if not rows:
            break

        for row in rows:
            title = (row.get("title") or "").strip()
            storage_path = (row.get("storage_path") or "").strip()
            materia = (row.get("materia") or "").strip()
            pareja_key = (row.get("pareja_key") or "").strip()
            source_type = (row.get("tipo_documento") or "").strip()
            page = row.get("pagina")
            if title and storage_path:
                label = f"{title} | {storage_path}"
            else:
                label = title or storage_path or "documento"
            if pareja_key:
                label = f"{label} | pareja_key:{pareja_key}"
            if source_type:
                label = f"{label} | tipo_fuente:{source_type}"
            if page is not None:
                label = f"{label} | pagina:{page}"
            if materia:
                label = f"{label} | materia:{materia}"
            content = (row.get("content") or "").strip()
            if content:
                textos.append(f"[{label}]\n{content}")

        if len(rows) < page_size:
            break
        start += page_size

    if textos:
        log.info("Se cargaron %d chunks desde Supabase", len(textos))
    return textos

# ========== INDICE TF-IDF ==========

_DOCS_CACHE: List[str] | None = None
_vectorizer: TfidfVectorizer | None = None
_matrix = None

SPANISH_STOPWORDS = [
    "a","ante","bajo","cabe","con","contra","de","desde","durante","en","entre",
    "hacia","hasta","mediante","para","por","segun","sin","so","sobre","tras",
    "y","o","u","e","que","como","cual","quien","donde","cuando","cuanto",
    "el","la","los","las","un","una","unos","unas","al","del","lo","le","les",
    "se","su","sus","mi","mis","tu","tus","nuestro","nuestra","nuestros",
    "nuestras","este","esta","estos","estas","ese","esa","esos","esas",
    "aquel","aquella","aquellos","aquellas","yo","tu","usted","el","ella",
    "nosotros","vosotros","ustedes","ellos","ellas","me","te","nos","os",
    "esto","eso","aquello","si","si","no","ni","ya","tambien","muy","mas",
    "menos","cada","todo","toda","todos","todas"
]


def rebuild_index() -> int:
    global _DOCS_CACHE, _vectorizer, _matrix

    _DOCS_CACHE = _load_docs_supabase() or _load_docs_local()
    if not _DOCS_CACHE:
        log.warning("No hay documentos para indexar")
        _vectorizer = None
        _matrix = None
        return 0

    _vectorizer = TfidfVectorizer(
        lowercase=True,
        strip_accents="unicode",
        stop_words=SPANISH_STOPWORDS,
        max_df=1.0,
        min_df=1,
        ngram_range=(1, 2),
    )
    _matrix = _vectorizer.fit_transform(_DOCS_CACHE)
    log.info("Indice construido con %d chunks", len(_DOCS_CACHE))
    return len(_DOCS_CACHE)


def _ensure_loaded():
    if _DOCS_CACHE is None:
        rebuild_index()


def _detect_scp_reference(text: str) -> tuple[str, str] | None:
    match = SCP_PATTERN.search(text or "")
    if not match:
        return None
    return match.group(1).zfill(4), match.group(2)


def _detect_as_reference(text: str) -> tuple[str, str] | None:
    match = AS_PATTERN.search(text or "")
    if not match:
        return None
    return match.group(1).zfill(4), match.group(2)


def _load_document_chunks_from_supabase(question: str, matter: str | None = None) -> list[str]:
    if sb is None:
        return []

    reference = _detect_scp_reference(question) or _detect_as_reference(question)
    if not reference:
        return []

    num, year = reference
    plain_num = str(int(num))
    or_filter = (
        f"title.ilike.%{plain_num}/{year}%"
        f",title.ilike.%AS-{num}-{year}%"
        f",storage_path.ilike.%SCP_{num}_{year}%"
        f",storage_path.ilike.%AS_{num}_{year}%"
    )

    try:
        query = (
            sb.table(SUPABASE_CHUNKS_TABLE)
            .select("title,storage_path,chunk_index,content,materia,pareja_key,tipo_documento,pagina")
            .or_(or_filter)
            .order("chunk_index")
        )
        if matter and matter in ACTIVE_MATTERS:
            query = query.eq("materia", matter)
        else:
            query = query.in_("materia", list(ACTIVE_MATTERS))

        result = query.execute()
    except Exception as exc:
        log.warning("No se pudieron cargar chunks dirigidos desde Supabase: %s", exc)
        return []

    rows = result.data or []
    docs: list[str] = []
    for row in rows:
        title = (row.get("title") or "").strip()
        storage_path = (row.get("storage_path") or "").strip()
        materia = (row.get("materia") or "").strip()
        pareja_key = (row.get("pareja_key") or "").strip()
        source_type = (row.get("tipo_documento") or "").strip()
        page = row.get("pagina")
        label = title or storage_path or "documento"
        if pareja_key:
            label = f"{label} | pareja_key:{pareja_key}"
        if source_type:
            label = f"{label} | tipo_fuente:{source_type}"
        if page is not None:
            label = f"{label} | pagina:{page}"
        if materia:
            label = f"{label} | materia:{materia}"
        content = (row.get("content") or "").strip()
        if content:
            docs.append(f"[{label}]\n{content}")
    return docs


def _extract_label(chunk: str) -> str:
    header, _body = chunk.split("\n", 1) if "\n" in chunk else (chunk, "")
    if header.startswith("[") and "]" in header:
        return header[1: header.find("]")]
    return header.strip()


def _filter_docs_by_matter(docs: list[str], matter: str | None) -> list[str]:
    if not matter:
        return docs
    filtered = [doc for doc in docs if matches_matter(doc, matter)]
    return filtered or docs


FACT_SECTION_PATTERNS = [
    r"\bi\. antecedentes\b",
    r"\bantecedentes con relevancia juridica\b",
    r"\bcontenido de la demanda\b",
    r"\bconclusiones\b",
    r"\bpor tanto\b",
    r"\ben consecuencia\b",
    r"\bhecha la debida revision\b",
    r"\bhechos\b",
    r"\bfundamentos juridicos del fallo\b",
]

DOCTRINAL_PATTERNS = [
    r"\bnaturaleza juridica\b",
    r"\balcances de la accion\b",
    r"\bla jurisprudencia constitucional\b",
    r"\bla scp\s+\d+/\d{4}",
    r"\bla sc\s+\d+/\d{4}",
    r"\blas sscc\b",
]


def _body_text(chunk: str) -> str:
    return chunk.split("\n", 1)[1] if "\n" in chunk else chunk


def _factual_bonus(chunk: str, question: str) -> float:
    body = _body_text(chunk).lower()
    q = (question or "").lower()
    bonus = 0.0

    for pattern in FACT_SECTION_PATTERNS:
        if re.search(pattern, body):
            bonus += 0.035

    if "conclusiones" in body and ("que decision" in q or "decision final" in q or "resolvio" in q):
        bonus += 0.05

    if "por tanto" in body and ("decision" in q or "fallo" in q or "resolvio" in q):
        bonus += 0.07

    if "antecedentes" in body and any(token in q for token in ["por que", "qu?", "que ", "cuestiono", "argumento", "acto"]):
        bonus += 0.04

    if any(token in body for token in ["vulner", "ilegal", "arbitrari", "indebida privacion", "mandamiento de apremio"]):
        bonus += 0.025

    return bonus


def _doctrinal_penalty(chunk: str, question: str) -> float:
    body = _body_text(chunk).lower()
    q = (question or "").lower()
    penalty = 0.0

    for pattern in DOCTRINAL_PATTERNS:
        if re.search(pattern, body):
            penalty += 0.03

    citation_count = len(re.findall(r"\b(?:sc|scp|sscc)\s*\d+/\d{4}", body))
    if citation_count >= 2:
        penalty += min(0.08, 0.015 * citation_count)

    if "fundamentos juridicos del fallo" in body and not any(
        token in q for token in ["fundamento", "fundamentos", "juridic", "norma", "articulo", "art."]
    ):
        penalty += 0.02

    return penalty


def _rank_local_docs(question: str, docs: list[str], top_k: int) -> list[str]:
    if not docs:
        return []
    local_vectorizer = TfidfVectorizer(
        lowercase=True,
        strip_accents="unicode",
        stop_words=SPANISH_STOPWORDS,
        max_df=1.0,
        min_df=1,
        ngram_range=(1, 2),
    )
    local_matrix = local_vectorizer.fit_transform(docs)
    sims = cosine_similarity(local_vectorizer.transform([question]), local_matrix).flatten()
    ranked: list[tuple[int, float]] = []
    for idx, sim in enumerate(sims):
        final_score = float(sim)
        final_score += _factual_bonus(docs[idx], question)
        final_score -= _doctrinal_penalty(docs[idx], question)
        ranked.append((idx, final_score))

    ordered = sorted(ranked, key=lambda item: item[1], reverse=True)
    idxs = [idx for idx, _ in ordered[:top_k]]

    # Cuando ambos documentos de una pareja están disponibles, conserva al
    # menos un fragmento de cada tipo para permitir respuestas comparativas.
    if top_k >= 2:
        for source_type in ("auto_supremo", "jurisprudencia"):
            candidates = [idx for idx, _score in ordered if f"tipo_fuente:{source_type}" in docs[idx].lower()]
            if candidates and not any(f"tipo_fuente:{source_type}" in docs[idx].lower() for idx in idxs):
                if len(idxs) >= top_k:
                    idxs[-1] = candidates[0]
                else:
                    idxs.append(candidates[0])
    return [docs[i][:2000] for i in idxs]


def completar_parejas_familiares(contexto: str, pregunta: str, max_parejas: int = 8) -> str:
    """Añade la fuente hermana de cada pareja recuperada.

    El ranking normal puede devolver varios Autos Supremos porque son los
    fragmentos más similares. Esta etapa garantiza que, si existe la
    jurisprudencia asociada por pareja_key (o viceversa), también entre al
    contexto que verá el agente.
    """
    _ensure_loaded()
    if not contexto or not _DOCS_CACHE:
        return contexto

    def field(block: str, name: str) -> str:
        header = block.split("\n", 1)[0]
        match = re.search(rf"(?:^|\s\|\s){name}:([^|]+)", header, re.IGNORECASE)
        return match.group(1).strip() if match else ""

    selected_blocks = [block.strip() for block in contexto.split("\n---\n") if block.strip()]
    selected_keys: set[tuple[str, str]] = set()
    pairs: list[str] = []
    for block in selected_blocks:
        pair = field(block, "pareja_key")
        source = (field(block, "tipo_fuente") or field(block, "tipo_documento")).lower()
        if not pair or source not in {"auto_supremo", "jurisprudencia"}:
            continue
        selected_keys.add((pair, source))
        if pair not in pairs:
            pairs.append(pair)

    additions: list[str] = []
    for pair in pairs[:max_parejas]:
        for source in ("auto_supremo", "jurisprudencia"):
            if (pair, source) in selected_keys:
                continue
            candidates = [
                doc for doc in _DOCS_CACHE
                if field(doc, "pareja_key") == pair
                and (field(doc, "tipo_fuente") or field(doc, "tipo_documento")).lower() == source
            ]
            if not candidates:
                continue
            ranked = _rank_local_docs(pregunta, candidates, top_k=1)
            if ranked:
                additions.append(ranked[0])

    if not additions:
        return contexto
    return "\n---\n".join(selected_blocks + additions)


def _infer_best_document_indices(question: str, sample_k: int = 18) -> list[int]:
    if not _DOCS_CACHE or _vectorizer is None or _matrix is None:
        return []

    sims = cosine_similarity(_vectorizer.transform([question]), _matrix).flatten()
    idxs = sims.argsort()[::-1][:sample_k]
    groups: dict[str, list[tuple[int, float]]] = defaultdict(list)
    for idx in idxs:
        label = _extract_label(_DOCS_CACHE[idx])
        groups[label].append((idx, float(sims[idx])))

    if not groups:
        return []

    ranked = sorted(
        groups.items(),
        key=lambda item: (
            max(score for _, score in item[1]),
            sum(score for _, score in item[1][:3]),
            len(item[1]),
        ),
        reverse=True,
    )

    best_label, best_items = ranked[0]
    best_score = max(score for _, score in best_items)
    second_score = max((max(score for _, score in items) for _, items in ranked[1:]), default=0.0)

    # Si la coincidencia del mejor documento es razonable, lo priorizamos aunque
    # el usuario no haya escrito el numero exacto de la SCP.
    if best_score >= 0.08 and (best_score - second_score >= 0.015 or len(best_items) >= 2):
        return [idx for idx, _ in sorted(best_items, key=lambda pair: pair[1], reverse=True)]

    return []


def _indices_for_document_reference(question: str) -> list[int]:
    if not _DOCS_CACHE:
        return []

    reference = _detect_scp_reference(question) or _detect_as_reference(question)
    if not reference:
        return []

    num, year = reference
    plain_num = str(int(num))
    patterns = [
        f"scp {plain_num}/{year}",
        f"scp {num}/{year}",
        f"{plain_num}/{year}",
        f"{num}/{year}",
        f"scp_{num}_{year}",
        f"scp-{num}-{year}",
        f"scp {num}-{year}",
        f"scp_{num}_{year}.pdf",
        f"scp_{num}_{year}.txt",
        f"as {plain_num}/{year}",
        f"as {num}/{year}",
        f"as_{num}_{year}",
        f"as-{num}-{year}",
        f"auto supremo {plain_num}/{year}",
        f"auto supremo {num}/{year}",
    ]

    matched: list[int] = []
    for idx, chunk in enumerate(_DOCS_CACHE):
        label = _extract_label(chunk).lower()
        if any(pattern in label for pattern in patterns):
            matched.append(idx)
    return matched

# ========== FUNCION PRINCIPAL ==========

def buscar_contexto(pregunta: str, top_k: int = 6, matter: str | None = None) -> str:
    _ensure_loaded()
    if not _DOCS_CACHE or _vectorizer is None or _matrix is None:
        return "Sin contexto adicional disponible por ahora."

    docs = _load_document_chunks_from_supabase(pregunta)
    if not docs:
        candidate_indices = _indices_for_document_reference(pregunta)
        if not candidate_indices:
            candidate_indices = _infer_best_document_indices(pregunta)
        if candidate_indices:
            docs = [_DOCS_CACHE[i] for i in candidate_indices]

    docs = _filter_docs_by_matter(docs, matter)

    if docs:
        chunks = _rank_local_docs(pregunta, docs, top_k)
        return "\n---\n".join(chunks) if chunks else "Sin contexto adicional disponible por ahora."

    q_vec = _vectorizer.transform([pregunta])
    sims = cosine_similarity(q_vec, _matrix).flatten()
    idxs = sims.argsort()[::-1][:top_k]

    chunks: list[str] = []
    for i in idxs:
        txt = _DOCS_CACHE[i]
        chunks.append(txt[:2000])

    return "\n---\n".join(chunks) if chunks else "Sin contexto adicional disponible por ahora."


def buscar_normativa_familiar(pregunta: str, top_k: int = 4) -> str:
    """Recupera exclusivamente normas del corpus familiar, sin competir con jurisprudencia."""
    _ensure_loaded()
    if not _DOCS_CACHE:
        return "Sin normativa familiar disponible por ahora."

    norma_docs = [
        doc for doc in _DOCS_CACHE
        if "normativa_familiar/" in doc.lower() or "tipo_fuente:norma" in doc.lower()
    ]
    if not norma_docs:
        return "Sin normativa familiar disponible por ahora."

    question_norm = (pregunta or "").lower()
    patrimonial = any(token in question_norm for token in (
        "divorcio", "ganancial", "bien propio", "deuda", "herencia", "mejora", "negocio", "patrimonial",
    ))
    if patrimonial:
        # Para bienes y obligaciones conyugales, evita que normas de niñez,
        # violencia o género desplacen al Código de las Familias.
        excluded = ("548", "348", "participacion_nna", "perspectiva_de_genero")
        norma_docs = [doc for doc in norma_docs if not any(marker in doc.lower() for marker in excluded)] or norma_docs

    primary = [doc for doc in norma_docs if "603" in doc.lower() or "codigo de las familias" in doc.lower()]
    secondary = [doc for doc in norma_docs if doc not in primary]
    ranked = _rank_local_docs(pregunta, primary, min(3, top_k)) if primary else []
    if len(ranked) < top_k and secondary:
        ranked.extend(_rank_local_docs(pregunta, secondary, top_k - len(ranked)))
    return "\n---\n".join(ranked) if ranked else "Sin normativa familiar disponible por ahora."


def buscar_similares_por_texto(texto: str, top_k: int = 5, matter: str | None = None) -> list[dict[str, Any]]:
    _ensure_loaded()
    if not _DOCS_CACHE or _vectorizer is None or _matrix is None:
        return []

    if not texto or not texto.strip():
        return []

    docs_pool = _filter_docs_by_matter(_DOCS_CACHE, matter)
    if not docs_pool:
        return []

    if len(docs_pool) != len(_DOCS_CACHE):
        vectorizer = TfidfVectorizer(lowercase=True, strip_accents="unicode", stop_words=SPANISH_STOPWORDS, max_df=1.0, min_df=1, ngram_range=(1, 2))
        matrix = vectorizer.fit_transform(docs_pool)
        q_vec = vectorizer.transform([texto])
        sims = cosine_similarity(q_vec, matrix).flatten()
        idxs = sims.argsort()[::-1][:top_k]
        pool = docs_pool
    else:
        q_vec = _vectorizer.transform([texto])
        sims = cosine_similarity(q_vec, _matrix).flatten()
        idxs = sims.argsort()[::-1][:top_k]
        pool = _DOCS_CACHE

    resultados: list[dict[str, Any]] = []
    for i in idxs:
        chunk = pool[i]
        score = float(sims[i])
        header, body = chunk.split("\n", 1) if "\n" in chunk else (chunk, "")
        filename = "desconocido"
        if header.startswith("[") and "]" in header:
            filename = header[1: header.find("]")]
        fragmento = body.strip() or header.strip()

        resultados.append({
            "filename": filename,
            "fragmento": fragmento[:2000],
            "score": score,
        })

    return resultados

