import { Link } from 'react-router-dom';

const UPDATED = '6 December 2026';
const CONTACT_EMAIL = 'mandankhan0098@gmail.com';

/** Public privacy policy (required by Google Play). Keep in sync with the Play Console Data safety form. */
export function PrivacyPolicy() {
  return (
    <div className="min-h-full bg-white">
      <article className="mx-auto max-w-3xl px-4 py-10 text-[15px] leading-relaxed text-slate-700 [&_h2]:mt-8 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-slate-900 [&_li]:ml-5 [&_li]:list-disc [&_p]:mt-3 [&_ul]:mt-2">
        <h1 className="text-2xl font-bold text-slate-900">Privacy Policy — Ghauri Town Services</h1>
        <p className="text-sm text-slate-500">Last updated: {UPDATED}</p>

        <p>
          Ghauri Town Services (“we”, “the plant”) runs the Ghauri Town Services mobile app, which lets residents of Ghauri Town
          book water tankers, see their account (khata) and send payment proofs. This policy explains what we collect, why, and your choices.
        </p>

        <h2>What we collect</h2>
        <ul>
          <li><b>Google account basics</b> — your email address and Google account ID, used only to sign you in.</li>
          <li><b>Household details you enter</b> — name, mobile number, phase, street, house number and portion (if any).</li>
          <li><b>Bookings and account history</b> — tanker bookings, delivery status, charges, payments and monthly invoices.</li>
          <li><b>Payment proofs</b> — screenshots and transaction reference numbers you upload when you report an online payment.</li>
          <li><b>Device notification token</b> — so we can send booking and payment notifications to your phone. It is removed when you sign out or delete your account.</li>
          <li><b>Basic technical logs</b> — kept by our hosting providers for security and troubleshooting.</li>
        </ul>
        <p>We do not collect your location, contacts, photos other than the screenshots you choose, or any advertising identifiers. The app has no ads and no third-party analytics.</p>

        <h2>Why we use it</h2>
        <ul>
          <li>To verify that you are a resident (the plant may contact you on WhatsApp or by phone to confirm your number and address).</li>
          <li>To schedule and deliver tankers, and to contact you about your delivery.</li>
          <li>To keep an accurate record of charges and payments, and to check payment proofs.</li>
          <li>To send you notifications about your bookings, payments and invoices.</li>
        </ul>

        <h2>Who can see it</h2>
        <p>
          Only you and the plant's authorised administrators. We do not sell or share your data with anyone for marketing.
          Data is stored with our service providers, who process it on our behalf: <b>Supabase</b> (database, sign-in and file storage)
          and <b>Google Firebase</b> (push notifications and website hosting). Data is encrypted in transit (HTTPS) and payment screenshots are kept in private storage that only you (when uploading) and the plant's administrators can reach.
        </p>

        <h2>How long we keep it</h2>
        <ul>
          <li>Account and booking records are kept while your account is active.</li>
          <li>Financial records (charges, payments, invoices) are kept as long as needed for the plant's accounts. After your details are erased they are kept only as anonymous totals.</li>
          <li>Payment screenshots are deleted automatically 90 days after the plant has checked them (the payment itself stays in your khata). Screenshots you upload but never send are deleted within a day.</li>
          <li>In-app notifications are deleted after 180 days.</li>
          <li>When you delete your account, your screenshots are deleted straight away. If money was still owed, they are deleted within a day of your details being erased (see below).</li>
        </ul>

        <h2>Deleting your account</h2>
        <p>
          You can delete your account at any time from the app (More → Delete my account) or on the web at{' '}
          <Link to="/delete-account" className="text-brand-600 underline">this page</Link>. When you delete your account:
        </p>
        <ul>
          <li>Your sign-in is removed and upcoming bookings are cancelled.</li>
          <li>If you owe nothing, your name, phone number and address are erased and your records are kept only as anonymous totals.</li>
          <li>If money is still owed (or a tanker is on its way to you), the plant keeps your household and account record until it is settled, but you can no longer sign in. Once nothing is owed and there has been no delivery or payment for 30 days, your name, phone number, address and payment screenshots are erased automatically.</li>
          <li>If your registration was never approved, everything is removed.</li>
        </ul>

        <h2>Children</h2>
        <p>The app is meant for adult household members who manage tanker orders. It is not directed at children.</p>

        <h2>Changes</h2>
        <p>If we change this policy we will update the date above and, for important changes, tell you in the app.</p>

        <h2>Contact</h2>
        <p>Questions or requests about your data: <a className="text-brand-600 underline" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.</p>
      </article>
    </div>
  );
}
