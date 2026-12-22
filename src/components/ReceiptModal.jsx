import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, CheckCircle, X, Download, Share2 } from 'lucide-react';
import JsBarcode from 'jsbarcode';
import QRCode from 'qrcode';

const measureThermalReceiptHeightMm = receipt => {
  const measureHost = document.createElement('div');
  Object.assign(measureHost.style, {
    position: 'fixed',
    top: '0',
    left: '-10000px',
    width: '80mm',
    visibility: 'hidden',
    pointerEvents: 'none',
    overflow: 'visible'
  });

  const measureReceipt = receipt.cloneNode(true);
  measureReceipt.removeAttribute('id');
  Object.assign(measureReceipt.style, {
    position: 'static',
    display: 'block',
    width: '80mm',
    maxWidth: 'none',
    margin: '0',
    padding: '3mm',
    boxSizing: 'border-box',
    fontSize: '9pt',
    lineHeight: '1.25',
    overflow: 'visible'
  });

  measureReceipt.querySelectorAll('.receipt-table').forEach(table => {
    Object.assign(table.style, {
      width: '100%',
      tableLayout: 'fixed',
      fontSize: '8pt'
    });
  });
  measureReceipt.querySelectorAll('.receipt-table th, .receipt-table td').forEach(cell => {
    cell.style.overflowWrap = 'anywhere';
  });
  measureReceipt.querySelectorAll('.receipt-upi-qr').forEach(qr => {
    qr.style.width = '28mm';
    qr.style.height = '28mm';
  });

  measureHost.appendChild(measureReceipt);
  document.body.appendChild(measureHost);
  const heightPx = measureReceipt.getBoundingClientRect().height;
  measureHost.remove();

  return (heightPx * 25.4) / 96;
};

export default function ReceiptModal({ isOpen, onClose, sale, branch }) {
  const barcodeRef = useRef(null);
  const [upiQrDataUrl, setUpiQrDataUrl] = useState('');
  const invoiceBarcode = sale ? String(sale.invoice_code || sale.invoice_no || '') : '';
  const paymentMethod = String(sale?.payment_method || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '')
    .replace(/qr/, 'upi');
  const isUpiPayment = paymentMethod === 'upi' || paymentMethod.includes('upi');
  const upiId = String(branch?.upi_id || branch?.upiId || sale?.upi_id || '').trim();

  useEffect(() => {
    if (!isOpen || !invoiceBarcode || !barcodeRef.current) return;

    JsBarcode(barcodeRef.current, invoiceBarcode, {
      format: 'CODE128',
      lineColor: '#000000',
      background: '#ffffff',
      width: 1.25,
      height: 42,
      displayValue: false,
      margin: 0
    });
  }, [isOpen, invoiceBarcode]);

  useEffect(() => {
    let cancelled = false;
    setUpiQrDataUrl('');

    if (!isOpen || !sale || !isUpiPayment || !upiId) return () => { cancelled = true; };

    const amount = Number(sale.total_amount || 0).toFixed(2);
    const invoiceRef = String(sale.invoice_code || sale.invoice_no || 'BILL');
    const upiName = String(branch?.name || sale.branch_name || 'MAGIC MEAT').replace(/\s+/g, ' ').trim();
    const upiUri =
      `upi://pay?pa=${encodeURIComponent(upiId)}` +
      `&pn=${encodeURIComponent(upiName)}` +
      `&am=${encodeURIComponent(amount)}` +
      `&cu=INR` +
      `&tr=${encodeURIComponent(invoiceRef)}` +
      `&tn=${encodeURIComponent(`Payment for ${invoiceRef}`)}`;

    QRCode.toDataURL(upiUri, {
      width: 360,
      margin: 2,
      errorCorrectionLevel: 'M'
    }).then(dataUrl => {
      if (!cancelled) setUpiQrDataUrl(dataUrl);
    }).catch(error => {
      if (!cancelled) {
        console.error('Could not generate UPI QR code:', error);
        setUpiQrDataUrl('');
      }
    });

    return () => { cancelled = true; };
  }, [isOpen, sale, branch, isUpiPayment, upiId]);

  if (!isOpen || !sale) return null;

  const handlePrint = () => {
    const receipt = document.getElementById('printable-receipt');
    if (!receipt) return;

    const previousTitle = document.title;
    document.title = String(sale.invoice_code || `MM-${sale.invoice_no}`);

    const measuredHeightMm = measureThermalReceiptHeightMm(receipt);
    const pageHeightMm = Math.ceil((measuredHeightMm + 1) * 10) / 10;

    const previousPageStyle = document.getElementById('thermal-receipt-page-size');
    previousPageStyle?.remove();
    const pageStyle = document.createElement('style');
    pageStyle.id = 'thermal-receipt-page-size';
    pageStyle.textContent = `@page { size: 80mm ${pageHeightMm}mm; margin: 0; }`;
    document.head.appendChild(pageStyle);

    try {
      window.print();
    } finally {
      document.title = previousTitle;
      pageStyle.remove();
    }
  };

  const money = n => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(n || 0));

  const formatWeight = grams => {
    const g = Number(grams) || 0;
    if (g >= 1000) {
      return (g / 1000).toFixed(g % 1000 === 0 ? 1 : 2) + ' kg';
    }
    return g + ' g';
  };

  const branchAddress = branch?.address || 'Chennai, Tamil Nadu';
  const branchPhone = branch?.phone || '+91 98401 22334';
  const branchName = branch?.name || sale.branch_name || 'Main Branch';

  const dateDisplay = sale.created_at
    ? new Date(sale.created_at).toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short'
      })
    : new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

  return createPortal(
    <div className="modal-backdrop receipt-modal-backdrop">
      <div className="modal-content receipt-modal-content">
        <div className="receipt-actions-top no-print">
          <div className="receipt-status-badge">
            <CheckCircle size={18} className="text-emerald" />
            <span>Bill Generated Successfully</span>
          </div>
          <div className="receipt-btns">
            <button className="btn-primary btn-sm" onClick={handlePrint}>
              <Printer size={16} /> Print Receipt
            </button>
            <button className="icon-btn" onClick={onClose}>
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Printable Thermal Receipt (Formatted specifically for 80mm thermal roll printers) */}
        <div className="thermal-receipt" id="printable-receipt">
          <div className="receipt-header">
            <div className="receipt-logo">
              <img src="/magic-meat-logo.png" alt="" />
              <span>MAGIC MEAT</span>
            </div>
            <div className="receipt-tagline">Tender · Fresh · Hygienic Cuts</div>
            <div className="receipt-branch-name">{branchName}</div>
            <div className="receipt-meta-line">{branchAddress}</div>
            <div className="receipt-meta-line">Tel: {branchPhone}</div>
            <div className="receipt-meta-line">FSSAI Lic: 12423001000542</div>
          </div>

          <div className="receipt-divider">--------------------------------</div>

          <div className="receipt-info-grid">
            <div className="info-row">
              <span>Invoice:</span>
              <strong>{sale.invoice_code || `MM-${sale.invoice_no}`}</strong>
            </div>
            <div className="info-row">
              <span>Date & Time:</span>
              <span>{dateDisplay}</span>
            </div>
            <div className="info-row">
              <span>Cashier:</span>
              <span>{sale.cashier_name || 'Staff'}</span>
            </div>
            {sale.customer_name && (
              <div className="info-row">
                <span>Customer:</span>
                <span>{sale.customer_name} {sale.customer_phone ? `(${sale.customer_phone})` : ''}</span>
              </div>
            )}
          </div>

          <div className="receipt-divider">--------------------------------</div>

          <table className="receipt-table">
            <thead>
              <tr>
                <th style={{ textAlign: 'left' }}>Item / Cut</th>
                <th style={{ textAlign: 'center' }}>Weight</th>
                <th style={{ textAlign: 'right' }}>Rate</th>
                <th style={{ textAlign: 'right' }}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {(sale.items || []).map((it, idx) => (
                <tr key={idx}>
                  <td>
                    <div className="receipt-item-name">{it.product_name}</div>
                    {it.cutting_style && (
                      <div className="receipt-item-cut">[{it.cutting_style}]</div>
                    )}
                  </td>
                  <td style={{ textAlign: 'center' }}>{formatWeight(it.qty_grams)}</td>
                  <td style={{ textAlign: 'right' }}>₹{it.price_per_kg}</td>
                  <td style={{ textAlign: 'right' }}>{money(it.line_total)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="receipt-divider">--------------------------------</div>

          <div className="receipt-totals">
            <div className="total-row">
              <span>Total Items:</span>
              <span>{(sale.items || []).length} items</span>
            </div>
            <div className="total-row">
              <span>Subtotal:</span>
              <span>{money(sale.subtotal || sale.total_amount)}</span>
            </div>
            <div className="total-row">
              <span>GST (0% Exempted Meat):</span>
              <span>₹0.00</span>
            </div>
            <div className="total-row grand-total">
              <span>NET TOTAL:</span>
              <strong>{money(sale.total_amount)}</strong>
            </div>
          </div>

          <div className="receipt-divider">--------------------------------</div>

          <div className="receipt-payment-info">
            <div className="info-row">
              <span>Payment Mode:</span>
              <strong className="text-uppercase">{sale.payment_method}</strong>
            </div>
            {sale.payment_method === 'cash' && (
              <>
                <div className="info-row">
                  <span>Cash Received:</span>
                  <span>{money(sale.tendered_amount || sale.total_amount)}</span>
                </div>
                <div className="info-row">
                  <span>Change Given:</span>
                  <span>{money(sale.change_amount || 0)}</span>
                </div>
              </>
            )}
            {sale.payment_method === 'credit' && (
              <>
                <div className="info-row">
                  <span>Paid at Counter:</span>
                  <span>{money(Math.min(Number(sale.total_amount || 0), Number(sale.tendered_amount || 0)))}</span>
                </div>
                <div className="info-row credit-receipt-balance">
                  <strong>Balance Due:</strong>
                  <strong>{money(sale.balance_due ?? Math.max(0, Number(sale.total_amount || 0) - Number(sale.tendered_amount || 0)))}</strong>
                </div>
              </>
            )}
          </div>

          {/* UPI QR Code Section - Shown only for UPI payments */}
          {isUpiPayment && (
            <>
              <div className="receipt-divider">--------------------------------</div>
              <div className="receipt-upi-payment">
                {upiId ? (
                  <> 
                    <div className="receipt-upi-title">SCAN &amp; PAY</div>
                    {upiQrDataUrl ? (
                      <img
                        src={upiQrDataUrl}
                        alt="UPI payment QR code"
                        className="receipt-upi-qr"
                      />
                    ) : (
                      <div className="receipt-upi-warning">Generating QR code...</div>
                    )}
                    <div className="receipt-upi-amount">Amount: <strong>{money(sale.total_amount)}</strong></div>
                    <div className="receipt-upi-id">UPI ID: {upiId}</div>
                  </>
                ) : (
                  <div className="receipt-upi-warning">UPI ID is not configured for this branch.</div>
                )}
              </div>
            </>
          )}

          <div className="receipt-divider">--------------------------------</div>

          <div className="receipt-footer">
            <p>Thank You For Choosing MAGIC MEAT!</p>
            <p className="visit-again">★ VISIT AGAIN ★</p>
          </div>
        </div>

        <div className="receipt-actions-bottom no-print">
          <button className="btn-secondary" onClick={onClose}>
            Close & Start Next Bill
          </button>
          <button className="btn-primary" onClick={handlePrint}>
            <Printer size={16} /> Print Thermal Bill
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
