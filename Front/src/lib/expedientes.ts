const API_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:5000";

export type ExpedienteStatus = "pendiente" | "procesando" | "indexado" | "error";

export type ExpedienteSummary = {
  document_id: string;
  title: string;
  materia: string;
  submateria: string;
  tema_principal: string;
  status: ExpedienteStatus;
  created_at?: string | null;
  updated_at?: string | null;
};

export type ExpedienteDetail = ExpedienteSummary & {
  pdf_url?: string | null;
  descripcion?: string | null;
  contenido?: string | null;
  clasificacion?: string | null;
  respuesta_ia?: string | null;
  metadata?: Record<string, unknown> | null;
};

export type ExpedienteConsultaResponse = {
  respuesta?: string;
  response?: string;
  answer?: string;
  clasificacion?: string | null;
  metadata?: Record<string, unknown> | null;
};

export type ExpedienteUploadResponse = {
  document_id: string;
  auto_process?: boolean;
  [key: string]: unknown;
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

function statusFrom(value: unknown): ExpedienteStatus {
  const normalized = String(value || "").toLowerCase();
  if (normalized.includes("proces")) return "procesando";
  if (normalized.includes("index")) return "indexado";
  if (normalized.includes("error")) return "error";
  return "pendiente";
}

function toSummary(item: unknown): ExpedienteSummary {
  const record = isRecord(item) ? item : {};
  return {
    document_id: String(
      record.document_id ??
        record.id ??
        record.documentId ??
        record.uuid ??
        crypto.randomUUID()
    ),
    title: String(record.title ?? record.titulo ?? record.nombre ?? "Expediente"),
    materia: String(record.materia ?? record.area ?? record.branch ?? "Sin materia"),
    submateria: String(record.submateria ?? record.sub_materia ?? "Sin submateria"),
    tema_principal: String(record.tema_principal ?? record.tema ?? record.main_topic ?? "Sin tema"),
    status: statusFrom(record.status ?? record.estado ?? record.processing_status),
    created_at: (record.created_at as string | null | undefined) ?? null,
    updated_at: (record.updated_at as string | null | undefined) ?? null,
  };
}

export async function listExpedientes(): Promise<ExpedienteSummary[]> {
  const payload = await requestJson("/expedientes");
  const raw = Array.isArray(payload)
    ? payload
    : isRecord(payload)
      ? payload.expedientes ?? payload.data ?? payload.resultados ?? []
      : [];
  return (Array.isArray(raw) ? raw : []).map(toSummary);
}

export async function getExpediente(documentId: string): Promise<ExpedienteDetail> {
  const payload = await requestJson(`/expedientes/${encodeURIComponent(documentId)}`);
  const record = isRecord(payload) ? payload : {};
  const summary = toSummary(record);

  return {
    ...summary,
    pdf_url: (record.pdf_url as string | null | undefined) ?? (record.pdfUrl as string | null | undefined) ?? null,
    descripcion: (record.descripcion as string | null | undefined) ?? (record.description as string | null | undefined) ?? null,
    contenido: (record.contenido as string | null | undefined) ?? (record.content as string | null | undefined) ?? null,
    clasificacion: (record.clasificacion as string | null | undefined) ?? (record.classification as string | null | undefined) ?? null,
    respuesta_ia: (record.respuesta_ia as string | null | undefined) ?? (record.answer as string | null | undefined) ?? (record.response as string | null | undefined) ?? null,
    metadata: isRecord(record.metadata) ? record.metadata : null,
  };
}

export async function getExpedientePdfBlob(documentId: string): Promise<Blob> {
  const res = await fetch(`${API_URL}/expedientes/${encodeURIComponent(documentId)}/pdf`);
  if (!res.ok) {
    const { text, json } = await readJsonOrText(res);
    const message = isRecord(json)
      ? (json.error as string | undefined) || (json.message as string | undefined)
      : undefined;
    throw new Error(message || text || `HTTP ${res.status}`);
  }
  return await res.blob();
}

export async function consultarExpediente(documentId: string, pregunta: string): Promise<ExpedienteConsultaResponse> {
  const payload = await requestJson(`/expedientes/${encodeURIComponent(documentId)}/consultar`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pregunta }),
  });

  const record = isRecord(payload) ? payload : {};
  return {
    respuesta:
      (record.respuesta as string | undefined) ??
      (record.response as string | undefined) ??
      (record.answer as string | undefined),
    response: (record.response as string | undefined) ?? undefined,
    answer: (record.answer as string | undefined) ?? undefined,
    clasificacion: (record.clasificacion as string | null | undefined) ?? null,
    metadata: isRecord(record.metadata) ? record.metadata : null,
  };
}

export async function reprocesarExpediente(documentId: string) {
  return requestJson(`/admin/expedientes/${encodeURIComponent(documentId)}/procesar`, {
    method: "POST",
  });
}

export async function subirExpediente(file: File, autoProcess = true): Promise<ExpedienteUploadResponse> {
  const formData = new FormData();
  formData.append("pdf", file);
  formData.append("file", file);
  formData.append("archivo", file);
  formData.append("auto_process", autoProcess ? "true" : "false");

  const res = await fetch(`${API_URL}/admin/expedientes/subir`, {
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
  const documentId = String(
    record.document_id ?? record.documentId ?? record.id ?? ""
  );
  if (!documentId) {
    throw new Error("El backend no devolvió document_id.");
  }

  return {
    ...record,
    document_id: documentId,
    auto_process: record.auto_process === undefined ? autoProcess : Boolean(record.auto_process),
  };
}
