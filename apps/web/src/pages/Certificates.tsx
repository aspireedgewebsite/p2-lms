import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, API_URL, messageFromError, type ApiOne, type ApiList } from '../lib/api';
import { Alert, PageTitle } from '../components/UI';
import { PublicHeader } from './Public';
import { Seo } from '../components/Seo';
import { courseTracks, type CourseTrack } from '../lib/courseTracks';
type CoursePeriod = { courseStartDate: string; courseEndDate: string };
type Certificate = { id: string; snapshot: { studentName: string; courseTitle: string; brandName: string; certificateTitle?: string; coursePeriod?: CoursePeriod; track?: CourseTrack; issueDate?: string }; issuedAt: string; revokedAt: string | null };
type ListedCertificate = Certificate & { courseId: string | null; course: { track: CourseTrack } | null };
type IssuedCertificate = ListedCertificate & {
  user: { directStudent: { studentCode: string } | null };
  emailStatus: 'SENT' | 'CANCELLED' | 'FAILED' | 'QUEUED' | null;
};
type Course = { id: string; title: string };
type PendingRequest = {
  enrollmentId: string;
  requestedAt: string;
  enrollment: { user: { name: string; directStudent: { studentCode: string } | null }; course: { title: string; track: CourseTrack } };
};
type StudentApplications = {
  courses: { id: string; title: string; track: CourseTrack; reasons: string[]; request: { reviewedAt: string | null; rejectionReason: string | null } | null }[];
  certificates: ListedCertificate[];
};
function CertificateLinks({ certificate, allowRevoked = false }: { certificate: Certificate; allowRevoked?: boolean }) {
  const [copyStatus, setCopyStatus] = useState('');
  const verifyPath = `/verify-certificate/${certificate.id}`;
  const pdfUrl = `${API_URL}/certificates/${certificate.id}/pdf`;
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(new URL(verifyPath, window.location.origin).href);
      setCopyStatus('Verification link copied.');
    } catch {
      setCopyStatus('Open the verification page to copy its link.');
    }
  }
  return <div className="academy-actions">
    <Link to={verifyPath}>Verify certificate</Link>
    <button type="button" className="academy-small-button" onClick={() => void copyLink()}>Copy verification link</button>
    {(!certificate.revokedAt || allowRevoked) && <>
      <a href={`${pdfUrl}?preview=1`} target="_blank" rel="noopener">{certificate.revokedAt ? 'Preview revoked PDF' : 'Preview / print PDF'}</a>
      <a href={pdfUrl}>{certificate.revokedAt ? 'Download revoked PDF' : 'Download PDF'}</a>
    </>}
    {copyStatus && <span role="status">{copyStatus}</span>}
  </div>;
}
function CoursePeriodFields({ direct = false }: { direct?: boolean }) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format();
  return <>
    <label>{direct ? 'Activity start date' : 'Course start date'}<input name="courseStartDate" type="date" required max={today}/></label>
    <label>{direct ? 'Activity end date' : 'Course completion date'}<input name="courseEndDate" type="date" required max={today}/></label>
  </>;
}
function readCoursePeriod(fields: FormData): CoursePeriod {
  return { courseStartDate: String(fields.get('courseStartDate') ?? ''), courseEndDate: String(fields.get('courseEndDate') ?? '') };
}
const courseDateFormat = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
function CoursePeriodText({ period, direct }: { period?: CoursePeriod; direct?: boolean }) {
  if (!period) return null;
  return <p><strong>{direct ? 'Activity dates' : 'Course dates'}</strong>{' '}
    <time dateTime={period.courseStartDate}>{courseDateFormat.format(new Date(period.courseStartDate))}</time>
    {' to '}
    <time dateTime={period.courseEndDate}>{courseDateFormat.format(new Date(period.courseEndDate))}</time>
  </p>;
}
function CertificateTypeField({ defaultTrack = '' }: { defaultTrack?: CourseTrack | '' }) {
  return <label>Certificate type<select name="track" required defaultValue={defaultTrack}>
    <option value="" disabled>Select a certificate type</option>
    {courseTracks.map(track => <option key={track.id} value={track.id}>{track.title.replace(/ Courses$/, ' Certificate')}</option>)}
  </select></label>;
}

type Review = ({ action: 'approve'; track: FormDataEntryValue | null } & CoursePeriod) | { action: 'reject'; reason: FormDataEntryValue | null };
const emailStatusLabels = { SENT: 'Email sent', CANCELLED: 'Email cancelled', FAILED: 'Email delivery failed', QUEUED: 'Email queued' };
const displayedIssueDate = (certificate: Certificate) => certificate.snapshot.issueDate
  ?? new Date(certificate.issuedAt).toLocaleDateString(undefined, { timeZone: 'Asia/Kolkata' });

function IssuedCertificates({ revision, busy, onRevoke, onSaveDates }: {
  revision: number;
  busy: boolean;
  onRevoke: (certificateId: string, reason: string) => void;
  onSaveDates: (certificateId: string, period: CoursePeriod) => void;
}) {
  const [filters, setFilters] = useState({ q: '', track: '', status: '', issuedOn: '' });
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<ApiList<IssuedCertificate> | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), pageSize: '25' });
    for (const [key, value] of Object.entries(filters)) {
      if (value) params.set(key, value);
    }
    setLoading(true);
    setError('');
    void api<ApiList<IssuedCertificate>>(`/certificates/admin/issued?${params}`, { signal: controller.signal })
      .then(response => {
        if (controller.signal.aborted) return;
        const lastPage = Math.max(1, response.meta.pages);
        if (page > lastPage) setPage(lastPage);
        else setResult(response);
      })
      .catch(err => { if (!controller.signal.aborted) setError(messageFromError(err)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [filters, page, revision, refresh]);

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setPage(1);
    setFilters({ q: String(fields.get('q')).trim(), track: String(fields.get('track')), status: String(fields.get('status')), issuedOn: String(fields.get('issuedOn')) });
  }

  return <section className="academy-panel">
    <h2>Issued certificates</h2>
    <form className="academy-form-grid" onSubmit={applyFilters} onReset={() => {
      setPage(1);
      setFilters({ q: '', track: '', status: '', issuedOn: '' });
    }}>
      <label className="academy-wide">Search certificates
        <input type="search" name="q" maxLength={100} placeholder="Student name, student ID, course title, or certificate ID"/>
      </label>
      <label>Course track<select name="track">
        <option value="">All tracks</option>
        {courseTracks.map(track => <option key={track.id} value={track.id}>{track.title}</option>)}
      </select></label>
      <label>Status<select name="status">
        <option value="">All statuses</option><option value="valid">Valid</option><option value="revoked">Revoked</option>
      </select></label>
      <label>Issue date<input type="date" name="issuedOn"/></label>
      <div className="academy-wide academy-actions">
        <button className="primary-button">Apply filters</button>
        <button type="reset" className="academy-small-button">Clear filters</button>
        <button type="button" className="academy-small-button" onClick={() => setRefresh(value => value + 1)}>Refresh list</button>
      </div>
    </form>
    {error && <Alert message={error}/>}
    {loading && <p role="status">Loading certificates…</p>}
    {!loading && !error && result && <>
      <p role="status">{result.meta.total ? `Showing ${(page - 1) * result.meta.pageSize + 1}–${(page - 1) * result.meta.pageSize + result.data.length} of ${result.meta.total} certificates` : 'No certificates match these filters.'}</p>
      {result.data.map(certificate => <article className="academy-module" key={certificate.id}>
        <h3>{certificate.snapshot.studentName} · {certificate.snapshot.courseTitle}</h3>
        <p>{certificate.snapshot.certificateTitle ?? courseTracks.find(track => track.id === certificate.course?.track)?.title}
          {certificate.courseId === null && <> · Direct certificate</>}
          {certificate.user.directStudent && <> · {certificate.user.directStudent.studentCode}</>}
          {' · '}{displayedIssueDate(certificate)}
          {' · '}{certificate.revokedAt ? 'Revoked' : 'Valid'}
          {certificate.emailStatus && <> · {emailStatusLabels[certificate.emailStatus]}</>}
        </p>
        <CoursePeriodText period={certificate.snapshot.coursePeriod} direct={certificate.courseId === null}/>
        {!certificate.revokedAt && !certificate.snapshot.coursePeriod && <details>
          <summary>Add missing course dates</summary>
          <form className="academy-form-grid" onSubmit={event => {
            event.preventDefault();
            onSaveDates(certificate.id, readCoursePeriod(new FormData(event.currentTarget)));
          }}>
            <CoursePeriodFields direct={certificate.courseId === null}/>
            <div className="academy-wide"><button className="primary-button" disabled={busy}>Save dates</button></div>
          </form>
        </details>}
        <CertificateLinks certificate={certificate} allowRevoked/>
        {!certificate.revokedAt && <details>
          <summary>Revoke certificate</summary>
          <form className="auth-form" onSubmit={event => {
            event.preventDefault();
            onRevoke(certificate.id, String(new FormData(event.currentTarget).get('reason')));
          }}>
            <label>Revocation reason<input name="reason" required minLength={10} maxLength={1000}/></label>
            <button disabled={busy}>Revoke certificate</button>
          </form>
        </details>}
      </article>)}
      {result.meta.pages > 1 && <nav className="academy-actions" aria-label="Issued certificate pages">
        <button className="academy-small-button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page} of {result.meta.pages}</span>
        <button className="academy-small-button" disabled={page >= result.meta.pages} onClick={() => setPage(page + 1)}>Next</button>
      </nav>}
    </>}
  </section>;
}

export function AdminCertificates() {
  const [data, setData] = useState<{ requests: PendingRequest[] }>({ requests: [] });
  const [issuedRevision, setIssuedRevision] = useState(0);
  const [courses, setCourses] = useState<Course[]>([]), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<{ record: Certificate; direct: boolean } | null>(null);
  async function load() { const [a, c] = await Promise.all([api<ApiOne<typeof data>>('/certificates/admin'), api<ApiList<Course>>('/academy/admin/courses?pageSize=100')]); setData(a.data); setCourses(c.data); }
  useEffect(() => { void load().catch(e => setError(messageFromError(e))); }, []);
  async function run(fn: () => Promise<void>) { setBusy(true); setError(''); setNotice(''); try { await fn(); setIssuedRevision(value => value + 1); await load(); } catch (e) { setError(messageFromError(e)); } finally { setBusy(false); } }
  function issue(e: FormEvent<HTMLFormElement>, direct = false) {
    e.preventDefault();
    const form = e.currentTarget;
    const fields = new FormData(form);
    setIssued(null);
    void run(async () => {
      const { data: record } = await api<ApiOne<Certificate>>('/certificates/admin/issue-manual', {
        method: 'POST', body: JSON.stringify({
          student: fields.get('student'), track: fields.get('track'), ...readCoursePeriod(fields),
          ...(direct ? { title: fields.get('title'), issueDate: fields.get('issueDate') } : { courseId: fields.get('course') }),
        }),
      });
      setIssued({ record, direct });
      form.reset();
    });
  }
  function issuedFeedback(direct: boolean) {
    if (!issued || issued.direct !== direct) return null;
    const { record } = issued;
    return <div className="academy-notice" role="status">
      <p>Certificate available for {record.snapshot.studentName} · {record.snapshot.courseTitle}</p>
      <p>Issue date {displayedIssueDate(record)}. Check Issued Certificates for email status.</p>
      <CoursePeriodText period={record.snapshot.coursePeriod} direct={direct}/>
      <CertificateLinks certificate={record}/>
    </div>;
  }
  function review(request: PendingRequest, decision: Review) {
    void run(async () => {
      await api(`/certificates/admin/requests/${request.enrollmentId}/review`, {
        method: 'POST', body: JSON.stringify(decision),
      });
      setNotice(decision.action === 'approve' ? 'Approved. The student can download the certificate. The email is queued.' : 'Request declined.');
    });
  }
  return <><PageTitle kicker="CERTIFICATES" title="Certificates" description="Review student applications and manage issued certificates."/>
    {error && <Alert message={error}/>} {notice && <Alert success message={notice}/>}
    <section className="academy-panel">
      <h2>Pending applications ({data.requests.length})</h2>
      {courseTracks.map(track => {
        const requests = data.requests.filter(request => request.enrollment.course.track === track.id);
        return <section className="academy-module" key={track.id}>
          <h3>{track.title.replace(/ Courses$/, ' certificates')}</h3>
          {!requests.length && <p>No pending applications.</p>}
          {requests.map(request => <article className="academy-module" key={request.enrollmentId}>
            <h4>{request.enrollment.course.title}</h4>
            <p>{request.enrollment.user.name} · {request.enrollment.user.directStudent?.studentCode} · Applied {new Date(request.requestedAt).toLocaleDateString()}</p>
            <form className="academy-form-grid" onSubmit={e => {
              e.preventDefault();
              const fields = new FormData(e.currentTarget);
              review(request, { action: 'approve', track: fields.get('track'), ...readCoursePeriod(fields) });
            }}>
              <CertificateTypeField defaultTrack={track.id}/>
              <CoursePeriodFields/>
              <div className="academy-wide"><button className="primary-button" disabled={busy}>Approve and issue PDF</button></div>
            </form>
            <details>
              <summary>Decline application</summary>
              <form className="auth-form" onSubmit={e => {
                e.preventDefault();
                review(request, { action: 'reject', reason: new FormData(e.currentTarget).get('reason') });
              }}>
                <label>Reason shown to student<input name="reason" required maxLength={1000}/></label>
                <button disabled={busy}>Decline application</button>
              </form>
            </details>
          </article>)}
        </section>;
      })}
    </section>
    <section className="academy-panel">
      <h2>Issue a course certificate</h2>
      <p>The certificate uses today’s date as the issue date.</p>
      <form className="academy-form-grid" onSubmit={issue}>
        <label>Student ID or email<input name="student" required maxLength={254}/></label>
        <label>Course<select name="course" required defaultValue="">
          <option value="" disabled>Select course</option>
          {courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}
        </select></label>
        <CertificateTypeField/>
        <CoursePeriodFields/>
        <div className="academy-wide"><button className="primary-button" disabled={busy || !courses.length}>Issue certificate</button></div>
      </form>
      {issuedFeedback(false)}
    </section>
    <section className="academy-panel">
      <h2>Issue a direct certificate</h2>
      <p>Issue a certificate for a course taken outside the LMS. The PDF uses the issue date you enter, and the email is queued immediately.</p>
      <form className="academy-form-grid" onSubmit={event => issue(event, true)}>
        <label>Student ID or email<input name="student" required maxLength={254}/></label>
        <label>Course or training title<input name="title" required minLength={2} maxLength={160}/></label>
        <CertificateTypeField/>
        <CoursePeriodFields direct/>
        <label>Issue date<input name="issueDate" type="date" required/></label>
        <div className="academy-wide"><button className="primary-button" disabled={busy}>Issue direct certificate</button></div>
      </form>
      {issuedFeedback(true)}
    </section>
    <IssuedCertificates revision={issuedRevision} busy={busy} onSaveDates={(certificateId, period) => void run(async () => {
      await api(`/certificates/admin/${certificateId}/course-dates`, { method: 'PATCH', body: JSON.stringify(period) });
      setNotice('Course dates saved to the PDF and verification page.');
    })} onRevoke={(certificateId, reason) => void run(async () => {
      await api(`/certificates/admin/${certificateId}/revoke`, { method: 'POST', body: JSON.stringify({ reason }) });
      setNotice('Certificate revoked.');
    })}/>
  </>;
}
export function StudentCertificates() {
  const [data, setData] = useState<StudentApplications | null>(null);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  async function load() {
    setData((await api<ApiOne<StudentApplications>>('/certificates/student/applications')).data);
  }
  useEffect(() => { void load().catch(e => setError(messageFromError(e))); }, []);
  async function apply(courseId: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api('/certificates/student/requests', { method: 'POST', body: JSON.stringify({ courseId }) });
      setNotice('Application submitted for admin review.');
      await load();
    } catch (e) {
      setError(messageFromError(e));
    } finally {
      setBusy(false);
    }
  }
  return <>
    <PageTitle kicker="ACHIEVEMENTS" title="My certificates" description="Apply after completing your course. Once approved, your certificate is available to download here."/>
    {error && <Alert message={error}/>}
    {notice && <Alert success message={notice}/>}
    {!data && !error && <p role="status">Loading certificates…</p>}
    {data && courseTracks.map(track => {
      const courses = data.courses.filter(course => course.track === track.id);
      const certificates = data.certificates.filter(certificate => (certificate.snapshot.track ?? certificate.course?.track) === track.id);
      return <section className="academy-panel" key={track.id}>
        <h2>{track.title.replace(/ Courses$/, ' certificates')}</h2>
        {!courses.length && !certificates.length && <p>No courses in this track yet.</p>}
        {courses.map(course => {
          const pending = !!course.request && !course.request.reviewedAt;
          return <article className="academy-module" key={course.id}>
            <h3>{course.title}</h3>
            {pending && <p>Pending admin approval</p>}
            {course.request?.rejectionReason && <p>Application declined. {course.request.rejectionReason}</p>}
            {!pending && (!course.reasons.length
              ? <button type="button" className="primary-button" disabled={busy} onClick={() => void apply(course.id)}>{course.request ? 'Apply again' : 'Apply for certificate'}</button>
              : <p>{course.reasons.join(' ')}</p>)}
          </article>;
        })}
        {certificates.map(certificate => <article className="academy-module" key={certificate.id}>
          <h3>{certificate.snapshot.courseTitle}</h3>
          <p>{certificate.revokedAt ? 'Revoked' : 'Issued'} · {displayedIssueDate(certificate)}</p>
          <CoursePeriodText period={certificate.snapshot.coursePeriod} direct={certificate.courseId === null}/>
          <CertificateLinks certificate={certificate}/>
        </article>)}
      </section>;
    })}
  </>;
}
export function VerifyCertificate() {
  const { id } = useParams(); const [lookup, setLookup] = useState(id || '');
  const [record, setRecord] = useState<{ id: string; status: string; studentName: string; courseTitle: string; certificateTitle?: string; coursePeriod?: CoursePeriod; track?: CourseTrack; issueDate: string; direct: boolean } | null>(null), [error, setError] = useState('');
  async function verify(value: string) { setRecord(null); setError(''); try { setRecord((await api<ApiOne<NonNullable<typeof record>>>(`/certificates/verify/${encodeURIComponent(value.trim())}`)).data); } catch { setError('This certificate could not be verified. Please check the certificate ID or QR code.'); } }
  useEffect(() => { if (id) void verify(id); }, [id]);
  // Individual certificate pages show a learner's name, so only the lookup page is indexed.
  return <><Seo title="Verify a Certificate" noindex={Boolean(id)} path="/verify-certificate"
    description="Check that an Aspireedge Learning certificate is genuine. Enter the certificate ID or scan the QR code on the PDF."/><PublicHeader/><main className="academy-container academy-section public-content"><h1>Verify a certificate</h1><p>Enter the unique certificate ID or scan the QR code on the PDF.</p><form className="auth-form public-verification-form" onSubmit={e => { e.preventDefault(); void verify(lookup); }}><label>Certificate ID<input value={lookup} onChange={e => setLookup(e.target.value)} required/></label><button className="primary-button">Verify certificate</button></form>{error && <Alert message={error}/>} {record && <section className="academy-panel"><h2>{record.status === 'VALID' ? 'Valid certificate' : 'Certificate revoked'}</h2><p>{record.status === 'VALID' ? 'This certificate is valid and has been issued by Aspireedge Private Limited.' : 'This certificate is no longer valid.'}</p><p>{record.certificateTitle}</p><p>{record.studentName}</p><h3>{record.courseTitle}</h3>{record.track && <p>Program track {courseTracks.find(track => track.id === record.track)?.title.replace(/ Courses$/, '')}</p>}{record.coursePeriod ? <CoursePeriodText period={record.coursePeriod} direct={record.direct}/> : <p>{record.direct ? 'Activity dates' : 'Course dates'} have not been recorded for this certificate.</p>}<p>Aspireedge Private Limited · Issued {record.issueDate}</p><p>Certificate ID: {record.id}</p></section>}</main></>;
}
