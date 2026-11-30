import { useEffect, useState, type FormEvent } from 'react';
import { BookOpen, Search, ShieldCheck, UserRound } from 'lucide-react';
import { Alert, Badge, Modal, PageTitle } from '../components/UI';
import { api, messageFromError, type ApiList } from '../lib/api';
import './CourseAccess.css';

type Enrollment = { id: string; title: string; status: 'ACTIVE' | 'REVOKED' | 'EXPIRED'; expiresAt: string | null };
type Student = { id: string; name: string; email: string; studentCode: string; status: string; enrolledCourses: Enrollment[] };
type Course = { id: string; title: string; status: string };
type AccessChange = { enrollment: Enrollment; action: 'revoke' | 'restore' };

function searchStudents(query: string) {
  return api<ApiList<Student>>(`/academy/admin/students?pageSize=20&q=${encodeURIComponent(query)}`);
}

export function AdminAccess() {
  const [search, setSearch] = useState('');
  const [students, setStudents] = useState<Student[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const [courses, setCourses] = useState<Course[]>([]);
  const [source, setSource] = useState('COMPLIMENTARY');
  const [change, setChange] = useState<AccessChange | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [courseError, setCourseError] = useState('');
  const [notice, setNotice] = useState('');
  const student = students.find(item => item.id === selectedId);
  const studentActive = student?.status === 'ACTIVE';

  useEffect(() => {
    void api<ApiList<Course>>('/academy/admin/courses?pageSize=100')
      .then(result => setCourses(result.data.filter(course => course.status !== 'ARCHIVED')))
      .catch(err => setCourseError(messageFromError(err)));
  }, []);

  async function find(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = search.trim();
    if (!query) return;
    setBusy(true);
    setSearched(false);
    setError('');
    setNotice('');
    setStudents([]);
    setSelectedId(null);
    try {
      const result = await searchStudents(query);
      setStudents(result.data);
      if (result.data.length === 1) selectStudent(result.data[0].id);
      setSearched(true);
    } catch (err) {
      setError(messageFromError(err));
    } finally {
      setBusy(false);
    }
  }

  function selectStudent(id: string) {
    setSelectedId(id);
    setSource('COMPLIMENTARY');
  }

  async function updateAccess(selected: Student, path: string, body: object, success: string, onSaved: () => void) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(path, { method: 'POST', body: JSON.stringify(body) });
      onSaved();
      setNotice(success);
      const result = await searchStudents(selected.studentCode);
      const refreshed = result.data.find(item => item.id === selected.id);
      setStudents(current => current.flatMap(item => item.id !== selected.id ? [item] : refreshed ? [refreshed] : []));
    } catch (err) {
      setError(messageFromError(err));
    } finally {
      setBusy(false);
    }
  }

  function grant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!student || !studentActive) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const expiry = fields.get('expiry');
    void updateAccess(student, '/academy/admin/enrollments', {
      studentCode: student.studentCode, courseId: fields.get('course'), source, note: fields.get('note'),
      expiresAt: expiry ? new Date(String(expiry)).toISOString() : null,
      ...(source === 'MANUAL_PAYMENT' ? {
        paymentMethod: fields.get('method'), amountPaise: Math.round(Number(fields.get('amount')) * 100),
        paymentReference: fields.get('reference'),
      } : {}),
    }, `Course access granted to ${student.name}.`, () => {
      setSource('COMPLIMENTARY');
      form.reset();
    });
  }

  function confirmChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!student || !change) return;
    const fields = new FormData(event.currentTarget);
    const expiry = fields.get('expiry');
    const revoked = change.action === 'revoke';
    void updateAccess(student, `/academy/admin/enrollments/${change.enrollment.id}/${change.action}`, {
      reason: fields.get('reason'),
      ...(!revoked && expiry ? { expiresAt: new Date(String(expiry)).toISOString() } : {}),
    }, `Access to ${change.enrollment.title} ${revoked ? 'revoked' : 'restored'}.`, () => setChange(null));
  }

  return <>
    <PageTitle kicker="ENROLLMENTS" title="Course access" description="Find a student to grant access or manage existing enrollments."/>
    {error && !change && <Alert message={error}/>}
    {notice && <Alert success message={notice}/>}
    <div className="course-access-layout">
      <section className="academy-panel course-access-search">
        <h2><Search size={19} aria-hidden="true"/> Find a student</h2>
        <form onSubmit={find}>
          <label>Student ID, name or email<input type="search" required value={search} disabled={busy} onChange={event => setSearch(event.target.value)}/></label>
          <button className="primary-button" disabled={busy || !search.trim()}>Search students</button>
        </form>
        {searched && !students.length && <p role="status">No matching students.</p>}
        {students.length > 0 && <ul className="course-access-results" aria-label="Matching students">
          {students.map(item => <li key={item.id}>
            <button type="button" aria-pressed={item.id === selectedId} disabled={busy} onClick={() => selectStudent(item.id)}>
              <strong>{item.name}</strong>
              <span>{item.email}</span>
              <span>{item.studentCode}{item.status !== 'ACTIVE' && ' · ' + item.status.toLowerCase()}</span>
            </button>
          </li>)}
        </ul>}
      </section>

      {!student ? <section className="academy-panel course-access-empty">
        <UserRound size={30} aria-hidden="true"/>
        <h2>Select a student</h2>
        <p>Their enrollments and grant options will appear here.</p>
      </section> : <div className="course-access-workspace">
        <section className="academy-panel">
          <header className="course-access-student">
            <div><h2>{student.name}</h2><p>{student.email} · {student.studentCode}</p></div>
            <Badge variant={studentActive ? 'green' : 'red'}>{studentActive ? 'Active student' : 'Disabled student'}</Badge>
          </header>
          <h3 className="course-access-heading"><BookOpen size={18} aria-hidden="true"/> Existing enrollments</h3>
          {!student.enrolledCourses.length && <p className="course-access-muted">This student has no course enrollments.</p>}
          {student.enrolledCourses.length > 0 && <ul className="course-access-enrollments">
            {student.enrolledCourses.map(enrollment => {
              const active = enrollment.status === 'ACTIVE';
              const revoked = enrollment.status === 'REVOKED';
              return <li key={enrollment.id}>
                <div>
                  <strong>{enrollment.title}</strong>
                  <div className="course-access-enrollment-meta">
                    <Badge variant={active ? 'green' : revoked ? 'red' : 'amber'}>{active ? 'Active' : revoked ? 'Revoked' : 'Expired'}</Badge>
                    {enrollment.expiresAt && !revoked && <span>{active ? 'Expires' : 'Expired'} {new Date(enrollment.expiresAt).toLocaleString()}</span>}
                  </div>
                </div>
                <button type="button" className={active ? 'academy-small-button academy-danger' : 'academy-small-button'}
                  disabled={busy || (!active && !studentActive)} onClick={() => { setError(''); setChange({ enrollment, action: active ? 'revoke' : 'restore' }); }}>
                  {active ? 'Revoke access' : 'Restore access'}
                </button>
              </li>;
            })}
          </ul>}
        </section>

        <section className="academy-panel">
          <h2 className="course-access-heading"><ShieldCheck size={20} aria-hidden="true"/> Grant course access</h2>
          {courseError && <Alert message={courseError}/>}
          {studentActive ? <form key={student.id} className="academy-form-grid course-access-grant" onSubmit={grant}>
            <label>Course<select name="course" required defaultValue=""><option value="" disabled>Select a course</option>
              {courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}
            </select></label>
            <label>Access type<select value={source} onChange={event => setSource(event.target.value)}>
              <option value="COMPLIMENTARY">Complimentary or approved access</option><option value="MANUAL_PAYMENT">Verified offline payment</option>
            </select></label>
            {source === 'MANUAL_PAYMENT' && <>
              <label>Payment method<select name="method"><option value="UPI">UPI</option><option value="BANK_TRANSFER">Bank transfer</option><option value="CASH">Cash</option><option value="OTHER">Other</option></select></label>
              <label>Amount received (₹)<input name="amount" required type="number" min="0" step="0.01"/></label>
              <label>Payment reference<input name="reference" maxLength={150}/></label>
            </>}
            <label>Expiry (optional, local time)<input name="expiry" type="datetime-local"/></label>
            <label className="academy-wide">Reason or notes<textarea name="note" required minLength={3} maxLength={1000} rows={3}/></label>
            <div className="academy-wide course-access-actions"><button disabled={busy || !courses.length} className="primary-button">Grant access</button></div>
          </form> : <p className="course-access-muted">Enable this student in the student directory to grant or restore access.</p>}
        </section>
      </div>}
    </div>

    {change && <Modal title={change.action === 'revoke' ? 'Revoke course access' : 'Restore course access'} close={() => { if (!busy) setChange(null); }}>
      <form className="auth-form course-access-confirm" onSubmit={confirmChange}>
        <p><strong>{change.enrollment.title}</strong> · {student?.name}</p>
        {change.action === 'revoke' && <p>The student will lose access to this course immediately. Their progress will be saved.</p>}
        {error && <Alert message={error}/>}
        <label>Reason<textarea name="reason" rows={3} required minLength={3} maxLength={500}/></label>
        {change.action === 'restore' && <label>Expiry (optional, local time)<input name="expiry" type="datetime-local"/></label>}
        <div className="course-access-actions">
          <button type="button" className="academy-small-button" disabled={busy} onClick={() => setChange(null)}>Cancel</button>
          <button className={change.action === 'revoke' ? 'course-access-revoke' : 'primary-button'} disabled={busy}>
            {busy ? 'Saving…' : change.action === 'revoke' ? 'Revoke access' : 'Restore access'}
          </button>
        </div>
      </form>
    </Modal>}
  </>;
}
