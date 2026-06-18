import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import { BarChart3, RefreshCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  getRepositorio,
  getRepositorioMetrics,
  getRepositorioRegression,
  listRepositorios,
  type RegressionInfo as RepoRegressionInfo,
  type RepoDetail,
  type RepoItem,
  type RepoMetric as RepoMetricRecord,
} from "@/lib/repositorios";

type MetricRecord = {
  id?: string | number;
  created_at?: string | null;
  modo?: string | null;
  cantidad_documentos: number;
  tiempo_respuesta_segundos: number;
  tiempo_rag_segundos?: number | null;
  tiempo_llm_segundos?: number | null;
  longitud_historial?: number | null;
  fallback_usado?: boolean | null;
};

type RegressionInfo = {
  m: number;
  b: number;
  r2: number;
};

type ScatterSource = {
  cantidad_documentos: number;
  tiempo_respuesta_segundos: number;
  modo?: string | null;
  fallback_usado?: boolean | null;
};

type Point = {
  x: number;
  y: number;
  label: string;
  mode: string;
  fallback: boolean;
  raw: ScatterSource;
};

const API_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:5000";

const modeColors: Record<string, string> = {
  "rag-extractivo": "#60a5fa",
  "doc-controlado": "#a78bfa",
  casual: "#34d399",
  default: "#f59e0b",
};

function asNumber(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function safeDiv(numerator: number, denominator: number) {
  return denominator > 0 ? numerator / denominator : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatNumber(value: number, digits = 2) {
  return new Intl.NumberFormat("es-BO", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

function formatCompact(value: number) {
  return new Intl.NumberFormat("es-BO", {
    maximumFractionDigits: 2,
  }).format(value);
}

async function fetchJson(path: string) {
  const res = await fetch(`${API_URL}${path}`);
  const text = await res.text().catch(() => "");
  let json: unknown = {};

  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = {};
  }

  if (!res.ok) {
    const errorMessage = isRecord(json)
      ? (json.error as string | undefined) || (json.message as string | undefined)
      : undefined;
    throw new Error(errorMessage || text || `HTTP ${res.status}`);
  }

  return json;
}

async function fetchWithFallback(paths: string[]) {
  let lastError: unknown = null;

  for (const path of paths) {
    try {
      return await fetchJson(path);
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("No se pudo cargar la información.");
}

function normalizeMetrics(payload: unknown): MetricRecord[] {
  const raw = Array.isArray(payload)
    ? payload
    : isRecord(payload)
      ? payload.registros ?? payload.metrics ?? payload.data ?? payload.resultados ?? []
      : [];

  return (Array.isArray(raw) ? raw : []).map((item) => ({
    id: isRecord(item)
      ? String(item.id ?? item.uuid ?? item.created_at ?? crypto.randomUUID())
      : crypto.randomUUID(),
    created_at: isRecord(item) ? (item.created_at as string | null | undefined) ?? (item.fecha as string | null | undefined) ?? null : null,
    modo: isRecord(item) ? (item.modo as string | null | undefined) ?? (item.mode as string | null | undefined) ?? "desconocido" : "desconocido",
    cantidad_documentos: asNumber(isRecord(item) ? item.cantidad_documentos ?? item.documentos ?? 0 : 0),
    tiempo_respuesta_segundos: asNumber(isRecord(item) ? item.tiempo_respuesta_segundos ?? item.response_time ?? 0 : 0),
    tiempo_rag_segundos: isRecord(item) ? (item.tiempo_rag_segundos == null ? null : asNumber(item.tiempo_rag_segundos)) : null,
    tiempo_llm_segundos: isRecord(item) ? (item.tiempo_llm_segundos == null ? null : asNumber(item.tiempo_llm_segundos)) : null,
    longitud_historial: isRecord(item) ? (item.longitud_historial == null ? null : asNumber(item.longitud_historial)) : null,
    fallback_usado: isRecord(item) ? Boolean(item.fallback_usado ?? item.fallback ?? false) : false,
  }));
}

function normalizeRegression(payload: unknown): RegressionInfo | null {
  const raw = isRecord(payload) ? payload.regresion ?? payload.regression ?? payload.data ?? payload : null;
  if (!raw || typeof raw !== "object") return null;

  const record = raw as Record<string, unknown>;
  const m = record.m ?? record.slope ?? record.pendiente;
  const b = record.b ?? record.intercept ?? record.intercepto;
  const r2 = record.r2 ?? record.r_squared ?? record.rCuadrado ?? record.coeficiente_determinacion;

  if (![m, b, r2].some((v) => v !== undefined)) return null;

  return {
    m: asNumber(m),
    b: asNumber(b),
    r2: asNumber(r2),
  };
}

function pointColor(point: Point) {
  if (point.fallback) return "#fb7185";
  return modeColors[point.mode] || modeColors.default;
}

function buildScatterPoints(metrics: ScatterSource[]): Point[] {
  return metrics
    .filter((item) => Number.isFinite(item.cantidad_documentos) && Number.isFinite(item.tiempo_respuesta_segundos))
    .map((item) => ({
      x: item.cantidad_documentos,
      y: item.tiempo_respuesta_segundos,
      label: `${item.modo || "modo"} · ${item.cantidad_documentos} docs · ${formatNumber(item.tiempo_respuesta_segundos, 2)}s`,
      mode: (item.modo || "desconocido").toLowerCase(),
      fallback: !!item.fallback_usado,
      raw: item,
    }))
    .sort((a, b) => a.x - b.x || a.y - b.y);
}

function ScatterPlot({
  points,
  regression,
}: {
  points: Point[];
  regression: RegressionInfo | null;
}) {
  const width = 960;
  const height = 460;
  const padding = { top: 28, right: 28, bottom: 58, left: 68 };
  const innerWidth = width - padding.left - padding.right;
  const innerHeight = height - padding.top - padding.bottom;

  const xValues = points.map((p) => p.x);
  const yValues = points.map((p) => p.y);
  const regXValues = regression && points.length > 0 ? [Math.min(...xValues), Math.max(...xValues)] : [];
  const regYValues = regression ? regXValues.map((x) => regression.m * x + regression.b) : [];
  const allXValues = [...xValues, ...regXValues];
  const allYValues = [...yValues, ...regYValues];

  const minX = Math.max(0, Math.min(...allXValues, 0));
  const maxX = Math.max(...allXValues, 1);
  const minY = Math.max(0, Math.min(...allYValues, 0));
  const maxY = Math.max(...allYValues, 1);

  const xPad = Math.max(1, (maxX - minX) * 0.1);
  const yPad = Math.max(0.5, (maxY - minY) * 0.12);
  const domainXMin = Math.max(0, minX - xPad);
  const domainXMax = maxX + xPad;
  const domainYMin = Math.max(0, minY - yPad);
  const domainYMax = maxY + yPad;

  const scaleX = (value: number) =>
    padding.left + ((value - domainXMin) / Math.max(domainXMax - domainXMin, 1)) * innerWidth;
  const scaleY = (value: number) =>
    padding.top + innerHeight - ((value - domainYMin) / Math.max(domainYMax - domainYMin, 1)) * innerHeight;

  const gridLines = Array.from({ length: 5 }, (_, index) => {
    const ratio = index / 4;
    return {
      x: padding.left + ratio * innerWidth,
      y: padding.top + ratio * innerHeight,
      labelX: domainXMin + ratio * (domainXMax - domainXMin),
      labelY: domainYMax - ratio * (domainYMax - domainYMin),
    };
  });

  const linePoints =
    regression && points.length > 0
      ? [
          { x: domainXMin, y: regression.m * domainXMin + regression.b },
          { x: domainXMax, y: regression.m * domainXMax + regression.b },
        ]
      : [];

  return (
    <div className="overflow-hidden rounded-3xl border border-white/10 bg-slate-950/70">
      <div className="border-b border-white/10 px-5 py-4">
        <h2 className="text-lg font-semibold text-white">Dispersión y regresión lineal</h2>
        <p className="text-sm text-slate-400">
          Eje X: cantidad de documentos. Eje Y: tiempo total de respuesta en segundos.
        </p>
      </div>

      <div className="p-4">
        <svg viewBox={`0 0 ${width} ${height}`} className="h-[460px] w-full">
          <defs>
            <linearGradient id="regressionLine" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#22d3ee" />
              <stop offset="100%" stopColor="#818cf8" />
            </linearGradient>
          </defs>

          {gridLines.map((line, index) => (
            <g key={index}>
              <line
                x1={padding.left}
                x2={width - padding.right}
                y1={line.y}
                y2={line.y}
                stroke="rgba(255,255,255,0.06)"
              />
              <line
                x1={line.x}
                x2={line.x}
                y1={padding.top}
                y2={height - padding.bottom}
                stroke="rgba(255,255,255,0.06)"
              />
              <text x={padding.left - 10} y={line.y + 4} textAnchor="end" fill="#94a3b8" fontSize="11">
                {formatCompact(line.labelY)}
              </text>
              <text x={line.x} y={height - padding.bottom + 22} textAnchor="middle" fill="#94a3b8" fontSize="11">
                {formatCompact(line.labelX)}
              </text>
            </g>
          ))}

          <line
            x1={padding.left}
            x2={padding.left}
            y1={padding.top}
            y2={height - padding.bottom}
            stroke="rgba(255,255,255,0.28)"
          />
          <line
            x1={padding.left}
            x2={width - padding.right}
            y1={height - padding.bottom}
            y2={height - padding.bottom}
            stroke="rgba(255,255,255,0.28)"
          />

          <text
            x={padding.left + innerWidth / 2}
            y={height - 16}
            textAnchor="middle"
            fill="#cbd5e1"
            fontSize="12"
          >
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
              stroke="url(#regressionLine)"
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
                fill={pointColor(point)}
                fillOpacity={0.9}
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

export default function Performance() {
  const [metrics, setMetrics] = useState<MetricRecord[]>([]);
  const [regression, setRegression] = useState<RegressionInfo | null>(null);
  const [repoDocs, setRepoDocs] = useState<RepoItem[]>([]);
  const [repoMetrics, setRepoMetrics] = useState<RepoMetricRecord[]>([]);
  const [repoRegression, setRepoRegression] = useState<RepoRegressionInfo | null>(null);
  const [selectedRepoId, setSelectedRepoId] = useState<string | null>(null);
  const [selectedRepo, setSelectedRepo] = useState<RepoDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [repoLoading, setRepoLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [repoRefreshing, setRepoRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  async function loadPerformance() {
    setError(null);
    try {
      const [metricsPayload, regressionPayload] = await Promise.all([
        fetchWithFallback(["/metrics/chat", "/metrics/rendimiento"]),
        fetchWithFallback(["/metrics/chat/regresion", "/metrics/rendimiento/regresion"]),
      ]);

      setMetrics(normalizeMetrics(metricsPayload));
      setRegression(normalizeRegression(regressionPayload));
      setUpdatedAt(new Date().toLocaleString("es-BO"));
    } catch (err) {
      const message = err instanceof Error ? err.message : "No se pudo cargar la analítica.";
      setError(message);
      setMetrics([]);
      setRegression(null);
    }
  }

  async function loadRepositoryPerformance() {
    setRepoLoading(true);
    try {
      const [docs, metricData, regressionData] = await Promise.all([
        listRepositorios(),
        getRepositorioMetrics(),
        getRepositorioRegression(),
      ]);
      setRepoDocs(docs);
      setRepoMetrics(metricData);
      setRepoRegression(regressionData);
      const nextSelected = selectedRepoId && docs.some((doc) => doc.document_id === selectedRepoId)
        ? selectedRepoId
        : docs[0]?.document_id ?? null;
      setSelectedRepoId(nextSelected);
      if (nextSelected) {
        const detail = await getRepositorio(nextSelected);
        setSelectedRepo(detail);
      } else {
        setSelectedRepo(null);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "No se pudo cargar la seccion de repositorios.";
      setError(message);
      setRepoDocs([]);
      setRepoMetrics([]);
      setRepoRegression(null);
      setSelectedRepo(null);
      setSelectedRepoId(null);
    } finally {
      setRepoLoading(false);
    }
  }

  useEffect(() => {
    let mounted = true;

    (async () => {
      if (!mounted) return;
      await loadPerformance();
      await loadRepositoryPerformance();
      if (mounted) setLoading(false);
    })();

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    async function loadSelectedRepoDetail() {
      if (!selectedRepoId) {
        setSelectedRepo(null);
        return;
      }
      try {
        const detail = await getRepositorio(selectedRepoId);
        if (active) setSelectedRepo(detail);
      } catch {
        if (active) setSelectedRepo(null);
      }
    }
    loadSelectedRepoDetail();
    return () => {
      active = false;
    };
  }, [selectedRepoId]);

  async function handleRefresh() {
    setRefreshing(true);
    await loadPerformance();
    setRefreshing(false);
  }

  async function handleRepoRefresh() {
    setRepoRefreshing(true);
    await loadRepositoryPerformance();
    setRepoRefreshing(false);
  }

  const points = useMemo(() => buildScatterPoints(metrics), [metrics]);
  const repoPoints = useMemo(() => buildScatterPoints(repoMetrics), [repoMetrics]);

  const stats = useMemo(() => {
    const total = metrics.length;
    const avgResponse = safeDiv(metrics.reduce((acc, item) => acc + item.tiempo_respuesta_segundos, 0), total);
    const avgDocs = safeDiv(metrics.reduce((acc, item) => acc + item.cantidad_documentos, 0), total);
    const fallbackCount = metrics.filter((item) => item.fallback_usado).length;
    const avgRag = safeDiv(metrics.reduce((acc, item) => acc + asNumber(item.tiempo_rag_segundos), 0), total);

    return {
      total,
      avgResponse,
      avgDocs,
      fallbackCount,
      avgRag,
    };
  }, [metrics]);

  const repoStats = useMemo(() => {
    const totalDocs = repoDocs.length;
    const recordCount = repoMetrics.length;
    const avgResponse = safeDiv(repoMetrics.reduce((acc, item) => acc + item.tiempo_respuesta_segundos, 0), recordCount);
    const avgDocs = safeDiv(repoMetrics.reduce((acc, item) => acc + item.cantidad_documentos, 0), recordCount);
    const avgRag = safeDiv(repoMetrics.reduce((acc, item) => acc + asNumber(item.tiempo_rag_segundos), 0), recordCount);

    return {
      totalDocs,
      recordCount,
      avgResponse,
      avgDocs,
      avgRag,
    };
  }, [repoDocs, repoMetrics]);

  const equation = regression
    ? `y = ${formatCompact(regression.m)}x ${regression.b >= 0 ? "+" : "-"} ${formatCompact(Math.abs(regression.b))}`
    : "Sin regresión disponible";

  if (loading) {
    return (
      <div className="grid min-h-[60vh] place-items-center rounded-3xl border border-white/10 bg-slate-950/60 p-8 text-slate-300">
        Cargando analítica de rendimiento...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="overflow-hidden rounded-[28px] border border-cyan-400/10 bg-[radial-gradient(circle_at_top_left,_rgba(34,211,238,0.18),_transparent_34%),linear-gradient(180deg,_rgba(2,6,23,0.96),_rgba(15,23,42,0.92))] p-6 shadow-[0_24px_80px_rgba(2,6,23,0.35)]">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-3xl space-y-3">
            <div className="inline-flex items-center gap-2 rounded-full border border-cyan-400/20 bg-cyan-400/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.22em] text-cyan-200">
              <BarChart3 className="h-3.5 w-3.5" />
              Rendimiento JURIX
            </div>
            <div className="space-y-2">
              <h1 className="text-3xl font-bold text-white md:text-4xl">Analítica técnica del chat y RAG</h1>
              <p className="max-w-2xl text-sm leading-6 text-slate-300 md:text-base">
                Esta vista mide escalabilidad técnica, no calidad jurídica. Relaciona la cantidad de documentos cargados con el tiempo de respuesta y expone el desglose del pipeline.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleRefresh}
            className="inline-flex items-center justify-center gap-2 rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-medium text-white transition hover:bg-white/10"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
            Actualizar
          </button>
        </div>

        {updatedAt && <p className="mt-4 text-xs text-slate-400">Última actualización: {updatedAt}</p>}

        {error && (
          <div className="mt-4 flex items-start gap-3 rounded-2xl border border-rose-400/20 bg-rose-400/10 px-4 py-3 text-sm text-rose-100">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Registros" value={stats.total} helper="Eventos del chat y RAG" />
        <MetricCard label="Tiempo medio" value={`${formatNumber(stats.avgResponse)} s`} helper="Respuesta total" />
        <MetricCard label="Documentos medios" value={formatCompact(stats.avgDocs)} helper="Carga por consulta" />
        <MetricCard label="Fallbacks" value={stats.fallbackCount} helper="Usos de ruta de respaldo" />
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.3fr_0.7fr]">
        <ScatterPlot points={points} regression={regression} />

        <div className="space-y-4">
          <div className="rounded-3xl border border-white/10 bg-slate-950/70 p-5">
            <h2 className="text-lg font-semibold text-white">Regresión lineal</h2>
            <div className="mt-4 space-y-3 text-sm text-slate-300">
              <div className="rounded-2xl border border-white/10 bg-black/20 px-4 py-3">
                <span className="block text-xs uppercase tracking-[0.18em] text-slate-400">Ecuación</span>
                <p className="mt-1 font-mono text-base text-white">{equation}</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-black/20 px-4 py-3">
                <span className="block text-xs uppercase tracking-[0.18em] text-slate-400">R²</span>
                <p className="mt-1 text-base font-semibold text-white">
                  {regression ? formatNumber(regression.r2, 4) : "Sin dato"}
                </p>
              </div>
              <p className="leading-6 text-slate-400">
                Mientras más se acerque R² a 1, más consistente es la relación entre documentos cargados y tiempo de respuesta.
              </p>
            </div>
          </div>

          <div className="rounded-3xl border border-white/10 bg-slate-950/70 p-5">
            <h2 className="text-lg font-semibold text-white">Leyenda</h2>
            <div className="mt-4 space-y-3">
              <LegendDot color={modeColors["rag-extractivo"]} label="RAG extractivo" />
              <LegendDot color={modeColors["doc-controlado"]} label="Doc controlado" />
              <LegendDot color={modeColors.casual} label="Casual" />
              <LegendDot color="#fb7185" label="Fallback usado" />
            </div>
          </div>
        </div>
      </div>

      <div className="overflow-hidden rounded-3xl border border-white/10 bg-slate-950/70">
        <div className="border-b border-white/10 px-5 py-4">
          <h2 className="text-lg font-semibold text-white">Tabla de métricas</h2>
          <p className="text-sm text-slate-400">
            Registro técnico de chat/RAG para evaluar escalabilidad con la base documental.
          </p>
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
              {metrics.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-5 py-8 text-center text-slate-400">
                    No hay métricas para mostrar.
                  </td>
                </tr>
              ) : (
                metrics.map((item, index) => (
                  <tr key={`${item.id ?? index}`} className="hover:bg-white/[0.03]">
                    <Td>{index + 1}</Td>
                    <Td>
                      <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs font-medium text-white">
                        {item.modo || "desconocido"}
                      </span>
                    </Td>
                    <Td>{formatCompact(item.cantidad_documentos)}</Td>
                    <Td>{formatNumber(item.tiempo_respuesta_segundos)} s</Td>
                    <Td>{item.tiempo_rag_segundos == null ? "—" : `${formatNumber(asNumber(item.tiempo_rag_segundos))} s`}</Td>
                    <Td>{item.tiempo_llm_segundos == null ? "—" : `${formatNumber(asNumber(item.tiempo_llm_segundos))} s`}</Td>
                    <Td>{item.longitud_historial == null ? "—" : item.longitud_historial}</Td>
                    <Td>{item.fallback_usado ? "Sí" : "No"}</Td>
                    <Td>{item.created_at ? new Date(item.created_at).toLocaleString("es-BO") : "—"}</Td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="rounded-[28px] border border-cyan-400/10 bg-[radial-gradient(circle_at_top_left,_rgba(34,211,238,0.12),_transparent_36%),linear-gradient(180deg,_rgba(2,6,23,0.92),_rgba(15,23,42,0.88))] p-6">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-3xl space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full border border-cyan-400/20 bg-cyan-400/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.22em] text-cyan-200">
              Repositorios RAG
            </div>
            <h2 className="text-2xl font-bold text-white">Documentos indexados y rendimiento documental</h2>
            <p className="text-sm leading-6 text-slate-300">
              Esta sección mide los documentos disponibles en el repositorio, los registros de rendimiento asociados y la tendencia entre volumen documental y tiempo de respuesta. No es chat ni expedientes.
            </p>
          </div>

          <Button
            variant="outline"
            onClick={handleRepoRefresh}
            className="border-white/10 bg-white/5 text-white hover:bg-white/10"
          >
            <RefreshCw className={`mr-2 h-4 w-4 ${repoRefreshing ? "animate-spin" : ""}`} />
            Actualizar repositorios
          </Button>
        </div>

        <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <MetricCard label="Documentos indexados" value={repoStats.totalDocs ?? 0} helper="Count total de /repositorios" />
          <MetricCard label="Registros de repositorios" value={repoStats.recordCount ?? 0} helper="Eventos medidos del módulo RAG" />
          <MetricCard label="Tiempo medio de respuesta" value={`${formatNumber(repoStats.avgResponse ?? 0)} s`} helper="Promedio en repositorios" />
          <MetricCard label="Cantidad de documentos por consulta" value={formatCompact(repoStats.avgDocs ?? 0)} helper="Carga promedio por consulta" />
        </div>

        <div className="mt-6 grid gap-4 xl:grid-cols-[1.25fr_0.75fr]">
          <ScatterPlot points={repoPoints} regression={repoRegression} />

          <div className="space-y-4">
            <div className="rounded-3xl border border-white/10 bg-slate-950/70 p-5">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-lg font-semibold text-white">Regresión lineal</h3>
                <Button
                  variant="outline"
                  onClick={handleRepoRefresh}
                  className="border-white/10 bg-white/5 text-white hover:bg-white/10"
                >
                  <RefreshCw className={`mr-2 h-4 w-4 ${repoLoading ? "animate-spin" : ""}`} />
                  Refrescar
                </Button>
              </div>
              <div className="mt-4 space-y-3 text-sm text-slate-300">
                <div className="rounded-2xl border border-white/10 bg-black/20 px-4 py-3">
                  <span className="block text-xs uppercase tracking-[0.18em] text-slate-400">Ecuación</span>
                  <p className="mt-1 font-mono text-base text-white">
                    {repoRegression ? `y = ${formatCompact(repoRegression.m)}x ${repoRegression.b >= 0 ? "+" : "-"} ${formatCompact(Math.abs(repoRegression.b))}` : "Sin regresión disponible"}
                  </p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-black/20 px-4 py-3">
                  <span className="block text-xs uppercase tracking-[0.18em] text-slate-400">R²</span>
                  <p className="mt-1 text-base font-semibold text-white">{repoRegression ? formatNumber(repoRegression.r2, 4) : "0.0000"}</p>
                </div>
              </div>
            </div>

            <div className="rounded-3xl border border-white/10 bg-slate-950/70 p-5">
              <h3 className="text-lg font-semibold text-white">Documento de referencia</h3>
              <div className="mt-4 space-y-3 text-sm text-slate-300">
                <MetaLine label="Titulo" value={selectedRepo?.title || "—"} />
                <MetaLine label="Materia" value={selectedRepo?.materia || "—"} />
                <MetaLine label="Submateria" value={selectedRepo?.submateria || "—"} />
                <MetaLine label="Tema principal" value={selectedRepo?.tema_principal || "—"} />
                <MetaLine label="Estado" value={selectedRepo ? selectedRepo.status : "—"} />
              </div>
              <div className="mt-4">
                <label className="mb-2 block text-xs uppercase tracking-[0.18em] text-slate-400">Seleccionar documento</label>
                <select
                  value={selectedRepoId || ""}
                  onChange={(e) => setSelectedRepoId(e.target.value || null)}
                  className="w-full rounded-2xl border border-white/10 bg-black/30 px-4 py-3 text-sm text-white outline-none"
                >
                  {repoDocs.length === 0 ? (
                    <option value="">Sin documentos</option>
                  ) : (
                    repoDocs.map((doc) => (
                      <option key={doc.document_id} value={doc.document_id}>
                        {doc.title}
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-6 overflow-hidden rounded-3xl border border-white/10 bg-slate-950/70">
          <div className="border-b border-white/10 px-5 py-4">
            <h3 className="text-lg font-semibold text-white">Tabla de métricas de repositorios</h3>
            <p className="text-sm text-slate-400">Conteo, tiempos de respuesta y uso de RAG por consultas del repositorio.</p>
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
                {repoLoading ? (
                  <tr>
                    <td colSpan={9} className="px-5 py-8 text-center text-slate-400">Cargando repositorios...</td>
                  </tr>
                ) : repoMetrics.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-5 py-8 text-center text-slate-400">0 registros de repositorios.</td>
                  </tr>
                ) : (
                  repoMetrics.map((item, index) => (
                    <tr key={item.id} className="hover:bg-white/[0.03]">
                      <Td>{index + 1}</Td>
                      <Td>
                        <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs font-medium text-white">
                          {item.modo || "desconocido"}
                        </span>
                      </Td>
                      <Td>{item.cantidad_documentos ?? 0}</Td>
                      <Td>{formatNumber(item.tiempo_respuesta_segundos ?? 0)} s</Td>
                      <Td>{item.tiempo_rag_segundos == null ? "—" : `${formatNumber(item.tiempo_rag_segundos)} s`}</Td>
                      <Td>{item.tiempo_llm_segundos == null ? "—" : `${formatNumber(item.tiempo_llm_segundos)} s`}</Td>
                      <Td>{item.longitud_historial == null ? "—" : item.longitud_historial}</Td>
                      <Td>{item.fallback_usado ? "Sí" : "No"}</Td>
                      <Td>{item.created_at ? new Date(item.created_at).toLocaleString("es-BO") : "—"}</Td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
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
    <div className="rounded-3xl border border-white/10 bg-slate-950/70 p-5 shadow-[0_20px_60px_rgba(2,6,23,0.2)]">
      <p className="text-xs uppercase tracking-[0.18em] text-slate-400">{label}</p>
      <p className="mt-2 text-2xl font-semibold text-white">{value}</p>
      <p className="mt-2 text-sm text-slate-400">{helper}</p>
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

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <div className="flex items-center gap-3 text-sm text-slate-300">
      <span className="h-3 w-3 rounded-full" style={{ backgroundColor: color }} />
      <span>{label}</span>
    </div>
  );
}

function Th({ children }: { children: ReactNode }) {
  return <th className="px-5 py-3 font-medium">{children}</th>;
}

function Td({ children }: { children: ReactNode }) {
  return <td className="px-5 py-3 text-slate-200">{children}</td>;
}
