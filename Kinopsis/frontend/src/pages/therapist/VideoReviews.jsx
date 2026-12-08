import { useState } from "react";
import { errorMessage } from "../../api/client";
import { exercisesApi, therapistApi } from "../../api/services";
import { useApi } from "../../lib/useApi";
import { extractYouTubeId } from "../../lib/youtube";
import { EmptyState, ErrorState, Field, SkeletonList } from "../../components/ui";
import { VideoSummary, YouTubeEmbed } from "../../components/clinical";

// Patients no longer suggest videos: the physiotherapist adds YouTube videos to the library
// here and shares them with a patient from the patient's Videos tab.
export default function VideoReviews() {
  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>Video library</h1>
          <p>Add YouTube videos here, then share them from a patient&apos;s Videos tab.</p>
        </div>
      </div>
      <Library />
    </main>
  );
}

function Library() {
  const videos = useApi(() => therapistApi.videoLibrary(), []);
  const exercises = useApi(() => exercisesApi.list(), []);
  const [form, setForm] = useState({ url: "", exerciseId: "" });
  const [state, setState] = useState({ busy: false, error: null });
  const [preview, setPreview] = useState(null);
  const id = extractYouTubeId(form.url);
  // Where videos come from: a YouTube search for the chosen exercise opens in a new tab;
  // copy the link of a suitable video and paste it here.
  const exerciseName = (exercises.data || []).find((x) => String(x.id) === form.exerciseId)?.name;
  const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(`${exerciseName || ""} physiotherapy exercise`.trim())}`;

  async function act(fn, reset = false) {
    setState({ busy: true, error: null });
    try {
      await fn();
      if (reset) setForm({ url: "", exerciseId: "" });
      setState({ busy: false, error: null });
      videos.reload();
    } catch (err) {
      setState({ busy: false, error: errorMessage(err) });
    }
  }

  return (
    <div className="stack">
      <form className="card" onSubmit={(e) => { e.preventDefault(); if (id) act(() => therapistApi.addLibraryVideo({ url: form.url.trim(), exerciseId: form.exerciseId ? Number(form.exerciseId) : null }), true); }} noValidate>
        <h2>Add a YouTube video</h2>
        <div className="grid cols-2 row-tight">
          <Field label="Exercise" htmlFor="lib-ex">
            <select id="lib-ex" className="input" value={form.exerciseId} onChange={(e) => setForm({ ...form, exerciseId: e.target.value })}>
              <option value="">Not linked</option>
              {(exercises.data || []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </Field>
          <Field label="YouTube link" htmlFor="lib-url" error={form.url && !id ? "Not a YouTube video link." : null}>
            <input id="lib-url" className={`input ${form.url && !id ? "invalid" : ""}`} placeholder="https://youtu.be/…" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
          </Field>
        </div>
        {state.error && <div className="alert error mb-12">{state.error}</div>}
        <div className="row">
          <a className="btn secondary" href={searchUrl} target="_blank" rel="noopener noreferrer">
            {exerciseName ? `Find “${exerciseName}” videos on YouTube` : "Find videos on YouTube"}
          </a>
          <button type="submit" className="btn" disabled={!id || state.busy}>Add to library</button>
        </div>
      </form>
      <section className="card">
        <h2>Library videos</h2>
        {videos.loading && <SkeletonList />}
        {videos.error && <ErrorState message={videos.error} onRetry={videos.reload} />}
        {videos.data?.length === 0 && <EmptyState title="No library videos yet" />}
        <ul className="list">
          {(videos.data || []).map((v) => (
            <li key={v.id} className="list-item items-start">
              <div className="main">
                <VideoSummary videoId={v.youtubeVideoId} title={v.title} channelName={v.channelName}>
                  {v.addedBy && <div className="sub">Added by {v.addedBy}</div>}
                  <label className="inline-field mt-6">Linked exercise
                    <select className="input" value={v.exerciseId ?? ""} onChange={(e) => act(() => therapistApi.linkLibraryVideo(v.id, e.target.value ? Number(e.target.value) : null))}>
                      <option value="">Not linked</option>
                      {(exercises.data || []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                  </label>
                  {preview === v.id && <div className="mt-8"><YouTubeEmbed videoId={v.youtubeVideoId} title={v.title} /></div>}
                </VideoSummary>
              </div>
              <div className="stack" style={{ gap: 6 }}>
                <button type="button" className="btn secondary sm" onClick={() => setPreview(preview === v.id ? null : v.id)}>{preview === v.id ? "Hide" : "Preview"}</button>
                <button type="button" className="btn ghost sm danger-text" disabled={state.busy}
                  onClick={() => window.confirm("Remove this video from the library? Patients it was shared with will no longer see it.") && act(() => therapistApi.removeLibraryVideo(v.id))}>Remove</button>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
