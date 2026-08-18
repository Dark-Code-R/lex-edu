import type { FormEvent, ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import { BadgeInfo, BarChart3, Brain, Eye, FileText, RefreshCw, Search, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  consultarRepositorio,
  deleteRepositorio,
  getRepositorio,
  getRepositorioMetrics,
  getRepositorioPdfBlob,
  getRepositorioRegression,
  listRepositorios,
  subirRepositorioDocumento,
  type RegressionInfo,
  type RepoDetail,
  type RepoItem,
  type RepoMetric,
  type RepoStatus,
} from "@/lib/repositorios";
import { deleteLegacyDocument, getSignedUrl, preferredDownloadName, searchDocuments, type LegalDocument } from "@/lib/lexedu";

type ViewMode = "catalogo" | "rendimiento";
type ConsultMode = "documento" | "global";

type RepositorySource = RepoItem & {
  storage_path?: string | null;
  original_filename?: string | null;
  year?: number | null;
  type?: string | null;
  tags?: string[] | null;
  summary?: string | null;
  legacy?: boolean;
};

const statusStyles: Record<RepoStatus, string> = {
  pendiente: "bg-amber-500/15 text-amber-200 border-amber-500/20",
  procesando: "bg-sky-500/15 text-sky-200 border-sky-500/20",
  indexado: "bg-emerald-500/15 text-emerald-200 border-emerald-500/20",
  error: "bg-rose-500/15 text-rose-200 border-rose-500/20",
};

const modeColors: Record<string, string> = {
  "rag-extractivo": "#60a5fa",
  "doc-controlado": "#a78bfa",
  casual: "#34d399",
  default: "#f59e0b",
};

function statusLabel(status: RepoStatus) {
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

function legacyToRepoItem(doc: LegalDocument): RepositorySource {
  return {
    document_id: doc.id,
    title: doc.title,
    materia: String(doc.type || "Sin materia"),
    submateria: String(doc.source || "Sin submateria"),
    tema_principal: doc.summary || "Sin tema",
    status: "indexado",
    created_at: doc.created_at,
    updated_at: doc.updated_at,
    summary: doc.summary || null,
    storage_path: doc.storage_path,
    original_filename: doc.original_filename || null,
    year: doc.year,
    type: doc.type,
    tags: doc.tags,
    legacy: true,
  };
}

function asNumber(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function formatNumber(value: number, digits = 2) {
  return new Intl.NumberFormat("es-BO", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

function formatCompact(value: number) {
  return new Intl.NumberFormat("es-BO", { maximumFractionDigits: 2 }).format(value);
}

function buildPoints(metrics: RepoMetric[]) {
  return metrics
    .filter((item) => Number.isFinite(item.cantidad_documentos) && Number.isFinite(item.tiempo_respuesta_segundos))
    .map((item) => ({
      x: item.cantidad_documentos,
      y: item.tiempo_respuesta_segundos,
      fallback: item.fallback_usado,
      mode: item.modo.toLowerCase(),
      label: `${item.modo} · ${item.cantidad_documentos} docs · ${formatNumber(item.tiempo_respuesta_segundos)}s`,
    }))
    .sort((a, b) => a.x - b.x || a.y - b.y);
}

function ScatterRegressionChart({
  metrics,
  regression,
}: {
  metrics: RepoMetric[];
  regression: RegressionInfo | null;
}) {
  const points = useMemo(() => buildPoints(metrics), [metrics]);
  const width = 960;
  const height = 460;
  const padding = { top: 24, right: 28, bottom: 56, left: 70 };
  const innerWidth = width - padding.left - padding.right;
  const innerHeight = height - padding.top - padding.bottom;

  const xValues = points.map((p) => p.x);
  const yValues = points.map((p) => p.y);
  const regX = regression ? [Math.min(...xValues, 0), Math.max(...xValues, 1)] : [];
  const regY = regression ? regX.map((x) => regression.m * x + regression.b) : [];
  const allX = [...xValues, ...regX];
  const allY = [...yValues, ...regY];
  const domainXMin = Math.max(0, Math.min(...allX, 0));
  const domainXMax = Math.max(...allX, 1);
  const domainYMin = Math.max(0, Math.min(...allY, 0));
  const domainYMax = Math.max(...allY, 1);
  const xPad = Math.max(1, (domainXMax - domainXMin) * 0.08);
  const yPad = Math.max(0.5, (domainYMax - domainYMin) * 0.12);
  const minX = Math.max(0, domainXMin - xPad);
  const maxX = domainXMax + xPad;
  const minY = Math.max(0, domainYMin - yPad);
  const maxY = domainYMax + yPad;

  const scaleX = (value: number) =>
    padding.left + ((value - minX) / Math.max(maxX - minX, 1)) * innerWidth;
  const scaleY = (value: number) =>
    padding.top + innerHeight - ((value - minY) / Math.max(maxY - minY, 1)) * innerHeight;

  const gridLines = Array.from({ length: 5 }, (_, index) => {
    const ratio = index / 4;
    return {
      x: padding.left + ratio * innerWidth,
      y: padding.top + ratio * innerHeight,
      labelX: minX + ratio * (maxX - minX),
      labelY: maxY - ratio * (maxY - minY),
    };
  });

  const linePoints =
    regression && points.length > 0
      ? [
          { x: minX, y: regression.m * minX + regression.b },
          { x: maxX, y: regression.m * maxX + regression.b },
        ]
      : [];

  return (
    <div className="overflow-hidden rounded-3xl border border-white/10 bg-slate-950/70">
      <div className="border-b border-white/10 px-5 py-4">
        <h2 className="text-lg font-semibold text-white">Dispersión y regresion lineal</h2>
        <p className="text-sm text-slate-400">Eje X: cantidad de documentos. Eje Y: tiempo total de respuesta en segundos.</p>
      </div>

      <div className="p-4">
        <svg viewBox={`0 0 ${width} ${height}`} className="h-[460px] w-full">
          <defs>
            <linearGradient id="repoRegressionLine" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#22d3ee" />
              <stop offset="100%" stopColor="#818cf8" />
            </linearGradient>
          </defs>

          {gridLines.map((line, index) => (
            <g key={index}>
              <line x1={padding.left} x2={width - padding.right} y1={line.y} y2={line.y} stroke="rgba(255,255,255,0.06)" />
              <line x1={line.x} x2={line.x} y1={padding.top} y2={height - padding.bottom} stroke="rgba(255,255,255,0.06)" />
              <text x={padding.left - 10} y={line.y + 4} textAnchor="end" fill="#94a3b8" fontSize="11">
                {formatCompact(line.labelY)}
              </text>
              <text x={line.x} y={height - padding.bottom + 22} textAnchor="middle" fill="#94a3b8" fontSize="11">
                {formatCompact(line.labelX)}
              </text>
            </g>
          ))}

          <line x1={padding.left} x2={padding.left} y1={padding.top} y2={height - padding.bottom} stroke="rgba(255,255,255,0.28)" />
          <line x1={padding.left} x2={width - padding.right} y1={height - padding.bottom} y2={height - padding.bottom} stroke="rgba(255,255,255,0.28)" />

          <text x={padding.left + innerWidth / 2} y={height - 16} textAnchor="middle" fill="#cbd5e1" fontSize="12">
            Cantidad de documentos
          </text>
          <text
            x={18}
            y={padding.top + innerHeight / 2}
            textAnchor="middle"
            fill="#cbd5e1"
            fontSize="12"
            transform={`rotate(-90 18 ${padding.top + innerHeight / 2})`}
          >
            Tiempo de respuesta (s)
          </text>

          {linePoints.length === 2 && (
            <line
              x1={scaleX(linePoints[0].x)}
              y1={scaleY(linePoints[0].y)}
              x2={scaleX(linePoints[1].x)}
              y2={scaleY(linePoints[1].y)}
              stroke="url(#repoRegressionLine)"
              strokeWidth="3"
              strokeDasharray="7 5"
            />
          )}

          {points.map((point, index) => (
            <g key={`${point.label}-${index}`}>
              <circle
                cx={scaleX(point.x)}
                cy={scaleY(point.y)}
                r={point.fallback ? 7 : 6}
                fill={point.fallback ? "#fb7185" : modeColors[point.mode] || modeColors.default}
                fillOpacity={0.92}
                stroke="#0f172a"
                strokeWidth="2"
              >
                <title>{point.label}</title>
              </circle>
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}

export default function Repository() {
  const [view, setView] = useState<ViewMode>("catalogo");
  const [searchTerm, setSearchTerm] = useState("");
  const [items, setItems] = useState<RepositorySource[]>([]);
  const [metrics, setMetrics] = useState<RepoMetric[]>([]);
  const [regression, setRegression] = useState<RegressionInfo | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<RepoDetail | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [loadingMetrics, setLoadingMetrics] = useState(true);
  const [consulting, setConsulting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [metricsRefreshing, setMetricsRefreshing] = useState(false);
  const [query, setQuery] = useState("");
  const [consultMode, setConsultMode] = useState<ConsultMode>("documento");
  const [answer, setAnswer] = useState("");
  const [answerClass, setAnswerClass] = useState<string | null>(null);
  const [consultMeta, setConsultMeta] = useState<{ document_id?: string | null; status?: string | null; modo?: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTitulo, setUploadTitulo] = useState("");
  const [uploadMateria, setUploadMateria] = useState("");
  const [uploadSubmateria, setUploadSubmateria] = useState("");
  const [uploadTemaPrincipal, setUploadTemaPrincipal] = useState("");
  const [uploadTipo, setUploadTipo] = useState("");
  const [uploadAutoProcess, setUploadAutoProcess] = useState(true);

  async function loadList() {
    setLoadingList(true);
    setError(null);
    try {
      const data = await listRepositorios();
      if (data.length > 0) {
        setItems(data);
        if (!selectedId) {
          setSelectedId(data[0].document_id);
        }
      } else {
        const legacyDocs = await searchDocuments("", "Todos", "Todos");
        const fallbackItems = legacyDocs.map(legacyToRepoItem);
        setItems(fallbackItems);
        if (!selectedId && fallbackItems.length > 0) {
          setSelectedId(fallbackItems[0].document_id);
        }
        if (fallbackItems.length > 0) {
          setActionMessage("Mostrando jurisprudencias indexadas desde Supabase porque el backend de repositorios devolvió 0 documentos.");
        }
      }
    } catch (err) {
      try {
        const legacyDocs = await searchDocuments("", "Todos", "Todos");
        const fallbackItems = legacyDocs.map(legacyToRepoItem);
        setItems(fallbackItems);
        if (!selectedId && fallbackItems.length > 0) {
          setSelectedId(fallbackItems[0].document_id);
        }
        if (fallbackItems.length > 0) {
          setActionMessage("Mostrando jurisprudencias indexadas desde Supabase porque el backend de repositorios no respondió.");
        } else {
          setError(err instanceof Error ? err.message : "No se pudo cargar el repositorio.");
        }
      } catch {
        setError(err instanceof Error ? err.message : "No se pudo cargar el repositorio.");
      }
    } finally {
      setLoadingList(false);
    }
  }

  async function loadMetrics() {
    setLoadingMetrics(true);
    try {
      const [metricData, regressionData] = await Promise.all([
        getRepositorioMetrics(),
        getRepositorioRegression(),
      ]);
      setMetrics(metricData);
      setRegression(regressionData);
    } catch (err) {
      setMetrics([]);
      setRegression(null);
      if (!items.length) {
        setActionMessage(err instanceof Error ? err.message : "No se pudieron cargar las metricas.");
      }
    } finally {
      setLoadingMetrics(false);
    }
  }

  async function loadDetail(documentId: string) {
    setLoadingDetail(true);
    setError(null);
    setActionMessage(null);
    setAnswer("");
    setAnswerClass(null);
    setConsultMeta(null);

    try {
      const data = await getRepositorio(documentId);
      setDetail(data);

      try {
        const blob = await getRepositorioPdfBlob(documentId);
        const url = URL.createObjectURL(blob);
        setPdfUrl((prev) => {
          if (prev?.startsWith("blob:")) URL.revokeObjectURL(prev);
          return url;
        });
      } catch {
        const legacyItem = items.find((item) => item.document_id === documentId);
        if (legacyItem?.storage_path) {
          try {
            const url = await getSignedUrl(legacyItem.storage_path);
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
        } else {
          setPdfUrl((prev) => {
            if (prev?.startsWith("blob:")) URL.revokeObjectURL(prev);
            return null;
          });
        }
      }
    } catch (err) {
      const legacyItem = items.find((item) => item.document_id === documentId);
      if (legacyItem) {
        setDetail({
          document_id: legacyItem.document_id,
          title: legacyItem.title,
          materia: legacyItem.materia,
          submateria: legacyItem.submateria,
          tema_principal: legacyItem.tema_principal,
          status: legacyItem.status,
          created_at: legacyItem.created_at,
          updated_at: legacyItem.updated_at,
          pdf_url: legacyItem.storage_path || null,
          contenido: legacyItem.summary || null,
          clasificacion: legacyItem.type || null,
          respuesta_ia: null,
          metadata: legacyItem.tags ? { tags: legacyItem.tags } : null,
        });

        if (legacyItem.storage_path) {
          try {
            const url = await getSignedUrl(legacyItem.storage_path);
            setPdfUrl((prev) => {
              if (prev?.startsWith("blob:")) URL.revokeObjectURL(prev);
              return url;
            });
          } catch {
            setPdfUrl(null);
          }
        }
        setActionMessage("Documento cargado desde el repositorio legado de Supabase.");
      } else {
        setError(err instanceof Error ? err.message : "No se pudo cargar el documento.");
        setDetail(null);
      }
    } finally {
      setLoadingDetail(false);
    }
  }

  useEffect(() => {
    loadList();
    loadMetrics();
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

  const selected = detail?.document_id === selectedId ? detail : items.find((item) => item.document_id === selectedId) || null;

  const filteredItems = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return items;
    return items.filter((item) =>
      [item.title, item.materia, item.submateria, item.tema_principal, item.summary, item.status]
        .join(" ")
        .toLowerCase()
        .includes(term)
    );
  }, [items, searchTerm]);

  const stats = useMemo(() => {
    const total = metrics.length;
    const avgResponse = total ? metrics.reduce((acc, item) => acc + item.tiempo_respuesta_segundos, 0) / total : 0;
    const avgDocs = total ? metrics.reduce((acc, item) => acc + item.cantidad_documentos, 0) / total : 0;
    const fallbackCount = metrics.filter((item) => item.fallback_usado).length;
    const avgRag = total ? metrics.reduce((acc, item) => acc + (item.tiempo_rag_segundos || 0), 0) / total : 0;
    return { total, avgResponse, avgDocs, fallbackCount, avgRag };
  }, [metrics]);

  async function handleRefreshCatalog() {
    setRefreshing(true);
    await loadList();
    if (selectedId) await loadDetail(selectedId);
    setRefreshing(false);
  }

  async function handleRefreshMetrics() {
    setMetricsRefreshing(true);
    await loadMetrics();
    setMetricsRefreshing(false);
  }

  async function handleConsult() {
    if (!query.trim()) return;
    if (consultMode === "documento" && !selectedId) return;
    setConsulting(true);
    setError(null);
    setActionMessage(null);
    try {
      const res = await consultarRepositorio(consultMode === "documento" ? selectedId : null, query.trim(), consultMode);
      const responseText = res.respuesta || res.response || res.answer || res.message || res.result || "";
      const technicalFallback =
        "El backend respondió sin un campo de respuesta visible. Revisa que el endpoint devuelva `respuesta`, `response`, `answer`, `message` o `result`.";
      setAnswer(responseText || technicalFallback);
      setAnswerClass(res.clasificacion || detail?.clasificacion || null);
      setConsultMeta(res.metadata || null);
      if (res.metadata?.status && res.metadata.status !== "indexado") {
        setActionMessage(`El documento aún no está listo para consulta automática. Estado actual: ${res.metadata.status}.`);
      } else if (consultMode === "global") {
        setActionMessage("Consulta global activa. Se buscará en todo el repositorio indexado.");
      } else if (!responseText) {
        setActionMessage("La consulta llegó al backend, pero la respuesta no incluyó un texto utilizable.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo consultar el repositorio.");
    } finally {
      setConsulting(false);
    }
  }

  async function handleDeleteSelected() {
    if (!selectedId) return;
    const item = items.find((entry) => entry.document_id === selectedId);

    setDeleting(true);
    setError(null);
    setActionMessage(null);

    try {
      if (item?.legacy) {
        await deleteLegacyDocument(selectedId, item.storage_path || null);
        setActionMessage("Documento eliminado del repositorio legado y de la base de datos.");
      } else {
        await deleteRepositorio(selectedId);
        setActionMessage("Documento eliminado del backend y de la base de datos.");
      }

      setItems((current) => current.filter((entry) => entry.document_id !== selectedId));
      setDetail(null);
      setPdfUrl((prev) => {
        if (prev?.startsWith("blob:")) URL.revokeObjectURL(prev);
        return null;
      });

      setItems((current) => {
        const remaining = current.filter((entry) => entry.document_id !== selectedId);
        setSelectedId(remaining.length > 0 ? remaining[0].document_id : null);
        return remaining;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo eliminar el documento.");
    } finally {
      setDeleting(false);
      setDeleteConfirmOpen(false);
    }
  }

  async function handleUploadRepository(event: FormEvent) {
    event.preventDefault();
    if (!uploadFile) {
      setError("Debes seleccionar un PDF para subir.");
      return;
    }

    setUploading(true);
    setError(null);
    setActionMessage(null);

    try {
      const result = await subirRepositorioDocumento({
        file: uploadFile,
        titulo: uploadTitulo,
        materia: uploadMateria,
        submateria: uploadSubmateria,
        temaPrincipal: uploadTemaPrincipal,
        tipo: uploadTipo,
        autoProcess: uploadAutoProcess,
      });

      setActionMessage(
        `Documento subido correctamente. ID: ${result.document_id}${result.status ? ` · Estado: ${result.status}` : ""}`
      );

      setUploadFile(null);
      setUploadTitulo("");
      setUploadMateria("");
      setUploadSubmateria("");
      setUploadTemaPrincipal("");
      setUploadTipo("");
      setUploadAutoProcess(true);
      setUploadModalOpen(false);

      await loadList();
      await loadMetrics();
      setSelectedId(result.document_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo subir el documento al repositorio.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="overflow-hidden rounded-[28px] border border-cyan-400/10 bg-[radial-gradient(circle_at_top_left,_rgba(34,211,238,0.18),_transparent_34%),linear-gradient(180deg,_rgba(2,6,23,0.96),_rgba(15,23,42,0.92))] p-6 shadow-[0_24px_80px_rgba(2,6,23,0.35)]">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-3xl space-y-3">
            <div className="inline-flex items-center gap-2 rounded-full border border-cyan-400/20 bg-cyan-400/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.22em] text-cyan-200">
              <FileText className="h-3.5 w-3.5" />
              Repositorios JURIX
            </div>
            <div className="space-y-2">
              <h1 className="text-3xl font-bold text-white md:text-4xl">Repositorio documental con consulta asistida y analitica</h1>
              <p className="max-w-3xl text-sm leading-6 text-slate-300 md:text-base">
                El modulo consume documentos reales del backend, muestra el PDF embebido, permite consultar con IA y mide el impacto del volumen documental en el rendimiento del sistema.
              </p>
            </div>
          </div>

          <div className="flex gap-2">
            <Button
              variant={view === "catalogo" ? "default" : "outline"}
              onClick={() => setView("catalogo")}
              className={view === "catalogo" ? "" : "border-white/10 bg-white/5 text-white hover:bg-white/10"}
            >
              Catalogo
            </Button>
            <Button
              variant={view === "rendimiento" ? "default" : "outline"}
              onClick={() => setView("rendimiento")}
              className={view === "rendimiento" ? "" : "border-white/10 bg-white/5 text-white hover:bg-white/10"}
            >
              Rendimiento
            </Button>
          </div>
        </div>

        {error && (
          <div className="mt-4 flex items-start gap-3 rounded-2xl border border-rose-400/20 bg-rose-400/10 px-4 py-3 text-sm text-rose-100">
            <BadgeInfo className="mt-0.5 h-4 w-4 shrink-0" />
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

      {view === "catalogo" ? (
        <div className="space-y-4">
          <Card className="overflow-hidden border-white/10 bg-slate-950/70 p-5">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h2 className="text-lg font-semibold text-white">Subir jurisprudencia al backend</h2>
                <p className="text-sm text-slate-400">
                  Abre un formulario para cargar el PDF y registrar el documento directamente en el backend nuevo.
                </p>
              </div>
              <Button onClick={() => setUploadModalOpen(true)} className="bg-cyan-400 text-slate-950 hover:bg-cyan-300">
                Abrir carga
              </Button>
            </div>
          </Card>

          <div className="grid gap-4 xl:grid-cols-[300px_minmax(0,1fr)_360px]">
            <Card className="border-white/10 bg-slate-950/70 p-4 xl:sticky xl:top-4 xl:h-[calc(100vh-2rem)] xl:max-h-[calc(100vh-2rem)] xl:overflow-hidden">
              <div className="flex h-full flex-col space-y-3">
                <div>
                  <h2 className="text-lg font-semibold text-white">Lista de repositorios</h2>
                  <p className="text-sm text-slate-400">Selecciona un documento para ver su detalle.</p>
                </div>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <Input
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Buscar por titulo, materia o tema"
                    className="border-white/10 bg-black/30 pl-9 text-white placeholder:text-slate-500"
                  />
                </div>
                <Button
                  variant="outline"
                  onClick={handleRefreshCatalog}
                  className="w-full border-white/10 bg-white/5 text-white hover:bg-white/10"
                >
                  <RefreshCw className={`mr-2 h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
                  Recargar catalogo
                </Button>

                <div className="mt-4 min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
                  {loadingList ? (
                    <div className="rounded-2xl border border-white/10 bg-black/20 p-4 text-sm text-slate-400">Cargando repositorios...</div>
                  ) : filteredItems.length === 0 ? (
                    <div className="rounded-2xl border border-white/10 bg-black/20 p-4 text-sm text-slate-400">No hay documentos que coincidan.</div>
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
                            <p className="mt-1 text-xs text-slate-400">
                              {item.materia} · {item.submateria}
                            </p>
                          </div>
                          <Badge className={`border ${statusStyles[item.status]}`}>{statusLabel(item.status)}</Badge>
                        </div>
                        <p className="mt-3 text-xs text-slate-400 line-clamp-2">{item.tema_principal}</p>
                      </button>
                    ))
                  )}
                </div>
              </div>
            </Card>

          <div className="space-y-4">
            <Card className="overflow-hidden border-white/10 bg-slate-950/70">
              <div className="border-b border-white/10 px-5 py-4">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div>
                    <h2 className="text-xl font-semibold text-white">{selected?.title || "Selecciona un repositorio"}</h2>
                    <p className="mt-1 text-sm text-slate-400">
                      {selected ? `${selected.materia} · ${selected.submateria}` : "El detalle se mostrara aqui."}
                    </p>
                  </div>
                  <div className="flex flex-col items-start gap-2 lg:items-end">
                    {selected && <Badge className={`w-fit border ${statusStyles[selected.status]}`}>{statusLabel(selected.status)}</Badge>}
                    <Button
                      type="button"
                      variant="destructive"
                      onClick={() => setDeleteConfirmOpen(true)}
                      disabled={!selectedId || deleting}
                      className="border border-rose-400/30 bg-rose-500/15 text-rose-100 hover:bg-rose-500/25"
                    >
                      {deleting ? "Eliminando..." : "Eliminar documento"}
                    </Button>
                  </div>
                </div>
              </div>

              <div className="grid gap-4 p-5 lg:grid-cols-2">
                <InfoBox label="Materia" value={selected?.materia} />
                <InfoBox label="Submateria" value={selected?.submateria} />
                <InfoBox label="Tema principal" value={selected?.tema_principal} className="lg:col-span-2" />
                <InfoBox label="Clasificacion IA" value={detail?.clasificacion || "Pendiente de indexacion"} className="lg:col-span-2" />
                <InfoBox label="Creado" value={formatDate(selected?.created_at)} />
                <InfoBox label="Actualizado" value={formatDate(selected?.updated_at)} />
              </div>
            </Card>

            <Card className="overflow-hidden border-white/10 bg-slate-950/70">
              <div className="border-b border-white/10 px-5 py-4">
                <h3 className="text-lg font-semibold text-white">Visor PDF</h3>
                <p className="text-sm text-slate-400">PDF embebido del repositorio seleccionado.</p>
              </div>
              <div className="min-h-[720px] bg-black/30">
                {loadingDetail ? (
                  <div className="grid min-h-[720px] place-items-center text-sm text-slate-400">Cargando PDF...</div>
                ) : pdfUrl ? (
                  <iframe src={pdfUrl} title="PDF repositorio" className="h-[720px] w-full border-0" />
                ) : (
                  <div className="grid min-h-[720px] place-items-center px-6 text-center text-sm text-slate-400">
                    No se pudo cargar el PDF del repositorio.
                  </div>
                )}
              </div>
            </Card>
          </div>

          <div className="space-y-4">
            <Card className="border-white/10 bg-slate-950/70 p-5">
              <div className="flex items-center gap-2">
                <Brain className="h-5 w-5 text-cyan-300" />
                <h3 className="text-lg font-semibold text-white">Consultar repositorio</h3>
              </div>
              <p className="mt-2 text-sm text-slate-400">
                {consultMode === "documento"
                  ? "Haz una pregunta sobre el contenido procesado del documento seleccionado."
                  : "Haz una pregunta sobre todo el repositorio indexado."}
              </p>

              <div className="mt-4 inline-flex rounded-2xl border border-white/10 bg-black/30 p-1">
                <button
                  type="button"
                  onClick={() => setConsultMode("documento")}
                  className={`rounded-xl px-4 py-2 text-sm font-medium transition ${
                    consultMode === "documento" ? "bg-cyan-400/20 text-cyan-200" : "text-slate-400 hover:text-white"
                  }`}
                >
                  Consulta por documento
                </button>
                <button
                  type="button"
                  onClick={() => setConsultMode("global")}
                  className={`rounded-xl px-4 py-2 text-sm font-medium transition ${
                    consultMode === "global" ? "bg-cyan-400/20 text-cyan-200" : "text-slate-400 hover:text-white"
                  }`}
                >
                  Consulta global
                </button>
              </div>

              <Textarea
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Ej.: cual es el tema principal y que clasificacion detecto el sistema?"
                className="mt-4 min-h-[180px] border-white/10 bg-black/30 text-white placeholder:text-slate-500"
              />

              <div className="mt-4 flex gap-3">
                <Button
                  onClick={handleConsult}
                  disabled={consulting || !query.trim() || (consultMode === "documento" && !selectedId)}
                  className="flex-1"
                >
                  <Eye className="mr-2 h-4 w-4" />
                  {consulting ? "Consultando..." : consultMode === "global" ? "Consultar global" : "Consultar"}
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
                        Clasificacion detectada: {answerClass}
                      </p>
                    )}
                    {consultMeta?.status && (
                      <p className="mb-3 text-xs uppercase tracking-[0.2em] text-slate-400">
                        Estado tecnico: {consultMeta.status}
                        {consultMeta.modo ? ` · Modo: ${consultMeta.modo}` : ""}
                        {consultMeta.document_id ? ` · Doc: ${consultMeta.document_id}` : ""}
                      </p>
                    )}
                    {consultMode === "global" && (
                      <p className="mb-3 text-xs uppercase tracking-[0.2em] text-amber-300">
                        Modo global activo
                      </p>
                    )}
                    <p className="whitespace-pre-wrap">{answer}</p>
                  </>
                ) : (
                  <p className="text-slate-400">La respuesta aparecera aqui despues de consultar el documento.</p>
                )}
              </div>
            </Card>

            <Card className="border-white/10 bg-slate-950/70 p-5">
              <h3 className="text-lg font-semibold text-white">Estado tecnico</h3>
              <div className="mt-4 space-y-3 text-sm text-slate-300">
                <MetaLine label="Estado" value={selected ? statusLabel(selected.status) : "—"} />
                <MetaLine label="Materia" value={selected?.materia || "—"} />
                <MetaLine label="Submateria" value={selected?.submateria || "—"} />
                <MetaLine label="Tema principal" value={selected?.tema_principal || "—"} />
                <MetaLine label="Consulta" value={consultMeta?.status ? `${consultMeta.status}${consultMeta.modo ? ` · ${consultMeta.modo}` : ""}` : "Sin consulta"} />
                <MetaLine label="PDF" value={pdfUrl ? "Cargado en visor" : "No disponible"} />
              </div>
            </Card>
          </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <MetricCard label="Registros" value={stats.total} helper="Eventos medidos en repositorios" />
            <MetricCard label="Tiempo medio" value={`${formatNumber(stats.avgResponse)} s`} helper="Respuesta total" />
            <MetricCard label="Documentos medios" value={formatCompact(stats.avgDocs)} helper="Carga por consulta" />
            <MetricCard label="Fallbacks" value={stats.fallbackCount} helper="Usos de ruta de respaldo" />
          </div>

          <div className="grid gap-4 xl:grid-cols-[1.3fr_0.7fr]">
            <ScatterRegressionChart metrics={metrics} regression={regression} />

            <div className="space-y-4">
              <Card className="border-white/10 bg-slate-950/70 p-5">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-lg font-semibold text-white">Regresion lineal</h2>
                  <Button
                    variant="outline"
                    onClick={handleRefreshMetrics}
                    className="border-white/10 bg-white/5 text-white hover:bg-white/10"
                  >
                    <RefreshCw className={`mr-2 h-4 w-4 ${metricsRefreshing ? "animate-spin" : ""}`} />
                    Refrescar
                  </Button>
                </div>
                <div className="mt-4 space-y-3 text-sm text-slate-300">
                  <div className="rounded-2xl border border-white/10 bg-black/20 px-4 py-3">
                    <span className="block text-xs uppercase tracking-[0.18em] text-slate-400">Ecuacion</span>
                    <p className="mt-1 font-mono text-base text-white">
                      {regression ? `y = ${formatCompact(regression.m)}x ${regression.b >= 0 ? "+" : "-"} ${formatCompact(Math.abs(regression.b))}` : "Sin regresion disponible"}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-white/10 bg-black/20 px-4 py-3">
                    <span className="block text-xs uppercase tracking-[0.18em] text-slate-400">R²</span>
                    <p className="mt-1 text-base font-semibold text-white">{regression ? formatNumber(regression.r2, 4) : "Sin dato"}</p>
                  </div>
                  <p className="leading-6 text-slate-400">
                    Mientras mas se acerque R² a 1, mas consistente es la relacion entre volumen documental y tiempo de respuesta.
                  </p>
                </div>
              </Card>

              <Card className="border-white/10 bg-slate-950/70 p-5">
                <h3 className="text-lg font-semibold text-white">Leyenda</h3>
                <div className="mt-4 space-y-3">
                  <LegendDot color={modeColors["rag-extractivo"]} label="RAG extractivo" />
                  <LegendDot color={modeColors["doc-controlado"]} label="Doc controlado" />
                  <LegendDot color={modeColors.casual} label="Casual" />
                  <LegendDot color="#fb7185" label="Fallback usado" />
                </div>
              </Card>
            </div>
          </div>

          <Card className="overflow-hidden border-white/10 bg-slate-950/70">
            <div className="border-b border-white/10 px-5 py-4">
              <h2 className="text-lg font-semibold text-white">Tabla de metricas</h2>
              <p className="text-sm text-slate-400">Medicion del impacto del volumen documental en el rendimiento de Repositorios.</p>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-white/10 text-left text-sm">
                <thead className="bg-white/5 text-slate-300">
                  <tr>
                    <Th>#</Th>
                    <Th>Modo</Th>
                    <Th>Docs</Th>
                    <Th>Respuesta</Th>
                    <Th>RAG</Th>
                    <Th>LLM</Th>
                    <Th>Historial</Th>
                    <Th>Fallback</Th>
                    <Th>Fecha</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {loadingMetrics ? (
                    <tr>
                      <td colSpan={9} className="px-5 py-8 text-center text-slate-400">
                        Cargando metricas...
                      </td>
                    </tr>
                  ) : metrics.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-5 py-8 text-center text-slate-400">
                        No hay metricas para mostrar.
                      </td>
                    </tr>
                  ) : (
                    metrics.map((item, index) => (
                      <tr key={item.id} className="hover:bg-white/[0.03]">
                        <Td>{index + 1}</Td>
                        <Td>
                          <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs font-medium text-white">
                            {item.modo || "desconocido"}
                          </span>
                        </Td>
                        <Td>{formatCompact(item.cantidad_documentos)}</Td>
                        <Td>{formatNumber(item.tiempo_respuesta_segundos)} s</Td>
                        <Td>{item.tiempo_rag_segundos == null ? "—" : `${formatNumber(item.tiempo_rag_segundos)} s`}</Td>
                        <Td>{item.tiempo_llm_segundos == null ? "—" : `${formatNumber(item.tiempo_llm_segundos)} s`}</Td>
                        <Td>{item.longitud_historial == null ? "—" : item.longitud_historial}</Td>
                        <Td>{item.fallback_usado ? "Si" : "No"}</Td>
                        <Td>{formatDate(item.created_at)}</Td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {deleteConfirmOpen && selectedId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl border border-rose-400/20 bg-slate-950 p-6 shadow-2xl">
            <h3 className="text-xl font-semibold text-white">Confirmar eliminación</h3>
            <p className="mt-3 text-sm leading-6 text-slate-300">
              Vas a eliminar este documento del repositorio y de la base de datos. Esta acción no se puede deshacer.
            </p>
            <div className="mt-4 rounded-2xl border border-white/10 bg-black/20 p-4 text-sm text-slate-200">
              {selected?.title || selectedId}
            </div>
            <div className="mt-6 flex gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDeleteConfirmOpen(false)}
                className="flex-1 border-white/10 bg-white/5 text-white hover:bg-white/10"
                disabled={deleting}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={handleDeleteSelected}
                className="flex-1 border border-rose-400/30 bg-rose-500/15 text-rose-100 hover:bg-rose-500/25"
                disabled={deleting}
              >
                {deleting ? "Eliminando..." : "Sí, eliminar"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {uploadModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4 py-8 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-3xl border border-cyan-400/20 bg-slate-950 p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-xl font-semibold text-white">Subir jurisprudencia al backend</h3>
                <p className="mt-2 text-sm text-slate-400">
                  Carga el PDF y sus metadatos para registrarlo directamente en Repositorios JURIX.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => setUploadModalOpen(false)}
                className="border-white/10 bg-white/5 text-white hover:bg-white/10"
                disabled={uploading}
              >
                Cerrar
              </Button>
            </div>

            <form onSubmit={handleUploadRepository} className="mt-6 grid gap-4 xl:grid-cols-2">
              <div className="space-y-4 rounded-3xl border border-white/10 bg-black/20 p-4">
                <div>
                  <label className="mb-2 block text-sm font-medium text-white">Título</label>
                  <Input
                    value={uploadTitulo}
                    onChange={(e) => setUploadTitulo(e.target.value)}
                    placeholder="p. ej. Sentencia Constitucional 0061/2013"
                    className="border-white/10 bg-black/30 text-white placeholder:text-slate-500"
                  />
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <label className="mb-2 block text-sm font-medium text-white">Materia</label>
                    <Input
                      value={uploadMateria}
                      onChange={(e) => setUploadMateria(e.target.value)}
                      placeholder="p. ej. familiar"
                      className="border-white/10 bg-black/30 text-white placeholder:text-slate-500"
                    />
                  </div>
                  <div>
                    <label className="mb-2 block text-sm font-medium text-white">Submateria</label>
                    <Input
                      value={uploadSubmateria}
                      onChange={(e) => setUploadSubmateria(e.target.value)}
                      placeholder="p. ej. filiacion"
                      className="border-white/10 bg-black/30 text-white placeholder:text-slate-500"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium text-white">Tema principal</label>
                  <Input
                    value={uploadTemaPrincipal}
                    onChange={(e) => setUploadTemaPrincipal(e.target.value)}
                    placeholder="p. ej. reconocimiento de filiación"
                    className="border-white/10 bg-black/30 text-white placeholder:text-slate-500"
                  />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium text-white">Tipo</label>
                  <Input
                    value={uploadTipo}
                    onChange={(e) => setUploadTipo(e.target.value)}
                    placeholder="p. ej. Sentencia"
                    className="border-white/10 bg-black/30 text-white placeholder:text-slate-500"
                  />
                </div>
                <label className="flex items-center gap-3 rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-slate-200">
                  <input
                    type="checkbox"
                    checked={uploadAutoProcess}
                    onChange={(e) => setUploadAutoProcess(e.target.checked)}
                    className="h-4 w-4 rounded border-white/20 bg-black/30"
                  />
                  Procesar e indexar automáticamente
                </label>
              </div>

              <div className="space-y-4 rounded-3xl border border-white/10 bg-black/20 p-4">
                <div>
                  <label className="mb-2 block text-sm font-medium text-white">PDF del documento</label>
                  <Input
                    type="file"
                    accept="application/pdf"
                    onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
                    className="border-white/10 bg-black/30 text-white file:mr-4 file:rounded-lg file:border-0 file:bg-cyan-400/15 file:px-4 file:py-2 file:text-cyan-100"
                  />
                  <p className="mt-2 text-xs text-slate-500">
                    El backend recibirá el PDF por multipart/form-data junto con los metadatos opcionales.
                  </p>
                </div>

                {uploadFile && (
                  <div className="rounded-2xl border border-cyan-400/20 bg-cyan-400/10 px-4 py-3 text-sm text-cyan-100">
                    Archivo seleccionado: {uploadFile.name}
                  </div>
                )}

                <div className="flex gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setUploadModalOpen(false);
                      setUploadFile(null);
                      setUploadTitulo("");
                      setUploadMateria("");
                      setUploadSubmateria("");
                      setUploadTemaPrincipal("");
                      setUploadTipo("");
                      setUploadAutoProcess(true);
                    }}
                    className="flex-1 border-white/10 bg-white/5 text-white hover:bg-white/10"
                    disabled={uploading}
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="submit"
                    disabled={uploading || !uploadFile}
                    className="flex-1 bg-cyan-400 text-slate-950 hover:bg-cyan-300"
                  >
                    {uploading ? "Subiendo..." : "Subir al backend"}
                  </Button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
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

function MetricCard({
  label,
  value,
  helper,
}: {
  label: string;
  value: string | number;
  helper: string;
}) {
  return (
    <Card className="border-white/10 bg-slate-950/70 p-5 shadow-[0_20px_60px_rgba(2,6,23,0.2)]">
      <p className="text-xs uppercase tracking-[0.18em] text-slate-400">{label}</p>
      <p className="mt-2 text-2xl font-semibold text-white">{value}</p>
      <p className="mt-2 text-sm text-slate-400">{helper}</p>
    </Card>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <div className="flex items-center gap-3 text-sm text-slate-300">
      <span className="h-3 w-3 rounded-full" style={{ backgroundColor: color }} />
      <span>{label}</span>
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

function Th({ children }: { children: ReactNode }) {
  return <th className="px-5 py-3 font-medium">{children}</th>;
}

function Td({ children }: { children: ReactNode }) {
  return <td className="px-5 py-3 text-slate-200">{children}</td>;
}
