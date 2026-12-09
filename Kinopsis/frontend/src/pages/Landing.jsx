import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import Brand from "../components/Brand";
import ThemeToggle from "../components/ThemeToggle";
import "./landing.css";

// Public home page at "/". Signed-in users and the Android app skip it (see App.jsx).
// The product pictures here are live HTML/SVG copies of the real screens, not screenshots,
// so they follow the light/dark theme and stay sharp at every width.

const STEPS = [
  {
    n: "01",
    title: "Assessment first",
    body: "Your physiotherapist assesses your pain, mobility and goals before prescribing anything.",
  },
  {
    n: "02",
    title: "Guided sessions",
    body: "Each exercise has a live rep counter, form checks against your therapist's reference movement and spoken corrections.",
  },
  {
    n: "03",
    title: "Reports to your therapist",
    body: "Reps, accuracy and range of motion reach your physiotherapist, who adjusts targets and exports a PDF report.",
  },
];

const HOME_FACTS = [
  { title: "Video stays on the device", body: "Pose tracking runs in the browser or the app. A recorded video is analysed locally and never uploaded." },
  { title: "Works without signal", body: "A session recorded offline is kept on the device and uploads by itself when the connection returns." },
  { title: "A voice that coaches", body: "Corrections are spoken, so you can keep your eyes off the screen. Voice and speed are adjustable." },
  { title: "Phone, tablet or laptop", body: "Use it on the web or install the Android app. Light and dark themes follow your system setting." },
];

const CASELOAD = [
  { name: "Rania K.", plan: "Shoulder abduction", adherence: 86, flag: null },
  { name: "Omar H.", plan: "Seated knee extension", adherence: 64, flag: "Form dropped" },
  { name: "Lea S.", plan: "Mini squat", adherence: 92, flag: null },
  { name: "Karim D.", plan: "Shoulder abduction", adherence: 41, flag: "2 sessions missed" },
];

// Sample session in the hero. Change these numbers to change the demo; it plays one set, shows
// "Set complete", then starts again from 0.
const DEMO = {
  reps: 10,
  targetDeg: 90, // shoulder height
  restDeg: 20, // arm by the side
  holdSeconds: 2,
  shortReps: [4, 8], // these reps stop below the target and are not counted as correct
  shortDeg: 72,
  restMs: 600,
  moveMs: 900, // raising, and again lowering
  completeMs: 2500, // how long "Set complete" stays up
};
const REP_MS = DEMO.restMs + DEMO.moveMs + DEMO.holdSeconds * 1000 + DEMO.moveMs;
const SET_MS = DEMO.reps * REP_MS + DEMO.completeMs;
const PHASES = ["Rest", "Raise", "Hold", "Lower"];
// Frame shown when animation is off (reduced motion): rep 7, late in the hold.
const STILL_MS = 6 * REP_MS + DEMO.restMs + DEMO.moveMs + DEMO.holdSeconds * 900;

const ease = (x) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2);
const correctUpTo = (n) => n - DEMO.shortReps.filter((r) => r <= n).length;

/** Everything the sample session shows at a moment in time, so figure and numbers agree. */
function demoFrame(ms) {
  const t = ms % SET_MS;
  if (t >= DEMO.reps * REP_MS) {
    const correct = correctUpTo(DEMO.reps);
    return { done: true, angle: DEMO.restDeg, phase: -1, hold: 0, completed: DEMO.reps, correct, short: false,
      message: `Set complete: ${correct} of ${DEMO.reps} reps correct.` };
  }
  const index = Math.floor(t / REP_MS);
  const rep = index + 1;
  const short = DEMO.shortReps.includes(rep);
  const peak = short ? DEMO.shortDeg : DEMO.targetDeg;
  const holdMs = DEMO.holdSeconds * 1000;
  let local = t - index * REP_MS;
  const base = { done: false, completed: index, correct: correctUpTo(index), short };

  if (local < DEMO.restMs) {
    return { ...base, phase: 0, angle: DEMO.restDeg, hold: 0, message: "Arm by your side. Get ready." };
  }
  local -= DEMO.restMs;
  if (local < DEMO.moveMs) {
    const angle = DEMO.restDeg + (peak - DEMO.restDeg) * ease(local / DEMO.moveMs);
    return { ...base, phase: 1, angle, hold: 0, message: "Lift to shoulder height." };
  }
  local -= DEMO.moveMs;
  const correction = "Raise a little higher, to shoulder height.";
  if (local < holdMs) {
    return { ...base, phase: 2, angle: peak, hold: local / 1000, message: short ? correction : "Hold it there." };
  }
  local -= holdMs;
  const angle = peak - (peak - DEMO.restDeg) * ease(Math.min(local / DEMO.moveMs, 1));
  return { ...base, phase: 3, angle, hold: DEMO.holdSeconds, message: short ? correction : "Now lower slowly." };
}

const prefersReducedMotion = () =>
  typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Demo clock in ms. Runs only while the frame is on screen and the tab is visible. */
function useDemoClock() {
  const ref = useRef(null);
  const [ms, setMs] = useState(() => (prefersReducedMotion() ? STILL_MS : 0));

  useEffect(() => {
    if (prefersReducedMotion() || typeof requestAnimationFrame !== "function") return undefined;
    let raf = 0;
    let last = null;
    let elapsed = 0;
    const tick = (now) => {
      // Cap the step so a long pause (hidden tab) resumes where it left off.
      if (last !== null) elapsed += Math.min(now - last, 100);
      last = now;
      setMs(elapsed);
      raf = requestAnimationFrame(tick);
    };
    const start = () => {
      if (raf) return;
      last = null;
      raf = requestAnimationFrame(tick);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
    };
    let observer = null;
    if (typeof IntersectionObserver === "function" && ref.current) {
      observer = new IntersectionObserver(([entry]) => (entry.isIntersecting ? start() : stop()));
      observer.observe(ref.current);
    } else {
      start();
    }
    return () => {
      stop();
      observer?.disconnect();
    };
  }, []);

  return [ms, ref];
}

function SessionFrame() {
  const [ms, ref] = useDemoClock();
  const f = demoFrame(ms);
  const tone = f.done ? "done" : f.short && f.phase >= 2 ? "warn" : "";
  return (
    <figure ref={ref} className="app-frame" aria-label="A live Kinopsis session counting shoulder abduction repetitions">
      <div className="app-frame-bar">
        <span className="dots" aria-hidden="true"><i /><i /><i /></span>
        <span className="app-frame-title">Shoulder abduction · Set 2 of 3</span>
      </div>
      <div className="app-frame-body">
        <div className="mock-stage">
          <svg viewBox="0 0 400 300" className="mock-figure" aria-hidden="true">
            <defs>
              <radialGradient id="lp-floor" cx="50%" cy="100%" r="70%">
                <stop offset="0" stopColor="#1f3b36" />
                <stop offset="1" stopColor="#0b1513" />
              </radialGradient>
            </defs>
            <rect width="400" height="300" fill="url(#lp-floor)" />
            <g className="bones">
              <line x1="200" y1="110" x2="200" y2="185" />
              <line x1="180" y1="118" x2="220" y2="118" />
              <line x1="180" y1="118" x2="168" y2="198" />
              <line x1="200" y1="185" x2="184" y2="262" />
              <line x1="200" y1="185" x2="216" y2="262" />
              {/* Drawn horizontal (90°); rotated down to the current angle. */}
              <g className="arm" style={{ transform: `rotate(${DEMO.targetDeg - f.angle}deg)` }}>
                <line x1="220" y1="118" x2="305" y2="118" />
                <circle cx="262" cy="118" r="4.5" />
                <circle cx="305" cy="118" r="4.5" />
              </g>
            </g>
            <circle cx="200" cy="82" r="18" className="head" />
            <g className="joints">
              <circle cx="180" cy="118" r="4.5" />
              <circle cx="220" cy="118" r="4.5" />
              <circle cx="168" cy="198" r="4.5" />
              <circle cx="200" cy="185" r="4.5" />
              <circle cx="184" cy="262" r="4.5" />
              <circle cx="216" cy="262" r="4.5" />
            </g>
          </svg>
          <div className="mock-hud">
            <span className="hud-chip"><span className="status-dot ok" /> Tracking</span>
            <span className="hud-chip hud-reps">{f.completed} / {DEMO.reps}</span>
          </div>
          <div className={`mock-bubble ${tone}`}>{f.message}</div>
        </div>
        <div className="mock-side">
          <div className="phase-track" aria-hidden="true">
            {PHASES.map((p, i) => <span key={p} className={i === f.phase ? "on" : undefined}>{p}</span>)}
          </div>
          <dl className="mock-metrics">
            <div><dt>Arm angle</dt><dd>{Math.round(f.angle)}°</dd></div>
            <div><dt>Target</dt><dd>{DEMO.targetDeg}°</dd></div>
            <div><dt>Hold</dt><dd>{f.hold.toFixed(1)} s</dd></div>
            <div><dt>Correct reps</dt><dd>{f.completed ? `${f.correct} of ${f.completed}` : "–"}</dd></div>
          </dl>
        </div>
      </div>
    </figure>
  );
}

function CaseloadFrame() {
  return (
    <figure className="app-frame" aria-label="The physiotherapist caseload view in Kinopsis">
      <div className="app-frame-bar">
        <span className="dots" aria-hidden="true"><i /><i /><i /></span>
        <span className="app-frame-title">Patients · this week</span>
      </div>
      <ul className="caseload">
        {CASELOAD.map((p) => (
          <li key={p.name}>
            <span className="avatar" aria-hidden="true">{p.name[0]}</span>
            <span className="who">
              <strong>{p.name}</strong>
              <span>{p.plan}</span>
            </span>
            <span className="adherence">
              <span className="track"><span style={{ width: `${p.adherence}%` }} /></span>
              <span className="pct">{p.adherence}%</span>
            </span>
            {p.flag ? <span className="badge warning">{p.flag}</span> : <span className="badge success">On track</span>}
          </li>
        ))}
      </ul>
    </figure>
  );
}

export default function Landing() {
  // Every section below the hero starts folded away; its nav link (or the hero button) opens it.
  const [open, setOpen] = useState({ how: false, therapists: false, home: false });
  const refs = { how: useRef(null), therapists: useRef(null), home: useRef(null) };
  const howOpen = open.how;

  function openSection(id, e) {
    e?.preventDefault();
    setOpen((o) => ({ ...o, [id]: true }));
    // After the panel is in the layout, bring it into view and move focus to its heading.
    requestAnimationFrame(() => {
      const el = refs[id].current;
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      el?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
      el?.querySelector("h2")?.focus({ preventScroll: true });
    });
  }
  const openHow = (e) => openSection("how", e);

  useEffect(() => {
    const previous = document.title;
    document.title = "Kinopsis: home physiotherapy with live form feedback";
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <div className="landing">
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="lp-nav">
        <div className="wrap lp-nav-inner">
          <Link to="/" className="brand">
            <Brand />
          </Link>
          <nav className="lp-links" aria-label="Sections">
            <a href="#how" onClick={openHow} aria-controls="how-panel" aria-expanded={open.how}>How it works</a>
            <a href="#therapists" onClick={(e) => openSection("therapists", e)} aria-controls="therapists-panel" aria-expanded={open.therapists}>For physiotherapists</a>
            <a href="#home" onClick={(e) => openSection("home", e)} aria-controls="home-panel" aria-expanded={open.home}>At home</a>
          </nav>
          <div className="lp-actions">
            <ThemeToggle />
            <Link to="/login" className="btn lp-nav-cta">Sign in</Link>
          </div>
        </div>
      </header>

      <main id="main">
        <section className="lp-hero" data-enter>
          <div className="wrap lp-split">
            <div className="lp-copy">
              <p className="eyebrow">Rehabilitation app for patients and physiotherapists</p>
              <h1>Physiotherapy exercises at home, with a coach that counts every rep.</h1>
              <p className="lead">
                Kinopsis watches through your camera, counts each repetition and tells you out loud when your form slips.
                Your physiotherapist sees the results and adjusts your program.
              </p>
              <div className="lp-cta">
                <button type="button" className="btn lg secondary lp-how-toggle" aria-expanded={howOpen} aria-controls="how-panel"
                  onClick={() => (howOpen ? setOpen((o) => ({ ...o, how: false })) : openHow())}>
                  {howOpen ? "Hide how it works" : "See how it works"}
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                </button>
              </div>
              <p className="fact">Pose tracking runs on your own device. Camera video is never uploaded.</p>
            </div>
            <SessionFrame />
          </div>
        </section>

        <section id="how" ref={refs.how} className={`lp-collapse ${howOpen ? "open" : ""}`} aria-labelledby="how-title">
          <div id="how-panel" className="lp-collapse-inner" inert={!howOpen}>
          <div className="lp-section">
          <div className="wrap">
            <h2 id="how-title" tabIndex={-1}>How a program runs</h2>
            <p className="lead narrow">Three stages, the same for every patient, with your physiotherapist in charge of each one.</p>
            <ol className="lp-steps">
              {STEPS.map((s) => (
                <li key={s.n} className="lp-card">
                  <span className="step-n">{s.n}</span>
                  <h3>{s.title}</h3>
                  <p>{s.body}</p>
                </li>
              ))}
            </ol>
            <p className="lp-exercises">
              Tracked exercises today: <strong>shoulder abduction</strong>, <strong>seated knee extension</strong> and <strong>mini squat</strong>.
            </p>
          </div>
          </div>
          </div>
        </section>

        <section id="therapists" ref={refs.therapists} className={`lp-collapse ${open.therapists ? "open" : ""}`} aria-labelledby="therapists-title">
          <div id="therapists-panel" className="lp-collapse-inner" inert={!open.therapists}>
          <div className="lp-section lp-band">
          <div className="wrap lp-split reverse">
            <CaseloadFrame />
            <div className="lp-copy">
              <h2 id="therapists-title" tabIndex={-1}>A caseload you can read in a minute</h2>
              <p className="lead">See who exercised, who is slipping and why, then act from the same screen.</p>
              <ul className="lp-ticks">
                <li>Prescribe sets, reps and target angles per patient</li>
                <li>Record your own reference movement for any exercise</li>
                <li>Review videos patients send between visits</li>
                <li>Get notified when a patient's form drops</li>
              </ul>
            </div>
          </div>
          </div>
          </div>
        </section>

        <section id="home" ref={refs.home} className={`lp-collapse ${open.home ? "open" : ""}`} aria-labelledby="home-title">
          <div id="home-panel" className="lp-collapse-inner" inert={!open.home}>
          <div className="lp-section">
          <div className="wrap">
            <h2 id="home-title" tabIndex={-1}>Made for a living room, not a clinic</h2>
            <div className="lp-facts">
              {HOME_FACTS.map((f) => (
                <div key={f.title} className="lp-card">
                  <h3>{f.title}</h3>
                  <p>{f.body}</p>
                </div>
              ))}
            </div>
          </div>
          </div>
          </div>
        </section>

        <section className="lp-close">
          <div className="wrap">
            <p className="close-type">Your program, coached rep by rep.</p>
            <p className="close-note">Already have an account? Use <strong>Sign in</strong> at the top of the page. No account yet? Ask your clinic to set one up for you.</p>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="wrap lp-footer-inner">
          <span className="brand"><Brand /></span>
          <span className="muted small">Kinopsis supports, and does not replace, care from a licensed physiotherapist.</span>
        </div>
      </footer>
    </div>
  );
}
