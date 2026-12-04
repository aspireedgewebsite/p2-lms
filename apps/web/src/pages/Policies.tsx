import { PublicHeader } from './Public';

const policies = {
  privacy: {
    title: 'Privacy Policy',
    text: 'Account details, course activity and payment references support enrolment, learning progress, certificates and account support. Contact us for questions about your information or to request access, correction or deletion.',
  },
  terms: {
    title: 'Terms & Conditions',
    text: 'Course access is for the registered student and depends on the access terms shown for the course. Keep your account credentials private and contact support if your account or course access is affected.',
  },
  refund: {
    title: 'Refund & Cancellation Policy',
    text: 'Contact us with your order reference, the course name and the reason for your request. Refund eligibility, cancellation windows and processing times are pending legal review.',
  },
};

export function PolicyPage({ policy }: { policy: keyof typeof policies }) {
  const { title, text } = policies[policy];
  return <><PublicHeader/><main className="academy-container academy-section public-content">
    <h1>{title}</h1>
    <section className="academy-panel">
      <p><strong>DRAFT — review by legal</strong></p>
      <p>{text}</p>
      <p>Contact <a href="mailto:connect@aspireedgegroup.com">connect@aspireedgegroup.com</a>.</p>
    </section>
  </main></>;
}
