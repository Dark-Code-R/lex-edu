import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Menu, Moon, Sun, Bell, X, AlertCircle, CheckCircle2, MessageSquare, Clock } from "lucide-react";
import LogoutButton from "@/pages/auth/LogoutButton";
import ReminderAlert from "@/components/ui/reminder-alert";
import { supabase } from "@/lib/supabase";
import anime from "animejs";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import "@/styles/topbar.css";

dayjs.extend(relativeTime);

type TopbarProps = {
  onOpenSidebar: () => void;
};

type Theme = "light" | "dark";

type Alert = {
  id: string;
  reminderId?: string;
  type: "reminder" | "comment" | "case-update" | "client-update" | "system";
  title: string;
  message: string;
  timestamp: string;
  read: boolean;
  icon: "reminder" | "comment" | "case" | "client" | "system";
  link?: string;
  caseId?: string;
  clientId?: string;
};

function initialsFrom(name: string) {
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? "").join("") || "U";
}

function getAlertIcon(type: Alert["icon"]) {
  switch (type) {
    case "reminder":
      return <Clock className="h-4 w-4 text-red-500" />;
    case "comment":
      return <MessageSquare className="h-4 w-4 text-blue-500" />;
    case "case":
      return <CheckCircle2 className="h-4 w-4 text-purple-500" />;
    case "client":
      return <AlertCircle className="h-4 w-4 text-orange-500" />;
    case "system":
      return <Bell className="h-4 w-4 text-green-500" />;
    default:
      return <Bell className="h-4 w-4" />;
  }
}

export default function Topbar({ onOpenSidebar }: TopbarProps) {
  const navigate = useNavigate();
  const [mounted, setMounted] = useState(false);
  const [theme, setTheme] = useState<Theme>("light");
  const [displayName, setDisplayName] = useState("Usuario");
  const [initials, setInitials] = useState("U");
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [showAlerts, setShowAlerts] = useState(false);
  const [uid, setUid] = useState<string | null>(null);
  const [isMobile, setIsMobile] = useState(window.innerWidth < 1024);
  const [floatingAlerts, setFloatingAlerts] = useState<Alert[]>([]);

  const headerRef = useRef<HTMLElement>(null);
  const themeBtnRef = useRef<HTMLButtonElement>(null);
  const avatarRef = useRef<HTMLDivElement>(null);
  const alertsDropdownRef = useRef<HTMLDivElement>(null);
  const bellBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    (async () => {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user) return;

        setUid(user.id);

        let name: string | null = null;
        try {
          const { data: prof } = await supabase
            .from("profiles")
            .select("display_name")
            .eq("id", user.id)
            .single();
          name = prof?.display_name?.toString() ?? null;
        } catch {}

        if (!name) {
          const m = user.user_metadata || {};
          name = m.full_name || m.name || m.display_name || null;
        }

        if (!name && user.email) name = user.email.split("@")[0];

        const finalName = (name || "Usuario").trim();
        setDisplayName(finalName);
        setInitials(initialsFrom(finalName));
      } catch {}
    })();
  }, []);

  useEffect(() => {
    setMounted(true);
    try {
      const saved = localStorage.getItem("theme");
      const next: Theme = saved === "dark" ? "dark" : "light";
      setTheme(next);
      document.documentElement.classList.toggle("dark", next === "dark");
    } catch {}
  }, []);

  useEffect(() => {
    function handleResize() {
      setIsMobile(window.innerWidth < 1024);
    }
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    if (!mounted) return;
    document.documentElement.classList.toggle("dark", theme === "dark");
    try {
      localStorage.setItem("theme", theme);
    } catch {}
  }, [theme, mounted]);

  useEffect(() => {
    if (!headerRef.current) return;
    anime({
      targets: headerRef.current,
      translateY: [-8, 0],
      opacity: [0, 1],
      duration: 260,
      easing: "easeOutQuad",
    });
    if (avatarRef.current) {
      anime({
        targets: avatarRef.current,
        scale: [0.96, 1],
        duration: 220,
        easing: "easeOutBack",
      });
    }
  }, []);

  const buildReminderAlert = (r: any, caseTitle?: string): Alert => ({
    id: `reminder-${r.id}`,
    reminderId: r.id,
    type: "reminder",
    icon: "reminder",
    title: "Nuevo recordatorio",
    message: `${r.title} - ${caseTitle || r.case_title || "Caso sin nombre"}`,
    timestamp: r.reminder_date || r.created_at || new Date().toISOString(),
    read: false,
    link: `/cases/${r.case_id}`,
    caseId: r.case_id,
  });

  useEffect(() => {
    if (!uid) return;
    (async () => {
      try {
        const { data, error } = await supabase
          .from("case_reminders")
          .select("id,title,description,reminder_date,priority,reminder_type,is_completed,case_id, cases!inner(id,title)")
          .eq("user_id", uid)
          .eq("is_completed", false)
          .order("reminder_date", { ascending: true });

        if (error) throw error;

        const mapped = (data || []).map((r: any) => buildReminderAlert(r, r.cases?.title));
        setAlerts(mapped);

        const urgent = (data || []).filter((r: any) => ["urgent", "high"].includes(r.priority));
        setFloatingAlerts((prev) => [
          ...prev,
          ...urgent.map((r: any) => buildReminderAlert(r, r.cases?.title)),
        ]);
      } catch (err) {
        console.error("Error cargando recordatorios:", err);
      }
    })();
  }, [uid]);

  useEffect(() => {
    if (!uid) return;

    const channel = supabase
      .channel(`alerts-${uid}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "case_reminders" },
        async (payload: any) => {
          if (payload.new.user_id === uid) {
            try {
              const { data: caseData } = await supabase
                .from("cases")
                .select("id, title")
                .eq("id", payload.new.case_id)
                .single();

              const newAlert = buildReminderAlert(payload.new, caseData?.title);
              setAlerts((prev) => [newAlert, ...prev].slice(0, 20));

              if (["urgent", "high"].includes(payload.new.priority)) {
                setFloatingAlerts((prev) => [...prev, newAlert]);
              }

              if (bellBtnRef.current?.querySelector("svg")) {
                anime({
                  targets: bellBtnRef.current.querySelector("svg"),
                  rotate: [0, 20, -20, 15, -15, 0],
                  scale: [1, 1.2, 1],
                  duration: 600,
                  easing: "easeInOutQuad",
                });
              }

              const badge = bellBtnRef.current?.querySelector("span");
              if (badge) {
                anime({
                  targets: badge,
                  scale: [1, 1.3, 1],
                  duration: 400,
                  easing: "easeOutElastic(1, .6)",
                });
              }
            } catch (error) {
              console.error("Error al procesar alerta:", error);
            }
          }
        }
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "case_reminders" },
        (payload: any) => {
          if (payload.old.user_id === uid) {
            setAlerts((prev) => prev.filter((a) => a.id !== `reminder-${payload.old.id}`));
            setFloatingAlerts((prev) => prev.filter((a) => a.id !== `reminder-${payload.old.id}`));
          }
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "case_reminders" },
        (payload: any) => {
          if (payload.new.user_id === uid && payload.new.is_completed) {
            setAlerts((prev) =>
              prev.map((a) => (a.id === `reminder-${payload.new.id}` ? { ...a, read: true } : a))
            );
            setFloatingAlerts((prev) => prev.filter((a) => a.id !== `reminder-${payload.new.id}`));
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [uid]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        alertsDropdownRef.current &&
        !alertsDropdownRef.current.contains(e.target as Node) &&
        !bellBtnRef.current?.contains(e.target as Node)
      ) {
        setShowAlerts(false);
      }
    }
    if (showAlerts) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [showAlerts]);

  const handleAlertClick = (alert: Alert) => {
    if (alert.link) {
      navigate(alert.link);
      setShowAlerts(false);
      setAlerts((prev) => prev.map((a) => (a.id === alert.id ? { ...a, read: true } : a)));
    }
  };

  const dismissAlert = (id: string) => {
    setAlerts((prev) => prev.filter((a) => a.id !== id));
  };

  const dismissFloatingAlert = (id: string) => {
    setFloatingAlerts((prev) => prev.filter((a) => a.id !== id));
  };

  const unreadCount = alerts.filter((a) => !a.read).length;

  const toggleTheme = () => {
    setTheme((t) => (t === "dark" ? "light" : "dark"));
    if (themeBtnRef.current) {
      anime({
        targets: themeBtnRef.current.querySelector("svg"),
        rotate: [0, 180],
        scale: [{ value: 0.9, duration: 90 }, { value: 1, duration: 140 }],
        duration: 220,
        easing: "easeOutCubic",
      });
    }
  };

  return (
    <>
      <header ref={headerRef} className="topbar flex h-16 items-center justify-between border-b bg-background/90 px-3 sm:px-6 backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-2 sm:gap-4">
          {isMobile && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="lg:hidden topbar-icon-btn relative z-[110] shrink-0"
              onClick={onOpenSidebar}
              aria-expanded={false}
              aria-controls="mobile-sidebar"
              aria-label="Abrir menu"
              title="Abrir menu"
            >
              <Menu className="h-5 w-5" />
            </Button>
          )}

          <Link to="/dashboard" className="topbar-brand-mark min-w-0" aria-label="Ir al dashboard">
            <span className="topbar-brand-dot" aria-hidden="true"></span>
            <span className="topbar-brand-copy">
              <span className="topbar-brand-title">JURIX</span>
              <span className="topbar-brand-subtitle">legal intelligence</span>
            </span>
          </Link>
        </div>

        <div className="flex min-w-0 items-center gap-2 sm:gap-4">
          {mounted && (
            <Button
              ref={themeBtnRef}
              variant="ghost"
              size="sm"
              onClick={toggleTheme}
              aria-label="Cambiar tema"
              title="Cambiar tema"
              className="topbar-icon-btn"
            >
              {theme === "dark" ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
            </Button>
          )}

          <div className="relative">
            <Button
              ref={bellBtnRef}
              variant="ghost"
              size="sm"
              onClick={() => setShowAlerts(!showAlerts)}
              aria-label="Alertas"
              title="Alertas y notificaciones"
              className="topbar-icon-btn relative"
            >
              <Bell className="h-5 w-5" />
              {unreadCount > 0 && (
                <span className="absolute top-1 right-1 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-white text-xs font-bold">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </Button>

            {showAlerts && (
              <div
                ref={alertsDropdownRef}
                className="absolute right-0 top-12 z-50 max-h-96 w-96 overflow-y-auto rounded-lg border bg-background shadow-lg"
              >
                <div className="sticky top-0 flex items-center justify-between border-b bg-background p-4">
                  <h3 className="font-semibold">Notificaciones ({unreadCount} nuevas)</h3>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowAlerts(false)}
                    className="h-6 w-6 p-0"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>

                {alerts.length === 0 ? (
                  <div className="p-6 text-center text-sm text-muted-foreground">
                    No hay notificaciones por ahora
                  </div>
                ) : (
                  <ul className="space-y-0">
                    {alerts.map((alert) => (
                      <li
                        key={alert.id}
                        className={`cursor-pointer border-b p-4 transition-all ${
                          !alert.read
                            ? "bg-blue-50 hover:bg-blue-100 dark:bg-blue-950 dark:hover:bg-blue-900"
                            : "hover:bg-muted"
                        } flex items-start justify-between gap-3`}
                        onClick={() => handleAlertClick(alert)}
                      >
                        <div className="flex-1">
                          <div className="flex items-center gap-2">
                            {getAlertIcon(alert.icon)}
                            <p className={`text-sm font-semibold ${!alert.read ? "text-foreground" : "text-muted-foreground"}`}>
                              {alert.title}
                            </p>
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">{alert.message}</p>
                          <p className="mt-2 text-xs text-muted-foreground">{dayjs(alert.timestamp).fromNow()}</p>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            dismissAlert(alert.id);
                          }}
                          className="h-6 w-6 flex-shrink-0 p-0"
                        >
                          <X className="h-3 w-3" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className="hidden sm:block">
            <LogoutButton />
          </div>

          <div className="flex min-w-0 items-center gap-2">
            <div
              ref={avatarRef}
              className="grid h-8 w-8 place-items-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-500 text-white shadow-md"
            >
              <span className="text-sm font-medium">{initials}</span>
            </div>
            <span className="hidden max-w-28 truncate text-sm font-medium md:inline lg:max-w-64">
              {displayName}
            </span>
          </div>
        </div>
      </header>

      {floatingAlerts.map((alert) => (
        <ReminderAlert
          key={alert.id}
          id={alert.id}
          title={alert.title}
          message={alert.message}
          priority={alert.type === "reminder" ? "urgent" : "normal"}
          onDismiss={dismissFloatingAlert}
          sound={true}
          caseLink={alert.link}
          reminderId={alert.reminderId}
        />
      ))}
    </>
  );
}
