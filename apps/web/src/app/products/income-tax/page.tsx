import type { Metadata } from 'next';
import { SiteNav } from '../../../components/landing/SiteNav';
import { LandingFooter } from '../../../components/landing/LandingFooter';
import { PriceClose, RulesPanel, StairSteps, SuiteHero } from '../../../components/products/ProductSections';
import { WorksWith } from '../../../components/products/WorksWith';
import { JsonLd } from '../../../components/seo/JsonLd';
import { buildPageMetadata, SEO_PAGES } from '../../../seo/meta';
import { buildBreadcrumbSchema } from '../../../seo/schema';

export const metadata: Metadata = buildPageMetadata(SEO_PAGES.incomeTax);

/** A return, the way the screen lays it out: both regimes side by side, the lower one chosen. */
function RegimeCard() {
  const rows: Array<[string, string, string]> = [
    // Worked with the tax engine: Rs 18.4 lakh salary; 80C, 80D and NPS in the old regime.
    ['Salary after standard deduction', '17,65,000', '17,90,000'],
    ['80C, 80D and NPS', '0', '2,25,000'],
    ['Total income', '17,65,000', '15,65,000'],
    ['Tax with cess', '1,59,120', '2,93,280'],
    ['TDS already paid', '1,92,000', '1,92,000'],
  ];
  return (
    <figure className="w-full max-w-[460px] rounded-[22px] bg-white p-5 shadow-[0_24px_60px_-28px_rgba(20,20,22,0.35)] ring-1 ring-hairline">
      <figcaption className="flex items-center justify-between gap-2 text-[12.5px] text-ink-soft">
        <span>Sample salaried client, AY 2026-27</span>
        <span className="shrink-0 whitespace-nowrap rounded-full bg-mint px-2.5 py-0.5 text-[11px] font-semibold text-ink">New regime lower</span>
      </figcaption>
      <table className="mt-4 w-full text-[13px]">
        <thead>
          <tr className="text-left text-ink-soft">
            <th className="pb-2 font-medium" />
            <th className="pb-2 pl-3 text-right font-medium">New</th>
            <th className="pb-2 pl-3 text-right font-medium">Old</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-hairline">
          {rows.map(([k, a, b]) => (
            <tr key={k}>
              <td className="py-2 pr-2 text-ink/75">{k}</td>
              <td className="py-2 pl-3 text-right whitespace-nowrap tabular-nums text-ink">₹{a}</td>
              <td className="py-2 pl-3 text-right whitespace-nowrap tabular-nums text-ink/55">₹{b}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 rounded-[12px] bg-sky-pale px-3 py-2 text-[12.5px] text-ink">Refund due under the new regime: ₹32,880</p>
    </figure>
  );
}

const YEAR = [
  { when: 'Start of the season', title: 'Carry last year forward', body: 'Read last year’s return JSON for the client’s details, losses brought forward and recurring schedules.' },
  { when: 'As papers arrive', title: 'Read the statements', body: 'Form 16, Form 26AS and AIS, and capital gains reports from Zerodha, Groww, CAMS and KFintech, read in the browser and not stored.' },
  { when: 'Before the client meeting', title: 'Both regimes, one screen', body: 'Old and new regime worked side by side with surcharge, rebate and special-rate income, and the 234B and 234C interest.' },
  { when: 'When it is approved', title: 'JSON for the portal', body: 'ITR-1 to ITR-6 JSON checked against the Department’s schema, ready to upload on the e-filing portal.' },
];

const RULES = [
  { rule: 'Filing', what: 'You upload the JSON on the e-filing portal yourself. SynTax does not file returns on the portal for you.' },
  { rule: 'Forms', what: 'ITR-1 to ITR-6 and ITR-U. ITR-7, and the tax audit report forms, are not covered yet.' },
  { rule: 'Statements', what: 'Form 16, 26AS, AIS and broker files are read in your browser tab. They are not uploaded or kept, and PANs are shown masked.' },
  { rule: 'Figures', what: 'Every imported figure stays editable and is shown next to where it came from, so you check it before it goes into the return.' },
  { rule: 'Year', what: 'Assessment years 2022-23 to 2026-27, under the Income-tax Act, 1961. Tax year 2026-27 returns under the 2025 Act follow when the forms are notified.' },
];

export default function IncomeTaxProductPage() {
  return (
    <>
      <JsonLd
        data={buildBreadcrumbSchema([
          { name: 'Products', path: '/products/income-tax' },
          { name: 'SynTax Income tax', path: '/products/income-tax' },
        ])}
      />
      <SiteNav />
      <main className="bg-white">
        <SuiteHero
          suite="SynTax Income tax"
          titleId="itr-hero-title"
          title="Returns that already know the client."
          body={
            <p>
              Income-tax returns on the same client list as GST and TDS. Last year&rsquo;s return, the statements and the firm&rsquo;s own GST and TDS records feed the
              computation, and you check every figure before it goes in.
            </p>
          }
          price="In every all-in-one plan, no limit on returns"
          visual={<RegimeCard />}
        />

        <StairSteps
          titleId="itr-year-title"
          title="A return, from papers to portal."
          aside="The order a CA office already works in. Nothing is filed for you; the last step is a JSON you upload."
          steps={YEAR}
        />

        <WorksWith product="Income tax" titleId="works-with-title" />

        <RulesPanel titleId="itr-rules-title" title="What it does, and what it does not." rules={RULES} />

        <PriceClose
          titleId="itr-close-title"
          title="Try a return on the sample firm."
          body="The sample firm has clients with GST and TDS already set up, so you can see turnover and TDS credit arrive in the return."
        />
      </main>
      <LandingFooter />
    </>
  );
}
