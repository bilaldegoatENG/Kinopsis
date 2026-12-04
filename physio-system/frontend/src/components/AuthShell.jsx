import { Link } from "react-router-dom";
import Brand from "./Brand";
import ThemeToggle from "./ThemeToggle";

const POINTS = [
  "Live rep counting and spoken form corrections",
  "Programs set and adjusted by your physiotherapist",
  "Camera video analysed on your device, never uploaded",
];

/** Two-column frame shared by the sign-in and registration pages: product story left, form right. */
export default function AuthShell({ title, subtitle, children, footer }) {
  return (
    <div className="auth-shell">
      <aside className="auth-aside" aria-hidden="true">
        <Link to="/" className="brand on-dark" tabIndex={-1}>
          <Brand />
        </Link>
        <div>
          <p className="auth-aside-title">Rehabilitation that keeps going between visits.</p>
          <ul className="auth-points">
            {POINTS.map((p) => <li key={p}>{p}</li>)}
          </ul>
        </div>
        <p className="auth-aside-foot">Supports, and does not replace, care from a licensed physiotherapist.</p>
      </aside>
      <main className="auth-main">
        <ThemeToggle className="auth-theme-toggle" />
        <div className="auth-card">
          <Link to="/" className="brand auth-brand">
            <Brand />
          </Link>
          <h1>{title}</h1>
          {subtitle && <p className="sub">{subtitle}</p>}
          {children}
          {footer}
        </div>
      </main>
    </div>
  );
}
