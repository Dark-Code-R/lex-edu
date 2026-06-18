import { useEffect, useMemo, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useTheme } from "@/lib/theme";
import {
  Mail, Calendar, Award, BookOpen, MessageSquare, Settings,
  Sun, Moon, Monitor, Image as ImageIcon, Save, X
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import anime from "animejs";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import "@/styles/profile.css";            
dayjs.extend(relativeTime);

type Stat = { label: string; value: number; icon: any };
type Achievement = { name: string; description: string; earned: boolean };
type CaseRow = { id: string; title: string; area: string | null; status: string; updated_at: string };
type ThreadPost = { id: string; thread_id: string; created_at: string };
type Conversation = { id: string; title: string; updated_at: string | null };
type AiMsg = { id: string; conversation_id: string; role: string; created_at: string };

async function getUserOrThrow() {
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  if (!data.user) throw new Error("No hay usuario autenticado");
  return data.user;
}

export default function Profile() {
  const { theme, setTheme } = useTheme();
  const [activeTab, setActiveTab] =
    useState<"profile" | "achievements" | "settings">("profile");

  // Perfil
  const [uid, setUid] = useState<string>("");
  const [displayName, setDisplayName] = useState<string>("Usuario");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const initials = useMemo(() => {
    const s = displayName.trim() || "Usuario";
    const parts = s.split(" ");
    return (parts[0]?.[0] || "U") + (parts[1]?.[0] || "");
  }, [displayName]);

  const [memberSince, setMemberSince] = useState<string>("");
  const [email, setEmail] = useState<string>("");

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);

  
  const [stats, setStats] = useState<Stat[]>([
    { label: "Casos Completados", value: 0, icon: Award },
    { label: "Documentos en Repositorio", value: 0, icon: BookOpen },
    { label: "Participaciones en Foro", value: 0, icon: MessageSquare },
    { label: "Días Consecutivos", value: 0, icon: Calendar },
  ]);

 
  const [achievements, setAchievements] = useState<Achievement[]>([]);


  const [lastCase, setLastCase] = useState<CaseRow | null>(null);
  const [lastPost, setLastPost] = useState<ThreadPost | null>(null);
  const [lastConv, setLastConv] = useState<Conversation | null>(null);
  const [lastUserMsg, setLastUserMsg] = useState<AiMsg | null>(null);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);

 
  useEffect(() => {
    anime({
      targets: ".profile-fade",
      opacity: [0, 1],
      translateY: [8, 0],
      duration: 450,
      easing: "easeOutQuad",
      delay: anime.stagger(60),
    });
  }, []);

 
  useEffect(() => {
    anime({
      targets: ".stat-value",
      innerHTML: (el: Element) => [0, Number((el as HTMLElement).dataset.value || 0)],
      round: 1,
      duration: 900,
      easing: "easeOutCubic",
    });
    anime({
      targets: ".stat-card",
      opacity: [0, 1],
      translateY: [6, 0],
      duration: 320,
      easing: "easeOutQuad",
      delay: anime.stagger(70),
    });
  }, [stats]);

  
  useEffect(() => {
    anime({
      targets: ".ach-card[data-earned='true']",
      scale: [0.96, 1],
      opacity: [0, 1],
      duration: 350,
      easing: "easeOutBack",
      delay: anime.stagger(60),
    });
  }, [achievements]);

 
  useEffect(() => {
    (async () => {
      try {
        const user = await getUserOrThrow();
        setUid(user.id);
        setEmail(user.email || "");
        setMemberSince(dayjs(user.created_at).format("MMM YYYY"));

      
        const { data: prof } = await supabase
          .from("profiles")
          .select("display_name, avatar_url")
          .eq("id", user.id)
          .maybeSingle();

        const nameFromProfile = prof?.display_name?.trim();
        const metaName = (user.user_metadata as any)?.full_name as string | undefined;
        const fallback = user.email?.split("@")[0];

        const name = (nameFromProfile || metaName || fallback || "Usuario").trim();
        setDisplayName(name);
        setAvatarUrl(prof?.avatar_url || null);

        
        const [
          casesCompletedRes,
          postsCountRes,
          docsCountRes,
          lastCaseRes,
          lastPostRes,
          conversationsRes,
        ] = await Promise.all([
          supabase.from("cases").select("id", { count: "exact", head: true })
            .eq("owner_id", user.id).eq("status", "completed"),
          supabase.from("forum_posts").select("id", { count: "exact", head: true })
            .eq("author_id", user.id),
          supabase.from("repository_documents").select("id", { count: "exact", head: true }),
          supabase.from("cases").select("id,title,area,status,updated_at")
            .eq("owner_id", user.id).order("updated_at", { ascending: false }).limit(1).maybeSingle(),
          supabase.from("forum_posts").select("id,thread_id,created_at")
            .eq("author_id", user.id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
          supabase.from("ai_conversations").select("id,title,updated_at")
            .eq("user_id", user.id).order("updated_at", { ascending: false }).limit(1),
        ]);

        const casesCompleted = casesCompletedRes.count ?? 0;
        const postsCount = postsCountRes.count ?? 0;
        const docsCount = docsCountRes.count ?? 0;

        setLastCase((lastCaseRes.data as any) ?? null);
        setLastPost((lastPostRes.data as any) ?? null);
        const conv = (conversationsRes.data as Conversation[] | null)?.[0] ?? null;
        setLastConv(conv);

        if (conv) {
          const { data: myMsg } = await supabase
            .from("ai_messages")
            .select("id,conversation_id,role,created_at")
            .eq("conversation_id", conv.id)
            .eq("role", "user")
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          setLastUserMsg(myMsg);
        }

        
        const since = dayjs().subtract(30, "day").toISOString();
        const [posts30, convIdsRes, casesUpd] = await Promise.all([
          supabase.from("forum_posts").select("created_at").eq("author_id", user.id).gte("created_at", since),
          supabase.from("ai_conversations").select("id").eq("user_id", user.id),
          supabase.from("cases").select("updated_at").eq("owner_id", user.id).gte("updated_at", since),
        ]);
        const convIds = (convIdsRes.data || []).map((r: any) => r.id);
        const msgs30 = convIds.length
          ? await supabase.from("ai_messages")
              .select("created_at")
              .in("conversation_id", convIds)
              .eq("role", "user")
              .gte("created_at", since)
          : { data: [] as any[] };

        const days = new Set<string>();
        (posts30.data || []).forEach((p: any) => days.add(dayjs(p.created_at).format("YYYY-MM-DD")));
        (msgs30.data || []).forEach((m: any) => days.add(dayjs(m.created_at).format("YYYY-MM-DD")));
        (casesUpd.data || []).forEach((c: any) => days.add(dayjs(c.updated_at).format("YYYY-MM-DD")));

        let streak = 0;
        for (let i = 0; i < 60; i++) {
          const d = dayjs().subtract(i, "day").format("YYYY-MM-DD");
          if (days.has(d)) streak += 1; else break;
        }

        setStats([
          { label: "Casos Completados", value: casesCompleted, icon: Award },
          { label: "Documentos en Repositorio", value: docsCount, icon: BookOpen },
          { label: "Participaciones en Foro", value: postsCount, icon: MessageSquare },
          { label: "Días Consecutivos", value: streak, icon: Calendar },
        ]);

        
        const { count: civilDone } = await supabase
          .from("cases")
          .select("id", { count: "exact", head: true })
          .eq("owner_id", user.id)
          .eq("status", "completed")
          .eq("area", "civil");

        setAchievements([
          { name: "Primer Caso", description: "Completaste tu primer caso de simulación", earned: casesCompleted >= 1 },
          { name: "Estudiante Dedicado", description: "7 días consecutivos de actividad", earned: streak >= 7 },
          { name: "Participativo", description: "10 participaciones en el foro", earned: postsCount >= 10 },
          { name: "Experto Civil", description: "Completa 20 casos de derecho civil", earned: (civilDone ?? 0) >= 20 },
          { name: "Mentor", description: "Ayuda a 5 estudiantes en el foro", earned: postsCount >= 5 },
        ]);
      } catch (e: any) {
        setErrorMsg(e.message || "Error cargando perfil");
      }
    })();
  }, []);

  
  async function saveProfile() {
    if (!uid) return;
    try {
      setSaving(true);
      const payload: any = { id: uid, display_name: displayName };
      if (avatarUrl !== null) payload.avatar_url = avatarUrl;
      const { error } = await supabase.from("profiles").upsert(payload, { onConflict: "id" });
      if (error) throw error;
      setEditing(false);
      
      anime({
        targets: ".profile-header-card",
        boxShadow: [
          "0 0 0 rgba(34,197,94,0)",
          "0 0 0 8px rgba(34,197,94,0.15)",
          "0 0 0 rgba(34,197,94,0)"
        ],
        duration: 650,
        easing: "easeOutQuad"
      });
    } catch (e: any) {
      setErrorMsg(e.message || "No se pudo guardar el perfil");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="profile-fade">
        <h1 className="text-3xl font-bold text-foreground">Mi Perfil</h1>
        <p className="text-muted-foreground mt-2">Gestiona tu información personal y preferencias</p>
      </div>

      
      <Card className="p-6 profile-fade profile-header-card">
        <div className="flex items-center gap-6">
          <div className="avatar-glow w-20 h-20 bg-primary rounded-full flex items-center justify-center overflow-hidden">
            {avatarUrl ? (
              <img src={avatarUrl} alt="avatar" className="w-full h-full object-cover" />
            ) : (
              <span className="text-2xl font-bold text-primary-foreground">{initials.toUpperCase()}</span>
            )}
          </div>
          <div className="flex-1">
            <h2 className="text-2xl font-bold text-foreground">{displayName}</h2>
            <p className="text-muted-foreground">Estudiante de Derecho</p>
            <div className="flex flex-wrap items-center gap-4 mt-2 text-sm text-muted-foreground">
              <div className="flex items-center"><Mail className="h-4 w-4 mr-1" />{email}</div>
              <div className="flex items-center"><Calendar className="h-4 w-4 mr-1" />Miembro desde {memberSince}</div>
            </div>
          </div>

          {!editing ? (
            <Button variant="outline" onClick={() => setEditing(true)}>
              <Settings className="h-4 w-4 mr-2" />
              Editar Perfil
            </Button>
          ) : (
            <div className="flex gap-2">
              <Button onClick={saveProfile} disabled={saving}>
                <Save className="h-4 w-4 mr-2" />
                {saving ? "Guardando…" : "Guardar"}
              </Button>
              <Button variant="outline" onClick={() => setEditing(false)}>
                <X className="h-4 w-4 mr-2" />
                Cancelar
              </Button>
            </div>
          )}
        </div>

        {editing && (
          <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-sm text-muted-foreground">Nombre para mostrar</label>
              <input
                className="w-full mt-1 rounded-md border bg-background px-3 py-2 text-sm"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Tu nombre"
              />
            </div>
            <div>
              <label className="text-sm text-muted-foreground">Avatar URL</label>
              <div className="flex gap-2 mt-1">
                <input
                  className="flex-1 rounded-md border bg-background px-3 py-2 text-sm"
                  value={avatarUrl ?? ""}
                  onChange={(e) => setAvatarUrl(e.target.value || null)}
                  placeholder="https://…"
                />
                <Button variant="outline" type="button" onClick={() => alert("Sube a Supabase Storage y pega la URL pública.")}>
                  <ImageIcon className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>
        )}
      </Card>

      
      <div className="flex gap-1 bg-muted p-1 rounded-lg w-fit profile-fade profile-tabs">
        {[
          { id: "profile", label: "Estadísticas" },
          { id: "achievements", label: "Logros" },
          { id: "settings", label: "Configuración" },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setActiveTab(t.id as any)}
            className={`px-4 py-2 rounded-md text-sm font-medium tab-btn ${
              activeTab === t.id ? "is-active" : ""
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      
      {activeTab === "profile" && (
        <div className="space-y-6 profile-fade">
        
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            {stats.map((s) => (
              <Card key={s.label} className="p-6 stat-card">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-muted-foreground">{s.label}</p>
                    <p
                      className="text-2xl font-bold text-foreground stat-value"
                      data-value={s.value}
                    >
                      0
                    </p>
                  </div>
                  <s.icon className="h-8 w-8 text-muted-foreground" />
                </div>
              </Card>
            ))}
          </div>

          
          <Card className="p-6 profile-fade">
            <h3 className="text-lg font-semibold text-foreground mb-4">Actividad Reciente</h3>
            <div className="space-y-4">
              {lastCase ? (
                <div className="flex items-center gap-3 p-3 bg-muted rounded-lg act-item">
                  <Award className="h-5 w-5 text-green-500" />
                  <div>
                    <p className="text-sm font-medium text-foreground">Caso actualizado</p>
                    <p className="text-xs text-muted-foreground">
                      {lastCase.title} — {dayjs(lastCase.updated_at).fromNow()}
                    </p>
                  </div>
                </div>
              ) : null}

              {lastPost ? (
                <div className="flex items-center gap-3 p-3 bg-muted rounded-lg act-item">
                  <MessageSquare className="h-5 w-5 text-blue-500" />
                  <div>
                    <p className="text-sm font-medium text-foreground">Participación en foro</p>
                    <p className="text-xs text-muted-foreground">
                      Respondiste en un hilo — {dayjs(lastPost.created_at).fromNow()}
                    </p>
                  </div>
                </div>
              ) : null}

              {lastConv && lastUserMsg ? (
                <div className="flex items-center gap-3 p-3 bg-muted rounded-lg act-item">
                  <BookOpen className="h-5 w-5 text-purple-500" />
                  <div>
                    <p className="text-sm font-medium text-foreground">Conversación con la IA</p>
                    <p className="text-xs text-muted-foreground">
                      {lastConv.title} — {dayjs(lastUserMsg.created_at).fromNow()}
                    </p>
                  </div>
                </div>
              ) : null}

              {!lastCase && !lastPost && !(lastConv && lastUserMsg) && (
                <div className="text-sm text-muted-foreground">Aún no hay actividad registrada.</div>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* Tab: Logros */}
      {activeTab === "achievements" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 profile-fade">
          {achievements.map((a) => (
            <Card
              key={a.name}
              className={`p-6 ach-card ${a.earned ? "border-green-200 dark:border-green-800" : ""}`}
              data-earned={a.earned ? "true" : "false"}
            >
              <div className="flex items-start gap-4">
                <div className={`p-3 rounded-full ${a.earned ? "bg-green-100 dark:bg-green-900" : "bg-muted"}`}>
                  <Award className={`h-6 w-6 ${a.earned ? "text-green-600 dark:text-green-400" : "text-muted-foreground"}`} />
                </div>
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-2">
                    <h3 className="font-semibold text-foreground">{a.name}</h3>
                    {a.earned && (
                      <Badge className="bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200">Obtenido</Badge>
                    )}
                  </div>
                  <p className="text-sm text-muted-foreground">{a.description}</p>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Tab: Configuración */}
      {activeTab === "settings" && (
        <div className="space-y-6 profile-fade">
          <Card className="p-6">
            <h3 className="text-lg font-semibold text-foreground mb-4">Apariencia</h3>
            <div className="space-y-4">
              <div>
                <label className="text-sm font-medium text-foreground mb-3 block">Tema de la aplicación</label>
                <div className="flex gap-2">
                  <Button variant={theme === "light" ? "default" : "outline"} size="sm" onClick={() => setTheme("light")}>
                    <Sun className="h-4 w-4 mr-2" /> Claro
                  </Button>
                  <Button variant={theme === "dark" ? "default" : "outline"} size="sm" onClick={() => setTheme("dark")}>
                    <Moon className="h-4 w-4 mr-2" /> Oscuro
                  </Button>
                  <Button variant={theme === "system" ? "default" : "outline"} size="sm" onClick={() => setTheme("system")}>
                    <Monitor className="h-4 w-4 mr-2" /> Sistema
                  </Button>
                </div>
              </div>
            </div>
          </Card>

          <Card className="p-6">
            <h3 className="text-lg font-semibold text-foreground mb-4">Notificaciones</h3>
            <div className="space-y-4">
              {[
                { key: "notify_cases", title: "Nuevos casos disponibles", desc: "Recibe notificaciones cuando haya nuevos casos" },
                { key: "notify_forum", title: "Respuestas en el foro", desc: "Notificaciones de respuestas a tus hilos" },
                { key: "notify_study", title: "Recordatorios de estudio", desc: "Recordatorios diarios para mantenerte activo" },
              ].map((n) => (
                <div key={n.key} className="flex items-center justify-between">
                  <div>
                    <p className="font-medium text-foreground">{n.title}</p>
                    <p className="text-sm text-muted-foreground">{n.desc}</p>
                  </div>
                  <input
                    type="checkbox"
                    defaultChecked={n.key !== "notify_study"}
                    className="rounded"
                    onChange={(e) => localStorage.setItem(n.key, e.target.checked ? "1" : "0")}
                  />
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {errorMsg && <div className="text-sm text-destructive">{errorMsg}</div>}
    </div>
  );
}
