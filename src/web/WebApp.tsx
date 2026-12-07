import { BrowserRouter, Route, Routes } from "react-router-dom";

/**
 * Web Management Portal route skeleton (FE-01 scaffold, Spec v2 §A).
 * Route structure only — page contents are FE-38:
 *   `/`  Trang chủ (= Help Center)          `/login` / `/register` / `/forgot-password`
 *   `/me/*` Trang cá nhân — 7 sub-pages     `/admin` Admin (role-gated)
 */
const ME_SUBPAGES = [
  "profile",
  "library",
  "highlights",
  "quiz-progress",
  "settings",
  "permissions",
  "support-profile",
] as const;

function Placeholder({ title }: { title: string }) {
  return (
    <main style={{ fontFamily: "system-ui, sans-serif", padding: 24, color: "#1e1b4b" }}>
      <h1 style={{ fontSize: 20 }}>{title}</h1>
      <p style={{ fontSize: 13, color: "#475569" }}>
        Scaffold OK — FE-01 web pipeline active. Route content lands in FE-38.
      </p>
    </main>
  );
}

export function WebApp() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Placeholder title="ReadHead — Trang chủ (Help Center)" />} />
        <Route path="/login" element={<Placeholder title="Đăng nhập" />} />
        <Route path="/register" element={<Placeholder title="Đăng ký" />} />
        <Route
          path="/forgot-password"
          element={<Placeholder title="Quên mật khẩu" />}
        />
        <Route path="/reset-password" element={<Placeholder title="Đặt lại mật khẩu" />} />
        <Route path="/admin" element={<Placeholder title="ReadHead — Admin" />} />
        <Route path="/me" element={<Placeholder title="Trang cá nhân" />}>
          {ME_SUBPAGES.map((sub) => (
            <Route key={sub} path={sub} element={<Placeholder title={`/me/${sub}`} />} />
          ))}
        </Route>
        <Route path="*" element={<Placeholder title="404 — Không tìm thấy trang" />} />
      </Routes>
    </BrowserRouter>
  );
}
