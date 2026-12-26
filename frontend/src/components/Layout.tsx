import type { ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { useAuth } from "../lib/auth";
import { Avatar, cx } from "./ui";

const customerNav = [
  { to: "/", label: "Jadwal", end: true },
  { to: "/booking-saya", label: "Booking saya", end: false },
];
const adminNav = [
  { to: "/admin", label: "Dashboard", end: true },
  { to: "/", label: "Jadwal", end: true },
  { to: "/admin/booking", label: "Booking", end: false },
  { to: "/admin/lapangan", label: "Lapangan", end: false },
];

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cx("flex items-center gap-2 font-semibold tracking-tight text-slate-900", className)}>
      <span className="grid size-8 place-items-center rounded-lg bg-brand-700 text-white" aria-hidden="true">
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
          <rect x="3" y="5" width="18" height="14" rx="1.5" />
          <path d="M12 5v14M3 9.5h3v5H3M21 9.5h-3v5h3" />
          <circle cx="12" cy="12" r="2" />
        </svg>
      </span>
      SewaLapang
    </span>
  );
}

export default function Layout() {
  const { user, isAdmin, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const nav = isAdmin ? adminNav : user ? customerNav : customerNav.slice(0, 1);

  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-white focus:px-3 focus:py-2 focus:shadow">
        Lewati ke konten
      </a>
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-6 px-4 sm:px-6">
          <Link to={isAdmin ? "/admin" : "/"} aria-label="SewaLapang, beranda">
            <Logo />
          </Link>
          <nav aria-label="Menu utama" className="hidden h-full items-stretch gap-1 md:flex">
            {nav.map((n) => (
              <NavItem key={n.to + n.label} {...n} />
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {isAdmin && <span className="hidden rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 sm:inline">Admin</span>}
            {user ? (
              <>
                <span className="hidden items-center gap-2 text-sm text-slate-700 sm:flex">
                  <Avatar name={user.name} id={user.id} />
                  <span className="max-w-40 truncate">{user.name}</span>
                </span>
                <button
                  onClick={() => {
                    logout();
                    navigate("/");
                  }}
                  className="rounded-lg px-2.5 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                >
                  Keluar
                </button>
              </>
            ) : (
              <>
                <Link to="/masuk" state={{ from: location.pathname + location.search }} className="rounded-lg px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100">
                  Masuk
                </Link>
                <Link to="/daftar" state={{ from: location.pathname + location.search }} className="rounded-lg bg-brand-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-800">
                  Daftar
                </Link>
              </>
            )}
          </div>
        </div>
        {nav.length > 1 && (
          <nav aria-label="Menu utama" className="flex gap-1 overflow-x-auto border-t border-slate-100 px-2 md:hidden">
            {nav.map((n) => (
              <NavItem key={n.to + n.label} {...n} />
            ))}
          </nav>
        )}
      </header>
      <main id="main" className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        <Outlet />
      </main>
    </div>
  );
}

function NavItem({ to, label, end }: { to: string; label: string; end: boolean }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cx(
          "flex items-center border-b-2 px-3 py-3 text-sm font-medium whitespace-nowrap md:py-0",
          isActive ? "border-brand-700 text-brand-800" : "border-transparent text-slate-600 hover:text-slate-900",
        )
      }
    >
      {label}
    </NavLink>
  );
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-600">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}
