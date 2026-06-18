import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Brain, FileText, RefreshCw, Search, FileScan, PlayCircle, BadgeInfo, Upload, FileUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  consultarExpediente,
  getExpediente,
  getExpedientePdfBlob,
  listExpedientes,
  reprocesarExpediente,
  subirExpediente,
  type ExpedienteDetail,
  type ExpedienteSummary,
  type ExpedienteStatus,
} from "@/lib/expedientes";

const statusStyles: Record<ExpedienteStatus, string> = {
  pendiente: "bg-amber-500/15 text-amber-200 border-amber-500/20",
  procesando: "bg-sky-500/15 text-sky-200 border-sky-500/20",
  indexado: "bg-emerald-500/15 text-emerald-200 border-emerald-500/20",
  error: "bg-rose-500/15 text-rose-200 border-rose-500/20",
};

function statusLabel(status: ExpedienteStatus) {
  switch (status) {
    case "pendiente":
      return "Pendiente";
    case "procesando":
      return "Procesando";
    case "indexado":
      return "Indexado";
    case "error":
      return "Error";
  }
}

function formatDate(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("es-BO");
}

export default function Expedientes() {
  const [items, setItems] = useState<ExpedienteSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ExpedienteDetail | null>(null);
  const [search, setSearch] = useState("");
  const [loadingList, setLoadingList] = useState(true);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [answer, setAnswer] = useState("");
  const [answerClass, setAnswerClass] = useState<string | null>(null);
  const [consulting, setConsulting] = useState(false);
  const [reprocessing, setReprocessing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [autoProcess, setAutoProcess] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  async function loadList() {
    setLoadingList(true);
    setError(null);
    try {
      const data = await listExpedientes();
      setItems(data);
      if (!selectedId && data.length > 0) {
        setSelectedId(data[0].document_id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cargar expedientes.");
    } finally {
      setLoadingList(false);
    }
  }

  async function loadDetail(documentId: string) {
    setPdfLoading(true);
    setError(null);
    setActionMessage(null);
    setAnswer("");
    setAnswerClass(null);

    try {
      const data = await getExpediente(documentId);
      setDetail(data);

      try {
        const blob = await getExpedientePdfBlob(documentId);
        const url = URL.createObjectURL(blob);
        setPdfUrl((prev) => {
          if (prev?.startsWith("blob:")) URL.revokeObjectURL(prev);
          return url;
        });
      } catch {
        setPdfUrl((prev) => {
          if (prev?.startsWith("blob:")) URL.revokeObjectURL(prev);
          return null;
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cargar el expediente.");
      setDetail(null);
    } finally {
      setPdfLoading(false);
    }
  }

  useEffect(() => {
    loadList();
    return () => {
      setPdfUrl((prev) => {
        if (prev?.startsWith("blob:")) URL.revokeObjectURL(prev);
        return null;
      });
    };
  }, []);

  useEffect(() => {
    if (!selectedId) return;
    loadDetail(selectedId);
  }, [selectedId]);

  useEffect(() => {
    return () => {
      if (pdfUrl?.startsWith("blob:")) URL.revokeObjectURL(pdfUrl);
    };
  }, [pdfUrl]);

  const filteredItems = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return items;
    return items.filter((item) =>
      [item.title, item.materia, item.submateria, item.tema_principal, item.status]
        .join(" ")
        .toLowerCase()
        .includes(term)
    );
  }, [items, search]);

  async function handleConsult() {
    if (!selectedId || !query.trim()) return;
    setConsulting(true);
    setError(null);
    setActionMessage(null);
    try {
      const res = await consultarExpediente(selectedId, query.trim());
      const responseText = res.respuesta || res.response || res.answer || "Sin respuesta.";
      setAnswer(responseText);
      setAnswerClass(res.clasificacion || detail?.clasificacion || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo consultar el expediente.");
    } finally {
      setConsulting(false);
    }
  }

  async function handleReprocess() {
    if (!selectedId) return;
    setReprocessing(true);
    setError(null);
    setActionMessage(null);
    try {
      await reprocesarExpediente(selectedId);
      setActionMessage("El expediente fue enviado a reprocesamiento.");
      await loadDetail(selectedId);
      await loadList();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo reprocesar el expediente.");
    } finally {
      setReprocessing(false);
    }
  }

  async function handleUpload() {
    if (!uploadFile) {
      setError("Debes seleccionar un PDF para subir.");
      return;
    }

    setUploading(true);
    setError(null);
    setActionMessage(null);

    try {
      const result = await subirExpediente(uploadFile, autoProcess);
      setActionMessage(
        autoProcess
          ? `Expediente ${result.document_id} creado y enviado a indexación.`
          : `Expediente ${result.document_id} creado.`
      );
      setUploadFile(null);
      await loadList();
      setSelectedId(result.document_id);
      await loadDetail(result.document_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo subir el expediente.");
    } finally {
      setUploading(false);
    }
  }

  const selected = detail?.document_id === selectedId ? detail : items.find((item) => item.document_id === selectedId) || null;

  return (
    <div className="space-y-6">
      <div className="overflow-hidden rounded-[28px] border border-cyan-400/10 bg-[radial-gradient(circle_at_top_left,_rgba(34,211,238,0.18),_transparent_34%),linear-gradient(180deg,_rgba(2,6,23,0.96),_rgba(15,23,42,0.92))] p-6 shadow-[0_24px_80px_rgba(2,6,23,0.35)]">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-3xl space-y-3">
            <div className="inline-flex items-center gap-2 rounded-full border border-cyan-400/20 bg-cyan-400/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.22em] text-cyan-200">
              <FileScan className="h-3.5 w-3.5" />
              Expedientes Digitales
            </div>
            <div className="space-y-2">
              <h1 className="text-3xl font-bold text-white md:text-4xl">Indexación documental y consulta asistida por RAG</h1>
              <p className="max-w-3xl text-sm leading-6 text-slate-300 md:text-base">
                Este módulo no entrena el modelo. Consume expedientes ya procesados, muestra su clasificación y permite consultar su contenido con IA, además de reindexar cuando haga falta.
              </p>
            </div>
          </div>

          <Button variant="outline" className="border-white/10 bg-white/5 text-white hover:bg-white/10" onClick={loadList}>
            <RefreshCw className="mr-2 h-4 w-4" />
            Recargar
          </Button>
        </div>

        {error && (
          <div className="mt-4 flex items-start gap-3 rounded-2xl border border-rose-400/20 bg-rose-400/10 px-4 py-3 text-sm text-rose-100">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {actionMessage && (
          <div className="mt-4 flex items-start gap-3 rounded-2xl border border-emerald-400/20 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-100">
            <BadgeInfo className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{actionMessage}</span>
          </div>
        )}
      </div>

      <Card className="border-white/10 bg-slate-950/70 p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-white">Carga de expediente</h2>
            <p className="text-sm text-slate-400">
              Sube un PDF al backend. Si activas auto process, el expediente se indexa automáticamente.
            </p>
          </div>
          <div className="flex items-center gap-2 text-sm text-slate-300">
            <input
              id="auto-process"
              type="checkbox"
              checked={autoProcess}
              onChange={(e) => setAutoProcess(e.target.checked)}
              className="h-4 w-4 rounded border-white/20 bg-black/20"
            />
            <Label htmlFor="auto-process" className="text-sm text-slate-300">
              auto_process
            </Label>
          </div>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_auto]">
          <div className="space-y-2">
            <Label className="text-slate-300">PDF del expediente</Label>
            <Input
              type="file"
              accept="application/pdf"
              onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
              className="border-white/10 bg-black/30 text-white file:mr-4 file:border-0 file:bg-cyan-400 file:px-4 file:py-2 file:text-sm file:font-semibold file:text-slate-950 hover:file:bg-cyan-300"
            />
            {uploadFile && (
              <p className="text-xs text-slate-400">
                Archivo seleccionado: <span className="text-slate-200">{uploadFile.name}</span>
              </p>
            )}
          </div>

          <div className="flex items-end">
            <Button
              type="button"
              onClick={handleUpload}
              disabled={uploading || !uploadFile}
              className="w-full lg:w-auto"
            >
              {uploading ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
              Subir expediente
            </Button>
          </div>
        </div>

        <div className="mt-4 flex items-start gap-3 rounded-2xl border border-cyan-400/15 bg-cyan-400/10 px-4 py-3 text-sm text-cyan-100">
          <FileUp className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            El backend devolverá <code>document_id</code>. Luego se cargará el detalle con <code>GET /expedientes/&lt;document_id&gt;</code> y el PDF embebido con <code>GET /expedientes/&lt;document_id&gt;/pdf</code>.
          </p>
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-[300px_minmax(0,1fr)_360px]">
        <Card className="border-white/10 bg-slate-950/70 p-4">
          <div className="space-y-3">
            <div>
              <h2 className="text-lg font-semibold text-white">Lista de expedientes</h2>
              <p className="text-sm text-slate-400">Selecciona un expediente para ver su detalle.</p>
            </div>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por título o materia"
                className="border-white/10 bg-black/30 pl-9 text-white placeholder:text-slate-500"
              />
            </div>
          </div>

          <div className="mt-4 space-y-3">
            {loadingList ? (
              <div className="rounded-2xl border border-white/10 bg-black/20 p-4 text-sm text-slate-400">Cargando expedientes...</div>
            ) : filteredItems.length === 0 ? (
              <div className="rounded-2xl border border-white/10 bg-black/20 p-4 text-sm text-slate-400">No hay expedientes que coincidan.</div>
            ) : (
              filteredItems.map((item) => (
                <button
                  key={item.document_id}
                  type="button"
                  onClick={() => setSelectedId(item.document_id)}
                  className={`w-full rounded-2xl border p-4 text-left transition ${
                    selectedId === item.document_id
                      ? "border-cyan-400/40 bg-cyan-400/10"
                      : "border-white/10 bg-black/20 hover:bg-white/[0.04]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-white">{item.title}</p>
                      <p className="mt-1 text-xs text-slate-400">{item.materia} · {item.submateria}</p>
                    </div>
                    <Badge className={`border ${statusStyles[item.status]}`}>{statusLabel(item.status)}</Badge>
                  </div>
                  <p className="mt-3 text-xs text-slate-400 line-clamp-2">{item.tema_principal}</p>
                </button>
              ))
            )}
          </div>
        </Card>

        <div className="space-y-4">
          <Card className="overflow-hidden border-white/10 bg-slate-950/70">
            <div className="border-b border-white/10 px-5 py-4">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                <div>
                  <h2 className="text-xl font-semibold text-white">{selected?.title || "Selecciona un expediente"}</h2>
                  <p className="mt-1 text-sm text-slate-400">
                    {selected ? `${selected.materia} · ${selected.submateria}` : "El detalle cargará aquí."}
                  </p>
                </div>
                {selected && (
                  <Badge className={`w-fit border ${statusStyles[selected.status]}`}>{statusLabel(selected.status)}</Badge>
                )}
              </div>
            </div>

            <div className="grid gap-4 p-5 lg:grid-cols-2">
              <InfoBox label="Materia" value={selected?.materia} />
              <InfoBox label="Submateria" value={selected?.submateria} />
              <InfoBox label="Tema principal" value={selected?.tema_principal} className="lg:col-span-2" />
              <InfoBox label="Clasificación IA" value={detail?.clasificacion || "Pendiente de indexación"} className="lg:col-span-2" />
              <InfoBox label="Creado" value={formatDate(selected?.created_at)} />
              <InfoBox label="Actualizado" value={formatDate(selected?.updated_at)} />
            </div>
          </Card>

          <Card className="overflow-hidden border-white/10 bg-slate-950/70">
            <div className="border-b border-white/10 px-5 py-4">
              <h3 className="text-lg font-semibold text-white">Visor PDF</h3>
              <p className="text-sm text-slate-400">PDF embebido del expediente seleccionado.</p>
            </div>
            <div className="min-h-[720px] bg-black/30">
              {pdfLoading ? (
                <div className="grid min-h-[720px] place-items-center text-sm text-slate-400">Cargando PDF...</div>
              ) : pdfUrl ? (
                <iframe src={pdfUrl} title="PDF expediente" className="h-[720px] w-full border-0" />
              ) : (
                <div className="grid min-h-[720px] place-items-center px-6 text-center text-sm text-slate-400">
                  No se pudo cargar el PDF del expediente.
                </div>
              )}
            </div>
          </Card>
        </div>

        <div className="space-y-4">
          <Card className="border-white/10 bg-slate-950/70 p-5">
            <div className="flex items-center gap-2">
              <Brain className="h-5 w-5 text-cyan-300" />
              <h3 className="text-lg font-semibold text-white">Consultar expediente</h3>
            </div>
            <p className="mt-2 text-sm text-slate-400">
              Haz una pregunta sobre el contenido ya indexado del expediente.
            </p>

            <Textarea
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Ej.: ¿Cuál es el tema principal y qué hechos clave detectó el sistema?"
              className="mt-4 min-h-[180px] border-white/10 bg-black/30 text-white placeholder:text-slate-500"
            />

            <div className="mt-4 flex gap-3">
              <Button onClick={handleConsult} disabled={consulting || !selectedId || !query.trim()} className="flex-1">
                {consulting ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <PlayCircle className="mr-2 h-4 w-4" />}
                Consultar
              </Button>
              <Button
                variant="outline"
                onClick={handleReprocess}
                disabled={reprocessing || !selectedId}
                className="border-white/10 bg-white/5 text-white hover:bg-white/10"
              >
                {reprocessing ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <FileText className="mr-2 h-4 w-4" />}
                Reprocesar
              </Button>
            </div>
          </Card>

          <Card className="border-white/10 bg-slate-950/70 p-5">
            <h3 className="text-lg font-semibold text-white">Respuesta de IA</h3>
            <div className="mt-4 rounded-2xl border border-white/10 bg-black/30 p-4 text-sm leading-6 text-slate-200">
              {answer ? (
                <>
                  {answerClass && (
                    <p className="mb-3 text-xs uppercase tracking-[0.2em] text-cyan-300">
                      Clasificación detectada: {answerClass}
                    </p>
                  )}
                  <p className="whitespace-pre-wrap">{answer}</p>
                </>
              ) : (
                <p className="text-slate-400">La respuesta aparecerá aquí después de consultar el expediente.</p>
              )}
            </div>
          </Card>

          <Card className="border-white/10 bg-slate-950/70 p-5">
            <h3 className="text-lg font-semibold text-white">Estado de procesamiento</h3>
            <div className="mt-4 space-y-3 text-sm text-slate-300">
              <MetaLine label="Estado" value={selected ? statusLabel(selected.status) : "—"} />
              <MetaLine label="Materia" value={selected?.materia || "—"} />
              <MetaLine label="Submateria" value={selected?.submateria || "—"} />
              <MetaLine label="Tema principal" value={selected?.tema_principal || "—"} />
              <MetaLine label="Ruta PDF" value={pdfUrl ? "Cargado en visor" : "No disponible"} />
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

function InfoBox({
  label,
  value,
  className = "",
}: {
  label: string;
  value?: string | null;
  className?: string;
}) {
  return (
    <div className={`rounded-2xl border border-white/10 bg-black/20 p-4 ${className}`}>
      <p className="text-xs uppercase tracking-[0.18em] text-slate-400">{label}</p>
      <p className="mt-2 text-sm font-medium text-white">{value || "—"}</p>
    </div>
  );
}

function MetaLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-white/5 pb-2 last:border-0 last:pb-0">
      <span className="text-slate-400">{label}</span>
      <span className="text-right font-medium text-white">{value}</span>
    </div>
  );
}
