'use client';

import Link from 'next/link';

import React, { useState, useEffect } from 'react';
import {
  Receipt,
  Search,
  Filter,
  Plus,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Play,
  FileCheck2,
  X,
  Copy,
  ChevronLeft,
  ChevronRight,
  ShieldCheck,
  Send,
  Building,
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { GstHome } from '../../../components/suite/SuiteHomes';

interface InvoiceRow {
  id: string;
  docNum: string;
  docDate: string;
  counterparty: string;
  gstin: string;
  pos: string;
  taxableValue: number;
  rate: string;
  cgst: number;
  sgst: number;
  igst: number;
  status: 'FILED' | 'PENDING' | 'MISMATCH' | 'RECONCILED';
  statusLabel: string;
}

const SAMPLE_INVOICES: InvoiceRow[] = [
  {
    id: 'row-1',
    docNum: 'INV/26-27/084',
    docDate: '2025-11-04',
    counterparty: 'Jalandhar Forgings Ltd',
    gstin: '03BBBBB9999B1Z1',
    pos: 'Punjab (03)',
    taxableValue: 150000.0,
    rate: '18%',
    cgst: 13500.0,
    sgst: 13500.0,
    igst: 0.0,
    status: 'FILED',
    statusLabel: 'Filed',
  },
  {
    id: 'row-2',
    docNum: 'INV/26-27/085',
    docDate: '2025-11-06',
    counterparty: 'Apex Cloud Solutions Delhi',
    gstin: '07BBBPG4512D1ZR',
    pos: 'Delhi (07)',
    taxableValue: 250000.0,
    rate: '18%',
    cgst: 0.0,
    sgst: 0.0,
    igst: 45000.0,
    status: 'RECONCILED',
    statusLabel: 'Matched',
  },
  {
    id: 'row-3',
    docNum: 'INV/26-27/086',
    docDate: '2025-11-08',
    counterparty: 'Golden Temple Roadways Transport',
    gstin: '03CCCPM8891B1Z2',
    pos: 'Punjab (03)',
    taxableValue: 95000.0,
    rate: '12%',
    cgst: 5700.0,
    sgst: 5700.0,
    igst: 0.0,
    status: 'PENDING',
    statusLabel: 'IMS Pending',
  },
  {
    id: 'row-4',
    docNum: 'CRN/26-27/012',
    docDate: '2025-11-10',
    counterparty: 'Amritsar Textile Mill Supplier',
    gstin: '03AAACA1294F1Z3',
    pos: 'Punjab (03)',
    taxableValue: -20000.0,
    rate: '18%',
    cgst: -1800.0,
    sgst: -1800.0,
    igst: 0.0,
    status: 'MISMATCH',
    statusLabel: 'Mismatch',
  },
  {
    id: 'row-5',
    docNum: 'INV/26-27/087',
    docDate: '2025-11-11',
    counterparty: 'Ludhiana Machinery Spares',
    gstin: '03AAECN9912A1ZX',
    pos: 'Punjab (03)',
    taxableValue: 85000.0,
    rate: '18%',
    cgst: 7650.0,
    sgst: 7650.0,
    igst: 0.0,
    status: 'RECONCILED',
    statusLabel: 'Matched',
  },
];

export default function MasterInvoicesPage() {
  const { user, authFetch } = useAuth();
  const [rows, setRows] = useState<InvoiceRow[]>(SAMPLE_INVOICES);
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedRowId, setSelectedRowId] = useState<string>('row-1');
  const [showSignModal, setShowSignModal] = useState<boolean>(false);
  const dialogCloseRef = React.useRef<HTMLButtonElement>(null);
  // The dialog takes focus when it opens and closes on Escape.
  useEffect(() => {
    if (!showSignModal) return;
    dialogCloseRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setShowSignModal(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showSignModal]);
  const [auditNote, setAuditNote] = useState<string>('Pre-filing GSTR-3B reconciliation verified by Senior Partner.');
  const [cashOffsetInput, setCashOffsetInput] = useState<string>('24150.00');
  const [filingFeedback, setFilingFeedback] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadSales() {
      try {
        const res = await authFetch('/api/v1/gst/sales');
        if (!res.ok) return;
        const json = await res.json();
        if (!cancelled && json.data && json.data.invoices && json.data.invoices.length > 0) {
          const mapped: InvoiceRow[] = json.data.invoices.map((inv: any) => ({
            id: inv.id,
            docNum: inv.invoiceNum,
            docDate: inv.invoiceDate,
            counterparty: inv.customerName,
            gstin: inv.customerGstin || '03AAFCP4821K1Z5',
            pos: `State (${inv.pos})`,
            taxableValue: parseFloat(inv.taxableValue),
            rate: inv.igstAmount !== '0.00' ? '5%' : '5%',
            cgst: parseFloat(inv.cgstAmount),
            sgst: parseFloat(inv.sgstAmount),
            igst: parseFloat(inv.igstAmount),
            status: inv.status || 'FILED',
            statusLabel: inv.status === 'FILED' ? 'Filed' : 'Validated',
          }));
          setRows(mapped);
          if (mapped.length > 0) setSelectedRowId(mapped[0].id);
        }
      } catch {
        // preserve initial sample
      }
    }
    loadSales();
    return () => {
      cancelled = true;
    };
  }, [authFetch]);

  const selectedRow = rows.find((r) => r.id === selectedRowId) || rows[0];

  const filteredRows = rows.filter((row) => {
    if (filterStatus === 'PENDING' && row.status !== 'PENDING') return false;
    if (filterStatus === 'RECONCILED' && row.status !== 'RECONCILED') return false;
    if (filterStatus === 'FILED' && row.status !== 'FILED') return false;
    if (filterStatus === 'MISMATCH' && row.status !== 'MISMATCH') return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        row.docNum.toLowerCase().includes(q) ||
        row.counterparty.toLowerCase().includes(q) ||
        row.gstin.toLowerCase().includes(q)
      );
    }
    return true;
  });


  return (
    <div className="space-y-4 max-w-[1600px] mx-auto font-sans">
      <GstHome />

      <h2 className="pt-4 text-[15px] font-semibold text-pos-ink">Sales register</h2>
      
      {/* 1. Filter Toolbar Row */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-pos-surface p-3 sm:p-4 rounded-2xl border border-pos-line shadow-sm">
        
        {/* Left Segmented Status Filter Buttons */}
        <div className="flex items-center gap-1.5 overflow-x-auto text-xs">
          {[
            { id: 'ALL', label: 'All Returns' },
            { id: 'PENDING', label: 'Draft / Pending' },
            { id: 'RECONCILED', label: 'Reconciled' },
            { id: 'FILED', label: 'Filed' },
            { id: 'MISMATCH', label: 'Mismatched' },
          ].map((tab) => {
            const isActive = filterStatus === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setFilterStatus(tab.id)}
                className={`px-3 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-pos-ink text-pos-surface shadow-sm'
                    : 'text-pos-ink/60 hover:bg-pos-muted'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Right Search Box & Filter Button */}
        <div className="flex items-center gap-2.5 flex-1 max-w-sm justify-end">
          <div className="relative w-full">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search GSTIN, vendor, invoice no..."
              className="w-full bg-pos-muted border border-pos-line rounded-full pl-3.5 pr-8 py-1.5 text-xs font-sans text-pos-ink focus:outline-none focus:border-sky"
            />
            <Search className="w-3.5 h-3.5 text-pos-ink/40 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>

          <button
            type="button"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-pos-line bg-pos-surface hover:bg-pos-muted text-xs font-mono text-pos-ink shrink-0"
          >
            <Filter className="w-3.5 h-3.5" />
            <span>Filter</span>
          </button>
        </div>

      </div>

      {filingFeedback && (
        <div className="p-3.5 rounded-xl bg-mint/25 text-[#147a3a] dark:text-mint border border-[#16A34A]/30 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{filingFeedback}</span>
        </div>
      )}

      {/* 2. Main Split Area: 72% Left Master Table + 28% Right Floating Inspector Card */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        
        {/* Left Master Table (8.5 cols ~ 72%) */}
        <div className="xl:col-span-8 min-w-0 bg-pos-surface rounded-2xl border border-pos-line overflow-hidden shadow-sm flex flex-col">
          
          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left text-xs border-collapse font-sans">
              
              {/* Solid Obsidian Header Bar (#141619) with Crisp White Bold Text */}
              <thead>
                <tr className="bg-pos-ink text-pos-surface text-[12px]">
                  <th className="py-3 px-4 rounded-tl-xl">
                    <div className="flex items-center gap-1 cursor-pointer">
                      <span>Doc Ref</span>
                      <span className="text-pos-ink/40 text-[12px]">↕</span>
                    </div>
                  </th>
                  <th className="py-3 px-4">
                    <div className="flex items-center gap-1 cursor-pointer">
                      <span>Customer & GSTIN</span>
                      <span className="text-pos-ink/40 text-[12px]">↕</span>
                    </div>
                  </th>
                  <th className="py-3 px-3">POS</th>
                  <th className="py-3 px-4 text-right">
                    <div className="flex items-center justify-end gap-1 cursor-pointer">
                      <span>Taxable (₹)</span>
                      <span className="text-pos-ink/40 text-[12px]">↕</span>
                    </div>
                  </th>
                  <th className="py-3 px-3 text-center">Rate</th>
                  <th className="py-3 px-4 text-right">Tax (₹)</th>
                  <th className="py-3 px-4 text-center rounded-tr-xl">Status</th>
                </tr>
              </thead>

              {/* Rows with Zebra Tinting and Ultra-Soft Sky Blue Selected Highlight */}
              <tbody className="divide-y divide-pos-line">
                {filteredRows.map((row, idx) => {
                  const isSelected = row.id === selectedRowId;
                  const zebraBg = idx % 2 === 0 ? 'bg-pos-surface' : 'bg-pos-muted';
                  const rowBg = isSelected ? 'bg-sky/10' : zebraBg;

                  let statusPill = 'bg-mint/25 text-[#147a3a] dark:text-mint';
                  if (row.status === 'PENDING') statusPill = 'bg-sky/15 text-sky-deep dark:text-sky';
                  if (row.status === 'MISMATCH') statusPill = 'bg-[#FEE2E2] text-[#B91C1C]';
                  if (row.status === 'RECONCILED') statusPill = 'bg-sky/10 text-sky-deep dark:text-sky';

                  const totalTax = row.cgst + row.sgst + row.igst;

                  return (
                    <tr
                      key={row.id}
                      onClick={() => setSelectedRowId(row.id)}
                      className={`cursor-pointer transition-colors h-12 ${rowBg} hover:bg-sky/10`}
                    >
                      <td className="py-3 px-4 font-mono font-semibold text-pos-ink">
                        <div>{row.docNum}</div>
                        <div className="text-[12px] text-pos-ink/60 font-normal">{row.docDate}</div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="font-semibold text-pos-ink text-xs">{row.counterparty}</div>
                        <div className=" text-[12px] text-pos-ink/60">{row.gstin}</div>
                      </td>

                      <td className="py-3 px-3 font-mono text-[12px] text-pos-ink/60">
                        {row.pos}
                      </td>

                      <td className="py-3 px-4 text-right font-mono font-semibold text-pos-ink tabular-nums">
                        ₹ {row.taxableValue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </td>

                      <td className="py-3 px-3 text-center font-mono text-[12px]">
                        <span className="px-1.5 py-0.5 rounded bg-[#F1F5F9] dark:bg-slate-800 text-pos-ink">
                          {row.rate}
                        </span>
                      </td>

                      <td className="py-3 px-4 text-right font-mono font-semibold text-[#147a3a] dark:text-mint tabular-nums">
                        ₹ {totalTax.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </td>

                      <td className="py-3 px-4 text-center">
                        <span className={`inline-block px-2.5 py-0.5 rounded-full text-[12px] font-mono font-semibold ${statusPill}`}>
                          {row.statusLabel}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Bottom Pagination Bar */}
          <div className="p-3.5 bg-pos-surface border-t border-pos-line flex items-center justify-between text-xs text-pos-ink/60">
            <span>Showing 1 to {filteredRows.length} of {SAMPLE_INVOICES.length} invoices</span>

            <div className="flex items-center gap-1.5">
              <button className="px-2 py-1 rounded border border-pos-line hover:bg-pos-muted">
                « Previous
              </button>
              <button className="w-6 h-6 rounded bg-pos-ink text-pos-surface font-semibold flex items-center justify-center">
                1
              </button>
              <button className="w-6 h-6 rounded border border-pos-line hover:bg-pos-muted flex items-center justify-center">
                2
              </button>
              <button className="px-2 py-1 rounded border border-pos-line hover:bg-pos-muted">
                Next »
              </button>
            </div>
          </div>

        </div>

        {/* Right Elevated Floating Inspector Card (4 cols ~ 28%) */}
        <div className="xl:col-span-4 min-w-0 bg-pos-surface rounded-2xl border border-pos-line shadow-sm overflow-hidden space-y-4">
          
          {/* Solid Sky Cobalt Header Bar with Doc Ref & Expand Arrow */}
          <div className="flex items-center justify-between border-b border-pos-line p-4">
            <div>
              <span className="block text-[12px] text-pos-ink/55">Selected invoice</span>
              <span className="text-[15px] font-semibold text-pos-ink">{selectedRow.docNum}</span>
            </div>
            <button
              onClick={() => setShowSignModal(true)}
              aria-label="How this invoice is filed"
              className="flex h-8 w-8 items-center justify-center rounded-full text-pos-ink/60 transition-colors hover:bg-pos-muted hover:text-pos-ink"
            >
              <Play className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="p-4 space-y-4">
            
            {/* Metadata Pill Row */}
            <div className="p-3 rounded-xl bg-pos-muted border border-pos-line space-y-1">
              <div className="text-[12px] text-pos-ink/60">
                Customer / Vendor Context
              </div>
              <div className="font-semibold text-xs text-pos-ink">{selectedRow.counterparty}</div>
              <div className="text-[12px] text-sky-deep dark:text-sky font-semibold">{selectedRow.gstin}</div>
            </div>

            {/* Mini Solid Obsidian Breakdown Table */}
            <div className="rounded-xl overflow-hidden border border-pos-line text-xs">
              <div className="flex justify-between bg-pos-muted p-2.5 text-[12px] font-medium text-pos-ink/60">
                <span>Tax</span>
                <span>Rate</span>
                <span>Amount (₹)</span>
              </div>
              <div className="p-3 bg-pos-surface space-y-1.5 text-pos-ink/65 dark:text-pos-ink/40">
                <div className="flex justify-between">
                  <span>Central Tax (CGST):</span>
                  <span>9%</span>
                  <span className="font-semibold tabular-nums">₹ {selectedRow.cgst.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span>State Tax (SGST):</span>
                  <span>9%</span>
                  <span className="font-semibold tabular-nums">₹ {selectedRow.sgst.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Integrated Tax (IGST):</span>
                  <span>18%</span>
                  <span className="font-semibold tabular-nums">₹ {selectedRow.igst.toFixed(2)}</span>
                </div>
              </div>
            </div>

            {/* Full-Width Solid Obsidian Total Bar */}
            <div className="flex items-center justify-between rounded-[12px] bg-pos-muted p-3.5">
              <span className="text-[12.5px] text-pos-ink/60">Tax on this invoice</span>
              <span className="text-base font-semibold text-[#147a3a] dark:text-mint tabular-nums">
                ₹ {(selectedRow.cgst + selectedRow.sgst + selectedRow.igst).toLocaleString('en-IN', {
                  minimumFractionDigits: 2,
                })}
              </span>
            </div>

            {/* Two Equal-Width Bottom Action Buttons */}
            <div className="grid grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                onClick={() => alert('Voucher held for clarification.')}
                className="py-2.5 rounded-full bg-pos-ink hover:opacity-90 text-pos-surface font-mono text-xs font-semibold transition-colors text-center"
              >
                Mark Pending
              </button>

              <button
                type="button"
                onClick={() => setShowSignModal(true)}
                className="py-2.5 rounded-xl bg-mint hover:opacity-90 text-[#141416] font-mono text-xs font-semibold transition-colors text-center shadow-md shadow-[#16A34A]/20"
              >
                Approve & File
              </button>
            </div>

          </div>

        </div>

      </div>

      {/* 3. Screen C: Pre-Filing Reconciliation & Sign-Off Modal */}
      {showSignModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="file-gst-title">
          <div className="w-full max-w-[520px] space-y-4 rounded-2xl border border-pos-line bg-white p-6 text-pos-ink dark:text-white">
            <div className="flex items-start justify-between gap-4 border-b border-pos-line pb-3">
              <h3 id="file-gst-title" className="text-lg font-semibold">Offset and file a GST return</h3>
              <button ref={dialogCloseRef} type="button" aria-label="Close" onClick={() => setShowSignModal(false)} className="text-pos-ink/60 transition-colors hover:text-pos-ink dark:hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-sm leading-relaxed text-pos-ink/70">
              Offsetting liability and filing GSTR-1 or GSTR-3B happen on the GST portal: SynTax is not connected to a GST Suvidha Provider yet, so it cannot read the ledgers or file for you.
            </p>
            <ol className="list-decimal space-y-2 pl-5 text-sm text-pos-ink/70">
              <li>Prepare the return and its tables under GST returns, and download the JSON for the portal.</li>
              <li>Record the partner&apos;s sign-off with the DSC under Audit, DSC signing.</li>
              <li>Offset and file on the GST portal with the client&apos;s DSC or EVC, then mark the return filed.</li>
            </ol>
            <div className="flex flex-wrap justify-end gap-2 border-t border-pos-line pt-3">
              <Link href="/audit" className="rounded-full border border-pos-line px-4 py-2 text-xs font-semibold transition-colors hover:bg-pos-muted">
                DSC sign-off
              </Link>
              <Link href="/gst/returns" className="rounded-full bg-pos-ink px-4 py-2 text-xs font-semibold text-pos-surface transition-colors hover:opacity-90">
                Open GST returns
              </Link>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
