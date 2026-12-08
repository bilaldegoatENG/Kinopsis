import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { exercisesApi } from "../api/services";
import { useApi } from "../lib/useApi";
import { EmptyState, ErrorState, SkeletonCards } from "../components/ui";
import ExerciseCard from "../components/ExerciseCard";
import { useAuth } from "../context/AuthContext";

export default function Exercises() {
  const exercises = useApi(() => exercisesApi.list(), []);
  const assignments = useApi(() => exercisesApi.myAssignments(), []);
  const [query, setQuery] = useState("");
  const { user } = useAuth();
  const isTherapist = user?.role === "THERAPIST" || user?.role === "ADMIN";

  const assignmentByExercise = useMemo(() => {
    const m = new Map();
    for (const a of assignments.data || []) if (!m.has(a.exercise.id)) m.set(a.exercise.id, a);
    return m;
  }, [assignments.data]);

  // Patients see only exercises their physiotherapist prescribed; staff see the whole library.
  const visible = isTherapist ? exercises.data || [] : (exercises.data || []).filter((e) => assignmentByExercise.has(e.id));
  const filtered = visible.filter((e) =>
    `${e.name} ${e.bodyRegion ?? ""} ${e.description ?? ""}`.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>{isTherapist ? "Exercise library" : "My exercises"}</h1>
          <p>{isTherapist ? "Exercises marked “Camera coach” are analysed live through your camera." : "The exercises your physiotherapist prescribed for you."}</p>
        </div>
        <div className="row">
          <input className="input" style={{ maxWidth: 280 }} type="search" placeholder="Search exercises" aria-label="Search exercises" value={query} onChange={(e) => setQuery(e.target.value)} />
          {isTherapist && <Link className="btn" to="/therapist/exercises/new">New exercise from video</Link>}
        </div>
      </div>
      {exercises.loading && <SkeletonCards label="Loading exercises…" />}
      {exercises.error && <ErrorState message={exercises.error} onRetry={exercises.reload} />}
      {exercises.data && (isTherapist || assignments.data) && filtered.length === 0 && (
        <div className="card">
          <EmptyState title={query ? "No matching exercises" : isTherapist ? "No exercises available" : "No exercises yet"}>{query ? "Try a different search." : isTherapist ? "Add an exercise to the library." : "Your physiotherapist has not prescribed any exercises yet."}</EmptyState>
        </div>
      )}
      <div className="grid cols-2">
        {filtered.map((e) => (
          <ExerciseCard key={e.id} exercise={e} assignment={assignmentByExercise.get(e.id)} />
        ))}
      </div>
    </main>
  );
}
