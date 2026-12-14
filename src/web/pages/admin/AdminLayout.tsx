/**
 * Admin portal layout (FE-21) — shared chrome for `/admin/*` with section
 * nav. Every child route is already behind `RequireAdmin` (FE-20 router).
 * Role is display-only here: NO role-change control exists anywhere in the
 * admin portal (BE ADR-019 — CLI-only role management).
 */
import { NavLink, Outlet } from "react-router-dom";
import type { JSX } from "react";

const SECTIONS = [
  { to: "/admin/telemetry", label: "Telemetry" },
  { to: "/admin/users", label: "Người dùng" },
  { to: "/admin/feedback", label: "Feedback" },
] as const;

export function AdminLayout(): JSX.Element {
  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <header>
        <h1 className="text-2xl font-semibold text-foreground">Quản trị hệ thống</h1>
        <nav aria-label="Điều hướng quản trị" className="mt-4 flex gap-4 text-sm">
          {SECTIONS.map((section) => (
            <NavLink
              key={section.to}
              to={section.to}
              className={({ isActive }) =>
                `underline-offset-4 ${isActive ? "font-semibold text-foreground underline" : "text-primary underline"}`
              }
            >
              {section.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <Outlet />
    </main>
  );
}
