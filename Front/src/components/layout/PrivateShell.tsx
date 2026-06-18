// src/components/layout/PrivateShell.tsx
import { Outlet } from "react-router-dom"

export default function PrivateShell() {
  return (
    <div className="min-h-screen">
      {/* Aquí puedes montar providers, toasts, etc. */}
      <Outlet />
    </div>
  )
}
