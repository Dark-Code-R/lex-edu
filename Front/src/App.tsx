import { Routes, Route, Navigate } from "react-router-dom"

import AppLayout from "@/components/layout/AppLayout"
import PrivateShell from "@/components/layout/PrivateShell"
import LoginGuard from "@/pages/auth/LoginGuard"

import Login from "@/pages/auth/Login"

import Assistant from "@/pages/assistant/Assistant"
import Cases from "@/pages/cases/Cases"
import CaseDetail from "@/pages/cases/CaseDetail"
import Dashboard from "@/pages/dashboard/Dashboard"
import Forum from "@/pages/forum/Forum"
import ThreadDetail from "@/pages/forum/ThreadDetail"
import Profile from "@/pages/profile/Profile"
import Repository from "@/pages/repository/Repository"
import Performance from "@/pages/performance/Performance"
import Expedientes from "@/pages/expedientes/Expedientes"

import Clients from "@/pages/clients/Clients"
import NewClient from "@/pages/clients/NewClient"
import ClientDetail from "@/pages/clients/ClientDetail"

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />

      <Route element={<LoginGuard />}>
        <Route element={<PrivateShell />}>
          <Route element={<AppLayout />}>
            <Route index element={<Navigate to="/dashboard" replace />} />

            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/assistant" element={<Assistant />} />

            <Route path="/cases" element={<Cases />} />
            <Route path="/cases/:id" element={<CaseDetail />} />

            <Route path="/repository" element={<Repository />} />
            <Route path="/rendimiento" element={<Performance />} />
            <Route path="/expedientes" element={<Expedientes />} />

            <Route path="/forum" element={<Forum />} />
            <Route path="/forum/:id" element={<ThreadDetail />} />

            <Route path="/clients" element={<Clients />} />
            <Route path="/clients/new" element={<NewClient />} />
            <Route path="/clients/:id" element={<ClientDetail />} />

            <Route path="/profile" element={<Profile />} />
          </Route>
        </Route>
      </Route>

      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  )
}
