import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { motion } from "motion/react";
import {
  BookOpen,
  MessageSquare,
  Scale,
  Users,
  Bell,
  ArrowRight,
  AlertCircle,
  Clock,
  CheckCircle2,
  Circle,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { searchDocuments, type LegalDocument } from "@/lib/lexedu";
import anime from "animejs";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import "@/styles/dashboard.css";

dayjs.extend(relativeTime);

type NotificationType = "foro" | "asistente" | "repositorio" | "caso";

type NotificationItem = {
  id: string;
  type: NotificationType;
  title: string;
  when: string;
  to: string;
};

type Doc = {
  id: string;
  title: string;
  area?: string | null;
  added_at?: string | null;
};
type TaskFeed = {
  id: string;
  case_id?: string | null;
  title?: string | null;
  name?: string | null;
  status?: string | null;
  created_at?: string | null;
};
type CaseInfo = {
  id: string;
  title: string;
  area: string | null;
  status: string;
  updated_at: string;
};
type Conversation = { id: string; title: string; updated_at: string | null };
type Reminder = {
  id: string;
  title: string;
  description: string | null;
  reminder_date: string;
  priority: string;
  reminder_type: string;
  is_completed: boolean;
  case_id: string;
  case_title?: string;
};

async function getUidOrThrow() {
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  if (!data.user) throw new Error("No hay usuario autenticado");
  return data.user;
}

export default function Dashboard() {
  const [name, setName] = useState("Usuario");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [recentDocs, setRecentDocs] = useState<Doc[]>([]);
  const [recentThreads, setRecentThreads] = useState<TaskFeed[]>([]);
  const [resumeCase, setResumeCase] = useState<CaseInfo | null>(null);
  const [lastConv, setLastConv] = useState<Conversation | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [upcomingReminders, setUpcomingReminders] = useState<Reminder[]>([]);
  const [uid, setUid] = useState<string | null>(null);

  const notifListRef = useRef<HTMLUListElement | null>(null);

  useEffect(() => {
    anime({
      targets: ".dash-fade",
      opacity: [0, 1],
      translateY: [8, 0],
      duration: 450,
      easing: "easeOutQuad",
      delay: anime.stagger(60),
    });
  }, []);

  const popLastNotif = () => {
    requestAnimationFrame(() => {
      const items = notifListRef.current?.querySelectorAll(".notif-item");
      const el = items?.[0];
      if (!el) return;
      anime({
        targets: el,
        scale: [0.95, 1],
        opacity: [0, 1],
        duration: 300,
        easing: "easeOutBack",
      });
    });
  };

  useEffect(() => {
    (async () => {
      try {
        setLoading(true);

        const user = await getUidOrThrow();
        setUid(user.id);

        let visibleName: string | null = null;
        try {
          const { data: prof } = await supabase
            .from("profiles")
            .select("display_name")
            .eq("id", user.id)
            .single();
          visibleName = prof?.display_name?.toString() ?? null;
        } catch {}

        if (!visibleName) {
          const meta = (user.user_metadata as any) || {};
          visibleName = meta.full_name || meta.name || meta.display_name || null;
        }

        if (!visibleName && user.email) {
          visibleName = user.email.split("@")[0];
        }

        setName((visibleName || "Usuario").trim());

        const [docsResult, threadsRes, convRes, caseRes, remindersRes] =
          await Promise.all([
            searchDocuments("", "Todos", "Todos"),
            supabase
              .from("case_tasks")
              .select("*")
              .order("created_at", { ascending: false })
              .limit(5),
            supabase
              .from("ai_conversations")
              .select("id,title,updated_at")
              .eq("user_id", user.id)
              .order("updated_at", { ascending: false })
              .limit(1)
              .maybeSingle(),
            supabase
              .from("cases")
              .select("id,title,area,status,updated_at")
              .eq("responsible_id", user.id)
              .in("status", ["ABIERTO", "EN_PROCESO"])
              .order("updated_at", { ascending: false })
              .limit(1)
              .maybeSingle(),
            supabase
              .from("case_reminders")
              .select(
                "id,title,description,reminder_date,priority,reminder_type,is_completed,case_id, cases!inner(id,title)"
              )
              .eq("user_id", user.id)
              .eq("is_completed", false)
              .order("reminder_date", { ascending: true }),
          ]);

        setRecentDocs(
          (docsResult.slice(0, 5) || []).map((doc: LegalDocument) => ({
            id: doc.id,
            title: doc.title,
            area: doc.type,
            added_at: doc.created_at,
          }))
        );
        setRecentThreads((threadsRes.data || []) as TaskFeed[]);
        setLastConv(convRes.data || null);
        setResumeCase(caseRes.data || null);

        const processedReminders = (remindersRes.data || []).map((r: any) => ({
          id: r.id,
          title: r.title,
          description: r.description,
          reminder_date: r.reminder_date,
          priority: r.priority,
          reminder_type: r.reminder_type,
          is_completed: r.is_completed,
          case_id: r.case_id,
          case_title: r.cases?.title || "Sin caso",
        }));

        setUpcomingReminders(processedReminders);

        // Procesar las notificaciones
        const notif: NotificationItem[] = [];
        // (Lógica para las notificaciones, no cambia)
        setNotifications(notif.slice(0, 6));
      } catch (err: any) {
        setError(err.message || "Error al cargar el panel");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!uid) return;

    const channel = supabase
      .channel("dashboard-realtime")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "case_events" },
        async (payload: any) => {
          const { data: cs } = await supabase
            .from("cases")
            .select("id,title")
            .eq("id", payload.new.case_id)
            .maybeSingle();
          if (!cs) return;

          const item: NotificationItem = {
            id: `case-event-${payload.new.id}`,
            type: "foro",
            title: `Nueva actividad en colaboración: ${cs.title}`,
            when: payload.new.created_at as string,
            to: "/forum",
          };
          setNotifications((prev) => [item, ...prev].slice(0, 6));
          popLastNotif();
        }
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "ai_messages" },
        async (payload: any) => {
          const { data: conv } = await supabase
            .from("ai_conversations")
            .select("id,title,user_id")
            .eq("id", payload.new.conversation_id)
            .maybeSingle();
          if (!conv || conv.user_id !== uid) return;

          const item: NotificationItem = {
            id: `ai-msg-${payload.new.id}`,
            type: "asistente",
            title: `Nueva respuesta en: ${conv.title}`,
            when: payload.new.created_at as string,
            to: `/assistant?cid=${conv.id}`,
          };
          setNotifications((prev) => [item, ...prev].slice(0, 6));
          popLastNotif();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [uid]);

  const quickActions = [
    resumeCase
      ? {
          title: "Continuar caso",
          description: `Caso: ${resumeCase.title}`,
          to: `/cases/${resumeCase.id}`,
          icon: Scale,
          color: "bg-blue-500",
        }
      : {
          title: "Registrar nuevo caso",
          description: "Crea un expediente para un cliente",
          to: "/cases/new",
          icon: Scale,
          color: "bg-blue-500",
        },
    {
      title: "Buscar en Repositorio",
      description: "Explora documentos legales",
      to: "/repository",
      icon: BookOpen,
      color: "bg-green-500",
    },
    {
      title: "Ir al Asistente",
      description: lastConv
        ? `Reanudar: ${lastConv.title}`
        : "Consulta con IA jurídica",
      to: lastConv ? `/assistant?cid=${lastConv.id}` : "/assistant",
      icon: MessageSquare,
      color: "bg-purple-500",
    },
    {
      title: "Abrir colaboración",
      description: "Seguimiento interno de tareas por caso",
      to: "/forum",
      icon: Users,
      color: "bg-orange-500",
    },
  ];

  if (loading)
    return <div className="text-muted-foreground p-6">Cargando tu panel…</div>;
  if (error)
    return (
      <div className="text-destructive p-6">Ocurrió un error: {error}</div>
    );

  const primarySuggestion = resumeCase
    ? {
        label: "Reanudar tu caso en gestión de clientes",
        to: `/cases/${resumeCase.id}`,
      }
    : lastConv
    ? {
        label: "Seguir tu conversación con la IA",
        to: `/assistant?cid=${lastConv.id}`,
      }
    : notifications.length
    ? {
        label: `Ver ${notifications.length} notificaciones`,
        to: notifications[0].to,
      }
    : recentDocs[0]
    ? { label: `Leer: ${recentDocs[0].title}`, to: "/repository" }
    : { label: "Explorar el repositorio", to: "/repository" };

  const spotlightStats = [
    {
      label: "Casos activos",
      value: resumeCase ? "01" : "00",
      helper: resumeCase ? resumeCase.title : "Sin caso en curso",
    },
    {
      label: "Recordatorios",
      value: String(upcomingReminders.length).padStart(2, "0"),
      helper: upcomingReminders.length ? "Pendientes de seguimiento" : "Todo al dia",
    },
    {
      label: "Conversaciones IA",
      value: lastConv ? "01" : "00",
      helper: lastConv ? lastConv.title : "Sin chat reciente",
    },
  ];

  return (
    <div className="dashboard-shell space-y-8">
      <motion.section
        className="dashboard-hero dash-fade"
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.42, ease: "easeOut" }}
      >
        <div className="dashboard-hero-copy">
          <span className="dashboard-eyebrow">Centro de control legal</span>
          <h1 className="dashboard-title">Hola, <span>{name}</span>. Todo tu flujo en una sola vista.</h1>
          <p className="dashboard-subtitle">
            Gestiona casos, conversaciones, repositorio y colaboración interna con una interfaz mas clara y profesional.
          </p>
          <div className="dashboard-hero-actions">
            <Link to={primarySuggestion.to}>
              <Button className="dashboard-primary-action">Ir a lo importante</Button>
            </Link>
            <Link to="/assistant">
              <Button variant="outline" className="dashboard-secondary-action">Abrir asistente</Button>
            </Link>
          </div>
        </div>
        <div className="dashboard-hero-stats">
          {spotlightStats.map((stat) => (
            <div key={stat.label} className="dashboard-stat-card">
              <span className="dashboard-stat-label">{stat.label}</span>
              <strong className="dashboard-stat-value">{stat.value}</strong>
              <span className="dashboard-stat-helper">{stat.helper}</span>
            </div>
          ))}
        </div>
      </motion.section>
      {/* Recordatorios Próximos - Alert Urgente */}
      {upcomingReminders.length > 0 && (
        <Card className="p-6 dash-fade dashboard-card dashboard-reminders border-orange-300 bg-orange-50 dark:bg-orange-950">
          <div className="flex items-center gap-2 mb-4">
            <AlertCircle className="h-5 w-5 text-orange-600 dark:text-orange-400" />
            <h3 className="text-lg font-semibold text-orange-900 dark:text-orange-100">
              Recordatorios Próximos
            </h3>
          </div>
          <ul className="space-y-3">
            {upcomingReminders.slice(0, 5).map((r) => {
              const daysUntil = dayjs(r.reminder_date).diff(dayjs(), "day");
              const isOverdue = daysUntil < 0;
              const isPriority =
                r.priority === "urgent" ||
                r.priority === "high" ||
                daysUntil <= 1 ||
                isOverdue;

              return (
                <li
                  key={r.id}
                  className={`p-3 rounded-lg border ${
                    isOverdue
                      ? "bg-red-100 dark:bg-red-900 border-red-500"
                      : isPriority
                      ? "bg-red-100 dark:bg-red-900 border-red-400"
                      : "bg-white dark:bg-gray-800 border-orange-200"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1">
                      <p
                        className={`font-semibold text-sm ${
                          isPriority
                            ? "text-red-900 dark:text-red-100"
                            : "text-orange-900 dark:text-orange-100"
                        }`}
                      >
                        {r.title}
                      </p>
                      {r.description && (
                        <p className="text-xs text-gray-600 dark:text-gray-400 mt-1">
                          {r.description}
                        </p>
                      )}
                      <p className="text-xs mt-1 flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {dayjs(r.reminder_date).format("DD MMM, HH:mm")}
                        {isOverdue ? (
                          <span className="text-red-600 dark:text-red-400 font-bold">
                            • VENCIDO
                          </span>
                        ) : daysUntil === 0 ? (
                          <span className="text-red-600 dark:text-red-400 font-bold">
                            • HOY
                          </span>
                        ) : daysUntil === 1 ? (
                          <span className="text-orange-600 dark:text-orange-400 font-bold">
                            • MAÑANA
                          </span>
                        ) : daysUntil > 1 && daysUntil <= 3 ? (
                          <span className="text-orange-600">
                            • En {daysUntil} días
                          </span>
                        ) : null}
                      </p>
                    </div>
                    <Link to={`/cases/${r.case_id}`}>
                      <Button
                        size="sm"
                        variant={isPriority ? "destructive" : "outline"}
                      >
                        Ver caso
                      </Button>
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
          {upcomingReminders.length > 5 && (
            <p className="text-xs text-orange-700 dark:text-orange-300 mt-3">
              +{upcomingReminders.length - 5} recordatorios más pendientes
            </p>
          )}
        </Card>
      )}

      {/* Notificaciones */}
      <Card className="p-6 dash-fade dashboard-card">
        <div className="flex items-center gap-2 mb-4">
          <Bell className="h-5 w-5" />
          <h3 className="text-lg font-semibold text-foreground">
            Notificaciones
          </h3>
        </div>
        {notifications.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Sin novedades por ahora.
          </p>
        ) : (
          <ul ref={notifListRef} className="space-y-3">
            {notifications.map((n) => (
              <li
                key={n.id}
                className="notif-item flex items-center justify-between text-sm opacity-100"
              >
                <div className="flex items-center gap-2">
                  <span className="inline-block h-2 w-2 rounded-full bg-primary"></span>
                  <span className="text-foreground">{n.title}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-muted-foreground">
                    {dayjs(n.when).fromNow()}
                  </span>
                  <Link to={n.to}>
                    <Button size="sm" variant="ghost">
                      Abrir
                    </Button>
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Guía rápida + sugerencias */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Guía rápida */}
        <Card className="p-6 guide-card dashboard-card">
          <h3 className="text-lg font-semibold text-foreground mb-2">
            Guía rápida de JURIX
          </h3>
          <p className="text-sm text-muted-foreground mb-4">
            Aquí tienes lo esencial:
            <strong> Asistente</strong> para dudas jurídicas,
            <strong> Repositorio</strong> con leyes y jurisprudencia,
            <strong> Gestión de casos y clientes</strong> para tus expedientes y
            <strong> Colaboración</strong> para seguimiento interno del bufete.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link to="/assistant">
              <Button>Abrir Asistente</Button>
            </Link>
            <Link to="/repository">
              <Button variant="secondary">Ver Repositorio</Button>
            </Link>
            <Link to={resumeCase ? `/cases/${resumeCase.id}` : "/cases"}>
              <Button variant="outline">Casos y clientes</Button>
            </Link>
            <Link to="/forum">
              <Button variant="ghost">Ir a Colaboración</Button>
            </Link>
          </div>
        </Card>

        <Card className="p-6 suggest-card dashboard-card">
          <h3 className="text-lg font-semibold text-foreground mb-2">
            Sugerencias para hoy
          </h3>
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-muted-foreground">
              {primarySuggestion.label}
            </p>
            <Link to={primarySuggestion.to}>
              <Button className="group">
                Ir ahora
                <ArrowRight className="ml-2 h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </Button>
            </Link>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {quickActions.map((a) => (
              <Link key={a.title} to={a.to}>
                <Button variant="outline" size="sm">
                  {a.title}
                </Button>
              </Link>
            ))}
          </div>
        </Card>
      </div>

      {notifications.length > 1000 && <Card className="p-6 dashboard-card dashboard-checklist">
        <h3 className="text-lg font-semibold text-foreground mb-4">
          Checklist de inicio
        </h3>
        <ul className="space-y-3">
          <li className="check-item flex items-center justify-between text-sm">
            <div className="flex items-center gap-2">
              {name !== "Usuario" ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : (
                <Circle className="h-4 w-4" />
              )}
              <span>Completar tu perfil</span>
            </div>
            <Link to="/profile">
              <Button size="sm" variant="ghost">
                Abrir perfil
              </Button>
            </Link>
          </li>

          <li className="check-item flex items-center justify-between text-sm">
            <div className="flex items-center gap-2">
              {lastConv ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : (
                <Circle className="h-4 w-4" />
              )}
              <span>Hablar con el asistente jurídico</span>
            </div>
            <Link
              to={lastConv ? `/assistant?cid=${lastConv.id}` : "/assistant"}
            >
              <Button size="sm" variant="ghost">
                Ir al asistente
              </Button>
            </Link>
          </li>

          <li className="check-item flex items-center justify-between text-sm">
            <div className="flex items-center gap-2">
              {resumeCase ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : (
                <Circle className="h-4 w-4" />
              )}
              <span>Registrar o revisar un caso</span>
            </div>
            <Link to={resumeCase ? `/cases/${resumeCase.id}` : "/cases"}>
              <Button size="sm" variant="ghost">
                Gestión de casos y clientes
              </Button>
            </Link>
          </li>

          <li className="check-item flex items-center justify-between text-sm">
            <div className="flex items-center gap-2">
              {recentDocs.length ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : (
                <Circle className="h-4 w-4" />
              )}
              <span>Leer un documento del repositorio</span>
            </div>
            <Link to="/repository">
              <Button size="sm" variant="ghost">
                Abrir repositorio
              </Button>
            </Link>
          </li>
        </ul>
      </Card>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-6 dash-fade dashboard-card">
          <h3 className="text-lg font-semibold text-foreground mb-4">
            Nuevos en Repositorio
          </h3>
          <ul className="space-y-3">
            {recentDocs.map((d) => (
              <li key={d.id} className="flex justify-between text-sm">
                <span className="text-foreground">{d.title}</span>
                <span className="text-muted-foreground">
                  {d.added_at ? dayjs(d.added_at).fromNow() : ""}
                </span>
              </li>
            ))}
            {!recentDocs.length && (
              <li className="text-sm text-muted-foreground">
                Aún no hay documentos recientes.
              </li>
            )}
          </ul>
          <Link to="/repository">
            <Button variant="ghost" className="mt-4">
              Ver todo
            </Button>
          </Link>
        </Card>

        <Card className="p-6 dash-fade dashboard-card">
          <h3 className="text-lg font-semibold text-foreground mb-4">
            Actividad de Colaboración
          </h3>
          <ul className="space-y-3">
            {recentThreads.map((t) => (
              <li key={t.id} className="flex justify-between text-sm">
                <span className="text-foreground">{t.title || t.name || "Tarea de seguimiento"}</span>
                <span className="text-muted-foreground">
                  {t.created_at ? dayjs(t.created_at).fromNow() : "Sin fecha"}
                </span>
              </li>
            ))}
            {!recentThreads.length && (
              <li className="text-sm text-muted-foreground">
                Sin actividad reciente.
              </li>
            )}
          </ul>
          <Link to="/forum">
            <Button variant="ghost" className="mt-4">
              Ir a colaboración
            </Button>
          </Link>
        </Card>
      </div>
    </div>
  );
}



