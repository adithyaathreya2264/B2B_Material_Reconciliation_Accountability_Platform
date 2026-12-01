import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Boxes, Check, ShieldCheck } from "lucide-react";
import styles from "./pricing.module.css";

export const metadata: Metadata = {
  title: "Pricing | Material Accountability",
  description: "Simple manufacturer-paid pricing, with free workshop participation. Explore the proposed Starter, Business and Pro plans.",
};
const plans = [
  { name: "Starter", price: "499", description: "A clear starting point for smaller operations.", capacity: ["3 workshops", "100 challans per month"], features: ["Material reconciliation", "Deadline monitoring", "Independent workshop records", "Discrepancy visibility and audit history"] },
  { name: "Business", price: "999", description: "More room for your processing network to grow.", capacity: ["15 workshops", "1,000 challans per month"], features: ["Everything in Starter", "Dispute investigation workflows", "Workshop-level material visibility", "Advanced reporting — planned"] },
  { name: "Pro", price: "2,499", description: "Designed for more complex manufacturing teams.", capacity: ["Unlimited workshops", "Expanded team workflows — planned"], features: ["Everything in Business", "Multiple employees — planned", "Approval workflows — planned", "ERP integrations — planned"] },
];
const faqs = [
  ["Do workshops need to pay?", "No. The proposed subscription is paid by the manufacturer. Workshops participate through scoped shared links without a paid account."],
  ["Can I purchase a subscription today?", "Not yet. This is a preview of the proposed monthly plans. Checkout, subscription billing and plan limits are not active in the current application. Creating a workspace does not start a paid subscription."],
  ["Are security and reconciliation limited to higher plans?", "Core reconciliation, discrepancy visibility and essential security are intended for every paid tier. The current application does not restrict these capabilities by plan."],
  ["Is Claude included in the price?", "Claude is an optional external connection using your own Claude account. These proposed prices do not include a Claude subscription. Manual material workflows work independently of Claude."],
  ["Are all Pro features available now?", "No. Team access, approval workflows and ERP integrations are planned capabilities. They are labelled above and are not available as paid upgrades today."],
];
export default function PricingPage() {
  return <div className={styles.page}>
    <header className={styles.header}><Link href="/" className={styles.brand} aria-label="Material Accountability home"><span className={styles.mark}><Boxes size={23} aria-hidden="true" /></span><span>Material<span className={styles.brandSubtitle}>Accountability</span></span></Link><Link href="/sign-in" className={styles.signIn}>Sign in <ArrowRight size={15} aria-hidden="true" /></Link></header>
    <main id="main" className={styles.main}>
      <div className={styles.hero}><span className={styles.eyebrow}>SIMPLE PLANS. CLEAR ACCOUNTABILITY.</span><h1>Every piece accounted for.<br /><span>At every stage of growth.</span></h1><p>One shared view of what left, what came back, and what needs your attention. Manufacturers subscribe. Workshops participate free.</p><span className={styles.preview}>Pricing preview · subscriptions coming later</span></div>
      <section className={styles.plans} aria-label="Proposed monthly pricing plans">{plans.map(plan => <article className={`${styles.card} ${plan.name === "Business" ? styles.featured : ""}`} key={plan.name}>{plan.name === "Business" && <div className={styles.recommendation}>FOR GROWING OPERATIONS</div>}<div className={styles.planIntro}><h2>{plan.name}</h2><p>{plan.description}</p></div><div className={styles.price}><span aria-hidden="true">₹</span>{plan.price}<span className={styles.period}>/ month</span></div><p className={styles.billing}>Proposed price per manufacturer organization</p><Link href="/sign-up" className={`${styles.cta} ${plan.name === "Business" ? styles.primary : ""}`}>Explore the platform <ArrowRight size={16} aria-hidden="true" /></Link><div className={styles.capacity}>{plan.capacity.map(item => <div key={item}>{item}</div>)}</div><ul className={styles.features}>{plan.features.map(feature => <li key={feature}><Check size={16} aria-hidden="true" /><span>{feature}</span></li>)}</ul></article>)}</section>
      <p className={styles.disclosure}>Indicative pricing from the product plan, subject to validation and change. Limits describe proposed tiers; they are not enforced in the current release. No payment is collected here.</p>
      <section className={styles.included} aria-label="Core principles across plans"><ShieldCheck size={23} aria-hidden="true" /><div><h2>Accountability is the foundation.</h2><p>Independent workshop statements, human-confirmed receipts, exact material balances and a retained correction history are at the heart of the platform.</p></div><Link href="/dashboard">Open your workspace <ArrowRight size={16} aria-hidden="true" /></Link></section>
      <section className={styles.faq} aria-labelledby="pricing-questions"><div><span className={styles.eyebrow}>A FEW THINGS TO KNOW</span><h2 id="pricing-questions">Straight answers.<br />No small-print surprises.</h2></div><div>{faqs.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</div></section>
    </main><footer className={styles.footer}><span>Material Accountability · Every piece accounted for.</span><Link href="/sign-in">Go to the application <ArrowRight size={14} aria-hidden="true" /></Link></footer>
  </div>;
}
