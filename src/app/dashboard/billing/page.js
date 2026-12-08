'use client';

import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { useAuth } from '../../../lib/AuthContext';
import { getInvoices, deleteInvoice, deleteInvoiceAndRenumber, analyzeInvoiceDeletion, parseInvoiceSeriesInfo, formatDisplayInvoiceNumber, getBillingClients, formatClientName } from '../../../lib/firestoreUtils';
import Link from 'next/link';
import Papa from 'papaparse';
import { normalizeText } from '../../../lib/utils';

// Helper to format a date string as DD/MM/YYYY with zero-padding
const formatDateDDMMYYYY = (dateStr) => {
  if (!dateStr) return '';
  
  const cleanDate = dateStr.split(/[ T]/)[0];
  
  if (cleanDate.includes('-')) {
    const parts = cleanDate.split('-');
    if (parts.length === 3) {
      const [yyyy, mm, dd] = parts;
      return `${dd.padStart(2, '0')}/${mm.padStart(2, '0')}/${yyyy}`;
    }
  }
  
  if (cleanDate.includes('/')) {
    const parts = cleanDate.split('/');
    if (parts.length === 3) {
      let day, month, year;
      if (parts[2].length === 4) {
        [day, month, year] = parts;
      } else if (parts[0].length === 4) {
        [year, month, day] = parts;
      } else {
        [day, month, year] = parts;
      }
      return `${day.padStart(2, '0')}/${month.padStart(2, '0')}/${year}`;
    }
  }

  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}/${month}/${year}`;
};

export default function BillingPage() {
  const { user, loading, isAdmin } = useAuth();
  const searchParams = useSearchParams();
  const highlightId = searchParams ? searchParams.get('highlight') : null;
  const [invoices, setInvoices] = useState([]);
  const [clients, setClients] = useState([]);
  
  // Filtres (persistits a sessionStorage per mantenir l'emissor en tornar enrere)
  const [filterClient, setFilterClient] = useState('');
  const [filterInvoiceNumber, setFilterInvoiceNumber] = useState('');
  const [filterIssuer, setFilterIssuer] = useState('Tots');
  const [filtersRestored, setFiltersRestored] = useState(false);
  const hasRestoredRef = useRef(false);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('hemiolia_billing_filters');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed.filterClient === 'string') setFilterClient(parsed.filterClient);
        if (typeof parsed.filterInvoiceNumber === 'string') setFilterInvoiceNumber(parsed.filterInvoiceNumber);
        if (typeof parsed.filterIssuer === 'string') setFilterIssuer(parsed.filterIssuer);
      }
    } catch (e) {
      console.error('Error restoring billing filters:', e);
    } finally {
      hasRestoredRef.current = true;
      setFiltersRestored(true);
    }
  }, []);

  useEffect(() => {
    if (!hasRestoredRef.current) return;
    try {
      sessionStorage.setItem(
        'hemiolia_billing_filters',
        JSON.stringify({ filterClient, filterInvoiceNumber, filterIssuer })
      );
    } catch (e) {
      console.error('Error saving billing filters:', e);
    }
  }, [filterClient, filterInvoiceNumber, filterIssuer]);

  useEffect(() => {
    if (user) {
      getInvoices().then(data => {
        setInvoices(data);
      });
      getBillingClients().then(data => {
        setClients(data);
      });
    }
  }, [user]);

  useEffect(() => {
    if (highlightId && invoices.length > 0 && filtersRestored) {
      setTimeout(() => {
        const el = document.getElementById(`invoice-row-${highlightId}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 300);
    }
  }, [highlightId, invoices, filtersRestored]);

  // Llista única de clients per al filtre desplegable (combinant els desats i els existents a les factures)
  const dropdownClients = (() => {
    const map = new Map();
    clients.forEach(c => {
      const formattedName = formatClientName(c.name);
      map.set(formattedName.toLowerCase(), { name: formattedName, nif: c.nif });
    });
    invoices.forEach(inv => {
      if (inv.clientName) {
        const formattedName = formatClientName(inv.clientName);
        if (!map.has(formattedName.toLowerCase())) {
          map.set(formattedName.toLowerCase(), { name: formattedName, nif: inv.clientNif || '' });
        }
      }
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  })();

  const filteredInvoices = invoices.filter(inv => {
    const cleanClient = normalizeText(filterClient);
    const matchClient = !filterClient || 
      normalizeText(inv.clientName).includes(cleanClient) || 
      normalizeText(inv.clientNif).includes(cleanClient);
      
    const displayNum = formatDisplayInvoiceNumber(inv.invoiceNumber, inv.issuerId);
    const cleanNum = normalizeText(filterInvoiceNumber);
    const matchNumber = !filterInvoiceNumber || 
      normalizeText(inv.invoiceNumber).includes(cleanNum) ||
      normalizeText(displayNum).includes(cleanNum);
      
    const matchIssuer = filterIssuer === 'Tots' || 
      inv.issuerId === filterIssuer;
      
    return matchClient && matchNumber && matchIssuer;
  }).sort((a, b) => {
    const infoA = parseInvoiceSeriesInfo(a.invoiceNumber);
    const infoB = parseInvoiceSeriesInfo(b.invoiceNumber);

    if (infoA && infoB) {
      // 1. Any descendent (ex: 2027 abans que 2026)
      const yearDiff = parseInt(infoB.year, 10) - parseInt(infoA.year, 10);
      if (yearDiff !== 0) return yearDiff;

      // 2. Número seqüencial descendent (ex: 10, 09, 08, 07, 05, 04...)
      const seqDiff = infoB.seq - infoA.seq;
      if (seqDiff !== 0) return seqDiff;

      // 3. Desempat: ordinàries/rectificatives i emissor
      if (infoA.isRectificativa !== infoB.isRectificativa) {
        return infoA.isRectificativa ? -1 : 1;
      }
      const issuerDiff = String(a.issuerId || '').localeCompare(String(b.issuerId || ''));
      if (issuerDiff !== 0) return issuerDiff;
    }

    return String(b.invoiceNumber || '').localeCompare(String(a.invoiceNumber || ''), undefined, { numeric: true });
  });

  const handleDelete = async (id, invoiceNumber) => {
    const freshInvoices = await getInvoices();
    const inv = freshInvoices.find(i => i.id === id) || invoices.find(i => i.id === id);
    if (inv && inv.status === 'Enviada') {
      alert('No es pot esborrar una factura que ja ha estat enviada a l\'AEAT.');
      return;
    }

    const displayNum = formatDisplayInvoiceNumber(inv?.invoiceNumber || invoiceNumber, inv?.issuerId);
    const analysis = analyzeInvoiceDeletion(freshInvoices, inv);

    if (analysis.canDeleteCleanly) {
      if (confirm(`Estàs segur que vols esborrar la factura ${displayNum}? Aquesta acció no es pot desfer.`)) {
        await deleteInvoice(id);
        const updated = await getInvoices();
        setInvoices(updated);
      }
      return;
    }

    if (analysis.higherSentInvoices.length > 0) {
      const sentList = analysis.higherSentInvoices
        .map(i => formatDisplayInvoiceNumber(i.invoiceNumber, i.issuerId))
        .join(', ');
      const msg =
        `⚠️ ATENCIÓ — RISC DE SALT DE NUMERACIÓ PERMANENT!\n\n` +
        `Ja existeixen factures posteriors enviades a l'AEAT (${sentList}), que NO es poden renumerar.\n` +
        `Si esborres l'esborrany ${displayNum}, quedarà un forat permanent a la numeració.\n\n` +
        `Estàs segur que vols esborrar ${displayNum} igualment?`;
      if (confirm(msg)) {
        await deleteInvoice(id);
        const updated = await getInvoices();
        setInvoices(updated);
      }
      return;
    }

    if (analysis.renumberPlan.length > 0) {
      const changesPreview = analysis.renumberPlan
        .map(step => `• ${formatDisplayInvoiceNumber(step.oldNumber, step.issuerId)} → ${formatDisplayInvoiceNumber(step.newNumber, step.issuerId)}`)
        .join('\n');
      const msg =
        `⚠️ PROTECCIÓ CONTRA SALTS DE NUMERACIÓ\n\n` +
        `Si esborres ${displayNum} sense més, quedaria un salt respecte a les factures pendents posteriors.\n\n` +
        `Si continues, s'esborrarà ${displayNum} i es renumeraran automàticament les factures pendents següents per mantenir la sèrie correlativa:\n${changesPreview}\n\n` +
        `Vols esborrar-la i aplicar aquesta renumeració?`;
      if (confirm(msg)) {
        await deleteInvoiceAndRenumber(id, analysis.renumberPlan);
        const updated = await getInvoices();
        setInvoices(updated);
      }
    }
  };

  const handleExportCSV = () => {
    const dataToExport = filteredInvoices;
    if (dataToExport.length === 0) return;
    
    // Prepare data for export
    const exportData = dataToExport.map(inv => ({
      'Número Factura': formatDisplayInvoiceNumber(inv.invoiceNumber, inv.issuerId),
      'Número AEAT (Oficial)': inv.invoiceNumber,
      'Data': formatDateDDMMYYYY(inv.date),
      'Client': inv.clientName,
      'NIF': inv.clientNif,
      'Base Imposable': `${(parseFloat(inv.totals?.baseImposable) || 0).toFixed(2)} €`,
      'Total a Cobrar': `${(parseFloat(inv.totals?.total) || 0).toFixed(2)} €`,
      'IRPF %': inv.irpfPercent || 0,
      'Estat': inv.status,
      'ID VeriFactu': inv.verifactuId || ''
    }));

    const csv = Papa.unparse(exportData);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    
    link.setAttribute('href', url);
    link.setAttribute('download', `factures_hemiolia_${new Date().toISOString().split('T')[0]}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  if (loading || !user) return <div className="container mt-xl text-center">Carregant Facturació...</div>;

  return (
    <div className="container" style={{ paddingTop: 'var(--space-md)' }}>
      <div className="header-bar-responsive">
        <div>
          <Link href="/dashboard" className="btn-back no-print" title="Tornar al panell" style={{ marginRight: '1rem' }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="19" y1="12" x2="5" y2="12"></line>
              <polyline points="12 19 5 12 12 5"></polyline>
            </svg>
          </Link>
          <h1 style={{ marginTop: '0.5rem', marginBottom: 0, display: 'inline-block', verticalAlign: 'middle' }}>Facturació</h1>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <Link href="/dashboard/billing/clients" className="btn btn-glass">
            👥 Clients
          </Link>
          <Link href="/dashboard/billing/products" className="btn btn-glass">
            🎭 Espectacles
          </Link>
          <Link href="/dashboard/billing/budgets" className="btn btn-glass">
            📄 Pressupostos
          </Link>
          {isAdmin && (
            <Link href="/dashboard/billing/new" className="btn btn-primary">
              + Nova Factura
            </Link>
          )}
        </div>
      </div>

      {/* Barra de Filtres */}
      <div className="glass-panel" style={{ padding: '1.2rem', marginBottom: '1.5rem', display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ flex: '2', minWidth: '220px' }}>
          <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--color-text-secondary)', marginBottom: '0.4rem', fontWeight: '500' }}>Cerca per Client</label>
          <select 
            className="input-field" 
            value={filterClient} 
            onChange={(e) => setFilterClient(e.target.value)} 
            style={{ width: '100%', padding: '0.5rem 0.8rem' }}
          >
            <option value="">Tots els clients</option>
            {dropdownClients.map((client, idx) => (
              <option key={idx} value={client.name}>
                {client.name} {client.nif ? `(${client.nif})` : ''}
              </option>
            ))}
          </select>
        </div>
        <div style={{ flex: '1', minWidth: '150px' }}>
          <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--color-text-secondary)', marginBottom: '0.4rem', fontWeight: '500' }}>Nº Factura</label>
          <input 
            type="text" 
            placeholder="Ex: JB-202600000001..." 
            className="input-field" 
            value={filterInvoiceNumber} 
            onChange={(e) => setFilterInvoiceNumber(e.target.value)} 
            style={{ width: '100%', padding: '0.5rem 0.8rem' }}
          />
        </div>
        <div style={{ flex: '1', minWidth: '150px' }}>
          <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--color-text-secondary)', marginBottom: '0.4rem', fontWeight: '500' }}>Emissor</label>
          <select 
            className="input-field" 
            value={filterIssuer} 
            onChange={(e) => setFilterIssuer(e.target.value)} 
            style={{ width: '100%', padding: '0.5rem 0.8rem' }}
          >
            <option value="Tots">Tots els emissors</option>
            <option value="JB">Jordi Bonilla Julià</option>
            <option value="PM">Paula Martí Fandos</option>
          </select>
        </div>
        {(filterClient || filterInvoiceNumber || filterIssuer !== 'Tots') && (
          <div style={{ display: 'flex', alignItems: 'flex-end', height: '100%', paddingTop: '1.2rem' }}>
            <button 
              className="btn btn-glass" 
              onClick={() => {
                setFilterClient('');
                setFilterInvoiceNumber('');
                setFilterIssuer('Tots');
              }}
              style={{ padding: '0.5rem 1rem', fontSize: '0.85rem', color: '#ff6b6b' }}
            >
              Netejar 🧹
            </button>
          </div>
        )}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.8rem', flexWrap: 'wrap', gap: '0.5rem' }}>
        <h3 style={{ margin: 0, fontSize: '1rem', color: 'var(--color-text-secondary)', fontWeight: 'normal' }}>
          Factures emeses ({filteredInvoices.length})
        </h3>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <Link 
            href="/dashboard/billing/ledgers" 
            className="btn btn-glass" 
            style={{ 
              padding: '0.35rem 0.7rem', 
              fontSize: '0.75rem', 
              display: 'inline-flex', 
              alignItems: 'center', 
              gap: '0.3rem', 
              color: 'var(--color-accent)', 
              borderColor: 'var(--color-accent)',
              textDecoration: 'none'
            }}
          >
            📊 Llibres de registre
          </Link>
          <button 
            className="btn btn-glass" 
            onClick={handleExportCSV} 
            disabled={filteredInvoices.length === 0}
            style={{ padding: '0.35rem 0.7rem', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
          >
            📥 Exportar CSV
          </button>
        </div>
      </div>

      <style>{`
        .invoice-highlight-row {
          border: 2px solid var(--color-accent) !important;
          background-color: rgba(212, 175, 55, 0.15) !important;
          box-shadow: 0 0 25px rgba(255, 183, 3, 0.45) !important;
        }
      `}</style>

      <div className="glass-panel table-container-responsive" style={{ padding: 0 }}>
        {invoices.length === 0 ? (
          <p style={{ padding: 'var(--space-lg)', textAlign: 'center', color: 'var(--color-text-secondary)' }}>
            Encara no hi ha cap factura registrada.
          </p>
        ) : filteredInvoices.length === 0 ? (
          <p style={{ padding: 'var(--space-lg)', textAlign: 'center', color: 'var(--color-text-secondary)' }}>
            No s&apos;ha trobat cap factura amb els filtres aplicats.
          </p>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead style={{ background: 'rgba(255,255,255,0.05)', borderBottom: '1px solid var(--color-border)' }}>
              <tr>
                <th style={{ padding: '1rem', whiteSpace: 'nowrap' }}>Data d'Emissió</th>
                <th style={{ padding: '1rem', whiteSpace: 'nowrap' }}>Nº Factura</th>
                <th style={{ padding: '1rem', whiteSpace: 'nowrap' }}>Client</th>
                <th style={{ padding: '1rem', whiteSpace: 'nowrap' }}>Base Imposable</th>
                <th style={{ padding: '1rem', whiteSpace: 'nowrap' }}>Estat</th>
                <th style={{ padding: '1rem', whiteSpace: 'nowrap' }}>Accions</th>
              </tr>
            </thead>
            <tbody>
              {filteredInvoices.map(inv => {
                const isHighlighted = highlightId === inv.id;
                return (
                  <tr 
                    id={`invoice-row-${inv.id}`}
                    key={inv.id} 
                    className={isHighlighted ? 'invoice-highlight-row' : ''}
                    style={{ 
                      borderBottom: isHighlighted ? '2px solid var(--color-accent)' : '1px solid rgba(255,255,255,0.05)',
                      backgroundColor: isHighlighted ? 'rgba(212, 175, 55, 0.15)' : undefined,
                      boxShadow: isHighlighted ? '0 0 25px rgba(255, 183, 3, 0.45)' : undefined,
                      transition: 'all 0.3s ease-in-out'
                    }}
                  >
                    <td data-label="Data d'Emissió" style={{ padding: '1rem', whiteSpace: 'nowrap' }}>{formatDateDDMMYYYY(inv.date)}</td>
                  <td data-label="Nº Factura" style={{ padding: '1rem', whiteSpace: 'nowrap' }}>{formatDisplayInvoiceNumber(inv.invoiceNumber, inv.issuerId)}</td>
                  <td data-label="Client" style={{ padding: '1rem', whiteSpace: 'normal', maxWidth: '300px' }}>
                    <span className="text-right-mobile">
                      {formatClientName(inv.clientName)}
                    </span>
                  </td>
                  <td data-label="Base Imposable" style={{ padding: '1rem', whiteSpace: 'nowrap' }}>{(parseFloat(inv.totals?.baseImposable) || 0).toFixed(2)} €</td>
                  <td data-label="Estat" style={{ padding: '1rem', whiteSpace: 'nowrap' }}>
                    <span style={{ 
                      padding: '0.2rem 0.5rem', 
                      borderRadius: 'var(--radius-full)', 
                      fontSize: '0.8rem',
                      background: inv.status === 'Enviada' ? 'rgba(46, 204, 113, 0.2)' : 'rgba(241, 196, 15, 0.2)',
                      color: inv.status === 'Enviada' ? 'var(--color-success)' : 'var(--color-accent)',
                      whiteSpace: 'nowrap'
                    }}>
                      {inv.status}
                    </span>
                  </td>
                  <td data-label="Accions" style={{ padding: '1rem', verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
                    <Link 
                      href={`/dashboard/billing/${inv.id}`} 
                      className="btn btn-glass" 
                      style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem', marginRight: '0.5rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                      title="Veure factura"
                    >
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                        <circle cx="12" cy="12" r="3"></circle>
                      </svg>
                    </Link>
                    {isAdmin && inv.status !== 'Enviada' && (
                      <>
                        <Link 
                          href={`/dashboard/billing/new?edit=${inv.id}`} 
                          className="btn btn-glass" 
                          style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem', marginRight: '0.5rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: 'var(--color-accent)' }}
                          title="Editar factura"
                        >
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"></path>
                            <path d="m15 5 4 4"></path>
                          </svg>
                        </Link>
                        <button 
                          onClick={() => handleDelete(inv.id, inv.invoiceNumber)} 
                          className="btn btn-glass" 
                          style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem', color: '#ff6b6b', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                          title="Esborrar factura"
                        >
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="3 6 5 6 21 6"></polyline>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                            <line x1="10" y1="11" x2="10" y2="17"></line>
                            <line x1="14" y1="11" x2="14" y2="17"></line>
                          </svg>
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
