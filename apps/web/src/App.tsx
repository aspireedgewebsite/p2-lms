import { lazy } from 'react';
import { Seo } from './components/Seo';
import { PageMotion } from './components/PageMotion';
import { SiteFooter } from './components/SiteFooter';
import { createBrowserRouter, createRoutesFromElements, Link, Navigate, Outlet, Route, RouterProvider, ScrollRestoration, useLocation, useMatches } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AppLayout } from './components/Layout';
import { Spinner } from './components/UI';
import { PolicyPage } from './pages/Policies';
import { Information } from './pages/Information';
import { AdminCertificates, StudentCertificates, VerifyCertificate } from './pages/Certificates';
import { AccountLink, Profile } from './pages/Account';
import { VerifyEmail } from './pages/VerifyEmail';
import { Login, Register } from './pages/Access';
import { Landing, Catalog, CourseDetails, PublicHeader } from './pages/Public';
const AdminCourseBuilder = lazy(() => import('./pages/CourseBuilder').then(module => ({ default: module.AdminCourseBuilder })));
const AdminAccess = lazy(() => import('./pages/CourseAccess').then(module => ({ default: module.AdminAccess })));
const StudentProfile = lazy(() => import('./pages/Analytics').then(module => ({ default: module.StudentProfile })));
const EnrollmentReport = lazy(() => import('./pages/Analytics').then(module => ({ default: module.EnrollmentReport })));
const AdminAssessments = lazy(() => import('./pages/Assessments').then(module => ({ default: module.AdminAssessments })));
const StudentAssessments = lazy(() => import('./pages/Assessments').then(module => ({ default: module.StudentAssessments })));
const AdminDashboard = lazy(() => import('./pages/AcademyAdmin').then(module => ({ default: module.AdminDashboard })));
const AdminCourses = lazy(() => import('./pages/AcademyAdmin').then(module => ({ default: module.AdminCourses })));
const AdminStudents = lazy(() => import('./pages/AcademyAdmin').then(module => ({ default: module.AdminStudents })));
const AdminOrders = lazy(() => import('./pages/AcademyAdmin').then(module => ({ default: module.AdminOrders })));
const StudentDashboard = lazy(() => import('./pages/AcademyStudent').then(module => ({ default: module.StudentDashboard })));
const StudentLearn = lazy(() => import('./pages/AcademyStudent').then(module => ({ default: module.StudentLearn })));
const StudentOrders = lazy(() => import('./pages/AcademyStudent').then(module => ({ default: module.StudentOrders })));

function Guard({ role }: { role: 'PLATFORM' | 'STUDENT' }) {
  const { me, loading } = useAuth();
  if (loading) return <div className="app-loader"><Spinner/></div>;
  if (!me) return <Navigate to="/login" replace/>;
  if (me.scope !== role) return <Navigate to={me.scope === 'PLATFORM' ? '/admin' : '/student'} replace/>;
  return <AppLayout/>;
}
const privateRoute = /^\/(?:admin|student|login|register|forgot-password|reset-password|verify-email)(?:\/|$)/;
function RootLayout() {
 const matches = useMatches();
 const { pathname } = useLocation();
 const handle = matches[matches.length - 1]?.handle;
 const title = typeof handle === 'string' && handle !== 'Aspireedge Learning | Online Courses' ? handle : undefined;
 // Fallback metadata from the route handle. Public pages render their own <Seo>, which
 // overrides this; sign-in, account and dashboard routes stay out of search results.
 const noindex = privateRoute.test(pathname.toLowerCase()) || handle === 'Page Not Found';
 return <AuthProvider><Seo title={title} noindex={noindex} path={pathname}/><PageMotion/><Outlet/><SiteFooter/><ScrollRestoration/></AuthProvider>;
}
const router = createBrowserRouter(createRoutesFromElements(<Route element={<RootLayout/>}>
   <Route path="/" handle="Aspireedge Learning | Online Courses" element={<Landing/>}/>
   <Route path="/verify-certificate" handle="Verify Certificate" element={<VerifyCertificate/>}/>
   <Route path="/verify-certificate/:id" handle="Verify Certificate" element={<VerifyCertificate/>}/>
   <Route path="/about" handle="About" element={<Information page="about"/>}/>
   <Route path="/faq" handle="FAQ" element={<Information page="faq"/>}/>
   <Route path="/contact" handle="Contact" element={<Information page="contact"/>}/>
   <Route path="/privacy" handle="Privacy Policy" element={<PolicyPage policy="privacy"/>}/>
   <Route path="/terms" handle="Terms & Conditions" element={<PolicyPage policy="terms"/>}/>
   <Route path="/refund" handle="Refund & Cancellation Policy" element={<PolicyPage policy="refund"/>}/>
   <Route path="/courses" element={<Catalog/>}/>
   <Route path="/courses/:id" element={<CourseDetails/>}/>
   <Route path="/login" handle="Sign In" element={<Login/>}/>
   <Route path="/forgot-password" handle="Forgot Password" element={<AccountLink mode="forgot"/>}/>
   <Route path="/reset-password" handle="Reset Password" element={<AccountLink mode="reset"/>}/>
   <Route path="/verify-email" handle="Verify Email" element={<VerifyEmail/>}/>
   <Route path="/register" handle="Create Account" element={<Register/>}/>
   <Route element={<Guard role="PLATFORM"/>}>
     <Route path="/admin/profile" handle="Profile" element={<Profile/>}/>
     <Route path="/admin" handle="Admin Dashboard" element={<AdminDashboard/>}/>
     <Route path="/admin/courses" handle="Manage Courses" element={<AdminCourses/>}/>
     <Route path="/admin/courses/:id" handle="Edit Course" element={<AdminCourseBuilder/>}/>
     <Route path="/admin/certificates" handle="Certificates" element={<AdminCertificates/>}/>
     <Route path="/admin/assessments" handle="Assessments" element={<AdminAssessments/>}/>
     <Route path="/admin/reports" handle="Reports" element={<EnrollmentReport/>}/>
     <Route path="/admin/students/:id" handle="Student Profile" element={<StudentProfile/>}/>
     <Route path="/admin/students" handle="Students" element={<AdminStudents/>}/>
     <Route path="/admin/access" handle="Course Access" element={<AdminAccess/>}/>
     <Route path="/admin/orders" handle="Orders" element={<AdminOrders/>}/>
   </Route>
   <Route element={<Guard role="STUDENT"/>}>
     <Route path="/student/certificates" handle="Certificates" element={<StudentCertificates/>}/>
     <Route path="/student/assessments" handle="Assessments" element={<StudentAssessments/>}/>
     <Route path="/student/profile" handle="Profile" element={<Profile/>}/>
     <Route path="/student" handle="Student Dashboard" element={<StudentDashboard/>}/>
     <Route path="/student/courses" element={<Catalog student/>}/>
     <Route path="/student/courses/:id" element={<CourseDetails student/>}/>
     <Route path="/student/learn/:id" handle="Course Player" element={<StudentLearn/>}/>
     <Route path="/student/orders" handle="Orders" element={<StudentOrders/>}/>
   </Route>
   <Route path="*" handle="Page Not Found" element={<><PublicHeader/><main className="academy-container academy-section public-content"><h1>Page not found</h1><Link className="primary-button inline-button" to="/">Return home</Link></main></>}/>
</Route>));

export default function App() {
 return <RouterProvider router={router}/>;
}
