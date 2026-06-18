// src/main.tsx
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { ThemeProvider } from "@/lib/theme"; // export nombrado
import { Toaster } from "react-hot-toast";
import "./index.css";

/** ErrorBoundary basado en clase — captura errores de render/lifecycle */
class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: any) {
    // TODO: enviar a Sentry/LogRocket si quieres
    console.error("ErrorBoundary:", error, info);
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 16, fontFamily: "ui-sans-serif", color: "tomato" }}>
          <h2 style={{ fontWeight: 600, marginBottom: 8 }}>Se rompió la UI</h2>
          <pre style={{ whiteSpace: "pre-wrap" }}>{this.state.error.message}</pre>
        </div>
      );
    }
    return this.props.children;
  }
}

/** Evita tocar localStorage/DOM antes del primer montaje (tema) */
function SafeThemeProvider({ children }: { children: React.ReactNode }) {
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  return <ThemeProvider>{children}</ThemeProvider>;
}

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("No se encontró el elemento #root");
}

ReactDOM.createRoot(rootEl).render(
  <React.StrictMode>
    <BrowserRouter>
      <SafeThemeProvider>
        <ErrorBoundary>
          <App />
          {/* Toaster global (react-hot-toast) respetando tu theme */}
          <Toaster
            position="bottom-right"
            toastOptions={{
              style: {
                borderRadius: "12px",
                background: "var(--color-card)",
                color: "var(--color-foreground)",
                border: "1px solid color-mix(in oklab, var(--color-border) 80%, transparent)",
              },
              success: {
                iconTheme: {
                  primary: "oklch(0.72 0.14 150)", // verdoso suave
                  secondary: "var(--color-card)",
                },
              },
              error: {
                iconTheme: {
                  primary: "var(--color-destructive)",
                  secondary: "var(--color-card)",
                },
              },
            }}
          />
        </ErrorBoundary>
      </SafeThemeProvider>
    </BrowserRouter>
  </React.StrictMode>
);
