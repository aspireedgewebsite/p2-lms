import { ChevronDown } from 'lucide-react';
import { Link } from 'react-router-dom';
import { groupLinks } from '../lib/groupLinks';
import { BrandLabel } from '../components/UI';
import { PublicHeader } from './Public';

const questions = [
  ['How do I start learning?', 'Create a student account and browse the course catalog. The course page shows the available payment and access options.'],
  ['Where is my Student ID?', 'After signing in, your Student ID appears in your learning dashboard and in Profile & security. Share it with the administrator when requesting manual course access.'],
  ['Can I pay online?', 'When available for a course, Razorpay appears among the payment options at checkout. Offline payments require administrator verification before course access begins.'],
  ['Can I continue where I left off?', 'Completed lessons are saved to your account. The course player opens your first incomplete lesson when you return.'],
  ['What happens when access is revoked?', 'You can no longer open premium course content. Your saved learning progress remains recorded and is available if access is restored.'],
  ['How do I recover my account?', 'Choose Forgot password on the sign-in page and follow the recovery instructions.'],
];
export function Information({ page }: { page: 'faq' | 'about' | 'contact' }) {
  const title = { faq: 'Frequently asked questions', about: 'About Aspireedge Learning', contact: 'Contact Aspireedge Learning' }[page];

  return <><PublicHeader/><main className="academy-container academy-section public-content">
    <BrandLabel/>
    <h1>{title}</h1>
    {page === 'faq' && questions.map(([question, answer]) => <details className="academy-panel academy-faq" key={question}>
      <summary><strong>{question}</strong><ChevronDown size={18} aria-hidden="true"/></summary><p>{answer}</p>
    </details>)}
    {page === 'about' && <section className="academy-panel">
      <h2>Courses and career development</h2>
      <p>Aspireedge Learning is the education and skill-development division of Aspireedge Private Limited, a technology company based in Bhubaneswar, Odisha. We help students and professionals build practical, job-ready skills through online courses, real-world projects and professional training.</p>
      <div className="academy-actions">
        <Link className="primary-button inline-button" to="/courses">Explore courses</Link>
        <a className="academy-outline-button" href={groupLinks.home}>Visit Aspireedge Group</a>
      </div>
    </section>}
    {page === 'contact' && <section className="academy-panel">
      <h2>Course and account support</h2>
      <p>For help with course access, include your Student ID and course title. Keep passwords and reset links private.</p>
      <div className="academy-actions">
        <a className="primary-button inline-button" href={`mailto:${groupLinks.email}`}>Email Aspireedge Learning</a>
        <a className="academy-outline-button" href={groupLinks.home}>Visit Aspireedge Group</a>
        <Link className="academy-outline-button" to="/faq">Read the FAQ</Link>
      </div>
      <p>{groupLinks.email}</p>
    </section>}
  </main></>;
}
