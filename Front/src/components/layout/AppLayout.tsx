import { useEffect, useState } from "react"
import { Outlet, useLocation } from "react-router-dom"
import SidebarNav from "@/components/navigation/SidebarNav"
import MobileSidebarNav from "@/components/navigation/MobileSidebarNav"
import Topbar from "@/components/navigation/Topbar"

export default function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const location = useLocation()

  useEffect(() => {
    setSidebarOpen(false)
  }, [location.pathname])

  return (
    <div className="flex h-screen flex-col bg-background">
      <Topbar onOpenSidebar={() => setSidebarOpen(true)} />
      <MobileSidebarNav
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />

      <div className="flex flex-1 min-w-0 overflow-hidden">
        <SidebarNav />

        <main className="min-w-0 flex-1 overflow-auto p-3 sm:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
