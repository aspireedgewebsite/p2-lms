import { Link } from 'react-router-dom';
import { ADDRESS, BRAND, CIN, COMPANY, EMAIL, GRIEVANCE_OFFICER, LAST_UPDATED, PHONE } from '../lib/legalDetails';
import { PublicHeader } from './Public';
import { Seo } from '../components/Seo';

function EmailLink() {
  return <a href={'mailto:' + EMAIL}>{EMAIL}</a>;
}

function CompanyContact() {
  return <>
    <h2>Contact</h2>
    <p>{COMPANY}, {ADDRESS}. Email: <EmailLink/>. Phone: <a href={'tel:' + PHONE.replaceAll(' ', '')}>{PHONE}</a>.</p>
    {CIN && <p>CIN: {CIN}</p>}
  </>;
}

function PrivacyPolicy() {
  return <>
    <h2>Information we collect</h2>
    <ul>
      <li>Account details: name, email, mobile number, gender, and an encrypted password.</li>
      <li>Learning data: courses accessed, progress, quiz/assignment activity, certificates.</li>
      <li>Payment information: payment status and transaction references. Card/UPI/bank details are processed directly by Razorpay; we do not store full card or bank details.</li>
      <li>Technical data: IP address, device/browser info, and usage logs for security and performance.</li>
    </ul>
    <h2>How we use your information</h2>
    <p>To create and manage your account, provide course access, track progress, issue certificates, process payments, provide support, send service-related messages, improve the Platform, and meet legal obligations.</p>
    <h2>Legal basis</h2>
    <p>We process data based on your consent, to perform our contract with you, and for legal and security obligations. You may withdraw consent by contacting us, which may limit Platform use.</p>
    <h2>Sharing</h2>
    <p>We do not sell your data. We share it only with Razorpay (payments), our hosting/email/storage providers under confidentiality obligations, and authorities where required by law.</p>
    <h2>Retention</h2>
    <p>We keep data while your account is active and as needed to provide services, then for any period required by law, after which it is deleted or anonymised.</p>
    <h2>Your rights</h2>
    <p>Subject to law, you may request access to, correction of, or deletion of your data, and withdraw consent, by emailing <EmailLink/>.</p>
    <h2>Security</h2>
    <p>We use reasonable measures including encryption in transit, access controls and secure hosting. No system is completely secure and we cannot guarantee absolute security.</p>
    <h2>Cookies</h2>
    <p>We use essential cookies to keep you signed in and operate the Platform.</p>
    <h2>Children</h2>
    <p>The Platform is for users aged 18+, or minors with parental/guardian consent and supervision.</p>
    <h2>Changes</h2>
    <p>We may update this policy; changes take effect when posted with a new &quot;Last updated&quot; date.</p>
    <h2>Grievance Officer</h2>
    <p>Name: {GRIEVANCE_OFFICER}. Email: <EmailLink/>.<br/>Address: {COMPANY}, {ADDRESS}.</p>
    {CIN && <p>CIN: {CIN}</p>}
  </>;
}

function TermsAndConditions() {
  return <>
    <h2>Eligibility &amp; account</h2>
    <p>Provide accurate information and be at least 18, or use the Platform with parental/guardian consent. Keep your credentials confidential; you are responsible for activity under your account and must notify us of any unauthorised use.</p>
    <h2>Courses &amp; access</h2>
    <p>On successful enrolment and payment, you receive access to the course for personal, non-commercial learning, tied to your account and not to be shared. Content and schedules may be updated over time.</p>
    <h2>Payments</h2>
    <p>Fees are shown per course in Indian Rupees. Online payments are processed by Razorpay. Offline requests (where offered) are activated only after we verify payment. Taxes apply as per law. All fees are non-refundable; please see our <Link to="/refund">Refund &amp; Cancellation Policy</Link>.</p>
    <h2>Certificates</h2>
    <p>Issued on successful completion and verifiable on the Platform; they confirm completion only.</p>
    <h2>No guarantee of employment</h2>
    <p>Courses and career-support features are for skill development. We do not guarantee any job, placement, internship, income or specific outcome.</p>
    <h2>Intellectual property</h2>
    <p>All content and the Platform are the property of {COMPANY} or its licensors. You may not copy, download (except where expressly allowed), record, share, resell, publicly display or create derivative works. Violations may lead to suspension.</p>
    <h2>Acceptable use</h2>
    <p>Do not misuse the Platform, attempt unauthorised access, share accounts/content, upload harmful code, or disrupt the service.</p>
    <h2>Suspension &amp; termination</h2>
    <p>We may suspend or terminate accounts that breach these Terms. You may stop using the Platform at any time.</p>
    <h2>Limitation of liability</h2>
    <p>The Platform and content are provided &quot;as is&quot;. To the maximum extent permitted by law, {COMPANY} is not liable for indirect or consequential loss, and our total liability for any claim relating to a course shall not exceed the amount you paid for that course.</p>
    <h2>Governing law</h2>
    <p>Governed by the laws of India; courts at Bhubaneswar, Odisha have exclusive jurisdiction, subject to applicable consumer-protection rights.</p>
    <CompanyContact/>
  </>;
}

function RefundPolicy() {
  return <>
    <h2>No-refund policy</h2>
    <p>Our courses are digital products delivered online, and access is granted immediately after a successful payment. Because the content becomes available to you right away, all payments are final and non-refundable. By completing a purchase, you acknowledge and agree that you are not entitled to a refund once course access has been granted.</p>
    <h2>Cancellation</h2>
    <p>You may cancel an enrolment request only before course access has been granted. Once access is granted, the enrolment is considered fulfilled and cannot be cancelled or refunded.</p>
    <h2>Exceptions</h2>
    <p>Refunds are issued only where required by applicable law, or in the following cases where no service was actually delivered:</p>
    <ul>
      <li>a duplicate payment for the same course; or</li>
      <li>a payment that was deducted but course access was not granted and could not be resolved.</li>
    </ul>
    <h2>How to request (exceptions only)</h2>
    <p>For a duplicate charge or a failed-but-deducted payment, email <EmailLink/> with your name, Student ID, course name and transaction reference within 7 days of the transaction. We respond within 3 business days.</p>
    <h2>Processing</h2>
    <p>Approved exception refunds are made to the original payment method via Razorpay, typically within 5–10 business days depending on your bank.</p>
    <CompanyContact/>
  </>;
}

const policies = {
  privacy: {
    title: 'Privacy Policy',
    introduction: <p>{BRAND}, a unit of {COMPANY} (&quot;we&quot;, &quot;us&quot;, &quot;our&quot;), operates lms.aspireedgegroup.com. This policy explains how we handle your personal data, in line with India's Digital Personal Data Protection Act, 2023 and the Information Technology Act, 2000.</p>,
    Content: PrivacyPolicy,
  },
  terms: {
    title: 'Terms & Conditions',
    introduction: <p>These Terms govern your use of lms.aspireedgegroup.com, operated by {COMPANY}. By creating an account or using the Platform, you agree to these Terms.</p>,
    Content: TermsAndConditions,
  },
  refund: {
    title: 'Refund & Cancellation Policy',
    introduction: null,
    Content: RefundPolicy,
  },
};

const policySeo: Record<keyof typeof policies, string> = {
  privacy: 'How Aspireedge Learning collects, uses and protects your personal information when you browse, register and learn online.',
  terms: 'The terms and conditions for using Aspireedge Learning online courses, student accounts, payments and certificates.',
  refund: 'Refund and cancellation policy for Aspireedge Learning online course purchases, including eligibility and how to request a refund.',
};
export function PolicyPage({ policy }: { policy: keyof typeof policies }) {
  const { title, introduction, Content } = policies[policy];
  return <><Seo title={title} description={policySeo[policy]} path={'/' + policy}/><PublicHeader/><main className="academy-container academy-section public-content">
    <h1>{title}</h1>
    <article className="academy-panel space-y-3 [&_a]:text-[#0752cc] [&_a]:underline [&_h2:not(:first-child)]:mt-6 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-6">
      {introduction}
      <p>Last updated: {LAST_UPDATED}</p>
      <Content/>
    </article>
  </main></>;
}
