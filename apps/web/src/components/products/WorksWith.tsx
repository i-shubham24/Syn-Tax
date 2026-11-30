/**
 * "Works with" strip for a product page: the checks that pass work between SynTax products for the
 * same client. Each line is a check that runs in the product today (packages/tax-engine/src/links),
 * written as what the person sees, not how it is built.
 */
type Product = 'GST' | 'TDS' | 'Sign' | 'Desk' | 'Income tax' | 'Billing' | 'Bank';

interface Flow {
  from: Product;
  to: Product;
  what: string;
}

export const FLOWS: Flow[] = [
  { from: 'GST', to: 'TDS', what: 'Contractor, rent, professional and commission bills in the purchase register are checked against the TDS deductee register, with the section 393 threshold and rate.' },
  { from: 'TDS', to: 'Income tax', what: 'When one of your clients deducts TDS on another, the credit shows up in the receiving client’s return before Form 26AS does.' },
  { from: 'GST', to: 'Income tax', what: 'The year’s turnover from GSTR-3B, across every GSTIN on the PAN, is set against the turnover in the return.' },
  { from: 'Billing', to: 'GST', what: 'Invoices raised after the last send to GSTR-1 are flagged before you file.' },
  { from: 'Bank', to: 'TDS', what: 'Tax payments in a bank statement with no matching challan are handed to GST or TDS so the credit is not lost.' },
  { from: 'GST', to: 'Sign', what: 'Client-approved returns from GST and TDS wait in one signing list, with the certificate that will sign each one.' },
];

export function WorksWith({ product, titleId }: { product: Product; titleId: string }) {
  // Desk is the shared client list every check relies on, so it lists them all.
  const mine = product === 'Desk' ? FLOWS : FLOWS.filter((f) => f.from === product || f.to === product);
  if (mine.length === 0) return null;
  return (
    <section className="mx-auto max-w-[1380px] px-4 py-12 sm:px-10 sm:py-16" aria-labelledby={titleId}>
      <div className="grid gap-10 lg:grid-cols-12">
        <div className="lg:col-span-4">
          <h2 id={titleId} className="max-w-[22rem] text-[clamp(28px,2.8vw,40px)] font-normal leading-[1.14] tracking-[-0.035em] text-ink">
            Works with the rest of SynTax.
          </h2>
          <p className="mt-4 max-w-[22rem] text-[15px] leading-[1.6] text-ink-soft">
            One client list means a fact found in one product is checked where it matters in another, and lands in that product&rsquo;s inbox for a person to act on.
          </p>
        </div>
        <ul className="grid gap-px overflow-hidden rounded-[22px] bg-hairline sm:grid-cols-2 lg:col-span-8">
          {mine.map((f) => (
            <li key={`${f.from}-${f.to}`} className="bg-white p-6">
              <p className="flex items-center gap-2 text-[12.5px] font-medium">
                <span className={`rounded-full px-2.5 py-0.5 ${f.from === product ? 'bg-ink text-white' : 'bg-sky-pale text-ink'}`}>{f.from}</span>
                <span aria-label="to" className="text-ink/40">
                  &rarr;
                </span>
                <span className={`rounded-full px-2.5 py-0.5 ${f.to === product ? 'bg-ink text-white' : 'bg-mint-pale text-ink'}`}>{f.to}</span>
              </p>
              <p className="mt-3 text-[14.5px] leading-[1.6] text-ink/80">{f.what}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
