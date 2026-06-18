import { useEffect, useRef } from "react";
import { NavLink } from "react-router-dom";
import { Command } from "lucide-react";
import anime from "animejs";

import { navigationItems, profileItem } from "@/components/navigation/navigationItems";
import "@/styles/sidebar.css";

export default function SidebarNav() {
  const navRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const items = navRef.current?.querySelectorAll(".nav-item, .nav-quick");
    if (!items || !items.length) return;

    anime({
      targets: items,
      translateX: [-8, 0],
      opacity: [0, 1],
      delay: anime.stagger(34),
      duration: 220,
      easing: "easeOutQuad",
    });

    if (headerRef.current) {
      anime({
        targets: headerRef.current,
        scale: [0.98, 1],
        duration: 220,
        easing: "easeOutBack",
      });
    }
  }, []);

  return (
    <aside
      className="sidebar sidebar-rail hidden lg:flex lg:relative lg:inset-auto lg:z-auto border-r transform transition-all duration-300 ease-out lg:w-[72px] lg:translate-x-0"
      role="navigation"
      aria-label="Barra lateral"
    >
      <div className="flex h-full flex-col">
        <div
          ref={headerRef}
          className="sidebar-header flex h-20 items-center justify-center border-b px-4"
        >
          <div className="sidebar-rail-badge" aria-hidden="true">
            <Command className="h-5 w-5" />
          </div>
        </div>

        <div ref={navRef} className="flex min-h-0 flex-1 flex-col">
          <nav className="sidebar-nav flex-1 py-5">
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
                >
                  <Icon className="nav-icon h-5 w-5" />
                  <span className="nav-label">{item.name}</span>
                </NavLink>
              );
            })}
          </nav>

          <div className="sidebar-footer border-t py-4">
            <NavLink
              to={profileItem.href}
              title={profileItem.name}
              className="nav-quick text-sm font-medium transition-all duration-200"
            >
              <profileItem.icon className="h-4 w-4" />
              <span className="nav-label">{profileItem.name}</span>
            </NavLink>
          </div>
        </div>
      </div>
    </aside>
  );
}
