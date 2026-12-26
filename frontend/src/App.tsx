import type { ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";
import Layout from "./components/Layout";
import { PageLoader } from "./components/ui";
import { afterLogin, useAuth } from "./lib/auth";
import { AuthPage } from "./pages/AuthPage";
import BookingDetailPage from "./pages/BookingDetailPage";
import BookingsPage from "./pages/BookingsPage";
import CourtsPage from "./pages/CourtsPage";
import DashboardPage from "./pages/DashboardPage";
import MyBookingsPage from "./pages/MyBookingsPage";
import NotFoundPage from "./pages/NotFoundPage";
import SchedulePage from "./pages/SchedulePage";

/** Signed-in users only; others go to sign in and come back here afterwards. */
function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading, signedOut } = useAuth();
  const location = useLocation();
  if (loading) return <PageLoader />;
  if (!user && signedOut) return <Navigate to="/" replace />;
  if (!user) return <Navigate to="/masuk" replace state={{ from: location.pathname + location.search }} />;
  return children;
}

function AdminOnly({ children }: { children: ReactNode }) {
  const { isAdmin } = useAuth();
  return isAdmin ? children : <Navigate to="/" replace />;
}

/** Sign-in pages: once signed in, continue to where the user was going. */
function GuestOnly({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <PageLoader />;
  if (user) return <Navigate to={afterLogin(user, (location.state as { from?: string } | null)?.from)} replace />;
  return children;
}

export default function App() {
  return (
    <Routes>
      <Route
        path="/masuk"
        element={
          <GuestOnly>
            <AuthPage mode="login" />
          </GuestOnly>
        }
      />
      <Route
        path="/daftar"
        element={
          <GuestOnly>
            <AuthPage mode="register" />
          </GuestOnly>
        }
      />
      <Route element={<Layout />}>
        <Route index element={<SchedulePage />} />
        <Route
          path="booking-saya"
          element={
            <RequireAuth>
              <MyBookingsPage />
            </RequireAuth>
          }
        />
        <Route
          path="booking/:id"
          element={
            <RequireAuth>
              <BookingDetailPage />
            </RequireAuth>
          }
        />
        <Route
          path="admin/*"
          element={
            <RequireAuth>
              <AdminOnly>
                <Routes>
                  <Route index element={<DashboardPage />} />
                  <Route path="booking" element={<BookingsPage />} />
                  <Route path="lapangan" element={<CourtsPage />} />
                  <Route path="*" element={<NotFoundPage />} />
                </Routes>
              </AdminOnly>
            </RequireAuth>
          }
        />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
