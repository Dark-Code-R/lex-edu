import {
  BookOpen,
  BarChart3,
  FileScan,
  LayoutDashboard,
  MessageSquare,
  Scale,
  User,
  Users,
} from "lucide-react";

export const navigationItems = [
  { name: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
  { name: "Asistente", href: "/assistant", icon: MessageSquare },
  { name: "Repositorio", href: "/repository", icon: BookOpen },
  { name: "Rendimiento", href: "/rendimiento", icon: BarChart3 },
  { name: "Expedientes", href: "/expedientes", icon: FileScan },
  { name: "Casos", href: "/cases", icon: Scale },
  { name: "Clientes", href: "/clients", icon: Users },
  { name: "Colaboración", href: "/forum", icon: Users },
];

export const profileItem = {
  name: "Perfil",
  href: "/profile",
  icon: User,
};
