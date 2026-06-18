import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import Spline from "@splinetool/react-spline";
import anime from "animejs";
import { supabase } from "@/lib/supabase";
import { signInWithGoogle } from "@/lib/auth";
import "@/styles/login.css";

export default function Login() {
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const splineWrapRef = useRef<HTMLDivElement | null>(null);

 
  useEffect(() => {
    let mounted = true;

    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      if (data.session) navigate("/dashboard", { replace: true });
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_evt, session) => {
      if (session) navigate("/dashboard", { replace: true });
    });

    return () => {
      mounted = false;
      sub?.subscription?.unsubscribe();
    };
  }, [navigate]);

  // Micro-animaciones con anime.js
  useEffect(() => {
    const mqReduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (mqReduce.matches) return;

    anime({
      targets: ".login-card",
      translateY: [{ value: -4, duration: 1200 }, { value: 0, duration: 1200 }],
      scale: [1, 1.01],
      easing: "easeInOutSine",
      direction: "alternate",
      loop: true,
    });

    anime({
      targets: ".btn-google",
      boxShadow: [
        "0 0 0 rgba(0,0,0,0)",
        "0 8px 28px rgba(255, 140, 0, .28)",
      ],
      duration: 1600,
      easing: "easeInOutSine",
      direction: "alternate",
      loop: true,
      delay: 300,
    });
  }, []);

  // Forward de eventos del mouse hacia el canvas de Spline aunque esté cubierto
  useEffect(() => {
    const wrap = splineWrapRef.current;
    if (!wrap) return;

    // dejamos que la capa NO capture clicks, pero sí vamos a reenviar el movimiento
    // localizamos el canvas interno de Spline cuando cargue
    let splineCanvas: HTMLCanvasElement | null = null;
    const findCanvas = () => {
      splineCanvas = wrap.querySelector("canvas");
    };
    // intenta encontrarlo un par de veces (por si aún no montó)
    const t1 = setTimeout(findCanvas, 300);
    const t2 = setTimeout(findCanvas, 1200);

    let raf = 0;
    const onMove = (e: PointerEvent | MouseEvent) => {
      if (!splineCanvas) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        // reenviamos el evento a Spline
        const evt = new PointerEvent("pointermove", {
          clientX: (e as PointerEvent).clientX ?? (e as MouseEvent).clientX,
          clientY: (e as PointerEvent).clientY ?? (e as MouseEvent).clientY,
          bubbles: true,
          composed: true,
          pointerId: 1,
          pointerType: "mouse",
        });
        splineCanvas.dispatchEvent(evt);
      });
    };

    // Escuchamos a nivel ventana para que funcione sobre la tarjeta también
    window.addEventListener("pointermove", onMove, { passive: true });

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      window.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(raf);
    };
  }, []);

  async function handleGoogle() {
    setLoading(true);
    try {
      await signInWithGoogle();
    } catch (e) {
      alert((e as Error).message);
      setLoading(false);
    }
  }

  return (
    <div className="login-wrap">
      {/* Capa Spline (visualmente al fondo, pero con eventos reenviados) */}
      <div className="spline-bg" ref={splineWrapRef} aria-hidden>
        <Spline scene="https://prod.spline.design/3fU0RJQfF-rCT0Tk/scene.splinecode" />
      </div>

      {/* Gradientes y viñeteado para contraste */}
      <div className="backdrop" />

      <main className="login-card" role="dialog" aria-label="Ingreso a LexEdu">
        <header className="brand">
          <div className="logo-dot" aria-hidden />
          <div>
            <h1>LexEdu</h1>
            <p>Plataforma de Educación Jurídica</p>
          </div>
        </header>

        <button
          onClick={handleGoogle}
          disabled={loading}
          className="btn-google"
        >
          {loading ? "Conectando…" : "Continuar con Google"}
        </button>

        <footer className="footnote">
          Al continuar aceptas nuestras <a href="#">Condiciones</a> y{" "}
          <a href="#">Privacidad</a>.
        </footer>
      </main>
    </div>
  );
}
