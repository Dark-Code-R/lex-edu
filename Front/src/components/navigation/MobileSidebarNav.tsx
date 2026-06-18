import { NavLink } from "react-router-dom";
import { Command, X } from "lucide-react";
import { Button } from "@/components/ui/button";

import { navigationItems, profileItem } from "@/components/navigation/navigationItems";
import "@/styles/sidebar.css";

type MobileSidebarNavProps = {
  open: boolean;
  onClose: () => void;
};

export default function MobileSidebarNav({ open, onClose }: MobileSidebarNavProps) {
  if (!open) return null;

  return (
    <>
      <div
        className="fixed inset-0 z-[90] bg-black/55 lg:hidden"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        className="fixed inset-y-0 left-0 top-16 z-[100] h-[calc(100vh-4rem)] w-[min(18rem,86vw)] border-r bg-background shadow-2xl lg:hidden"
        role="dialog"
        aria-modal="true"
        aria-label="Barra lateral"
      >
        <div className="flex h-full flex-col">
          <div className="sidebar-header flex h-20 items-center justify-between border-b px-4">
            <div className="sidebar-rail-badge" aria-hidden="true">
              <Command className="h-5 w-5" />
            </div>

            <Button
              variant="ghost"
              size="sm"
              className="sidebar-mobile-close"
              onClick={onClose}
              aria-label="Cerrar menu"
              type="button"
            >
              <X className="h-5 w-5" />
            </Button>
          </div>

          <nav className="sidebar-nav flex-1 px-3 py-5">
            {navigationItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.name}
                  to={item.href}
                  title={item.name}
                  className={({ isActive }) =>
                    [
                      "nav-item group text-sm font-medium transition-all duration-200",
                      isActive
                        ? "bg-accent text-accent-foreground is-active"
                        : "text-foreground/80 hover:bg-accent hover:text-accent-foreground",
                    ].join(" ")
                  }
                  onClick={onClose}
                >
                  <Icon className="nav-icon h-5 w-5" />
                  <span className="nav-label">{item.name}</span>
                </NavLink>
              );
            })}
          </nav>

          <div className="sidebar-footer border-t px-3 py-4">
            <NavLink
              to={profileItem.href}
              title={profileItem.name}
              className="nav-quick text-sm font-medium transition-all duration-200"
              onClick={onClose}
            >
              <profileItem.icon className="h-4 w-4" />
              <span className="nav-label">{profileItem.name}</span>
            </NavLink>
          </div>
        </div>
      </aside>
    </>
  );
}
