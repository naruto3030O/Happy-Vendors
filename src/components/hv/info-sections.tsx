/**
 * Shared content blocks for the supplier landing page, the empty "My application" page and Help:
 * "Keep these ready", "How it works" and the FAQs.
 */
import { SLOT_CARD, SlotIcon } from "./brand";

const READY = ["gst_certificate", "pan_card", "cancelled_cheque", "incorporation_certificate"] as const;

export function KeepTheseReady({ id, headingLevel: H = "h2" }: { id?: string; headingLevel?: "h2" | "h3" }) {
  return (
    <section id={id} aria-labelledby={id ? `${id}-h` : undefined} className="scroll-mt-28">
      <H id={id ? `${id}-h` : undefined} className="text-2xl font-semibold text-ink md:text-[30px]">Keep these ready</H>
      <p className="mt-2 text-base text-ink md:text-xl">Have these basic legal documents handy before starting</p>
      <ul className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {READY.map((slot) => (
          <li key={slot} className="flex items-center gap-4 rounded-full bg-lilac py-4 pr-6 pl-5">
            <SlotIcon slot={slot} />
            <span className="grid">
              <span className="text-lg font-medium text-ink md:text-xl">{SLOT_CARD[slot].title.replace("Incorporation certificate", "Incorporation cert")}</span>
              <span className="text-sm text-ink md:text-base">{SLOT_CARD[slot].sub}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-6 text-base text-ink md:text-lg">PDF, JPG or a clear phone photo. Up to 10 MB each. Incorporation certificate for companies and LLPs; Udyam certificate only if you are an MSME.</p>
    </section>
  );
}

const STEPS = [
  { n: "01", title: "Upload documents", text: "We read them and fill your form automatically." },
  { n: "02", title: "AI checks", text: "Automated checks usually take under a minute. Our team confirms the result." },
  { n: "03", title: "Get verified", text: "Our team confirms, and you’re ready to work with us." },
];

export function HowItWorks({ id, headingLevel: H = "h2" }: { id?: string; headingLevel?: "h2" | "h3" }) {
  return (
    <section id={id} aria-labelledby={id ? `${id}-h` : undefined} className="scroll-mt-28">
      <H id={id ? `${id}-h` : undefined} className="text-2xl font-semibold text-ink md:text-[30px]">How it works</H>
      <p className="mt-2 text-base text-ink md:text-xl">Three simple steps to start receiving purchase orders</p>
      <ol className="mt-8 grid gap-8 md:grid-cols-3">
        {STEPS.map((s) => (
          <li key={s.n}>
            <span aria-hidden className="block text-5xl font-semibold text-brand md:text-[60px]">{s.n}</span>
            <p className="mt-2 text-xl font-medium text-ink md:text-2xl">{s.title}</p>
            <p className="mt-1 text-base text-ink md:text-xl">{s.text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

const FAQS: { q: string; a: string }[] = [
  { q: "How long does it take?", a: "About 10 minutes to fill in. Our automated checks usually finish in under a minute, then our team confirms your application — we show you the expected time on your status page." },
  { q: "Do I need a password?", a: "No. We email you a one-time sign-in link each time. Your application is saved as you go, so you can continue on any device." },
  { q: "Can I type my details instead of uploading?", a: "You type or confirm every detail yourself — our AI only fills in what it can read from your documents. The documents themselves are needed: we check what you type against them." },
  { q: "What if something doesn’t match?", a: "We tell you exactly what to fix — for example “The GSTIN you entered doesn’t match your GST certificate”. You change only those items and resubmit; everything else stays saved." },
  { q: "Is my bank account number safe?", a: "It is stored encrypted and we only ever show its last 4 digits. Every document is kept private and is only seen by our verification team." },
  { q: "I’m a micro or small enterprise (MSME). Does that matter?", a: "Add your Udyam number and certificate. Once verified, payments to micro and small enterprises follow the MSME payment terms." },
];

export function Faqs({ id, headingLevel: H = "h2" }: { id?: string; headingLevel?: "h2" | "h3" }) {
  return (
    <section id={id} aria-labelledby={id ? `${id}-h` : undefined} className="scroll-mt-28">
      <H id={id ? `${id}-h` : undefined} className="text-2xl font-semibold text-ink md:text-[30px]">FAQs</H>
      <div className="mt-6 divide-y divide-dashed divide-[#BDBDBD] border-y border-dashed border-[#BDBDBD]">
        {FAQS.map((f) => (
          <details key={f.q} className="group py-5">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-lg font-medium text-ink md:text-xl [&::-webkit-details-marker]:hidden">
              {f.q}
              <span aria-hidden className="text-2xl leading-none text-link transition-transform group-open:rotate-45">+</span>
            </summary>
            <p className="mt-3 max-w-4xl text-base text-ink/90 md:text-lg">{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
