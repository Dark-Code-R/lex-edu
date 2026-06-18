import { useEffect, useState } from "react";
import { Outlet, Navigate, useLocation } from "react-router-dom";
import { supabase } from "@/lib/supabase";

export default function LoginGuard() {
  const [loading, setLoading] = useState(true);
  const [authed, setAuthed] = useState<boolean | null>(null);
  const location = useLocation();

  useEffect(() => {
    let mounted = true;

    // 1) Chequeo inicial
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setAuthed(!!data.session);
      setLoading(false);
    });

    // 2) Escuchar cambios de sesión
    const { data: sub } = supabase.auth.onAuthStateChange((_evt, session) => {
      setAuthed(!!session);
    });

    return () => {
      mounted = false;
      sub?.subscription?.unsubscribe();
    };
  }, []);

  if (loading || authed === null) {
    return (
      <div className="min-h-screen grid place-items-center text-sm text-gray-500">
        Verificando sesión…
      </div>
    );
  }

  if (!authed) {
    // guarda adónde quería ir
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  // Usuario autenticado → renderiza las rutas hijas
  return <Outlet />;
}
