import { patientApi } from "../../api/services";
import { useApi } from "../../lib/useApi";
import { EmptyState, ErrorState, SkeletonCards } from "../../components/ui";
import { YouTubeEmbed } from "../../components/clinical";

// Read-only: patients watch videos their physiotherapist shared. Adding videos is staff-only.
export default function MyVideos() {
  const library = useApi(() => patientApi.videos(), []);

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>Videos</h1>
          <p>Videos your physiotherapist shared with you.</p>
        </div>
      </div>
      <div className="stack">
        <section className="card" aria-labelledby="approved-h">
          <h2 id="approved-h">From your physiotherapist</h2>
          {library.loading && <SkeletonCards />}
          {library.error && <ErrorState message={library.error} onRetry={library.reload} />}
          {library.data && library.data.resources.length + library.data.programDemonstrations.length === 0 && (
            <EmptyState icon="🎬" title="No videos yet">Your physiotherapist will share videos here when they are useful for your program.</EmptyState>
          )}
          <div className="video-grid">
            {(library.data?.resources || []).map((r) => (
              <article key={r.id} className="stack" style={{ gap: 8 }}>
                <YouTubeEmbed videoId={r.video.youtubeVideoId} title={r.video.title} />
                <div><strong>{r.video.title || "YouTube video"}</strong>{r.video.exerciseName && <span className="badge ml-6">{r.video.exerciseName}</span>}</div>
                {r.instructions && <p className="small m-0"><strong>From your physiotherapist:</strong> {r.instructions}</p>}
              </article>
            ))}
            {(library.data?.programDemonstrations || []).map((v) => (
              <article key={`demo-${v.id}`} className="stack" style={{ gap: 8 }}>
                <YouTubeEmbed videoId={v.youtubeVideoId} title={v.title} />
                <div><strong>{v.title || "YouTube video"}</strong> <span className="badge primary">Demo: {v.exerciseName}</span></div>
              </article>
            ))}
          </div>
        </section>

      </div>
    </main>
  );
}

