import { useState, type FormEvent } from 'react';
import { ArrowRight, Award, Briefcase, ChevronDown, Clock, FolderKanban, GraduationCap, Layers, Mail, MapPin, Phone, Rocket, Send, Target, UserRound, Wallet, Zap } from 'lucide-react';
import { Link } from 'react-router-dom';
import { groupLinks } from '../lib/groupLinks';
import { ADDRESS, EMAIL, PHONE } from '../lib/legalDetails';
import { BrandLabel } from '../components/UI';
import { Seo } from '../components/Seo';
import { PublicHeader } from './Public';
import './Information.css';

// TODO: Confirm or replace these placeholder figures before publishing. Use real, verifiable
// numbers only; until then they show "—".
const ABOUT_STATS = [
  { value: '—', label: 'Courses' },
  { value: '—', label: 'Learners' },
  { value: '—', label: 'Hours of content' },
];

// TODO: Confirm these business hours before publishing.
const BUSINESS_HOURS = 'Monday–Saturday, 10:00 AM – 6:00 PM IST';

const questions = [
  ['How do I start learning?', 'Create a student account and browse the course catalog. The course page shows the available payment and access options.'],
  ['Where is my Student ID?', 'After signing in, your Student ID appears in your learning dashboard and in Profile & security. Share it with the administrator when requesting manual course access.'],
  ['Can I pay online?', 'When available for a course, Razorpay appears among the payment options at checkout. Offline payments require administrator verification before course access begins.'],
  ['Can I continue where I left off?', 'Completed lessons are saved to your account. The course player opens your first incomplete lesson when you return.'],
  ['What happens when access is revoked?', 'You can no longer open premium course content. Your saved learning progress remains recorded and is available if access is restored.'],
  ['How do I recover my account?', 'Choose Forgot password on the sign-in page and follow the recovery instructions.'],
];
const faqJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: questions.map(([question, answer]) => ({
    '@type': 'Question', name: question, acceptedAnswer: { '@type': 'Answer', text: answer },
  })),
};

const offers = [
  { icon: Zap, title: 'Skill Boost Courses', text: 'Focused, practical skills you can apply right away.', track: 'SKILL_BOOST' },
  { icon: Layers, title: 'Professional Mastery', text: 'Deeper, in-depth programs for serious upskilling.', track: 'PROFESSIONAL_MASTERY' },
  { icon: Rocket, title: 'Career Launch', text: 'Structured, job-focused programs with real projects.', track: 'CAREER_LAUNCH' },
];
const reasons = [
  { icon: FolderKanban, text: 'Practical, project-based learning' },
  { icon: Clock, text: 'Learn at your own pace' },
  { icon: Award, text: 'Certificate on completion' },
  { icon: Wallet, text: 'Affordable, career-focused programs' },
];
const audiences = [
  { icon: GraduationCap, title: 'Students', text: 'Add practical, in-demand skills alongside your studies.' },
  { icon: UserRound, title: 'Fresh graduates', text: 'Build a project portfolio and get ready for your first role.' },
  { icon: Briefcase, title: 'Working professionals', text: 'Upskill or change direction without pausing your career.' },
];

const seo = {
  about: { title: 'About Us', path: '/about',
    description: 'Aspireedge Learning is the education and skill-development division of Aspireedge Private Limited, Bhubaneswar. Practical, project-based online courses for career-ready skills.' },
  faq: { title: 'FAQ', path: '/faq',
    description: 'Answers to common questions about Aspireedge Learning: getting started, your Student ID, online payments, course progress, access and account recovery.' },
  contact: { title: 'Contact Us', path: '/contact',
    description: 'Contact Aspireedge Learning for course, payment and account support. Email connect@aspireedgegroup.com or call +91 7205729525. Office in Bhubaneswar, Odisha.' },
};

export function Information({ page }: { page: 'faq' | 'about' | 'contact' }) {
  const title = { faq: 'Frequently asked questions', about: 'About Aspireedge Learning', contact: 'Contact Aspireedge Learning' }[page];

  return <><Seo {...seo[page]} jsonLd={page === 'faq' ? faqJsonLd : undefined}/><PublicHeader/><main className="academy-container academy-section public-content">
    <BrandLabel/>
    <h1>{title}</h1>
    {page === 'faq' && questions.map(([question, answer]) => <details className="academy-panel academy-faq" key={question}>
      <summary><strong>{question}</strong><ChevronDown size={18} aria-hidden="true"/></summary><p>{answer}</p>
    </details>)}
    {page === 'about' && <About/>}
    {page === 'contact' && <Contact/>}
  </main></>;
}

function About() {
  return <div className="info-page">
    <section className="academy-panel">
      <h2>Courses and career development</h2>
      <p>Aspireedge Learning is the education and skill-development division of Aspireedge Private Limited, a technology company based in Bhubaneswar, Odisha. We help students and professionals build practical, job-ready skills through online courses, real-world projects and professional training.</p>
      <div className="academy-actions">
        <Link className="primary-button inline-button" to="/courses">Explore courses</Link>
        <a className="academy-outline-button" href={groupLinks.home}>Visit Aspireedge Group</a>
      </div>
    </section>

    <section className="academy-panel info-mission" aria-labelledby="about-mission">
      <Target size={28} aria-hidden="true"/>
      <div>
        <h2 id="about-mission">Our mission</h2>
        <p>We make career-ready skills accessible and affordable through practical, project-based online learning, so anyone can build the skills that move their career forward.</p>
      </div>
    </section>

    <section className="info-section" aria-labelledby="about-offer">
      <h2 id="about-offer">What we offer</h2>
      <div className="course-track-grid">
        {offers.map(({ icon: Icon, title, text, track }) => <Link key={title} className="course-track-link" to={'/courses?track=' + track} viewTransition>
          <Icon size={21} aria-hidden="true"/>
          <strong>{title}</strong>
          <span>{text}</span><ArrowRight className="track-arrow" size={17} aria-hidden="true"/>
        </Link>)}
      </div>
    </section>

    <section className="info-section" aria-labelledby="about-why">
      <h2 id="about-why">Why choose us</h2>
      <ul className="info-feature-grid">
        {reasons.map(({ icon: Icon, text }) => <li key={text} className="academy-panel"><span className="info-icon"><Icon size={20} aria-hidden="true"/></span>{text}</li>)}
      </ul>
    </section>

    <section className="academy-panel" aria-labelledby="about-audience">
      <h2 id="about-audience">Who it's for</h2>
      <ul className="info-audience">
        {audiences.map(({ icon: Icon, title, text }) => <li key={title}>
          <span className="info-icon"><Icon size={20} aria-hidden="true"/></span>
          <div><strong>{title}</strong><p>{text}</p></div>
        </li>)}
      </ul>
    </section>

    <section className="info-section" aria-label="Aspireedge Learning in numbers">
      <dl className="info-stats">
        {ABOUT_STATS.map(({ value, label }) => <div key={label} className="academy-panel"><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
    </section>
  </div>;
}

function Contact() {
  const [error, setError] = useState('');

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const field = (name: string) => String(data.get(name) ?? '').trim();
    const [name, email, subject, message] = ['name', 'email', 'subject', 'message'].map(field);
    if (!name || !email || !subject || !message) { setError('Please fill in every field.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setError('Please enter a valid email address.'); return; }
    setError('');
    // There is no contact endpoint on the server, so the message opens in the visitor's email app.
    const body = `${message}\n\n— ${name}\n${email}`;
    window.location.href = `mailto:${EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  return <div className="info-page">
    <section className="academy-panel">
      <h2>Course and account support</h2>
      <p>For help with course access, include your Student ID and course title. Keep passwords and reset links private.</p>
      <div className="academy-actions">
        <a className="academy-outline-button" href={groupLinks.home}>Visit Aspireedge Group</a>
        <Link className="academy-outline-button" to="/faq">Read the FAQ</Link>
      </div>
    </section>

    <div className="info-contact-grid">
      <section className="academy-panel" aria-labelledby="contact-details">
        <h2 id="contact-details">Contact details</h2>
        <dl className="info-contact-list">
          <div><dt><Mail size={18} aria-hidden="true"/>Email</dt><dd><a href={'mailto:' + EMAIL}>{EMAIL}</a></dd></div>
          <div><dt><Phone size={18} aria-hidden="true"/>Phone</dt><dd><a href={'tel:' + PHONE.replace(/\s/g, '')}>{PHONE}</a></dd></div>
          <div><dt><MapPin size={18} aria-hidden="true"/>Office</dt><dd><address>{ADDRESS}</address></dd></div>
          <div><dt><Clock size={18} aria-hidden="true"/>Business hours</dt><dd>{BUSINESS_HOURS}</dd></div>
        </dl>
      </section>

      <section className="academy-panel" aria-labelledby="contact-form-title">
        <h2 id="contact-form-title">Send us a message</h2>
        <form className="info-contact-form" onSubmit={send}>
          <label>Full name<input name="name" autoComplete="name" required maxLength={120}/></label>
          <label>Email<input name="email" type="email" autoComplete="email" required maxLength={254}/></label>
          <label>Subject<input name="subject" required maxLength={150}/></label>
          <label>Message<textarea name="message" rows={5} required maxLength={2000}/></label>
          {error && <p className="info-form-error" role="alert">{error}</p>}
          <button className="primary-button inline-button" type="submit"><Send size={17} aria-hidden="true"/>Send message</button>
          <small>This opens your email app with your message ready to send to {EMAIL}.</small>
        </form>
      </section>
    </div>
  </div>;
}
