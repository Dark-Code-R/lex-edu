const API_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:5000";

export type RepoStatus = "pendiente" | "procesando" | "indexado" | "error";

export type RepoItem = {
  document_id: string;
  title: string;
  materia: string;
  submateria: string;
  tema_principal: string;
  status: RepoStatus;
  created_at?: string | null;
  updated_at?: string | null;
  summary?: string | null;
};

export type RepoDetail = RepoItem & {
  pdf_url?: string | null;
  contenido?: string | null;
  clasificacion?: string | null;
  respuesta_ia?: string | null;
  metadata?: Record<string, unknown> | null;
  tecnica?: Record<string, unknown> | null;
};

export type RepoConsultaResponse = {
  respuesta?: string;
  response?: string;
  answer?: string;
  message?: string;
  result?: string;
  clasificacion?: string | null;
  metadata?: {
    document_id?: string | null;
    status?: string | null;
    modo?: string | null;
    [key: string]: unknown;
  } | null;
  raw?: unknown;
  raw_text?: string | null;
};

export type RepoConsultScope = "documento" | "global";

export type RepoUploadResponse = {
  document_id: string;
  status?: string | null;
  auto_process?: boolean;
  metadata?: {
    document_id?: string | null;
    status?: string | null;
    modo?: string | null;
    [key: string]: unknown;
  } | null;
  [key: string]: unknown;
};

export type RepoMetric = {
  id: string;
  created_at?: string | null;
  modo: string;
  cantidad_documentos: number;
  tiempo_respuesta_segundos: number;
  tiempo_rag_segundos: number | null;
  tiempo_llm_segundos: number | null;
  longitud_historial: number | null;
  fallback_usado: boolean;
};

export type RegressionInfo = {
  m: number;
  b: number;
  r2: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJsonOrText(res: Response) {
  const text = await res.text().catch(() => "");
  let json: unknown = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = {};
  }
  return { text, json };
}

async function requestJson(path: string, options?: RequestInit) {
  const res = await fetch(`${API_URL}${path}`, options);
  const { text, json } = await readJsonOrText(res);
  if (!res.ok) {
    const message = isRecord(json)
      ? (json.error as string | undefined) || (json.message as string | undefined)
      : undefined;
    throw new Error(message || text || `HTTP ${res.status}`);
  }
  return json;
}

function statusFrom(value: unknown): RepoStatus {
  const normalized = String(value || "").toLowerCase();
  if (normalized.includes("proces")) return "procesando";
  if (normalized.includes("index")) return "indexado";
  if (normalized.includes("error")) return "error";
  return "pendiente";
}

function asNumber(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function firstArray(payload: unknown, keys: string[]) {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) return [];
  for (const key of keys) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
  }
  return [];
}

function nonEmptyString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function toItem(item: unknown): RepoItem {
  const record = isRecord(item) ? item : {};
  return {
    document_id: String(record.document_id ?? record.id ?? record.documentId ?? crypto.randomUUID()),
    title: String(record.title ?? record.titulo ?? record.nombre ?? "Repositorio"),
    materia: String(record.materia ?? record.area ?? record.branch ?? "Sin materia"),
    submateria: String(record.submateria ?? record.sub_materia ?? "Sin submateria"),
    tema_principal: String(record.tema_principal ?? record.tema ?? record.main_topic ?? "Sin tema"),
    status: statusFrom(record.status ?? record.estado ?? record.processing_status),
    created_at: (record.created_at as string | null | undefined) ?? null,
    updated_at: (record.updated_at as string | null | undefined) ?? null,
    summary: (record.summary as string | null | undefined) ?? (record.descripcion as string | null | undefined) ?? null,
  };
}

function toMetric(item: unknown): RepoMetric {
  const record = isRecord(item) ? item : {};
  return {
    id: String(record.id ?? record.document_id ?? record.created_at ?? crypto.randomUUID()),
    created_at: (record.created_at as string | null | undefined) ?? null,
    modo: String(record.modo ?? record.mode ?? "desconocido"),
    cantidad_documentos: asNumber(record.cantidad_documentos ?? record.documentos ?? 0),
    tiempo_respuesta_segundos: asNumber(record.tiempo_respuesta_segundos ?? record.response_time ?? 0),
    tiempo_rag_segundos: record.tiempo_rag_segundos == null ? null : asNumber(record.tiempo_rag_segundos),
    tiempo_llm_segundos: record.tiempo_llm_segundos == null ? null : asNumber(record.tiempo_llm_segundos),
    longitud_historial: record.longitud_historial == null ? null : asNumber(record.longitud_historial),
    fallback_usado: Boolean(record.fallback_usado ?? record.fallback ?? false),
  };
}

export async function listRepositorios(): Promise<RepoItem[]> {
  const payload = await requestJson("/repositorios");
  const raw = firstArray(payload, [
    "repositorios",
    "documentos",
    "items",
    "data",
    "resultados",
    "results",
    "rows",
    "registros",
  ]);
  return raw.map(toItem);
}

export async function getRepositorio(documentId: string): Promise<RepoDetail> {
  const payload = await requestJson(`/repositorios/${encodeURIComponent(documentId)}`);
  const record = isRecord(payload) ? payload : {};
  const base = toItem(record);
  return {
    ...base,
    pdf_url: (record.pdf_url as string | null | undefined) ?? (record.pdfUrl as string | null | undefined) ?? null,
    contenido: (record.contenido as string | null | undefined) ?? (record.content as string | null | undefined) ?? null,
    clasificacion: (record.clasificacion as string | null | undefined) ?? (record.classification as string | null | undefined) ?? null,
    respuesta_ia:
      (record.respuesta_ia as string | null | undefined) ??
      (record.answer as string | null | undefined) ??
      (record.response as string | null | undefined) ??
      null,
    metadata: isRecord(record.metadata) ? record.metadata : null,
    tecnica: isRecord(record.tecnica) ? record.tecnica : isRecord(record.technical) ? record.technical : null,
  };
}

export async function getRepositorioPdfBlob(documentId: string): Promise<Blob> {
  const res = await fetch(`${API_URL}/repositorios/${encodeURIComponent(documentId)}/pdf`);
  if (!res.ok) {
    const { text, json } = await readJsonOrText(res);
    const message = isRecord(json)
      ? (json.error as string | undefined) || (json.message as string | undefined)
      : undefined;
    throw new Error(message || text || `HTTP ${res.status}`);
  }
  return await res.blob();
}

export async function subirRepositorioDocumento(params: {
  file: File;
  titulo?: string;
  materia?: string;
  submateria?: string;
  temaPrincipal?: string;
  tipo?: string;
  autoProcess?: boolean;
}): Promise<RepoUploadResponse> {
  const formData = new FormData();
  formData.append("pdf", params.file);
  formData.append("file", params.file);
  formData.append("archivo", params.file);
  formData.append("auto_process", params.autoProcess === false ? "false" : "true");

  if (params.titulo?.trim()) formData.append("titulo", params.titulo.trim());
  if (params.materia?.trim()) formData.append("materia", params.materia.trim());
  if (params.submateria?.trim()) formData.append("submateria", params.submateria.trim());
  if (params.temaPrincipal?.trim()) formData.append("tema_principal", params.temaPrincipal.trim());
  if (params.tipo?.trim()) formData.append("tipo", params.tipo.trim());

  const res = await fetch(`${API_URL}/repositorios/subir`, {
    method: "POST",
    body: formData,
  });
  const { text, json } = await readJsonOrText(res);
  if (!res.ok) {
    const message = isRecord(json)
      ? (json.error as string | undefined) || (json.message as string | undefined)
      : undefined;
    throw new Error(message || text || `HTTP ${res.status}`);
  }

  const record = isRecord(json) ? json : {};
  const documentId = String(record.document_id ?? record.documentId ?? record.id ?? "");
  if (!documentId) {
    throw new Error("El backend no devolvió document_id.");
  }

  return {
    ...record,
    document_id: documentId,
    status: (record.status as string | null | undefined) ?? null,
    auto_process: record.auto_process === undefined ? params.autoProcess !== false : Boolean(record.auto_process),
    metadata: isRecord(record.metadata)
      ? {
          ...record.metadata,
          document_id: (record.metadata.document_id as string | null | undefined) ?? documentId,
          status: (record.metadata.status as string | null | undefined) ?? (record.status as string | null | undefined) ?? null,
          modo: (record.metadata.modo as string | null | undefined) ?? null,
        }
      : null,
  };
}

export async function deleteRepositorio(documentId: string): Promise<void> {
  const res = await fetch(`${API_URL}/repositorios/${encodeURIComponent(documentId)}`, {
    method: "DELETE",
  });
  const { text, json } = await readJsonOrText(res);
  if (!res.ok) {
    const message = isRecord(json)
      ? (json.error as string | undefined) || (json.message as string | undefined)
      : undefined;
    throw new Error(message || text || `HTTP ${res.status}`);
  }
}

export async function consultarRepositorio(
  documentId: string | null,
  pregunta: string,
  scope: RepoConsultScope = "documento"
): Promise<RepoConsultaResponse> {
  const path =
    scope === "global"
      ? "/repositorios/consultar"
      : `/repositorios/${encodeURIComponent(documentId || "")}/consultar`;

  const body =
    scope === "global"
      ? { pregunta, scope }
      : { pregunta, scope, document_id: documentId };

  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const { text, json } = await readJsonOrText(res);
  if (!res.ok) {
    const message = isRecord(json)
      ? (json.error as string | undefined) || (json.message as string | undefined)
      : undefined;
    throw new Error(message || text || `HTTP ${res.status}`);
  }

  const record = isRecord(json) ? json : {};
  const respuesta =
    nonEmptyString(record.respuesta) ??
    nonEmptyString(record.response) ??
    nonEmptyString(record.answer) ??
    nonEmptyString(record.message) ??
    nonEmptyString(record.result) ??
    nonEmptyString(text);

  return {
    respuesta,
    response: nonEmptyString(record.response),
    answer: nonEmptyString(record.answer),
    message: nonEmptyString(record.message),
    result: nonEmptyString(record.result),
    clasificacion: (record.clasificacion as string | null | undefined) ?? null,
    metadata: isRecord(record.metadata)
      ? {
          ...record.metadata,
          document_id: (record.metadata.document_id as string | null | undefined) ?? null,
          status: (record.metadata.status as string | null | undefined) ?? null,
          modo: (record.metadata.modo as string | null | undefined) ?? null,
        }
      : null,
    raw: isRecord(json) ? json : text,
    raw_text: text || null,
  };
}

export async function getRepositorioMetrics(): Promise<RepoMetric[]> {
  const payload = await requestJson("/metrics/repositorios");
  const raw = firstArray(payload, [
    "registros",
    "metrics",
    "data",
    "resultados",
    "results",
    "rows",
    "items",
  ]);
  return raw.map(toMetric);
}

export async function getRepositorioRegression(): Promise<RegressionInfo | null> {
  const payload = await requestJson("/metrics/repositorios/regresion");
  const record = isRecord(payload)
    ? (payload.regresion ?? payload.regression ?? payload.data ?? payload)
    : null;
  if (!isRecord(record)) return null;
  return {
    m: asNumber(record.m ?? record.slope ?? record.pendiente),
    b: asNumber(record.b ?? record.intercept ?? record.intercepto),
    r2: asNumber(record.r2 ?? record.r_squared ?? record.rCuadrado ?? record.coeficiente_determinacion),
  };
}
