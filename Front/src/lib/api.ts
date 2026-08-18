// src/lib/api.ts
const API_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:5000";

type ChatInput =
  | string
  | {
      content?: string;
      history?: { role: "user" | "assistant" | "system"; content: string }[];
      conversation_id?: string;
      pregunta?: string;
      display_name?: string;
    };

type AskAssistantInput = {
  pregunta: string;
  history?: { role: "user" | "assistant" | "system"; content: string }[];
  filename?: string | null;
  display_name?: string;
  mode?: "agente" | "estudio";
  file?: File | null;
};

export type AssistantReply = {
  text: string;
  agente?: string | null;
  modo?: string | null;
  clasificacion?: string | null;
  caso_resumen?: string | null;
  documentos_similares?: unknown[];
  jurisprudencias_similares?: unknown[];
  fuentes?: unknown[];
  contexto_usado?: unknown;
  bloque_usado?: unknown;
  cantidad_documentos_cargados?: number | null;
  metadata?: {
    agente?: string | null;
    modo?: string | null;
    clasificacion?: string | null;
    [key: string]: unknown;
  } | null;
  raw?: unknown;
};

type SimilarResult = {
  filename: string;
  fragmento: string;
  score: number;
};

type BuscarJurisprudenciaInput = {
  file?: File | null;
  textoCaso?: string;
  topK?: number;
};

async function readJsonOrText(res: Response) {
  const text = await res.text().catch(() => "");
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    // ignore parse errors
  }
  return { text, json };
}

async function postJson(path: string, body: unknown) {
  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  const { text, json } = await readJsonOrText(res);
  if (!res.ok) {
    throw new Error(json?.error || json?.message || text || `HTTP ${res.status}`);
  }
  return json;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function extractAssistantReply(json: unknown, textFallback = ""): AssistantReply {
  const record = isRecord(json) ? json : {};
  const metadata = isRecord(record.metadata) ? record.metadata : null;
  const text =
    nonEmptyString(record.response) ??
    nonEmptyString(record.respuesta) ??
    nonEmptyString(record.answer) ??
    nonEmptyString(record.message) ??
    nonEmptyString(record.result) ??
    nonEmptyString(textFallback) ??
    "";

  const agente =
    nonEmptyString(record.agente) ??
    nonEmptyString(metadata?.agente) ??
    null;

  const modo =
    nonEmptyString(record.modo) ??
    nonEmptyString(metadata?.modo) ??
    null;

  const cantidad = record.cantidad_documentos_cargados ?? metadata?.cantidad_documentos_cargados;
  const cantidadDocumentos = cantidad == null ? null : Number.isFinite(Number(cantidad)) ? Number(cantidad) : null;

  return {
    text,
    agente,
    modo,
    clasificacion:
      nonEmptyString(record.clasificacion) ??
      nonEmptyString(record.clasificacion_detectada) ??
      nonEmptyString(record.clasificacion_detectada_por_ia) ??
      nonEmptyString(metadata?.clasificacion) ??
      null,
    caso_resumen: nonEmptyString(record.caso_resumen) ?? nonEmptyString(record.casoResumen) ?? null,
    documentos_similares: Array.isArray(record.documentos_similares)
      ? record.documentos_similares
      : Array.isArray(record.documentosSimilares)
        ? record.documentosSimilares
        : Array.isArray(record.resultados)
            ? record.resultados
            : Array.isArray(record.documentos_similares)
              ? record.documentos_similares
              : undefined,
    jurisprudencias_similares: Array.isArray(record.jurisprudencias_similares)
      ? record.jurisprudencias_similares
      : Array.isArray(record.jurisprudenciasSimilares)
        ? record.jurisprudenciasSimilares
        : undefined,
    fuentes: Array.isArray(record.fuentes)
      ? record.fuentes
      : Array.isArray(record.sources)
        ? record.sources
        : undefined,
    contexto_usado: record.contexto_usado ?? metadata?.contexto_usado,
    bloque_usado: record.bloque_usado ?? metadata?.bloque_usado,
    cantidad_documentos_cargados: cantidadDocumentos,
    metadata: metadata
      ? {
          ...metadata,
          agente: nonEmptyString(metadata.agente) ?? null,
          modo: nonEmptyString(metadata.modo) ?? null,
          clasificacion: nonEmptyString(metadata.clasificacion) ?? null,
        }
      : null,
    raw: isRecord(json) ? json : textFallback,
  };
}

export async function preguntar(pregunta: string): Promise<AssistantReply> {
  const json = await postJson("/preguntar", { pregunta });
  const reply = extractAssistantReply(json);
  if (!reply.text) {
    throw new Error("Respuesta invalida de /preguntar: falta texto utilizable.");
  }
  return reply;
}

export async function preguntarDoc(pregunta: string, filename: string): Promise<AssistantReply> {
  const json = await postJson("/preguntar-doc", { pregunta, filename });
  const reply = extractAssistantReply(json);
  if (!reply.text) {
    throw new Error("Respuesta invalida de /preguntar-doc: falta texto utilizable.");
  }
  return reply;
}

export async function chat(input: ChatInput): Promise<AssistantReply> {
  const body =
    typeof input === "string"
      ? { pregunta: input, history: [] }
      : {
          pregunta: input.pregunta ?? input.content ?? "",
          history: input.history ?? []
        };

  const json = await postJson("/chat", body);
  const reply = extractAssistantReply(json);
  if (!reply.text) {
    throw new Error("Respuesta invalida de /chat: falta texto utilizable.");
  }
  return reply;
}

function hasSpecificSentenceReference(text: string) {
  // Ejemplos: SCP/0102/2012, SCP_0102_2012, SCP-0102-2012
  return /\bSCP[\/_\-\s]?\d{3,4}[\/_\-\s]?\d{4}\b/i.test(text);
}

export async function askAssistant(input: AskAssistantInput): Promise<AssistantReply> {
  const pregunta = (input.pregunta || "").trim();
  if (!pregunta) throw new Error("La pregunta no puede estar vacia.");
  if (input.file || input.filename) {
    throw new Error("El asistente Jurix consulta el RAG por texto; no se envian PDFs en cada pregunta.");
  }

  const inferredMode: "agente" | "estudio" =
    input.mode ?? (input.file || input.filename ? "estudio" : hasSpecificSentenceReference(pregunta) ? "agente" : "agente");

  const payloadHistory = input.history ?? [];

  if (input.file) {
    const formData = new FormData();
    formData.append("mode", inferredMode);
    formData.append("pregunta", pregunta);
    formData.append("history", JSON.stringify(payloadHistory));
    formData.append("display_name", input.display_name ?? "");
    formData.append("file", input.file);
    if (input.filename) formData.append("filename", input.filename);

    const res = await fetch(`${API_URL}/asistente/consultar`, {
      method: "POST",
      body: formData,
    });
    const { text, json } = await readJsonOrText(res);
    if (!res.ok) {
      throw new Error(json?.error || json?.message || text || `HTTP ${res.status}`);
    }
    const reply = extractAssistantReply(json, text);
    if (!reply.text) {
      throw new Error("Respuesta invalida de /asistente/consultar: falta texto utilizable.");
    }
    return reply;
  }

  const json = await postJson("/asistente/consultar", {
    mode: inferredMode,
    pregunta,
    history: payloadHistory,
    display_name: input.display_name ?? "",
    filename: input.filename ?? null,
  });
  const reply = extractAssistantReply(json);
  if (!reply.text) {
    throw new Error("Respuesta invalida de /asistente/consultar: falta texto utilizable.");
  }
  return reply;
}

export async function buscarJurisprudenciaSimilar(input: BuscarJurisprudenciaInput): Promise<{
  top_k?: number;
  fuente?: string;
  caso_resumen?: string;
  modo?: string;
  estado?: string;
  clasificacion?: string;
  rama?: string;
  resultados: SimilarResult[];
}> {
  const topK = input.topK ?? 10;
  const textoCaso = (input.textoCaso || "").trim();
  const file = input.file ?? null;

  let resp: Response;

  if (file) {
    const formData = new FormData();
    const fieldName = file.type === "application/pdf" ? "pdf" : "image";
    formData.append(fieldName, file);
    formData.append("top_k", String(topK));

    resp = await fetch(`${API_URL}/buscar-jurisprudencia-similar`, {
      method: "POST",
      body: formData,
    });
  } else if (textoCaso) {
    resp = await fetch(`${API_URL}/buscar-jurisprudencia-similar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        texto_caso: textoCaso,
        top_k: topK,
      }),
    });
  } else {
    throw new Error("Debes enviar texto, PDF o imagen.");
  }

  const { text, json } = await readJsonOrText(resp);
  if (!resp.ok) {
    throw new Error(json?.error || json?.message || text || "Error al buscar jurisprudencias similares.");
  }

  return {
    top_k: json?.top_k,
    fuente: json?.fuente,
    caso_resumen: json?.caso_resumen || "",
    modo: json?.modo || json?.estado || json?.status,
    estado: json?.estado || json?.modo || json?.status,
    clasificacion: json?.clasificacion || json?.clasificacion_detectada || json?.classification,
    rama: json?.rama || json?.branch || json?.materia,
    resultados: (json?.resultados || []) as SimilarResult[],
  };
}
