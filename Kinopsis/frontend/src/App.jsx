import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useEffect } from "react";
import { Capacitor } from "@capacitor/core";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ThemeProvider } from "./context/ThemeContext";
import Layout from "./components/Layout";
import { Spinner } from "./components/ui";
import Landing from "./pages/Landing";
import Login from "./pages/Login";
import ForgotPassword from "./pages/ForgotPassword";
import ChangePasswordRequired from "./pages/ChangePasswordRequired";
import Dashboard from "./pages/Dashboard";
import Exercises from "./pages/Exercises";
import ExerciseDetail from "./pages/ExerciseDetail";
import LiveSession from "./pages/LiveSession";
import History from "./pages/History";
import Report from "./pages/Report";
import Progress from "./pages/Progress";
import Profile from "./pages/Profile";
import MyReport from "./pages/MyReport";
import Patients from "./pages/therapist/Patients";
import PatientDetail from "./pages/therapist/PatientDetail";
import PatientReportPage from "./pages/therapist/PatientReportPage";
import ReferenceBuilder from "./pages/therapist/ReferenceBuilder";
import TherapistDashboard from "./pages/therapist/TherapistDashboard";
import AssessmentReview from "./pages/therapist/AssessmentReview";
import VideoReviews from "./pages/therapist/VideoReviews";
import ExerciseLibrary from "./pages/therapist/ExerciseLibrary";
import LogPerformance from "./pages/patient/LogPerformance";
import MyVideos from "./pages/patient/MyVideos";
import Notifications from "./pages/Notifications";
import AdminDashboard from "./pages/admin/AdminDashboard";
import Users from "./pages/admin/Users";
import Assignments from "./pages/admin/Assignments";
import Activity from "./pages/admin/Activity";
import TouchKeyboard from "./components/TouchKeyboard";
import { isKioskMode } from "./lib/kioskMode";

const STAFF_ROLES = ["THERAPIST", "ADMIN"];
const PATIENT_ONLY = ["PATIENT"];
const ADMIN_ONLY = ["ADMIN"];

function RequireAuth({ children, roles }) {
  const { user, status } = useAuth();
  const location = useLocation();
  if (status === "restoring") return <Spinner label="Signing you in…" />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  // A temporary password must be replaced before anything else (the server enforces the same).
  if (user.mustChangePassword) return <Navigate to="/change-password" replace />;
  if (isKioskMode() && user.role !== "PATIENT") return <Navigate to="/login?kiosk=1" replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/dashboard" replace />;
  return children;
}

/** The "choose your own password" screen, only while the account has a temporary password. */
function RequirePasswordChange() {
  const { user, status } = useAuth();
  if (status === "restoring") return <Spinner label="Signing you in…" />;
  if (!user) return <Navigate to="/login" replace />;
  if (!user.mustChangePassword) return <Navigate to="/dashboard" replace />;
  return <ChangePasswordRequired />;
}

/** Admins land on administration, physiotherapists on their caseload, patients on their program. */
function HomeDashboard() {
  const { user } = useAuth();
  if (user?.role === "ADMIN") return <AdminDashboard />;
  return user?.role === "THERAPIST" ? <TherapistDashboard /> : <Dashboard />;
}

function PublicOnly({ children }) {
  const { user, status, logout } = useAuth();
  const kiosk = isKioskMode();
  useEffect(() => {
    if (kiosk && user && user.role !== "PATIENT") logout();
  }, [kiosk, user, logout]);
  if (status === "restoring") return <Spinner label="Loading…" />;
  if (kiosk && user && user.role !== "PATIENT") return <Spinner label="Opening patient sign-in…" />;
  return user ? <Navigate to="/dashboard" replace /> : children;
}

/** The public home page is for the web. Signed-in users go to their dashboard, and the
 *  Android app opens straight on sign-in. */
function Home() {
  const { user, status } = useAuth();
  if (status === "restoring") return <Spinner label="Loading…" />;
  if (isKioskMode()) return <Navigate to="/login?kiosk=1" replace />;
  if (user) return <Navigate to="/dashboard" replace />;
  if (Capacitor.isNativePlatform()) return <Navigate to="/login" replace />;
  return <Landing />;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/login" element={<PublicOnly><Login /></PublicOnly>} />
      {/* Password recovery by one-time code: a website page (the Android app links to the website). */}
      <Route path="/forgot-password" element={Capacitor.isNativePlatform() ? <Navigate to="/login" replace /> : <PublicOnly><ForgotPassword /></PublicOnly>} />
      <Route path="/change-password" element={<RequirePasswordChange />} />
      {/* No self-registration: accounts are created by an administrator. */}
      <Route path="/register" element={<Navigate to="/login" replace />} />
      <Route element={<RequireAuth><Layout /></RequireAuth>}>
        <Route path="/dashboard" element={<HomeDashboard />} />
        <Route path="/exercises" element={<Exercises />} />
        <Route path="/exercises/:exerciseId" element={<ExerciseDetail />} />
        <Route path="/session/live/:exerciseId" element={<LiveSession />} />
        <Route path="/history" element={<History />} />
        <Route path="/reports/:sessionId" element={<Report />} />
        <Route path="/progress" element={<Progress />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/my-reports/:reportId" element={<MyReport />} />
        <Route path="/notifications" element={<Notifications />} />
        {/* Patient self-service. The backend restricts /api/patient/** to the PATIENT role. */}
        {/* No patient assessment page: assessments are recorded by the physiotherapist. */}
        <Route path="/assessment" element={<Navigate to="/dashboard" replace />} />
        <Route path="/assessment/:assessmentId" element={<Navigate to="/dashboard" replace />} />
        <Route path="/program/:assignmentId/log" element={<RequireAuth roles={PATIENT_ONLY}><LogPerformance /></RequireAuth>} />
        <Route path="/videos" element={<RequireAuth roles={PATIENT_ONLY}><MyVideos /></RequireAuth>} />
        {/* Administration */}
        <Route path="/admin/users" element={<RequireAuth roles={ADMIN_ONLY}><Users /></RequireAuth>} />
        <Route path="/admin/assignments" element={<RequireAuth roles={ADMIN_ONLY}><Assignments /></RequireAuth>} />
        <Route path="/admin/activity" element={<RequireAuth roles={ADMIN_ONLY}><Activity /></RequireAuth>} />
        <Route path="/therapist/dashboard" element={<RequireAuth roles={STAFF_ROLES}><TherapistDashboard /></RequireAuth>} />
        {/* Staff-only screens. The backend enforces the same rule on every API call. */}
        <Route path="/patients" element={<RequireAuth roles={STAFF_ROLES}><Patients /></RequireAuth>} />
        <Route path="/patients/:patientId" element={<RequireAuth roles={STAFF_ROLES}><PatientDetail /></RequireAuth>} />
        <Route path="/therapist/reports/:reportId" element={<RequireAuth roles={STAFF_ROLES}><PatientReportPage /></RequireAuth>} />
        <Route path="/therapist/exercises/new" element={<RequireAuth roles={STAFF_ROLES}><ReferenceBuilder /></RequireAuth>} />
        <Route path="/therapist/exercises/:exerciseId/reference" element={<RequireAuth roles={STAFF_ROLES}><ReferenceBuilder /></RequireAuth>} />
        <Route path="/therapist/library" element={<RequireAuth roles={STAFF_ROLES}><ExerciseLibrary /></RequireAuth>} />
        <Route path="/therapist/assessments/:assessmentId" element={<RequireAuth roles={STAFF_ROLES}><AssessmentReview /></RequireAuth>} />
        <Route path="/therapist/videos" element={<RequireAuth roles={STAFF_ROLES}><VideoReviews /></RequireAuth>} />
        {/* Patients no longer suggest videos; old links to a suggestion open the video library. */}
        <Route path="/therapist/videos/:submissionId" element={<Navigate to="/therapist/videos" replace />} />
      </Route>
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <AppRoutes />
        <TouchKeyboard />
      </AuthProvider>
    </ThemeProvider>
  );
}
