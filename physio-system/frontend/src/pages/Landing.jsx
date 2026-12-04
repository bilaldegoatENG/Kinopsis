import { useEffect } from "react";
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

function SessionFrame() {
  return (
    <figure className="app-frame" aria-label="A live Kinopsis session counting shoulder abduction repetitions">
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
              <g className="arm">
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
            <span className="hud-chip hud-reps">7 / 10</span>
          </div>
          <div className="mock-bubble">Lift to shoulder height, then lower slowly.</div>
        </div>
        <div className="mock-side">
          <div className="phase-track" aria-hidden="true">
            <span>Rest</span><span>Raise</span><span className="on">Hold</span><span>Lower</span>
          </div>
          <dl className="mock-metrics">
            <div><dt>Arm angle</dt><dd>88°</dd></div>
            <div><dt>Target</dt><dd>90°</dd></div>
            <div><dt>Hold</dt><dd>2.0 s</dd></div>
            <div><dt>Correct reps</dt><dd>6 of 7</dd></div>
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
            <a href="#how">How it works</a>
            <a href="#therapists">For physiotherapists</a>
            <a href="#home">At home</a>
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
                <Link to="/login" className="btn lg">Sign in</Link>
                <a href="#how" className="btn lg secondary">See how it works</a>
              </div>
              <p className="fact">Pose tracking runs on your own device. Camera video is never uploaded.</p>
            </div>
            <SessionFrame />
          </div>
        </section>

        <section id="how" className="lp-section">
          <div className="wrap">
            <h2>How a program runs</h2>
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
        </section>

        <section id="therapists" className="lp-section lp-band">
          <div className="wrap lp-split reverse">
            <CaseloadFrame />
            <div className="lp-copy">
              <h2>A caseload you can read in a minute</h2>
              <p className="lead">See who exercised, who is slipping and why, then act from the same screen.</p>
              <ul className="lp-ticks">
                <li>Prescribe sets, reps and target angles per patient</li>
                <li>Record your own reference movement for any exercise</li>
                <li>Review videos patients send between visits</li>
                <li>Get notified when a patient's form drops</li>
              </ul>
            </div>
          </div>
        </section>

        <section id="home" className="lp-section">
          <div className="wrap">
            <h2>Made for a living room, not a clinic</h2>
            <div className="lp-facts">
              {HOME_FACTS.map((f) => (
                <div key={f.title} className="lp-card">
                  <h3>{f.title}</h3>
                  <p>{f.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="lp-close">
          <div className="wrap">
            <p className="close-type">Your program, coached rep by rep.</p>
            <div className="lp-cta center-cta">
              <Link to="/login" className="btn lg">Sign in</Link>
            </div>
            <p className="close-note">No account yet? Ask your clinic to set one up for you.</p>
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
