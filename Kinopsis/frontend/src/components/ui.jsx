// Small presentational building blocks shared by every page.

// ---------- skeleton loading: grey shimmering shapes of the content that is on its way ----------

/** One shimmering block. Decorative: the surrounding group announces "Loading…" once. */
export function Skeleton({ width = "100%", height = 14, radius, className = "", style }) {
  return <span className={`skeleton sk ${className}`} aria-hidden="true" style={{ width, height, borderRadius: radius, ...style }} />;
}

function SkeletonGroup({ label, className = "", children }) {
  return (
    <div className={`sk-group ${className}`} role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

const WIDTHS = ["62%", "48%", "71%", "55%", "66%", "44%"];

/** Lines of text (a paragraph or a short form). */
export function SkeletonLines({ lines = 3, label = "Loading…" }) {
  return (
    <SkeletonGroup label={label} className="sk-lines">
      {Array.from({ length: lines }, (_, i) => <Skeleton key={i} width={i === lines - 1 ? "58%" : "100%"} />)}
    </SkeletonGroup>
  );
}

/** Rows like .list-item: a title, a sub line and a badge on the right. */
export function SkeletonList({ rows = 4, label = "Loading…" }) {
  return (
    <SkeletonGroup label={label}>
      <ul className="list">
        {Array.from({ length: rows }, (_, i) => (
          <li key={i} className="list-item sk-row">
            <div className="main">
              <Skeleton width={WIDTHS[i % WIDTHS.length]} height={15} />
              <Skeleton width="38%" height={11} />
            </div>
            <Skeleton width={46} height={22} radius={999} />
          </li>
        ))}
      </ul>
    </SkeletonGroup>
  );
}

/** Exercise / video cards: a picture area and two lines. */
export function SkeletonCards({ count = 4, label = "Loading…" }) {
  return (
    <SkeletonGroup label={label} className="grid cols-2">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="card sk-card">
          <Skeleton height={120} radius={10} />
          <Skeleton width={WIDTHS[i % WIDTHS.length]} height={16} />
          <Skeleton width="85%" height={11} />
          <Skeleton width={110} height={34} radius={10} />
        </div>
      ))}
    </SkeletonGroup>
  );
}

/** A row of stat tiles. */
export function SkeletonStats({ count = 4, label = "Loading…" }) {
  return (
    <SkeletonGroup label={label} className="grid cols-4">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="card stat">
          <Skeleton width="55%" height={11} />
          <Skeleton className="sk-stat-value" width="40%" height={30} />
          <Skeleton width="70%" height={11} />
        </div>
      ))}
    </SkeletonGroup>
  );
}

/** A chart area. */
export function SkeletonChart({ height = 180, label = "Loading…" }) {
  return (
    <SkeletonGroup label={label}>
      <Skeleton height={height} radius={10} />
    </SkeletonGroup>
  );
}

/** A whole page while its first data loads: heading, stat tiles and a list. */
export function SkeletonPage({ label = "Loading…" }) {
  return (
    <SkeletonGroup label={label} className="stack">
      <div className="sk-head">
        <Skeleton width={220} height={28} />
        <Skeleton width={280} height={13} />
      </div>
      <div className="grid cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="card stat">
            <Skeleton width="55%" height={11} />
            <Skeleton className="sk-stat-value" width="40%" height={30} />
          </div>
        ))}
      </div>
      <div className="card">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="sk-row sk-row-plain">
            <Skeleton width={WIDTHS[i]} height={15} />
            <Skeleton width="35%" height={11} />
          </div>
        ))}
      </div>
    </SkeletonGroup>
  );
}

export function Spinner({ label = "Loading…" }) {
  return (
    <div className="loading-block" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function ErrorState({ message, onRetry }) {
  return (
    <div className="alert error" role="alert">
      <div className="row">
        <span className="spacer">{message}</span>
        {onRetry && (
          <button type="button" className="btn sm secondary" onClick={onRetry}>
            Try again
          </button>
        )}
      </div>
    </div>
  );
}

export function EmptyState({ icon = "○", title, children }) {
  return (
    <div className="empty">
      <div className="icon" aria-hidden="true">{icon}</div>
      {title && <h3>{title}</h3>}
      {children && <div className="small">{children}</div>}
    </div>
  );
}

export function StatTile({ label, value, hint, loading = false }) {
  return (
    <div className="card stat" aria-busy={loading || undefined}>
      <span className="label">{label}</span>
      {loading ? (
        <>
          <Skeleton className="sk-stat-value" width="45%" height={30} />
          <Skeleton width="70%" height={12} />
        </>
      ) : (
        <>
          <span className="value">{value ?? "—"}</span>
          {hint && <span className="hint">{hint}</span>}
        </>
      )}
    </div>
  );
}

export function Field({ label, error, help, children, htmlFor }) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {help && !error && <span className="help">{help}</span>}
      {error && <span className="error" role="alert">{error}</span>}
    </div>
  );
}

const STATUS_BADGE = {
  COMPLETED: "success",
  IN_PROGRESS: "primary",
  ABORTED: "warning",
};

export function StatusBadge({ status }) {
  const label = { COMPLETED: "Completed", IN_PROGRESS: "In progress", ABORTED: "Interrupted" }[status] || status;
  return <span className={`badge ${STATUS_BADGE[status] || ""}`}>{label}</span>;
}

export function AccuracyBadge({ value }) {
  if (value == null || value === "") return <span className="badge">—</span>;
  const n = Number(value);
  const tone = n >= 80 ? "success" : n >= 50 ? "warning" : "danger";
  return <span className={`badge ${tone}`} title="Average form score per repetition">{Math.round(n)}% form</span>;
}
